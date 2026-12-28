import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import worker from '../src/index';
import { fakeEnv } from './fakes';

const BASE = 'http://updater.test';
const sha256 = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex');

function entry(name: string, content: string) {
	const h = sha256(content);
	return { file_name: name, file_hash: h, download_url: `${BASE}/files/${h}?k=plain`, file_size: content.length };
}
const partText = (entries: object[]) => entries.map((e) => JSON.stringify(e)).join(',');
const DEVICE = { platform: 'ios', native: '2.0.1', build: '23', channel: 'beta' };

async function call(env: unknown, method: string, path: string, body?: unknown, token?: string) {
	const headers: Record<string, string> = {};
	if (token != null) headers.Authorization = `Bearer ${token}`;
	let payload: BodyInit | undefined;
	if (body instanceof Uint8Array || typeof body === 'string') payload = body as BodyInit;
	else if (body !== undefined) {
		payload = JSON.stringify(body);
		headers['Content-Type'] = 'application/json';
	}
	return worker.fetch(new Request(`${BASE}${path}`, { method, headers, body: payload }), env as never);
}

/** シェル 2 ファイル・variant 2 本の版を管理 API で登録する */
async function publish(env: unknown, token: string, version: string, extra: Record<string, unknown> = {}) {
	const shell = partText([entry('index.html', `<html>${version}`), entry('launcher.js', 'console.log(1)')]);
	const v1 = partText([entry('vite/2026.11.1/loader/boot.js', 'boot-upstream')]);
	const v2 = partText([entry('vite/mistems/loader/boot.js', 'boot-mistems'), entry('vite/mistems/a.js', 'a')]);
	for (const p of [shell, v1, v2]) {
		const res = await call(env, 'PUT', `/admin/parts/${sha256(p)}`, p, token);
		expect(res.status).toBe(200);
	}
	const { shellHash, ...rest } = extra as { shellHash?: string };
	extra = rest;
	const release = {
		version,
		native: version.split('+')[0],
		channel: 'beta',
		keyId: 'plain',
		sessionKey: null,
		shell: { part: sha256(shell), files: 2, bytes: 20, ...(shellHash != null ? { hash: shellHash } : {}) },
		variants: {
			'2026.11.1': { part: sha256(v1), files: 1, bytes: 13, version: '2026.11.1-ririca.0' },
			mistems: { part: sha256(v2), files: 2, bytes: 13, version: '2026.12.0-MISTEMS.125-ririca.0' },
		},
		catalog: { default: '2026.11.1', variants: { '2026.11.1': '2026.11.1-ririca.0', mistems: '2026.12.0-MISTEMS.125-ririca.0' } },
		...extra,
	};
	return call(env, 'PUT', `/admin/releases/${encodeURIComponent(version)}`, release, token);
}

describe('新しい形の版名（Plan 0024）', () => {
	it('古い形の release が並ぶ更新サーバーに新しい形を登録すると、/check が新しい形を返す', async () => {
		const { env, adminToken } = fakeEnv();
		expect((await publish(env, adminToken, '2.0.1+ota.20261217.3', { channel: 'production' })).status).toBe(200);
		expect((await publish(env, adminToken, '2.0.1+ota.1.0', { channel: 'production' })).status).toBe(200);
		expect(await (await call(env, 'GET', '/check?platform=ios&native=2.0.1&build=23')).json()).toMatchObject({ version: '2.0.1+ota.1.0' });
		// 古い形の release しか無いストアの版の端末は、今までどおり古い形を受け取る
		expect((await publish(env, adminToken, '2.0.0+ota.20261210.2', { channel: 'production' })).status).toBe(200);
		expect(await (await call(env, 'GET', '/check?platform=ios&native=2.0.0&build=20')).json()).toMatchObject({ version: '2.0.0+ota.20261210.2' });
	});
	it('一覧にシェルの指紋と variant の版・断片を載せる（配信のスクリプトの採番と更新ログ用）', async () => {
		const { env, adminToken } = fakeEnv();
		const hash = 'd'.repeat(64);
		expect((await publish(env, adminToken, '2.0.1+ota.1.0', { shellHash: hash })).status).toBe(200);
		expect((await publish(env, adminToken, '2.0.1+ota.20261217.3')).status).toBe(200);
		const { releases } = await (await call(env, 'GET', '/admin/releases?native=2.0.1', undefined, adminToken)).json() as { releases: { version: string, shellHash: string | null, variantInfo: Record<string, { version: string, part: string }> }[] };
		expect(releases.map((r) => r.version)).toEqual(['2.0.1+ota.20261217.3', '2.0.1+ota.1.0']);
		expect(releases[1].shellHash).toBe(hash);
		expect(releases[0].shellHash).toBeNull();
		expect(releases[1].variantInfo.mistems.version).toBe('2026.12.0-MISTEMS.125-ririca.0');
		expect(releases[1].variantInfo.mistems.part).toMatch(/^[0-9a-f]{64}$/);
	});
});

