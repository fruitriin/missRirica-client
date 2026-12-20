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

const state = { bundles: [], current: 'builtin', nextId: null, nextFails: new Set(), calls: [], checks: 0, downloadGate: null };
const U = {
	current: async () => ({ bundle: state.bundles.find((b) => b.id === state.current) }),
	list: async () => ({ bundles: state.bundles.map((b) => ({ ...b })) }),
	getNextBundle: async () => (state.nextId == null ? null : state.bundles.find((b) => b.id === state.nextId)),
	next: async ({ id }) => {
		state.calls.push(['next', id]);
		if (state.nextFails.has(id)) throw new Error('bundle is broken');
		state.nextId = id;
	},
	set: async ({ id }) => { state.calls.push(['set', id]); },
	delete: async ({ id }) => {
		state.calls.push(['delete', id]);
		state.bundles = state.bundles.filter((b) => b.id !== id);
	},
	download: async (o) => {
		state.calls.push(['download', o.version]);
		if (state.downloadGate != null) await state.downloadGate;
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
	clearTimeout: () => {},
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
	if (u.endsWith('/changelog-variants.json')) return { ok: true, json: async () => variantLog };
	return { ok: false };
};
let variantLog = [];

const lu = await import('../../src/shell/live-update.js');
const toasts = [];
await lu.startLiveUpdate({
	// サーバーの名前の行（{ variant, label }。build-shell が script/variant-rules.json の labels から足す）
	assets: { shellVersion: '2.0.4', default: '2026.11.1', updater: { url: 'https://u.test' }, variants: {}, variantRules: [{ match: 'MISTEMS', variant: 'mistems' }, { variant: 'io', label: 'misskey.io' }] },
	toast(body, options) { toasts.push([body, options?.version]); },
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
	state.downloadGate = null;
});

/** download() を止めておき、release() で進める */
function holdDownload() {
	let release = () => {};
	state.downloadGate = new Promise((resolve) => { release = resolve; });
	return () => { state.downloadGate = null; release(); };
}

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

// ---- 取得の途中の片付けと、起動を待たせる取得を裏に回す（2026-12-10） ----

test('裏での取得の途中は、前面に戻ったときの確認で取得を重ねない', async () => {
	const release = holdDownload();
	const fetching = lu.fetchMissingVariant('io', () => {});
	await settle();
	assert.deepEqual(state.calls, [['download', 'v2']]);
	assert.equal(await lu.checkForUpdate({ force: true }), 'skipped');
	assert.deepEqual(state.calls, [['download', 'v2']]);
	release();
	const result = await fetching;
	assert.equal(result.ok, true);
	assert.equal(result.bundle.id, 'fresh');
	await settle();
});

test('手元に無い variant の取得は起動を待たせず、取得し終えたら set() ではなく next() にする（切り替えは switchToBundle）', async () => {
	const progress = [];
	const result = await lu.fetchMissingVariant('io', (p) => progress.push(p));
	assert.equal(result.ok, true);
	await settle();
	assert.deepEqual(state.calls.filter((c) => c[0] !== 'delete'), [['download', 'v2'], ['next', 'fresh']]);
	assert.equal(state.nextId, 'fresh');
	// 取得の前は準備、manifest を受け取ったら 0% と、percent を線形に読めるか（Android 2.0.4 は読めない）
	assert.deepEqual(progress[0], { phase: 'prepare' });
	assert.equal(progress.find((p) => p.phase === 'download')?.linear, false);
	await lu.switchToBundle(result.bundle);
	assert.deepEqual(state.calls.at(-1), ['set', 'fresh']);
});

test('拾い直しの next() が失敗しても、別の取得の途中なら消さない', async () => {
	state.bundles.push({ id: 'broken', version: 'v2', status: 'pending' }, { id: 'dl', version: 'v2', status: 'downloading' });
	state.nextFails.add('broken');
	store.set('ririca:otaDownloads', JSON.stringify([{ version: 'v2', variants: ['2026.11.1', 'io'], id: 'broken', at: Date.now() }]));
	await lu.checkForUpdate({ force: true });
	assert.ok(!state.calls.some((c) => c[0] === 'delete' && c[1] === 'broken'));
	assert.ok(!state.calls.some((c) => c[0] === 'delete' && c[1] === 'dl'));
	await settle();
});

test('Plan 0024: n が変わった版で起動したら「アプリを更新しました（2.0.6（更新 2））」、m だけなら控えだけ', async () => {
	const origSetTimeout = globalThis.window.setTimeout;
	globalThis.window.setTimeout = (fn) => { fn(); return 0; };
	try {
		toasts.length = 0;
		variantLog = [
			{ date: 'd', versions: ['2.0.6+ota.2.1'], changes: [{ variant: 'io', change: 'rebuilt' }] },
			{ date: 'd', versions: ['2.0.6+ota.1.1'], changes: [{ variant: 'mistems', change: 'rebuilt' }] },
		];
		// 同梱で起動 → 何も出さず、ストアの版を覚える
		lu.noticeApplied({ kind: 'builtin', version: '2.0.6' });
		assert.equal(store.get('ririca:otaApplied'), '2.0.6');
		// 同梱と同じシェル（ota.0.1）→ 案内しない。使っていないフォークの更新は控えにも残さない
		variantLog.push({ date: 'd', versions: ['2.0.6+ota.0.1'], changes: [{ variant: 'mistems', change: 'rebuilt' }] });
		lu.noticeApplied({ kind: 'ota', version: '2.0.6+ota.0.1' });
		await settle();
		assert.deepEqual(toasts, []);
		assert.equal(store.get('ririca:systemMessages'), undefined);
		// シェルが変わった → トースト
		lu.noticeApplied({ kind: 'ota', version: '2.0.6+ota.2.0' });
		assert.deepEqual(toasts, [['アプリを更新しました（2.0.6（更新 2））', '2.0.6+ota.2.0']]);
		// m だけ → トーストは出さず、使っているフォーク（io）が変わったので控えに残す
		lu.noticeApplied({ kind: 'ota', version: '2.0.6+ota.2.1' });
		await settle();
		assert.equal(toasts.length, 1);
		const [message] = JSON.parse(store.get('ririca:systemMessages'));
		assert.equal(message.log, 'variants');
		assert.equal(message.version, '2.0.6+ota.2.1');
		assert.match(message.body, /misskey\.io 用のフォークを更新しました/);
		// 同じ版でもう一度起動しても何もしない
		lu.noticeApplied({ kind: 'ota', version: '2.0.6+ota.2.1' });
		await settle();
		assert.equal(JSON.parse(store.get('ririca:systemMessages')).length, 1);
	} finally {
		globalThis.window.setTimeout = origSetTimeout;
	}
});

test('Plan 0024 レビュー L3: ロールバック・同梱に戻ったあとで、案内済みの n の「アプリを更新しました」を繰り返さない', async () => {
	const origSetTimeout = globalThis.window.setTimeout;
	globalThis.window.setTimeout = (fn) => { fn(); return 0; };
	try {
		toasts.length = 0;
		variantLog = [];
		lu.noticeApplied({ kind: 'ota', version: '2.0.6+ota.3.0' });
		assert.equal(toasts.length, 1);
		// 3 が取り下げられて 2 に戻る → 案内しない
		lu.noticeApplied({ kind: 'ota', version: '2.0.6+ota.2.1' });
		// 同梱に戻ってから 3 をまた取る → 案内しない
		lu.noticeApplied({ kind: 'builtin', version: '2.0.6' });
		lu.noticeApplied({ kind: 'ota', version: '2.0.6+ota.3.1' });
		assert.equal(toasts.length, 1);
		// 新しい n なら案内する
		lu.noticeApplied({ kind: 'ota', version: '2.0.6+ota.4.0' });
		assert.deepEqual(toasts.at(-1), ['アプリを更新しました（2.0.6（更新 4））', '2.0.6+ota.4.0']);
		// ストアの版が変わったら数え直す
		lu.noticeApplied({ kind: 'builtin', version: '2.0.7' });
		lu.noticeApplied({ kind: 'ota', version: '2.0.7+ota.1.0' });
		assert.equal(toasts.length, 3);
	} finally {
		globalThis.window.setTimeout = origSetTimeout;
	}
});

test('サーバーの名前の表: 同梱の規則の名前の行に、署名を確かめた規則の名前の行を重ねる', () => {
	assert.deepEqual(lu.variantServerLabels(), { io: 'misskey.io' });
	// 署名付きの新しい規則に名前の行があれば、同梱の表の上に重ねる（足したフォーク・直した名前）
	store.set('ririca:otaVerifiedRules', JSON.stringify({ version: '2.0.6+ota.1.2', rules: [{ match: 'x', variant: 'nala' }, { variant: 'io', label: 'io.example' }, { variant: 'nala', label: 'misskey.t1nyb0x.cloud' }] }));
	assert.deepEqual(lu.variantServerLabels(), { io: 'io.example', nala: 'misskey.t1nyb0x.cloud' });
	// 名前の行を持たない古い版の署名付きの規則なら、同梱の表が残る
	store.set('ririca:otaVerifiedRules', JSON.stringify({ version: '2.0.5+ota.20261217.3', rules: [{ match: 'MISTEMS', variant: 'mistems' }] }));
	assert.deepEqual(lu.variantServerLabels(), { io: 'misskey.io' });
});

// ---- 使わなくなった variant の猶予（14 日。2026-12-20 オーナーの決定、Plan 0026 項目6） ----

test('使わなくなった variant は 14 日を過ぎると取る variant から外れ、記録も消える', () => {
	const day = 24 * 60 * 60 * 1000;
	const now = Date.now();
	store.set('ririca:variantLastUsed', JSON.stringify({ mistems: now - 13 * day, tempura: now - 15 * day }));
	const names = lu.neededVariants();
	assert.ok(names.includes('mistems'), '13 日前に使った variant は残す');
	assert.ok(!names.includes('tempura'), '15 日前に使った variant は外す');
	assert.ok(names.includes('io'), '台帳のアカウントの variant は猶予と関係なく取る');
	assert.ok(names.includes('2026.11.1'), '既定は猶予と関係なく取る');
	assert.deepEqual(Object.keys(JSON.parse(store.get('ririca:variantLastUsed'))), ['mistems']);
});
