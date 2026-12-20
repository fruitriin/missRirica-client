// Sentry に送る前に URL のクエリ・トークンを伏せる処理（src/shell-sentry/scrub.js）を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrubBreadcrumb, scrubEventBreadcrumbs, scrubObject, scrubRequest, scrubUrl } from '../../src/shell-sentry/scrub.js';

test('scrubUrl: 絶対 URL はスキーム・ホスト・パスだけ残す', () => {
	assert.equal(scrubUrl('https://misskey.io/api/i?i=abc#x'), 'https://misskey.io/api/i');
	assert.equal(scrubUrl('capacitor://localhost/notes/abc?x=1'), 'capacitor://localhost/notes/abc');
	assert.equal(scrubUrl('https://mk.example.net/'), 'https://mk.example.net/');
});

test('scrubUrl: 相対 URL もクエリとハッシュを落としてパスだけ残す', () => {
	assert.equal(scrubUrl('/url?url=https%3A%2F%2Fexample.com%2Fsecret&lang=ja-JP'), '/url');
	assert.equal(scrubUrl('/notes/abc#reply'), '/notes/abc');
	assert.equal(scrubUrl('?q=hello'), '');
	assert.equal(scrubUrl('//cdn.example/a.js?v=1'), '//cdn.example/a.js');
	assert.equal(scrubUrl('/timeline'), '/timeline');
});

test('scrubUrl: 文字列でなければそのまま', () => {
	assert.equal(scrubUrl(undefined), undefined);
	assert.equal(scrubUrl(null), null);
	assert.equal(scrubUrl(3), 3);
});

test('scrubBreadcrumb: console は捨て、UI のメッセージを消し、URL とネイティブの http.query・http.fragment を伏せる', () => {
	assert.equal(scrubBreadcrumb({ category: 'console', message: '本文' }), null);
	const ui = scrubBreadcrumb({ category: 'ui.click', message: 'div > ノート本文' });
	assert.equal(ui.message, undefined);
	const http = scrubBreadcrumb({
		category: 'http',
		type: 'http',
		data: { url: 'https://misskey.io/url?url=https%3A%2F%2Fa.example', method: 'GET', status_code: 200, 'http.query': 'url=https%3A%2F%2Fa.example', 'http.fragment': 'x' },
	});
	assert.deepEqual(http.data, { url: 'https://misskey.io/url', method: 'GET', status_code: 200 });
	const nav = scrubBreadcrumb({ category: 'navigation', data: { from: '/search?q=secret', to: '/notes/abc?x=1' } });
	// 画面遷移はタグ screen と同じルートの形にする（2026-12-20、Plan 0015 項目 4）
	assert.deepEqual(nav.data, { from: '/search', to: '/notes/:id' });
	const fetchCrumb = scrubBreadcrumb({ category: 'fetch', data: { url: '/url?url=https%3A%2F%2Fb.example', status_code: 404 } });
	assert.equal(fetchCrumb.data.url, '/url');
});

test('scrubBreadcrumb: 通信のパスのユーザー名・id と、画面遷移のユーザー名を伏せる（API の名前は残す）', () => {
	const avatar = scrubBreadcrumb({ category: 'fetch', data: { url: 'https://misskey.io/avatar/@alice@misskey.io?x=1', status_code: 404 } });
	assert.equal(avatar.data.url, 'https://misskey.io/avatar/@:user');
	const note = scrubBreadcrumb({ category: 'xhr', data: { url: 'https://misskey.io/notes/9xyz1abc2d.json' } });
	assert.equal(note.data.url, 'https://misskey.io/notes/:id.json');
	const api = scrubBreadcrumb({ category: 'fetch', data: { url: 'https://misskey.io/api/i/registry/get-all', status_code: 200 } });
	assert.equal(api.data.url, 'https://misskey.io/api/i/registry/get-all');
	const http = scrubBreadcrumb({ category: 'http', data: { url: 'https://misskey.io/files/webpublic-0a1b2c3d-4e5f' } });
	assert.equal(http.data.url, 'https://misskey.io/files/:id');
	const nav = scrubBreadcrumb({ category: 'navigation', data: { from: '/@alice@misskey.io', to: 'capacitor://localhost/@bob/notes' } });
	assert.deepEqual(nav.data, { from: '/@:user', to: 'capacitor://localhost/@:user/notes' });
	// スキームの // が無い値は URL として扱わない（コードレビュー L3）
	assert.equal(scrubBreadcrumb({ category: 'navigation', data: { to: 'foo:bar' } }).data.to, 'foo:bar');
});

test('scrubEventBreadcrumbs: イベントに混ざったネイティブのパンくずも伏せる', () => {
	const event = { breadcrumbs: [
		{ category: 'http', data: { url: 'https://misskey.io/api/notes/show', 'http.query': 'i=token' } },
		{ category: 'console', message: 'x' },
	] };
	scrubEventBreadcrumbs(event);
	assert.equal(event.breadcrumbs.length, 1);
	assert.deepEqual(event.breadcrumbs[0].data, { url: 'https://misskey.io/api/notes/show' });
	assert.deepEqual(scrubEventBreadcrumbs({}), {});
});

test('scrubRequest: Cookie・ヘッダ・本文・クエリを落とし、URL はパスまで', () => {
	const request = {
		url: '/url?url=https%3A%2F%2Fa.example',
		query_string: 'url=https%3A%2F%2Fa.example',
		fragment: 'x',
		headers: { 'User-Agent': 'x' },
		cookies: { a: 'b' },
		data: { i: 'token' },
	};
	assert.deepEqual(scrubRequest(request), { url: '/url' });
	assert.equal(scrubRequest(undefined), undefined);
});

test('scrubObject: トークンらしきキーを伏せ、http(s) の URL のクエリを落とす', () => {
	const value = scrubObject({ i: 'token', nested: { link: 'https://a.example/p?q=1', keep: 'text' } });
	assert.deepEqual(value, { i: '[伏せ字]', nested: { link: 'https://a.example/p', keep: 'text' } });
});

test('scrubObject: 循環参照オブジェクトでも無限再帰せずトークンを伏せる', () => {
	const cyclic = { token: 'secret' };
	cyclic.self = cyclic;
	assert.doesNotThrow(() => scrubObject(cyclic));
	assert.equal(cyclic.token, '[伏せ字]');
});
