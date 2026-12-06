// Runs the Worker's ingestion code against a LOCAL database with live feeds.
// Usage: DATABASE_URL=postgresql://... npx tsx scripts/test-ingest.ts
import pg from "pg";
import { ingestSources } from "../src/feeds.js";
import { SOURCES } from "../src/sources.js";

const url = process.env.DATABASE_URL;
if (!url || /neon\.tech/.test(url)) {
  console.error("Set DATABASE_URL to a LOCAL test database (refusing to run against Neon).");
  process.exit(2);
}
const db = new pg.Client({ connectionString: url });
await db.connect();
const first = await ingestSources(db, "articles", SOURCES);
console.log("run 1:", JSON.stringify(first));
const second = await ingestSources(db, "articles", SOURCES);
console.log("run 2 (should save 0):", JSON.stringify({ collected: second.collected, saved: second.saved }));
const { rows } = await db.query(
  `SELECT source_name, count(*)::int AS n, count(*) FILTER (WHERE cardinality(tags) > 0)::int AS tagged,
          count(*) FILTER (WHERE published_at IS NULL)::int AS no_date, max(language) AS lang
   FROM articles GROUP BY source_name ORDER BY source_name`
);
console.table(rows);
await db.end();
