import { Client } from "pg";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { buildBriefing, clampInt, latestRuns, recordRun, selectArticles, trendingTopics, type ArticleQuery, type Queryable } from "../src/articles.js";
import { d1Queryable, ensureSqliteSchema, type D1Like } from "../src/d1.js";
import { createProductPulseServer, SERVER_VERSION } from "../src/mcp.js";
import { enrichmentStatus, enrichPending, type AiRunner } from "../src/enrich.js";
import { ingestSources } from "../src/feeds.js";
import { assignStories } from "../src/stories.js";
import {
  addDays, articlesForDay, articlesForWeek, generateRecentIntros, getIntro, hasCompleteAnalysis, isDay, listDays,
  renderFeed, renderIndex, renderPost, renderWeekly, riyadhToday, type Lang
} from "../src/blog.js";
import { SOURCES } from "../src/sources.js";
import {
  completeConnection, connectUrl, credentialCheck, keyMatches, linkedInConfigured, linkedInStatus, postDailyToLinkedIn, type LinkedInEnv
} from "../src/linkedin.js";
import {
  buildDailySubstackPost, createTestDraft, ensureSubstackTable, postDailyToSubstack, substackConfigured, substackStatus, type SubstackEnv
} from "../src/substack.js";

interface Env extends LinkedInEnv, SubstackEnv {
  HYPERDRIVE?: { connectionString: string };
  /** Cloudflare D1 database (SQLite): stand-in and backup for Neon. */
  DB?: D1Like;
  /**
   * Which database the Worker uses: "neon" (default), "d1", or "auto" (Neon, falling back to D1 when
   * Neon fails, e.g. when its monthly compute allowance runs out).
   */
  DB_PRIMARY?: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
  AI?: AiRunner;
  ENRICH_BATCH_SIZE?: string;
  INGEST_LIMIT_PER_SOURCE?: string;
}

/** Must match the ingestion schedule in wrangler.jsonc; every other schedule runs enrichment. */
const INGEST_CRON = "7,22,37,52 * * * *";
/** Must match the LinkedIn schedule in wrangler.jsonc: 07:30 UTC = 09:30 Cairo (winter) / 10:30 Riyadh. */
const LINKEDIN_CRON = "30 7 * * *";
/**
 * The daily Substack post runs in the 07:00 UTC enrichment slot (09:00 Cairo in winter, 10:00 Riyadh),
 * so it needs no cron trigger of its own (the Free plan allows only a few per account).
 */
const SUBSTACK_UTC_HOUR = 7;
const isSubstackSlot = (scheduledTime: number) => {
  const t = new Date(scheduledTime);
  return t.getUTCHours() === SUBSTACK_UTC_HOUR && t.getUTCMinutes() < 15;
};

interface ScheduledContext {
  waitUntil(promise: Promise<unknown>): void;
}

const TABLE = "articles";

const json = (data: unknown, status = 200, extraHeaders: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...extraHeaders
    }
  });

const MCP_CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "content-type, accept, authorization, mcp-session-id, mcp-protocol-version, last-event-id",
  "access-control-expose-headers": "mcp-session-id, mcp-protocol-version"
};

type DatabaseMode = "neon" | "d1" | "auto";

function databaseMode(env: Env): DatabaseMode {
  const mode = (env.DB_PRIMARY ?? "neon").trim().toLowerCase();
  if ((mode === "d1" || mode === "auto") && env.DB) return mode;
  return "neon";
}

let d1Schema: Promise<void> | null = null;

/** D1 as a Queryable, with its tables created once per Worker isolate. */
async function openD1(env: Env): Promise<Queryable> {
  if (!env.DB) throw new Error("D1 binding DB is not configured");
  const db = d1Queryable(env.DB);
  d1Schema ??= ensureSqliteSchema(db, TABLE).catch((error) => {
    d1Schema = null;
    throw error;
  });
  await d1Schema;
  return db;
}

/** Opens one short-lived Neon connection per call. Hyperdrive pools the real connections to Neon. */
async function withNeon<T>(env: Env, callback: (db: Queryable) => Promise<T>): Promise<T> {
  if (!env.HYPERDRIVE?.connectionString) throw new Error("Hyperdrive is not configured");
  const client = new Client({ connectionString: env.HYPERDRIVE.connectionString });
  await client.connect();
  try {
    return await callback(client);
  } finally {
    await client.end();
  }
}

