import { cp, mkdir, readFile, writeFile } from "node:fs/promises";

const template = await readFile("web/index.html", "utf8");
const bundle = await readFile("web/dist/app.js", "utf8");
if (!template.includes("__PRODUCTPULSE_BUNDLE__")) {
  throw new Error("Dashboard HTML bundle placeholder is missing");
}
const html = template.replace("__PRODUCTPULSE_BUNDLE__", bundle);
await mkdir("worker/public", { recursive: true });
await writeFile("worker/public/index.html", html);
// Static pages served as-is by Workers Assets (/privacy -> privacy.html).
await writeFile("worker/public/privacy.html", await readFile("web/privacy.html", "utf8"));
// Article images (cover art for Substack/LinkedIn), served at /media/<file> with CORS so editors can fetch them.
await cp("web/media", "worker/public/media", { recursive: true });
await writeFile("worker/public/_headers", "/media/*\n  Access-Control-Allow-Origin: *\n  Cache-Control: public, max-age=86400\n");
console.log("Built standalone ProductPulse dashboard at worker/public/index.html");
