// 「アプリを更新しました」の案内（live-update.js の noticeApplied）を、TLA+ のモデル（formal/ota-notice/OtaNotice.tla）と
// 同じ不変条件 O1〜O3（formal/ota-notice/ORACLE.md）で確かめる。実行: npm test
// - TLC の反例（formal/ota-notice/traces/current-told.json）を、実装の操作の列として再生する
// - 実装の操作の列を深さ 4 まで総当たりする（範囲: ストアの版 3 つ・版名 10 個。2.0.6 から始める列と、古い形の版名が残る 2.0.5 から
//   始める列。FORMAL_DEPTH で深さを変えられる）。古い形の版名の案内の重複（O1）は「これまでどおり」なので数えない
// ページの読み込み直し（起動・裏での next()・ロールバック）では、前のページの whenVisible の待ちとタイマーが消える
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const originalLog = console.log;
console.log = (...args) => { if (!String(args[0]).startsWith('[ota]')) originalLog(...args); };

const store = new Map();
globalThis.localStorage = {
	getItem: (k) => (store.has(k) ? store.get(k) : null),
	setItem: (k, v) => store.set(k, String(v)),
	removeItem: (k) => store.delete(k),
};

// 端末の環境（モデルの running・visible と、ページが持つ待ち）
const env = { visible: false, listeners: [], timers: [] };
globalThis.document = {
	get visibilityState() { return env.visible ? 'visible' : 'hidden'; },
	addEventListener(type, fn) { if (type === 'visibilitychange') env.listeners.push(fn); },
	removeEventListener(type, fn) { env.listeners = env.listeners.filter((f) => f !== fn); },
};
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
globalThis.window = {
	Capacitor: {
		getPlatform: () => 'android',
		Plugins: {
			CapacitorUpdater: {
				current: async () => ({ bundle: { id: 'builtin', version: '2.0.6' } }),
				list: async () => ({ bundles: [] }),
				getNextBundle: async () => null,
				addListener: async () => ({ remove: async () => {} }),
				notifyAppReady: async () => {},
				getFailedUpdate: async () => null,
			},
			App: { getInfo: async () => ({ version: '2.0.6', build: '1' }), addListener() {} },
		},
	},
	setTimeout: (fn) => { env.timers.push(fn); return 0; },
	clearTimeout: () => {},
};
globalThis.fetch = async (url) => (String(url).endsWith('/changelog-variants.json') ? { ok: true, json: async () => [] } : { ok: false });

const lu = await import('../../src/shell/live-update.js');
const toasts = [];
await lu.startLiveUpdate({
	assets: { shellVersion: '2.0.6', default: '2026.11.1', updater: { url: 'https://u.test' }, variants: {}, variantRules: [] },
	toast(body, options) { toasts.push({ body, version: options?.version }); },
	isMisskeyScreen: () => false,
	loadAccounts: () => [],
});
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => globalThis.setTimeout(r, 0)); };
await settle();

const NATIVES = ['2.0.5', '2.0.6', '2.0.7'];
const VERSIONS = {
	// 2.0.5 には新しい形の OTA を配らない方針だが（Plan 0024）、updater は受け付けるので、古い形 → ota.0.1 の経路も試す
	'2.0.5': ['2.0.5', '2.0.5+ota.20261217.3', '2.0.5+ota.0.1'],
	'2.0.6': ['2.0.6', '2.0.6+ota.0.1', '2.0.6+ota.1.0', '2.0.6+ota.1.1', '2.0.6+ota.2.0'],
	'2.0.7': ['2.0.7', '2.0.7+ota.1.0'],
};
const parse = (v) => {
	const date = /^(\d+\.\d+\.\d+)\+ota\.(\d{8})\.(\d+)$/.exec(v);
	if (date != null) return { native: date[1], form: 'date', n: null };
	const m = /^(\d+\.\d+\.\d+)(?:\+ota\.(\d+)\.(\d+))?$/.exec(v);
	return m[2] == null ? { native: m[1], form: 'store', n: 0 } : { native: m[1], form: 'rev', n: Number(m[2]), m: Number(m[3]) };
};

/** 端末を初期状態に戻す（localStorage を消し、止まっている状態から） */
function reset(installed = 1) {
	store.clear();
	toasts.length = 0;
	Object.assign(env, { visible: false, listeners: [], timers: [], running: null, installed });
}

const dispatch = () => { for (const fn of [...env.listeners]) fn(); };
const ACTIONS = {
	Launch(version, vis) {
		if (parse(version).native !== NATIVES[env.installed]) return false;
		Object.assign(env, { running: version, visible: vis, listeners: [], timers: [] });
		lu.resetInfoCachesForTest();
		lu.noticeApplied({ kind: parse(version).form === 'store' ? 'builtin' : 'ota', version });
		return true;
	},
	Show() {
		if (env.running == null || !env.visible || env.timers.length === 0) return false;
		const timers = env.timers;
		env.timers = [];
		for (const fn of timers) fn();
		return true;
	},
	Hide() {
		if (env.running == null || !env.visible) return false;
		env.visible = false;
		dispatch();
		return true;
	},
	Unhide() {
		if (env.running == null || env.visible) return false;
		env.visible = true;
		dispatch();
		return true;
	},
	Kill() {
		if (env.running == null) return false;
		Object.assign(env, { running: null, visible: false, listeners: [], timers: [] });
		return true;
	},
	StoreUpdate() {
		if (env.installed >= NATIVES.length - 1) return false;
		Object.assign(env, { installed: env.installed + 1, running: null, visible: false, listeners: [], timers: [] });
		return true;
	},
};

