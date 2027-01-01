---
name: live-update
description: MissRirica のライブアップデート（OTA。@capgo/capacitor-updater の自前運用）を配る・止める・調べる手順。「OTA を出して」「ライブアップデートを配って」「配信を止めて」「前の版に戻して」と言われたとき、script/ota-publish.mjs を実行する前、版名（2.0.6+ota.n.m）や CHANGELOG.md の見出しを決めるとき、審査中のビルドの hold・ストアの更新のお知らせ・署名鍵・CDN・同梱する variant・既定の variant を扱うときに使う。
---

# ライブアップデート（@capgo/capacitor-updater 9.0.1 の自前運用）

CLAUDE.repo.md の「ライブアップデート」の節を 2026-12-22 に切り出したもの。
検証目的の **beta 配信（`--promote` なし）** はオーナーの了承なしで実行してよい（beta 登録端末にしか届かない）。
**production への配信**はオーナーの了承を得てから行う。了承なしで配ってよいのは次の 3 つに限る（2027-01-01 オーナー方針）:
(a) variant-watch の定時の実行（`script/variant-watch/settings.json` の `publishMode` に従う）
(b) variant-watch の「確認が必要」を Claude が片付けて作ったフォーク・バージョンだけの OTA（シェルの指紋が変わらず、版名の `m` だけが上がるもの。差分の配信のほか、全量の配信への切り替えも `--dry-run` でシェル指紋不変かつ既存 production の variant が減らない・戻らないことを確認できれば可。variant-watch スキルの「確認が必要なものを片付ける」）
(c) ストアリリースの開始指示を受けたあとの、未公開の新ネイティブ版向けの初回 OTA（`<新しい版>+ota.0.1`）と、公開後の差分追従（`--variants-only`）
シェルの更新（`n` が上がる）が混ざる production 配信、意図的なダウングレード（`--allow-downgrade`）、variant の削除（`--drop`）は、今までどおりオーナーの了承を得る（シェルのバグ修正は beta 配信と検証まで自動で進め、production への `promote` だけ了承を得る）

ネイティブのコードが変わらない更新（シェルの JS・CSS・画像、frontend variant の追加・更新）は、ストアを通さずに配る。
更新サーバーは `updater/`（Cloudflare Workers + R2 + KV。push 中継とは別の Worker）、配信は `script/ota-publish.mjs`。
知見は knowhow `capacitor-updater-self-hosted.md`。

- **何をライブアップデートにするか**（オーナー確認 1、2026-12-04）:
  Misskey の新しい版への追従・variant の追加と更新（fork の frontend の機能追加を含む。サーバー側の機能という整理）・
  不具合の修正・文言や見た目の手直し。**シェル（Riricaメニュー・通知・共有など MissRirica 自身の機能）の新機能はストア経由**。
  ネイティブ（Swift / Kotlin・プラグイン・capacitor.config.json）が変わるものは当然ストア経由
- **OTA を配る相手**（2026-12-18 オーナー方針）: **各プラットフォームでストアに出ている最新の版にだけ配る**。新しいストアの版が公開されたら、
  それより古い版向けの OTA（variant の追加・更新を含む）は出さない。古い版の端末には、ストアの更新のお知らせ（`config --store`）で更新を促す。
  OTA の版は native の版ごとで、iOS と Android を分けられない。そのため、両方の最新の版に `--native` を付けて出す
  （2026-12-19 から iOS・Android とも 2.0.6。2.0.6 の公開後、2.0.2〜2.0.5 には Plan 0025 を入れた最後の OTA〔`+ota.20261219.1`〕を出した）。
  OTA は `2.0` から出す。古い版向けの `ota/2.0.2-2.0.3`（worktree `../missRirica-client-wt-2.0.4`）・`ota/2.0.4-2.0.5`（worktree `../missRirica-client-wt-ota-205`）からはもう出さない
  （ブランチと worktree の片付けはオーナーの判断）
