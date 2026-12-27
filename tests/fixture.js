/* 回帰テスト用の架空の問題データ（実際の過去問ではない）。3回分（2025年10月・2020年12月・2020年10月）、各50問。
   問3＝個数、問4＝組合せ、問5＝計算、問48＝統計（過去問だけ）、2020年10月の問6＝法改正で正誤が変わった問題（過去問に出さない） */
const N = { A: 14, B: 8, C: 8, D: 13, E: 5 };
const catOf = q => q <= 14 ? "A" : q <= 22 ? "B" : q <= 25 ? "C" : q <= 45 ? "D" : "E";
const start = { A: 1, B: 15, C: 23, D: 26, E: 46 };
const Q = [], P = [];
[["2025", 1, 0], ["2020", 2, 1], ["2020", 1, 2]].forEach(([y, r, off]) => {
  for (let q = 1; q <= 50; q++) {
    const cat = catOf(q);
    let sub = q === 48 ? "E3" : cat + ((q - start[cat] + off * 3) % N[cat] + 1);
    if (sub === "E3" && q !== 48) sub = "E1";
    const qid = `${y}0${r}-k${String(q).padStart(2, "0")}`, base = { year: +y, round: r, q, cat, sub };
    const kind = q === 3 ? "cnt" : q === 4 ? "combo" : q === 5 ? "calc" : q % 2 ? "pos" : "neg";
    const ans = q % 4 + 1, n = kind === "combo" ? 3 : 4, stat = q === 48, law = qid === "202001-k06";
    const truth = i => kind === "cnt" ? i <= ans : kind === "combo" ? i <= 2 : kind === "neg" ? i !== ans : i === ans;
    const limbs = Array.from({ length: n }, (_, k) => {
      const i = k + 1, changed = law && i === ans;
      return { id: `${qid}-${i}`, ...base, limb: i, stem: `【テスト用】${qid} の設問`, stmt: `テスト用の記述 ${qid}-${i}`,
        answer: changed ? !truth(i) : truth(i), expl: "結論です。\n\n・**重要な語句**の説明", law: changed ? "試験当時と正誤が変わりました。" : "", kind, calc: kind === "calc" };
    });
    if (!stat) Q.push(...limbs);
    if (law) continue;
    P.push({
      id: qid, ...base, kind, calc: kind === "calc", stem: `【テスト用】${qid} はどれか。`,
      items: ["cnt", "combo"].includes(kind) ? limbs.map(l => l.stmt) : [],
      choices: kind === "cnt" ? ["一つ", "二つ", "三つ", "四つ"] : kind === "combo" ? ["ア、イ", "ア、ウ", "イ、ウ", "ア、イ、ウ"] : limbs.map(l => l.stmt),
      answer: ans, limbs: limbs.map(l => l.id),
      ...(stat ? { note: "試験当時の統計です。", own: limbs.map(l => ({ stmt: l.stmt, answer: l.answer, expl: l.expl, law: l.law })) } : {}),
    });
  }
});
/* 2025年10月の問7＝公式に2つの番号が正解とされた問題（1つ目の記述は正誤を問わない） */
{ const p = P.find(x => x.id === "202501-k07"), ls = p.limbs.map(id => Q.find(x => x.id === id));
  p.alt = [p.answer % 4 + 1]; p.own = ls.map((l, i) => ({ stmt: l.stmt, answer: i ? l.answer : null, expl: l.expl, law: "" })); }
module.exports = { Q, P };
