import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearEmojiL1Cache, parseReaction, resolveNotificationImage, twemojiUrl, type EmojiCache } from '../src/emoji';

const reactionPayload = (reaction: string) =>
	JSON.stringify({ type: 'notification', body: { type: 'reaction', reaction } });

function memoryCache(initial: Record<string, string> = {}): EmojiCache & { store: Map<string, string> } {
	const store = new Map(Object.entries(initial));
	return {
		store,
		get: async (key) => store.get(key) ?? null,
		put: async (key, value) => { store.set(key, value); },
	};
}

afterEach(() => {
	clearEmojiL1Cache();
	vi.unstubAllGlobals();
});

describe('parseReaction', () => {
	it('Unicode 絵文字', () => {
		expect(parseReaction('🎉')).toEqual({ kind: 'unicode', emoji: '🎉' });
	});
	it('ローカルのカスタム絵文字（@. と host なし）', () => {
		expect(parseReaction(':igyo@.:')).toEqual({ kind: 'custom', name: 'igyo', host: null });
		expect(parseReaction(':igyo:')).toEqual({ kind: 'custom', name: 'igyo', host: null });
	});
	it('リモートのカスタム絵文字', () => {
		expect(parseReaction(':blobcat@misskey.example.com:')).toEqual({ kind: 'custom', name: 'blobcat', host: 'misskey.example.com' });
	});
	it('文字列でない・空は null', () => {
		expect(parseReaction(undefined)).toBeNull();
		expect(parseReaction('')).toBeNull();
	});
});

describe('twemojiUrl', () => {
	it('単一コードポイント', () => {
		expect(twemojiUrl('🎉')).toMatch(/\/72x72\/1f389\.png$/);
	});
	it('VS16（fe0f）は落とす', () => {
		expect(twemojiUrl('❤️')).toMatch(/\/72x72\/2764\.png$/);
	});
	it('ZWJ 連結は fe0f を残す', () => {
		// 👩‍❤️‍👨 = 1f469-200d-2764-fe0f-200d-1f468
		expect(twemojiUrl('👩‍❤️‍👨')).toMatch(/\/72x72\/1f469-200d-2764-fe0f-200d-1f468\.png$/);
	});
});