describe('管理 API', () => {
	it('トークンが無い・違うと 401', async () => {
		const { env } = fakeEnv();
		expect((await call(env, 'GET', '/admin/config')).status).toBe(401);
		expect((await call(env, 'GET', '/admin/config', undefined, 'wrong-token-0123456789abcdefghijklm')).status).toBe(401);
	});
	it('32 文字に満たない ADMIN_TOKEN では管理 API を開かない', async () => {
		const { env } = fakeEnv('short-token-0123456789');
		expect((await call(env, 'GET', '/admin/config', undefined, 'short-token-0123456789')).status).toBe(401);
	});
	it('ADMIN_TOKEN が未設定なら管理 API は使えない', async () => {
		const { env } = fakeEnv('');
		expect((await call(env, 'GET', '/admin/config', undefined, '')).status).toBe(401);
	});
	it('断片の本文が sha256 と合わなければ拒む', async () => {
		const { env, adminToken } = fakeEnv();
		const res = await call(env, 'PUT', `/admin/parts/${sha256('x')}`, 'y', adminToken);
		expect(res.status).toBe(400);
	});
	it('断片が揃っていない版は登録できない', async () => {
		const { env, adminToken } = fakeEnv();
		const res = await call(env, 'PUT', '/admin/releases/2.0.1%2Bota.20261204.1', {
			version: '2.0.1+ota.20261204.1', native: '2.0.1', channel: 'beta', keyId: 'plain',
			shell: { part: 'a'.repeat(64), files: 1, bytes: 1 },
			variants: { x: { part: 'b'.repeat(64), files: 1, bytes: 1, version: 'x' } },
			catalog: { default: 'x', variants: { x: 'x' } },
		}, adminToken);
		expect(res.status).toBe(400);
	});
	it('同じ版名は二度登録できない', async () => {
		const { env, adminToken } = fakeEnv();
		expect((await publish(env, adminToken, '2.0.1+ota.20261204.1')).status).toBe(200);
		expect((await publish(env, adminToken, '2.0.1+ota.20261204.1')).status).toBe(409);
	});
	it('R2 に無いファイルだけを返す', async () => {
		const { env, adminToken } = fakeEnv();
		const have = sha256('have');
		expect((await call(env, 'PUT', `/admin/files/plain/${have}`, 'have', adminToken)).status).toBe(200);
		const res = await call(env, 'POST', '/admin/files/missing', { keyId: 'plain', hashes: [have, sha256('new')] }, adminToken);
		expect(await res.json()).toEqual({ missing: [sha256('new')] });
	});
	it('1 回に調べるハッシュの数を制限する', async () => {
		const { env, adminToken } = fakeEnv();
		const hashes = Array.from({ length: 201 }, (_, i) => sha256(String(i)));
		expect((await call(env, 'POST', '/admin/files/missing', { keyId: 'plain', hashes }, adminToken)).status).toBe(400);
		const ok = await call(env, 'POST', '/admin/files/missing', { keyId: 'plain', hashes: hashes.slice(0, 200) }, adminToken);
		expect(((await ok.json()) as { missing: string[] }).missing).toHaveLength(200);
	});
	it('暗号化なし（plain）のファイルは本文の sha256 を確かめる', async () => {
		const { env, adminToken } = fakeEnv();
		expect((await call(env, 'PUT', `/admin/files/plain/${sha256('a')}`, 'b', adminToken)).status).toBe(400);
	});
	it('PUT /admin/config に壊れた JSON や配列を送ると 400 になり既存設定を消さない', async () => {
		const { env, adminToken } = fakeEnv();
		await call(env, 'PUT', '/admin/config', { paused: true, holdBuilds: { ios: ['28'] } }, adminToken);
		expect((await call(env, 'PUT', '/admin/config', '{broken', adminToken)).status).toBe(400);
		expect((await call(env, 'PUT', '/admin/config', 'null', adminToken)).status).toBe(400);
		expect((await call(env, 'PUT', '/admin/config', [], adminToken)).status).toBe(400);
		const after = await (await call(env, 'GET', '/admin/config', undefined, adminToken)).json();
		expect(after).toMatchObject({ paused: true, holdBuilds: { ios: ['28'] } });
	});
	it('不正なパーセントエンコードの版名は 500 でなく 400 を返す', async () => {
		const { env, adminToken } = fakeEnv();
		expect((await call(env, 'PUT', '/admin/releases/%E0%A4%A', {}, adminToken)).status).toBe(400);
		expect((await call(env, 'POST', '/admin/releases/%E0%A4%A/promote', undefined, adminToken)).status).toBe(400);
	});
});

