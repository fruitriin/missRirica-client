---
name: sentry-check
description: MissRirica の Sentry（組織 riins-workspace-cp / プロジェクト missririca）を読む・整理する手順。「Sentry チェックして」「エラーを見て」「この issue の原因は」と言われたとき、issue の解決・アーカイブ・フィルタの更新を判断するとき、variant のソースマップを上げる・上げ直すとき、スタックの行がずれて読めないとき、版の不一致の扱い（variant を足すかどうか）を決めるときに使う。
---

# Sentry チェックとソースマップ

CLAUDE.repo.md の Sentry の節を 2026-12-22 に切り出したもの。

## 接続と認証

- MCP: `.mcp.json` にホスト型 `https://mcp.sentry.dev/mcp/riins-workspace-cp/missririca`
  （このプロジェクトに限定）を登録してある。認証は OAuth で、**オーナーが Claude Code の
  `/mcp` から sentry を選んでブラウザでログインする**（トークンはファイルに書かない）。
  issue・イベント・スタックトレースの検索と参照、トリアージ（解決・担当）、ドキュメント検索ができる。
  Seer（AI の原因分析・修正案）は有料プランの機能で、無料の Developer プランでは使えない
- CLI: 新しい Sentry CLI（npm の `sentry`。旧 `@sentry/cli` の後継）を devDependency に入れてある。
  `npx sentry issue list` / `issue view <ID>` / `event view` / `release create|finalize` /
  `sourcemap upload` など。組織・プロジェクトの既定値はリポジトリ直下の `.sentryclirc`
  （トークンなし）から読む。認証は**オーナーが `npx sentry auth login`（OAuth デバイスフロー）
  で行い**、資格情報は `~/.config/sentry/cli.db` に保存される。CI では環境変数
  `SENTRY_AUTH_TOKEN`（組織トークン `sntrys_...`）で渡す。`.sentryclirc` にトークンを書かない

## チェックの進め方（2026-12-06 時点の運用をまとめたもの）

- 報告では、issue 番号ごとに「何のエラーか」を一言添える（番号だけではオーナーが中身を思い出せない）
- 各イベントの release を必ず見る。同梱（`missririca@2.0.x`）か OTA（`+ota.…`）か、修正の前か後かで扱いが変わる。
  タグ `variant`・`server_host`・`server_version`・`token_kind`（native / miauth / manual / visitor）・`kind`・`layer`（出どころ: frontend / shell / native / unknown）・`screen`・`shell_rev`（版名の n。シェルの更新の番号）で切り分ける。
  通信の失敗は `network_host`・`network_endpoint`（最後に失敗した通信のパス）・`network_scope`（one-endpoint なら特定の API だけ、many-endpoints ならサーバーに届かない）で、どの API かを見る（Plan 0015）
- 扱いは 4 つ。直したら次の版で解決（`issue resolve <ID> --in missririca@<版>`。その版のイベントが届いて release ができるまでは失敗する）、
  MissRirica で直せない・直さないものはアーカイブ、原因が一過性（オフライン・裏での起動）なら解決、判断がつかないものは観察として残す
- Misskey 本体の画面の不具合は、本家への Issue の下書きを `docs/upstream/` に置く（起票はオーナー）

## フィルタの更新

- **Sentry チェックをするときは、毎回フィルタの更新を検討する**（2026-12-04 オーナー指示）。
  issue を読んで原因を見立てたら、MissRirica では直せない・直さない報告が混ざっていないかを見て、
  フィルタで落とすかどうかを判断し、結果を報告に書く（「フィルタの更新なし」もその旨を書く）。
  - 候補になりやすいもの: 利用者のスクリプト（AiScript のプラグイン・Play）の実行時エラー、
    設定画面からのテスト送信、Misskey 本体の画面のエラーで同じものが繰り返し来るもの、開発中の端末からの報告
  - 落とす場所は 2 つある。**端末側**は `src/shell-sentry/entry.js` の `beforeSend`
    （送る前に捨てる。シェルの JS なので OTA で配れる）。**Sentry 側**は受信フィルタや issue の無視・解決（CLI / MCP）。
    報告を減らしたいなら端末側、記録は残して通知だけ止めたいなら Sentry 側を選ぶ
  - **フィルタや直しを提案する前に、配信前のシェルの変更（TODO の「次のシェルの OTA に入れるもの」のブランチ。例: shell-next）を見る**。
    `git log --oneline 2.0..shell-next` と `git log shell-next --grep <issue 番号>` で、その issue がもう直してあるかを確かめる。
    直してあれば、その issue は「次のシェルの OTA で止まる」と報告する（2027-01-01、MISSRIRICA-34 で 12-30 の直しと同じものを作り直した）
  - シェルの変更は 2.0 に直接コミットしない。配信の直前まで次のシェルの OTA のブランチに積む（2.0 に入れると variant-watch がシェルの更新として止まる）
  - フィルタは原因を隠す。MissRirica の不具合の可能性がある報告（シェル・ブリッジ・variant の同梱の問題）は落とさない。
    **Sentry 側の解決・アーカイブ**（記録が残る操作）と、明白なノイズ（開発端末・AiScript プラグイン・テスト送信など）の整理はオーナーの指示を待たずに進めて事後報告する。
    **端末側 `beforeSend`（`src/shell-sentry/entry.js`）に新しい除外ルールを足すとき**だけ、原因を隠すおそれがあるためオーナーに事前提案してから行い、何を落としたかと理由をコメントに残す（2027-01-01 オーナー方針）

