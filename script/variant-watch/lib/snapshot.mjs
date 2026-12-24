// 控え（origin/base-<flavor>）から作る variant の base を、variant-watch の中で作り直す（2026-12-25 から）。
// script/flavors.json の flavor に snapshot の取得元を書いたものが対象:
//   { "from": "tarball", "host": "<サーバー>" }        サーバーが /tarball/misskey-<版>.tar.gz で公開しているソース（ltn）。
//                                                       本家の近いタグを親に、tarball の中身を重ねた 1 コミットにする
//   { "from": "tree", "remote": "<remote>", "branch": "<branch>" }   fork のブランチの先頭のツリー（type4ny）。
//                                                       履歴を持ち込めない（GitHub の push の保護）ので、本家との共通の祖先を親にツリーだけを載せた 1 コミットにする
// 手順は 2026-12-20 の ltn（journal/2026-12-11.md）・2026-12-24 の type4ny（journal/2026-12-21.md）の手作業を機械にしたもの。
//
// tarball は信用しないデータとして扱う:
//   - サーバーは flavors.json に書いたもの、版は /api/meta の version で、どちらも形を確かめてから URL にする。リダイレクトは辿らない
//   - 大きさ・件数の上限。中の名前は、絶対パス・..・.git・制御文字・バックスラッシュ・大文字小文字だけ違う重複を断る。
//     通常のファイル以外（シンボリックリンク・ハードリンク・デバイス）が 1 つでもあれば断る
//   - 展開は新しい空の場所に、所有者を持ち込まずに行い、展開したあとで中を歩いて、通常のファイルとディレクトリだけで、名前の一覧と一致するかを確かめる
//   - git に入れるときは git add を使わず（.gitattributes のフィルタを動かさない）、hash-object --no-filters で中身だけを入れる。
//     展開した場所では git を実行しない（その場所を作業ツリーにしない）
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createWriteStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { git, gitLine, run } from './proc.mjs';
import { splitCalendarVersion } from './classify.mjs';

export const TARBALL_LIMITS = { maxBytes: 300 * 1024 * 1024, maxUnpackedBytes: 3 * 1024 * 1024 * 1024, maxEntries: 60_000, downloadMs: 10 * 60_000 };

/** tarball の中で、取り込まないもの（ltn の手順。fluent-emojis は submodule で、中に .git のファイルがある） */
export const EXCLUDED_PREFIXES = ['fluent-emojis/'];

const SAFE_VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,79}$/;
const SAFE_HOST_RE = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const SAFE_REF_PART_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,100}$/;
const UPSTREAM_TAG_RE = /^\d{4}\.\d{1,2}\.\d+(?:-(?:alpha|beta|rc)\.\d+)?$/;

/**
 * flavors.json の snapshot の指定を確かめる（純関数）
 * @returns {{ ok: true, source: object } | { ok: false, note: string }}
 */
export function snapshotSource(entry, { flavor, base, servers = [] }) {
	const s = entry?.snapshot;
	const manual = `base が控え（${base}）に固定されていて、script/flavors.json の ${flavor} に snapshot の取得元が無い。手で base-${flavor} を作り直す（add-frontend-variant スキル）`;
	if (s == null || typeof s !== 'object') return { ok: false, note: manual };
	if (s.from === 'tarball') {
		if (typeof s.host !== 'string' || !SAFE_HOST_RE.test(s.host)) return { ok: false, note: `script/flavors.json の ${flavor} の snapshot.host の形が想定外` };
		if (servers.length > 0 && !servers.some((x) => x.host === s.host)) return { ok: false, note: `版の不一致のサーバー（${servers.map((x) => x.host).join('・')}）が、tarball の取得元（${s.host}）と違う。どのソースで作るかを確かめる` };
		return { ok: true, source: { from: 'tarball', host: s.host } };
	}
	if (s.from === 'tree') {
		if (typeof s.remote !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/.test(s.remote) || typeof s.branch !== 'string' || !SAFE_REF_PART_RE.test(s.branch) || s.branch.includes('..')) {
			return { ok: false, note: `script/flavors.json の ${flavor} の snapshot（remote・branch）の形が想定外` };
		}
		return { ok: true, source: { from: 'tree', remote: s.remote, branch: s.branch } };
	}
	return { ok: false, note: `script/flavors.json の ${flavor} の snapshot.from（${String(s.from)}）が tarball・tree のどちらでもない` };
}

