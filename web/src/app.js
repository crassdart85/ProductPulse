import { App } from "@modelcontextprotocol/ext-apps";

const app = new App({ name: "ProductPulse", version: "0.2.0" });
const root = document.getElementById("app");
let lang = (document.documentElement.lang || "en").toLowerCase().startsWith("ar") ? "ar" : "en";
let theme = "light";
let articles = [];
let topics = [];
let category = "all";
let region = "all";
let query = "";
let briefing = "";
let busy = false;
let standalone = false;

const words = {
  en: { strap:"PRODUCT INTELLIGENCE, WITHOUT THE NOISE", sub:"AI, technology & product intelligence for builders and decision-makers.", refresh:"Refresh", briefing:"Daily briefing", search:"Search intelligence…", all:"All", ai:"AI", technology:"Technology", product:"Product", startup:"Startups", global:"Global", mena:"MENA", egypt:"Egypt", latest:"Latest intelligence", trending:"Trending topics", why:"Why it matters", opportunity:"Product opportunity", read:"Read source", noData:"No articles indexed yet. Run the scheduled RSS ingestion to bring the feed to life.", noResults:"No matching articles. Try another search or filter.", error:"Could not load intelligence. Check the server configuration and try again.", language:"العربية", regions:"All regions", high:"High", medium:"Medium", low:"Low", emptyTopics:"Topics appear after articles are indexed." },
  ar: { strap:"ذكاء المنتجات، بلا ضجيج", sub:"ذكاء اصطناعي وتقنية وإدارة منتجات لصنّاع المنتجات وأصحاب القرار.", refresh:"تحديث", briefing:"موجز اليوم", search:"ابحث في المحتوى…", all:"الكل", ai:"ذكاء اصطناعي", technology:"تقنية", product:"منتجات", startup:"شركات ناشئة", global:"عالمي", mena:"الشرق الأوسط وشمال أفريقيا", egypt:"مصر", latest:"أحدث المستجدات", trending:"الموضوعات الرائجة", why:"لماذا يهمنا؟", opportunity:"فرصة للمنتج", read:"اقرأ المصدر", noData:"لا توجد مقالات مفهرسة بعد. شغّل عملية جمع الأخبار المجدولة لبدء عرض المحتوى.", noResults:"لا توجد نتائج مطابقة. جرّب كلمات بحث أو عوامل تصفية أخرى.", error:"تعذّر تحميل المحتوى. تحقق من إعدادات الخادم وحاول مجددًا.", language:"English", regions:"كل المناطق", high:"مرتفعة", medium:"متوسطة", low:"منخفضة", emptyTopics:"ستظهر الموضوعات بعد فهرسة المقالات." }
};
const t = () => words[lang];
const esc = value => String(value == null ? "" : value).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const dateText = value => { if (!value) return ""; const d = new Date(value); return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat(lang === "ar" ? "ar" : "en", { month:"short",day:"numeric",year:"numeric" }).format(d); };
const localized = (a, base) => a[base + (lang === "ar" ? "_ar" : "_en")] || a[base + "_en"] || (base === "summary" ? a.description : "") || "";
function filtered() {
  return articles.filter(a => (category === "all" || a.category === category) && (region === "all" || a.region === region) &&
    (!query || [a.title,a.description,a.summary_en,a.summary_ar].concat(a.tags || []).join(" ").toLowerCase().includes(query.toLowerCase())));
}
function render() {
  const w = t();
  root.dir = lang === "ar" ? "rtl" : "ltr";
  const list = filtered();
  const cats = ["all","ai","technology","product","startup"];
  const regions = ["all","global","mena","egypt"];
  root.innerHTML =
    '<main class="shell">' +
      '<header class="topbar"><div class="brand"><span class="mark">P</span><span>Product<span class="accent">Pulse</span></span></div><div class="actions"><button id="lang" class="quiet">' + w.language + '</button><button id="refresh" class="outline" ' + (busy ? "disabled" : "") + '>↻ ' + w.refresh + '</button></div></header>' +
      '<section class="hero"><div class="hero-copy"><div class="eyebrow"><i></i>' + w.strap + '</div><h1>ProductPulse<span>.</span></h1><p>' + w.sub + '</p><div class="hero-actions"><button id="briefing" class="primary">✦ ' + w.briefing + '</button><small><i></i> RSS intelligence · 15 min polling</small></div></div><div class="orbit"><div class="ring r1"></div><div class="ring r2"></div><div class="orb-core">P<span>.</span></div><b class="dot d1"></b><b class="dot d2"></b><b class="dot d3"></b></div></section>' +
      '<section class="toolbar"><form id="search-form" class="search"><span>⌕</span><input id="query" placeholder="' + w.search + '" value="' + esc(query) + '"><button type="submit">↵</button></form><nav class="regions">' + regions.map(r => '<button data-region="' + r + '" class="' + (region === r ? "selected" : "") + '">' + (r === "all" ? w.regions : w[r]) + '</button>').join("") + '</nav></section>' +
      '<section class="grid"><div class="feed"><div class="section-head"><div><small>THE SIGNAL</small><h2>' + w.latest + '</h2></div><span class="count">' + list.length + ' ' + (lang === "ar" ? "مقال" : "articles") + '</span></div>' +
      '<nav class="categories">' + cats.map(c => '<button data-category="' + c + '" class="' + (category === c ? "active" : "") + '">' + w[c] + '</button>').join("") + '</nav>' +
      '<div id="briefing-box">' + (briefing ? '<section class="briefing"><div><b>✦ ' + (lang === "ar" ? "موجز ProductPulse" : "Your ProductPulse briefing") + '</b><button id="close-briefing">×</button></div><pre>' + esc(briefing) + '</pre></section>' : "") + '</div>' +
      '<div class="articles">' + (list.length ? list.map(a => '<article class="article"><div class="meta"><b>' + esc(a.source_name) + '</b><span>·</span><span>' + esc(dateText(a.published_at)) + '</span><em class="imp imp-' + esc(a.importance || "medium") + '">' + w[a.importance || "medium"] + '</em></div><h3>' + esc(a.title) + '</h3><p>' + esc(localized(a,"summary")) + '</p>' +
        (localized(a,"why_it_matters") ? '<div class="insight"><b>' + w.why + '</b><p>' + esc(localized(a,"why_it_matters")) + '</p></div>' : "") +
        (localized(a,"product_opportunity") ? '<div class="opportunity"><b>✦ ' + w.opportunity + '</b><p>' + esc(localized(a,"product_opportunity")) + '</p></div>' : "") +
        ((a.also_covered || []).length ? '<p class="also">' + (lang === "ar" ? "تغطية أخرى: " : "Also covered by: ") + Object.values(a.also_covered.reduce((m, o) => { (m[o.source] = m[o.source] || Object.assign({ count: 0 }, o)).count++; return m; }, {})).map(o => '<a href="' + esc(/^https?:\/\//i.test(o.url) ? o.url : "#") + '" target="_blank" rel="noopener" title="' + esc(o.title) + '">' + esc(o.source) + '</a>' + (o.count > 1 ? " ×" + o.count : "")).join(" · ") + '</p>' : "") +
        '<footer><div class="tags">' + (a.tags || []).slice(0,4).map(tag => '<span>' + esc(tag) + '</span>').join("") + '</div><button data-url="' + esc(a.url) + '">' + w.read + ' ↗</button></footer></article>').join("") :
        '<div class="empty">' + (articles.length ? w.noResults : w.noData) + '</div>') + '</div></div>' +
      '<aside><section class="side-card"><small>WHAT’S MOVING</small><h2>' + w.trending + '</h2><div class="topics">' + (topics.length ? topics.slice(0,8).map((topic,i) => '<div><i>0' + (i+1) + '</i><b>' + esc(topic.topic) + '</b><strong>' + topic.mentions + '</strong></div>').join("") : '<p>' + w.emptyTopics + '</p>') + '</div></section><section class="editorial"><div>✦</div><small>THE PRODUCT LENS</small><h3>' + (lang === "ar" ? "لا تكتفِ بمعرفة ما حدث." : "Don’t just know what happened.") + '</h3><p>' + (lang === "ar" ? "افهم تأثيره على السوق والمستخدمين وفرص المنتجات القادمة." : "Understand what changes for markets, users, and the products worth building next.") + '</p></section><div class="footnote">PRODUCTPULSE · BUILT FOR THE CURIOUS</div></aside></section>' +
    '</main>';
  root.querySelector("#lang").onclick = () => { lang = lang === "en" ? "ar" : "en"; render(); };
  root.querySelector("#refresh").onclick = refresh;
  root.querySelector("#briefing").onclick = loadBriefing;
  root.querySelector("#search-form").onsubmit = event => { event.preventDefault(); query = root.querySelector("#query").value.trim(); runSearch(); };
  root.querySelectorAll("[data-category]").forEach(el => el.onclick = () => { category = el.dataset.category; render(); });
  root.querySelectorAll("[data-region]").forEach(el => el.onclick = () => { region = el.dataset.region; category = "all"; refresh(); });
  root.querySelectorAll("[data-url]").forEach(el => el.onclick = () => standalone ? window.open(el.dataset.url, "_blank", "noopener,noreferrer") : app.openLink({ url: el.dataset.url }));
  const close = root.querySelector("#close-briefing");
  if (close) close.onclick = () => { briefing = ""; render(); };
  document.documentElement.dataset.theme = theme;
}
async function tool(name,args) {
  busy = true; render();
  try {
    if (standalone) {
      const params = new URLSearchParams(Object.entries(args || {}).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]));
      const endpoint = name === "get_daily_briefing" ? "/api/briefing" : "/api/dashboard";
      const response = await fetch(endpoint + "?" + params.toString());
      if (!response.ok) throw new Error("Dashboard API returned " + response.status);
      const data = await response.json();
      return name === "get_daily_briefing"
        ? { content: [{ type: "text", text: data.briefing || "" }] }
        : { structuredContent: data };
    }
    const result = await app.callServerTool({ name, arguments: args });
    if (result.isError) throw new Error("MCP tool returned an error");
    return result;
  } catch (error) {
    console.error(error);
    root.querySelector(".articles").innerHTML = '<div class="empty">' + t().error + '</div>';
    return null;
  } finally { busy = false; render(); }
}
async function refresh() {
  const result = await tool("get_dashboard_data", { region: region === "all" ? undefined : region, limit: 20 });
  if (result && result.structuredContent) {
    articles = result.structuredContent.articles || [];
    topics = result.structuredContent.topics || [];
    category = "all"; query = ""; briefing = ""; render();
  }
}
async function runSearch() {
  if (!query) return refresh();
  const result = await tool("search_intelligence", { query, limit: 30 });
  if (result && result.structuredContent) { articles = result.structuredContent.articles || []; render(); }
}
async function loadBriefing() {
  const result = await tool("get_daily_briefing", { language: lang, limit: 8 });
  if (result) {
    const block = (result.content || []).find(item => item.type === "text");
    briefing = block ? block.text : (lang === "ar" ? "لا توجد مقالات كافية." : "No briefing available yet.");
    render();
  }
}
app.ontoolresult = result => {
  const data = result.structuredContent || {};
  if (data.articles) articles = data.articles;
  if (data.topics) topics = data.topics;
  render();
};
app.onhostcontextchanged = context => {
  if (context.locale && context.locale.toLowerCase().startsWith("ar")) lang = "ar";
  if (context.locale && context.locale.toLowerCase().startsWith("en")) lang = "en";
  if (context.theme) theme = context.theme;
  render();
};
render();
app.connect().then(() => {
  const context = app.getHostContext();
  if (context && context.locale && context.locale.toLowerCase().startsWith("ar")) lang = "ar";
  if (context && context.theme) theme = context.theme;
  render();
}).catch(error => {
  console.info("MCP host not detected; using standalone ProductPulse dashboard.", error);
  standalone = true;
  refresh();
});
