/* FP1級 過去問ドリル：使い方・収録情報の画面 */
"use strict";
/* ---------- この問題集について ---------- */
/* 番号付きの手順 */
const steps=(...items)=>h("ol",{class:"hint",style:"margin:0;padding-left:1.4em;display:flex;flex-direction:column;gap:4px"},items.map(text=>h("li",{text})));
function homeBanner(){   // インストールできる状態のときだけ、出題画面の上に出す
  if(!IS_PWA||IS_STANDALONE||!installPrompt)return null;
  return h("div",{class:"panel resume"},h("span",{class:"msg",text:"このアプリは端末にインストールできます（オフラインでも使えます）。"}),
    h("button",{class:"btn primary",text:"アプリとしてインストール",onclick:async()=>{const p=installPrompt;installPrompt=null;p.prompt();try{await p.userChoice;}catch{}render();}}));}
function pwaPanel(){
  const p=h("div",{class:"panel"},h("h2",{text:"アプリとして使う"}),
    h("p",{class:"hint",text:"ホーム画面に追加すると専用の画面で開け、問題はオフラインでも解けます。解答履歴とフラグは、Google アカウントでログインすると端末間で同期できます。"}),
    h("p",{class:"hint",text:"同じサイトにある FP1級 過去問ドリルが更新されると、オフライン用のデータが消えることがあります（解答履歴は消えません）。オンラインでこのアプリを一度開くと、自動で取り直します。"}),
    h("div",{class:"row"},h("code",{class:"num",style:"font-size:.8rem;overflow-wrap:anywhere;user-select:all",text:PWA_URL})),
    h("span",{class:"label",text:"Android（Chrome）"}),
    steps("Chrome で上の URL を開きます。","画面上の「アプリとしてインストール」か、右上のメニュー（︙）の「アプリをインストール」（または「ホーム画面に追加」→「インストール」）を選びます。"),
    h("span",{class:"label",text:"iPhone（Safari）"}),
    steps("Safari で上の URL を開き、共有ボタンをタップします。","「ホーム画面に追加」を選び、「追加」をタップします。"));
  if(IS_PWA){
    if(!window.TAKKEN_FIREBASE)p.append(h("p",{class:"hint",text:"端末間の同期はまだ設定されていません。履歴はこの端末にだけ保存されます。"}));
    else if(FB.user)p.append(h("div",{class:"row"},h("span",{class:"hint",text:"ログイン中: "+(FB.user.email||"Google アカウント")}),h("button",{class:"btn small",text:"ログアウト",onclick:()=>FB.signOut()})));
    else if(FB.auth)p.append(h("div",{class:"row"},h("button",{class:"btn primary",text:"Google でログイン",onclick:()=>FB.signIn()})));
  }
  return p;}
function viewAbout(){
  const s=h("section",{class:"view"});
  s.append(pwaPanel());
  const p=h("div",{class:"panel"},h("h2",{text:"問題番号の読み方"}),
    h("p",{class:"num",style:"font-size:1.2rem;margin:0",text:"202501-k01-1"}),
    h("p",{class:"hint",text:"2025年度（令和7年度）・10月試験の問1・1肢目。10月と12月の2回に分けて実施された年度は、12月試験が 02 になります。個数問題・組合せ問題・計算問題は、一肢ずつ○×で答えられる形に作り直しています。"}));
  const p2=h("div",{class:"panel"},h("h2",{text:"解答と解説について"}),
    h("p",{class:"hint",text:"解説は過去問をもとに独自に作成したものです。正誤は現行法で判定しており、試験当時と正誤が変わった肢には「法改正等の注意」として当時の正誤と理由を示しています。その肢を含む問題は、過去問（4択）では出題しません。"}),
    h("p",{class:"hint",text:"統計の問題は、試験当時の数値のまま過去問（4択）だけで出題します。受験する年の数値は、最新の統計で確認してください。"}),
    h("p",{class:"hint",text:"作成時点で把握できていない改正がありうるため、最新の法令・税制は公式情報で確認してください。"}));
  const rows=[...new Set([...ITEMS,...PITEMS].map(examKey))].sort().reverse().map(k=>{
    const l=ITEMS.filter(it=>examKey(it)===k),num=text=>h("td",{class:"r num",text});
    return h("tr",null,h("td",{text:examLabel(k)}),num(PITEMS.filter(it=>examKey(it)===k).length),num(l.length),num(l.filter(x=>x.law).length||""));});
  const p3=h("div",{class:"panel"},h("h2",{text:"収録状況"}),
    h("div",{class:"table-wrap"},h("table",null,h("thead",null,h("tr",null,h("th",{text:"試験回"}),h("th",{class:"r",text:"過去問"}),h("th",{class:"r",text:"肢数"}),h("th",{class:"r",text:"法改正注意"}))),
      h("tbody",null,rows))),
    rows.length?null:h("p",{class:"hint",text:"まだ収録されていません。"}));
  s.append(p,p2,p3);return s;}
