// 版の不一致（Sentry の `[版の不一致] 同梱されていないサーバーのバージョン`）を、サーバーごとに分類する純関数。Plan 0010 項目 2。
// 入力はサーバーのいまの /api/meta・nodeinfo の software.name と、判定の規則（script/variant-rules.json）・
// script/flavors.json・更新サーバーの catalog（production で配っている variant の版）。ネットワークには触らない。
//
// 分類（Plan 0010 項目 2 の表）:
//   A 既知の fork の新しい版        → 作り直し
//   B 本家の新しいタグ              → 本家のタグの variant を足す
//   C 新しい fork                   → ソースを探して足す（確かめが通れば確認なし。needsConfirmation があれば見送り）
//   D 対象外                        → 除外の一覧（ignore.json）に入れ、次から報告しない
//   E 対応しなくてよい              → 記録だけ（本家の古い版・試験版、サーバーに届かない）
//                                     （サーバーに届かなくても、Sentry の版が版の規則で既知の variant に決まるなら A。MISSRIRICA-93）
//   F もう直っている                → 記録だけ（いまの meta の版に合う variant が catalog にある。OTA を取り込んでいない端末の報告）
import { recommendVariantDetail, sameServerVersion, upstreamVariants } from '../../../src/shell/variant-select.js';
import { variantBaseVersion } from '../../../src/shell/version-mismatch.js';

/** Misskey として扱う nodeinfo の software.name（fork も misskey と名乗る。CherryPick は variant がある） */
export const MISSKEY_SOFTWARE = ['misskey', 'cherrypick'];

/**
 * Misskey から分かれた実装のうち、variant を作る対象にするもの（2026-12-22 オーナー指示）。
 * ririca/* がそのまま当たるとは限らないので、規則に当たる variant が無ければ自動では作らず「確認が必要」にする。
 * cluckey は mkkey.net（Calckey 系。Plan 0018）
 */
export const DERIVED_SOFTWARE = ['sharkey', 'calckey', 'firefish', 'cluckey'];

