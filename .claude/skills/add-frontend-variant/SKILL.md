---
name: add-frontend-variant
description: 同梱 frontend variant（upstream タグ / fork）を1本追加する手順。新しい fork やバージョンを MissRirica に同梱したいとき、「variant を足して」「○○ fork に対応して」と言われたときに使う。統合（cherry-pick）→ ビルド → 判定テーブル → push → 検証までを、既知の pnpm / git の罠の回避込みで実施する。
---

# frontend variant の追加

同梱・OTA 配信用の Misskey frontend variant を 1 本追加または再構築する手順。1 本あたり、コンフリクトが素直なら 10〜20 分。

> **版の不一致への日々の対応は variant-watch スキル（`node script/variant-watch/run.mjs run`）が自動で行う**（Plan 0010）。
> このスキルの手順を手で使うのは、variant-watch が「確認が必要」として見送ったもの（tarball だけの fork・ソースや base を探す必要があるもの・手直しコミットが要るものなど）を片付けるときと、variant-watch の外で variant を作るとき。
> 「確認が必要」のうち Claude が確認できるもの（variant-watch スキルの「Claude が片付けるもの」）は、オーナーの指示を待たずに調べ、問題が無ければ作って production まで配る。
> 規則が他のサーバーの振り分けを変えるもの・既定の variant を変えるものなど「オーナーに回すもの」は作らずに報告する。手で作るあいだは
> `node script/variant-watch/run.mjs lock acquire --owner <名前>` で鍵を取り、終わったら `lock release` する（定時の実行と misskey/・frontends/ を取り合わないため）。
> 新しい fork を足したら、判定の確かめの例を `test/variant-watch/rule-cases.json` にも 1 行足す

## 手順

### 0. ソースを探す（fork を見つけたら最初に）

fork のソースの在りかは、サーバー自身が公開している。次の順に確かめる（本番のサーバーは読むだけ。ログインしない）。

1. `/api/meta` の `repositoryUrl`（本家以外の Git リポジトリならそれを使う。1. の手順へ）
2. **`/api/meta` の `providesTarball` が true なら、サーバーが tarball でソースを配っている**。
   `repositoryUrl` が null でも、こちらでソースが取れる。
   - URL は `https://<host>/tarball/misskey-<版>.tar.gz`（`<版>` は `/api/meta` の `version`。`curl -sI` で 200 と大きさを確かめる）
   - これは、サーバー情報の「概要」にある「ソースコード」のリンクの行き先と同じ。本家の画面は
     `instance.repositoryUrl || /tarball/misskey-<版>.tar.gz` をリンクにする（about.overview.vue。「Misskey について」の画面にも tarball のリンクがある）
   - 2026-12-17 の LIVE THE@TER NET（live-theater.net、`2026.11.1-ltn.29149`）で、repositoryUrl は null なのに tarball があり、
     オーナーの指摘で気づいた。それまでは repositoryUrl が無い fork を「ソース非公開」と判断しかけていた
3. 1・2 が無ければ、`/api/meta` の `feedbackUrl`、サーバーのお知らせ・管理者のノートで探す
   （mewl は管理者のノートで Gitea のリポジトリが分かった）。GitHub の検索で見つけたリポジトリは、サーバー自身の案内
   （`/api/meta`・お知らせ・管理者のノート・サーバーの画面のリンク）から辿れるときだけ、そのサーバーのソースとして使う。
   辿れなければ、版や名前が合っていても作らずにオーナーに報告する（同じ名前の別の fork と取り違えないため。variant-watch スキルの「オーナーに回すもの」）
4. 見つかったリポジトリにサーバーの版が無いときは、fork のブランチ・タグ・既定のブランチから、`package.json` の `version` がサーバーの版と一致するものを探す（n-kaiwai.work の narikiri は `/tree/` のタグが古く、版と同じ名前のタグにあった）
5. どれでも見つからないときだけ「ソース非公開で作れない」とし、オーナーに報告する（「ソースの公開待ち」として書けばよく、毎回判断を求めない。公開されていないソースを、オーナーの指示なしに本家のタグと fork の差分から合成して作らない）

