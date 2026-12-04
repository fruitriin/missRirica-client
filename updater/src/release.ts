// 版の選び方（/check）と、版名・設定の検証。KV や R2 に触らない純粋な関数だけを置く

import { DEFAULT_CONFIG, PLATFORMS, type Channel, type Platform, type Release, type UpdaterConfig } from './types';

/** 版名: <ストアの版>+ota.<YYYYMMDD>.<n>（例 2.0.1+ota.20261204.1） */
const VERSION_RE = /^(\d+\.\d+\.\d+)\+ota\.(\d{8})\.(\d{1,4})$/;
const NATIVE_RE = /^\d+\.\d+\.\d+$/;
/** variant 名（frontends/<flavor> の名前。build-shell の制約と同じく英数字・ドット・ハイフン） */
const VARIANT_RE = /^[A-Za-z0-9][A-Za-z0-9.-]{0,63}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const BUILD_RE = /^[0-9]{1,10}$/;

export function parseVersion(version: string): { native: string; date: string; n: number } | null {
	const m = VERSION_RE.exec(version);
	if (m == null) return null;
	return { native: m[1], date: m[2], n: Number(m[3]) };
}

export const isNativeVersion = (v: unknown): v is string => typeof v === 'string' && NATIVE_RE.test(v);
export const isVariantName = (v: unknown): v is string => typeof v === 'string' && VARIANT_RE.test(v) && !v.includes('..');
export const isSha256 = (v: unknown): v is string => typeof v === 'string' && SHA256_RE.test(v);
export const isBuild = (v: unknown): v is string => typeof v === 'string' && BUILD_RE.test(v);
export const isPlatform = (v: unknown): v is Platform => v === 'ios' || v === 'android';
export const isKeyId = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9-]{1,32}$/.test(v);

/** 保存されている設定を、欠けた項目を補いながら読む */
export function normalizeConfig(raw: unknown): UpdaterConfig {
	const config: UpdaterConfig = structuredClone(DEFAULT_CONFIG);
	if (raw == null || typeof raw !== 'object') return config;
	const r = raw as Record<string, unknown>;
	config.paused = r.paused === true;
	for (const key of ['holdBuilds', 'betaBuilds'] as const) {
		const lists = r[key];
		if (lists == null || typeof lists !== 'object') continue;
		for (const platform of PLATFORMS) {
			const list = (lists as Record<string, unknown>)[platform];
			if (Array.isArray(list)) config[key][platform] = list.map(String).filter(isBuild);
		}
	}
	return config;
}

export interface CheckQuery {
	platform: Platform;
	native: string;
	build: string;
	current: string | null;
	channel: Channel;
}

export interface CheckResult {
	/** 取得してほしい版。無ければ null */
	version: string | null;
	/** null のときの理由（paused / hold / none） */
	reason?: 'paused' | 'hold' | 'none';
	/** 端末の今の版が取り下げられている。version が null なら同梱の版へ戻してほしい */
	currentWithdrawn?: boolean;
	/** variant を選ぶための情報（version を返すときだけ） */
	catalog?: Release['catalog'];
	/** 返した版が受け取った channel（beta の端末に production の版を返すこともある） */
	channel?: Channel;
}

/**
 * /check の判定。releases は ストアの版 query.native 向けの版（古い順）。
 * - 緊急停止中・審査中のビルドには何も返さない
 * - beta の端末（query.channel が beta か、設定の betaBuilds に入っているビルド）は beta と production の最新、
 *   それ以外は production の最新を返す。取り下げた版は飛ばす
 * - 端末の今の版と同じでも version は返す（端末側で比べる。取り下げで古い版へ戻すときも同じ形）
 */
export function decideCheck(query: CheckQuery, config: UpdaterConfig, releases: Release[]): CheckResult {
	const currentRelease = query.current == null ? null : releases.find((r) => r.version === query.current);
	const currentWithdrawn = currentRelease?.withdrawn === true;
	if (config.paused) return { version: null, reason: 'paused', currentWithdrawn };
	if (config.holdBuilds[query.platform].includes(query.build)) return { version: null, reason: 'hold', currentWithdrawn };
	const beta = query.channel === 'beta' || config.betaBuilds[query.platform].includes(query.build);
	for (let i = releases.length - 1; i >= 0; i--) {
		const release = releases[i];
		if (release.withdrawn || release.native !== query.native) continue;
		if (!beta && release.channel !== 'production') continue;
		return { version: release.version, catalog: release.catalog, channel: beta ? 'beta' : 'production', currentWithdrawn };
	}
	return { version: null, reason: 'none', currentWithdrawn };
}

/**
 * /manifest で返す variant を決める。版に無い名前は捨て、重複を除く。
 * 1 つも残らなければ版の既定（catalog.default）を入れる（シェルが起動できる最低限）
 */
export function selectVariants(release: Release, requested: unknown): string[] {
	const names = Array.isArray(requested) ? requested.filter(isVariantName) : [];
	const picked = [...new Set(names)].filter((n) => release.variants[n] != null).sort();
	if (picked.length === 0 && release.variants[release.catalog.default] != null) picked.push(release.catalog.default);
	return picked;
}

/** 管理 API で受け取った版のメタデータを検証する。問題があれば理由を返す */
export function validateRelease(raw: unknown): { release: Release } | { error: string } {
	if (raw == null || typeof raw !== 'object') return { error: 'release must be an object' };
	const r = raw as Release;
	const parsed = parseVersion(r.version);
	if (parsed == null) return { error: `invalid version: ${String(r.version)}` };
	if (r.native !== parsed.native) return { error: `native (${String(r.native)}) does not match version` };
	if (r.channel !== 'beta' && r.channel !== 'production') return { error: 'channel must be beta or production' };
	if (!isKeyId(r.keyId)) return { error: 'invalid keyId' };
	if (r.keyId !== 'plain' && (typeof r.sessionKey !== 'string' || !r.sessionKey.includes(':'))) return { error: 'sessionKey required' };
	const checkPart = (p: unknown) => p != null && typeof p === 'object' && isSha256((p as { part?: unknown }).part);
	if (!checkPart(r.shell)) return { error: 'invalid shell part' };
	if (r.variants == null || typeof r.variants !== 'object') return { error: 'variants must be an object' };
	for (const [name, v] of Object.entries(r.variants)) {
		if (!isVariantName(name) || !checkPart(v)) return { error: `invalid variant: ${name}` };
	}
	if (r.catalog == null || typeof r.catalog.default !== 'string' || r.variants[r.catalog.default] == null) {
		return { error: 'catalog.default must be one of variants' };
	}
	return {
		release: {
			version: r.version,
			native: r.native,
			channel: r.channel,
			withdrawn: r.withdrawn === true,
			publishedAt: typeof r.publishedAt === 'string' ? r.publishedAt : new Date().toISOString(),
			keyId: r.keyId,
			sessionKey: r.keyId === 'plain' ? null : r.sessionKey,
			shell: r.shell,
			variants: r.variants,
			catalog: r.catalog,
		},
	};
}
