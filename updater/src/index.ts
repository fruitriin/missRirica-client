// MissRirica の更新サーバー（Plan 0017。Cloudflare Workers + R2 + KV）。
// @capgo/capacitor-updater 9 を手動モードで使い、シェルが自分で問い合わせる。
//
// 公開 API（シェルが呼ぶ。CORS は * — 中身は誰に見られても困らない公開物）:
//   GET  /check?platform=&native=&build=&current=&channel=
//        … 新しい版があれば版名と variant の情報（catalog）だけを返す。manifest は返さない
//   POST /manifest { version, variants: [...] }
//        … シェル＋指定した variant のファイルだけの manifest（Capacitor Updater の download() に渡す形）
//   GET  /files/<sha256>?k=<keyId>
//        … manifest の download_url。中身は不変なので長くキャッシュしてよい
//   POST /capgo/updates
//        … プラグインの updateUrl（getLatest 用）。手動モードでは使わないので、常に「新しい版なし」を返す
//
// 管理 API（/admin/*。Authorization: Bearer <ADMIN_TOKEN>。script/ota-publish.mjs と運用の手作業が使う）:
//   POST /admin/files/missing { keyId, hashes }  … R2 に無い sha256 だけを返す
//   PUT  /admin/files/<keyId>/<sha256>           … ファイル本体を置く
//   PUT  /admin/parts/<sha256>                   … manifest の断片を置く（本文の sha256 を確かめる）
//   PUT  /admin/releases/<版名>                   … 版を登録する（断片が揃っているか確かめる）
//   POST /admin/releases/<版名>/promote | withdraw | restore
//   GET  /admin/releases?native=<ストアの版>        … 版の一覧
//   GET  /admin/config ・ PUT /admin/config         … 緊急停止・審査中のビルド・beta のビルド

import {
	decideCheck,
	isBuild,
	isKeyId,
	isNativeVersion,
	isPlatform,
	isSha256,
	normalizeConfig,
	parseVersion,
	selectVariants,
	validateRelease,
} from './release';
import type { Channel, Env, Release, UpdaterConfig } from './types';

const CORS_HEADERS = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
	'Access-Control-Allow-Headers': 'Content-Type',
} as const;

const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS_HEADERS, ...extra },
	});

const encoder = new TextEncoder();

async function sha256Hex(data: ArrayBuffer): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', data);
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function loadConfig(env: Env): Promise<UpdaterConfig> {
	return normalizeConfig(await env.UPDATER.get('config', 'json'));
}

async function loadIndex(env: Env, native: string): Promise<string[]> {
	const list = await env.UPDATER.get(`releases:${native}`, 'json');
	return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : [];
}

async function loadRelease(env: Env, version: string): Promise<Release | null> {
	return (await env.UPDATER.get(`release:${version}`, 'json')) as Release | null;
}

async function loadReleases(env: Env, native: string): Promise<Release[]> {
	const versions = await loadIndex(env, native);
	const releases = await Promise.all(versions.map((v) => loadRelease(env, v)));
	return releases.filter((r): r is Release => r != null);
}

async function handleCheck(url: URL, env: Env): Promise<Response> {
	const q = url.searchParams;
	const platform = q.get('platform');
	const native = q.get('native');
	const build = q.get('build') ?? '';
	if (!isPlatform(platform) || !isNativeVersion(native) || !isBuild(build)) {
		return json(400, { error: 'bad_request', message: 'platform, native, build are required' });
	}
	const current = q.get('current');
	const channel: Channel = q.get('channel') === 'beta' ? 'beta' : 'production';
	const [config, releases] = await Promise.all([loadConfig(env), loadReleases(env, native)]);
	const result = decideCheck({ platform, native, build, current: current || null, channel }, config, releases);
	return json(200, result);
}

/**
 * manifest を返す。断片（R2 の parts/<sha>.json）を読み込まずにそのままつなげて流す
 * （1 本あたり数 MB あり、Worker の CPU を使わないため）。
 * 応答: { version, session_key, variants, files, bytes, manifest: [...] }
 */
