---
title: @capgo/capacitor-updater 9 を自前のサーバーで使う（manifest 方式の差分更新・署名・容量・本実装の落とし穴）
created: 2026-12-04
last_verified: 2026-12-20
depends_on:
  - file: .claude/addf/plans/done/0017-self-hosted-live-update.md
  - file: src/shell/live-update.js
  - file: updater/src/index.ts
  - file: script/ota-publish.mjs
  - file: patches/@capgo+capacitor-updater+9.0.1.patch
  - file: src/shell/ota-version.js
  - file: script/lib/ota-numbering.mjs
  - file: .claude/addf/plans/0026-android-ota-cache-pruning.md
status: active
---

# @capgo/capacitor-updater 9 を自前のサーバーで使う

Plan 0017 項目 1 のスパイク（2026-12-04、9.0.1、iPhone 17 シミュレータと Android エミュレータ）と、同日の本実装
（ブランチ `feat/live-update`。`src/shell/live-update.js`・`updater/`・`script/ota-publish.mjs`）で確かめたこと。
スパイクのコードはブランチ `spike/live-update`（`spike/updater-server.mjs`・`spike/sign-bundle.mjs`・`src/shell/spike-updater.js`）にある。
プラグインの仕様は文書より**ネイティブのコード**（`ios/Sources/CapacitorUpdaterPlugin/CapgoUpdater.swift`・`CryptoCipher.swift`・`RSA.swift`）が確か。

## 発見した知見

### 設定（自前運用・手動モード）
- `capacitor.config.json` の `plugins.CapacitorUpdater`: `autoUpdate: "off"`、`statsUrl: ""`、`channelUrl: ""`（既定は Capgo のサーバー）、
  `updateUrl` は自前の API。`httpsOnly` は既定 true で、http の URL はすべて拒否される（localhost で試すときだけ false）
- 9.0 で `directUpdate` は廃止（指定するとエラーログ）。`builtinMinimum`・`resetWhenUpdate` は既定 true
- `npm i` は `^9.0.1` で保存されるので、本実装では `--save-exact` で固定した（patch-package の手当てが版に結びついているため）

### sync で同梱のハッシュ表が自動で作られる
- プラグインの package.json の `capacitor:copy:after` フックを Capacitor CLI が実行し、
  `ios/App/App/public/ota-builtin-hashes.json` と Android の `assets/public/` に `{ files: { "<相対パス>": { sha256, size } } }` を書く
  （32,991 ファイルで 5.2MB。アプリにも同梱される）。manifest の照合はこの表を使い、同梱のファイルを読み直さない

### manifest 方式の形
- 応答 `{ version, manifest: [{ file_name, file_hash, download_url }], session_key?, checksum? }`
- `file_name` は public からの相対パス（`/` 区切り・先頭の `/` なし）、`file_hash` は平文の sha256（hex）。
  新しい版のフォルダは毎回空から作るので、**manifest には全ファイルを載せる**（変わったものだけではない）
- 同梱と同じハッシュのファイルは同梱から、キャッシュ（`Library/Caches/capgo_downloads/<hash>_<名前>`）にあればそこから取り、
  無いものだけ download_url から取る。1 ファイルだけ変えた版で、取りに来たのは実際にその 1 ファイルだけだった
- `download({ url, version, manifest, sessionKey })` の url は manifest のときは使われない（必須なのでダミーを渡す）
- `getLatest()` は manifest ごと JS に返すので 1 回 7.6MB（署名つき 22MB）。毎回呼ばず、自前の軽い API で版だけ確かめるのがよい

### 切り替えの時機とロールバック
- `next()` で指定した版は**アプリが裏に回ったとき**（appMovedToBackground → installNext）に WebView を読み直して使われる。
  強制終了→起動、前面に戻る、では切り替わらない（autoUpdate "off"）。シミュレータで試すときは HOME を押す（`simctl terminate` では切り替わらない）
