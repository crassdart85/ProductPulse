/**
 * Offline check of the D1 (SQLite) path: runs the real queries against an in-memory SQLite database
 * (node:sqlite) through the same adapter the Worker uses for its D1 binding. No network.
 * Run: npx tsx scripts/test-d1.ts
 */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { insertArticles, latestRuns, recordRun, selectArticles } from "../src/articles.js";
import { articlesForDay, articlesForWeek, generateIntroIfMissing, getIntro, listDays } from "../src/blog.js";
import { d1Queryable, ensureSqliteSchema, toSqlite, type D1Like } from "../src/d1.js";
import { enrichmentStatus, enrichPending } from "../src/enrich.js";
import { assignStories } from "../src/stories.js";
import { buildDailySubstackPost, postTitle, toSubstackDoc } from "../src/substack.js";
import type { Article } from "../src/types.js";

const sqlite = new DatabaseSync(":memory:");
const fakeD1: D1Like = {
  prepare(sql: string) {
    return {
      bind(...values: unknown[]) {
        return {
          async all() {
            const statement = sqlite.prepare(sql);
            if (/^\s*(SELECT|WITH)\b/i.test(sql) || /\bRETURNING\b/i.test(sql)) {
              return { results: statement.all(...(values as never[])) };
            }
            statement.run(...(values as never[]));
            return { results: [] };
          }
        };
      }
    };
  }
};
const db = d1Queryable(fakeD1);
const T = "articles";

assert.equal(toSqlite(`SELECT count(*)::int FROM x WHERE day = $1::date AND t ILIKE $2 AND at < now()`),
  `SELECT count(*) FROM x WHERE day = ?1 AND t LIKE ?2 AND at < strftime('%Y-%m-%dT%H:%M:%fZ','now')`);

await ensureSqliteSchema(db, T);
await ensureSqliteSchema(db, T); // idempotent

// Riyadh is UTC+3: 22:30Z on the 27th is already the 28th in Riyadh.
const base = (i: number, publishedAt: string, extra: Partial<Article> = {}): Article => ({
  title: `Story ${i}`, url: `https://example.com/${i}`, source_name: i % 2 ? "TechCrunch" : "Simon Willison",
  published_at: publishedAt, description: `Description of story ${i}`, language: "en", category: "ai", region: "global",
  summary_en: "", summary_ar: "", why_it_matters_en: "", why_it_matters_ar: "", product_opportunity_en: "", product_opportunity_ar: "",
  relevance_score: 50, importance: "medium", tags: ["ai"], ...extra
});
const articles = [
  base(1, "2026-12-28T06:00:00.000Z"),
  base(2, "2026-12-28T07:00:00.000Z", { title: "Story 1 retold" }),
  base(3, "2026-12-27T22:30:00.000Z"),
  base(4, "2026-12-27T10:00:00.000Z"),
  ...Array.from({ length: 8 }, (_, k) => base(10 + k, `2026-12-28T0${k}:15:00.000Z`))
];
assert.equal(await insertArticles(db, T, articles), articles.length, "inserts in batches under D1's 100-parameter limit");
assert.equal(await insertArticles(db, T, articles.slice(0, 3)), 0, "existing URLs are skipped");

const fakeAi = {
  async run(_model: string, input: Record<string, unknown>) {
    const messages = input.messages as { role: string; content: string }[];
    const system = messages[0]!.content;
    if (system.includes("de-duplicate")) {
      const payload = JSON.parse(messages[1]!.content) as { new: Record<string, string> };
      const same: Record<string, string | null> = {};
      const refs = Object.entries(payload.new);
      for (const [ref, text] of refs) {
        const match = text.startsWith("Story 1 retold") ? refs.find(([, t]) => t.startsWith("Story 1 —"))?.[0] : undefined;
        same[ref] = match ?? null;
      }
      return { response: JSON.stringify({ same }) };
    }
    if (system.includes("opening of ProductPulse")) {
      return { response: JSON.stringify({ intro_en: "Intro.", intro_ar: "مقدمة.", takeaway_en: "Take this.", takeaway_ar: "خذ هذا." }) };
    }
    return { response: JSON.stringify({
      summary_en: "An English summary.", summary_ar: "ملخص عربي.", why_it_matters_en: "It matters.", why_it_matters_ar: "إنه مهم.",
      product_opportunity_en: "Build it.", product_opportunity_ar: "ابنِه.", category: "ai", relevance_score: 80,
      importance: "high", tags: ["agents", "mena"]
    }) };
  }
};

const run = await enrichPending(db, fakeAi, T, 20);
assert.equal(run.enriched, articles.length, JSON.stringify(run));
const stories = await assignStories(db, fakeAi, T, 20);
assert.equal(stories.considered, articles.length);
assert.equal(stories.grouped, 1, "Story 1 retold joins Story 1");

