// MiAuth で求める権限（src/shell/miauth-permissions.js）を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIAUTH_PERMISSIONS, TEMPURA_EXTRA_PERMISSIONS, isTempuraServer, miauthPermissionsFor } from '../../src/shell/miauth-permissions.js';

test('isTempuraServer: 版の -tempura か variant の tempura で見分ける', () => {
	assert.equal(isTempuraServer({ version: '2026.12.0-tempura-2.0.30' }), true);
	assert.equal(isTempuraServer({ version: '2026.12.0-tempura-2.0.31-dev' }), true);
	assert.equal(isTempuraServer({ variant: 'tempura' }), true);
	assert.equal(isTempuraServer({ version: '2026.12.0' }), false);
	assert.equal(isTempuraServer({ version: '2026.7.0-io.3v', variant: 'io' }), false);
	assert.equal(isTempuraServer({}), false);
	assert.equal(isTempuraServer(), false);
});

test('miauthPermissionsFor: tempura のときだけ独自の権限を足す（MISSRIRICA-45）', () => {
	const plain = miauthPermissionsFor({ version: '2026.12.0' });
	assert.deepEqual(plain, [...MIAUTH_PERMISSIONS]);
	// 本家のサーバーには tempura の権限名を送らない
	for (const p of TEMPURA_EXTRA_PERMISSIONS) assert.equal(plain.includes(p), false, p);
	const tempura = miauthPermissionsFor({ version: '2026.12.0-tempura-2.0.30' });
	for (const p of ['read:notes', 'read:stats', 'read:clip', 'read:achievements', 'read:announcements', 'write:community-role']) {
		assert.equal(tempura.includes(p), true, p);
	}
	assert.equal(new Set(tempura).size, tempura.length, '重複しない');
	// 管理の権限は求めない
	assert.equal(tempura.some((p) => p.includes(':admin:')), false);
	// 手がかりが無ければ標準の権限だけ
	assert.deepEqual(miauthPermissionsFor(), [...MIAUTH_PERMISSIONS]);
	// 返した配列を書き換えても元の一覧は変わらない
	plain.push('x');
	assert.equal(MIAUTH_PERMISSIONS.includes('x'), false);
});