/** tarball の URL（純関数。サーバーと版の形を確かめる） */
export function tarballUrl(host, version) {
	if (typeof host !== 'string' || !SAFE_HOST_RE.test(host)) throw new Error(`サーバーの名前の形が想定外: ${String(host).slice(0, 80)}`);
	if (typeof version !== 'string' || !SAFE_VERSION_RE.test(version)) throw new Error(`版の形が想定外: ${String(version).slice(0, 80)}`);
	return `https://${host}/tarball/misskey-${version}.tar.gz`;
}

const isExcluded = (name) => EXCLUDED_PREFIXES.some((p) => name === p.slice(0, -1) || name.startsWith(p));

/**
 * tar の一覧（名前と種類・大きさ）を確かめる（純関数）
 * @param {Array<{ name: string, type: string, size: number }>} entries type は tar -tv の 1 文字目（- 通常のファイル・d ディレクトリ・l リンク…）
 * @returns {{ ok: boolean, problems: string[], files: string[], totalBytes: number }}
 */
export function checkEntries(entries, { maxEntries = TARBALL_LIMITS.maxEntries, maxUnpackedBytes = TARBALL_LIMITS.maxUnpackedBytes } = {}) {
	const problems = [];
	const files = [];
	const seen = new Map();
	let totalBytes = 0;
	if (entries.length > maxEntries) problems.push(`件数が多すぎる（${entries.length} 件）`);
	for (const e of entries) {
		const raw = String(e.name ?? '');
		const name = raw.replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
		const bad = (why) => problems.push(`${why}: ${JSON.stringify(raw).slice(0, 120)}`);
		if (name === '' || name === '.') continue;
		if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) { bad('絶対パス'); continue; }
		// eslint-disable-next-line no-control-regex -- 制御文字を含む名前を断る
		if (/[\u0000-\u001f\u007f\\]/.test(raw)) { bad('制御文字・バックスラッシュを含む名前'); continue; }
		const parts = name.split('/');
		if (parts.some((p) => p === '..' || p === '')) { bad('.. か空の段を含む名前'); continue; }
		if (isExcluded(name)) continue;
		if (parts.some((p) => p.toLowerCase() === '.git')) { bad('.git を含む名前'); continue; }
		if (e.type === 'd') continue;
		if (e.type !== '-') { bad(`通常のファイルではない（種類 ${e.type}）`); continue; }
		if (!Number.isFinite(e.size) || e.size < 0) { bad('大きさを読めない'); continue; }
		const folded = name.normalize('NFC').toLowerCase();
		if (seen.has(folded)) { bad(seen.get(folded) === name ? '同じ名前が 2 回ある' : '大文字小文字だけ違う名前がある'); continue; }
		seen.set(folded, name);
		totalBytes += e.size;
		files.push(name);
	}
	if (totalBytes > maxUnpackedBytes) problems.push(`展開したときの大きさが大きすぎる（${Math.round(totalBytes / 1024 / 1024)}MB）`);
	return { ok: problems.length === 0, problems, files, totalBytes };
}

/** tar -tv の 1 行から種類と大きさを読む（bsdtar・GNU tar。LC_ALL=C で実行したもの）。純関数 */
export function parseTarVerboseLine(line) {
	const m = /^(\S)\S*\s+\S+\s+\S+\s+\S+\s+(\d+)\s/.exec(line) ?? /^(\S)\S*\s+\S+\/\S+\s+(\d+)\s/.exec(line);
	return m == null ? { type: line.charAt(0) || '?', size: NaN } : { type: m[1], size: Number(m[2]) };
}

/**
 * 本家のタグのうち、tarball の親の候補（純関数）。tarball の版の年月の版と同じ年月のタグ（試験版を含む）と、それより前の最新の正式版
 * @param {string[]} tags 本家のタグの名前
 * @param {string} version tarball の package.json の版（例 2026.12.1-ltn.29309）
 */
export function candidateTags(tags, version) {
	const cal = splitCalendarVersion(version);
	if (cal == null) return [];
	const cmp = (a, b) => a.localeCompare(b, undefined, { numeric: true });
	const valid = [...new Set(tags)].filter((t) => UPSTREAM_TAG_RE.test(t));
	const same = valid.filter((t) => splitCalendarVersion(t)?.base === cal.base);
	const releases = valid.filter((t) => /^\d{4}\.\d{1,2}\.\d+$/.test(t) && cmp(t, cal.base) < 0).sort(cmp);
	return [...(releases.length > 0 ? [releases.at(-1)] : []), ...same.sort(cmp)];
}

