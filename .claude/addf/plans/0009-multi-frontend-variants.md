# Plan 0009: マルチ frontend 同梱とバージョン切り替え（upstream 主要版 / misskey-io / MISTEMS）

## 実装状況: 未着手（2026-12-01 起案、オーナー指示）

> 出典: オーナー指示（2026-12-01、「misskey-dev/misskey の主要バージョンと misskey-io/misskey と
> MISTEMS latest を同梱してバージョン切り替える仕組みについて計画して」）

## 関連 Plan・ドキュメント

- [docs/ririca-diff-spec.md](../../../docs/ririca-diff-spec.md) — U1〜U3 の機能ブランチが切り替えの前提（全ベースへ rebase して維持する）
- [docs/branch-history.md](../../../docs/branch-history.md) — 1.x の教訓（fork 差分の維持コストが本質的リスク）
- [Plan 0002](0002-phase1-foundation.md) — 統合スクリプトと standalone 配信の土台
- [Plan 0008](0008-native-session-login.md) — 並行作業。frontend 内ログインは全 variant で動く必要がある（完成後に variant 検証マトリクスへ組み込む）

## 目的

接続先インスタンスの系統（本家 misskey-dev / misskey-io / MISTEMS）と版差に合った frontend で
ブートできるようにする。単一 frontend（upstream/develop ベース）だけでは、

- io 系・MISTEMS 系インスタンスの独自 API・UI 差分に追従できない
- 本家 develop の API ドリフトで、安定版インスタンスに対して壊れることがある
  （今日も残存 state との組み合わせで `SOMETHING_HAPPENED_IN_PROMISE` を観測）

ため、複数系統を同梱し、接続ごとに使う frontend を選べる仕組みを作る。

## 現状の挙動とサイズの実測

