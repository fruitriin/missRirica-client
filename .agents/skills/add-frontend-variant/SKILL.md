---
name: add-frontend-variant
description: >-
  同梱・OTA 配信用の Misskey frontend variant（upstream タグ / fork）を 1 本追加または再構築する手順。
  新しい fork やバージョンを MissRirica に対応させたいとき、「variant を足して」「○○ fork に対応して」
  「variant を最新に作り直して」と言われたときに使う。統合（cherry-pick）→ ビルド → 判定テーブル →
  push → シミュレータ/Web 検証までを、既知の pnpm / git / flavor 固有の罠の回避込みで実施する。
---

# frontend variant の追加・再構築（Antigravity 版）

原本: `.claude/skills/add-frontend-variant/SKILL.md`（`script/flavors.json`・`--sourcemaps` オプトイン化と Antigravity 運用向けに最新化・特化）。

1 本あたり、コンフリクトが素直なら 10〜20 分。

## Antigravity 実行時の前提と安全ルール

- `git -C misskey ...`、`fish`、`node`、`pnpm` は標準サンドボックスでブロックされることがある。
  ブロックされた場合は同じ `toolSummary` で `BypassSandbox: true` に切り替える。
- 長時間かかるビルド（`build-flavor-only.sh` / `build-all-flavors.sh`）は `WaitMsBeforeAsync: 500` と
  `NotificationTimeoutSeconds`（例: 300〜600）を設定してバックグラウンド実行し、完了通知を待つ（ポーリングしない）。
- 作業中に `misskey/`・`frontends/` を長く触るときや OTA を配るときは `node script/variant-watch/run.mjs lock acquire --owner <名前>` で鍵を取り、終わったら `lock release` する（定時の variant-watch と競合させないため）。
- 本番 OTA 配信（`ota-publish.mjs --remote --promote`）は、`CLAUDE.repo.md`「ライブアップデート」の了承不要の範囲（variant-watch の定時実行・片付けで作ったフォーク・バージョンだけの OTA 等）であれば確認を待たずに進めてよい。シェルの更新（`n` が上がる）が混ざる配信や意図的なダウングレード／削除は事前にオーナーの了承を得る（beta 配信 `--promote` なしは随時可）。
  fork への `git -C misskey push -f` は随時してよい。押したあとは、ブランチと前後のコミットを報告に書く。

## 手順

### 1. リモート追加と形式確認（`misskey/` submodule 内）

`cd misskey && git ...` ではなく **`git -C misskey ...`** を使う（prefix-matchable で安全）。

```bash
git -C misskey remote add <name> <repo-url>
git -C misskey fetch <name> --no-tags
git -C misskey remote show <name> | grep "HEAD branch"
git -C misskey show <base-ref>:package.json | grep -E '"version"|"packageManager"'
```

- **version のサフィックスで自動判定できるか**をここで決める（例: `-tempura`、`-vrtl`、`-io`/`-mhq`、`MISTEMS`）。
  素の upstream 形式だと `/api/meta` から判別不能（同梱はできても手動上書き UI 頼みになる）。
- `packageManager` の pnpm 版も控える（10 系はあとで罠がある）。
- `.tool-versions` が古い Node を指していないかも確認する（`pie` のように `flavors.json` の `nodeVersion` 指定が要る例あり）。

### 2. 統合

```bash
fish script/ririca-統合.sh --base <base-ref> --flavor <flavor>
```

- 既知コンフリクト（`store-compliance` の visitor 2〜4 ファイル、`token-signin` の `MkVisitorDashboard`）は
  `script/resolve-flavor.py` が自動解決する。
- **未知のコンフリクトが出たら手動解決**。意図は常に同じ:
  - `url` を `@@/js/config.js` の import に足す
  - `const isStandaloneServing = url !== window.location.origin && '__ririca' in window;` を定義
  - signup / explore / donation 系の要素に `v-if="!isStandaloneServing"` を足す。
    **fork が独自の `v-if` を既に持つ場合は `!isStandaloneServing && 既存条件` に合成する**（tempura の `entranceShow*` が例）
  - signin 系は関数冒頭に `if (openRiricaLauncher()) return;` + import 追加
