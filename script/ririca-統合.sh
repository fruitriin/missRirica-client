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
#   git -C misskey push -f origin <ririca-main または ririca-main-flavor>

# ==== 引数: --base <ref> --flavor <name> =========================
# 省略時は従来どおり base=upstream/develop・ブランチ名 ririca-main。
# flavor 指定時は ririca-main-<flavor> を生成する
set -g BASE upstream/develop
set -g FLAVOR ""
set -l i 1
while test $i -le (count $argv)
    switch $argv[$i]
        case --base
            set i (math $i + 1)
            set BASE $argv[$i]
        case --flavor
            set i (math $i + 1)
            set FLAVOR $argv[$i]
        case '*'
            echo "不明な引数: $argv[$i]（--base <ref> / --flavor <name>）" >&2
            exit 1
    end
    set i (math $i + 1)
end
set -g TARGET_BRANCH ririca-main
if test -n "$FLAVOR"
    set TARGET_BRANCH ririca-main-$FLAVOR
end
# 自動の実行（script/variant-watch/run.mjs。Plan 0010）向けの指定（どれも無ければ今までどおりに動く）:
#   RIRICA_TARGET_BRANCH=<名前>  統合ブランチの名前を変える（ririca-main-<flavor> が別の worktree でチェックアウトされているときに使う）
#   RIRICA_NONINTERACTIVE=1       コンフリクトで入力を待たず、終了コード 3 で止まる（解いたあと rerere に記録してやり直す）
#   RIRICA_SKIP_FETCH=1           git fetch --all --tags を省く（呼び出し側が必要なリモートだけ取ってある）
if test -n "$RIRICA_TARGET_BRANCH"
    set TARGET_BRANCH $RIRICA_TARGET_BRANCH
end

cd misskey; or begin
    echo "misskey/ submodule が見つかりません" >&2
    exit 1
end

# 作業ツリーが汚れたまま reset --hard すると未コミットの作業が消えるため、先に止める
if test -n "$(git status --porcelain)"
    echo "misskey/ の作業ツリーに未コミットの変更があります。退避してから実行してください。" >&2
    exit 1
end

if test "$RIRICA_SKIP_FETCH" != "1"
    git fetch --all --tags
end

set -g skipped_branches
set -g merged_branches

# ブランチが存在すれば squash merge してコミット、無ければスキップ
function integrate
    set -l branch $argv[1]
    set -l message $argv[2]
    # 第3引数: resolve-flavor.py の既知コンフリクト解決モード（任意）
    set -l resolver $argv[3]
    if not command git rev-parse --verify --quiet $branch >/dev/null
        echo "スキップ: ブランチ '$branch' は存在しません"
        set -ga skipped_branches $branch
        return 0
    end
    # flavor 指定時（別ベース）は、develop 基準ブランチの squash merge だと
    # develop との差分全体を持ち込んでしまうため、feature コミットだけを cherry-pick する。
    # 範囲指定（upstream/develop..branch）の一括 cherry-pick は、途中のコミットで
    # コンフリクトすると解決後に残りのコミットが黙って捨てられる（2026-12-02 に実害:
    # token-signin の 3ca32f62e7 以降が落ちた。integrate-tag-flavor.sh と同じ対処）。
    # 1コミットずつ --no-commit で積み、最後に1コミットへまとめる
    if test -n "$FLAVOR"
        for c in (command git rev-list --reverse upstream/develop..$branch)
            command git cherry-pick --no-commit $c
            settle_conflicts $branch "$resolver" $status
            command git cherry-pick --quit 2>/dev/null
        end
    else
        command git merge --squash $branch
        settle_conflicts $branch "$resolver" $status
    end
    # cherry-pick -n は成功時もシーケンサ状態が残ることがあるため掃除する
    command git cherry-pick --quit 2>/dev/null
    # squash 結果が空（develop に取り込み済み等）ならコミットしない
    if command git diff --cached --quiet; and command git diff --quiet
        echo "変更なし: $branch（コミットをスキップ）"
        return 0
    end
    command git commit -a -m "$message"
    set -ga merged_branches $branch
end

