// Android の戻るの判断（src/shell/back-button.js）を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { androidMajorVersion, decideBackAction, leaveAction } from '../../src/shell/back-button.js';

const MISSKEY = { launcherShowing: false, launcherDialogOpen: false, lightboxOpen: false, hasOverlay: false, canGoBack: false };

test('androidMajorVersion: WebView の User-Agent から版を読む', () => {
	assert.equal(androidMajorVersion('Mozilla/5.0 (Linux; Android 14; Pixel 5a Build/AP1A.240305.019.A1; wv) AppleWebKit/537.36'), 14);
	assert.equal(androidMajorVersion('Mozilla/5.0 (Linux; Android 8.0.0; SH-01K Build/xx; wv)'), 8);
	assert.equal(androidMajorVersion('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), null);
	assert.equal(androidMajorVersion(undefined), null);
});

test('leaveAction: 12 以降は裏に回し、11 以前は終える。版が分からなければ裏に回す', () => {
	assert.equal(leaveAction(16), 'minimize');
	assert.equal(leaveAction(12), 'minimize');
	assert.equal(leaveAction(11), 'exit');
	assert.equal(leaveAction(8), 'exit');
	assert.equal(leaveAction(null), 'minimize');
});

test('decideBackAction: Misskey のトップで何も開いていなければアプリを離れる', () => {
	assert.equal(decideBackAction(MISSKEY), 'leave');
});

test('decideBackAction: 前のページがあれば戻る', () => {
	assert.equal(decideBackAction({ ...MISSKEY, canGoBack: true }), 'history-back');
});

test('decideBackAction: モーダル・メニュー・ドロワーは前のページより先に閉じる', () => {
	assert.equal(decideBackAction({ ...MISSKEY, hasOverlay: true }), 'close-overlay');
	assert.equal(decideBackAction({ ...MISSKEY, hasOverlay: true, canGoBack: true }), 'close-overlay');
});

test('decideBackAction: 画像のビューアは履歴で閉じる（モーダルより上にある）', () => {
	assert.equal(decideBackAction({ ...MISSKEY, lightboxOpen: true, hasOverlay: true }), 'history-back');
});

test('decideBackAction: Riricaメニューでは履歴をたどらず、パネルを閉じるかアプリを離れる', () => {
	const launcher = { ...MISSKEY, launcherShowing: true, canGoBack: true };
	assert.equal(decideBackAction(launcher), 'leave');
	assert.equal(decideBackAction({ ...launcher, launcherDialogOpen: true }), 'close-launcher-dialog');
});
