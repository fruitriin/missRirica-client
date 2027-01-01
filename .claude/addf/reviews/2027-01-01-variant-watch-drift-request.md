# レビュー依頼: variant-watch の「確認が必要」の扱いの指示がオーナーの意図からずれていないか

## オーナーの意図（2027-01-01、オーナーの言葉）
「『確認が必要』となっているものについて、それがエージェントが確認するものであるものについて、ユーザーの指示なく調査を実行して、問題なければ作るところまで進めるようにしたい」

あわせて、この数日のオーナーの判断:
- pnpm の install スクリプトは、スクリプトの中身を観察して無害そうなら進めて
- 追加依存など事前に監査してから問題なければつくって
- タグの関係で止まったやつ、止める理由ないから今後止まらないようにして
- comfy.social は無視（対象から外すのはオーナーの判断）
- Cluckey の作り直しはエラーが上がってきた時で良い

## 直したもの（リポジトリ /Users/riin/workspace/missRirica-client、ブランチ 2.0）
コミット d7b7ceef16（指示文）と 3a1b413a50（スクリプトの報告の文言）。それより前の関連: 0bc1432e3d（pnpm の install スクリプト）、44d7a035d8（タグの自動追従）。
`git show d7b7ceef16 3a1b413a50` で差分を読める。対象ファイル:
- .claude/skills/variant-watch/SKILL.md（中心）
- CLAUDE.repo.md（「ライブアップデート」と「claude -p で作業が終わらなかったとき」）
- .claude/skills/live-update/SKILL.md
- .claude/skills/add-frontend-variant/SKILL.md
- .claude/skills/sentry-check/SKILL.md
- .claude/addf/plans/0010-variant-telemetry-and-update-tickets.md
- script/variant-watch/run.mjs・lib/pipeline.mjs・lib/review.mjs（文言だけ）

## 見てほしいこと（ドリフトの観点）
1. 意図より**広すぎる**ところ: オーナーに回すべきもの（既定の variant の変更、ほかのサーバーの振り分けが変わる規則の変更、ライセンス不明、監査で怪しいものが出た、シェルの更新が混ざる配信、対象から外す判断、公開されていないソースを合成して作る）までエージェントが決められる書き方になっていないか
2. 意図より**狭すぎる**ところ: エージェントが片付けてよいものが、まだ「オーナーに伝える」「オーナーの指示で」のままになっていないか（ファイル間の食い違いを含む）
3. 安全の穴: 監査の基準（上流の版と blob・取得元・integrity を突き合わせ、fork 由来だけを読む）で、悪意のある変更が上流由来に見えてすり抜ける余地がないか。production への了承なしの配信の例外の範囲（フォーク・バージョンだけの OTA、シェルの指紋が同じ）が適切か
4. 指示どうしの矛盾（CLAUDE.repo.md・各スキル・Plan 0010・スクリプトの文言のあいだ）

読むだけで、ファイルは変えないでください。

## 返し方
結果を /Users/riin/workspace/missRirica-client/.claude/addf/reviews/2027-01-01-variant-watch-drift.md に書いてください（指摘ごとに、ファイルと行・ずれの種類〔広すぎる・狭すぎる・安全の穴・矛盾〕・理由・直し方の案。問題がなければそう書く）。
書き終えたら、次のコマンドで Claude Code のセッションに知らせてください（サンドボックスの外での実行が要るかもしれません）:
~/.claude/skills/claude-desktop-send/scripts/send.sh local_68f15731-d52e-42ce-a96f-8256f3a06eb0 "（Antigravity のレビューから）variant-watch のドリフトのレビューを .claude/addf/reviews/2027-01-01-variant-watch-drift.md に書きました。指摘 N 件（重いもの M 件）"
送れなければ、ファイルを書いたところで終わってかまいません。
