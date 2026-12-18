// 裏で取り終えたフォーク・バージョンへ自動で切り替えてよいかの判定（src/shell/variant-auto-switch.js）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	autoSwitchKey, autoSwitchTried, clearPendingSwitchNotice, isTextEditable, markAutoSwitch,
	savePendingSwitchNotice, snapshotForSwitch, switchBlockers, takePendingSwitchNotice,
} from '../../src/shell/variant-auto-switch.js';

function memoryStorage() {
	const map = new Map();
	return {
		getItem: (k) => (map.has(k) ? map.get(k) : null),
		setItem: (k, v) => map.set(k, String(v)),
		removeItem: (k) => map.delete(k),
	};
}

const el = (tagName, extra = {}) => ({ tagName, ...extra });

// querySelectorAll / querySelector の代わり（セレクタごとに返す要素を決める）
function fakeDocument({ editables = [], active = null, modal = false, media = [] } = {}) {
	return {
		activeElement: active,
		querySelectorAll(selector) {
			if (selector.startsWith('textarea')) return editables;
			if (selector.startsWith('video')) return media;
			return [];
		},
		querySelector(selector) {
			return selector.includes('_modalBg') && modal ? {} : null;
		},
	};
}

test('文字を入力できる要素だけを入力欄とみなす', () => {
	assert.equal(isTextEditable(el('TEXTAREA')), true);
	assert.equal(isTextEditable(el('INPUT', { type: 'text' })), true);
	assert.equal(isTextEditable(el('INPUT', { type: 'search' })), true);
	assert.equal(isTextEditable(el('INPUT')), true);
	assert.equal(isTextEditable(el('DIV', { isContentEditable: true })), true);
	assert.equal(isTextEditable(el('INPUT', { type: 'checkbox' })), false);
	assert.equal(isTextEditable(el('INPUT', { type: 'hidden' })), false);
	assert.equal(isTextEditable(el('TEXTAREA', { disabled: true })), false);
	assert.equal(isTextEditable(el('INPUT', { type: 'text', readOnly: true })), false);
	assert.equal(isTextEditable(el('BUTTON')), false);
	assert.equal(isTextEditable(null), false);
});

test('画面のようす: 入力中・書きかけ・ダイアログ・再生中を拾う', () => {
	assert.deepEqual(snapshotForSwitch(fakeDocument()), { activeEditable: false, filledEditable: false, modalOpen: false, mediaPlaying: false });
	// タイムラインの上の投稿フォーム（空でフォーカスなし）は妨げにならない
	assert.deepEqual(snapshotForSwitch(fakeDocument({ editables: [el('TEXTAREA', { value: '' })] })).filledEditable, false);
	// フォーカスが外れていても、文字が入っていれば書きかけ
	assert.equal(snapshotForSwitch(fakeDocument({ editables: [el('TEXTAREA', { value: 'こんにちは' })] })).filledEditable, true);
	assert.equal(snapshotForSwitch(fakeDocument({ editables: [el('DIV', { isContentEditable: true, textContent: 'abc' })] })).filledEditable, true);
	assert.equal(snapshotForSwitch(fakeDocument({ editables: [el('TEXTAREA', { value: '   ' })] })).filledEditable, false);
	// チェックボックスの値は書きかけではない
	assert.equal(snapshotForSwitch(fakeDocument({ editables: [el('INPUT', { type: 'checkbox', value: 'on' })] })).filledEditable, false);
	const textarea = el('TEXTAREA', { value: '' });
	assert.equal(snapshotForSwitch(fakeDocument({ editables: [textarea], active: textarea })).activeEditable, true);
	assert.equal(snapshotForSwitch(fakeDocument({ modal: true })).modalOpen, true);
	assert.equal(snapshotForSwitch(fakeDocument({ media: [{ paused: false, ended: false }] })).mediaPlaying, true);
	assert.equal(snapshotForSwitch(fakeDocument({ media: [{ paused: true }, { paused: false, ended: true }] })).mediaPlaying, false);
});

test('切り替えない理由: Misskey の画面を出す前・試したあと・入力中・書きかけ・ダイアログ・再生中', () => {
	const idle = { onMisskeyScreen: true, alreadyTried: false, activeEditable: false, filledEditable: false, modalOpen: false, mediaPlaying: false };
	assert.deepEqual(switchBlockers(idle), []);
	assert.deepEqual(switchBlockers({ ...idle, onMisskeyScreen: false }), ['not-on-misskey']);
	assert.deepEqual(switchBlockers({ ...idle, alreadyTried: true }), ['already-tried']);
	assert.deepEqual(switchBlockers({ ...idle, activeEditable: true }), ['typing']);
	assert.deepEqual(switchBlockers({ ...idle, filledEditable: true }), ['unsent-text']);
	assert.deepEqual(switchBlockers({ ...idle, modalOpen: true }), ['dialog']);
	assert.deepEqual(switchBlockers({ ...idle, mediaPlaying: true }), ['media']);
	assert.deepEqual(switchBlockers({ ...idle, activeEditable: true, modalOpen: true }), ['typing', 'dialog']);
	// 分からなければ切り替えない
	assert.deepEqual(switchBlockers(undefined), ['not-on-misskey']);
});

test('同じ版・同じフォーク・バージョンへの自動の切り替えは、セッションで 1 回だけ', () => {
	const session = memoryStorage();
	const key = autoSwitchKey({ id: '42', version: '2.0.6+ota.1.2' }, 'shrimpia');
	assert.equal(key, '42|shrimpia');
	assert.equal(autoSwitchKey({ version: '2.0.6+ota.1.2' }, 'io'), '2.0.6+ota.1.2|io');
	assert.equal(autoSwitchTried(session, key), false);
	markAutoSwitch(session, key);
	assert.equal(autoSwitchTried(session, key), true);
	assert.equal(autoSwitchTried(session, '43|shrimpia'), false);
});

test('切り替えたことは、読み直して切り替えた先で起動したときだけ一度知らせる', () => {
	const storage = memoryStorage();
	const now = 1_000_000;
	savePendingSwitchNotice(storage, 'mk.shrimpia.network 用のフォークに切り替えました', 'shrimpia', now);
	assert.equal(takePendingSwitchNotice(storage, 'shrimpia', now + 5000), 'mk.shrimpia.network 用のフォークに切り替えました');
	// 一度取り出したら消える
	assert.equal(takePendingSwitchNotice(storage, 'shrimpia', now + 6000), null);
	// 別の variant で起動した（切り替えられなかった）なら知らせない
	savePendingSwitchNotice(storage, 'x', 'shrimpia', now);
	assert.equal(takePendingSwitchNotice(storage, '2026.11.1', now + 1000), null);
	assert.equal(storage.getItem('ririca:variantSwitchNotice'), null);
	// 古い（10 分より前）なら知らせない
	savePendingSwitchNotice(storage, 'x', 'shrimpia', now);
	assert.equal(takePendingSwitchNotice(storage, 'shrimpia', now + 11 * 60 * 1000), null);
	// 消せる・壊れた値は読まない
	savePendingSwitchNotice(storage, 'x', 'shrimpia', now);
	clearPendingSwitchNotice(storage);
	assert.equal(takePendingSwitchNotice(storage, 'shrimpia', now), null);
	storage.setItem('ririca:variantSwitchNotice', '{');
	assert.equal(takePendingSwitchNotice(storage, 'shrimpia', now), null);
});
