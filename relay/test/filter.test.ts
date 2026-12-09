import { describe, expect, it } from 'vitest';
import { categoryOf, sanitizeFilters, shouldDeliver } from '../src/filter';

const wrap = (type: string) => JSON.stringify({ type: 'notification', body: { type } });

describe('categoryOf', () => {
	it('フォロー系は follow に寄せる', () => {
		expect(categoryOf('follow')).toBe('follow');
		expect(categoryOf('receiveFollowRequest')).toBe('follow');
		expect(categoryOf('followRequestAccepted')).toBe('follow');
	});
	it('未知の種別は other', () => {
		expect(categoryOf('achievementEarned')).toBe('other');
		expect(categoryOf(undefined)).toBe('other');
	});
});

describe('shouldDeliver', () => {
	it('filters なし（既存購読）は全部通す', () => {
		expect(shouldDeliver(undefined, wrap('mention'))).toBe(true);
	});
	it('enabled: false は通知イベントでなくても止める', () => {
		expect(shouldDeliver({ enabled: false }, wrap('mention'))).toBe(false);
		expect(shouldDeliver({ enabled: false }, JSON.stringify({ type: 'readAllNotifications' }))).toBe(false);
	});
	it('types にある区分だけ通す', () => {
		const f = { types: ['mention', 'reaction'] as const };
		expect(shouldDeliver({ types: [...f.types] }, wrap('mention'))).toBe(true);
		expect(shouldDeliver({ types: [...f.types] }, wrap('reaction'))).toBe(true);
		expect(shouldDeliver({ types: [...f.types] }, wrap('renote'))).toBe(false);
		expect(shouldDeliver({ types: [...f.types] }, wrap('follow'))).toBe(false);
	});
	it('未知の種別は other として判定する', () => {
		expect(shouldDeliver({ types: ['other'] }, wrap('achievementEarned'))).toBe(true);
		expect(shouldDeliver({ types: ['mention'] }, wrap('achievementEarned'))).toBe(false);
	});
	it('readAllNotifications 等のサイレント制御イベントは filters の有無にかかわらず送らない', () => {
		expect(shouldDeliver(undefined, JSON.stringify({ type: 'readAllNotifications' }))).toBe(false);
		expect(shouldDeliver({}, JSON.stringify({ type: 'readAllNotifications' }))).toBe(false);
		expect(shouldDeliver({ types: [] }, JSON.stringify({ type: 'readAllNotifications' }))).toBe(false);
		expect(shouldDeliver(undefined, JSON.stringify({ type: 'readNotifications' }))).toBe(false);
		expect(shouldDeliver(undefined, JSON.stringify({ type: 'readAllMessagingMessages' }))).toBe(false);
	});
	it('サイレント制御以外の未知イベントは types に関わらず通す', () => {
		expect(shouldDeliver({ types: [] }, JSON.stringify({ type: 'customServerEvent' }))).toBe(true);
	});
	it('JSON でないペイロードは通す（既定文言での表示に任せる）', () => {
		expect(shouldDeliver({ types: ['mention'] }, 'not json')).toBe(true);
	});
	it('types: [] は通知を全部止める（enabled: false 相当の明示）', () => {
		expect(shouldDeliver({ types: [] }, wrap('mention'))).toBe(false);
	});
});

describe('shouldDeliver（チャット・アンテナ）', () => {
	const chat = JSON.stringify({ type: 'newChatMessage', body: { text: 'やあ' } });
	const antenna = JSON.stringify({ type: 'unreadAntennaNote', body: { antenna: { id: 'a1', name: 'x' }, note: {} } });
	it('保存済みの 7 区分の types にチャット・アンテナが無くても送る', () => {
		expect(shouldDeliver({ types: ['mention'] }, chat)).toBe(true);
		expect(shouldDeliver({ types: [] }, antenna)).toBe(true);
	});
	it('chat / antenna が false のときだけ止める', () => {
		expect(shouldDeliver({ chat: false }, chat)).toBe(false);
		expect(shouldDeliver({ chat: false }, antenna)).toBe(true);
		expect(shouldDeliver({ antenna: false }, antenna)).toBe(false);
		expect(shouldDeliver({ antenna: false, chat: true }, chat)).toBe(true);
	});
	it('chat / antenna は通常の通知の判定に影響しない', () => {
		expect(shouldDeliver({ chat: false, antenna: false }, wrap('mention'))).toBe(true);
		expect(shouldDeliver({ chat: false, types: ['reply'] }, wrap('mention'))).toBe(false);
	});
	it('enabled: false はチャット・アンテナも止める', () => {
		expect(shouldDeliver({ enabled: false, chat: true }, chat)).toBe(false);
		expect(shouldDeliver({ enabled: false }, antenna)).toBe(false);
	});
});

describe('sanitizeFilters', () => {
	it('chat / antenna の真偽値を受け付け、真偽値以外は null', () => {
		expect(sanitizeFilters({ types: ['mention'], chat: false, antenna: true }))
			.toEqual({ types: ['mention'], chat: false, antenna: true });
		expect(sanitizeFilters({ chat: 'no' })).toBeNull();
		expect(sanitizeFilters({ antenna: 1 })).toBeNull();
	});
	it('{} はフィルタ解除として有効', () => {
		expect(sanitizeFilters({})).toEqual({});
	});
	it('正しい形を受理して重複を除く', () => {
		expect(sanitizeFilters({ enabled: true, types: ['mention', 'mention', 'follow'] }))
			.toEqual({ enabled: true, types: ['mention', 'follow'] });
	});
	it('未知の区分・不正な型は null', () => {
		expect(sanitizeFilters({ types: ['unknown'] })).toBeNull();
		expect(sanitizeFilters({ enabled: 'yes' })).toBeNull();
		expect(sanitizeFilters({ types: 'mention' })).toBeNull();
		expect(sanitizeFilters(null)).toBeNull();
		expect(sanitizeFilters(['mention'])).toBeNull();
	});
});
