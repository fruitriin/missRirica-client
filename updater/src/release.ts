// 版の選び方（/check）と、版名・設定の検証。KV や R2 に触らない純粋な関数だけを置く

import { DEFAULT_CONFIG, PLATFORMS, STORE_URLS, type Channel, type PartRef, type Platform, type Release, type ReleaseSummary, type ShellRef, type StoreInfo, type UpdaterConfig, type VariantAssets } from './types';

/**
 * 版名（シェルの src/shell/ota-version.js と同じ規則。テストに同じ例を通して揃える）:
 * - 古い形: <ストアの版>+ota.<YYYYMMDD>.<連番>（例 2.0.1+ota.20261204.1。2026-12-17 まで）
 * - 新しい形: <ストアの版>+ota.<n>.<m>（例 2.0.6+ota.3.2。n はシェルの更新、m はフォーク・バージョンの更新。Plan 0024）
 * 古い形の日付は 8 桁、新しい形の n・m は 6 桁までなので取り違えない
 */
const DATE_VERSION_RE = /^(\d+\.\d+\.\d+)\+ota\.(\d{8})\.(\d{1,4})$/;
const REV_VERSION_RE = /^(\d+\.\d+\.\d+)\+ota\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const NATIVE_RE = /^\d+\.\d+\.\d+$/;
/** variant 名（frontends/<flavor> の名前。build-shell の制約と同じく英数字・ドット・ハイフン） */
const VARIANT_RE = /^[A-Za-z0-9][A-Za-z0-9.-]{0,63}$/;
/** 同梱・配信する言語コード（例: ja-JP, en-US, ja-KS） */
const LANG_RE = /^[a-z]{2,3}-[A-Z]{2,3}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const BUILD_RE = /^[0-9]{1,10}$/;

export type ParsedVersion =
	| { native: string; form: 'date'; date: string; seq: number }
	| { native: string; form: 'rev'; n: number; m: number };

export function parseVersion(version: unknown): ParsedVersion | null {
	if (typeof version !== 'string') return null;
	let m = DATE_VERSION_RE.exec(version);
	if (m != null) return { native: m[1], form: 'date', date: m[2], seq: Number(m[3]) };
	m = REV_VERSION_RE.exec(version);
	if (m != null) return { native: m[1], form: 'rev', n: Number(m[2]), m: Number(m[3]) };
	return null;
}

export const isNativeVersion = (v: unknown): v is string => typeof v === 'string' && NATIVE_RE.test(v);
export const isVariantName = (v: unknown): v is string => typeof v === 'string' && VARIANT_RE.test(v) && !v.includes('..');
export const isLangCode = (v: unknown): v is string => typeof v === 'string' && LANG_RE.test(v);
export const isSha256 = (v: unknown): v is string => typeof v === 'string' && SHA256_RE.test(v);
export const isBuild = (v: unknown): v is string => typeof v === 'string' && BUILD_RE.test(v);
export const isPlatform = (v: unknown): v is Platform => v === 'ios' || v === 'android';
export const isKeyId = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9-]{1,32}$/.test(v);

/** /check・/manifest で KV から読む版の数（新しい方から）。これより古い版は配らない */
export const RECENT_RELEASES = 10;
/** /admin/files/missing で 1 回に受け付けるハッシュの数（R2 の head を 50 件ずつ並列で調べる） */
export const MISSING_BATCH_LIMIT = 200;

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
	const store = r.storeVersions;
	if (store != null && typeof store === 'object') {
		for (const platform of PLATFORMS) {
			const v = (store as Record<string, unknown>)[platform];
			if (isNativeVersion(v)) config.storeVersions[platform] = v;
		}
	}
	return config;
}

/** /check の応答に載せるストアの最新版。設定されていなければ null（応答に store を載せない） */
export function storeFor(config: UpdaterConfig, platform: Platform): StoreInfo | null {
	const version = config.storeVersions[platform];
	return version == null ? null : { version, url: STORE_URLS[platform] };
}

/** 端末の情報（/check と /manifest の両方で受け取る） */
export interface DeviceQuery {
	platform: Platform;
	native: string;
	build: string;
	channel: Channel;
}

