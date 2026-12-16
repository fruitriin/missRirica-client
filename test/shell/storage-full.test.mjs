// 起動中の localStorage の容量超過からの立ち直り（src/shell/storage-full.js）と、
// 退避（src/shell/storage-profile.js）から idbfallback:: のキーを外すこと。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	IDB_FALLBACK_PREFIX,
	STORAGE_FULL_RELOAD_KEY,
	STORAGE_FULL_RELOAD_WINDOW_MS,
	decideBootStorageFull,
	decideStorageFull,
	describeStorageFull,
	isQuotaExceededError,
	listIdbFallbackKeys,
	measureIdbFallbackKeys,
	readLastStorageFullReload,
	reloadDecidedOnThisPage,
	removeIdbFallbackKeys,
	shouldDropFallbackWrite,
	stripIdbFallbackFromProfile,
	wrapStorageSetItemForFallback,
} from '../../src/shell/storage-full.js';
import {
	PROFILE_PREFIX,
	restoreFrontendStorage,
	snapshotFrontendStorage,
	stripIdbFallbackFromProfiles,
} from '../../src/shell/storage-profile.js';

/** Storage の形のもの（key・length・getItem・setItem・removeItem） */
function memoryStorage(initial = {}) {
	const map = new Map(Object.entries(initial));
	return {
		get length() { return map.size; },
		key: (i) => [...map.keys()][i] ?? null,
		getItem: (k) => (map.has(k) ? map.get(k) : null),
		setItem: (k, v) => { map.set(k, String(v)); },
		removeItem: (k) => { map.delete(k); },
		dump: () => Object.fromEntries(map),
	};
}

test('容量超過のエラーを見分ける（WebKit の DOMException・code 22・文字列）', () => {
	// MISSRIRICA-6S: WebKit は name: QuotaExceededError・code 22 の DOMException を投げる
	assert.equal(isQuotaExceededError(new globalThis.DOMException('The quota has been exceeded.', 'QuotaExceededError')), true);
	assert.equal(isQuotaExceededError({ name: 'NS_ERROR_DOM_QUOTA_REACHED', code: 1014 }), true);
	assert.equal(isQuotaExceededError({ code: 22 }), true);
	// Sentry のイベントの値・型
	assert.equal(isQuotaExceededError('QuotaExceededError: The quota has been exceeded.'), true);
	assert.equal(isQuotaExceededError('QuotaExceededError'), true);
	assert.equal(isQuotaExceededError(new TypeError('Failed to fetch')), false);
	assert.equal(isQuotaExceededError({ name: 'TypeError', code: 22 }), false);
	// Misskey の API のエラーの code は文字列
	assert.equal(isQuotaExceededError({ code: '22' }), false);
	assert.equal(isQuotaExceededError(null), false);
	assert.equal(isQuotaExceededError(undefined), false);
	assert.equal(isQuotaExceededError(22), false);
});

test('idbfallback:: のキーだけを数えて消す', () => {
	const storage = memoryStorage({
		'idbfallback::lastEmojisFetchedAt': '1765860000000',
		'idbfallback::pizzax::base': '{"a":1}',
		account: '{"id":"x"}',
		'ririca:accounts': '[]',
	});
	assert.deepEqual(listIdbFallbackKeys(storage).sort(), ['idbfallback::lastEmojisFetchedAt', 'idbfallback::pizzax::base']);
	assert.deepEqual(measureIdbFallbackKeys(storage), { count: 2, chars: 13 + 7 });
	assert.deepEqual(removeIdbFallbackKeys(storage), { count: 2, chars: 20 });
	assert.deepEqual(Object.keys(storage.dump()).sort(), ['account', 'ririca:accounts']);
	assert.deepEqual(removeIdbFallbackKeys(storage), { count: 0, chars: 0 });
});

