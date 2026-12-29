import type { Article } from "./types.js";
import { isSqlite, SQLITE_MAX_PARAMS } from "./d1.js";


/**
 * Runtime-neutral article queries and formatting.
 * Used by the Node/Express server (pg Pool) and the Cloudflare Worker (pg Client over Hyperdrive,
 * or Cloudflare D1 via src/d1.ts), so this module must not import Node-only APIs.
 */

export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
}

export interface ArticleQuery {
  query?: string;
  category?: string;
  region?: string;
  limit?: number;
}

/** "Also covered by" grouped per publisher: first link per source, with a count when it covered the story more than once. */
export function coverageBySource(list: { source: string; title: string; url: string }[] | null | undefined) {
  const bySource = new Map<string, { source: string; title: string; url: string; count: number }>();
  for (const item of list ?? []) {
    const entry = bySource.get(item.source);
    if (entry) entry.count++;
    else bySource.set(item.source, { ...item, count: 1 });
  }
  return [...bySource.values()];
}

export interface TrendingTopic {
  topic: string;
  mentions: number;
}

/** Key used to group articles; articles not yet grouped are their own story. */
export const STORY_KEY = `COALESCE("story_id", "id")`;

/**
 * Which article leads a story: analysed first, original reporting before newsletter roundups and
 * quote posts (a roundup covers several stories), then importance, relevance and the longer description.
 */
export const LEAD_ORDER = `("enriched_at" IS NULL),
  CASE WHEN "title" ILIKE 'The Download%' OR "title" ILIKE 'Quoting %' THEN 1 ELSE 0 END,
  CASE "importance" WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,
  "relevance_score" DESC,
  length("description") DESC, "published_at" ASC`;

export interface AlsoCovered {
  source: string;
  title: string;
  url: string;
}

/** SQL for the other articles of the same story as row alias `r` (JSON array; NULL on Postgres, [] on SQLite when none). */
export function alsoCoveredSql(table: string, sqlite = false): string {
  const t = assertTableName(table);
  if (sqlite) {
    return `(SELECT json_group_array(json_object('source', o.source_name, 'title', o.title, 'url', o.url))
             FROM "${t}" o WHERE COALESCE(o.story_id, o.id) = r.story_key AND o.id <> r.id)`;
  }
  return `(SELECT json_agg(json_build_object('source', o.source_name, 'title', o.title, 'url', o.url) ORDER BY o.published_at)
           FROM "${t}" o WHERE COALESCE(o.story_id, o.id) = r.story_key AND o.id <> r.id)`;
}


export const CATEGORIES = ["ai", "technology", "product", "startup"] as const;
export const REGIONS = ["global", "mena", "egypt"] as const;

const ARTICLE_COLUMNS = `id, title, url, source_name, published_at, description, language,
  category, region, summary_en, summary_ar, why_it_matters_en, why_it_matters_ar,
  product_opportunity_en, product_opportunity_ar, relevance_score, importance, tags, created_at`;

export function assertTableName(table: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(table)) {
    throw new Error("DATABASE_TABLE must be a simple PostgreSQL table name");
  }
  return table;
}

export async function selectArticles(db: Queryable, table: string, options: ArticleQuery = {}): Promise<Article[]> {
  const conditions: string[] = [];
  const values: unknown[] = [];

  if (options.category && (CATEGORIES as readonly string[]).includes(options.category)) {
    values.push(options.category);
    conditions.push(`"category" = $${values.length}`);
  }
  if (options.region && (REGIONS as readonly string[]).includes(options.region)) {
    values.push(options.region);
    conditions.push(`"region" = $${values.length}`);
  }
  const search = options.query?.trim().slice(0, 160);
  if (search) {
    values.push(`%${search}%`);
    const p = `$${values.length}`;
    conditions.push(`("title" ILIKE ${p} OR "description" ILIKE ${p} OR "summary_en" ILIKE ${p} OR "summary_ar" ILIKE ${p})`);
  }

  values.push(clampInt(options.limit, 1, 100, 20));
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const t = assertTableName(table);
  try {
    // One row per story: the lead article, with the story's other articles in also_covered.
    const result = await db.query(
      `WITH ranked AS (
         SELECT *, ${STORY_KEY} AS story_key,
                row_number() OVER (PARTITION BY ${STORY_KEY} ORDER BY ${LEAD_ORDER}) AS story_rank
         FROM "${t}" ${where}
       )
       SELECT ${ARTICLE_COLUMNS.replace(/(^|,\s*)(\w+)/g, "$1r.$2")}, ${alsoCoveredSql(t, isSqlite(db))} AS also_covered
       FROM ranked r WHERE r.story_rank = 1
       ORDER BY r.published_at DESC NULLS LAST, r.created_at DESC
       LIMIT $${values.length}`,
      values
    );
    return result.rows as Article[];
  } catch (error) {
    // Databases created before story grouping have no story_id column yet: fall back to plain rows.
    if (!/story_id/.test(error instanceof Error ? error.message : String(error))) throw error;
    const result = await db.query(
      `SELECT ${ARTICLE_COLUMNS} FROM "${t}" ${where}
       ORDER BY "published_at" DESC NULLS LAST, "created_at" DESC
       LIMIT $${values.length}`,
      values
    );
    return result.rows as Article[];
  }
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value ?? fallback);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

