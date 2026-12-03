# marketing/ — ストア掲載物とブランディング・マーケティングの追跡

MissRirica のストア掲載物（スクリーンショット・フィーチャー グラフィック・文面）を作り、
それがどれだけ効いたかを記録して改善を回すためのサブプロジェクトである。
アプリ本体のビルドとは独立していて、ここで作った画像をオーナーが App Store Connect と
Google Play Console に入力する。計画は [Plan 0016](../.claude/addf/plans/0016-store-feeling-screenshots-and-marketing.md)。

## 構成

| 場所 | 中身 |
|---|---|
| `brand/BRAND.md` | 伝えたいこと（5 つの柱）・トーン・色・書体・素材の扱い |
| `screenshots/captions.json` | 1 枚ごとのキャプションと、使う素撮り画像・構図（版ごとに管理） |
| `screenshots/template.html` | 1 枚を描く HTML テンプレート（背景・グラフィック・端末の枠・キャプション） |
| `screenshots/render.mjs` | Playwright でテンプレートを各サイズの PNG に描く |
| `screenshots/out/<版>/<サイズ>/` | 出力（コミットする。ストアに上げたものと同じものを残す） |
| `tracking/experiments.md` | A/B テスト（App Store のプロダクトページの最適化・Play のストア掲載情報のテスト）の台帳 |
| `tracking/campaigns.md` | 配布するリンク（キャンペーン）の一覧と、計測用のパラメータ |
| `tracking/metrics.csv` | 週ごとの数字（表示回数・ページ閲覧・ダウンロード・転換率） |

素撮り（加工前のアプリ画面）は `../store/screenshots/` にある。撮り方は Plan 0014 と Plan 0016 を参照する。

## スクリーンショットの考え方

[App Radar の記事の日本語抄訳（Repro Journal）](https://repro.io/contents/the-ultimate-guide-for-itunes-connect-screenshots/)
の分類では、ストアのスクリーンショットは次の 3 つの型に分かれる。

- ベーシック: アプリの画面をそのまま並べる
- **フィーリング指向**: 場面や背景の中にアプリの画面を置き、グラフィックを重ねて気分に訴える。
  使う場面の楽しさを見せながら、機能も説明する
- アーティスティック: 画面を使わず、イラストで世界観を見せる（ゲーム向け）

MissRirica はフィーリング指向で作る。Misskey の楽しさ（リアクション・絵文字・ゆるい空気）が
伝わる背景とグラフィックに、実際の画面を載せる。記事の指針から次を守る。

- 1 枚目が最も大事。数秒で興味を持ってもらえるかが決まる。Google Play では最初の 2 枚で決まる
- 1 枚に 1 つのメッセージ。キャプションは短く、画面を見なくても意味が通るようにする
- 効果は A/B テストで確かめる（`tracking/experiments.md`）

## 作り方

```bash
node marketing/screenshots/render.mjs            # captions.json の現行版を全サイズで描く
node marketing/screenshots/render.mjs --only 01  # 1 枚だけ
```

出力を確かめてから、`tracking/experiments.md` に「どの版をいつストアに出したか」を記録する。
