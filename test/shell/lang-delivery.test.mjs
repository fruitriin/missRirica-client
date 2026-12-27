import assert from 'node:assert/strict';
import test from 'node:test';
import {
	LANG_GRACE_MS,
	USED_LANGS_KEY,
	clearDeferredWantedLang,
	collectDeferredWantedLangs,
	collectNeededLangs,
	collectProfileLangs,
	langToPin,
	normalizeBundledLang,
	pickFallbackLang,
	recordUsedLang,
	resolveBootLang,
	resolveDesiredBootLang,
	saveDeferredWantedLang,
} from '../../src/shell/lang-delivery.js';

function memoryStorage(initial = {}) {
	const map = new Map(Object.entries(initial));
	return {
		get length() { return map.size; },
		key(i) { return [...map.keys()][i] ?? null; },
		getItem(k) { return map.has(k) ? map.get(k) : null; },
		setItem(k, v) { map.set(k, String(v)); },
		removeItem(k) { map.delete(k); },
	};
}

test('normalizeBundledLang: 完全一致・大文字小文字違い・主言語サブタグを正規化する', () => {
	const langs = ['en-US', 'ja-JP', 'ja-KS'];
	assert.equal(normalizeBundledLang('ja-JP', langs), 'ja-JP');
	assert.equal(normalizeBundledLang('ja-KS', langs), 'ja-KS');
	assert.equal(normalizeBundledLang('ja_jp', langs), 'ja-JP');
	assert.equal(normalizeBundledLang('ja', langs), 'ja-JP');
	assert.equal(normalizeBundledLang('en-GB', langs), 'en-US');
	assert.equal(normalizeBundledLang('fr-FR', langs), null);
	assert.equal(normalizeBundledLang(null, langs), null);
});

test('resolveBootLang: boot.js と同じ順で起動言語を決める', () => {
	const langs = ['en-US', 'ja-JP', 'ja-KS'];
	assert.equal(resolveBootLang('ja-KS', 'en-US', langs), 'ja-KS');
	assert.equal(resolveBootLang(null, 'ja-JP', langs), 'ja-JP');
	assert.equal(resolveBootLang(null, 'ja', langs), 'ja-JP');
	assert.equal(resolveBootLang(null, 'fr-FR', langs), 'en-US');
	assert.equal(resolveBootLang('invalid', 'en-GB', langs), 'en-US');
});

test('collectProfileLangs: 他サーバー（他 variant）のプロファイルから言語を自動収集する', () => {
	const storage = memoryStorage({
		'ririca:profile:https://misskey.io': JSON.stringify({ lang: 'ja-JP' }),
		'ririca:profile:https://juice.example': JSON.stringify({ lang: 'ja-KS' }),
		'ririca:profile:https://broken.example': '{bad-json',
		'unrelated': JSON.stringify({ lang: 'en-US' }),
	});
	assert.deepEqual(collectProfileLangs(storage), ['ja-JP', 'ja-KS']);
});

test('collectNeededLangs: 現在の言語・他 variant の言語・直近 30 日の使用履歴を合算し事前取得対象にする', () => {
	const now = 1_700_000_000_000;
	const storage = memoryStorage({
		lang: 'ja-JP',
		'ririca:profile:https://other.example': JSON.stringify({ lang: 'ja-KS' }),
		[USED_LANGS_KEY]: JSON.stringify({
			'en-US': now - 1000,
			'ja-JP': now - LANG_GRACE_MS - 1000, // 期限切れは usedLangs から掃除されるが current lang なので残る
		}),
	});
	const result = collectNeededLangs({ storage, navigatorLang: 'ja-JP', now });
	assert.deepEqual(result, ['en-US', 'ja-JP', 'ja-KS']);
	const cleaned = JSON.parse(storage.getItem(USED_LANGS_KEY));
	assert.deepEqual(Object.keys(cleaned), ['en-US']);
});

