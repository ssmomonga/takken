/* 宅建 過去問ドリル サービスワーカー
   同じサイトのファイルは「ネットワーク優先・失敗したらキャッシュ」。オフラインでも前回取得した版で動く。
   Firebase や Google Fonts など他サイトへの通信には関与しない。

   ssmomonga.github.io には FP1級のドリル（キャッシュ名 fp1-…）など別のアプリもあり、キャッシュの置き場所は共通。
   - 消すのは「takken-」で始まる古い宅建用キャッシュだけ。ほかのアプリのキャッシュには触らない
   - 読み出しも宅建用のキャッシュだけから行う
   - fp1 の sw.js は更新時に自分以外のキャッシュをすべて消すので、宅建用も消えることがある。
     そのため、オンラインで画面を開くたびに、欠けているファイルがあれば取り直す（refill） */
const PREFIX = "takken-";
const CACHE = PREFIX + "v1";
const CORE = ["./", "./index.html", "./style.css",
  "./js/core.js", "./js/store.js", "./js/drill.js", "./js/quiz.js", "./js/stats.js", "./js/about.js",
  "./questions.json", "./past.json", "./manifest.webmanifest", "./firebase-config.js",
  "./icons/icon-192x192.png", "./icons/icon-512x512.png", "./icons/icon-maskable-512x512.png", "./icons/apple-touch-icon.png",
  /*FIGS*/];   // 図（figs/*.png）は公開時に tools/pages_wrap.py がここに書き足す
const fresh = u => new Request(u, {cache: "reload"});
async function refill() {   // 欠けているファイルだけ取り直す（1つ失敗してもほかは続ける）
  const c = await caches.open(CACHE);
  await Promise.all(CORE.map(async u => {
    if (await c.match(u)) return;
    try { const res = await fetch(fresh(u)); if (res.ok) await c.put(u, res); } catch {}
  }));
}
self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE.map(fresh))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  // GitHub Pages はファイルを10分間ブラウザに覚えさせるので、毎回サーバーに更新を確かめる（変わっていなければ再ダウンロードしない）
  const net = fetch(req, {cache: "no-cache"});
  e.respondWith(net.then(res => {
    if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(req, copy))); }
    return res;
  }).catch(async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req, {ignoreSearch: true});
    if (hit) return hit;
    return (req.mode === "navigate" && await c.match("./index.html")) || Response.error();
  }));
  if (req.mode === "navigate") e.waitUntil(net.then(refill, () => {}));
});
