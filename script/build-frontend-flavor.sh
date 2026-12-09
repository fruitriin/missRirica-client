#!/usr/bin/env fish
# 1 flavor 分の frontend を統合 → ビルド → frontends/<flavor>/ へ退避する（Plan 0009）。
# 使い方: fish script/build-frontend-flavor.sh <flavor> <base-ref>
#   例:   fish script/build-frontend-flavor.sh mistems mistems/mistems-main
#         fish script/build-frontend-flavor.sh 2026.11.1 2026.11.1
# 前提: missRirica-client のルートで実行。misskey/ の作業ツリーがクリーンであること。
# 成果物: frontends/<flavor>/{_frontend_vite_, meta.json, _sourcemaps_}

set -l flavor $argv[1]
set -l base $argv[2]
if test -z "$flavor"; or test -z "$base"
    echo "使い方: fish script/build-frontend-flavor.sh <flavor> <base-ref>" >&2
    exit 1
end

echo "==== [$flavor] 統合 (base: $base) ===="
fish script/ririca-統合.sh --base $base --flavor $flavor </dev/null; or begin
    echo "[$flavor] 統合に失敗しました（コンフリクト等）。misskey/ の状態を確認してください。" >&2
    exit 1
end

echo "==== [$flavor] pnpm install + frontend build ===="
fish script/lib/build-checked-out-flavor.fish $flavor
