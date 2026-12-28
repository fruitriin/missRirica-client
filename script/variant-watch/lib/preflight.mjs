// 始める前の確認（preflight）。Plan 0010 項目 1。
// Sentry・GitHub（fork と missRirica-client への push）・Slack・更新サーバーの管理 API の認証、ディスクの空き、鍵、作業場所が綺麗か、
// 道具（fish・pnpm・jq・python3・bun）、visitor で開く確かめの Chrome を最初に全部確かめる。1 つでも駄目なら何も変えずに終わる。
// 確認そのものは何も変えない（push は --dry-run、Sentry・更新サーバーは読むだけ）
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { git, gitLine, run } from './proc.mjs';
import { judgeLock, readLock } from './lock.mjs';
import { SLACK_SEND, lockPath, repoRoot } from './paths.mjs';
import { fetchUpdaterConfig, sentryReachable } from './sources.mjs';
import { mainMisskey, misskeyDirt, worktreeDirt } from './workspace.mjs';
import { minFreeGb, readSettings } from './publish-mode.mjs';

/** ディスクの空きの下限（全量で配るとき）。差分で配るときは settings.json の minFreeGbPartial（Plan 0028 項目 5） */
export const MIN_FREE_GB = 30;
export const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/** 確認の結果をまとめる（純関数） */
export function summarizePreflight(checks) {
	const failed = checks.filter((c) => !c.ok && c.fatal !== false);
	const warnings = checks.filter((c) => !c.ok && c.fatal === false);
	return { ok: failed.length === 0, failed, warnings };
}

export function formatChecks(checks) {
	return checks.map((c) => `${c.ok ? '○' : c.fatal === false ? '△' : '×'} ${c.name}${c.detail ? `: ${c.detail}` : ''}`).join('\n');
}

function tool(name, args = ['--version']) {
	const r = run(name, args, { timeoutMs: 30_000 });
	return r.ok ? { ok: true, detail: r.stdout.trim().split('\n')[0].slice(0, 60) } : { ok: false, detail: `${name} が動かない（${(r.stderr || '').trim().split('\n')[0] ?? ''}）` };
}

function freeGb(path) {
	const r = run('df', ['-k', path], { timeoutMs: 10_000 });
	const line = r.stdout.trim().split('\n')[1] ?? '';
	const avail = Number(line.split(/\s+/)[3]);
	return Number.isFinite(avail) ? avail / 1024 / 1024 : null;
}

/**
 * @param {{ wt: string, native: string, allowOwnLock?: { runId: string } | null, skipPushCheck?: boolean, skipWorktree?: boolean }} opts
 *   skipWorktree: 落ちた実行の続き（push の後）では worktree に当てたデータが残っているので、綺麗かを確かめない
 * @returns {Array<{ name: string, ok: boolean, detail?: string, fatal?: boolean }>}
 */
