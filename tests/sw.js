/* サービスワーカー（オフライン用キャッシュ）のテスト。使い方: node tests/sw.js [fp1 の app フォルダ]
   同じサイトに /takken/ と /fp1/ を並べて配信し（このPCの中だけで開くローカルサーバー）、実際のブラウザで確かめる。
   - 宅建版は、ほかのアプリのキャッシュを消さない。自分の古いキャッシュだけ消す
   - オフラインで開ける
   - キャッシュが消された（fp1 の更新など）あと、オンラインで一度開けば取り直す
   fp1 の app フォルダを渡すと、本物の fp1 の sw.js で消される場合も試す（fp1 のファイルは読むだけ） */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path"), os = require("os"), { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, ".."), FP1 = process.argv[2];
const SITE = fs.mkdtempSync(path.join(os.tmpdir(), "takken-sw-")) + "/site";
execFileSync("python3", [path.join(ROOT, "tools/pages_wrap.py"), SITE], { stdio: "ignore" });
const TYPES = { html: "text/html", json: "application/json", js: "text/javascript", css: "text/css", png: "image/png", webmanifest: "application/manifest+json" };
const server = http.createServer((q, s) => {
  const p = decodeURIComponent(new URL(q.url, "http://x").pathname);
  const base = p.startsWith("/takken/") ? [SITE, p.slice(8)] : p.startsWith("/fp1/") && FP1 ? [FP1, p.slice(5)] : null;
  const f = base && path.join(base[0], base[1] || "index.html");
  if (!f || !f.startsWith(base[0]) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { "Content-Type": TYPES[f.split(".").pop()] || "application/octet-stream" }); s.end(fs.readFileSync(f));
});
const ok = (c, m) => { if (!c) throw new Error(m); console.log("ok   " + m); };
(async () => {
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const U = `http://127.0.0.1:${server.address().port}`;
  const b = await chromium.launch(), ctx = await b.newContext(), page = await ctx.newPage();
  await ctx.route(/gstatic|googleapis/, r => r.abort());
  const keys = () => page.evaluate(() => caches.keys());
  const count = () => page.evaluate(async () => { const k = (await caches.keys()).find(x => x.startsWith("takken-")); return k ? (await (await caches.open(k)).keys()).length : 0; });
  const until = async (fn, m) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await page.waitForTimeout(100); } throw new Error("時間切れ: " + m); };
  let code = 0;
  try {
    // ほかのアプリのキャッシュと、宅建の古いキャッシュを先に作っておく
    await page.goto(U + "/takken/style.css");
    await page.evaluate(async () => { for (const k of ["fp1-v21", "other-app", "takken-v0"]) await (await caches.open(k)).put("/x", new Response("x")); });
    await page.goto(U + "/takken/"); await page.evaluate(() => navigator.serviceWorker.ready);
    await until(async () => !(await keys()).includes("takken-v0"), "古い宅建のキャッシュの削除");
    const k = await keys();
    ok(!k.includes("takken-v0") && k.filter(x => x.startsWith("takken-")).length === 1, "宅建の古いキャッシュだけを消す");
    ok(k.includes("fp1-v21") && k.includes("other-app"), "fp1 など、ほかのアプリのキャッシュは残す");
    const full = await count(); ok(full >= 17, `必要なファイルを保存（${full}件）`);
    await page.reload(); await page.waitForSelector("#main .panel");
    await ctx.setOffline(true); await page.reload(); await page.waitForSelector("#main .panel");
    ok((await page.textContent("h1")) === "宅建 過去問ドリル", "オフラインで開ける"); await ctx.setOffline(false);
    if (FP1) {   // 本物の fp1 の sw.js を動かす
      await page.goto(U + "/fp1/"); await page.evaluate(() => navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready));
      await until(async () => !(await keys()).includes("other-app"), "fp1 の sw.js による削除");
      ok(!(await keys()).some(x => x.startsWith("takken-")), "（確認）fp1 の sw.js は宅建のキャッシュも消す");
    } else { await page.evaluate(async () => { for (const x of await caches.keys()) if (x.startsWith("takken-")) await caches.delete(x); }); }
    await page.goto(U + "/takken/");
    await until(async () => await count() >= full, "取り直し");
    ok(true, "消されたあと、オンラインで一度開くと取り直す");
    if (FP1) ok((await keys()).some(x => x.startsWith("fp1-")), "取り直しても fp1 のキャッシュは残る");
    await ctx.setOffline(true); await page.reload(); await page.waitForSelector("#main .panel"); ok(true, "取り直したあともオフラインで開ける");
  } catch (e) { code = 1; console.log("FAIL " + e.message); }
  await b.close(); server.close(); process.exit(code);
})();