- 新しい版で `notifyAppReady()` を呼ばないと、前面に戻ってから appReadyTimeout（既定 10 秒）後に**最後に成功した版**へ戻る。
  裏にいる間は数えない。`reset()` は同梱の版へすぐ読み直す（ダウンロード済みの版は消さない）
- 別の版を next() にしても前の pending の版は残る。list() → delete() で自分で片付ける。delete() は current と next を拒否する

### builtinMinimum（版の下限）
- バンドルの版の **major.minor.patch だけ**をネイティブの版（iOS は CFBundleShortVersionString）と比べ、小さければ download を拒否する。
  `+` 以降と `-` 以降は無視（`2.0.1-ota.1` は 2.0.1 と同じ扱いで通る）。`2.0.0+x` は拒否、`2.0.1+x`・`2.0.2` は通る
- 同梱の版の version は current() でネイティブの版（例 `2.0.1`）として返る

### 容量
- iOS: 同梱からの再利用は `FileManager.copyItem`（APFS の clonefile）なので、実際の増加は 1 版あたり約 9MB と約 33,000 inode。
  `du` は複製を数えないので 405MB と出る。実際の増減は `df` の used と inode 数で見る
- Android: 実際に複製される。1 版あたり約 410MB（`files/versions/<id>`）。古い版の削除は必須
- **空き容量の事前チェック**: manifest の download は `max(ファイル数 × 100KB, 50MB) × 2` の空きを求める。
  33,000 ファイルでは約 6.3GB 必要で、足りないと insufficientDiskSpace で失敗する（実際の必要量とかけ離れている）

### 署名と暗号化（9.x の形式）
- 公開鍵（PKCS#1 PEM、`-----BEGIN RSA PUBLIC KEY-----`、RSA-2048）を `publicKey` に入れると、署名と**暗号化が両方とも必須**になる
  （署名だけは不可）。session_key のない応答は「Session key required when public key is present」で拒否
- `session_key` = base64(IV 16 バイト) + `:` + base64(privateEncrypt(秘密鍵, AES-128 の鍵 16 バイト))。padding は PKCS#1 v1.5（node の既定）
- manifest の `file_hash` = hex(privateEncrypt(秘密鍵, sha256(平文) ‖ sha256(暗号文)))（payload 64 バイト、署名 256 バイト）。
  同梱から取るファイルも含め全エントリに要る。配るファイルは AES-128-CBC（PKCS#7、session_key の IV）で暗号化する
- アプリは暗号文の sha256 を先に照合してから復号し、平文の sha256 も照合する。1 バイト書き換えると
  「encrypted bytes do not match the signed checksum」、別の鍵の署名は「Decoding the zip failed with this key」で拒否された
- 鍵は `npx @capgo/cli key create`（`.capgo_key_v2` と `.pub`。カレントの capacitor.config.json に publicKey を書き込み、最後に sync するか聞いてくる）
- node で 33,000 件の署名に 30〜50 秒

### 本実装で確かめたこと（2026-12-04、iPhone 17 シミュレータ + wrangler dev）
- **自前の manifest を `download({ url, version, manifest, sessionKey })` に渡せる**（getLatest は使わない）。
  同じ版名を、variant の組み合わせを変えて取り直すと**別の id のバンドル**になる（足りない variant を足すときに使える）
- **署名と暗号化を版をまたいで使い回す**: AES の鍵と IV を固定すると、暗号文も `file_hash`（PKCS#1 v1.5 の署名は決定的）も
  平文の内容だけで決まる。R2 を内容アドレス（平文の sha256）にでき、署名は平文の sha256 ごとに覚えておける
  （初回 22,467 ファイルで 20 秒、2 回目以降は新しいファイルだけ）。鍵の秘匿は目的ではない（AES の鍵は公開鍵で読める）
