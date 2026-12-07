// MissRirica の更新サーバー（Plan 0017。Cloudflare Workers + R2 + KV）。
// @capgo/capacitor-updater 9 を手動モードで使い、シェルが自分で問い合わせる。
//
// 公開 API（シェルが呼ぶ。CORS は * — 中身は誰に見られても困らない公開物）:
//   GET  /check?platform=&native=&build=&current=&channel=
//        … 新しい版があれば版名と variant の情報（catalog）だけを返す。manifest は返さない。
//          ストアの最新版が設定されていれば store: { version, url } も返す（シェルが「ストアの更新もあります」と知らせる）
//   POST /manifest { platform, native, build, channel, version, variants: [...] }
//        … シェル＋指定した variant のファイルだけの manifest（Capacitor Updater の download() に渡す形）。
//          /check と同じ判定（緊急停止・審査中のビルド・channel・取り下げ）を通った版だけを返す
//   GET  /files/<sha256>?k=<keyId>
//        … manifest の download_url。中身は不変なので長くキャッシュしてよい
//   POST /capgo/updates
//        … プラグインの updateUrl（getLatest 用）。手動モードでは使わないので、常に「新しい版なし」を返す
//
// 管理 API（/admin/*。Authorization: Bearer <ADMIN_TOKEN>。script/ota-publish.mjs と運用の手作業が使う）:
//   POST /admin/files/missing { keyId, hashes }  … R2 に無い sha256 だけを返す（1 回 200 件まで）
//   PUT  /admin/files/<keyId>/<sha256>           … ファイル本体を置く
//   PUT  /admin/parts/<sha256>                   … manifest の断片を置く（本文の sha256 を確かめる）
//   PUT  /admin/releases/<版名>                   … 版を登録する（断片が揃っているか確かめる）
//   POST /admin/releases/<版名>/promote | withdraw | restore
//   GET  /admin/releases?native=<ストアの版>        … 版の一覧
//   GET  /admin/config ・ PUT /admin/config         … 緊急停止・審査中のビルド・beta のビルド・ストアの最新版
// 管理 API は読んでから書く（版の一覧・設定）ので、配信のスクリプトを同時に動かさないこと（運用は 1 人の前提）

import {
	decideCheck,
	decideDelivery,
	isBuild,
	isKeyId,
	isNativeVersion,
	isPlatform,
	isSha256,
	normalizeConfig,
	MISSING_BATCH_LIMIT,
	parseVersion,
	RECENT_RELEASES,
	releaseVisibleTo,
	selectVariants,
	validateRelease,
	type DeviceQuery,
} from './release';
import { logLine, logPath } from './log';
import type { Env, Release, UpdaterConfig } from './types';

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

/**
 * ストアの版 native 向けの版を、新しい方から最大 limit 件（古い順で返す）。
 * extra（端末の今の版など）が範囲の外にあれば、それも読む（取り下げの判定に使う）
 */
async function loadReleases(env: Env, native: string, limit = RECENT_RELEASES, extra: string | null = null): Promise<Release[]> {
	const index = await loadIndex(env, native);
	const versions = index.slice(-limit);
	if (extra != null && index.includes(extra) && !versions.includes(extra)) versions.unshift(extra);
	const releases = await Promise.all(versions.map((v) => loadRelease(env, v)));
	return releases.filter((r): r is Release => r != null);
}

function parseDevice(get: (key: string) => unknown): DeviceQuery | null {
	const platform = get('platform');
	const native = get('native');
	const build = String(get('build') ?? '');
	if (!isPlatform(platform) || !isNativeVersion(native) || !isBuild(build)) return null;
	return { platform, native, build, channel: get('channel') === 'beta' ? 'beta' : 'production' };
}

async function handleCheck(url: URL, env: Env): Promise<Response> {
	const q = url.searchParams;
	const device = parseDevice((key) => q.get(key));
	if (device == null) return json(400, { error: 'bad_request', message: 'platform, native, build are required' });
	const current = q.get('current') || null;
	const [config, releases] = await Promise.all([loadConfig(env), loadReleases(env, device.native, RECENT_RELEASES, current)]);
	const result = decideCheck({ ...device, current }, config, releases);
	console.log(logLine('check', {
		...device,
		current,
		result: result.version ?? 'none',
		reason: result.reason,
		status: result.currentWithdrawn ? 'current-withdrawn' : undefined,
	}));
	return json(200, result);
}

/**
 * manifest を返す。断片（R2 の parts/<sha>.json）を読み込まずにそのままつなげて流す
 * （1 本あたり数 MB あり、Worker の CPU を使わないため）。
 * 応答: { version, session_key, variants, files, bytes, manifest: [...] }
 */