describe('resolveNotificationImage', () => {
	it('メンション等は相手のアバターを使う', async () => {
		const cache = memoryCache();
		const payload = JSON.stringify({ type: 'notification', body: { type: 'mention', user: { avatarUrl: 'https://example.com/avatar.webp' } } });
		expect(await resolveNotificationImage(payload, 'https://example.com', cache)).toBe('https://example.com/avatar.webp');
	});
	it('アバターが無い・不正な通知は null', async () => {
		const cache = memoryCache();
		const payload = JSON.stringify({ type: 'notification', body: { type: 'mention' } });
		expect(await resolveNotificationImage(payload, 'https://example.com', cache)).toBeNull();
		const bad = JSON.stringify({ type: 'notification', body: { type: 'follow', user: { avatarUrl: 'javascript:alert(1)' } } });
		expect(await resolveNotificationImage(bad, 'https://example.com', cache)).toBeNull();
	});
	it('Unicode は fetch せず twemoji URL を返す', async () => {
		const cache = memoryCache();
		const url = await resolveNotificationImage(reactionPayload('👍'), 'https://example.com', cache);
		expect(url).toMatch(/1f44d\.png$/);
	});
	it('カスタム絵文字は /api/emoji で解決して KV にキャッシュする', async () => {
		const fetchMock = vi.fn(async () => new Response(JSON.stringify({ url: 'https://example.com/files/igyo.png' })));
		vi.stubGlobal('fetch', fetchMock);
		const cache = memoryCache();
		const url = await resolveNotificationImage(reactionPayload(':igyo@.:'), 'https://example.com', cache);
		expect(url).toBe('https://example.com/files/igyo.png');
		expect(fetchMock).toHaveBeenCalledWith('https://example.com/api/emoji?name=igyo', expect.anything());
		expect(cache.store.get('emoji:https://example.com:igyo')).toBe('https://example.com/files/igyo.png');
	});
	it('キャッシュ命中時は fetch しない', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		const cache = memoryCache({ 'emoji:https://example.com:igyo': 'https://example.com/files/cached.png' });
		const url = await resolveNotificationImage(reactionPayload(':igyo:'), 'https://example.com', cache);
		expect(url).toBe('https://example.com/files/cached.png');
		expect(fetchMock).not.toHaveBeenCalled();
	});
	it('解決失敗（404）は負キャッシュして null、一時障害（502 等）は負キャッシュしない', async () => {
		const fetchMock = vi.fn(async () => new Response('not found', { status: 404 }));
		vi.stubGlobal('fetch', fetchMock);
		const cache = memoryCache();
		expect(await resolveNotificationImage(reactionPayload(':gone:'), 'https://example.com', cache)).toBeNull();
		expect(cache.store.get('emoji:https://example.com:gone')).toBe('-');
		// 2回目はキャッシュで即 null
		expect(await resolveNotificationImage(reactionPayload(':gone:'), 'https://example.com', cache)).toBeNull();
		expect(fetchMock).toHaveBeenCalledTimes(1);

		const failMock = vi.fn(async () => new Response('bad gateway', { status: 502 }));
		vi.stubGlobal('fetch', failMock);
		expect(await resolveNotificationImage(reactionPayload(':flaky:'), 'https://example.com', cache)).toBeNull();
		expect(cache.store.has('emoji:https://example.com:flaky')).toBe(false);
	});
	it('添付画像があればアバターより優先する（サムネイル優先・閲覧注意と画像以外は飛ばす）', async () => {
		const payload = (files: unknown[]) => JSON.stringify({ type: 'notification', body: {
			type: 'reply',
			user: { avatarUrl: 'https://example.com/avatar.webp' },
			note: { files },
		} });
		const cache = memoryCache();
		expect(await resolveNotificationImage(payload([
			{ type: 'video/mp4', url: 'https://example.com/v.mp4', thumbnailUrl: 'https://example.com/v.webp' },
			{ type: 'image/png', isSensitive: true, url: 'https://example.com/nsfw.png' },
			{ type: 'image/jpeg', url: 'https://example.com/a.jpg', thumbnailUrl: 'https://example.com/a-thumb.webp' },
		]), 'https://example.com', cache)).toBe('https://example.com/a-thumb.webp');
		// 閲覧注意しか無ければアバターに戻る
		expect(await resolveNotificationImage(payload([
			{ type: 'image/png', isSensitive: true, url: 'https://example.com/nsfw.png' },
		]), 'https://example.com', cache)).toBe('https://example.com/avatar.webp');
		// サムネイルが無ければ本体
		expect(await resolveNotificationImage(payload([
			{ type: 'image/gif', url: 'https://example.com/b.gif', thumbnailUrl: null },
		]), 'https://example.com', cache)).toBe('https://example.com/b.gif');
	});
	it('リモート絵文字は API を引かずインスタンスの /emoji/ 画像ルートを返す', async () => {
		const fetchMock = vi.fn(async () => new Response('should not be called', { status: 500 }));
		vi.stubGlobal('fetch', fetchMock);
		const url = await resolveNotificationImage(reactionPayload(':bunny_hdhyperbounce@misskey.io:'), 'https://misskey.systems', memoryCache());
		expect(url).toBe('https://misskey.systems/emoji/bunny_hdhyperbounce@misskey.io.webp');
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe('resolveNotificationImage（チャット・アンテナ）', () => {
	const chat = (extra: Record<string, unknown>) => JSON.stringify({ type: 'newChatMessage', body: {
		text: 'やあ', fromUserId: 'u1', fromUser: { id: 'u1', username: 'bob', avatarUrl: 'https://example.com/bob.webp' }, ...extra,
	} });
	it('チャットは添付の画像（サムネイル優先）', async () => {
		const p = chat({ file: { type: 'image/png', url: 'https://example.com/a.png', thumbnailUrl: 'https://example.com/a-thumb.webp' } });
		expect(await resolveNotificationImage(p, 'https://example.com', memoryCache())).toBe('https://example.com/a-thumb.webp');
	});
	it('チャットで画像が無い・閲覧注意・画像以外なら送り主のアバター', async () => {
		expect(await resolveNotificationImage(chat({ file: null }), 'https://example.com', memoryCache())).toBe('https://example.com/bob.webp');
		expect(await resolveNotificationImage(chat({ file: { type: 'image/png', isSensitive: true, url: 'https://example.com/nsfw.png' } }), 'https://example.com', memoryCache())).toBe('https://example.com/bob.webp');
		expect(await resolveNotificationImage(chat({ file: { type: 'application/pdf', url: 'https://example.com/a.pdf' } }), 'https://example.com', memoryCache())).toBe('https://example.com/bob.webp');
	});
	it('アンテナはノートの添付画像、無ければ投稿者のアバター', async () => {
		const antenna = (files: unknown[]) => JSON.stringify({ type: 'unreadAntennaNote', body: {
			antenna: { id: 'a1', name: 'ねこ' },
			note: { id: 'n1', text: 'ねこ', files, user: { id: 'u2', username: 'cat', avatarUrl: 'https://example.com/cat.webp' } },
		} });
		expect(await resolveNotificationImage(antenna([{ type: 'image/jpeg', url: 'https://example.com/c.jpg' }]), 'https://example.com', memoryCache())).toBe('https://example.com/c.jpg');
		expect(await resolveNotificationImage(antenna([]), 'https://example.com', memoryCache())).toBe('https://example.com/cat.webp');
	});
	it('readAllNotifications など画像の無い種類は null', async () => {
		expect(await resolveNotificationImage(JSON.stringify({ type: 'readAllNotifications' }), 'https://example.com', memoryCache())).toBeNull();
	});
	it('不正な instanceUrl でも例外にせず null を返す', async () => {
		expect(await resolveNotificationImage(reactionPayload(':igyo:'), 'not-a-url', memoryCache())).toBeNull();
	});
	it('平文 http の画像 URL は採用しない', async () => {
		const payload = JSON.stringify({ type: 'notification', body: { type: 'mention', user: { avatarUrl: 'http://example.com/avatar.webp' } } });
		expect(await resolveNotificationImage(payload, 'https://example.com', memoryCache())).toBeNull();
	});
});