describe('/check', () => {
	it('beta の版は beta の端末にだけ返し、promote で production にも返す', async () => {
		const { env, adminToken } = fakeEnv();
		await publish(env, adminToken, '2.0.1+ota.20261204.1');
		const q = '/check?platform=ios&native=2.0.1&build=23&current=';
		expect(await (await call(env, 'GET', q)).json()).toMatchObject({ version: null, reason: 'none' });
		const beta = await (await call(env, 'GET', `${q}&channel=beta`)).json() as { version: string; catalog: { default: string } };
		expect(beta.version).toBe('2.0.1+ota.20261204.1');
		expect(beta.catalog.default).toBe('2026.11.1');
		await call(env, 'POST', '/admin/releases/2.0.1%2Bota.20261204.1/promote', undefined, adminToken);
		expect(await (await call(env, 'GET', q)).json()).toMatchObject({ version: '2.0.1+ota.20261204.1' });
	});
	it('緊急停止と審査中のビルドを設定で切り替える', async () => {
		const { env, adminToken } = fakeEnv();
		await publish(env, adminToken, '2.0.1+ota.20261204.1', { channel: 'production' });
		await call(env, 'PUT', '/admin/config', { holdBuilds: { ios: ['24'] } }, adminToken);
		expect(await (await call(env, 'GET', '/check?platform=ios&native=2.0.1&build=24')).json()).toMatchObject({ reason: 'hold' });
		expect(await (await call(env, 'GET', '/check?platform=ios&native=2.0.1&build=23')).json()).toMatchObject({ version: '2.0.1+ota.20261204.1' });
		await call(env, 'PUT', '/admin/config', { paused: true }, adminToken);
		expect(await (await call(env, 'GET', '/check?platform=ios&native=2.0.1&build=23')).json()).toMatchObject({ reason: 'paused' });
	});
	it('取り下げると前の版を返す', async () => {
		const { env, adminToken } = fakeEnv();
		await publish(env, adminToken, '2.0.1+ota.20261204.1', { channel: 'production' });
		await publish(env, adminToken, '2.0.1+ota.20261204.2', { channel: 'production' });
		await call(env, 'POST', '/admin/releases/2.0.1%2Bota.20261204.2/withdraw', undefined, adminToken);
		const res = await (await call(env, 'GET', '/check?platform=ios&native=2.0.1&build=23&current=2.0.1%2Bota.20261204.2')).json();
		expect(res).toMatchObject({ version: '2.0.1+ota.20261204.1', currentWithdrawn: true });
	});
	it('ストアの最新版を設定すると store を返し、外すと返さない', async () => {
		const { env, adminToken } = fakeEnv();
		const q = '/check?platform=ios&native=2.0.2&build=24';
		expect(await (await call(env, 'GET', q)).json()).not.toHaveProperty('store');
		await call(env, 'PUT', '/admin/config', { storeVersions: { ios: '2.0.3' } }, adminToken);
		expect(await (await call(env, 'GET', q)).json()).toMatchObject({
			version: null,
			reason: 'none',
			store: { version: '2.0.3', url: 'https://apps.apple.com/app/id1659214999' },
		});
		expect(await (await call(env, 'GET', '/check?platform=android&native=2.0.2&build=20004')).json()).not.toHaveProperty('store');
		expect(await (await call(env, 'GET', '/admin/config', undefined, adminToken)).json()).toMatchObject({ storeVersions: { ios: '2.0.3', android: null } });
		await call(env, 'PUT', '/admin/config', { storeVersions: { ios: null } }, adminToken);
		expect(await (await call(env, 'GET', q)).json()).not.toHaveProperty('store');
	});
	it('引数が足りなければ 400', async () => {
		const { env } = fakeEnv();
		expect((await call(env, 'GET', '/check?platform=ios')).status).toBe(400);
		expect((await call(env, 'GET', '/check?platform=web&native=2.0.1&build=1')).status).toBe(400);
	});
});