test('読み直しの判定: 初めては読み直し、読み直したあとのページですぐまた出たらあきらめる', () => {
	assert.equal(decideStorageFull({ now: 10_000_000, lastReloadAt: null, pageStartedAt: 9_000_000 }), 'reload');
	// 同じページで決めたあとのエラーも「読み直す」のまま
	assert.equal(decideStorageFull({ now: 10_000_500, lastReloadAt: 10_000_000, pageStartedAt: 9_000_000 }), 'reload');
	assert.equal(decideStorageFull({ now: 10_002_000, lastReloadAt: 10_000_000, pageStartedAt: 10_001_000 }), 'give-up');
	// 時間がたっていれば、また読み直す
	assert.equal(decideStorageFull({ now: 10_000_000 + STORAGE_FULL_RELOAD_WINDOW_MS + 1, lastReloadAt: 10_000_000, pageStartedAt: 10_001_000 }), 'reload');
});

test('このページで読み直しを決めたか（Sentry に送らない判定）', () => {
	assert.equal(reloadDecidedOnThisPage({ lastReloadAt: null, pageStartedAt: 1_000 }), false);
	assert.equal(reloadDecidedOnThisPage({ lastReloadAt: 1_500, pageStartedAt: 1_000 }), true);
	assert.equal(reloadDecidedOnThisPage({ lastReloadAt: 900, pageStartedAt: 1_000 }), false);
});

test('sessionStorage の印を読む（無い・壊れていれば null）', () => {
	assert.equal(readLastStorageFullReload(memoryStorage()), null);
	assert.equal(readLastStorageFullReload(memoryStorage({ [STORAGE_FULL_RELOAD_KEY]: '12345' })), 12345);
	assert.equal(readLastStorageFullReload(memoryStorage({ [STORAGE_FULL_RELOAD_KEY]: 'x' })), null);
	assert.equal(readLastStorageFullReload({ getItem() { throw new Error('denied'); } }), null);
	assert.equal(readLastStorageFullReload(null), null);
});

test('詳細の 1 行に「IndexedDB が使えず localStorage が容量超過」と出す', () => {
	const line = describeStorageFull({ quotaExceeded: true, fallback: { count: 3, chars: 1024 }, reloaded: true });
	assert.match(line, /IndexedDB が使えず localStorage が容量超過/);
	assert.match(line, /idbfallback:: のキー 3 件・約 2 KB/);
	assert.match(line, /容量超過の読み直しのあと: はい/);
	assert.equal(describeStorageFull({ quotaExceeded: false, fallback: { count: 0, chars: 0 } }), 'localStorage の容量超過: いいえ');
});

test('退避の中身から idbfallback:: のキーを外す', () => {
	const data = { account: '{}', [`${IDB_FALLBACK_PREFIX}emojis`]: '[...]' };
	assert.equal(stripIdbFallbackFromProfile(data), true);
	assert.deepEqual(data, { account: '{}' });
	assert.equal(stripIdbFallbackFromProfile(data), false);
	assert.equal(stripIdbFallbackFromProfile(null), false);
});

test('storage-profile: 退避に idbfallback:: のキーを入れず、復元でも戻さない。既存の退避からも外せる', () => {
	const saved = globalThis.localStorage;
	try {
		const storage = memoryStorage({
			account: '{"id":"a"}',
			'idbfallback::emojis': 'x'.repeat(100),
			'ririca:accounts': '[]',
		});
		globalThis.localStorage = storage;
		snapshotFrontendStorage('https://a.example');
		assert.deepEqual(JSON.parse(storage.getItem(`${PROFILE_PREFIX}https://a.example`)), { account: '{"id":"a"}' });

		// 以前の版のシェルが idbfallback:: のキーを入れた退避
		storage.setItem(`${PROFILE_PREFIX}https://b.example`, JSON.stringify({ account: '{"id":"b"}', 'idbfallback::emojis': 'y' }));
		restoreFrontendStorage('https://b.example');
		// 今の idbfallback:: のキーは消え、退避の idbfallback:: のキーは戻らない
		assert.equal(storage.getItem('idbfallback::emojis'), null);
		assert.equal(storage.getItem('account'), '{"id":"b"}');
		assert.equal(storage.getItem('ririca:accounts'), '[]');

		assert.equal(stripIdbFallbackFromProfiles(storage), 1);
		assert.deepEqual(JSON.parse(storage.getItem(`${PROFILE_PREFIX}https://b.example`)), { account: '{"id":"b"}' });
		assert.equal(stripIdbFallbackFromProfiles(storage), 0);
	} finally {
		globalThis.localStorage = saved;
	}
});