async function handleManifest(request: Request, env: Env): Promise<Response> {
	let body: Record<string, unknown>;
	try {
		body = await request.json();
	} catch {
		return json(400, { error: 'bad_request', message: 'invalid json' });
	}
	const device = parseDevice((key) => body[key]);
	if (device == null) return json(400, { error: 'bad_request', message: 'platform, native, build are required' });
	if (typeof body.version !== 'string' || parseVersion(body.version) == null) {
		return json(400, { error: 'bad_request', message: 'version is required' });
	}
	// /check と同じ判定（緊急停止・審査中のビルド・channel・取り下げ・ストアの版）
	const delivery = decideDelivery(device, await loadConfig(env));
	if (!delivery.allowed) {
		console.log(logLine('manifest', { ...device, version: body.version, status: 403, reason: delivery.reason }));
		return json(403, { error: delivery.reason, version: null });
	}
	const release = await loadRelease(env, body.version);
	if (release == null || !releaseVisibleTo(release, device.native, delivery.beta)) {
		console.log(logLine('manifest', { ...device, version: body.version, status: 404, reason: release == null ? 'unknown-version' : 'not-visible' }));
		return json(404, { error: 'not_found', message: 'no such version for this device' });
	}
	const variants = selectVariants(release, body.variants);
	const refs = [release.shell, ...variants.map((n) => release.variants[n])];
	const objects = await Promise.all(refs.map((ref) => env.BUCKET.get(`parts/${ref.part}.json`)));
	if (objects.some((o) => o == null)) {
		for (const o of objects) await o?.body.cancel();
		console.error(logLine('manifest', { ...device, version: release.version, status: 500, reason: 'part-missing' }));
		return json(500, { error: 'server_error', message: 'manifest part is missing' });
	}
	const files = refs.reduce((n, r) => n + r.files, 0);
	const bytes = refs.reduce((n, r) => n + r.bytes, 0);
	console.log(logLine('manifest', { ...device, version: release.version, status: 200, variants, files, bytes }));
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
			console.error(logLine('manifest-stream', { version: release.version, error: String(error) }));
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
	// 取得は 1 回の更新で数千件あるので、見つからなかったときだけ出す（ハッシュは配る中身の sha256 で、端末に結び付かない）
	if (object == null) {
		console.warn(logLine('file', { status: 404, kind: keyId, sha }));
		return json(404, { error: 'not_found' });
	}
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
	// トークンは 32 文字以上（wrangler.jsonc・CLAUDE.repo.md の手順と同じ）。短いものは設定ミスとみなして管理 API を閉じる
	if (token == null || token.length < 32) return false;
	const header = request.headers.get('Authorization') ?? '';
	return header.startsWith('Bearer ') && timingSafeEqual(header.slice('Bearer '.length), token);
}

/** R2 に無いハッシュ。head を 50 件ずつ並列で調べる（1 回の要求で調べるのは MISSING_BATCH_LIMIT 件まで） */
async function findMissingFiles(env: Env, keyId: string, hashes: string[]): Promise<string[]> {
	const missing: string[] = [];
	for (let i = 0; i < hashes.length; i += 50) {
		const batch = hashes.slice(i, i + 50);
		const heads = await Promise.all(batch.map((h) => env.BUCKET.head(`files/${keyId}/${h}`)));
		batch.forEach((h, j) => { if (heads[j] == null) missing.push(h); });
	}
	return missing;
}

async function saveRelease(env: Env, release: Release): Promise<void> {
	await env.UPDATER.put(`release:${release.version}`, JSON.stringify(release));
	const index = await loadIndex(env, release.native);
	if (!index.includes(release.version)) {
		index.push(release.version);
		await env.UPDATER.put(`releases:${release.native}`, JSON.stringify(index));
	}
}

/** 管理 API の結果を 1 行に出す（トークン・本文は出さない） */
async function handleAdmin(request: Request, url: URL, env: Env, parts: string[]): Promise<Response> {
	const res = await handleAdminInner(request, url, env, parts);
	const level = res.status >= 400 ? 'warn' : 'log';
	// 版の操作（登録・promote・withdraw・restore）は版名も出す（運用の記録。版名は公開物の名前）
	let version: string | undefined;
	try {
		version = parts[1] === 'releases' && parts[2] != null ? decodeURIComponent(parts[2]) : undefined;
	} catch {
		version = undefined;
	}
	console[level](logLine('admin', { method: request.method, path: logPath(url.pathname), version, status: res.status }));
	return res;
}

async function handleAdminInner(request: Request, url: URL, env: Env, parts: string[]): Promise<Response> {
	if (!isAdmin(request, env)) return json(401, { error: 'unauthorized' });
	const [, kind, a, b] = parts; // parts[0] === 'admin'

	if (kind === 'files' && a === 'missing' && request.method === 'POST') {
		const body = (await request.json().catch(() => null)) as { keyId?: unknown; hashes?: unknown } | null;
		if (body == null || !isKeyId(body.keyId) || !Array.isArray(body.hashes)) return json(400, { error: 'bad_request' });
		if (body.hashes.length > MISSING_BATCH_LIMIT) return json(400, { error: 'bad_request', message: `send at most ${MISSING_BATCH_LIMIT} hashes per request` });
		const hashes = [...new Set(body.hashes.filter(isSha256))];
		return json(200, { missing: await findMissingFiles(env, body.keyId, hashes) });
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
		const releases = await loadReleases(env, native, Number.MAX_SAFE_INTEGER);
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
			console.error(logLine('error', { method: request.method, path: logPath(url.pathname), error: String(error) }));
			return json(500, { error: 'server_error' });
		}
	},
};
