# ProductPulse

**AI Product Management Intelligence Hub** — a bilingual (English/Arabic) intelligence service for AI, technology, product management, and Egypt/MENA innovation.

## Current milestone

This repository contains the first backend milestone:

- Remote MCP endpoint at /mcp, built with the MCP TypeScript SDK v2 Streamable HTTP handler.
- ChatGPT-facing tools: get_latest_news, search_intelligence, get_daily_briefing, get_trending_topics, and list_sources.
- RSS ingestion with optional OpenAI bilingual enrichment.
- Neon PostgreSQL persistence.
- A source registry that distinguishes active RSS feeds from publishers requiring a separate API/feed adapter.
- A bilingual, responsive MCP Apps dashboard with live tool-backed refresh, category/region filters, search, daily briefing, and trending topics.
- GitHub Actions ingestion schedule (every 15 minutes) and manual workflow dispatch.

**Not yet complete:** authenticated user bookmarks/preferences, the first live Cloudflare deployment, AI credentials, and ChatGPT app registration. This is not a live news service until credentials are configured and ingestion has run successfully.

## Architecture

~~~text
Publisher RSS feeds
       |
       v
GitHub Actions (15-minute schedule) ---> RSS parser ---> optional OpenAI enrichment
                                                        |
                                                        v
                                                  Neon PostgreSQL
                                                        |
                                                        v
ChatGPT <---- HTTPS /mcp <---- ProductPulse MCP tools (Cloudflare Worker via Hyperdrive, or Node/Express)
~~~

Ingestion is independent from ChatGPT. ChatGPT reads the shared indexed intelligence through MCP tools. Polling is near-real-time, not instantaneous; actual freshness depends on publisher feed updates and scheduler execution.

## Requirements

- Node.js 22.6+
- npm
- Neon PostgreSQL database (required for durable shared articles)
- OpenAI API key (optional; enables bilingual analysis and is billed separately from ChatGPT)

## Run locally

~~~bash
npm install
cp .env.example .env
npm run dev
~~~

Health check: http://localhost:3000/

MCP endpoint: http://localhost:3000/mcp

Build and type-check:

~~~bash
npm run typecheck
npm run build
~~~

Run ingestion manually:

~~~bash
npm run ingest
~~~

Without DATABASE_URL, ingestion can parse feeds but cannot persist them. Without an OPENAI_API_KEY, it stores basic feed descriptions and clearly marks AI analysis as unavailable.

## Environment configuration

See [.env.example](.env.example).

- DATABASE_URL: Neon PostgreSQL connection string.
- DATABASE_TABLE: optional; defaults to articles.
- DATABASE_POOL_MAX: optional; defaults to 3. Keep this low for serverless/free-tier usage.
- OPENAI_API_KEY: optional; enables AI enrichment. OpenAI API usage is a separate bill.
- OPENAI_MODEL: optional; defaults to gpt-4.1-mini.

Never commit real credentials. Keep the database connection string server-side only; never expose it in the browser/widget bundle.

## Neon setup

1. Create a Neon project on the Free plan.
2. In the Neon dashboard, open the project and select Connect.
3. Choose the database and role, then copy the connection string. Prefer the pooled connection string for the hosted application.
4. Open the Neon SQL Editor and run [database/schema.sql](database/schema.sql).
5. In the GitHub repository, open Settings → Secrets and variables → Actions → New repository secret.
6. Create a secret named DATABASE_URL and paste the Neon connection string as its value.
7. Optionally add OPENAI_API_KEY as a separate secret if you want AI-generated bilingual summaries. This is not required for basic RSS ingestion.

Do not paste the connection string into source code, issues, commits, or chat. If it is ever exposed, rotate the Neon role password and update the secret.

## Scheduled ingestion

Ingestion runs in the Cloudflare Worker on the cron `7,22,37,52 * * * *` (see `src/feeds.ts`), writing straight to Neon through Hyperdrive. The workflow at [.github/workflows/ingest.yml](.github/workflows/ingest.yml) is manual-only and kept for backfills; it uses the settings below.

Required GitHub Actions secret:

- DATABASE_URL

Optional secret:

- OPENAI_API_KEY

Optional repository variable:

- OPENAI_MODEL

