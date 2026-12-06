import "dotenv/config";
import express from "express";
import { readFileSync } from "node:fs";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { getArticles } from "./store.js";
import { buildBriefing, clampInt, REGIONS, trendingTopics } from "./articles.js";
import { createProductPulseServer, SERVER_VERSION } from "./mcp.js";

const app = express();
const dashboardScript = readFileSync(new URL("../web/dist/app.js", import.meta.url), "utf8");
const dashboardTemplate = readFileSync(new URL("../web/index.html", import.meta.url), "utf8");
const dashboardHtml = dashboardTemplate.replace("__PRODUCTPULSE_BUNDLE__", dashboardScript);

app.get("/", (_req, res) => res.json({
  name: "ProductPulse",
  status: "ok",
  version: SERVER_VERSION,
  mcp: "/mcp"
}));

app.get("/dashboard", (_req, res) => {
  res.type("html").send(dashboardHtml);
});

app.get("/api/dashboard", async (req, res, next) => {
  try {
    const regionValue = typeof req.query.region === "string" ? req.query.region : undefined;
    const region = regionValue && (REGIONS as readonly string[]).includes(regionValue) ? regionValue : undefined;
    const query = typeof req.query.query === "string" ? req.query.query.slice(0, 160) : undefined;
    const limit = clampInt(req.query.limit, 1, 100, 20);
    const articles = await getArticles({ region, query, limit });
    const topics = trendingTopics(articles);
    res.json({ articles, topics, count: articles.length, generatedAt: new Date().toISOString() });
  } catch (error) {
    next(error);
  }
});

app.get("/api/briefing", async (req, res, next) => {
  try {
    const language = req.query.language === "ar" ? "ar" : "en";
    const limit = clampInt(req.query.limit, 3, 20, 8);
    const articles = await getArticles({ limit });
    res.json({ language, count: articles.length, briefing: buildBriefing(articles, language) });
  } catch (error) {
    next(error);
  }
});

const handler = createMcpHandler(
  () => createProductPulseServer({
    getArticles,
    getDashboardHtml: async () => dashboardHtml,
    emptyHint: "set DATABASE_URL and run ingestion."
  }),
  { onerror: (error) => console.error("[ProductPulse MCP]", error) }
);

app.all("/mcp", toNodeHandler(handler));

const port = Number(process.env.PORT || 3000);
app.listen(port, "0.0.0.0", () => {
  console.log(`ProductPulse MCP listening on 0.0.0.0:${port}/mcp`);
});
