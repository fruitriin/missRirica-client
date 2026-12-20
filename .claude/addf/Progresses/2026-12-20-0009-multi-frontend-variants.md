# 進捗アーカイブ: Plan 0009 — マルチ frontend 同梱とバージョン切り替え

> 2026-12-20 に Progress.md から移した（計画ごとのアーカイブが 12-02 以降止まっていた分の切り分け）。

### 現在のタスク: Plan 0009 — マルチ frontend 同梱とバージョン切り替え

#### サブタスクチェックリスト

- [x] 項目1: ririca-統合.sh の flavor 対応（--base / --flavor、ririca-main-<flavor> 生成。別ベースへは squash merge でなく cherry-pick 方式）
- [x] misskey submodule にリモート io（MisskeyIO/misskey）/ mistems（mistems/mistems）を追加・fetch。2026 年の月次 latest 安定タグは 7 本（3.2/5.4/6.0/7.0/9.1/10.1/11.1）
- [x] flavor ビルドの導線: script/build-frontend-flavor.sh と build-all-flavors.sh（済み flavor スキップ・失敗スキップ・cherry-pick 後始末つき）
- [x] mistems flavor の統合・ビルド成功（fork ブランチ ririca-main-mistems を push 済み）
- [x] upstream 2026.11.1 flavor 成功（ririca-main-2026.11.1 push 済み）。**残: io と旧タグ 6 本はベース別コンフリクト（store-compliance / instance-origin-decouple）の手動解決が必要**
- [x] 項目2+3: build-shell.mjs の variant マップ化・言語間引き・絶対パス /vite/ → /vite/<flavor>/ の書き換え（vite base 焼き込み対策。1 variant 200MB → 37MB）
- [x] 項目4（自動分）: 台帳 frontendVariant・/api/meta からの自動推奨（MISTEMS/-io/近い版）・boot の variant 解決。**残: 手動上書き UI**
- [x] 退行ゲート: 2026.11.1 variant（既定）で従来どおり起動
- [x] 検証: ブラウザ E2E + iPhone 17 Pro で dev1 ログイン → mistems variant 自動選択 → MISTEMS frontend 起動を確認
- [x] lint・コミット・push・CLAUDE.repo.md 手順追記

#### 日記

