#!/usr/bin/env fish
# 旧い Misskey タグを今の pnpm（10.32+ / 11）でビルドするための、ビルド時だけの一時的な手直し。
# misskey/ の中で呼ぶ（作業ツリーを書き換える。コミットはしない — 次の統合・ビルドの
# git reset --hard で戻る）。統合し直すたびに手直しが消えないよう、ビルドスクリプト側で毎回当てる。
#
# - package.json の pnpm.ignoredBuiltDependencies と pnpm-workspace.yaml の
#   onlyBuiltDependencies の併存は ERR_PNPM_CONFIG_CONFLICT_BUILT_DEPENDENCIES になる
#   （2026.3.2 系。以前は統合ブランチに手で入れていた直しと同じ: 前者を消し、re2 を外す）

if test -f package.json; and test -f pnpm-workspace.yaml
    if jq -e '.pnpm.ignoredBuiltDependencies' package.json >/dev/null 2>&1
        and grep -q '^onlyBuiltDependencies:' pnpm-workspace.yaml
        jq 'del(.pnpm.ignoredBuiltDependencies)' package.json > package.json.tmp; and mv package.json.tmp package.json
        # 以前 2026.3.2 の統合ブランチに手で入れていた直しと同じく re2 も外す（理由は記録が残っていない）
        sed -i '' '/^  - re2$/d' pnpm-workspace.yaml
        echo "pnpm-compat-fixups: ignoredBuiltDependencies を外した（onlyBuiltDependencies と衝突）"
    end
end

# fork が git 管理外の vendor/*.tgz を @misskey-dev/emoji-assets として要求するとき（mewl）、ビルド用の代わりを置く。
# 置いた tgz はビルドのあとで build-*-flavor*.sh が `git clean -fdXq vendor` で消す
set -l root (path dirname (status dirname))
node $root/script/stub-vendor-emoji-assets.mjs .; or echo "pnpm-compat-fixups: vendor の emoji-assets の代わりを置けなかった（続行して install で判定）"
