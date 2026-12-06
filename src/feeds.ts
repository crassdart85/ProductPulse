import { insertArticles, type Queryable } from "./articles.js";
import { normalizeTags } from "./enrich.js";
import type { Article, SourceDefinition } from "./types.js";

/**
 * Minimal, dependency-free RSS 2.0 / Atom reader for the Cloudflare Worker.
 * Built for a low CPU budget: it reads only the start of each feed (newest items
 * come first in every feed we use) and parses with a few regular expressions.
 */

export interface FeedItem {
  title: string;
  url: string;
  publishedAt: string | null;
  description: string;
  categories: string[];
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === "#") {
      const n = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : match;
    }
    return ENTITIES[code.toLowerCase()] ?? match;
  });
}

/** Inner text of an XML element: unwraps CDATA, decodes entities. */
function text(raw: string | undefined): string {
  if (!raw) return "";
  const cdata = raw.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return (cdata ? cdata[1]! : decodeEntities(raw)).trim();
}

export function stripHtml(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]*>/g, " ")
  ).replace(/\s+/g, " ").trim();
}

function element(block: string, name: string): string | undefined {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i");
  return block.match(re)?.[1];
}

function attr(tag: string, name: string): string | undefined {
  return tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i"))?.slice(2).find((v) => v !== undefined);
}

function atomLink(block: string): string {
  const links = block.match(/<link\b[^>]*>/gi) ?? [];
  const alternate = links.find((l) => !/\srel\s*=/.test(l) || /\srel\s*=\s*["']alternate["']/i.test(l));
  return decodeEntities(attr(alternate ?? links[0] ?? "", "href") ?? "");
}

const TRACKING_PARAMS = /^(utm_[a-z_]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|_hsenc|_hsmi|mkt_tok|igshid|ref_src|cmpid|guccounter)$/i;

/** Same page → same URL: drops #fragments and tracking parameters, keeps meaningful query strings. */
export function canonicalUrl(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
    url.hostname = url.hostname.toLowerCase();
    return url.toString();
  } catch {
    return null;
  }
}

function isoDate(raw: string): string | null {
  if (!raw) return null;
  const time = Date.parse(raw);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

export function parseFeed(xml: string, limit = 20): FeedItem[] {
  const isAtom = !/<item[\s>]/i.test(xml) && /<entry[\s>]/i.test(xml);
  const blockRe = isAtom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi;
  const items: FeedItem[] = [];
  for (const match of xml.matchAll(blockRe)) {
    if (items.length >= limit) break;
    const block = match[0];
    const title = stripHtml(text(element(block, "title")));
    const link = isAtom ? atomLink(block) : text(element(block, "link")) || text(element(block, "guid"));
    const url = canonicalUrl(link);
    if (!title || !url) continue;

    const body = isAtom
      ? text(element(block, "summary")) || text(element(block, "content"))
      : text(element(block, "description")) || text(element(block, "content:encoded"));
    const categories = isAtom
      ? (block.match(/<category\b[^>]*>/gi) ?? []).map((tag) => decodeEntities(attr(tag, "term") ?? ""))
      : [...block.matchAll(/<category(?:\s[^>]*)?>([\s\S]*?)<\/category>/gi)].map((m) => text(m[1]));

    items.push({
      title,
      url,
      publishedAt: isoDate(text(element(block, isAtom ? "published" : "pubDate")) || text(element(block, "updated")) || text(element(block, "dc:date"))),
      description: stripHtml(body).slice(0, 5000),
      categories: categories.filter(Boolean)
    });
  }
  return items;
}

/** Reads at most maxBytes of a response body, stopping early once `limit` items are complete. */
async function readFeedText(response: Response, maxBytes: number, limit: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let xml = "";
  let bytes = 0;
  let closedItems = 0;
  try {
    while (bytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      const chunk = decoder.decode(value, { stream: true });
      xml += chunk;
      closedItems += (chunk.match(/<\/(item|entry)>/gi) ?? []).length;
      if (closedItems >= limit) break;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  return xml;
}

export async function fetchSource(
  source: SourceDefinition,
  limit: number,
  userAgent: string,
  maxBytes = 150_000
): Promise<FeedItem[]> {
  if (!source.feedUrl) return [];
  const response = await fetch(source.feedUrl, {
    headers: { "user-agent": userAgent, accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5" },
    redirect: "follow"
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return parseFeed(await readFeedText(response, maxBytes, limit), limit);
}

export function detectLanguage(title: string): Article["language"] {
  if (/[؀-ۿ]/.test(title)) return "ar";
  return /[A-Za-z]/.test(title) ? "en" : "unknown";
}

/** Converts a feed item into a row; AI fields stay empty for the enrichment cron to fill. */
export function toArticle(item: FeedItem, source: SourceDefinition): Article {
  return {
    title: item.title.slice(0, 500),
    url: item.url,
    source_name: source.name,
    published_at: item.publishedAt,
    description: item.description,
    language: detectLanguage(item.title),
    category: source.category,
    region: source.region,
    summary_en: item.description.slice(0, 500),
    summary_ar: "",
    why_it_matters_en: "",
    why_it_matters_ar: "",
    product_opportunity_en: "",
    product_opportunity_ar: "",
    relevance_score: 0,
    importance: "medium",
    tags: normalizeTags(item.categories)
  };
}

export interface IngestRunResult {
  sources: { id: string; items: number; error?: string }[];
  collected: number;
  saved: number;
}

/** Fetches every enabled source and stores new articles. One failing feed never stops the others. */
export async function ingestSources(
  db: Queryable,
  table: string,
  sources: SourceDefinition[],
  options: { limitPerSource?: number; userAgent?: string } = {}
): Promise<IngestRunResult> {
  const limit = options.limitPerSource ?? 20;
  const userAgent = options.userAgent ?? "ProductPulseBot/0.3 (+https://productpulse.crassdart.workers.dev)";
  const active = sources.filter((s) => s.enabled && s.feedUrl);
  const settled = await Promise.allSettled(active.map((s) => fetchSource(s, limit, userAgent)));

  const seen = new Set<string>();
  const articles: Article[] = [];
  const report: IngestRunResult["sources"] = [];
  settled.forEach((outcome, i) => {
    const source = active[i]!;
    if (outcome.status === "rejected") {
      const reason = outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
      report.push({ id: source.id, items: 0, error: reason.slice(0, 200) });
      return;
    }
    report.push({ id: source.id, items: outcome.value.length });
    for (const item of outcome.value) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      articles.push(toArticle(item, source));
    }
  });
  const saved = articles.length ? await insertArticles(db, table, articles) : 0;
  return { sources: report, collected: articles.length, saved };
}