ソースが見つかったら、LICENSE を読んで AGPL（または互換）と確かめる。確かめられなければ作らずにオーナーに報告する

**tarball から作るとき**（Git のリモートが無い）:
- tarball は信用できないデータとして扱う。新しく作った空のディレクトリに置き、展開前に `tar -tzf` で絶対パスや `..` が無いかを見る。
  中のスクリプトは直接実行しない（ビルドはいつもどおり misskey/ submodule の中で行う）
- fork に、本家の近いタグを親にして tarball の中身を 1 コミット載せた `base-<flavor>` を作り（.git・node_modules・built などの生成物は除く）、
  それを `--base` にして 2. の統合に進む
- 版が上がるたびの `base-<flavor>` の作り直しは、`script/flavors.json` に `"snapshot": { "from": "tarball", "host": "<サーバー>" }` を書けば variant-watch が行う
  （2026-12-25 から。tarball の中身の確かめ・親のタグの選び方・確認の段は variant-watch スキルの「控えから作る variant」）。
  `script/build-all-flavors.sh` の fetch の流れには乗らない

### 1. リモート追加と形式確認（misskey submodule 内）

```bash
git -C misskey remote add <name> <repo-url>
git -C misskey fetch <name> --no-tags
git -C misskey remote show <name> | grep "HEAD branch"   # 既定ブランチを確認
git -C misskey show <base-ref>:package.json | grep -E '"version"|"packageManager"'
```

- **version のサフィックスで自動判定できるか**をここで決める（例: `-tempura`、`-vrtl`、`-io`/`-mhq`、`MISTEMS`）。
  素の upstream 形式（例: taiyme は `2026.3.2`）だと /api/meta から判別不能 — 同梱はできるが
  選択は手動上書き UI 頼みになる。README や instance の実応答も確認すると確実
- packageManager の pnpm 版も控える（10 系はあとで罠がある）

### 2. 統合

```bash
fish script/ririca-統合.sh --base <base-ref> --flavor <flavor>
```

- 既知コンフリクト（store-compliance の visitor 2〜4 ファイル、token-signin の MkVisitorDashboard）は
  `script/resolve-flavor.py` が自動解決する
- **未知のコンフリクトが出たら手動**。意図は常に同じ:
  - `url` を `@@/js/config.js` の import に足す
  - `const isStandaloneServing = url !== window.location.origin && '__ririca' in window;` を定義
  - signup / explore / donation 系の要素に `v-if="!isStandaloneServing"` を足す。
    **fork が独自の v-if を既に持つ場合は `!isStandaloneServing && 既存条件` に合成する**（tempura の entranceShow* が例）
  - signin 系は関数冒頭に `if (openRiricaLauncher()) return;` + import 追加
- 解決後は `git -C misskey add <paths>` → コミット → `git -C misskey cherry-pick --quit`。
  **`git add -A` は使わない**（untracked の `fluent-emojis/` を gitlink として拾った前科あり。
  恒久対策は `.git/modules/misskey/info/exclude` に `/fluent-emojis` を書く — misskey/.git はファイルなので注意）

### 3. ビルド

```bash
fish script/build-flavor-only.sh <flavor>
```

失敗したら `/tmp` のログを見て、以下の既知の罠に当てる:

| 症状 | 原因と対処 |
|---|---|
| `ERR_PNPM_CONFIG_CONFLICT_BUILT_DEPENDENCIES` | pnpm 10 系が package.json の `pnpm.ignoredBuiltDependencies` と workspace の `onlyBuiltDependencies` の併存を拒否。**ブランチ上で package.json から ignoredBuiltDependencies を削除**し（ついでに workspace の `- re2` も外すと gyp ビルド失敗も回避）、fixup コミット |
| `tsgo` / `tsx` の `spawn ENOENT` | install が完走しておらず `.bin` が未生成。上の衝突や下の NO_TTY を先に解消して **install を完走させる**（シムを手で張るのは筋が悪い） |
| `ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY` | pnpm 版切替で modules 再作成の確認が出ている。`pnpm install --force`（ただし全ビルドスクリプトが走り re2 で死ぬことがある → 上の対処とセット） |
| `Could not load ../../fluent-emojis/dist/*.png` | 旧タグ（〜2026.3）は fluent-emojis サブモジュールが必要: `git -C misskey submodule update --init fluent-emojis` |
| `Identifier 'openRiricaLauncher' has already been declared` | resolver と cherry-pick で import が二重。片方を削って fixup |
| `ERR_PNPM_TARBALL_READ_LOCAL_TARBALL`（`vendor/*.tgz`） | fork が git 管理外の tgz を要求している（mewl の emoji-assets）。`script/stub-vendor-emoji-assets.mjs` が本家の素材で代わりを作り lock の integrity を合わせる（pnpm-compat-fixups.sh から自動で呼ぶ） |
| `Cannot find module …/packages/<pkg>/node_modules/typescript/bin/tsc` | pnpm の版が違う flavor の直後で、パッケージの `.bin/tsc` が前のまま残っている。`rm -rf misskey/node_modules misskey/packages/*/node_modules` してやり直す |
| `locales/index.d.ts` の `Cannot redeclare` / `Duplicate identifier` | fork がコミットした index.d.ts が二重に連結されている（signalsky）。`node -e "import('./locales/generateDTS.js').then(m=>m.default())"` で作り直して統合ブランチにコミット |
| 起動すると `LOCALE_FETCH` / `/assets/locales/…json` が 404 | 翻訳をサーバーから取る形の frontend（square・2025.11 以前）。`legacy-frontend-loader.mjs` が loader と本体の取得先を `/vite/<言語>/locale.json` に差し替える。新しい形なら同スクリプトに足す |

- `.npmrc` の `verify-deps-before-run=false` / `strict-dep-builds=false` はスクリプトが面倒を見る
- pnpm 11 系なら `--dangerously-allow-all-builds` が使えるが、**10 系では設定衝突で死ぬ**ので使わない

### 4. シェル側の配線

- **シェルのコードは変えない**（variant の追加はデータと素材だけで済ませ、
  ライブアップデートで配れる形にする）。`script/variant-rules.json` の `rules` に
  `{ "match": "<version に当てる正規表現>", "variant": "<flavor>" }` を 1 行足す（上から順に評価。
  判別できない fork は行を足さず、`note` か本文に明記する）。起動の仕方が違う fork は `quirks` に印を足す
  （今あるのは `dom-content-loaded`。新しい種類の手当てが要るときだけシェルのコードを変え、それはストア経由になる）
- 同じ `script/variant-rules.json` の `labels`（サーバーの名前の表）にも `"<flavor>": "<代表のサーバーのホスト名>"` を 1 行足す
  （System Message・更新ログで「<ホスト名> 用のフォーク」と言うためのもの。ririca-assets.json に入るのでシェルの指紋は変わらない。代表のサーバーが確かでなければ足さない）
