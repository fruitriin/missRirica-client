# Knowhow Index

> 自動生成。`/addf-knowhow-index reindex` で再生成できる。鮮度は 2026-12-22 の時点（🟢 60 日以内 / 🟡 180 日以内 / 🔴 180 日超か depends_on のファイルが無い）。

## MissRirica: アプリ・配布

| 鮮度 | ファイル | 要約 | キーワード |
|---|---|---|---|
| 🟢 2026-12-02 | [capacitor-7-xcode27-pitfalls.md](capacitor-7-xcode27-pitfalls.md) | Capacitor 7 の罠（SPM 小文字化バグ・UIScene 必須化・Package.swift 再生成・ATS・Android SDK ルートの不一致） | Capacitor, SPM, CocoaPods, pod シム, UIScene, SceneDelegate, deployment target, cap sync, swift-tools-version, ATS, localhost, Android SDK, avdmanager, sdkmanager, openjdk@21, adb reverse |
| 🟢 2026-12-18 | [capacitor-updater-self-hosted.md](capacitor-updater-self-hosted.md) | @capgo/capacitor-updater 9 の自前運用（manifest 方式の差分更新・next は裏に回ったときに切り替わる・ロールバック・builtinMinimum の版の比べ方・iOS は APFS 複製で Android は実コピー・空き容量チェックの手当て・署名と暗号化の形式と鍵の固定・端末ごとの manifest・getFailedUpdate・addListener の罠・配り先の CDN と Cache Rule・版名の形 ota.<n>.<m> と新旧の並び・シェルの指紋） | Capacitor Updater, capgo, OTA, ライブアップデート, manifest, ota-builtin-hashes.json, notifyAppReady, next, reset, appReadyTimeout, builtinMinimum, semver, APFS, clonefile, checkDiskSpace, publicKey, session_key, privateEncrypt, AES-128-CBC, patch-package, getFailedUpdate, autoDeletePrevious, R2, 内容アドレス, wrangler dev, ririca-cdn, Cache Rule, cf-cache-status, 版名, shell.hash, ota.<n>.<m> |
| 🟢 2026-12-01 | [fastlane-testflight-ios-distribution.md](fastlane-testflight-ios-distribution.md) | fastlane による TestFlight 配布の知見（共有スキーム必須・agvtool 不使用の採番・export_xcargs 認証・aps-environment 検証・Ruby 4.0 動作）。「distributed」表示はグループ紐付けを保証しない・契約未同意エラーの反映遅れ・api_key_path の環境変数衝突（wasurenainder から移植） | fastlane, TestFlight, gym, pilot, export_method, app-store, ASC API キー, 自動署名, export_xcargs, agvtool, CURRENT_PROJECT_VERSION, aps-environment, codesign, entitlements, MARKETING_VERSION, bundler, vendor/bundle, Beta Group, groups, asc, required agreement, api_key_path |
| 🟢 2026-12-05 | [play-console-large-aab-upload.md](play-console-large-aab-upload.md) | Play Console に Claude in Chrome 経由で大きな AAB を上げる（分割して渡し、ページ側で 1 つのファイルに戻す） | Play Console, AAB, Claude in Chrome, file_upload, 分割, DataTransfer, versionCode, 内部テスト |
| 🟢 2026-12-03 | [android-emulator-adb-operations.md](android-emulator-adb-operations.md) | Android エミュレータを adb で操作する（avdmanager の hw.keyboard=no・input text の途切れ・dumpsys notification での通知検証・Firebase CLI でできること。wasurenainder から移植） | Android, エミュレータ, AVD, adb, hw.keyboard, show_ime_with_hard_keyboard, input text, dumpsys notification, am start, google_apis_playstore, firebase-tools, apps:sdkconfig, SHA-1 |

## MissRirica: frontend・通知・運用