- **版の付け方**（2026-12-18 から、Plan 0024）: `<ストアの版>+ota.<n>.<m>`（例 `2.0.6+ota.3.2`）。ストアの版は package.json の version
  （= ネイティブの版）。プラグインは版の major.minor.patch がネイティブの版より小さいものを拒むので、**バンドルはストアの版ごとに出す**。
  Sentry の release は `missririca@<版名>`（ririca-assets.json の shellVersion が版名になる）。イベントにはタグ `shell_rev`（n）も付く
  - **n はシェル（MissRirica 自身のコード）の更新、m は同じシェルの上でのフォーク・バージョン（variant）の更新**の番号。
    n = 0 はストアの同梱と同じシェル（例 `2.0.6+ota.0.1` は同梱のシェルに variant だけ足した版）。シェルが変わったら n+1・m=0、variant だけなら m+1
  - **番号は `ota-publish.mjs` が自動で決める**。組んだ www のシェルの指紋（`script/lib/shell-hash.mjs`。`vite/`・素材・ririca-assets.json・
    更新ログ・サーバー候補・マップを除く）を、同じストアの版の直前の release の `shell.hash` と比べる。直前が無ければ、ストアのビルドのときの記録
    `script/store-shell-hashes.json`（`npm run sync:store*` が自動で書く。**コミットする**）と比べ、同じなら n = 0（`dirty` の付いた記録は使わない）。
    同じストアの版に新しい形の release が無ければ（古い形だけの場合を含む）、指紋が同梱の記録と同じなら `ota.0.1`、違う・記録が無ければ `ota.1.0` から始める。`--shell`（n を上げる）/ `--variants-only`（m を上げる）で上書きでき、決めた理由は出力に出る
  - 端末は **n が変わったときだけ「アプリを更新しました（2.0.6（更新 3））」**と知らせる。m だけの更新はトーストを出さず、使っている
    フォーク・バージョンが変わったときだけシステムメッセージに控えを残す（2026-12-18 オーナー回答）。利用者に見せる版は「2.0.6（更新 3）」（n = 0 と同梱は「2.0.6」）
  - 古い形 `<ストアの版>+ota.<YYYYMMDD>.<連番>`（2026-12-17 まで）は更新サーバーに残っている。updater は両方を受け付け、**古い形 < 新しい形**として並べる。
    新しい形の版を登録する前に、新しい形を扱える updater をデプロイしておく（ota-publish は古い updater だと止まる）
- **CHANGELOG.md の書き方**（Plan 0024）: シェルの変更だけを書く。見出しは `### アプリ 2.0.6+ota.<n>`（m は書かない。同じ n を複数のストアの版に
  配るときは `### アプリ 2.0.6+ota.3 / 2.0.5+ota.4` と並べる）。版名は配信の前に `--dry-run` の出力で確かめ、ずれたら直して組み直す
  （シェルの更新で決めた n の見出しが無ければ、ota-publish はファイルを上げる前に止まる。`--dry-run` は警告と書くべき見出しを出す）。
  ストアの版は `### ストア 2.0.6（…）`。n = 0 の OTA（variant だけ）と、variant の追加・作り直しは書かない
  （ota-publish が直前の release との差分から `script/variant-changelog.json` に自動で足し、`www/changelog-variants.json` として配る。この記録もコミットする）。
  2026-12-17 までの `### OTA <日付の版名>` の項目は書き換えない
- **鍵**: `node script/ota-keygen.mjs <リポジトリの外のディレクトリ> --key-id <名前>` で作る（秘密鍵・AES の鍵はコミットしない。
  本番の鍵は 1Password などに保管）。公開鍵は capacitor.config.json の `plugins.CapacitorUpdater.publicKey`。
  本番の鍵の指紋（keygen が表示する）は `script/ota-release-keys.json` に登録し、本番用の公開鍵を設定済みで稼働中
- **鍵のガード**: fastlane のレーン（`ensure_release_ota_public_key`）は、capacitor.config.json の publicKey の指紋が
  `script/ota-release-keys.json` に無ければ止まる（**開発用の鍵のままでは TestFlight に上げられない**）。
  `ota-publish.mjs` は鍵のディレクトリの公開鍵と capacitor.config.json の publicKey が違えば止まり、`--remote` では
  ota-release-keys.json に載った鍵しか使わない（`--plain` も使えない）
