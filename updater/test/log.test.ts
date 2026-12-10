import { describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { logLine, logPath } from '../src/log';
import { fakeEnv } from './fakes';

describe('ログの行（Workers Logs。2.0.4）', () => {
	it('許可した項目だけを key=value で出す', () => {
		const fields = { platform: 'ios', native: '2.0.4', build: '30', authorization: 'Bearer secret', token: 'x' } as Record<string, string>;
		expect(logLine('check', fields)).toBe('check platform=ios native=2.0.4 build=30');
	});
	it('空白と = は _ にし、長い値は切る・配列はカンマでつなぐ', () => {
		expect(logLine('e', { error: 'Error: a = b' })).toBe('e error=Error:_a_b');
		expect(logLine('e', { variants: ['io', 'mistems'] })).toBe('e variants=io,mistems');
		expect(logLine('e', { error: 'x'.repeat(200) }).length).toBeLessThan(140);
		expect(logLine('e', { version: null, reason: '' })).toBe('e');
	});
	it('パスは値の入る部分を伏せる', () => {
		expect(logPath('/files/abc')).toBe('/files/:sha');
		expect(logPath('/admin/files/prod/abc')).toBe('/admin/files/:key/:sha');
		expect(logPath('/admin/releases/2.0.4%2Bota.1/promote')).toBe('/admin/releases/:version/promote');
		expect(logPath('/admin/config')).toBe('/admin/config');
		expect(logPath('/check')).toBe('/check');
		expect(logPath('/whatever/secret')).toBe('/:other');
	});
	it('管理 API のトークンはログに出ない（認証に失敗したときも成功したときも）', async () => {
		const { env, adminToken: token } = fakeEnv();
		const lines: string[] = [];
		const spies = (['log', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(' ')); }));
		try {
			for (const auth of [`Bearer ${token}`, 'Bearer wrong-token-0123456789abcdefghijklmnopq']) {
				await worker.fetch(new Request('http://updater.test/admin/config', { headers: { Authorization: auth } }), env as never);
			}
			await worker.fetch(new Request('http://updater.test/check?platform=ios&native=2.0.4&build=30'), env as never);
		} finally {
			for (const s of spies) s.mockRestore();
		}
		expect(lines.length).toBeGreaterThanOrEqual(3);
		expect(lines.some((l) => l.includes('admin method=GET path=/admin/config status=200'))).toBe(true);
		expect(lines.some((l) => l.includes('status=401'))).toBe(true);
		expect(lines.some((l) => l.startsWith('check platform=ios native=2.0.4 build=30 channel=production result=none reason=none'))).toBe(true);
		for (const l of lines) {
			expect(l).not.toContain(token);
			expect(l).not.toContain('wrong-token');
		}
	});
});