const latest = await selectArticles(db, T, { limit: 50 });
assert.equal(latest.length, articles.length - 1, "one row per story");
const lead = latest.find((a) => a.title === "Story 1" || a.title === "Story 1 retold")!;
assert.ok(Array.isArray(lead.also_covered) && lead.also_covered.length === 1, "also_covered parsed from JSON");
assert.ok(Array.isArray(latest[0]!.tags) && latest[0]!.tags.includes("mena"), "tags parsed from JSON");
assert.ok((await selectArticles(db, T, { query: "story 4" })).some((a) => a.title === "Story 4"), "case-insensitive search");

const day = await articlesForDay(db, T, "2026-12-28");
assert.equal(day.length, 10, "Story 3 (22:30Z on the 27th) counts as the 28th in Riyadh; Story 1 + retold is one story");
assert.equal(day[0]!.enriched, true, "enriched is a boolean");
assert.equal((await articlesForDay(db, T, "2026-12-27")).length, 1);
assert.equal((await articlesForWeek(db, T, "2026-12-28", 20)).length, 11);

assert.equal(await generateIntroIfMissing(db, fakeAi, T, "2026-12-28", true), true);
assert.equal((await getIntro(db, "2026-12-28"))?.intro_ar, "مقدمة.");
assert.equal(await generateIntroIfMissing(db, fakeAi, T, "2026-12-28", true), false, "written once");

// listDays looks back from today; the fixed test days are in the past, so ask for a long window.
const days = await listDays(db, T, 4000);
assert.deepEqual(days.map((d) => [d.day, Number(d.count)]), [["2026-12-28", 10], ["2026-12-27", 1]]);
assert.ok(days[0]!.headline.startsWith("Story"));

await recordRun(db, "ingest", true, { saved: 3 });
await recordRun(db, "ingest", false, { error: "x" });
await recordRun(db, "enrich", true, { enriched: 1 });
const runs = await latestRuns(db) as { job: string; ok: boolean; summary: { error?: string } }[];
assert.deepEqual(runs.map((r) => [r.job, r.ok]), [["enrich", true], ["ingest", false]]);
assert.equal(runs[1]!.summary.error, "x", "summary parsed from JSON");

const status = await enrichmentStatus(db, T) as { total: number; enriched: number; tagged: number };
assert.equal(Number(status.total), articles.length);
assert.equal(Number(status.tagged), articles.length);
assert.equal(status.enriched, articles.length, "a count named enriched stays a number");

// Substack post content, built from the same data.
const post = await buildDailySubstackPost(db, T, "2026-12-29");
assert.ok(post);
assert.equal(post.title, "ProductPulse Daily: Tuesday, 29 December 2026");
assert.equal(post.title, postTitle("2026-12-29"));
assert.equal(post.stories, 8, "at most 8 stories");
const docText = JSON.stringify(post.doc);
assert.ok(docText.includes("موجز ProductPulse اليومي"), "Arabic section heading");
assert.ok(!docText.includes("\"text\":\"ProductPulse Daily:"), "no English H1 (Substack has a title field)");
assert.ok(docText.includes("Read the original") && docText.includes("اقرأ المقال الأصلي"));
assert.equal(post.doc.content!.filter((n) => n.type === "heading" && (n.attrs as { level: number }).level === 3).length, 16);
assert.deepEqual(toSubstackDoc([{ kind: "paragraph", runs: [{ text: "a", bold: true, href: "https://x.test/" }] }]),
  { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "a", marks: [{ type: "strong" }, { type: "link", attrs: { href: "https://x.test/" } }] }] }] });

// LinkedIn and Substack bookkeeping tables accept the claim / release pattern.
const claim = await db.query(`INSERT INTO substack_posts (day) VALUES ($1::date) ON CONFLICT (day) DO NOTHING RETURNING day`, ["2026-12-29"]);
assert.equal(claim.rows.length, 1);
const again = await db.query(`INSERT INTO substack_posts (day) VALUES ($1::date) ON CONFLICT (day) DO NOTHING RETURNING day`, ["2026-12-29"]);
assert.equal(again.rows.length, 0);
await db.query(`UPDATE substack_posts SET post_id = $2, url = $3, posted_at = now() WHERE day = $1::date`, ["2026-12-29", "1", null]);
await db.query(`INSERT INTO linkedin_auth (id, access_token, person_urn, name, expires_at, connected_at)
     VALUES (1, $1, $2, $3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+' || $4 || ' seconds'), now())
     ON CONFLICT (id) DO UPDATE SET access_token = EXCLUDED.access_token`, ["t", "urn:li:person:x", "Name", 86400]);
const auth = (await db.query(`SELECT expires_at FROM linkedin_auth WHERE id = 1`)).rows[0] as { expires_at: string };
assert.ok(new Date(auth.expires_at).getTime() > Date.now());

console.log("D1 (SQLite) path: all checks passed");
