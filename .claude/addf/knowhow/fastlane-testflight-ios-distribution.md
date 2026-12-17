---
title: fastlane による TestFlight 配布（SPM 構成 Capacitor アプリ）
created: 2026-12-01
last_verified: 2026-12-01
depends_on:
  - file: ios/App/fastlane/Fastfile
  - file: ios/App/Gemfile
  - file: .claude/skills/asc/SKILL.md
status: active
---

# fastlane による TestFlight 配布（SPM 構成 Capacitor アプリ）

Plan 0007 のレーン構築で得た知見。fastlane 2.242.0 / Ruby 4.0.6 / Xcode 27 世代が前提で、
fastlane や Xcode のメジャーアップデートで無効になりうる（ツール依存の知見）。

## 発見した知見

### ローカルで検証済み

- **Capacitor の iOS プロジェクトはディスク上に .xcscheme を持たないことがある**。
  `xcodebuild -list` には Xcode の自動生成でスキームが見えるが、gym（build_app）は
  xcodeproj gem でディスク上のスキームを探すため解決できない。
  `App.xcodeproj/xcshareddata/xcschemes/App.xcscheme` を作って共有スキームにする
  （BlueprintIdentifier は pbxproj の PBXNativeTarget の ID と一致させる。ArchiveAction は Release）
- **gym 2.242 の export_method は旧名称のみ**（`app-store, validation, ad-hoc, …`）。
  Xcode 15.3+ の新名称 `app-store-connect` を渡すと gym のオプション検証で弾かれる。
  旧名称 `app-store` を渡せば Xcode 側が読み替える（非推奨警告は出るが動く）。
  根拠: vendor/bundle 内 `gym/lib/gym/options.rb` の valid values
- **ipa のエンタイトルメント検証は `codesign -d --entitlements - --xml <App.app>`**。
  旧来の `--entitlements :-` は macOS 26（Darwin 27）で非推奨警告が出る（まだ動く）
- **fastlane 2.242.0 は Ruby 4.0.6（mise）+ bundler で動く**。
  `bundle config set --local path vendor/bundle` でリポジトリ内に閉じられる。
  ただし `.bundle/config` を gitignore している場合、この設定は新規クローンで再現しない —
  初回手順のコマンドに `bundle config set` を含めること（doc レビューで検出）

### 初回アップロード（2026-12-01、ビルド 2.0.0 (1) 成功）で実証済み

- **gym は `xcargs` を exportArchive にもそのまま引き渡す**。`export_xcargs` に同じ
  認証引数を入れると二重になり `xcodebuild: error: option '-authenticationKeyPath' may
  only be provided once` で export が落ちる。認証は xcargs 側にだけ書く
- **クラウド署名（cloud-managed distribution certificate）は API キー側の権限が要る**。
  アクセス権の無いキーだと exportArchive が
  `Cloud signing permission error` + `No profiles for '<bundle id>' were found` で失敗する。
  **キーは作成後に権限を追加できない**（ASC の仕様）ため、既存キーで通すには
  sigh 方式に切り替える: キーチェーンの Apple Distribution 証明書を前提に
  `get_provisioning_profile`（App Manager ロールのキーで作成可）→ `build_app` の
  `export_options: { signingCertificate:, provisioningProfiles: {} }` で手動マッピング
  （provisioningProfiles 指定で gym が signingStyle=manual を設定する）。
  archive 段階は Automatic + xcargs の API キー認証のままでよい
- **ビルド番号は `build_app` の `xcargs: "CURRENT_PROJECT_VERSION=#{n}"` 上書きで注入**。
  increment_build_number（agvtool）は `VERSIONING_SYSTEM = apple-generic` が pbxproj に
  無いと動かない（本プロジェクトは未設定）。xcargs 方式は pbxproj も汚さない。
  番号は `latest_testflight_build_number + 1`（version 無指定）。なお旧 1.x 時代の
  アップロードがあっても 0 が返った（期限切れビルドは数えられない模様）
- **aps-environment は entitlements を development のままにする**。
  app-store 向けエクスポート時に Xcode が production へ書き換える（ipa の実
  エンタイトルメントで production を確認済み）。レーン内検証で切替失敗は
  アップロード前に止まる
