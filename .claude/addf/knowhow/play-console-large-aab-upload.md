---
title: Play Console に Chrome 拡張経由で大きな AAB を上げる（分割して渡し、ページ内で結合）
created: 2026-12-05
last_verified: 2026-12-05
depends_on: []
status: active
---

# Play Console に Chrome 拡張経由で大きな AAB を上げる

## 発見した知見
- Claude in Chrome の file_upload は 1 回の呼び出しで合計 10.4MB まで。browser_batch に複数の file_upload を
  入れると**バッチ全体で合算**されて断られるので、1 回 1 ファイルで呼ぶ
- Play Console のリリース作成画面には、最初は input[type=file] が DOM に無い（「アップロード」ボタンの
  クリックで作られて click() される）
- 手順（2026-12-04 と 12-05 の 2 回成功、178MB を 17 分割）:
  1. `split -b 10m app-release.aab part_` で分割し、`shasum -a 256` で元の値を控える
  2. ページに収集用の input を足す（change で `window.__rc.push(...files)`、`value=''` で空ける）。
     find で ref を取り、part を 1 つずつ file_upload する
  3. 名前順に並べて `new File([new Blob(parts)], 'app-release.aab')`、crypto.subtle の SHA-256 が元と一致するか確かめる
     （ハッシュ文字列をそのまま返すと拡張に「Base64」として伏せられるので、比較結果の true/false を返す）
  4. `HTMLInputElement.prototype.click` を一度だけ差し替え、type=file なら DataTransfer で File を入れて
     input / change を投げる → 「アップロード」ボタンを click()
  5. 収集用の input を消す。処理（配信用の最適化）が終わるとリリース名に「<versionCode> (<versionName>)」が入る
- 「リリースでエラーが検出されました」の見出しは警告 1 件（ネイティブのデバッグシンボル未アップロード）でも出る。
  中身を開いて送信できるか確かめる
- 保存後は「公開の概要」で「N 件の変更を審査に送信」。管理対象の公開がオフなので、クイック チェック（約 14 分）の後に
  自動で審査へ回り、承認されると即公開される

## プロジェクトへの適用
- Play Developer API のサービスアカウントの鍵を使わない運用の間は、この手順で製品版を出す
- 送信前に OTA の hold（`config --remote --hold android:<versionCode>`。**1 回に 1 プラットフォーム**ずつ指定する。
  `ios:27 android:20006` を並べると後ろが落ちた）を入れておく

## 注意点・制約
- 分割片は scratchpad に置く（約 180MB）。削除がクラシファイアに止められることがあるので、残ったらそのままにする
- 横スクロールが起きて座標クリックがずれることがある。チェックボックスは find の ref で操作すると確実

## 参照
- `.claude/addf/Progress.md` 2026-12-04 13:30 / 2026-12-05 の日記
