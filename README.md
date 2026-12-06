# ProductPulse

**AI Product Management Intelligence Hub** — a bilingual (English/Arabic) intelligence service for AI, technology, product management, and Egypt/MENA innovation.

## Current milestone

This repository contains the first backend milestone:

- Remote MCP endpoint at `/mcp`, built with the MCP TypeScript SDK v2 Streamable HTTP handler.
- ChatGPT-facing tools: `get_latest_news`, `search_intelligence`, `get_daily_briefing`, `get_trending_topics`, and `list_sources`.
- RSS ingestion with optional OpenAI bilingual enrichment.
- Supabase persistence and a SQL schema.
- A source registry that distinguishes active RSS feeds from publishers requiring a separate API/feed adapter.
- A bilingual, responsive MCP Apps dashboard with live tool-backed refresh, category/region filters, search, daily briefing, and trending topics.
- GitHub Actions ingestion schedule (every 15 minutes) and manual workflow dispatch.

**Not yet complete:** the bilingual dashboard/widget, authenticated user bookmarks/preferences, production deployment, live Supabase configuration, and ChatGPT app registration. This is a backend scaffold, not a live news service until credentials are configured and ingestion has run successfully.

## Architecture

```text
Publisher RSS feeds
       |
       v
GitHub Actions (15-minute schedule) ---> RSS parser ---> OpenAI enrichment
                                                        |
                                                        v
                                                   Supabase
                                                        |
                                                        v
ChatGPT <---- HTTPS /mcp <---- ProductPulse MCP tools
```

Ingestion is independent from ChatGPT. ChatGPT reads the shared indexed intelligence through MCP tools. Polling is near-real-time, not instantaneous; actual freshness depends on publisher feed updates and scheduler execution.

## Requirements

- Node.js 22.6+
- npm
- Supabase project (optional for local health/MCP smoke tests; required for durable shared articles)
- OpenAI API key (optional; enables bilingual analysis)

## Run locally

```bash
npm install
cp .env.example .env
npm run dev
```

Health check: `http://localhost:3000/`

MCP endpoint: `http://localhost:3000/mcp`

Build and type-check:

```bash
npm run typecheck
npm run build
```

Run ingestion manually:

```bash
npm run ingest
```

Without Supabase credentials, ingestion can parse feeds but cannot persist them. Without an OpenAI API key, it stores basic feed descriptions and clearly marks AI analysis as unavailable.

## Environment configuration

See [`.env.example`](.env.example).

- `OPENAI_API_KEY`: optional; enables AI enrichment.
- `OPENAI_MODEL`: optional; defaults to `gpt-4.1-mini`.
- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`: required for durable ingestion and queries.
- `SUPABASE_TABLE`: optional; defaults to `articles`.

Never commit real credentials. Keep the Supabase service-role key server-side only.

## Supabase setup

1. Create a Supabase project.
2. Open the SQL editor.
3. Run [`supabase/schema.sql`](supabase/schema.sql).
4. Add the project URL and service-role key to local environment variables or GitHub Actions secrets.

The service-role key bypasses Row Level Security. It must never be exposed in a browser/widget bundle. Public article data is shared; user-specific bookmarks and preferences are intentionally deferred until a reliable authenticated user identity is available.

## Container deployment

A generic Dockerfile is included:

```bash
docker build -t productpulse .
docker run --rm -p 3000:3000 --env-file .env productpulse
```

Configure the service's health check at `/` and expose the MCP endpoint at `/mcp`. Supply secrets through the hosting platform's environment-variable manager; do not bake them into the image.

## Scheduled ingestion

The workflow at [`.github/workflows/ingest.yml`](.github/workflows/ingest.yml) runs every 15 minutes and can also be triggered manually from the Actions tab.

Configure these repository secrets:

- `OPENAI_API_KEY`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

Optional repository variable:

- `OPENAI_MODEL`

GitHub Actions schedules can be delayed during periods of high load. Do not interpret the cron interval as a guaranteed execution time.

## Dashboard UI

The dashboard is implemented in `web/src/app.js` and `web/index.html`. It uses the official MCP Apps View SDK (`@modelcontextprotocol/ext-apps`) and is bundled into `web/dist/app.js` during the build. The MCP server registers the UI resource at `ui://productpulse/dashboard-v1.html` and exposes `open_productpulse_dashboard` as the entry point.

The UI calls data-only MCP tools for refresh, search, and daily briefings; it does not connect directly to Supabase. The dashboard render tool is kept separate from refresh calls to avoid unnecessary widget remounts. It reads the host locale and theme, supports an English/Arabic toggle, and escapes publisher content before rendering it.

## ChatGPT connection and deployment

1. Deploy this Node service to a public HTTPS host (for example, a container platform).
2. Configure the host's health check to use `/`.
3. Set the service's environment variables securely.
4. Confirm `https://YOUR_HOST/mcp` is publicly reachable and passes MCP Inspector.
5. Add the HTTPS MCP endpoint as a custom app in ChatGPT.

The app now includes an MCP Apps dashboard resource. After deployment, connect the MCP endpoint in ChatGPT and ask it to open the ProductPulse dashboard. The widget itself can refresh, search, and request a daily briefing through the MCP server.

## Initial source coverage

**Active RSS candidates** (enabled in the registry; verify feed availability and publisher terms in the deployment environment):

- TechCrunch
- Hugging Face Blog
- MIT Technology Review
- Simon Willison

**Adapter candidates** (listed but not actively ingested yet):

- Product Hunt, OpenAI, Google DeepMind
- Lenny's Newsletter, Mind the Product, SVPG, First Round Review
- GitHub Trending
- EnterpriseAM, Wamda, MAGNiTT, Disrupt Africa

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