- 解決後は `git -C misskey add <paths>` → コミット → `git -C misskey cherry-pick --quit`。
  **`git add -A` は絶対に使わない**（untracked の `fluent-emojis/` を gitlink として拾った前科あり。
  恒久対策は `.git/modules/misskey/info/exclude` に `/fluent-emojis` を書く — `misskey/.git` はファイルなので注意）。
- コンフリクトマーカー残存チェック:
  ```bash
  git -C misskey grep -l '<<<<<<<' ririca-main-<flavor> -- packages || true
  ```

### 3. ビルド

```bash
fish script/build-flavor-only.sh <flavor>
```

失敗したら `/tmp` のログを読み、以下の既知の罠に当てる:

| 症状 | 原因と対処 |
|---|---|
| `ERR_PNPM_CONFIG_CONFLICT_BUILT_DEPENDENCIES` | pnpm 10 系が `package.json` の `pnpm.ignoredBuiltDependencies` と workspace の `onlyBuiltDependencies` の併存を拒否。**ブランチ上で `package.json` から `ignoredBuiltDependencies` を削除**し（ついでに workspace の `- re2` も外すと gyp ビルド失敗も回避）、fixup コミット |
| `tsgo` / `tsx` の `spawn ENOENT` | install が完走しておらず `.bin` が未生成。上の衝突や下の `NO_TTY` を先に解消して **install を完走させる** |
| `ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY` | pnpm 版切替で modules 再作成の確認が出ている。`pnpm install --force`（`re2` 対策とセット） |
| `Could not load ../../fluent-emojis/dist/*.png` | 旧タグ（〜2026.3）は `fluent-emojis` サブモジュールが必要: `git -C misskey submodule update --init fluent-emojis` |
| `Identifier 'openRiricaLauncher' has already been declared` | resolver と cherry-pick で import が二重。片方を削って fixup |
| `ERR_PNPM_TARBALL_READ_LOCAL_TARBALL`（`vendor/*.tgz`） | fork が git 管理外の tgz を要求（`mewl` の emoji-assets）。`script/stub-vendor-emoji-assets.mjs` が本家素材で代用し lock の integrity を合わせる（`pnpm-compat-fixups.sh` から自動実行） |
| `Cannot find module …/packages/<pkg>/node_modules/typescript/bin/tsc` | pnpm の版が違う flavor の直後で `.bin/tsc` が残留（`mewl` 等）。`rm -rf misskey/node_modules misskey/packages/*/node_modules` してやり直す |
| `locales/index.d.ts` の `Cannot redeclare` / `Duplicate identifier` | fork がコミットした `index.d.ts` が二重連結（`signalsky`）。`node -e "import('./locales/generateDTS.js').then(m=>m.default())"` で再生成して統合ブランチにコミット |
| 起動すると `LOCALE_FETCH` / `/assets/locales/…json` が 404 | 翻訳をサーバーから取る形（`square`・2025.11 以前）。`legacy-frontend-loader.mjs` が `/vite/<言語>/locale.json` へ差し替える |
| Node の `engines` エラー（`pie` 等） | `.tool-versions` が古い Node を指している。`script/flavors.json` に `"nodeVersion": "26.13.1"` を指定 |

- `.npmrc` の `verify-deps-before-run=false` / `strict-dep-builds=false` はスクリプトが面倒を見る。
- pnpm 11 系なら `--dangerously-allow-all-builds` が使えるが、**10 系では設定衝突で死ぬ**ので使わない。

### 4. シェル側の配線（データと設定のみ）

- **シェルのコードは変えない**（variant の追加はデータと素材だけで済ませ、OTA で配れる形を維持する）。
- `script/variant-rules.json` の `rules` に `{ "match": "<version に当てる正規表現>", "variant": "<flavor>" }` を 1 行足す
  （上から順に評価。判別不能な fork は足さず `note` に明記。起動 quirks が必要なら `quirks` に印を足す）。