/**
 * 親のツリーで消すもの（純関数）: packages/ の下で tarball に無いファイル。*ignore と .vscode は tarball に入らないので本家のまま残す
 * （2026-12-20 の ltn の手順）
 */
export function deletionsFor(parentPaths, tarballFiles) {
	const have = new Set(tarballFiles);
	return parentPaths.filter((p) => p.startsWith('packages/') && !have.has(p) && !/(^|\/)[^/]*ignore$/.test(p) && !p.split('/').includes('.vscode'));
}

/** shortstat の行から変わったファイルの数（純関数） */
export function parseShortstat(text) {
	const m = /(\d+) files? changed/.exec(String(text ?? ''));
	return m == null ? 0 : Number(m[1]);
}

/** 候補のうち、差分が一番小さいもの（同じなら新しいほう）。純関数 */
export function pickParent(results) {
	const ok = results.filter((r) => r.tree != null);
	if (ok.length === 0) return null;
	return ok.reduce((best, r) => (r.changed <= best.changed ? r : best));
}

// ---------------------------------------------------------------- 取得・展開

/** tarball を取る（リダイレクトは辿らない・大きさの上限）。sha256 を返す */
export async function downloadTarball(url, dest, { maxBytes = TARBALL_LIMITS.maxBytes, timeoutMs = TARBALL_LIMITS.downloadMs, fetchImpl = fetch } = {}) {
	const res = await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': 'MissRirica-variant-watch' } });
	if (res.status !== 200) throw new Error(`tarball を取れない（HTTP ${res.status}）`);
	const declared = Number(res.headers.get('content-length') ?? NaN);
	if (Number.isFinite(declared) && declared > maxBytes) throw new Error(`tarball が大きすぎる（${Math.round(declared / 1024 / 1024)}MB）`);
	const hash = createHash('sha256');
	let bytes = 0;
	// pipeline: 書き込みの失敗（ディスクの空き不足など）も例外として返す
	await pipeline(
		Readable.from(res.body),
		async function* (src) {
			for await (const chunk of src) {
				bytes += chunk.length;
				if (bytes > maxBytes) throw new Error(`tarball が大きすぎる（${Math.round(maxBytes / 1024 / 1024)}MB を超えた）`);
				hash.update(chunk);
				yield chunk;
			}
		},
		createWriteStream(dest, { flags: 'wx' }),
	);
	return { bytes, sha256: hash.digest('hex') };
}

/** tarball の一覧を読む（名前は -t、種類と大きさは -tv。同じ順に並ぶ） */
export function listTarball(file) {
	const env = { LC_ALL: 'C', LANG: 'C' };
	const names = run('tar', ['-tzf', file], { env, timeoutMs: 5 * 60_000 });
	// --numeric-owner: 所有者の名前に空白を入れて、大きさの欄をずらされないようにする
	const verbose = run('tar', ['--numeric-owner', '-tvzf', file], { env, timeoutMs: 5 * 60_000 });
	if (!names.ok || !verbose.ok) return { ok: false, error: `tarball の一覧を読めない（${(names.stderr || verbose.stderr).trim().split('\n')[0] ?? ''}）` };
	const n = names.stdout.split('\n').filter((l) => l !== '');
	const v = verbose.stdout.split('\n').filter((l) => l !== '');
	if (n.length !== v.length) return { ok: false, error: `tarball の一覧の行数が合わない（名前に改行を含む疑い。${n.length} と ${v.length}）` };
	return { ok: true, entries: n.map((name, i) => ({ name, ...parseTarVerboseLine(v[i]) })) };
}

