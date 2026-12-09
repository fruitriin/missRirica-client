// live-update.js をモックのプラグインで動かす（取得済みの版の拾い直しの失敗・間隔の扱い。2.0.4 のコードレビュー L1・L3）。実行: npm test
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// live-update.js の記録（[ota] …）はテストの出力に出さない
const originalLog = console.log;
console.log = (...args) => { if (!String(args[0]).startsWith('[ota]')) originalLog(...args); };

const store = new Map();
globalThis.localStorage = {
	getItem: (k) => (store.has(k) ? store.get(k) : null),
	setItem: (k, v) => store.set(k, String(v)),
	removeItem: (k) => store.delete(k),
};
globalThis.document = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });

const state = { bundles: [], current: 'builtin', nextId: null, nextFails: new Set(), calls: [], checks: 0 };
const U = {
	current: async () => ({ bundle: state.bundles.find((b) => b.id === state.current) }),
	list: async () => ({ bundles: state.bundles.map((b) => ({ ...b })) }),
	getNextBundle: async () => (state.nextId == null ? null : state.bundles.find((b) => b.id === state.nextId)),
	next: async ({ id }) => {
		state.calls.push(['next', id]);
		if (state.nextFails.has(id)) throw new Error('bundle is broken');
		state.nextId = id;
	},
	set: async () => {},
	delete: async ({ id }) => {
		state.calls.push(['delete', id]);
		state.bundles = state.bundles.filter((b) => b.id !== id);
	},
	download: async (o) => {
		state.calls.push(['download', o.version]);
		const b = { id: 'fresh', version: o.version, status: 'pending' };
		state.bundles.push(b);
		return b;
	},
	addListener: async () => ({ remove: async () => {} }),
	notifyAppReady: async () => {},
	getFailedUpdate: async () => null,
};
globalThis.window = {
	Capacitor: {
		getPlatform: () => 'android',
		Plugins: { CapacitorUpdater: U, App: { getInfo: async () => ({ version: '2.0.4', build: '20007' }), addListener() {} } },
	},
	setTimeout: () => 0,
};
globalThis.fetch = async (url, opts) => {
	const u = String(url);
	if (u.includes('/check')) {
		state.checks++;
		return { ok: true, json: async () => ({ version: 'v2', catalog: { default: '2026.11.1', variants: { '2026.11.1': 'a', io: 'b' } } }) };
	}
	if (u.includes('/manifest')) {
		return { ok: true, json: async () => ({ version: JSON.parse(opts.body).version, manifest: [], session_key: '', variants: ['2026.11.1', 'io'], files: 1, bytes: 1 }) };
	}
	return { ok: false };
};

const lu = await import('../../src/shell/live-update.js');
await lu.startLiveUpdate({
	assets: { shellVersion: '2.0.4', default: '2026.11.1', updater: { url: 'https://u.test' }, variants: {} },
	toast() {},
	isMisskeyScreen: () => false,
	loadAccounts: () => [{ frontendVariant: 'io' }],
});
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => globalThis.setTimeout(r, 0)); };
await settle();

beforeEach(() => {
	lu.resetInfoCachesForTest();
	store.clear();
	state.bundles = [{ id: 'builtin', version: '2.0.4', status: 'success' }];
	state.current = 'builtin';
	state.nextId = null;
	state.nextFails = new Set();
	state.calls = [];
	state.checks = 0;
});

test('L1: 拾い直しの next() が失敗したら、その版を消してふつうの取得に進む', async () => {
	state.bundles.push({ id: 'broken', version: 'v2', status: 'pending' });
	state.nextFails.add('broken');
	store.set('ririca:otaDownloads', JSON.stringify([{ version: 'v2', variants: ['2026.11.1', 'io'], id: 'broken', at: Date.now() }]));
	const result = await lu.checkForUpdate({ force: true });
	assert.equal(result, 'downloaded');
	assert.deepEqual(state.calls.slice(0, 4), [['next', 'broken'], ['delete', 'broken'], ['download', 'v2'], ['next', 'fresh']]);
	assert.ok(!JSON.parse(store.get('ririca:otaDownloads')).some((r) => r.id === 'broken'));
	await settle();
});

test('L3: 拾い直せない候補（variant が足りない）では、1 時間の間隔を無視して確かめ直さない', async () => {
	state.bundles.push({ id: 'ota1', version: 'v1', status: 'success' }, { id: 'partial', version: 'v2', status: 'pending' });
	state.current = 'ota1';
	store.set('ririca:otaLastCheck', String(Date.now()));
	store.set('ririca:otaCatalog', JSON.stringify({ version: 'v2', native: '2.0.4', catalog: { variants: { '2026.11.1': 'a', io: 'b' } } }));
	store.set('ririca:otaDownloads', JSON.stringify([{ version: 'v2', variants: ['2026.11.1'], id: 'partial', at: Date.now() }]));
	assert.equal(await lu.checkForUpdate(), 'skipped');
	assert.equal(state.checks, 0);
	// 使う variant を含む候補なら確かめ直して拾い直す
	store.set('ririca:otaDownloads', JSON.stringify([{ version: 'v2', variants: ['2026.11.1', 'io'], id: 'partial', at: Date.now() }]));
	assert.equal(await lu.checkForUpdate(), 'downloaded');
	assert.equal(state.checks, 1);
	assert.deepEqual(state.calls.filter((c) => c[0] === 'next'), [['next', 'partial']]);
	await settle();
});

test('L3: 除外中の版の候補では確かめ直さない', async () => {
	state.bundles.push({ id: 'ota1', version: 'v1', status: 'success' }, { id: 'cand', version: 'v2', status: 'pending' });
	state.current = 'ota1';
	store.set('ririca:otaLastCheck', String(Date.now()));
	store.set('ririca:otaCatalog', JSON.stringify({ version: 'v2', native: '2.0.4', catalog: { variants: { '2026.11.1': 'a', io: 'b' } } }));
	store.set('ririca:otaDownloads', JSON.stringify([{ version: 'v2', variants: ['2026.11.1', 'io'], id: 'cand', at: Date.now() }]));
	store.set('ririca:otaFailed', JSON.stringify([{ version: 'v2', count: 1, at: Date.now() }]));
	assert.equal(await lu.checkForUpdate(), 'skipped');
	assert.equal(state.checks, 0);
	await settle();
});
