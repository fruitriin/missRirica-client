# Plan 0017: Capacitor Updater の自前運用で、JS・HTML・CSS の更新をストアを通さず配る

## 実装状況: 項目 1〜5・7〜9 を実装（2026-12-04、ブランチ `feat/live-update`。2.0 へのマージはオーナー確認待ち）。項目 6 は未着手。外向きの操作（Cloudflare のデプロイ・R2/KV の作成・本番の鍵・Sentry への送信・Capgo への提案）は未実施

> **2026-12-18 に `done/` へ移動**（本番稼働済み）。残りの扱い: 項目 6（Plan 0010 の書き直し）は Plan 0010 に引き継ぎ

> 本実装の要約は「本実装（2026-12-04）」の節。スパイクのコードはブランチ `spike/live-update` d41c2c10c8（本実装には書き直して入れた）

> 出典: オーナー指示（2026-12-03）「JS の変更だけだったらビルドなしで更新できたらいいのにねえ」
> 「Capacitor Updater をセルフホスティングが良さそうな感じする」「計画書起こそう」。
> きっかけは mistems 125 の取り込みでストアのビルド（TestFlight 21）が必要になったこと

## 目的

ネイティブのコードが変わらない更新（frontend variant の追加・更新、シェルの JS・CSS・画像）を、
ストアの審査を通さずに利用者へ届ける。2.0 の新機能の文面で約束した「新しい Misskey の更新に追従していく仕組み」を
実際の運用にする。Plan 0010（同梱の更新チケット）の行き先でもある。

## 方針

- **@capgo/capacitor-updater（MPL-2.0）を自前のサーバーで運用する**。Capgo のクラウド・Ionic Appflow（2027 年末で終了）は使わない
- **更新サーバーは Cloudflare**（push 中継と同じアカウント）。R2 にバンドルとファイルを置き、Worker が更新の問い合わせに答える
- **差分の更新（manifest 方式）を使う**。www は約 380MB（variant 12 本 × 約 37MB）あり、zip で全体を配るのは現実的でない。
  応答に `manifest: [{file_name, file_hash, download_url}]` を返すと、ハッシュが同じファイルは同梱の版から再利用され、
  変わったファイルだけを取る（公式の自前運用の比較表では「文書化されていない」扱い。ネイティブのコードでは解釈している。
  **項目 1 で動作を確かめてから採る**）
- **バンドルには署名を付ける**（`@capgo/cli` の key-v2 と暗号化。改ざん防止が目的。公開鍵はアプリに入るので中身の秘匿にはならない）
- `autoUpdate` は使わず手動モードにする: 起動時に `notifyAppReady()`、裏で `download()`、`next()` で**次の起動から**切り替える
  （使っている最中に画面が変わらないように）。統計（statsUrl）は送らない（`""`）

## 規約（2026-12-03 時点の確認。提出前に最新を読み直す）

- Apple: Developer Program License Agreement 3.3.1(B) は、インタプリタで動くコードのダウンロードを、
  アプリの主な目的を変えない・OS の署名やサンドボックスを回避しない・他アプリのストアを作らない、の条件で認める。
  App Store Review Guidelines 2.5.2 は機能を加えたり変えたりするコードの取得を禁じる → **配るのは既存機能の範囲の更新に限る**
  （Misskey の新しい版への追従・不具合の修正・文言や見た目の手直し。新機能は原則ストア経由）
- Google Play（Device and Network Abuse）: dex・JAR・.so の取得は禁止、WebView の JS は対象外。ただしポリシー違反を可能にしない

## 項目

