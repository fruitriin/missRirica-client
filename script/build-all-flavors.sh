#!/usr/bin/env fish
# Plan 0009 の全 flavor を順にビルドする。コンフリクト等で失敗した flavor は
# スキップして続行し、最後に結果を一覧する。
# 使い方: fish script/build-all-flavors.sh
# 対象の定義（flavor:base）はこのファイルで管理する。
# hanami は統合のあとに手直しのコミット（standalone では独自の LP と登録ポップアップを出さない）を積んでいる。
# juice も同じく、起動ログ（#tty）を消す手直しのコミットを積んでいる。
# io も同じく、io 独自のメール登録必須のバナー（ui/_common_/announcements.vue）を MiAuth・手動トークンでは
# 出さない手直しのコミットを積んでいる（/api/i に email が含まれず、常に未登録に見えるため）。
# 作り直すときは fork の旧 ririca-main-hanami・ririca-main-juice・ririca-main-io から cherry-pick し直すこと（統合はこのコミットを作らない）。
# pie は .tool-versions が古い node（22.11.0）を指すので、`MISE_NODE_VERSION=26.13.1` を付けてビルドする
# （mise が .node-version より .tool-versions を優先し、pnpm の engines で止まる）。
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
    "ikaskey:ikaskey/ikaskey" \
    "mashiro:mashiro/main_mashiro-site" \
    "hanami:hanami/hanami" \
    "juice:juice/juice/main" \
    "kakurega:kakurega/dev-kakurega" \
    "kinel:kinel/develop" \
    "pie:pie/master" \
    "voskey:voskey/main" \
    "design:design/main" \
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
