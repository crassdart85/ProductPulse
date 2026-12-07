import { addDays, articlesForDay, formatDay, getIntro, riyadhToday } from "./blog.js";
import type { Queryable } from "./articles.js";

/**
 * Daily LinkedIn post to the owner's personal profile.
 *
 * Auth: "Sign In with LinkedIn using OpenID Connect" + "Share on LinkedIn" products on one LinkedIn app
 * (scopes openid, profile, w_member_social). The owner connects once at /linkedin/connect?key=…;
 * the token (≈60 days, no refresh token for this product) is stored in linkedin_auth.
 * Posting: Posts API (POST /rest/posts) with a link to the day's ProductPulse blog post.
 * linkedin_posts records each posted day, so a day is never posted twice.
 */

const SITE = "https://productpulse.crassdart.workers.dev";
const AUTH_URL = "https://www.linkedin.com/oauth/v2/authorization";
const TOKEN_URL = "https://www.linkedin.com/oauth/v2/accessToken";
const USERINFO_URL = "https://api.linkedin.com/v2/userinfo";
const POSTS_URL = "https://api.linkedin.com/rest/posts";
const SCOPES = "openid profile w_member_social";
const MAX_CHARS = 3000;
const MAX_STORIES = 5;

export interface LinkedInEnv {
  LINKEDIN_CLIENT_ID?: string;
  LINKEDIN_CLIENT_SECRET?: string;
  /** Shared secret that protects /linkedin/* admin routes. */
  LINKEDIN_ADMIN_KEY?: string;
  /** Optional pin, e.g. "202606". Without it the newest accepted monthly version is found automatically. */
  LINKEDIN_API_VERSION?: string;
  /** "false" pauses the daily post without removing the connection. */
  LINKEDIN_ENABLED?: string;
}

export const linkedInConfigured = (env: LinkedInEnv) =>
  Boolean(env.LINKEDIN_CLIENT_ID && env.LINKEDIN_CLIENT_SECRET && env.LINKEDIN_ADMIN_KEY);

const redirectUri = (origin: string) => `${origin}/linkedin/callback`;

// ---------- storage ----------

async function ensureTables(db: Queryable): Promise<void> {
  await db.query(`CREATE TABLE IF NOT EXISTS linkedin_auth (
    id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    access_token text NOT NULL, person_urn text NOT NULL, name text,
    expires_at timestamptz NOT NULL, connected_at timestamptz NOT NULL DEFAULT now())`);
  await db.query(`CREATE TABLE IF NOT EXISTS linkedin_posts (
    day date PRIMARY KEY, post_urn text, posted_at timestamptz NOT NULL DEFAULT now())`);
}

interface Auth { access_token: string; person_urn: string; name: string | null; expires_at: Date }

async function getAuth(db: Queryable): Promise<Auth | null> {
  await ensureTables(db);
  const { rows } = await db.query(`SELECT access_token, person_urn, name, expires_at FROM linkedin_auth WHERE id = 1`);
  const row = rows[0] as Auth | undefined;
  return row ? { ...row, expires_at: new Date(row.expires_at) } : null;
}

