// variant-watch の misskey/（fork misskey4ririca）まわりの git 操作。Plan 0010 項目 3。
// 作業はすべて worktree の misskey/（いつもの misskey/ の git worktree）で行う。ref・remote・rerere の記録はいつもの misskey/ と共有する
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { forkRepository, splitCalendarVersion, stripCommitHash } from './classify.mjs';
import { git, gitLine } from './proc.mjs';
import { versionFromSpec } from '../../lib/flavor-version.mjs';
import { sameServerVersion } from '../../../src/shell/variant-select.js';

const UPSTREAM_TAG_RE = /^\d{4}\.\d{1,2}\.\d+$/;
const SAFE_BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,100}$/;
/** base にするタグの名前（flavors.json の base に名前だけで書くので、describeBase が remote のブランチと読み違えないよう / を含めない） */
const SAFE_TAG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;
/** 本家のタグの形（試験版を含む）。fork には本家のタグがコピーされていることが多く、版の名前で引くと本家のソースを fork として作ってしまう */
const UPSTREAM_LIKE_TAG_RE = /^\d{4}\.\d{1,2}\.\d+(?:-(?:alpha|beta|rc)(?:[.-]?\d+)*)?$/i;
/** rev-parse で特別な意味を持つ名前（タグの名前として base に書くと別のものを指す） */
const RESERVED_REF_RE = /^(?:HEAD|FETCH_HEAD|ORIG_HEAD|MERGE_HEAD|CHERRY_PICK_HEAD|REVERT_HEAD|AUTO_MERGE|stash)$/i;

export function remotes(dir) {
	const r = git(dir, ['remote', '-v']);
	const map = new Map();
	for (const line of r.stdout.split('\n')) {
		const m = /^(\S+)\s+(\S+)\s+\(fetch\)$/.exec(line.trim());
		if (m != null) map.set(m[1], m[2]);
	}
	return map;
}

const normUrl = (u) => String(u ?? '').toLowerCase().replace(/\.git$/, '').replace(/\/$/, '');

/**
 * flavors.json の base から、取ってくる ref と種類を決める（純関数に近い。remote の一覧だけ読む）
 * @returns {{ kind: 'upstream-tag' | 'remote-branch' | 'tag' | 'snapshot', ref: string, remote?: string, branch?: string, tag?: string }}
 */
export function describeBase(base, remoteNames) {
	if (UPSTREAM_TAG_RE.test(base)) return { kind: 'upstream-tag', ref: base, remote: 'upstream', tag: base };
	if (base.startsWith('origin/base-')) return { kind: 'snapshot', ref: base };
	const slash = base.indexOf('/');
	if (slash > 0 && remoteNames.has(base.slice(0, slash))) {
		return { kind: 'remote-branch', ref: base, remote: base.slice(0, slash), branch: base.slice(slash + 1) };
	}
	return { kind: 'tag', ref: base, tag: base };
}

