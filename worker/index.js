import { Client } from "pg";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    }
  });

async function withDatabase(env, callback) {
  if (!env.HYPERDRIVE?.connectionString) {
    throw new Error("Hyperdrive is not configured");
  }
  const client = new Client({ connectionString: env.HYPERDRIVE.connectionString });
  await client.connect();
  try {
    return await callback(client);
  } finally {
    await client.end();
  }
}

async function getArticles(client, { query, category, region, limit = 20 } = {}) {
  const conditions = [];
  const values = [];
  if (category && ["ai", "technology", "product", "startup"].includes(category)) {
    values.push(category);
    conditions.push(`"category" = $${values.length}`);
  }
  if (region && ["global", "mena", "egypt"].includes(region)) {
    values.push(region);
    conditions.push(`"region" = $${values.length}`);
  }
  if (query) {
    values.push(`%${String(query).trim().slice(0, 160)}%`);
    const p = `$${values.length}`;
    conditions.push(`("title" ILIKE ${p} OR "description" ILIKE ${p} OR "summary_en" ILIKE ${p} OR "summary_ar" ILIKE ${p})`);
  }
  const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 20)));
  values.push(safeLimit);
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const result = await client.query(
    `SELECT id, title, url, source_name, published_at, description, language,
      category, region, summary_en, summary_ar, why_it_matters_en,
      why_it_matters_ar, product_opportunity_en, product_opportunity_ar,
      relevance_score, importance, tags, created_at
     FROM public.articles ${where}
     ORDER BY published_at DESC NULLS LAST, created_at DESC
     LIMIT $${values.length}`,
    values
  );
  return result.rows;
}

async function dashboard(request, env) {
  const url = new URL(request.url);
  const region = url.searchParams.get("region") || undefined;
  const query = url.searchParams.get("query") || undefined;
  const limit = url.searchParams.get("limit") || 20;
  const data = await withDatabase(env, async (client) => {
    const articles = await getArticles(client, { region, query, limit });
    const counts = new Map();
    for (const article of articles) {
      for (const tag of article.tags || []) counts.set(tag, (counts.get(tag) || 0) + 1);
    }
    const topics = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([topic, mentions]) => ({ topic, mentions }));
    return { articles, topics, count: articles.length, generatedAt: new Date().toISOString() };
  });
  return json(data);
}

async function briefing(request, env) {
  const url = new URL(request.url);
  const language = url.searchParams.get("language") === "ar" ? "ar" : "en";
  const limit = Math.max(3, Math.min(20, Number(url.searchParams.get("limit") || 8)));
  const result = await withDatabase(env, async (client) => {
    const articles = await getArticles(client, { limit });
    const briefing = articles.length
      ? articles.map((article, index) => {
          const summary = language === "ar" ? article.summary_ar : article.summary_en;
          const why = language === "ar" ? article.why_it_matters_ar : article.why_it_matters_en;
          const opportunity = language === "ar" ? article.product_opportunity_ar : article.product_opportunity_en;
          return [
            `${index + 1}. ${article.title}`,
            summary || article.description,
            `${language === "ar" ? "الأهمية" : "Why it matters"}: ${why || (language === "ar" ? "لا يتوفر تحليل بعد." : "Analysis not available yet.")}`,
            opportunity ? `${language === "ar" ? "فرصة منتج" : "Product opportunity"}: ${opportunity}` : "",
            article.url
          ].filter(Boolean).join("\n");
        }).join("\n\n")
      : (language === "ar" ? "لا توجد مقالات مفهرسة بعد." : "No articles indexed yet.");
    return { language, count: articles.length, briefing };
  });
  return json(result);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") {
      return json({ error: "Method not allowed" }, 405);
    }
    try {
      if (url.pathname === "/health") {
        return json({ name: "ProductPulse", status: "ok", runtime: "cloudflare-workers" });
      }
      if (url.pathname === "/api/dashboard") return await dashboard(request, env);
      if (url.pathname === "/api/briefing") return await briefing(request, env);
      if (url.pathname === "/dashboard" || url.pathname === "/") {
        const assetUrl = new URL("/index.html", request.url);
        return env.ASSETS.fetch(new Request(assetUrl, request));
      }
      return env.ASSETS.fetch(request);
    } catch (error) {
      console.error("ProductPulse Worker error:", error);
      return json({ error: "ProductPulse could not complete the request" }, 500);
    }
  }
};
