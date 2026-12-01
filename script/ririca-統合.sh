#!/usr/bin/env fish
# ririca-main を misskey/develop 最新から再生成する統合スクリプト
# MISTEMS の main-統合.sh と同じ戦略:
#   - 統合ブランチは使い捨て。upstream/develop に reset --hard してから機能ブランチを squash merge
#   - 存在しない機能ブランチはスキップする（Phase 1 時点では全ブランチ揃っていないため）
#   - コンフリクト解消は git rerere に記憶させる（~/.gitconfig で rerere.enabled=true にすること）
#   - CHANGELOG.md のコンフリクトは毎回破棄
#
# 前提:
#   - submodule misskey/ が初期化済みで、リモートが以下の構成:
#       origin   = Ririca 用 standalone リポジトリ misskey4ririca（機能ブランチ ririca/* の置き場）
#       upstream = https://github.com/misskey-dev/misskey.git
#   - 実行場所: missRirica-client リポジトリのルート
#
# 再生成後の push は手動で行う（使い捨てブランチのため force になる）:
#   git -C misskey push -f origin ririca-main

cd misskey; or begin
    echo "misskey/ submodule が見つかりません" >&2
    exit 1
end

# 作業ツリーが汚れたまま reset --hard すると未コミットの作業が消えるため、先に止める
if test -n "$(git status --porcelain)"
    echo "misskey/ の作業ツリーに未コミットの変更があります。退避してから実行してください。" >&2
    exit 1
end

git fetch origin
git fetch upstream

set -g skipped_branches
set -g merged_branches

# ブランチが存在すれば squash merge してコミット、無ければスキップ
function integrate
    set -l branch $argv[1]
    set -l message $argv[2]
    if not command git rev-parse --verify --quiet $branch >/dev/null
        echo "スキップ: ブランチ '$branch' は存在しません"
        set -ga skipped_branches $branch
        return 0
    end
    command git merge --squash $branch
    set -l merge_status $status
    # CHANGELOG.md は毎回破棄するので、コンフリクト判定の前に解消
    command git checkout HEAD -- CHANGELOG.md 2>/dev/null
    # CHANGELOG.md 以外にコンフリクトが残っていたらストップ
    if command git status --porcelain | grep -qE '^(U.|.U|AA|DD)'
        echo "コンフリクトが発生しました ($branch)。手動で解決し、git add まで済ませてください。"
        echo "（rerere が自動解決した場合も index は unmerged のままなので git add が必要です）"
        echo "完了したら 'Y' を入力してください（それ以外は終了します）: "
        read -l response
        if test "$response" != "Y"
            echo "スクリプトを終了します。"
            exit 1
        end
        # 解決漏れがないか再検証する
        if command git status --porcelain | grep -qE '^(U.|.U|AA|DD)'
            echo "未解決のコンフリクトが残っています。スクリプトを終了します。" >&2
            exit 1
        end
    else if test $merge_status -ne 0
        # コンフリクト以外の merge 失敗（dirty tree 等）はそのまま止める
        echo "git merge --squash が失敗しました ($branch)。スクリプトを終了します。" >&2
        exit 1
    end
    # squash 結果が空（develop に取り込み済み等）ならコミットしない
    if command git diff --cached --quiet; and command git diff --quiet
        echo "変更なし: $branch（コミットをスキップ）"
        return 0
    end
    command git commit -a -m "$message"
    set -ga merged_branches $branch
end

git switch ririca-main; or git switch -c ririca-main; or begin
    echo "ririca-main へ切り替えられませんでした（別 worktree でチェックアウト中など）。" >&2
    exit 1
end
# reset --hard は使い捨ての統合ブランチに対してだけ行う
if test "$(git rev-parse --abbrev-ref HEAD)" != ririca-main
    echo "現在のブランチが ririca-main ではありません。中断します。" >&2
    exit 1
end
git reset upstream/develop --hard

# ==== 機能ブランチ（依存順） ====================================
# 各ブランチは upstream/develop に対して rebase 済みであること。
# コンフリクトが繰り返される場合はコミットを1つに圧縮して rerere に覚えさせる。

integrate origin/ririca/instance-origin-decouple "apiUrl/wsOrigin を instance_url メタ由来にする"
integrate origin/ririca/standalone-frontend "別オリジン配信時の ServiceWorker 登録をスキップ"

integrate origin/ririca/store-compliance "standalone 配信時に寄付・アカウント作成導線を非表示（ストア規約対応）"
integrate origin/ririca/token-signin "standalone 配信時のサインイン入口をシェルのランチャへ委譲"
integrate origin/ririca/native-hooks "window.__ririca ブリッジ規約の汎用フックポイント"
integrate origin/ririca/push-hooks "push 購読をフック経由で外部（シェル側）に委譲"
integrate origin/ririca/mobile-ui "モバイル向け UI 小改修"

# ==== バージョンスタンプ =========================================
# package.json の version に -ririca.N を付け、同名 tag を -f で付け直す
set RIRICAVER 0 # 統合内容が変わったら手動で増やす（現在 0）
set file_path "package.json"
set current_version (jq -r '.version' $file_path)
set new_version "$current_version-ririca.$RIRICAVER"

jq --arg new_version "$new_version" '.version = $new_version' $file_path > tmp.json && mv tmp.json $file_path
npx prettier -w $file_path

echo "Version updated to: $new_version"
git commit -a -m "Version updated to: $new_version"
# 再生成で同名 tag が残っていても致命にしない（使い捨てブランチのため -f で付け直す）
git tag -f -a "$new_version" -m "ririca.$RIRICAVER"

# ==== 結果サマリ =================================================
echo ""
echo "==== 統合結果 ===="
echo "base: "(git log --oneline -1 upstream/develop)
if set -q merged_branches[1]
    for b in $merged_branches
        echo "統合: $b"
    end
end
if set -q skipped_branches[1]
    for b in $skipped_branches
        echo "スキップ: $b"
    end
end
echo "push は手動で: git -C misskey push -f origin ririca-main"
