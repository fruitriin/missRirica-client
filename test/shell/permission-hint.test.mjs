// MiAuth のアカウントの PERMISSION_DENIED の案内（src/shell/permission-hint.js）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPermissionHint } from '../../src/shell/permission-hint.js';

const denied = { url: 'https://misskey.example/api/chat/history', status: 403, errorCode: 'PERMISSION_DENIED' };

test('MiAuth のアカウントで PERMISSION_DENIED が返ったら、ページの読み込みごとに 1 回だけ案内する', () => {
	const hint = createPermissionHint();
	hint.setAccount({ instanceUrl: 'https://misskey.example', accountId: 'a1', tokenKind: 'miauth' });
	assert.equal(hint.shouldShow(denied), true);
	assert.equal(hint.shouldShow(denied), false);
	// 別のアカウントに切り替えたらそのアカウントでは 1 回出す
	hint.setAccount({ instanceUrl: 'https://misskey.example', accountId: 'a2', tokenKind: 'miauth' });
	assert.equal(hint.shouldShow(denied), true);
});

test('パスワード・手入力のトークン・未ログイン・ほかのエラー・ほかのサーバーでは出さない', () => {
	for (const tokenKind of ['native', 'manual', null]) {
		const hint = createPermissionHint();
		hint.setAccount({ instanceUrl: 'https://misskey.example', accountId: 'a1', tokenKind });
		assert.equal(hint.shouldShow(denied), false, String(tokenKind));
	}
	const hint = createPermissionHint();
	assert.equal(hint.shouldShow(denied), false);
	hint.setAccount({ instanceUrl: 'https://misskey.example', accountId: 'a1', tokenKind: 'miauth' });
	assert.equal(hint.shouldShow({ ...denied, errorCode: 'NO_SUCH_NOTE' }), false);
	assert.equal(hint.shouldShow({ ...denied, status: 400 }), false);
	assert.equal(hint.shouldShow({ ...denied, url: 'https://other.example/api/i' }), false);
	assert.equal(hint.shouldShow(denied), true);
});