export function trendingTopics(articles: Article[], limit = 8): TrendingTopic[] {
  const counts = new Map<string, number>();
  for (const article of articles) {
    for (const tag of article.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([topic, mentions]) => ({ topic, mentions }));
}

export function buildBriefing(articles: Article[], language: "en" | "ar"): string {
  if (!articles.length) {
    return language === "ar" ? "لا توجد مقالات مفهرسة بعد." : "No articles indexed yet.";
  }
  return articles.map((article, index) => {
    const summary = language === "ar" ? article.summary_ar : article.summary_en;
    const why = language === "ar" ? article.why_it_matters_ar : article.why_it_matters_en;
    const opportunity = language === "ar" ? article.product_opportunity_ar : article.product_opportunity_en;
    return [
      `${index + 1}. ${article.title}`,
      summary || article.description,
      `${language === "ar" ? "الأهمية" : "Why it matters"}: ${why || (language === "ar" ? "لا يتوفر تحليل بعد." : "Analysis not available yet.")}`,
      opportunity ? `${language === "ar" ? "فرصة منتج" : "Product opportunity"}: ${opportunity}` : "",
      article.also_covered?.length
        ? `${language === "ar" ? "تغطية أخرى" : "Also covered by"}: ${coverageBySource(article.also_covered).map((o) => o.count > 1 ? `${o.source} ×${o.count}` : o.source).join(", ")}`
        : "",
      article.url
    ].filter(Boolean).join("\n");
  }).join("\n\n");
}

const INSERT_COLUMNS = [
  "title", "url", "source_name", "published_at", "description", "language",
  "category", "region", "summary_en", "summary_ar", "why_it_matters_en",
  "why_it_matters_ar", "product_opportunity_en", "product_opportunity_ar",
  "relevance_score", "importance", "tags"
] as const;

/** Inserts new articles; existing URLs are skipped. Returns the number of new rows. */
export async function insertArticles(db: Queryable, table: string, articles: Article[]): Promise<number> {
  const t = assertTableName(table);
  // Postgres generates ids itself; SQLite (D1) gets a UUID from here.
  const sqlite = isSqlite(db);
  const columns: string[] = sqlite ? ["id", ...INSERT_COLUMNS] : [...INSERT_COLUMNS];
  // Small batches keep SQL statements and parameter counts bounded (D1 allows 100 parameters).
  const batchSize = sqlite ? Math.floor(SQLITE_MAX_PARAMS / columns.length) : 50;
  let saved = 0;
  for (let offset = 0; offset < articles.length; offset += batchSize) {
    const batch = articles.slice(offset, offset + batchSize);
    const values: unknown[] = [];
    const rows = batch.map((article, rowIndex) => {
      const placeholders = columns.map((column, columnIndex) => {
        values.push(column === "id" ? crypto.randomUUID() : article[column as (typeof INSERT_COLUMNS)[number]]);
        return `$${rowIndex * columns.length + columnIndex + 1}`;
      });
      return `(${placeholders.join(", ")})`;
    });
    const result = await db.query(
      `INSERT INTO "${t}" (${columns.map((c) => `"${c}"`).join(", ")})
       VALUES ${rows.join(", ")}
       ON CONFLICT ("url") DO NOTHING
       RETURNING id`,
      values
    );
    saved += result.rows.length;
  }
  return saved;
}

/**
 * Records one scheduled job run (ingest / enrich) for monitoring, keeping 7 days of history.
 * Creates its table on first use. Failures here are logged, never thrown, so monitoring cannot break a job.
 */
export async function recordRun(db: Queryable, job: string, ok: boolean, summary: unknown): Promise<void> {
  try {
    const sqlite = isSqlite(db);
    if (!sqlite) {
      await db.query(`CREATE TABLE IF NOT EXISTS pipeline_runs (
        id bigserial PRIMARY KEY, job text NOT NULL, ok boolean NOT NULL,
        summary jsonb NOT NULL DEFAULT '{}', ran_at timestamptz NOT NULL DEFAULT now())`);
    }
    await db.query(`INSERT INTO pipeline_runs (job, ok, summary) VALUES ($1, $2, $3)`, [job, ok, JSON.stringify(summary ?? {})]);
    await db.query(sqlite
      ? `DELETE FROM pipeline_runs WHERE ran_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')`
      : `DELETE FROM pipeline_runs WHERE ran_at < now() - interval '7 days'`);
  } catch (error) {
    console.error("[ProductPulse] could not record run:", error instanceof Error ? error.message : error);
  }
}

/** Latest run of each job, for the public status endpoint. Returns [] before the first run. */
export async function latestRuns(db: Queryable): Promise<unknown[]> {
  try {
    // Works on Postgres and SQLite (no DISTINCT ON).
    const { rows } = await db.query(`SELECT job, ok, ran_at, summary FROM (
        SELECT job, ok, ran_at, summary, row_number() OVER (PARTITION BY job ORDER BY ran_at DESC, id DESC) AS rn FROM pipeline_runs
      ) latest WHERE rn = 1 ORDER BY job`);
    return rows;
  } catch {
    return [];
  }
}
