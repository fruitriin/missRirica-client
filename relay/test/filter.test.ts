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
	it('通知以外のイベントは types に関わらず通す', () => {
		expect(shouldDeliver({ types: [] }, JSON.stringify({ type: 'readAllNotifications' }))).toBe(true);
	});
	it('JSON でないペイロードは通す（既定文言での表示に任せる）', () => {
		expect(shouldDeliver({ types: ['mention'] }, 'not json')).toBe(true);
	});
	it('types: [] は通知を全部止める（enabled: false 相当の明示）', () => {
		expect(shouldDeliver({ types: [] }, wrap('mention'))).toBe(false);
	});
});

describe('sanitizeFilters', () => {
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
