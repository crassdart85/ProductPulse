# ProductPulse — Project Progress & Implementation Record

**Repository:** [crassdart85/ProductPulse](https://github.com/crassdart85/ProductPulse)  
**Document date:** 6 December 2026  
**Project status:** Core RSS ingestion is operational; Neon database is populated; the Cloudflare Worker now serves the dashboard, read-only API **and a Workers-native MCP endpoint** (verified locally end-to-end); an automated deploy + smoke-test workflow is in place. **The Worker is live at https://productpulse.crassdart.workers.dev** (deployed 6 December 2026 via Cloudflare Workers Builds, live smoke test passed against Neon). Remaining work: ChatGPT registration, UI checks on live data, and more sources.

---

## 1. Project purpose and product direction

ProductPulse is an AI Product Management Intelligence Hub intended to collect and organize relevant developments across:

- Global AI and technology.
- Product management and product strategy.
- Startups, venture activity, and digital business across Egypt and MENA.

The product direction established so far:

- **Name:** ProductPulse.
- **Initial audience:** A team.
- **Longer-term ambition:** A community-oriented intelligence resource.
- **Languages:** English and Arabic.
- **Experience:** A custom dashboard, with an eventual ChatGPT app integration.
- **Editorial depth:** Concise summaries accompanied by why an item matters and potential product opportunities.
- **Collection cadence:** Scheduled RSS polling every 15 minutes. This is near-real-time polling, not instantaneous monitoring.
- **Cost objective:** Keep the first usable version within free tiers and do not introduce paid services without explicit approval.

## 2. Architecture and technology choices

The implementation has been built around the following components:

| Layer | Technology | Current role |
|---|---|---|
| Source collection | RSS feeds | Collect public article metadata and descriptions |
| Scheduled execution | GitHub Actions | Run ingestion on a 15-minute schedule and manually |
| Application/backend | TypeScript, Node.js, Express, MCP | Existing MCP server and ingestion application |
| Persistence | Neon PostgreSQL | Store collected articles and enrichment fields |
| Browser dashboard | HTML, CSS, JavaScript | Bilingual dashboard UI |
| ChatGPT integration | MCP Apps SDK | Existing in-host dashboard resource and MCP tools |
| New standalone hosting target | Cloudflare Workers | Worker adapter for browser dashboard and read-only API |
| Database connectivity for Workers | Cloudflare Hyperdrive | Planned connection between Worker and Neon |

The application has two runtime concerns:

1. The existing Node/Express MCP server, which provides MCP tools and the ChatGPT-oriented app resource.
2. The Cloudflare Worker entry point, which serves the standalone browser dashboard, the read-only API, and the same MCP tools at `/mcp`.

Both runtimes now build their MCP server from one shared, runtime-neutral module (`src/mcp.ts`) and share the article query and briefing logic (`src/articles.ts`). Tool definitions therefore cannot drift between Node and Workers. The Worker is the intended public host for the ChatGPT app; the Node/Express server remains available for local development and container hosting.

## 3. Source coverage

The repository's source configuration distinguishes active RSS candidates from sources that still need dedicated adapters or validation.

### Active RSS sources used in the first ingestion

- TechCrunch
- Hugging Face Blog
- MIT Technology Review
- Simon Willison

### Additional source candidates identified, but not confirmed as active ingestion sources

- Product Hunt
- OpenAI
- Google DeepMind
- Lenny's Newsletter
- Mind the Product
- SVPG
- First Round Review
- GitHub Trending
- Wamda
- MAGNiTT
- Disrupt Africa

EnterpriseAM was enabled in December 2026 through its public RSS feeds for the Egypt edition and the AI + Innovation (MENA) edition, so Egypt and MENA coverage now comes in alongside the global sources.

These additional candidates should not be described as monitored until their feed/API/access method has been implemented and tested. Some may require an API, newsletter adapter, or other permitted integration rather than a simple RSS URL.

## 4. Database: migration from Supabase to Neon

The initial persistence implementation used Supabase. Because the project owner wanted to avoid recurring costs, the selected database for the current prototype became Neon PostgreSQL Free.

### Neon setup completed

- A Neon project named `productpulse` was created.
- The project uses the `production` branch.
- The Neon console showed an AWS Asia Pacific (Singapore) region.
- The Neon database selected in the connection dialog was `neondb`. The database name does not have to match the project name.
- Connection pooling was enabled in the Neon connection dialog.
- The `DATABASE_URL` GitHub Actions repository secret was added by the project owner. The actual connection string is intentionally not recorded in this document or in source control.
- The SQL in `database/schema.sql` was executed in Neon successfully; the Neon console returned **“Statement executed successfully.”**

### Current schema

The schema creates `public.articles` with fields for:

- Article identity, title, URL, source, publication date, and description.
- Detected language, category, and region.
- English and Arabic summaries.
- English and Arabic “why it matters” analysis.
- English and Arabic product opportunity notes.
- Relevance score and importance.
- Tags and creation timestamp.

It also creates indexes for publication date, category, region, and tags, and enforces URL uniqueness.

### Important security note

Database credentials must remain in GitHub Secrets or a managed secret/connection service. They must never be committed to the repository, placed in browser JavaScript, or pasted into public issues or screenshots.

## 5. RSS ingestion: first successful run

The GitHub Actions ingestion workflow was configured to run every 15 minutes and supports manual dispatch.

An initial workflow run failed before ingestion because the workflow requested npm dependency caching while the repository did not have a `package-lock.json` file available for that cache configuration. The workflow was corrected by removing the npm cache setting.

The corrected workflow subsequently completed successfully. The execution log was inspected and confirmed that:

- The Neon database connection worked.
- RSS ingestion completed.
- **70 articles were saved** in the first successful ingestion.
- The log showed feed collection totals of 20 from TechCrunch, 928 from Hugging Face Blog, 10 from MIT Technology Review, and 30 from Simon Willison. These are feed items encountered/available to the ingestion process; they are not the count of newly inserted database rows.
- The successful save count was 70.

This verified the end-to-end scheduled ingestion and persistence path for the current active sources.

## 6. Dashboard implementation

The repository contains a browser dashboard under `web/`, including:

- `web/index.html`
- `web/src/app.js`

The dashboard UI was designed to support:

- English and Arabic.
- Responsive layout.
- Light/dark theme handling.
- Article search.
- Category and region filters.
- Daily briefing presentation.
- Article detail/insight presentation.
- Importance and relevance indicators.
- Product opportunity fields.
- Trending topics.

The dashboard uses the MCP Apps SDK when hosted inside a compatible MCP Apps environment. A standalone browser fallback was added so it can retrieve data from HTTP API routes when no MCP Apps host is available.

When AI-generated summaries are absent, the UI can fall back to the original RSS description. This keeps the dashboard useful without requiring an OpenAI API key.

## 7. Standalone HTTP API added

The Express application was extended with standalone routes:

- `/dashboard` — serves the dashboard HTML.
- `/api/dashboard` — returns read-only article and topic data.
- `/api/briefing` — returns a basic briefing from stored article fields.

The browser does not receive the database connection string; database access remains server-side.

These routes are part of the existing Node/Express application. They are useful for a conventional Node host, but they are not by themselves the Cloudflare Worker deployment.

## 8. Cloudflare Workers preparation

Render was considered but excluded from the preferred deployment path because the project owner previously experienced unexpectedly high hosting costs there.

Cloudflare Workers Free was selected as the next hosting target, subject to checking current plan limits and avoiding paid add-ons.

### Changes committed for the Cloudflare dashboard target

The following files were added or updated:

- `worker/index.ts` — Cloudflare Worker entry point for health, dashboard API, briefing API, MCP endpoint, and static dashboard assets (originally `worker/index.js`; converted to TypeScript when the MCP endpoint was added).
- `scripts/build-worker.mjs` — combines the dashboard HTML template with the bundled dashboard JavaScript and writes the result to `worker/public/index.html`.
- `wrangler.jsonc` — Wrangler configuration for the Worker, static assets, and Hyperdrive binding.
- `package.json` — adds Wrangler and scripts for building/deploying the Worker dashboard.
- `.github/workflows/ci.yml` — adds the Worker dashboard asset build to CI.
- `README.md` — documents the Cloudflare/Hyperdrive deployment approach.

### Worker routes

The Worker adapter currently defines:

- `/health` — Worker health response.
- `/api/dashboard` — read-only article and topic data from Neon.
- `/api/briefing` — a text briefing from stored article fields.
- `/` and `/dashboard` — serve the static dashboard asset.
- `/mcp` — Workers-native MCP endpoint (Streamable HTTP, stateless) exposing the same seven tools and the dashboard app resource as the Node server. CORS is enabled for this route so browser-based MCP clients and inspectors can connect.

### Database connection design

The Worker uses a Cloudflare Hyperdrive binding named `HYPERDRIVE`. Hyperdrive is intended to connect the Worker to the existing Neon PostgreSQL database.

The current `wrangler.jsonc` contains a placeholder Hyperdrive ID:

`REPLACE_WITH_CLOUDFLARE_HYPERDRIVE_ID`

That placeholder must be replaced with the actual Hyperdrive configuration ID after it has been created in Cloudflare.

The intended setup is:

1. Create a Cloudflare Hyperdrive configuration for the Neon database.
2. Use the Neon direct (non-pooled) connection string as the origin connection because Hyperdrive provides its own pooling.
3. Keep the database credentials stored in Cloudflare's managed Hyperdrive configuration.
4. Copy only the Hyperdrive configuration ID into `wrangler.jsonc`.
5. Deploy the Worker.

Do not put the Neon password or full connection string into `wrangler.jsonc`, GitHub commits, or browser assets.

## 9. CI/build verification

The GitHub Actions CI workflow has been extended to run:

1. `npm install`
2. `npm run typecheck`
3. `npm run build`
4. `npm run build:worker-assets` (since the MCP endpoint work: `npm run check:worker`, which builds the assets and runs `wrangler deploy --dry-run` to prove the Worker bundles)

`npm run typecheck` now also type-checks the Worker (`tsconfig.worker.json`).

The latest recorded run for the Cloudflare dashboard asset build completed successfully:

- **Workflow run:** [47625217856](https://github.com/crassdart85/ProductPulse/actions/runs/47625217856)
- **Commit:** `4200747`
- **Result:** Success
- **Verified steps:** npm install, TypeScript typecheck, application build, and Worker dashboard asset build.

This is a build/CI verification. It is **not** proof that the Worker has been deployed or that the Cloudflare-to-Neon Hyperdrive connection has been tested in production.

## 9a. Worker MCP endpoint and deploy pipeline (6 December 2026)

### Workers-native MCP endpoint

- `src/mcp.ts` — runtime-neutral MCP server factory (`createProductPulseServer`) with all seven tools: `open_productpulse_dashboard`, `get_dashboard_data`, `get_latest_news`, `search_intelligence`, `get_daily_briefing`, `get_trending_topics`, `list_sources`, plus the `ui://productpulse/dashboard-v1.html` app resource.
- `src/articles.ts` — shared, validated article query (`selectArticles`), trending-topic counting, and bilingual briefing builder.
- The Worker builds a fresh MCP handler per request and opens one short-lived PostgreSQL connection per tool call through Hyperdrive.
- Side fix: the Express `/api/briefing` route previously emitted literal `\n` sequences instead of line breaks; it now uses the shared briefing builder.

### Local end-to-end verification

The Worker was run with `wrangler dev` against a local PostgreSQL 16 database loaded with `database/schema.sql` and two test articles (Hyperdrive in local mode). All checks passed:

- `/health`, `/api/dashboard` (including region filter), `/api/briefing` in Arabic, and `/` (dashboard HTML).
- MCP `initialize`, `tools/list` (7 tools), `tools/call` for `search_intelligence`, `get_latest_news`, and `get_daily_briefing` (Arabic), `resources/read` for the dashboard resource, and the CORS preflight.

The Node/Express server was re-tested the same way after the refactor. This is a local verification; it is **not** a production deployment and did not touch the Neon database.

### Automated deploy and smoke test

- `.github/workflows/deploy-worker.yml` — on push to `main` (Worker-related paths) or manual dispatch: typecheck, inject the Hyperdrive ID, `wrangler deploy`, then run the smoke test against the deployed URL. If the Cloudflare secrets/variables are not set yet, it skips with a notice instead of failing.
- `scripts/smoke-test.mjs` — reusable smoke test (health, Neon-backed API, Arabic briefing, dashboard HTML, MCP initialize/tools/call/resource). Can also be run by hand: `node scripts/smoke-test.mjs https://<worker-url>`.

## 9b. AI enrichment on Workers AI (6 December 2026)

Live testing through the Claude connector showed three gaps, all caused by AI enrichment never having run: Arabic briefings contained English article text, "why it matters" / "product opportunity" were empty, and trending topics returned nothing because no article had tags.

Fix:

- **Engine:** Cloudflare Workers AI, model `@cf/google/gemma-4-26b-a4b-it` (strong multilingual/Arabic support, among the lowest neuron rates). It uses the account's free allocation of 10,000 neurons/day. On Workers Free this cannot be exceeded: further calls fail until 00:00 UTC, with no charge. No API key is stored anywhere. Estimated cost is about 30 neurons per article, so roughly 300+ articles/day.
- **Where it runs:** the Worker's cron trigger (`*/15 * * * *`) via `scheduled()` in `worker/index.ts`. Each run enriches up to `ENRICH_BATCH_SIZE` (6) un-enriched articles, newest first, through Hyperdrive.
- **What it fills:** `summary_en`, `summary_ar`, `why_it_matters_en/ar`, `product_opportunity_en/ar`, `category`, `relevance_score`, `importance`, `tags`.
- **Bookkeeping:** new columns `enriched_at`, `enrich_attempts`, `enrich_model`. The Worker adds them automatically (`ADD COLUMN IF NOT EXISTS`), so no manual SQL is needed. An article is retried up to 3 times. When the daily allocation runs out, the batch stops without consuming attempts.
- **Free tags at ingestion:** `src/ingest.ts` now stores publisher RSS categories as normalized tags and detects language from the title. Trending topics therefore work even before AI runs.
- The ingestion job no longer writes the "AI enrichment is not configured" placeholder, and existing placeholders are cleared.
- The OpenAI path in `src/ingest.ts` still works if `OPENAI_API_KEY` is set, but it is no longer needed and stays off under the cost policy.
- Verified locally with a mocked AI binding against PostgreSQL (`scripts/test-enrich.ts`): fields written, tags normalized, quota exhaustion handled.
- First live run enriched only 1 of 6 articles. The job had been started with `ctx.waitUntil()`, which Cloudflare cuts off about 30 s after the handler returns. It is now awaited directly, since cron invocations may run up to 15 minutes.
- Second issue: some replies came back with no JSON ("No JSON object in model output"). Gemma 4 is a reasoning model and was spending its token budget before answering. Fix: request `response_format: json_object` (with a fallback if unsupported), raise `max_completion_tokens` to 3000, and read JSON from reasoning fields or content parts. Failures now store `finish_reason` and lengths for diagnosis. After the fix, runs complete 6/6 with no errors.
- Observed throughput: about 45 s per article (reasoning), so 6 articles per 15-minute run, or about 24/hour. The initial 70-article backlog clears in about 3 hours. Neuron use per article is higher than first estimated because of reasoning tokens. If the daily free allocation runs out, the batch stops cleanly and resumes after 00:00 UTC.
- Live quality check through the Claude connector (6 December, 10:20 UTC): fluent Modern Standard Arabic summaries, specific "why it matters", product opportunities only where the article supports one, and trending topics populated (e.g. ai-security, cryptography).
- `GET /api/enrichment` gives a read-only progress summary: totals, enriched, pending, gave up, tagged, last run, and grouped recent errors (stored in the new `enrich_error` column).

## 9c. Claude connector and plugin (6 December 2026)

- The MCP endpoint is added to the owner's Claude account as a custom connector (`https://productpulse.crassdart.workers.dev/mcp`), and all seven tools were verified from Claude. Claude labels it "not reviewed by Anthropic", which is normal for any custom connector.
- `plugin/` is a Claude plugin for the plugin directory: `.claude-plugin/plugin.json` (remote HTTP MCP server, MIT license, icon, `privacyPolicyUrl`), a 1024×1024 icon, and a `productpulse-briefing` skill telling Claude which tool to use and how to present results. `claude plugin validate plugin` passes. In the directory submission, set **Plugin path** to `plugin`.
- `LICENSE` (MIT) added at the repository root.
- A bilingual privacy policy is served at https://productpulse.crassdart.workers.dev/privacy (no accounts, cookies or analytics; Cloudflare processes standard request data; only public article text is sent to Workers AI).

## 9d. Ingestion schedule (moved to Cloudflare)

The `*/15` GitHub Actions schedule never fired after the workflow was added: only two manual runs existed by 10:00 UTC. A manual run at 09:55 UTC succeeded; it saved 0 rows because no feed had new items. The schedule was moved to off-peak minutes (`7,22,37,52 * * * *`), because GitHub delays or drops schedules on busy minutes. Scheduled runs still did not appear, so ingestion moved into the Worker:

- `src/feeds.ts`: a dependency-free RSS 2.0/Atom reader built for the Workers CPU budget. It reads only the start of each feed (stopping once 20 items are complete, at most 400 KB) and parses with regular expressions. On saved copies of all four live feeds it returns the same URLs and titles as `rss-parser`, in 0.4–2 ms per feed (`scripts/test-feeds.ts`).
- The Worker cron `7,22,37,52 * * * *` runs ingestion; `*/15 * * * *` runs AI enrichment. Separate schedules give each invocation its own CPU budget. One failing feed never stops the others, and existing URLs are skipped (`ON CONFLICT DO NOTHING`).
- Publisher categories become tags at ingestion, and language is detected from the title.
- `insertArticles` in `src/articles.ts` is now shared by the Worker and the Node ingestion script.
- Tested end to end against local PostgreSQL with the live feeds (`scripts/test-ingest.ts`): 70 collected and saved on the first run, 0 duplicates saved on the second.
- The first Worker ingestion slot (11:07 UTC) left no trace, while the enrichment run at 11:03 was recorded. The most likely cause is the run being killed by the Workers Free CPU limit while fetching and parsing all four feeds in one invocation. Changes: each ingestion run now handles **one source, in rotation** (each source is checked about hourly with 4 slots per hour), reads at most 150 KB per feed, and writes an `ingest-start` record before doing any work, so a killed run is visible in `lastRuns`.
- `.github/workflows/ingest.yml` is now manual-only, kept for backfills and the optional OpenAI path.
- `/api/enrichment` also reports `last_article_added_at` and `lastRuns`, the latest run of each scheduled job (ingest/enrich) with its result. Runs are recorded in a small `pipeline_runs` table (created automatically, 7 days of history), so the schedule can be verified even when no new articles arrive.

## 9e. Blog (6 December 2026)

An automatic, bilingual blog served by the Worker (`src/blog.ts`). It is free and reuses the existing analysis.

- `/blog` lists the daily briefings (last 30 days). Add `?lang=ar` for Arabic on any blog URL.
- `/blog/YYYY-MM-DD` is one post per day (Riyadh time): an AI editor's intro plus a "PM takeaway of the day", then top stories (enriched, by importance/relevance) and the rest. Articles still waiting for analysis are marked "analysis pending". Arabic pages never show English analysis under Arabic labels.
- `/blog/feed.xml` (and `?lang=ar`) is an RSS 2.0 feed of completed days only (the last 14), with full post HTML, so students can follow it in any reader or by RSS-to-email.
- `/blog/weekly` is a weekly digest of the 8 most important enriched stories of the last 7 days, with a **Copy for Substack** button (copies rich HTML that pastes into the Substack editor with formatting and links).
- `/blog/weekly?lang=both` gives a bilingual digest (English, then Arabic) for a single Substack post.
- `/blog/substack/YYYY-MM-DD` (or `/blog/substack/yesterday`) gives a Substack-ready copy of one day's briefing (the top 8 analysed stories plus the day's intro); `?lang=both` makes it bilingual.
- **First Substack post published** on 6 December 2026, 15:03 Riyadh: https://productpulsemena.substack.com/p/productpulse-weekly-6-december-2026 (bilingual welcome plus the weekly digest, with subscribe buttons).
- **Daily routine:** a scheduled task at 09:30 Cairo time builds the bilingual daily post on Substack from `/blog/substack/yesterday?lang=both` and, since 7 December 2026 (owner's decision), publishes it without review and notifies the owner. Title format: "ProductPulse Daily: <publication date>" (English only; Arabic in the subtitle). It drives the Claude desktop app's browser, so the owner's PC must be awake at that time.
- **Substack:** publication **ProductPulse by Moatasem** at https://productpulsemena.substack.com was created on 6 December 2026 (`productpulse` was taken). Weekly posts are drafted from `/blog/weekly?lang=both` and published by the owner.
- Editor's intros are stored in `blog_days` (created automatically). The enrichment cron writes at most one per run for the last 3 completed days: yesterday's waits until its articles are analysed, or until noon Riyadh time.
- Pages are cached (5 min for today, 1 h for past days) to stay well within free limits. All article text is HTML-escaped (verified with injected markup) and links are restricted to http(s).
- Checked locally with Playwright screenshots (desktop English, mobile Arabic RTL, weekly page); the feed validates as XML.

## 9g. Daily LinkedIn post (7 December 2026)

The Worker posts yesterday's briefing to the owner's **personal LinkedIn profile** every day at 07:30 UTC (09:30 Cairo in winter, 10:30 in summer). No computer needs to be on (`src/linkedin.ts`).

- Post style (owner's choice, 7 Dec 2026): one-line English lesson (from the PM takeaway); "Yesterday's signals for PMs:" with 3 lines "- Name: what it means" (≤12 words); one **Egyptian-colloquial Arabic** line ("الخلاصة: …") with names in Arabic letters, **no English words and no emoji/icons**; the link to `/blog/YYYY-MM-DD` (shown as a link card); #ProductManagement #AI #MENA. The short lines are written by Workers AI at posting time; the Arabic line is checked in code (no Latin letters, emoji removed) and dropped rather than posted if it breaks the rule. If the AI step fails, the post is built from stored titles and the stored takeaway.
- Uses LinkedIn's official Posts API (`POST /rest/posts`). The monthly `LinkedIn-Version` is found automatically (newest accepted of the last 10 months) unless `LINKEDIN_API_VERSION` pins one.
- Each day is posted once: `linkedin_posts` (created automatically) claims the day before posting and releases it if LinkedIn rejects the post. Results appear as job `linkedin` in `/api/enrichment` → `lastRuns`.
- Admin routes (need `?key=` or header `x-admin-key` = `LINKEDIN_ADMIN_KEY`; wrong key → 404): `GET /linkedin/connect` (one-time LinkedIn sign-in), `GET /linkedin/status`, `GET /linkedin/preview[?day=YYYY-MM-DD]`, `POST /linkedin/post[?day=…&force=1]`. `/linkedin/callback` is protected by a signed, 10-minute OAuth state.
- The token is stored in `linkedin_auth` (Neon). LinkedIn gives ≈60-day tokens with no refresh for this product, so the owner reconnects about every 2 months (`/linkedin/status` shows `daysLeft`). `LINKEDIN_ENABLED=false` pauses posting.
- Offline test: `npx tsx scripts/test-linkedin.ts`.

## 9f. Duplicate stories (6 December 2026)

Before this change, only exact duplicates were blocked (unique URL, `#fragment` removed). A check of the live data found the same news reported several times: Nvidia/Jensen Huang's Senate testimony 5–6×, the OpenAI–Anthropic cryptography statement 3×, and the air-breathing satellites story 2× (an article plus a newsletter roundup). These repeats appeared in briefings and Substack posts.

Fix:

- **URL cleanup** (`canonicalUrl` in `src/feeds.ts`, also used by the Node ingestion): tracking parameters (`utm_*`, `fbclid`, `gclid`, …) and fragments are removed and the host is lowercased, so the same page is stored once.
- **Story grouping** (`src/stories.ts`): the enrichment cron makes ONE Workers AI call per batch (up to 30 newly analysed articles). It compares them with the previous 3 days' articles and assigns a shared `story_id` when they report the same specific event. Related but different events (e.g. two different Nvidia stories) stay separate, and when unsure the model answers "no match". Chained matches are resolved safely.
- **One story, many sources** everywhere readers see articles: the API/dashboard, MCP tools, briefings, the blog, RSS, the weekly digest and the Substack pages. They show the lead article (analysed first, then importance, relevance, original reporting before roundup/"Quoting" posts) plus an **"Also covered by"** line (`تغطية أخرى` in Arabic), grouped per publisher (e.g. "TechCrunch ×3"). On the blog, each story appears only on the day it first broke.
- New column `story_id` (plus index) is added automatically; queries fall back safely on databases that predate it. `/api/enrichment` reports story statistics.
- First live runs: with 30 articles per call, and later with 10, the reasoning model (Gemma 4) sometimes used its whole output budget on reasoning (finish=length, about 18k characters of reasoning, empty answer). Grouping now uses a fast non-reasoning model, `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, with batches of 10 (up to 3 per run). Analysis keeps using Gemma 4.
- Local test against the real articles (`scripts/test-stories.ts`): the three known clusters were grouped (72 articles → 66 stories), roundups never led a story, and every story appeared on exactly one blog day.

## 10. Current status — completed vs pending

### Completed

- [x] ProductPulse repository created and connected to GitHub.
- [x] Initial MCP/Node application scaffold.
- [x] RSS source configuration for four active sources.
- [x] GitHub Actions ingestion workflow with 15-minute schedule and manual trigger.
- [x] Supabase persistence replaced by Neon PostgreSQL in the ingestion application.
- [x] Neon project created.
- [x] GitHub repository secret `DATABASE_URL` added by the owner.
- [x] Neon schema executed successfully.
- [x] First successful ingestion completed.
- [x] 70 articles saved in the first successful ingestion.
- [x] Bilingual dashboard UI implemented.
- [x] Standalone Express dashboard and read-only API routes added.
- [x] Cloudflare Worker dashboard adapter added.
- [x] Worker asset build added to CI.
- [x] Latest recorded CI run for the Worker asset build passed.
- [x] Workers-native MCP endpoint implemented (`/mcp`), sharing tool code with the Node server.
- [x] Worker (dashboard, API, MCP) verified end-to-end locally against PostgreSQL via `wrangler dev`.
- [x] Deploy + smoke-test GitHub Actions workflow added.
- [x] CI extended with Worker typecheck and `wrangler deploy --dry-run`.

### Pending

- [x] Cloudflare Hyperdrive configuration for Neon created (ID `f859bb1faffa49708c15011325dd4864`, direct Neon connection string, caching on) and set in `wrangler.jsonc`.
- [x] Repository connected to the `productpulse` Worker with Cloudflare Workers Builds (chosen instead of an API token + GitHub Actions secrets). `wrangler.jsonc` `build.command` generates the dashboard assets before every deploy.
- [ ] **Owner:** Confirm the Cloudflare account is using the Free plan and that no paid services/add-ons are enabled.
- [x] First live deployment via Workers Builds — https://productpulse.crassdart.workers.dev (commit `a9929da`). The first build attempt failed because the dashboard assets were not generated; fixed by the wrangler build hook.
- [x] Live smoke test passed (8/8): `/health`, `/api/dashboard` returned real Neon articles, Arabic briefing, dashboard HTML, MCP initialize, 7 tools, `get_latest_news`, dashboard resource.
- [ ] Test the public dashboard in English and Arabic.
- [ ] Verify mobile layout, filters, search, and briefing behavior against live data.
- [ ] Confirm the `/mcp` route stays within the Workers Free 10 ms CPU limit under real traffic (watch Cloudflare's Worker metrics for CPU-limit errors).
- [ ] Register the MCP endpoint `https://productpulse.crassdart.workers.dev/mcp` in ChatGPT.
- [x] Registered as a custom connector in Claude and verified with live tool calls.
- [x] Claude plugin (`plugin/`) passes validation; license, icon and privacy policy added.
- [x] Plugin submitted to the Claude plugin directory on 6 December 2026 (plugin path `plugin`, tracking `main`, auto-publish off). Status: waiting for the security scan, then review. After publication, connect the Claude GitHub App on the plugin page so pushes are picked up in minutes.
- [ ] Confirm the first scheduled ingestion run from the Worker cron (check `last_article_added_at` on `/api/enrichment`).
- [ ] Add further MENA and product-management source adapters.
- [x] AI enrichment enabled on Cloudflare Workers AI free allocation (Gemma 4), running from the Worker cron. Verify the first live enriched articles.

## 11. Cost-control policy

The design goal is a zero-cost prototype, but no deployment should be described as guaranteed free indefinitely. Provider limits, pricing, and product terms can change.

Current cost-control decisions:

- Keep Neon on its Free plan.
- Use GitHub Actions within the available free allowance.
- Do not use Render for this project.
- Use Cloudflare Workers Free as the preferred hosting target.
- Do not enable paid AI enrichment by default.
- Do not add a paid Cloudflare plan, paid database tier, or other paid add-on without explicit approval.
- Check the current provider dashboard and usage before enabling or deploying additional services.
- Prefer hard free-tier limits that stop or reject work over automatic paid upgrades where the provider supports that behavior.

OpenAI API usage is billed separately from a ChatGPT subscription. AI enrichment is therefore optional and is not required for basic RSS ingestion or the non-AI dashboard.

## 12. Recommended next steps

1. ~~Create Hyperdrive~~, ~~connect the repo to Workers Builds~~, ~~deploy~~, ~~smoke-test~~ (all done 6 December 2026).
2. **Validate the product experience:** Open https://productpulse.crassdart.workers.dev and check Arabic/English switching, search, region filters, briefing, and mobile layout.
3. **Connect ChatGPT:** Register `https://productpulse.crassdart.workers.dev/mcp` as the app's MCP endpoint and test the tools and dashboard widget in ChatGPT.
4. **Watch CPU limits:** Check the Worker's metrics for CPU-limit errors on `/mcp` (Workers Free: 10 ms CPU per request).
5. **Expand sources and intelligence:** Add more source adapters, then decide on controlled AI enrichment.

Deployment method: Cloudflare Workers Builds (Git integration) deploys every push to `main`; no API token is stored anywhere. The GitHub Actions deploy workflow is kept as a manual-only alternative.

---

## 13. Important implementation caveats

- The 15-minute schedule is near-real-time polling; it does not guarantee that every source publishes or updates within 15 minutes.
- The first ingestion's 70 saved articles are a confirmed historical run result, not a guarantee of the current database row count.
- The Worker and the Express server are separate runtimes that share the same MCP tool code. The Worker `/mcp` endpoint has been verified locally only until the first live deployment's smoke test passes.
- The Worker `/mcp` endpoint has no authentication; it exposes only read-only, already-public article data. Add authentication before exposing anything user-specific (e.g. bookmarks).
- The Worker requires a valid Hyperdrive binding before its database-backed API routes can work.
- A successful GitHub build does not equal a successful Cloudflare deployment.
- Additional sources listed as candidates are not necessarily active.
- AI summaries, Arabic translations, relevance scoring, and product opportunity analysis should not be represented as AI-generated unless an enrichment process has actually run and populated those fields.

**Current milestone:** ProductPulse is live: scheduled RSS-to-Neon ingestion, plus a Cloudflare Worker at https://productpulse.crassdart.workers.dev serving the dashboard, read-only API, and MCP endpoint, deployed automatically from `main`. The next milestone is ChatGPT registration and live UI validation.

## Cloudflare D1 stand-in and server-side Substack post (29 December 2026)

- **Why:** Neon's free plan ran out of its monthly compute allowance on 27 December 2026 (Neon's alert email), so every database call failed and the daily posts stopped.
- **D1:** the Worker can now run on Cloudflare D1 (SQLite) through the same queries (`src/d1.ts` translates the Postgres-specific parts; the few queries that need real SQLite syntax branch on `isSqlite`). `DB_PRIMARY` selects the database: `neon`, `d1`, or `auto` (Neon, falling back to D1 when Neon fails). Without a `d1_databases` binding named `DB` the Worker always uses Neon. D1 creates its tables on first use. Offline check: `npx tsx scripts/test-d1.ts`.
- **Plan:** run on D1 until Neon's allowance resets, then switch back to Neon, copy the articles collected in D1 into Neon, keep D1 as a backup (`auto`), and reduce how often Neon is woken.
- **Substack:** the 07:00 UTC enrichment run (09:00 Cairo in winter, 10:00 Riyadh) publishes the daily bilingual post (`src/substack.ts`) when `SUBSTACK_ENABLED` is `"true"` and the secret `SUBSTACK_COOKIE` holds the owner's Substack session. Substack has no official API; this uses the editor's web endpoints and stops working when the session expires. Admin routes (same key as LinkedIn): `GET /substack/status`, `GET /substack/preview`, `POST /substack/draft` (unpublished test draft), `POST /substack/post`. The desktop routine at 09:30 Cairo stays as a fallback: it skips the day when the post is already published.
- **LinkedIn on D1:** the LinkedIn connection is stored in the database, so on D1 it needs one reconnect at `/linkedin/connect?key=…`.
