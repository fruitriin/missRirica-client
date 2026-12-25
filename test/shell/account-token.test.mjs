import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountTokenFor } from '../../src/shell/account-token.js';

const A = 'https://misskey.systems';
const B = 'https://misskey.gamelore.fun';
const accounts = [
	{ id: 'a1', instanceUrl: A, account: { id: 'u1', token: 'token-a1' } },
	{ id: 'a2', instanceUrl: `${A}/`, account: { id: 'u2', token: 'token-a2' } },
	{ id: 'b1', instanceUrl: B, account: { id: 'u1', token: 'token-b1' } },
	{ id: 'broken', instanceUrl: 'not a url', account: { id: 'u3', token: 'token-x' } },
	{ id: 'empty', instanceUrl: A, account: { id: 'u4', token: '' } },
];

test('接続中のサーバーのアカウントならトークンを返す', () => {
	assert.equal(accountTokenFor(accounts, 'a1', A), 'token-a1');
	// 台帳の instanceUrl に末尾の / があってもオリジンで比べる
	assert.equal(accountTokenFor(accounts, 'a2', `${A}/`), 'token-a2');
	assert.equal(accountTokenFor(accounts, 'a2', A), 'token-a2');
});

test('ほかのサーバーのアカウントのトークンは返さない', () => {
	assert.equal(accountTokenFor(accounts, 'b1', A), null);
	assert.equal(accountTokenFor(accounts, 'a1', B), null);
	// 同じホストでもスキーム・ポートが違えば別のサーバー
	assert.equal(accountTokenFor(accounts, 'a1', 'http://misskey.systems'), null);
	assert.equal(accountTokenFor(accounts, 'a1', 'https://misskey.systems:8443'), null);
});

test('台帳に無い id・形の違う入力では null', () => {
	assert.equal(accountTokenFor(accounts, 'nope', A), null);
	assert.equal(accountTokenFor(accounts, 'u1', A), null); // Misskey のユーザー id ではなく台帳の id で引く
	assert.equal(accountTokenFor(accounts, '', A), null);
	assert.equal(accountTokenFor(accounts, null, A), null);
	assert.equal(accountTokenFor(accounts, { id: 'a1' }, A), null);
	assert.equal(accountTokenFor(accounts, 'a1', null), null);
	assert.equal(accountTokenFor(accounts, 'a1', 'not a url'), null);
	assert.equal(accountTokenFor(accounts, 'broken', A), null);
	assert.equal(accountTokenFor(accounts, 'empty', A), null);
	assert.equal(accountTokenFor(null, 'a1', A), null);
});

test('account の無い entry（壊れた台帳）では null', () => {
	assert.equal(accountTokenFor([{ id: 'x', instanceUrl: A }], 'x', A), null);
	assert.equal(accountTokenFor([{ id: 'x', instanceUrl: A, account: null }], 'x', A), null);
	assert.equal(accountTokenFor([null, { id: 'x', instanceUrl: A, account: { token: 't' } }], 'x', A), 't');
});