test('起動中の容量超過: idbfallback:: のキーがあるか、退避から外せたときだけ読み直す', () => {
	const base = { booting: true, scheduled: false, fallbackCount: 2, strippedProfiles: 0, now: 10_000_000, lastReloadAt: null, pageStartedAt: 9_000_000 };
	assert.equal(decideBootStorageFull(base), 'reload');
	// 直下には無いが、以前の版のシェルが退避に入れたものを外せた
	assert.equal(decideBootStorageFull({ ...base, fallbackCount: 0, strippedProfiles: 1 }), 'reload');
	// 空きを作れる見込みがない（IndexedDB の代わりの書き込みでない容量超過）は救済画面に任せる
	assert.equal(decideBootStorageFull({ ...base, fallbackCount: 0, strippedProfiles: 0 }), 'ignore');
	// Misskey の画面の起動中でない・すでに決めた
	assert.equal(decideBootStorageFull({ ...base, booting: false }), 'ignore');
	assert.equal(decideBootStorageFull({ ...base, scheduled: true }), 'ignore');
	// 読み直したあとのページですぐまた出た
	assert.equal(decideBootStorageFull({ ...base, lastReloadAt: 10_000_000, now: 10_002_000, pageStartedAt: 10_001_000 }), 'give-up');
});

/** 容量の上限がある Storage の形のクラス（setItem は prototype にあり、上限を超えると QuotaExceededError を投げる） */
function makeQuotaStorageClass() {
	class FakeStorage {
		constructor(limit) {
			this.map = new Map();
			this.limit = limit;
		}
		get length() { return this.map.size; }
		key(i) { return [...this.map.keys()][i] ?? null; }
		getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
		setItem(k, v) {
			const value = String(v);
			let used = 0;
			for (const [key, val] of this.map) if (key !== k) used += key.length + val.length;
			if (used + String(k).length + value.length > this.limit) {
				const error = new Error('The quota has been exceeded.');
				error.name = 'QuotaExceededError';
				error.code = 22;
				throw error;
			}
			this.map.set(String(k), value);
		}
		removeItem(k) { this.map.delete(String(k)); }
	}
	return FakeStorage;
}

test('控えの書き込みを捨ててよいか: localStorage の idbfallback:: のキーの容量超過だけ', () => {
	const ls = {};
	const quota = Object.assign(new Error('quota'), { name: 'QuotaExceededError', code: 22 });
	assert.equal(shouldDropFallbackWrite({ storage: ls, target: ls, key: `${IDB_FALLBACK_PREFIX}emojis`, error: quota }), true);
	// ほかのキー
	assert.equal(shouldDropFallbackWrite({ storage: ls, target: ls, key: 'account', error: quota }), false);
	assert.equal(shouldDropFallbackWrite({ storage: ls, target: ls, key: 'xidbfallback::emojis', error: quota }), false);
	// localStorage 以外（sessionStorage など）
	assert.equal(shouldDropFallbackWrite({ storage: {}, target: ls, key: `${IDB_FALLBACK_PREFIX}emojis`, error: quota }), false);
	assert.equal(shouldDropFallbackWrite({ storage: ls, target: null, key: `${IDB_FALLBACK_PREFIX}emojis`, error: quota }), false);
	// 容量超過でなくても捨てる（控えは常に書かない）
	assert.equal(shouldDropFallbackWrite({ storage: ls, target: ls, key: `${IDB_FALLBACK_PREFIX}emojis` }), true);
});

