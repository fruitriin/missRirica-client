// variant-watch が読む外の情報（Sentry の版の不一致・サーバーの /api/meta と nodeinfo・更新サーバーの /check と設定）。Plan 0010 項目 2。
// どれも読むだけ。Sentry は CLI（npx sentry。認証は ~/.config/sentry/cli.db）、更新サーバーの設定は ota-publish.mjs list で読む
import { join } from 'node:path';
import { run } from './proc.mjs';
import { parseMismatchTitle } from './classify.mjs';
import { UPDATER_URL } from './paths.mjs';

const SENTRY_TIMEOUT = 120_000;

function sentry(cwd, args) {
	return run('npx', ['--no-install', 'sentry', ...args], { cwd, timeoutMs: SENTRY_TIMEOUT });
}

function parseJson(text) {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

/**
 * 版の不一致の issue（未解決）を取る。since 以降に届いたもの（lastSeen）だけ
 * @returns {{ ok: boolean, issues: Array<{ shortId: string, title: string, serverVersion: string, count: number, firstSeen: string, lastSeen: string }>, error?: string }}
 */
export function fetchMismatchIssues(cwd, { since }) {
	const days = Math.min(30, Math.max(1, Math.ceil((Date.now() - Date.parse(since)) / 86_400_000)));
	const r = sentry(cwd, ['issue', 'list', '--query', 'is:unresolved kind:version-mismatch', '--period', `${days}d`, '--limit', '200', '--json', '--fields', 'shortId,title,count,firstSeen,lastSeen,status']);
	if (!r.ok) return { ok: false, issues: [], error: (r.stderr || r.stdout).trim().split('\n').slice(-3).join(' ') };
	const data = parseJson(r.stdout)?.data;
	if (!Array.isArray(data)) return { ok: false, issues: [], error: 'Sentry の応答が読めない' };
	const sinceMs = Date.parse(since);
	const issues = data
		.map((i) => ({ ...i, serverVersion: parseMismatchTitle(i.title), count: Number(i.count ?? 0) }))
		.filter((i) => i.serverVersion != null && i.status === 'unresolved' && Date.parse(i.lastSeen ?? '') >= sinceMs);
	return { ok: true, issues };
}

/** issue の server_host のタグの値（多い順、最大 9） */
export function fetchIssueHosts(cwd, shortId) {
	const r = sentry(cwd, ['issue', 'tags', shortId, 'server_host', '--json']);
	if (!r.ok) return [];
	const top = parseJson(r.stdout)?.topValues;
	return Array.isArray(top) ? top.map((t) => t.value).filter((v) => typeof v === 'string' && /^[a-z0-9.-]+(:\d+)?$/i.test(v)) : [];
}

/** Sentry の認証が通るか（1 件だけ読む） */
export function sentryReachable(cwd) {
	const r = sentry(cwd, ['issue', 'list', '--limit', '1', '--period', '1d', '--json', '--fields', 'shortId']);
	return r.ok ? { ok: true } : { ok: false, error: (r.stderr || r.stdout).trim().split('\n').slice(-2).join(' ') };
}

/** issue を版の中で解決する（その版のイベントが届いて release ができるまでは失敗する） */
export function resolveIssueIn(cwd, shortId, release) {
	const r = sentry(cwd, ['issue', 'resolve', shortId, '--in', release]);
	return r.ok ? { ok: true } : { ok: false, error: (r.stderr || r.stdout).trim().split('\n').slice(-2).join(' ') };
}

async function fetchJson(url, init = {}, timeoutMs = 10_000) {
	const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': 'MissRirica-variant-watch', ...(init.headers ?? {}) } });
	if (!res.ok) throw new Error(`${res.status}`);
	return res.json();
}

/** サーバーの /api/meta（公開の API）と nodeinfo の software.name */
export async function fetchServerInfo(host) {
	const out = { host, meta: null, software: null, metaError: null };
	try {
		const meta = await fetchJson(`https://${host}/api/meta`, { method: 'POST', body: '{"detail":false}', headers: { 'content-type': 'application/json' } });
		out.meta = {
			version: typeof meta?.version === 'string' ? meta.version : null,
			repositoryUrl: typeof meta?.repositoryUrl === 'string' ? meta.repositoryUrl : null,
			providesTarball: meta?.providesTarball === true,
			basedMisskeyVersion: typeof meta?.basedMisskeyVersion === 'string' ? meta.basedMisskeyVersion : null,
		};
	} catch (err) {
		out.metaError = `/api/meta: ${err?.message ?? err}`;
	}
	try {
		const index = await fetchJson(`https://${host}/.well-known/nodeinfo`);
		const link = Array.isArray(index?.links) ? index.links.at(-1)?.href : null;
		if (typeof link === 'string' && link.startsWith(`https://${host}/`)) {
			const info = await fetchJson(link);
			if (typeof info?.software?.name === 'string') out.software = info.software.name;
		}
	} catch { /* nodeinfo が無くても分類はできる */ }
	return out;
}

/** 並べて少しずつ実行する */
export async function mapLimit(items, limit, fn) {
	const results = new Array(items.length);
	let next = 0;
	const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (next < items.length) {
			const i = next++;
			results[i] = await fn(items[i], i);
		}
	});
	await Promise.all(workers);
	return results;
}

/** 更新サーバーの /check（公開）。build は審査中の印に当たらない大きな番号を使う */
export async function fetchCheck(platform, native) {
	return fetchJson(`${UPDATER_URL}/check?platform=${platform}&native=${encodeURIComponent(native)}&build=999999`);
}

/**
 * 更新サーバーの設定（管理 API。ota-publish.mjs list の最後の行）。storeVersions・paused を読む
 * @returns {{ ok: boolean, config?: object, releases?: string[], error?: string }}
 */
export function fetchUpdaterConfig(root, native) {
	const r = run(process.execPath, [join(root, 'script', 'ota-publish.mjs'), 'list', '--remote', '--native', native], { cwd: root, timeoutMs: 60_000 });
	if (!r.ok) return { ok: false, error: (r.stderr || r.stdout).trim().split('\n').slice(-2).join(' ') };
	const lines = r.stdout.trim().split('\n');
	const config = parseJson(lines.at(-1));
	if (config == null) return { ok: false, error: '設定の行が読めない' };
	const releases = lines.slice(0, -1).map((l) => l.split('\t')[0]).filter(Boolean);
	return { ok: true, config, releases };
}

/** 各プラットフォームのストアの最新の版（重ねない）。設定に無ければ fallback */
export function storeNatives(config, fallback) {
	const v = [config?.storeVersions?.ios, config?.storeVersions?.android].filter((x) => typeof x === 'string' && /^\d+\.\d+\.\d+$/.test(x));
	const unique = [...new Set(v)];
	return unique.length > 0 ? unique : [fallback];
}
