import { describe, expect, it } from 'vitest';
import { buildApnsConfig } from '../src/fcm';

describe('buildApnsConfig', () => {
	it('画像も送り主も無い通知でも既定の通知音を鳴らす', () => {
		expect(buildApnsConfig(null, null)).toEqual({
			headers: { 'apns-priority': '10' },
			payload: { aps: { sound: 'default' } },
		});
	});

	it('画像があれば NSE を通し、FCM の画像も付ける', () => {
		const c = buildApnsConfig('https://example.com/a.png', null) as { payload: { aps: Record<string, unknown> }; fcm_options: unknown };
		expect(c.payload.aps).toEqual({ sound: 'default', 'mutable-content': 1 });
		expect(c.fcm_options).toEqual({ image: 'https://example.com/a.png' });
	});

	it('送り主だけでも NSE を通す', () => {
		const c = buildApnsConfig(null, { id: 'u1', name: 'ririca' }) as { payload: { aps: Record<string, unknown> } };
		expect(c.payload.aps).toEqual({ sound: 'default', 'mutable-content': 1 });
	});
});

describe('buildApnsConfig（まとめ先）', () => {
	it('threadId があれば thread-id を付ける', () => {
		const c = buildApnsConfig(null, null, 'chat:user:u1') as { payload: { aps: Record<string, unknown> } };
		expect(c.payload.aps).toEqual({ sound: 'default', 'thread-id': 'chat:user:u1' });
	});
});
