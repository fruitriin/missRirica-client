// frontend variant の選び方（Plan 0009・Plan 0017 項目 7）。
// 判定の表（どの版の文字列にどの variant を当てるか）はコードに持たず、ririca-assets.json の
// variantRules（元は script/variant-rules.json）から受け取る。fork を足すときは表に行を足すだけで済む。
// launcher.js と、node のテスト（test/shell/）の両方から読む

/** 本家系の variant（数字始まりの名前。例 2026.11.1）を版の順に並べる */
export function upstreamVariants(names) {
	return names
		.filter((n) => /^\d{4}\./.test(n))
		.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/** 表の 1 行の正規表現。壊れた行は null（その行を飛ばす） */
function ruleRegExp(rule) {
	if (rule == null || typeof rule.match !== 'string' || typeof rule.variant !== 'string') return null;
	try {
		return new RegExp(rule.match);
	} catch {
		return null;
	}
}

/**
 * インスタンスの version 文字列から variant を選ぶ。
 * @param {string | null | undefined} versionString 接続先の /api/meta の version
 * @param {Array<{ match: string, variant: string }> | undefined} rules 判定の表（上から順に見る）
 * @param {string[]} names 選べる variant の名前
 * @returns {string | null}
 * - 表の行の match が当たれば、その variant（names に無ければ本家系の最新）
 * - どれにも当たらなければ、本家系から版の月が一番近いもの（同点なら古い方）
 * - version が無ければ本家系の最新
 */
export function recommendVariant(versionString, rules, names) {
	const upstream = upstreamVariants(names);
	const latestUpstream = upstream.at(-1) ?? null;
	if (typeof versionString !== 'string' || versionString === '') return latestUpstream;
	for (const rule of Array.isArray(rules) ? rules : []) {
		const re = ruleRegExp(rule);
		if (re != null && re.test(versionString)) {
			return names.includes(rule.variant) ? rule.variant : latestUpstream;
		}
	}
	// NOTE: taiyme/misskey は素の本家の版の文字列（例: 2026.3.2）を名乗るため version からは判別できない。
	// 近い本家の版へ倒れる（taiyme は Riricaメニューのサーバーごとの手動選択で選ぶ）
	const parse = (v) => (v.match(/^(\d+)\.(\d+)\.(\d+)/) ?? []).slice(1, 4).map(Number);
	// サーバーの版は「年-月.パッチ」の形（Signalsky の 2025-9.0-Fix0）も年.月.パッチとして読む。
	// variant の名前（本家のタグ）は常に「年.月.パッチ」なので、こちらの読み方は広げない
	const parseServer = (v) => (v.match(/^(\d{4})[.-](\d+)\.(\d+)/) ?? []).slice(1, 4).map(Number);
	const target = parseServer(versionString);
	if (target.length !== 3 || upstream.length === 0) return latestUpstream;
	// 近さは通しの月数（年×12＋月）の差で測る（2026-12-05。以前の「年の差×10000＋月の差×100＋…」は
	// 年をまたぐと誤り、2024.11.0 や 2025.12.2 に 2026.11.1 を選んでいた）。
	// 同じ月の版どうしはパッチの差で比べ、それでも同点なら古い方を選ぶ（upstream は古い順なので、先に見た方を残す）
	const months = (v) => v[0] * 12 + v[1];
	let best = latestUpstream;
	let bestMonth = Infinity;
	let bestPatch = Infinity;
	for (const name of upstream) {
		const own = parse(name);
		if (own.length !== 3) continue;
		const monthDiff = Math.abs(months(own) - months(target));
		const patchDiff = monthDiff === 0 ? Math.abs(own[2] - target[2]) : 0;
		if (monthDiff < bestMonth || (monthDiff === bestMonth && patchDiff < bestPatch)) {
			bestMonth = monthDiff;
			bestPatch = patchDiff;
			best = name;
		}
	}
	return best;
}

/** variant に手当ての印（script/variant-rules.json の quirks）が付いているか */
export function hasQuirk(variant, quirk) {
	return Array.isArray(variant?.quirks) && variant.quirks.includes(quirk);
}

/**
 * サーバーの版と同梱 variant の元の版を比べるための正規化（版の不一致の警告用）。
 * - 末尾のコミットのハッシュを外す（misskey.io の `2026.7.0-io.3k-dfdb2e4ee2`、`2026.12.4+05cb07` など）
 * - misskey.io は時期によって `-io.` と `-mhq.`（MisskeyHQ）の名前を使い分けるので、同じものとして扱う
 *   （サーバーは io.3k、io/main のブランチは mhq.3k と名乗り、中身は同じ）
 */
export function normalizeServerVersion(version) {
	if (typeof version !== 'string') return '';
	return version
		.trim()
		.replace(/\+[0-9a-z.]+$/i, '')
		.replace(/-[0-9a-f]{7,40}$/i, '')
		.replace(/-(io|mhq)\./i, '-io.');
}

/** サーバーの版と同梱の元の版が同じ中身を指すか */
export function sameServerVersion(serverVersion, bundledVersion) {
	const a = normalizeServerVersion(serverVersion);
	return a !== '' && a === normalizeServerVersion(bundledVersion);
}