/**
 * Runs `callback` against the active database (DB_PRIMARY). In "auto" mode a Neon failure retries the
 * whole callback on D1, so callbacks must be safe to run twice (every job here is idempotent).
 */
async function withDatabase<T>(env: Env, callback: (db: Queryable) => Promise<T>): Promise<T> {
  const mode = databaseMode(env);
  if (mode === "d1") return callback(await openD1(env));
  if (mode === "neon") return withNeon(env, callback);
  try {
    return await withNeon(env, callback);
  } catch (error) {
    console.warn("[ProductPulse db] Neon failed, using D1:", error instanceof Error ? error.message : error);
    return callback(await openD1(env));
  }
}

const getArticles = (env: Env, options: ArticleQuery) =>
  withDatabase(env, (client) => selectArticles(client, TABLE, options));

async function dashboard(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const articles = await getArticles(env, {
    region: url.searchParams.get("region") || undefined,
    query: url.searchParams.get("query") || undefined,
    limit: clampInt(url.searchParams.get("limit"), 1, 100, 20)
  });
  return json({ articles, topics: trendingTopics(articles), count: articles.length, generatedAt: new Date().toISOString() });
}

async function briefing(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const language = url.searchParams.get("language") === "ar" ? "ar" : "en";
  const articles = await getArticles(env, { limit: clampInt(url.searchParams.get("limit"), 3, 20, 8) });
  return json({ language, count: articles.length, briefing: buildBriefing(articles, language) });
}

async function dashboardHtml(request: Request, env: Env): Promise<string> {
  const response = await env.ASSETS.fetch(new Request(new URL("/index.html", request.url)));
  if (!response.ok) throw new Error(`Dashboard asset missing (${response.status})`);
  return response.text();
}

async function mcp(request: Request, env: Env): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: MCP_CORS });
  // Built per request: Workers must not keep request-scoped I/O objects across requests.
  const handler = createMcpHandler(
    () => createProductPulseServer({
      getArticles: (options) => getArticles(env, options),
      getDashboardHtml: () => dashboardHtml(request, env),
      emptyHint: "the ingestion workflow has not populated the database yet."
    }),
    { onerror: (error) => console.error("[ProductPulse MCP]", error) }
  );
  const response = await handler.fetch(request);
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(MCP_CORS)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** Cron: fill Arabic summaries, analysis and tags for articles the ingestion job stored. */
async function runEnrichment(env: Env): Promise<void> {
  if (!env.AI) {
    console.warn("[ProductPulse enrich] Workers AI binding missing; skipping");
    return;
  }
  const ai = env.AI;
  const batchSize = Math.max(1, Math.min(10, Number(env.ENRICH_BATCH_SIZE) || 6));
  await withDatabase(env, async (client) => {
    try {
      const result = await enrichPending(client, ai, TABLE, batchSize);
      console.log("[ProductPulse enrich]", JSON.stringify(result));
      let introFor: string | null = null;
      let introError: string | undefined;
      let stories: { considered: number; grouped: number } | undefined;
      let storyError: string | undefined;
      if (!result.stoppedEarly) {
        // Group same-story articles before the day's intro is written, so the intro sees one item per story.
        try {
          // Up to 3 small batches per run (small batches keep the model's answer reliable).
          stories = { considered: 0, grouped: 0 };
          for (let i = 0; i < 3; i++) {
            const batch = await assignStories(client, ai, TABLE);
            stories.considered += batch.considered;
            stories.grouped += batch.grouped;
            if (batch.considered < 10) break;
          }
        } catch (error) {
          storyError = String(error instanceof Error ? error.message : error).slice(0, 200);
        }
        try {
          introFor = await generateRecentIntros(client, ai, TABLE);
        } catch (error) {
          introError = String(error instanceof Error ? error.message : error).slice(0, 200);
        }
      }
      await recordRun(client, "enrich", result.failed === 0 || result.enriched > 0, {
        attempted: result.attempted, enriched: result.enriched, failed: result.failed, stoppedEarly: result.stoppedEarly,
        ...(introFor ? { blogIntro: introFor } : {}), ...(introError ? { blogIntroError: introError } : {}),
        ...(stories ? { stories } : {}), ...(storyError ? { storyError } : {})
      });
    } catch (error) {
      await recordRun(client, "enrich", false, { error: String(error instanceof Error ? error.message : error).slice(0, 300) });
      throw error;
    }
  });
}

/**
 * Picks the source(s) for this run. One feed per run keeps each invocation well inside the
 * Workers Free CPU limit; with 4 runs an hour, every source is checked about hourly.
 */