- **ファイルの配り先は 1 本だけ**（2026-12-16）: manifest の download_url は `https://ririca-cdn.riinswork.space/files/<keyId>/<sha256>`
  （R2 バケット missririca-updater のカスタムドメイン）。ゾーン riinswork.space の Cache Rule（`http_request_cache_settings`）で
  `/files/*` をエッジに 1 年キャッシュし、4xx/5xx はキャッシュしない。ファイルの名前は中身の sha256 なので、キャッシュを消す必要はない。
  - **R2 から毎回取る経路で配らない**。理由: キャッシュされず遅く、取得の後半で失敗しやすい（MISSRIRICA-5G の調査で、Cache Rule が無く
    `cf-cache-status: DYNAMIC` だったと判明）。更新サーバーの `/files/<sha>?k=`・r2.dev の公開 URL（無効のまま）・`--cdn`／`--no-cdn`（廃止）は使わない
  - `ota-publish.mjs` は本番では必ず CDN で組み、版を登録する前に実ファイル 1 件を GET して、CORS と `cf-cache-status`（DYNAMIC・BYPASS なら止まる）を確かめる。
    Worker の `/files` で組むのは `--local`（wrangler dev）だけ
  - 更新サーバーの `/files/<sha>?k=` は、2026-12-08 までに配った版（2.0.2・2.0.3 の `+ota.20261208.1` まで。download_url が workers.dev）の
    manifest のための受け口として残している。古い版をすべて取り下げたら消してよい
  - 確かめ方: `curl -s -D - -o /dev/null <download_url>` を 2 回実行し、2 回目が `cf-cache-status: HIT` になる（HEAD は常に DYNAMIC なので GET で見る）
- **配信の手順**（管理 API は読んでから書くので、配信のスクリプトを同時に 2 つ動かさない）:
  - 管理 API のトークン（32 文字以上）と署名鍵は、既定の場所 `~/.keystores/missririca-ota/` から読む
    （`admin-token` と `ota-private.pem`・`ota-public.pem`・`ota-session.json`）。環境変数 `OTA_ADMIN_TOKEN`・`OTA_KEY_DIR`
    （と `--key-dir`）があればそちらを優先する。スクリプトはトークンや鍵の中身を出力しない
  - ふだんの配信は `node script/ota-publish.mjs publish --remote --native <版> --promote --sentry` だけで動く
    （環境変数を前に付けないので、許可のルールは `Bash(node script/ota-publish.mjs *)` で足りる）
  1. `npm run build:frontend` / variant のビルド済みの状態で `node script/ota-publish.mjs publish --remote`
     （全 variant 入りの www を `.ota/staging` に組み、版名を決め〔上の「版の付け方」〕、R2 に無いファイルだけを上げて beta に出す。
     `--dry-run` で大きさと決まる版名・フォーク・バージョンの更新だけ見られる。beta を飛ばして production に出すなら上の `--promote` 付き）。
     登録できたら `script/variant-changelog.json` が更新されるので、コミットする。2 つのストアの版に続けて出す（`--native 2.0.6,2.0.5` など）ときは、
     版ごとに番号が決まる（シェルの指紋は同じでも、直前の release がストアの版ごとに違うため）
  2. TestFlight / App Distribution の端末で確かめる（beta のビルドは `config --beta ios:<ビルド番号>` で登録する）
  3. `node script/ota-publish.mjs promote <版名> --remote` で production にも出す
  4. Sentry のソースマップ: publish が表示する `upload-sourcemaps.mjs --release missririca@<版名>` を実行する（`publish --sentry` でも送れる）。
     variant の JS が Debug ID を持てば（Plan 0028 から、variant のビルドが入れる）Debug ID で突き合わせて上げ、持たなければ今までどおり release と URL で上げる