export interface CheckQuery extends DeviceQuery {
	current: string | null;
}

/**
 * この端末に配ってよいかと、beta として扱うか。/check と /manifest で同じ判定を使う
 * - 緊急停止中・審査中のビルドには配らない
 * - beta の端末 = query.channel が beta か、設定の betaBuilds に入っているビルド
 */
export function decideDelivery(query: DeviceQuery, config: UpdaterConfig): { allowed: false; reason: 'paused' | 'hold' } | { allowed: true; beta: boolean } {
	if (config.paused) return { allowed: false, reason: 'paused' };
	if (config.holdBuilds[query.platform].includes(query.build)) return { allowed: false, reason: 'hold' };
	return { allowed: true, beta: query.channel === 'beta' || config.betaBuilds[query.platform].includes(query.build) };
}

/** この端末がこの版を受け取れるか（ストアの版が同じで、取り下げられておらず、beta の版なら beta の端末） */
export function releaseVisibleTo(release: ReleaseSummary, native: string, beta: boolean): boolean {
	return !release.withdrawn && release.native === native && (beta || release.channel === 'production');
}

export interface CheckResult {
	/** 取得してほしい版。無ければ null */
	version: string | null;
	/** null のときの理由（paused / hold / none） */
	reason?: 'paused' | 'hold' | 'none';
	/** 端末の今の版が取り下げられている。version が null なら同梱の版へ戻してほしい */
	currentWithdrawn?: boolean;
	/** variant を選ぶための情報（version を返すときだけ） */
	catalog?: ReleaseSummary['catalog'];
	/** 返した版が受け取った channel（beta の端末に production の版を返すこともある） */
	channel?: Channel;
	/**
	 * ストアで公開中の最新版（設定されているときだけ）。OTA の配信とは別の情報なので、緊急停止中・審査中のビルドにも返す。
	 * 端末の版との比較はシェルが行う（このビルドの版より新しいかどうか）
	 */
	store?: StoreInfo;
}

/**
 * /check の判定。releases は ストアの版 query.native 向けの版（古い順。新しい方から最大 RECENT_RELEASES 件と端末の今の版）。
 * - 緊急停止中・審査中のビルドには何も返さない
 * - beta の端末（query.channel が beta か、設定の betaBuilds に入っているビルド）は beta と production の最新、
 *   それ以外は production の最新を返す。取り下げた版は飛ばす
 * - 端末の今の版と同じでも version は返す（端末側で比べる。取り下げで古い版へ戻すときも同じ形）
 * - ストアの最新版が設定されていれば store を付ける（緊急停止中・審査中のビルドにも）
 */
export function decideCheck(query: CheckQuery, config: UpdaterConfig, releases: ReleaseSummary[]): CheckResult {
	const store = storeFor(config, query.platform);
	const result = decideRelease(query, config, releases);
	return store == null ? result : { ...result, store };
}

/**
 * 同じストアの版の中での版名の順（a が古ければ負）。古い形 < 新しい形。古い形どうしは (日付, 連番)、新しい形どうしは (n, m) の数値。
 * そのまま数字で比べると古い形の日付（20261217）が新しい形の n より大きく見え、新しい形の版が最新に選ばれなくなる（Plan 0024 項目 2）
 */
export function compareVersions(a: string, b: string): number {
	const pa = parseVersion(a);
	const pb = parseVersion(b);
	if (pa == null || pb == null) {
		if (pa == null && pb == null) return a.localeCompare(b);
		return pa == null ? -1 : 1;
	}
	if (pa.form !== pb.form) return pa.form === 'date' ? -1 : 1;
	if (pa.form === 'date' && pb.form === 'date') return pa.date !== pb.date ? pa.date.localeCompare(pb.date) : pa.seq - pb.seq;
	if (pa.form === 'rev' && pb.form === 'rev') return pa.n !== pb.n ? pa.n - pb.n : pa.m - pb.m;
	return 0;
}

