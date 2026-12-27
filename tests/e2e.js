/* 宅建 過去問ドリル 回帰テスト（Playwright）
   使い方: node tests/e2e.js [テスト名の一部…]
   - tools/pages_wrap.py で配信用ファイルを一時フォルダに作り、https://takken.test/ に割り当てて開く（ローカルサーバー不要）
   - スマホ幅（390px）。外部（Google Fonts・Firebase）は遮断
   - 問題データは tests/fixture.js の架空のもの。端末保存モードと、サーバー同期をまねた偽サーバーのモードの両方を試す
   - アプリの内部の変数（quiz・F・Hist など）も一部で直接確かめる（リファクタリングで名前を変えたら合わせて直す） */
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os"), { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const SITE = fs.mkdtempSync(path.join(os.tmpdir(), "takken-site-")) + "/site";
execFileSync("python3", [path.join(ROOT, "tools/pages_wrap.py"), SITE], { stdio: "ignore" });
const { Q, P } = require("./fixture");   // 架空の問題データ。questions.json・past.json の代わりに返す
const NCALC = Q.filter(x => x.calc).length;
const TYPES = { html: "text/html", json: "application/json", js: "text/javascript", css: "text/css", png: "image/png", webmanifest: "application/manifest+json" };

/* 偽の claude.ai db（localStorage の __fakedb に保存。update/set は入れ子の map を深くマージ＝Firestore の merge と同じ扱い） */
function fakeClaude(opts) {
  const KEY = "__fakedb", W = "__fakedb_writes";
  const load = () => JSON.parse(localStorage.getItem(KEY) || "{}");
  const save = d => localStorage.setItem(KEY, JSON.stringify(d));
  const merge = (a, b) => { const o = { ...(a || {}) }; for (const [k, v] of Object.entries(b)) o[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(o[k], v) : v; return o; };
  let listeners = [];
  const emit = () => { const d = load(); const snap = { metadata: { fromCache: false }, docs: Object.keys(d).map(id => ({ id, data: () => JSON.parse(JSON.stringify(d[id])) })) }; listeners.forEach(f => setTimeout(() => f(snap), 0)); };
  const put = (id, fn) => { const d = load(); fn(d); save(d); localStorage.setItem(W, String(+(localStorage.getItem(W) || 0) + 1)); emit(); };
  const write = (id, fn) => {
    if (localStorage.getItem("__fakedb_fail") === "1") return Promise.reject({ code: "unavailable" });
    if (localStorage.getItem("__fakedb_hang") === "1") return new Promise(() => {});   // 返事が来ない（オフライン・送信中に閉じた）
    const ms = +localStorage.getItem("__fakedb_delay");   // 通信の時間。書き込みの返事より先に、変更の通知が届く
    if (ms) return new Promise((r, ng) => setTimeout(() => {
      if (localStorage.getItem("__fakedb_fail") === "1") return ng({ code: "unavailable" });   // 送信の途中で失敗
      put(id, fn); setTimeout(r, ms); }, ms));
    put(id, fn); return Promise.resolve(); };
  const col = {
    doc: id => ({ set: v => write(id, d => { d[id] = merge(d[id], v); }), update: v => write(id, d => { d[id] = merge(d[id], v); }), delete: () => write(id, d => { delete d[id]; }) }),
    onSnapshot: (next) => { listeners.push(next); emit(); return () => { listeners = listeners.filter(f => f !== next); }; },
  };
  window.claude = { use: async n => n === "db" ? { collection: () => col } : n === "user" ? { id: async () => "u1" } : null };
}

/* 偽の Firebase（localStorage の __fb に「保存先のパス → 内容」で保存） */
function fakeFirebase() {
  const load = () => JSON.parse(localStorage.getItem("__fb") || "{}");
  const merge = (a, b) => { const o = { ...(a || {}) }; for (const [k, v] of Object.entries(b)) o[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(o[k], v) : v; return o; };
  const ls = [];
  const collection = c => ({
    doc: id => ({ set: async v => { const d = load(), k = c + "/" + id; d[k] = merge(d[k], v); localStorage.setItem("__fb", JSON.stringify(d)); ls.forEach(f => f()); } }),
    onSnapshot: next => { const f = () => next({ metadata: { fromCache: false }, docs: Object.entries(load()).filter(([k]) => k.startsWith(c + "/")).map(([k, v]) => ({ id: k.split("/").pop(), data: () => v })) }); ls.push(f); setTimeout(f, 0); },
  });
  const auth = { getRedirectResult: async () => {}, onAuthStateChanged: f => { setTimeout(() => f({ uid: "u1", email: "test@example.com" }), 0); return () => {}; } };
  window.firebase = { apps: [], initializeApp() {}, auth: () => auth, firestore: () => ({ enablePersistence: async () => {}, collection }) };
}

/* PWA 版でログイン済みの状態をまねる（firebase-config.js の代わりに読み込ませる。保存先は fakeClaude と同じ偽サーバー） */
const fakeLogin = () => `(${fakeClaude})();
  const fakeCol = window.claude.use("db").then(d => d.collection("x")); delete window.claude;
  window.TAKKEN_FIREBASE = {};
  FB.start = async () => { FB.user = { email: "test" }; const col = await fakeCol;
    if (localStorage.getItem("__fakedb_readfail") === "1") col.onSnapshot = (next, err) => { setTimeout(() => err({ code: "unavailable" }), 0); };
    return { user: FB.user, col }; };`;

let browser, failed = 0, passed = 0;
const only = process.argv.slice(2);
async function newPage({ db = false, init, fb = false, pwa = false, slow = [], broken = [] } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await ctx.newPage(); page.setDefaultTimeout(8000);
  page.errors = [];
  page.on("pageerror", e => page.errors.push(e.message));
  if (db) await ctx.addInitScript(fakeClaude);
  if (init) await ctx.addInitScript(init);
  await ctx.route("https://takken.test/**", async r => {
    const p = decodeURIComponent(new URL(r.request().url()).pathname).replace(/^\//, "") || "index.html";
    if (broken.includes(p)) return r.fulfill({ status: 500, body: "" });
    if (slow.includes(p)) await new Promise(s => setTimeout(s, 700));
    if (p === "firebase-config.js") return r.fulfill({ body: pwa ? fakeLogin() : `window.TAKKEN_FIREBASE=${fb ? "{}" : "null"};`, contentType: "text/javascript" });
    if (p === "questions.json") return r.fulfill({ json: Q });
    if (p === "past.json") return r.fulfill({ json: P });
    const f = path.join(SITE, p);
    if (f.startsWith(SITE) && fs.existsSync(f) && fs.statSync(f).isFile()) r.fulfill({ body: fs.readFileSync(f), contentType: TYPES[f.split(".").pop()] || "application/octet-stream" });
    else r.fulfill({ status: 404, body: "" });
  });
  await ctx.route(/gstatic|googleapis/, r => fb && r.request().url().includes("firebasejs") ? r.fulfill({ contentType: "text/javascript", body: r.request().url().includes("app-compat") ? `(${fakeFirebase})();` : "" }) : r.abort());
  await page.goto("https://takken.test/index.html");
  await page.waitForFunction(() => document.querySelector("#main .panel") || document.querySelector("#main .view"));
  page.ctx = ctx;
  return page;
}
const ev = (page, fn, arg) => page.evaluate(fn, arg);
const txt = (page, sel) => page.$eval(sel, e => e.textContent);
const texts = (page, sel) => page.$$eval(sel, es => es.map(e => e.textContent));
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); }
function ok(c, msg) { if (!c) throw new Error(msg); }
async function setF(page, f) { await ev(page, f => { Object.assign(F, f); saveF(); render(); }, f); }
async function start(page) { await page.click(".start-bar button.primary"); await page.waitForSelector(".q-head"); }
const tests = [];
const test = (name, fn, opts) => tests.push({ name, fn, opts });

/* ---------- 起動・出題設定 ---------- */
test("起動と件数表示", async page => {
  eq(await txt(page, "h1"), "宅建 過去問ドリル", "タイトル");
  eq(await texts(page, "#tabs a"), ["出題", "成績", "使い方・収録情報"], "タブ");
  ok((await txt(page, "#main")).includes(`一問一答 ${Q.length}肢・過去問 ${P.length}問`), "出題モードの件数");
  ok((await txt(page, "#storeNote")).includes("このブラウザにのみ保存"), "保存先の表示（端末）");
  ok((await txt(page, ".start-bar .avail")).includes(`${Q.length} / ${Q.length}`), "条件に合う肢");
});
test("絞り込み（試験回・分類・計算・フラグ）", async page => {
  await setF(page, { type: "calc" });
  ok((await txt(page, ".start-bar .avail")).includes(`${NCALC} / ${Q.length}`), "計算問題の件数");
  await setF(page, { type: "text" });
  ok((await txt(page, ".start-bar .avail")).includes(`${Q.length - NCALC} /`), "計算以外の件数");
  await setF(page, { type: "", exams: ["202501"], subs: ["C3"] });
  const n = Q.filter(x => x.id.startsWith("202501") && x.sub === "C3").length;
  ok((await txt(page, ".start-bar .avail")).includes(`${n} /`), "試験回＋分類");
  await setF(page, { exams: [], subs: [], lv: ["0"] });
  ok((await txt(page, ".start-bar .avail")).includes(`0 /`), "フラグ0（初期は全部3）");
  await setF(page, { lv: [] });
  await page.click('.radio button:has-text("過去問")');
  ok((await txt(page, ".start-bar .avail")).includes(`${P.length} / ${P.length}`), "過去問の件数");
  ok(await page.$('h2:has-text("1回分を通して解く")'), "1回分の欄");
  eq(page.errors, [], "エラー");
});

/* ---------- 一問一答 ---------- */
test("一問一答：解答・解説・パス・フラグ・結果", async page => {
  await setF(page, { count: "10" });
  await start(page);
  ok((await txt(page, ".q-head")).includes("1 / 10"), "進捗");
  const id0 = await ev(page, () => quiz.list[0]);
  await page.keyboard.press("1");
  await page.waitForSelector(".verdict");
  const it = Q.find(x => x.id === id0);
  ok((await txt(page, ".verdict")).startsWith(it.answer ? "正解" : "不正解"), "判定");
  ok(await page.$(".explain"), "解説");
  ok(await page.$(".ox button.correct"), "正解側が緑");
  eq((await ev(page, id => Hist.get(id), id0)).length, 1, "履歴に記録");
  await page.keyboard.press("Enter");
  ok((await txt(page, ".q-head")).includes("2 / 10"), "次へ");
  // フラグ：2個目を押す→2、F キーで1つ減る
  const id1 = await ev(page, () => quiz.list[1]);
  await page.click(".flaggrp button:nth-child(2)");
  eq(await ev(page, id => Hist.level(id), id1), 2, "フラグ2");
  await page.keyboard.press("f");
  eq(await ev(page, id => Hist.level(id), id1), 1, "Fキーで1");
  await page.keyboard.press("p");   // パス
  ok((await txt(page, ".score")).includes("パス 1"), "パス数");
  eq((await ev(page, id => Hist.get(id), id1)).length, 0, "パスは履歴に残らない");
  for (let i = 0; i < 8; i++) { await page.keyboard.press("0"); await page.keyboard.press("Enter"); }
  await page.waitForSelector('h2:has-text("結果")');
  const big = await txt(page, ".big");
  ok(/9\s*\/?/.test(big) || big.includes("/9"), "結果の解答数9");
  ok(await page.$(`button:has-text("パスした1肢を解く")`), "パスした肢を解くボタン");
  const day = await ev(page, () => Hist.daily[dayKey(new Date())]);
  eq(day.l, 9, "日ごとの解答数");
  eq(await ev(page, () => JSON.parse(localStorage.getItem("takken.sessions") || "[]").length), 0, "完了で中断データ削除");
  eq(page.errors, [], "エラー");
});
test("一問一答：前の問題の読み返し・元の過去問", async page => {
  await start(page);
  await ev(page, () => { quiz.list = ["202501-k09-4", "202501-k01-2", "202001-k06-3"]; render(); });
  await page.click(".qidbtn");
  ok((await txt(page, ".orig .oh")).includes("正解は肢を解答した後"), "解答前は正解を出さない");
  eq(await texts(page, ".orig .curtag"), ["この肢"], "この肢の印");
  await page.keyboard.press("1");
  ok((await txt(page, ".orig .oh")).includes("正解は 2"), "解答後に正解");
  await page.keyboard.press("Enter");
  ok(!(await page.$(".orig")), "次の肢で閉じる");
  await page.click('button:has-text("前の問題")');
  ok(await page.$(".rvnote"), "読み返し表示");
  ok(await page.$(".explain"), "読み返しで解説");
  await page.keyboard.press("Escape");
  ok(!(await page.$(".rvnote")), "戻る");
  await page.keyboard.press("1"); await page.keyboard.press("Enter");
  ok(!(await page.$(".qidbtn")), "past.json に無い問題はボタンなし");
  eq(page.errors, [], "エラー");
});

test("読み返し：「前の問題」と同じ場所に「次の問題」", async page => {
  await start(page); await page.setViewportSize({ width: 390, height: 844 });
  for (let i = 0; i < 2; i++) { await page.keyboard.press("1"); await page.keyboard.press("Enter"); }
  const B = ".q-head .qhb:first-of-type", box = () => page.$eval(B, e => { const r = e.getBoundingClientRect(); return [e.textContent, r.x, r.y + scrollY, r.width, r.height].map(v => typeof v === "number" ? Math.round(v) : v); });
  const rv = () => ev(page, () => quiz.rv), sess = () => ev(page, () => [quiz.i, quiz.results.length, localStorage.getItem("takken.sessions")]);
  const a = await box(), s0 = await sess(); eq(a[0], "前の問題", "はじめ");
  await page.click(B); const b = await box(); eq(b[0], "次の問題", "読み返し中"); eq(b.slice(1), a.slice(1), "同じ場所・大きさ");
  await page.click('.rvnav button:has-text("前の")'); eq(await rv(), 0, "さらに前へ"); eq((await box()).slice(1), a.slice(1), "同じ場所");
  await page.click(B); eq(await rv(), 1, "1つ次へ"); await page.click(B); eq(await rv(), null, "今の問題に戻る");
  eq(await box(), a, "「前の問題」に戻る"); eq(await sess(), s0, "解答・中断データは変わらない"); eq(page.errors, [], "エラー");
});

test("一問一答：キーボードは 1 で○、0 で×、2 は割り当てなし", async page => {
  await start(page); const picked = () => ev(page, () => quiz.picked);
  await page.keyboard.press("2"); eq(await picked(), null, "2 では解答しない");
  await page.keyboard.press("0"); eq(await picked(), false, "0 は×"); await page.keyboard.press("Enter");
  await page.keyboard.press("1"); eq(await picked(), true, "1 は○"); eq(page.errors, [], "エラー");
});

test("矢印キーでフラグの増減（↑→で＋1、↓←で−1）", async page => {
  await start(page); const lv = () => ev(page, () => Hist.level(document.querySelector(".panel .flaggrp").dataset.id)), press = async k => { await page.keyboard.press(k); return lv(); };
  eq([await lv(), await press("ArrowUp")], [3, 3], "3 で止まる");
  eq([await press("ArrowDown"), await press("ArrowLeft"), await press("ArrowDown"), await press("ArrowLeft")], [2, 1, 0, 0], "減らす・0 で止まる");
  eq([await press("ArrowUp"), await press("ArrowRight")], [1, 2], "増やす"); eq(await ev(page, () => quiz.picked), null, "解答はしない");
  await page.keyboard.press("1"); eq(await press("ArrowLeft"), 1, "解答後"); await page.keyboard.press("Enter");
  await page.click('button:has-text("前の問題")'); eq(await press("ArrowRight"), 2, "読み返し中"); eq(await ev(page, () => quiz.rv), 0, "読み返しのまま");
  eq(page.errors, [], "エラー");
});

/* ---------- 過去問 ---------- */
test("過去問：4択・解説の出し分け", async page => {
  await setF(page, { mode: "past" });
  await start(page);
  await ev(page, () => { quiz.list = ["202501-k05", "202501-k03", "202501-k04", "202501-k48"]; render(); });
  await page.keyboard.press("1");
  ok((await txt(page, ".verdict")).includes("正解は"), "判定");
  eq((await texts(page, "span.label")).filter(t => t === "解説").length, 1, "計算問題は解説1つ");
  await page.keyboard.press("Enter"); eq(await texts(page, ".pitems b"), ["ア", "イ", "ウ", "エ"], "個数問題の記述"); await page.keyboard.press("4");
  eq(await texts(page, ".lexp .lh span:first-child"), ["ア", "イ", "ウ", "エ"], "個数問題は記述ごと");
  await page.keyboard.press("Enter"); await page.keyboard.press("1");
  eq(await texts(page, ".lexp .lh span:first-child"), ["ア", "イ", "ウ"], "組合せ問題は記述ごと");
  await page.keyboard.press("Enter"); ok((await txt(page, ".lawnote")).includes("試験当時の統計"), "統計の注意書きは解答前から出す");
  await page.keyboard.press("1"); eq((await page.$$(".lexp .explain")).length, 4, "統計の問題も解説を出す");
  eq(page.errors, [], "エラー");
});
test("過去問：1回分を通して解くと得点を記録", async page => {
  await page.click('.radio button:has-text("過去問")');
  await page.click('.qitem:has-text("令和2年度（2020年）10月") button:has-text("解く")');
  const n = await ev(page, () => quiz.list.length);
  eq(n, P.filter(x => x.id.startsWith("202001")).length, "全問"); eq(n, 49, "法改正の1問を除く");
  const ans = await ev(page, () => quiz.list.map(id => getItem(id).answer));
  for (let i = 0; i < n; i++) { await page.keyboard.press(String(i < 10 ? ans[i] : (ans[i] % 4) + 1)); await page.keyboard.press("Enter"); }
  await page.waitForSelector('h2:has-text("の得点")');
  ok((await txt(page, "#main")).includes("10点") && (await txt(page, "#main")).includes("49点満点"), "1問1点");
  eq(await ev(page, () => Hist.scores["202001"].map(x => [x.c, x.n])), [[10, n]], "得点");
  eq(page.errors, [], "エラー");
});

/* ---------- 中断 ---------- */
test("中断と続きから（3つまで・条件の復元）", async page => {
  const runOne = async f => { await setF(page, f); await start(page); await page.keyboard.press("1"); await page.keyboard.press("Enter"); await page.click('button:has-text("中断")'); await page.click('button:has-text("出題設定に戻る")'); };
  await runOne({ exams: ["202001"], subs: [], count: "10" });
  await page.waitForTimeout(5);
  await runOne({ exams: ["202002"], subs: [], count: "10" });
  await runOne({ exams: ["202501"], subs: ["A3"], count: "10" });
  eq((await page.$$(".resume .rsm")).length, 3, "3つ");
  ok((await txt(page, ".start-bar")).includes("いちばん古い中断"), "4つ目の注意");
  eq((await texts(page, ".rsm-n"))[0], "一問一答／令和7年度／A 時効", "名前");
  await runOne({ exams: ["202501"], subs: [], count: "10" });
  const names = await texts(page, ".rsm-n");
  eq(names.length, 3, "3つまで");
  ok(!names.some(x => x === "一問一答／令和2年度"), "いちばん古いものを破棄");
  await setF(page, { exams: [], subs: ["A1"] });
  await page.reload(); await page.waitForSelector(".resume");
  const nm1 = (await texts(page, ".rsm-n"))[1];
  await page.click(".resume .rsm >> nth=1 >> button:has-text(\"続きから\")");
  eq(await txt(page, ".qname"), nm1, "出題中も同じ名前"); await ev(page, () => { quiz.name = ""; render(); }); eq(await txt(page, ".qname"), "一問一答", "名前の無い古いデータ"); await ev(page, n => { quiz.name = n; render(); }, nm1);
  ok((await txt(page, ".q-head")).includes("2 / "), "2問目から");
  eq(await ev(page, () => [F.exams, F.subs]), [["202501"], ["A3"]], "条件の復元");
  // 破棄
  await page.click('button:has-text("中断")'); await page.click('button:has-text("出題設定に戻る")');
  await page.click(".resume .rsm >> nth=0 >> button:has-text(\"破棄する\")");
  await page.click('.resume button.danger:has-text("破棄する")');
  eq((await page.$$(".resume .rsm")).length, 2, "破棄");
  eq(page.errors, [], "エラー");
});
test("中断データの名前（分類の書き方）", async page => {
  const names = await ev(page, () => {
    const all = CATS.flatMap(c => c.subs.map(x => x[0])), out = [];
    const nm = f => { Object.assign(F, { mode: "limb", exams: [], type: "", lv: [], pick: "random" }, f); return filterName(); };
    out.push(nm({ subs: all }));
    out.push(nm({ subs: all, exams: ["202501"] }));
    out.push(nm({ subs: all, exams: ["202002"] }));
    out.push(nm({ subs: all.filter(x => x[0] === "A" || x[0] === "C") }));
    out.push(nm({ subs: all.slice(1) }));
    out.push(nm({ subs: all.filter(x => x[0] === "C") }));
    out.push(nm({ subs: ["C3"] }));
    out.push(nm({ subs: ["C3", "C4"] }));
    out.push(nm({ subs: [] }));
    return out;
  });
  eq(names, ["一問一答／全科目", "一問一答／令和7年度／全科目", "一問一答／令和2年度12月／全科目", "一問一答／A 権利関係・C 税・価格", "一問一答／47分類", "一問一答／C 税・価格", "一問一答／C 所得税（譲渡所得）", "一問一答／C 税・価格の2分類", "一問一答／全範囲"], "名前");
});

/* ---------- 正誤の記録は8回 ---------- */
test("正誤の記録：8回分（10回分あっても新しい8回を使う）", async page => {
  const r = await ev(page, () => {
    const id = ITEMS[0].id, a = Array.from({ length: 10 }, (_, i) => [i < 2 ? 0 : 1, 1000 + i]); Hist.docs[id.slice(0, 6)] = { [id]: a };
    const s = statOf(id); Hist.record(id, false); return [s.n, s.ok, Hist.docs[id.slice(0, 6)][id].length, Hist.get(id).at(-1)[0], Hist.get(id)[0][1]]; });
  eq(r, [8, 8, 8, 0, 1003], "8回");
});
test("1回分の得点の記録：8回分", async page => {
  await ev(page, () => { Hist.scores["202501"] = Array.from({ length: 10 }, (_, i) => ({ c: 20 + i, n: 50, t: 1000 + i })); lsSet("takken.statMode", "past"); statMode = "past"; location.hash = "#stats"; });
  const row = '.panel:has(h2:text("1回分の得点（直近8回）")) tbody tr:has-text("28・29")'; await page.waitForSelector(row);
  eq(await page.$eval(row + " td:nth-child(2)", e => e.textContent), "8", "古い10回分が残っていても8回を表示"); ok(!(await txt(page, row)).includes("21・"), "古い2回は出さない");
  eq(await ev(page, () => { Hist.addScore("202501", { c: 40, n: 50 }); return Hist.scores["202501"].map(x => x.c); }), [23, 24, 25, 26, 27, 28, 29, 40], "記録後は8回");
});
test("成績：正答率の棒の色（70・80・90%で4色）", async page => {
  eq(await ev(page, () => [null, 0, 69, 70, 79, 80, 89, 90, 100].map(rateColor)), ["--line", "--r0", "--r0", "--r70", "--r70", "--r80", "--r80", "--r90", "--r90"].map(x => `var(${x})`), "境目");
  await page.click('#tabs a:has-text("成績")'); await page.waitForSelector(".rkey");
  eq(await texts(page, ".rkey span"), ["90%以上", "80%以上", "70%以上", "70%未満"], "凡例");
  eq(new Set(await page.$$eval(".rkey i", e => e.map(x => getComputedStyle(x).backgroundColor))).size, 4, "4色とも違う");
});
test("成績：カレンダーは月曜始まり", async page => {
  await page.click('#tabs a:has-text("成績")'); await page.waitForSelector(".cal");
  eq(await texts(page, ".cal-w"), ["月", "火", "水", "木", "金", "土", "日"], "曜日の見出し");
  for (const [y, m, lead, days] of [[2026, 10, 6, 30], [2026, 5, 0, 30], [2026, 7, 5, 31], [2026, 1, 6, 28]]) {   // 11月＝日曜、6月＝月曜、8月＝土曜、2月＝日曜で始まる
    await ev(page, a => { calYM = a; render(); }, [y, m]);
    const c = await page.$$eval(".cal > *", e => e.slice(7).map(x => [x.className, x.querySelector(".cd")?.textContent || ""]));
    eq([c.filter(x => x[0] === "cal-e").length >= lead, c.findIndex(x => x[1] === "1"), c.filter(x => x[1]).length], [true, lead, days], `${y}年${m + 1}月`);
    ok(c.every((x, i) => !x[1] || (/ sat/.test(x[0]) === (i % 7 === 5) && / sun/.test(x[0]) === (i % 7 === 6))), `${m + 1}月：土日の色の列`); }
  eq(page.errors, [], "エラー");
});
test("成績：全体の欄の並び（4行）", async page => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.click('#tabs a:has-text("成績")'); await page.waitForSelector(".total");
  for (const [m, U] of [["過去問", "問"], ["一問一答", "肢"]]) {
    await page.click(`button:has-text("${m}")`);
    const r = await page.$$eval(".total .big", b => b.map(x => [...x.children].map(d => [d.lastChild.textContent.replace(/（最大.*/, ""), d.getBoundingClientRect().top])));
    eq(r.map(x => x.map(y => y[0])), [["収録" + U + "数", "解いたことのある" + U, "前回不正解"], ["正答率（各" + U + "の直近8回）"], ["フラグ 0", "フラグ 1", "フラグ 2", "フラグ 3"], ["フラグ総数"]], m + "：並び");
    ok(r.every(x => new Set(x.map(y => y[1])).size === 1), m + "：各行が途中で折り返さない"); }
  eq(page.errors, [], "エラー");
});
test("成績：フラグの数ごとの問題数", async page => {
  await ev(page, () => { ITEMS.filter(x => x.cat === "C").slice(0, 6).forEach((x, i) => Hist.setLevel(x.id, i < 3 ? 0 : i < 5 ? 1 : 2)); });
  await page.click('#tabs a:has-text("成績")'); await page.waitForSelector(".flt");
  const rows = () => page.$$eval(".flt tbody tr", r => r.map(x => [...x.cells].map(c => c.textContent)));
  const n = await ev(page, () => [ITEMS.length, ITEMS.filter(x => x.cat === "C").length]);
  let r = await rows(); eq(r.length, 6, "全体と5科目"); eq(r[0], ["全体", "3", "2", "1", String(n[0] - 6), String(n[0])], "全体"); eq(r[3], ["C 税・価格", "3", "2", "1", String(n[1] - 6), String(n[1])], "税・価格");
  for (const m of ["過去問"]) {
    await page.click(`button:has-text("${m}")`); r = await rows();
    ok(r.every(x => +x[1] + +x[2] + +x[3] + +x[4] === +x[5]), m + "：行の合計"); ok([1, 2, 3, 4, 5].every(k => r.slice(1).reduce((a, x) => a + +x[k], 0) === +r[0][k]), m + "：科目の合計＝全体");
    eq(+r[0][5], await ev(page, () => MODES[statMode].list().length), m + "：件数"); }
  eq(page.errors, [], "エラー");
});
test("成績：科目ごとにたためる", async page => {
  await page.click('#tabs a:has-text("成績")'); await page.waitForSelector(".cal");
  const P2 = '.panel:has(h2:text("科目・分類別"))', rows = () => page.$$eval(P2 + " tbody tr", r => r.length);
  eq(await rows(), 52, "はじめは全部開く"); await page.click(P2 + " tbody tr:first-child button.fold"); eq(await rows(), 38, "A をたたむ");
  await page.reload(); await page.waitForSelector(".cal"); eq(await rows(), 38, "開き直しても残る");
  await page.click(P2 + ' button:has-text("すべてたたむ")'); eq(await rows(), 5, "すべてたたむ"); await page.click(P2 + ' button:has-text("すべて開く")'); eq(await rows(), 52, "すべて開く");
});

