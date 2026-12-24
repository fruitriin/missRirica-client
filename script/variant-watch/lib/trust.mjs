// fork 由来のソースをビルドしてよいかの判定（ビルドの信頼境界。Plan 0010「確認が必要なもの」、2026-12-19 のコードレビュー C1）。
// variant のビルドは fork のコードを手元で実行する（pnpm install のスクリプト・vite の設定・scripts/）。
// fork が本家に対して「依存やビルドの入口」を変えているなら、自動では作らず確認が必要にする。
// 既知の variant の作り直しでは、前回のビルドの base（origin/base-<flavor>）からその差分が増えたときだけ確認が必要にする
import { posix } from 'node:path';
import { git, gitLine, run } from './proc.mjs';
import { referencedScriptFiles } from './review.mjs';

/** package.json のうち、実行されるもの・入るものを決める鍵 */
export const RISKY_PACKAGE_KEYS = ['scripts', 'dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'pnpm', 'overrides', 'resolutions', 'packageManager'];

const RISKY_FILE_RES = [
	/(^|\/)pnpm-lock\.yaml$/,
	/(^|\/)pnpm-workspace\.yaml$/,
	/(^|\/)\.npmrc$/,
	/(^|\/)\.pnpmfile\.[cm]?js$/,
	/(^|\/)binding\.gyp$/, // install のときに node-gyp rebuild が動く
	/(^|\/)\.yarnrc(\.yml)?$/,
	/(^|\/)[^/]*\.config\.[cm]?[jt]s$/, // vite.config.ts など
	/^(?!(?:.*\/)?src\/)(?:.*\/)?scripts\//, // ビルド・保守のスクリプト（src/ の下のアプリのコード src/scripts/ は除く）
	/(^|\/)patches\//,
	/(^|\/)[^/]*postinstall[^/]*$/i,
	/(^|\/)[^/]*preinstall[^/]*$/i,
	/^\.gitmodules$/, // submodule の取得元
];

/**
 * 変わったファイルのうち、ビルドの入口に当たるもの（package.json は別に中身で判定するので含めない）。純関数
 * @param {string[]} paths
 */
export function riskyPaths(paths) {
	return (paths ?? []).filter((p) => typeof p === 'string' && !/(^|\/)package\.json$/.test(p) && RISKY_FILE_RES.some((re) => re.test(p)));
}

/**
 * 設定ファイル（*.config.*）が相対パスで読み込むファイルの候補（1 段だけ）。純関数
 * @returns {string[]} リポジトリのルートからのパス（拡張子の候補を含む）
 */
export function relativeImportsOf(filePath, text) {
	const dir = posix.dirname(filePath);
	const out = new Set();
	const re = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;
	for (const m of String(text ?? '').matchAll(re)) {
		const base = posix.normalize(posix.join(dir === '.' ? '' : dir, m[1]));
		if (base.startsWith('..') || base.startsWith('/')) continue;
		out.add(base);
		for (const ext of ['.ts', '.js', '.mjs', '.cjs', '.mts', '.cts', '.json']) {
			out.add(`${base}${ext}`);
			out.add(`${base.replace(/\.[cm]?js$/, '')}${ext}`);
			out.add(`${base}/index${ext}`);
		}
	}
	return [...out];
}

/**
 * commit の中で、ビルドのときに実行されるファイル（package.json の scripts が node などで実行するファイルと、設定ファイルが相対パスで読み込むファイル）。
 * 正規表現（RISKY_FILE_RES）に当たらない build.js・config の import 先を、ビルドの入口に数えるため（2026-12-25 のコードレビュー H3）
 * @returns {Set<string>}
 */
function executedFilesOf(dir, sha) {
	const out = new Set();
	const ls = git(dir, ['ls-tree', '-r', '-z', '--name-only', sha]);
	if (!ls.ok) return out;
	const all = ls.stdout.split('\0').filter((p) => p !== '' && !/(^|\/)node_modules\//.test(p));
	for (const p of all.filter((x) => /(^|\/)package\.json$/.test(x))) {
		const r = git(dir, ['show', `${sha}:${p}`]);
		let scripts = {};
		try {
			scripts = JSON.parse(r.stdout)?.scripts ?? {};
		} catch { /* 読めない package.json は riskyPackageKeys が印を付ける */ }
		for (const v of Object.values(scripts ?? {})) for (const f of referencedScriptFiles(p, v)) out.add(f);
	}
	for (const p of all.filter((x) => /(^|\/)[^/]*\.config\.[cm]?[jt]s$/.test(x))) {
		const r = git(dir, ['show', `${sha}:${p}`]);
		if (r.ok) for (const f of relativeImportsOf(p, r.stdout)) out.add(f);
	}
	return out;
}

/**
 * package.json の前後で、実行・依存を決める鍵の差分。読めなければ ['(読めない)']。純関数
 * @returns {string[]} 変わった鍵
 */
export function riskyPackageKeys(beforeText, afterText) {
	let before;
	let after;
	try {
		before = beforeText == null ? {} : JSON.parse(beforeText);
		after = afterText == null ? {} : JSON.parse(afterText);
	} catch {
		return ['(読めない)'];
	}
	return RISKY_PACKAGE_KEYS.filter((k) => JSON.stringify(before?.[k] ?? null) !== JSON.stringify(after?.[k] ?? null));
}

/**
 * package.json の鍵 k について、fork が本家から変えた部分だけ（本家の値の変化に引きずられない）。純関数。
 * オブジェクトの鍵（dependencies など）は「本家と違う項目」と「本家から消した項目」、それ以外は fork の値
 */
export function keyDivergence(beforeValue, afterValue) {
	const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
	if (isObj(beforeValue) || isObj(afterValue)) {
		const b = isObj(beforeValue) ? beforeValue : {};
		const a = isObj(afterValue) ? afterValue : {};
		const changed = Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort().map((k) => [k, a[k]]);
		const removed = Object.keys(b).filter((k) => !(k in a)).sort();
		return JSON.stringify({ changed, removed });
	}
	return JSON.stringify(afterValue ?? null);
}

/**
 * 項目（{ path, digest }）の一覧の差: next にあって prev に同じ path・digest の無いもの。純関数
 * 既知の variant で「前回のビルドから増えた」入口の変更を見つけるのに使う
 */
export function newRiskyItems(prevItems, nextItems) {
	return newRiskyItemsAgainst([prevItems], nextItems);
}

/**
 * 項目の一覧の差（基準が複数）: next にあって、どの基準にも同じ path・digest の無いもの。純関数。
 * 基準は「前回のビルドの base」と「人が中身を確かめた commit」（script/variant-watch/reviewed-bases.json）
 */
export function newRiskyItemsAgainst(baselines, nextItems) {
	const seen = new Set();
	for (const list of baselines ?? []) for (const i of list ?? []) seen.add(`${i.path}\0${i.digest}`);
	return (nextItems ?? []).filter((i) => !seen.has(`${i.path}\0${i.digest}`));
}

/**
 * 確かめ済みの一覧（reviewed-bases.json の entries）から、flavor の commit を新しい順に。純関数。
 * commit は 40 桁の 16 進だけを受け付ける（短い形は別の commit に当たりうるため）
 */
export function reviewedCommitsFor(entries, flavor) {
	return (entries ?? [])
		.filter((e) => e?.flavor === flavor && typeof e.commit === 'string' && /^[0-9a-f]{40}$/.test(e.commit))
		.sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')))
		.map((e) => e.commit);
}

/**
 * fork の commit が、その元の本家（merge-base）に対して変えたビルドの入口の項目。
 * package.json は鍵ごと（digest は鍵の値）、ほかはファイルの blob。本家の版（upstreamRef）が分からなければ upstream/develop との merge-base
 * @returns {{ ok: true, items: Array<{ path: string, digest: string }>, mergeBase: string } | { ok: false, error: string }}
 */
export function riskyItemsOf(dir, sha, upstreamRef) {
	let mergeBase = null;
	for (const ref of [upstreamRef, 'refs/remotes/upstream/develop'].filter(Boolean)) {
		if (gitLine(dir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) == null) continue;
		mergeBase = gitLine(dir, ['merge-base', sha, ref]);
		if (mergeBase != null) break;
	}
	if (mergeBase == null) return { ok: false, error: '本家との共通の祖先が見つからない' };
	// -z で読む（-z が無いと、ASCII 以外の文字を含むパスが引用符付きで出て、正規表現に当たらない）
	const diff = git(dir, ['diff', '--name-only', '-z', '--no-renames', mergeBase, sha]);
	if (!diff.ok) return { ok: false, error: '差分を読めない' };
	const paths = diff.stdout.split('\0').filter(Boolean);
	const executed = executedFilesOf(dir, sha);
	const risky = [...new Set([...riskyPaths(paths), ...paths.filter((p) => !/(^|\/)package\.json$/.test(p) && executed.has(p))])];
	const items = [];
	// digest は fork が本家から変えた部分（差分の patch-id）。本家が同じファイルを変えただけでは変わらない
	for (const p of risky) {
		const d = git(dir, ['diff', '--text', '--no-ext-diff', '--no-textconv', '--no-renames', mergeBase, sha, '--', `:(literal)${p}`]);
		if (!d.ok) return { ok: false, error: `${p} の差分を読めない` };
		const id = run('git', ['patch-id', '--stable'], { cwd: dir, input: d.stdout });
		items.push({ path: p, digest: id.stdout.trim().split(/\s+/)[0] || `(読めない:${d.stdout.length})` });
	}
	for (const p of paths.filter((x) => /(^|\/)package\.json$/.test(x))) {
		const before = git(dir, ['show', `${mergeBase}:${p}`]);
		const after = git(dir, ['show', `${sha}:${p}`]);
		const keys = riskyPackageKeys(before.ok ? before.stdout : null, after.ok ? after.stdout : null);
		let b = null;
		let a = null;
		try {
			b = before.ok ? JSON.parse(before.stdout) : {};
			a = after.ok ? JSON.parse(after.stdout) : {};
		} catch { /* 読めないときは鍵の名前だけで印を付ける */ }
		for (const k of keys) items.push({ path: `${p}#${k}`, digest: a == null ? '(読めない)' : keyDivergence(b?.[k], a?.[k]) });
	}
	return { ok: true, items, mergeBase };
}

/** 年月の版から、本家のタグの ref（あれば） */
export function upstreamTagRef(dir, calendarBase) {
	if (calendarBase == null) return null;
	const ref = `refs/tags/${calendarBase}`;
	return gitLine(dir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) != null ? ref : null;
}

/**
 * ビルドしてよいか（純関数）。新しい fork は入口の変更が 1 つでもあれば確認が必要、既知の variant は前回から増えたら確認が必要。
 * どちらも、確かめ済みの commit（reviewedItems）と同じ中身の項目は数えない
 * @returns {{ ok: boolean, note?: string, items: object[] }}
 */
export function judgeBuildTrust({ isNewFork, nextItems, prevItems, reviewedItems = [] }) {
	// reviewedItems: 人が中身を確かめた commit ごとの項目の一覧（reviewed-bases.json）。そこからの増分だけを数える
	const baselines = isNewFork ? reviewedItems : [prevItems, ...reviewedItems];
	const items = baselines.length === 0 ? (nextItems ?? []) : newRiskyItemsAgainst(baselines, nextItems);
	if (items.length === 0) return { ok: true, items };
	const list = items.slice(0, 8).map((i) => i.path).join('、') + (items.length > 8 ? ` ほか ${items.length - 8} 件` : '');
	return {
		ok: false,
		items,
		note: isNewFork
			? `fork が本家に対して依存・ビルドの入口を変えている（${list}）。中身を確かめてから足す`
			: `前回のビルドから、依存・ビルドの入口の変更が増えた（${list}）。中身を確かめてから作り直す`,
	};
}