1. **検証（スパイク）**: 9.0.1 が出たら導入し、Worker の最小の応答（固定の JSON）で次を確かめる
   - 手動モードの download → next → 再起動で切り替わる。`notifyAppReady()` を呼ばないと戻る
   - manifest 方式で、1 ファイルだけ変えたバンドルが差分だけ取得される（通信量で確認）
   - 端末の容量の使われ方（同梱から再利用するファイルがコピーになるか。Android は確実にコピー、iOS は APFS の複製の可能性）
   - `builtinMinimum`（v9 で既定オン）と、バンドルの版の付け方（例: `2.0.0+20261203.1`）の関係
   - 署名付きバンドルの検証が通る / 改ざんしたものが弾かれる
   - **スパイクの結果（2026-12-04）**（iPhone 17 シミュレータ〔iOS〕と missririca-dev エミュレータ〔Android〕、
     手元の仮サーバー `spike/updater-server.mjs`。ブランチ `spike/live-update`。knowhow: capacitor-updater-self-hosted.md）

     | 確かめたこと | 結果 |
     |---|---|
     | 導入（9.0.1・`npm run sync`・iOS/Android のビルド） | 成り立つ。sync のときにプラグインのフック（capacitor:copy:after）が同梱の全ファイルの sha256 と大きさの表 `ota-builtin-hashes.json`（32,991 件・5.2MB）を public に自動で書く |
     | 手動モード download → next → 切り替え | 成り立つ。ただし `next()` の版が使われるのは**アプリが裏に回ったとき**（appMovedToBackground の installNext）で、裏で WebView が新しい版で読み直される。強制終了からの起動・前面に戻ったときには切り替わらない（autoUpdate "off" の場合）。切り替わった版は以後の起動でも使われる |
     | ロールバック | 成り立つ。notifyAppReady を呼ばない版は、前面に戻ってから約 10 秒（appReadyTimeout）で**最後に成功した版**（同梱ではない）に戻り、壊れた版は消える。裏にいる間は数えない。`reset()` は約 0.1 秒で同梱の版へ読み直す（ダウンロード済みの版は残る） |
     | 差分の更新（manifest 方式） | 成り立つ。全 32,991 ファイルを manifest に載せ、1 ファイル（20 バイト。暗号化後 32 バイト）だけを変えた版で、**取りに来たのはその 1 ファイルだけ**。ほかは同梱から取る。問い合わせの応答（manifest）は署名なし 7.6MB・署名つき 22MB。download() の所要は iOS シミュレータで 10〜12 秒（署名つき 19 秒）、Android エミュレータ（署名つき）23 秒 |
     | 端末の容量 | iOS は同梱からの再利用が APFS の複製（clonefile）になり、実際の増加は 1 版あたり約 9MB（ファイルの管理情報）と約 33,000 個の inode。`du` の見かけは 405MB。**Android は実際の複製**で 1 版あたり約 410MB（files/versions/<id>）増える |
     | builtinMinimum と版の付け方 | 版の major.minor.patch だけをネイティブの版（CFBundleShortVersionString / versionName、今は 2.0.1）と比べ、`+` 以降（build metadata）と `-` 以降（prerelease）は無視する。`2.0.0+spike.old` は拒否（below native version）、`2.0.1-ota.1`・`2.0.1+spike.1`・`2.0.2` は通る。同梱の版は current() で `2.0.1`（ネイティブの版）と出る |
     | 署名（暗号化） | 成り立つ。manifest 方式と併用できる。publicKey を設定すると署名のない manifest は拒否（Session key required）。1 バイト書き換えたファイルは暗号文の照合で拒否、別の鍵で署名した file_hash も拒否。**署名と暗号化は分けられない**（publicKey があると配るファイルはすべて AES-128-CBC で暗号化する必要がある） |
     | Android | 差分の更新（署名つき）と、裏に回ったときの切り替えを確認。ロールバックは未確認 |

     未確認のこと: Android のロールバック、実機（容量の数値はシミュレータとエミュレータのもの）、statsUrl を空にしたとき
     Capgo のサーバーへ通信が一切ないこと（仮サーバーのログ以外の通信は取っていない）、@capgo/cli の manifest 出力の形
     （署名は自前のスクリプト `spike/sign-bundle.mjs` で作った。鍵だけ `npx @capgo/cli@8.121.1 key create` で作った）。
     試すうちに、アプリを入れ直す前に取った版が「next」のまま残り、別の版に切り替えたあとも delete() が拒否する現象が 1 回あった（原因は未解明）

     **本実装への申し送り**
     - **空き容量の事前チェックが厳しい**: manifest の download は「ファイル数 × 100KB × 2」の空きを求める（CapgoUpdater.swift の
       checkDiskSpace）。33,000 ファイルでは約 6.3GB の空きが無いと失敗する。ファイル数を減らす（variant の束ね方）か、
       上流に報告するかを項目 2 の前に決める（Android 側の同じ処理は未確認）
     - **切り替えの時機**: 裏に回ったときに読み直されるので、戻ってきた人は Misskey の画面の位置を失う。
       起動直後（Misskey を起動する前）に `set()` で切り替える形と比べて項目 4 で決める
     - **問い合わせを軽くする**: manifest は 1 回 7.6〜22MB。getLatest を毎回呼ばず、自前の軽い API で版だけ確かめ、
       新しいときだけ manifest を取って `download({ manifest })` を呼ぶ（manual モードでは getLatest は必須ではない）
     - **版の付け方**: `<ネイティブの版>+ota.<YYYYMMDD>.<n>`（例 `2.0.1+ota.20261204.1`）を推す。`2.0.1-ota.N` も通るが
       semver では 2.0.1 より小さく読めて紛らわしい。ネイティブの版を上げると前の版向けのバンドルは拒否され、
       ストアの更新時は resetWhenUpdate で同梱に戻るので、**バンドルはネイティブの版ごとに出す**
     - **古い版の後始末**: 別の版を next() にしても前の pending の版は消えない。成功後の autoDeletePrevious に加え、
       自前で list() → delete() する。Android では 1 版 410MB なので必須
     - **暗号化の鍵とファイルの置き場**: session_key（AES の鍵と IV）が版ごとだと、R2 の内容アドレスの暗号文を版をまたいで
       使い回せない。鍵を固定するか、版ごとに暗号化し直すかを項目 2 で決める。署名は 33,000 件で 30〜50 秒（node）
     - 本番は httpsOnly を既定（true）に戻す（スパイクは localhost の http のため false にした）
