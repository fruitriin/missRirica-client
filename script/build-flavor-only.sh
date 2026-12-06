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
    # pnpm 11 は ignored build scripts の警告で非ゼロ終了することがあるため、
    # install の成否は pnpm build に委ねる
    # pnpm 11 対策:
    # - verify-deps-before-run を .npmrc で無効化（env 名が版で揺れるため）
    # - 依存のビルドスクリプトは で許可
    #   （旧タグは onlyBuiltDependencies 未整備で tsgo 等の postinstall が飛ばされる）
    printf 'verify-deps-before-run=false\nstrict-dep-builds=false\n' > .npmrc
    fish $root/script/pnpm-compat-fixups.sh
    env CI=true pnpm install --frozen-lockfile; or env CI=true pnpm install --no-frozen-lockfile --dangerously-allow-all-builds; or echo "[$flavor] install が非ゼロ終了（続行して build で判定）"
    # 前の flavor の成果物を消してから組む（vite は emptyOutDir: false なので、残った言語のディレクトリや
    # loader/ が次の flavor の成果物に混ざる。2026-12-06 に旧い版の nijimiss で別の版の loader を拾った）
    rm -rf built/_frontend_vite_
    # FRONTEND_SOURCEMAP=hidden: Sentry 用のマップも出す（Plan 0013 項目 4）
    env FRONTEND_SOURCEMAP=hidden pnpm build; or begin
        rm -f .npmrc
        set -a failed $flavor
        continue
    end
    rm -f .npmrc
    # stub-vendor-emoji-assets.mjs が置いた vendor/*.tgz を消す（vendor/.gitignore が無視しているものだけ）
    test -d vendor; and git clean -fdXq vendor
    cd $root
    # 旧い版（loader/ と locale inliner が無い）は、起動の手前の素材を variant に置く
    node script/legacy-frontend-loader.mjs misskey; or begin
        set -a failed $flavor
        continue
    end
    fish script/collect-sourcemaps-step.fish $flavor
    rm -rf frontends/$flavor
    mkdir -p frontends/$flavor
    cp -R misskey/built/_frontend_vite_ frontends/$flavor/_frontend_vite_
    cp misskey/built/meta.json frontends/$flavor/meta.json
    test -d misskey/built/_sourcemaps_; and cp -R misskey/built/_sourcemaps_ frontends/$flavor/_sourcemaps_
    set -a ok $flavor
end

cd $root
echo ""
echo "==== build-only 結果 ===="
echo "成功: $ok"
echo "失敗: $failed"
test (count $failed) -eq 0
