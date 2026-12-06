// Local test of story grouping + collapsed queries, with a mock AI that groups by keyword.
// Usage: DATABASE_URL=postgresql://... npx tsx scripts/test-stories.ts   (LOCAL database only)
import pg from "pg";
import { assignStories } from "../src/stories.js";
import { selectArticles, buildBriefing } from "../src/articles.js";
import { articlesForDay, listDays, renderPost } from "../src/blog.js";
import { canonicalUrl } from "../src/feeds.js";

const url = process.env.DATABASE_URL;
if (!url || /neon\.tech/.test(url)) { console.error("LOCAL database only"); process.exit(2); }
const db = new pg.Client({ connectionString: url }); await db.connect();
await db.query("ALTER TABLE articles DROP COLUMN IF EXISTS story_id"); // simulate the live DB before migration

// Fallback path: collapsed query on a DB without story_id must still work.
console.log("fallback rows:", (await selectArticles(db, "articles", { limit: 5 })).length);

const keyOf = (text: string) =>
  /jensen|nvidia.*(senate|testimony|congress|smuggl)/i.test(text) ? "nvidia-testimony" :
  /joint statement|cryptograph/i.test(text) ? "crypto-statement" :
  /air-breathing/i.test(text) ? "air-breathing" : null;
let calls = 0;
const ai = {
  async run(_m: string, input: Record<string, unknown>) {
    calls++;
    const { earlier, new: fresh } = JSON.parse((input.messages as { content: string }[])[1]!.content) as Record<string, Record<string, string>>;
    const same: Record<string, string | null> = {};
    const seen: [string, string][] = Object.entries(earlier!).map(([r, t]) => [r, t]);
    for (const [ref, text] of Object.entries(fresh!)) {
      const k = keyOf(text);
      const match = k ? seen.find(([, t]) => keyOf(t) === k) : undefined;
      same[ref] = match ? match[0] : null;
      seen.push([ref, text]);
    }
    return { choices: [{ message: { content: JSON.stringify({ same }) } }] };
  }
};
let total = { considered: 0, grouped: 0 };
for (let i = 0; i < 5; i++) {
  const r = await assignStories(db, ai, "articles", 30);
  total = { considered: total.considered + r.considered, grouped: total.grouped + r.grouped };
  if (r.considered === 0) break;
}
console.log("assignStories:", total, "AI calls:", calls);

const clusters = (await db.query(`SELECT story_id, count(*)::int n, array_agg(source_name || ': ' || left(title,50)) t
  FROM articles GROUP BY story_id HAVING count(*) > 1 ORDER BY n DESC`)).rows;
console.log("multi-article stories:", JSON.stringify(clusters, null, 1));

const all = await selectArticles(db, "articles", { limit: 100 });
const raw = (await db.query("select count(*)::int n from articles")).rows[0].n;
console.log(`collapsed API: ${all.length} stories from ${raw} articles`);
const nv = all.filter((a) => keyOf(a.title));
for (const a of nv) console.log(" lead:", a.source_name, "|", a.title.slice(0, 60), "| also:", (a.also_covered ?? []).map((o) => o.source).join(", "));
const brief = buildBriefing(nv.slice(0, 2), "en");
console.log("briefing has 'Also covered by':", brief.includes("Also covered by"));

const days = await listDays(db, "articles");
let shown = 0;
for (const d of days) { const arts = await articlesForDay(db, "articles", d.day); shown += arts.length; if (arts.some(a => a.also_covered?.length)) { const html = renderPost(d.day, arts, null, "ar"); console.log(`day ${d.day}: ${arts.length} stories, ar page has 'تغطية أخرى':`, html.includes("تغطية أخرى")); } }
console.log("stories across all day posts:", shown, "(each story on exactly one day; should equal collapsed count)", all.length);

console.log("url cleanup:", canonicalUrl("https://Example.com/a?utm_source=x&id=7&fbclid=y#top"));
await db.end();