- **差分の配信**（Plan 0028。2026-12-28 実装）: 手元に全 variant が無くても、変わった variant だけを手元から組んで配る。
  `node script/ota-publish.mjs publish --remote --native <版> --reuse-previous --only <a,b>|none [--promote] [--sentry] [--refresh-emoji]`
  - `--only` の variant だけを手元の `frontends/` から組み、ほかの variant は**基準の版**の断片・断片の分け方・version・起動情報（assets）をそのまま写す。
    シェルの素材（client-assets・twemoji・fluent-emoji）も基準の版のシェルの断片から引き継ぐので、`frontends/client-assets` が無くてもよい
  - 絵文字（twemoji・fluent-emoji、約 43MB）は既定では手元から組まず、基準の版の項目をそのまま使う。
    `@misskey-dev/emoji-assets` を上げて絵文字を新しくするときだけ `--refresh-emoji` を付ける（手元の `frontends/emoji-assets` から入れ、同じ名前は手元を使う）。
    全量の配信は今までどおり毎回手元から入れる（`--refresh-emoji` は `--reuse-previous` と一緒にしか使えない）
  - `--only` は必須（手元の古い variant で本番を巻き戻さないため）。手元の version が基準の版より古ければ止まる（わざと戻すときは `--allow-downgrade`）。
    variant を外すときは `--drop <a,b>`
  - 手元から variant を 1 本も組まない配信（シェルの修正だけ・`variant-rules.json` だけ・`--drop` だけ）は `--only none`。
    ほかの variant と一緒には書けない。既定の variant も基準の版から埋まる。`--sentry` を付けても上げるマップは無い
  - 基準の版: `--promote` のときは取り下げていない最新の production。それより新しい未取り下げの beta があれば止まるので、`--base <版名>` で選ぶ
    （beta 専用の variant が production に漏れないため）。`--promote` なしは beta を含む最新の版
  - 次のときは止まり、全量の配信（`--reuse-previous` なし）を求める: 鍵・セッションの鍵が違う、組み方の版（`script/lib/build-format.mjs` の `BUILD_FORMAT`）が違う、
    基準の版に起動情報（assets）が無い（Plan 0028 より前に配った版）、取り下げ済み、素材の download_url の向き先が今の送り先と違う（本番と `--local` の取り違え）
  - `--sentry` は `--only` の variant のマップだけを上げる。ソースマップを作らない variant（calckey 系の cluckey）は `--only` に挙げても上げずに通る（0 本なら upload-sourcemaps.mjs を呼ばない）。
    引き継ぐ variant に Debug ID が無い（`debugIds` が true でない）と止まる。**`--only` の手元の variant も**、`frontends/<flavor>/debug-ids.json` の件数がマップの件数と違えば止まる
    （注入に失敗した variant を `debugIds: false` のまま登録すると、次の差分の配信で初めて止まるため）。
    ソースマップを作らない variant（`debugIds: 'no-maps'`。`script/flavors.json` の `kind: calckey` に限る。ほかの variant で `_sourcemaps_` が無いのは取り出しの失敗として false にする）は止めない。`--require-debug-ids` を付けると `--sentry` なしの `--dry-run` でも同じ確かめをする。
    全量の配信の `--sentry` は、Debug ID の欠けた variant があっても止めずに警告する（この版は release + URL で読めるので）
  - `--promote` で最新の production より古い版を `--base` にしたとき、引き継ぐ variant が戻る・消えるなら止まる（わざとなら `--allow-downgrade`・`--drop`）
  - 人の判断が要る止め方（基準の版が決まらない・全量を求める・Debug ID が無い・variant が戻る）は終了コード 3。理由の文の前に `[decision:<種類>] <variant,...>` の 1 行を出す（`script/lib/ota-decision.mjs`）。variant-watch は配信待ちにし、種類ごとの次の手を報告に出す（variant-watch スキルの「配信の判断で止まったとき」）
  - fork 独自の client-assets（io の `sounds/flush.mp3` など）を変えたときは全量で配る（差分では、同じ名前の素材は基準の版のものが残る）
  - ストアの版ごとに基準の版を選び、`.ota/staging/` を作り直す
  - **組み方の版を上げたとき**（build-shell・ota-publish の組み立ての規則を変えたとき）は `BUILD_FORMAT` を上げる。上げたあとの最初の配信は全量になる
  - 全量の配信でも、版のメタデータに起動情報（assets）・`debugIds`・`buildFormat` を載せる。これが次の差分の配信の種になる
  - **全量の配信は、最新の production の版にある variant が手元に無いと止まる**（全量は手元の frontends/ を全 variant とみなすので、配ると本番から消える）。
    わざと外すときは `--drop <a,b>` で挙げる
  - variant-watch は `script/variant-watch/settings.json` の `publishMode` が `partial` のときだけ差分で配る（既定は `full`）
  - 手元の `frontends/` は差分の配信ではキャッシュの扱いになる。減らすときは `node script/prune-frontends.mjs`（既定は表示だけ。`--apply` で `frontends.bak/` へ移す。
    `--apply` は variant-watch の `publishMode` が `partial` のときだけ動き、移すあいだは variant-watch の鍵を取る）