function sourcesForRun(scheduledTime: number) {
  const active = SOURCES.filter((s) => s.enabled && s.feedUrl);
  if (active.length === 0) return [];
  const slot = Math.floor(scheduledTime / (15 * 60 * 1000));
  return [active[slot % active.length]!];
}

const html = (body: string, maxAge = 300) =>
  new Response(body, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": `public, max-age=${maxAge}`,
      "x-content-type-options": "nosniff"
    }
  });

/** /blog, /blog/YYYY-MM-DD, /blog/weekly, /blog/feed.xml — `?lang=ar` for Arabic. */
async function blog(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const lang: Lang = url.searchParams.get("lang") === "ar" ? "ar" : "en";
  if (path === "/blog") {
    return html(renderIndex(await withDatabase(env, (c) => listDays(c, TABLE)), lang));
  }
  if (path === "/blog/weekly") {
    const end = riyadhToday();
    const weeklyLang = url.searchParams.get("lang") === "both" ? "both" : lang;
    return html(renderWeekly(end, await withDatabase(env, async (c) =>
      (await articlesForWeek(c, TABLE, end, 16)).filter(hasCompleteAnalysis).slice(0, 8)), weeklyLang));
  }
  if (path === "/blog/feed.xml") {
    const xml = await withDatabase(env, async (c) => {
      const today = riyadhToday();
      // Completed days only: feed readers fetch each item once, so it must not change afterwards.
      const days = (await listDays(c, TABLE, 15)).map((d) => d.day).filter((d) => d < today).slice(0, 14);
      const posts = [];
      for (const day of days) posts.push({ day, articles: await articlesForDay(c, TABLE, day), intro: await getIntro(c, day) });
      return renderFeed(posts, lang);
    });
    return new Response(xml, { headers: { "content-type": "application/rss+xml; charset=utf-8", "cache-control": "public, max-age=900" } });
  }
  // Substack-ready copy of one day's briefing: /blog/substack/YYYY-MM-DD or /blog/substack/yesterday
  const substack = path.match(/^\/blog\/substack\/(\d{4}-\d{2}-\d{2}|yesterday)$/);
  if (substack) {
    const day = substack[1] === "yesterday" ? addDays(riyadhToday(), -1) : substack[1]!;
    if (!isDay(day)) return null;
    const pasteLang = url.searchParams.get("lang") === "both" ? "both" : lang;
    const { articles, intro } = await withDatabase(env, async (c) => ({
      // Only stories with real EN + AR analysis: a story with blank or "..." fields never reaches the email.
      articles: (await articlesForDay(c, TABLE, day)).filter(hasCompleteAnalysis).slice(0, 8),
      intro: await getIntro(c, day)
    }));
    return html(renderWeekly(day, articles, pasteLang, "daily", intro), 300);
  }
  const match = path.match(/^\/blog\/(\d{4}-\d{2}-\d{2})$/);
  if (match && isDay(match[1]!)) {
    const day = match[1]!;
    const { articles, intro } = await withDatabase(env, async (c) => ({
      articles: await articlesForDay(c, TABLE, day),
      intro: await getIntro(c, day)
    }));
    if (!articles.length && day < addDays(riyadhToday(), -1)) return null;
    return html(renderPost(day, articles, intro, lang), day < riyadhToday() ? 3600 : 300);
  }
  return null;
}

/** Cron: post yesterday's briefing to the owner's LinkedIn profile (once per day). */
async function runLinkedIn(env: Env): Promise<void> {
  if (!linkedInConfigured(env)) {
    console.warn("[ProductPulse linkedin] LINKEDIN_* secrets not set; skipping");
    return;
  }
  await withDatabase(env, async (client) => {
    try {
      const result = await postDailyToLinkedIn(client, env, TABLE, { ai: env.AI });
      console.log("[ProductPulse linkedin]", JSON.stringify(result));
      await recordRun(client, "linkedin", result.status !== "skipped" || /already posted|no analysed/.test(result.reason), result);
    } catch (error) {
      await recordRun(client, "linkedin", false, { error: String(error instanceof Error ? error.message : error).slice(0, 300) });
      throw error;
    }
  });
}

