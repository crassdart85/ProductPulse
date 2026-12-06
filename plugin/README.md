# ProductPulse plugin

Connects Claude to the ProductPulse MCP server (`https://productpulse.crassdart.workers.dev/mcp`) and adds a `productpulse-briefing` skill that guides Claude on which tool to use and how to present results.

- **Tools (read-only):** `get_daily_briefing`, `search_intelligence`, `get_latest_news`, `get_trending_topics`, `list_sources`, `get_dashboard_data`, `open_productpulse_dashboard`
- **Data:** public article metadata from publisher RSS feeds, plus AI-generated English/Arabic analysis (Cloudflare Workers AI). No user data is collected or stored. The server has no authentication and exposes only public, read-only information.
- **Source:** the server code lives in this repository (`worker/`, `src/`).

In the plugin directory submission, set **Plugin path** to `plugin`.