function decideRelease(query: CheckQuery, config: UpdaterConfig, releases: ReleaseSummary[]): CheckResult {
	const currentRelease = query.current == null ? null : releases.find((r) => r.version === query.current);
	const currentWithdrawn = currentRelease?.withdrawn === true;
	const delivery = decideDelivery(query, config);
	if (!delivery.allowed) return { version: null, reason: delivery.reason, currentWithdrawn };
	const sorted = releases.slice().sort((a, b) => compareVersions(a.version, b.version));
	for (let i = sorted.length - 1; i >= 0; i--) {
		const release = sorted[i];
		if (!releaseVisibleTo(release, query.native, delivery.beta)) continue;
		return { version: release.version, catalog: release.catalog, channel: delivery.beta ? 'beta' : 'production', currentWithdrawn };
	}
	return { version: null, reason: 'none', currentWithdrawn };
}

/**
 * /check 用のスナップショット（recent:<ストアの版>）に置く要約。/check（decideCheck）が読む項目だけを残す（Plan 0028 項目 1）。
 * 断片の分け方・assets を落とすので、版 1 件が約 53KB から catalog の大きさ（数 KB）になる。古い形の全項目入りの要素も同じ形に直す
 */
export function summarizeRelease(release: ReleaseSummary): ReleaseSummary {
	return {
		version: release.version,
		native: release.native,
		channel: release.channel,
		withdrawn: release.withdrawn === true,
		catalog: release.catalog,
	};
}

/**
 * /manifest で返す variant を決める。版に無い名前は捨て、重複を除く。
 * 1 つも残らなければ版の既定（catalog.default）を入れる（シェルが起動できる最低限）
 */
export function selectVariants(release: Release, requested: unknown): string[] {
	const names = Array.isArray(requested) ? requested.filter(isVariantName) : [];
	const picked = [...new Set(names)].filter((n) => Object.hasOwn(release.variants, n)).sort();
	if (picked.length === 0 && Object.hasOwn(release.variants, release.catalog.default)) picked.push(release.catalog.default);
	return picked;
}

/**
 * /manifest で連結する断片を決める。
 * - requestedLangs が未指定・空のときは従来の全言語入り断片を返す（2.0.2・2.0.3 シェルとの後方互換）
 * - requestedLangs が指定され、variant に langParts があるときは共通断片＋要求言語だけを返す
 *   （要求言語が 1 つも一致しないときは ja-JP → en-US → 先頭言語にフォールバックし、0 言語を防ぐ）
 * - 要求言語が variant の全言語をカバーする場合は結合済みの従来断片 1 つを使い R2 読み出しを減らす
 */
export function selectManifestParts(
	release: Release,
	variants: string[],
	requestedLangs: unknown,
): { refs: PartRef[]; langs: string[] | null } {
	const wanted = Array.isArray(requestedLangs) ? [...new Set(requestedLangs.filter(isLangCode))].sort() : [];
	if (wanted.length === 0) {
		return { refs: [release.shell, ...variants.map((n) => release.variants[n])], langs: null };
	}
	const refs: PartRef[] = [release.shell];
	const includedLangs = new Set<string>();
	let usedLangSplit = false;
	for (const name of variants) {
		const vr = release.variants[name];
		const availLangs = vr.langParts != null ? Object.keys(vr.langParts).sort() : [];
		if (availLangs.length === 0) {
			refs.push(vr);
			continue;
		}
		usedLangSplit = true;
		let matched = wanted.filter((l) => Object.hasOwn(vr.langParts!, l));
		if (matched.length === 0) {
			matched = Object.hasOwn(vr.langParts!, 'ja-JP')
				? ['ja-JP']
				: Object.hasOwn(vr.langParts!, 'en-US')
					? ['en-US']
					: [availLangs[0]];
		}
		for (const l of matched) includedLangs.add(l);
		if (matched.length === availLangs.length) {
			refs.push(vr);
		} else {
			if (vr.commonPart != null) refs.push(vr.commonPart);
			for (const l of matched) refs.push(vr.langParts![l]);
		}
	}
	return { refs, langs: usedLangSplit ? [...includedLangs].sort() : null };
}