| 鮮度 | ファイル | 要約 | キーワード |
|---|---|---|---|
| 🟢 2026-12-03 | [misskey-standalone-frontend.md](misskey-standalone-frontend.md) | Misskey frontend の standalone 配信（index.html 自作・manifest 解決・2行パッチ）とローカル検証環境。Phase 1 で Capacitor WebView 実証・orb-dev ログイン手順を追記 | standalone, instance_url, config.ts, apiUrl, wsOrigin, manifest.json, boot.js, CORS, トークンログイン, localStorage account, ローカルインスタンス, corepack, Phase 0, Capacitor WebView, orb-dev-server, devN.localhost, orbdevadmintoken |
| 🟢 2026-12-19 | [variant-watch-automation.md](variant-watch-automation.md) | variant の作り直しを無人で完走させる（misskey/ の git worktree で rerere を共有・RIRICA_FRONTENDS_DIR と view で本体の frontends/ に混ぜない・統合の入力待ちを終了コード 3 に・分類の要点・書き足すデータをテストに使わない） | variant-watch, Plan 0010, 版の不一致, git worktree, rerere, rr-cache, RIRICA_NONINTERACTIVE, RIRICA_TARGET_BRANCH, RIRICA_FRONTENDS_DIR, frontends.bak, 再開, 巻き戻し, 鍵, nodeinfo, repositoryRules, sameServerVersion |
| 🟢 2026-12-18 | [webpush-fcm-relay.md](webpush-fcm-relay.md) | WebPush→FCM 中継（Workers）の実装知見（RFC 8291 復号・dev http の VAPID 制約・CORS・Capacitor.Plugins・エミュレータ E2E） | WebPush, RFC 8291, aes128gcm, HKDF, FCM, HTTP v1, service account, Cloudflare Workers, KV, CORS, VAPID, sw/register, 410, Capacitor.Plugins, google_apis |
| 🟢 2026-12-04 | [push-delivery-debugging-and-sentry.md](push-delivery-debugging-and-sentry.md) | 通知が届かないときの切り分け（relay tail・idevicesyslog・Misskey の 2 秒既読判定）と NSE・Sentry 組み込みの要点。APNs キーの環境の範囲・シミュレータの通知許可・秘密の値を出さない診断（wasurenainder から移植） | push, 既読, readNotification, idevicesyslog, wrangler tail, NSE, UNNotificationAttachment, WebP, INSendMessageIntent, PWA, Web Push, Sentry, @sentry/capacitor, esbuild, fingerprint, BadEnvironmentKeyInToken, APNs キー, simctl uninstall, content-available, 通知タップ, notificationActionPerformed, LaunchNotificationBuffer, ririca_open |

## シェル・レビューの一般知見

| 鮮度 | ファイル | 要約 | キーワード |
|---|---|---|---|
| 🟢 2026-12-03 | [macos-shell-pitfalls.md](macos-shell-pitfalls.md) | macOS のシェルの罠（zsh は引用符なしの変数を単語に分けない・bash 3.2 の日本語隣接 unbound variable・fastlane の sh は /bin/sh でプロセス置換不可） | zsh, 単語分割, "$@", glob, bash 3.2, /bin/bash, unbound variable, set -u, fastlane, sh, /bin/sh, プロセス置換, パイプ, 終了コード |
| 🟢 2026-12-03 | [review-during-concurrent-edits.md](review-during-concurrent-edits.md) | レビューエージェントの実行中に対象のファイルを書き換えない（結果が古くなり、どの状態に OK を出したか残らない。wasurenainder から移植） | レビュー, セキュリティレビュー, 並行編集, worktree, 監査の記録 |

## Claude Code の設定・hooks・権限

