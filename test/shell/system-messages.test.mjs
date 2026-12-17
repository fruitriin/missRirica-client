// System Message のトーストの控え（システムメッセージのタブ）を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SYSTEM_MESSAGES_KEY, SYSTEM_MESSAGES_MAX, loadSystemMessages, recordSystemMessage } from '../../src/shell/system-messages.js';

function memoryStorage(initial = {}) {
	const data = new Map(Object.entries(initial));
	return {
		getItem: (key) => (data.has(key) ? data.get(key) : null),
		setItem: (key, value) => { data.set(key, String(value)); },
	};
}

test('新しい順に残し、版があれば一緒に残す', () => {
	const storage = memoryStorage();
	recordSystemMessage(storage, '一つ目', {}, 1000);
	recordSystemMessage(storage, 'アプリを更新しました（2.0.3+ota.20261206.4）', { version: '2.0.3+ota.20261206.4' }, 60_000);
	assert.deepEqual(loadSystemMessages(storage), [
		{ at: 60_000, body: 'アプリを更新しました（2.0.3+ota.20261206.4）', version: '2.0.3+ota.20261206.4' },
		{ at: 1000, body: '一つ目' },
	]);
});

test('同じ文面が 10 秒以内に続いたら 1 件にまとめる', () => {
	const storage = memoryStorage();
	recordSystemMessage(storage, '同じ', {}, 1000);
	recordSystemMessage(storage, '同じ', {}, 5000);
	recordSystemMessage(storage, '同じ', {}, 20_000);
	assert.equal(loadSystemMessages(storage).length, 2);
});

test(`${SYSTEM_MESSAGES_MAX} 件を超えたら古いものから捨てる`, () => {
	const storage = memoryStorage();
	for (let i = 0; i < SYSTEM_MESSAGES_MAX + 5; i++) recordSystemMessage(storage, `m${i}`, {}, i * 20_000);
	const list = loadSystemMessages(storage);
	assert.equal(list.length, SYSTEM_MESSAGES_MAX);
	assert.equal(list[0].body, `m${SYSTEM_MESSAGES_MAX + 4}`);
});

test('壊れた控えや空の文面は無視し、保存できなくても例外を出さない', () => {
	assert.deepEqual(loadSystemMessages(memoryStorage({ [SYSTEM_MESSAGES_KEY]: '{' })), []);
	assert.deepEqual(loadSystemMessages(memoryStorage({ [SYSTEM_MESSAGES_KEY]: '[{"body":1},{"at":1,"body":"ok"}]' })), [{ at: 1, body: 'ok' }]);
	const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
	assert.doesNotThrow(() => recordSystemMessage(full, 'x'));
	const storage = memoryStorage();
	recordSystemMessage(storage, '');
	assert.deepEqual(loadSystemMessages(storage), []);
});

test('フォーク・バージョンの更新の控えには log: variants の印を付ける（Plan 0024）', () => {
	const storage = memoryStorage();
	recordSystemMessage(storage, 'misskey.io 用のフォークを更新しました', { version: '2.0.6+ota.1.2', log: 'variants' }, 1);
	recordSystemMessage(storage, 'アプリを更新しました', { version: '2.0.6+ota.2.0', log: 'other' }, 100_000);
	const [latest, variants] = loadSystemMessages(storage);
	assert.deepEqual(variants, { at: 1, body: 'misskey.io 用のフォークを更新しました', version: '2.0.6+ota.1.2', log: 'variants' });
	assert.equal(latest.log, undefined);
});
