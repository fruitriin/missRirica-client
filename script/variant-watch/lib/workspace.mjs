// variant-watch の作業場所（専用の worktree とその misskey/、frontends/ の入れ替え）。Plan 0010 項目 1・7。
//
// - 作業は専用の worktree（既定 ../missRirica-client-wt-variant-watch、ブランチ variant-watch）で行い、いつものチェックアウトには触らない
// - worktree の misskey/ は、いつものチェックアウトの misskey/（submodule）の git worktree にする。オブジェクト・ref・rerere の記録
//   （.git/modules/misskey/rr-cache）は共有し、作業ツリーとチェックアウト中のブランチだけが別になる。統合ブランチは vw/ririca-main-<flavor>
// - worktree の node_modules と frontends は、いつものチェックアウトのものへのシンボリックリンク（frontends は本体と共有する。Plan 0010 の回答）
// - 作った variant は frontends.bak/vw-<runId>/staging/<flavor> に置く。確かめと OTA は frontends.bak/vw-<runId>/view
//   （frontends/ の各項目へのシンボリックリンク＋作った variant）を RIRICA_FRONTENDS_DIR にして行い、本体の frontends/ には
//   OTA を配り終えてから入れる（前のものは frontends.bak/vw-<runId>/previous/<flavor> に退避）。push より前に落ちても本体の frontends/ は変わらない
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { git, gitLine } from './proc.mjs';
import { repoRoot, worktreeBranch } from './paths.mjs';

export function mainMisskey() {
	return join(repoRoot, 'misskey');
}

export function frontendsReal() {
	return realpathSync(join(repoRoot, 'frontends'));
}

/** frontends.bak/vw-<runId>/（gitignore 済みの場所。frontends と同じボリュームなので rename で入れ替えられる） */
export function runBackupDir(runId) {
	return join(repoRoot, 'frontends.bak', `vw-${runId}`);
}

export function stagingDir(runId) {
	return join(runBackupDir(runId), 'staging');
}

export function previousDir(runId) {
	return join(runBackupDir(runId), 'previous');
}

export function viewDir(runId) {
	return join(runBackupDir(runId), 'view');
}

/**
 * 確かめ・OTA 用の frontends の見え方を作る（作り直すたびに消して作る）。
 * frontends/ の各項目（variant・素材のキャッシュ）へのシンボリックリンクと、staging/ の作った variant へのリンク。
 * minimal（差分の配信。Plan 0028 項目 5）のときは、frontends/ の variant は keep に挙げたものだけを並べる
 * （素材のキャッシュ〔meta.json を持たない項目〕は並べる）。手元に全 variant が無くても確かめと配信ができる
 * @param {string} runId
 * @param {string[]} flavors 作った variant
 * @param {{ minimal?: boolean, keep?: string[] }} [opts]
 */
export function makeView(runId, flavors, { minimal = false, keep = [] } = {}) {
	const view = viewDir(runId);
	rmSync(view, { recursive: true, force: true });
	mkdirSync(view, { recursive: true });
	const real = frontendsReal();
	const override = new Set(flavors);
	for (const name of readdirSync(real)) {
		if (name.startsWith('.') || override.has(name)) continue;
		if (minimal && existsSync(join(real, name, 'meta.json')) && !keep.includes(name)) continue;
		symlinkSync(join(real, name), join(view, name));
	}
	for (const flavor of flavors) {
		const src = join(stagingDir(runId), flavor);
		if (existsSync(join(src, 'meta.json'))) symlinkSync(src, join(view, flavor));
	}
	return view;
}

function ensureSymlink(link, target) {
	let st = null;
	try { st = lstatSync(link); } catch { st = null; }
	if (st != null) return st.isSymbolicLink() || st.isDirectory();
	symlinkSync(target, link);
	return true;
}

/**
 * worktree の土台（常に origin/2.0。コードレビュー H1）と、いつものチェックアウトの 2.0 との関係。
 * 手元の 2.0 の未 push のコミットは土台に含めない（実行のコミットだけを origin/2.0 の上に積んで push する）
 * @returns {{ sha: string | null, from: string, local: 'same' | 'behind' | 'ahead' | 'diverged' | 'none', reason?: string }}
 */
