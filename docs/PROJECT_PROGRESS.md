# ProductPulse — Project Progress & Implementation Record

**Repository:** [crassdart85/ProductPulse](https://github.com/crassdart85/ProductPulse)  
**Document date:** 6 December 2026  
**Project status:** Core RSS ingestion is operational; Neon database is populated; standalone Cloudflare Workers dashboard adapter is implemented and CI-verified; Cloudflare/Neon Hyperdrive connection and public deployment remain pending.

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
2. The new Cloudflare Worker entry point, which serves the standalone browser dashboard and read-only API.

The Worker adapter does **not** yet replace or port the full Express MCP server. A Workers-native MCP endpoint still needs to be implemented if the ChatGPT app itself is to be hosted directly on the Worker.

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
- EnterpriseAM
- Wamda
- MAGNiTT
- Disrupt Africa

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

- `worker/index.js` — Cloudflare Worker entry point for health, dashboard API, briefing API, and static dashboard assets.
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
4. `npm run build:worker-assets`

The latest recorded run for the Cloudflare dashboard asset build completed successfully:

- **Workflow run:** [47625217856](https://github.com/crassdart85/ProductPulse/actions/runs/47625217856)
- **Commit:** `4200747`
- **Result:** Success
- **Verified steps:** npm install, TypeScript typecheck, application build, and Worker dashboard asset build.

This is a build/CI verification. It is **not** proof that the Worker has been deployed or that the Cloudflare-to-Neon Hyperdrive connection has been tested in production.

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

### Pending

- [ ] Create the Cloudflare Hyperdrive configuration for Neon.
- [ ] Replace the Hyperdrive ID placeholder in `wrangler.jsonc`.
- [ ] Confirm the Cloudflare account is using the Free plan and that no paid services/add-ons are enabled.
- [ ] Deploy the Worker.
- [ ] Test `/health` on the deployed Worker.
- [ ] Test `/api/dashboard` and confirm articles are returned from Neon.
- [ ] Test the public dashboard in English and Arabic.
- [ ] Verify mobile layout, filters, search, and briefing behavior against live data.
- [ ] Add a Workers-native MCP endpoint if the ChatGPT app itself is to connect to the Worker.
- [ ] Register/configure the public HTTPS MCP endpoint in ChatGPT once available.
- [ ] Add further MENA and product-management source adapters.
- [ ] Decide whether/when to enable AI enrichment.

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

The next implementation sequence is:

1. **Create Hyperdrive:** In Cloudflare, create a Hyperdrive configuration named `productpulse-neon` using the Neon direct connection string. Do not share the connection string in chat.
2. **Set the binding ID:** Replace the placeholder ID in `wrangler.jsonc` with the Hyperdrive configuration ID.
3. **Deploy:** Authenticate Wrangler and deploy the Worker from a local development environment.
4. **Smoke-test:** Check `/health`, then `/api/dashboard`, then open the dashboard.
5. **Validate the product experience:** Confirm the articles loaded, Arabic/English switching, search, region filters, and briefing.
6. **Complete ChatGPT hosting:** Implement and verify a Workers-compatible MCP endpoint before claiming that the public ChatGPT app is live.
7. **Expand sources and intelligence:** Add additional source adapters and only then consider controlled AI enrichment.

---

## 13. Important implementation caveats

- The 15-minute schedule is near-real-time polling; it does not guarantee that every source publishes or updates within 15 minutes.
- The first ingestion's 70 saved articles are a confirmed historical run result, not a guarantee of the current database row count.
- The Cloudflare Worker adapter is a separate runtime target. The existing Express MCP server has not been fully ported to Workers.
- The Worker requires a valid Hyperdrive binding before its database-backed API routes can work.
- A successful GitHub build does not equal a successful Cloudflare deployment.
- Additional sources listed as candidates are not necessarily active.
- AI summaries, Arabic translations, relevance scoring, and product opportunity analysis should not be represented as AI-generated unless an enrichment process has actually run and populated those fields.

**Current milestone:** ProductPulse has a working scheduled RSS-to-Neon ingestion pipeline and a CI-verified standalone dashboard Worker implementation. The next milestone is Cloudflare Hyperdrive configuration, deployment, and live smoke testing.
