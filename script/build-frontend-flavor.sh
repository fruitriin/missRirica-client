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
pnpm install --frozen-lockfile; or begin
    # 古いタグでは lockfile 形式の都合で frozen が失敗することがある
    echo "[$flavor] frozen-lockfile で失敗。--no-frozen-lockfile で再試行します。" >&2
    pnpm install --no-frozen-lockfile; or exit 1
end
pnpm build; or begin
    echo "[$flavor] pnpm build に失敗しました。" >&2
    exit 1
end
cd $root

echo "==== [$flavor] frontends/$flavor へ退避 ===="
test -d misskey/built/_frontend_vite_; or begin
    echo "[$flavor] built/_frontend_vite_ がありません。" >&2
    exit 1
end
rm -rf frontends/$flavor
mkdir -p frontends/$flavor
cp -R misskey/built/_frontend_vite_ frontends/$flavor/_frontend_vite_
cp misskey/built/meta.json frontends/$flavor/meta.json
echo "[$flavor] 完了: frontends/$flavor"