/** 展開した場所を歩いて、通常のファイルとディレクトリだけか・名前の一覧と一致するかを確かめる */
export function verifyExtracted(root, expectedFiles) {
	const found = [];
	const problems = [];
	const walk = (rel) => {
		for (const name of readdirSync(join(root, rel))) {
			const r = rel === '' ? name : `${rel}/${name}`;
			const st = lstatSync(join(root, r));
			if (st.isDirectory()) walk(r);
			else if (st.isFile()) found.push(r);
			else problems.push(`通常のファイルではないものが展開された: ${r.slice(0, 120)}`);
		}
	};
	walk('');
	const want = new Set(expectedFiles.map((f) => f.normalize('NFC')));
	const got = new Set(found.map((f) => f.normalize('NFC')));
	for (const f of got) if (!want.has(f)) problems.push(`一覧に無いファイルが展開された: ${f.slice(0, 120)}`);
	for (const f of want) if (!got.has(f)) problems.push(`一覧にあるのに展開されなかった: ${f.slice(0, 120)}`);
	return { ok: problems.length === 0, problems: problems.slice(0, 20), files: found };
}

/** tarball を新しい空の場所に展開する（所有者を持ち込まない。取り込まないもの〔fluent-emojis〕は展開しない） */
export function extractTarball(file, dir) {
	if (existsSync(dir)) return { ok: false, error: `展開先 ${dir} がもうある` };
	mkdirSync(dir, { recursive: true });
	const excludes = EXCLUDED_PREFIXES.flatMap((p) => ['--exclude', p.slice(0, -1), '--exclude', `${p}*`]);
	const r = run('tar', ['-xzf', file, '-C', dir, '--no-same-owner', ...excludes], { env: { LC_ALL: 'C' }, timeoutMs: 10 * 60_000 });
	if (!r.ok) return { ok: false, error: `展開できない（${r.stderr.trim().split('\n')[0] ?? ''}）` };
	return { ok: true };
}

// ---------------------------------------------------------------- git

/** ファイルの中身を git のオブジェクトにする（フィルタを通さない）。mode は実行の印で決める */
function hashFiles(misskey, root, files) {
	const abs = files.map((f) => join(root, f));
	const r = run('git', ['hash-object', '-w', '--no-filters', '--stdin-paths'], { cwd: misskey, input: `${abs.join('\n')}\n`, timeoutMs: 10 * 60_000 });
	if (!r.ok) return { ok: false, error: `hash-object に失敗（${r.stderr.trim().split('\n')[0] ?? ''}）` };
	const shas = r.stdout.trim().split('\n');
	if (shas.length !== files.length) return { ok: false, error: 'hash-object の結果の数が合わない' };
	return { ok: true, entries: files.map((f, i) => ({ path: f, sha: shas[i], mode: statSync(join(root, f)).mode & 0o111 ? '100755' : '100644' })) };
}

/** 親のツリーに tarball の中身を重ねたツリー（一時的な index で作る） */
function overlayTree(misskey, parentSha, entries, tmpIndex) {
	rmSync(tmpIndex, { force: true });
	const env = { GIT_INDEX_FILE: tmpIndex };
	const read = run('git', ['read-tree', parentSha], { cwd: misskey, env });
	if (!read.ok) return { ok: false, error: `read-tree ${parentSha.slice(0, 10)}: ${read.stderr.trim()}` };
	const add = run('git', ['update-index', '-z', '--replace', '--index-info'], { cwd: misskey, env, input: entries.map((e) => `${e.mode} ${e.sha}\t${e.path}\0`).join(''), timeoutMs: 5 * 60_000 });
	if (!add.ok) return { ok: false, error: `update-index: ${add.stderr.trim().split('\n')[0]}` };
	const ls = run('git', ['ls-tree', '-r', '-z', '--name-only', parentSha, '--', 'packages'], { cwd: misskey, timeoutMs: 60_000 });
	const removals = deletionsFor(ls.stdout.split('\0').filter(Boolean), entries.map((e) => e.path));
	if (removals.length > 0) {
		const rm = run('git', ['update-index', '-z', '--index-info'], { cwd: misskey, env, input: removals.map((p) => `0 ${'0'.repeat(40)}\t${p}\0`).join('') });
		if (!rm.ok) return { ok: false, error: `update-index（削除）: ${rm.stderr.trim().split('\n')[0]}` };
	}
	const tree = run('git', ['write-tree'], { cwd: misskey, env });
	rmSync(tmpIndex, { force: true });
	return tree.ok ? { ok: true, tree: tree.stdout.trim(), removals } : { ok: false, error: `write-tree: ${tree.stderr.trim()}` };
}

