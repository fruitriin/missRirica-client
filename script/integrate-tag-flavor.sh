#!/usr/bin/env fish
# Plan 0009: ベース 1 本の統合（既知コンフリクトはパターン解決）。
# 使い方: fish script/integrate-tag-flavor.sh <flavor> [<base-ref>]
#   base-ref 省略時は flavor をタグ名として使う（旧タグ用）。
# 未知のコンフリクトが出たらその場で exit 1（手動解決して続きは手で）。

set -l tag $argv[1]
set -l base $argv[2]
test -n "$tag"; or begin
    echo "使い方: fish script/integrate-tag-flavor.sh <flavor> [<base-ref>]" >&2
    exit 1
end
test -n "$base"; or set base "$tag^{commit}"

cd misskey; or exit 1
git cherry-pick --abort 2>/dev/null
git reset --hard >/dev/null 2>&1

git switch ririca-main-$tag 2>/dev/null; or git switch -c ririca-main-$tag; or exit 1
git reset --hard $base; or exit 1

function pick
    set -l branch $argv[1]
    set -l msg $argv[2]
    set -l resolver $argv[3]
    # 範囲をまとめて cherry-pick すると、途中のコンフリクト解決後に残りのコミットが
    # 捨てられる（--quit がシーケンサごと放棄する。2026-12-02 に mistems で実害）。
    # 1 コミットずつ適用して、都度コンフリクトを解決する
    for c in (git rev-list --reverse upstream/develop..origin/ririca/$branch)
        git cherry-pick --no-commit $c 2>/dev/null
        if git status --porcelain | grep -qE '^(U.|.U|AA|DD)'
            if test -z "$resolver"
                echo "未知のコンフリクト: $branch @ $c（手動解決してください）" >&2
                git status --porcelain | grep -E '^(U.|.U|AA|DD)' >&2
                exit 1
            end
            python3 ../script/resolve-flavor.py $resolver; or exit 1
        end
        git cherry-pick --quit 2>/dev/null
    end
    if git diff --cached --quiet; and git diff --quiet
        echo "変更なし: $branch"
    else
        git commit -am "$msg" >/dev/null; or exit 1
    end
    echo "OK: $branch"
end

pick instance-origin-decouple "apiUrl/wsOrigin を instance_url メタ由来にする" ""
pick standalone-frontend "別オリジン配信時の ServiceWorker 登録をスキップ" ""
pick store-compliance "standalone 配信時に寄付・アカウント作成導線を非表示（ストア規約対応）" store-compliance
pick token-signin "standalone 配信時のサインイン入口をシェルのランチャへ委譲" token-signin

echo "==== ririca-main-$tag 完了 ===="
git log --oneline $base..HEAD
