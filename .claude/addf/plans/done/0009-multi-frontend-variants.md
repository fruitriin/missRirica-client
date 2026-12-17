# Plan 0009: マルチ frontend 同梱とバージョン切り替え（upstream 主要版 / misskey-io / MISTEMS）

## 実装状況: 大部分実装済み（2026-12-02）— upstream 月次タグ・io・mistems・tempura・taiyme・anatawa12 の 12 variant を統合（cherry-pick + rerere）・ビルド・同梱し、/api/meta からの自動判定で起動する。残: 実サーバーでの起動確認（io と mistems 以外）

> **2026-12-18 に `done/` へ移動**（本番稼働済み）。残りの扱い: なし（手動の選択 UI は実装済み。実サーバーでの起動は Sentry の版の不一致の監視で確かめ続けている）

> 出典: オーナー指示（2026-12-01、「misskey-dev/misskey の主要バージョンと misskey-io/misskey と
> MISTEMS latest を同梱してバージョン切り替える仕組みについて計画して」）

## 関連 Plan・ドキュメント

- [Plan 0023: ririca の機能ブランチをまとめ直す](../0023-squash-ririca-feature-branches.md) — 統合の衝突を減らすため `ririca/*` を機能ごとにまとめ直す
- [docs/ririca-diff-spec.md](../../../../docs/ririca-diff-spec.md) — U1〜U3 の機能ブランチが切り替えの前提（全ベースへ rebase して維持する）
- [docs/branch-history.md](../../../../docs/branch-history.md) — 1.x の教訓（fork 差分の維持コストが本質的リスク）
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
  `mistems = https://github.com/mistems/mistems.git`（ブランチ `mistems-main`。オーナー回答済み 2026-12-01）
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

### 項目3: 同梱言語の削減（複数版同梱の必須条件）

- 当初は任意の最適化としたが、要オーナー確認2 の回答（upstream を月次 latest で複数版同梱）により
  **必須に格上げ**。build-shell のコピー段階で `ja-JP` / `ja-KS` / `en-US` に間引き、
  `langs` もそれに合わせる（1 版 200MB → 15〜20MB）
- UI の言語設定に同梱外言語が出ない・選ばれても安全にフォールバックすることを確認する

### 項目4: ランチャの variant 選択と自動推奨

- 台帳 entry に `frontendVariant` を持たせる（未設定は `default`）
- 接続時に `/api/meta` の `version` 文字列から系統と版を推奨する:
  `-io` を含む → io、`MISTEMS` を含む → mistems、それ以外 → upstream の同梱版から
  **バージョンが一番近いもの**を選ぶ。未知 fork・判定不能は upstream 系へ倒す
  （フォールバック規則はオーナー回答3 に従う）。推奨が外れた（同版が無い・未知 fork）事象は
  Plan 0010 の報告収集の対象にする
- 接続フォームに手動上書き（折りたたみの「詳細」に select）を置き、台帳からも変更できるようにする
- `bootApp` は選択された variant のエントリ / CSS / LANGS で起動する（既定 upstream）

### 項目5: サイズ実測と検証マトリクス

- 3 variant 同梱後の ipa / apk サイズを実測して記録する（判断材料としての報告のみ。
  サイズを理由に同梱数を減らす判断はオーナーが行う。App Store / Play の配布上限に
  実際に抵触する場合だけ、項目3 の言語間引きを先に適用する）
- 検証マトリクス: 各 variant × { dev1（MISTEMS）, misskey.io（visitor 閲覧）, 本家系インスタンス } で
  起動 → TL 表示。E2E（ログイン・投稿・プッシュ）は MISTEMS 系を一次とする

## 実態分布に基づく同梱候補（2026-12-01、servers.misskey.ink/stats 上位10）

アクティブ 1,010 サーバーのソフトウェア分布（インスタンス数ベース）:

| # | ソフトウェア | 台数 | share | 同梱判断 |
|---|---|---|---|---|
| 1 | misskey-dev/misskey | 786 | 77.8% | **対応済み**（月次 latest 群） |
| 2 | lqvp/misskey-tempura | 10 | 1.0% | **対応済み**（2026-12-02 統合。version は `-tempura` で判別） |
| 3 | anatawa12/misskey | 8 | 0.8% | **対応済み**（2026-12-02 統合。独自版番 `-vrtl` で判別 — オーナー指摘により見送りから昇格） |
| 4 | taiyme/misskey | 6 | 0.6% | **対応済み**（2026-12-02 統合。ただし version が素の upstream 形式（2026.3.2）のため自動判別不能 — 選択には手動上書き UI が必要） |
| 5 | ZerglingGo/misskey | 5 | 0.5% | 見送り（upstream 追従系とみられる。まずフォールバックで様子見） |
| 6 | syuilo/misskey | 4 | 0.4% | 対応不要（upstream の旧リポジトリ表記。version 数値で upstream 群へ自然にマッチ） |
| 7 | Otaku-Social/maniakey | 3 | 0.3% | 見送り（ニッチ。要望が出たら） |
| 8 | hideki0403/misskey.yukineko.me | 3 | 0.3% | 見送り（個人 fork） |
| 9 | mistems/mistems | 3 | 0.3% | **対応済み** |
| 10 | serafuku/misskey | 3 | 0.3% | 見送り（個人 fork） |

- misskey.io（MisskeyIO fork）は台数上位には出ないがユーザー数では最大級のため**対応済み**のまま維持する
- 見送り組は recommendVariant のフォールバック（版の近い upstream）で受ける。Plan 0010 の
  報告収集で unknown_fork が多い fork が見えたら昇格を判断する
- 追加候補の統合時は、各 fork の version サフィックス（tempura / taiyme が /api/meta で何を返すか）を
  実測して判定テーブルに足すこと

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

## 要オーナー確認 → 回答済み（2026-12-01）

1. **MISTEMS の取得元**: https://github.com/mistems/mistems の `mistems-main`
2. **「misskey-dev の主要バージョン」の定義**: MISTEMS と misskey-io は latest のみで良いが、
   本家系は多様な版のサーバーがあるため **2026 年の各月 latest（月ごとの最新リリースタグ）あたり**を
   サポートしたい。→ upstream variant は複数版（最大 12 前後）になる。
   **サイズへの含意**: 全言語同梱のままだと 1 版 200MB × 十数版で非現実的になるため、
   **複数版同梱を採る時点で項目3（言語の間引き）は必須に格上げする**
   （ja-JP / ja-KS / en-US に絞れば 1 版 15〜20MB、14 variant でも 250〜300MB 程度）。
   それでも大きい場合の削減順はオーナー判断（直近 6 ヶ月に絞る等）
3. **フォールバック規則**:
   - バージョン不一致（系統は合うが同梱に同版が無い）→ **同じ variant 系統の一番近い版**へ
   - fork 不一致（未知の fork・判定不能）→ **misskey-dev（upstream）系**へ
4. 推奨が外れたケースの**報告が自動で溜まる仕組み**と、それに基づく**同梱バージョンの
   更新・追加チケットの自動起票**は、[Plan 0010](../0010-variant-telemetry-and-update-tickets.md) として別計画化する

## 完了条件

- [x] 3 flavor の統合ブランチと ビルドが再現可能な手順で生成できる（CLAUDE.repo.md 記載。実際は 12 flavor）
- [x] ランチャで接続ごとに variant を選べ、/api/meta からの自動推奨が効く
  - 2026-12-03: Riricaメニューのサーバー見出しの下に「表示バージョン」（自動 / 各 variant）を追加（125aae8dda）
- [ ] 検証マトリクスの起動確認が通る（各 variant × 代表インスタンス）
  - 2026-12-03: 12 variant すべてを手動選択で dev1（MISTEMS 2026.12.0-alpha）に向けて起動し、タイムラインまで
    表示されることを確認（Playwright）。tempura は boot.js が本体を DOMContentLoaded の中で始めるため、
    読み込み後に注入するシェルでは起動しなかった → シェルで評価中の DOMContentLoaded 登録を即時実行に
  - 実サーバー（各 variant の本来の接続先）での確認は io（misskey.io）・mistems（misskey.systems）のみ。
    ほかは代表インスタンスでの確認が残る
- [x] 3 系統同梱後のアプリサイズが実測・記録されている（ストア配布上限に抵触しないこと。
  12 variant で www 約 380MB・APK 約 125MB、CLAUDE.repo.md に記載）

## AI 実装時間見積もり

2〜3 セッション（項目1〜2 で1、項目3〜4 で1、検証・調整で1）。
io / MISTEMS への rebase でコンフリクトが多い場合は +1 セッション。