2. **更新サーバー（relay とは別の Worker）**: R2 の置き場（`bundles/<version>/` とファイル単位の内容アドレス）、
   問い合わせ API（`version_name`・`version_build`・`platform`・`is_prod` を見て最新を返す）、
   チャンネル（`beta` = TestFlight / App Distribution の利用者、`production`）、**審査中のビルドには配らない判定**、
   緊急停止（配信を止める・前の版に戻す）
3. **配信の手順（スクリプト）**: `npm run build:shell` の www からバンドルを作る → 署名 → R2 へ上げる → manifest を登録 →
   まず beta に出す → 問題なければ production。Sentry の release とソースマップの上げ方をバンドルの版に合わせる
   （今は `missririca@<package.json の version>`。バンドルごとに release を分けるか決める）
4. **シェルの組み込み**: 起動時の `notifyAppReady()`（launcher.js の起動直後）、更新の確認と `next()`、
   切り替わったときの System Message（「アプリを更新しました」）、Riricaメニューに今のバンドルの版を表示、
   問題時に同梱の版へ戻す手段（3 本指診断から `reset()` など）
   - **ログイン中の Misskey の画面で更新を取得し終えたら、System Message で知らせてリロードを促す**（2026-12-04 オーナー依頼）。
     「新しい版を用意しました。再読み込みすると反映されます」＋「今すぐ再読み込み」の操作。押したら `set()` ですぐ切り替える
     （WebView が読み直される）。押さなければ従来どおり `next()` で、アプリが裏に回ったときに切り替わる。
     自動ではリロードしない（投稿の入力中などの内容を失わないため）。何度も出さないよう、同じ版の案内は 1 回だけにする
5. **運用ルールの文書化**: 何をストア経由・何をライブアップデートにするか、版の付け方、ロールバックの手順（CLAUDE.repo.md と knowhow）
6. **Plan 0010 の書き直し**: 「同梱の更新チケット」を「variant の更新をライブアップデートで配る」に置き換える
7. **variant の判定の表をデータに移す**: 今 src/shell/launcher.js の recommendVariant にある判定（版の文字列の目印 → variant 名。
   例: MISTEMS → mistems、-io/-mhq → io、-tempura → tempura、-vrtl → anatawa12）を、build-shell が作る ririca-assets.json
   （または別の JSON）に移す。fork の追加を「コードを変えずにデータと素材を足すだけ」にして、審査上の説明（アプリの機能を足していない）
   をしやすくする。起動の仕方が違う fork への手当て（tempura の DOMContentLoaded の補正など）も、可能ならデータの印で切り替える形にする。
   add-frontend-variant スキル（.claude/skills/add-frontend-variant/SKILL.md）の「4. シェル側の配線」も、本実装のときに合わせて直す
