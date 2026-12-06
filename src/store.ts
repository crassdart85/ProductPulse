import { Pool } from "pg";
import type { Article } from "./types.js";
import { assertTableName, selectArticles, type ArticleQuery } from "./articles.js";

let pool: Pool | null = null;
const table = process.env.DATABASE_TABLE || "articles";

function getPool(): Pool | null {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) return null;

  assertTableName(table);

  pool ??= new Pool({
    connectionString,
    max: Number(process.env.DATABASE_POOL_MAX || 3),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: "productpulse"
  });
  return pool;
}

const columns = [
  "title", "url", "source_name", "published_at", "description", "language",
  "category", "region", "summary_en", "summary_ar", "why_it_matters_en",
  "why_it_matters_ar", "product_opportunity_en", "product_opportunity_ar",
  "relevance_score", "importance", "tags"
] as const;

export async function saveArticles(articles: Article[]): Promise<number> {
  const db = getPool();
  if (!db || articles.length === 0) return 0;

  let saved = 0;
  // Small batches keep SQL statements and parameter counts bounded.
  for (let offset = 0; offset < articles.length; offset += 50) {
    const batch = articles.slice(offset, offset + 50);
    const values: unknown[] = [];
    const rows = batch.map((article, rowIndex) => {
      const placeholders = columns.map((column, columnIndex) => {
        values.push(article[column]);
        return `$${rowIndex * columns.length + columnIndex + 1}`;
      });
      return `(${placeholders.join(", ")})`;
    });

    const result = await db.query(
      `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(", ")})
       VALUES ${rows.join(", ")}
       ON CONFLICT ("url") DO NOTHING
       RETURNING id`,
      values
    );
    saved += result.rowCount ?? 0;
  }
  return saved;
}

export async function getArticles(options: ArticleQuery = {}): Promise<Article[]> {
  const db = getPool();
  if (!db) return [];
  return selectArticles(db, table, options);
}
