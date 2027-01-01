---
name: asc
description: >-
  App Store Connect CLI（asc）で MissRirica の App Store Connect を読む・整える。
  TestFlight ビルドの処理状況とテスターグループへの紐付け確認、TestFlight のクラッシュとフィードバック取得、
  App Store 審査に出す前の準備状況確認（validate / review doctor / status）、バージョン・メタデータ・スクリーンショットの準備に使う。
  「TestFlight に出たか確かめて」「審査に出せる状態か見て」「クラッシュを見て」などで使う。
  書き込みと審査への提出は必ずオーナーの了承・指示があるときだけ行う。
---

# asc（App Store Connect CLI — Antigravity 版）

原本: `.claude/skills/asc/SKILL.md`（Antigravity のサンドボックス・承認方針向けに特化）。

[asc](https://asccli.sh/)（`/opt/homebrew/bin/asc`）で App Store Connect の状態を読み、提出の準備をする。
fastlane（`ios/App/fastlane`）はビルドとアップロードの正で、asc はその前後の確認とストア掲載・審査まわりを受け持つ。

## Antigravity 実行時の前提

- `asc` は macOS Keychain の読み取りと App Store Connect API へのネットワーク通信を行うため、
  標準サンドボックスでブロックされたら同じ `toolSummary` で `BypassSandbox: true` を付けて再実行する。
- コマンドの自動承認（prefix matching）が効きやすいよう、`$()` やシェル変数展開・ラッパー経由を避け、
  `asc status --app 1659214999 --output table` のようにリテラル引数で直接実行する。
- zsh の展開罠: 空白入り変数をそのまま渡すと単語分割されないため、必ず個別のリテラル引数または配列（`"$@"`）で渡す
  （`.claude/addf/knowhow/macos-shell-pitfalls.md`）。

## MissRirica の値

| 項目 | 値 |
|---|---|
| app ID | `1659214999`（`--app` には bundle id も渡せる） |
| bundle id | `space.riinswork.missririca`（本体） |
| 拡張 | `space.riinswork.missririca.share`（共有シート）/ `space.riinswork.missririca.nse`（通知サービス） |
| App Group | `group.space.riinswork.missririca` |
| Team ID | `4Z474DZ677` |
| 版の確認先 | `package.json` の `version` / Xcode `MARKETING_VERSION`（ビルド番号は fastlane が自動採番） |

## 認証

- macOS Keychain の**既定のプロフィール**に、`fastlane/.env` と同じ App Store Connect API キー（App Manager ロール）が登録済み。
  `--profile` なしで既定が使われる。
- 確認: `asc auth status` / `asc auth status --validate` / `asc auth doctor`
- キーの値や `.p8` の中身はチャット・ファイル・ログに出力しない。
- **`asc web ...` は Apple ID の Web セッション（2 要素認証）を使う別系統**。
  `asc web auth login` はオーナー本人の操作のため、**エージェントは実行しない**。
  `asc web auth status` でセッションの有無だけ確認し、無ければオーナーに依頼する。

## 書き込みの扱い（必ず守る — `GEMINI.md` 準拠）

- 読むだけのコマンド（`list` / `view` / `info` / `status` / `validate` / `doctor` / `--help` / `--dry-run`）は自由に使ってよい。
- **TestFlight の既存内部テスターグループへのビルド紐付け**（`asc builds add-groups`）は、アップロード後の定型作業として確認を待たずに実行してよい（新規テスター追加は不可）。
- **ストア審査の下準備（ステージング）**（`versions create`・文面更新・`attach-build`・`screenshots upload`・`release stage`）は、オーナーからストアリリースの開始指示が出ているあいだは提出直前（`asc validate` blocking 0）まで進めてよい（2027-01-01 オーナー方針）。リリース作業の外で個別に書き換えるときだけ事前にオーナー了承を得る。
- **審査への提出**（`asc review submit` / `asc review submissions-submit` / `asc publish appstore --submit`）、**取り下げ**（`asc review submissions-cancel`）、**公開**（`asc versions release`）は、オーナーがその場で明示的に指示したときだけ行う。
- 別のエージェント（Claude Code 等）が同じアプリの提出準備をしていることがある。書き込む前に担当の重複を確認する。

## よく使うコマンド

### 全体を一度に見る

```bash
asc status --app 1659214999 --output table
asc status --app 1659214999 --include builds,testflight
asc status --app 1659214999 --until processed --timeout 30m
```

### TestFlight ビルド

```bash
asc builds list --app 1659214999 --output table
asc builds info --app 1659214999 --latest
asc builds wait --app 1659214999 --latest
```

**アップロード後はテスターグループへの紐付けを必ず確認する**（fastlane の「Successfully distributed」は
グループ紐付けを保証しない）:

```bash
asc testflight groups list --app 1659214999 --internal --output table
asc testflight groups list --build-id <BUILD_ID>
# 紐付いていなければ既存の内部グループへ紐付ける（定型作業。確認不要）:
asc builds add-groups --app 1659214999 --latest --group "<グループ名か ID>"
```

### クラッシュとフィードバック（実機の不具合調査）

```bash
asc testflight crashes list --app 1659214999 --sort -createdDate --limit 10
asc testflight crashes log --submission-id <SUBMISSION_ID>
asc testflight feedback list --app 1659214999
```

JS 側のエラーは Sentry（`.claude/skills/sentry-check/SKILL.md`）、ネイティブのクラッシュはこちらと Xcode Organizer で見る。

### App Store 審査の準備

以下の `<VER>` は対象バージョン（`package.json` の `version` 等、例: `2.0.4`）に置き換える。

```bash
asc versions list --app 1659214999 --platform IOS --output table
asc validate --app 1659214999 --version <VER>
asc validate --app 1659214999 --version <VER> --ipa <ipa のパス>
asc review doctor --app 1659214999 --version <VER>
asc review status --app 1659214999
```

- iPad 対応のため、iPhone（6.9 インチ）に加えて iPad 13 インチのスクリーンショットが必要（素材は `store/screenshots/`）。
- 暗号化申告: `Info.plist` の `ITSAppUsesNonExemptEncryption = NO` 済み。
- 審査用アカウント（`misskey.systems` の `tester_ririca`）のパスワードはコマンドに直接書かない（オーナー入力または `@env:NAME`）。

書き込み側（リリース開始指示の下では提出直前まで進めてよい）:

```bash
asc versions create --app 1659214999 --version <VER> --platform IOS
asc versions attach-build --app 1659214999 --version <VER> --build-number <番号>
asc metadata pull --app 1659214999 --version <VER> --dir <dir>
asc metadata plan / approve / apply ...
asc screenshots upload --app 1659214999 --version <VER> --path <dir> --device-type <型>
asc age-rating view --app 1659214999
asc release stage --app 1659214999 --version <VER> --build-id <ID> --metadata-dir <dir> --dry-run
```

## 調べ方と注意点

- `asc` は更新が速くサブコマンドの形が変わる。**使う前に `asc <コマンド> --help` で確認する**。
- `asc search "attach build to version" --output json` / `asc docs show workflows` / `asc docs show api-notes`。
- API キー / APNs キーの発行は Developer Portal のみ。App Group 登録は `asc web app-groups` または Developer Portal。
- 「A required agreement is missing or has expired」が出たらオーナーによる Apple 契約同意が必要（反映まで最大約 10 分ずれることがある）。

## 参照（単一ソース）

- `.claude/addf/knowhow/fastlane-testflight-ios-distribution.md`
- `.claude/addf/knowhow/macos-shell-pitfalls.md`
- `CLAUDE.repo.md`「TestFlight 配布（fastlane）」
