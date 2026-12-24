// シェルの確認・お知らせの表示（src/shell/dialog.js。window.confirm / window.alert の代わり。MISSRIRICA-2Z）。実行: npm test
// node には DOM が無いので、dialog.js が使う分だけの小さな document を作って確かめる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertDialog, confirmDialog, openDialogCount } from '../../src/shell/dialog.js';

class FakeElement {
	constructor(doc, tagName) {
		this.ownerDocument = doc;
		this.tagName = tagName.toUpperCase();
		this.children = [];
		this.parent = null;
		this.attributes = {};
		this.listeners = {};
		this.textContent = '';
		this.type = '';
	}
	setAttribute(name, value) { this.attributes[name] = String(value); }
	getAttribute(name) { return this.attributes[name] ?? null; }
	appendChild(child) { child.parent = this; this.children.push(child); return child; }
	remove() {
		if (this.parent == null) return;
		this.parent.children = this.parent.children.filter((c) => c !== this);
		this.parent = null;
	}
	addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
	dispatch(type, event = {}) {
		const e = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...event };
		for (const fn of this.listeners[type] ?? []) fn(e);
		return e;
	}
	focus() { this.ownerDocument.activeElement = this; }
	contains(node) {
		for (let n = node; n != null; n = n.parent) if (n === this) return true;
		return false;
	}
	getBoundingClientRect() { return this.rect ?? { left: 0, top: 0, right: 100, bottom: 40 }; }
	get isConnected() {
		let node = this;
		while (node.parent != null) node = node.parent;
		return node === this.ownerDocument.documentElement;
	}
	findAll(predicate, out = []) {
		for (const c of this.children) {
			if (predicate(c)) out.push(c);
			c.findAll(predicate, out);
		}
		return out;
	}
}

function fakeDocument() {
	const doc = {
		listeners: {},
		activeElement: null,
		createElement(tag) { return new FakeElement(doc, tag); },
		addEventListener(type, fn) { (doc.listeners[type] ??= []).push(fn); },
		removeEventListener(type, fn) { doc.listeners[type] = (doc.listeners[type] ?? []).filter((f) => f !== fn); },
		key(key, target = doc.activeElement) {
			const e = { key, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
			for (const fn of [...(doc.listeners.keydown ?? [])]) fn(e);
			return e;
		},
		dispatch(type) {
			for (const fn of [...(doc.listeners[type] ?? [])]) fn({ type });
		},
		buttons() { return doc.documentElement.findAll((el) => el.tagName === 'BUTTON'); },
		dialogs() { return doc.documentElement.children.filter((el) => el.getAttribute('data-ririca-dialog') != null); },
	};
	doc.documentElement = new FakeElement(doc, 'html');
	doc.body = doc.documentElement.appendChild(new FakeElement(doc, 'body'));
	return doc;
}

/** Promise がまだ終わっていないか（次のマイクロタスクまで待って確かめる） */
async function isPending(promise) {
	const marker = Symbol('pending');
	const result = await Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(marker), 0))]);
	return result === marker;
}

test('confirmDialog: 文と 2 つのボタンを重ね、OK で true を返して表示を消す', async () => {
	const doc = fakeDocument();
	const answer = confirmDialog('@a（example.com）を一覧から削除しますか？', { okLabel: '削除する', doc });
	assert.equal(doc.dialogs().length, 1);
	const card = doc.dialogs()[0].children[0];
	assert.equal(card.getAttribute('aria-modal'), 'true');
	assert.equal(card.children[0].textContent, '@a（example.com）を一覧から削除しますか？');
	const [cancel, ok] = doc.buttons();
	assert.equal(cancel.textContent, 'キャンセル');
	assert.equal(ok.textContent, '削除する');
	// 開いたら OK にフォーカスする（Enter で OK）
	assert.equal(doc.activeElement, ok);
	ok.dispatch('click');
	assert.equal(await answer, true);
	assert.equal(doc.dialogs().length, 0);
	assert.equal(openDialogCount(), 0);
});

test('confirmDialog: キャンセルで false', async () => {
	const doc = fakeDocument();
	const answer = confirmDialog('戻しますか？', { doc });
	doc.buttons()[0].dispatch('click');
	assert.equal(await answer, false);
	assert.equal(doc.dialogs().length, 0);
});

test('confirmDialog: Esc でキャンセル、Enter で OK。キャンセルにフォーカスがあれば Enter はキャンセル', async () => {
	const doc = fakeDocument();
	const byEsc = confirmDialog('a', { doc });
	const esc = doc.key('Escape');
	assert.equal(esc.defaultPrevented, true);
	assert.equal(await byEsc, false);

	const byEnter = confirmDialog('b', { doc });
	doc.key('Enter');
	assert.equal(await byEnter, true);

	const onCancel = confirmDialog('c', { doc });
	const [cancel] = doc.buttons();
	cancel.focus();
	doc.key('Enter');
	assert.equal(await onCancel, false);
	// 閉じたあとはキーを拾わない
	assert.equal(doc.listeners.keydown.length, 0);
	assert.equal(doc.key('Escape').defaultPrevented, false);
});