test('setItem の包み: idbfallback:: の控えが書けなければ投げずに古い値を消し、ほかは今までどおり投げる', () => {
	const FakeStorage = makeQuotaStorageClass();
	const local = new FakeStorage(100);
	const session = new FakeStorage(100);
	const drops = [];
	assert.equal(wrapStorageSetItemForFallback(FakeStorage.prototype, () => local, (info) => drops.push(info)), true);
	// 二重には包まない
	assert.equal(wrapStorageSetItemForFallback(FakeStorage.prototype, () => local, () => {}), false);

	// ほかのキーの収まる書き込みはそのまま
	local.setItem('account', 'small');
	assert.equal(local.getItem('account'), 'small');

	// 控えは収まる大きさでも書かない
	local.setItem(`${IDB_FALLBACK_PREFIX}emojis`, 'small');
	assert.equal(local.getItem(`${IDB_FALLBACK_PREFIX}emojis`), null);

	// 控えが容量超過でも投げない
	const big = 'x'.repeat(200);
	assert.doesNotThrow(() => local.setItem(`${IDB_FALLBACK_PREFIX}emojis`, big));
	assert.equal(local.getItem(`${IDB_FALLBACK_PREFIX}emojis`), null);
	assert.deepEqual(drops, [
		{ key: `${IDB_FALLBACK_PREFIX}emojis`, chars: 5, removed: true },
		{ key: `${IDB_FALLBACK_PREFIX}emojis`, chars: 200, removed: true },
	]);

	// ほかのキーの容量超過は投げる
	assert.throws(() => local.setItem('account', big), (e) => e.name === 'QuotaExceededError');
	// this が localStorage 以外（sessionStorage）なら、idbfallback:: のキーでも素通しで投げる
	assert.throws(() => session.setItem(`${IDB_FALLBACK_PREFIX}emojis`, big), (e) => e.name === 'QuotaExceededError');
	assert.equal(drops.length, 2);
	// sessionStorage には控えも書ける（包みの対象外）
	session.setItem(`${IDB_FALLBACK_PREFIX}emojis`, 'small');
	assert.equal(session.getItem(`${IDB_FALLBACK_PREFIX}emojis`), 'small');
});

test('setItem の包み: ほかのキーのエラーは投げる・知らせる関数が投げても控えの書き込みは例外にしない', () => {
	class BrokenStorage {
		setItem() { throw new TypeError('broken'); }
		removeItem() {}
	}
	const target = new BrokenStorage();
	wrapStorageSetItemForFallback(BrokenStorage.prototype, () => target, () => {});
	assert.throws(() => target.setItem('account', 'v'), TypeError);
	assert.doesNotThrow(() => target.setItem(`${IDB_FALLBACK_PREFIX}emojis`, 'v'));

	const FakeStorage = makeQuotaStorageClass();
	const local = new FakeStorage(10);
	wrapStorageSetItemForFallback(FakeStorage.prototype, () => local, () => { throw new Error('onDrop failed'); });
	assert.doesNotThrow(() => local.setItem(`${IDB_FALLBACK_PREFIX}accounts`, 'x'.repeat(50)));
});

test('詳細の 1 行: 書かなかった控えの回数も書く', () => {
	assert.equal(
		describeStorageFull({ quotaExceeded: false, fallback: { count: 0, chars: 0 }, dropped: { count: 3, chars: 1024 } }),
		'localStorage の容量超過: いいえ / 書かなかった idbfallback:: の控え: 3 回・累計 約 2 KB',
	);
	assert.equal(describeStorageFull({ quotaExceeded: false, fallback: { count: 0, chars: 0 }, dropped: { count: 0, chars: 0 } }), 'localStorage の容量超過: いいえ');
	assert.match(describeStorageFull({ quotaExceeded: true, fallback: { count: 1, chars: 0 }, dropped: { count: 1, chars: 512 } }), /書かなかった idbfallback:: の控え: 1 回・累計 約 1 KB/);
});