test("苦手優先：最近正解した問題は出にくい", async page => {
  const r = await ev(page, () => {
    const now = nowSec(), D = 86400, ids = ITEMS.slice(0, 6).map(x => x.id), docs = {}, put = (id, a) => { (docs[id.slice(0, 6)] = docs[id.slice(0, 6)] || {})[id] = a; };
    put(ids[0], [[1, now]]); put(ids[1], [[1, now - 3.5 * D]]); put(ids[2], [[1, now - 30 * D]]); put(ids[3], [[1, now - D], [0, now]]);
    Hist.docs = docs; const f = ids.map(id => Math.round(restFactor(id, now) * 100) / 100);
    const A = ITEMS.slice(100, 120), B = ITEMS.slice(200, 220); for (const it of A) put(it.id, [[1, now]]); for (const it of B) put(it.id, [[1, now - 30 * D]]);
    let a = 0, b = 0; for (let k = 0; k < 400; k++) for (const it of weakPick([...A, ...B], 4)) A.includes(it) ? a++ : b++; return { f, ratio: b / a }; });
  eq(r.f, [0.1, 0.55, 1, 1, 1, 1], "直後・3.5日後・30日後・最後が誤答・未解答"); ok(r.ratio > 5, "出にくさ " + r.ratio);
});