8. **必要な variant だけを取得する（端末ごとの manifest）**（2026-12-04 オーナー依頼）:
   手動モードでは、更新の問い合わせも `download()` もシェルが自分で行う。問い合わせのときに、台帳のアカウントの接続先から決まる
   「この端末が使う variant の一覧」（例: `?variants=mistems,2026.11.1`）を渡し、更新サーバーは**シェル＋その variant のファイルだけ**を
   載せた manifest を返す。新しい版には使う variant だけが入る（差分の更新なので、手元にないファイルだけを取得する）
   - 新しいサーバーを追加して手元にない variant が要るとき: その場で「その variant を足した版」を取得し、切り替えてから開く
     （1 本約 37MB。取得中の表示を出す）。取得できないとき（オフライン等）は、手元にある一番近い variant で開いて知らせる
   - ririca-assets.json（variant の一覧）は端末ごとの版の中身に合わせて作る（更新サーバーが manifest と一緒に組み立てる）
   - ストアの版に同梱する variant は、本家の最新と主要な数本に絞る（アプリを小さくする。今の APK は約 125〜150MB）
   - 確かめること: 手動モードの `download()` に自前の manifest を渡せるか（スパイクではプラグインが更新サーバーの応答を読む形で確認した）、
     同梱の版に無い variant のファイルを OTA の版だけに持たせられるか
   - 副次的な効果: 空き容量のチェック（ファイル数 × 100KB × 2）の要求が、全 variant の約 33,000 ファイル（約 6.3GB）から、
     使う本数ぶん（1 本あたり約 2,700 ファイル。2 本なら約 1.1GB）に下がる。判定そのものは実サイズに直す（オーナー確認 4）
9. **使わない variant の自動の掃除**（2026-12-04 オーナー依頼）: 更新を問い合わせるたびに、台帳から必要な variant を計算し直し、
   どのアカウントも使わなくなった variant を次の版の manifest から外す。古い版はプラグインの `delete()` で消し、
   **今の版とひとつ前の版だけを残す**（Android は版ごとに約 410MB を実際にコピーするので必須）。
   アカウントを消してすぐ足し直したときに取得し直さないよう、「最後に使ってから 30 日」などの猶予を持たせる

## 本実装（2026-12-04）

| 項目 | 状態 | 中身 |
|---|---|---|
| 2. 更新サーバー | 済み（手元の wrangler dev で確認。デプロイは未） | `updater/`。`GET /check`（版名と variant の情報だけ）・`POST /manifest`（シェル＋指定した variant の manifest を R2 の断片をつないで流す）・`GET /files/<sha256>`・管理 API。審査中のビルド（holdBuilds）・beta のビルド（betaBuilds）・緊急停止（paused）・取り下げ（withdrawn）。vitest 34 件 |
| 3. 配信の手順 | 済み | `script/ota-publish.mjs`（publish / promote / withdraw / restore / list / config）。署名は版をまたいで固定した AES の鍵で決定的になるので、R2 は内容アドレス・署名は平文の sha256 ごとに覚える。Sentry は release `missririca@<版名>` で、既定は `--dry-run` |
| 4. シェルの組み込み | 済み | `src/shell/live-update.js`。notifyAppReady・/check（1 時間に 1 回・Riricaメニューの版の表示を押すとすぐ）・Misskey の画面での「今すぐ再読み込み」・「アプリを更新しました」・起動に失敗した版を取り直さない・3 本指の診断から同梱へ戻す・Sentry のタグ |
| 5. 運用ルールの文書化 | 済み | CLAUDE.repo.md の「ライブアップデート」、knowhow capacitor-updater-self-hosted.md |
| 6. Plan 0010 の書き直し | 未着手 | |
| 7. variant の判定の表をデータへ | 済み | `script/variant-rules.json` → ririca-assets.json の variantRules・quirks。解釈は `src/shell/variant-select.js`。12 variant の判定が前と同じことを `npm test` で確認。add-frontend-variant スキルも直した |
| 8. 端末ごとの manifest | 済み | 使う variant（台帳・30 日以内に使ったもの・既定）だけを取得。手元にない variant は足した版を取得して開き直す（取得中の表示。失敗したら手元の近い variant で開いて知らせる） |
| 9. 掃除 | 済み | 今の版とひとつ前の版（と次の版）以外を delete()。autoDeletePrevious は false |
| 空き容量の判定（オーナー確認 4） | 済み（iOS） | patch-package で manifest の `file_size` と ota-builtin-hashes.json から見積もる。Android 9.0.1 の manifest の取得には事前チェックが無いので手を当てていない。Capgo への提案の下書き `docs/upstream/capgo-disk-check.md`（未提出） |

