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
	stripIdbFallbackFromProfile,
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
