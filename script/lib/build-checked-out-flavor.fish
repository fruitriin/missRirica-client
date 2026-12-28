#!/usr/bin/env fish
# チェックアウト済みの misskey/（ririca-main-<flavor>）を依存解決 → ビルド →
# legacy loader / ソースマップ収集 → frontends/<flavor>/ 退避まで行う共通ステップ。
# build-frontend-flavor.sh と build-flavor-only.sh から呼ばれる。
# 使い方: fish script/lib/build-checked-out-flavor.fish <flavor>

set -l flavor $argv[1]
if test -z "$flavor"
    echo "使い方: fish script/lib/build-checked-out-flavor.fish <flavor>" >&2
    exit 1
end

set -l root (pwd)
# script/flavors.json に nodeVersion が指定されていれば env 引数として pnpm へ渡す（例: pie）。
# fish の `if` ブロック内で `set -lx` するとブロック終了時に消えるため、配列で明示的に env へ渡す
set -l node_override (node -e "const d = JSON.parse(require('fs').readFileSync('script/flavors.json','utf8')); const f = d.flavors.find(x => x.flavor === process.argv[1]); if (f?.nodeVersion) console.log(f.nodeVersion);" -- $flavor 2>/dev/null)
set -l node_env
if test -n "$node_override"
    set node_env MISE_NODE_VERSION=$node_override
    echo "[$flavor] MISE_NODE_VERSION=$node_override を適用します"
end

cd $root/misskey; or exit 1
# pnpm 11 対策（2026-12-02 に 2026.7.0 の全作り直しで再発）:
# ignored build scripts で install が非ゼロ終了し、build 前の依存再検証も同じ理由で落ちるため、
# verify-deps-before-run を .npmrc で切り、install の成否は build に委ねる
printf 'verify-deps-before-run=false\nstrict-dep-builds=false\n' > .npmrc
fish $root/script/pnpm-compat-fixups.sh
env $node_env CI=true pnpm install --frozen-lockfile; or begin
    # RIRICA_STRICT_INSTALL=1（variant-watch が fork のソースを作るとき。Plan 0010）: lockfile どおりに入らなければ、
    # --dangerously-allow-all-builds で再試行せず終了コード 4 で止める（fork の依存を確かめずに入れない）
    if test "$RIRICA_STRICT_INSTALL" = "1"
        rm -f .npmrc
        echo "[$flavor] frozen-lockfile の install に失敗しました（RIRICA_STRICT_INSTALL=1 なので再試行しません）。" >&2
        exit 4
    end
    echo "[$flavor] frozen-lockfile で失敗。--no-frozen-lockfile で再試行します。" >&2
    env $node_env CI=true pnpm install --no-frozen-lockfile --dangerously-allow-all-builds; or echo "[$flavor] install が非ゼロ終了（続行して build で判定）" >&2
end

# 前の flavor の成果物を消してから組む（vite は emptyOutDir: false のため）
rm -rf built/_frontend_vite_ built/_sourcemaps_ built/debug-ids.json

# 検証用オプトイン: RIRICA_FRONTEND_ONLY_BUILD=1 で backend を省いた frontend のみビルドを試せる。
# 全 31 本での成果物一致が確認できるまでは既定で従来の `pnpm build` を使う
# FRONTEND_SOURCEMAP=hidden: Sentry 用のマップも出す
set -l build_ok 0
if test "$RIRICA_FRONTEND_ONLY_BUILD" = "1"
    env $node_env FRONTEND_SOURCEMAP=hidden pnpm build-pre; and env $node_env FRONTEND_SOURCEMAP=hidden pnpm --filter ./packages/frontend... build; and set build_ok 1
else
    env $node_env FRONTEND_SOURCEMAP=hidden pnpm build; and set build_ok 1
end

rm -f .npmrc
# stub-vendor-emoji-assets.mjs が置いた vendor/*.tgz を消す（vendor/.gitignore が無視しているものだけ）
test -d vendor; and git clean -fdXq vendor
cd $root

if test $build_ok -ne 1
    echo "[$flavor] ビルドに失敗しました。" >&2
    exit 1
end

# 旧い版（loader/ と locale inliner が無い）は、起動の手前の素材を variant に置く
node script/legacy-frontend-loader.mjs misskey; or begin
    echo "[$flavor] 旧い版の loader の用意に失敗しました。" >&2
    exit 1
end
fish script/collect-sourcemaps-step.fish $flavor

echo "==== [$flavor] frontends/$flavor へ退避 ===="
node script/lib/archive-flavor-output.mjs $flavor; or exit 1
