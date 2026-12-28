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
 * 止めるときの code: 'no-base'（基準にできる版が無い。全量で配る）・'newer-beta'（--base で選ぶ）・'base-not-found'・'base-withdrawn'（--base の誤り）
 * @returns {{ version: string } | { error: string, code: 'no-base' | 'newer-beta' | 'base-not-found' | 'base-withdrawn' }}
 */
export function chooseBaseRelease(releases, { promote, baseVersion = null }) {
	if (baseVersion != null) {
		const hit = releases.find((r) => r.version === baseVersion);
		if (hit == null) return { error: `基準の版 ${baseVersion} が更新サーバーにありません`, code: 'base-not-found' };
		if (hit.withdrawn) return { error: `基準の版 ${baseVersion} は取り下げ済みです`, code: 'base-withdrawn' };
		return { version: hit.version };
	}
	const live = releases.filter((r) => !r.withdrawn).sort((a, b) => compareOtaVersions(a.version, b.version));
	if (!promote) {
		const latest = live.at(-1);
		return latest == null ? { error: '基準にできる版（取り下げていない版）がありません。全量で配ってください', code: 'no-base' } : { version: latest.version };
	}
	const production = live.filter((r) => r.channel === 'production').at(-1);
	if (production == null) return { error: '基準にできる production の版がありません。全量で配ってください', code: 'no-base' };
	const newerBeta = live.filter((r) => r.channel !== 'production' && compareOtaVersions(r.version, production.version) > 0);
	if (newerBeta.length > 0) {
		return {
			error: `最新の production の版 ${production.version} より新しい beta の版（${newerBeta.map((r) => r.version).join('・')}）があります。`
				+ 'どちらを土台にするかを --base <版名> で指定してください（beta を土台にすると、その beta にだけ入っている variant も production に出ます）',
			code: 'newer-beta',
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
 * variant の版（meta.json の version。例 2026.12.1-azk.1-ririca.0）の大小。-1・0・1、比べられなければ null（古いとはみなさない）。
 * - `+<sha>`（calckey 系の build metadata）は大小に使わない。ほかが同じで sha だけが違えば null
 * - 末尾の `-ririca.<N>` は、ほかが同じときだけ比べる
 * - 本体の版（2026.12.1）を数字で比べ、同じなら `-` の後ろ（fork の印や prerelease）を比べる。
 *   alpha・beta・rc・pre は印の無い正式版より前とする（2026.12.0-beta.1 < 2026.12.0）。
 *   印の文字が同じもの（azk.1 と azk.2）は数字の並びで比べ、文字が違うもの（mhq.4a と mhq.5）は null
 */
export function compareVariantVersions(a, b) {
	const parse = (v) => {
		let s = String(v);
		const plus = s.indexOf('+');
		const build = plus >= 0 ? s.slice(plus + 1) : '';
		if (plus >= 0) s = s.slice(0, plus);
		const rm = /-ririca\.(\d+)$/.exec(s);
		const ririca = rm != null ? Number(rm[1]) : -1;
		if (rm != null) s = s.slice(0, rm.index);
		const dash = s.indexOf('-');
		return { core: (dash >= 0 ? s.slice(0, dash) : s).split('.'), tail: dash >= 0 ? s.slice(dash + 1) : '', ririca, build };
	};
	const cmpNums = (x, y) => {
		for (let i = 0; i < Math.max(x.length, y.length); i++) {
			const d = (x[i] ?? -1) - (y[i] ?? -1);
			if (Number.isNaN(d)) return null;
			if (d !== 0) return d < 0 ? -1 : 1;
		}
		return 0;
	};
	const nums = (t) => t.split(/[^0-9]+/).filter((n) => n !== '').map(Number);
	const isPre = (t) => /^(alpha|beta|rc|pre)/i.test(t);
	const x = parse(a);
	const y = parse(b);
	const core = cmpNums(x.core.map(Number), y.core.map(Number));
	if (core !== 0) return core;
	let tail;
	if (x.tail === y.tail) tail = 0;
	else if (x.tail === '' && isPre(y.tail)) tail = 1;
	else if (y.tail === '' && isPre(x.tail)) tail = -1;
	else if (x.tail !== '' && y.tail !== '' && x.tail.replace(/[0-9.]+/g, '') === y.tail.replace(/[0-9.]+/g, '')) tail = cmpNums(nums(x.tail), nums(y.tail));
	else tail = null;
	if (tail !== 0) return tail;
	if (x.ririca !== y.ririca) return x.ririca < y.ririca ? -1 : 1;
	return x.build === y.build ? 0 : null;
}

/**
 * 全量の配信で、最新の production の版にあって手元に無い variant（配ると本番から消える）。
 * releases は GET /admin/releases の一覧（version・channel・withdrawn・variants〔名前の配列〕）
 * @returns {{ reference: string | null, missing: string[] }}
 */
export function missingFromLatestProduction(releases, localNames) {
	const production = releases.filter((r) => !r.withdrawn && r.channel === 'production')
		.sort((a, b) => compareOtaVersions(a.version, b.version)).at(-1);
	if (production == null) return { reference: null, missing: [] };
	return { reference: production.version, missing: (production.variants ?? []).filter((n) => !localNames.includes(n)).sort() };
}

/**
 * 差分の配信で --base に最新の production より古い版を選んだとき、最新の production から古くなる・消える variant
 * （--promote のときに確かめる。古い基準の版を土台にすると、引き継ぐ variant が黙って巻き戻るため）
 * @param {{ releases: object[], base: object, only: string[], drop: string[] }} input
 * @returns {string[]} 理由の一覧（空なら問題なし）
 */
export function regressionsFromLatestProduction({ releases, base, only, drop }) {
	const production = releases.filter((r) => !r.withdrawn && r.channel === 'production')
		.sort((a, b) => compareOtaVersions(a.version, b.version)).at(-1);
	if (production == null || production.version === base.version) return [];
	const out = [];
	for (const [name, info] of Object.entries(production.variantInfo ?? {})) {
		if (only.includes(name) || drop.includes(name)) continue;
		const prev = base.variants?.[name]?.version;
		if (prev == null) out.push(`${name} は最新の production の版 ${production.version} にあり、基準の版 ${base.version} に無い（配ると消える）`);
		else if (info?.version != null && compareVariantVersions(prev, info.version) < 0) out.push(`${name} が最新の production の版 ${production.version} の ${info.version} から ${prev} に戻る`);
	}
	return out;
}

/** --only に書くと「手元から取る variant は 0 本」の意味になる値（シェルだけ・variant-rules.json だけ・--drop だけの差分の配信） */
export const ONLY_NONE = 'none';

/**
 * --only の値（カンマ区切りを分けたもの）を読む。`none` は単独のときだけ「手元から取らない」とする
 * @param {string[]} list
 * @returns {{ only: string[], noLocal: boolean, error: string | null }}
 */
export function parseOnlyList(list) {
	if (!list.includes(ONLY_NONE)) return { only: list, noLocal: false, error: null };
	if (list.length > 1) return { only: [], noLocal: true, error: `--only ${ONLY_NONE} とほかの variant は一緒に挙げられません（${list.join(',')}）` };
	return { only: [], noLocal: true, error: null };
}

/**
 * --only の variant のうち、手元の版が基準の版より古いもの（比べられないものは含めない）
 * @param {{ base: object, only: string[], localVersions: Record<string, string> }} input
 * @returns {{ name: string, prev: string, next: string }[]}
 */
export function downgradedVariants({ base, only, localVersions }) {
	const out = [];
	for (const name of only) {
		const prev = base.variants?.[name]?.version;
		const next = localVersions[name];
		if (prev == null || next == null) continue;
		if (compareVariantVersions(next, prev) < 0) out.push({ name, prev, next });
	}
	return out;
}

/**
 * どの variant を手元から取り、どれを引き継ぎ、どれを外すかを決める。
 * @param {{ base: object, only: string[], drop: string[], localVersions: Record<string, string>, allowDowngrade?: boolean, noLocal?: boolean }} input
 *   localVersions は手元の frontends/<flavor>/meta.json の version（--only に挙げたもの）。
 *   noLocal は --only none（手元から 1 本も取らない。only は空）
 * @returns {{ inherited: string[], errors: string[] }}
 */
export function planPartial({ base, only, drop, localVersions, allowDowngrade = false, noLocal = false }) {
	const errors = [];
	const baseNames = Object.keys(base.variants ?? {});
	if (noLocal && only.length > 0) errors.push(`--only ${ONLY_NONE} とほかの variant は一緒に挙げられません`);
	if (only.length === 0 && !noLocal) errors.push(`--reuse-previous には --only <variant,...> が要ります（手元の古い variant で本番を巻き戻さないため。手元から 1 本も取らないときは --only ${ONLY_NONE}）`);
	for (const name of only) {
		if (localVersions[name] == null) errors.push(`--only の ${name} が手元の frontends/ にありません`);
		if (drop.includes(name)) errors.push(`${name} が --only と --drop の両方にあります`);
	}
	for (const name of drop) {
		if (!baseNames.includes(name)) errors.push(`--drop の ${name} は基準の版 ${base.version} にありません`);
	}
	if (!allowDowngrade) {
		for (const { name, prev, next } of downgradedVariants({ base, only, localVersions })) {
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
	if (typeof ref.debugIds === 'boolean' || ref.debugIds === 'no-maps') out.debugIds = ref.debugIds;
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

/**
 * 手元から取る variant のうち、Sentry の Debug ID が欠けているもの（--sentry・--require-debug-ids のときに止める。Plan 0028 項目 4）。
 * states は variant ごとの debugIdsState（true・false・'no-maps'）。'no-maps'（ソースマップを作らない variant）は通す
 * @param {string[]} names
 * @param {Record<string, boolean | 'no-maps'>} states
 * @returns {string[]}
 */
export function namesMissingDebugIds(names, states) {
	return names.filter((name) => states[name] === false);
}

/**
 * Sentry にソースマップを上げる variant（ota-publish の「4. Sentry のソースマップ」）。
 * ソースマップを作らない variant（'no-maps'）と、組んだ結果にマップのディレクトリが無い variant は upload-sourcemaps.mjs に渡さない
 * （渡すと「マップ付きでビルドされていません」で終了コード 1 になる）。
 * @param {{ names: string[], states: Record<string, boolean | 'no-maps'>, hasMapsDir: (name: string) => boolean }} input
 * @returns {{ targets: string[], skipped: { name: string, reason: 'no-maps' | 'no-dir' }[] }}
 */
export function sourcemapUploadTargets({ names, states, hasMapsDir }) {
	const targets = [];
	const skipped = [];
	for (const name of names) {
		if (states[name] === 'no-maps') skipped.push({ name, reason: 'no-maps' });
		else if (!hasMapsDir(name)) skipped.push({ name, reason: 'no-dir' });
		else targets.push(name);
	}
	return { targets, skipped };
}