## 版の不一致と variant の方針

- **版の不一致（`[版の不一致] 同梱されていないサーバーのバージョン`）を見かけたら、variant を積極的に足す**（2026-12-06 オーナー方針）。
  必要な端末にしか配らない（OTA で使う variant だけを取りに行く）ので、作らない理由はない
  - fork（版の文字列に独自の接尾辞がある、`/api/meta` の repositoryUrl が本家以外）は、**1 サーバーしか見えなくても** variant を作る。
    手順は add-frontend-variant スキル。判定の規則（`script/variant-rules.json`）とテスト（`test/shell/variant-select.test.mjs`）も足す
  - 同じ `script/variant-rules.json` の `labels`（利用者に見せるサーバーの名前の表）にも代表のサーバーを足す（シェルのコードには表を持たないので、足してもアプリの更新の番号 n は上がらない）
  - fork の新しい版（例: io の `-io.3r` と同梱の `-mhq.3q`）なら、その variant を作り直す
    （io は番号だけの差でも都度作り直す。画面に変更の無い版を一覧で同じ扱いにする案は、端末では判定できず利用者への版の不一致の知らせも消せないので採らない。2026-12-14 オーナー判断）
  - 本家の版で同梱が近い版に落ちるだけなら、動いていれば記録として残す。近い版の frontend がそのサーバーに無い API を呼んで
    壊れている（例: 2024.11.0 のサーバーで `notes/show-partial-bulk`）なら、オーナーの指示を待たずに影響を受ける他サーバーを洗い出し、
    **他サーバーが退行しない（むしろ近い版になる）と確認できれば本家のタグの variant を作って配る**。退行のおそれや判断が割れる場合だけオーナーに提案する（2027-01-01 オーナー方針）
  - **Sharkey・Calckey 系（Firefish・Cluckey など）も対象に含める**（2026-12-22 オーナー指示）。`ririca/*` は本家の `packages/frontend` 向けで、そのまま当たるとは限らない。
    Calckey 系は `script/flavors.json` に `kind: calckey` で登録し、`node script/build-calckey-flavor.mjs <flavor> --integrate` で作る（Plan 0018 の Cluckey が例）。
    variant-watch は自動では作らず「確認が必要」として見送るので、手で作る
  - それ以外の Misskey でない実装は対象外。版の文字列でも repositoryUrl でも区別できない fork（本家と同じ版を名乗るもの）も作らない
  - **ふだんの対応は `node script/variant-watch/run.mjs run` 1 本で行う**（Plan 0010、variant-watch スキル）。版の不一致の収集・分類・作り直し・新しい fork の追加・確かめ・
    fork への push・2.0 へのコミット・OTA の production までを進め、「確認が必要なもの」だけ見送って報告する。毎日 13:00 にスケジュールタスク `missririca-variant-watch-call`（`~/.claude/scheduled-tasks/`）が実装セッション（local_68f15731-d52e-42ce-a96f-8256f3a06eb0）へ `/variant-watch` を依頼する（2026-12-19 作成）。
    手で variant を作るのは、variant-watch が「確認が必要」として見送ったもの（tarball だけの fork・サーバーの版に当たるタグが fork に無いもの・ソースや base を探す必要があるものなど）を片付けるときに限る。
    そのうち Claude が確認できるもの（variant-watch スキルの「Claude が片付けるもの」）は、オーナーの指示を待たずに調べ、問題が無ければ作って配る
  - variant-watch の状態は `node script/variant-watch/run.mjs status`（鍵・段・作るもの）、記録は `~/.cache/missririca-variant-watch/`
    （`state.json`・`history.json`・`logs/<runId>/`・`reports/<runId>.txt`）で見る。対象外の実装として除外したサーバーは `script/variant-watch/ignore.json`

