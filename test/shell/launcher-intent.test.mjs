// Riricaメニューをどの画面で開くかの判定（src/shell/launcher-intent.js）を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAddAccountMenuClick, launcherViewFor } from '../../src/shell/launcher-intent.js';

// MkMenu の項目（role="menuitem"）の中の要素を押した click を作る
const menuClick = ({ plusIcon, insideMenuItem = true, type = 'click' }) => {
	const item = { querySelector: (sel) => (sel === 'i.ti-plus' && plusIcon ? {} : null) };
	const target = { closest: (sel) => (sel === '[role="menuitem"]' && insideMenuItem ? item : null) };
	return { type, target };
};

test('アカウントメニューの「アカウントを追加」（ti-plus のアイコン）ならログインの入力画面で開く', () => {
	assert.equal(isAddAccountMenuClick(menuClick({ plusIcon: true })), true);
	assert.equal(launcherViewFor(undefined, menuClick({ plusIcon: true })), 'signin');
});

test('「Riricaメニューへ戻る」やアカウントの行（アイコンなし）はいつもどおり開く', () => {
	assert.equal(launcherViewFor(undefined, menuClick({ plusIcon: false })), null);
});

test('メニューの項目の外の click・click 以外のイベント・イベントなしはいつもどおり', () => {
	assert.equal(launcherViewFor(undefined, menuClick({ plusIcon: true, insideMenuItem: false })), null);
	assert.equal(launcherViewFor(undefined, menuClick({ plusIcon: true, type: 'keydown' })), null);
	assert.equal(launcherViewFor(undefined, undefined), null);
	assert.equal(launcherViewFor(undefined, { type: 'click', target: null }), null);
	// テキストノードなど closest を持たない target
	assert.equal(launcherViewFor(undefined, { type: 'click', target: {} }), null);
});

test('呼び出し側が { view: "signin" } を渡せば、イベントによらずログインの入力画面で開く', () => {
	assert.equal(launcherViewFor({ view: 'signin' }, undefined), 'signin');
	assert.equal(launcherViewFor({ view: 'accounts' }, undefined), null);
	assert.equal(launcherViewFor('signin', undefined), null);
});