/** 統合の前に、統合スクリプトが読む ref を取ってくる（origin の ririca/*・upstream/develop・base） */
export function fetchForIntegration(dir, baseInfo) {
	const steps = [
		['fetch', '--no-tags', '--prune', 'origin'],
		['fetch', '--no-tags', 'upstream', 'develop'],
	];
	if (baseInfo.kind === 'upstream-tag') steps.push(['fetch', '--no-tags', 'upstream', `refs/tags/${baseInfo.tag}:refs/tags/${baseInfo.tag}`]);
	else if (baseInfo.kind === 'remote-branch') steps.push(['fetch', '--no-tags', baseInfo.remote, `+refs/heads/${baseInfo.branch}:refs/remotes/${baseInfo.remote}/${baseInfo.branch}`]);
	// fork のタグ（新しい fork の base。remote が分かるときだけ取る）。+ を付けない: 同じ名前のタグが別の中身で手元にあれば上書きせずに止まる
	else if (baseInfo.kind === 'tag' && baseInfo.remote != null) steps.push(['fetch', '--no-tags', baseInfo.remote, `refs/tags/${baseInfo.tag}:refs/tags/${baseInfo.tag}`]);
	for (const args of steps) {
		const r = git(dir, args, { timeoutMs: 10 * 60_000 });
		if (!r.ok) return { ok: false, error: `git ${args.join(' ')}: ${r.stderr.trim().split('\n').slice(-2).join(' ')}` };
	}
	// upstream/develop は fetch <remote> <branch> では FETCH_HEAD にしか入らないので、追跡ブランチも合わせる
	git(dir, ['fetch', '--no-tags', 'upstream', '+refs/heads/develop:refs/remotes/upstream/develop'], { timeoutMs: 10 * 60_000 });
	// fork のタグは refs/tags/ で引く（名前だけだと同じ名前のブランチなどを指すことがある）
	const ref = baseInfo.kind === 'tag' && baseInfo.remote != null ? `refs/tags/${baseInfo.tag}` : baseInfo.ref;
	const sha = gitLine(dir, ['rev-parse', '--verify', `${ref}^{commit}`]);
	if (sha == null) return { ok: false, error: `${baseInfo.ref} が見つからない` };
	return { ok: true, sha };
}

/** git ls-remote --heads --tags の出力から、ブランチとタグの名前を取り出す（純関数。注釈付きのタグの ^{} の行は名前に数えない） */
export function parseLsRemote(text) {
	const heads = [];
	const tags = [];
	for (const line of String(text ?? '').split('\n')) {
		const m = /^[0-9a-f]{40,64}\s+refs\/(heads|tags)\/(\S+)$/.exec(line.trim());
		if (m == null || m[2].endsWith('^{}')) continue;
		(m[1] === 'heads' ? heads : tags).push(m[2]);
	}
	return { heads, tags };
}

/**
 * repositoryUrl の /tree/<ref> から、取ってくる ref を決める（純関数）。
 * /tree/<ref> がブランチならそのブランチ。ブランチに無ければタグを探し、サーバーの版と同じ名前のタグ（末尾のコミットのハッシュを外した名前も見る）を
 * /tree/<ref> のタグより優先する（管理者が repositoryUrl を古いタグのまま置いていることがある。n-kaiwai.work は .2 のまま、サーバーは .6。MISSRIRICA-9C）
 * @param {{ heads: string[], tags: string[] }} refs
 * @param {{ treeRef: string, serverVersion?: string | null }} opts
 * @returns {{ ok: true, kind: 'branch' | 'tag', name: string } | { ok: false, error: string }}
 */
export function pickForkRef(refs, { treeRef, serverVersion = null }) {
	if (refs.heads.includes(treeRef)) return { ok: true, kind: 'branch', name: treeRef };
	// サーバーの版から引く候補は、本家のタグの形のものを外す（fork にコピーされた本家のタグを選ばない）。/tree/<ref> は管理者が指したものなのでそのまま見る
	const fromVersion = [serverVersion, serverVersion != null ? stripCommitHash(serverVersion) : null].filter((v) => typeof v === 'string' && v !== '' && !UPSTREAM_LIKE_TAG_RE.test(v));
	const tag = [...fromVersion, treeRef].find((c) => refs.tags.includes(c));
	if (tag != null) return { ok: true, kind: 'tag', name: tag };
	return { ok: false, error: `repositoryUrl の /tree/${treeRef} が fork のブランチにもタグにも無い${serverVersion != null ? `（サーバーの版 ${serverVersion} のタグも無い）` : ''}` };
}

/**
 * 新しい fork の remote を用意する（同じ URL の remote があればそれを使う）。取ってくるブランチかタグも決める。
 * branch（repositoryUrl の /tree/<ref>）があれば ls-remote でブランチかタグかを確かめる（pickForkRef）。無ければ既定のブランチ。
 * タグに決まったときは base をタグの名前にする（script/flavors.json の azkey・mogestudio と同じ書き方。fetchForIntegration に remote を渡すと取ってくる）
 * @returns {{ ok: true, remote: string, added: boolean, branch?: string, tag?: string, base: string } | { ok: false, remote?: string, added?: boolean, error: string }}
 */
