# ProductPulse

**Bilingual (English / العربية) intelligence for AI, technology, product management and Egypt/MENA startups.**

ProductPulse watches public tech and product news, then adds a product manager's lens to every article: a short summary in English and Arabic, *why it matters*, and the product opportunity it opens, especially for the MENA market.

## What you can ask

- "Give me today's ProductPulse briefing."
- "أعطني موجز اليوم من ProductPulse بالعربية"
- "Search ProductPulse for AI agents."
- "What's trending in AI and product this week?"
- "Any product opportunities for MENA startups in today's news?"
- "Which sources does ProductPulse cover?"

## Tools

All tools are **read-only**.

| Tool | What it does |
|---|---|
| `get_daily_briefing` | Briefing of the latest articles in English or Arabic |
| `search_intelligence` | Keyword search across titles, descriptions and EN/AR summaries |
| `get_latest_news` | Latest articles, filterable by category (`ai`, `technology`, `product`, `startup`) and region (`global`, `mena`, `egypt`) |
| `get_trending_topics` | Most frequent topics across recent articles |
| `list_sources` | Publishers covered and which ones are active |
| `open_productpulse_dashboard` / `get_dashboard_data` | Interactive dashboard, where the client supports MCP apps |

The plugin also includes a **ProductPulse briefing** skill that helps Claude pick the right tool and present results with publisher links.

## How it works

- Public RSS feeds are collected on a schedule (currently TechCrunch, Hugging Face, MIT Technology Review and Simon Willison, with more MENA sources planned).
- Each article is enriched by AI (Cloudflare Workers AI) with English/Arabic summaries, analysis, importance and tags. **The analysis is machine-generated. Always check the original article through its link.**
- Recent articles may show "analysis pending" for a short while until enrichment runs.

## Privacy

No account, no cookies, no tracking. Your questions are not stored. See the [privacy policy](https://productpulse.crassdart.workers.dev/privacy).

## Links

- Web dashboard: https://productpulse.crassdart.workers.dev
- MCP server: `https://productpulse.crassdart.workers.dev/mcp`
- Source code and issues: https://github.com/crassdart85/ProductPulse
- License: MIT
