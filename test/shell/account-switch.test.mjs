import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathAfterAccountSwitch } from '../../src/shell/account-switch.js';

const A = 'https://misskey.systems';
const B = 'https://misskey.gamelore.fun';
const sw = (currentPath, from, to, sameAccount) => pathAfterAccountSwitch({ currentPath, fromInstanceUrl: from, toInstanceUrl: to, sameAccount });

test('同じサーバーの別アカウント: アンテナ・リスト・チャットのルームはタイムラインへ戻す', () => {
	assert.equal(sw('/timeline/antenna/9jjrc1ngyn', A, A), '/');
	assert.equal(sw('/timeline/list/abc?x=1', A, A), '/');
	assert.equal(sw('/my/lists/abc', A, A), '/');
	assert.equal(sw('/my/antennas/abc', A, A), '/');
	assert.equal(sw('/chat/room/as8c8boccj', A, A), '/');
	assert.equal(sw('/my/drive/folder/xyz', A, A), '/');
});

test('同じサーバーの別アカウント: ノート・ユーザー・チャンネル・設定はそのまま', () => {
	assert.equal(sw('/notes/audadmgcmg', A, A), '/notes/audadmgcmg');
	assert.equal(sw('/@riin', A, A), '/@riin');
	assert.equal(sw('/channels/abc', A, A), '/channels/abc');
	assert.equal(sw('/settings/notifications', A, A), '/settings/notifications');
	assert.equal(sw('/my/lists', A, A), '/my/lists');
});

test('別のサーバーのアカウント: そのサーバーに無い画面はタイムラインへ戻す', () => {
	assert.equal(sw('/timeline/antenna/9jjrc1ngyn', A, B), '/');
	assert.equal(sw('/channels/abc', A, B), '/');
	assert.equal(sw('/notes/audadmgcmg', A, B), '/');
	assert.equal(sw('/@riin', A, B), '/');
	assert.equal(sw('/clips/abc', A, B), '/');
});

test('別のサーバーのアカウント: 設定やどこでも同じ画面は残す', () => {
	assert.equal(sw('/', A, B), '/');
	assert.equal(sw('/settings', A, B), '/settings');
	assert.equal(sw('/settings/emoji-palette', A, B), '/settings/emoji-palette');
	assert.equal(sw('/my/notifications', A, B), '/my/notifications');
	assert.equal(sw('/channels', A, B), '/channels');
	assert.equal(sw('/search?q=x', A, B), '/search?q=x');
});

test('同じアカウントを開き直すときと、接続先が分からないときの扱い', () => {
	assert.equal(sw('/timeline/antenna/x', A, A, true), '/timeline/antenna/x');
	// 切り替え前の接続先が分からない（visitor・初回）ときは別のサーバー扱いで、どこでも同じ画面だけ残す
	assert.equal(sw('/notes/x', null, A), '/');
	assert.equal(sw('/settings', null, A), '/settings');
	assert.equal(sw('', A, B), '');
});
