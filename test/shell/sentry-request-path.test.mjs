// 通信の記録とタグに載せるパスの形（src/shell-sentry/request-path.js）を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeId, requestPathTag, shapeRequestPath, shapeRequestUrl } from '../../src/shell-sentry/request-path.js';

test('shapeRequestPath: Misskey の API の名前は残す', () => {
	assert.equal(shapeRequestPath('/api/notes/show-partial-bulk'), '/api/notes/show-partial-bulk');
	assert.equal(shapeRequestPath('/api/i/2fa/register'), '/api/i/2fa/register');
	assert.equal(shapeRequestPath('/api/v2/admin/emoji/list'), '/api/v2/admin/emoji/list');
	assert.equal(shapeRequestPath('/api/usage?x=1#h'), '/api/usage');
	// 長い API の名前も伏せない（コードレビュー M1）
	assert.equal(shapeRequestPath('/api/users/get-frequently-replied-users'), '/api/users/get-frequently-replied-users');
	assert.equal(shapeRequestPath('/api/admin/delete-all-files-of-a-user'), '/api/admin/delete-all-files-of-a-user');
	assert.equal(shapeRequestPath('/api/fetch-external-resources'), '/api/fetch-external-resources');
	assert.equal(shapeRequestPath('/api/notes/9xyz1abc2d'), '/api/notes/:id');
});

test('shapeRequestPath: 既知の静的なパス以外では、2 区切り目から後ろの英字も伏せる（コードレビュー M2）', () => {
	assert.equal(shapeRequestPath('/users/alice'), '/users/:id');
	assert.equal(shapeRequestPath('/identicon/alice'), '/identicon/:id');
	assert.equal(shapeRequestPath('/proxy/avatar.webp'), '/proxy/:id.webp');
	assert.equal(shapeRequestPath('/twemoji/smile.svg'), '/twemoji/smile.svg');
});

test('shapeRequestPath: API 以外のパスのユーザー名・id を伏せる', () => {
	assert.equal(shapeRequestPath('/notes/9xyz1abc2d.json'), '/notes/:id.json');
	assert.equal(shapeRequestPath('/avatar/@alice@misskey.io'), '/avatar/@:user');
	assert.equal(shapeRequestPath('/emoji/blob_cat.webp'), '/emoji/blob_cat.webp');
	assert.equal(shapeRequestPath('/vite/2026.11.1/ja-JP/rPC8JM0De-BfFsHQUx.js'), '/vite/:id/ja-JP/:id.js');
	assert.equal(shapeRequestPath('/files/webpublic-0a1b2c3d-4e5f-6789'), '/files/:id');
	assert.equal(shapeRequestPath('/client-assets/drop.mp3'), '/client-assets/drop.mp3');
	assert.equal(shapeRequestPath('/'), '/');
	assert.equal(shapeRequestPath('/vite/a/b/c/d/e/g/h'), '/vite/a/b/c/d/e/…');
	assert.equal(shapeRequestPath('/x/b/c'), '/x/:id/:id');
});

test('shapeRequestPath: パスでなければ null、伏せた形を通しても変わらない', () => {
	assert.equal(shapeRequestPath('notes'), null);
	assert.equal(shapeRequestPath(undefined), null);
	// breadcrumb は beforeBreadcrumb と送る前の 2 回通るので、2 回かけても変わらない（コードレビュー L1）
	for (const p of ['/notes/:id.json', '/avatar/@:user', '/api/notes/show', '/vite/a/b/c/d/e/…', '/users/:id']) assert.equal(shapeRequestPath(p), p);
	const twice = shapeRequestPath(shapeRequestPath('/vite/a/b/c/d/e/g/h'));
	assert.equal(twice, '/vite/a/b/c/d/e/…');
});

test('looksLikeId: 数字を含む 6 文字以上・24 文字以上を id とみなす', () => {
	assert.equal(looksLikeId('9xyz1abc2d'), true);
	assert.equal(looksLikeId('abcdefghijklmnopqrstuvwxyz'), true);
	assert.equal(looksLikeId('show-partial-bulk'), false);
	assert.equal(looksLikeId('2fa'), false);
});

test('shapeRequestUrl: スキームとホストは残し、パスを伏せる', () => {
	assert.equal(shapeRequestUrl('https://misskey.io/notes/9xyz1abc2d.json?x=1'), 'https://misskey.io/notes/:id.json');
	assert.equal(shapeRequestUrl('https://misskey.io/api/meta'), 'https://misskey.io/api/meta');
	assert.equal(shapeRequestUrl('/avatar/@alice'), '/avatar/@:user');
	assert.equal(shapeRequestUrl('capacitor://localhost/launcher.js'), 'capacitor://localhost/launcher.js');
	assert.equal(shapeRequestUrl(''), '');
	assert.equal(shapeRequestUrl(undefined), undefined);
});

test('requestPathTag: /api/ はそのまま、それ以外は先頭 2 区切りまで・長さの上限（コードレビュー M3）', () => {
	assert.equal(requestPathTag('/api/users/get-frequently-replied-users'), '/api/users/get-frequently-replied-users');
	assert.equal(requestPathTag('/vite/:id/ja-JP/:id.js'), '/vite/:id/…');
	assert.equal(requestPathTag('/notes/:id.json'), '/notes/:id.json');
	assert.equal(requestPathTag(`/api/${'a'.repeat(300)}`).length, 120);
	assert.equal(requestPathTag(undefined), undefined);
});