export function ensureForkRemote(dir, { name, url, branch, serverVersion = null }) {
	const existing = [...remotes(dir)].find(([, u]) => normUrl(u) === normUrl(url));
	let remote = existing?.[0] ?? null;
	let added = false;
	if (remote == null) {
		if (remotes(dir).has(name)) return { ok: false, error: `remote ${name} は別の URL で使われている` };
		const r = git(dir, ['remote', 'add', name, url]);
		if (!r.ok) return { ok: false, error: `remote を足せない: ${r.stderr.trim()}` };
		remote = name;
		added = true;
	}
	let useBranch = branch;
	if (useBranch == null) {
		const r = git(dir, ['ls-remote', '--symref', url, 'HEAD'], { timeoutMs: 60_000 });
		const m = /^ref: refs\/heads\/(\S+)\s+HEAD/m.exec(r.stdout);
		if (m == null) return { ok: false, remote, added, error: `既定のブランチが分からない（${r.stderr.trim().split('\n')[0] ?? ''}）` };
		useBranch = m[1];
	} else {
		const r = git(dir, ['ls-remote', '--heads', '--tags', url], { timeoutMs: 60_000 });
		if (!r.ok) return { ok: false, remote, added, transient: true, error: `fork のブランチ・タグを読めない（${r.stderr.trim().split('\n')[0] ?? ''}）` };
		const picked = pickForkRef(parseLsRemote(r.stdout), { treeRef: useBranch, serverVersion });
		if (!picked.ok) return { ok: false, remote, added, error: picked.error };
		if (picked.kind === 'tag') {
			// タグの名前もサーバーの repositoryUrl・版（外から来る値）由来。refspec と flavors.json の base に入れるので形を絞る
			if (!SAFE_TAG_RE.test(picked.name) || RESERVED_REF_RE.test(picked.name) || picked.name.includes('..') || picked.name.endsWith('.lock')) {
				return { ok: false, remote, added, error: `タグの名前の形が想定外（${picked.name}）` };
			}
			if (UPSTREAM_LIKE_TAG_RE.test(picked.name)) return { ok: false, remote, added, error: `fork のタグ ${picked.name} は本家のタグと同じ形で、本家のタグと取り違える。base を手で決める` };
			return { ok: true, remote, added, tag: picked.name, base: picked.name };
		}
		useBranch = picked.name;
	}
	// ブランチ名はサーバーの repositoryUrl（外から来る値）由来。refspec に入れるので、ふつうのブランチ名の形だけを受け付ける
	if (!SAFE_BRANCH_RE.test(useBranch) || useBranch.includes('..') || useBranch.endsWith('.lock')) {
		return { ok: false, remote, added, error: `ブランチ名の形が想定外（${useBranch}）` };
	}
	return { ok: true, remote, added, branch: useBranch, base: `${remote}/${useBranch}` };
}

// ---------------------------------------------------------------- base がタグの variant の作り直し

/** タグの名前を base（flavors.json・refspec）に入れてよい形か */
export function isSafeTagName(name) {
	return typeof name === 'string' && SAFE_TAG_RE.test(name) && !RESERVED_REF_RE.test(name) && !name.includes('..') && !name.endsWith('.lock');
}

/** タグの名前の先頭の v（v2026.12.1-azk.2）を外す。版と突き合わせるときだけ使う */
const stripTagPrefix = (name) => String(name).replace(/^v(?=\d)/i, '');

/**
 * git ls-remote --tags の出力から、タグの名前 → commit（純関数）。
 * 注釈付きのタグは ^{} の行（タグが指す commit）を採る。lightweight のタグはその行の値が commit
 * @returns {Map<string, string>}
 */
export function parseLsRemoteTags(text) {
	const direct = new Map();
	const peeled = new Map();
	for (const line of String(text ?? '').split('\n')) {
		const m = /^([0-9a-f]{40,64})\s+refs\/tags\/(\S+)$/.exec(line.trim());
		if (m == null) continue;
		if (m[2].endsWith('^{}')) peeled.set(m[2].slice(0, -3), m[1]);
		else direct.set(m[2], m[1]);
	}
	return new Map([...direct].map(([name, sha]) => [name, peeled.get(name) ?? sha]));
}

