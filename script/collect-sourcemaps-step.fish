#!/usr/bin/env fish
# variant ビルド直後の共通手順: Sentry 用のソースマップを misskey/built/_sourcemaps_ に取り出し、
# built/_frontend_vite_ からは .map を消す。
# build-frontend-flavor.sh / build-flavor-only.sh が pnpm build の直後に呼ぶ。
# マップが作れなくてもビルドは失敗させない（マップは任意の付属物）。
# 使い方: fish script/collect-sourcemaps-step.fish <flavor>（missRirica-client のルートで実行）

set -l flavor $argv[1]
set -l root (pwd)
# 前の flavor のマップ・Debug ID の一覧を取り違えないよう、先に消す
rm -rf misskey/built/_sourcemaps_ misskey/built/debug-ids.json
set -l tsx $root/misskey/packages/frontend/node_modules/.bin/tsx
# locale inliner より前のベース（本家 2025.4 系・MisskeyIO の 2025.4.1-mhq など）の frontend は tsx を持たない。
# その形は locale inliner（TypeScript）を読まずに _frontend_vite_ の直下のマップを取り出すだけなので、node で動かす
set -l runner
if test -x $tsx
    set runner $tsx
else if not test -e misskey/packages/frontend-builder/locale-inliner.ts; and not test -d misskey/built/_frontend_vite_/scripts
    set runner node
end
if test -n "$runner"
    $runner script/collect-frontend-sourcemaps.mjs misskey misskey/built/_sourcemaps_
    or echo "[$flavor] ソースマップの取り出しに失敗しました（ビルドは続行。build-shell が .map を同梱から外します）" >&2
    # マップを取り出せた JS に Sentry の Debug ID を入れる（Plan 0028 項目 4。locale inliner の再現より後に入れる）
    if test -d misskey/built/_sourcemaps_
        node script/inject-debug-ids.mjs misskey/built --flavor $flavor
        or echo "[$flavor] Debug ID を入れられませんでした（ビルドは続行。Sentry は release と URL で突き合わせる）" >&2
    end
else
    echo "[$flavor] tsx が無いのでソースマップを取り出しません" >&2
    find misskey/built/_frontend_vite_ -name '*.map' -delete
end