export async function linkedInStatus(db: Queryable) {
  const auth = await getAuth(db);
  const { rows } = await db.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, post_urn, posted_at FROM linkedin_posts ORDER BY day DESC LIMIT 5`);
  if (!auth) return { connected: false, recentPosts: rows };
  const daysLeft = Math.floor((auth.expires_at.getTime() - Date.now()) / 86_400_000);
  return { connected: daysLeft >= 0, name: auth.name, expiresAt: auth.expires_at.toISOString(), daysLeft, recentPosts: rows };
}

// ---------- admin key and OAuth state ----------

const enc = new TextEncoder();

/** Length-independent comparison for the admin key. */
export function keyMatches(env: LinkedInEnv, given: string | null): boolean {
  const expected = env.LINKEDIN_ADMIN_KEY;
  if (!expected || !given) return false;
  const a = enc.encode(expected);
  const b = enc.encode(given);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
  return btoa(String.fromCharCode(...sig)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** state = "<timestamp>.<hmac>", valid for 10 minutes; stops anyone else completing a connection. */
async function makeState(env: LinkedInEnv): Promise<string> {
  const ts = String(Date.now());
  return `${ts}.${await hmac(env.LINKEDIN_ADMIN_KEY!, `linkedin-state:${ts}`)}`;
}

async function stateValid(env: LinkedInEnv, state: string | null): Promise<boolean> {
  const [ts, sig] = (state ?? "").split(".");
  if (!ts || !sig || Date.now() - Number(ts) > 10 * 60_000) return false;
  return sig === await hmac(env.LINKEDIN_ADMIN_KEY!, `linkedin-state:${ts}`);
}

export async function connectUrl(env: LinkedInEnv, origin: string): Promise<string> {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: env.LINKEDIN_CLIENT_ID!,
    redirect_uri: redirectUri(origin),
    state: await makeState(env),
    scope: SCOPES
  });
  return `${AUTH_URL}?${params}`;
}

/** Exchanges the OAuth code, looks up the member id and stores the token. */
export async function completeConnection(db: Queryable, env: LinkedInEnv, origin: string, code: string | null, state: string | null) {
  if (!code || !(await stateValid(env, state))) throw new Error("Invalid or expired LinkedIn sign-in link. Start again from /linkedin/connect.");
  const tokenRes = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code", code, redirect_uri: redirectUri(origin),
      client_id: env.LINKEDIN_CLIENT_ID!, client_secret: env.LINKEDIN_CLIENT_SECRET!
    })
  });
  const token = await tokenRes.json() as { access_token?: string; expires_in?: number; error_description?: string };
  if (!tokenRes.ok || !token.access_token) throw new Error(`LinkedIn token exchange failed: ${token.error_description ?? tokenRes.status}`);

  const meRes = await fetch(USERINFO_URL, { headers: { authorization: `Bearer ${token.access_token}` } });
  const me = await meRes.json() as { sub?: string; name?: string };
  if (!meRes.ok || !me.sub) throw new Error(`LinkedIn profile lookup failed (${meRes.status})`);

  await ensureTables(db);
  await db.query(
    `INSERT INTO linkedin_auth (id, access_token, person_urn, name, expires_at, connected_at)
     VALUES (1, $1, $2, $3, now() + make_interval(secs => $4), now())
     ON CONFLICT (id) DO UPDATE SET access_token = EXCLUDED.access_token, person_urn = EXCLUDED.person_urn,
       name = EXCLUDED.name, expires_at = EXCLUDED.expires_at, connected_at = now()`,
    [token.access_token, `urn:li:person:${me.sub}`, me.name ?? null, token.expires_in ?? 60 * 86_400]
  );
  return { name: me.name ?? null, expiresInDays: Math.floor((token.expires_in ?? 0) / 86_400) };
}

// ---------- post text ----------

/** LinkedIn "little text": these characters must be backslash-escaped or the post is rejected/truncated. */
export function littleText(value: string): string {
  return value.replace(/[\\|{}@[\]()<>#*_~]/g, (c) => `\\${c}`);
}

const hashtag = (tag: string) => `{hashtag|\\#|${tag}}`;
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

export interface DailyPost { day: string; title: string; url: string; commentary: string; stories: number }

/** Builds the post for one completed day; null when the day has no analysed stories. */
export async function buildDailyPost(db: Queryable, table: string, day: string): Promise<DailyPost | null> {
  const articles = (await articlesForDay(db, table, day)).filter((a) => a.enriched).slice(0, 8);
  if (!articles.length) return null;
  const intro = await getIntro(db, day);
  const url = `${SITE}/blog/${day}`;
  const title = `ProductPulse Daily: ${formatDay(addDays(day, 1), "en")}`;

  const head = [littleText(title), "", intro?.intro_en ? littleText(oneLine(intro.intro_en)) : "", ""];
  const tail = [
    intro?.takeaway_en ? `${littleText("PM takeaway:")} ${littleText(oneLine(intro.takeaway_en))}\n` : "",
    `${littleText("Full briefing in English and Arabic (العربية):")} ${url}`,
    "",
    [hashtag("ProductManagement"), hashtag("AI"), hashtag("MENA")].join(" ")
  ];
  const lines = [littleText("Yesterday's top stories for PMs:")];
  for (const a of articles.slice(0, MAX_STORIES)) {
    const line = `• ${littleText(oneLine(a.title))} ${littleText(`(${a.source_name})`)}`;
    const candidate = [...head, ...lines, line, "", ...tail].filter((l, i, all) => !(l === "" && all[i - 1] === "")).join("\n");
    if (candidate.length > MAX_CHARS) break;
    lines.push(line);
  }
  const commentary = [...head, ...lines, "", ...tail].join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { day, title, url, commentary: commentary.slice(0, MAX_CHARS), stories: articles.length };
}

// ---------- posting ----------

/** Monthly API versions to try, newest first (LinkedIn keeps each version for about a year). */
function versionsToTry(env: LinkedInEnv, now = new Date()): string[] {
  if (env.LINKEDIN_API_VERSION) return [env.LINKEDIN_API_VERSION];
  const out: string[] = [];
  for (let back = 1; back <= 10; back++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    out.push(`${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

async function createPost(env: LinkedInEnv, auth: Auth, post: DailyPost): Promise<string> {
  const body = JSON.stringify({
    author: auth.person_urn,
    commentary: post.commentary,
    visibility: "PUBLIC",
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
    content: { article: { source: post.url, title: post.title, description: "Yesterday's top AI and product stories for PMs in MENA." } },
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: false
  });
  let lastError = "";
  for (const version of versionsToTry(env)) {
    const res = await fetch(POSTS_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${auth.access_token}`,
        "content-type": "application/json",
        "LinkedIn-Version": version,
        "X-Restli-Protocol-Version": "2.0.0"
      },
      body
    });
    if (res.status === 201 || res.ok) return res.headers.get("x-restli-id") ?? res.headers.get("x-linkedin-id") ?? "";
    const text = (await res.text()).slice(0, 300);
    lastError = `LinkedIn post failed (${res.status}, version ${version}): ${text}`;
    // Only an unknown/retired version is worth retrying with an older one.
    if (!(res.status === 426 || /version/i.test(text))) break;
  }
  throw new Error(lastError);
}

