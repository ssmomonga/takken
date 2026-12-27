/* Firebase の設定（端末間の同期用）。宅建専用のプロジェクトを使う（FP1級のドリルとは別）。手順は firebase/SETUP.md。
   Firebase コンソールの「プロジェクトの設定 → マイアプリ → SDK の設定と構成（構成）」の値を書く。
   これらの値は公開されても問題ない識別子で、データの保護は Firestore のセキュリティルールで行う。
   null のままなら、端末内にだけ保存する。 */
window.TAKKEN_FIREBASE = {
  apiKey: "AIzaSyAklpdghhhZ9yGYYqPx7ezrpNNdz5J-gog",
  authDomain: "takken-54534.firebaseapp.com",
  projectId: "takken-54534",
  appId: "1:1088224666895:web:76c9aa8925d5215a4f8a7a"
};
