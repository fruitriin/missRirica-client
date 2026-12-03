#!/usr/bin/env fish
# variant ビルド直後の共通手順: Sentry 用のソースマップを misskey/built/_sourcemaps_ に取り出し、
# built/_frontend_vite_ からは .map を消す（Plan 0013 項目 4）。
# build-frontend-flavor.sh / build-flavor-only.sh が pnpm build の直後に呼ぶ。
# マップが作れなくてもビルドは失敗させない（マップは任意の付属物）。
# 使い方: fish script/collect-sourcemaps-step.fish <flavor>（missRirica-client のルートで実行）

set -l flavor $argv[1]
set -l root (pwd)
# 前の flavor のマップを取り違えないよう、先に消す
rm -rf misskey/built/_sourcemaps_
set -l tsx $root/misskey/packages/frontend/node_modules/.bin/tsx
if test -x $tsx
    $tsx script/collect-frontend-sourcemaps.mjs misskey misskey/built/_sourcemaps_
    or echo "[$flavor] ソースマップの取り出しに失敗しました（ビルドは続行。build-shell が .map を同梱から外します）" >&2
else
    echo "[$flavor] tsx が無いのでソースマップを取り出しません" >&2
    find misskey/built/_frontend_vite_ -name '*.map' -delete
end
