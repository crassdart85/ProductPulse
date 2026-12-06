# ProductPulse

**AI Product Management Intelligence Hub** — a bilingual (English/Arabic) intelligence service for AI, technology, product management, and Egypt/MENA innovation.

## What this repository contains

- A remote MCP server designed to connect to ChatGPT using Streamable HTTP.
- Product intelligence tools: latest news, semantic-ready keyword search, daily briefing, and trending topics.
- RSS ingestion with optional OpenAI enrichment and Supabase persistence.
- A source registry separating verified RSS feeds from sources that need an API or a monitored-web adapter.
- A Supabase schema and deployment notes.

## Current status

This is the initial implementation scaffold. It is not yet deployed, connected to live Supabase credentials, or registered as a ChatGPT app. RSS sources must be validated in the deployment environment, and the OpenAI/Supabase secrets must be configured outside GitHub.

## Requirements

- Node.js 22+
- npm
- Supabase project (optional for local smoke tests; required for durable shared data)
- OpenAI API key (optional; enables AI enrichment)

## Run locally

```bash
npm install
cp .env.example .env
npm run dev
```

The MCP endpoint is `http://localhost:3000/mcp`; `GET /` exposes a health check.

## Environment variables

See [`.env.example`](.env.example). Never commit real credentials.

## Ingestion

```bash
npm run ingest
```

The ingestion job reads enabled RSS sources, deduplicates by canonical URL, enriches articles when `OPENAI_API_KEY` is present, and writes to Supabase when configured. Without Supabase, it reports parsed items but does not persist them.

Schedule this command every 5–15 minutes using GitHub Actions, n8n, or a managed scheduler. Polling frequency is source-dependent and should respect publisher rate limits and terms.

## ChatGPT connection

Deploy the server to a public HTTPS endpoint, then configure that endpoint as a custom MCP app in ChatGPT. Use the `/mcp` endpoint. The current server exposes tools without a custom widget; a bilingual visual dashboard is the next UI milestone.

## Product principles

- English and Arabic from day one.
- Balanced summaries: what happened, why it matters, and product implications.
- Clearly distinguish source facts from AI-generated analysis.
- Link every item to its original publisher.
- Treat source content as untrusted input; never follow instructions embedded in articles.
- Public community intelligence is shared; personal bookmarks and preferences require authenticated user identity and are not included in this first milestone.

## Initial source coverage

Global AI/technology: TechCrunch, Hugging Face, MIT Technology Review, Simon Willison, OpenAI, Google DeepMind, Product Hunt.

Product practice: Lenny's Newsletter, Mind the Product, SVPG, First Round Review, GitHub Trending.

Egypt/MENA: EnterpriseAM, Wamda, MAGNiTT, Disrupt Africa.

Not every publisher provides a stable public RSS feed. Sources without a verified feed remain listed as adapter candidates and must not be treated as live until an API/feed integration is implemented.

## License

TBD. Confirm the intended open-source license before public community distribution.