/** 版が参照するすべての R2 断片ハッシュ（重複なし）を返す */
export function collectReleasePartHashes(release: Release): string[] {
	const hashes = new Set<string>([release.shell.part]);
	for (const vr of Object.values(release.variants)) {
		hashes.add(vr.part);
		if (vr.commonPart != null) hashes.add(vr.commonPart.part);
		if (vr.langParts != null) {
			for (const lp of Object.values(vr.langParts)) hashes.add(lp.part);
		}
	}
	return [...hashes];
}

const isNonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isStringList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string' && x !== '');

/** variant の起動情報（assets）を検証する。形が違えば null */
export function parseVariantAssets(raw: unknown): VariantAssets | null {
	if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const a = raw as Record<string, unknown>;
	if (typeof a.version !== 'string' || a.version === '' || typeof a.clientEntry !== 'string' || a.clientEntry === '') return null;
	if (!isStringList(a.css) || !Array.isArray(a.langs) || !a.langs.every(isLangCode)) return null;
	if (a.clientAssets !== undefined && !isStringList(a.clientAssets)) return null;
	return {
		version: a.version,
		clientEntry: a.clientEntry,
		css: [...a.css],
		langs: [...(a.langs as string[])],
		...(a.clientAssets !== undefined ? { clientAssets: [...(a.clientAssets as string[])] } : {}),
	};
}

