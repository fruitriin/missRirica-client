#!/usr/bin/env fish
# script/flavors.json の全 flavor を順にビルドする。コンフリクト等で失敗した flavor は
# スキップして続行し、最後に結果を一覧する。
# 使い方: fish script/build-all-flavors.sh
# 対象の定義と各 flavor の個別事情（Node 版・手直しコミット等）は script/flavors.json で管理する。

# kind: calckey（Cluckey などの Calckey 系）は本家の variant と別の道具（script/build-calckey-flavor.mjs）で作るので、base の代わりに @calckey を渡す
set -l targets (node -e "const d = JSON.parse(require('fs').readFileSync('script/flavors.json', 'utf8')); for (const f of d.flavors) console.log(f.flavor + ':' + (f.kind === 'calckey' ? '@calckey' : f.base));")

set -l ok
set -l failed

for t in $targets
    set -l parts (string split -m1 ':' $t)
    set -l flavor $parts[1]
    set -l base $parts[2]
    if test -d frontends/$flavor
        echo "スキップ: $flavor（frontends/$flavor が既にある）"
        set -a ok $flavor
        continue
    end
    if test "$base" = '@calckey'
        if node script/build-calckey-flavor.mjs $flavor --integrate
            set -a ok $flavor
        else
            set -a failed $flavor
            git -C misskey cherry-pick --abort 2>/dev/null
            git -C misskey reset --hard >/dev/null 2>&1
        end
        continue
    end
    if fish script/build-frontend-flavor.sh $flavor $base
        set -a ok $flavor
    else
        set -a failed $flavor
        # 統合途中の状態が残っていたら捨てる（次の flavor のため）。
        # cherry-pick のシーケンサ状態は reset --hard では消えず、次の switch を阻む
        git -C misskey cherry-pick --abort 2>/dev/null
        git -C misskey reset --hard >/dev/null 2>&1
        git -C misskey clean -fd packages 2>/dev/null
    end
end

echo ""
echo "==== flavor ビルド結果 ===="
echo "成功: $ok"
echo "失敗: $failed"
test (count $failed) -eq 0