/* ---------- 出題順 ---------- */
test("出題順：1つの欄で選べる・番号順", async page => {
  const P = '.panel:has(h2:text-is("出題順"))';
  for (const mode of ["past", "limb"]) {
    await ev(page, m => { Object.assign(F, { mode: m, pick: "random", count: "10", exams: ["202501", "202001"], subs: [], type: "", lv: [] }); render(); }, mode);
    for (const t of ["苦手問題を優先", "試験回・問題番号順"]) {
      await page.click(`${P} button:has-text("${t}")`);
      eq(await page.$$eval(P + " .chips button, " + P + " button", bs => [...new Set(bs.map(b => b.textContent))]), ["ランダム", "苦手問題を優先", "試験回・問題番号順"], mode + " 選択肢はいつも3つ");
    }
    ok(!(await txt(page, '.panel:has(h2:text-is("出題数"))')).includes("出題順"), "出題数の欄に出題順は出さない");
    await page.click(".start-bar .btn.primary");
    const got = await ev(page, () => quiz.list);
    const want = await ev(page, m => (m === "past" ? PITEMS : ITEMS).filter(x => x.id.startsWith("202001-")).map(x => x.id).slice(0, 10), mode);
    eq(got, want, mode + " 番号順");
    await ev(page, () => { quiz = null; render(); });
  }
});

