import { describe, expect, it } from 'vitest';
import { extractReceiverId, resolveOpenPath } from '../src/open';
import { buildDataPayload, buildRoutingData } from '../src/fcm';

const notification = (body: unknown) => JSON.stringify({ type: 'notification', body, userId: 'aaaa1111', dateTime: 0 });

describe('resolveOpenPath（PWA の notificationclick と同じ開く先）', () => {
	it('ノート系はノートを開く', () => {
		for (const type of ['mention', 'reply', 'renote', 'quote', 'note', 'pollEnded']) {
			expect(resolveOpenPath(notification({ type, user: { username: 'u' }, note: { id: 'n123' } }))).toBe('/notes/n123');
		}
	});
	it('リアクションはリアクションされたノート', () => {
		expect(resolveOpenPath(notification({ type: 'reaction', reaction: '👍', user: { username: 'u' }, note: { id: 'n9' } }))).toBe('/notes/n9');
	});
	it('フォローはローカルユーザーなら /@username', () => {
		expect(resolveOpenPath(notification({ type: 'follow', user: { username: 'user01', host: null } }))).toBe('/@user01');
	});
	it('リモートユーザーは /@username@host', () => {
		expect(resolveOpenPath(notification({ type: 'followRequestAccepted', user: { username: 'riin', host: 'misskey.systems' } }))).toBe('/@riin@misskey.systems');
	});
	it('フォローリクエストはリクエスト一覧', () => {
		expect(resolveOpenPath(notification({ type: 'receiveFollowRequest', user: { username: 'u' } }))).toBe('/my/follow-requests');
	});
	it('ノートもユーザーも持たない通知は通知一覧', () => {
		expect(resolveOpenPath(notification({ type: 'achievementEarned', achievement: 'notes1' }))).toBe('/my/notifications');
		expect(resolveOpenPath(notification({ type: 'login' }))).toBe('/my/notifications');
	});
	it('アンテナとチャット', () => {
		expect(resolveOpenPath(JSON.stringify({ type: 'unreadAntennaNote', body: { antenna: { id: 'ant1', name: 'a' }, note: { id: 'n' } } }))).toBe('/timeline/antenna/ant1');
		expect(resolveOpenPath(JSON.stringify({ type: 'newChatMessage', body: { toRoomId: 'room1', fromUserId: 'x' } }))).toBe('/chat/room/room1');
		expect(resolveOpenPath(JSON.stringify({ type: 'newChatMessage', body: { toRoomId: null, fromUserId: 'usr1' } }))).toBe('/chat/user/usr1');
	});
	it('パスを壊す値は使わず通知一覧に倒す', () => {
		expect(resolveOpenPath(notification({ type: 'mention', note: { id: '../settings' } }))).toBe('/my/notifications');
		expect(resolveOpenPath(notification({ type: 'follow', user: { username: 'a/b' } }))).toBe('/my/notifications');
		expect(resolveOpenPath(notification({ type: 'follow', user: { username: 'a', host: 'evil.example/x' } }))).toBe('/my/notifications');
	});
	it('通知を出さない種類と壊れたペイロードは null', () => {
		expect(resolveOpenPath(JSON.stringify({ type: 'readAllNotifications' }))).toBeNull();
		expect(resolveOpenPath('not json')).toBeNull();
	});
});

describe('buildRoutingData', () => {
	const routing = { subscriptionId: 'sub-1', instanceUrl: 'https://misskey.example' };
	it('購読 id・台帳 id の形のアカウント・開く先を載せる', () => {
		expect(buildRoutingData(notification({ type: 'mention', note: { id: 'n1' } }), routing)).toEqual({
			ririca_sub: 'sub-1',
			ririca_account: 'https://misskey.example#aaaa1111',
			ririca_open: '/notes/n1',
		});
	});
	it('routing が無ければ開く先だけ', () => {
		expect(buildRoutingData(notification({ type: 'follow', user: { username: 'u' } }))).toEqual({ ririca_open: '/@u' });
	});
	it('受け取ったユーザーの id が無ければ ririca_account は付けない', () => {
		const data = buildRoutingData(JSON.stringify({ type: 'notification', body: { type: 'login' } }), routing);
		expect(data.ririca_account).toBeUndefined();
		expect(data.ririca_sub).toBe('sub-1');
	});
	it('extractReceiverId は id として安全な値だけ返す', () => {
		expect(extractReceiverId(JSON.stringify({ userId: 'abc' }))).toBe('abc');
		expect(extractReceiverId(JSON.stringify({ userId: 'a#b' }))).toBeNull();
	});
});

describe('buildDataPayload', () => {
	it('小さいペイロードはそのまま', () => {
		const p = notification({ type: 'mention', note: { id: 'n1', text: 'hi' } });
		expect(buildDataPayload(p)).toBe(p);
	});
	it('エスケープ後に予算を超えるものは要約（種別と受け取ったユーザー）に落とす', () => {
		// 引用符だらけの本文はエスケープで倍近くになる
		const p = notification({ type: 'mention', note: { id: 'n1', text: '"'.repeat(900) } });
		expect(new TextEncoder().encode(p).length).toBeLessThan(2500);
		expect(JSON.parse(buildDataPayload(p))).toEqual({ truncated: '1', type: 'mention', userId: 'aaaa1111' });
	});
});