- **既存ストアアプリのアップデートは MARKETING_VERSION を公開済み版より大きくする**。
  missRirica は公開済み 1.5.x に対して 2.0.0 で受理された

### 未検証

- `latest_testflight_build_number` が「処理中」のビルドを数えるか（数えない場合、
  処理完了前の連続実行で番号が衝突しうる）。2回目実行（ビルド 1 → 2 の自動採番成功、
  2026-12-01）は初回ビルドの処理完了後だったため、この点は未確認のまま

### wasurenainder で実測された App Store Connect まわりの罠（2026-12-03 移植。MissRirica では未検証）

同じオーナーの wasurenainder（fastlane + match 構成）で踏んだもののうち、MissRirica のレーンにも
当てはまりうるもの。確かめ方は `.claude/skills/asc/SKILL.md`。

- **「Successfully distributed build to Internal testers」はグループへの紐付けを保証しない**。
  `upload_to_testflight` の処理完了の表示でしかなく、wasurenainder では `groups:` 未指定のとき
  新ビルドがどの Beta Group にも入らず、TestFlight アプリに出なかった（2 回）。
  `groups: ["<内部グループ名>"]` を明示したら紐付いた。MissRirica の Fastfile も `groups:` を
  指定していない（2026-12-03 時点。これまで実機に届いているのは、内部グループの自動配布の設定が
  効いているためとみられる）。新ビルドが出ないときは `asc testflight groups list --build-id <ID>` で確かめる
- **内部グループが 1 つも無いと、アップロードは成功してもどこにも配信されない**。
  `asc testflight groups list --app <APP_ID> --internal` が空なら作る
- **「A required agreement is missing or has expired」**: Apple の契約が未同意・期限切れのとき
  App Store Connect API が返し、レーンは最初の `latest_testflight_build_number` で落ちる。
  同意はアカウントの持ち主だけができる。同意後も反映はエンドポイントごとにずれ、
  `asc builds list` が通ってから fastlane が通るまで約 10 分かかった（5 分おきに再試行すれば通る）。
  失敗理由はログの末尾ではなく全体を grep する（末尾は fastlane のリリースノートで押し出される）
- **環境変数 `APP_STORE_CONNECT_API_KEY_PATH` は fastlane が `api_key_path` として自動で拾う**。
  `app_store_connect_api_key` の結果を `api_key:` で渡す設計と併用すると
  「Unresolved conflict between options: 'api_key_path' and 'api_key'」で落ちる。
  MissRirica が `ASC_KEY_ID` / `ASC_ISSUER_ID` / `ASC_KEY_PATH` という独自名にしているのはこの衝突を避ける意味でも正しい。
  fastlane 標準名に寄せないこと
- **fastlane の `sh(...)` は `/bin/sh -c` で動く**ので、プロセス置換 `<(...)` などの bash 拡張は
  レーンを実際に流したときに初めて落ちる（`.claude/addf/knowhow/macos-shell-pitfalls.md`）

## プロジェクトへの適用

- 実行経路は CLAUDE.repo.md「TestFlight 配布（fastlane — Plan 0007）」節が正。
  `npm run build` → `cd ios/App && bundle exec fastlane ios beta`
- 機密（`.env`・`.p8`）は .gitignore と .claudeignore の両方で `.env*` + `!.env.example` の
  組で除外する（`.env.local` などの派生漏れを防ぐ — コードレビュー L3）

## 注意点・制約

- sigh 方式の前提はキーチェーンの Apple Distribution 証明書。別マシンで実行する場合は
  証明書+秘密鍵の移行か、クラウド署名アクセス付きキーの新規発行が必要になる
- sigh のプロファイルは1年で失効するが、get_provisioning_profile が実行時に再生成する

## 参照

- ios/App/fastlane/Fastfile（実装の正）
- [capacitor-7-xcode27-pitfalls.md](capacitor-7-xcode27-pitfalls.md) — `npm run sync` が必要な理由
  （CapApp-SPM の tools version）と iOS ビルドの前提
- .claude/addf/plans/done/0007-fastlane-testflight.md
- `.claude/skills/asc/SKILL.md` — App Store Connect の状態を asc で確かめる
- 出典（移植した節）: wasurenainder の `.claude/addf/knowhow/testflight-first-upload-checklist.md`