/* ---------- 苦手度 ---------- */
test("苦手度と優先出題", async page => {
  const r = await ev(page, () => {
    const id = "202501-k01-1", t = 1700000000;
    const set = a => { Hist.docs["202501"] = { [id]: a }; };
    const out = {};
    set([]); Hist.levels[id] = 3; out.unans3 = weakness(id);
    Hist.levels[id] = 0; out.unans0 = weakness(id);
    Hist.levels[id] = 3; set([[0, t], [0, t + 1], [0, t + 2]]); out.allWrong = weakness(id);
    Hist.levels[id] = 0; set([[1, t], [1, t + 1], [1, t + 2]]); out.allRight = weakness(id);
    Hist.levels[id] = 3; set([[0, t]]); out.oneWrong = weakness(id);
    Hist.docs = {}; Hist.levels = {};
    const list = ITEMS.slice(0, 200); list.forEach((it, i) => { Hist.levels[it.id] = i < 20 ? 3 : 0; });
    let hi = 0, lo = 0; for (let k = 0; k < 300; k++) for (const it of weakPick(list, 10)) { if (+Hist.levels[it.id] === 3) hi++; else lo++; }
    return { ...out, ratio: (hi / 20) / (lo / 180) };
  });
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  ok(near(r.unans3, 0.7) && near(r.unans0, 0.3) && near(r.allWrong, 1) && near(r.allRight, 0) && near(r.oneWrong, 0.8), "苦手度 " + JSON.stringify(r));
  ok(r.ratio > 3, "苦手度の高い肢が選ばれやすい " + r.ratio);
});