設計で決めたこと（このとき決めた理由つき）:
- **ririca-assets.json は版全体で 1 つ**（全 variant を載せる）。端末ごとに中身を変えると、そのファイルの署名を更新サーバーで作る必要があり、
  秘密鍵を Worker に置くことになるため。variant が手元にあるかはシェルが実物を確かめる。端末ごとの情報は /manifest の応答の `variants`
- **`/check` は版名に加えて variant の情報（catalog: 既定・判定の表・variant の一覧）を返す**。ストアの版に無い variant や新しい fork の判定を、
  ストアの版の判定の表に頼らずに選べるようにするため（manifest は返さない）
- **beta の判定はビルド番号**（`config --beta ios:24`）。TestFlight と App Store は同じバイナリなので、アプリの中で見分けない。
  ストアに出たビルドを beta の一覧から外せば production だけになる
- **バンドルの版名が Sentry の release**（ririca-assets.json の shellVersion）。同梱の版は従来どおり package.json の version

確認の結果（iPhone 17 シミュレータ、ストアの版に見立てて 2026.11.1 だけを同梱、wrangler dev の更新サーバー）:
- 取得 → Misskey の画面で「新しい版を用意しました」→「今すぐ再読み込み」で切り替わる（`.playwright-mcp/ota-01-announce.png`・`ota-02-riricamenu-version.png`）
- 端末が使う variant だけを取得（サーバーの記録: `variants=2026.11.1 files=9357`、取りに来たのはシェルの変わった 3 ファイル）
- 足りない variant: 動作バージョンを mistems・io にしたとき、その variant を足した版を取得して起動（mistems 1,655 ファイル・io 1,590 ファイル。
  `ota-03-mistems-after-update.png`・`ota-05-variant-fetch-progress.png`・`ota-06-io-after-fetch.png`）。新しいサーバーの追加そのものではなく、
  同じ「起動する variant が手元に無い」経路を動作バージョンの手動選択で通した
- 古い版の掃除: 版が変わるたびに 2 つ前の版が消え、今の版とひとつ前の版が残る（アプリの記録「古い版を消しました」）。
  「アプリを更新しました（2.0.1+ota.20261204.4）」（`ota-04-applied-toast.png`）
- ロールバック: notifyAppReady を呼ばない版（.6）に切り替えると約 10 秒で前の版（.5）へ戻り、壊れた版は消え、getFailedUpdate が .6 を返した
  （戻ったあとの案内の表示は撮り逃した）
- 未確認: Android の実機・エミュレータでの動作（`assembleDebug` は通る）、3 本指の診断からの reset（シミュレータで 3 本指を操作できない）、
  取得中の進み具合の表示（download イベントの percent が来ず、バーが動かなかった）、取り下げ（withdraw）を端末で受けたときの動き（サーバー側はテスト済み）

## コードレビューの指摘への対応（2026-12-04）

addf-code-review-agent の指摘を `feat/live-update` で直した。
- H1: `/manifest` も `/check` と同じ判定（decideDelivery / releaseVisibleTo）を通す。端末は platform・native・build・channel を送る。
  停止中・審査中は 403、beta の版を production の端末へは 404。足りない variant の取得は、保存したカタログではなくその場の /check に従う
- M1: notifyAppReady は「variant の画面が #misskey_app に描かれたとき」か「Riricaメニューを出したとき」。12 秒たっても描かれず、
  起動の失敗の印（JS のエラー・#errorInfo・tempura 型の [FAILED]）があれば呼ばない（20 秒で前の版へ戻る）。救済画面にも「同梱の版に戻す」。
  足りない variant を取りに行く前には呼ぶ（取得が appReadyTimeout を超えるため）。appReadyTimeout は 20 秒に延ばした