/**
 * base がタグの variant の fork の remote（純関数）。flavor と同じ名前の remote を先に（azkey・cherrypick・narikiri）、
 * 無ければ代表のサーバー（作り直しの的にしたもの）の repositoryUrl と同じ URL の remote（mogestudio は moge、hataskey は hata）。
 * 共有の variant では別の fork を名乗るサーバーもあるので、代表の 1 台だけを見る。origin・upstream は fork の remote にしない
 * @param {Map<string, string>} remoteMap remote の名前 → URL（remotes() の結果）
 * @param {{ flavor: string, repositoryUrl?: string | null }} opts
 * @returns {{ remote: string, url: string } | null}
 */
export function forkRemoteFor(remoteMap, { flavor, repositoryUrl = null }) {
	const usable = (name) => !['origin', 'upstream'].includes(name);
	if (remoteMap.has(flavor) && usable(flavor)) return { remote: flavor, url: remoteMap.get(flavor) };
	const repo = forkRepository(repositoryUrl);
	if (repo == null) return null;
	const hit = [...remoteMap].find(([name, url]) => usable(name) && normUrl(url) === normUrl(repo.url));
	return hit != null ? { remote: hit[0], url: hit[1] } : null;
}

/**
 * タグの一覧から、サーバーの版と同じ名前のタグを選ぶ（純関数）。
 * 名前の突き合わせは、シェルの版の比べ方（sameServerVersion。末尾のコミットのハッシュ・io と mhq の揺れを揃える）に、先頭の v の有無を足したもの。
 * 本家のタグの形のタグ（fork にコピーされた本家のタグ）と、base に書けない形の名前は選ばない
 * @param {Map<string, string>} tags タグの名前 → commit
 * @returns {{ ok: true, name: string, commit: string } | { ok: false, ambiguous: true, names: string[] } | null} 無ければ null
 */
export function pickTagByName(tags, serverVersion) {
	if (typeof serverVersion !== 'string' || serverVersion.trim() === '') return null;
	const hits = [...tags.keys()].filter((n) => isSafeTagName(n) && !UPSTREAM_LIKE_TAG_RE.test(stripTagPrefix(n)) && sameServerVersion(serverVersion, stripTagPrefix(n)));
	return pickOne(hits, tags, serverVersion);
}

/** 当たったタグが 1 つの commit にまとまれば、名前がサーバーの版とそのまま同じもの → 短いもの → 名前順で 1 つ選ぶ。commit が分かれれば ambiguous */
function pickOne(names, tags, serverVersion) {
	if (names.length === 0) return null;
	const commits = new Set(names.map((n) => tags.get(n)));
	if (commits.size > 1) return { ok: false, ambiguous: true, names: [...names].sort() };
	const exact = names.find((n) => n === serverVersion.trim());
	const name = exact ?? [...names].sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
	return { ok: true, name, commit: tags.get(name) };
}

/** タグの名前の数字の並び（14.2.3・2026.12.1）を 1 つの印にした形。hata-14.0 と hata-14.2.3 は同じ形、2026.12.1-azk.2 と 2026.12.1-azk.2-rc.1 は違う形 */
const tagShape = (name) => String(name).replace(/\d+(?:\.\d+)*/g, '#');

/**
 * package.json の version を読んで比べるタグの候補（純関数）。
 * (1) 名前にサーバーの版の年月の部分（2026.12.1）を含むタグ（30 件を超えたら多すぎるとして探さない）と、
 * (2) 今の base のタグと同じ形で、名前の数字が今のタグより大きいタグの新しいほうから 10 件
 * （hataskey は版 2026.11.0-hata.14.0 に対してタグが hata-14.0 で、名前に年月を含まない。2027-01-01 コードレビュー M3）。
 * fork のタグを全部取ってくると重いので、ここで絞る
 */