/** 管理 API で受け取った版のメタデータを検証する。問題があれば理由を返す */
export function validateRelease(raw: unknown): { release: Release } | { error: string } {
	if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'release must be an object' };
	const r = raw as Release;
	const parsed = parseVersion(r.version);
	if (parsed == null) return { error: `invalid version: ${String(r.version)}` };
	if (r.native !== parsed.native) return { error: `native (${String(r.native)}) does not match version` };
	if (r.channel !== 'beta' && r.channel !== 'production') return { error: 'channel must be beta or production' };
	if (!isKeyId(r.keyId)) return { error: 'invalid keyId' };
	if (r.keyId !== 'plain' && (typeof r.sessionKey !== 'string' || !r.sessionKey.includes(':'))) return { error: 'sessionKey required' };
	const parsePart = (p: unknown): { part: string; files: number; bytes: number } | null => {
		if (p == null || typeof p !== 'object' || Array.isArray(p)) return null;
		const o = p as { part?: unknown; files?: unknown; bytes?: unknown };
		if (!isSha256(o.part) || !isNonNegInt(o.files) || !isNonNegInt(o.bytes)) return null;
		return { part: o.part, files: o.files, bytes: o.bytes };
	};
	const shellPart = parsePart(r.shell);
	if (shellPart == null || shellPart.files === 0) return { error: 'invalid shell part' };
	// シェルの指紋（次の採番で比べる。Plan 0024）。無い release（古い配信のスクリプト）も受け付ける
	const shellHash = (r.shell as { hash?: unknown }).hash;
	if (shellHash !== undefined && !isSha256(shellHash)) return { error: 'invalid shell hash' };
	const shell: ShellRef = { ...shellPart, ...(shellHash !== undefined ? { hash: shellHash } : {}) };
	if (r.variants == null || typeof r.variants !== 'object' || Array.isArray(r.variants)) return { error: 'variants must be an object' };
	const variants: Release['variants'] = {};
	for (const [name, v] of Object.entries(r.variants)) {
		const part = parsePart(v);
		const vrRaw = v as { version?: unknown; commonPart?: unknown; langParts?: unknown; assets?: unknown; debugIds?: unknown } | null;
		const ver = vrRaw?.version;
		if (!isVariantName(name) || part == null || part.files === 0 || typeof ver !== 'string' || ver === '') {
			return { error: `invalid variant: ${name}` };
		}
		let commonPart: PartRef | undefined;
		if (vrRaw?.commonPart !== undefined) {
			const parsedCommon = parsePart(vrRaw.commonPart);
			if (parsedCommon == null || parsedCommon.files === 0) return { error: `invalid commonPart: ${name}` };
			commonPart = parsedCommon;
		}
		let langParts: Record<string, PartRef> | undefined;
		if (vrRaw?.langParts !== undefined) {
			if (vrRaw.langParts == null || typeof vrRaw.langParts !== 'object' || Array.isArray(vrRaw.langParts)) {
				return { error: `invalid langParts: ${name}` };
			}
			const parsedLangs: Record<string, PartRef> = {};
			for (const [lang, lp] of Object.entries(vrRaw.langParts as Record<string, unknown>)) {
				const parsedLp = parsePart(lp);
				if (!isLangCode(lang) || parsedLp == null || parsedLp.files === 0) {
					return { error: `invalid langPart: ${name}/${lang}` };
				}
				parsedLangs[lang] = parsedLp;
			}
			if (Object.keys(parsedLangs).length > 0) langParts = parsedLangs;
		}
		if (langParts !== undefined) {
			const splitFiles = (commonPart?.files ?? 0) + Object.values(langParts).reduce((n, p) => n + p.files, 0);
			const splitBytes = (commonPart?.bytes ?? 0) + Object.values(langParts).reduce((n, p) => n + p.bytes, 0);
			if (splitFiles !== part.files || splitBytes !== part.bytes) {
				return { error: `split part totals mismatch: ${name}` };
			}
		}
		let assets: VariantAssets | undefined;
		if (vrRaw?.assets !== undefined) {
			const parsedAssets = parseVariantAssets(vrRaw.assets);
			// 版の名乗りが食い違う assets は、引き継いだ先で版の不一致の判定を狂わせるので受け付けない
			if (parsedAssets == null || parsedAssets.version !== ver) return { error: `invalid assets: ${name}` };
			assets = parsedAssets;
		}
		if (vrRaw?.debugIds !== undefined && typeof vrRaw.debugIds !== 'boolean' && vrRaw.debugIds !== 'no-maps') return { error: `invalid debugIds: ${name}` };
		variants[name] = {
			...part,
			version: ver,
			...(commonPart !== undefined ? { commonPart } : {}),
			...(langParts !== undefined ? { langParts } : {}),
			...(assets !== undefined ? { assets } : {}),
			...(typeof vrRaw?.debugIds === 'boolean' || vrRaw?.debugIds === 'no-maps' ? { debugIds: vrRaw.debugIds as boolean | 'no-maps' } : {}),
		};
	}
	if (r.catalog == null || typeof r.catalog !== 'object' || Array.isArray(r.catalog)
		|| typeof r.catalog.default !== 'string' || !Object.hasOwn(variants, r.catalog.default)) {
		return { error: 'catalog.default must be one of variants' };
	}
	if (r.catalog.variants == null || typeof r.catalog.variants !== 'object' || Array.isArray(r.catalog.variants)) {
		return { error: 'catalog.variants must be an object' };
	}
	const catalogVariants: Record<string, string> = {};
	for (const [name, ver] of Object.entries(r.catalog.variants)) {
		if (!isVariantName(name) || typeof ver !== 'string') return { error: `invalid catalog variant: ${name}` };
		catalogVariants[name] = ver;
	}
	const buildFormat = (r as { buildFormat?: unknown }).buildFormat;
	if (buildFormat !== undefined && (!isNonNegInt(buildFormat) || buildFormat === 0)) return { error: 'invalid buildFormat' };
	const catalog: Release['catalog'] = {
		default: r.catalog.default,
		variants: catalogVariants,
		...(r.catalog.variantRules !== undefined ? { variantRules: r.catalog.variantRules } : {}),
		...(r.catalog.signedRules !== undefined ? { signedRules: r.catalog.signedRules } : {}),
	};
	return {
		release: {
			version: r.version,
			native: r.native,
			channel: r.channel,
			withdrawn: r.withdrawn === true,
			publishedAt: typeof r.publishedAt === 'string' ? r.publishedAt : new Date().toISOString(),
			keyId: r.keyId,
			sessionKey: r.keyId === 'plain' ? null : r.sessionKey,
			shell,
			variants,
			catalog,
			...(buildFormat !== undefined ? { buildFormat } : {}),
		},
	};
}
