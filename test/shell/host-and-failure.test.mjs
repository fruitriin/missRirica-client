// host-util.js と failure-format.js の単体テスト。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { displayHost, isLocalHostname, normalizeInstanceUrl } from '../../src/shell/host-util.js';
import { describeFailure, safeJson } from '../../src/shell/failure-format.js';

test('isLocalHostname / normalizeInstanceUrl: ローカル開発ホストのみ http を許可する', () => {
	assert.equal(isLocalHostname('localhost'), true);
	assert.equal(isLocalHostname('dev1.localhost'), true);
	assert.equal(isLocalHostname('misskey.io'), false);
	assert.equal(normalizeInstanceUrl('misskey.io'), 'https://misskey.io');
	assert.equal(normalizeInstanceUrl('dev1.localhost:3080'), 'http://dev1.localhost:3080');
	assert.throws(() => normalizeInstanceUrl('http://misskey.io'), /http:\/\//);
});

test('displayHost: スクリーンショット用エイリアスがあれば差し替える', () => {
	const map = new Map([['ririca:screenshotHostAlias', JSON.stringify({ 'dev1.localhost:3080': 'missririca.example' })]]);
	const storage = { getItem: (k) => map.get(k) ?? null };
	assert.equal(displayHost('http://dev1.localhost:3080', storage), 'missririca.example');
	assert.equal(displayHost('https://misskey.io', storage), 'misskey.io');
	assert.equal(displayHost('not-a-url', storage), '');
});

test('safeJson / describeFailure: 循環参照を安全に扱いトークンを伏せ字にする', () => {
	const cyclic = { token: 'secret-tok', password: 'pw', ok: 1 };
	cyclic.self = cyclic;
	const json = safeJson(cyclic, 200);
	assert.match(json, /\[伏せ字\]/);
	assert.match(json, /\[循環\]/);
	assert.doesNotMatch(json, /secret-tok|pw/);

	const err = new Error('boom');
	err.token = 'leak-me';
	const text = describeFailure(err);
	assert.match(text, /boom/);
	assert.match(text, /token=\[伏せ字\]/);
	assert.doesNotMatch(text, /leak-me/);
});