export function versionCandidateTags(tags, serverVersion, { currentTag = null, limit = 30, shapeLimit = 10 } = {}) {
	const usable = [...tags.keys()].filter((n) => isSafeTagName(n) && !UPSTREAM_LIKE_TAG_RE.test(stripTagPrefix(n)));
	const cal = splitCalendarVersion(serverVersion ?? '');
	const byCalendar = cal != null ? usable.filter((n) => n.includes(cal.base)) : [];
	if (byCalendar.length > limit) return { names: [], tooMany: true, count: byCalendar.length };
	const cmp = (a, b) => a.localeCompare(b, undefined, { numeric: true });
	const byShape = currentTag != null
		? usable.filter((n) => n !== currentTag && tagShape(n) === tagShape(currentTag) && cmp(n, currentTag) > 0).sort((a, b) => cmp(b, a)).slice(0, shapeLimit)
		: [];
	return { names: [...new Set([...byCalendar, ...byShape])].sort(), tooMany: false };
}

/**
 * base がタグに固定された variant で、サーバーの版に当たる fork のタグを探す（Plan 0010。2027-01-01 オーナー指示「タグの関係で止まったやつ、止める理由ないから今後止まらないようにして」）。
 * 1. サーバーの版と同じ名前のタグ（pickTagByName）。2. 無ければ、候補のタグ（versionCandidateTags）の package.json の version が
 *    サーバーの版と一致するもの（flavors.json の versionFromCommitCount があれば、統合と同じく flavor-version.mjs の付け方で版を作って比べる）。
 * 見つからなければ ok: false（確認が必要）。fork の既定のブランチには切り替えない（タグに固定した variant の base の種類は変えない）。
 * タグの付け替え（同じ名前のタグが、手元と fork で別の commit を指す）に気づいたら retagged: true で止める。
 * 手元の ref は書き換えない（候補の中身は --no-write-fetch-head の fetch で objects だけ取る）
 * @param {string} dir misskey/（worktree）
 * @param {{ remote: string, currentTag: string, serverVersion: string, versionSpec?: object | null }} opts
 * @returns {{ ok: true, tag: string, commit: string, by: 'name' | 'version' } | { ok: false, error: string, transient?: boolean, retagged?: boolean }}
 */
export function findServerTag(dir, { remote, currentTag, serverVersion, versionSpec = null }) {
	const ls = git(dir, ['ls-remote', '--tags', remote], { timeoutMs: 60_000 });
	if (!ls.ok) return { ok: false, transient: true, error: `fork（${remote}）のタグを読めない（${ls.stderr.trim().split('\n')[0] ?? ''}）` };
	const tags = parseLsRemoteTags(ls.stdout);
	const localCommit = (name) => gitLine(dir, ['rev-parse', '--verify', '--quiet', `refs/tags/${name}^{commit}`]);
	const retagged = (name) => {
		const here = localCommit(name);
		const there = tags.get(name);
		return here != null && there != null && here !== there ? { ok: false, retagged: true, error: `fork（${remote}）のタグ ${name} が付け替えられている（手元 ${here.slice(0, 10)}・fork ${there.slice(0, 10)}）。どちらが正しいか確かめてから作る` } : null;
	};
	// 今の base のタグが fork に無いなら、remote の取り違えかタグが消された
	if (!tags.has(currentTag)) return { ok: false, error: `今の base のタグ ${currentTag} が fork（${remote}）に無い（remote の取り違えか、タグが消された）` };
	const moved = retagged(currentTag);
	if (moved != null) return moved;

	let found = pickTagByName(tags, serverVersion);
	let by = 'name';
	if (found == null) {
		const cand = versionCandidateTags(tags, serverVersion, { currentTag });
		if (cand.tooMany) return { ok: false, error: `サーバーの版（${serverVersion}）と同じ名前のタグが fork（${remote}）に無く、version を比べる候補のタグが多すぎる（${cand.count} 件）` };
		const matched = [];
		if (cand.names.length > 0) {
			const f = git(dir, ['fetch', '--no-tags', '--no-write-fetch-head', remote, ...cand.names.map((n) => `refs/tags/${n}`)], { timeoutMs: 10 * 60_000 });
			if (!f.ok) return { ok: false, transient: true, error: `fork（${remote}）の候補のタグを取れない（${f.stderr.trim().split('\n').slice(-1)[0] ?? ''}）` };
			for (const name of cand.names) {
				const sha = tags.get(name);
				const pkg = git(dir, ['show', `${sha}:package.json`]);
				if (!pkg.ok) continue;
				let version;
				try {
					version = JSON.parse(pkg.stdout).version;
					if (versionSpec != null) {
						const count = Number(gitLine(dir, ['rev-list', '--count', sha]));
						version = versionFromSpec(versionSpec, { baseVersion: version, count });
					}
				} catch {
					continue;
				}
				if (sameServerVersion(serverVersion, version)) matched.push(name);
			}
		}
		found = pickOne(matched, tags, serverVersion);
		by = 'version';
	}
	if (found == null) return { ok: false, error: `サーバーの版（${serverVersion}）に当たるタグが fork（${remote}）に無い（同じ名前のタグも、候補のタグで package.json の version が同じものも無い）。base はタグ（${currentTag}）に固定されている` };
	if (!found.ok) return { ok: false, error: `サーバーの版（${serverVersion}）に当たるタグが fork（${remote}）に複数あり、別の commit を指す（${found.names.slice(0, 5).join('・')}）` };
	const moved2 = retagged(found.name);
	if (moved2 != null) return moved2;
	return { ok: true, tag: found.name, commit: found.commit, by };
}

