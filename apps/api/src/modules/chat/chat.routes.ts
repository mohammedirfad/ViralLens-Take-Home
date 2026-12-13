import { chatSchema } from "@virallens/shared";
import { Router } from "express";
import { z } from "zod";
import { withUser } from "../../db/pool.js";
import { NotFoundError, ProviderError } from "../../lib/errors.js";
import { embedTexts, generateGroundedAnswer } from "../../lib/ollama.js";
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
  similarity: number;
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

chatRouter.post("/ask", validateBody(chatSchema), async (req, res) => {
  const userId = authenticatedUserId(req);
  const { documentId, conversationId } = chatSchema.parse(req.body);
  const question = (req.body as { question: string }).question;
  const [vector] = await embedTexts([question], "query");
  if (!vector)
    throw new ProviderError(
      "The local embedding model returned an unexpected result. Please retry.",
    );
  const vectorParam = `[${vector.join(",")}]`;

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
    const found = await db.query<Hit>(
      `WITH vector_hits AS (
         SELECT c.id,c.document_id,d.file_name,c.page_number,c.content,1-(c.embedding <=> $1::vector) AS similarity,
           row_number() OVER (ORDER BY c.embedding <=> $1::vector) AS rank
         FROM document_chunks c JOIN documents d ON d.id=c.document_id
         WHERE c.owner_id=$2 AND d.owner_id=$2 AND d.status='ready' AND d.is_current=true AND c.embedding IS NOT NULL
           AND ($3::uuid IS NULL OR d.id=$3::uuid)
         ORDER BY c.embedding <=> $1::vector LIMIT 12
       ), text_hits AS (
         SELECT c.id,c.document_id,d.file_name,c.page_number,c.content,ts_rank_cd(c.search_vector,websearch_to_tsquery('english',$4)) AS text_rank,
           row_number() OVER (ORDER BY ts_rank_cd(c.search_vector,websearch_to_tsquery('english',$4)) DESC) AS rank
         FROM document_chunks c JOIN documents d ON d.id=c.document_id
         WHERE c.owner_id=$2 AND d.owner_id=$2 AND d.status='ready' AND d.is_current=true
           AND ($3::uuid IS NULL OR d.id=$3::uuid) AND c.search_vector @@ websearch_to_tsquery('english',$4)
         ORDER BY text_rank DESC LIMIT 12
       ), fused AS (
         SELECT id,document_id,file_name,page_number,content,MAX(similarity) AS similarity,MAX(text_rank) AS text_rank,
           SUM(1.0/(60+rank)) AS rrf FROM (
             SELECT id,document_id,file_name,page_number,content,similarity,0::real AS text_rank,rank FROM vector_hits
             UNION ALL
             SELECT id,document_id,file_name,page_number,content,0::real AS similarity,text_rank,rank FROM text_hits
           ) candidates GROUP BY id,document_id,file_name,page_number,content
       ) SELECT id,document_id,file_name,page_number,content,similarity,text_rank FROM fused ORDER BY rrf DESC LIMIT 6`,
      [vectorParam, userId, documentId ?? null, question],
    );
    return {
      conversationId: conversation,
      history: history.rows.reverse(),
      hits: found.rows,
    };
  });

  const viable = retrieval.hits.filter(
    (hit) => hit.similarity >= 0.15 || hit.text_rank > 0,
  ).slice(0, 3);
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
    throw new ProviderError("The local AI service couldn't answer right now. Your question is safe; please retry.");
  }
  let responseValue: unknown;
  try {
    responseValue = JSON.parse(rawResponse);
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
});
