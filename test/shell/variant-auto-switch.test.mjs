// 裏で取り終えたフォーク・バージョンへ自動で切り替えてよいかの判定（src/shell/variant-auto-switch.js）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	autoSwitchKey, autoSwitchTried, clearPendingSwitchNotice, createSendingCounter, isTextEditable, markAutoSwitch, onlyWaitingForSend,
	POST_FORM_BUSY_SELECTOR, postFormHasFiles, postFormRootOf, savePendingSwitchNotice, snapshotForSwitch, switchBlockers, takePendingSwitchNotice,
} from '../../src/shell/variant-auto-switch.js';
import { backgroundFetchMessage, fallbackScreenPhrase, variantSubject } from '../../src/shell/ota-progress-view.js';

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
function fakeDocument({ editables = [], active = null, modal = false, media = [], textareas = [] } = {}) {
	return {
		activeElement: active,
		querySelectorAll(selector) {
			if (selector === 'textarea') return textareas;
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
	assert.deepEqual(snapshotForSwitch(fakeDocument(), { pathname: '/' }), { path: '/', activeEditable: false, filledEditable: false, postFormFiles: false, modalOpen: false, mediaPlaying: false });
	assert.equal(snapshotForSwitch(fakeDocument()).path, null);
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

test('切り替えない理由: 描く前・タイムライン以外・試したあと・入力中・書きかけ・添付・ダイアログ・再生中・送信の途中', () => {
	const idle = { onMisskeyScreen: true, path: '/', alreadyTried: false, activeEditable: false, filledEditable: false, postFormFiles: false, modalOpen: false, mediaPlaying: false, sending: 0 };
	assert.deepEqual(switchBlockers(idle), []);
	assert.deepEqual(switchBlockers({ ...idle, onMisskeyScreen: false }), ['not-on-misskey']);
	// タイムライン（/）以外では、ページの位置を失うので切り替えない
	assert.deepEqual(switchBlockers({ ...idle, path: '/notes/abc' }), ['not-top']);
	assert.deepEqual(switchBlockers({ ...idle, path: '/settings/general' }), ['not-top']);
	assert.deepEqual(switchBlockers({ ...idle, path: '/@user' }), ['not-top']);
	assert.deepEqual(switchBlockers({ ...idle, path: null }), ['not-top']);
	assert.deepEqual(switchBlockers({ ...idle, alreadyTried: true }), ['already-tried']);
	assert.deepEqual(switchBlockers({ ...idle, activeEditable: true }), ['typing']);
	assert.deepEqual(switchBlockers({ ...idle, filledEditable: true }), ['unsent-text']);
	assert.deepEqual(switchBlockers({ ...idle, postFormFiles: true }), ['attachments']);
	assert.deepEqual(switchBlockers({ ...idle, modalOpen: true }), ['dialog']);
	assert.deepEqual(switchBlockers({ ...idle, mediaPlaying: true }), ['media']);
	assert.deepEqual(switchBlockers({ ...idle, sending: 1 }), ['sending']);
	assert.deepEqual(switchBlockers({ ...idle, sending: 3 }), ['sending']);
	assert.deepEqual(switchBlockers({ ...idle, activeEditable: true, modalOpen: true }), ['typing', 'dialog']);
	// 分からなければ切り替えない
	assert.deepEqual(switchBlockers(undefined), ['not-on-misskey', 'not-top']);
	// 送信の途中だけなら待って見直す。ほかの理由があれば待たない
	assert.equal(onlyWaitingForSend(['sending']), true);
	assert.equal(onlyWaitingForSend(['sending', 'unsent-text']), false);
	assert.equal(onlyWaitingForSend([]), false);
});

// 要素の木の代わり（parentElement と、セレクタの一致を持たせる）
function node(name, { parent = null, has = [] } = {}) {
	const n = { name, parentElement: parent, has: new Set(has) };
	n.querySelector = (selector) => (n.has.has(selector) ? {} : null);
	return n;
}

test('投稿フォームの外枠: 本文の欄から <header> と <footer> を両方含む祖先までさかのぼる', () => {
	const root = node('form', { has: ['header', 'footer'] });
	const textOuter = node('textOuter', { parent: root, has: [] });
	const textarea = node('textarea', { parent: textOuter });
	assert.equal(postFormRootOf(textarea), root);
	// footer が 1 段深い（kakurega）ときも、両方を含む祖先で止まる
	const kRoot = node('kForm', { has: ['header', 'footer'] });
	const kInner = node('kInner', { parent: kRoot, has: ['footer'] });
	const kTextarea = node('textarea', { parent: node('kText', { parent: kInner }) });
	assert.equal(postFormRootOf(kTextarea), kRoot);
	// 8 段さかのぼっても見つからなければ投稿フォームではない（メモのウィジェットからページ全体まで上らない）
	let far = node('page', { has: ['header', 'footer'] });
	for (let i = 0; i < 9; i++) far = node(`div${i}`, { parent: far });
	assert.equal(postFormRootOf(node('textarea', { parent: far })), null);
	assert.equal(postFormRootOf(null), null);
});

test('投稿フォームに添付・アップロード中のファイルがあるか（インラインの投稿欄も同じ）', () => {
	const form = (has) => {
		const root = node('form', { has: ['header', 'footer', ...has] });
		return node('textarea', { parent: node('textOuter', { parent: root }) });
	};
	const docOf = (...textareas) => fakeDocument({ textareas });
	assert.equal(postFormHasFiles(docOf()), false);
	assert.equal(postFormHasFiles(docOf(form([]))), false);
	// 添付の一覧（サムネイルの data-id）・アップロード待ちとアップロード中（MkUploaderItems の --p、hanami の進み具合の円）は 1 つのセレクタで探す
	assert.equal(postFormHasFiles(docOf(form([POST_FORM_BUSY_SELECTOR]))), true);
	assert.equal(postFormHasFiles(docOf(form([]), form([POST_FORM_BUSY_SELECTOR]))), true);
	// 投稿フォームの外の textarea（祖先に header・footer が無い）は見ない
	assert.equal(postFormHasFiles(docOf(node('textarea', { parent: node('memo', { has: [POST_FORM_BUSY_SELECTOR] }) }))), false);
	// snapshotForSwitch にも載る
	assert.equal(snapshotForSwitch(docOf(form([POST_FORM_BUSY_SELECTOR])), { pathname: '/' }).postFormFiles, true);
	// セレクタは添付のサムネイル・MkUploaderItems の進み具合・hanami の円を含む
	for (const part of ['[data-id]', '[style*="--p:"]', 'circle[stroke-dasharray]']) assert.ok(POST_FORM_BUSY_SELECTOR.includes(part));
});

test('注釈（CW）・アンケートの選択肢・ハッシュタグは <input>（type なし）なので、文字があれば書きかけとして拾う', () => {
	const cw = el('INPUT', { value: 'ネタバレ' });
	const pollChoice = el('INPUT', { value: '選択肢 1' });
	const hashtags = el('INPUT', { value: 'misskey' });
	for (const input of [cw, pollChoice, hashtags]) {
		assert.equal(isTextEditable(input), true);
		assert.equal(snapshotForSwitch(fakeDocument({ editables: [input] })).filledEditable, true);
	}
	// アンケートの期限（日付・時刻・数）も値があれば書きかけとみなす（安全側）
	assert.equal(snapshotForSwitch(fakeDocument({ editables: [el('INPUT', { type: 'date', value: '2026-12-18' })] })).filledEditable, true);
});

test('送信の途中の件数: GET・HEAD・OPTIONS は数えず、終わりは 1 回だけ数える', () => {
	const counter = createSendingCounter();
	assert.equal(counter.count(), 0);
	const endGet = counter.begin('GET');
	counter.begin('head');
	counter.begin('OPTIONS');
	counter.begin(undefined);
	assert.equal(counter.count(), 0);
	const endPost = counter.begin('POST');
	const endUpload = counter.begin('post');
	counter.begin('PATCH');
	assert.equal(counter.count(), 3);
	endPost();
	endPost();
	endGet();
	assert.equal(counter.count(), 2);
	endUpload();
	assert.equal(counter.count(), 1);
});

test('切り替える前は「切り替えています」、読み直したあとだけ「切り替えました」', () => {
	const message = (stage) => backgroundFetchMessage({ subject: variantSubject('shrimpia', 'mk.shrimpia.network'), fallback: fallbackScreenPhrase('2026.11.1'), stage });
	assert.equal(message('switching'), 'mk.shrimpia.network 用のフォークに切り替えています');
	assert.equal(message('switched'), 'mk.shrimpia.network 用のフォークに切り替えました');
	assert.doesNotMatch(message('switching'), /切り替えました/);
	// 読み直したあとに出す文（控えに残るのはこの 1 回だけ）
	const storage = memoryStorage();
	savePendingSwitchNotice(storage, message('switched'), 'shrimpia', 0);
	assert.equal(takePendingSwitchNotice(storage, 'shrimpia', 1000), 'mk.shrimpia.network 用のフォークに切り替えました');
	assert.equal(takePendingSwitchNotice(storage, 'shrimpia', 2000), null);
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
	// 試した組は集合で覚える（別の組を試しても前の組を忘れない）
	markAutoSwitch(session, '42|io');
	assert.equal(autoSwitchTried(session, key), true);
	assert.equal(autoSwitchTried(session, '42|io'), true);
	markAutoSwitch(session, key);
	assert.deepEqual(JSON.parse(session.getItem('ririca:variantAutoSwitch')), ['42|io', key]);
	// 50 組を越えたら古い組から捨てる
	for (let i = 0; i < 60; i++) markAutoSwitch(session, `v${i}|x`);
	assert.equal(JSON.parse(session.getItem('ririca:variantAutoSwitch')).length, 50);
	assert.equal(autoSwitchTried(session, 'v0|x'), false);
	assert.equal(autoSwitchTried(session, 'v59|x'), true);
	// 壊れた値・前の形（文字列 1 つ）は空とみなす
	session.setItem('ririca:variantAutoSwitch', '42|shrimpia');
	assert.equal(autoSwitchTried(session, '42|shrimpia'), false);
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