/**
 * 旧統合ブランチ（origin/ririca-main-<flavor>）の「Version updated to:」より後の手直しコミット（古い順）。
 * 旧統合ブランチが無ければ空（本家のタグ・新しい fork）。旧統合ブランチがあるのに印が見つからなければ ok: false
 * （手直しを積み直せるか分からないので確認が必要。コードレビュー H4）
 * @returns {{ ok: true, fixes: Array<{ sha: string, subject: string }>, hadBranch: boolean } | { ok: false, error: string }}
 */
export function handFixCommits(dir, flavor) {
	const ref = `refs/remotes/origin/ririca-main-${flavor}`;
	if (gitLine(dir, ['rev-parse', '--verify', '--quiet', ref]) == null) return { ok: true, fixes: [], hadBranch: false };
	const log = git(dir, ['log', '--format=%H%x09%s', '-n', '60', ref]);
	const lines = log.stdout.trim().split('\n').filter(Boolean);
	return findHandFixes(lines);
}

/** git log の行（新しい順、「<sha>\t<件名>」）から手直しを取り出す（純関数） */
export function findHandFixes(lines) {
	const fixes = [];
	for (const line of lines) {
		const [sha, ...rest] = line.split('\t');
		const subject = rest.join('\t');
		if (subject.startsWith('Version updated to:')) return { ok: true, fixes: fixes.reverse(), hadBranch: true };
		fixes.push({ sha, subject });
	}
	return { ok: false, error: '前の統合ブランチに「Version updated to:」の印が見つからない（直近 60 件）。手直しを積み直せるか分からない' };
}

/** 衝突しているファイルと、衝突の印が残っているか */
export function conflictState(dir) {
	const files = git(dir, ['diff', '--name-only', '--diff-filter=U']).stdout.trim().split('\n').filter(Boolean);
	const withMarkers = files.filter((f) => {
		try {
			return /^<{7}( |$)|^>{7}( |$)/m.test(readFileSync(join(dir, f), 'utf-8'));
		} catch {
			return false;
		}
	});
	return { files, withMarkers };
}

/**
 * 手直しコミットを 1 つずつ積み直す。rerere が解いたものは続ける。解けない衝突が出たら止まる
 * @returns {{ ok: true } | { ok: false, conflict: true, commit: object, files: string[] } | { ok: false, error: string }}
 */