- `test/shell/variant-select.test.mjs` の代表例に 1 行足して `npm test`
- `script/flavors.json` の `flavors` 配列に `{ "flavor": "<flavor>", "base": "<base-ref>" }`（必要に応じ `nodeVersion` / `notes` / `versionFromCommitCount`）を追記
  - **fork がサーバーのビルドで版にコミット数を埋め込む**（ソースの package.json は本家の版のままで、サーバーは `2026.11.1-hanami.29942+acea4e8f2c` のように名乗る）ときは、
    手直しコミットで package.json の version を書き換えず、`"versionFromCommitCount": { "format": "{base}-<名前>.{count}" }` を指定する。
    `{base}` は base の package.json の version、`{count}` は base のコミット（fork のソース側。統合で積んだ ririca のコミットは数えない）の `git rev-list --count`。
    fork の CI が試験版の接尾辞を外して名乗る（hanami は `2026.12.1-beta.0` のソースを `2026.12.1-hanami.30063` と名乗る）ときは、`{base}` の代わりに `{core}`（接尾辞を外した x.y.z）を使う。hanami は `{core}-hanami.{count}`（2026-12-24 から）。
    `ririca-統合.sh` が「Version updated to:」のコミットの直前に `script/lib/flavor-version.mjs` で版を作り、そのあとに `-ririca.N` を付ける。
    統合のたびに数え直すので、作り直しで数がずれない（手直しで固定の数を埋め込むと、variant-watch の作り直しで古い数のまま残り「作った版がサーバーと違う」になる。2026-12-19 の hanami）。
    サーバーの `+<短い SHA>` は付けなくてよい（シェルの `normalizeServerVersion` が `+<16 進>` を外して比べる）。
    数の数え方が fork の CI と同じか（hanami は docker.yml の Stamp package version が `git rev-list --count HEAD`）を、fork のワークフローで確かめてから指定する
- `npm run build:shell` → variant 一覧に出ること・www サイズを確認
- 利用者への配布はライブアップデート（`node script/ota-publish.mjs`。live-update スキル）。
  variant の追加・作り直しだけなら、版名は m だけが上がり（`2.0.6+ota.3.1` → `.3.2`）、端末に「アプリを更新しました」は出ない。
  **CHANGELOG.md は書かなくてよい**（ota-publish が直前の版との差分から `script/variant-changelog.json` に自動で足し、
  Riricaメニューの「フォーク・バージョン」の更新ログになる）。配信のあと、更新された `script/variant-changelog.json` をコミットする。
  シェル（`src/shell`）も変えたときは n が上がるので、CHANGELOG.md に `### アプリ <版>+ota.<n>` の項目を書く

### 5. 検証（webview-dev-mode でビルド不要）

dev サーバ + Playwright で `http://localhost:4780/?launcher` を開き、その系統のインスタンスに
visitor 接続 → コンソールの `Misskey v…` が期待 variant のパス（`/vite/<flavor>/…`）であること。
実インスタンスが無い系統は、既定 variant 起動の無退行だけ確認する。

### 6. push と記録

```bash
git -C misskey push -f origin ririca-main-<flavor> <base-ref>:refs/heads/base-<flavor>
```

- base-* は GitHub の compare リンク用スナップショット
  （`https://github.com/fruitriin/misskey4ririca/compare/base-<flavor>...ririca-main-<flavor>`）
- 日誌（`.claude/addf/journal/`、Progress.md の運用ルール 3.5）に日記を書き、missRirica-client 側（rules / flavors / test / submodule pointer 等）をコミット（variant 一覧の正は `script/flavors.json` と `script/variant-rules.json`）

## 注意

- 統合ブランチ `ririca-main-*` は使い捨て（reset --hard して作り直してよい）。ただし
  手動解決した内容は push しておかないと消える
- 同梱言語の間引き・`/vite/` ベース書き換えは build:shell が自動で行う（flavor 名に
  `scripts` という文字列を含めないこと）

## 既存の variant を最新に作り直す（全部まとめて）

接続先のサーバーが新しくなり、同梱の variant が古くなったとき（2026-12-03、misskey.io の
io.3i に対して同梱 io が mhq.3h で、TestFlight で起動エラーの報告があった）の手順。

1. `git -C misskey fetch --all --tags --prune` で全リモートを最新にする（build-all-flavors.sh は fetch しない）
2. いまの成果物を退避する: `frontends/<flavor>/` を `frontends.bak/` へ移す（emoji-assets は残す。
   build-all-flavors.sh は frontends/<flavor> があるとスキップするため）。frontends.bak/ は gitignore 済み