describe('/manifest', () => {
	it('シェルと指定した variant のファイルだけを返す', async () => {
		const { env, adminToken } = fakeEnv();
		await publish(env, adminToken, '2.0.1+ota.20261204.1');
		const res = await call(env, 'POST', '/manifest', { ...DEVICE, version: '2.0.1+ota.20261204.1', variants: ['mistems', 'unknown'] });
		expect(res.status).toBe(200);
		const body = await res.json() as { variants: string[]; files: number; manifest: { file_name: string }[]; session_key: string };
		expect(body.variants).toEqual(['mistems']);
		expect(body.files).toBe(4);
		expect(body.session_key).toBe('');
		expect(body.manifest.map((e) => e.file_name)).toEqual([
			'index.html', 'launcher.js', 'vite/mistems/loader/boot.js', 'vite/mistems/a.js',
		]);
	});
	it('variant を指定しなければ既定を入れる', async () => {
		const { env, adminToken } = fakeEnv();
		await publish(env, adminToken, '2.0.1+ota.20261204.1');
		const body = await (await call(env, 'POST', '/manifest', { ...DEVICE, version: '2.0.1+ota.20261204.1' })).json() as { variants: string[] };
		expect(body.variants).toEqual(['2026.11.1']);
	});
	it('Object.prototype 名を渡されても 500 にならず既定の variant を返す', async () => {
		const { env, adminToken } = fakeEnv();
		await publish(env, adminToken, '2.0.1+ota.20261204.1');
		const res = await call(env, 'POST', '/manifest', { ...DEVICE, version: '2.0.1+ota.20261204.1', variants: ['toString', 'constructor'] });
		expect(res.status).toBe(200);
		const body = await res.json() as { variants: string[] };
		expect(body.variants).toEqual(['2026.11.1']);
	});
	it('取り下げた版・無い版は 404', async () => {
		const { env, adminToken } = fakeEnv();
		await publish(env, adminToken, '2.0.1+ota.20261204.1');
		await call(env, 'POST', '/admin/releases/2.0.1%2Bota.20261204.1/withdraw', undefined, adminToken);
		expect((await call(env, 'POST', '/manifest', { ...DEVICE, version: '2.0.1+ota.20261204.1' })).status).toBe(404);
		expect((await call(env, 'POST', '/manifest', { ...DEVICE, version: '2.0.1+ota.20261204.9' })).status).toBe(404);
	});
	it('言語別断片: langs 指定で必要言語だけ返し、未指定では従来の全ファイルを返す', async () => {
		const { env, adminToken } = fakeEnv();
		const shell = partText([entry('index.html', '<html>'), entry('launcher.js', 'log')]);
		const vCommon = partText([entry('vite/2026.11.1/loader/boot.js', 'boot')]);
		const vJa = partText([entry('vite/2026.11.1/ja-JP/entry.js', 'ja')]);
		const vEn = partText([entry('vite/2026.11.1/en-US/entry.js', 'en')]);
		const vKs = partText([entry('vite/2026.11.1/ja-KS/entry.js', 'ks')]);
		const vAll = [vCommon, vJa, vEn, vKs].join(',');
		// langParts の一部（vKs）が未アップロードの間は 400 で拒まれる
		for (const p of [shell, vCommon, vJa, vEn, vAll]) {
			expect((await call(env, 'PUT', `/admin/parts/${sha256(p)}`, p, adminToken)).status).toBe(200);
		}
		const rel = {
			version: '2.0.1+ota.20261209.1',
			native: '2.0.1',
			channel: 'production',
			keyId: 'plain',
			sessionKey: null,
			shell: { part: sha256(shell), files: 2, bytes: 9 },
			variants: {
				'2026.11.1': {
					part: sha256(vAll),
					files: 4,
					bytes: 10,
					version: '2026.11.1-ririca.0',
					commonPart: { part: sha256(vCommon), files: 1, bytes: 4 },
					langParts: {
						'ja-JP': { part: sha256(vJa), files: 1, bytes: 2 },
						'en-US': { part: sha256(vEn), files: 1, bytes: 2 },
						'ja-KS': { part: sha256(vKs), files: 1, bytes: 2 },
					},
				},
			},
			catalog: { default: '2026.11.1', variants: { '2026.11.1': '2026.11.1-ririca.0' } },
		};
		expect((await call(env, 'PUT', '/admin/releases/2.0.1%2Bota.20261209.1', rel, adminToken)).status).toBe(400);
		// vKs を上げて登録成功
		expect((await call(env, 'PUT', `/admin/parts/${sha256(vKs)}`, vKs, adminToken)).status).toBe(200);
		expect((await call(env, 'PUT', '/admin/releases/2.0.1%2Bota.20261209.1', rel, adminToken)).status).toBe(200);

		// 旧シェル（langs なし）→ 全言語返り、応答に langs キーは付かない
		const legacyRes = await call(env, 'POST', '/manifest', { ...DEVICE, version: '2.0.1+ota.20261209.1', variants: ['2026.11.1'] });
		expect(legacyRes.status).toBe(200);
		const legacyBody = await legacyRes.json() as { langs?: string[]; files: number; manifest: { file_name: string }[] };
		expect(legacyBody.langs).toBeUndefined();
		expect(legacyBody.files).toBe(6);
		expect(legacyBody.manifest.map((m) => m.file_name)).toEqual([
			'index.html', 'launcher.js', 'vite/2026.11.1/loader/boot.js',
			'vite/2026.11.1/ja-JP/entry.js', 'vite/2026.11.1/en-US/entry.js', 'vite/2026.11.1/ja-KS/entry.js',
		]);

		// 新シェル（ja-JP のみ）→ shell + common + ja-JP のみ
		const jaRes = await call(env, 'POST', '/manifest', { ...DEVICE, version: '2.0.1+ota.20261209.1', variants: ['2026.11.1'], langs: ['ja-JP'] });
		expect(jaRes.status).toBe(200);
		const jaBody = await jaRes.json() as { langs?: string[]; files: number; bytes: number; manifest: { file_name: string }[] };
		expect(jaBody.langs).toEqual(['ja-JP']);
		expect(jaBody.files).toBe(4);
		expect(jaBody.bytes).toBe(15);
		expect(jaBody.manifest.map((m) => m.file_name)).toEqual([
			'index.html', 'launcher.js', 'vite/2026.11.1/loader/boot.js', 'vite/2026.11.1/ja-JP/entry.js',
		]);

		// 複数言語（ja-JP + en-US）→ ja-KS だけ省かれる
		const dualRes = await call(env, 'POST', '/manifest', { ...DEVICE, version: '2.0.1+ota.20261209.1', variants: ['2026.11.1'], langs: ['ja-JP', 'en-US'] });
		expect(dualRes.status).toBe(200);
		const dualBody = await dualRes.json() as { langs?: string[]; manifest: { file_name: string }[] };
		expect(dualBody.langs).toEqual(['en-US', 'ja-JP']);
		expect(dualBody.manifest.map((m) => m.file_name)).toEqual([
			'index.html', 'launcher.js', 'vite/2026.11.1/loader/boot.js',
			'vite/2026.11.1/en-US/entry.js', 'vite/2026.11.1/ja-JP/entry.js',
		]);

		// 未知言語のみ → ja-JP へフォールバック
		const fallbackRes = await call(env, 'POST', '/manifest', { ...DEVICE, version: '2.0.1+ota.20261209.1', variants: ['2026.11.1'], langs: ['de-DE'] });
		expect(fallbackRes.status).toBe(200);
		const fallbackBody = await fallbackRes.json() as { langs?: string[]; manifest: { file_name: string }[] };
		expect(fallbackBody.langs).toEqual(['ja-JP']);
		expect(fallbackBody.manifest.map((m) => m.file_name)).toContain('vite/2026.11.1/ja-JP/entry.js');
	});
	it('30 件を超える断片を持つ版の登録でも R2 list で欠損検証できる', async () => {
		const { env, adminToken } = fakeEnv();
		const shell = partText([entry('index.html', '<html>')]);
		expect((await call(env, 'PUT', `/admin/parts/${sha256(shell)}`, shell, adminToken)).status).toBe(200);
		const variants: Record<string, unknown> = {};
		const catalogVariants: Record<string, string> = {};
		for (let i = 0; i < 32; i++) {
			const name = `v${i}`;
			const p = partText([entry(`vite/${name}/a.js`, `code-${i}`)]);
			expect((await call(env, 'PUT', `/admin/parts/${sha256(p)}`, p, adminToken)).status).toBe(200);
			variants[name] = { part: sha256(p), files: 1, bytes: 6, version: `1.0.${i}` };
			catalogVariants[name] = `1.0.${i}`;
		}
		const rel = {
			version: '2.0.1+ota.20261209.2',
			native: '2.0.1',
			channel: 'production',
			keyId: 'plain',
			sessionKey: null,
			shell: { part: sha256(shell), files: 1, bytes: 6 },
			variants,
			catalog: { default: 'v0', variants: catalogVariants },
		};
		expect((await call(env, 'PUT', '/admin/releases/2.0.1%2Bota.20261209.2', rel, adminToken)).status).toBe(200);
	});
});

