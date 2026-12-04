---
title: @capgo/capacitor-updater 9 を自前のサーバーで使う（manifest 方式の差分更新・署名・容量）
created: 2026-12-04
last_verified: 2026-12-04
depends_on:
  - file: .claude/addf/plans/0017-self-hosted-live-update.md
status: active
---

# @capgo/capacitor-updater 9 を自前のサーバーで使う

Plan 0017 項目 1 のスパイク（2026-12-04、9.0.1、iPhone 17 シミュレータと Android エミュレータ）で確かめたこと。
スパイクのコードはブランチ `spike/live-update`（`spike/updater-server.mjs`・`spike/sign-bundle.mjs`・`src/shell/spike-updater.js`）にある。
プラグインの仕様は文書より**ネイティブのコード**（`ios/Sources/CapacitorUpdaterPlugin/CapgoUpdater.swift`・`CryptoCipher.swift`・`RSA.swift`）が確か。

## 発見した知見

### 設定（自前運用・手動モード）
- `capacitor.config.json` の `plugins.CapacitorUpdater`: `autoUpdate: "off"`、`statsUrl: ""`、`channelUrl: ""`（既定は Capgo のサーバー）、
  `updateUrl` は自前の API。`httpsOnly` は既定 true で、http の URL はすべて拒否される（localhost で試すときだけ false）
- 9.0 で `directUpdate` は廃止（指定するとエラーログ）。`builtinMinimum`・`resetWhenUpdate` は既定 true
- `npm i` は `^9.0.1` で保存されるので、本実装では版を固定する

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

## 注意点・落とし穴
- `next()` の切り替えは裏に回ったときなので、戻ってきた利用者は Misskey の画面の位置を失う。起動直後に `set()` で切り替える形と比べて設計する
- サーバーの応答の manifest が大きく、プラグインはそれを JS ブリッジ経由で受け渡す。ファイル数が増えるほど重い
- アプリを入れ直す前に取った版が「next」のまま残り、delete() が拒否し続けたことが 1 回あった（原因未解明。片付けの処理で拾えるか確かめる）
- 試験用のエミュレータを選ぶときは `adb emu avd name` で AVD 名を確かめる（ほかのプロジェクトの AVD が動いていることがある）

## 参照
- [Plan 0017](../plans/0017-self-hosted-live-update.md) の「スパイクの結果（2026-12-04）」
- [capacitor-7-xcode27-pitfalls.md](capacitor-7-xcode27-pitfalls.md)（sync と SPM の扱い）