- **大きさ（署名つき）**: シェルの断片 4.8MB（7,164 ファイル。ほとんどが twemoji / fluent-emoji）、variant 1 本 1.3〜1.7MB。
  端末ごとに variant を絞ると manifest はシェル＋2 本で約 7.8MB（全 12 本だと 22.5MB）。シェルだけ変えた版で取りに来たのは 3〜4 ファイル、
  足りない variant を足したときは 1,600 ファイル前後（他の variant と共有するファイルは取りに来ない）
- **Worker は断片を読み込まずにつなげて流す**（`parts/<sha>.json` に、エントリの JSON をカンマでつないだ文字列を置き、
  `[` と `]` を付けて R2 の body をそのまま流す）。数 MB の JSON を Worker で parse しない
- `ota-builtin-hashes.json` との照合は**同じパスかつ同じハッシュ**。OTA の版の ririca-assets.json は全 variant を載せるので、
  variant が手元にあるかは実物（`/vite/<flavor>/loader/boot.js`）を fetch して確かめる
- `addListener()` の戻り値は `.catch` を持たないことがある（`U.addListener(...).catch is not a function`）。`await` を try で囲む
- `next()` の版は裏に回ったときに読み直されるので、新しい版の最初の起動は**画面に出ていない**。
  「更新しました」の案内は `visibilitychange` で前面に出てから出す
- `getFailedUpdate()` は 1 回だけ値を返す。戻された版名を localStorage に覚えて、同じ版を取り直さない
  （覚えないと「取得 → 起動失敗 → 戻る → また取得」を繰り返す）
- `autoDeletePrevious: true` だと成功のたびに前の版が消える。「今の版とひとつ前の版」を残すなら false にして自分で list() → delete()
- 空き容量の事前チェック（iOS）は patch-package で実サイズの見積もりに直した（manifest のエントリに `file_size` を足す）。
  **Android 9.0.1 の manifest の取得には事前チェックが無い**（zip の取得だけ 50MB × 2）
- `wrangler dev --local` は kv_namespaces の id が仮の文字列でも動く。`--persist-to` で R2・KV の中身を残せる
- Debug ビルドの `App.getInfo().build` は `1`（CURRENT_PROJECT_VERSION）。beta の判定をビルド番号で行うなら手元では `ios:1` を登録する
- アプリの JS の console は `xcrun simctl launch --console-pty` で読める（`⚡️  [log] - ...`。os_log には出ない）

### コードレビューで直したこと（2026-12-04）
- **notifyAppReady を早く呼ぶと、variant の中の起動失敗では戻らない**。シェルが読めただけでは成功にせず、
  variant の画面が `#misskey_app`（全 variant 共通の描画先）に描かれてから呼ぶ。通信待ちで描かれないこともあるので、
  一定時間（12 秒）後は「起動の失敗の印が無ければ成功」に倒す（印が無いのに戻すと、良い版を失敗扱いにして二度と取らなくなる）。
  tempura の boot.js は失敗を `#errorInfo` ではなく `[FAILED] ...` の文字で出す
- 取得に時間がかかる処理（足りない variant の取得）の前には notifyAppReady を呼んでおく。appReadyTimeout を超えると取得の途中で戻される
- 更新サーバーの判定（緊急停止・審査中・channel）は **manifest を返す口にも**入れる。端末が保存した版名で直接 manifest を取りに来られるため
- /check の応答は署名されていない。正規表現などの判定の表は署名済みのバンドルの中のものだけを使う
- 開発用の公開鍵のままストアに出すと更新が届かないアプリになる。本番の鍵の指紋の一覧を持ち、fastlane で照合して止める

### ファイルの配り先（2026-12-16、MISSRIRICA-5G の調査）
- manifest の download_url は R2 のカスタムドメイン `https://ririca-cdn.riinswork.space/files/<keyId>/<sha256>` の 1 本だけにした。
  **R2 のカスタムドメインは、Cache Rule が無いとキャッシュされない**（拡張子の無い `application/octet-stream` は既定のキャッシュ対象外で、
  `cf-cache-status: DYNAMIC`・毎回 R2 から取る）。Plan 0020 で移行したあと 1 週間、この状態で配っていた
