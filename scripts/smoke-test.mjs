#!/usr/bin/env node
// Smoke-tests a deployed ProductPulse Worker.
// Usage: node scripts/smoke-test.mjs https://productpulse.<subdomain>.workers.dev [--allow-empty]
// --allow-empty: pass even if the database has no articles yet.

const base = process.argv[2]?.replace(/\/+$/, "");
const allowEmpty = process.argv.includes("--allow-empty");
if (!base || !/^https?:\/\//.test(base)) {
  console.error("Usage: node scripts/smoke-test.mjs <worker-base-url> [--allow-empty]");
  process.exit(2);
}

const failures = [];
const check = async (name, fn) => {
  try {
    const detail = await fn();
    console.log(`✔ ${name}${detail ? ` — ${detail}` : ""}`);
  } catch (error) {
    failures.push(name);
    console.error(`✘ ${name} — ${error instanceof Error ? error.message : error}`);
  }
};
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

async function getJson(path) {
  const response = await fetch(base + path, { headers: { accept: "application/json" } });
  assert(response.ok, `HTTP ${response.status}`);
  return response.json();
}

let rpcId = 0;
async function mcp(method, params = {}) {
  const response = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18"
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params })
  });
  assert(response.ok, `HTTP ${response.status}`);
  const text = await response.text();
  // Responses may be plain JSON or a single SSE "data:" frame.
  const payload = text.trimStart().startsWith("{")
    ? text
    : text.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5)).join("");
  const message = JSON.parse(payload);
  assert(!message.error, `JSON-RPC error: ${message.error?.message}`);
  return message.result;
}

await check("GET /health", async () => {
  const body = await getJson("/health");
  assert(body.status === "ok", `status=${body.status}`);
  assert(body.database === "hyperdrive-bound", `database=${body.database}`);
  return `v${body.version}`;
});

await check("GET /api/dashboard reads Neon", async () => {
  const body = await getJson("/api/dashboard?limit=5");
  assert(Array.isArray(body.articles), "articles missing");
  assert(allowEmpty || body.count > 0, "no articles returned — has ingestion run?");
  return `${body.count} articles, newest: ${body.articles[0]?.title ?? "n/a"}`;
});

await check("GET /api/briefing?language=ar", async () => {
  const body = await getJson("/api/briefing?language=ar&limit=3");
  assert(body.language === "ar" && typeof body.briefing === "string", "unexpected body");
  return `${body.count} items`;
});

await check("GET / serves dashboard HTML", async () => {
  const response = await fetch(`${base}/`);
  assert(response.ok, `HTTP ${response.status}`);
  const html = await response.text();
  assert(html.includes("ProductPulse"), "dashboard markup not found");
  return `${Math.round(html.length / 1024)} KiB`;
});

await check("MCP initialize", async () => {
  const result = await mcp("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "productpulse-smoke-test", version: "1.0.0" }
  });
  return `${result.serverInfo?.name} ${result.serverInfo?.version}`;
});

await check("MCP tools/list", async () => {
  const result = await mcp("tools/list");
  const names = result.tools.map((tool) => tool.name);
  for (const expected of ["get_latest_news", "search_intelligence", "get_daily_briefing", "open_productpulse_dashboard"]) {
    assert(names.includes(expected), `missing tool ${expected}`);
  }
  return `${names.length} tools`;
});

await check("MCP tools/call get_latest_news", async () => {
  const result = await mcp("tools/call", { name: "get_latest_news", arguments: { limit: 3 } });
  assert(!result.isError, "tool returned isError");
  return `${result.structuredContent?.count ?? 0} articles`;
});

await check("MCP dashboard resource", async () => {
  const result = await mcp("resources/read", { uri: "ui://productpulse/dashboard-v1.html" });
  assert(result.contents?.[0]?.text?.includes("ProductPulse"), "dashboard resource empty");
  return result.contents[0].mimeType;
});

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed: ${failures.join(", ")}`);
  process.exit(1);
}
console.log("\nAll smoke tests passed.");
