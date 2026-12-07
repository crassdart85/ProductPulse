/** Offline check of the LinkedIn post text (no network, fake database). Run: npx tsx scripts/test-linkedin.ts */
import assert from "node:assert/strict";
import { buildDailyPost, littleText } from "../src/linkedin.js";

assert.equal(littleText("Hyundai’s (role) #1 @x [a] <b> *c* _d_ ~e~ {f} | g \\"),
  "Hyundai’s \\(role\\) \\#1 \\@x \\[a\\] \\<b\\> \\*c\\* \\_d\\_ \\~e\\~ \\{f\\} \\| g \\\\");

const articles = Array.from({ length: 6 }, (_, i) => ({
  title: `Story ${i + 1}: AI (beta) for #PMs`, url: `https://example.com/${i}`, source_name: i % 2 ? "TechCrunch" : "Simon Willison",
  enriched: true, also_covered: null
}));
const db = {
  async query(sql: string) {
    if (/FROM blog_days/.test(sql)) return { rows: [{ intro_en: "Today’s briefing explores AI.", intro_ar: "", takeaway_en: "Be transparent about accuracy.", takeaway_ar: "" }] };
    return { rows: articles };
  }
};
const post = await buildDailyPost(db as never, "articles", "2026-12-06");
assert.ok(post);
assert.equal(post.title, "ProductPulse Daily: Monday, 7 December 2026");
assert.equal(post.url, "https://productpulse.crassdart.workers.dev/blog/2026-12-06");
assert.ok(post.commentary.length <= 3000);
assert.equal((post.commentary.match(/^• /gm) ?? []).length, 5);
assert.ok(post.commentary.includes("{hashtag|\\#|ProductManagement}"));
assert.ok(!/(^|[^\\])[()]/.test(post.commentary.replace(/\{hashtag\|\\#\|\w+\}/g, "")), "unescaped parentheses");
console.log(post.commentary);
console.log("\nOK");