# merge / cherry-pick 直後のコンフリクトを片付ける。解決できなければ止める。
# 引数: ブランチ名、resolve-flavor.py のモード（空なら使わない）、直前の終了コード
function settle_conflicts
    set -l branch $argv[1]
    set -l resolver $argv[2]
    set -l merge_status $argv[3]
    # CHANGELOG.md は毎回破棄するので、コンフリクト判定の前に解消
    command git checkout HEAD -- CHANGELOG.md 2>/dev/null
    # 既知パターンの解決器が指定されていれば、プロンプトの前にまず試す
    set -l auto_resolved 0
    if command git status --porcelain | grep -qE '^(U.|.U|AA|DD)'; and test -n "$resolver"
        echo "既知コンフリクトの自動解決を試みます: resolve-flavor.py $resolver"
        python3 ../script/resolve-flavor.py $resolver
        if not command git status --porcelain | grep -qE '^(U.|.U|AA|DD)'
            set auto_resolved 1
        end
    end
    # rerere が全コンフリクトを解決済み（マーカー残なし）なら、ステージして続行する
    # （rerere は解決してもステージしないため add が要る。MISTEMS main-統合.sh のパターン）
    if command git status --porcelain | grep -qE '^(U.|.U|AA|DD)'
        set -l conflicted (command git ls-files -u | command awk '{print $4}' | command sort -u)
        if not command grep -q '^<<<<<<<' $conflicted 2>/dev/null
            echo "rerere により自動解決済み: $conflicted"
            command git add -- $conflicted
            set auto_resolved 1
        end
    end
    # CHANGELOG.md 以外にコンフリクトが残っていたらストップ
    if command git status --porcelain | grep -qE '^(U.|.U|AA|DD)'; and test "$RIRICA_NONINTERACTIVE" = "1"
        # 入力を待たずに止める。cherry-pick の途中の状態は残す（呼び出し側が解いて rerere に記録し、やり直す）
        echo "コンフリクトが発生しました ($branch)。入力を待たずに終了します（RIRICA_NONINTERACTIVE=1）。" >&2
        for f in (command git ls-files -u | command awk '{print $4}' | command sort -u)
            echo "  未解決: $f" >&2
        end
        exit 3
    end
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
    else if test $merge_status -ne 0; and test $auto_resolved -eq 0
        # コンフリクト以外の merge 失敗（dirty tree 等）はそのまま止める
        command git cherry-pick --abort 2>/dev/null
        echo "merge/cherry-pick が失敗しました ($branch)。スクリプトを終了します。" >&2
        exit 1
    end
end

git switch $TARGET_BRANCH; or git switch -c $TARGET_BRANCH; or begin
    echo "$TARGET_BRANCH へ切り替えられませんでした（別 worktree でチェックアウト中など）。" >&2
    exit 1
end
# reset --hard は使い捨ての統合ブランチに対してだけ行う
if test "$(git rev-parse --abbrev-ref HEAD)" != $TARGET_BRANCH
    echo "現在のブランチが $TARGET_BRANCH ではありません。中断します。" >&2
    exit 1
end
git reset $BASE --hard

# ==== 機能ブランチ（依存順） ====================================
# 各ブランチは upstream/develop に対して rebase 済みであること。
# コンフリクトが繰り返される場合はコミットを1つに圧縮して rerere に覚えさせる。

integrate origin/ririca/instance-origin-decouple "apiUrl/wsOrigin を instance_url メタ由来にする"
integrate origin/ririca/standalone-frontend "別オリジン配信時の ServiceWorker 登録をスキップ"

integrate origin/ririca/store-compliance "standalone 配信時に寄付・アカウント作成導線を非表示（ストア規約対応）" store-compliance
integrate origin/ririca/token-signin "standalone 配信時のサインイン入口をシェルのランチャへ委譲" token-signin
integrate origin/ririca/native-hooks "window.__ririca ブリッジ規約の汎用フックポイント"
integrate origin/ririca/push-hooks "push 購読をフック経由で外部（シェル側）に委譲"
integrate origin/ririca/mobile-ui "モバイル向け UI 小改修"

# ==== バージョンスタンプ =========================================
# package.json の version に -ririca.N を付け、同名 tag を -f で付け直す
set RIRICAVER 0 # 統合内容が変わったら手動で増やす（現在 0）
set file_path "package.json"
set current_version (jq -r '.version' $file_path)
# fork の名乗りに版を合わせる flavor（script/flavors.json の versionFromCommitCount。hanami の -hanami.<コミット数>）は、
# base のコミット数から元の版を作り直す。統合のたびに数え直すので、force push される統合ブランチに古い数が残らない。
# 指定の無い flavor では current_version のまま
set current_version (node ../script/lib/flavor-version.mjs --flavor "$FLAVOR" --version "$current_version" --base "$BASE"); or begin
    echo "版の付け直し（script/lib/flavor-version.mjs）に失敗しました。" >&2
    exit 1
end
# 画面に出るバージョンは「元のバージョン-ririca.N」まで（flavor 名は付けない。オーナー要望
# 2026-12-02）。ただし git のタグ名は flavor ごとに別にしないと、同じベース版の flavor 同士
# （例: upstream 2026.11.1 と ririca-main）で同名タグを -f で奪い合うため、タグにだけ付ける
set new_version "$current_version-ririca.$RIRICAVER"
set tag_name $new_version
if test -n "$FLAVOR"
    set tag_name "$new_version-$FLAVOR"
end

jq --arg new_version "$new_version" '.version = $new_version' $file_path > tmp.json && mv tmp.json $file_path
npx prettier -w $file_path

echo "Version updated to: $new_version"
git commit -a -m "Version updated to: $new_version"
# 再生成で同名 tag が残っていても致命にしない（使い捨てブランチのため -f で付け直す）
git tag -f -a "$tag_name" -m "ririca.$RIRICAVER"

# ==== 結果サマリ =================================================
echo ""
echo "==== 統合結果 ===="
echo "base: $BASE "(git log --oneline -1 $BASE)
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
