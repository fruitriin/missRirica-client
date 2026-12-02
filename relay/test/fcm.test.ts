import { describe, expect, it } from 'vitest';
import { buildNotification, extractSender } from '../src/fcm';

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

describe('buildNotification + style（Plan 0011 項目6 の玉突き対応表）', () => {
	const mention = wrap({ type: 'mention', user: { name: 'リン:cat_can::neko@host:', username: 'riin' }, note: { text: 'こんにちは' } });

	it('title=user + detail=name は本文を出さない', () => {
		const n = buildNotification(mention, { title: 'user', detail: 'name', stripName: false });
		expect(n.title).toBe('リン:cat_can::neko@host:さんからのメンション');
		expect(n.body).toBe('');
	});
	it('title=server + detail=full は whoPhrase が本文へ移る', () => {
		const n = buildNotification(mention, { title: 'server', detail: 'full', stripName: false, serverName: 'MISTEMS' });
		expect(n.title).toBe('MISTEMS');
		expect(n.body).toBe('リン:cat_can::neko@host:さんからのメンション: こんにちは');
	});
	it('title=server + detail=name は whoPhrase のみ', () => {
		const n = buildNotification(mention, { title: 'server', detail: 'name', stripName: false, serverName: 'MISTEMS' });
		expect(n.body).toBe('リン:cat_can::neko@host:さんからのメンション');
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
		expect(n.title).toBe('リンさんからのメンション');
	});
	it('stripName で名前が空になったら @username へ退避', () => {
		const p = wrap({ type: 'mention', user: { name: ':only_emoji:', username: 'riin' }, note: { text: 'hi' } });
		const n = buildNotification(p, { title: 'user', detail: 'full', stripName: true });
		expect(n.title).toBe('@riinさんからのメンション');
	});
	it('stripName はカスタム絵文字リアクションの :code: も伏せる（Unicode は残す）', () => {
		const custom = wrap({ type: 'reaction', user: { username: 'u' }, reaction: ':ablobcat@host:' });
		const uni = wrap({ type: 'reaction', user: { username: 'u' }, reaction: '🎉' });
		expect(buildNotification(custom, { title: 'user', detail: 'full', stripName: true }).title).toBe('@uさんからのリアクション');
		expect(buildNotification(uni, { title: 'user', detail: 'full', stripName: true }).title).toBe('@uさんからのリアクション 🎉');
	});
	it('server タイトルで serverName 未指定なら MissRirica', () => {
		const n = buildNotification(mention, { title: 'server', detail: 'none', stripName: false });
		expect(n.title).toBe('MissRirica');
	});
	it('follow 系は detail=full でも本文に定型以外を足さない', () => {
		const p = wrap({ type: 'follow', user: { name: 'A', username: 'a' } });
		const n = buildNotification(p, { title: 'server', detail: 'full', stripName: false, serverName: 'S' });
		expect(n.body).toBe('Aさんにフォローされました');
	});
});

describe('buildNotification + style（自分の名前・略称・添付ファイル）', () => {
	const mention = wrap({ type: 'mention', user: { name: '山口 なつき', username: 'user01' }, note: { text: 'こんにちは' } });
	const base = { detail: 'full' as const, stripName: false, serverName: 'みすてむず　いず　みすきーしすてむず', serverShortName: 'みすてむず', accountName: 'リン' };

	it('title=self は自分の名前とサーバー名を併記し、whoPhrase は本文へ', () => {
		const n = buildNotification(mention, { ...base, title: 'self' });
		expect(n.title).toBe('リン [みすてむず　いず　みすきーしすてむず]');
		expect(n.body).toBe('山口 なつきさんからのメンション: こんにちは');
	});
	it('title=serverSelf はサーバー名が先', () => {
		const n = buildNotification(mention, { ...base, title: 'serverSelf', preferShortName: true });
		expect(n.title).toBe('[みすてむず] リン');
		expect(n.body).toBe('山口 なつきさんからのメンション: こんにちは');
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