- 直し方: ゾーンの `http_request_cache_settings` に `(http.host eq "ririca-cdn.riinswork.space" and starts_with(http.request.uri.path, "/files/"))` →
  `cache: true`・`edge_ttl` override 1 年・`status_code_ttl` 400〜599 を -1（no-store）・`browser_ttl` respect_origin。
  最初に 4xx の除外を付けずに入れたら、存在しないハッシュの 404 が MISS（＝保存）になった。ファイルが上がる前に誰かが取りに来ると、
  その 404 が 1 年残るので、4xx/5xx は必ず外す（`cf cache purge --zone <ゾーン> --force --body '{"files":[...]}'` で消せる）
- 確かめるときは GET を 2 回（2 回目が HIT）。HEAD は Cache Rule があっても DYNAMIC のまま
- Worker の `/files` は Cache API で覚えるので 2 回目から HIT になるが、取得のたびに Worker が起動する（1 更新で数千回）ので配り先にしない。
  workers.dev の `/files?k=` を指す古い版（2.0.2・2.0.3 の 12-08 まで）のためだけに受け口を残している
- `ota-publish.mjs` は本番では CDN でしか組めない（`--cdn`・`--no-cdn` は廃止）。版を登録する前に 1 ファイルを GET し、
  `cf-cache-status` が DYNAMIC・BYPASS なら止まる（Cache Rule が外れたときの先祖返りの防止）

### 版名の形と案内（2026-12-18、Plan 0024）
- 版名を `<ストアの版>+ota.<n>.<m>`（n = シェルの更新・m = variant の更新）に変えた。プラグインは `+` 以降を見ないので、どちらの形でも builtinMinimum の判定は変わらない
- **新旧の形を数字のまま比べない**。古い形の 3 つめ（`20261217`）が新しい形の n より大きく見え、新しい版が選ばれなくなる。
  updater の compareVersions とシェルの `src/shell/ota-version.js` は「同梱 < 古い形 < 新しい形」、新しい形どうしは (n, m) の数値順にしている（両方に同じ例のテスト）
- シェルが変わったかは、www のシェルのファイルの指紋（`script/lib/shell-hash.mjs`）で決める。release の `shell.part`（manifest の断片の sha256）は
  ririca-assets.json・changelog.json・サーバー候補を含むので毎回変わり、判定に使えない。launcher.js の `?v=<8 桁>`（サーバー候補のキャッシュ避け）も外してから数える
- 「アプリを更新しました」は、前に起動した版（`ririca:otaApplied`。同梱で起動したときはストアの版を覚える）と今の版の n を比べて出す。
  同じ版名で足りない variant・言語を取り直したときは版名が同じなので何も出ない

### 差分のキャッシュをストアの更新をまたいで残す（2026-12-18、ネイティブ 2.0.6 から）
- **キャッシュの仕組み**: manifest の取得で同梱（builtin）に無いファイルを取ると、バンドルに置いたうえで `capgo_downloads/<平文の sha256>_<ファイル名>` にも置く
  （iOS `Library/Caches/capgo_downloads`、Android `cacheDir/capgo_downloads`）。次の取得は「同梱 → キャッシュ → ダウンロード」の順で探す。
  キャッシュは書くときに中身のハッシュを確かめ、使うときは名前と「空でない」ことだけを見る（読み直さない）
- 置き方はハードリンク（`linkOrCopyImmutableFile`）で、作れなければコピーに落ちる。**iOS（シミュレータ）はハードリンクになる**（キャッシュのファイルのリンク数 2）。
  **Android はアプリにハードリンクが許されず、必ずコピーになる**（SELinux。`run-as` での `ln` も Permission denied。キャッシュのファイルはリンク数 1）
