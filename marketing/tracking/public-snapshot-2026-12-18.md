# ストアの公開情報のスナップショット（2026-12-18）

ストアの公開ページと公開 API から取れる数字を記録する。App Store Connect と Play Console の
管理画面の数字（表示回数・ページ閲覧・ダウンロード数）は含まない。

## 取り方

- App Store: iTunes Lookup API（`https://itunes.apple.com/lookup?id=1659214999&country=jp`）と、
  レビューの RSS（`https://itunes.apple.com/jp/rss/customerreviews/page=<n>/id=1659214999/sortby=mostrecent/json`）
- Google Play: ストアのページ（`hl=ja&gl=JP`）の HTML に埋め込まれた値
- GitHub: `gh api repos/fruitriin/missRirica-client`

## App Store（id1659214999）

| 項目 | 値 |
|---|---|
| 現在の版 | 2.0.5（2026-12-16 公開） |
| 初回公開 | 2023-01-04 |
| 評価（日本） | 4.5（2 件。2.0 系で評価がリセットされたあとの件数） |
| 評価（米国） | 0 件 |
| レビューの RSS で取れた件数（日本） | 73 件 |

レビューの版ごとの内訳（日本、RSS で取れた範囲）:

| 版 | 件数 | 平均 |
|---|---|---|
| 1.0〜1.5.3 | 7 | 4.6 |
| 1.6.0 | 64 | 2.4 |
| 2.0.2〜2.0.3 | 2 | 5.0 |

- 1.6.0 のレビューは 2023-07 前後に集中している（Misskey の利用者が急に増えた時期）。
  多いのは「ログインできない」「TL が見られない」「アイコン・絵文字が表示されない」の 3 つ
- 2.0 系のレビューは「使いやすくなった」「通知がうれしい」の 2 件で、どちらも星 5

## Google Play（space.riinswork.missririca）

| 項目 | 値 |
|---|---|
| インストール数（表示） | 1,000+ |
| インストール数（ページに埋め込まれた概数） | 4,542 |
| 平均評価 | 4.0（ページの表示。内部の値は 4.04 と 4.09 の 2 つがある） |
| レビュー件数 | 28〜30 件 |
| 初回公開 | 2022-12-15 |
| 最終更新 | 2026-12-10 |

4,542 は Play のページの HTML に入っている値で、Play Console のインストール数とは定義が違う
可能性がある。参考値として扱う。

## GitHub（fruitriin/missRirica-client）

| 項目 | 値 |
|---|---|
| スター | 66（merchant-guild の台帳では 2026-03 時点で 60） |
| フォーク | 6 |
| 未解決の Issue | 27 |

## 取れなかったもの

- App Store のダウンロード数・表示回数・転換率: いまの App Store Connect の API キーには
  分析レポートの権限がない（`analytics requests` が 403）。売上レポート（Sales and Trends）は
  ベンダー番号が未設定で試していない
- Play Console の数字: 管理画面からの取得が必要