##### 2026-12-01 21:30 — Plan 0009 着手
**やったこと**: 設計決め。flavor 成果物は `frontends/<flavor>/`（リポジトリ直下・gitignore）に退避して submodule のブランチ切替に耐える構成とした。
**今の見立て**: 並行で Plan 0007 セッションが TestFlight レーン（ビルド5）を実行中。`npm run sync` と xcodebuild は共有 DerivedData / public を触って衝突するため、レーン完了通知までは統合・fetch・スクリプト編集・frontend ビルド（misskey/ 内で完結）だけを進める。
**次の自分へ**: 今日の教訓: 同一チェックアウト並行時は sync↔xcodebuild の重なりが事故る（ハッシュ名ファイル消失）。build:frontend 中の www は触られても良いが、逆は駄目。
**気になっていること**: io / mistems ベースへの ririca/* squash merge のコンフリクト量が未知。多ければ flavor 別ブランチ分岐（Plan 記載の許容）に切り替える。

##### 2026-12-02 01:00 — fork 3本追加で 12/12 variant・www 380MB
**やったこと**: オーナー指示で tempura / taiyme / anatawa12 を統合・ビルド（anatawa12 は「upstream 追従だろう」という当方の見送り判断をオーナーが根拠付きで覆した — 実際 `-vrtl` の独自版番を持つ別物で、統合は全自動で通った）。判定テーブルに `-tempura` / `-vrtl` を追加。taiyme は素の upstream 版文字列を名乗るため version では判別不能（手動上書き UI の実装動機）。tempura は entrance 設定の独自 v-if に standalone 条件を合成。taiyme は 3.2 と同じ pnpm 10 系衝突 → 確立済み対処で解決。www は 12 variant で 380MB。スモーク: dev1 → mistems 自動選択 OK。
**次の自分へ**: 統合中の `git add -A`（resolve-flavor.py 内も）は untracked の fluent-emojis/ を gitlink として拾う。submodule の exclude は `.git/modules/misskey/info/exclude` に書くこと（misskey/.git はファイル）。tempura 統合ブランチの中間コミットに gitlink が1つ残っている（最終ツリーはクリーン、使い捨てブランチなので許容）。
**気になっていること**: www 380MB / ipa 推定 ~120MB。まだ許容内だが、variant がさらに増えるなら Plan 0010 の実需データで取捨選択を。

##### 2026-12-02 00:10 — Plan 0009: 9/9 variant ビルド完了・www 286MB
**やったこと**: 全9 flavor のビルドを完遂し build:shell で www 展開（286MB、1 variant 平均 ~32MB）。visitor/ログインとも dev1 → mistems variant 自動選択で起動することを再確認。io の実バージョンが `-mhq` サフィックスだったため判定正規表現を拡張。ビルドで踏んだ pnpm の罠: (1) pnpm 11 の ERR_PNPM_IGNORED_BUILDS は非ゼロ終了し、build 前の依存再検証（verify-deps-before-run）が内部 install で同じ理由で死ぬ → .npmrc で無効化。(2) pnpm 10.32 は package.json の ignoredBuiltDependencies と workspace の onlyBuiltDependencies の併存を衝突扱い → 3.2 ブランチで前者を削除。(3) 旧タグは fluent-emojis サブモジュールが必要（git submodule update --init fluent-emojis）。(4) tsgo/tsx の ENOENT は install 不完走による .bin 欠落のシグナル。
**次の自分へ**: 残: ランチャの手動上書き UI（select）、検証マトリクス（io/旧タグ variant の実起動）、TestFlight 乗せ（www 286MB で Archive 時間が伸びる）。fixup は ririca-main-2026.10.1 / -2026.3.2 に push 済み。
**気になっていること**: 旧タグ variant のブリッジ互換（accounts.ts の standalone 分岐は token-signin 新コミットが rebase で入っていない版がある → アカウントメニュー連携は 11.1/mistems のみ。必要なら各ベースへ追い cherry-pick）。

##### 2026-12-01 23:00 — Plan 0009 再開: 全9ベースの統合完了
**やったこと**: 残り7ベース（io + 旧タグ6本）の cherry-pick 統合を完了。既知コンフリクトのパターン解決を script/resolve-flavor.py + integrate-tag-flavor.sh に落とし、9.1/7.0/6.0/5.4 は全自動、3.2（about-misskey の寄付リンク・古い行形）と io（config.ts の lang 既定値・4ファイル文脈ずれ）は手動介入で解決。fork へ ririca-main-* 7本と base-* スナップショットを push 済み。既存アカウント・visitor の variant 自動判定（初回ブート時に detect して保存）も配線。
**今の見立て**: ビルドは build-flavor-only.sh（統合をやり直さない）で background 実行中。pnpm 11 の ERR_PNPM_IGNORED_BUILDS が非ゼロ終了する／pnpm-workspace.yaml を書き換えて switch を塞ぐ、の2罠をスクリプト側で吸収した。
**次の自分へ**: ビルド完了後: build:shell（9 variant）→ サイズ実測 → sim で mistems/既定の起動確認 → コミット。www が ~340MB になるので sync/xcodebuild の時間も伸びる点に注意。
**気になっていること**: 旧タグ variant（特に 3.2）はシェルの前提（__ririca ブリッジ・account 形式）との相性が未検証。起動マトリクスで洗う。

##### 2026-12-01 22:20 — 割り込み: インスタンス別ストレージ分離（オーナー指示・完了）
**やったこと**: bootApp にプロファイル入れ替えを実装。frontend の localStorage キー（ririca:* 以外）をインスタンスごとに `ririca:profile:<url>` へ退避・復元し、インスタンスが変わるときは IndexedDB を全削除（databases() 列挙 + idb-keyval 既定名フォールバック。同一インスタンス内の切替では保持）。容量超過時は他プロファイルを消して空ける。旧「instance キャッシュだけ消す」暫定対処を置き換え。Playwright E2E 3 ステップで退避→非漏えい→復元を確認（dev1 ⇄ localhost:3080）。Plan 0005 末尾の「IndexedDB 混線観察」もこれで決着。
**次の自分へ**: IDB は wipe 方式なのでインスタンス切替のたびに絵文字キャッシュ等を再取得する。体感が気になったら per-instance スナップショットへの格上げを検討。
**気になっていること**: プロファイルは localStorage クォータ（~5-10MB）内に同居する。インスタンス数が多い使い方で逼迫したらエヴィクションの通知 UI を検討。

##### 2026-12-01 21:50 — 機構を縦に通した（mistems + 2026.11.1 の 2 variant）
**やったこと**: チェックリスト前半を完遂。踏んだ罠2つ: (1) 別ベースへの squash merge は develop 差分全体を持ち込む → cherry-pick 方式へ転換。(2) vite の base '/vite/' が JS 内に絶対パスで焼き込まれ CSS preload が 404 → variant 配下の全テキストで '/vite/' → '/vite/<flavor>/' 書き換えで解決（fork 変更ゼロ）。
**今の見立て**: 機構は完成。io と旧タグ 6 本は U ブランチのベース別コンフリクト解決который本質作業（rerere を効かせつつ 1 ベースずつ）。
**次の自分へ**: 残作業は (a) io / 旧タグの統合コンフリクト解決 → build-all 再実行 (b) ランチャの手動上書き UI (c) 検証マトリクス (d) TestFlight 乗せ。コンフリクトは store-compliance と instance-origin-decouple に出る。
**気になっていること**: 複数 variant で www が 75MB+（9 variant で ~340MB 見込み）。ストア上限は問題ないが CI/転送時間に効く。