- 9.0.1 は、ネイティブのビルド（iOS は CFBundleVersion、Android は versionCode）が変わった最初の起動の `cleanupObsoleteVersions` で、
  バンドルを全部消したうえでキャッシュもまるごと消す（`cleanupDeltaCache`）。そのため同梱に無い variant を使う端末は、ストアの更新のたびにその variant を全部取り直していた。
  同じネイティブの間ではキャッシュは刈り込まれず、取得のたびに増える
- **手当て**（patch-package）: 両 OS とも `cleanupObsoleteVersions` から `cleanupDeltaCache` の呼び出しを外した（バンドルの削除・同梱に戻す処理・版の下限は変えない）。
  iOS だけ、manifest の取得が成功した直後（PENDING を保存した直後）に `pruneUnreferencedDeltaCache` を呼び、名前が `^[0-9a-f]{64}_` でリンク数が 1 のファイル
  （どのバンドルからも参照されていない）を消す。Android はリンク数が常に 1 なので、この刈り込みを入れると取ったばかりのキャッシュまで全部消える
  （試しに入れて「kept 0, removed 4」になった）。Android は刈り込みなしで、キャッシュは増え続ける（OS が容量の逼迫時に cacheDir を消すことはある）。ネイティブ 2.0.7 からは、バンドルごとの記録で刈り込む（下の「Android の差分のキャッシュをバンドルごとの記録で刈り込む」）
- **確かめた結果**（手元の updater・開発用の鍵・`--variants 2026.11.1,mistems`、同梱は 2026.11.1 だけ。mistems は localStorage の `ririca:variantLastUsed` に書いて「使う」状態にした）:
  - iOS（iPhone 17 Pro シミュレータ、iOS 26.5）: ビルド 1 で mistems を取得（ダウンロード 799 件。刈り込み kept 801・removed 0）→ ビルド 2 を上書きインストール
    （古いバンドルは消え、キャッシュ 801 件は残った）→ 新しい OTA を取得: ダウンロード **3 件**・`copy from cache` 800 件・刈り込み kept 803・removed 1（前の版の ririca-assets.json）。
    取得後のキャッシュ 803 件はすべてリンク数 2（今のバンドルのファイル）。バンドルの mistems の 799 ファイルは配信物とハッシュが一致
  - Android（missririca-dev エミュレータ）: versionCode 20008 で mistems を取得（ダウンロード 803 件）→ 20009 を上書きインストール
    （`New native build version detected` → `Deleting obsolete bundle`、キャッシュ 803 件は残った）→ 新しい OTA を取得: ダウンロード **4 件**（手当て前は 803 件相当）。
    Android の `already cached` は debug ログで logcat に出ないので、件数は更新サーバーの `GET /files/` で数えた
  - mistems の画面そのものの起動は、ログイン済みのアカウントが無いと開けないため未確認（台帳は account が無いと読み捨てられる）
- 試し方のこつ: WKWebView の localStorage は `Library/WebKit/<bundle id>/WebsiteData/Default/<salt>/<salt>/LocalStorage/localstorage.sqlite3` の `ItemTable`
  （value は UTF-16LE の BLOB）。アプリを止めてから書く。Android は Debug ビルドの WebView に CDP（`adb forward tcp:<port> localabstract:webview_devtools_remote_<pid>`）で入り、
  `Runtime.evaluate` で書く。シミュレータで裏に回すには、別のアプリ（設定）を `simctl launch` する

### Android の差分のキャッシュをバンドルごとの記録で刈り込む（2026-12-20、ネイティブ 2.0.7 から、Plan 0026）
- **仕組み**（patch が足す `RiricaCachePruner.java`）: manifest の取得でエントリを検証し終えた直後（何も取りに行く前）に、使うキャッシュの名前を
  `files/ririca_cache_refs/<id>.attempt` に書く。PENDING で保存したら `<id>.refs` に変える。取得の成功後とプラグインの `delete()` の成功後に、3 秒待ってまとめて 1 回刈り込む。
  残すのは `list(false)`（ディスクにあるバンドル。取得に失敗した版はディレクトリが作られないので出てこない）と current・next・fallback の記録、24 時間以内の `.attempt`（取得の途中で落ちた版。取り直しで使う）の和。
  ほかの取得が続いている（WorkManager の `capacitor_updater_download` に未完了の仕事がある）・ディスクにバンドルが無い・記録の無いバンドルがある・10 分以内に書かれたファイル、のときは消さない。ログは logcat の `RiricaCachePrune`
