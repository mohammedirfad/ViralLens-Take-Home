# ViralLens

ViralLens lets people upload private documents, ask questions about them, and inspect the source pages behind answers.

## Stack and structure

- `apps/web`: Next.js App Router, Tailwind CSS, Motion, React Query, React Hook Form.
- `apps/api`: Express 5, TypeScript, PostgreSQL, pgvector, pg-boss, Cloudinary.
- `packages/shared`: shared Zod request contracts and API problem response types.
- Cloudinary stores PDFs as authenticated raw assets; the API signs browser uploads and time-limited downloads.

The app uses strict TypeScript, a centralized RFC 9457 error format, request IDs, redacted structured logs, Argon2id passwords, signed HTTP-only sessions, CSRF and Origin checks, rate limits, and owner-scoped database queries backed by PostgreSQL row-level security. Local API traffic uses a non-superuser database role; migrations use a separate admin connection.

## Local development

```sh
pnpm install
docker compose up -d
pnpm db:migrate
pnpm dev
```

Install Docker Desktop, then copy `.env.example` to `.env`. After `pnpm install`, run `pnpm start:local` to start Postgres, wait for its health check, apply the schema through the admin connection, and run the web and API apps. Cloudinary hosts document files, so no local object-storage container is needed.

On Windows PowerShell, use `Copy-Item .env.example .env`. If PowerShell blocks the `pnpm.ps1` shim, run the equivalent commands through `pnpm.cmd`.

Copy `.env.example` to `.env` and set a private random `SESSION_SECRET`. Install [Ollama](https://ollama.com/download) and keep it running while using ViralLens. AI runs locally, so no model API key or billing account is required. Download the default models from a terminal:

```sh
ollama pull qwen3:1.7b
ollama pull nomic-embed-text
```

Keep Ollama running while using ViralLens. `qwen3:1.7b` powers grounded answers and `nomic-embed-text` builds the search index. The smaller chat model and compact prompts are tuned for CPU-only computers; performance still depends on your hardware. You can choose the more capable but slower `qwen3:4b` by setting `OLLAMA_CHAT_MODEL=qwen3:4b` in `.env`. If using Docker for the API, set `OLLAMA_BASE_URL` to an address reachable from the API container instead of `localhost`.

Never commit `.env` or provider credentials. Local Ollama removes AI API charges; Cloudinary still stores PDFs as described below.

## Hosting and deployment

The web app now proxies `/api/*` through its own origin to the API. This keeps the browser session cookie same-site and avoids pointing a hosted browser at `localhost`. Set `API_INTERNAL_URL` in the web host's build environment to the private API address (default `http://localhost:4000` when both processes share a machine). Set these API environment values for HTTPS hosting:

```env
WEB_ORIGIN=https://your-public-app.example
COOKIE_SECURE=true
OLLAMA_BASE_URL=http://localhost:11434
```

Also configure `DATABASE_URL`, `DATABASE_ADMIN_URL`, `SESSION_SECRET`, and the three Cloudinary values on the API. Keep the database private and use PostgreSQL with the `vector` extension. Run `pnpm db:migrate` once against the hosted database, then run the API as a persistent Node service so its `pg-boss` worker stays online. Run `pnpm build`, start the API with `pnpm --filter @virallens/api start`, and start Next.js with `pnpm --filter @virallens/web start`. In production, keep `NEXT_PUBLIC_API_URL` unset so browser calls use the same-origin proxy.

With no hosting budget, the app can be demoed from your own PC through a [Cloudflare Quick Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) to `http://localhost:3000`. Keep Docker/Postgres, Ollama, the API, the web app, and the tunnel running; set `WEB_ORIGIN` to the tunnel's HTTPS URL and restart the API. The tunnel URL changes when recreated, and the app is unavailable whenever the PC sleeps or disconnects. Quick Tunnels are for testing and development, not a permanent production host. They make your app publicly reachable to anyone with the URL, so use test documents only. A cloud deployment must also place Ollama somewhere the API can reach; the API's `localhost` means the cloud machine, not your PC.

Free web hosting alone is not enough for this full stack. For example, [Render Free](https://render.com/docs/free) web services sleep after 15 minutes idle and take about a minute to wake; its free Postgres is limited to 1 GB and expires after 30 days. That is suitable for a short prototype, not a durable data store. The free web-service memory limit is also below what the local model needs. For a permanent public deployment, budget for an always-on API/worker, persistent PostgreSQL with pgvector, and a reachable Ollama host with enough RAM—or deliberately switch to a hosted AI provider.

### Configure Cloudinary uploads

1. Create or sign in to a Cloudinary account and open the product environment dashboard.
2. Copy the **Cloud name**, **API Key**, and **API Secret** from the dashboard into `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` in `.env`.
3. Keep the API Secret server-side. Uploads use a short-lived signature generated by the API; do not add an unsigned upload preset or expose the secret in `apps/web`.
4. Restart the API (`pnpm dev`, or stop and rerun `pnpm start:local`). Upload a small PDF and confirm it appears in the Cloudinary Media Library as a **raw** asset with delivery type **authenticated**.

The browser sends PDFs directly to Cloudinary in sequential 8 MB chunks, with three retries per chunk and upload progress. The API verifies the authenticated asset and exact byte size before queueing document indexing. Viewing uses a five-minute signed download URL. The app currently limits uploads to 100 MB and PDFs to 500 pages.

## Product decisions

- Answers must cite document pages and abstain when retrieved evidence is insufficient.
- Retrieval is always scoped to the authenticated owner and the current document version.
- Uploads use sequential 8 MB Cloudinary chunks with retries and visible progress. The API caps PDFs at 100 MB and 500 pages.
- PDF ingestion runs in pg-boss workers, extracts page-aware text, rebuilds chunks and embeddings, and changes the active version only after indexing succeeds.
- Deletion tracks both database records and private object storage; cross-service cleanup is retried until complete.
- Answers use owner-scoped hybrid vector and full-text retrieval. Quotes are checked against retrieved source text before they are shown as citations.
- Text-based PDFs are supported. Scanned/image-only PDFs and complex visual tables currently fail with a clear explanation; OCR/vision parsing is a documented follow-up.

## Error behavior

API errors use `application/problem+json`, field-level validation messages, and a request reference. Unknown server errors are logged with a request ID and return a generic message without a stack trace. The frontend includes connection recovery, upload retries, auth and document failure states, and framework error boundaries. Logs redact credentials and document content.

## Product trade-offs and risks

- Abstention and verified source quotes take priority over answering every question. The initial retrieval threshold needs evaluation against real documents.
- PDF layout extraction preserves rough line/column spacing, but complex tables and scanned pages need OCR and additional quality evaluation.
- Embedding and answer requests are sent to the local Ollama service configured in `.env`. Cloudinary still stores the original PDF files.
- The first schema update from the previous OpenAI embedding setup clears incompatible vectors and marks indexed PDFs for re-upload. The original files remain stored in Cloudinary; delete and upload those PDFs again to build the local search index.
- Postgres row-level security is a backup guard; application queries also require the signed-in owner ID. Production should use a non-superuser database role and private bucket credentials.
- Deletion spans Postgres and Cloudinary, so failed storage cleanup is retried in the background and remains hidden from retrieval while pending.

## Submission checklist

- A single-command local environment via `pnpm start:local`.
- Setup instructions, trade-offs, risks, and supported PDF behavior are documented above.
- AI development instructions in `CLAUDE.md`.
- A short product demo and a documented decision to defend (record after configuring provider keys).
