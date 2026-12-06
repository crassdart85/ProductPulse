import { Pool } from "pg";
import type { Article } from "./types.js";
import { assertTableName, insertArticles, selectArticles, type ArticleQuery } from "./articles.js";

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

export async function saveArticles(articles: Article[]): Promise<number> {
  const db = getPool();
  if (!db || articles.length === 0) return 0;
  return insertArticles(db, table, articles);
}

export async function getArticles(options: ArticleQuery = {}): Promise<Article[]> {
  const db = getPool();
  if (!db) return [];
  return selectArticles(db, table, options);
}