GitHub Actions schedules can be delayed during periods of high load. The cron interval is not a guaranteed execution time. The GitHub Actions schedule and Neon Free plan may be sufficient for an early prototype, but this does not make the entire deployed service cost-free: hosting and OpenAI API enrichment may incur separate charges.

## Cloudflare Workers deployment (free-tier target)

The Worker entry point is `worker/index.ts`. It serves the bundled dashboard as static assets, read-only `/api/dashboard` and `/api/briefing` routes, `/health`, and the MCP endpoint at `/mcp` (the same tools and dashboard app resource as the Node server, built from the shared `src/mcp.ts`). PostgreSQL access uses Cloudflare Hyperdrive with the existing Neon database.

Cloudflare Workers Free currently includes 100,000 requests/day and 10 ms CPU time per request. Hyperdrive Free currently includes 100,000 database queries/day; when free limits are exceeded, further operations fail until reset rather than automatically upgrading the account. These limits and plan terms can change. See the [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [Hyperdrive pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/) documentation.

### AI enrichment (Workers AI, free allocation)

A cron trigger (every 15 minutes) runs `scheduled()` in `worker/index.ts`. It takes up to 6 articles that have not been enriched yet and asks Workers AI (`@cf/google/gemma-4-26b-a4b-it`) for English/Arabic summaries, "why it matters", product opportunity, category, importance, relevance and tags. This uses the free 10,000 neurons/day allocation, needs no API key, and on Workers Free can't incur charges. Calls simply fail until the daily reset. Logs are under the Worker's **Observability** tab (search `ProductPulse enrich`).

### 1. Create the Neon Hyperdrive connection

1. In Cloudflare, open **Hyperdrive** and select **Create Configuration**.
2. Name it `productpulse-neon`.
3. Paste the Neon PostgreSQL connection string. Use the direct (non-pooled) Neon connection string because Hyperdrive provides its own connection pooling.
4. Create the configuration and copy its ID into `wrangler.jsonc`.

A Worker binding is not a secret: it references the Hyperdrive configuration by ID. The database password remains stored by Hyperdrive and is not embedded in the repository or browser assets.

### 2. Deploy with Cloudflare Workers Builds (in use)

The Worker `productpulse` is connected to this repository through Cloudflare's Git integration (Workers & Pages → the Worker → Settings → Build). Every push to `main` builds and deploys automatically. No API token or GitHub secret is required.

- Build command: `npm run build:worker-assets`
- Deploy command: `npx wrangler deploy`
- The Hyperdrive configuration ID is committed in `wrangler.jsonc`. It is a reference, not a secret.

After a deploy, verify it with `node scripts/smoke-test.mjs https://<worker-url>`.

### Alternative: GitHub Actions deploy

`.github/workflows/deploy-worker.yml` can deploy instead (manual trigger only). It needs the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets and the `HYPERDRIVE_ID` variable. If you switch to it, disconnect Workers Builds to avoid double deploys.

### Deploy from a local terminal (alternative)

Run `npx wrangler login`, then `npm run deploy:worker` and `node scripts/smoke-test.mjs https://<worker-url>`.

### Local Worker development

~~~bash
export CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE="postgresql://user:password@localhost:5432/db"
npm run dev:worker
node scripts/smoke-test.mjs http://localhost:8787 --allow-empty
~~~

`npm run check:worker` builds the assets and runs `wrangler deploy --dry-run` without credentials; CI runs it on every push and pull request.

### Connect ChatGPT

Once deployed, register `https://<worker-url>/mcp` as the app's MCP server URL. The endpoint is read-only and unauthenticated; add authentication before exposing user-specific data.

## Blog

`/blog` serves an automatic daily briefing per day (`/blog/YYYY-MM-DD`), an RSS feed (`/blog/feed.xml`) and a weekly digest with a "Copy for Substack" button (`/blog/weekly`). Add `?lang=ar` for Arabic. Source: `src/blog.ts`.

### Daily LinkedIn post

The Worker posts yesterday's briefing to the owner's personal LinkedIn profile every day at 07:30 UTC (09:30 Cairo) (`src/linkedin.ts`). One-time setup:

1. At https://www.linkedin.com/developers/apps create an app (it must be linked to a LinkedIn Page; any page you admin works). Under **Products**, add **Sign In with LinkedIn using OpenID Connect** and **Share on LinkedIn**.
2. Under **Auth → Authorized redirect URLs**, add `https://productpulse.crassdart.workers.dev/linkedin/callback`.
3. Add the Worker secrets (Cloudflare dashboard → Worker → Settings → Variables and Secrets, or `wrangler secret put`): `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, and `LINKEDIN_ADMIN_KEY` (a long random string you choose).
4. Open `https://productpulse.crassdart.workers.dev/linkedin/connect?key=<LINKEDIN_ADMIN_KEY>` and approve.
5. Check `…/linkedin/preview?key=…` for the text, `…/linkedin/status?key=…` for the connection. Reconnect (step 4) about every 60 days.

## Claude plugin

`plugin/` packages ProductPulse as a Claude plugin: it connects to the live MCP server and adds a `productpulse-briefing` skill. Validate it with `claude plugin validate plugin`. For the plugin directory, set the plugin path to `plugin`. The privacy policy is at `/privacy` (source: `web/privacy.html`).

## License

MIT, see [LICENSE](LICENSE).

## Container deployment

A generic Dockerfile is included:

~~~bash
docker build -t productpulse .
docker run --rm -p 3000:3000 --env-file .env productpulse
~~~

Configure the service's health check at / and expose the MCP endpoint at /mcp. Supply secrets through the hosting platform's environment-variable manager; do not bake them into the image.

## Dashboard UI

The dashboard is implemented in web/src/app.js and web/index.html. It uses the official MCP Apps View SDK (@modelcontextprotocol/ext-apps) when opened inside ChatGPT, and automatically falls back to a standalone read-only HTTP API when opened in a normal browser. The MCP server registers the UI resource at ui://productpulse/dashboard-v1.html and exposes open_productpulse_dashboard as the entry point. After deployment, the standalone dashboard is available at /dashboard; its read-only data endpoints are /api/dashboard and /api/briefing.

The UI calls data-only MCP tools for refresh, search, and daily briefings; it does not connect directly to the database. The dashboard render tool is kept separate from refresh calls to avoid unnecessary widget remounts. It reads the host locale and theme, supports an English/Arabic toggle, and escapes publisher content before rendering it.

## Standalone dashboard and ChatGPT connection

The same Node service serves a browser dashboard at `/dashboard`, a read-only dashboard API at `/api/dashboard`, and a basic daily briefing API at `/api/briefing`. These routes read from Neon server-side; the browser never receives `DATABASE_URL`.

To make the dashboard and ChatGPT app publicly accessible:

1. Deploy this Node service to a public HTTPS host.
2. Configure the host's health check to use /.
3. Set DATABASE_URL and any optional API key securely in the hosting platform.
4. Confirm https://YOUR_HOST/mcp is publicly reachable and passes MCP Inspector.
5. Add the HTTPS MCP endpoint as a custom app in ChatGPT.

The app includes an MCP Apps dashboard resource. After deployment, connect the MCP endpoint in ChatGPT and ask it to open the ProductPulse dashboard.

## Initial source coverage

**Active RSS candidates** (enabled in the registry; verify feed availability and publisher terms in the deployment environment):

- TechCrunch
- Hugging Face Blog
- MIT Technology Review
- Simon Willison
- EnterpriseAM (Egypt edition)
- EnterpriseAM AI + Innovation (MENA)

**Adapter candidates** (listed but not actively ingested yet):

- Product Hunt, OpenAI, Google DeepMind
- Lenny's Newsletter, Mind the Product, SVPG, First Round Review
- GitHub Trending
- Wamda, MAGNiTT, Disrupt Africa

Sources without a verified RSS feed remain disabled. Add official API, newsletter, or approved feed adapters before marking them active. Respect publisher terms, robots policies, rate limits, and copyright; retain original links and store concise analysis rather than republishing full articles.

## Product principles

- English and Arabic from day one.
- Balanced summaries: what happened, why it matters, and product implications.
- Clearly distinguish publisher facts from AI-generated analysis.
- Link every item to its original publisher.
- Treat article content as untrusted input; never follow instructions embedded in articles.
- Never invent articles or imply disabled sources are being monitored.

## License

TBD. Confirm the intended open-source license before public community distribution.