- M2: KV は新しい方から 10 件だけ読む（端末の今の版が範囲外なら追加で読む）。R2 に無いファイルの問い合わせは 1 回 200 件・head を 50 件ずつ
- M3: 確認した時刻は応答を得てから記録する
- M4: 鍵のガード（ota-publish の鍵の照合と --remote の本番の鍵の一覧、fastlane の ensure_release_ota_public_key）。
  **今の capacitor.config.json は開発用の鍵なので、本番の鍵に差し替えて script/ota-release-keys.json に指紋を足すまで、TestFlight のレーンは止まる**
- M5: 取得して set()/next() にするまでの版を掃除から守る。getNextBundle が失敗したらその回は掃除しない
- L3: 判定の表（正規表現）は署名済みの ririca-assets.json のものだけを使う（/check の catalog は variant の名前の候補だけに使う）
- L4: エラー報告の bundle タグは ririca-assets.json を読んでから付ける
- L5: 署名の覚えのファイル名に公開鍵の指紋を含める
- L6: 管理トークンは 32 文字以上（短ければ管理 API を閉じる）
- L7: 配信のスクリプトを同時に動かさない旨をコメントと CLAUDE.repo.md に書いた
- L8: ririca-assets.json に無い vite/<名前>/ は警告して上げない

注意点として残すこと（コードは変えていない）:
- **R2 のファイルの後始末（GC）は未実装**。ファイル・断片は内容アドレスで版をまたいで使い回すので、版を消しても消せるかは
  ほかの版の参照を数えないと分からない。容量が問題になったら、残す版の断片から参照されるハッシュを集めて、それ以外を消すスクリプトを作る
- **ririca-assets.json が読めないとき**: シェルの各所は失敗を受け止め、Riricaメニューは開ける（起動はできず、エラーを出してメニューに戻る）。
  ライブアップデートの確認もしない（更新サーバーの URL が分からないため）。同梱の版に戻すのは 3 本指の診断から
- [L1] 空き容量の手当ては iOS だけ。Android 9.0.1 は manifest の取得前に空き容量を確かめず、版ごとに約 410MB をコピーするので、
  空きが足りない端末では取得が途中で失敗する（部分ファイルの後始末はプラグイン任せ）。Android の実機で空きが少ない状態の挙動を確かめること。
  iOS の手当ての見積もりは manifest の file_size をサーバーの申告どおりに信用する（誤っても取得の正しさには影響しない）
- [L2] 署名の対象は `sha256(平文) ‖ sha256(暗号文)` で、ファイルのパス（file_name）を含まない。更新サーバーか R2 が乗っ取られた場合、
  正規の署名済みファイルを別のパスに割り当てる、古い署名済みファイルを配り直す（ダウングレード）余地がある（偽造はできない）。
  プラグインの設計上の制約なので、Capgo への提案の候補として残す
- 確かめていないこと: M5（掃除との競合）の実機での再現、緊急停止中の「取得できなかった」案内の表示（Misskey の更新ダイアログの下に隠れて撮れなかった）

## 最初のリリースでまとめてやること

次のストアのリリース（iOS 2.0.1 のビルド 23 以降、Android 2.0.2 など。版はこの Plan で決める）は、
OTA の本実装が 2.0 に入ってから、OTA 機能と同時に出す（オーナー方針）。リリースのときに一緒にやること:

- (a) package.json の version（Sentry の release 名）をリリースの版に合わせる（今は 2.0.1）
- (b) `node script/upload-sourcemaps.mjs` でソースマップを上げ直す
- (c) App Store の説明文を store/listing/ja-desc.txt と en-desc.txt の新しい文面にする（エラー報告の段落が変わった）
- (d) Play の説明文は別セッションが下書き保存済みで、次の「審査に送信」で一緒に出る
- (e) **App Store の概要の評価（星の平均）を 2.0.1 でリセットする**（2026-12-04 オーナー決定。1.x の評価を引き継がないため）。
  2.0.1 のバージョンを App Store Connect で作るときに、バージョンの設定の「概要の評価をリセット」を選ぶ
  （asc で設定できるかは `asc versions --help` などで確かめ、できなければ Web で選ぶ）。配信と同時に反映され、戻せない。文章のレビューは消えず残る
