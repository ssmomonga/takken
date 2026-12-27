/* 宅建 過去問ドリル：分類の定義・小道具・問題データの読み込み */
"use strict";
/* ---------- 分類（5科目・48分類。2026-12-27 ユーザー確定） ---------- */
const CATS=[
 {code:"A",name:"権利関係",subs:[["A1","民法総則（意思表示・行為能力など）"],["A2","代理"],["A3","時効"],["A4","物権（物権変動・共有・相隣関係など）"],["A5","抵当権・その他の担保物権"],["A6","債権総論（債務不履行・解除・弁済・保証など）"],["A7","売買・契約不適合責任"],["A8","賃貸借・使用貸借（民法）"],["A9","請負・委任・贈与・不法行為など"],["A10","相続・遺言・配偶者居住権"],["A11","借地借家法（借地）"],["A12","借地借家法（借家）"],["A13","区分所有法"],["A14","不動産登記法"]]},
 {code:"B",name:"法令上の制限",subs:[["B1","都市計画法（都市計画の内容）"],["B2","都市計画法（開発許可・建築の制限）"],["B3","建築基準法（建築確認・単体規定など）"],["B4","建築基準法（集団規定）"],["B5","盛土規制法"],["B6","土地区画整理法"],["B7","農地法"],["B8","国土利用計画法・その他の法令"]]},
 {code:"C",name:"税・価格評定",subs:[["C1","不動産取得税"],["C2","固定資産税"],["C3","所得税（譲渡所得）"],["C4","印紙税"],["C5","登録免許税"],["C6","贈与税・その他の税"],["C7","地価公示法"],["C8","不動産鑑定評価基準"]]},
 {code:"D",name:"宅建業法",subs:[["D1","宅建業の定義・免許・届出"],["D2","宅地建物取引士"],["D3","営業保証金"],["D4","保証協会・弁済業務保証金"],["D5","事務所・案内所・標識・帳簿・従業者証明書"],["D6","広告・業務上の規制"],["D7","媒介契約・代理契約"],["D8","重要事項説明（35条書面）"],["D9","契約書面（37条書面）"],["D10","自ら売主の8種制限"],["D11","報酬"],["D12","監督処分・罰則"],["D13","住宅瑕疵担保履行法"]]},
 {code:"E",name:"5問免除科目",subs:[["E1","住宅金融支援機構"],["E2","景品表示法・公正競争規約"],["E3","統計"],["E4","土地"],["E5","建物"]]},
];
const SUBNAME=Object.fromEntries(CATS.flatMap(c=>c.subs));
const CATNAME=Object.fromEntries(CATS.map(c=>[c.code,c.name]));
const ROUND_MONTH={1:"10月",2:"12月"};   // 12月試験は、10月と2回に分けて実施された年度だけ
const TYPE_OPTS=[["","指定なし"],["text","計算問題以外"],["calc","計算問題"]];
const HIST_MAX=8;   // 各肢・各問の正誤を残す回数

/* ---------- 小道具 ---------- */
/* 要素を作る。attrs の class・text・on〇〇（イベント）は特別扱い、null・false は付けない。子は Node か文字列 */
function h(tag,attrs,...kids){
  const el=document.createElement(tag);
  if(attrs)for(const[k,v]of Object.entries(attrs)){
    if(v==null||v===false)continue;
    if(k==="class")el.className=v;
    else if(k==="text")el.textContent=v;
    else if(k.startsWith("on"))el.addEventListener(k.slice(2),v);
    else el.setAttribute(k,v===true?"":v);}
  for(const c of kids.flat()){
    if(c==null||c===false)continue;
    el.append(c instanceof Node?c:document.createTextNode(String(c)));}
  return el;}
let toastTimer;
function toast(msg){
  const t=document.getElementById("toast");
  t.textContent=msg;t.hidden=false;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.hidden=true,2600);}
const pad2=n=>String(n).padStart(2,"0");
const pct=(a,b)=>b?Math.round(a/b*100):null;
const shuffle=a=>{
  a=a.slice();
  for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}
  return a;};
function lsGet(k,d){try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v);}catch{return d;}}
function lsSet(k,v){try{localStorage.setItem(k,JSON.stringify(v));}catch{}}
const examKey=it=>String(it.year)+String(it.round).padStart(2,"0");   // 試験回 "202501"
const wareki=y=>y>=2019?`令和${y===2019?"元":y-2018}年度`:`平成${y-1988}年度`;
const examLabel=k=>`${wareki(+k.slice(0,4))}（${k.slice(0,4)}年）${ROUND_MONTH[+k.slice(4,6)]||""}試験`;
function setNote(t){document.getElementById("storeNote").textContent=t;}

/* ---------- 問題データ ----------
   一問一答の肢（questions.json → ITEMS）と過去問の問題（past.json → PITEMS）。
   id の形が違う（肢 202501-k01-1／問題 202501-k01）ので、履歴・フラグは同じ保存先で区別できる */
let ITEMS=[],BYID=new Map(),PITEMS=[],PBYID=new Map(),dataState="loading";
const getItem=id=>BYID.get(id)||PBYID.get(id);
const hasItem=id=>!!getItem(id);
/* 出題モード。U＝単位、k＝日ごとの記録のキー（解答数 k・正解数 k+"o"・フラグ総数 "f"+k） */
const MODES={
  limb:{name:"一問一答",U:"肢",k:"l",list:()=>ITEMS},
  past:{name:"過去問",U:"問",k:"p",list:()=>PITEMS}};
const modeOfId=id=>/-k\d+-[^-]+$/.test(id)?"limb":"past";
/* 過去問の番号 k が正解か。alt は、公式に複数の番号が正解とされた問題の2つ目以降の正解 */
const isRight=(q,k)=>k===q.answer||!!q.alt?.includes(k);
const answerText=q=>[q.answer,...(q.alt||[])].join("・");   // 正解番号の表示（例「2・3」）
/* 戻り値: 2つのデータを両方読めたら true（ログイン前の記録を取り込んでよいかの判断に使う） */
async function loadItems(){
  let pastOk=false;
  try{
    const r=await fetch("questions.json",{cache:"no-cache"});
    if(!r.ok)throw new Error(r.status);
    ITEMS=(await r.json()).filter(x=>x&&x.id);
    BYID=new Map(ITEMS.map(x=>[x.id,x]));
    dataState="ok";
    try{   // 過去問モードのデータ（読めなくても一問一答は使える）
      const pr=await fetch("past.json",{cache:"no-cache"});
      if(pr.ok){PITEMS=(await pr.json()).filter(x=>x&&x.id);PBYID=new Map(PITEMS.map(x=>[x.id,x]));pastOk=true;}
    }catch{}
  }catch(e){dataState="error";}
  render();
  return dataState==="ok"&&pastOk;}
