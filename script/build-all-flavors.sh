#!/usr/bin/env fish
# Plan 0009 の全 flavor を順にビルドする。コンフリクト等で失敗した flavor は
# スキップして続行し、最後に結果を一覧する。
# 使い方: fish script/build-all-flavors.sh
# 対象の定義（flavor:base）はこのファイルで管理する。
# hanami は統合のあとに手直しのコミット（standalone では独自の LP と登録ポップアップを出さない）を積んでいる。
# juice も同じく、起動ログ（#tty）を消す手直しのコミットを積んでいる。
# io も同じく、io 独自のメール登録必須のバナー（ui/_common_/announcements.vue）を MiAuth・手動トークンでは
# 出さない手直しのコミットを積んでいる（/api/i に email が含まれず、常に未登録に見えるため）。
# hanami はさらに、版を hanami の名乗り（<本家の版>-hanami.<git rev-list --count HEAD>。hanami の docker.yml の
# Stamp package version と同じ数え方）に合わせるコミットも積んでいる（統合の版のままだと毎回版の不一致になる。MISSRIRICA-1Y）。
# ベースを新しくしたら `git -C misskey rev-list --count hanami/hanami` で数え直して版を書き直す。
# nijimiss も 2026.7.0 から MisskeyIO の host を取り込んでいて io と同じバナーを持つので、io と同じ手直しのコミットを積んでいる
# （nijimiss.moe は emailRequiredForSignup が true。2026-12-08、io の a4690fd0c1 を cherry-pick）。
# 作り直すときは fork の旧 ririca-main-hanami・ririca-main-juice・ririca-main-io・ririca-main-nijimiss から cherry-pick し直すこと（統合はこのコミットを作らない）。
# pie は .tool-versions が古い node（22.11.0）を指すので、`MISE_NODE_VERSION=26.13.1` を付けてビルドする
# （mise が .node-version より .tool-versions を優先し、pnpm の engines で止まる）。
# signalsky は、二重に連結されて壊れている locales/index.d.ts を generateDTS で作り直すコミットを統合のあとに積んでいる
# （`node -e "import('./locales/generateDTS.js').then(m=>m.default())"`。frontend-shared の tsc が通らないため）。
# mewl のベースは Gitea（remote mewl-gitea = https://gitea.hs-sh.net/misskey/misskey.git）の vmimi_nasubi。サーバーの
# /api/meta の repositoryUrl がここを指し、版もサーバーと一致する（GitHub の m-hayabusa/misskey は古い。2026-12-07 に付け替え）。
# mewl は vendor/misskey-dev-emoji-assets-<版>.tgz（m-hayabusa/misskey-emojis の emoji-assets を pack したもの。git 管理外）を
# 要する。pnpm-compat-fixups.sh から呼ぶ stub-vendor-emoji-assets.mjs が本家の素材（frontends/emoji-assets/）で代わりを作り、
# pnpm-lock.yaml の integrity を合わせる（ビルドのあとで消す）。
# mewl（pnpm 12.14）を pnpm 10 系の flavor（signalsky・haibala など）の直後に組むと、packages/*/node_modules/.bin/tsc が
# 前の flavor のまま残り「Cannot find module …/node_modules/typescript/bin/tsc」で止まる。そのときは
# `rm -rf misskey/node_modules misskey/packages/*/node_modules` のあとで build-flavor-only.sh mewl をやり直す。
# square は frontend の loader/boot.js が翻訳をサーバーの /assets/locales/ から取る形なので、legacy-frontend-loader.mjs が差し替える。
# 2025.12.2 は misskey.cloud 向け（/api/meta の repositoryUrl は fedibird/misskey だが、そのリポジトリは 2024.3.1 のままで
# サーバーの版と合わないので本家のタグから作る。2026-12-08、MISSRIRICA-22）。統合は haibala〔2025.12.2 ベース〕の rerere で全自動。
# upstream の月次 latest（2026 年の安定タグ）+ io latest + MISTEMS latest。

set -l targets \
    "mistems:mistems/mistems-main" \
    "io:io/main" \
    "tempura:tempura/master" \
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
    "inokashiraskey:inokashiraskey/main" \
    "haibala:haibala/master" \
    "square:square/yuriha-master" \
    "mewl:mewl-gitea/vmimi_nasubi" \
    "signalsky:signalsky/develop" \
    "2026.11.1:2026.11.1" \
    "2026.10.1:2026.10.1" \
    "2026.9.1:2026.9.1" \
    "2026.7.0:2026.7.0" \
    "2026.6.0:2026.6.0" \
    "2026.5.4:2026.5.4" \
    "2026.3.2:2026.3.2" \
    "2025.12.2:2025.12.2"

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
