import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Article } from "./types.js";

let client: SupabaseClient | null = null;
const table = process.env.SUPABASE_TABLE || "articles";

function supabase(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  client ??= createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  return client;
}

export async function saveArticles(articles: Article[]): Promise<number> {
  const db = supabase();
  if (!db || articles.length === 0) return 0;

  const { data, error } = await db
    .from(table)
    .upsert(articles, { onConflict: "url", ignoreDuplicates: true })
    .select("id");

  if (error) throw new Error(`Supabase upsert failed: ${error.message}`);
  return data?.length ?? 0;
}

export async function getArticles(options: {
  query?: string;
  category?: string;
  region?: string;
  limit?: number;
} = {}): Promise<Article[]> {
  const db = supabase();
  if (!db) return [];

  let request = db
    .from(table)
    .select("*")
    .order("published_at", { ascending: false, nullsFirst: false })
    .limit(options.limit ?? 20);

  if (options.category) request = request.eq("category", options.category);
  if (options.region) request = request.eq("region", options.region);

  // PostgREST .or() accepts a filter expression, not a parameterized SQL value.
  // Restrict user search input to plain words before interpolating it.
  if (options.query) {
    const safeQuery = options.query
      .replace(/[^\p{L}\p{N}\s-]/gu, " ")
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 160);
    if (safeQuery) {
      request = request.or(
        `title.ilike.%${safeQuery}%,description.ilike.%${safeQuery}%,summary_en.ilike.%${safeQuery}%`
      );
    }
  }

  const { data, error } = await request;
  if (error) throw new Error(`Supabase query failed: ${error.message}`);
  return (data ?? []) as Article[];
}