/** 本家のタグの一覧（upstream に問い合わせる）と、候補のタグを手元に取る */
function fetchCandidateTags(misskey, version) {
	const ls = git(misskey, ['ls-remote', '--tags', '--refs', 'upstream'], { timeoutMs: 120_000 });
	if (!ls.ok) return { ok: false, error: `本家のタグを読めない（${ls.stderr.trim().split('\n')[0] ?? ''}）` };
	const tags = ls.stdout.split('\n').map((l) => /\trefs\/tags\/(\S+)$/.exec(l)?.[1]).filter(Boolean);
	const candidates = candidateTags(tags, version);
	if (candidates.length === 0) return { ok: false, error: `tarball の版（${version}）に近い本家のタグが無い` };
	const missing = candidates.filter((t) => gitLine(misskey, ['rev-parse', '--verify', '--quiet', `refs/tags/${t}^{commit}`]) == null);
	if (missing.length > 0) {
		const f = git(misskey, ['fetch', '--no-tags', 'upstream', ...missing.map((t) => `refs/tags/${t}:refs/tags/${t}`)], { timeoutMs: 10 * 60_000 });
		if (!f.ok) return { ok: false, error: `本家のタグを取れない（${f.stderr.trim().split('\n').slice(-1)[0] ?? ''}）` };
	}
	return { ok: true, candidates };
}

/** 前の控え（origin/base-<flavor>）と同じツリー・同じ親なら、それを使う（作り直しても同じ commit にする） */
function reuseIfSame(misskey, existingSha, tree, parentSha) {
	if (existingSha == null) return null;
	const t = gitLine(misskey, ['rev-parse', '--verify', '--quiet', `${existingSha}^{tree}`]);
	const p = gitLine(misskey, ['rev-parse', '--verify', '--quiet', `${existingSha}^1`]);
	return t === tree && p === parentSha ? existingSha : null;
}