export type PostResult =
  | { status: "posted"; day: string; postUrn: string; stories: number }
  | { status: "skipped"; day: string; reason: string };

/**
 * Posts yesterday's (Riyadh time) briefing once. Safe to call repeatedly: a day that is already
 * in linkedin_posts is skipped. `dryRun` returns the text without posting.
 */
export async function postDailyToLinkedIn(
  db: Queryable, env: LinkedInEnv, table: string, opts: { day?: string; dryRun?: boolean; force?: boolean } = {}
): Promise<PostResult | { status: "preview"; post: DailyPost | null }> {
  const day = opts.day ?? addDays(riyadhToday(), -1);
  const post = await buildDailyPost(db, table, day);
  if (opts.dryRun) return { status: "preview", post };
  if (env.LINKEDIN_ENABLED === "false" && !opts.force) return { status: "skipped", day, reason: "disabled (LINKEDIN_ENABLED=false)" };
  if (!post) return { status: "skipped", day, reason: "no analysed stories for this day" };

  const auth = await getAuth(db);
  if (!auth) return { status: "skipped", day, reason: "LinkedIn is not connected — open /linkedin/connect?key=…" };
  if (auth.expires_at.getTime() <= Date.now()) return { status: "skipped", day, reason: "LinkedIn token expired — reconnect at /linkedin/connect?key=…" };

  // Claim the day first, so two overlapping runs can never both post.
  const claim = await db.query(`INSERT INTO linkedin_posts (day) VALUES ($1::date) ON CONFLICT (day) DO NOTHING RETURNING day`, [day]);
  if (!claim.rows.length) return { status: "skipped", day, reason: "already posted" };
  try {
    const postUrn = await createPost(env, auth, post);
    await db.query(`UPDATE linkedin_posts SET post_urn = $2, posted_at = now() WHERE day = $1::date`, [day, postUrn]);
    return { status: "posted", day, postUrn, stories: post.stories };
  } catch (error) {
    await db.query(`DELETE FROM linkedin_posts WHERE day = $1::date`, [day]); // release the claim so a retry can post
    throw error;
  }
}
