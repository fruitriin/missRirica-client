// frontend variant の選び方。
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
	return safeRegExp(rule.match);
}

/** 文字列を正規表現にする。壊れていれば null */
function safeRegExp(source, flags) {
	if (typeof source !== 'string') return null;
	try {
		return new RegExp(source, flags);
	} catch {
		return null;
	}
}

/**
 * リポジトリの規則の行（match が無く repository がある行。2026-12-07）なら、その行が当たるかを返す。そうでなければ null。
 * repository は /api/meta の repositoryUrl（nodeinfo の software.homepage と同じ値）に、大文字小文字を区別せずに当てる。
 * version があれば、サーバーの版にも当たるときだけ選ぶ（fork の古い版に新しい版の variant を当てないため）
 */
function repositoryRuleHits(rule, repositoryUrl, versionString) {
	if (rule == null || typeof rule.match === 'string' || typeof rule.variant !== 'string') return null;
	const repo = safeRegExp(rule.repository, 'i');
	if (repo == null) return null;
	if (typeof repositoryUrl !== 'string' || !repo.test(repositoryUrl)) return false;
	if (rule.version == null) return true;
	const version = safeRegExp(rule.version);
	return version != null && version.test(versionString);
}

/**
 * インスタンスの version 文字列（と repositoryUrl）から variant を選ぶ。
 * @param {string | null | undefined} versionString 接続先の /api/meta の version
 * @param {Array<{ match?: string, repository?: string, version?: string, variant: string }> | undefined} rules
 *   判定の表。first: true の repository の行を先に見て、次に match の行（版の規則）を上から見て、
 *   当たらなければ repository の行（リポジトリの規則）を上から見る
 * @param {string[]} names 選べる variant の名前
 * @param {string | null | undefined} [repositoryUrl] 接続先の /api/meta の repositoryUrl（管理者が設定する値）
 * @param {string | null | undefined} [basedMisskeyVersion] 接続先の /api/meta の basedMisskeyVersion
 *   （CherryPick 系が「元にした本家の版」を載せる。例: version 4.17.0 に対して 2025.10.2）
 * @returns {string | null}
 * - first: true のリポジトリの規則が当たり、その variant が names にあれば、その variant（2026-12-17。
 *   版の文字列が別の variant の版の規則にも当たる fork 用。요단강 익스프레스は CherryPick 本流と同じ 4.17.0 を名乗る）
 * - 版の規則の match が当たれば、その variant（names に無ければ本家系の最新）。match は版の形（年月の版か、
 *   CherryPick の 4.17.0 のような独自の番号か）によらず、version の文字列そのものに当てる
 * - リポジトリの規則が当たり、その variant が names にあれば、その variant（無ければ次へ）
 * - どれにも当たらなければ、本家系から版の月が一番近いもの（同点なら古い方）。version が年月の版でなければ
 *   basedMisskeyVersion で近さを測る（2026-12-17。以前は本家系の最新を選んでいた）
 * - version が無ければ本家系の最新
 */
