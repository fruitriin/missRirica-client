// 差分の配信（Plan 0028 項目 3。ota-publish.mjs publish --reuse-previous --only）の判断。
// 副作用のない純粋関数だけを置き、node --test で確かめる（test/script/ota-partial.test.mjs）。
//
// 差分の配信では、--only に挙げた variant だけを手元の frontends/ から組み、ほかの variant は基準の版（前に配った版）の
// variants[name]（断片・断片の分け方・version・assets）をそのまま写す。R2 のファイルと断片は消さないので、写した参照はそのまま使える。
// シェルの断片の素材（client-assets/・twemoji/・fluent-emoji/）は、基準の版のシェルの断片から項目を引き継ぐ。

import { compareOtaVersions } from '../../src/shell/ota-version.js';

/** シェルの断片のうち、基準の版から引き継ぐ素材のディレクトリ */
export const SHELL_ASSET_DIRS = ['client-assets/', 'twemoji/', 'fluent-emoji/'];

export const isShellAssetPath = (path) => SHELL_ASSET_DIRS.some((dir) => path.startsWith(dir));

/** JSON で表せる値の複製（版のメタデータは JSON なので足りる） */
const clone = (v) => JSON.parse(JSON.stringify(v));

/**
 * 基準の版を選ぶ。releases は GET /admin/releases の一覧（version・channel・withdrawn）。
 * - baseVersion（--base）があればそれ。取り下げ済みなら止める
 * - promote（production に出す。variant-watch はこれ）: 取り下げていない最新の production の版。
 *   それより新しい、取り下げていない beta の版があれば止める（未昇格の beta にだけ入っている variant が production に漏れるため）
 * - それ以外（beta に出す）: 取り下げていない最新の版（beta を含む）
 * @returns {{ version: string } | { error: string }}
 */
export function chooseBaseRelease(releases, { promote, baseVersion = null }) {
	if (baseVersion != null) {
		const hit = releases.find((r) => r.version === baseVersion);
		if (hit == null) return { error: `基準の版 ${baseVersion} が更新サーバーにありません` };
		if (hit.withdrawn) return { error: `基準の版 ${baseVersion} は取り下げ済みです` };
		return { version: hit.version };
	}
	const live = releases.filter((r) => !r.withdrawn).sort((a, b) => compareOtaVersions(a.version, b.version));
	if (!promote) {
		const latest = live.at(-1);
		return latest == null ? { error: '基準にできる版（取り下げていない版）がありません。全量で配ってください' } : { version: latest.version };
	}
	const production = live.filter((r) => r.channel === 'production').at(-1);
	if (production == null) return { error: '基準にできる production の版がありません。全量で配ってください' };
	const newerBeta = live.filter((r) => r.channel !== 'production' && compareOtaVersions(r.version, production.version) > 0);
	if (newerBeta.length > 0) {
		return {
			error: `最新の production の版 ${production.version} より新しい beta の版（${newerBeta.map((r) => r.version).join('・')}）があります。`
				+ 'どちらを土台にするかを --base <版名> で指定してください（beta を土台にすると、その beta にだけ入っている variant も production に出ます）',
		};
	}
	return { version: production.version };
}

/**
 * 基準の版を引き継げるか。引き継げない理由の一覧を返す（空なら引き継げる）
 * @param {object} base GET /admin/releases/<版名> の release
 * @param {{ keyId: string, sessionKey: string | null, buildFormat: number }} now
 */
export function checkBaseRelease(base, { keyId, sessionKey, buildFormat }) {
	const problems = [];
	if (base.withdrawn) problems.push(`基準の版 ${base.version} は取り下げ済み`);
	if (base.keyId !== keyId) problems.push(`鍵が違う（基準の版 ${base.keyId}、今 ${keyId}）。暗号文と署名が合わないので全量で配る`);
	else if ((base.sessionKey ?? null) !== (sessionKey ?? null)) problems.push('セッションの鍵（AES の鍵・IV）が違う。全量で配る');
	if (base.buildFormat !== buildFormat) problems.push(`組み方の版が違う（基準の版 ${base.buildFormat ?? 'なし'}、今 ${buildFormat}）。全量で配る`);
	const noAssets = Object.entries(base.variants ?? {}).filter(([, v]) => v?.assets == null).map(([name]) => name);
	if (noAssets.length > 0) problems.push(`基準の版に variant の起動情報（assets）が無い: ${noAssets.join('・')}（Plan 0028 より前の版。全量で 1 回配って種を作る）`);
	return problems;
}

