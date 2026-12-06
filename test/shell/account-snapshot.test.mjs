import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountForBoot, accountForLedger, parseStoredAccount } from '../../src/shell/account-snapshot.js';

const ledger = { id: 'u1', username: 'tester', token: 'native-token', unreadNotificationsCount: 1, hasUnreadNotification: true };
const fresh = { id: 'u1', username: 'tester', token: 'frontend-token', unreadNotificationsCount: 0, hasUnreadNotification: false, name: '新しい名前' };
const entry = { id: 'https://a.example#u1', instanceUrl: 'https://a.example', account: ledger };

test('parseStoredAccount: 壊れた値・アカウントの形でない値は null', () => {
	assert.equal(parseStoredAccount(null), null);
	assert.equal(parseStoredAccount('{'), null);
	assert.equal(parseStoredAccount('null'), null);
	assert.equal(parseStoredAccount('[]'), null);
	assert.equal(parseStoredAccount('{"username":"x"}'), null);
	assert.deepEqual(parseStoredAccount('{"id":"u1"}'), { id: 'u1' });
});

test('accountForBoot: 同じアカウントなら今の値を土台にし、トークンだけ台帳の値にする', () => {
	const result = accountForBoot(ledger, JSON.stringify(fresh));
	assert.equal(result.unreadNotificationsCount, 0);
	assert.equal(result.hasUnreadNotification, false);
	assert.equal(result.name, '新しい名前');
	assert.equal(result.token, 'native-token');
});

test('accountForBoot: 今の値に無い項目は台帳の値で補う', () => {
	const result = accountForBoot({ ...ledger, extra: 1 }, JSON.stringify({ id: 'u1', unreadNotificationsCount: 0 }));
	assert.equal(result.extra, 1);
	assert.equal(result.username, 'tester');
	assert.equal(result.token, 'native-token');
});

test('accountForBoot: 別のアカウント・値なし・壊れた値なら台帳の値をそのまま', () => {
	assert.equal(accountForBoot(ledger, JSON.stringify({ ...fresh, id: 'u2' })), ledger);
	assert.equal(accountForBoot(ledger, null), ledger);
	assert.equal(accountForBoot(ledger, 'not json'), ledger);
});

test('accountForLedger: 前回ブートしたアカウントなら最新の状態を返し、トークンは台帳を残す', () => {
	const result = accountForLedger(entry, JSON.stringify(fresh), entry.id);
	assert.equal(result.unreadNotificationsCount, 0);
	assert.equal(result.name, '新しい名前');
	assert.equal(result.token, 'native-token');
});

test('accountForLedger: ブートの印が違う・id が違う・account が無いときは書き戻さない', () => {
	assert.equal(accountForLedger(entry, JSON.stringify(fresh), 'https://b.example#u1'), null);
	assert.equal(accountForLedger(entry, JSON.stringify(fresh), null), null);
	assert.equal(accountForLedger(entry, JSON.stringify({ ...fresh, id: 'u2' }), entry.id), null);
	assert.equal(accountForLedger(entry, null, entry.id), null);
	assert.equal(accountForLedger(null, JSON.stringify(fresh), entry.id), null);
});

test('accountForLedger: 中身が変わらなければ null', () => {
	assert.equal(accountForLedger(entry, JSON.stringify(ledger), entry.id), null);
	// frontend 側のトークンが違うだけなら、書き戻しても同じなので null
	assert.equal(accountForLedger(entry, JSON.stringify({ ...ledger, token: 'other' }), entry.id), null);
});
