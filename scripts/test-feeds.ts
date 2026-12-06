// Compares the Worker's lightweight feed parser with rss-parser on saved feed files.
// Usage: npx tsx scripts/test-feeds.ts <feed.xml>...
import { readFileSync } from "node:fs";
import Parser from "rss-parser";
import { parseFeed } from "../src/feeds.js";

const parser = new Parser();
for (const file of process.argv.slice(2)) {
  const xml = readFileSync(file, "utf8");
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) parseFeed(xml, 20);
  const ms = (performance.now() - t0) / 20;
  const ours = parseFeed(xml, 20);
  const ref = (await parser.parseString(xml)).items.slice(0, 20);
  const refUrls = ref.map((i) => { const u = new URL(i.link!); u.hash = ""; return u.toString(); });
  const sameUrls = ours.every((it, i) => it.url === refUrls[i]);
  const sameTitles = ours.every((it, i) => it.title === ref[i]!.title?.trim());
  const dates = ours.filter((i) => i.publishedAt).length;
  console.log(`${file}: ${ours.length}/${ref.length} items, urls ${sameUrls ? "match" : "DIFFER"}, titles ${sameTitles ? "match" : "DIFFER"}, dates ${dates}, parse ${ms.toFixed(2)} ms`);
  const first = ours[0]!;
  console.log(`   first: ${first.title.slice(0, 70)} | ${first.publishedAt} | tags=${first.categories.slice(0, 4).join(",")} | desc=${first.description.slice(0, 80)}`);
  if (!sameTitles) ours.forEach((it, i) => { if (it.title !== ref[i]!.title?.trim()) console.log("   title diff:", JSON.stringify(it.title), "vs", JSON.stringify(ref[i]!.title)); });
}
