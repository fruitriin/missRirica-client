import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { defaultOtaDir, resolveAdminToken, resolveKeyDir } from '../../script/lib/ota-keys.mjs';

const dir = '/home/x/.keystores/missririca-ota';
/** files にあるパスだけが存在する、差し替え用の fs */
const fakeFs = (files) => ({
	exists: (p) => Object.hasOwn(files, p),
	readFile: (p) => {
		if (!Object.hasOwn(files, p)) throw new Error(`ENOENT ${p}`);
		return files[p];
	},
});

test('既定のディレクトリは ~/.keystores/missririca-ota', () => {
	assert.equal(defaultOtaDir('/home/x'), dir);
});

test('トークン: 環境変数があればそれを使う', () => {
	const fs = fakeFs({ [join(dir, 'admin-token')]: 'from-file' });
	assert.equal(resolveAdminToken({ env: { OTA_ADMIN_TOKEN: 'from-env' }, dir, ...fs }), 'from-env');
});

test('トークン: 環境変数が無ければ admin-token を読み、前後の空白・改行を落とす', () => {
	const fs = fakeFs({ [join(dir, 'admin-token')]: '  secret-token-value\n\n' });
	assert.equal(resolveAdminToken({ env: {}, dir, ...fs }), 'secret-token-value');
	assert.equal(resolveAdminToken({ env: { OTA_ADMIN_TOKEN: '' }, dir, ...fs }), 'secret-token-value');
});

test('トークン: どちらも無い・ファイルが空なら null', () => {
	assert.equal(resolveAdminToken({ env: {}, dir, ...fakeFs({}) }), null);
	assert.equal(resolveAdminToken({ env: {}, dir, ...fakeFs({ [join(dir, 'admin-token')]: ' \n' }) }), null);
});

test('鍵のディレクトリ: --key-dir → OTA_KEY_DIR → 既定（ota-private.pem があるとき）の順', () => {
	const withKey = fakeFs({ [join(dir, 'ota-private.pem')]: 'pem' });
	assert.equal(resolveKeyDir({ flagValue: '/a', env: { OTA_KEY_DIR: '/b' }, dir, ...withKey }), '/a');
	assert.equal(resolveKeyDir({ env: { OTA_KEY_DIR: '/b' }, dir, ...withKey }), '/b');
	assert.equal(resolveKeyDir({ env: {}, dir, ...withKey }), dir);
	assert.equal(resolveKeyDir({ env: {}, dir, ...fakeFs({}) }), null);
});
