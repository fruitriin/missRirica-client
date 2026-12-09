import { describe, expect, it } from 'vitest';
import worker, { isValidInstanceUrl, type Env } from '../src/index';
import { b64urlDecode, b64urlEncode } from '../src/webpush';

// RFC 8291 Appendix A テストベクタ（復号経路の結合テスト用）
const RFC8291_UA_PRIVATE_D = 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94';
const RFC8291_UA_PUBLIC = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const RFC8291_AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';
const RFC8291_MSG = 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN';

function fakeSubs() {
	const store = new Map<string, string>();
	const putMeta = new Map<string, { expirationTtl?: number } | undefined>();
	const kv = {
		get: async (key: string) => store.get(key) ?? null,
		put: async (key: string, value: string, opts?: { expirationTtl?: number }) => {
			store.set(key, value);
			putMeta.set(key, opts);
		},
		delete: async (key: string) => { store.delete(key); putMeta.delete(key); },
	};
	return { store, putMeta, env: { SUBS: kv as unknown as KVNamespace } satisfies Env };
}

describe('isValidInstanceUrl', () => {
	it('公開 https URL を許可する', () => {
		expect(isValidInstanceUrl('https://misskey.io')).toBe(true);
		expect(isValidInstanceUrl('https://misskey.systems')).toBe(true);
	});
	it('本番既定では localhost・プライベート IP・IPv6・資格情報付き URL・http を拒む', () => {
		for (const url of [
			'http://misskey.io',
			'http://localhost:3080',
			'http://dev1.localhost:3080',
			'https://localhost',
			'https://127.0.0.1',
			'https://169.254.169.254',
			'https://10.0.0.1',
			'https://172.16.0.1',
			'https://192.168.1.1',
			'https://[::1]',
			'https://user:pass@misskey.io',
			'https://internal.local',
			'not-a-url',
		]) {
			expect(isValidInstanceUrl(url, false), url).toBe(false);
		}
	});
	it('ALLOW_LOCAL_DEV 時のみローカル開発ホストの http を許可する', () => {
		expect(isValidInstanceUrl('http://localhost:3080', true)).toBe(true);
		expect(isValidInstanceUrl('http://dev1.localhost:3080', true)).toBe(true);
		expect(isValidInstanceUrl('http://misskey.io', true)).toBe(false);
	});
});

describe('relay HTTP エンドポイント（P0 防御）', () => {
	it('POST /subscriptions でプライベート URL を 400 で拒む', async () => {
		const { env } = fakeSubs();
		const res = await worker.fetch(new Request('https://relay.test/subscriptions', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ fcmToken: 'fcm-token-1234567890', instanceUrl: 'https://169.254.169.254' }),
		}), env);
		expect(res.status).toBe(400);
	});

	it('UUID 以外の購読 ID は KV を見ずに 404 / 410 を返す', async () => {
		const { env } = fakeSubs();
		const patch = await worker.fetch(new Request('https://relay.test/subscriptions/not-a-uuid', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json', 'X-Delete-Token': 'x' },
			body: JSON.stringify({ filters: {} }),
		}), env);
		expect(patch.status).toBe(404);
		const push = await worker.fetch(new Request('https://relay.test/push/not-a-uuid', {
			method: 'POST',
			body: new Uint8Array(32),
		}), env);
		expect(push.status).toBe(410);
	});

	it('POST /push/:id は 16KB 超のボディを 413 で拒む', async () => {
		const { env } = fakeSubs();
		const create = await worker.fetch(new Request('https://relay.test/subscriptions', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ fcmToken: 'fcm-token-1234567890', instanceUrl: 'https://misskey.io' }),
		}), env);
		expect(create.status).toBe(201);
		const { id } = await create.json<{ id: string }>();
		const big = await worker.fetch(new Request(`https://relay.test/push/${id}`, {
			method: 'POST',
			body: new Uint8Array(16 * 1024 + 1),
		}), env);
		expect(big.status).toBe(413);
	});

	it('PATCH / DELETE は X-Delete-Token が一致しなければ 403、一致すれば成功する', async () => {
		const { env } = fakeSubs();
		const create = await worker.fetch(new Request('https://relay.test/subscriptions', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ fcmToken: 'fcm-token-1234567890', instanceUrl: 'https://misskey.io' }),
		}), env);
		const { id, deleteToken } = await create.json<{ id: string; deleteToken: string }>();
		const badPatch = await worker.fetch(new Request(`https://relay.test/subscriptions/${id}`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json', 'X-Delete-Token': 'wrong-token' },
			body: JSON.stringify({ filters: { enabled: false } }),
		}), env);
		expect(badPatch.status).toBe(403);
		const okPatch = await worker.fetch(new Request(`https://relay.test/subscriptions/${id}`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json', 'X-Delete-Token': deleteToken },
			body: JSON.stringify({ filters: { enabled: false } }),
		}), env);
		expect(okPatch.status).toBe(200);
		const okDel = await worker.fetch(new Request(`https://relay.test/subscriptions/${id}`, {
			method: 'DELETE',
			headers: { 'X-Delete-Token': deleteToken },
		}), env);
		expect(okDel.status).toBe(200);
	});

	it('フィルタで弾かれた初回 push でも未確定購読を confirmed に昇格し TTL を外す', async () => {
		const { store, putMeta, env } = fakeSubs();
		const id = '11111111-1111-4111-8111-111111111111';
		const pub = b64urlDecode(RFC8291_UA_PUBLIC);
		store.set(`sub:${id}`, JSON.stringify({
			id,
			fcmToken: 'fcm-token-1234567890',
			instanceUrl: 'https://misskey.io',
			privateJwk: {
				kty: 'EC',
				crv: 'P-256',
				d: RFC8291_UA_PRIVATE_D,
				x: b64urlEncode(pub.slice(1, 33)),
				y: b64urlEncode(pub.slice(33, 65)),
			},
			auth: RFC8291_AUTH,
			deleteToken: 'tok',
			createdAt: Date.now(),
			confirmed: false,
			filters: { enabled: false },
		}));
		putMeta.set(`sub:${id}`, { expirationTtl: 604800 });

		const res = await worker.fetch(new Request(`https://relay.test/push/${id}`, {
			method: 'POST',
			body: b64urlDecode(RFC8291_MSG),
		}), env);
		expect(res.status).toBe(201);
		const saved = JSON.parse(store.get(`sub:${id}`) ?? '{}');
		expect(saved.confirmed).toBe(true);
		expect(saved.filters).toEqual({ enabled: false });
		expect(putMeta.get(`sub:${id}`)).toBeUndefined();
	});
});