/**
 * variant の版（meta.json の version。例 2026.12.1-azk.1-ririca.0）の大小。数字の並びを前から比べる。
 * 数字の並びが同じなら 0（文字だけが違うものは比べられないので、古いとはみなさない）
 */
export function compareVariantVersions(a, b) {
	const nums = (v) => String(v).split(/[^0-9]+/).filter((s) => s !== '').map(Number);
	const x = nums(a);
	const y = nums(b);
	for (let i = 0; i < Math.max(x.length, y.length); i++) {
		const d = (x[i] ?? -1) - (y[i] ?? -1);
		if (d !== 0) return d < 0 ? -1 : 1;
	}
	return 0;
}

/**
 * どの variant を手元から取り、どれを引き継ぎ、どれを外すかを決める。
 * @param {{ base: object, only: string[], drop: string[], localVersions: Record<string, string>, allowDowngrade?: boolean }} input
 *   localVersions は手元の frontends/<flavor>/meta.json の version（--only に挙げたもの）
 * @returns {{ inherited: string[], errors: string[] }}
 */
export function planPartial({ base, only, drop, localVersions, allowDowngrade = false }) {
	const errors = [];
	const baseNames = Object.keys(base.variants ?? {});
	if (only.length === 0) errors.push('--reuse-previous には --only <variant,...> が要ります（手元の古い variant で本番を巻き戻さないため）');
	for (const name of only) {
		if (localVersions[name] == null) errors.push(`--only の ${name} が手元の frontends/ にありません`);
		if (drop.includes(name)) errors.push(`${name} が --only と --drop の両方にあります`);
	}
	for (const name of drop) {
		if (!baseNames.includes(name)) errors.push(`--drop の ${name} は基準の版 ${base.version} にありません`);
	}
	for (const name of only) {
		const prev = base.variants?.[name]?.version;
		const next = localVersions[name];
		if (prev == null || next == null) continue;
		if (compareVariantVersions(next, prev) < 0 && !allowDowngrade) {
			errors.push(`${name} の手元の版 ${next} が基準の版の ${prev} より古い（巻き戻すときは --allow-downgrade）`);
		}
	}
	const inherited = baseNames.filter((n) => !only.includes(n) && !drop.includes(n)).sort();
	if (inherited.length + only.length === 0) errors.push('配る variant が 1 本もありません');
	return { inherited, errors };
}

/** build-shell --reuse-from に渡す中身（引き継ぐ variant の ririca-assets.json の項目。quirks は build-shell が付け直す） */
export function reuseFromFor(base, inherited) {
	return {
		base: base.version,
		variants: Object.fromEntries(inherited.map((name) => [name, clone(base.variants[name].assets)])),
	};
}

/** 版のメタデータに載せる variant の起動情報（ririca-assets.json の variants[name] から quirks を除いたもの） */
export function variantAssetsForRelease(entry) {
	const out = clone(entry);
	delete out.quirks;
	return out;
}

/** 基準の版の variants[name] を写す（断片・断片の分け方・version・assets・debugIds） */
export function inheritVariantRef(ref) {
	const out = { part: ref.part, files: ref.files, bytes: ref.bytes, version: ref.version };
	if (ref.commonPart != null) out.commonPart = clone(ref.commonPart);
	if (ref.langParts != null) out.langParts = clone(ref.langParts);
	if (ref.assets != null) out.assets = clone(ref.assets);
	if (typeof ref.debugIds === 'boolean') out.debugIds = ref.debugIds;
	return out;
}

