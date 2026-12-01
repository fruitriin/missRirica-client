import { describe, expect, it } from 'vitest';
import { buildNotification } from '../src/fcm';

const wrap = (body: unknown) => JSON.stringify({ type: 'notification', body });

describe('buildNotification', () => {
	it('メンションは差出人と本文', () => {
		const n = buildNotification(wrap({ type: 'mention', user: { name: '山口 なつき', username: 'user01' }, note: { text: '@admin こんにちは' } }));
		expect(n.title).toBe('山口 なつきさんからのメンション');
		expect(n.body).toBe('@admin こんにちは');
	});
	it('リアクションは絵文字つき', () => {
		const n = buildNotification(wrap({ type: 'reaction', user: { username: 'user01' }, reaction: '🎉', note: { text: 'メモ' } }));
		expect(n.title).toBe('@user01さんからのリアクション 🎉');
	});
	it('未知の種別はフォールバック', () => {
		const n = buildNotification(wrap({ type: 'somethingNew' }));
		expect(n.body).toContain('somethingNew');
	});
	it('JSON でないペイロードは既定文言', () => {
		const n = buildNotification('not json');
		expect(n.title).toBe('MissRirica');
	});
	it('CW 付きノートは本文でなく CW を使う', () => {
		const n = buildNotification(wrap({ type: 'mention', user: { username: 'u' }, note: { cw: 'ネタバレ注意', text: '秘密の本文' } }));
		expect(n.body).toBe('ネタバレ注意');
		expect(n.body).not.toContain('秘密');
	});
	it('長文は 120 文字で切る', () => {
		const n = buildNotification(wrap({ type: 'mention', user: { username: 'u' }, note: { text: 'あ'.repeat(300) } }));
		expect(n.body.length).toBe(120);
	});
});