test('confirmDialog: ほかのキーでは閉じない', async () => {
	const doc = fakeDocument();
	const answer = confirmDialog('a', { doc });
	doc.key('a');
	doc.key('Tab');
	assert.equal(await isPending(answer), true);
	doc.key('Escape');
	assert.equal(await answer, false);
});

test('表示中に画面が裏に回っても・前面に戻っても、閉じず答えも決めない', async () => {
	const doc = fakeDocument();
	const answer = confirmDialog('a', { doc });
	doc.dispatch('visibilitychange');
	doc.dispatch('pagehide');
	doc.dispatch('visibilitychange');
	assert.equal(await isPending(answer), true);
	assert.equal(doc.dialogs().length, 1);
	doc.buttons()[1].dispatch('click');
	assert.equal(await answer, true);
});

test('click が合成されないときも touchend で押せる。touchend と click が続いても 1 回だけ', async () => {
	const doc = fakeDocument();
	const answer = confirmDialog('a', { doc });
	const [cancel] = doc.buttons();
	const touch = cancel.dispatch('touchend');
	assert.equal(touch.defaultPrevented, true);
	cancel.dispatch('click');
	assert.equal(await answer, false);
});

test('重ねて開いたときは、キーは上の表示だけが受ける', async () => {
	const doc = fakeDocument();
	const lower = confirmDialog('下', { doc });
	const upper = confirmDialog('上', { doc });
	assert.equal(doc.dialogs().length, 2);
	doc.key('Escape');
	assert.equal(await upper, false);
	assert.equal(await isPending(lower), true);
	doc.key('Enter', null);
	assert.equal(await lower, true);
	assert.equal(openDialogCount(), 0);
});

test('alertDialog: OK のボタン 1 つ。OK・Enter・Esc のどれでも閉じる', async () => {
	const doc = fakeDocument();
	const shown = alertDialog('戻せませんでした: x', { doc });
	assert.equal(doc.buttons().length, 1);
	assert.equal(doc.buttons()[0].textContent, 'OK');
	doc.buttons()[0].dispatch('click');
	assert.equal(await shown, undefined);
	assert.equal(doc.dialogs().length, 0);

	const byEsc = alertDialog('a', { doc });
	doc.key('Escape');
	await byEsc;
	const byEnter = alertDialog('b', { doc });
	doc.key('Enter');
	await byEnter;
	assert.equal(doc.dialogs().length, 0);
});

test('alertDialog: monospace なら整形済みの文（pre）で出す。文は textContent で入れる（HTML として解釈しない）', async () => {
	const doc = fakeDocument();
	const shown = alertDialog('診断 /\n<b>x</b>', { monospace: true, doc });
	const text = doc.dialogs()[0].children[0].children[0];
	assert.equal(text.tagName, 'PRE');
	assert.equal(text.textContent, '診断 /\n<b>x</b>');
	doc.key('Enter');
	await shown;
});

test('body の中身が丸ごと置き換えられても（boot.js の起動エラーの表示）、表示は残って閉じられる', async () => {
	const doc = fakeDocument();
	const answer = confirmDialog('a', { doc });
	// body.innerHTML = ... と同じく、body の子を全部入れ替える
	doc.body.children = [];
	assert.equal(doc.dialogs().length, 1);
	doc.buttons()[1].dispatch('click');
	assert.equal(await answer, true);
});

test('touchend: 指をボタンの外へずらして離したときは押さない', async () => {
	const doc = fakeDocument();
	const answer = confirmDialog('a', { okLabel: '削除', doc });
	const ok = doc.buttons()[1];
	const outside = ok.dispatch('touchend', { changedTouches: [{ clientX: 300, clientY: 200 }] });
	assert.equal(outside.defaultPrevented, true);
	assert.equal(await isPending(answer), true);
	ok.dispatch('touchend', { changedTouches: [{ clientX: 50, clientY: 20 }] });
	assert.equal(await answer, true);
});

test('Enter: 押しっぱなしの繰り返しでは閉じない。フォーカスが表示の外にあれば決めない', async () => {
	const doc = fakeDocument();
	const answer = confirmDialog('a', { doc });
	doc.key('Enter', doc.activeElement);
	assert.equal(await answer, true);

	const second = confirmDialog('b', { doc });
	const repeat = { key: 'Enter', repeat: true, target: doc.activeElement, preventDefault() {}, stopPropagation() {} };
	for (const fn of [...doc.listeners.keydown]) fn(repeat);
	assert.equal(await isPending(second), true);
	// Tab で後ろの要素へ移ってから Enter
	const behind = doc.body.appendChild(doc.createElement('button'));
	doc.key('Enter', behind);
	assert.equal(await isPending(second), true);
	doc.key('Escape', behind);
	assert.equal(await second, false);
});

test('closeTopDialog: 一番上の表示をキャンセルで閉じる（Android の戻る）。無ければ false', async () => {
	const { closeTopDialog } = await import('../../src/shell/dialog.js');
	const doc = fakeDocument();
	assert.equal(closeTopDialog(), false);
	const lower = confirmDialog('下', { doc });
	const upper = alertDialog('上', { doc });
	assert.equal(closeTopDialog(), true);
	assert.equal(await upper, undefined);
	assert.equal(await isPending(lower), true);
	assert.equal(closeTopDialog(), true);
	assert.equal(await lower, false);
	assert.equal(openDialogCount(), 0);
});