/* ---------- 成績 ---------- */
test("成績：全体・カレンダー・フラグ+1・リセット", async page => {
  await setF(page, { count: "10" }); await start(page);
  for (let i = 0; i < 10; i++) { await page.keyboard.press("1"); await page.keyboard.press("Enter"); }
  await page.click('button:has-text("出題設定に戻る")');
  await page.click('#tabs a[data-v="stats"]'); await page.waitForSelector(".cal");
  const big = await texts(page, ".big b");
  eq(big[0], String(Q.length), "収録肢数");
  eq(big[1], "10", "解いたことのある肢");
  eq(big[8], String(Q.length * 3), "フラグ総数");
  ok(await page.$(".cal-d.today .cn"), "今日のマスに数");
  ok((await txt(page, ".cal-d.today")).includes("10"), "今日10肢");
  ok(await page.$(".cal-d.today .cf"), "フラグ総数の旗");
  await page.click('button:has-text("フラグをすべて +1")'); await page.click('button:has-text("+1 する")');
  eq((await texts(page, ".big b"))[8], String(Q.length * 3), "3は3のまま");
  await ev(page, () => { Hist.setLevel("202501-k01-1", 1); render(); });
  await page.click('button:has-text("フラグをすべて +1")'); await page.click('button:has-text("+1 する")');
  eq(await ev(page, () => Hist.level("202501-k01-1")), 2, "+1");
  await page.click('button:has-text("解答履歴とフラグをリセット")'); 
  const b1 = await (await page.$('.confirm button:has-text("次へ")')).boundingBox();
  await page.click('.confirm button:has-text("次へ")');
  ok((await txt(page, ".confirm")).includes("最後の確認"), "2回目の確認");
  const b2 = await (await page.$('button:has-text("本当に消去する")')).boundingBox();
  ok(b2.x >= b1.x + b1.width, "連打で消えないよう、実行ボタンは1回目のボタンと重ならない");
  eq((await texts(page, ".big b"))[1], "10", "2回目の確認まではまだ消えない");
  await page.click('.confirm button:has-text("やめる")');
  ok(!(await page.$(".confirm")), "やめると確認を閉じる");
  eq((await texts(page, ".big b"))[1], "10", "やめたら消えない");
  await page.click('button:has-text("解答履歴とフラグをリセット")'); await page.click('.confirm button:has-text("次へ")');
  await page.click('button:has-text("本当に消去する")');
  eq((await texts(page, ".big b"))[1], "0", "履歴が消える");
  eq(await ev(page, () => Hist.level("202501-k01-1")), 3, "フラグは3に");
  await page.click('.radio button:has-text("過去問")');
  ok(await page.$('h2:has-text("1回分の得点")'), "過去問の得点表");
  eq(page.errors, [], "エラー");
});
test("成績：科目・分類別のフラグの残り／総数", async page => {
  await ev(page, () => { for (const it of ITEMS.filter(x => x.sub === "C3")) Hist.setLevel(it.id, 1); });
  await page.click('#tabs a[data-v="stats"]'); await page.waitForSelector(".cal");
  const n = Q.filter(x => x.sub === "C3").length, nc = Q.filter(x => x.cat === "C").length;
  const rows = await page.$$eval('.panel:has(h2:text("科目・分類別")) tbody tr', rs => rs.map(r => [r.cells[0].textContent.replace(/^[▼▶]/, ""), r.querySelector(".tfl")?.textContent]));
  eq(rows.find(r => r[0] === "所得税（譲渡所得）")[1], `${n}/${n * 3}`, "譲渡所得（全部フラグ1）");
  eq(rows.find(r => r[0] === "C 税・価格評定")[1], `${nc * 3 - n * 2}/${nc * 3}`, "科目の合計");
  eq(rows.length, 52, "5科目＋47分類（一問一答に無い統計を除く）");
  ok(rows.every(r => r[1]), "全行にフラグ");
  eq(await texts(page, '.panel:has(h2:text("科目・分類別")) th'), ["科目・分類", "肢数", "正答率", "", "フラグ", "残り"], "科目・分類別の列");
  const cells = await page.$$eval('.panel:has(h2:text("科目・分類別")) tbody tr', rs => rs.map(r => [r.cells[0].textContent.replace(/^[▼▶]/, ""), r.cells.length, r.cells[5].textContent]));
  eq(cells.find(r => r[0] === "所得税（譲渡所得）"), ["所得税（譲渡所得）", 6, "33%"], "残りの割合");
  eq(await ev(page, () => [restPct(0, 9), restPct(1, 900), restPct(899, 900), restPct(9, 9)]), ["0%", "1%", "99%", "100%"], "割合の端の値");
  ok((await txt(page, '.panel:has(h2:text("試験回別")) thead')).includes("前回×"), "試験回別は前回×のまま");
  ok(await page.$(".cal-det"), "選んだ日の詳細は残す");
  ok(!(await txt(page, "#main")).includes("マスの数字は"), "カレンダーの説明文は出さない");
  eq(page.errors, [], "エラー");
});
test("書き出しと取り込み", async page => {
  const data = await ev(page, () => {
    Hist.record("202501-k01-1", true); Hist.record("202501-k01-1", false); Hist.setLevel("202501-k01-1", 1); Hist.addScore("202501", { c: 30, n: 50 });
    return Hist.exportData();
  });
  eq(data.h["202501"]["202501-k01-1"].length, 2, "書き出しに履歴");
  const n = await ev(page, async d => { Hist.docs = {}; Hist.levels = {}; Hist.scores = {}; return Hist.importData(d); }, data);
  eq(n, 1, "取り込み件数");
  eq(await ev(page, () => [Hist.get("202501-k01-1").length, Hist.level("202501-k01-1"), Hist.scores["202501"].length]), [2, 1, 1], "取り込み後");
  const n2 = await ev(page, d => Hist.importData(d), data);
  eq(await ev(page, () => Hist.get("202501-k01-1").length), 2, "重複は除く");
  let err = await ev(page, () => Hist.importData({ app: "x" }).then(() => null, e => e.message));
  ok(err, "形式違いはエラー");
});
test("使い方・収録情報", async page => {
  await page.click('#tabs a[data-v="about"]'); await page.waitForSelector('h2:has-text("問題番号の読み方")');
  ok((await txt(page, "#main")).includes("問題番号の読み方"), "読み方");
  eq((await page.$$("#main table tbody tr")).length, 3, "3回分");
  eq(page.errors, [], "エラー");
});

