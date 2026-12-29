import { addDays, articlesForDay, formatDay, getIntro, hasCompleteAnalysis, riyadhToday } from "./blog.js";
import * as z from "zod/v4";
import type { Queryable } from "./articles.js";
import { ENRICH_MODEL, extractJson, responseText, type AiRunner } from "./enrich.js";
import { isSqlite } from "./d1.js";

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
  if (isSqlite(db)) return; // created with the rest of the D1 schema (src/d1.ts)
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

/** Non-reversible fingerprint (first 8 hex chars of SHA-256), to compare credentials without showing them. */
export async function fingerprint(value: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(value)));
  return [...hash.slice(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Shape of the configured credentials (lengths and fingerprints only), for diagnosing "Client authentication failed". */
export async function credentialCheck(env: LinkedInEnv) {
  const id = env.LINKEDIN_CLIENT_ID ?? "";
  const secret = env.LINKEDIN_CLIENT_SECRET ?? "";
  return {
    clientId: id.trim(),
    clientSecretLength: secret.trim().length,
    clientSecretHadWhitespace: secret !== secret.trim() || /\s/.test(secret.trim()),
    clientSecretFingerprint: await fingerprint(secret.trim())
  };
}

export async function linkedInStatus(db: Queryable, env?: LinkedInEnv) {
  const auth = await getAuth(db);
  const credentials = env ? await credentialCheck(env) : undefined;
  const { rows } = await db.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, post_urn, posted_at FROM linkedin_posts ORDER BY day DESC LIMIT 5`);
  if (!auth) return { connected: false, credentials, recentPosts: rows };
  const daysLeft = Math.floor((auth.expires_at.getTime() - Date.now()) / 86_400_000);
  return { connected: daysLeft >= 0, name: auth.name, expiresAt: auth.expires_at.toISOString(), daysLeft, credentials, recentPosts: rows };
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
    client_id: env.LINKEDIN_CLIENT_ID!.trim(),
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
      client_id: env.LINKEDIN_CLIENT_ID!.trim(), client_secret: env.LINKEDIN_CLIENT_SECRET!.trim()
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
     VALUES (1, $1, $2, $3, ${isSqlite(db) ? "strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+' || $4 || ' seconds')" : "now() + make_interval(secs => $4)"}, now())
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
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u200D\uFE0F]/gu;
/** One line, no emoji or icons. */
const clean = (s: string) => s.replace(EMOJI, "").replace(/\s+/g, " ").trim();
const words = (s: string, max: number) => { const w = clean(s).split(" "); return w.length <= max ? w.join(" ") : `${w.slice(0, max).join(" ")}…`; };

/** The owner's rule for the Arabic line: Egyptian Arabic only — no Latin letters, no emoji/icons. */
export function arabicLineOk(line: string): boolean {
  const t = line.trim();
  return t.length >= 10 && t.length <= 220 && /[\u0600-\u06FF]/.test(t) && !/[A-Za-z]/.test(t) && t.replace(EMOJI, "") === t;
}

// Lenient on length: the lines are trimmed to size afterwards, so a slightly long answer is still usable.
const PostSchema = z.object({
  headline: z.string().trim().min(5),
  items: z.array(z.object({ name: z.string().trim().min(1), point: z.string().trim().min(1) })).min(1),
  arabic: z.string().trim().default("")
});
type PostParts = z.infer<typeof PostSchema>;

const POST_PROMPT = `You write a short daily LinkedIn post for product managers in MENA, from the stories and takeaway given.
Return only JSON: {"headline": string, "items": [{"name": string, "point": string}], "arabic": string}.
- "headline": one punchy English sentence (max 18 words) that states the day's lesson for PMs, based on the takeaway. No hashtags, no emoji.
- "items": one per story given, same order. "name" = the product, company or topic in 1-4 words. "point" = max 12 English words: what it means for PMs. Use only facts in the input. No emoji.
- "arabic": ONE sentence (max 25 words) in Egyptian colloquial Arabic (عامية مصرية), friendly and direct, giving the day's practical advice for PMs.
  Write it ONLY in Arabic letters: no English words, no Latin letters at all. Write any product or company name in Arabic letters (e.g. سبوتيفاي، أوبن إيه آي). Say الذكاء الاصطناعي, never AI. No emoji, no symbols, no hashtags.`;

async function writeParts(ai: AiRunner, stories: { title: string; source: string; why: string }[], takeawayEn: string, takeawayAr: string): Promise<PostParts> {
  const input = {
    messages: [
      { role: "system", content: POST_PROMPT },
      { role: "user", content: JSON.stringify({ takeaway_en: takeawayEn, takeaway_ar: takeawayAr, stories }) }
    ],
    temperature: 0.4,
    // Room for the model's reasoning as well as the JSON (the blog intro uses the same budget).
    max_completion_tokens: 4000
  };
  let result: unknown;
  try {
    result = await ai.run(ENRICH_MODEL, { ...input, response_format: { type: "json_object" } });
  } catch {
    result = await ai.run(ENRICH_MODEL, input);
  }
  return PostSchema.parse(extractJson(responseText(result)));
}

export interface DailyPost {
  day: string; title: string; url: string; commentary: string; stories: number;
  /** "ai" = AI-written lines; "fallback" = built from stored data because the AI step failed or broke a rule. */
  source: "ai" | "fallback"; arabicIncluded: boolean;
  /** Why the AI step was not used (shown in /linkedin/preview). */
  aiError?: string;
}

/**
 * Builds the post for one completed day; null when the day has no analysed stories.
 *
 *   <one-line lesson>
 *
 *   Yesterday's signals for PMs:
 *   - Name: what it means
 *   (×3)
 *
 *   الخلاصة: <one Egyptian-Arabic sentence>
 *
 *   Full briefing in English and Arabic: <link>
 *   #ProductManagement #AI #MENA
 */
export async function buildDailyPost(db: Queryable, table: string, day: string, ai?: AiRunner): Promise<DailyPost | null> {
  // Same rule as the Substack digest: no story with blank or "..." analysis.
  const articles = (await articlesForDay(db, table, day)).filter(hasCompleteAnalysis).slice(0, 8);
  if (!articles.length) return null;
  const intro = await getIntro(db, day);
  const url = `${SITE}/blog/${day}`;
  const title = `ProductPulse Daily: ${formatDay(addDays(day, 1), "en")}`;
  const top = articles.slice(0, 3);
  const stories = top.map((a) => ({ title: a.title, source: a.source_name, why: a.why_it_matters_en || a.summary_en || a.description }));

  let parts: PostParts | null = null;
  let aiError: string | undefined = ai ? undefined : "Workers AI not available";
  // Two tries: the model occasionally returns malformed or truncated JSON.
  for (let attempt = 0; ai && !parts && attempt < 2; attempt++) {
    try {
      const p = await writeParts(ai, stories, intro?.takeaway_en ?? "", intro?.takeaway_ar ?? "");
      if (p.items.length >= top.length) parts = { ...p, items: p.items.slice(0, top.length) };
      else aiError = `AI returned ${p.items.length} of ${top.length} story lines`;
    } catch (error) {
      aiError = String(error instanceof Error ? error.message : error).slice(0, 300);
    }
  }
  if (parts) aiError = undefined;
  else if (aiError) console.warn("[ProductPulse linkedin] AI post text failed; using stored text:", aiError);
  const source: DailyPost["source"] = parts ? "ai" : "fallback";
  const headline = clean(parts?.headline || intro?.takeaway_en || intro?.intro_en?.split(/(?<=\.)\s/)[0] || "Yesterday's top AI and product stories for PMs in MENA.");
  const items = parts
    ? parts.items.map((i) => `- ${littleText(words(i.name, 4))}: ${littleText(words(i.point, 14))}`)
    : top.map((a) => `- ${littleText(words(a.title, 14))} ${littleText(`(${a.source_name})`)}`);
  // Arabic line: AI-written Egyptian Arabic if it passes the rule, else the stored takeaway if that passes, else none.
  const arabic = [parts?.arabic, intro?.takeaway_ar].map((s) => clean(s ?? "")).find(arabicLineOk) ?? "";

  const commentary = [
    littleText(headline),
    "",
    littleText("Yesterday's signals for PMs:"),
    ...items,
    "",
    ...(arabic ? [`${littleText("الخلاصة:")} ${littleText(arabic)}`, ""] : []),
    `${littleText("Full briefing in English and Arabic:")} ${url}`,
    [hashtag("ProductManagement"), hashtag("AI"), hashtag("MENA")].join(" ")
  ].join("\n");
  return { day, title, url, commentary: commentary.slice(0, MAX_CHARS), stories: articles.length, source, arabicIncluded: Boolean(arabic), ...(aiError ? { aiError } : {}) };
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
  db: Queryable, env: LinkedInEnv, table: string, opts: { day?: string; dryRun?: boolean; force?: boolean; ai?: AiRunner } = {}
): Promise<PostResult | { status: "preview"; post: DailyPost | null }> {
  const day = opts.day ?? addDays(riyadhToday(), -1);
  if (!opts.dryRun && env.LINKEDIN_ENABLED === "false" && !opts.force) return { status: "skipped", day, reason: "disabled (LINKEDIN_ENABLED=false)" };
  const post = await buildDailyPost(db, table, day, opts.ai);
  if (opts.dryRun) return { status: "preview", post };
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