| 鮮度 | ファイル | 要約 | キーワード |
|---|---|---|---|
| 🔴 2026-06-11 | [ADDF/claude-code-hooks.md](ADDF/claude-code-hooks.md) | Claude Code Hooks のイベント・設定場所・マッチャー・exit コードと JSON による制御、コンテキスト使用量の計測 | hooks, PreToolUse, UserPromptSubmit, SubagentStop, WorktreeCreate, exit 2, stdin, transcript_path, turn-reminder.sh |
| 🟡 2026-07-06 | [ADDF/claude-md-at-mention.md](ADDF/claude-md-at-mention.md) | CLAUDE.md の @FileName メンション展開の仕組みと使い分け | @展開, メンション, クオート, ネスト展開, CLAUDE.md, インライン展開, ファイル参照, ブートシーケンス |
| 🟡 2026-07-02 | [ADDF/ignore-file-strategy.md](ADDF/ignore-file-strategy.md) | .gitignore / .claudeignore / .git/info/exclude の役割分けと運用戦略 | .gitignore, .claudeignore, .git/info/exclude, respectGitignore, settings.json, settings.local.json, Glob, Grep, ファイル除外 |
| 🟡 2026-07-14 | [ADDF/permission-settings-pattern.md](ADDF/permission-settings-pattern.md) | 権限要求の 3 パターンと settings.json / settings.local.json の使い分け、ルール構文 | permissions, allow, ask, deny, settings.json, settings.local.json, ワイルドカード, 評価順序 |
| 🟡 2026-07-06 | [ADDF/pretooluse-block-with-rationale.md](ADDF/pretooluse-block-with-rationale.md) | PreToolUse でブロックするとき、理由を reason に書いて代替手段を選べるようにする設計 | PreToolUse, decision: block, reason, ガード, /tmp, git push |
| 🔴 2026-07-14 | [ADDF/ccchain-dogfooding-phase1.md](ADDF/ccchain-dogfooding-phase1.md) | ccchain（EnumaElish）の導入で得た知見（既定の設定の不足・bash -c の除外・制御構文は無条件に deny） | ccchain, EnumaElish, .ccchain.conf, go install, for ループ, gh, destructive-git-guard.sh |
| 🟡 2026-07-06 | [ADDF/context-and-transcript.md](ADDF/context-and-transcript.md) | コンテキストとトランスクリプト JSONL の関係（resume で読み直される・能動的な compaction の限界） | transcript, JSONL, resume, compaction, PreCompact, tool_use, tool_result, uuid |
| 🟡 2026-07-07 | [ADDF/transcript-archive-restore.md](ADDF/transcript-archive-restore.md) | PreCompact で保全したトランスクリプトを claude --resume で復元する手順と落とし穴 | PreCompact, pre-compact-archive.sh, claude --resume, session_id, プロジェクトスラグ, uuidgen |

## スキル・ルールの設計

| 鮮度 | ファイル | 要約 | キーワード |
|---|---|---|---|
| 🟡 2026-07-06 | [ADDF/skill-design-patterns.md](ADDF/skill-design-patterns.md) | スキルの設計パターン（フォルダ構成・9 つのカテゴリ・説明文の書き方）と ADDF での応用 | スキル, references/, scripts/, description, frontmatter, 段階的な開示, .exp.md |
| 🟡 2026-07-02 | [ADDF/optional-skill-optin.md](ADDF/optional-skill-optin.md) | オプトイン式スキルを optional/ に置き、有効なときだけ発見パスへコピーする設計 | optional, Behavior.toml, enable, sync-optional-skills.py, bool |
| 🟡 2026-07-06 | [ADDF/release-skill-separation.md](ADDF/release-skill-separation.md) | リリーススキルは振り分けだけを持ち、手順はプロジェクトの Release.md に書く分割 | addf-release, Release.md, Release.addf.md, --dry-run, publish |
| 🔴 2026-06-10 | [ADDF/rule-placement-execution-guarantee.md](ADDF/rule-placement-execution-guarantee.md) | ルールを書く場所で実行される確度が変わる（参照しただけでは実行されない） | CLAUDE.local.md, CLAUDE.md, .claude/agents, /addf-mode, 実行保証 |

## ADDF の導入・移行・ドキュメント

| 鮮度 | ファイル | 要約 | キーワード |
|---|---|---|---|
| 🔴 2026-06-10 | [ADDF/upstream-downstream-separation.md](ADDF/upstream-downstream-separation.md) | ADDF 本体と利用プロジェクトのファイルを分ける 3 つのパターン | .addf.md, addf- プレフィックス, ADDF/, INDEX.addf.md, ProgressTemplate, plans-add |
| 🟡 2026-07-06 | [ADDF/existing-project-install-pattern.md](ADDF/existing-project-install-pattern.md) | 既存プロジェクトへの ADDF 導入（CLAUDE.md の退避・干渉チェック・存在≠所有） | addf-init, 外部起動, CLAUDE.repo.md, .gitignore マーカー, lock.json, 信頼モデル |
| 🟡 2026-07-11 | [ADDF/map-driven-migration-tool.md](ADDF/map-driven-migration-tool.md) | 対応表に沿ってファイル移動と参照の書き換えを行う移行ツールの設計（自分自身の移動・クラッシュ耐性） | migrate-paths.py, paths.toml, lint-residual-paths.py, git mv, 参照書き換え, .gitignore グロブ |
| 🔴 2026-07-10 | [ADDF/docs-site-single-source-sync.md](ADDF/docs-site-single-source-sync.md) | ドキュメントサイトで原本を 1 つに保つ同期の設計 | sync-docs.mjs, VitePress, docs:build, guides, リンク変換 |
| 🔴 2026-07-16 | [ADDF/vitepress-embed-escape-pitfalls.md](ADDF/vitepress-embed-escape-pitfalls.md) | 自由記述の Markdown を VitePress に埋め込むときの Vue コンパイルのエスケープ | VitePress, Vue, Element is missing end tag, escapeHtml, esc_vue, generate-dashboard.py |