/* ---------- 偽サーバーでの保存と同期 ---------- */
test("db：まとめて送信・再読み込みで復元", async page => {
  ok((await txt(page, "#storeNote")).includes("あなた専用の領域"), "保存先の表示（サーバー）");
  await setF(page, { count: "10" }); await start(page);
  const id0 = await ev(page, () => quiz.list[0]);
  const w0 = await ev(page, () => +localStorage.getItem("__fakedb_writes") || 0);
  await page.keyboard.press("1");
  await page.click(".flaggrp button:nth-child(1)");
  await page.waitForTimeout(50);
  eq(await ev(page, () => +localStorage.getItem("__fakedb_writes") || 0), w0, "解答・フラグでは送信しない");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(100);
  const w1 = await ev(page, () => +localStorage.getItem("__fakedb_writes") || 0);
  ok(w1 > w0 && w1 - w0 <= 3, `次へでまとめて送信（${w1 - w0}回）`);
  const db = await ev(page, () => JSON.parse(localStorage.getItem("__fakedb")));
  eq(db["h-" + id0.slice(0, 6)].h[id0].length, 1, "履歴の記録");
  eq(db.levels.l[id0], 1, "フラグの記録");
  ok(db.daily, "日ごとの記録");
  await page.reload(); await page.waitForSelector(".resume");
  eq(await ev(page, id => [Hist.get(id).length, Hist.level(id)], id0), [1, 1], "再読み込み後に復元");
  eq(page.errors, [], "エラー");
}, { db: true });
test("db：送信に失敗したら端末に残して再送", async page => {
  await setF(page, { count: "10" }); await start(page);
  const id0 = await ev(page, () => quiz.list[0]);
  await ev(page, () => localStorage.setItem("__fakedb_fail", "1"));
  await page.keyboard.press("1"); await page.keyboard.press("Enter");
  await page.waitForTimeout(100);
  const pend = await ev(page, () => JSON.parse(localStorage.getItem("takken.pending")));
  ok(pend.h[id0.slice(0, 6)][id0], "未送信分が残る");
  await ev(page, () => localStorage.setItem("__fakedb_fail", "0"));
  await page.reload(); await page.waitForTimeout(300);
  const db = await ev(page, () => JSON.parse(localStorage.getItem("__fakedb")));
  eq(db["h-" + id0.slice(0, 6)].h[id0].length, 1, "次回起動時に送信");
  eq(Object.keys((await ev(page, () => JSON.parse(localStorage.getItem("takken.pending")))).h).length, 0, "pending が空に");
}, { db: true });
test("db：ほかの肢の履歴を消さない（入れ子の更新）", async page => {
  await ev(page, () => { Hist.record("202501-k01-1", true); }); await ev(page, () => Hist.flush());
  await ev(page, () => { Hist.record("202501-k02-1", false); }); await ev(page, () => Hist.flush());
  await page.waitForTimeout(50);
  const db = await ev(page, () => JSON.parse(localStorage.getItem("__fakedb")));
  eq(Object.keys(db["h-202501"].h).sort(), ["202501-k01-1", "202501-k02-1"], "両方残る");
}, { db: true });

