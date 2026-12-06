#!/usr/bin/env fish
# 1 flavor 分の frontend を統合 → ビルド → frontends/<flavor>/ へ退避する（Plan 0009）。
# 使い方: fish script/build-frontend-flavor.sh <flavor> <base-ref>
#   例:   fish script/build-frontend-flavor.sh mistems mistems/mistems-main
#         fish script/build-frontend-flavor.sh 2026.11.1 2026.11.1
# 前提: missRirica-client のルートで実行。misskey/ の作業ツリーがクリーンであること。
# 統合でコンフリクトした flavor は失敗として終了する（対話プロンプトには応じない前提）。
# 成果物: frontends/<flavor>/{_frontend_vite_, meta.json}

set -l flavor $argv[1]
set -l base $argv[2]
if test -z "$flavor"; or test -z "$base"
    echo "使い方: fish script/build-frontend-flavor.sh <flavor> <base-ref>" >&2
    exit 1
end

set -l root (pwd)

echo "==== [$flavor] 統合 (base: $base) ===="
fish script/ririca-統合.sh --base $base --flavor $flavor </dev/null; or begin
    echo "[$flavor] 統合に失敗しました（コンフリクト等）。misskey/ の状態を確認してください。" >&2
    exit 1
end

echo "==== [$flavor] pnpm install + build ===="
cd misskey
# pnpm 11 対策（build-flavor-only.sh と同じ。2026-12-02 に 2026.7.0 の全作り直しで再発）:
# ignored build scripts で install が非ゼロ終了し、build 前の依存再検証も同じ理由で落ちるため、
# verify-deps-before-run を .npmrc で切り、install の成否は build に委ねる
printf 'verify-deps-before-run=false\nstrict-dep-builds=false\n' > .npmrc
fish $root/script/pnpm-compat-fixups.sh
env CI=true pnpm install --frozen-lockfile; or begin
    # 古いタグでは lockfile 形式の都合で frozen が失敗することがある
    echo "[$flavor] frozen-lockfile で失敗。--no-frozen-lockfile で再試行します。" >&2
    env CI=true pnpm install --no-frozen-lockfile --dangerously-allow-all-builds; or echo "[$flavor] install が非ゼロ終了（続行して build で判定）" >&2
end
# 前の flavor の成果物を消してから組む（vite は emptyOutDir: false なので、残った言語のディレクトリや
# loader/ が次の flavor の成果物に混ざる。2026-12-06 に旧い版の nijimiss で別の版の loader を拾った）
rm -rf built/_frontend_vite_
# FRONTEND_SOURCEMAP=hidden: Sentry 用のマップも出す（fork ririca/standalone-frontend の vite 設定。Plan 0013 項目 4）
env FRONTEND_SOURCEMAP=hidden pnpm build; or begin
    rm -f .npmrc
    echo "[$flavor] pnpm build に失敗しました。" >&2
    exit 1
end
rm -f .npmrc
# stub-vendor-emoji-assets.mjs が置いた vendor/*.tgz を消す（vendor/.gitignore が無視しているものだけ）
test -d vendor; and git clean -fdXq vendor
cd $root
# 旧い版（loader/ と locale inliner が無い）は、起動の手前の素材を variant に置く
node script/legacy-frontend-loader.mjs misskey; or begin
    echo "[$flavor] 旧い版の loader の用意に失敗しました。" >&2
    exit 1
end
fish script/collect-sourcemaps-step.fish $flavor

echo "==== [$flavor] frontends/$flavor へ退避 ===="
test -d misskey/built/_frontend_vite_; or begin
    echo "[$flavor] built/_frontend_vite_ がありません。" >&2
    exit 1
end
rm -rf frontends/$flavor
mkdir -p frontends/$flavor
cp -R misskey/built/_frontend_vite_ frontends/$flavor/_frontend_vite_
cp misskey/built/meta.json frontends/$flavor/meta.json
test -d misskey/built/_sourcemaps_; and cp -R misskey/built/_sourcemaps_ frontends/$flavor/_sourcemaps_
echo "[$flavor] 完了: frontends/$flavor"
