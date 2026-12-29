import type { Queryable } from "./articles.js";

/**
 * Cloudflare D1 (SQLite) behind the same `Queryable` interface the rest of the code uses with Postgres.
 *
 * Why: Neon's free plan has a monthly compute allowance; when it runs out every database call fails.
 * D1 is a stand-in (DB_PRIMARY=d1 in wrangler.jsonc) so the blog, digests and daily posts keep working.
 *
 * The queries are written for Postgres. `toSqlite` translates the small, mechanical differences
 * ($1 placeholders, ::casts, ILIKE, now()); the few queries that need real SQLite syntax branch on
 * `isSqlite(db)` where they are defined.
 */

/** The parts of the D1 binding this module uses (kept minimal so tests can pass a fake). */
export interface D1Like {
  prepare(sql: string): {
    bind(...values: unknown[]): { all(): Promise<{ results?: unknown[] }> };
  };
}

export interface SqliteQueryable extends Queryable {
  readonly dialect: "sqlite";
}

export function isSqlite(db: Queryable): boolean {
  return (db as Partial<SqliteQueryable>).dialect === "sqlite";
}

/** Current time as an ISO-8601 string, the format every timestamp is stored in on D1. */
export const SQLITE_NOW = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`;

/** Mechanical Postgres → SQLite rewrites. Anything more involved is branched on at the query itself. */
export function toSqlite(sql: string): string {
  return sql
    .replace(/\$(\d+)/g, "?$1")
    .replace(/::(?:int|integer|text|date|uuid|timestamptz|jsonb)(?:\[\])?/gi, "")
    .replace(/\bILIKE\b/gi, "LIKE")
    .replace(/\bnow\(\)/gi, SQLITE_NOW);
}

/** Columns stored as JSON text on D1 that callers expect as arrays/objects. */
const JSON_COLUMNS = new Set(["tags", "also_covered", "summary"]);
/**
 * Columns stored as 0/1 on D1 that callers expect as booleans, with a column that marks the row kind
 * ("enriched" is a flag on article rows but a count in status queries).
 */
const BOOLEAN_COLUMNS = new Map([["enriched", "url"], ["ok", "job"]]);

function toParam(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value) || (value !== null && typeof value === "object")) return JSON.stringify(value);
  return value;
}

function fromRow(row: Record<string, unknown>): Record<string, unknown> {
  for (const key of Object.keys(row)) {
    const value = row[key];
    if (JSON_COLUMNS.has(key) && typeof value === "string" && /^[[{]/.test(value)) {
      try {
        row[key] = JSON.parse(value);
      } catch {
        // leave as text
      }
    } else if (BOOLEAN_COLUMNS.has(key) && BOOLEAN_COLUMNS.get(key)! in row && (value === 0 || value === 1)) {
      row[key] = value === 1;
    }
  }
  return row;
}

export function d1Queryable(d1: D1Like): SqliteQueryable {
  return {
    dialect: "sqlite",
    async query(text: string, values: unknown[] = []) {
      const statement = d1.prepare(toSqlite(text));
      const { results } = await statement.bind(...values.map(toParam)).all();
      return { rows: (results ?? []).map((r) => fromRow(r as Record<string, unknown>)) };
    }
  };
}

/** D1 allows at most 100 bound parameters per statement. */
export const SQLITE_MAX_PARAMS = 100;

/**
 * Creates every table ProductPulse uses, in SQLite form. Idempotent; run once per Worker isolate.
 * Timestamps are ISO-8601 text, tags and JSON summaries are JSON text, booleans are 0/1.
 */
export async function ensureSqliteSchema(db: Queryable, table: string): Promise<void> {
  const t = table;
  const now = `(${SQLITE_NOW})`;
  const statements = [
    `CREATE TABLE IF NOT EXISTS "${t}" (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      url TEXT NOT NULL UNIQUE,
      source_name TEXT NOT NULL,
      published_at TEXT,
      description TEXT NOT NULL DEFAULT '',
      language TEXT NOT NULL DEFAULT 'unknown',
      category TEXT NOT NULL DEFAULT 'technology',
      region TEXT NOT NULL DEFAULT 'global',
      summary_en TEXT NOT NULL DEFAULT '',
      summary_ar TEXT NOT NULL DEFAULT '',
      why_it_matters_en TEXT NOT NULL DEFAULT '',
      why_it_matters_ar TEXT NOT NULL DEFAULT '',
      product_opportunity_en TEXT NOT NULL DEFAULT '',
      product_opportunity_ar TEXT NOT NULL DEFAULT '',
      relevance_score INTEGER NOT NULL DEFAULT 0,
      importance TEXT NOT NULL DEFAULT 'medium',
      tags TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT ${now},
      enriched_at TEXT,
      enrich_attempts INTEGER NOT NULL DEFAULT 0,
      enrich_model TEXT,
      enrich_error TEXT,
      story_id TEXT)`,
    `CREATE INDEX IF NOT EXISTS "${t}_story_id_idx" ON "${t}" (story_id)`,
    `CREATE INDEX IF NOT EXISTS "${t}_published_at_idx" ON "${t}" (published_at DESC)`,
    `CREATE INDEX IF NOT EXISTS "${t}_pending_idx" ON "${t}" (enriched_at, enrich_attempts)`,
    `CREATE TABLE IF NOT EXISTS pipeline_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, job TEXT NOT NULL, ok INTEGER NOT NULL,
      summary TEXT NOT NULL DEFAULT '{}', ran_at TEXT NOT NULL DEFAULT ${now})`,
    `CREATE TABLE IF NOT EXISTS blog_days (
      day TEXT PRIMARY KEY,
      intro_en TEXT NOT NULL DEFAULT '', intro_ar TEXT NOT NULL DEFAULT '',
      takeaway_en TEXT NOT NULL DEFAULT '', takeaway_ar TEXT NOT NULL DEFAULT '',
      model TEXT, generated_at TEXT NOT NULL DEFAULT ${now})`,
    `CREATE TABLE IF NOT EXISTS linkedin_auth (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      access_token TEXT NOT NULL, person_urn TEXT NOT NULL, name TEXT,
      expires_at TEXT NOT NULL, connected_at TEXT NOT NULL DEFAULT ${now})`,
    `CREATE TABLE IF NOT EXISTS linkedin_posts (day TEXT PRIMARY KEY, post_urn TEXT, posted_at TEXT NOT NULL DEFAULT ${now})`,
    `CREATE TABLE IF NOT EXISTS substack_posts (day TEXT PRIMARY KEY, post_id TEXT, url TEXT, posted_at TEXT NOT NULL DEFAULT ${now})`
  ];
  for (const sql of statements) await db.query(sql);
}