test("書き出しデータ：fp1 のものは取り込まない", async page => {
  eq((await ev(page, () => Hist.exportData())).app, "takken", "識別名");
  const e = await ev(page, () => Hist.importData({ app: "fp1", h: { "202501": { "202501-k01-1": [[1, 1000]] } } }).then(() => null, e => e.message));
  ok(e && e.includes("FP1級"), "断る理由 " + e); eq(await ev(page, () => Hist.get("202501-k01-1").length), 0, "取り込まれない");
});
test("端末の保存データの名前はすべて takken. で始まる", async page => {
  await setF(page, { count: "10" }); await start(page); await page.keyboard.press("1"); await page.click(".flaggrp button:nth-child(1)");
  await ev(page, () => Hist.addScore("202501", { c: 1, n: 50 })); await page.click('#tabs a[data-v="stats"]'); await page.waitForSelector(".cal"); await page.click(".fold");
  const k = await ev(page, () => Object.keys(localStorage)); ok(k.length >= 6 && k.every(x => x.startsWith("takken.")), JSON.stringify(k));
});
/* ログイン：偽の Firebase（gstatic のスクリプトの代わり）。保存先と、ログイン前の記録の取り込みを確かめる */
const LOCAL = () => { if (localStorage.getItem("__init")) return; localStorage.setItem("__init", "1"); const s = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  s("takken.hist", { "202501": { "202501-k01-1": [[1, 1000]] } }); s("takken.levels", { "202501-k01-1": 1 }); s("takken.scores", { "202501": [{ c: 30, n: 50, t: 1000 }] });
  s("takken.daily", { "2026-01-01": { l: 5, lo: 4 } }); s("fp1.hist", { "202601": { a: 1 } }); };
test("ログイン：保存先は users/<uid>/takken、ログイン前の記録を取り込む", async page => {
  await page.waitForFunction(() => !localStorage.getItem("takken.hist"), null, { timeout: 8000 });
  const d = await ev(page, () => JSON.parse(localStorage.getItem("__fb")));
  eq(Object.keys(d).every(k => k.startsWith("users/u1/takken/")), true, "保存先 " + Object.keys(d));
  eq(d["users/u1/takken/h-202501"].h["202501-k01-1"], [2001], "履歴（数値に変換）");
  eq([d["users/u1/takken/levels"].l["202501-k01-1"], d["users/u1/takken/scores"].s["202501"][0].c, d["users/u1/takken/daily"].d["2026-01-01"].l], [1, 30, 5], "フラグ・得点・日ごと");
  ok(await ev(page, () => localStorage.getItem("fp1.hist")), "fp1 の保存データには触らない"); eq(page.errors, [], "エラー");
}, { fb: true, init: LOCAL });

test("過去問：正解が2つある問題は、どちらを選んでも正解", async page => {
  const p = P.find(x => x.alt), names = [p.answer, p.alt[0]];
  for (const k of [...names, [1, 2, 3, 4].find(x => !names.includes(x))]) {
    await ev(page, id => startQuiz([id], "past", ""), p.id); await page.waitForSelector(".pch"); await page.keyboard.press(String(k));
    const right = names.includes(k); ok((await txt(page, ".verdict")).startsWith(right ? "正解　" : "不正解"), "判定 " + k);
    ok((await txt(page, ".verdict")).includes(names.join("・")), "正解番号の表示"); eq((await page.$$(".pch .correct")).length, 2, "緑は2つ");
    ok((await txt(page, "#main")).includes("正誤は問わない"), "問わない記述"); eq(await ev(page, id => Hist.get(id).at(-1)[0], p.id), right ? 1 : 0, "履歴"); }
  eq(page.errors, [], "エラー");
});

/* ---------- PWA：ログイン前の記録を、ログイン後に取り込む（2026-12-27 fp1 から） ---------- */
const preLogin = () => { if (localStorage.getItem("__init")) return; localStorage.setItem("__init", "1");
  localStorage.setItem("takken.hist", JSON.stringify({ "202501": { "202501-k01-1": [[1, 2000]], "202501-k01": [[0, 2100]] }, "202001": { "202001-k02": [[1, 2200]] } }));
  localStorage.setItem("__fakedb", JSON.stringify({ "h-202501": { h: { "202501-k01-1": [[0, 1000]] } } })); };
const loginState = page => ev(page, () => ({ local: JSON.parse(localStorage.getItem("takken.hist")), db: JSON.parse(localStorage.getItem("__fakedb")), pend: Object.keys((JSON.parse(localStorage.getItem("takken.pending")) || {}).h || {}) }));
const kept = (s, msg) => { eq(Object.keys(s.local || {}).sort(), ["202001", "202501"], msg + "：端末の履歴が残る"); eq([s.db["h-202501"].h, s.pend], [{ "202501-k01-1": [[0, 1000]] }, []], msg + "：サーバーは変えない"); };
for (const f of ["questions.json", "past.json"]) {
  test(`PWA：${f} が遅くても、端末の履歴を消さずに取り込む`, async page => {
    await page.waitForFunction(() => dataState === "ok" && PITEMS.length); await page.waitForTimeout(500);
    const s = await loginState(page);
    eq([s.local, s.db["h-202501"].h, s.db["h-202001"]?.h], [null, { "202501-k01-1": [[0, 1000], [1, 2000]], "202501-k01": [[0, 2100]] }, { "202001-k02": [[1, 2200]] }], "取り込み後");
  }, { pwa: true, init: preLogin, slow: [f] });
  test(`PWA：${f} が読めないときは取り込まず、端末の履歴を残す`, async page => {
    await page.waitForTimeout(1200); ok(await ev(page, () => FB.user), "ログイン済み"); kept(await loginState(page), f);
  }, { pwa: true, init: preLogin, broken: [f] });
}
test("PWA：サーバーの履歴が読めないときは取り込まず、端末の履歴を残す", async page => {
  await page.waitForTimeout(1200); kept(await loginState(page), "読み込みエラー");
}, { pwa: true, init: `(${preLogin})(); localStorage.setItem("__fakedb_readfail", "1");` });
const setLocal = (local, db) => `if (!localStorage.getItem("__init")) { localStorage.setItem("__init", "1");
  for (const [k, v] of Object.entries(${JSON.stringify(local)})) localStorage.setItem("takken." + k, JSON.stringify(v));
  localStorage.setItem("__fakedb", ${JSON.stringify(JSON.stringify(db))}); }`;
const A = "202501-k01-1", B = "202501-k02-1", sc = (c, t) => ({ c, n: 50, t });
const PRE = { levels: { [A]: 0, [B]: 1 }, scores: { "202501": [sc(30, 1000), sc(40, 3000)], "202001": [sc(25, 1500)] },
  daily: { "2026-12-01": { l: 20, lo: 10, p: 5, po: 4, fl: 100 }, "2026-12-02": { l: 7, lo: 6, fl: 90 } } };
test("PWA：ログイン前のフラグ・得点・日ごとの記録は、同期側に無い分だけ取り込む", async page => {
  await page.waitForTimeout(600);
  const r = await ev(page, () => ({ d: JSON.parse(localStorage.getItem("__fakedb")), left: ["hist", "levels", "scores", "daily"].filter(k => localStorage.getItem("takken." + k)), bak: JSON.parse(localStorage.getItem("takken.preLogin")) }));
  eq([r.d.levels.l[A], r.d.levels.l[B]], [2, 1], "フラグ：同期側にある肢は変えない");
  eq(r.d.scores.s, { "202501": [sc(30, 1000), sc(35, 2000), sc(40, 3000)], "202001": [sc(25, 1500)] }, "得点は時刻で合わせる");
  eq([r.d.daily.d["2026-12-01"], r.d.daily.d["2026-12-02"]], [{ l: 3, lo: 2, fl: 200, p: 5, po: 4 }, { l: 7, lo: 6 }], "日ごとの記録");
  eq([r.left, r.bak?.levels], [[], PRE.levels], "端末から消し、控えを残す");
  await page.reload(); await page.waitForTimeout(500);
  eq((await loginState(page)).db.scores.s["202501"].length, 3, "2回目の起動で増えない"); eq(page.errors, [], "エラー");
}, { pwa: true, init: setLocal(PRE, { levels: { l: { [A]: 2 } }, scores: { s: { "202501": [sc(35, 2000)] } }, daily: { d: { "2026-12-01": { l: 3, lo: 2, fl: 200 } } } }) });
test("PWA：初めて同期するときは、ログイン前の記録をすべて取り込む", async page => {
  await page.waitForTimeout(600); const d = (await loginState(page)).db;
  eq([d.levels.l, d.scores.s, d.daily.d["2026-12-01"], d.daily.d["2026-12-02"]], [PRE.levels, PRE.scores, PRE.daily["2026-12-01"], PRE.daily["2026-12-02"]], "すべて入る");
}, { pwa: true, init: setLocal(PRE, {}) });

