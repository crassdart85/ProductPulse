export type Language = "en" | "ar";

export interface Article {
  id?: string;
  title: string;
  url: string;
  source_name: string;
  published_at: string | null;
  description: string;
  language: Language | "unknown";
  category: "ai" | "technology" | "product" | "startup";
  region: "global" | "mena" | "egypt";
  summary_en: string;
  summary_ar: string;
  why_it_matters_en: string;
  why_it_matters_ar: string;
  product_opportunity_en: string;
  product_opportunity_ar: string;
  relevance_score: number;
  importance: "low" | "medium" | "high";
  tags: string[];
  created_at?: string;
  enriched_at?: string | null;
  /** Other articles reporting the same story (set by collapsed queries). */
  also_covered?: { source: string; title: string; url: string }[] | null;
}

export interface SourceDefinition {
  id: string;
  name: string;
  region: "global" | "mena" | "egypt";
  category: "ai" | "technology" | "product" | "startup";
  feedUrl: string | null;
  homepage: string;
  enabled: boolean;
  notes?: string;
}
