import { Pool } from "pg";
import type { Article } from "./types.js";

let pool: Pool | null = null;
const table = process.env.DATABASE_TABLE || "articles";

function getPool(): Pool | null {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) return null;

  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(table)) {
    throw new Error("DATABASE_TABLE must be a simple PostgreSQL table name");
  }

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

export async function getArticles(options: {
  query?: string;
  category?: string;
  region?: string;
  limit?: number;
} = {}): Promise<Article[]> {
  const db = getPool();
  if (!db) return [];

  const conditions: string[] = [];
  const values: unknown[] = [];

  if (options.category) {
    values.push(options.category);
    conditions.push(`"category" = $${values.length}`);
  }
  if (options.region) {
    values.push(options.region);
    conditions.push(`"region" = $${values.length}`);
  }
  if (options.query) {
    const safeQuery = options.query.trim().slice(0, 160);
    if (safeQuery) {
      values.push(`%${safeQuery}%`);
      const parameter = `$${values.length}`;
      conditions.push(`("title" ILIKE ${parameter} OR "description" ILIKE ${parameter} OR "summary_en" ILIKE ${parameter} OR "summary_ar" ILIKE ${parameter})`);
    }
  }

  const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? 20)));
  values.push(limit);
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

  const result = await db.query(
    `SELECT * FROM "${table}" ${where}
     ORDER BY "published_at" DESC NULLS LAST, "created_at" DESC
     LIMIT $${values.length}`,
    values
  );
  return result.rows as Article[];
}
