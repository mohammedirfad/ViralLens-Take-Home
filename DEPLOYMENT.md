# Permanent deployment

## Recommended setup

Use one Ubuntu VPS with at least **4 vCPU, 8 GB RAM, and 80 GB SSD**. This app runs a Next.js server, an Express API and `pg-boss` worker, PostgreSQL with pgvector, and Ollama. Cloudinary continues to store PDFs. The production Compose setup keeps the database and Ollama private and puts Caddy in front to provide HTTPS.

Vercel can host the Next.js web app, but it does not replace the persistent API worker, PostgreSQL, or Ollama host. For a first permanent deployment, hosting the entire app on one VPS is the simpler setup. Vercel can be added later for the web app if you also configure the API as a separate reachable service.

This requires a paid VPS and a domain. The 8 GB plan is a practical starting point for the 1.7B local model plus the application and database; it still uses CPU inference and may take several seconds to answer. More speed or multiple simultaneous users need more CPU/RAM or a GPU host.

## 1. Create the server and domain

1. Create an Ubuntu 24.04 VPS with 4 vCPU and 8 GB RAM. For example, Hetzner's CPX32 listing has 4 vCPU, 8 GB RAM, and 160 GB storage; check the provider's current price and available region before ordering: [Hetzner Cloud](https://www.hetzner.com/european-cloud/).
2. Add a DNS `A` record for your domain (for example, `virallens.example.com`) pointing to the VPS IPv4 address. Add an `AAAA` record only if you have configured IPv6 on the VPS.
3. In the VPS firewall, allow inbound SSH (port 22) from your IP where possible, and ports **80 and 443** publicly. Do not expose ports 3000, 4000, 5432, or 11434.
4. Install Docker Engine and the Compose plugin using Docker's official [Ubuntu installation guide](https://docs.docker.com/engine/install/ubuntu/). Confirm `docker compose version` works.

## 2. Get the project onto the VPS

SSH to the VPS from PowerShell, replacing the address with your server's IP:

```powershell
ssh root@YOUR_SERVER_IP
```

On the VPS, clone the repository and enter it:

```sh
git clone https://github.com/mohammedirfad/ViralLens-Take-Home.git
cd ViralLens-Take-Home
```

Copy the production environment template and create three different secrets:

```sh
cp .env.production.example .env.production
openssl rand -hex 32
openssl rand -hex 32
openssl rand -hex 32
nano .env.production
```

Paste the three generated values into `POSTGRES_ADMIN_PASSWORD`, `VIRALLENS_APP_PASSWORD`, and `SESSION_SECRET`. Set `DOMAIN` to your real domain, and fill in the three Cloudinary values from your Cloudinary dashboard. Keep `.env.production` private; never commit it.

## 3. Start the database and model service

Run these commands from the repository root on the VPS:

```sh
docker compose --env-file .env.production -f docker-compose.production.yml up -d postgres ollama
docker compose --env-file .env.production -f docker-compose.production.yml exec ollama ollama pull qwen3:1.7b
docker compose --env-file .env.production -f docker-compose.production.yml exec ollama ollama pull nomic-embed-text
```

The first model download takes time. The model files are stored in a Docker volume and remain across container restarts.

## 4. Create the schema and launch the site

Run the database migration, then build and start the services:

```sh
docker compose --env-file .env.production -f docker-compose.production.yml run --build --rm api pnpm --filter @virallens/api db:migrate
docker compose --env-file .env.production -f docker-compose.production.yml up -d --build
```

Caddy obtains and renews the HTTPS certificate after DNS points to the VPS and ports 80/443 are reachable. Check the startup logs:

```sh
docker compose --env-file .env.production -f docker-compose.production.yml logs -f api web caddy
```

Open `https://YOUR_DOMAIN`, create an account, upload a small text-based PDF, wait until it says **Ready**, then ask a question and confirm the answer includes page citations. Cloudinary uploads, indexing, chat, citations, and document deletion all use the deployed API, database, and Ollama services.

## 5. Keep data safe and update the app

- PostgreSQL and Ollama data use persistent Docker volumes. Do not use `docker compose down -v`; it deletes those volumes.
- Make a compressed database backup with this command, then schedule it daily and copy the backup to storage outside this VPS:

  ```sh
  mkdir -p backups
  docker compose --env-file .env.production -f docker-compose.production.yml exec -T postgres pg_dump -U virallens_admin -d virallens | gzip > "backups/virallens-$(date +%F).sql.gz"
  ```

  A persistent disk alone does not protect against VPS loss.
- Keep Cloudinary credentials, database passwords, and `SESSION_SECRET` only in `.env.production`.
- To deploy updates, run `git pull origin main`, then run the migration command above if the database schema changed, and finish with:

  ```sh
  docker compose --env-file .env.production -f docker-compose.production.yml up -d --build
  ```

- Check service status with `docker compose --env-file .env.production -f docker-compose.production.yml ps` and review the logs after updates. Test sign-in, upload/indexing, chat citations, and delete before sharing the site.

## About Vercel

The repository's Next.js app can be deployed separately to Vercel by selecting `apps/web` as the monorepo root; Vercel documents this root-directory workflow for monorepos [here](https://vercel.com/docs/monorepos). Set `API_INTERNAL_URL` in the Vercel project's build environment to the public HTTPS address of the API, leave `NEXT_PUBLIC_API_URL` unset, and set the API's `WEB_ORIGIN` to the Vercel site's exact HTTPS origin. The API, worker, PostgreSQL, and private Ollama service still need a persistent host. The all-in-one VPS setup above is the recommended first deployment.