## variant のソースマップ

- **ソースマップの欠損・ずれ（`js_invalid_sourcemap_location` や未アップロード）を見つけたら、オーナーの指示を待たずに修復・アップロードまで完了して事後報告する**（JS の中身を変えないため利用者への影響がなく、論点がない。2027-01-01 オーナー方針）
- variant のソースマップ（スタックが `packages/frontend/src/...` の行で読める）:
  1. variant のビルド（`build-frontend-flavor.sh` / `build-flavor-only.sh`）が
     `FRONTEND_SOURCEMAP=hidden` で vite を動かし（fork `ririca/standalone-frontend` 1af08029d2。
     このコミットを含まないベースではマップが出ず、以降は自動でスキップされる）、直後に
     `script/collect-sourcemaps-step.fish` が言語別バンドル（locale inliner の出力）に合わせた
     マップを `frontends/<flavor>/_sourcemaps_/` に取り出し、built からは .map を消す
  2. `npm run build:shell -- --sourcemaps` で www を組むときに `/vite/` → `/vite/<flavor>/` の書き換え分の列のずれを
     マップに反映し、配信する .js と .map の組を `sourcemaps/<flavor>/` に書く（www には .map を入れない。`--sourcemaps` を付けない通常の `build:shell` では古いマップ誤送信防止のため対象 flavor の `sourcemaps/<flavor>/` を掃除する）
  3. `node script/upload-sourcemaps.mjs [<flavor>...]` で Sentry に上げる。release は
     `missririca@<package.json の version>`、URL は `app:///vite/<flavor>/<lang>/<hash>.js`
     （`src/shell-sentry/entry.js` の rewriteFrame が iOS・Android・Web の URL をこの形にそろえる）。
     **package.json の version を上げたら上げ直す**（リリース名で突き合わせるため）
  - **ストアのビルドの同梱分は `sync:store*` が自動で上げる**（2026-12-16 から）。`build:shell:store` は `--sourcemaps` 付きで
    同梱する variant（`script/bundled-variants.json`）の `sourcemaps/<flavor>/` を作り、`sync:store`・`sync:store:ios`（fastlane の `ios beta`）・
    `sync:store:android` の最後の `npm run sourcemaps:store`（`upload-sourcemaps.mjs --store --optional`）が `missririca@<package.json の version>` に上げる。
    上げる前に `sourcemaps/<flavor>/` の .js が `www/vite/<flavor>/` と同じ中身かを確かめ、違えば上げない。
    Sentry の認証が無い・上げられないときは警告だけ出してビルドは止めない（あとで `npm run sourcemaps:store` を単独で実行し直す。
    ただし www を作り直す前に）。手元の確認だけで sync:store を使うときは `RIRICA_SKIP_SOURCEMAP_UPLOAD=1` で上げない。
    OTA の版（`+ota.…`）の分は従来どおり `ota-publish.mjs --sentry`。2.0.4 のストアのビルドの分は上がっていなかったので（2.0.3 までは手で上げていた）、
    2.0.4（iOS 29・Android 20007）の分は 2026-12-16 にビルド時のスナップショット（worktree の frontends.copy-20261210）から上げ直した
  - **マップの細かさは variant のビルドの rolldown の版で決まる**: rolldown 1.0〜1.1 系（io・nijimiss・2026.5.4〜2026.7.0）は、
    `renderChunk` がネイティブの `RolldownMagicString` を返すと（frontend-builder の `pluginRemoveUnrefI18n`）マップの解像度が約 1/10〜1/20 に落ち、
    `names` も空になる（1.2.16・1.3.4 では落ちない。2026-12-16 に rolldown 1.1.5 を直接動かして再現）。スタックの行がずれて見えるのはこのため。
    その plugin が JS の magic-string で `{ code, map }` を返すようにすれば 1.1.5 でも細かいマップになる。
  - **vite 7 系（rollup）のベースはマップが空になる**（2025.12.2・2026.3.2・cherrypick・haibala・signalsky・taiyme・yodangang。
    ワーカー〔draw-blurhash など〕のマップだけが中身を持ち、ほかは `sources: []`。Sentry では Debug ID は当たるが `js_invalid_sourcemap_location`、MISSRIRICA-9M）。
    原因は本家のプラグイン `UnwindCssModuleClassName`（`packages/frontend/lib/rollup-plugin-unwind-css-module-class-name.ts`）の astring 版で、
    `renderChunk` が全チャンクを astring で作り直したコードだけを返し map を返さないため、rollup が SOURCEMAP_BROKEN としてチャンクのマップを丸ごと空にする
    （vite 8 への更新〔本家 #17289〕で magic-string 版に変わるまでの版。2026-12-30 に rollup 4.68 で再現し、taiyme を直してビルドして確かめた）。
    同じ astring 版を rolldown で使う hataskey は、マップは出るが作り直し前の位置のままでずれる。
    fork の直し（作り直す前の AST に位置を付けて astring にマップを書かせ、`{ code, map }` を返す。出力するコードは変わらない）を
    これらの variant に cherry-pick してビルドし直す。直しは出力する JS を変えないので、配信済みの JS のままマップだけを差し替えることもできる:
    1. `RIRICA_FRONTENDS_DIR=<別の場所>` を付けてビルドする（付けないと退避の段が `frontends/<flavor>/` を消し、配信済みの JS〔Debug ID 入り〕が無くなる）。
       **CherryPick 系（cherrypick・yodangang・hataskey）は `git rev-parse HEAD` をコミットの ID として JS に埋め込む**ので、直しをコミットするとチャンクのハッシュが全部変わる。
       配信済みの ririca-main-<flavor> を HEAD にしたまま `git cherry-pick --no-commit` で作業ツリーにだけ当ててビルドする
    2. 全言語の JS が、`frontends/<flavor>/_frontend_vite_/` の JS から末尾の Debug ID の snippet と `//# debugId=` の行を除いたものと一致するかを確かめる。
       1 本でも違えば止める（`inject-debug-ids.mjs` は JS とマップの対応を確かめないので、ずれたマップが旧 Debug ID で上がる）。
       `manifest.json` は fluent-emojis への相対パスがビルドした場所で変わるので、そこだけそろえて比べる
    3. variant-watch の鍵を取り、`frontends/<flavor>/_sourcemaps_/` を新しいマップと入れ替えて
       `node script/inject-debug-ids.mjs frontends/<flavor> --frontends-in-place` を実行する（JS に入っている ID をマップに写す。JS は変わらない）。
       入れ替えでは、新しいビルドで出なかった中身の無いマップは前のものを残し、今の JS に Debug ID が無い（前のビルドでマップを取り出さなかった）JS の新しいマップは入れない
       （入れると inject が JS に ID を足して JS が変わる）。入れ替えの前後で JS と `debug-ids.json` が変わらないことを確かめる
    4. `npm run build:shell -- --sourcemaps` のあと `upload-sourcemaps.mjs <flavor>` で上げる（JS の OTA の配信はし直さなくてよい）。
       www/ を対象の variant だけで組み直さないよう、`--out`・`--sourcemaps-dir` を別の場所にして `--variants` で絞り、`upload-sourcemaps.mjs --sourcemaps-dir` で上げる
    2026-12-30 に 8 本（taiyme・2025.12.2・2026.3.2・haibala・signalsky・cherrypick・yodangang・hataskey）をこの手順で差し替えた（JS はすべて一致）。
    直しのコミットはそれぞれの ririca-main-<flavor> の先頭に積んであるので、variant-watch の作り直し（手直しの積み直し）でも引き継がれる
    データだけのチャンク（テーマの JSON5 など）のマップは、どの版でも vite の時点で空になる。`collect-frontend-sourcemaps.mjs` は空のマップを取り出さず、
    scripts/ のマップの半分以上が空なら警告する
  - 確かめ方: Web（dev-server）でエラー報告をオンにし、**localStorage の `ririca:sentryDevReports` を `'on'` にして**
    （開発・検証の環境〔environment が web、接続先が localhost・*.localhost・*.orb.local、iOS シミュレータ・Android エミュレータ〕からの報告は
    既定で送らない。`src/shell-sentry/noise-filter.js` の isDevEvent）frontend のコードの中で例外を起こし、
    `npx sentry issue view <ID>` のスタックが `../../../packages/frontend/src/stream.ts:30` のように
    元のファイルと行（ソースの抜粋つき）で出ることを見る。試験の issue は `npx sentry issue resolve <ID>`