export function runPreflight({ wt, native, allowOwnLock = null, skipPushCheck = false, skipWorktree = false }) {
	const checks = [];
	const add = (name, r, fatal = true) => checks.push({ name, ok: r.ok, detail: r.detail ?? r.error ?? '', fatal });

	// 鍵
	const lock = readLock(lockPath());
	const judged = judgeLock(lock);
	if (judged.state === 'free' || (allowOwnLock != null && lock?.runId === allowOwnLock.runId)) add('鍵', { ok: true, detail: judged.state === 'free' ? '空いている' : 'この実行のもの' });
	else if (judged.state === 'stale-auto') add('鍵', { ok: true, detail: `落ちた実行（${lock.runId}）の鍵。引き継いで再開・巻き戻しをする` });
	else add('鍵', { ok: false, detail: `${judged.reason}${judged.abandoned ? '（12 時間を超えている。放置された作業の可能性）' : ''}` });

	// 道具
	for (const [name, args] of [['git'], ['fish'], ['pnpm'], ['jq'], ['python3'], ['bun']]) add(`道具 ${name}`, tool(name, args));
	add('Chrome（visitor で開く確かめ）', { ok: existsSync(CHROME_PATH), detail: existsSync(CHROME_PATH) ? '' : `${CHROME_PATH} が無い` });

	// Sentry
	const s = sentryReachable(repoRoot);
	add('Sentry の認証', { ok: s.ok, detail: s.ok ? '' : `${s.error}（オーナーが npx sentry auth login で通し直す）` });

	// GitHub（push の --dry-run は認証まで確かめ、何も変えない）
	if (!skipPushCheck) {
		const forkSha = gitLine(mainMisskey(), ['rev-parse', 'refs/remotes/origin/ririca-main-2026.11.1']);
		const fork = forkSha == null
			? { ok: false, detail: 'origin/ririca-main-2026.11.1 が無い' }
			: git(mainMisskey(), ['push', '--dry-run', '--porcelain', 'origin', `${forkSha}:refs/heads/ririca-main-2026.11.1`], { timeoutMs: 60_000 });
		add('GitHub（fork misskey4ririca への push）', { ok: fork.ok, detail: fork.ok ? '' : (fork.detail ?? fork.stderr?.trim().split('\n').slice(-1)[0]) });
		const appSha = gitLine(repoRoot, ['rev-parse', 'refs/remotes/origin/2.0']);
		const app = appSha == null
			? { ok: false, detail: 'origin/2.0 が無い' }
			: git(repoRoot, ['push', '--dry-run', '--porcelain', 'origin', `${appSha}:refs/heads/2.0`], { timeoutMs: 60_000 });
		add('GitHub（missRirica-client の 2.0 への push）', { ok: app.ok, detail: app.ok ? '' : (app.detail ?? app.stderr?.trim().split('\n').slice(-1)[0]) });
	}

	// Slack（slack-send スキルの送り口と、riin-service の webhook サーバー）
	const uid = run('id', ['-u']).stdout.trim();
	const launchd = run('launchctl', ['print', `gui/${uid}/com.riin.webhook-server`], { timeoutMs: 10_000 });
	const running = launchd.ok && /state = running/.test(launchd.stdout);
	add('Slack（slack-send）', { ok: existsSync(SLACK_SEND) && running, detail: !existsSync(SLACK_SEND) ? `${SLACK_SEND} が無い` : running ? '' : 'webhook サーバー（com.riin.webhook-server）が動いていない' });

	// 更新サーバーの管理 API（読むだけ）と OTA の鍵（中身は読まない）
	const keyDir = process.env.OTA_KEY_DIR ?? join(homedir(), '.keystores', 'missririca-ota');
	const keysOk = ['ota-private.pem', 'ota-public.pem', 'ota-session.json'].every((f) => existsSync(join(keyDir, f))) && (process.env.OTA_ADMIN_TOKEN != null || existsSync(join(keyDir, 'admin-token')));
	add('OTA の鍵と管理 API のトークン', { ok: keysOk, detail: keysOk ? '' : `${keyDir} に鍵かトークンが無い` });
	const cfg = fetchUpdaterConfig(repoRoot, native);
	if (!cfg.ok) add('更新サーバーの管理 API', { ok: false, detail: cfg.error });
	else if (cfg.config?.paused === true) add('更新サーバーの管理 API', { ok: false, detail: '緊急停止中（config --pause）。配信を再開するかはオーナーが決める' });
	else add('更新サーバーの管理 API', { ok: true, detail: `ストアの版 ios ${cfg.config?.storeVersions?.ios ?? '?'} / android ${cfg.config?.storeVersions?.android ?? '?'}` });

	// ディスク
	const gb = freeGb(repoRoot);
	const settings = readSettings(existsSync(join(wt, 'script', 'variant-watch', 'settings.json')) ? wt : repoRoot);
	const minGb = minFreeGb(settings);
	add('ディスクの空き', { ok: gb != null && gb >= minGb, detail: gb == null ? 'df が読めない' : `${gb.toFixed(0)}GB（${minGb}GB 以上。配り方 ${settings.publishMode}）` });

	// 作業場所
	if (skipWorktree) {
		add('worktree', { ok: true, detail: '落ちた実行の続きなので、綺麗かは確かめない' });
	} else if (existsSync(join(wt, '.git'))) {
		const dirt = worktreeDirt(wt);
		add('worktree が綺麗', { ok: dirt === '', detail: dirt === '' ? wt : `${wt} に未コミットの変更: ${dirt.split('\n').slice(0, 5).join(' / ')}` });
		const mdirt = misskeyDirt(wt);
		add('worktree の misskey/ が綺麗', { ok: mdirt === '', detail: mdirt === '' ? '' : mdirt.split('\n').slice(0, 5).join(' / ') });
	} else {
		add('worktree', { ok: true, detail: `${wt} はまだ無い（setup で作る）` });
	}
	const local = gitLine(repoRoot, ['rev-parse', 'refs/heads/2.0']);
	const remote = gitLine(repoRoot, ['rev-parse', 'refs/remotes/origin/2.0']);
	const diverged = local != null && remote != null && local !== remote
		&& !git(repoRoot, ['merge-base', '--is-ancestor', remote, local]).ok && !git(repoRoot, ['merge-base', '--is-ancestor', local, remote]).ok;
	add('2.0（手元と origin）', { ok: !diverged, detail: diverged ? '手元の 2.0 と origin/2.0 が分かれている（コミットの段で止まる）' : '' }, false);
	return checks;
}
