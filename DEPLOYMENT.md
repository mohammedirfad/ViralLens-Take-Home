# Free tier deployment: Vercel + Neon + Inngest

This setup keeps the web app and API online without your laptop. Neon hosts Postgres, Inngest runs PDF processing after the upload request returns, Cloudinary stores private PDFs, and OpenRouter supplies a free hosted chat model. These services have usage limits and free tiers can change. This is suitable for a small demo; it is not a guaranteed production SLA.

## Before you start

You need the project pushed to a GitHub repository, a Vercel account, and accounts for Neon, Inngest, Cloudinary, and OpenRouter. Start with a test PDF that contains no private/company information. Document excerpts are sent to the configured AI provider to generate answers.

**Company testing note:** Vercel's Hobby plan is for personal, non-commercial use. If this company evaluation counts as business use, ask the company to deploy under its approved Vercel account/plan. Free services also impose request, storage, compute, and execution limits; they can pause, rate-limit, or change their free offerings. Do not promise uninterrupted production service on free tiers.

## 1. Create the Neon database

1. Sign up at [Neon](https://neon.tech/) and choose **Create project**. Select a region near your expected Vercel region.
2. Open the project dashboard and use **Connect**. Keep the owner/direct connection string private for the one-time migration. Create a second connection with pooling enabled (the URL usually includes `-pooler`) for the application. Do not paste either URL into chat, GitHub, or frontend settings.
3. Copy `.env.hosted.example` to a safe local file (do not commit it) and set `DATABASE_ADMIN_URL` to the Neon owner/direct URL and `DATABASE_URL` to the pooled URL for the migration step below.
4. The deployment uses ordinary PostgreSQL full-text search. It does not require pgvector or an extension install.

For the strongest separation, create a runtime-only database role in Neon SQL Editor, substituting a unique password and the actual owner role shown in the Neon connection details:

```sql
CREATE ROLE virallens_app LOGIN PASSWORD 'REPLACE_WITH_A_LONG_RANDOM_PASSWORD';
GRANT CONNECT ON DATABASE neondb TO virallens_app;
GRANT USAGE ON SCHEMA public TO virallens_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO virallens_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO virallens_app;
ALTER DEFAULT PRIVILEGES FOR ROLE YOUR_NEON_OWNER IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO virallens_app;
ALTER DEFAULT PRIVILEGES FOR ROLE YOUR_NEON_OWNER IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO virallens_app;
```

Replace `neondb` if the database has another name, and replace `YOUR_NEON_OWNER` with the role that will run migrations. In Neon **Connect**, choose `virallens_app` and pooled connection mode to obtain the runtime `DATABASE_URL`. Use the owner direct URL only as `DATABASE_ADMIN_URL` locally. Do not add the owner URL to Vercel.

Run the schema migration from the project root in PowerShell. Set these only in the current terminal session:

```powershell
$env:DATABASE_ADMIN_URL = "YOUR_NEON_OWNER_DIRECT_URL"
$env:DATABASE_URL = "YOUR_NEON_POOLED_APP_ROLE_URL"
pnpm.cmd db:migrate
Remove-Item Env:DATABASE_ADMIN_URL
Remove-Item Env:DATABASE_URL
```

The migration is repeatable. If the runtime role was not created yet, use the owner pooled URL for `DATABASE_URL` for this one-time command. Replace it with the restricted application role URL in Vercel later.

## 2. Configure Cloudinary

1. Open [Cloudinary Console](https://console.cloudinary.com/) and copy the **Cloud name**, **API Key**, and **API Secret** from the product environment dashboard.
2. These values become `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` in the **API** project only.
3. Keep the API Secret private. Do not create an unsigned upload preset or add any Cloudinary secret to a `NEXT_PUBLIC_` variable.

The browser uploads directly to Cloudinary using API-signed chunk requests. Cloudinary stores authenticated raw assets; the API creates short-lived download URLs for processing.

## 3. Configure the hosted AI provider

1. Create an account at [OpenRouter](https://openrouter.ai/), then open [API Keys](https://openrouter.ai/settings/keys) and create a key.
2. For a no-credit demo, use:
   - `AI_BASE_URL=https://openrouter.ai/api/v1`
   - `AI_MODEL=google/gemma-4-26b-a4b-it:free`
   - `AI_API_KEY=YOUR_OPENROUTER_KEY`
3. Do not buy credits or choose a paid model if you need to stay within free usage. OpenRouter's free route selects from the available free models, so the exact model and speed can change. Its published free-account limits currently include daily and per-minute request caps; check the [free model list and current limits](https://openrouter.ai/collections/free-models) before the demo.

This removes the Ollama requirement from the hosted deployment. Free hosted model availability and speed are not guaranteed. For confidential company files, use a model/provider that the company has approved; the AI receives retrieved text excerpts, not just the question.

## 4. Configure background PDF jobs with Inngest

1. Sign up at [Inngest](https://www.inngest.com/) and create an app named `virallens`.
2. In the app dashboard, open **Manage > Event Keys** (or the current **Keys** page) and copy the Event Key. Open **Manage > Signing Key** and copy the Signing Key. Keep both secret.
3. Deploy the API in step 6, then return to Inngest and add/sync the endpoint `https://YOUR_API_PROJECT.vercel.app/api/inngest` in the app's **Sync** settings.
4. Confirm the endpoint syncs and shows the `ingest-document` and `delete-document` functions. Use the Inngest run view to inspect queued, retrying, and failed PDF jobs.

The API returns after scheduling a job; the PDF download, text extraction, and indexing happen in Inngest. The current Vercel Function limit is configured to 300 seconds, but free plan limits and PDF memory/processing costs still apply. The app's 100 MB/500-page maximum is a validation ceiling, not a promise that the largest file fits every free-tier execution. Use smaller, text-based PDFs for the company demo.

## 5. Deploy the web app to Vercel

1. Sign in at [Vercel](https://vercel.com/), choose **Add New > Project**, and import the GitHub repository.
2. For the first deployment, set **Root Directory** to `apps/web`. Enable **Include source files outside of the Root Directory** so the app can access the shared workspace package. The repository's `apps/web/vercel.json` sets the build command to `pnpm run build`, which compiles `@virallens/shared` before Next.js builds. Leave the Next.js Output Directory at its default.
3. Under **Environment Variables**, add `API_INTERNAL_URL` with a temporary value such as `https://example.invalid`. This is replaced after the API is deployed. Leave `NEXT_PUBLIC_API_URL` unset.
4. Deploy. In the project **Settings > Domains**, copy the generated production URL, for example `https://virallens-web.vercel.app`. This is the URL you will share with the company.

If Vercel asks about the package manager, select pnpm. Keep the repo's lockfile committed so deployments install reproducibly.

## 6. Deploy the API as its own Vercel project

1. In Vercel choose **Add New > Project** and import the same repository a second time.
2. Set **Root Directory** to `apps/api`, and enable **Include source files outside of the Root Directory** so Vercel can access `packages/shared` and workspace configuration. The API exports an Express app from `src/app.ts`; do not use the local `src/server.ts` listener as a Vercel entry point.
3. Set **Framework Preset** to **Express**. The API's build command must run `pnpm run build`; the API package script compiles `@virallens/shared` and then type-checks/emits the API. Let Vercel detect this script, or set that exact command as an override. Leave **Output Directory** blank/default; do not set it to `dist` or `N/A`. Vercel uses `src/app.ts` as the Express entrypoint while the compiled shared package supplies runtime Zod schemas.
4. In the API project's **Settings > Environment Variables**, add the following for **Production** (and Preview too only if you want preview deployments to work):

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | Neon pooled URL for the restricted `virallens_app` role |
   | `WEB_ORIGIN` | Exact production web URL from step 5, with no trailing slash |
   | `SESSION_SECRET` | A new random secret of at least 32 characters |
   | `COOKIE_SECURE` | `true` |
   | `CLOUDINARY_CLOUD_NAME` | Cloudinary dashboard value |
   | `CLOUDINARY_API_KEY` | Cloudinary dashboard value |
   | `CLOUDINARY_API_SECRET` | Cloudinary dashboard secret |
   | `AI_BASE_URL` | `https://openrouter.ai/api/v1` |
   | `AI_API_KEY` | OpenRouter API key |
   | `AI_MODEL` | `google/gemma-4-26b-a4b-it:free` |
   | `AI_TIMEOUT_MS` | `45000` |
   | `INNGEST_EVENT_KEY` | Inngest Event Key |
   | `INNGEST_SIGNING_KEY` | Inngest Signing Key |

   Do not set `DATABASE_ADMIN_URL`, `INNGEST_DEV`, or any `NEXT_PUBLIC_` secret on this production API. Generate a session secret in PowerShell with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

5. Deploy the API. In **Settings > Domains**, copy its production URL, e.g. `https://virallens-api.vercel.app`.
6. Go to the web Vercel project **Settings > Environment Variables** and set `API_INTERNAL_URL` to that API URL (no trailing slash). Redeploy the web project.
7. Confirm the API's `WEB_ORIGIN` exactly matches the deployed web origin. If the web URL changes, update `WEB_ORIGIN` in the API project and redeploy the API.
8. Add the API endpoint to Inngest as described in step 4, then redeploy the API if you changed its environment variables.

Vercel installs dependencies from the pnpm workspace lockfile. If the build fails to find `@virallens/shared`, recheck **Root Directory** and the option to include files outside the root. Do not set a custom output directory.

## 7. Share and verify the deployment

Open the web URL from Vercel **Settings > Domains**. Then:

1. Create an account and sign in.
2. Upload a small text-based PDF (not confidential), wait for the document to show **Ready**, and check its Inngest run succeeded.
3. Ask a narrow question that the PDF answers. Confirm the answer has a page citation and quoted text.
4. Delete the test document and verify it disappears from the library and Cloudinary.
5. If something fails, inspect **Vercel > API project > Logs/Functions**, the Inngest run details, and Cloudinary's Media Library. Never paste API keys or database URLs into public issue reports.

## What stays free and what may not

The deployment avoids a paid VPS and a laptop that must stay online. The listed providers currently advertise free tiers, but limits and terms can change. Large PDFs, traffic, extra AI usage, or selecting a paid AI model can exceed free limits. Vercel Hobby is personal/non-commercial; use the company's approved account if the testing is business use. Check each provider's current plan before sharing the link.

The API is stateless and uses a small per-instance database pool. Neon connection pooling helps with serverless connections. Full-text retrieval avoids a separate embedding model and reduces indexing work. Inngest keeps PDF processing out of the request path and retries transient failures. A cold function start or busy free AI route can still add latency.
