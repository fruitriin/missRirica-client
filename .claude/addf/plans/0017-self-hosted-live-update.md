# Plan 0017: Capacitor Updater の自前運用で、JS・HTML・CSS の更新をストアを通さず配る

## 実装状況: 未着手（2026-12-03 起案。Capacitor 9 対応版 @capgo/capacitor-updater 9.0.1 は 2026-12-03 23:44 JST に npm の latest として公開済み〔peerDependencies @capacitor/core ^9.0.0〕。着手できる）

> 出典: オーナー指示（2026-12-03）「JS の変更だけだったらビルドなしで更新できたらいいのにねえ」
> 「Capacitor Updater をセルフホスティングが良さそうな感じする」「計画書起こそう」。
> きっかけは mistems 125 の取り込みでストアのビルド（TestFlight 21）が必要になったこと

## 目的

ネイティブのコードが変わらない更新（frontend variant の追加・更新、シェルの JS・CSS・画像）を、
ストアの審査を通さずに利用者へ届ける。2.0 の新機能の文面で約束した「新しい Misskey の更新に追従していく仕組み」を
実際の運用にする。Plan 0010（同梱の更新チケット）の行き先でもある。

## 方針

- **@capgo/capacitor-updater（MPL-2.0）を自前のサーバーで運用する**。Capgo のクラウド・Ionic Appflow（2027 年末で終了）は使わない
- **更新サーバーは Cloudflare**（push 中継と同じアカウント）。R2 にバンドルとファイルを置き、Worker が更新の問い合わせに答える
- **差分の更新（manifest 方式）を使う**。www は約 380MB（variant 12 本 × 約 37MB）あり、zip で全体を配るのは現実的でない。
  応答に `manifest: [{file_name, file_hash, download_url}]` を返すと、ハッシュが同じファイルは同梱の版から再利用され、
  変わったファイルだけを取る（公式の自前運用の比較表では「文書化されていない」扱い。ネイティブのコードでは解釈している。
  **項目 1 で動作を確かめてから採る**）
- **バンドルには署名を付ける**（`@capgo/cli` の key-v2 と暗号化。改ざん防止が目的。公開鍵はアプリに入るので中身の秘匿にはならない）
- `autoUpdate` は使わず手動モードにする: 起動時に `notifyAppReady()`、裏で `download()`、`next()` で**次の起動から**切り替える
  （使っている最中に画面が変わらないように）。統計（statsUrl）は送らない（`""`）

## 規約（2026-12-03 時点の確認。提出前に最新を読み直す）

- Apple: Developer Program License Agreement 3.3.1(B) は、インタプリタで動くコードのダウンロードを、
  アプリの主な目的を変えない・OS の署名やサンドボックスを回避しない・他アプリのストアを作らない、の条件で認める。
  App Store Review Guidelines 2.5.2 は機能を加えたり変えたりするコードの取得を禁じる → **配るのは既存機能の範囲の更新に限る**
  （Misskey の新しい版への追従・不具合の修正・文言や見た目の手直し。新機能は原則ストア経由）
- Google Play（Device and Network Abuse）: dex・JAR・.so の取得は禁止、WebView の JS は対象外。ただしポリシー違反を可能にしない

## 項目

1. **検証（スパイク）**: 9.0.1 が出たら導入し、Worker の最小の応答（固定の JSON）で次を確かめる
   - 手動モードの download → next → 再起動で切り替わる。`notifyAppReady()` を呼ばないと戻る
   - manifest 方式で、1 ファイルだけ変えたバンドルが差分だけ取得される（通信量で確認）
   - 端末の容量の使われ方（同梱から再利用するファイルがコピーになるか。Android は確実にコピー、iOS は APFS の複製の可能性）
   - `builtinMinimum`（v9 で既定オン）と、バンドルの版の付け方（例: `2.0.0+20261203.1`）の関係
   - 署名付きバンドルの検証が通る / 改ざんしたものが弾かれる
2. **更新サーバー（relay とは別の Worker）**: R2 の置き場（`bundles/<version>/` とファイル単位の内容アドレス）、
   問い合わせ API（`version_name`・`version_build`・`platform`・`is_prod` を見て最新を返す）、
   チャンネル（`beta` = TestFlight / App Distribution の利用者、`production`）、**審査中のビルドには配らない判定**、
   緊急停止（配信を止める・前の版に戻す）
3. **配信の手順（スクリプト）**: `npm run build:shell` の www からバンドルを作る → 署名 → R2 へ上げる → manifest を登録 →
   まず beta に出す → 問題なければ production。Sentry の release とソースマップの上げ方をバンドルの版に合わせる
   （今は `missririca@<package.json の version>`。バンドルごとに release を分けるか決める）
4. **シェルの組み込み**: 起動時の `notifyAppReady()`（launcher.js の起動直後）、更新の確認と `next()`、
   切り替わったときの System Message（「アプリを更新しました」）、Riricaメニューに今のバンドルの版を表示、
   問題時に同梱の版へ戻す手段（3 本指診断から `reset()` など）
5. **運用ルールの文書化**: 何をストア経由・何をライブアップデートにするか、版の付け方、ロールバックの手順（CLAUDE.repo.md と knowhow）
6. **Plan 0010 の書き直し**: 「同梱の更新チケット」を「variant の更新をライブアップデートで配る」に置き換える

## 影響範囲

- `package.json`（@capgo/capacitor-updater）、`capacitor.config.json`（CapacitorUpdater の設定）、`src/shell/launcher.js`
- 新しい Worker（`updater/` など。relay とは分ける）と R2 のバケット
- `script/`（バンドルの作成・署名・アップロード）、fastlane のレーン（ストアのビルドとバンドルの版の対応）

## オーナー確認（2026-12-04 回答済み）

1. 配る範囲: **Misskey の新しい版への追従と不具合の修正に限る**で良い。
   オーナーの補足「fork 版の機能追加は見逃してくれないかなあ」への整理:
   variant は接続先のサーバーが配っている Web の画面（本家・io・MISTEMS など）を、そのサーバー用に同梱しているもの。
   fork の frontend に入った新機能は**サーバー側の機能**で、ブラウザで新しいサイトの機能が使えるのと同じ位置づけと説明できる
   （アプリの主な目的「Misskey のクライアント」は変わらない）。よって **variant の更新は fork の機能追加を含めてライブアップデートで配る**。
   一方、**シェル（Riricaメニュー・通知・共有などの MissRirica 自身の機能）の新機能はストア経由**にする（ここが 2.5.2 の「アプリの機能の追加」に当たる）
2. 費用: 問題なし（Misskey サーバーの運営でもっと大きいファイルを扱っている）
3. beta チャンネルの対象は TestFlight / App Distribution のビルドだけ、で良い

## 完了条件

- [ ] 9.0.1 で手動モードの更新とロールバックを実機（iOS・Android）で確認
- [ ] manifest 方式の差分更新が自前の Worker で動き、variant 1 本の更新が数十 MB で届く
- [ ] 署名付きバンドルの検証が動く
- [ ] beta → production の配信手順がスクリプトになり、文書化されている
- [ ] 審査中のビルドに配らない判定と、緊急停止の手段がある

## AI 実装時間見積もり

スパイク 1 セッション、サーバーとスクリプト 1〜2 セッション、シェルの組み込みと実機確認 1 セッション。