- **記録は取得の開始時に書く**（Plan の案は PENDING の後だった）。取得の途中のバンドルにも記録があるので、途中で落ちた取得のキャッシュを取り直しで使え（211 件取って落ちた取得の取り直しが 320 件で済んだ）、
  取得中に別の刈り込みが走っても消さない
- **ストアの更新の直後に刈り込むと、使い回すはずのキャッシュが全部消える**: `cleanupObsoleteVersions` がバンドルを全部消したあと、シェルの片付けの `delete()` が刈り込みを予約し、
  残すバンドルが 0 件の状態で走った（このときは 24 時間以内の `.attempt` の記録のおかげでたまたま残った）。「ディスクにバンドルが 1 つも無ければ何も消さない」で防いだ
- **ストアの更新で next の版は消えないことがある**: versionCode を変えて上書きしたとき、今の版は `Deleting obsolete bundle` で消えたが、pending の next（古いネイティブ向けに取った版）は残り、裏に回ると適用された（9.0.1 の挙動。next が無い状態なら全部消えた）
- **10 分の猶予のため、短い間隔の試験では消えない**: 使わなくなった variant のファイルが 10 分以内に書かれていると、記録から外れても残る。試験では 10 分待ってから次の版を出す
- **確かめた数字**（OTA 11 本、mistems・io を使う状態、同梱は 2026.11.1 だけ）: io を外したあと io を含む最後のバンドルを片付けた時点で 1,262 件・14.5MB を消し、キャッシュは 807 件・13.8MB（残っているバンドルが使う分）。
  mistems の版上げでは、古い版を使うバンドル（今の版・ロールバック先）が残る間は古いファイルが残った。ロールバック・プロセスの停止・ストアの更新のあとも、vite/ のファイルのハッシュは manifest と一致し、取り直しはダウンロード 0〜1 件だった
- リリース版（R8）はビルドが通り、`RiricaCachePruner` は難読化されて残る（リフレクションは使わない）。リリース版は `network_security_config` が http の localhost を許さないので、手元の更新サーバーでは動かせない（debug の res に localhost の許可がある）
- **patch を作り直す前にプラグインの `android/build` を消す**: gradle でビルドすると `node_modules/@capgo/capacitor-updater/android/build` ができ、`npx patch-package @capgo/capacitor-updater` がその 1,600 ファイルを patch に取り込んだ（5 万行）。作り直したら `grep '^diff --git' patches/...` で対象が src のファイルだけか確かめる
- 試し方: エミュレータのデバッグビルドに `adb reverse tcp:8787 tcp:8787`、`RIRICA_UPDATER_URL=http://localhost:8787` の www。`run-as space.riinswork.missririca ls cache/capgo_downloads` で数え、
  プラグインの一覧は CDP で `Capacitor.Plugins.CapacitorUpdater.list()`。取得させるには localStorage の `ririca:otaLastCheck` を消して HOME → 起動し直す（裏に回ると next が適用され、起動の確認で次の版を取る）。
  ダウンロードの件数は wrangler dev のログの `GET /files` を数える

## 注意点・落とし穴
- `next()` の切り替えは裏に回ったときなので、戻ってきた利用者は Misskey の画面の位置を失う（本実装では受け入れ、
  Misskey の画面で取得し終えたら「今すぐ再読み込み」も出す形にした）