- **Sentry の Debug ID**（Plan 0028 項目 4）: variant のビルド（`collect-sourcemaps-step.fish`）が、言語別のマップを取り出した直後に
  `script/inject-debug-ids.mjs` で JS の末尾に Debug ID の snippet と `//# debugId=` を足す（ID は JS とマップの中身〔`/vite/` を含む JS は variant の名前も〕から決まるので、作り直しても中身が同じなら変わらない。
  末尾に足すので、build-shell の `/vite/<flavor>/` の書き換えとマップの列のずれの補正に干渉しない）。
  既存の `frontends/` に後から入れるときは `node script/inject-debug-ids.mjs --all frontends --frontends-in-place`（variant-watch の鍵を取ってから）。
  入れると variant のファイルの中身が変わるので、端末は使っている variant を一度取り直す
- **審査中のビルドに配らない**: 審査に出したら `config --hold ios:<ビルド番号> --remote`、通ったら `--unhold`
- **ロールバック**: シェルは variant の画面が描かれた（`#misskey_app` に中身ができた）とき、または Riricaメニューを出したときに
  `notifyAppReady()` を呼ぶ。呼べないまま appReadyTimeout（20 秒）が過ぎると前の版へ戻り、端末はその版を取り直さない。
  variant の起動の失敗（boot.js のエラー表示）では、救済画面に「アプリに同梱の版に戻す」も出る。
  配った版に問題があれば `withdraw <版名> --remote`（端末は前の版を取り直す。戻す先が無ければ裏に回ったときに同梱の版へ戻る）。
  KV は最終的整合性（最大 60 秒）のため、**`withdraw` の直後 60 秒間は同じ native 向けの `publish` / `promote` を重ねないこと**。
  利用者側の逃げ道は 3 本指の診断の「同梱の版に戻す」
- **緊急停止**: `config --pause --remote`（全端末への配信を止める。再開は `--resume`）
- **ストアの更新のお知らせ**（2026-12-05）: `config --store ios:2.0.3 --remote`（Android は `android:2.0.3`）で、
  ストアで公開中の最新版を更新サーバーに覚えさせる。`/check` の応答に `store: { version, url }` が載り、ネイティブの版
  （`App.getInfo().version`）がそれより古い端末のシェルが「ストアに新しい版があります」と知らせる（Riricaメニューの版の下と、
  System Message のトースト。トーストは起動のたびに 1 回出し、「閉じる」はその起動のあいだだけ閉じる）。外すときは `--unstore ios`。
  - **完全公開になってから設定する**。段階的公開（Play の公開割合・App Store の段階的リリース）の途中で設定すると、
    まだ更新を受け取れない利用者にも出てしまう。審査を通っただけ（配信前）のときも設定しない
  - お知らせを出す処理はシェルの JS（`src/shell/store-update.js`・`live-update.js`・`launcher.js`）。
    **シェルの新機能だが、ストアの更新を促すためのものなので例外として OTA でも配る**（OTA で動いている端末にしか届かない。
    同梱のシェルのまま動いている端末には、その版の同梱に入るまで出ない）
  - 開くページは iOS が `https://apps.apple.com/app/id1659214999`、Android が Play の `space.riinswork.missririca`。
    `/check` の応答は署名されていないので、シェルは自分のアプリのストアのページ以外の URL を受け付けない
- 更新サーバーは `/manifest` でも `/check` と同じ判定（緊急停止・審査中のビルド・channel・取り下げ）をする。
  足りない variant を取りに行くときも、端末は保存したカタログではなくその場の `/check` の結果に従う
- 端末の動き: 起動時と前面に戻ったときに確認（応答を得てから 1 時間は確かめない）。Riricaメニューの「アプリの版」を押すとすぐ確認する。
  取得した版はアプリが裏に回ったときに切り替わる（Misskey の画面では「今すぐ再読み込み」も出す）。
  端末が使う variant（台帳のアカウント・30 日以内に使ったもの・既定）だけを取得し、今の版とひとつ前の版だけを残す
- **同梱に無い fork を初回ログインで選ぶ**: variant の判定の規則は、`ota-publish.mjs` が OTA の署名鍵で署名して
  catalog の `signedRules`（`{ keyId, body, sig }`。RSASSA-PKCS1-v1_5 / SHA-256）に載せる。シェルは ririca-assets.json の
  `rulesPublicKey`（build-shell が capacitor.config.json の publicKey を SPKI にしたもの）で確かめ、通ったときだけ今の版より新しい規則として使う
  （`src/shell/rules-signature.js`。確かめられなければ今の版の規則）。Riricaメニューを出したときと、ログインの判定の前（最大 5 秒待つ）に
  `/check` で catalog と規則を取り直す（10 分以内に取っていれば省く）。手元に無い variant は起動時に「準備・取得 NN%・開く」の表示を出して取る。
  OTA の取得は 1 本ずつ（裏での更新と重ならない）。**同梱を減らすのは、署名付きの規則を載せた OTA を配ってから**
