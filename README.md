# ViralLens

ViralLens lets people upload private documents, ask questions about them, and inspect the source pages behind answers.

## Stack and structure

- `apps/web`: Next.js App Router, Tailwind CSS, Motion, React Query, React Hook Form.
- `apps/api`: Express 5, TypeScript, PostgreSQL, pgvector, pg-boss, RustFS/S3.
- `packages/shared`: shared Zod request contracts and API problem response types.
- The API creates the private object bucket and its browser upload CORS policy on startup.

The app uses strict TypeScript, a centralized RFC 9457 error format, request IDs, redacted structured logs, Argon2id passwords, signed HTTP-only sessions, CSRF and Origin checks, rate limits, and owner-scoped database queries backed by PostgreSQL row-level security. Local API traffic uses a non-superuser database role; migrations use a separate admin connection.

## Local development

```sh
pnpm install
docker compose up -d
pnpm db:migrate
pnpm dev
```

Install Docker Desktop with the Compose plugin, then copy `.env.example` to `.env`. After `pnpm install`, run `pnpm start:local` to start Postgres and MinIO, wait for Postgres health, apply the schema through the admin connection, and run the web and API apps.

On Windows PowerShell, use `Copy-Item .env.example .env`. If PowerShell blocks the `pnpm.ps1` shim, run the equivalent commands through `pnpm.cmd`.

Copy `.env.example` to `.env` and set a private random `SESSION_SECRET` plus `OPENAI_API_KEY` and `ANTHROPIC_API_KEY`. The OpenAI key powers embeddings and the Anthropic key powers grounded answers. The UI and account flows start without model keys, but document indexing and chat report a clear configuration error until keys are set. Never commit `.env` or provider credentials.

## Product decisions

- Answers must cite document pages and abstain when retrieved evidence is insufficient.
- Retrieval is always scoped to the authenticated owner and the current document version.
- Uploads use 8 MB S3 multipart chunks with three concurrent parts, retry and backoff, and visible progress. The API caps PDFs at 100 MB and 500 pages.
- PDF ingestion runs in pg-boss workers, extracts page-aware text, rebuilds chunks and embeddings, and changes the active version only after indexing succeeds.
- Deletion tracks both database records and private object storage; cross-service cleanup is retried until complete.
- Answers use owner-scoped hybrid vector and full-text retrieval. Quotes are checked against retrieved source text before they are shown as citations.
- Text-based PDFs are supported. Scanned/image-only PDFs and complex visual tables currently fail with a clear explanation; OCR/vision parsing is a documented follow-up.

## Error behavior

API errors use `application/problem+json`, field-level validation messages, and a request reference. Unknown server errors are logged with a request ID and return a generic message without a stack trace. The frontend includes connection recovery, upload retries, auth and document failure states, and framework error boundaries. Logs redact credentials and document content.

## Product trade-offs and risks

- Abstention and verified source quotes take priority over answering every question. The initial retrieval threshold needs evaluation against real documents.
- PDF layout extraction preserves rough line/column spacing, but complex tables and scanned pages need OCR and additional quality evaluation.
- Embeddings and answers are sent to configured AI providers. Do not use sensitive documents unless your provider and account settings meet your privacy requirements.
- Postgres row-level security is a backup guard; application queries also require the signed-in owner ID. Production should use a non-superuser database role and private bucket credentials.
- Deletion spans Postgres and object storage, so failed storage cleanup is retried in the background and remains hidden from retrieval while pending.

## Submission checklist

- A single-command local environment via `pnpm start:local`.
- Setup instructions, trade-offs, risks, and supported PDF behavior are documented above.
- AI development instructions in `CLAUDE.md`.
- A short product demo and a documented decision to defend (record after configuring provider keys).
