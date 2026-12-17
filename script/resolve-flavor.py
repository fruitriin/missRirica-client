#!/usr/bin/env python3
# 旧タグベースへの ririca/* cherry-pick で出る既知コンフリクトを
# パターン解決する補助。misskey/ 内で、コンフリクト状態のときに呼ぶ。
# 使い方: python3 ../script/resolve-flavor.py <store-compliance|token-signin>
import re
import subprocess
import sys

mode = sys.argv[1]
CONST = "const isStandaloneServing = url !== window.location.origin && '__ririca' in window;\n"


def read(p):
    with open(p, encoding='utf-8') as f:
        return f.read()


def write(p, s):
    with open(p, 'w', encoding='utf-8') as f:
        f.write(s)


def keep_head(s):
    return re.sub(r"<<<<<<< HEAD\n(.*?)=======\n.*?>>>>>>> [^\n]*\n", r"\1", s, flags=re.S)


def add_url_import(s):
    return s.replace("import { instanceName } from '@@/js/config.js';",
                     "import { instanceName, url } from '@@/js/config.js';")


def ensure_const(s, anchors):
    if 'const isStandaloneServing' in s:
        return s
    for a in anchors:
        if a in s:
            return s.replace(a, CONST + '\n' + a, 1)
    raise SystemExit(f'const anchor not found; anchors={anchors}')


touched = []
if mode == 'store-compliance':
    p = 'packages/frontend/src/components/MkVisitorDashboard.vue'
    s = add_url_import(keep_head(read(p)))
    s = s.replace('<MkButton :class="$style.mainAction" full rounded gradate data-testid="signup"',
                  '<MkButton v-if="!isStandaloneServing" :class="$style.mainAction" full rounded gradate data-testid="signup"')
    # CherryPick 系（kokonect-link/cherrypick・hataskey）は data-testid ではなく data-cy-signup（2026-12-17）。
    # hataskey は間に :disabled などの属性を挟むので、同じタグの中に data-cy-signup があれば v-if を足す
    # （v-if がタグのどこかに既にあれば足さない。data-cy-signup-submit などには当てない）。
    # maniakey は「タイムラインを見てみる」ボタン（@click="lookLocalTimeline()"）にも data-cy-signup を付けているので、
    # @click="signup()" のボタンだけに当てる（2026-12-18、Plan 0023 の作り直しで気づいた）
    s = re.sub(r'<MkButton (?![^>]*\bv-if=)(?=[^>]*@click="signup\(\)")([^>]*?\bdata-cy-signup(?![-\w]))', r'<MkButton v-if="!isStandaloneServing" \1', s)
    s = s.replace('<MkButton :class="$style.mainAction" full rounded type="a" target="_blank" rel="noopener" href="https://misskey-hub.net/servers/"',
                  '<MkButton v-if="!isStandaloneServing" :class="$style.mainAction" full rounded type="a" target="_blank" rel="noopener" href="https://misskey-hub.net/servers/"')
    s = ensure_const(s, ['const stats = ref', 'const XActiveUsersChart'])
    assert 'v-if="!isStandaloneServing"' in s and s.count('<<<') == 0
    write(p, s)
    touched.append(p)

    p2 = 'packages/frontend/src/ui/visitor.vue'
    s = add_url_import(keep_head(read(p2)))
    s = s.replace('<MkButton primary rounded :class="$style.headerButton" @click="goHome"',
                  '<MkButton v-if="!isStandaloneServing" primary rounded :class="$style.headerButton" @click="goHome"', 1)
    s = ensure_const(s, ['const isRoot = computed(', 'const pageMetadata = ref'])
    assert s.count('<<<') == 0
    write(p2, s)
    touched.append(p2)

elif mode == 'token-signin':
    # 通知設定ページ: import 行の衝突（ベース独自 import × ririca-bridge import）は両方残す
    p0 = 'packages/frontend/src/pages/settings/notifications.vue'
    s = read(p0)
    if '<<<<<<<' in s:
        s = keep_head(s)
        if 'ririca-bridge.js' not in s:
            anchor = "import MkUserCardMini from '@/components/MkUserCardMini.vue';\n"
            if anchor not in s:
                raise SystemExit('notifications.vue: import anchor not found')
            s = s.replace(anchor, anchor + "import { isStandaloneServing, openRiricaNotificationSettings } from '@/utility/ririca-bridge.js';\n", 1)
        assert s.count('<<<') == 0
        write(p0, s)
        touched.append(p0)

    p = 'packages/frontend/src/components/MkVisitorDashboard.vue'
    s = keep_head(read(p))
    if 'openRiricaLauncher()' not in s:
        old = 'function signin() {\n'
        if old not in s:
            old = 'async function signin() {\n'
        assert old in s
        s = s.replace(old, old + '\tif (openRiricaLauncher()) return;\n', 1)
    if "ririca-bridge.js" not in s:
        for a in ["import { openInstanceMenu } from '@/ui/_common_/common.js';\n",
                  "import MkNumber from '@/components/MkNumber.vue';\n",
                  "import { instance } from '@/instance.js';\n"]:
            if a in s:
                s = s.replace(a, a + "import { openRiricaLauncher } from '@/utility/ririca-bridge.js';\n", 1)
                break
        else:
            raise SystemExit('import anchor not found')
    assert s.count('<<<') == 0
    write(p, s)
    touched.append(p)
else:
    raise SystemExit(f'unknown mode: {mode}')

# 既知パターン以外のファイルにコンフリクトが残っていると、ステージしてビルドまで気づけない
# （2026-12-02 の mistems × token-signin で実害）。全コンフリクトファイルを対象にマーカー残を検査する
unmerged = subprocess.run(['git', 'diff', '--name-only', '--diff-filter=U'],
                          capture_output=True, text=True, check=True).stdout.split()
leftover = []
for f in unmerged:
    try:
        with open(f, encoding='utf-8', errors='replace') as fh:
            if '<<<<<<<' in fh.read():
                leftover.append(f)
    except OSError:
        pass
if leftover:
    raise SystemExit('コンフリクトマーカーが残っています（手動解決してください）: ' + ', '.join(leftover))

# untracked（fluent-emojis/ 等）を巻き込まないよう、解決対象とコンフリクト解消済みファイルだけを明示的に add する
to_stage = sorted(set(touched) | set(unmerged))
if to_stage:
    subprocess.run(['git', 'add', '--', *to_stage], check=True)
print(f'resolved: {mode}')
