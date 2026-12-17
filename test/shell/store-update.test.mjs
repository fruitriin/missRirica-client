import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORE_URLS, compareVersions, parseStoreInfo, shouldShowStoreNotice, storeUpdateFor } from '../../src/shell/store-update.js';

test('版を major.minor.patch の数で比べる（文字列の順ではない）', () => {
	assert.equal(compareVersions('2.0.2', '2.0.3'), -1);
	assert.equal(compareVersions('2.0.3', '2.0.3'), 0);
	assert.equal(compareVersions('2.0.10', '2.0.9'), 1);
	assert.equal(compareVersions('2.1.0', '2.0.99'), 1);
	assert.equal(compareVersions('10.0.0', '9.9.9'), 1);
});

test('版の -… と +… は無視する', () => {
	assert.equal(compareVersions('2.0.2+ota.20261205.5', '2.0.2'), 0);
	assert.equal(compareVersions('2.0.3-alpha.0', '2.0.3'), 0);
});

test('読めない版は null', () => {
	assert.equal(compareVersions(null, '2.0.3'), null);
	assert.equal(compareVersions('2.0', '2.0.3'), null);
	assert.equal(compareVersions('2.0.3', 'x'), null);
});

test('ストアの版が端末より新しいときだけ知らせる', () => {
	const store = { version: '2.0.3', url: STORE_URLS.ios };
	assert.deepEqual(storeUpdateFor('2.0.2', store), store);
	assert.equal(storeUpdateFor('2.0.3', store), null);
	assert.equal(storeUpdateFor('2.0.4', store), null); // 審査を通ったばかりで、ストアの設定がまだ古い
	assert.equal(storeUpdateFor(null, store), null); // 端末の版が分からない（Web など）
	assert.equal(storeUpdateFor('2.0.2', null), null);
});

test('/check の store を検証する', () => {
	assert.deepEqual(parseStoreInfo({ version: '2.0.3', url: STORE_URLS.ios }, 'ios'), { version: '2.0.3', url: STORE_URLS.ios });
	assert.deepEqual(parseStoreInfo({ version: '2.0.3' }, 'android'), { version: '2.0.3', url: STORE_URLS.android });
	assert.equal(parseStoreInfo({ version: '2.0.3+ota.1' }, 'ios'), null);
	assert.equal(parseStoreInfo({ version: 203 }, 'ios'), null);
	assert.equal(parseStoreInfo(null, 'ios'), null);
	assert.equal(parseStoreInfo({ version: '2.0.3' }, 'web'), null);
});

test('ストアのページは自分のアプリのものに限る（ほかの URL は既定に置き換える）', () => {
	assert.equal(parseStoreInfo({ version: '2.0.3', url: 'https://apps.apple.com/jp/app/missririca/id1659214999' }, 'ios').url,
		'https://apps.apple.com/jp/app/missririca/id1659214999');
	assert.equal(parseStoreInfo({ version: '2.0.3', url: 'https://play.google.com/store/apps/details?id=space.riinswork.missririca&hl=ja' }, 'android').url,
		'https://play.google.com/store/apps/details?id=space.riinswork.missririca&hl=ja');
	for (const url of [
		'https://example.com/app/id1659214999',
		'https://apps.apple.com/app/id1',
		'https://apps.apple.com.example.com/app/id1659214999',
		'http://apps.apple.com/app/id1659214999',
		'javascript:alert(1)',
	]) {
		assert.equal(parseStoreInfo({ version: '2.0.3', url }, 'ios').url, STORE_URLS.ios, url);
	}
	for (const url of [
		'https://play.google.com/store/apps/details?id=space.riinswork.missririca.evil',
		'https://play.google.com/store/apps/details?id=com.example',
	]) {
		assert.equal(parseStoreInfo({ version: '2.0.3', url }, 'android').url, STORE_URLS.android, url);
	}
});

test('起動のたびに出し、同じ起動では一度だけ（閉じた版を覚えない）', () => {
	const update = { version: '2.0.3', url: STORE_URLS.ios };
	assert.equal(shouldShowStoreNotice(update), true);
	assert.equal(shouldShowStoreNotice(update, { shownVersion: '2.0.3' }), false);
	assert.equal(shouldShowStoreNotice(update, { shownVersion: '2.0.2' }), true);
	// 以前の「閉じた版」の値を渡しても無視する（次の起動ではまた出す）
	assert.equal(shouldShowStoreNotice(update, { dismissedVersion: '2.0.3' }), true);
	assert.equal(shouldShowStoreNotice(null), false);
});
