#!/usr/bin/env fish
# 統合済みの ririca-main-<flavor> ブランチをビルドして frontends/<flavor>/ へ退避する
# （統合はやり直さない — 手動解決したブランチ向け。Plan 0009）。
# 使い方: fish script/build-flavor-only.sh <flavor> [<flavor>...]

set -l root (pwd)
set -l ok
set -l failed

for flavor in $argv
    echo "######## [$flavor] build"
    cd $root/misskey
    # pnpm が pnpm-workspace.yaml 等を書き換えることがあるため、切替前に綺麗にする
    git reset --hard >/dev/null
    # 前の flavor のビルドが失敗して vendor/*.tgz（stub-vendor-emoji-assets.mjs）が残っていたら消す
    test -d vendor; and git clean -fdXq vendor
    git switch ririca-main-$flavor; or begin
        set -a failed $flavor
        continue
    end
    cd $root
    if fish script/lib/build-checked-out-flavor.fish $flavor
        set -a ok $flavor
    else
        set -a failed $flavor
    end
end

cd $root
echo ""
echo "==== build-only 結果 ===="
echo "成功: $ok"
echo "失敗: $failed"
test (count $failed) -eq 0
