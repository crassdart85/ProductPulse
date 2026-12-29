import { addDays, articlesForDay, dailyDigestBlocks, formatDay, getIntro, hasCompleteAnalysis, riyadhToday, type DigestBlock, type DigestRun } from "./blog.js";
import type { Queryable } from "./articles.js";

/**
 * Daily ProductPulse post on Substack, published by the Worker's cron so it no longer needs the
 * owner's computer to be on.
 *
 * Substack has no official publishing API. This uses the same web endpoints the Substack editor
 * uses, signed in with the owner's Substack session cookie (secret SUBSTACK_COOKIE). Expect it to
 * stop working when that session expires or Substack changes its site; the failure is recorded as
 * job "substack" in /api/enrichment → lastRuns.
 *
 * Safety: SUBSTACK_ENABLED must be "true" for the cron to publish. Until then only the admin routes
 * work: GET /substack/status (is the cookie signed in?), GET /substack/preview (what would be posted)
 * and POST /substack/draft (an unpublished test draft the owner can look at and delete).
 * substack_posts records each published day, so a day is never posted twice.
 */

export interface SubstackEnv {
  /** The owner's Substack session cookie: either the value of substack.sid, or a full "name=value; ..." cookie string. */
  SUBSTACK_COOKIE?: string;
  /** Publication subdomain, e.g. "productpulsemena" for productpulsemena.substack.com. */
  SUBSTACK_PUBLICATION?: string;
  /** "true" lets the daily cron publish and email the post. Anything else: cron does nothing. */
  SUBSTACK_ENABLED?: string;
  /** Optional: the owner's Substack user id, if the profile lookup ever stops working. */
  SUBSTACK_USER_ID?: string;
}

const DEFAULT_PUBLICATION = "productpulsemena";
export const SUBTITLE = "Yesterday's top AI and product stories for PMs in MENA. أهم أخبار الأمس لمديري المنتجات.";

export const substackConfigured = (env: SubstackEnv) => Boolean(env.SUBSTACK_COOKIE?.trim());

function publication(env: SubstackEnv): string {
  const sub = (env.SUBSTACK_PUBLICATION ?? DEFAULT_PUBLICATION).trim();
  if (!/^[a-z0-9-]+$/i.test(sub)) throw new Error("SUBSTACK_PUBLICATION must be a subdomain like productpulsemena");
  return sub;
}

function cookieHeader(env: SubstackEnv): string {
  const raw = (env.SUBSTACK_COOKIE ?? "").trim();
  if (!raw) throw new Error("SUBSTACK_COOKIE is not set");
  return raw.includes("=") ? raw : `substack.sid=${raw}`;
}

// ---------- post content ----------

/** Title in the same format the desktop routine used, dated with the publication day. */
export function postTitle(publicationDay: string): string {
  return `ProductPulse Daily: ${formatDay(publicationDay, "en")}`;
}

interface PMNode { type: string; attrs?: Record<string, unknown>; content?: PMNode[]; text?: string; marks?: { type: string; attrs?: Record<string, unknown> }[] }

function textNodes(runs: DigestRun[]): PMNode[] {
  return runs.filter((r) => r.text).map((r) => {
    const marks: NonNullable<PMNode["marks"]> = [];
    if (r.bold) marks.push({ type: "strong" });
    if (r.italic) marks.push({ type: "em" });
    if (r.href) marks.push({ type: "link", attrs: { href: r.href } });
    return { type: "text", text: r.text, ...(marks.length ? { marks } : {}) };
  });
}

/** Substack's editor document (ProseMirror JSON) for the digest blocks. */
export function toSubstackDoc(blocks: DigestBlock[]): PMNode {
  return {
    type: "doc",
    content: blocks.map((b): PMNode => {
      if (b.kind === "rule") return { type: "horizontal_rule" };
      if (b.kind === "heading") return { type: "heading", attrs: { level: b.level }, content: textNodes(b.runs) };
      return { type: "paragraph", content: textNodes(b.runs) };
    })
  };
}

export interface DailySubstackPost {
  /** The stories' day (yesterday in Riyadh time). */
  day: string;
  /** The publication day used in the title (today in Riyadh time). */
  publicationDay: string;
  title: string;
  subtitle: string;
  stories: number;
  doc: PMNode;
}