describe('/manifest の配信の判定（/check と同じ）', () => {
	it('緊急停止中・審査中のビルドには 403', async () => {
		const { env, adminToken } = fakeEnv();
		await publish(env, adminToken, '2.0.1+ota.20261204.1');
		await call(env, 'PUT', '/admin/config', { holdBuilds: { ios: ['23'] } }, adminToken);
		const held = await call(env, 'POST', '/manifest', { ...DEVICE, version: '2.0.1+ota.20261204.1' });
		expect(held.status).toBe(403);
		expect(await held.json()).toMatchObject({ error: 'hold', version: null });
		await call(env, 'PUT', '/admin/config', { paused: true }, adminToken);
		const paused = await call(env, 'POST', '/manifest', { ...DEVICE, build: '24', version: '2.0.1+ota.20261204.1' });
		expect(paused.status).toBe(403);
		expect(await paused.json()).toMatchObject({ error: 'paused' });
	});
	it('beta の版は production の端末に返さない', async () => {
		const { env, adminToken } = fakeEnv();
		await publish(env, adminToken, '2.0.1+ota.20261204.1');
		expect((await call(env, 'POST', '/manifest', { ...DEVICE, channel: 'production', version: '2.0.1+ota.20261204.1' })).status).toBe(404);
		await call(env, 'POST', '/admin/releases/2.0.1%2Bota.20261204.1/promote', undefined, adminToken);
		expect((await call(env, 'POST', '/manifest', { ...DEVICE, channel: 'production', version: '2.0.1+ota.20261204.1' })).status).toBe(200);
	});
	it('ストアの版が違う端末・端末の情報が無い要求には返さない', async () => {
		const { env, adminToken } = fakeEnv();
		await publish(env, adminToken, '2.0.1+ota.20261204.1');
		expect((await call(env, 'POST', '/manifest', { ...DEVICE, native: '2.0.2', version: '2.0.1+ota.20261204.1' })).status).toBe(404);
		expect((await call(env, 'POST', '/manifest', { version: '2.0.1+ota.20261204.1' })).status).toBe(400);
	});
});