- (f) ライブアップデートの準備（オーナーの確認のうえで）: Cloudflare に R2 バケット `missririca-updater` と KV（UPDATER）を作り、
  `updater/wrangler.jsonc` に KV の id を書いて `wrangler secret put ADMIN_TOKEN`（32 文字以上）→ `npm run deploy`。
  本番の署名鍵を `node script/ota-keygen.mjs` で作り（秘密鍵はリポジトリの外・1Password）、**capacitor.config.json の publicKey を本番の鍵に差し替え、
  表示された指紋を script/ota-release-keys.json に足してから**ストアのビルドを作る（足すまで fastlane のレーンは止まる）
- (g) ストアの版に同梱する variant を絞るか決める（`RIRICA_BUNDLE_VARIANTS` で build-shell に渡せる。ほかの variant は初回の起動で取得する）

## 影響範囲

- `package.json`（@capgo/capacitor-updater）、`capacitor.config.json`（CapacitorUpdater の設定）、`src/shell/launcher.js`
- 新しい Worker（`updater/` など。relay とは分ける）と R2 のバケット
- `script/`（バンドルの作成・署名・アップロード）、fastlane のレーン（ストアのビルドとバンドルの版の対応）

## オーナー確認（2026-12-04 回答済み）

1. 配る範囲: **Misskey の新しい版への追従と不具合の修正に限る**で良い。
   オーナーの補足「fork 版の機能追加は見逃してくれないかなあ」への整理:
   variant は接続先のサーバーが配っている Web の画面（本家・io・MISTEMS など）を、そのサーバー用に同梱しているもの。
   fork の frontend に入った新機能は**サーバー側の機能**で、ブラウザで新しいサイトの機能が使えるのと同じ位置づけと説明できる
   （アプリの主な目的「Misskey のクライアント」は変わらない）。よって **variant の更新は fork の機能追加を含めてライブアップデートで配る**。
   一方、**シェル（Riricaメニュー・通知・共有などの MissRirica 自身の機能）の新機能はストア経由**にする（ここが 2.5.2 の「アプリの機能の追加」に当たる）
   - **新しい fork の対応（variant の追加）も OTA で配る**（2026-12-04 オーナー了承）。variant の追加で変わるのは
     www/vite/<flavor>/・ririca-assets.json・launcher.js の判定だけで、iOS・Android のネイティブには触れない。
     「そのサーバーが配っている Web の画面を表示できるようにする」ことで、MissRirica 自身の機能は増えないという整理
   - 注意: 全員に同じ manifest を返すと、新しい variant のファイル（約 37MB）は、その fork を使わない人も含めて全員に届く。
     → 項目 8（端末ごとの manifest）で、使う variant だけを取得する形にする
2. 費用: 問題なし（Misskey サーバーの運営でもっと大きいファイルを扱っている）
3. beta チャンネルの対象は TestFlight / App Distribution のビルドだけ、で良い
4. 空き容量のチェックの直し方: **案 (a) プラグインに手を当てて実際のファイルサイズで判定し、Capgo へ修正を提案する**（2026-12-04 回答）。
   手当ては patch-package などで版を固定して当て、Capgo に取り込まれたら外す

## 完了条件

- [ ] 9.0.1 で手動モードの更新とロールバックを実機（iOS・Android）で確認（iOS シミュレータでは確認済み。実機と Android は未）
- [x] manifest 方式の差分更新が自前の Worker で動き、variant 1 本の更新が数十 MB で届く（手元の wrangler dev。variant 1 本は約 1,600 ファイル）
- [x] 署名付きバンドルの検証が動く（開発用の鍵）
- [x] beta → production の配信手順がスクリプトになり、文書化されている
- [x] 審査中のビルドに配らない判定と、緊急停止の手段がある
- [x] 端末が使う variant だけを取得し、新しいサーバーの追加で足りない variant をその場で取得できる（項目 8。手動選択の経路で確認）
- [x] 使わなくなった variant と古い版が自動で消え、残るのは今の版とひとつ前の版だけ（項目 9）

## AI 実装時間見積もり

スパイク 1 セッション、サーバーとスクリプト 1〜2 セッション、シェルの組み込みと実機確認 1 セッション。

## 関連 Plan（追記）

- [Plan 0022: OTA の差分と配信の作り直し](0022-ota-delta-and-delivery-redesign.md) — チャンク名の連鎖・言語ごとの配信（端末が取る量を減らす）
