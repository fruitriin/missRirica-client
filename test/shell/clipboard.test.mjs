import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupAndroidClipboardRead, textFromClipboardResult } from '../../src/shell/clipboard.js';

function fakeCap(platform, { available = true, read } = {}) {
	return {
		getPlatform: () => platform,
		isPluginAvailable: (name) => name === 'Clipboard' && available,
		Plugins: available ? { Clipboard: { read: read ?? (async () => ({ type: 'text/plain', value: '🍣 🍺' })) } } : {},
	};
}

function fakeNav() {
	class Clipboard {
		async readText() { throw new Error('NotAllowedError'); }
	}
	return { clipboard: new Clipboard() };
}

test('Android ではネイティブのクリップボードから読む', async () => {
	const nav = fakeNav();
	assert.equal(setupAndroidClipboardRead({ cap: fakeCap('android'), nav }), true);
	assert.equal(await nav.clipboard.readText(), '🍣 🍺');
});

test('navigator.clipboard が無くても readText を用意する', async () => {
	const nav = {};
	assert.equal(setupAndroidClipboardRead({ cap: fakeCap('android'), nav }), true);
	assert.equal(await nav.clipboard.readText(), '🍣 🍺');
});

test('iOS・Web・プラグインの無い古いビルドでは差し替えない', async () => {
	for (const cap of [fakeCap('ios'), fakeCap('web'), fakeCap('android', { available: false }), undefined]) {
		const nav = fakeNav();
		assert.equal(setupAndroidClipboardRead({ cap, nav }), false);
		await assert.rejects(nav.clipboard.readText());
	}
});

test('文字でないもの（画像の data URL）は空文字にする', () => {
	assert.equal(textFromClipboardResult({ type: 'text/plain', value: 'abc' }), 'abc');
	assert.equal(textFromClipboardResult({ type: 'image/png', value: 'data:image/png;base64,AAAA' }), '');
	assert.equal(textFromClipboardResult({ value: 'abc' }), 'abc');
	assert.equal(textFromClipboardResult(null), '');
	assert.equal(textFromClipboardResult({ type: 'text/plain' }), '');
});
