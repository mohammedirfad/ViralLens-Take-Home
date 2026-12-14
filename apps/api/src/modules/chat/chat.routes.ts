import { chatSchema } from "@virallens/shared";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { withUser } from "../../db/pool.js";
import { NotFoundError, ProviderError } from "../../lib/errors.js";
import { generateGroundedAnswer } from "../../lib/ai.js";
import { validateBody } from "../../lib/validate.js";
import { authenticatedUserId, requireAuth } from "../auth/auth.middleware.js";

export const chatRouter = Router();
chatRouter.use(requireAuth);

type Hit = {
  id: string;
  document_id: string;
  file_name: string;
  page_number: number;
  content: string;
  text_rank: number;
};
type Citation = {
  documentId: string;
  fileName: string;
  pageNumber: number;
  quote: string;
};

function normalizeQuote(value: string) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("en")
    .replace(/[\p{P}\p{S}\p{Z}\s]+/gu, " ")
    .trim();
}

const answerSchema = z
  .object({
    answer: z.string().trim().min(1).max(8000),
    citations: z
      .array(
        z
          .object({
            ref: z.string().regex(/^S\d+$/),
            quote: z.string().trim().min(1).max(600),
          })
          .strict(),
      )
      .max(12),
  })
  .strict();

chatRouter.get("/conversations/:id", async (req, res) => {
  const userId = authenticatedUserId(req);
  const result = await withUser(userId, async (db) => {
    const conversation = await db.query(
      "SELECT id,created_at FROM conversations WHERE id=$1 AND owner_id=$2",
      [req.params.id, userId],
    );
    if (!conversation.rowCount) return null;
    const messages = await db.query(
      "SELECT id,role,content,citations,created_at FROM messages WHERE conversation_id=$1 AND owner_id=$2 ORDER BY created_at ASC LIMIT 100",
      [req.params.id, userId],
    );
    return { conversation: conversation.rows[0], messages: messages.rows };
  });
  if (!result) throw new NotFoundError("This conversation isn't available.");
  res.json(result);
});

