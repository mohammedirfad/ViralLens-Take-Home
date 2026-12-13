# ViralLens

ViralLens lets people upload private PDFs, ask questions about them, and inspect the source pages behind answers.

## Architecture

- `apps/web`: Next.js App Router frontend.
- `apps/api`: Express 5 TypeScript API, deployed as a stateless Vercel Function or run locally.
- `packages/shared`: shared Zod request schemas and API types.
- Neon/PostgreSQL stores accounts, sessions, document metadata, extracted text, and conversations. PostgreSQL full-text search retrieves relevant passages without vector embeddings.
- Cloudinary stores private PDFs. The API signs direct, chunked browser uploads and short-lived downloads.
- Inngest runs PDF extraction and indexing in retryable background jobs, outside the upload request.
- AI uses an OpenAI-compatible endpoint. Local development can use Ollama; hosted setup can use a free hosted model route.

The app uses strict TypeScript, Zod validation, RFC 9457 API errors, request IDs, redacted structured logs, Argon2id passwords, signed HTTP-only sessions, CSRF/Origin checks, rate limits, and owner-scoped queries protected by PostgreSQL row-level security. Production runtime should use a least-privilege pooled database role; migrations use a separate owner connection.

## Local setup

Prerequisites: Node.js, pnpm, Docker Desktop, and a Cloudinary account. From the repository root:

```powershell
Copy-Item .env.example .env
pnpm.cmd install
```

Set a random `SESSION_SECRET` in `.env`, and enter Cloudinary's cloud name, API key, and API secret. The local Docker Compose file starts PostgreSQL and the Inngest Dev Server. Start the API and web app with:

```powershell
pnpm.cmd start:local
```

This waits for Postgres, runs the schema migration, then starts the web app at `http://localhost:3000` and API at `http://localhost:4000`. Inngest's local dashboard is at `http://localhost:8288`.

For local AI, install [Ollama](https://ollama.com/download), start it, and run:

```powershell
ollama pull qwen3:1.7b
```

The defaults in `.env.example` point to Ollama's OpenAI-compatible endpoint. Local CPU performance depends on the computer. To use hosted OpenRouter locally, set `AI_BASE_URL=https://openrouter.ai/api/v1`, `AI_API_KEY`, and `AI_MODEL=openrouter/free` in `.env`.

If port 3000 is already in use, stop the other process or choose a free port in the web dev script. Do not run a second copy of `pnpm start:local` at the same time.

## Hosting

See [DEPLOYMENT.md](DEPLOYMENT.md) for step-by-step deployment using Vercel, Neon, Inngest, Cloudinary, and OpenRouter, including where to obtain each URL/key. Free-tier eligibility and limits vary; Vercel Hobby is for personal non-commercial projects. For company testing, use a company-approved hosting account when required.

## Upload and answer behavior

- Direct-to-Cloudinary PDF uploads use sequential 8 MB chunks with retries and visible progress. The configured validation ceiling is 100 MB and 500 pages; free-tier serverless runtimes may need a smaller operational limit.
- Inngest processes PDFs asynchronously and retries transient failures. Extracted text is stored in Postgres in page-aware chunks.
- PostgreSQL full-text retrieval is scoped to the signed-in owner and current document version.
- The answer model receives the question and retrieved excerpts; it must cite exact quotes and page numbers. The API checks citations against retrieved text and abstains if it cannot verify the sources.
- Text-based PDFs are supported. Scanned/image-only PDFs and complex visual tables need OCR/layout processing and currently return a clear failure.
- Documents remain private in Cloudinary. Deletion is queued in the background and cleaned up with retries.

## Security and operations

Never commit `.env`, database URLs, Cloudinary secrets, Inngest keys, AI keys, or session secrets. Keep all provider secrets in the API deployment settings, never in `NEXT_PUBLIC_` variables. For company documents, only use an AI provider approved for that data; retrieved text is sent to the configured provider.

Unknown API failures are logged with a request ID and return a safe message; validation errors identify the invalid field. See Vercel function logs and Inngest run details for operational debugging. Do not expose stack traces, provider keys, or document text in shared logs.
