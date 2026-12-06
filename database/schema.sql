-- Run this once in the Neon SQL Editor.
create table if not exists public.articles (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  url text not null unique,
  source_name text not null,
  published_at timestamptz,
  description text not null default '',
  language text not null default 'unknown',
  category text not null default 'technology',
  region text not null default 'global',
  summary_en text not null default '',
  summary_ar text not null default '',
  why_it_matters_en text not null default '',
  why_it_matters_ar text not null default '',
  product_opportunity_en text not null default '',
  product_opportunity_ar text not null default '',
  relevance_score integer not null default 0 check (relevance_score between 0 and 100),
  importance text not null default 'medium' check (importance in ('low', 'medium', 'high')),
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  -- AI enrichment bookkeeping (the Worker also adds these automatically if missing)
  enriched_at timestamptz,
  enrich_attempts integer not null default 0,
  enrich_model text,
  enrich_error text,
  story_id uuid -- articles reporting the same news event share this id
);

create index if not exists articles_story_id_idx on public.articles (story_id);

create index if not exists articles_published_at_idx on public.articles (published_at desc);
create index if not exists articles_category_idx on public.articles (category);
create index if not exists articles_region_idx on public.articles (region);
create index if not exists articles_tags_idx on public.articles using gin (tags);