/**
 * manifest の download_url からファイルの鍵の名前と sha256 を読む。
 * 本番（CDN）: https://ririca-cdn.riinswork.space/files/<keyId>/<sha256>、手元（wrangler dev）: http://localhost:8787/files/<sha256>?k=<keyId>
 * @returns {{ keyId: string, sha: string } | null}
 */
export function parseDownloadUrl(url) {
	let u;
	try { u = new URL(url); } catch { return null; }
	let m = /^\/files\/([a-z0-9-]{1,32})\/([0-9a-f]{64})$/.exec(u.pathname);
	if (m != null && u.search === '') return { keyId: m[1], sha: m[2] };
	m = /^\/files\/([0-9a-f]{64})$/.exec(u.pathname);
	const k = u.searchParams.get('k');
	if (m != null && k != null && /^[a-z0-9-]{1,32}$/.test(k)) return { keyId: k, sha: m[1] };
	return null;
}

/** 本家の月次の variant（数字で始まる名前）のうち、いちばん新しいもの（build-shell の client-assets を重ねる順の先頭） */
export function latestUpstream(names) {
	return names.filter((n) => /^\d{4}\./.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1) ?? null;
}

/**
 * シェルの断片の項目に、基準の版のシェルの断片から素材（SHELL_ASSET_DIRS）の項目を合わせる。
 * - 手元で組んだシェル（素材以外）はそのまま使う
 * - 素材は基準の版の項目を土台にし、手元にしかない名前を足す。同じ名前は、絵文字（twemoji・fluent-emoji）は手元を、
 *   client-assets は preferLocalClientAssets（手元に本家の最新の variant がある。全量のときに重ねる順の先頭）のときだけ手元を使う
 * - 引き継ぐ項目の download_url が、今回の送り先と鍵で組んだ URL と違えば止める（本番の CDN と手元の Worker の取り違え・鍵の取り違え）
 * @param {{ localEntries: object[], baseEntries: object[], fileUrl: (keyId: string, sha: string) => string, keyId: string, preferLocalClientAssets: boolean }} input
 *   localEntries は ota-publish の addFile の項目（file_name・file_hash・download_url・file_size・sha）、baseEntries は断片の項目（sha なし）
 * @returns {{ entries: object[], errors: string[], inheritedCount: number }}
 */
export function mergeShellAssetEntries({ localEntries, baseEntries, fileUrl, keyId, preferLocalClientAssets }) {
	const errors = [];
	const merged = new Map();
	for (const e of baseEntries) {
		if (!isShellAssetPath(e.file_name)) continue;
		const parsed = parseDownloadUrl(e.download_url);
		if (parsed == null || fileUrl(keyId, parsed.sha) !== e.download_url) {
			errors.push(`基準の版のシェルの断片の ${e.file_name} の download_url（${e.download_url}）が、今回の送り先・鍵の URL（${fileUrl(keyId, parsed?.sha ?? '<sha256>')}）と違う`);
			continue;
		}
		merged.set(e.file_name, { file_name: e.file_name, file_hash: e.file_hash, download_url: e.download_url, file_size: e.file_size, sha: parsed.sha, inherited: true });
	}
	const inheritedCount = merged.size;
	for (const e of localEntries) {
		if (!isShellAssetPath(e.file_name)) continue;
		const isClientAsset = e.file_name.startsWith('client-assets/');
		if (!merged.has(e.file_name) || !isClientAsset || preferLocalClientAssets) merged.set(e.file_name, e);
	}
	const entries = [...localEntries.filter((e) => !isShellAssetPath(e.file_name)), ...merged.values()]
		.sort((a, b) => (a.file_name < b.file_name ? -1 : a.file_name > b.file_name ? 1 : 0));
	return { entries, errors, inheritedCount };
}

/** manifest の断片の本文（エントリの JSON をカンマでつないだもの）を項目の配列にする */
export function parsePartText(text) {
	const trimmed = String(text).trim();
	return trimmed === '' ? [] : JSON.parse(`[${trimmed}]`);
}
