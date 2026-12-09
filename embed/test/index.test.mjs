import { test } from 'node:test';
import assert from 'node:assert/strict';
import { embedPage, filterPlayerParams, handle, youtubeEmbedUrl } from '../src/index.js';

const BASE = 'https://missririca-embed.example.workers.dev';
const get = (path, method = 'GET') => handle(new Request(BASE + path, { method }));

test('youtubeEmbedUrl: 動画 ID と許可リストの引数だけで YouTube の URL を作る', () => {
	assert.equal(youtubeEmbedUrl(new URL(`${BASE}/yt/embed/dQw4w9WgXcQ`)), 'https://www.youtube.com/embed/dQw4w9WgXcQ');
	assert.equal(
		youtubeEmbedUrl(new URL(`${BASE}/yt/embed/dQw4w9WgXcQ?autoplay=1&start=30&feature=oembed&auto_play=1&origin=https://evil.example`)),
		'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1&start=30',
	);
	assert.equal(youtubeEmbedUrl(new URL(`${BASE}/yt-nocookie/embed/a_b-c1234XY?mute=1`)), 'https://www.youtube-nocookie.com/embed/a_b-c1234XY?mute=1');
});

test('youtubeEmbedUrl: ID の形が違う・パスが違うものは受け付けない', () => {
	for (const path of [
		'/yt/embed/short',
		'/yt/embed/dQw4w9WgXcQx',
		'/yt/embed/dQw4w9WgXc%22',
		'/yt/embed/"><script>',
		'/yt/embed/dQw4w9WgXcQ/extra',
		'/other/embed/dQw4w9WgXcQ',
		'/',
	]) {
		assert.equal(youtubeEmbedUrl(new URL(BASE + path)), null, path);
	}
});

test('youtubeEmbedUrl: 再生リストの埋め込み（videoseries は 11 文字で ID の形に収まる）も list を付けて通す', () => {
	assert.equal(youtubeEmbedUrl(new URL(`${BASE}/yt/embed/videoseries?list=PLabc_DEF-123`)), 'https://www.youtube.com/embed/videoseries?list=PLabc_DEF-123');
});

test('filterPlayerParams: 値に許可外の文字を含む引数は捨てる', () => {
	const params = new URLSearchParams({ start: '10"><script>', hl: 'ja', playlist: 'dQw4w9WgXcQ,a_b-c1234XY', color: 'white' });
	assert.equal(filterPlayerParams(params), 'playlist=dQw4w9WgXcQ%2Ca_b-c1234XY&hl=ja&color=white');
});

test('embedPage: src を HTML として逃がし、allow と referrerpolicy を付ける', () => {
	const html = embedPage('https://www.youtube.com/embed/dQw4w9WgXcQ?a=1&b="2"');
	assert.match(html, /src="https:\/\/www\.youtube\.com\/embed\/dQw4w9WgXcQ\?a=1&amp;b=&quot;2&quot;"/);
	assert.match(html, /allow="autoplay; fullscreen; encrypted-media; picture-in-picture"/);
	assert.match(html, /allowfullscreen/);
	assert.match(html, /referrerpolicy="strict-origin-when-cross-origin"/);
	assert.doesNotMatch(html, /<script/);
});

test('handle: 中継ページは CSP で frame-src を YouTube に限り、Cookie を出さない', async () => {
	const res = get('/yt/embed/dQw4w9WgXcQ?autoplay=1');
	assert.equal(res.status, 200);
	assert.match(res.headers.get('content-type'), /text\/html/);
	const csp = res.headers.get('content-security-policy');
	assert.match(csp, /default-src 'none'/);
	assert.match(csp, /frame-src https:\/\/www\.youtube\.com https:\/\/www\.youtube-nocookie\.com(;|$)/);
	assert.doesNotMatch(csp, /script-src/);
	assert.equal(res.headers.get('set-cookie'), null);
	assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
	const body = await res.text();
	assert.match(body, /src="https:\/\/www\.youtube\.com\/embed\/dQw4w9WgXcQ\?autoplay=1"/);
});

test('handle: 受け付けない形は 404、GET・HEAD 以外は 405（Allow ヘッダ付き）', async () => {
	assert.equal(get('/yt/embed/bad').status, 404);
	assert.equal(get('/').status, 404);
	const post = get('/yt/embed/dQw4w9WgXcQ', 'POST');
	assert.equal(post.status, 405);
	assert.equal(post.headers.get('allow'), 'GET, HEAD');
	const head = get('/yt/embed/dQw4w9WgXcQ', 'HEAD');
	assert.equal(head.status, 200);
	assert.equal(await head.text(), '');
	assert.equal(get('/health').status, 200);
});