async function handleManifest(request: Request, env: Env): Promise<Response> {
	let body: { version?: unknown; variants?: unknown };
	try {
		body = await request.json();
	} catch {
		return json(400, { error: 'bad_request', message: 'invalid json' });
	}
	if (typeof body.version !== 'string' || parseVersion(body.version) == null) {
		return json(400, { error: 'bad_request', message: 'version is required' });
	}
	const release = await loadRelease(env, body.version);
	if (release == null || release.withdrawn) return json(404, { error: 'not_found', message: 'no such version' });
	const variants = selectVariants(release, body.variants);
	const refs = [release.shell, ...variants.map((n) => release.variants[n])];
	const objects = await Promise.all(refs.map((ref) => env.BUCKET.get(`parts/${ref.part}.json`)));
	if (objects.some((o) => o == null)) {
		for (const o of objects) await o?.body.cancel();
		return json(500, { error: 'server_error', message: 'manifest part is missing' });
	}
	const files = refs.reduce((n, r) => n + r.files, 0);
	const bytes = refs.reduce((n, r) => n + r.bytes, 0);
	console.log(`manifest version=${release.version} variants=${variants.join(',')} files=${files} bytes=${bytes}`);
	const head = JSON.stringify({ version: release.version, session_key: release.sessionKey ?? '', variants, files, bytes })
		.slice(0, -1) + ',"manifest":[';
	const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
	const pump = async () => {
		const writer = writable.getWriter();
		try {
			await writer.write(encoder.encode(head));
			for (let i = 0; i < objects.length; i++) {
				if (i > 0) await writer.write(encoder.encode(','));
				const reader = objects[i]!.body.getReader();
				for (;;) {
					const { done, value } = await reader.read();
					if (done) break;
					await writer.write(value);
				}
			}
			await writer.write(encoder.encode(']}'));
			await writer.close();
		} catch (error) {
			await writer.abort(error);
		}
	};
	void pump();
	return new Response(readable, {
		status: 200,
		headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS_HEADERS },
	});
}

async function handleFile(sha: string, url: URL, env: Env): Promise<Response> {
	const keyId = url.searchParams.get('k') ?? 'plain';
	if (!isSha256(sha) || !isKeyId(keyId)) return json(400, { error: 'bad_request' });
	const object = await env.BUCKET.get(`files/${keyId}/${sha}`);
	if (object == null) return json(404, { error: 'not_found' });
	return new Response(object.body, {
		status: 200,
		headers: {
			'Content-Type': 'application/octet-stream',
			'Content-Length': String(object.size),
			'Cache-Control': 'public, max-age=31536000, immutable',
			...CORS_HEADERS,
		},
	});
}

// ---- 管理 API -----------------------------------------------------------------

function timingSafeEqual(a: string, b: string): boolean {
	const x = encoder.encode(a);
	const y = encoder.encode(b);
	let diff = x.length ^ y.length;
	for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
	return diff === 0;
}

function isAdmin(request: Request, env: Env): boolean {
	const token = env.ADMIN_TOKEN;
	if (token == null || token.length < 16) return false;
	const header = request.headers.get('Authorization') ?? '';
	return header.startsWith('Bearer ') && timingSafeEqual(header.slice('Bearer '.length), token);
}

async function listAllFiles(env: Env, keyId: string): Promise<Set<string>> {
	const found = new Set<string>();
	const prefix = `files/${keyId}/`;
	let cursor: string | undefined;
	do {
		const page = await env.BUCKET.list({ prefix, cursor, limit: 1000 });
		for (const o of page.objects) found.add(o.key.slice(prefix.length));
		cursor = page.truncated ? page.cursor : undefined;
	} while (cursor != null);
	return found;
}

async function saveRelease(env: Env, release: Release): Promise<void> {
	await env.UPDATER.put(`release:${release.version}`, JSON.stringify(release));
	const index = await loadIndex(env, release.native);
	if (!index.includes(release.version)) {
		index.push(release.version);
		await env.UPDATER.put(`releases:${release.native}`, JSON.stringify(index));
	}
}

