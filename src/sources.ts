import type { SourceDefinition } from "./types.js";

/**
 * RSS URLs are deliberately limited to feeds that are commonly published.
 * A source with feedUrl=null is a discovery target, not an active ingestion source.
 * Verify publisher terms and feed availability before enabling in production.
 */
export const SOURCES: SourceDefinition[] = [
  { id: "techcrunch", name: "TechCrunch", region: "global", category: "technology", feedUrl: "https://techcrunch.com/feed/", homepage: "https://techcrunch.com/", enabled: true },
  { id: "huggingface", name: "Hugging Face Blog", region: "global", category: "ai", feedUrl: "https://huggingface.co/blog/feed.xml", homepage: "https://huggingface.co/blog", enabled: true },
  { id: "mit-tech-review", name: "MIT Technology Review", region: "global", category: "technology", feedUrl: "https://www.technologyreview.com/feed/", homepage: "https://www.technologyreview.com/", enabled: true },
  { id: "simonwillison", name: "Simon Willison", region: "global", category: "ai", feedUrl: "https://simonwillison.net/atom/everything/", homepage: "https://simonwillison.net/", enabled: true },
  { id: "producthunt", name: "Product Hunt", region: "global", category: "product", feedUrl: null, homepage: "https://www.producthunt.com/", enabled: false, notes: "Use an official API or approved feed adapter; do not scrape without permission." },
  { id: "openai", name: "OpenAI", region: "global", category: "ai", feedUrl: null, homepage: "https://openai.com/news/", enabled: false, notes: "Add a verified official feed/API adapter." },
  { id: "deepmind", name: "Google DeepMind", region: "global", category: "ai", feedUrl: null, homepage: "https://deepmind.google/discover/blog/", enabled: false, notes: "Add a verified official feed/API adapter." },
  { id: "lenny", name: "Lenny's Newsletter", region: "global", category: "product", feedUrl: null, homepage: "https://www.lennysnewsletter.com/", enabled: false, notes: "Newsletter/API adapter subject to publisher access." },
  { id: "mindtheproduct", name: "Mind the Product", region: "global", category: "product", feedUrl: null, homepage: "https://www.mindtheproduct.com/", enabled: false },
  { id: "svpg", name: "SVPG", region: "global", category: "product", feedUrl: null, homepage: "https://www.svpg.com/articles/", enabled: false },
  { id: "firstround", name: "First Round Review", region: "global", category: "product", feedUrl: null, homepage: "https://review.firstround.com/", enabled: false },
  { id: "github-trending", name: "GitHub Trending", region: "global", category: "technology", feedUrl: null, homepage: "https://github.com/trending", enabled: false, notes: "Use GitHub API/search rather than page scraping." },
  { id: "enterpriseam", name: "EnterpriseAM", region: "egypt", category: "startup", feedUrl: "https://enterpriseam.com/egypt/feed/", homepage: "https://enterpriseam.com/egypt/", enabled: true, notes: "Public WordPress RSS of the Egypt edition; free, ad-supported. Store the teaser only and link back." },
  { id: "enterpriseam-ai", name: "EnterpriseAM AI + Innovation", region: "mena", category: "ai", feedUrl: "https://enterpriseam.com/ai/feed/", homepage: "https://enterpriseam.com/ai/", enabled: true, notes: "Public WordPress RSS of the MENA AI edition; free, ad-supported. Store the teaser only and link back." },
  { id: "wamda", name: "Wamda", region: "mena", category: "startup", feedUrl: null, homepage: "https://www.wamda.com/", enabled: false },
  { id: "magnitt", name: "MAGNiTT", region: "mena", category: "startup", feedUrl: null, homepage: "https://magnitt.com/", enabled: false },
  { id: "disrupt-africa", name: "Disrupt Africa", region: "mena", category: "startup", feedUrl: null, homepage: "https://disruptafrica.com/", enabled: false }
];
