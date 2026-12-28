#!/usr/bin/env node
// 手元の frontends/ を減らす（Plan 0028 項目 6。差分の配信〔ota-publish publish --reuse-previous --only〕で、手元に全 variant が要らなくなったため）。
//
//   node script/prune-frontends.mjs [--keep a,b] [--recent-days 14] [--frontends <dir>]   … 外すものを表示するだけ（既定）
//   node script/prune-frontends.mjs --apply …                                                … frontends.bak/pruned-<時刻>/ へ移す
//
// 残すもの: ストアのビルドに同梱する variant（script/bundled-variants.json）・直近に作った variant（meta.json の更新時刻）・--keep の variant・
// 素材のキャッシュ（client-assets・emoji-assets・_variant-client-assets など meta.json を持たない項目）。
// --apply でも消さずに frontends.bak/ へ移す（同じボリュームなので rename で済む）。本当に消すのは、移した先を確かめてから手で行う。
// variant-watch の鍵が取られているあいだ（定時の実行・対話のセッションが frontends/ を使っている）は --apply しない
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { planPrune } from './lib/prune-frontends-plan.mjs';
import { judgeLock, readLock } from './variant-watch/lib/lock.mjs';
import { lockPath } from './variant-watch/lib/paths.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({
	options: {
		frontends: { type: 'string' },
		keep: { type: 'string', default: '' },
		'recent-days': { type: 'string', default: '14' },
		apply: { type: 'boolean', default: false },
	},
});

const frontendsDir = resolve(values.frontends ?? process.env.RIRICA_FRONTENDS_DIR ?? join(repoRoot, 'frontends'));
const recentDays = Number(values['recent-days']);
if (!Number.isFinite(recentDays) || recentDays < 0) throw new Error('--recent-days は 0 以上の数で指定します');
const bundled = JSON.parse(readFileSync(join(repoRoot, 'script', 'bundled-variants.json'), 'utf-8')).variants;
const keep = values.keep.split(',').map((s) => s.trim()).filter(Boolean);

function dirBytes(dir) {
	let total = 0;
	for (const e of readdirSync(dir, { withFileTypes: true })) {
		const p = join(dir, e.name);
		if (e.isDirectory()) total += dirBytes(p);
		else if (e.isFile()) total += statSync(p).size;
	}
	return total;
}

const entries = readdirSync(frontendsDir, { withFileTypes: true })
	.filter((e) => e.isDirectory())
	.map((e) => {
		const meta = join(frontendsDir, e.name, 'meta.json');
		const isVariant = existsSync(meta);
		return { name: e.name, isVariant, mtimeMs: isVariant ? statSync(meta).mtimeMs : 0, bytes: isVariant ? dirBytes(join(frontendsDir, e.name)) : 0 };
	});
const plan = planPrune({ entries, bundled, keep, recentDays, now: Date.now() });

const gb = (b) => (b / 1024 ** 3).toFixed(2);
console.log(`frontends: ${frontendsDir}`);
for (const k of plan.keep) console.log(`  残す  ${k.name}（${k.reason}）`);
for (const p of plan.prune) console.log(`  外す  ${p.name}（${gb(p.bytes)}GB）`);
const total = plan.prune.reduce((s, p) => s + p.bytes, 0);
console.log(`外す variant: ${plan.prune.length} 本・${gb(total)}GB`);

if (!values.apply) {
	console.log('表示だけです（--apply を付けると frontends.bak/ へ移します）');
	process.exit(0);
}
const lock = judgeLock(readLock(lockPath()));
if (lock.state !== 'free') {
	console.error(`variant-watch の鍵が取られているので移しません: ${lock.reason}`);
	process.exit(1);
}
if (plan.prune.length === 0) process.exit(0);
const dest = join(dirname(frontendsDir), 'frontends.bak', `pruned-${new Date().toISOString().replace(/[:.]/g, '-')}`);
mkdirSync(dest, { recursive: true });
for (const p of plan.prune) renameSync(join(frontendsDir, p.name), join(dest, p.name));
console.log(`${plan.prune.length} 本を ${dest} へ移しました（確かめてから手で消してください）`);
