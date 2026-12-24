// variant-watch（フォーク・バージョンの定時更新。Plan 0010）が使う場所の一覧。
// 状態・鍵・記録はリポジトリの外（~/.cache/missririca-variant-watch/）に置き、どのチェックアウトから動かしても同じものを見る。
// テストでは環境変数 MISSRIRICA_VW_HOME で置き場所を差し替える
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** このスクリプトが入っているリポジトリのルート（いつもの実装セッションのチェックアウト） */
export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** 状態・鍵・記録の置き場所 */
export function homeDir(env = process.env) {
	return env.MISSRIRICA_VW_HOME ?? join(homedir(), '.cache', 'missririca-variant-watch');
}

export function lockPath(env = process.env) {
	return join(homeDir(env), 'lock');
}

export function statePath(env = process.env) {
	return join(homeDir(env), 'state.json');
}

/** 実行をまたいで残す記録（見送りの回数・次の日に解決する issue・前回の実行の時刻） */
export function historyPath(env = process.env) {
	return join(homeDir(env), 'history.json');
}

export function logsDir(runId, env = process.env) {
	return join(homeDir(env), 'logs', runId);
}

export function reportsDir(env = process.env) {
	return join(homeDir(env), 'reports');
}

/** 専用の worktree（Plan 0010 項目 7。いつものチェックアウトには触らない） */
export function defaultWorktree() {
	return join(dirname(repoRoot), 'missRirica-client-wt-variant-watch');
}

/** worktree の作業ブランチ（2.0 の上に作り直して使う） */
export const WORKTREE_BRANCH = 'variant-watch';

/**
 * worktree の作業ブランチの名前。既定の worktree は WORKTREE_BRANCH、--worktree で別の場所を指定したときは
 * variant-watch-<場所の名前>（同じブランチは 2 つの worktree で開けないので、定時の実行の worktree とぶつけない）
 */
export function worktreeBranch(wt) {
	if (resolve(wt) === resolve(defaultWorktree())) return WORKTREE_BRANCH;
	const name = basename(resolve(wt)).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 40) || 'other';
	return `${WORKTREE_BRANCH}-${name}`;
}

/** worktree の misskey/ で統合に使うブランチの接頭辞（ririca-main-<flavor> はいつものチェックアウトがチェックアウトしていることがあるため別名にする） */
export const INTEGRATION_BRANCH_PREFIX = 'vw/ririca-main-';

export const SLACK_CHANNEL = '#times-riin';
export const SLACK_SEND = join(homedir(), '.claude', 'skills', 'slack-send', 'scripts', 'send.ts');

export const UPDATER_URL = 'https://ririca.riinswork.space';
export const SENTRY_RELEASE_PREFIX = 'missririca@';