chatRouter.post(
  "/ask",
  rateLimit({
    windowMs: 60_000,
    limit: 10,
    keyGenerator: (req) => authenticatedUserId(req),
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) =>
      res.status(429).type("application/problem+json").json({
        type: "https://virallens.app/problems/rate-limit",
        title: "Please wait before asking again",
        status: 429,
        detail: "You have reached the question limit. Wait a minute and retry.",
        requestId: res.getHeader("X-Request-Id"),
      }),
  }),
  validateBody(chatSchema),
  async (req, res) => {
  const userId = authenticatedUserId(req);
  const { documentId, conversationId } = chatSchema.parse(req.body);
  const question = (req.body as { question: string }).question;
  const fileNameQuestion =
    /\b(?:file|document)\s*(?:name|title)\b|\bname\s+of\s+(?:the\s+)?(?:file|document)\b|\bwhat(?:'s| is) the (?:file|document)\b/i.test(
      question,
    );
  const overviewQuestion =
    /\b(?:what(?:'s| is)? (?:this|the) (?:document|file)|summari[sz]e|overview|what is this about|describe (?:this|the) (?:document|file))\b/i.test(
      question,
    );

  const retrieval = await withUser(userId, async (db) => {
    let conversation = conversationId;
    if (conversation) {
      const found = await db.query(
        "SELECT id FROM conversations WHERE id=$1 AND owner_id=$2",
        [conversation, userId],
      );
      if (!found.rowCount)
        throw new NotFoundError(
          "This conversation isn't available. Start a new chat.",
        );
    } else {
      const created = await db.query<{ id: string }>(
        "INSERT INTO conversations(owner_id) VALUES($1) RETURNING id",
        [userId],
      );
      const createdConversation = created.rows[0];
      if (!createdConversation)
        throw new Error("Could not create a new conversation.");
      conversation = createdConversation.id;
    }

    const history = await db.query<{
      role: "user" | "assistant";
      content: string;
    }>(
      "SELECT role,content FROM messages WHERE conversation_id=$1 AND owner_id=$2 AND (role='user' OR citations <> '[]'::jsonb) ORDER BY created_at DESC LIMIT 4",
      [conversation, userId],
    );
    if (fileNameQuestion) {
      const documents = await db.query<{
        id: string;
        file_name: string;
      }>(
        `SELECT id,file_name
         FROM documents
         WHERE owner_id=$1 AND status='ready' AND is_current=true
           AND ($2::uuid IS NULL OR id=$2::uuid)
         ORDER BY updated_at DESC
         LIMIT 12`,
        [userId, documentId ?? null],
      );
      return {
        conversationId: conversation,
        history: history.rows.reverse(),
        hits: documents.rows.map((document) => ({
          id: document.id,
          document_id: document.id,
          file_name: document.file_name,
          page_number: 1,
          content: `Document file name: ${document.file_name}.`,
          text_rank: 1,
        })),
        overviewQuestion,
        fileNameQuestion,
      };
    }
    const found = await db.query<Hit>(
      `WITH query AS (
       SELECT
         websearch_to_tsquery('english',$3) AS terms,
         to_tsquery(
           'english',
           array_to_string(
             tsvector_to_array(to_tsvector('english',$3)),
             ' | '
           )
         ) AS broad_terms
       )
       SELECT c.id,c.document_id,d.file_name,c.page_number,c.content,
         CASE
           WHEN c.search_vector @@ q.terms
             THEN ts_rank_cd(c.search_vector,q.terms) + 1
           ELSE ts_rank_cd(c.search_vector,q.broad_terms)
         END AS text_rank
       FROM document_chunks c
       JOIN documents d ON d.id=c.document_id
       CROSS JOIN query q
       WHERE c.owner_id=$1 AND d.owner_id=$1 AND d.status='ready' AND d.is_current=true
         AND ($2::uuid IS NULL OR d.id=$2::uuid)
         AND (
           c.search_vector @@ q.terms
           OR c.search_vector @@ q.broad_terms
           OR $4::boolean
         )
       ORDER BY
         CASE WHEN $4::boolean THEN c.page_number ELSE 0 END ASC,
         text_rank DESC,
         c.page_number ASC,
         c.chunk_index ASC
       LIMIT 8`,
      [userId, documentId ?? null, question, overviewQuestion],
    );
    // Full-text search is lexical, so questions phrased with synonyms can
    // otherwise look like a genuinely missing answer. When it finds no terms,
    // give the model a small, deterministic sample of the selected/current
    // documents. The answer path still requires every citation quote to match
    // this extracted text before anything is shown as supported.
    const fallback = found.rowCount
      ? { rows: [] as Hit[] }
      : await db.query<Hit>(
          `SELECT c.id,c.document_id,d.file_name,c.page_number,c.content,0::real AS text_rank
           FROM document_chunks c
           JOIN documents d ON d.id=c.document_id
           WHERE c.owner_id=$1 AND d.owner_id=$1 AND d.status='ready' AND d.is_current=true
             AND ($2::uuid IS NULL OR d.id=$2::uuid)
           ORDER BY d.updated_at DESC,c.page_number ASC,c.chunk_index ASC
           LIMIT 8`,
          [userId, documentId ?? null],
        );
    return {
      conversationId: conversation,
      history: history.rows.reverse(),
      hits: found.rowCount ? found.rows : fallback.rows,
      overviewQuestion,
      fileNameQuestion,
      usedFallback: !found.rowCount,
    };
  });

  if (retrieval.fileNameQuestion && retrieval.hits.length) {
    const citations: Citation[] = retrieval.hits.map((hit) => ({
      documentId: hit.document_id,
      fileName: hit.file_name,
      pageNumber: hit.page_number,
      quote: `Document file name: ${hit.file_name}.`,
    }));
    const fileNames = citations.map((citation) => citation.fileName);
    const answer =
      fileNames.length === 1 && fileNames[0]
        ? `The file name is “${fileNames[0]}”.`
        : `Your current documents are: ${fileNames.map((fileName) => `“${fileName}”`).join(", ")}.`;
    await withUser(userId, async (db) => {
      await db.query(
        "INSERT INTO messages(conversation_id,owner_id,role,content) VALUES($1,$2,'user',$3)",
        [retrieval.conversationId, userId, question],
      );
      await db.query(
        "INSERT INTO messages(conversation_id,owner_id,role,content,citations) VALUES($1,$2,'assistant',$3,$4::jsonb)",
        [retrieval.conversationId, userId, answer, JSON.stringify(citations)],
      );
    });
    return res.json({
      conversationId: retrieval.conversationId,
      answer,
      citations,
      abstained: false,
    });
  }

  const viable = retrieval.hits.filter(
    (hit) => retrieval.overviewQuestion || retrieval.usedFallback || hit.text_rank > 0,
  ).slice(0, 4);
  if (!viable.length) {
    const conversationIdSaved = await withUser(userId, async (db) => {
      await db.query(
        "INSERT INTO messages(conversation_id,owner_id,role,content) VALUES($1,$2,'user',$3)",
        [retrieval.conversationId, userId, question],
      );
      const msg =
        "I couldn't find this in your current documents. Try asking about a specific section or uploading the document that contains the answer.";
      await db.query(
        "INSERT INTO messages(conversation_id,owner_id,role,content,citations) VALUES($1,$2,'assistant',$3,'[]'::jsonb)",
        [retrieval.conversationId, userId, msg],
      );
      return retrieval.conversationId;
    });
    return res.json({
      conversationId: conversationIdSaved,
      answer:
        "I couldn't find this in your current documents. Try asking about a specific section or uploading the document that contains the answer.",
      citations: [],
      abstained: true,
    });
  }

  const evidence = viable.map((hit, index) => ({
    ref: `S${index + 1}`,
    file: hit.file_name,
    page: hit.page_number,
    text: hit.content,
  }));
  let rawResponse: string;
  try {
    rawResponse = await generateGroundedAnswer({
      requestId: String(req.id),
      messages: [
        ...retrieval.history.map((message) => ({
          role: message.role,
          content: message.content,
        })),
        {
          role: "user",
          content: `Question: ${question}`,
        },
      ],
      evidence,
    });
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError("The AI service couldn't answer right now. Your question is safe; please retry.");
  }
  let responseValue: unknown;
  try {
    const json = rawResponse.match(/\{[\s\S]*\}/)?.[0] ?? rawResponse;
    responseValue = JSON.parse(json);
  } catch {
    responseValue = null;
  }
  const parsed = answerSchema.safeParse(responseValue);
  if (!parsed?.success)
    throw new ProviderError(
      "The answer service returned an invalid response. Please retry.",
    );
  const output = parsed.data;
  const citations: Citation[] = [];
  let allQuotesVerified = output.citations.length > 0;
  for (const citation of output.citations) {
    const index = Number(citation.ref.slice(1)) - 1;
    const hit = viable[index];
    const normalizedQuote = normalizeQuote(citation.quote);
    const quoteWords = normalizedQuote.split(" ").filter(Boolean);
    const quoteIsVerifiable =
      quoteWords.length >= 3 &&
      normalizedQuote.length >= 12 &&
      Boolean(hit && normalizeQuote(hit.content).includes(normalizedQuote));
    if (hit && quoteIsVerifiable) {
      citations.push({
        documentId: hit.document_id,
        fileName: hit.file_name,
        pageNumber: hit.page_number,
        quote: citation.quote,
      });
    } else allQuotesVerified = false;
  }
  const answer =
    allQuotesVerified && citations.length
      ? output.answer
      : "I found relevant text, but couldn't match the answer's quote to it reliably. Try asking about a specific detail, or check the document page directly.";
  const verifiedCitations = allQuotesVerified ? citations : [];
  const abstained = verifiedCitations.length === 0;
  await withUser(userId, async (db) => {
    await db.query(
      "INSERT INTO messages(conversation_id,owner_id,role,content) VALUES($1,$2,'user',$3)",
      [retrieval.conversationId, userId, question],
    );
    await db.query(
      "INSERT INTO messages(conversation_id,owner_id,role,content,citations) VALUES($1,$2,'assistant',$3,$4::jsonb)",
      [
        retrieval.conversationId,
        userId,
        answer,
        JSON.stringify(verifiedCitations),
      ],
    );
  });
  res.json({
    conversationId: retrieval.conversationId,
    answer,
    citations: verifiedCitations,
    abstained,
  });
  },
);
