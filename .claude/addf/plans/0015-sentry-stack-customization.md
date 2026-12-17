# Plan 0015: Sentry のスタックトレースのカスタマイズ（残りの余地）

## 実装状況: まだ着手しない（2026-12-03 起案、オーナー指示「3 やその他カスタマイズの余地は『まだ着手しない』のマークで計画書を立てて」）

> 着手の目安: Plan 0013 項目 4（variant のソースマップを Sentry に上げる）に取りかかるとき、
> または実際の報告が増えて「まとまり方」や「読みにくさ」に困ったとき

## 関連

- [Plan 0013](done/0013-sentry-error-monitoring.md) — Sentry 導入。項目 4 がソースマップ
- 済み（2026-12-03、本 Plan の前段）:
  - 全イベントへのタグ付け（variant・variant_version・server_host・server_version）
  - プロジェクトのスタックトレースのルール `stack.abs_path:**/sentry.js -app -group`
    （Sentry 自身の fetch の包みを表示とまとめ方から外す。CLI の `npx sentry api` で設定）

## 項目（どれも未着手）

### 1. フレームの URL をそろえる（ソースマップの前提）
- スタックの URL が OS で違う: iOS は `capacitor://localhost/…` / `app:///…`、Android は `https://localhost/…`
- `@sentry/browser` の `rewriteFramesIntegration` で `app:///vite/<flavor>/…` の形にそろえる
- ソースマップを上げるときの URL の接頭辞と一致させる。ソースマップなしでは効果が薄いので Plan 0013 項目 4 と同時に行う

### 2. variant ごとの in-app の範囲
- `app:///vite/<flavor>/` の frontend と `launcher.js`（シェル）を in-app、それ以外（同梱の絵文字アセット等）を外す
- frontend とシェルのどちらの不具合かを一覧で見分けられるよう、フレームのパスからタグ（`layer: shell|frontend`）を付ける案

### 3. まとめ方（グルーピング）の調整
- 通信の失敗（`TypeError: Load failed` / `Failed to fetch`）は、どの API が落ちたかで分けたい。
  直前の通信の記録（launcher.js の recentFetches）の最後の失敗パスを fingerprint に含める案
- 起動エラーは現在 variant ごとに 1 issue。原因の種類（通信・IndexedDB・その他）でも分けるか

### 4. 送る前の加工
- 圧縮された関数名（`C` / `w`）しか無いフレームに、bundle のファイル名から元のモジュールを推定して注記する案
  （ソースマップを上げれば不要になる可能性が高い）
- breadcrumb に残る通信の記録の量・中身の見直し（いまはパスとステータスのみ）

## 完了条件（着手時に見直す）

- [ ] iOS・Android のどちらの報告も、同じ URL の形でスタックが表示される
- [ ] スタックがソースマップで元のファイルと行に戻る（Plan 0013 項目 4 と合わせて）
- [ ] 一覧から「シェルか frontend か」「どの API の失敗か」が分かる