/** Builds yesterday's bilingual post, or null when no story has complete EN + AR analysis. */
export async function buildDailySubstackPost(db: Queryable, table: string, publicationDay = riyadhToday()): Promise<DailySubstackPost | null> {
  const day = addDays(publicationDay, -1);
  const articles = (await articlesForDay(db, table, day)).filter(hasCompleteAnalysis).slice(0, 8);
  if (!articles.length) return null;
  const intro = await getIntro(db, day);
  return {
    day, publicationDay, title: postTitle(publicationDay), subtitle: SUBTITLE, stories: articles.length,
    doc: toSubstackDoc(dailyDigestBlocks(day, articles, "both", intro))
  };
}

// ---------- Substack web API ----------

async function substackFetch(env: SubstackEnv, url: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(url, {
    ...init,
    headers: {
      cookie: cookieHeader(env),
      accept: "application/json",
      "content-type": "application/json",
      "user-agent": "Mozilla/5.0 (compatible; ProductPulse/1.0; +https://productpulse.crassdart.workers.dev)",
      ...(init.headers ?? {})
    }
  });
  const text = await response.text();
  if (!response.ok) {
    const hint = response.status === 401 || response.status === 403
      ? " (the Substack session may have expired: update the SUBSTACK_COOKIE secret)" : "";
    throw new Error(`Substack ${init.method ?? "GET"} ${new URL(url).pathname} failed: HTTP ${response.status}${hint} ${text.slice(0, 160)}`);
  }
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Substack ${new URL(url).pathname} did not return JSON (HTTP ${response.status})`);
  }
}

const pubApi = (env: SubstackEnv, path: string) => `https://${publication(env)}.substack.com/api/v1${path}`;

/** Who the cookie is signed in as. Throws when it is not signed in. */
export async function substackProfile(env: SubstackEnv): Promise<{ id: number; name: string | null }> {
  const profile = await substackFetch(env, "https://substack.com/api/v1/user/profile/self") as { id?: number; name?: string };
  const id = Number(env.SUBSTACK_USER_ID) || profile.id;
  if (!id) throw new Error("Substack profile lookup returned no user id (not signed in?)");
  return { id, name: profile.name ?? null };
}

/** Titles of the newest published posts (public archive), to avoid posting a day twice. */
async function recentTitles(env: SubstackEnv): Promise<string[]> {
  const posts = await substackFetch(env, pubApi(env, "/archive?sort=new&limit=10")) as { title?: string }[];
  return Array.isArray(posts) ? posts.map((p) => p.title ?? "") : [];
}

async function createDraft(env: SubstackEnv, userId: number, title: string, subtitle: string, doc: PMNode): Promise<number> {
  const draft = await substackFetch(env, pubApi(env, "/drafts"), {
    method: "POST",
    body: JSON.stringify({
      draft_title: title,
      draft_subtitle: subtitle,
      draft_body: JSON.stringify(doc),
      draft_bylines: [{ id: userId, is_guest: false }],
      audience: "everyone",
      type: "newsletter",
      write_comment_permissions: "everyone",
      section_chosen: false
    })
  }) as { id?: number };
  if (!draft.id) throw new Error("Substack did not return a draft id");
  return draft.id;
}

async function deleteDraft(env: SubstackEnv, draftId: number): Promise<void> {
  await substackFetch(env, pubApi(env, `/drafts/${draftId}`), { method: "DELETE" }).catch(() => undefined);
}

async function publishDraft(env: SubstackEnv, draftId: number): Promise<{ slug?: string; canonical_url?: string }> {
  return await substackFetch(env, pubApi(env, `/drafts/${draftId}/publish`), {
    method: "POST",
    body: JSON.stringify({ send: true, share_automatically: false })
  }) as { slug?: string; canonical_url?: string };
}

// ---------- jobs ----------

export async function substackStatus(db: Queryable, env: SubstackEnv) {
  const base = { configured: substackConfigured(env), enabled: env.SUBSTACK_ENABLED === "true", publication: publication(env) };
  const { rows } = await db.query(`SELECT day, post_id, url, posted_at FROM substack_posts ORDER BY day DESC LIMIT 5`).catch(() => ({ rows: [] }));
  if (!base.configured) return { ...base, signedIn: false, recentPosts: rows };
  try {
    const profile = await substackProfile(env);
    return { ...base, signedIn: true, name: profile.name, recentPosts: rows };
  } catch (error) {
    return { ...base, signedIn: false, error: error instanceof Error ? error.message : String(error), recentPosts: rows };
  }
}

/** Creates an unpublished test draft (never sent). Its title has no date, so the desktop routine ignores it. */
export async function createTestDraft(db: Queryable, env: SubstackEnv, table: string) {
  const post = await buildDailySubstackPost(db, table);
  if (!post) return { status: "skipped", reason: "no analysed stories for yesterday" };
  const profile = await substackProfile(env);
  const draftId = await createDraft(env, profile.id, `[Test, not sent] ProductPulse server check`, post.subtitle, post.doc);
  return { status: "draft", draftId, stories: post.stories, editUrl: `https://${publication(env)}.substack.com/publish/post/${draftId}` };
}

export type SubstackResult =
  | { status: "published"; day: string; title: string; stories: number; draftId: number; url: string | null }
  | { status: "skipped"; day: string; reason: string };

/**
 * Publishes and emails today's post once. Safe to call repeatedly: a publication day that is in
 * substack_posts, or whose title is already in the publication's archive, is skipped.
 */
export async function postDailyToSubstack(db: Queryable, env: SubstackEnv, table: string, opts: { force?: boolean } = {}): Promise<SubstackResult> {
  const publicationDay = riyadhToday();
  if (!substackConfigured(env)) return { status: "skipped", day: publicationDay, reason: "SUBSTACK_COOKIE not set" };
  if (env.SUBSTACK_ENABLED !== "true" && !opts.force) return { status: "skipped", day: publicationDay, reason: "disabled (SUBSTACK_ENABLED is not \"true\")" };
  const post = await buildDailySubstackPost(db, table, publicationDay);
  if (!post) return { status: "skipped", day: publicationDay, reason: "no analysed stories for yesterday" };

  if ((await recentTitles(env)).includes(post.title)) {
    await db.query(`INSERT INTO substack_posts (day) VALUES ($1::date) ON CONFLICT (day) DO NOTHING`, [publicationDay]);
    return { status: "skipped", day: publicationDay, reason: "already published (found in the Substack archive)" };
  }
  // Claim the day first, so two overlapping runs can never both post.
  const claim = await db.query(`INSERT INTO substack_posts (day) VALUES ($1::date) ON CONFLICT (day) DO NOTHING RETURNING day`, [publicationDay]);
  if (!claim.rows.length) return { status: "skipped", day: publicationDay, reason: "already posted" };

  let draftId: number | null = null;
  try {
    const profile = await substackProfile(env);
    draftId = await createDraft(env, profile.id, post.title, post.subtitle, post.doc);
    await substackFetch(env, pubApi(env, `/drafts/${draftId}/prepublish`));
  } catch (error) {
    // Nothing was sent. Remove a half-made draft (the desktop routine would otherwise reuse it and
    // paste the body twice) and release the claim so a retry can post.
    if (draftId !== null) await deleteDraft(env, draftId);
    await db.query(`DELETE FROM substack_posts WHERE day = $1::date`, [publicationDay]);
    throw error;
  }
  // From here the email may have gone out even if the call fails, so the claim is kept (no second send).
  const published = await publishDraft(env, draftId);
  const url = published.canonical_url ?? (published.slug ? `https://${publication(env)}.substack.com/p/${published.slug}` : null);
  await db.query(`UPDATE substack_posts SET post_id = $2, url = $3, posted_at = now() WHERE day = $1::date`, [publicationDay, String(draftId), url]);
  return { status: "published", day: publicationDay, title: post.title, stories: post.stories, draftId, url };
}

/** Creates substack_posts on Postgres (D1 creates it with the rest of its schema). */
export async function ensureSubstackTable(db: Queryable): Promise<void> {
  await db.query(`CREATE TABLE IF NOT EXISTS substack_posts (
    day date PRIMARY KEY, post_id text, url text, posted_at timestamptz NOT NULL DEFAULT now())`);
}