3. `fish script/build-all-flavors.sh` を background で実行する（対象は `script/flavors.json` の全 flavor。ビルドは 1 本 1〜5 分）
4. 失敗した variant は、まず `frontends.bak/` から戻して配布を止めない。そのあと 1 つずつ
   `fish script/ririca-統合.sh --base <base> --flavor <flavor>` → 止まったら下の「統合が止まったとき」→
   `fish script/build-flavor-only.sh <flavor>...` で作り直す
5. `git -C misskey push -f origin ririca-main-<flavor>...` で統合ブランチを fork に上げる

### 統合が止まったとき

- **まず `misskey/` を片付けてから再実行する**: 前の variant のビルドで当てた pnpm 互換の一時修正
  （`.npmrc` の削除、`package.json`・`pnpm-workspace.yaml` の変更）が残っていると、次の統合が
  ブランチを切り替えられずに失敗する。`git -C misskey restore .npmrc package.json pnpm-workspace.yaml`
- **一括実行中の失敗は、再実行だけで通ることがある**: 2026-12-03 は 3 つ失敗したが、片付け後の再実行で
  3 つとも自動解決（rerere と resolve-flavor.py）で通った。fork（tempura 等）が実行中に更新されて
  ファイルの有無が食い違った可能性もある。手で解く前に一度やり直す
- **手で解くとき**: 旧統合ブランチ（`origin/ririca-main-<flavor>`）を見本にして解き、`git rerere` に記録させる
  （rr-cache は `.git/modules/misskey/rr-cache`。消さない）。最後に
  `git -C misskey grep -l '<<<<<<<' ririca-main-<flavor> -- packages` で印の残りが無いことを確かめる
- **どのコミットで止まったかを見る**: `ririca/*` は 2026-12-18（Plan 0023）に機能ごとの 14 コミットにまとめ直した。
  統合は 1 コミットずつ cherry-pick するので、止まったコミットから機能が分かる。
  ベースによって有無が変わるもの（telemetry.ts・analytics.ts・`@/utility/storage.js`）は独立のコミットにしてある
  （そのファイルが無いベースでは、そのコミットだけを外せばよい）。まとめ直す前の履歴は `backup/ririca-<branch>-20261218` に残している

  | ブランチ | コミット | 中身 |
  |---|---|---|
  | instance-origin-decouple | 549eb2a606 | apiUrl・wsOrigin を instance_url メタから作る（config.ts） |
  | standalone-frontend | 8689416b1f | ServiceWorker を登録しない |
  | | 1f0f9e590b | サーバーのテレメトリを送らない（telemetry.ts） |
  | | f997269183 | サーバーの解析を読み込まない（analytics.ts） |
  | | d6d4582132 | カスタム絵文字の画像を接続先から取る（MkCustomEmoji.vue） |
  | | bde0abd8df | 共有ページ（share.vue） |
  | | 03d1bfacf0 | サーバーアイコン（MkPageHeader.vue・MkPostForm.vue・MkStandaloneServerIcon.vue） |
  | | 4fb39589bd | 共有を投稿ダイアログで開く（main-boot.ts・standalone-share.ts） |
  | | 1af08029d2 | hidden ソースマップ（vite.config.ts） |
  | store-compliance | 108e7a8803 | 寄付・アカウント作成の導線を出さない |
  | token-signin | 08abda0992 | サインインの入口を Riricaメニューに委ねる（ririca-bridge.ts を新設） |
  | | 6e9b5dc38a | アカウントメニュー（accounts.ts） |
  | | f60ef84c94 | 設定の画面（通知設定への導線・メール未設定の警告） |
  | | 0bdd1c05fb | ストレージ永続化の提案バナーを出さない（`@/utility/storage.js`） |

- 参考: MISTEMS の `rebuild-release-branch` スキル（~/workspace/misskey-worktrees/mistems-main/.claude/skills/）の
  「統合ブランチの上でその場しのぎに直さず、元のブランチで直す」考え方。fork の `ririca/*` の変更が
  複数のベースで毎回ぶつかるなら、統合で解くより `ririca/*` 側をベースに依存しない書き方に直す
