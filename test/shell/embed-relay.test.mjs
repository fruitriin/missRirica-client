import { test } from 'node:test';
import assert from 'node:assert/strict';
import { URL } from 'node:url';
import { EMBED_RELAY_ORIGIN, rewriteEmbed } from '../../src/shell/embed-relay.js';

const R = EMBED_RELAY_ORIGIN;

test('YouTube: 中継ページへ書き換え、許可リストの引数だけを残す', () => {
	assert.deepEqual(
		rewriteEmbed('https://www.youtube.com/embed/dQw4w9WgXcQ?feature=oembed&autoplay=0&auto_play=false'),
		{ src: `${R}/yt/embed/dQw4w9WgXcQ?autoplay=0` },
	);
	assert.deepEqual(rewriteEmbed('https://youtube.com/embed/dQw4w9WgXcQ'), { src: `${R}/yt/embed/dQw4w9WgXcQ` });
	assert.deepEqual(
		rewriteEmbed('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=42&enablejsapi=1&origin=https://localhost'),
		{ src: `${R}/yt-nocookie/embed/dQw4w9WgXcQ?start=42` },
	);
});

test('YouTube: 値に許可外の文字を含む引数は送らない', () => {
	assert.deepEqual(
		rewriteEmbed('https://www.youtube.com/embed/dQw4w9WgXcQ?start=1%22%3E&hl=ja'),
		{ src: `${R}/yt/embed/dQw4w9WgXcQ?hl=ja` },
	);
});

test('YouTube: 中継の形に合わない埋め込みは referrerpolicy だけ付ける（保険）', () => {
	assert.deepEqual(
		rewriteEmbed('https://www.youtube.com/embed/abc?list=PL1'),
		{ src: 'https://www.youtube.com/embed/abc?list=PL1', referrerPolicy: 'strict-origin-when-cross-origin' },
	);
	// 中継を切ったとき
	assert.deepEqual(
		rewriteEmbed('https://www.youtube.com/embed/dQw4w9WgXcQ', { relayOrigin: null }),
		{ src: 'https://www.youtube.com/embed/dQw4w9WgXcQ', referrerPolicy: 'strict-origin-when-cross-origin' },
	);
});

test('YouTube: 埋め込み以外のページ・ほかのサイト・中継ページ自身は書き換えない', () => {
	assert.equal(rewriteEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), null);
	assert.equal(rewriteEmbed('https://evil.example/embed/dQw4w9WgXcQ'), null);
	assert.equal(rewriteEmbed('https://www.youtube.com.evil.example/embed/dQw4w9WgXcQ'), null);
	assert.equal(rewriteEmbed(`${R}/yt/embed/dQw4w9WgXcQ`), null);
	assert.equal(rewriteEmbed('about:blank'), null);
	assert.equal(rewriteEmbed('not a url'), null);
	assert.equal(rewriteEmbed('javascript:alert(1)'), null);
});

test('Twitch: parent=localhost を足す。足し済みなら何もしない', () => {
	const result = rewriteEmbed('https://player.twitch.tv/?channel=foo&parent=misskey.io&allowfullscreen=&autoplay=false');
	assert.ok(result != null);
	const url = new URL(result.src);
	assert.deepEqual(url.searchParams.getAll('parent'), ['misskey.io', 'localhost']);
	assert.equal(url.searchParams.get('channel'), 'foo');
	assert.equal(rewriteEmbed(result.src), null);
	const clip = rewriteEmbed('https://clips.twitch.tv/embed?clip=Abc&parent=misskey.io');
	assert.deepEqual(new URL(clip.src).searchParams.getAll('parent'), ['misskey.io', 'localhost']);
});
