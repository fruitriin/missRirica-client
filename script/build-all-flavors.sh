#!/usr/bin/env fish
# Plan 0009 の全 flavor を順にビルドする。コンフリクト等で失敗した flavor は
# スキップして続行し、最後に結果を一覧する。
# 使い方: fish script/build-all-flavors.sh
# 対象の定義（flavor:base）はこのファイルで管理する。
# upstream の月次 latest（2026 年の安定タグ）+ io latest + MISTEMS latest。

set -l targets \
    "mistems:mistems/mistems-main" \
    "io:io/main" \
    "tempura:tempura/develop" \
    "taiyme:taiyme/develop" \
    "anatawa12:anatawa12/vmimi-relay-timeline/releases" \
    "yami:yami/master" \
    "shrimpia:shrimpia/empire" \
    "maniakey:maniakey/main" \
    "nijimiss:nijimiss/nijimiss" \
    "2026.11.1:2026.11.1" \
    "2026.10.1:2026.10.1" \
    "2026.9.1:2026.9.1" \
    "2026.7.0:2026.7.0" \
    "2026.6.0:2026.6.0" \
    "2026.5.4:2026.5.4" \
    "2026.3.2:2026.3.2"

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