/* ---------- db：送信中のできごと（2026-12-27 fp1 から） ---------- */
const slowDb = () => localStorage.setItem("__fakedb_delay", "40");
const doc = page => ev(page, () => JSON.parse(localStorage.getItem("__fakedb")) || {});
test("db：初めての同期で、続けて送っても得点などが空にならない", async page => {
  await ev(page, async () => { Hist.record("202501-k01-1", true); Hist.record("202001-k01-1", false); Hist.setLevel("202501-k01-1", 1); Hist.addScore("202501", { c: 30, n: 50 }); await Hist.flush(); });
  await page.waitForTimeout(100); const d = await doc(page), day = Object.values(d.daily.d)[0];
  eq([d["h-202501"].h["202501-k01-1"]?.length, d["h-202001"].h["202001-k01-1"]?.length, d.levels.l["202501-k01-1"], d.scores.s["202501"]?.[0].c, day?.l], [1, 1, 1, 30, 2], "すべて保存");
}, { db: true, init: slowDb });
test("db：送信中に次の問題を解いても、日ごとの数と画面の記録が減らない", async page => {
  const r = await ev(page, async () => {
    Hist.record("202501-k01-1", true); await Hist.flush(); await new Promise(r => setTimeout(r, 100));
    Hist.record("202501-k02-1", true); Hist.addScore("202501", { c: 30, n: 50 }); const p = Hist.flush();
    await new Promise(r => setTimeout(r, 60));   // 履歴の書き込みの通知だけが届いた時点
    const mid = [Hist.get("202501-k02-1").length, (Hist.scores["202501"] || []).length];
    Hist.record("202501-k03-1", true); await p; await Hist.flush(); await new Promise(r => setTimeout(r, 100)); return mid; });
  eq(r, [1, 1], "送信中の画面側の記録"); eq(Object.values((await doc(page)).daily.d)[0].l, 3, "日ごとの解答数");
}, { db: true, init: slowDb });
test("db：送信中に閉じても、次に開いたときに送り直す", async page => {
  await ev(page, () => { localStorage.setItem("__fakedb_hang", "1"); Hist.record("202501-k01-1", true); Hist.addScore("202501", { c: 30, n: 50 }); Hist.flush(); });
  await page.waitForTimeout(50); await ev(page, () => localStorage.setItem("__fakedb_hang", "0"));
  await page.reload(); await page.waitForTimeout(500); const d = await doc(page);
  eq([d["h-202501"]?.h["202501-k01-1"]?.length, d.scores?.s["202501"]?.length], [1, 1], "送り直し");
  eq(await ev(page, () => Object.values(JSON.parse(localStorage.getItem("takken.pending"))).map(m => Object.keys(m).length)), [0, 0, 0, 0], "送信待ちが空に");
}, { db: true });
const histLeft = async page => [Object.keys(await doc(page)).filter(k => k.startsWith("h-")), await ev(page, () => Hist.get("202501-k01-1").length + Hist.get("202001-k01-1").length)];
test("db：送信中にリセットしても、消した履歴が戻らない", async page => {
  await ev(page, async () => { Hist.record("202501-k01-1", true); Hist.record("202001-k01-1", true); const p = Hist.flush(); await new Promise(r => setTimeout(r, 50)); await Hist.clearAll(); await p; await Hist.flush(); });
  await page.waitForTimeout(200); eq(await histLeft(page), [[], 0], "履歴なし");
}, { db: true, init: slowDb });
test("db：リセットしたあとに、残っていた履歴を送らない", async page => {
  const sent = await ev(page, async () => {
    const log = [], col = Hist.col; let reset = false;
    Hist.col = { doc: id => { const d = col.doc(id), w = f => v => { if (reset && id.startsWith("h-")) log.push(id); return d[f](v); }; return { set: w("set"), update: w("update"), delete: () => d.delete() }; } };
    Hist.record("202001-k01-1", true); Hist.record("202501-k01-1", true); const p = Hist.flush();   // 1つ目を送っている間にリセット
    await new Promise(r => setTimeout(r, 10)); reset = true; await Hist.clearAll(); await p; await Hist.flush(); return log; });
  eq(sent, [], "リセット後に送った履歴"); await page.waitForTimeout(100); eq(await histLeft(page), [[], 0], "履歴なし");
}, { db: true, init: slowDb });
test("db：送信中にリセットし、その送信が失敗しても、消した履歴が戻らない", async page => {
  await ev(page, async () => {
    const col = Hist.col; let fail = true;   // 履歴の書き込みだけが、少し遅れて失敗する
    Hist.col = { doc: id => { const d = col.doc(id), w = f => v => fail && id.startsWith("h-") ? new Promise((_, ng) => setTimeout(() => ng({ code: "unavailable" }), 40)) : d[f](v); return { set: w("set"), update: w("update"), delete: () => d.delete() }; } };
    Hist.record("202501-k01-1", true); const p = Hist.flush(); await Hist.clearAll(); await p; fail = false; await Hist.flush(); });
  await page.waitForTimeout(100); eq(await histLeft(page), [[], 0], "履歴なし");
  eq(await ev(page, () => Object.keys(JSON.parse(localStorage.getItem("takken.pending")).h)), [], "送信待ちにも残らない");
}, { db: true });

/* 5つずつ同時に動かす */
(async () => {
  if (only[0] === "--list") return console.log(tests.map(t => t.name).join("\n"));   // テスト名の一覧だけを出す
  browser = await chromium.launch();
  const queue = tests.filter(t => !only.length || only.some(o => t.name.includes(o)));
  const worker = async () => {
    for (let t; (t = queue.shift());) {
      let page;
      try { page = await newPage(t.opts || {}); await t.fn(page); passed++; console.log("ok   " + t.name); }
      catch (e) { failed++; console.log("FAIL " + t.name + "\n     " + String(e.message || e).split("\n")[0]); if (page) await page.screenshot({ path: path.join(SITE, "fail-" + tests.indexOf(t) + ".png"), fullPage: true }).catch(() => {}); }
      finally { if (page) await page.ctx.close(); }
    }
  };
  await Promise.all(Array.from({ length: 5 }, worker));
  await browser.close();
  console.log(`\n${passed} passed, ${failed} failed${failed ? "（失敗時のスクリーンショット: " + SITE + "）" : ""}`);
  process.exit(failed ? 1 : 0);
})();
