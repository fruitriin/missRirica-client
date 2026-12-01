---
title: fastlane による TestFlight 配布（SPM 構成 Capacitor アプリ）
created: 2026-12-01
last_verified: 2026-12-01
depends_on:
  - file: ios/App/fastlane/Fastfile
  - file: ios/App/Gemfile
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

### 設計根拠として採用（初回の実アップロードまで未検証）

- **increment_build_number（agvtool）は `VERSIONING_SYSTEM = apple-generic` が
  pbxproj に無いと動かない**。代替は `build_app` の
  `xcargs: "CURRENT_PROJECT_VERSION=#{n}"` 上書き。pbxproj を毎回書き換えない利点もある。
  番号は `latest_testflight_build_number + 1`（version 無指定 = 全 train 横断の単調増加）
- **ASC API キーによる自動署名は archive と export の両段階に認証が要る**。
  `xcargs` は archive にしか効かないので、`export_xcargs` にも
  `-allowProvisioningUpdates -authenticationKeyPath/-KeyID/-KeyIssuerID` を渡す。
  Mac の Xcode にアカウントがログイン済みだと export_xcargs 無しでも通ってしまい、
  「API キーだけで通る」の検証漏れに気づきにくい（コードレビュー H2）
- **aps-environment は entitlements を development のままにする**。
  app-store 向けエクスポート時に Xcode が production へ書き換える。
  レーンに ipa の実エンタイトルメント検証（上記 codesign）を入れて、
  書き換わらなかった場合はアップロード前に止める
- **既存ストアアプリのアップデートは MARKETING_VERSION を公開済み版より大きくする**。
  公開済みの版（missRirica は 1.5.x）の train は新規ビルドの受け付けが閉じるため、
  2.0 リブートでは 2.0.0 に引き上げてからアップロードする

## プロジェクトへの適用

- 実行経路は CLAUDE.repo.md「TestFlight 配布（fastlane — Plan 0007）」節が正。
  `npm run build` → `cd ios/App && bundle exec fastlane ios beta`
- 機密（`.env`・`.p8`）は .gitignore と .claudeignore の両方で `.env*` + `!.env.example` の
  組で除外する（`.env.local` などの派生漏れを防ぐ — コードレビュー L3）

## 注意点・制約

- 初回の実アップロードで「未検証」側の知見を検証したら、このファイルの区分を更新すること
- 旧 1.x の TestFlight ビルド番号が大きい値だと採番がそこから跳ぶが、実害はない

## 参照

- ios/App/fastlane/Fastfile（実装の正）
- [capacitor-7-xcode27-pitfalls.md](capacitor-7-xcode27-pitfalls.md) — `npm run sync` が必要な理由
  （CapApp-SPM の tools version）と iOS ビルドの前提
- .claude/addf/plans/0007-fastlane-testflight.md
