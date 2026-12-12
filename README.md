# ViralLens

ViralLens lets people upload private documents, ask questions about them, and inspect the source pages behind answers.

## Project status

The application is being built as a TypeScript monorepo with a Next.js and Tailwind frontend, an Express API, PostgreSQL with pgvector, and a private object store. The initial release prioritizes account isolation, source-backed answers, reliable document versioning and deletion, and clear recovery from upload or AI-provider failures.

## Planned local development

```sh
pnpm install
docker compose up -d
pnpm db:migrate
pnpm dev
```

Copy `.env.example` to `.env` and provide the required local secrets before starting the services. Never commit `.env` or provider credentials.

## Product decisions

- Answers must cite document pages and abstain when retrieved evidence is insufficient.
- Retrieval is always scoped to the authenticated owner and the current document version.
- Uploads are validated and processed asynchronously with visible progress and retryable failures.
- Deletion tracks both database records and private object storage; cross-service cleanup is retried until complete.
- PDF text is extracted page by page. Scanned or poorly extracted pages can use an optional OCR/vision fallback when configured.

## Planned submission materials

- A single-command local environment through Docker Compose.
- Setup instructions, trade-offs, risks, and supported PDF behavior.
- AI development instructions and an example of an AI mistake caught during implementation.
- A short product demo and a documented decision to defend.

