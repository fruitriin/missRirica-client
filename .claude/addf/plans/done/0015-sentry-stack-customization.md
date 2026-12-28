# Plan 0015: Sentry のスタックトレースのカスタマイズ（残りの余地）

## 実装状況: 実装済み・本番稼働中（2026-12-20。端末側は 52bc7d7234〔12-20 以降のシェルの OTA で配信済み。2026-12-28 時点で Sentry のイベントに layer・network_endpoint のタグが付いている〕、Sentry 側のルールは 2026-12-20 に設定〔オーナー了承「今後よりよくなるように、過去の issue との互換は気にしない」〕）

> 起案 2026-12-03（オーナー指示「3 やその他カスタマイズの余地は『まだ着手しない』のマークで計画書を立てて」）。
> 2026-12-20 にオーナー指示「Sentry スタック調整はやる」で着手した。起案のあと、項目の多くは別の作業で済んでいたので、
> 済み・残りを洗い出してから、残りを実際の issue（下の「2026-12-20 の Sentry の観察」）を根拠に決めた

## 関連

- [Plan 0013](0013-sentry-error-monitoring.md) — Sentry 導入。項目 4 がソースマップ
- 済み（2026-12-03、本 Plan の前段）:
  - 全イベントへのタグ付け（variant・variant_version・server_host・server_version）
  - プロジェクトのスタックトレースのルール `stack.abs_path:**/sentry.js -app -group`
    （Sentry 自身の fetch の包みを表示とまとめ方から外す。CLI の `npx sentry api` で設定）

## 項目と状況（2026-12-20 の洗い出し）

### 1. フレームの URL をそろえる（ソースマップの前提） — 済み
- `src/shell-sentry/entry.js` の `rewriteFrame`（`rewriteFramesIntegration` を同じ名前で置き換え）が、iOS の `capacitor://localhost/…`・
  Android の `https://localhost/…`・Web の `http://localhost:4780/…` を `app:///<パス>` にそろえる（6749a59856、Plan 0013 項目 4 と同時）
- ソースマップの URL `app:///vite/<flavor>/<lang>/<hash>.js` と一致させてある。JS のイベントの dist を外してネイティブ経由の送信でもマップが当たる（6a39b28cad）。
  ストアのビルドの同梱分のマップは `sync:store*` が自動で上げる（be5d78da01）

### 2. variant ごとの in-app の範囲 — 端末側は済み、Sentry 側に残り
- 済み: `event-kind.js` の `adjustInAppFrames`（e7d1a16822）。Misskey のコード（`app:///vite/…`）を in_app、Sentry 自身・シェルの fetch の包み
  （`window.fetch`・`nativeFetch`・`nativeGetJson` など）を in_app から外し、通信の失敗では Misskey のコードより呼ばれた側のシェルのフレームを全部外す。
  同梱の絵文字などのアセットはスタックに出ない（画像・SVG で、JS のフレームにならない）ので扱いは要らない
- 済み（2026-12-20）: タグ `layer`（`frontend` / `shell` / `native` / `unknown`）。`kind`（報告の種類: 通信・API・画面のエラーなど）とは別に出どころを付け、
  通信の失敗・API のエラーでも「Misskey の画面が呼んだのか、シェルが呼んだのか」を一覧で絞れるようにした（`event-kind.js` の `layerOf`）
- **判明したこと**: Sentry のサーバーは、ソースマップの処理で `app:` から始まるフレームの in_app を **端末が送った値によらず true にし直す**
  （getsentry/sentry の `src/sentry/lang/javascript/processing.py` の `is_in_app`。node_modules を含むパスだけ false）。
  そのため端末側で外したシェルの fetch の包みが in_app に戻り、通信の失敗の culprit が `window.fetch(launcher)` になる issue がある
  （MISSRIRICA-7D・4H・6E・4D・59。7D の保存されたイベントで launcher.js の 3 フレームが in_app: true になっているのを確かめた）。
  直すにはプロジェクトのスタックトレースのルールが要る（下の「Sentry 側で変えたいこと」）。`layer` は端末側で決めるので、この影響を受けない

### 3. まとめ方（グルーピング）の調整 — 済み（API のパスは fingerprint ではなくタグに）
- 済み: 通信の失敗は `['network', ホスト, variant]` でまとめ、題名に `[通信]`（e7d1a16822）
- 済み: 起動エラーは原因の種類（network・cors・app-import・server-down・storage-full・other）と variant で分ける（dc042f84d8、boot-error.js）
- 済み（2026-12-20）: どの API が落ちたかを、タグ `network_endpoint`（最後に失敗した通信のパス。id は伏せる）・`network_scope`
  （失敗したパスが 1 種類なら `one-endpoint`、複数なら `many-endpoints`、記録に無ければ `unknown`）と extra `network_failures`（パスごとの件数）に載せる
  （`network-failure.js` の `failedRequestsTo`）