## lint・整合性

| 鮮度 | ファイル | 要約 | キーワード |
|---|---|---|---|
| 🟡 2026-07-14 | [ADDF/sync-lint-design.md](ADDF/sync-lint-design.md) | 同期が必要なファイルペアの lint 設計（検出はツール、解釈と修復はエージェント） | lint-template-sync.py, 正規化, SKIP, detect_repo_kind, 恒真式, mktemp, AGENTS.md |
| 🔴 2026-07-02 | [ADDF/checklist-backing-lint.md](ADDF/checklist-backing-lint.md) | 手順書の確認項目に機械的な裏付けか human-judgment の印を必ず持たせる | lint-checklist.py, human-judgment, A型, B型, 確認項目 |
| 🔴 2026-06-11 | [ADDF/plan-status-drift-check.md](ADDF/plan-status-drift-check.md) | Plan の状態は lint で TODO と突き合わせ、表は信用して使う | 実装状況, TODO.md, lint-template-sync.py, ペア6, ドリフト |
| 🟡 2026-07-07 | [ADDF/bash-toml-parse-pitfalls.md](ADDF/bash-toml-parse-pitfalls.md) | bash + awk で TOML を読むときの罠（値の =・コメント・空文字列・bash 3.2） | awk -F, TOML, jq //, set -u, basename, bash 3.2, サニタイズ, 命名衝突 |
| 🟡 2026-07-06 | [ADDF/knowhow-obsolescence-patterns.md](ADDF/knowhow-obsolescence-patterns.md) | 陳腐化しやすい knowhow の書き方 3 パターンと避け方 | last_verified, 陳腐化, revise, 列挙, 件数, 設定例の転記 |

## Plan・レビューの進め方

| 鮮度 | ファイル | 要約 | キーワード |
|---|---|---|---|
| 🔴 2026-07-03 | [ADDF/plan-refinement-pattern.md](ADDF/plan-refinement-pattern.md) | 粗い Plan の未決事項を「決定＋根拠」に 1:1 で変換する詰め方 | 未決事項, 完了条件, human-judgment, Plan レビュー, knowhow フィルタ |
| 🟡 2026-07-11 | [ADDF/persona-review-oneshot.md](ADDF/persona-review-oneshot.md) | やり直しのきかない Plan には、ペルソナ並列レビューと実地の攻撃が効く | ペルソナ, 並列レビュー, コンセンサス補正, one-shot, 品質ゲート |
| 🔴 2026-07-10 | [ADDF/measurement-sampling-bias.md](ADDF/measurement-sampling-bias.md) | 実測で判断する Plan は、探索条件の偏りで結論を誤りやすい | 実測, 探索条件, find, サンプリングバイアス, 母集団 |

## 並行作業・worktree

| 鮮度 | ファイル | 要約 | キーワード |
|---|---|---|---|
| 🟡 2026-07-11 | [ADDF/cron-loop-worktree-race.md](ADDF/cron-loop-worktree-race.md) | cron 経由の /loop で /addf-dev が並行し、作業ツリーが競合する問題と対処 | cron, /loop, CronList, launchd, git status, git show HEAD:, 並行実行 |
| 🟡 2026-07-03 | [ADDF/speculative-integration-design.md](ADDF/speculative-integration-design.md) | 投機ブランチの squash 統合で、破壊的な git 操作を専用 worktree に閉じ込める設計 | reset --hard, clean -fd, worktree remove --force, squash, speculate-integrate.py, commit フック |
| 🟡 2026-07-03 | [ADDF/worktree-dotdir-copy.md](ADDF/worktree-dotdir-copy.md) | worktree へ .claude をコピーするときの入れ子の罠と、venv / node_modules の扱い | cp -r, worktree, .claude, venv, node_modules, pyvenv.cfg, .exp.md |
| 🟡 2026-07-10 | [ADDF/worktree-isolation-cd-persistence.md](ADDF/worktree-isolation-cd-persistence.md) | worktree 隔離中のエージェントが Bash の cd で隔離から外れるリスク | isolation: worktree, cd, git -C, pwd, Bash, Write, Edit |