async function handleAdmin(request: Request, url: URL, env: Env, parts: string[]): Promise<Response> {
	if (!isAdmin(request, env)) return json(401, { error: 'unauthorized' });
	const [, kind, a, b] = parts; // parts[0] === 'admin'

	if (kind === 'files' && a === 'missing' && request.method === 'POST') {
		const body = (await request.json().catch(() => null)) as { keyId?: unknown; hashes?: unknown } | null;
		if (body == null || !isKeyId(body.keyId) || !Array.isArray(body.hashes)) return json(400, { error: 'bad_request' });
		const existing = await listAllFiles(env, body.keyId);
		return json(200, { missing: body.hashes.filter((h) => isSha256(h) && !existing.has(h)) });
	}
	if (kind === 'files' && request.method === 'PUT' && isKeyId(a) && isSha256(b)) {
		const data = await request.arrayBuffer();
		if (a === 'plain' && (await sha256Hex(data)) !== b) return json(400, { error: 'hash_mismatch' });
		await env.BUCKET.put(`files/${a}/${b}`, data);
		return json(200, { ok: true });
	}
	if (kind === 'parts' && request.method === 'PUT' && isSha256(a)) {
		const data = await request.arrayBuffer();
		if ((await sha256Hex(data)) !== a) return json(400, { error: 'hash_mismatch' });
		await env.BUCKET.put(`parts/${a}.json`, data, { httpMetadata: { contentType: 'application/json' } });
		return json(200, { ok: true });
	}
	if (kind === 'releases' && request.method === 'PUT' && a != null && b == null) {
		const version = decodeURIComponent(a);
		const checked = validateRelease(await request.json().catch(() => null));
		if ('error' in checked) return json(400, { error: 'bad_request', message: checked.error });
		if (checked.release.version !== version) return json(400, { error: 'bad_request', message: 'version mismatch' });
		const refs = [checked.release.shell, ...Object.values(checked.release.variants)];
		const heads = await Promise.all(refs.map((r) => env.BUCKET.head(`parts/${r.part}.json`)));
		if (heads.some((h) => h == null)) return json(400, { error: 'bad_request', message: 'manifest part is missing; upload parts first' });
		if ((await loadRelease(env, version)) != null) return json(409, { error: 'conflict', message: 'version already exists' });
		await saveRelease(env, checked.release);
		return json(200, { ok: true, release: checked.release.version });
	}
	if (kind === 'releases' && request.method === 'POST' && a != null && b != null) {
		const release = await loadRelease(env, decodeURIComponent(a));
		if (release == null) return json(404, { error: 'not_found' });
		if (b === 'promote') release.channel = 'production';
		else if (b === 'withdraw') release.withdrawn = true;
		else if (b === 'restore') release.withdrawn = false;
		else return json(404, { error: 'not_found' });
		await saveRelease(env, release);
		return json(200, { ok: true, version: release.version, channel: release.channel, withdrawn: release.withdrawn });
	}
	if (kind === 'releases' && request.method === 'GET' && a == null) {
		const native = url.searchParams.get('native');
		if (!isNativeVersion(native)) return json(400, { error: 'bad_request', message: 'native is required' });
		const releases = await loadReleases(env, native);
		return json(200, {
			releases: releases.map((r) => ({
				version: r.version,
				channel: r.channel,
				withdrawn: r.withdrawn,
				publishedAt: r.publishedAt,
				keyId: r.keyId,
				variants: Object.keys(r.variants),
			})),
		});
	}
	if (kind === 'config' && a == null) {
		if (request.method === 'GET') return json(200, await loadConfig(env));
		if (request.method === 'PUT') {
			const config = normalizeConfig(await request.json().catch(() => null));
			await env.UPDATER.put('config', JSON.stringify(config));
			return json(200, config);
		}
	}
	return json(404, { error: 'not_found' });
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);
		const parts = url.pathname.split('/').filter((p) => p !== '');
		if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
		try {
			if (parts[0] === 'admin') return await handleAdmin(request, url, env, parts);
			if (request.method === 'GET' && url.pathname === '/health') return json(200, { ok: true });
			if (request.method === 'GET' && url.pathname === '/check') return await handleCheck(url, env);
			if (request.method === 'POST' && url.pathname === '/manifest') return await handleManifest(request, env);
			if (request.method === 'GET' && parts[0] === 'files' && parts.length === 2) return await handleFile(parts[1], url, env);
			if (request.method === 'POST' && url.pathname === '/capgo/updates') {
				return json(200, { error: 'no_new_version_available', message: 'MissRirica uses manual updates' });
			}
			return json(404, { error: 'not_found' });
		} catch (error) {
			console.error(`error ${request.method} ${url.pathname}: ${String(error)}`);
			return json(500, { error: 'server_error' });
		}
	},
};