- サーバーの応答の manifest が大きく、プラグインはそれを JS ブリッジ経由で受け渡す。ファイル数が増えるほど重い
- アプリを入れ直す前に取った版が「next」のまま残り、delete() が拒否し続けたことが 1 回あった（原因未解明。片付けの処理で拾えるか確かめる）
- **9.x ではイベントは `updaterEvent` 1 本だけ**（2026-12-06、Plan 0019 で発覚）。9.0.0 で `download`・`appReady` などの個別の名前は廃止され、
  ネイティブ（iOS・Android とも）は `updaterEvent` に `{ type, data }` を載せて送る。`addListener('download', ...)` はエラーにならず、
  ただ何も届かない（進み具合が 0 のまま止まって見えた）。`addListener('updaterEvent', (e) => e.type === 'download' && e.data.percent)` で受ける
  （シェルは src/shell/updater-event.js の downloadPercentOf）。manifest の取得の percent は 10〜70 がファイル単位、終わりに 100
- manifest の取得では、手元の同梱（builtin）・キャッシュと中身のハッシュが同じファイルはコピーで済ませる（ログの `using builtin file` / `copy from cache`）。
  絵文字などの共有アセットが多いので、同梱に無い variant でも実際に通信するのは一部だけ。シミュレータで約 1 万ファイルの版が 8 秒ほどで揃った
- **BundleStatus の遷移**（2026-12-08、9.0.1 の iOS ネイティブ `CapgoUpdater.swift` で確認）: `download()` の開始で `downloading`、
  取得し終えると `pending`（next() にしていなくても pending のまま `list()` に残る）、適用して notifyAppReady まで進むと `success`、
  取得の失敗・起動できずに戻された版は `error`。`BundleInfo.downloaded` は ISO 8601 の文字列で、取得の開始時と完了時に書かれる。
  取得の途中で WebView が読み直されると JS の `download()` の Promise は失われるが、ネイティブの取得は続いて pending の版が残る
  （シェルはこれを拾い直して next() にする。`src/shell/ota-state.js` の pickAdoptableBundle。2.0.4）。
  updaterEvent の `download` の data には `bundle`（id・version）が載るので、取得中の版の id はここで分かる
- **Android の delete() は同じ版名の取得をすべて取り消す**（2026-12-10、9.0.1 の `CapgoUpdater.deleteBundle` → `DownloadWorkerManager.cancelVersionDownloadAndAwait(versionName)`）。
  足りない variant・言語を足すときは同じ版名で取り直すので、取得中に片付けが同じ版名の古い版（status error・pending）や取得中の版を消すと、進行中の取得が落ちる。
  シェルは JS の取得の途中は何も消さず、downloading の版とそれと同じ版名の版を残す（`ota-state.js` の `bundlesToDelete`・`busyDownloadVersions`。2.0.3 向けは `ota-cleanup.js`）
- **取得の percent の意味は OS で違う**（2026-12-10）: iOS は「済んだファイル数 ÷ 全ファイル数」を 10〜70 に線形に縮め、70 で取得が済む。
  Android 9.0.1 は同じ割合を 10〜70 に丸める（clamp）ので、最初の 1 割は 10、7 割済むと残りの間 70 のまま。71 以上は取得後の処理（Android は 71・91〔所定の場所へ移す〕・100、iOS は 100）で、
  manifest の各ファイルの復号とハッシュの照合はダウンロード中に済んでいる。MissRirica は patch-package で Android も線形に直した（ネイティブ 2.0.5 から。`docs/upstream/capgo-progress-scale.md`）
- 試験用のエミュレータを選ぶときは `adb emu avd name` で AVD 名を確かめる（ほかのプロジェクトの AVD が動いていることがある）

## 参照
- [Plan 0017](../plans/done/0017-self-hosted-live-update.md) の「スパイクの結果（2026-12-04）」と「本実装（2026-12-04）」
- 運用の手順は CLAUDE.repo.md の「ライブアップデート」、Capgo への提案の下書きは docs/upstream/capgo-disk-check.md
- [capacitor-7-xcode27-pitfalls.md](capacitor-7-xcode27-pitfalls.md)（sync と SPM の扱い）
