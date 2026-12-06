// Local test for the enrichment job with a mocked Workers AI binding.
// Usage: DATABASE_URL=postgresql://... npx tsx scripts/test-enrich.ts
// WARNING: writes enrichment results into the given database. Use a local/test database only.
import pg from "pg";
import { enrichPending, extractJson, normalizeTags, responseText } from "../src/enrich.js";

const url = process.env.DATABASE_URL;
if (!url || /neon\.tech/.test(url)) {
  console.error("Set DATABASE_URL to a LOCAL test database (refusing to run against Neon).");
  process.exit(2);
}

const db = new pg.Client({ connectionString: url });
await db.connect();
let calls = 0;
const ai = {
  async run(_model: string, input: Record<string, unknown>) {
    calls++;
    const messages = input.messages as { content: string }[];
    const user = JSON.parse(messages[1]!.content) as { title: string };
    if (calls === 2) {
      // Simulate the free daily allocation running out on the second call.
      throw new Error(`AiError: 4006: daily free allocation of 10,000 neurons used (${user.title})`);
    }
    return {
      choices: [{
        message: {
          content: "```json\n" + JSON.stringify({
            summary_en: "An AI agent launched.",
            summary_ar: "تم إطلاق وكيل ذكاء اصطناعي.",
            why_it_matters_en: "Agents change PM workflows.",
            why_it_matters_ar: "الوكلاء يغيرون سير عمل مديري المنتجات.",
            product_opportunity_en: "Arabic-first agent tooling.",
            product_opportunity_ar: "أدوات وكلاء تدعم العربية أولاً.",
            category: "ai",
            relevance_score: 82.6,
            importance: "high",
            tags: ["AI Agents", "Open Source", "ai agents"]
          }) + "\n```"
        }
      }]
    };
  }
};

console.log("run 1:", await enrichPending(db, ai, "articles", 6));
console.log("run 2:", await enrichPending(db, ai, "articles", 6));
const { rows } = await db.query(
  `SELECT title, summary_ar, why_it_matters_en, importance, relevance_score, tags,
          enriched_at IS NOT NULL AS enriched, enrich_attempts
   FROM articles ORDER BY published_at DESC`
);
console.table(rows);
console.log("AI calls:", calls);
console.log("normalizeTags:", normalizeTags(["Generative AI", "LLMs", "  ", "C++", "ذكاء اصطناعي"]));
console.log("extractJson:", extractJson(responseText({ response: "<think>hmm</think> Sure! {\"a\":1} done" })));
await db.end();

const statusDb = new pg.Client({ connectionString: url });
await statusDb.connect();
const { enrichmentStatus } = await import("../src/enrich.js");
console.log("status:", JSON.stringify(await enrichmentStatus(statusDb, "articles")));
await statusDb.end();