export function replayHandFixes(dir, fixes) {
	for (const fix of fixes) {
		const r = git(dir, ['cherry-pick', '--allow-empty', fix.sha]);
		if (r.ok) continue;
		const { files, withMarkers } = conflictState(dir);
		if (files.length > 0 && withMarkers.length === 0) {
			git(dir, ['add', '--', ...files]);
			const cont = git(dir, ['-c', 'core.editor=true', 'cherry-pick', '--continue']);
			if (cont.ok) continue;
		}
		if (files.length > 0) return { ok: false, conflict: true, commit: fix, files: withMarkers.length > 0 ? withMarkers : files };
		if (/empty|nothing to commit/i.test(r.stderr + r.stdout)) {
			git(dir, ['cherry-pick', '--skip']);
			continue;
		}
		return { ok: false, error: `手直し ${fix.sha.slice(0, 10)}（${fix.subject}）を積めない: ${r.stderr.trim().split('\n').slice(-2).join(' ')}` };
	}
	return { ok: true };
}

/**
 * fork へ push する。統合ブランチ・base-<flavor> とも、作り始めたときに読んだ origin の位置（leases。無かったものは空文字）から
 * 動いていないときだけ置き換える（--force-with-lease。コードレビュー H3）
 * @param {string} dir
 * @param {{ flavor: string, branch: string, baseSha: string | null, pushBase: boolean, leases: { main: string, base: string } }} opts
 */
export function pushFork(dir, { flavor, branch, baseSha, pushBase, leases }) {
	if (leases == null) return { ok: false, error: '作り始めたときの origin の位置（leases）が記録されていない' };
	const refspecs = [`${branch}:refs/heads/ririca-main-${flavor}`];
	const leaseArgs = [`--force-with-lease=refs/heads/ririca-main-${flavor}:${leases.main ?? ''}`];
	if (pushBase && baseSha != null) {
		refspecs.push(`${baseSha}:refs/heads/base-${flavor}`);
		leaseArgs.push(`--force-with-lease=refs/heads/base-${flavor}:${leases.base ?? ''}`);
	}
	const r = git(dir, ['push', '--porcelain', ...leaseArgs, 'origin', ...refspecs], { timeoutMs: 15 * 60_000 });
	if (r.ok) return { ok: true };
	const text = `${r.stderr}\n${r.stdout}`;
	if (/GH013|push protection|secret/i.test(text)) return { ok: false, pushProtection: true, error: 'GitHub のプッシュ保護に止められた（履歴に秘密の値を含むコミットがある）' };
	if (/stale info|\[rejected\]/i.test(text)) return { ok: false, leaseFailed: true, error: `fork の ririca-main-${flavor}（または base-${flavor}）が、作っているあいだに別の手で更新された` };
	return { ok: false, error: text.trim().split('\n').slice(-3).join(' ') };
}

/** origin の ririca-main-<flavor>・base-<flavor> の今の位置（無ければ空文字）。push の lease に使う */
export function readLeases(dir, flavor) {
	const at = (name) => gitLine(dir, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${name}`]) ?? '';
	return { main: at(`ririca-main-${flavor}`), base: at(`base-${flavor}`) };
}

/**
 * いつもの misskey/ の ririca-main-<flavor> を新しい統合に合わせる。手元のブランチが origin の前の位置（oldSha）と同じときだけ動かす
 * （手元だけのコミットを消さない。コードレビュー M7）。手元に無ければ作る
 */
export function updateLocalBranch(mainDir, flavor, sha, oldSha) {
	const name = `ririca-main-${flavor}`;
	const local = gitLine(mainDir, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]);
	if (local != null && local !== oldSha) return { ok: false, error: `手元の ${name}（${local.slice(0, 10)}）が fork の前の位置と違うので動かさない` };
	const r = git(mainDir, ['branch', '-f', name, sha]);
	return r.ok ? { ok: true } : { ok: false, error: r.stderr.trim().split('\n')[0] };
}

export function hasFile(dir, rel) {
	return existsSync(join(dir, rel));
}