test('collectNeededLangs: 1 言語だけの利用者はその 1 言語だけを取る', () => {
	const storage = memoryStorage({ lang: 'ja-JP' });
	assert.deepEqual(collectNeededLangs({ storage, navigatorLang: 'ja-JP' }), ['ja-JP']);
});

test('collectNeededLangs: 初回起動（lang 未設定）は navigator.language に従う', () => {
	const storage = memoryStorage({});
	assert.deepEqual(collectNeededLangs({ storage, navigatorLang: 'ja' }), ['ja-JP']);
	assert.deepEqual(collectNeededLangs({ storage, navigatorLang: 'fr-FR' }), ['en-US']);
});

test('recordUsedLang: 使用した言語を ririca:usedLangs へ記録する', () => {
	const storage = memoryStorage({});
	assert.equal(recordUsedLang(storage, 'ja-KS', undefined, 12345), 'ja-KS');
	assert.deepEqual(JSON.parse(storage.getItem(USED_LANGS_KEY)), { 'ja-KS': 12345 });
});

test('pickFallbackLang: 同じ主言語 → ja-JP → en-US → 先頭の順でフォールバックする', () => {
	assert.equal(pickFallbackLang('ja-KS', ['en-US', 'ja-JP']), 'ja-JP');
	assert.equal(pickFallbackLang('en-US', ['ja-JP']), 'ja-JP');
	assert.equal(pickFallbackLang('ja-JP', ['en-US']), 'en-US');
	assert.equal(pickFallbackLang('ja-JP', ['ja-KS']), 'ja-KS');
	assert.equal(pickFallbackLang('ja-JP', []), null);
});

test('一時フォールバック時の希望言語保留: 元の選択を失わず次回再試行し、手動変更時は解除する', () => {
	const storage = memoryStorage({ lang: 'ja-JP' });
	const url = 'https://misskey.io';
	saveDeferredWantedLang(storage, url, 'ja-KS', 'ja-JP');
	// 裏の OTA 更新用に保留中の希望言語も collectNeededLangs に含まれる
	assert.deepEqual(collectDeferredWantedLangs(storage), ['ja-KS']);
	assert.deepEqual(collectNeededLangs({ storage, navigatorLang: 'ja-JP' }), ['ja-JP', 'ja-KS']);
	// localStorage.lang が一時フォールバック（ja-JP）のままなら、次回起動時に元の希望言語（ja-KS）を再試行する
	assert.deepEqual(resolveDesiredBootLang({ storage, instanceUrl: url, navigatorLang: 'ja-JP' }), {
		wantedLang: 'ja-KS',
		fromDeferred: true,
	});
	// 利用者が一時フォールバック中に設定から en-US へ変更した場合は、そちらを尊重し保留を解除する
	storage.setItem('lang', 'en-US');
	assert.deepEqual(resolveDesiredBootLang({ storage, instanceUrl: url, navigatorLang: 'ja-JP' }), {
		wantedLang: 'en-US',
		fromDeferred: false,
	});
	assert.deepEqual(collectDeferredWantedLangs(storage), []);
	// 明示的な解除
	saveDeferredWantedLang(storage, url, 'ja-KS', 'ja-JP');
	clearDeferredWantedLang(storage, url);
	assert.deepEqual(collectDeferredWantedLangs(storage), []);
});

test('langToPin: 確かめた言語を boot.js に使わせるため、lang が無い・違うときだけ書く（MISSRIRICA-6X）', () => {
	// 英語の端末で lang が無い: シェルは en-US を確かめる。書かないと misskey.io の boot.js は ja-JP を読みに行く
	assert.equal(langToPin(null, resolveBootLang(null, 'en-GB')), 'en-US');
	assert.equal(langToPin('ja', 'ja-JP'), 'ja-JP');
	assert.equal(langToPin('ja-JP', 'ja-JP'), null);
	assert.equal(langToPin('ja-JP', ''), null);
});