describe('版の読み込み', () => {
	it('/check は非正規化スナップショットで N+1 読み出しをせず、範囲外の端末の今の版の取り下げも 1 回の追加読み出しで分かる', async () => {
		const { env, adminToken, kv } = fakeEnv();
		for (let n = 1; n <= 12; n++) await publish(env, adminToken, `2.0.1+ota.20261204.${n}`, { channel: 'production' });
		await call(env, 'POST', '/admin/releases/2.0.1%2Bota.20261204.1/withdraw', undefined, adminToken);
		let releaseReads = 0;
		const get = kv.get.bind(kv);
		kv.get = async (key: string, type?: string) => { if (key.startsWith('release:')) releaseReads++; return get(key, type); };
		const res = await (await call(env, 'GET', '/check?platform=ios&native=2.0.1&build=23&current=2.0.1%2Bota.20261204.1')).json();
		expect(res).toMatchObject({ version: '2.0.1+ota.20261204.12', currentWithdrawn: true });
		expect(releaseReads).toBe(1);
		// 範囲内の版・current なしでは release:* の個別読み出しは 0 回
		releaseReads = 0;
		const res2 = await (await call(env, 'GET', '/check?platform=ios&native=2.0.1&build=23')).json();
		expect(res2).toMatchObject({ version: '2.0.1+ota.20261204.12' });
		expect(releaseReads).toBe(0);
	});
	it('GET /admin/files/list は R2 上のハッシュ一覧を返す', async () => {
		const { env, adminToken } = fakeEnv();
		const h = sha256('listed');
		await call(env, 'PUT', `/admin/files/k1/${h}`, 'cipher', adminToken);
		const res = await call(env, 'GET', '/admin/files/list?keyId=k1', undefined, adminToken);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ hashes: [h], cursor: null });
	});
	it('HEAD /files/:sha が Content-Length と immutable ヘッダを返す', async () => {
		const { env, adminToken } = fakeEnv();
		const h = sha256('head-test');
		await call(env, 'PUT', `/admin/files/k1/${h}`, '12345', adminToken);
		const res = await call(env, 'HEAD', `/files/${h}?k=k1`);
		expect(res.status).toBe(200);
		expect(res.headers.get('Content-Length')).toBe('5');
		expect(res.headers.get('Cache-Control')).toContain('immutable');
	});
	it('saveRelease は既存の recent:<native> を土台に 1 件だけ差し替え、他版の個別キーを読み直さない', async () => {
		const { env, adminToken } = fakeEnv();
		await publish(env, adminToken, '2.0.1+ota.20261204.1', { channel: 'production' });
		await call(env, 'POST', '/admin/releases/2.0.1%2Bota.20261204.1/withdraw', undefined, adminToken);
		// KV の最終的整合性で古い個別キーが withdrawn:false のまま見えた状況を再現する
		const staleIndividual = JSON.parse((await env.UPDATER.get('release:2.0.1+ota.20261204.1'))!);
		staleIndividual.withdrawn = false;
		await env.UPDATER.put('release:2.0.1+ota.20261204.1', JSON.stringify(staleIndividual));
		// 版 2 を publish しても、recent:<native> 上の版 1 の withdrawn:true が古い個別キーで上書きされないこと
		await publish(env, adminToken, '2.0.1+ota.20261204.2', { channel: 'beta' });
		const recent = (await env.UPDATER.get('recent:2.0.1', 'json')) as Array<{ version: string; withdrawn: boolean }>;
		expect(recent.find((r) => r.version === '2.0.1+ota.20261204.1')?.withdrawn).toBe(true);
		expect(recent.find((r) => r.version === '2.0.1+ota.20261204.2')?.withdrawn).toBe(false);
	});
});

