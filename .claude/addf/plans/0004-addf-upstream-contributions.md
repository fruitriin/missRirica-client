# Plan 0004: ADDF 本体へのコントリビューション2件（dashboard バグ修正 + Plan クローズ作法の knowhow 化）

## 実装状況: 未着手

owner_feedback: 不要

> 出典: Plan 0001 完了時の addf-contribution-agent の検出（2026-07-21）。
> 主題（Misskey クロスオリジン検証）と関心事が異なるため、運用ルール7に従い別 Plan に切り出した。

## 関連 Plan

- [Plan 0001: Phase 0 — クロスオリジン接続の検証スパイク](done/0001-phase0-cross-origin-spike.md) — 検出の起点（同 Plan の品質ゲートで発見）

## 目的

Plan 0001 の完了処理で見つかった ADDF フレームワーク本体への改善候補2件を、
AutomatonDevDriveFramework リポジトリへアップストリームする。

## 現状の挙動

1. **generate-dashboard.py の Plan-Question 紐付けバグ**: `parse_questions()` は質問タイトル行
   だけから `Plan (\d{4})` を探すが、Questions.md の書式定義は Plan 参照を本文の
   「投下者: …（<Plan 名> 実施中）」行に書かせる。テンプレート通りの質問は常にオーファン扱いに
   なり、ダッシュボードの Plan⇔Question 相互リンクが機能しない（検出時に正規表現の再現テストで
   確認済み）
2. **検証スパイク（Go/No-Go）Plan のクローズ作法が未定型**: 「機械検証は全て完了・最後の
   human-judgment 項目だけ Questions.md に投下して Plan は完了扱い」というパターン
   （Plan 0001 で実施）の定型が knowhow/テンプレートに無く、実装状況ヘッダの文言が
   エージェントごとにブレる

## 変更内容（項目・フェーズ）

### 項目1: generate-dashboard.py 修正の upstream PR

- **対象**: ADDF 本体リポジトリ（`~/workspace/AutomatonDevDriveFramework`）の
  `generate-dashboard.py` `parse_questions()`
- Plan 番号の探索対象をタイトル行に加えて本文（少なくとも「投下者:」行）へ拡張
- title に Plan 番号が無く body にのみある Question の回帰テストを追加

### 項目2: Go/No-Go Plan クローズ作法の knowhow 起票

- **対象**: `.claude/addf/knowhow/ADDF/`（新規）。複数プロジェクトでの再現を確認後、
  ADDF 本体の PlanTemplate.md への文例追記 PR を検討
- Plan 0001 のクローズ手順（human-judgment 項目の Questions.md 投下 + 定型ヘッダ文言）を明文化

### 項目3: 「最初に /addf-knowhow-index を実行」指示の Skill ツール非依存化（2026-12-01 追記）

- **対象**: ADDF 本体の Progress.md / ProgressTemplate.md「エージェント起動時の共通ルール」節（`.addf.md` 版との同期も確認）
- サブエージェント（Agent ツール起動）は Skill ツールを持たないことがあり、`/addf-knowhow-index` を実行できない。「Skill ツールが無ければ `.claude/addf/knowhow/INDEX.md` を直接読む」という代替手順を一文追記する
- 出典: Plan 0002 の品質ゲートで knowhow / レビュー / コントリビューションの各エージェントが実際にこの状況に遭遇した（呼び出し側プロンプトでの都度フォールバック指示で回避した）
- ADDF 本体に既に同じ記述が無いか、PR 前に確認する

## 影響範囲

ADDF 本体リポジトリと、その配布を受ける全ダウンストリームプロジェクト。
このリポジトリ自体への変更は knowhow 追加のみ。

## テスト方針

項目1: 回帰テスト（title 無し・body ありの Question）を ADDF 本体のテストに追加して通過を確認。
項目2: knowhow 記事のため addf-lint の INDEX 整合チェック通過を確認。

## 破壊的変更の許容範囲

なし（parse_questions の拡張は後方互換 — title 由来の紐付けは維持する）

## 要オーナー確認

なし（ADDF 本体は自リポジトリのため PR 提出に外部調整は不要）

## 完了条件

- [ ] generate-dashboard.py の修正 + 回帰テストが ADDF 本体に PR され、マージまたはレビュー待ち状態になる
- [ ] Go/No-Go クローズ作法の knowhow が起票され、INDEX に登録される
- [ ] 項目3: knowhow-index 指示のフォールバック追記が ADDF 本体に PR される（既存記述があれば不要と判断してクローズ）

## AI 実装時間見積もり

1セッション以内
