import { describe, expect, it } from 'vitest';
import { buildNotification, extractSender, notificationGroupKey } from '../src/fcm';

const wrap = (body: unknown) => JSON.stringify({ type: 'notification', body });

describe('buildNotification', () => {
	it('メンションは差出人と本文', () => {
		const n = buildNotification(wrap({ type: 'mention', user: { name: '山口 なつき', username: 'user01' }, note: { text: '@admin こんにちは' } }));
		expect(n.title).toBe('山口 なつきからのメンション');
		expect(n.body).toBe('@admin こんにちは');
	});
	it('リアクションは絵文字つき', () => {
		const n = buildNotification(wrap({ type: 'reaction', user: { username: 'user01' }, reaction: '🎉', note: { text: 'メモ' } }));
		expect(n.title).toBe('@user01からのリアクション 🎉');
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

describe('buildNotification + style（Plan 0011 項目6 の玉突き対応表）', () => {
	const mention = wrap({ type: 'mention', user: { name: 'リン:cat_can::neko@host:', username: 'riin' }, note: { text: 'こんにちは' } });

	it('title=user + detail=name は本文を出さない', () => {
		const n = buildNotification(mention, { title: 'user', detail: 'name', stripName: false });
		expect(n.title).toBe('リン:cat_can::neko@host:からのメンション');
		expect(n.body).toBe('');
	});
	it('title=server + detail=full は whoPhrase が本文へ移る', () => {
		const n = buildNotification(mention, { title: 'server', detail: 'full', stripName: false, serverName: 'MISTEMS' });
		expect(n.title).toBe('MISTEMS');
		expect(n.body).toBe('リン:cat_can::neko@host:からのメンション: こんにちは');
	});
	it('title=server + detail=name は whoPhrase のみ', () => {
		const n = buildNotification(mention, { title: 'server', detail: 'name', stripName: false, serverName: 'MISTEMS' });
		expect(n.body).toBe('リン:cat_can::neko@host:からのメンション');
	});
	it('title=server + detail=none は定型文', () => {
		const n = buildNotification(mention, { title: 'server', detail: 'none', stripName: false, serverName: 'MISTEMS' });
		expect(n.title).toBe('MISTEMS');
		expect(n.body).toBe('新しい通知');
	});
	it('title=app + detail=none は完全に伏せる', () => {
		const n = buildNotification(mention, { title: 'app', detail: 'none', stripName: false });
		expect(n.title).toBe('MissRirica');
		expect(n.body).toBe('新しい通知があります');
	});
	it('stripName は名前のカスタム絵文字コードを除去する', () => {
		const n = buildNotification(mention, { title: 'user', detail: 'full', stripName: true });
		expect(n.title).toBe('リンからのメンション');
	});
	it('stripName で名前が空になったら @username へ退避', () => {
		const p = wrap({ type: 'mention', user: { name: ':only_emoji:', username: 'riin' }, note: { text: 'hi' } });
		const n = buildNotification(p, { title: 'user', detail: 'full', stripName: true });
		expect(n.title).toBe('@riinからのメンション');
	});
	it('stripName はカスタム絵文字リアクションの :code: も伏せる（Unicode は残す）', () => {
		const custom = wrap({ type: 'reaction', user: { username: 'u' }, reaction: ':ablobcat@host:' });
		const uni = wrap({ type: 'reaction', user: { username: 'u' }, reaction: '🎉' });
		expect(buildNotification(custom, { title: 'user', detail: 'full', stripName: true }).title).toBe('@uからのリアクション');
		expect(buildNotification(uni, { title: 'user', detail: 'full', stripName: true }).title).toBe('@uからのリアクション 🎉');
	});
	it('server タイトルで serverName 未指定なら MissRirica', () => {
		const n = buildNotification(mention, { title: 'server', detail: 'none', stripName: false });
		expect(n.title).toBe('MissRirica');
	});
	it('follow 系は detail=full でも本文に定型以外を足さない', () => {
		const p = wrap({ type: 'follow', user: { name: 'A', username: 'a' } });
		const n = buildNotification(p, { title: 'server', detail: 'full', stripName: false, serverName: 'S' });
		expect(n.body).toBe('Aにフォローされました');
	});
});

describe('buildNotification + style（自分の名前・略称・添付ファイル）', () => {
	const mention = wrap({ type: 'mention', user: { name: '山口 なつき', username: 'user01' }, note: { text: 'こんにちは' } });
	const base = { detail: 'full' as const, stripName: false, serverName: 'みすてむず　いず　みすきーしすてむず', serverShortName: 'みすてむず', accountName: 'リン' };

	it('title=self は自分の名前とサーバー名を併記し、whoPhrase は本文へ', () => {
		const n = buildNotification(mention, { ...base, title: 'self' });
		expect(n.title).toBe('リン [みすてむず　いず　みすきーしすてむず]');
		expect(n.body).toBe('山口 なつきからのメンション: こんにちは');
	});
	it('title=serverSelf はサーバー名が先', () => {
		const n = buildNotification(mention, { ...base, title: 'serverSelf', preferShortName: true });
		expect(n.title).toBe('[みすてむず] リン');
		expect(n.body).toBe('山口 なつきからのメンション: こんにちは');
	});
	it('preferShortName で略称を使う（server / self とも）', () => {
		expect(buildNotification(mention, { ...base, title: 'server', preferShortName: true }).title).toBe('みすてむず');
		expect(buildNotification(mention, { ...base, title: 'self', preferShortName: true }).title).toBe('リン [みすてむず]');
	});
	it('略称が無ければ preferShortName でもサーバー名', () => {
		const n = buildNotification(mention, { ...base, serverShortName: undefined, title: 'server', preferShortName: true });
		expect(n.title).toBe('みすてむず　いず　みすきーしすてむず');
	});
	it('title=self で自分の名前が無ければサーバー名だけ', () => {
		const n = buildNotification(mention, { ...base, accountName: undefined, title: 'self', preferShortName: true });
		expect(n.title).toBe('[みすてむず]');
	});
	it('title=self + detail=none は定型文', () => {
		expect(buildNotification(mention, { ...base, title: 'self', detail: 'none' }).body).toBe('新しい通知');
	});
	it('添付ファイルは本文の後ろに📎件数', () => {
		const p = wrap({ type: 'mention', user: { username: 'u' }, note: { text: '写真です', files: [{}, {}] } });
		expect(buildNotification(p).body).toBe('写真です 📎2');
	});
	it('本文が無く添付だけなら「📎 ファイル n 件」', () => {
		const p = wrap({ type: 'mention', user: { username: 'u' }, note: { text: null, files: [{}] } });
		expect(buildNotification(p).body).toBe('📎 ファイル 1 件');
	});
	it('Misskey の要約が付けた「 (📎n)」は外して二重にしない', () => {
		const p = wrap({ type: 'mention', user: { username: 'u' }, note: { text: 'てすと (📎1)', files: [{}] } });
		expect(buildNotification(p).body).toBe('てすと 📎1');
		const onlyFile = wrap({ type: 'mention', user: { username: 'u' }, note: { text: ' (📎2)', files: [{}, {}] } });
		expect(buildNotification(onlyFile).body).toBe('📎 ファイル 2 件');
	});
	it('長文でも📎は切り詰めで消えない', () => {
		const p = wrap({ type: 'mention', user: { username: 'u' }, note: { text: 'あ'.repeat(300), files: [{}] } });
		expect(buildNotification(p).body.endsWith(' 📎1')).toBe(true);
	});
});

describe('extractSender（NSE の通信通知用）', () => {
	it('名前・ID・https のアバターを取り出す', () => {
		const p = wrap({ type: 'mention', user: { id: 'u1', name: 'リン', username: 'riin', avatarUrl: 'https://x/a.webp' } });
		expect(extractSender(p)).toEqual({ id: 'u1', name: 'リン', avatarUrl: 'https://x/a.webp' });
	});
	it('表示名が無ければ @username、http のアバターは捨てる', () => {
		const p = wrap({ type: 'follow', user: { id: 'u2', name: null, username: 'bob', avatarUrl: 'http://x/a.png' } });
		expect(extractSender(p)).toEqual({ id: 'u2', name: '@bob' });
	});
	it('送り主の無い通知は null', () => {
		expect(extractSender(wrap({ type: 'achievementEarned' }))).toBeNull();
		expect(extractSender('not json')).toBeNull();
	});
});

describe('buildNotification（チャット）', () => {
	const fromUser = { id: 'u1', name: 'リン:cat_can:', username: 'riin', avatarUrl: 'https://x/a.webp' };
	const direct = (extra: Record<string, unknown> = {}) => JSON.stringify({ type: 'newChatMessage', body: {
		id: 'm1', text: 'こんばんは', fromUserId: 'u1', fromUser, toUserId: 'me', toRoomId: null, file: null, ...extra,
	} });
	const room = (extra: Record<string, unknown> = {}) => direct({ toUserId: null, toRoomId: 'r1', toRoom: { id: 'r1', name: 'ねこ部屋' }, ...extra });

	it('1 対 1: title=user は相手からのチャットと本文', () => {
		expect(buildNotification(direct())).toEqual({ title: 'リン:cat_can:からのチャット', body: 'こんばんは' });
	});
	it('ルーム: ルーム名を添える', () => {
		expect(buildNotification(room())).toEqual({ title: 'リン:cat_can:からのチャット（ねこ部屋）', body: 'こんばんは' });
	});
	it('ルーム名が無ければ「ルーム」', () => {
		expect(buildNotification(room({ toRoom: undefined })).title).toBe('リン:cat_can:からのチャット（ルーム）');
	});
	it('ファイルだけなら「📎 ファイル 1 件」、本文とファイルなら📎1', () => {
		expect(buildNotification(direct({ text: null, fileId: 'f1', file: { type: 'image/png' } })).body).toBe('📎 ファイル 1 件');
		expect(buildNotification(direct({ fileId: 'f1', file: { type: 'image/png' } })).body).toBe('こんばんは 📎1');
	});
	it('stripName は送り主の名前のカスタム絵文字を外す', () => {
		expect(buildNotification(direct(), { title: 'user', detail: 'full', stripName: true }).title).toBe('リンからのチャット');
		const onlyEmoji = direct({ fromUser: { ...fromUser, name: ':blank:' } });
		expect(buildNotification(onlyEmoji, { title: 'user', detail: 'full', stripName: true }).title).toBe('@riinからのチャット');
	});
	it('表示名が無ければ @username', () => {
		expect(buildNotification(direct({ fromUser: { id: 'u1', name: null, username: 'riin' } })).title).toBe('@riinからのチャット');
	});
	it('title=user + detail=name は本文を出さない', () => {
		expect(buildNotification(direct(), { title: 'user', detail: 'name', stripName: false })).toEqual({ title: 'リン:cat_can:からのチャット', body: '' });
	});
	it('title=server は送り主と本文が本文側へ移る', () => {
		const s = { title: 'server' as const, stripName: true, serverName: 'MISTEMS' };
		expect(buildNotification(room(), { ...s, detail: 'full' })).toEqual({ title: 'MISTEMS', body: 'リンからのチャット（ねこ部屋）: こんばんは' });
		expect(buildNotification(room(), { ...s, detail: 'name' })).toEqual({ title: 'MISTEMS', body: 'リンからのチャット（ねこ部屋）' });
		expect(buildNotification(room(), { ...s, detail: 'none' })).toEqual({ title: 'MISTEMS', body: '新しい通知' });
	});
	it('title=app + detail=none は完全に伏せる', () => {
		expect(buildNotification(direct(), { title: 'app', detail: 'none', stripName: false })).toEqual({ title: 'MissRirica', body: '新しい通知があります' });
	});
	it('本文は 120 字で切る（Misskey の「(📎n)」の扱いはしない）', () => {
		expect(buildNotification(direct({ text: 'あ'.repeat(300) })).body.length).toBe(120);
		expect(buildNotification(direct({ text: '見て (📎1)' })).body).toBe('見て (📎1)');
	});
});

describe('buildNotification（アンテナ）', () => {
	const antenna = (note: Record<string, unknown> = {}, name: unknown = 'ねこ') => JSON.stringify({ type: 'unreadAntennaNote', body: {
		antenna: { id: 'a1', name },
		note: { id: 'n1', text: 'ねこかわいい', user: { id: 'u2', name: 'ミケ', username: 'mike' }, ...note },
	} });
	it('title=user は投稿者のノート（アンテナ名）と本文', () => {
		expect(buildNotification(antenna())).toEqual({ title: 'ミケのノート（アンテナ ねこ）', body: 'ねこかわいい' });
	});
	it('title=self + detail=full', () => {
		const n = buildNotification(antenna(), { title: 'self', detail: 'full', stripName: false, accountName: 'リン', serverName: 'MISTEMS' });
		expect(n).toEqual({ title: 'リン [MISTEMS]', body: 'ミケのノート（アンテナ ねこ）: ねこかわいい' });
	});
	it('添付ファイルの (📎n) は付け直す', () => {
		expect(buildNotification(antenna({ text: 'しゃしん (📎2)', files: [{}, {}] })).body).toBe('しゃしん 📎2');
	});
	it('アンテナ名が無ければ「アンテナ」だけ', () => {
		expect(buildNotification(antenna({}, null)).title).toBe('ミケのノート（アンテナ）');
	});
});

describe('extractSender（チャット・アンテナ）', () => {
	it('チャットは fromUser', () => {
		const p = JSON.stringify({ type: 'newChatMessage', body: { fromUser: { id: 'u1', name: 'リン', username: 'riin', avatarUrl: 'https://x/a.webp' }, toUser: { id: 'me', name: '自分' } } });
		expect(extractSender(p)).toEqual({ id: 'u1', name: 'リン', avatarUrl: 'https://x/a.webp' });
	});
	it('アンテナはノートの投稿者', () => {
		const p = JSON.stringify({ type: 'unreadAntennaNote', body: { antenna: { id: 'a1' }, note: { user: { id: 'u2', name: null, username: 'mike' } } } });
		expect(extractSender(p)).toEqual({ id: 'u2', name: '@mike' });
	});
});

describe('notificationGroupKey（Android の tag・iOS の thread-id）', () => {
	it('チャットは相手かルームごと、アンテナはアンテナごと', () => {
		expect(notificationGroupKey(JSON.stringify({ type: 'newChatMessage', body: { fromUserId: 'u1', toRoomId: null } }))).toBe('chat:user:u1');
		expect(notificationGroupKey(JSON.stringify({ type: 'newChatMessage', body: { fromUserId: 'u1', toRoomId: 'r1' } }))).toBe('chat:room:r1');
		expect(notificationGroupKey(JSON.stringify({ type: 'unreadAntennaNote', body: { antenna: { id: 'a1' } } }))).toBe('antenna:a1');
	});
	it('購読 id があれば先頭 8 字を前に付けてアカウントごとに分ける', () => {
		const p = JSON.stringify({ type: 'newChatMessage', body: { fromUserId: 'u1', toRoomId: null } });
		expect(notificationGroupKey(p, '0123456789abcdef')).toBe('01234567:chat:user:u1');
		expect(notificationGroupKey(p, 'ffffffff-0000')).not.toBe(notificationGroupKey(p, '0123456789abcdef'));
		expect(notificationGroupKey(wrap({ type: 'mention' }), '0123456789abcdef')).toBeNull();
	});
	it('通常の通知・不正な id・壊れたペイロードは null', () => {
		expect(notificationGroupKey(wrap({ type: 'mention' }))).toBeNull();
		expect(notificationGroupKey(JSON.stringify({ type: 'newChatMessage', body: { fromUserId: '../x' } }))).toBeNull();
		expect(notificationGroupKey('not json')).toBeNull();
	});
});

describe('displayNameOf 空文字フォールバック', () => {
	it('name が空文字や空白のみのときは @username を使う', () => {
		const res = buildNotification(wrap({ type: 'mention', user: { name: '', username: 'foo' }, note: { text: 'hi' } }));
		expect(res.title).toBe('@fooからのメンション');
		const ws = buildNotification(wrap({ type: 'mention', user: { name: '   ', username: 'bar' }, note: { text: 'hi' } }));
		expect(ws.title).toBe('@barからのメンション');
	});
});