/** Cron: publish today's bilingual post on Substack (once per day; needs SUBSTACK_ENABLED=true). */
async function runSubstack(env: Env): Promise<void> {
  if (!substackConfigured(env)) {
    console.warn("[ProductPulse substack] SUBSTACK_COOKIE not set; skipping");
    return;
  }
  await withDatabase(env, async (client) => {
    try {
      if (databaseMode(env) === "neon") await ensureSubstackTable(client);
      const result = await postDailyToSubstack(client, env, TABLE);
      console.log("[ProductPulse substack]", JSON.stringify(result));
      await recordRun(client, "substack", result.status === "published" || /already|no analysed|disabled/.test(result.reason), result);
    } catch (error) {
      await recordRun(client, "substack", false, { error: String(error instanceof Error ? error.message : error).slice(0, 300) });
      throw error;
    }
  });
}

/**
 * Admin routes (x-admin-key header or ?key=, same key as LinkedIn):
 * GET /substack/status, GET /substack/preview, POST /substack/draft (unpublished test), POST /substack/post[?force=1].
 */
async function substack(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const key = request.headers.get("x-admin-key") ?? url.searchParams.get("key");
  if (!keyMatches(env, key)) return json({ error: "Not found" }, 404);
  const prepare = async (c: Queryable) => {
    if (databaseMode(env) === "neon") await ensureSubstackTable(c);
  };
  if (url.pathname === "/substack/status" && request.method === "GET") {
    return json(await withDatabase(env, async (c) => (await prepare(c), substackStatus(c, env))));
  }
  if (url.pathname === "/substack/preview" && request.method === "GET") {
    return json(await withDatabase(env, (c) => buildDailySubstackPost(c, TABLE)));
  }
  if (!substackConfigured(env)) return json({ error: "SUBSTACK_COOKIE is not set" }, 503);
  if (url.pathname === "/substack/draft" && request.method === "POST") {
    return json(await withDatabase(env, (c) => createTestDraft(c, env, TABLE)));
  }
  if (url.pathname === "/substack/post" && request.method === "POST") {
    const force = url.searchParams.get("force") === "1";
    return json(await withDatabase(env, async (c) => (await prepare(c), postDailyToSubstack(c, env, TABLE, { force }))));
  }
  return json({ error: "Not found" }, 404);
}