function commitTree(misskey, { tree, parent, message, date }) {
	const env = { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
	const r = run('git', ['commit-tree', tree, '-p', parent, '-m', message], { cwd: misskey, env });
	return r.ok ? { ok: true, sha: r.stdout.trim() } : { ok: false, error: `commit-tree: ${r.stderr.trim()}` };
}

/**
 * tarball から base を作る。unsafe: true は tarball の中身が想定外（取り込まずに「確認が必要」にする）
 * @param {{ misskey: string, workDir: string, host: string, version: string, flavor: string, existingSha: string | null, date: string, fetchImpl?: typeof fetch }} opts
 */
export async function tarballSnapshot({ misskey, workDir, host, version, flavor, existingSha = null, date, fetchImpl = fetch }) {
	let url;
	try {
		url = tarballUrl(host, version);
	} catch (err) {
		return { ok: false, unsafe: true, error: err.message };
	}
	rmSync(workDir, { recursive: true, force: true });
	mkdirSync(workDir, { recursive: true });
	const file = join(workDir, 'source.tar.gz');
	let dl;
	try {
		dl = await downloadTarball(url, file, { fetchImpl });
	} catch (err) {
		return { ok: false, error: `${url}: ${err.message}` };
	}
	const listed = listTarball(file);
	if (!listed.ok) return { ok: false, unsafe: true, error: listed.error, url, sha256: dl.sha256 };
	const checked = checkEntries(listed.entries);
	if (!checked.ok) return { ok: false, unsafe: true, error: `tarball の中身が想定外: ${checked.problems.slice(0, 5).join('／')}`, url, sha256: dl.sha256 };
	const root = join(workDir, 'src');
	const ex = extractTarball(file, root);
	if (!ex.ok) return { ok: false, unsafe: true, error: ex.error, url, sha256: dl.sha256 };
	const walked = verifyExtracted(root, checked.files);
	if (!walked.ok) return { ok: false, unsafe: true, error: `展開した中身が想定外: ${walked.problems.slice(0, 5).join('／')}`, url, sha256: dl.sha256 };
	let pkgVersion = null;
	try {
		pkgVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8')).version ?? null;
	} catch { /* 下で断る */ }
	if (pkgVersion !== version) return { ok: false, unsafe: true, error: `tarball の package.json の版（${String(pkgVersion).slice(0, 60)}）がサーバーの版（${version}）と違う`, url, sha256: dl.sha256 };

	const hashed = hashFiles(misskey, root, checked.files);
	if (!hashed.ok) return { ok: false, error: hashed.error, url, sha256: dl.sha256 };
	const tags = fetchCandidateTags(misskey, version);
	if (!tags.ok) return { ok: false, error: tags.error, url, sha256: dl.sha256 };
	const results = [];
	for (const tag of tags.candidates) {
		const parentSha = gitLine(misskey, ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`]);
		if (parentSha == null) continue;
		const ov = overlayTree(misskey, parentSha, hashed.entries, join(workDir, `index-${tag}`));
		if (!ov.ok) {
			results.push({ tag, parentSha, tree: null, error: ov.error });
			continue;
		}
		const stat = git(misskey, ['diff-tree', '--shortstat', '-r', `${parentSha}^{tree}`, ov.tree]);
		results.push({ tag, parentSha, tree: ov.tree, changed: parseShortstat(stat.stdout), removals: ov.removals.length });
	}
	const best = pickParent(results);
	if (best == null) return { ok: false, error: `ツリーを作れない（${results.map((r) => r.error).filter(Boolean).slice(0, 2).join('／')}）`, url, sha256: dl.sha256 };
	const message = `${flavor}: ${host} の tarball misskey-${version}.tar.gz（sha256 ${dl.sha256}）を本家 ${best.tag} の上に重ねる\n\nvariant-watch が作成。packages/ の下で tarball に無いファイル ${best.removals} 件を消し、fluent-emojis/ は入れない。`;
	const reused = reuseIfSame(misskey, existingSha, best.tree, best.parentSha);
	const made = reused != null ? { ok: true, sha: reused } : commitTree(misskey, { tree: best.tree, parent: best.parentSha, message, date });
	if (!made.ok) return { ok: false, error: made.error, url, sha256: dl.sha256 };
	rmSync(root, { recursive: true, force: true }); // tarball 自体は logs/ に残す（何を取り込んだかの記録）
	return {
		ok: true,
		sha: made.sha,
		reused: reused != null,
		parentTag: best.tag,
		parentSha: best.parentSha,
		tree: best.tree,
		url,
		sha256: dl.sha256,
		bytes: dl.bytes,
		files: checked.files.length,
		changedFromParent: best.changed,
		candidates: results.map((r) => ({ tag: r.tag, changed: r.changed ?? null, error: r.error ?? null })),
		source: `${url}（sha256 ${dl.sha256}、${checked.files.length} ファイル）を本家 ${best.tag} の上に重ねた`,
	};
}

/**
 * fork のブランチの先頭のツリーから base を作る（親は本家との共通の祖先）
 * @param {{ misskey: string, remote: string, branch: string, flavor: string, existingSha: string | null, date: string }} opts
 */
export function treeSnapshot({ misskey, remote, branch, flavor, existingSha = null, date }) {
	const url = gitLine(misskey, ['remote', 'get-url', remote]);
	if (url == null) return { ok: false, unsafe: true, error: `misskey/ に remote ${remote} が無い` };
	const f = git(misskey, ['fetch', '--no-tags', remote, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`], { timeoutMs: 10 * 60_000 });
	if (!f.ok) return { ok: false, error: `${remote}/${branch} を取れない（${f.stderr.trim().split('\n').slice(-1)[0] ?? ''}）` };
	const head = gitLine(misskey, ['rev-parse', '--verify', `refs/remotes/${remote}/${branch}^{commit}`]);
	const tree = gitLine(misskey, ['rev-parse', '--verify', `refs/remotes/${remote}/${branch}^{tree}`]);
	const parentSha = head == null ? null : gitLine(misskey, ['merge-base', head, 'refs/remotes/upstream/develop']);
	if (head == null || tree == null || parentSha == null) return { ok: false, error: `${remote}/${branch} と本家 develop の共通の祖先が見つからない` };
	const reused = reuseIfSame(misskey, existingSha, tree, parentSha);
	const message = `${flavor}: ${remote}/${branch} ${head}（${url}）のツリーを、本家との共通の祖先 ${parentSha.slice(0, 10)} の上に 1 コミットで載せる\n\nvariant-watch が作成。fork の履歴は持ち込まない（GitHub の push の保護）。`;
	const made = reused != null ? { ok: true, sha: reused } : commitTree(misskey, { tree, parent: parentSha, message, date });
	if (!made.ok) return { ok: false, error: made.error };
	return { ok: true, sha: made.sha, reused: reused != null, parentSha, parentTag: null, head, tree, source: `${remote}/${branch} ${head.slice(0, 10)}（${url}）のツリーを本家との共通の祖先 ${parentSha.slice(0, 10)} の上に載せた` };
}
