import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Article } from "./types.js";

let client: SupabaseClient | null = null;
const table = process.env.SUPABASE_TABLE || "articles";

function supabase(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  client ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

export async function saveArticles(articles: Article[]): Promise<number> {
  const db = supabase();
  if (!db || articles.length === 0) return 0;
  const { error } = await db.from(table).upsert(articles, { onConflict: "url", ignoreDuplicates: true });
  if (error) throw new Error(`Supabase upsert failed: ${error.message}`);
  return articles.length;
}

export async function getArticles(options: {
  query?: string;
  category?: string;
  region?: string;
  limit?: number;
} = {}): Promise<Article[]> {
  const db = supabase();
  if (!db) return [];
  let request = db.from(table).select("*").order("published_at", { ascending: false, nullsFirst: false }).limit(options.limit ?? 20);
  if (options.category) request = request.eq("category", options.category);
  if (options.region) request = request.eq("region", options.region);
  if (options.query) request = request.or(`title.ilike.%${options.query}%,description.ilike.%${options.query}%,summary_en.ilike.%${options.query}%`);
  const { data, error } = await request;
  if (error) throw new Error(`Supabase query failed: ${error.message}`);
  return (data ?? []) as Article[];
}