/** 本家のリポジトリ（repositoryUrl が本家のままの fork も多いので、ここからは何も決めない） */
const UPSTREAM_REPOSITORY_RE = /^https?:\/\/(?:www\.)?github\.com\/misskey-dev\/misskey(?:\.git)?\/?(?:[?#].*)?$/i;

/** 試験版の接尾辞（本家の alpha・beta・rc） */
const PRERELEASE_RE = /^-(?:alpha|beta|rc)(?:[.-]?\d+)*$/i;

/** 接尾辞の語として弱すぎるもの（規則にすると本家の試験版や別の fork にも当たる） */
const GENERIC_TOKENS = new Set(['alpha', 'beta', 'rc', 'dev', 'fix', 'patch', 'hotfix', 'test', 'canary', 'nightly', 'main', 'master', 'develop', 'io', 'mhq', 'ririca']);

/** Sentry の issue の題名からサーバーの版を取り出す。違う題名なら null */
export function parseMismatchTitle(title) {
	const m = /同梱されていないサーバーのバージョン:\s*(\S+)\s*$/.exec(String(title ?? ''));
	return m ? m[1] : null;
}

/** 末尾のコミットのハッシュ（`-01ce5ab2fe`・`+acea4e8f2c`）を外す（normalizeServerVersion と同じ外し方。io/mhq の言い換えはしない） */
export function stripCommitHash(version) {
	return String(version ?? '').trim().replace(/\+[0-9a-f]{6,40}$/i, '').replace(/-[0-9a-f]{7,40}$/i, '');
}

/**
 * 版を「年月の版」と接尾辞に分ける。年月の版でなければ null
 * 例: 2026.12.0-kinel.2 → { year: 2026, month: 12, patch: 0, base: '2026.12.0', suffix: '-kinel.2' }
 *     2025-9.0-Fix0（Signalsky）→ { base: '2025.9.0', suffix: '-Fix0' }
 */
export function splitCalendarVersion(version) {
	const v = stripCommitHash(version);
	const m = /^(\d{4})[.-](\d{1,2})\.(\d+)(.*)$/.exec(v);
	if (m == null) return null;
	const [, y, mo, p, suffix] = m;
	return { year: Number(y), month: Number(mo), patch: Number(p), base: `${Number(y)}.${Number(mo)}.${Number(p)}`, suffix };
}

export function isUpstreamRepository(url) {
	return typeof url === 'string' && UPSTREAM_REPOSITORY_RE.test(url.trim());
}

/** 本家以外の repositoryUrl なら正規化した URL（github の /tree/<branch> は外し、branch として返す） */
export function forkRepository(url) {
	if (typeof url !== 'string' || url.trim() === '' || isUpstreamRepository(url)) return null;
	let u;
	try {
		u = new URL(url.trim());
	} catch {
		return null;
	}
	if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
	const parts = u.pathname.replace(/\/+$/, '').replace(/\.git$/, '').split('/').filter(Boolean);
	if (parts.length < 2) return null;
	let branch = null;
	if (u.hostname.endsWith('github.com') && parts[2] === 'tree' && parts.length > 3) branch = parts.slice(3).join('/');
	return { url: `https://${u.hostname}/${parts[0]}/${parts[1]}`, owner: parts[0], name: parts[1], branch };
}

/** build-shell が ririca-assets.json に書くのと同じ形に判定の規則をまとめる（labels の行は判定に関係ないので足さない） */
export function composeRules(table) {
	return [
		...(table?.rules ?? []).map(({ match, variant }) => ({ match, variant })),
		...(table?.repositoryRules ?? []).map(({ repository, version, variant, first }) => ({
			repository,
			...(version != null ? { version } : {}),
			variant,
			...(first === true ? { first } : {}),
		})),
	];
}

/** 除外の一覧に当たるか（host か repositoryUrl） */
export function matchIgnore(ignore, { host, repositoryUrl }) {
	const repo = forkRepository(repositoryUrl)?.url?.toLowerCase() ?? null;
	return (ignore ?? []).find((e) => (e.host != null && e.host === host) || (e.repository != null && repo != null && e.repository.toLowerCase() === repo)) ?? null;
}

/**
 * 版の接尾辞から、fork を見分ける版の規則（正規表現）を作る。弱すぎて作れなければ null。
 * 例: -buiso.1 → `-buiso([.+\d-]|$)`、+sushi.1.1.2 → `\+sushi([.+\d-]|$)`、.sh-1 → null（語が短すぎる）
 */
export function suggestVersionRule(suffix) {
	const m = /^([-+.])([A-Za-z][A-Za-z0-9_]*)/.exec(String(suffix ?? ''));
	if (m == null) return null;
	const [, sep, token] = m;
	if (token.length < 3 || GENERIC_TOKENS.has(token.toLowerCase())) return null;
	const escSep = sep === '-' ? '-' : `\\${sep}`;
	return `${escSep}${token}([.+\\d-]|$)`;
}

/** 新しい fork の variant の名前の案（版の接尾辞の語 → リポジトリ名 → ホスト名の先頭）。今ある名前と重ならないもの */
export function suggestFlavorName({ suffix, repository, host }, existing) {
	const taken = new Set(existing ?? []);
	const clean = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 20);
	const candidates = [];
	const token = /^[-+.]([A-Za-z][A-Za-z0-9_]*)/.exec(String(suffix ?? ''))?.[1];
	if (token != null && !GENERIC_TOKENS.has(token.toLowerCase())) candidates.push(clean(token));
	if (repository?.name != null && !/^misskey$/i.test(repository.name)) candidates.push(clean(repository.name.replace(/[-_]?misskey[-_]?/i, '') || repository.name));
	if (repository?.owner != null) candidates.push(clean(repository.owner));
	if (host != null) candidates.push(clean(String(host).split('.')[0]));
	for (const c of candidates) {
		// flavor 名に scripts を含めると build-shell のパス置換と衝突する。数字始まりは本家のタグと紛れる
		if (c.length >= 3 && !c.includes('scripts') && !/^\d/.test(c) && !taken.has(c)) return c;
	}
	return null;
}

/**
 * 「variant の元の版の月以降」に当たる版の正規表現（repositoryRules の version。2026-12-18 の書き方に合わせる）
 * 例: (2026, 11) → ^(?:2026[.-](?:11|12)|20(?:2[7-9]|[3-9]\d)[.-]\d{1,2})\.
 */
export function monthLowerBoundPattern(year, month) {
	if (!Number.isInteger(year) || year < 2000 || year > 2098 || !Number.isInteger(month) || month < 1 || month > 12) return null;
	const months = [];
	for (let i = month; i <= 12; i++) months.push(String(i));
	const decade = Math.floor((year % 100) / 10);
	const unit = year % 10;
	const later = [];
	if (unit < 9) later.push(`${decade}${unit + 1 === 9 ? '9' : `[${unit + 1}-9]`}`);
	if (decade < 9) later.push(`${decade + 1 === 9 ? '9' : `[${decade + 1}-9]`}\\d`);
	const laterYears = later.length === 0 ? null : `20(?:${later.join('|')})[.-]\\d{1,2}`;
	const thisYear = `${year}[.-](?:${months.join('|')})`;
	return `^(?:${thisYear}${laterYears != null ? `|${laterYears}` : ''})\\.`;
}

/**
 * 1 つのサーバーを分類する（純関数）。
 * @param {{ host: string, reportedVersion?: string | null, meta?: { version?: string, repositoryUrl?: string | null, providesTarball?: boolean, basedMisskeyVersion?: string | null } | null, software?: string | null, metaError?: string | null }} server
 * @param {{ rules: object[], flavors: Array<{ flavor: string, base: string }>, catalog: Record<string, string>, ignore?: object[] }} ctx
 *   rules は composeRules の結果。catalog は production で配っている variant の版（/check の catalog.variants）
 */
export function classifyServer(server, ctx) {
	const host = server.host;
	let meta = server.meta ?? null;
	let out = { host, reportedVersion: server.reportedVersion ?? null, version: meta?.version ?? null, repositoryUrl: meta?.repositoryUrl ?? null, software: server.software ?? null };
	const ignored = matchIgnore(ctx.ignore, { host, repositoryUrl: meta?.repositoryUrl });
	if (ignored != null) return { ...out, kind: 'D', alreadyIgnored: true, reason: `除外の一覧にある（${ignored.reason ?? '理由なし'}）` };
	let fromSentry = null;
	if (meta == null || typeof meta.version !== 'string' || meta.version === '') {
		// /api/meta が取れない（ここからは届かないサーバー。misskey.04.si は 443 番が時間切れ。MISSRIRICA-93）。
		// Sentry の版（端末が見たサーバーの版）が版の規則で既知の variant に決まるときだけ、その版で作り直しに進める。
		// repositoryUrl が分からないので、リポジトリの規則・新しい fork・本家のタグは判断しない（記録だけ）
		const known = knownFlavorByVersionRule(server.reportedVersion, ctx);
		if (known == null) return { ...out, kind: 'E', reason: `サーバーの情報が取れない（${server.metaError ?? '/api/meta が読めない'}）。記録だけ` };
		meta = { version: server.reportedVersion, repositoryUrl: null, providesTarball: false, basedMisskeyVersion: null };
		out = { ...out, version: server.reportedVersion, versionSource: 'sentry' };
		fromSentry = `/api/meta が取れないので Sentry の版で判断（${server.metaError ?? '/api/meta が読めない'}）`;
	}
	const software = typeof server.software === 'string' ? server.software.toLowerCase() : null;
	const derived = software != null && DERIVED_SOFTWARE.includes(software);
	if (software != null && !derived && !MISSKEY_SOFTWARE.includes(software)) {
		return { ...out, kind: 'D', ignoreEntry: { host, reason: `Misskey 以外の実装（nodeinfo の software.name が ${server.software}）` }, reason: `Misskey 以外の実装（${server.software}）` };
	}

	const flavorNames = (ctx.flavors ?? []).map((f) => f.flavor);
	const detail = recommendVariantDetail(meta.version, ctx.rules, flavorNames, meta.repositoryUrl ?? null, meta.basedMisskeyVersion ?? null);
	const picked = detail.wanted ?? detail.variant;
	const isUpstreamName = (name) => /^\d{4}\./.test(name ?? '');
	const matchedBy = picked != null && !isUpstreamName(picked) ? ruleMatched(meta, ctx.rules, picked) : null;

	if (matchedBy != null) {
		if (!flavorNames.includes(picked)) {
			return { ...out, kind: 'C', flavor: picked, needsConfirmation: `判定の規則は ${picked} を指すが script/flavors.json に無い`, reason: '規則だけあって variant が無い' };
		}
		const deployed = ctx.catalog?.[picked];
		if (typeof deployed === 'string' && sameServerVersion(meta.version, variantBaseVersion(deployed))) {
			return { ...out, kind: 'F', flavor: picked, deployed, reason: `${picked}（${variantBaseVersion(deployed)}）を配っている。OTA を取り込んでいない端末の報告` };
		}
		if (matchedBy === 'repository' && typeof deployed === 'string') {
			// リポジトリの規則でしか見分けられない fork（taiyme・resonite.love の anatawa12・type4ny）は、版の接尾辞が variant と違っても
			// 作り直しでは揃わない。元にした本家の版（年月の部分）がサーバーのほうが新しいときだけ作り直す
			const server = splitCalendarVersion(meta.version);
			const own = splitCalendarVersion(variantBaseVersion(deployed));
			if (server == null || own == null || server.base.localeCompare(own.base, undefined, { numeric: true }) <= 0) {
				return { ...out, kind: 'E', flavor: picked, deployed, reason: `${picked} はリポジトリの規則で選ぶ fork で、元の本家の版は配っている版（${variantBaseVersion(deployed)}）より新しくない。記録だけ` };
			}
		}
		if (typeof deployed === 'string' && isForkTagBase(ctx.flavors?.find((f) => f.flavor === picked)?.base) && !isNewerRelease(meta.version, variantBaseVersion(deployed))) {
			// base を fork のタグに固定した variant（azkey・cherrypick など）は、作り直すとサーバーの版のタグに base を替える。
			// 配っている版より古いサーバーのために古いタグへ戻さない（2027-01-01 コードレビュー H1）
			return { ...out, kind: 'E', flavor: picked, deployed, reason: `${picked} は base を fork のタグに固定した variant で、サーバーの版（${meta.version}）は配っている版（${variantBaseVersion(deployed)}）より新しくない。古いタグに戻さない。記録だけ` };
		}
		if (fromSentry != null && typeof deployed === 'string' && compareServerVersions(meta.version, variantBaseVersion(deployed)) <= 0) {
			// Sentry の版は古いイベントのこともある。配っている版より新しくなければ、作り直しても fork の先頭の版とは揃わない
			return { ...out, kind: 'E', flavor: picked, deployed, reason: `${picked} の Sentry の版（${meta.version}）は配っている版（${variantBaseVersion(deployed)}）より新しくない。${fromSentry}。記録だけ` };
		}
		// matchedBy: 作ったあとの版の照合で、リポジトリの規則でしか見分けられない fork だけ「元の本家の版が同じなら良し」とするため
		return { ...out, kind: 'A', flavor: picked, deployed: deployed ?? null, matchedBy, reason: `${picked} の新しい版（配っているのは ${deployed != null ? variantBaseVersion(deployed) : 'なし'}）${fromSentry != null ? `。${fromSentry}` : ''}` };
	}
	if (fromSentry != null) {
		// knownFlavorByVersionRule で確かめてあるので来ないはず。来ても記録だけにする
		return { ...out, kind: 'E', reason: `サーバーの情報が取れない。${fromSentry}が、既知の variant に決まらない。記録だけ` };
	}

	const cal = splitCalendarVersion(meta.version);
	const repo = forkRepository(meta.repositoryUrl);
	if (derived) {
		return {
			...out,
			kind: 'C',
			flavor: suggestFlavorName({ suffix: cal?.suffix, repository: repo, host }, flavorNames),
			source: sourceOf(host, meta, repo),
			needsConfirmation: `Misskey から分かれた実装（${server.software}）。ririca/* が当たるか確かめて手で作る（Calckey 系は script/build-calckey-flavor.mjs）`,
			reason: `Misskey から分かれた実装（${server.software}）`,
		};
	}
	if (cal == null) {
		// CherryPick の 4.17.0 のような独自の番号。規則に当たらないなら別系統の可能性が高い
		return {
			...out,
			kind: 'C',
			flavor: suggestFlavorName({ suffix: null, repository: repo, host }, flavorNames),
			source: sourceOf(host, meta, repo),
			needsConfirmation: '年月の版ではない（別系統の可能性。Misskey と互換か確かめる）',
			reason: `年月の版でない独自の番号（${meta.version}）`,
		};
	}
	const plainUpstream = cal.suffix === '' || PRERELEASE_RE.test(cal.suffix);
	if (plainUpstream && repo == null) {
		const upstream = upstreamVariants(flavorNames);
		if (cal.suffix !== '') return { ...out, kind: 'E', reason: `本家の試験版（${meta.version}）。近い版で開く` };
		if (upstream.includes(cal.base)) {
			const deployed = ctx.catalog?.[cal.base];
			if (deployed != null) return { ...out, kind: 'F', flavor: cal.base, deployed, reason: `本家 ${cal.base} を配っている。OTA を取り込んでいない端末の報告` };
			return { ...out, kind: 'A', flavor: cal.base, deployed: null, reason: `本家 ${cal.base} は script/flavors.json にあるが配っていない` };
		}
		const latest = upstream.at(-1) ?? null;
		if (latest == null || cal.base.localeCompare(latest, undefined, { numeric: true }) > 0) {
			return { ...out, kind: 'B', flavor: cal.base, tag: cal.base, reason: `本家の新しいタグ（いまの最新は ${latest ?? 'なし'}）` };
		}
		return { ...out, kind: 'E', nearest: detail.variant, reason: `本家の古い版（${cal.base}）。近い版（${detail.variant}）で開く` };
	}

	// リポジトリの規則のリポジトリには当たるが、版の下限に届かない（variant の元の版より古い fork）→ 近い版で開く
	const knownRepo = repo != null ? (ctx.rules ?? []).find((r) => typeof r.repository === 'string' && safeTest(r.repository, 'i', meta.repositoryUrl)) : null;
	if (knownRepo != null) {
		return { ...out, kind: 'E', flavor: knownRepo.variant, reason: `既知の fork（${knownRepo.variant}）の古い版。近い版（${detail.variant}）で開く` };
	}

	// fork（版の接尾辞か、本家以外の repositoryUrl）で、規則に当たらない → 新しい fork
	const versionRule = cal.suffix !== '' && !PRERELEASE_RE.test(cal.suffix) ? suggestVersionRule(cal.suffix) : null;
	const flavor = suggestFlavorName({ suffix: cal.suffix, repository: repo, host }, flavorNames);
	const source = sourceOf(host, meta, repo);
	let needsConfirmation = null;
	if (source == null) needsConfirmation = 'ソースが見つからない（repositoryUrl も tarball も無い。お知らせ・管理者のノートで探す）';
	else if (source.type === 'tarball') needsConfirmation = 'ソースが tarball だけ（add-frontend-variant の「tarball から作るとき」の手順で、手で base-<flavor> を作る）';
	else if (versionRule == null && repo == null) needsConfirmation = '版の接尾辞が短く・一般的で、規則を作れない';
	else if (flavor == null) needsConfirmation = 'variant の名前を決められない';
	return {
		...out,
		kind: 'C',
		flavor,
		source,
		versionRule,
		repositoryRule: repo != null ? { repository: repositoryPattern(repo), version: monthLowerBoundPattern(cal.year, cal.month) } : null,
		needsConfirmation,
		reason: `新しい fork（${cal.suffix !== '' ? `接尾辞 ${cal.suffix}` : '本家の版を名乗る'}${repo != null ? `、${repo.url}` : ''}）`,
	};
}

/**
 * 版だけ（repositoryUrl なし）で、版の規則が script/flavors.json にある fork の variant を選ぶならその名前。選ばなければ null。
 * 本家の variant（年月の名前）・近い本家の版に落ちただけのもの・規則だけあって variant が無いものは null
 */
export function knownFlavorByVersionRule(version, ctx) {
	if (typeof version !== 'string' || version.trim() === '') return null;
	const flavorNames = (ctx.flavors ?? []).map((f) => f.flavor);
	const detail = recommendVariantDetail(version, ctx.rules, flavorNames, null, null);
	const picked = detail.wanted ?? detail.variant;
	if (picked == null || /^\d{4}\./.test(picked) || !flavorNames.includes(picked)) return null;
	return ruleMatched({ version, repositoryUrl: null }, ctx.rules, picked) === 'version' ? picked : null;
}

/**
 * flavors.json の base が fork のタグか（純関数。fork-git.mjs の describeBase の 'tag' と同じ分け方を、remote の一覧なしで行う）。
 * 本家のタグ（2026.12.1）・控え（origin/base-*）・remote のブランチ（<remote>/<branch>。タグの名前は / を含めない）は違う
 */
export function isForkTagBase(base) {
	return typeof base === 'string' && base !== '' && !/^\d{4}\.\d{1,2}\.\d+$/.test(base) && !base.includes('/');
}

/**
 * サーバーの版 a が b より新しいか（純関数）。compareServerVersions は文字列の比べ方なので、正式版（4.18.0）を
 * 試験版（4.18.0-beta.1）より古く見る。末尾の試験版の接尾辞（-alpha・-beta・-rc）を分けて、前が同じなら正式版を新しいとする
 * （2027-01-01 コードレビュー。試験版を配ったあと、正式版に上がったサーバーを記録だけにしない）
 */
export function isNewerRelease(a, b) {
	const split = (v) => {
		const m = /^(.*?)-(alpha|beta|rc)([.-]?\d+)*$/i.exec(stripCommitHash(v));
		return m != null ? { core: m[1], pre: true } : { core: stripCommitHash(v), pre: false };
	};
	const x = split(a);
	const y = split(b);
	if (x.core === y.core && x.pre !== y.pre) return !x.pre;
	return compareServerVersions(a, b) > 0;
}

/** サーバーの版どうしを比べる（末尾のコミットのハッシュを外し、数字は数として比べる）。a が新しければ正 */
export function compareServerVersions(a, b) {
	return stripCommitHash(a).localeCompare(stripCommitHash(b), undefined, { numeric: true });
}

/** picked を指したのが規則のどれか（'version' 版の規則・'repository' リポジトリの規則）。近い本家に落ちただけなら null */
function ruleMatched(meta, rules, picked) {
	let byRepository = false;
	for (const rule of rules ?? []) {
		if (rule.variant !== picked) continue;
		if (typeof rule.match === 'string') {
			if (safeTest(rule.match, '', meta.version)) return 'version';
		} else if (typeof rule.repository === 'string' && typeof meta.repositoryUrl === 'string') {
			if (safeTest(rule.repository, 'i', meta.repositoryUrl) && (rule.version == null || safeTest(rule.version, '', meta.version))) byRepository = true;
		}
	}
	return byRepository ? 'repository' : null;
}

function safeTest(source, flags, value) {
	try {
		return new RegExp(source, flags).test(String(value ?? ''));
	} catch {
		return false;
	}
}

function sourceOf(host, meta, repo) {
	if (repo != null) return { type: 'git', url: repo.url, branch: repo.branch };
	if (meta.providesTarball === true) return { type: 'tarball', url: `https://${host}/tarball/misskey-${meta.version}.tar.gz` };
	return null;
}

/** github.com/owner/name を repositoryRules の正規表現にする（既存の行と同じ書き方） */
export function repositoryPattern(repo) {
	const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	return `${esc(new URL(repo.url).hostname)}/${esc(repo.owner)}/${esc(repo.name)}([/.?#]|$)`;
}

/**
 * 分類の結果を、作るもの（targets）と記録だけのもの（records）に分ける。同じ variant を指すサーバーは 1 つにまとめる。
 * @param {Array<ReturnType<typeof classifyServer> & { issues?: string[] }>} classified
 */
export function planTargets(classified) {
	const targets = new Map();
	const records = [];
	const newIgnores = [];
	for (const c of classified) {
		if (c.kind === 'D' && !c.alreadyIgnored && c.ignoreEntry != null) newIgnores.push(c.ignoreEntry);
		if (c.kind !== 'A' && c.kind !== 'B' && c.kind !== 'C') {
			records.push(c);
			continue;
		}
		const key = c.flavor != null ? `${c.kind === 'C' ? 'C' : 'AB'}:${c.flavor}` : `C:host:${c.host}`;
		const t = targets.get(key);
		if (t == null) {
			targets.set(key, { kind: c.kind, flavor: c.flavor ?? null, servers: [c], issues: [...(c.issues ?? [])], needsConfirmation: c.needsConfirmation ?? null, source: c.source ?? null, versionRule: c.versionRule ?? null, repositoryRule: c.repositoryRule ?? null, tag: c.tag ?? null, matchedBy: c.matchedBy ?? null });
		} else {
			t.servers.push(c);
			// 1 台でも版の規則で当たったなら、版の接尾辞まで揃うはずの fork として扱う
			if (c.matchedBy === 'version') t.matchedBy = 'version';
			for (const i of c.issues ?? []) if (!t.issues.includes(i)) t.issues.push(i);
			t.needsConfirmation ??= c.needsConfirmation ?? null;
		}
	}
	// 一番新しい版のサーバーを代表にする（作り直しの的にする版）
	for (const t of targets.values()) {
		// /api/meta から取った版を、Sentry の版（端末が送る値。古いイベントや偽の値のこともある）より先に置く
		const fromSentry = (s) => (s.versionSource === 'sentry' ? 1 : 0);
		t.servers.sort((a, b) => fromSentry(a) - fromSentry(b) || String(b.version).localeCompare(String(a.version), undefined, { numeric: true }));
		t.targetVersion = t.servers[0]?.version ?? null;
	}
	return { targets: [...targets.values()], records, newIgnores };
}
