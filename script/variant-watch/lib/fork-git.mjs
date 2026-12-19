// variant-watch の misskey/（fork misskey4ririca）まわりの git 操作。Plan 0010 項目 3。
// 作業はすべて worktree の misskey/（いつもの misskey/ の git worktree）で行う。ref・remote・rerere の記録はいつもの misskey/ と共有する
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, gitLine } from './proc.mjs';

const UPSTREAM_TAG_RE = /^\d{4}\.\d{1,2}\.\d+$/;
const SAFE_BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,100}$/;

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
	for (const args of steps) {
		const r = git(dir, args, { timeoutMs: 10 * 60_000 });
		if (!r.ok) return { ok: false, error: `git ${args.join(' ')}: ${r.stderr.trim().split('\n').slice(-2).join(' ')}` };
	}
	// upstream/develop は fetch <remote> <branch> では FETCH_HEAD にしか入らないので、追跡ブランチも合わせる
	git(dir, ['fetch', '--no-tags', 'upstream', '+refs/heads/develop:refs/remotes/upstream/develop'], { timeoutMs: 10 * 60_000 });
	const sha = gitLine(dir, ['rev-parse', '--verify', `${baseInfo.ref}^{commit}`]);
	if (sha == null) return { ok: false, error: `${baseInfo.ref} が見つからない` };
	return { ok: true, sha };
}

/** 新しい fork の remote を用意する（同じ URL の remote があればそれを使う）。既定のブランチも決める */
export function ensureForkRemote(dir, { name, url, branch }) {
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
	}
	// ブランチ名はサーバーの repositoryUrl（外から来る値）由来。refspec に入れるので、ふつうのブランチ名の形だけを受け付ける
	if (!SAFE_BRANCH_RE.test(useBranch) || useBranch.includes('..') || useBranch.endsWith('.lock')) {
		return { ok: false, remote, added, error: `ブランチ名の形が想定外（${useBranch}）` };
	}
	return { ok: true, remote, added, branch: useBranch, base: `${remote}/${useBranch}` };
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
