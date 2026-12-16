// 共有を投稿ダイアログで開いてよいかの判定（src/shell/share-dialog.js）を確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftWouldReplaceShare, shareHandoff } from '../../src/shell/share-dialog.js';

const storageOf = (value) => ({ getItem: (key) => (key === 'drafts' ? value : null) });

test('そのアカウントの書きかけ（note:<id>）があれば上書きされる（iOS で共有の画像が消えた件）', () => {
	const drafts = JSON.stringify({ 'note:u1': { updatedAt: '2026-12-16T00:00:00.000Z', data: { text: '書きかけ', files: [] } } });
	assert.equal(draftWouldReplaceShare(storageOf(drafts), 'u1'), true);
});

test('中身が空の書きかけでも上書きされる（本家は空の files で添付を置き換える）', () => {
	const drafts = JSON.stringify({ 'note:u1': { data: { text: '', files: [] } } });
	assert.equal(draftWouldReplaceShare(storageOf(drafts), 'u1'), true);
});

test('ほかのアカウント・返信・チャンネルの書きかけだけなら上書きされない', () => {
	const drafts = JSON.stringify({ 'note:u2': {}, 'reply:n1': {}, 'channel:c1note:u1': {} });
	assert.equal(draftWouldReplaceShare(storageOf(drafts), 'u1'), false);
});

test('drafts が無い・壊れている・ユーザー id が無いときは上書きされない', () => {
	assert.equal(draftWouldReplaceShare(storageOf(null), 'u1'), false);
	assert.equal(draftWouldReplaceShare(storageOf('{not json'), 'u1'), false);
	assert.equal(draftWouldReplaceShare(storageOf('null'), 'u1'), false);
	assert.equal(draftWouldReplaceShare(storageOf(JSON.stringify({ 'note:u1': {} })), null), false);
});

test('プロトタイプのキー名では誤判定しない', () => {
	assert.equal(draftWouldReplaceShare(storageOf('{}'), 'constructor'), false);
});

test('getItem が投げても判定で落ちない（共有は受け取り済みのため）', () => {
	const storage = { getItem: () => { throw new Error('SecurityError'); } };
	assert.equal(draftWouldReplaceShare(storage, 'u1'), false);
});

test('shareHandoff: 書きかけがあれば /share へ、無ければそのまま渡す。空・null は素通し', () => {
	const withDraft = storageOf(JSON.stringify({ 'note:u1': {} }));
	assert.deepEqual(shareHandoff(withDraft, 'u1', 'text=a&fileIds=f1'), { redirect: '/share?text=a&fileIds=f1' });
	assert.deepEqual(shareHandoff(storageOf(null), 'u1', 'fileIds=f1'), { give: 'fileIds=f1' });
	assert.deepEqual(shareHandoff(withDraft, 'u1', null), { give: null });
	assert.deepEqual(shareHandoff(withDraft, 'u1', ''), { give: '' });
});