- **同梱を絞る**（2.0.4 から。`script/bundled-variants.json`）: ストアのビルドには 2026.11.1（既定・取れないときの代わり）・io・mistems（審査用アカウント）だけを入れる。
  ほかの variant は、端末が初回ログイン・起動のとき（と「動作バージョン」で選んだとき）に OTA の版から取りに行く。取れなければ手元の近い版で開いて知らせ、次の起動でまた取りに行く。
  **そのストアの版向けの OTA（`--native <版>`）が /check で返らないと、同梱に無い variant を使う人は近い版で開くことになる**。ストアの更新ではプラグインが同梱の版に戻すので、既に使っていた人も同じ。
  そのため、ストアの版を出すときは次の順にする:
  1. 審査に出す前に `publish --remote --native <新しい版> --promote` で、その版向けの OTA（全 variant）を production に出す
  2. 審査に出したら `config --hold ios:<ビルド番号> --remote`（Android も）。審査の端末は同梱の 3 本だけで動く（審査用アカウントは mistems）
  3. 公開の操作の直前に hold を外す（App Store は「手動でリリース」、Play は管理対象の公開をオンにしておき、hold を外してから公開する）
  - **既定（`default`）を上げる時機**（2026-12-20 オーナーの決定）: 本家のその月の最初のリリース（例 2026.12.0）は公開から 14 日たってから、
    その月の 2 回目以降のリリース（例 2026.12.1）はいつでも上げてよい。ただし切り替えるのはストアの版を出すときだけで、既定を上げるためだけにストアの版は出さない
    （14 日はストアの版を組む日で数える。判断は `/store-release` の段 0）。既定は OTA の catalog にも載るので、書き換えたコミットから出す OTA は古いストアの版の端末の既定も変える。
    2026.12.0 は 2026-12-12 に公開されたので、2026-12-26 以降に組むストアの版（2.0.7 の見込み）で上げられる
- 手元での確認: `cd updater && npm run dev -- --persist-to <scratchpad> --var ADMIN_TOKEN:<トークン>` →
  `RIRICA_UPDATER_URL=http://localhost:8787 node script/build-shell.mjs --variants 2026.11.1`（ストアの版に見立てて variant を絞る）→
  `npx cap sync && node script/fix-capapp-spm.mjs`。capacitor.config.json に一時的に `"httpsOnly": false` を足す（http の localhost のため。
  **コミットしない**）→ `node script/ota-publish.mjs publish --local --key-dir <鍵>` → `config --local --beta ios:1`（Debug のビルド番号）
- 空き容量の判定は patch-package で手を当てている（`patches/@capgo+capacitor-updater+9.0.1.patch`、`npm install` の postinstall で当たる）。
  Capgo への提案の下書きは `docs/upstream/capgo-disk-check.md`。取り込まれたらプラグインを上げて手当てを外す
- Android の取得の進み具合（`DownloadService.calcTotalPercent`）も同じ patch で、10〜70 に丸める（70 で止まる）のを iOS と同じ線形に直している（ネイティブ 2.0.5 から）。
  シェルは `src/shell/ota-state.js` の `progressIsLinear` でネイティブの版を見て読み方を変える。提案の下書きは `docs/upstream/capgo-progress-scale.md`
- ストアの更新（ネイティブのビルドの変化）で差分のキャッシュ `capgo_downloads` を消さないのも同じ patch（ネイティブ 2.0.6 から）。新しいストアの版向けの OTA で、同梱に無い variant を取り直さずに済む。
- Android の取得の失敗の文言に原因（最初に失敗したファイル・段階・HTTP の status・例外）を付けるのも同じ patch（ネイティブ 2.0.7 から。MISSRIRICA-5G）。2.0.6 までの Android は原因が `Failed to download from: <url>` だけで、分類は other になる
  iOS は manifest の取得のあとに、どのバンドルからもハードリンクされていないキャッシュを消す。Android はハードリンクを作れないので刈り込まない。詳細は knowhow、提案の下書きは `docs/upstream/capgo-keep-cache-across-native-update.md`