/** /linkedin/connect, /linkedin/callback, /linkedin/status, /linkedin/preview, POST /linkedin/post. */
async function linkedin(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (!linkedInConfigured(env)) return json({ error: "LinkedIn is not configured (LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET, LINKEDIN_ADMIN_KEY)" }, 503);
  const page = (title: string, message: string, status = 200) => new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>` +
    `<body style="font-family:system-ui;max-width:560px;margin:48px auto;padding:0 16px"><h1>${title}</h1><p>${message}</p></body>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

  // The callback is protected by the signed OAuth state rather than the admin key.
  if (url.pathname === "/linkedin/callback") {
    // Failures are recorded as job "linkedin-connect" in /api/enrichment → lastRuns (no secrets in the message).
    const fail = async (message: string) => {
      console.error("[ProductPulse linkedin-connect]", message);
      // Lengths and fingerprints only (never the values), to compare with the LinkedIn app's credentials.
      const credentials = /client authentication/i.test(message) ? await credentialCheck(env) : undefined;
      await withDatabase(env, (c) => recordRun(c, "linkedin-connect", false, { error: message.slice(0, 300), ...(credentials ? { credentials } : {}) })).catch(() => undefined);
      return page("LinkedIn not connected", escapeHtml(message), 400);
    };
    if (url.searchParams.get("error")) {
      return fail(`${url.searchParams.get("error")}: ${url.searchParams.get("error_description") ?? "Sign-in was cancelled."}`);
    }
    try {
      const result = await withDatabase(env, (c) => completeConnection(c, env, url.origin, url.searchParams.get("code"), url.searchParams.get("state")));
      await withDatabase(env, (c) => recordRun(c, "linkedin-connect", true, { name: result.name, expiresInDays: result.expiresInDays })).catch(() => undefined);
      return page("LinkedIn connected", `Connected as ${escapeHtml(result.name ?? "your profile")}. ProductPulse will post the daily briefing every morning. ` +
        `The connection lasts about ${result.expiresInDays} days; reconnect before it expires.`);
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
  }

  const key = request.headers.get("x-admin-key") ?? url.searchParams.get("key");
  if (!keyMatches(env, key)) return json({ error: "Not found" }, 404);
  const day = url.searchParams.get("day") ?? undefined;
  if (day && !isDay(day)) return json({ error: "day must be YYYY-MM-DD" }, 400);

  if (url.pathname === "/linkedin/connect" && request.method === "GET") {
    return Response.redirect(await connectUrl(env, url.origin), 302);
  }
  if (url.pathname === "/linkedin/status" && request.method === "GET") {
    return json(await withDatabase(env, (c) => linkedInStatus(c, env)));
  }
  if (url.pathname === "/linkedin/preview" && request.method === "GET") {
    return json(await withDatabase(env, (c) => postDailyToLinkedIn(c, env, TABLE, { day, dryRun: true, ai: env.AI })));
  }
  if (url.pathname === "/linkedin/post" && request.method === "POST") {
    const force = url.searchParams.get("force") === "1";
    return json(await withDatabase(env, (c) => postDailyToLinkedIn(c, env, TABLE, { day, force, ai: env.AI })));
  }
  return json({ error: "Not found" }, 404);
}

/** Cron: collect new articles from one enabled RSS/Atom source into Neon. */
async function runIngestion(env: Env, scheduledTime: number): Promise<void> {
  const limitPerSource = Math.max(1, Math.min(50, Number(env.INGEST_LIMIT_PER_SOURCE) || 20));
  const sources = sourcesForRun(scheduledTime);
  await withDatabase(env, async (client) => {
    // Written first: a run that is killed (e.g. CPU limit) still leaves this trace.
    await recordRun(client, "ingest-start", true, { sources: sources.map((s) => s.id) });
    try {
      const result = await ingestSources(client, TABLE, sources, { limitPerSource });
      console.log("[ProductPulse ingest]", JSON.stringify(result));
      await recordRun(client, "ingest", result.sources.every((s) => !s.error), result);
    } catch (error) {
      await recordRun(client, "ingest", false, { error: String(error instanceof Error ? error.message : error).slice(0, 300) });
      throw error;
    }
  });
}

export default {
  // Ingestion and enrichment run on separate schedules, so each invocation gets its own CPU budget.
  // Work is awaited directly (not ctx.waitUntil): cron invocations may run up to 15 minutes,
  // whereas waitUntil work is cut off ~30 s after the handler returns.
  async scheduled(controller: { cron?: string; scheduledTime?: number }, env: Env, _ctx: ScheduledContext): Promise<void> {
    console.log("[ProductPulse cron]", controller.cron);
    if (controller.cron === INGEST_CRON) await runIngestion(env, controller.scheduledTime ?? Date.now());
    else if (controller.cron === LINKEDIN_CRON) await runLinkedIn(env);
    else {
      if (isSubstackSlot(controller.scheduledTime ?? Date.now())) {
        // Logged and recorded inside; a Substack failure must not stop enrichment.
        await runSubstack(env).catch((error) => console.error("[ProductPulse substack]", error));
      }
      await runEnrichment(env);
    }
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/mcp") return await mcp(request, env);
      if (url.pathname.startsWith("/linkedin/")) return await linkedin(request, env);
      if (url.pathname.startsWith("/substack/")) return await substack(request, env);

      if (request.method !== "GET" && request.method !== "HEAD") {
        return json({ error: "Method not allowed" }, 405);
      }
      if (url.pathname === "/health") {
        return json({
          name: "ProductPulse",
          status: "ok",
          version: SERVER_VERSION,
          runtime: "cloudflare-workers",
          database: env.HYPERDRIVE?.connectionString ? "hyperdrive-bound" : "not-configured",
          databaseMode: databaseMode(env),
          d1: env.DB ? "bound" : "not-configured",
          enrichment: env.AI ? "workers-ai" : "not-configured",
          mcp: "/mcp"
        });
      }
      if (url.pathname === "/api/dashboard") return await dashboard(request, env);
      if (url.pathname === "/api/briefing") return await briefing(request, env);
      if (url.pathname === "/api/enrichment") {
        return json(await withDatabase(env, async (client) => ({
          ...(await enrichmentStatus(client, TABLE)),
          lastRuns: await latestRuns(client)
        })));
      }
      if (url.pathname === "/blog" || url.pathname.startsWith("/blog/")) {
        const response = await blog(request, env);
        if (response) return response;
        return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
      }
      if (url.pathname === "/dashboard" || url.pathname === "/") {
        return env.ASSETS.fetch(new Request(new URL("/index.html", request.url), request));
      }
      return env.ASSETS.fetch(request);
    } catch (error) {
      console.error("ProductPulse Worker error:", error);
      return json({ error: "ProductPulse could not complete the request" }, 500);
    }
  }
};