- `test/shell/variant-select.test.mjs` の代表例に 1 行足して `npm test` と `npm run lint` を通す。
- **`script/flavors.json`** の `flavors` 配列に `{ "flavor": "<flavor>", "base": "<base-ref>" }`（必要に応じ `nodeVersion` / `notes`）を追記する。
  - `build-all-flavors.sh` と `build-checked-out-flavor.fish` は `script/flavors.json` を正として読む。
- `npm run build:shell`（ソースマップも必要なら `npm run build:shell -- --sourcemaps`）を実行し、
  variant 一覧に出ることと `www/` サイズを確認する。

### 5. 検証（Web + 実機/シミュレータ）

1. **Web 検証（`webview-dev-mode` の dev サーバ）**:
   `node script/dev-server.mjs 4780` を立て、`http://localhost:4780/?launcher` でその系統のインスタンスに
   visitor 接続 → コンソールの `Misskey v…` やリクエストパスが期待 variant（`/vite/<flavor>/…`）であることを確認する。
2. **シミュレータ / エミュレータ検証（`mobile-sim-verify` スキル）**:
   OTA 配信前に、iOS シミュレータまたは Android エミュレータで新 variant（および代表 variant の無退行）が
   描画・操作できることを確認し、結果を報告に含める。

### 6. push と記録

```bash
git -C misskey push -f origin ririca-main-<flavor> <base-ref>:refs/heads/base-<flavor>
```

- `base-*` は GitHub の compare リンク用スナップショット
  （`https://github.com/fruitriin/misskey4ririca/compare/base-<flavor>...ririca-main-<flavor>`）。
- 日誌（`.claude/addf/journal/`、Progress.md の運用ルール 3.5）に日記を書き、`missRirica-client` 側の変更をコミットする（variant 一覧の正は `script/flavors.json` と `script/variant-rules.json`）。
- 利用者への配布は `node script/ota-publish.mjs`（`.claude/skills/live-update/SKILL.md` の了承ルールに従う）。

## 既存の variant を最新に作り直す（全部まとめて）

1. `git -C misskey fetch --all --tags --prune` で全リモートを最新にする（`build-all-flavors.sh` は fetch しない）。
2. いまの成果物を退避する: `frontends/<flavor>/` を `frontends.bak/` へ移す（`emoji-assets` は残す。`frontends/<flavor>` があるとスキップされる）。
3. `fish script/build-all-flavors.sh` をバックグラウンド実行（全本で 1〜2 時間）。
4. 失敗した variant はまず `frontends.bak/` から戻して配布を止めない。その後 1 つずつ統合 → 再ビルドする。
5. **統合後の個別手直し（重要 — `script/flavors.json` の `notes` を必ず読む）**:
   以下の flavor は統合スクリプト自体が手直しコミットを作らないため、作り直し後に旧 `ririca-main-<flavor>` から cherry-pick し直す:
   - `io` / `nijimiss`: メール登録必須バナー抑止コミット（`a4690fd0c1` 等）
   - `hanami`: 独自 LP・登録ポップアップ抑止コミット（版は `script/flavors.json` の `versionFromCommitCount` で統合スクリプトが付け直す。版を固定の値に書き換えるコミットは積み直さない）
   - `juice`: 起動ログ（`#tty`）除去コミット（また `GeneralUser-GS.sf2` が `www/vite/juice/client-assets/` に含まれることを `build:shell` 後に確認）
   - `signalsky`: `locales/index.d.ts` 再生成コミット

### 統合が止まったとき

- **まず `misskey/` を片付けてから再実行する**:
  `git -C misskey restore .npmrc package.json pnpm-workspace.yaml`
- 一括実行中の失敗は片付け後の再実行（`rerere` + `resolve-flavor.py`）だけで通ることがある。手で解く前に一度やり直す。
- 手で解くときは旧統合ブランチ（`origin/ririca-main-<flavor>`）を見本にして解き、`git rerere` に記録させる（`.git/modules/misskey/rr-cache` は消さない）。

## 注意

- flavor 名に `scripts` という文字列を含めないこと。
- 同梱言語の間引き・`/vite/` ベース書き換え・locale-inlined な `scripts/` 除外は `build:shell` が自動で行う。