describe('/files', () => {
	it('置いたファイルを返し、長くキャッシュさせる', async () => {
		const { env, adminToken } = fakeEnv();
		const h = sha256('hello');
		await call(env, 'PUT', `/admin/files/k1/${h}`, 'encrypted-bytes', adminToken);
		const res = await call(env, 'GET', `/files/${h}?k=k1`);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe('encrypted-bytes');
		expect(res.headers.get('Cache-Control')).toContain('immutable');
		expect((await call(env, 'GET', `/files/${h}?k=k2`)).status).toBe(404);
		expect((await call(env, 'GET', '/files/not-a-hash')).status).toBe(400);
	});
});

describe('/capgo/updates', () => {
	it('プラグインの getLatest には常に「新しい版なし」を返す', async () => {
		const { env } = fakeEnv();
		expect(await (await call(env, 'POST', '/capgo/updates', {})).json()).toMatchObject({ error: 'no_new_version_available' });
	});
});

describe('差分の配信のための版のメタデータ（Plan 0028 項目 1）', () => {
	const assetsOf = (version: string) => ({ version, clientEntry: 'scripts/entry.js', css: ['assets/a.css'], langs: ['ja-JP', 'en-US'] });
	const withAssets = {
		buildFormat: 4,
		variants: undefined as unknown,
	};
	async function publishWithAssets(env: unknown, token: string, version: string, channel = 'production') {
		const v1 = partText([entry('vite/2026.11.1/loader/boot.js', 'boot-upstream')]);
		const v2 = partText([entry('vite/mistems/loader/boot.js', 'boot-mistems'), entry('vite/mistems/a.js', 'a')]);
		withAssets.variants = {
			'2026.11.1': { part: sha256(v1), files: 1, bytes: 13, version: '2026.11.1-ririca.0', assets: assetsOf('2026.11.1-ririca.0'), debugIds: true },
			mistems: { part: sha256(v2), files: 2, bytes: 13, version: '2026.12.0-MISTEMS.125-ririca.0', assets: { ...assetsOf('2026.12.0-MISTEMS.125-ririca.0'), clientAssets: ['x.sf2'] }, debugIds: 'no-maps' },
		};
		return publish(env, token, version, { channel, ...withAssets });
	}

	it('assets と組み方の版を保存し、GET /admin/releases/<版名> で全部返す', async () => {
		const { env, adminToken } = fakeEnv();
		expect((await publishWithAssets(env, adminToken, '2.0.1+ota.1.0')).status).toBe(200);
		const res = await call(env, 'GET', '/admin/releases/2.0.1%2Bota.1.0', undefined, adminToken);
		expect(res.status).toBe(200);
		const { release } = await res.json() as { release: { buildFormat: number, variants: Record<string, { assets: unknown, debugIds?: boolean | 'no-maps' }> } };
		expect(release.buildFormat).toBe(4);
		expect(release.variants['2026.11.1'].assets).toEqual(assetsOf('2026.11.1-ririca.0'));
		expect(release.variants['2026.11.1'].debugIds).toBe(true);
		expect(release.variants.mistems.assets).toMatchObject({ clientAssets: ['x.sf2'] });
		expect(release.variants.mistems.debugIds).toBe('no-maps');
		expect((await call(env, 'GET', '/admin/releases/2.0.1%2Bota.9.9', undefined, adminToken)).status).toBe(404);
		expect((await call(env, 'GET', '/admin/releases/2.0.1%2Bota.1.0')).status).toBe(401);
		// 一覧には基準に使えるかの印を載せる
		const { releases } = await (await call(env, 'GET', '/admin/releases?native=2.0.1', undefined, adminToken)).json() as { releases: { buildFormat: number | null, hasAssets: boolean }[] };
		expect(releases[0]).toMatchObject({ buildFormat: 4, hasAssets: true });
	});

	it('assets の版が variant の版と食い違う・形が違うものは登録しない', async () => {
		const { env, adminToken } = fakeEnv();
		const v1 = partText([entry('vite/2026.11.1/loader/boot.js', 'boot-upstream')]);
		await call(env, 'PUT', `/admin/parts/${sha256(v1)}`, v1, adminToken);
		const bad = { '2026.11.1': { part: sha256(v1), files: 1, bytes: 13, version: '2026.11.1-ririca.0', assets: assetsOf('2026.11.1-ririca.1') } };
		const res = await publish(env, adminToken, '2.0.1+ota.1.0', { variants: bad, catalog: { default: '2026.11.1', variants: { '2026.11.1': '2026.11.1-ririca.0' } } });
		expect(res.status).toBe(400);
		const res2 = await publish(env, adminToken, '2.0.1+ota.1.1', { buildFormat: 0 });
		expect(res2.status).toBe(400);
	});

	it('GET /admin/parts/<sha256> は置いた断片をそのまま返す', async () => {
		const { env, adminToken } = fakeEnv();
		const text = partText([entry('client-assets/sounds/a.mp3', 'snd')]);
		await call(env, 'PUT', `/admin/parts/${sha256(text)}`, text, adminToken);
		const res = await call(env, 'GET', `/admin/parts/${sha256(text)}`, undefined, adminToken);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe(text);
		expect((await call(env, 'GET', `/admin/parts/${'e'.repeat(64)}`, undefined, adminToken)).status).toBe(404);
		expect((await call(env, 'GET', `/admin/parts/${sha256(text)}`)).status).toBe(401);
	});

	it('recent:<native> には /check が読む項目だけを置き、/check の応答は全項目入りの版と同じ', async () => {
		const { env, adminToken } = fakeEnv();
		await publishWithAssets(env, adminToken, '2.0.1+ota.1.0');
		const recent = (await env.UPDATER.get('recent:2.0.1', 'json')) as Record<string, unknown>[];
		expect(Object.keys(recent[0]).sort()).toEqual(['catalog', 'channel', 'native', 'version', 'withdrawn']);
		const slim = await (await call(env, 'GET', '/check?platform=ios&native=2.0.1&build=23')).json();
		// 古い形（全項目入り）の recent:<native> でも同じ応答になる
		const full = JSON.parse((await env.UPDATER.get('release:2.0.1+ota.1.0'))!);
		await env.UPDATER.put('recent:2.0.1', JSON.stringify([full]));
		const legacy = await (await call(env, 'GET', '/check?platform=ios&native=2.0.1&build=23')).json();
		expect(slim).toEqual(legacy);
		expect(slim).toMatchObject({ version: '2.0.1+ota.1.0', catalog: { default: '2026.11.1' } });
	});

	it('古い形の recent:<native> に新しい版を足すと、全部を要約の形に直す', async () => {
		const { env, adminToken } = fakeEnv();
		await publish(env, adminToken, '2.0.1+ota.1.0', { channel: 'production' });
		const full = JSON.parse((await env.UPDATER.get('release:2.0.1+ota.1.0'))!);
		await env.UPDATER.put('recent:2.0.1', JSON.stringify([full]));
		await publishWithAssets(env, adminToken, '2.0.1+ota.1.1');
		const recent = (await env.UPDATER.get('recent:2.0.1', 'json')) as Record<string, unknown>[];
		expect(recent.map((r) => r.version)).toEqual(['2.0.1+ota.1.0', '2.0.1+ota.1.1']);
		for (const r of recent) expect(r.variants).toBeUndefined();
		// 取り下げ・promote も要約に反映する
		await call(env, 'POST', '/admin/releases/2.0.1%2Bota.1.1/withdraw', undefined, adminToken);
		expect(await (await call(env, 'GET', '/check?platform=ios&native=2.0.1&build=23')).json()).toMatchObject({ version: '2.0.1+ota.1.0' });
	});
});