/** 出た「アプリを更新しました」を (ストアの版, n) ごとに数える */
function shellNotices() {
	const count = new Map();
	for (const t of toasts) {
		if (!t.body.startsWith('アプリを更新しました')) continue;
		const p = parse(t.version);
		if (p.form === 'date') continue; // 古い形はこれまでどおり（版名が変われば案内する）。O1・O3 の対象外
		const key = `${p.native}#${p.n}`;
		count.set(key, (count.get(key) ?? 0) + 1);
	}
	return count;
}

/** O1〜O3 のうち破れたものの説明（ORACLE.md）。空なら成り立っている */
function violations() {
	const v = [];
	const count = shellNotices();
	for (const [key, c] of count) {
		if (c > 1) v.push(`O1: ${key} の「アプリを更新しました」が ${c} 回出た`);
		if (key.endsWith('#0')) v.push(`O3: 同梱と同じシェル（${key}）で「アプリを更新しました」が出た`);
	}
	const pending = env.timers.length > 0 || env.listeners.length > 0;
	if (env.running != null && env.visible && !pending) {
		const p = parse(env.running);
		if (p.form === 'rev' && p.n > 0) {
			const told = [...count.keys()].some((key) => {
				const [native, n] = key.split('#');
				return native === p.native && Number(n) >= p.n;
			});
			if (!told) v.push(`O2: ${env.running} を前面で使っているのに、n = ${p.n} 以上の「アプリを更新しました」が一度も出ていない`);
		}
	}
	return v;
}

const label = (step) => (step[0] === 'Launch' ? `Launch(${step[1]}, ${step[2] ? '前面' : '裏'})` : step[0]);

test('TLC の反例（formal/ota-notice/traces/current-told.json）を実装で再生しても O1〜O3 が成り立つ', async () => {
	const trace = JSON.parse(readFileSync(new URL('../../formal/ota-notice/traces/current-told.json', import.meta.url), 'utf8'));
	const steps = trace.states.slice(1).map(({ action: [name, v, vis] }) => {
		if (name !== 'Launch') return [name];
		return ['Launch', v.form === 'store' ? v.native : `${v.native}+ota.${v.n}.${v.m}`, vis];
	});
	reset();
	for (const step of steps) {
		assert.ok(ACTIONS[step[0]](...step.slice(1)), `モデルの手 ${label(step)} を実装で起こせない（モデルと実装の対応がずれている）`);
	}
	await settle();
	assert.deepEqual(violations(), [], `手順: ${steps.map(label).join(' → ')}`);
});

test('実装の操作の列を総当たりしても O1〜O3 が成り立つ', async (t) => {
	const depth = Number(process.env.FORMAL_DEPTH ?? 4);
	const candidates = [
		...Object.values(VERSIONS).flat().flatMap((v) => [['Launch', v, false], ['Launch', v, true]]),
		['Show'], ['Hide'], ['Unhide'], ['Kill'], ['StoreUpdate'],
	];
	let explored = 0;
	let start = 1;
	const failures = [];
	// 深さ優先で、手が起こせる列だけを作り直しながら試す（毎回、初期状態から再生する）
	const walk = async (prefix) => {
		if (failures.length > 0) return;
		for (const step of candidates) {
			reset(start);
			let ok = true;
			for (const s of [...prefix, step]) {
				if (!ACTIONS[s[0]](...s.slice(1))) { ok = false; break; }
			}
			if (!ok) continue;
			explored++;
			const v = violations();
			if (v.length > 0) {
				failures.push(`${v.join(' / ')}\n  手順: ${[...prefix, step].map(label).join(' → ')}`);
				return;
			}
			if (prefix.length + 1 < depth) await walk([...prefix, step]);
		}
		if (explored % 2000 === 0) await settle();
	};
	for (start of [1, 0]) await walk([]); // 2.0.6 から始める列と、2.0.5 から始める列
	t.diagnostic(`深さ ${depth} までの ${explored} 通りの列を試した`);
	assert.deepEqual(failures, [], `${explored} 通りの列を試した`);
	assert.ok(explored > 1000, `試した列が少なすぎる（${explored}）`);
	// 空虚でないことの確認: 「アプリを更新しました」が出る列がある
	reset();
	ACTIONS.Launch('2.0.6+ota.1.0', true);
	ACTIONS.Show();
	assert.equal(shellNotices().get('2.0.6#1'), 1);
});
