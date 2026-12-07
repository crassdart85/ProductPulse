/** Offline check of the LinkedIn post text (no network, fake database and AI). Run: npx tsx scripts/test-linkedin.ts */
import assert from "node:assert/strict";
import { arabicLineOk, buildDailyPost, littleText } from "../src/linkedin.js";

assert.equal(littleText("Hyundai’s (role) #1 @x [a] <b> *c* _d_ ~e~ {f} | g \\"),
  "Hyundai’s \\(role\\) \\#1 \\@x \\[a\\] \\<b\\> \\*c\\* \\_d\\_ \\~e\\~ \\{f\\} \\| g \\\\");

// The owner's rule: Arabic line has no English and no emoji.
assert.ok(arabicLineOk("لو منتجك فيه ذكاء اصطناعي، قول للناس بصراحة إنه ممكن يغلط."));
assert.ok(!arabicLineOk("لو منتجك فيه AI، قول للناس بصراحة."));
assert.ok(!arabicLineOk("الصراحة بتكسب الثقة 😅"));

const articles = Array.from({ length: 6 }, (_, i) => ({
  title: `Story ${i + 1}: AI (beta) for #PMs`, url: `https://example.com/${i}`, source_name: i % 2 ? "TechCrunch" : "Simon Willison",
  why_it_matters_en: "Lowers the barrier to data exploration.", summary_en: "", description: "", enriched: true, also_covered: null
}));
const db = {
  async query(sql: string) {
    if (/FROM blog_days/.test(sql)) {
      return { rows: [{ intro_en: "Today’s briefing explores AI.", intro_ar: "", takeaway_en: "Be transparent about accuracy.", takeaway_ar: "كن شفافًا بشأن دقة نماذج LLM." }] };
    }
    return { rows: articles };
  }
};
const aiReply = (arabic: string) => ({
  async run() {
    return { response: JSON.stringify({
      headline: "AI that admits its limits earns more trust 🚀",
      items: [
        { name: "Pangram", point: "AI detectors aren't infallible, so design for trust" },
        { name: "Datasette Agent", point: "anyone can query data in plain language" },
        { name: "Wrapped copycats", point: "a growth loop any MENA app could ship" }
      ],
      arabic
    }) };
  }
});

// 1. Good AI output.
const good = await buildDailyPost(db as never, "articles", "2026-12-06", aiReply("لو منتجك فيه ذكاء اصطناعي، قول للناس بصراحة إنه ممكن يغلط، الثقة بتيجي من كده."));
assert.ok(good);
assert.equal(good.source, "ai");
assert.equal(good.title, "ProductPulse Daily: Monday, 7 December 2026");
assert.ok(good.arabicIncluded);
assert.ok(!/🚀/.test(good.commentary), "emoji must be removed");
assert.equal((good.commentary.match(/^- /gm) ?? []).length, 3);
assert.ok(good.commentary.includes("{hashtag|\\#|ProductManagement}"));
console.log(good.commentary, "\n");

// 2. AI breaks the Arabic rule, and the stored takeaway has English too: no Arabic line at all.
const bad = await buildDailyPost(db as never, "articles", "2026-12-06", aiReply("استخدم AI بحذر"));
assert.ok(bad && bad.source === "ai" && !bad.arabicIncluded && !bad.commentary.includes("الخلاصة"));

// 3. No AI: built from stored data.
const fallback = await buildDailyPost(db as never, "articles", "2026-12-06");
assert.ok(fallback && fallback.source === "fallback");
assert.ok(fallback.commentary.startsWith("Be transparent about accuracy."));
console.log(fallback.commentary);
console.log("\nOK");
