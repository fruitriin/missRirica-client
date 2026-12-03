# 配布するリンク（キャンペーン）

どこから来た人がどれだけダウンロードしたかを分けて数えるため、告知に使うストアのリンクには
キャンペーンの印を付ける。リンクを新しく配ったら、この表に足す。

## リンクの形

- App Store（App Store Connect の分析で「キャンペーン」として数えられる）:
  `https://apps.apple.com/app/apple-store/id1659214999?pt=<プロバイダ ID>&ct=<キャンペーン名>&mt=8`
  - プロバイダ ID（pt）は App Store Connect の分析画面の「キャンペーンリンクの作成」で確かめる
- Google Play（Play Console の「獲得レポート」で UTM ごとに数えられる）:
  `https://play.google.com/store/apps/details?id=space.riinswork.missririca&referrer=utm_source%3D<出どころ>%26utm_medium%3D<種類>%26utm_campaign%3D<キャンペーン名>`
- キャンペーン名は英小文字とハイフンで、`<出どころ>-<目的>-<YYYYMM>` の形にする（例: `misskey-release-202612`）

## 一覧

| キャンペーン名 | 出どころ | 使った場所 | 配った日 | 備考 |
|---|---|---|---|---|
| （まだなし） | | | | |

## 候補

- リリース告知のノート（misskey.systems の運営アカウントなど、オーナーのアカウント）
- riinswork.space の MissRirica のページ
- アプリ内の「MissRirica に報告」案内から辿れるページ（ストアのレビューへの導線）
