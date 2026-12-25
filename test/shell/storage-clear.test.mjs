// Misskey の画面の localStorage.clear() でシェルのキー（ririca:*）を残す包み（src/shell/storage-clear.js）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHELL_KEY_PREFIX, isShellKey, wrapStorageClearKeepingShellKeys } from '../../src/shell/storage-clear.js';

/** Storage の形のクラス（key・length・getItem・setItem・removeItem・clear を prototype に持つ） */
function makeStorageClass() {
	class FakeStorage {
		constructor(initial = {}) { this.map = new Map(Object.entries(initial)); }
		get length() { return this.map.size; }
		key(i) { return [...this.map.keys()][i] ?? null; }
		getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
		setItem(k, v) { this.map.set(String(k), String(v)); }
		removeItem(k) { this.map.delete(String(k)); }
		clear() { this.map.clear(); }
		dump() { return Object.fromEntries(this.map); }
	}
	return FakeStorage;
}

const shellKeys = {
	'ririca:accounts': '[{"id":"https://a.example#1"}]',
	'ririca:activeAccountId': 'https://a.example#1',
	'ririca:expectAccountId': 'https://a.example#1',
	'ririca:profile:https://b.example': '{"account":"…"}',
};

test('シェルのキーの見分け: ririca: で始まるものだけ', () => {
	assert.equal(SHELL_KEY_PREFIX, 'ririca:');
	assert.equal(isShellKey('ririca:accounts'), true);
	assert.equal(isShellKey('account'), false);
	assert.equal(isShellKey('xririca:accounts'), false);
	assert.equal(isShellKey('idbfallback::emojis'), false);
	assert.equal(isShellKey(null), false);
});

test('clear の包み: localStorage の clear ではシェルのキーを残し、frontend のキーだけを消す', () => {
	const FakeStorage = makeStorageClass();
	const local = new FakeStorage({
		...shellKeys,
		account: '{"id":"1","token":"t"}',
		instance: '{}',
		'idbfallback::emojis': '[]',
		lastEmojisFetchedAt: '0',
	});
	const notices = [];
	assert.equal(wrapStorageClearKeepingShellKeys(FakeStorage.prototype, () => local, (info) => notices.push(info)), true);

	local.clear();
	assert.deepEqual(local.dump(), shellKeys);
	assert.deepEqual(notices, [{ removed: 4, kept: 4, fallback: false }]);

	// もう一度消しても、シェルのキーは残る
	local.clear();
	assert.deepEqual(local.dump(), shellKeys);
	assert.deepEqual(notices[1], { removed: 0, kept: 4, fallback: false });
});

test('clear の包み: sessionStorage（localStorage 以外）の clear は今までどおり全部消す', () => {
	const FakeStorage = makeStorageClass();
	const local = new FakeStorage({ 'ririca:accounts': '[]' });
	const session = new FakeStorage({ 'ririca:instanceUrl': 'https://a.example', 'ririca:forceLauncher': '1', other: 'x' });
	const notices = [];
	wrapStorageClearKeepingShellKeys(FakeStorage.prototype, () => local, (info) => notices.push(info));

	session.clear();
	assert.deepEqual(session.dump(), {});
	assert.deepEqual(local.dump(), { 'ririca:accounts': '[]' });
	assert.equal(notices.length, 0);
});

test('clear の包み: 対象の localStorage が読めなければ、全部消す（包みの対象外）', () => {
	const FakeStorage = makeStorageClass();
	const storage = new FakeStorage({ 'ririca:accounts': '[]', account: 'x' });
	wrapStorageClearKeepingShellKeys(FakeStorage.prototype, () => { throw new Error('SecurityError'); });
	storage.clear();
	assert.deepEqual(storage.dump(), {});
});

test('clear の包み: 二重に包まない', () => {
	const FakeStorage = makeStorageClass();
	const local = new FakeStorage({ 'ririca:accounts': '[]', account: 'x' });
	const notices = [];
	assert.equal(wrapStorageClearKeepingShellKeys(FakeStorage.prototype, () => local, (info) => notices.push(info)), true);
	const once = FakeStorage.prototype.clear;
	assert.equal(wrapStorageClearKeepingShellKeys(FakeStorage.prototype, () => local, () => { throw new Error('二重に呼ばれた'); }), false);
	assert.equal(FakeStorage.prototype.clear, once);
	local.clear();
	assert.deepEqual(local.dump(), { 'ririca:accounts': '[]' });
	assert.equal(notices.length, 1);
});

test('clear の包み: frontend のキーを消している途中で失敗したら、全部消してからシェルのキーを書き戻す', () => {
	const FakeStorage = makeStorageClass();
	const local = new FakeStorage({ ...shellKeys, account: 'x', instance: '{}' });
	const notices = [];
	// 1 件目は消せて 2 件目で投げる Storage
	let calls = 0;
	const removeItem = FakeStorage.prototype.removeItem;
	FakeStorage.prototype.removeItem = function (k) {
		calls += 1;
		if (calls >= 2) throw new Error('broken');
		return removeItem.call(this, k);
	};
	wrapStorageClearKeepingShellKeys(FakeStorage.prototype, () => local, (info) => notices.push(info));
	assert.doesNotThrow(() => local.clear());
	assert.deepEqual(local.dump(), shellKeys);
	assert.deepEqual(notices, [{ removed: 2, kept: 4, fallback: true }]);
});

test('clear の包み: キーを並べられなければ包む前の clear で全部消す', () => {
	const FakeStorage = makeStorageClass();
	const local = new FakeStorage({ 'ririca:accounts': '[]', account: 'x' });
	FakeStorage.prototype.key = () => { throw new Error('broken'); };
	wrapStorageClearKeepingShellKeys(FakeStorage.prototype, () => local, () => {});
	assert.doesNotThrow(() => local.clear());
	assert.deepEqual(local.dump(), {});
});

test('clear の包み: 知らせる関数が投げても例外にしない', () => {
	const FakeStorage = makeStorageClass();
	const local = new FakeStorage({ 'ririca:accounts': '[]', account: 'x' });
	wrapStorageClearKeepingShellKeys(FakeStorage.prototype, () => local, () => { throw new Error('onClear failed'); });
	assert.doesNotThrow(() => local.clear());
	assert.deepEqual(local.dump(), { 'ririca:accounts': '[]' });
});

test('clear の包み: 元の clear の属性（writable・enumerable・configurable）を引き継ぐ', () => {
	const FakeStorage = makeStorageClass();
	Object.defineProperty(FakeStorage.prototype, 'clear', { value: FakeStorage.prototype.clear, writable: true, enumerable: true, configurable: true });
	const before = Object.getOwnPropertyDescriptor(FakeStorage.prototype, 'clear');
	wrapStorageClearKeepingShellKeys(FakeStorage.prototype, () => null);
	const after = Object.getOwnPropertyDescriptor(FakeStorage.prototype, 'clear');
	assert.notEqual(after.value, before.value);
	assert.deepEqual(
		{ writable: after.writable, enumerable: after.enumerable, configurable: after.configurable },
		{ writable: before.writable, enumerable: before.enumerable, configurable: before.configurable },
	);
});

test('clear の包み: clear・key・getItem・setItem・removeItem が無ければ包まない', () => {
	assert.equal(wrapStorageClearKeepingShellKeys(null, () => null), false);
	assert.equal(wrapStorageClearKeepingShellKeys({}, () => null), false);
	assert.equal(wrapStorageClearKeepingShellKeys({ clear() {} }, () => null), false);
});