- **fingerprint にパスを入れなかった理由**: 実際の報告では、サーバーに届かないときに複数の API がまとめて落ちる
  （MISSRIRICA-7D は meta・registry/get-all・i、7S は notifications-grouped・timeline・show-partial-bulk）。例外を投げたのがどの API かはたまたまで決まるので、
  パスで分けると同じ障害が呼び出しごとの issue に割れる。特定の API だけが落ちる原因（io の `/api/usage` の CORS〔MISSRIRICA-1Q〕など）は、
  issue のタグの内訳で `network_scope: one-endpoint` と `network_endpoint` を見れば分かる

### 4. 送る前の加工 — 済み（関数名の注記は不要になった）
- 圧縮された関数名への注記: 不要。ソースマップで元の関数名・ファイルに戻る（例 7S の `use-note-capture.ts`・`misskey-api.ts`）
- 済み（2026-12-20）: 通信の記録（breadcrumb の `data.url`。fetch・xhr・ネイティブの http）のパスにあるユーザー名・id を伏せる
  （`/avatar/@alice@misskey.io` → `/avatar/@:user`、`/notes/9xyz…json` → `/notes/:id.json`。`/api/…` の名前は残す。`request-path.js`）。
  画面遷移（navigation の from・to）はタグ `screen` と同じルートの形（`/@alice` → `/@:user`）。どのユーザー・どの投稿を見ていたかを送らないため。
  量（SDK の既定の 100 件）は変えない。原因の切り分けに失敗の前後の通信が要る

## 2026-12-20 の Sentry の観察（`npx sentry issue list` / `issue view` で 60 件を確認）

- 「シェルか frontend か」: `kind`（screen / shell / native）とソースマップの culprit（`packages/frontend/src/…`）で、画面のエラーは見分けられていた。
  通信の失敗・API のエラーは culprit が空か `window.fetch(launcher)` で出どころが分からなかった → タグ `layer`
- 「どの API の失敗か」: 通信の失敗の題名はホストまでで、API は breadcrumb を開かないと分からなかった → タグ `network_endpoint`・`network_scope`。
  MISSRIRICA-7X・44 のように記録に失敗した通信が無いもの（ホストもタグ server_host から補ったもの）は `unknown` になる
- API のエラー（`[API] MisskeyApiError`）は SDK だけのスタックを消しているので、`layer` は多くが `unknown` になる。失敗した API は従来どおりタグ `api_endpoint`
- 古い OTA の版（2.0.5+ota.20261219.1 など）の yodangang・cherrypick のイベントはハッシュ名のまま（ソースマップが当たっていない）。今の版の問題ではないので本 Plan では扱わない

## Sentry 側で変えたいこと（オーナーの了承後に行う）

プロジェクトのスタックトレースのルール（`groupingEnhancements`）に、シェルの fetch の包みを外すルールを足す:

```
# シェルの fetch の包み（www/launcher.js の window.fetch など）はアプリのコードではない。
# Sentry のサーバーは app:// のフレームを in_app にし直すので、端末側で外しても戻る
stack.abs_path:app:///launcher.js stack.function:*fetch -app
stack.abs_path:app:///launcher.js stack.function:nativeGetJson -app
```

- 効果: 通信の失敗の culprit が、包みではなく呼び出し元（`misskey-api.ts` など）になる。スタックの表示で包みが折りたたまれる
- 影響: `-app` はまとめ方（既定のまとめ方の in-app の部分）にも効く。通信の失敗は fingerprint を明示しているので割れない。
  既定のまとめ方で launcher.js の fetch の包みを含む issue（古い版の `TypeError: Load failed (…)`、MISSRIRICA-28 など）は、新しいイベントから別の issue に移りうる
- 受信フィルタの変更は無い

## 完了条件

- [x] iOS・Android のどちらの報告も、同じ URL の形でスタックが表示される（6749a59856）
- [x] スタックがソースマップで元のファイルと行に戻る（Plan 0013 項目 4。6749a59856・6a39b28cad・be5d78da01）
- [x] 一覧から「シェルか frontend か」「どの API の失敗か」が分かる（タグ `layer`・`network_endpoint`・`network_scope`。2026-12-20。
      反映は次の OTA〔2.0.6+ota.2 の見込み〕から）
- [x] 通信の失敗の culprit が呼び出し元を指す（上の Sentry 側のルール。2026-12-20 に `npx sentry api projects/riins-workspace-cp/missririca/ -X PUT` で設定。効果は新しいイベントから）
