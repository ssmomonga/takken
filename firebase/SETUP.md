# 公開と同期の設定手順（宅建 過去問ドリル）

## 1. GitHub Pages を有効にする（1回だけ）
1. https://github.com/ssmomonga/takken/settings/pages を開く
2. 「Build and deployment」の「Source」を **GitHub Actions** にする
3. `app/` の変更が main に入ると「Deploy app to GitHub Pages」が動き、成功すると https://ssmomonga.github.io/takken/ で開ける
   （失敗していたら、そのワークフローを開いて「Run workflow」で再実行する）

## 2. 宅建専用の Firebase プロジェクトを作る（端末間の同期を使う場合）
FP1級のドリルの `fp1-study` とは**別のプロジェクト**を新しく作る。
メニュー名は変わることがある（以前は Authentication も Firestore も「構築（Build）」の中にあった。2026-12-27 に公式ドキュメントで確認）。
見つからないときは次のリンクから開く（プロジェクトを選ぶ画面が出たら宅建用を選ぶ）。
- Authentication: https://console.firebase.google.com/project/_/authentication/providers
- Firestore: https://console.firebase.google.com/project/_/firestore

1. https://console.firebase.google.com/ で「プロジェクトを作成」（名前の例: `takken-study`。Google アナリティクスは不要）
2. 左メニューの「セキュリティ（Security）」→「Authentication」→「始める」→「ログイン方法」で **Google** を有効にする
3. 同じ「Authentication」の画面の「設定」→「承認済みドメイン」に **ssmomonga.github.io** を追加する
4. 左メニューの「データベースとストレージ（Databases & Storage）」→「Firestore」→「データベースを作成」（ロケーションは asia-northeast1 など。本番環境モードで開始）
5. 同じ「Firestore」の画面の「ルール」に、このフォルダの `firestore.rules` の内容を貼り付けて「公開」
6. 「プロジェクトの設定」（歯車）→「マイアプリ」でウェブアプリ（</>）を登録し、表示される `firebaseConfig` の
   `apiKey`・`authDomain`・`projectId`・`appId` の4つを Claude に伝える
   （アプリに載せて公開される識別子。パスワードや「サービス アカウント」の秘密鍵は伝えない。データはルールで本人だけが読み書きできるように守る）

Claude が `app/firebase-config.js` に設定を書き込んで公開すると、「Google でログイン」が使えるようになる。
保存先は `users/<uid>/takken/`。ログイン前にその端末で解いた履歴・フラグ・得点・日ごとの記録は、ログイン後に自動で取り込む。
