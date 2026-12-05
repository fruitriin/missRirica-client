// 報告のタグ screen（src/shell-sentry/screen-route.js）を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeShape } from '../../src/shell-sentry/screen-route.js';

test('id・ユーザー名・ハッシュタグをルートの形に置き換える', () => {
	assert.equal(routeShape('/notes/9xyz1abc2d'), '/notes/:id');
	assert.equal(routeShape('/notes/abcdefgh'), '/notes/:id');
	assert.equal(routeShape('/@alice'), '/@:user');
	assert.equal(routeShape('/@alice@misskey.io/notes'), '/@:user/notes');
	assert.equal(routeShape('/@alice/pages/my-page'), '/@:user/pages/:id');
	assert.equal(routeShape('/chat/room/9xyz1abc2d'), '/chat/room/:id');
	assert.equal(routeShape('/chat/user/9xyz1abc2d'), '/chat/user/:id');
	assert.equal(routeShape('/settings/profile'), '/settings/:page');
	assert.equal(routeShape('/admin/user/9xyz1abc2d'), '/admin/:page/:id');
	assert.equal(routeShape('/tags/cat'), '/tags/:tag');
	assert.equal(routeShape('/tags/%E7%8C%AB'), '/tags/:tag');
	assert.equal(routeShape('/instance-info/misskey.io'), '/instance-info/:host');
	assert.equal(routeShape('/miauth/abcdefsession'), '/miauth/:token');
	assert.equal(routeShape('/reversi/g/9xyz1abc2d'), '/reversi/g/:id');
	assert.equal(routeShape('/my/lists/9xyz1abc2d/edit'), '/my/lists/:id/edit');
});

test('固定の区切り（new・edit など）とルートの固定部分は残す', () => {
	assert.equal(routeShape('/'), '/');
	assert.equal(routeShape(''), '/');
	assert.equal(routeShape('/timeline'), '/timeline');
	assert.equal(routeShape('/my/notifications'), '/my/notifications');
	assert.equal(routeShape('/gallery/new'), '/gallery/new');
	assert.equal(routeShape('/channels/9xyz1abc2d/edit'), '/channels/:id/edit');
	assert.equal(routeShape('/settings'), '/settings');
	assert.equal(routeShape('/index.html'), '/index.html');
});

test('クエリとハッシュは落とし、深いパスは /… にまとめる', () => {
	assert.equal(routeShape('/search?q=secret&type=user'), '/search');
	assert.equal(routeShape('/notes/9xyz1abc2d#reply'), '/notes/:id');
	assert.equal(routeShape('/a/b/c/d/e/f/g'), '/a/b/c/d/e/…');
	assert.equal(routeShape(undefined), '/');
});

test('英大文字・数字・記号を含む区切りは :id にする（不明なルートでも値を出さない）', () => {
	assert.equal(routeShape('/unknown/AbCdEf'), '/unknown/:id');
	assert.equal(routeShape('/foo/bar_baz'), '/foo/:id');
	assert.equal(routeShape('/foo/123'), '/foo/:id');
});