- 同梱 frontend は 1 系統のみ: misskey4ririca の `ririca-main`（upstream/develop ベースに
  ririca/* を squash 統合）。`npm run build:frontend` → `built/_frontend_vite_` →
  `build-shell` が `www/vite/` へ配置し、`ririca-assets.json`（version / clientEntry / css / langs）を生成する
- **www/vite は実測 200MB**。ほぼ全てが 42 言語分の言語別フルバンドル（1 言語あたり約 7MB の複製）。
  ソースマップは含まれない
- サイズ方針（オーナー確認済み 2026-12-01）: **バイナリサイズは多少大きくなっても許容する**。
  言語ファイルも JS もアプリ内のローカルファイルになるため、実行時のダウンロードが発生せず
  読み込み速度は無視できるようになる（初回起動の速さ・オフライン耐性も同梱の利点）。
  言語の間引きは成立条件ではなく、必要になったときの任意の最適化とする

## 変更内容（項目）

### 項目1: 統合スクリプトのパラメータ化（fork 側）

- `script/ririca-統合.sh` に base と flavor を渡せるようにする:
  `fish script/ririca-統合.sh --base upstream/<release-tag> --flavor upstream` など
- 生成する統合ブランチを `ririca-main-<flavor>` に分ける（従来の `ririca-main` は upstream flavor の別名として残す）
- misskey submodule にリモートを追加: `io = https://github.com/misskey-io/misskey.git`、
  `mistems = <MISTEMS のリポジトリ>`（要オーナー確認1）
- ririca/* 機能ブランチは各 base へ rebase して維持する。**io / MISTEMS で frontend 構造が
  大きく違う場合はコンフリクト増が予想される**ため、最初の統合で差分量を実測し、
  維持コストが高すぎる変更（U2 の index.html 自作まわり等）は flavor 別ブランチ
  （`ririca/standalone-frontend-io` 等）への分岐も許容する

### 項目2: ビルドと www 配置の flavor 化（シェル側）

- `npm run build:frontend -- --flavor <name>` → `built/_frontend_vite_-<flavor>/`
- `build-shell.mjs` は存在する flavor をすべて `www/vite/<flavor>/` に配置し、
  `ririca-assets.json` を variant マップ形式に変更する:
  ```json
  {
  	"shellVersion": "…",
  	"default": "upstream",
  	"variants": {
  		"upstream": { "version": "…", "clientEntry": "…", "css": [], "langs": [] },
  		"io": { … },
  		"mistems": { … }
  	}
  }
  ```
- boot 時のアセットパスは `/vite/<flavor>/…` になる。loader（boot.js）が絶対パス `/vite/` を
  前提にしている場合はパス解決の確認が必要（必要なら U2 でフックする）

### 項目3: 同梱言語の削減（任意の最適化 — 当面やらない）

- 全言語をそのまま同梱する（サイズ方針により必須ではない）
- 将来ストアの配布上限等で必要になった場合のみ、build-shell のコピー段階で
  `ja-JP` / `ja-KS` / `en-US` に間引く選択肢を残す（langs と UI フォールバックの確認込み）

### 項目4: ランチャの variant 選択と自動推奨

- 台帳 entry に `frontendVariant` を持たせる（未設定は `default`）
- 接続時に `/api/meta` の `version` 文字列から系統を推奨する:
  `-io` を含む → io、`MISTEMS` を含む → mistems、それ以外 → upstream。
  接続フォームに手動上書き（折りたたみの「詳細」に select）を置き、台帳からも変更できるようにする
- `bootApp` は選択された variant のエントリ / CSS / LANGS で起動する（既定 upstream）

### 項目5: サイズ実測と検証マトリクス

- 3 variant 同梱後の ipa / apk サイズを実測して記録する（判断材料としての報告のみ。
  サイズを理由に同梱数を減らす判断はオーナーが行う。App Store / Play の配布上限に
  実際に抵触する場合だけ、項目3 の言語間引きを先に適用する）
- 検証マトリクス: 各 variant × { dev1（MISTEMS）, misskey.io（visitor 閲覧）, 本家系インスタンス } で
  起動 → TL 表示。E2E（ログイン・投稿・プッシュ）は MISTEMS 系を一次とする

## 影響範囲

- `script/ririca-統合.sh`、`script/build-shell.mjs`、`package.json`（build:frontend の flavor 引数）
- `src/shell/launcher.js`（variant 選択・ririca-assets の新形式）・`index.html`（選択 UI）
- misskey submodule: リモート追加・統合ブランチ×3・機能ブランチの rebase 運用
- ios/android: www サイズ増のみ（コード変更なし）
- docs/ririca-diff-spec.md: U ブランチの「ベース別維持」を追記

## テスト方針

- 項目1〜2 完了時点で「upstream flavor 単体で従来どおり動く」ことを先に確認する（退行ゲート）
- 以降は項目5 の検証マトリクスに従う。webview-dev-mode を使えば variant 切り替えの
  反復はネイティブ再ビルドなしで確認できる

## 破壊的変更の許容範囲

- `ririca-assets.json` の形式変更（variant マップ化）。ランチャと build-shell を同時に
  更新するため外部影響はない。旧形式の後方互換は持たない

## 要オーナー確認

1. **MISTEMS の取得元**: どのリポジトリ・ブランチを「MISTEMS latest」とするか
   （例: fruitriin/misskey の特定ブランチ、または misskey-worktrees の構成に合わせる）
2. **「misskey-dev の主要バージョン」の定義**: 最新安定リリースタグで良いか
   （develop ではなくタグ基準にすると安定版インスタンスとの互換が上がる）。
   複数の主要版（例: 最新 + 1つ前）を同梱したい意図があるかもここで確定したい
3. **既定 variant**: 自動推奨が外れたときのフォールバックは upstream で良いか

## 完了条件

- [ ] 3 flavor の統合ブランチと ビルドが再現可能な手順で生成できる（CLAUDE.repo.md 記載）
- [ ] ランチャで接続ごとに variant を選べ、/api/meta からの自動推奨が効く
- [ ] 検証マトリクスの起動確認が通る（各 variant × 代表インスタンス）
- [ ] 3 系統同梱後のアプリサイズが実測・記録されている（ストア配布上限に抵触しないこと）

## AI 実装時間見積もり

2〜3 セッション（項目1〜2 で1、項目3〜4 で1、検証・調整で1）。
io / MISTEMS への rebase でコンフリクトが多い場合は +1 セッション。