export function recommendVariant(versionString, rules, names, repositoryUrl = null, basedMisskeyVersion = null) {
	const upstream = upstreamVariants(names);
	const latestUpstream = upstream.at(-1) ?? null;
	if (typeof versionString !== 'string' || versionString === '') return latestUpstream;
	const table = Array.isArray(rules) ? rules : [];
	// 版の文字列が別の variant の版の規則にも当たってしまう fork は、first: true のリポジトリの規則で先に見分ける
	// （요단강 익스프레스〔yodangang-express/cherrypick〕は CherryPick 本流と同じ 4.17.0 を名乗る。2026-12-17）。
	// first を知らない古いシェルはこの行を版の規則のあとに見るので、版の規則の variant（CherryPick 本流）で開く
	for (const rule of table) {
		if (rule?.first === true && repositoryRuleHits(rule, repositoryUrl, versionString) === true && names.includes(rule.variant)) return rule.variant;
	}
	for (const rule of table) {
		const re = ruleRegExp(rule);
		if (re != null && re.test(versionString)) {
			return names.includes(rule.variant) ? rule.variant : latestUpstream;
		}
	}
	// 版の文字列で見分けられない fork（taiyme/misskey は素の本家の版〔例: 2026.3.2〕を名乗る）は、
	// 管理者が設定した repositoryUrl で見分ける。版の文字列はコードが決める値なので、版の規則を先に見る。
	// repositoryUrl は本家のままの fork も多い（2026-12 の非公式リストで 68 件）ので、本家の URL からは何も決めない。
	// 古いシェルは match の無い行を読み飛ばす（ruleRegExp が null）ので、署名付きの規則に混ぜて配っても害がない
	for (const rule of table) {
		if (repositoryRuleHits(rule, repositoryUrl, versionString) === true && names.includes(rule.variant)) return rule.variant;
	}
	const parse = (v) => (v.match(/^(\d+)\.(\d+)\.(\d+)/) ?? []).slice(1, 4).map(Number);
	// サーバーの版は「年-月.パッチ」の形（Signalsky の 2025-9.0-Fix0）も年.月.パッチとして読む。
	// variant の名前（本家のタグ）は常に「年.月.パッチ」なので、こちらの読み方は広げない
	const parseServer = (v) => (v.match(/^(\d{4})[.-](\d+)\.(\d+)/) ?? []).slice(1, 4).map(Number);
	let target = parseServer(versionString);
	if (target.length !== 3 && typeof basedMisskeyVersion === 'string') target = parseServer(basedMisskeyVersion);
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

/**
 * 規則の配列のうち、サーバーの名前の行（{ variant, label }。match も repository も持たない。元は script/variant-rules.json の labels）から、
 * variant → 利用者に見せるサーバーの名前の表を作る。後ろに渡した配列が前を上書きする
 * （同梱の ririca-assets.json の規則の上に、署名を確かめた新しい規則を重ねる。新しい規則に名前の行が無くても同梱の表が残る）。
 * 判定（recommendVariant）はこの行を読み飛ばす（古いシェルも同じ）
 * @param {...unknown} ruleLists
 * @returns {Record<string, string>}
 */
export function variantLabelsFromRules(...ruleLists) {
	const labels = {};
	for (const rules of ruleLists) {
		if (!Array.isArray(rules)) continue;
		for (const rule of rules) {
			if (rule == null || typeof rule !== 'object' || rule.match != null || rule.repository != null) continue;
			if (typeof rule.variant !== 'string' || typeof rule.label !== 'string') continue;
			const label = rule.label.trim();
			if (label === '' || label.length > 100 || rule.variant === '__proto__') continue;
			labels[rule.variant] = label;
		}
	}
	return labels;
}

/** variant に手当ての印（script/variant-rules.json の quirks）が付いているか */
export function hasQuirk(variant, quirk) {
	return Array.isArray(variant?.quirks) && variant.quirks.includes(quirk);
}

/**
 * サーバーの版と同梱 variant の元の版を比べるための正規化（版の不一致の警告用）。
 * - 末尾のコミットのハッシュを外す（misskey.io の `2026.7.0-io.3k-dfdb2e4ee2`、`2026.12.4+05cb07` など）。
 *   「+」の後ろはハッシュ（16 進 6〜40 文字）のときだけ外す。`+sushi.1.1.2`（sushi.ski）や `+5.1`（juice）は
 *   fork の独自の版なので残し、fork が上がったら不一致として知らせる（2026-12-16）
 * - misskey.io は時期によって `-io.` と `-mhq.`（MisskeyHQ）の名前を使い分けるので、同じものとして扱う
 *   （サーバーは io.3k、io/main のブランチは mhq.3k と名乗り、中身は同じ）
 */
export function normalizeServerVersion(version) {
	if (typeof version !== 'string') return '';
	return version
		.trim()
		.replace(/\+[0-9a-f]{6,40}$/i, '')
		.replace(/-[0-9a-f]{7,40}$/i, '')
		.replace(/-(io|mhq)\./i, '-io.');
}

/** サーバーの版と同梱の元の版が同じ中身を指すか */
export function sameServerVersion(serverVersion, bundledVersion) {
	const a = normalizeServerVersion(serverVersion);
	return a !== '' && a === normalizeServerVersion(bundledVersion);
}