export function base20({ ref = 'refs/remotes/origin/2.0' } = {}) {
	const f = git(repoRoot, ['fetch', 'origin', '2.0', '--quiet'], { timeoutMs: 120_000 });
	const remote = gitLine(repoRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
	if (remote == null) return { sha: null, from: ref, local: 'none', reason: `${ref} が無い${f.ok ? '' : '（fetch に失敗）'}` };
	if (ref !== 'refs/remotes/origin/2.0') return { sha: remote, from: ref, local: 'none', fetchOk: f.ok };
	const local = gitLine(repoRoot, ['rev-parse', '--verify', '--quiet', 'refs/heads/2.0']);
	let relation = 'none';
	if (local === remote) relation = 'same';
	else if (local != null && git(repoRoot, ['merge-base', '--is-ancestor', local, remote]).ok) relation = 'behind';
	else if (local != null && git(repoRoot, ['merge-base', '--is-ancestor', remote, local]).ok) relation = 'ahead';
	else if (local != null) relation = 'diverged';
	return { sha: remote, from: 'origin/2.0', local: relation, fetchOk: f.ok };
}

/** dir がリンクされた worktree（本体のチェックアウトではない）か。expectBranch があればそのブランチか（コードレビュー M7） */
export function isSafeWorktree(dir, { expectBranch = null } = {}) {
	if (!existsSync(join(dir, '.git'))) return { ok: false, reason: `${dir} は git の作業ツリーではない` };
	const real = realpathSync(dir);
	if (real === realpathSync(repoRoot) || real === realpathSync(mainMisskey())) return { ok: false, reason: `${dir} はいつものチェックアウト` };
	const gitDir = gitLine(dir, ['rev-parse', '--absolute-git-dir']);
	const common = gitLine(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
	if (gitDir == null || common == null || gitDir === common) return { ok: false, reason: `${dir} はリンクされた worktree ではない` };
	if (expectBranch != null) {
		const head = gitLine(dir, ['symbolic-ref', '-q', 'HEAD']);
		if (head !== `refs/heads/${expectBranch}`) return { ok: false, reason: `${dir} のブランチが ${expectBranch} ではない（${head ?? 'detached'}）` };
	}
	return { ok: true };
}

/**
 * worktree を用意する（何度呼んでもよい）。worktree のブランチを base に合わせ直すのは resetWorktree
 * @returns {{ ok: boolean, wt: string, created: string[], error?: string }}
 */
export function setupWorktree(wt, baseSha) {
	const created = [];
	if (!existsSync(join(wt, '.git'))) {
		const r = git(repoRoot, ['worktree', 'add', '-B', worktreeBranch(wt), wt, baseSha]);
		if (!r.ok) return { ok: false, wt, created, error: `worktree を作れない: ${r.stderr.trim()}` };
		created.push('worktree');
	}
	if (!ensureSymlink(join(wt, 'node_modules'), join(repoRoot, 'node_modules'))) return { ok: false, wt, created, error: 'node_modules を用意できない' };
	if (!ensureSymlink(join(wt, 'frontends'), frontendsReal())) return { ok: false, wt, created, error: 'frontends を用意できない' };
	const wtMisskey = join(wt, 'misskey');
	if (!existsSync(join(wtMisskey, '.git'))) {
		if (existsSync(wtMisskey) && readdirSync(wtMisskey).length > 0) return { ok: false, wt, created, error: `${wtMisskey} が空でない（git の作業ツリーでもない）` };
		rmSync(wtMisskey, { recursive: true, force: true });
		const head = gitLine(mainMisskey(), ['rev-parse', 'HEAD']);
		const r = git(mainMisskey(), ['worktree', 'add', '--detach', wtMisskey, head]);
		if (!r.ok) return { ok: false, wt, created, error: `misskey の worktree を作れない: ${r.stderr.trim()}` };
		created.push('misskey worktree');
	}
	// 旧タグ（〜2026.3）は fluent-emojis が要る。いつもの misskey/ にあれば共有する（.git/modules/misskey/info/exclude で無視済み）
	const fluent = join(mainMisskey(), 'fluent-emojis');
	if (existsSync(fluent) && !existsSync(join(wtMisskey, 'fluent-emojis'))) {
		ensureSymlink(join(wtMisskey, 'fluent-emojis'), fluent);
		created.push('fluent-emojis');
	}
	return { ok: true, wt, created };
}

/** worktree の status（node_modules・frontends・misskey は数えない）。綺麗なら空 */
export function worktreeDirt(wt) {
	const r = git(wt, ['status', '--porcelain', '--', '.', ':!node_modules', ':!frontends', ':!misskey']);
	return r.ok ? r.stdout.trim() : `status を読めない: ${r.stderr.trim()}`;
}

/** worktree の misskey/ の status（追跡しているファイルの変更・統合の途中）。綺麗なら空 */
export function misskeyDirt(wt) {
	const dir = join(wt, 'misskey');
	if (!existsSync(join(dir, '.git'))) return '';
	const r = git(dir, ['status', '--porcelain', '--untracked-files=no']);
	const inProgress = ['CHERRY_PICK_HEAD', 'MERGE_HEAD', 'REBASE_HEAD'].filter((f) => {
		const gd = gitLine(dir, ['rev-parse', '--git-dir']);
		return gd != null && existsSync(join(gd.startsWith('/') ? gd : join(dir, gd), f));
	});
	return [r.ok ? r.stdout.trim() : `status を読めない: ${r.stderr.trim()}`, ...inProgress.map((f) => `${f} が残っている`)].filter(Boolean).join('\n');
}

/** worktree のブランチを base に合わせ直し、追跡外のファイルを消す（専用の worktree でなければ何もしない） */
export function resetWorktree(wt, baseSha) {
	const safe = isSafeWorktree(wt, { expectBranch: worktreeBranch(wt) });
	if (!safe.ok) throw new Error(`作業場所を戻さない: ${safe.reason}`);
	const steps = [
		['checkout', '-B', worktreeBranch(wt), baseSha],
		['reset', '--hard', baseSha],
		['clean', '-fd', '-e', 'node_modules', '-e', 'frontends', '-e', 'misskey'],
	];
	for (const args of steps) {
		const r = git(wt, args);
		if (!r.ok) return { ok: false, error: `git ${args.join(' ')}: ${r.stderr.trim()}` };
	}
	return { ok: true };
}

/** worktree の misskey/ の統合の途中の状態を捨てる（追跡しているファイルを戻す。node_modules・built は残す） */
export function cleanMisskey(wt) {
	const dir = join(wt, 'misskey');
	if (!existsSync(join(dir, '.git'))) return { ok: true };
	const safe = isSafeWorktree(dir);
	if (!safe.ok) throw new Error(`misskey/ を戻さない: ${safe.reason}`);
	git(dir, ['cherry-pick', '--abort']);
	git(dir, ['merge', '--abort']);
	const reset = git(dir, ['reset', '--hard']);
	git(dir, ['clean', '-fd', '-e', 'fluent-emojis']);
	return reset.ok ? { ok: true } : { ok: false, error: reset.stderr.trim() };
}

/** 作った variant を frontends/<flavor> と入れ替える（前のものは previous へ） */
export function swapIntoFrontends(runId, flavor) {
	const src = join(stagingDir(runId), flavor);
	if (!existsSync(join(src, 'meta.json'))) return { ok: false, error: `${src} に成果物が無い` };
	const dest = join(frontendsReal(), flavor);
	const prev = join(previousDir(runId), flavor);
	mkdirSync(previousDir(runId), { recursive: true });
	let hadPrevious = false;
	if (existsSync(dest)) {
		if (existsSync(prev)) rmSync(dest, { recursive: true, force: true });
		else renameSync(dest, prev);
		hadPrevious = existsSync(prev);
	}
	renameSync(src, dest);
	return { ok: true, hadPrevious };
}

/** 入れ替えを戻す（前のものがあれば戻し、無ければ作ったものを消す） */
export function restoreFrontends(runId, flavor, { hadPrevious }) {
	const dest = join(frontendsReal(), flavor);
	const prev = join(previousDir(runId), flavor);
	if (hadPrevious && existsSync(prev)) {
		rmSync(dest, { recursive: true, force: true });
		renameSync(prev, dest);
		return { ok: true, restored: 'previous' };
	}
	if (!hadPrevious) {
		rmSync(dest, { recursive: true, force: true });
		return { ok: true, restored: 'removed' };
	}
	return { ok: false, error: `${prev} が無いので戻せない` };
}

/** 古い実行の退避（frontends.bak/vw-*）を消す（days 日より前） */
export function pruneOldBackups(days = 7, keepRunId = null) {
	const root = join(repoRoot, 'frontends.bak');
	if (!existsSync(root)) return [];
	const removed = [];
	for (const name of readdirSync(root)) {
		if (!name.startsWith('vw-') || name === `vw-${keepRunId}`) continue;
		const path = join(root, name);
		try {
			if (Date.now() - statSync(path).mtimeMs > days * 86_400_000) {
				rmSync(path, { recursive: true, force: true });
				removed.push(name);
			}
		} catch { /* 消せなくても続ける */ }
	}
	return removed;
}
