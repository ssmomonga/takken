/* Firebase の設定（端末間の同期用）。宅建専用のプロジェクトを使う（FP1級のドリルとは別）。手順は firebase/SETUP.md。
   Firebase コンソールの「プロジェクトの設定 → マイアプリ → SDK の設定と構成（構成）」の値を書く。
   これらの値は公開されても問題ない識別子で、データの保護は Firestore のセキュリティルールで行う。
   null のままなら、端末内にだけ保存する。
   例: window.TAKKEN_FIREBASE = {apiKey:"...", authDomain:"your-project.firebaseapp.com", projectId:"your-project", appId:"1:...:web:..."}; */
window.TAKKEN_FIREBASE = null;
