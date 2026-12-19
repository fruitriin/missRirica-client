#!/usr/bin/env node
// variant-watch: Sentry の版の不一致から、フォーク・バージョン（variant）の作り直し・新しい fork の追加・確かめ・OTA の production までを
// 無人で完走させる入口（Plan 0010）。手順と判断は .claude/skills/variant-watch/SKILL.md。
//
// 使い方（入力を待たない。複合コマンドにしない）:
//   node script/variant-watch/run.mjs run [--dry-run] [--try-build <flavor>] [--max-builds <n>] [--since <7d|ISO>] [--no-slack] [--worktree <dir>]
//       いつもの実行。preflight → 鍵 → 落ちた実行の再開か巻き戻し → collect → build → verify → push → commit → publish → check → report
//       --dry-run: collect まで（版の不一致を拾って分類し、作るものを決める）。外には何も出さない。
//       --try-build <flavor>: --dry-run と一緒に使い、その variant だけ build と verify まで試す（成果物は frontends.bak/vw-<runId>/ に置き、
//                             本体の frontends/ には入れない。終わったら消す）
//   node script/variant-watch/run.mjs continue          統合の衝突を解いたあと（rerere に記録して統合からやり直す）
//   node script/variant-watch/run.mjs skip <flavor> [--reason <理由>]   衝突した variant を見送って続ける
//   node script/variant-watch/run.mjs abort [--no-slack] 実行を取りやめて作業場所を戻す（push 前のときだけ）
//   node script/variant-watch/run.mjs status             鍵・段・作るものの状態を出す
//   node script/variant-watch/run.mjs preflight          始める前の確認だけ行う（何も変えない）
//   node script/variant-watch/run.mjs lock acquire|release|status [--owner <名前>]
//       対話のセッションが misskey/ や frontends/ を長く触るときに鍵を取る（kind: manual）。終わったら release
//
// 終了コード: 0 完了 / 1 失敗（報告済み） / 2 鍵が取られている / 3 統合の衝突の解決待ち
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { acquireLock, judgeLock, readLock, releaseLock, updateLock } from './lib/lock.mjs';
import { SLACK_CHANNEL, SLACK_SEND, defaultWorktree, historyPath, lockPath, logsDir, repoRoot, reportsDir, statePath } from './lib/paths.mjs';
import { build, check, collect, commit, formatReport, push, publish, verify } from './lib/pipeline.mjs';
import { formatChecks, runPreflight, summarizePreflight } from './lib/preflight.mjs';
import { git, run as runCmd } from './lib/proc.mjs';
import { conflictState } from './lib/fork-git.mjs';
import { fetchServerInfo, fetchUpdaterConfig, resolveIssueIn, storeNatives } from './lib/sources.mjs';
import { decideRecovery, loadState, runStages, saveState } from './lib/state.mjs';
import { base20, cleanMisskey, pruneOldBackups, resetWorktree, runBackupDir, setupWorktree } from './lib/workspace.mjs';

const OWNER = 'variant-watch';
const AWAIT_CONFLICT_MAX_MS = 12 * 60 * 60_000;
const RESOLVE_GIVE_UP_DAYS = 7;

const { values: opts, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		'dry-run': { type: 'boolean', default: false },
		'try-build': { type: 'string' },
		'max-builds': { type: 'string' },
		since: { type: 'string' },
		'no-slack': { type: 'boolean', default: false },
		worktree: { type: 'string' },
		reason: { type: 'string' },
		owner: { type: 'string' },
	},
});
const [command = 'run', sub] = positionals;
const wt = resolve(opts.worktree ?? defaultWorktree());

function newRunId() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function parseSince(value) {
	if (value == null) return null;
	const m = /^(\d+)d$/.exec(value);
	if (m != null) return new Date(Date.now() - Number(m[1]) * 86_400_000).toISOString();
	if (!Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
	throw new Error(`--since は 7d のような日数か ISO の日時: ${value}`);
}

function loadHistory() {
	try {
		return JSON.parse(readFileSync(historyPath(), 'utf-8'));
	} catch {
		return { lastRunAt: null, skips: {}, pendingResolve: [] };
	}
}

function saveHistory(h) {
	mkdirSync(join(historyPath(), '..'), { recursive: true });
	writeFileSync(historyPath(), `${JSON.stringify(h, null, '\t')}\n`);
}

const save = (st) => {
	saveState(statePath(), st);
	updateLock(lockPath(), { stage: st.stage ?? null, runId: st.runId });
};

/** Slack へ（slack-send スキルの送り口。dry-run・--no-slack では送らず標準出力だけ） */
function notify(text, { dryRun }) {
	console.log(`\n${text}\n`);
	if (dryRun || opts['no-slack']) return { sent: false };
	const r = runCmd('bun', [SLACK_SEND, text, `--channel=${SLACK_CHANNEL}`], { timeoutMs: 60_000 });
	if (!r.ok) console.error(`Slack に送れなかった: ${(r.stderr || r.stdout).trim().split('\n').slice(-2).join(' ')}`);
	return { sent: r.ok };
}

function writeReport(state, text) {
	mkdirSync(reportsDir(), { recursive: true });
	writeFileSync(join(reportsDir(), `${state.runId}.txt`), `${text}\n`);
	writeFileSync(join(reportsDir(), `${state.runId}.json`), `${JSON.stringify(state, null, '\t')}\n`);
}

function keepAwake() {
	if (!existsSync('/usr/bin/caffeinate')) return;
	const c = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore', detached: true });
	c.unref();
}

/** push より前で止まった・試しの実行の作業場所を戻す（本体の frontends/ には触らない設計なので、worktree と退避の場所だけ） */
function rollback(state, why) {
	console.log(`巻き戻し: ${why}`);
	if (existsSync(join(wt, '.git'))) {
		cleanMisskey(wt);
		const base = state?.base?.sha ?? base20().sha;
		if (base != null) resetWorktree(wt, base);
	}
	if (state?.runId != null) rmSync(runBackupDir(state.runId), { recursive: true, force: true });
}

/** 前の実行で配った版の issue を解決する（版のイベントが届くまでは失敗するので、7 日まで毎回試す） */
function resolvePrevious(history, { dryRun }) {
	const resolved = [];
	const failed = [];
	const keep = [];
	for (const p of history.pendingResolve ?? []) {
		if (dryRun) {
			keep.push(p);
			continue;
		}
		const r = resolveIssueIn(repoRoot, p.issue, p.release);
		if (r.ok) resolved.push(p);
		else if (Date.now() - Date.parse(p.since) > RESOLVE_GIVE_UP_DAYS * 86_400_000) failed.push({ ...p, gaveUp: true, error: r.error });
		else keep.push(p);
	}
	return { resolved, failed, keep };
}

function finish(state, history, { resolved = [], resolveFailed = [] }) {
	const pushedAny = (state.targets ?? []).some((t) => t.status === 'pushed');
	if (state.dryRun || !pushedAny) rollback(state, state.dryRun ? '試しの実行の後始末' : '配ったものが無いので作業場所を戻す');
	else {
		cleanMisskey(wt);
		rmSync(join(runBackupDir(state.runId), 'staging'), { recursive: true, force: true });
		rmSync(join(runBackupDir(state.runId), 'view'), { recursive: true, force: true });
	}
	pruneOldBackups(7, state.runId);
	if (!state.dryRun) {
		const skips = { ...(history.skips ?? {}) };
		for (const t of state.targets ?? []) {
			if (t.status === 'pushed') delete skips[t.id];
			else if (['needs-confirmation', 'failed', 'skipped'].includes(t.status)) skips[t.id] = { count: (skips[t.id]?.count ?? 0) + 1, last: state.runId, note: t.note ?? null };
		}
		const resolvedSet = new Set(resolved.map((r) => r.issue));
		const pending = [...(history.pendingResolve ?? []).filter((p) => !resolvedSet.has(p.issue) && !resolveFailed.some((f) => f.issue === p.issue)), ...(state.pendingResolve ?? [])];
		saveHistory({ ...history, lastRunAt: state.collectedAt ?? history.lastRunAt, skips, pendingResolve: pending });
	}
	const done = { ...state, phase: 'done', halt: state.halt ?? null };
	saveState(statePath(), done);
	releaseLock(lockPath(), { kind: 'auto' });
	return done;
}

function stageImpl({ history, dryRun, tryBuild, storeVersions }) {
	const stopHere = (name) => async (st) => ({ ...st, halt: `試しの実行なので ${name} から先へ進まない`, dryHalt: true });
	return {
		collect: async (st) => {
			let next = await collect(st, { history, since: parseSince(opts.since) });
			next = { ...next, collectedAt: st.startedAt };
			if (tryBuild != null) next = await narrowToTryBuild(next, tryBuild);
			return next;
		},
		build: dryRun && tryBuild == null ? stopHere('build') : build,
		verify,
		push: dryRun ? stopHere('push') : push,
		commit: (st) => commit(st, { mainRoot: repoRoot }),
		publish,
		check: (st) => check(st, { mainRoot: repoRoot, storeVersions }),
		report: async (st) => st,
	};
}

/** --try-build: その variant だけを作る。版の不一致に無ければ、代表のサーバーの今の版で作り直しの的を作る */
async function narrowToTryBuild(state, flavor) {
	const existing = state.targets.find((t) => t.flavor === flavor);
	const others = state.targets.filter((t) => t !== existing).map((t) => (t.status === 'planned' ? { ...t, status: 'deferred', note: '試しの実行では作らない' } : t));
	if (existing != null) return { ...state, targets: [...others, { ...existing, status: existing.status === 'deferred' ? 'planned' : existing.status }] };
	const rules = JSON.parse(readFileSync(join(state.wt, 'script', 'variant-rules.json'), 'utf-8'));
	const flavors = JSON.parse(readFileSync(join(state.wt, 'script', 'flavors.json'), 'utf-8')).flavors;
	const entry = flavors.find((f) => f.flavor === flavor);
	const host = rules.labels?.[flavor];
	if (entry == null || host == null) throw new Error(`--try-build ${flavor}: script/flavors.json か labels に無い`);
	const info = await fetchServerInfo(host);
	if (info.meta?.version == null) throw new Error(`--try-build ${flavor}: ${host} の /api/meta が読めない`);
	const t = {
		id: `A:${flavor}`,
		kind: 'A',
		flavor,
		base: entry.base,
		targetVersion: info.meta.version,
		servers: [{ host, version: info.meta.version, repositoryUrl: info.meta.repositoryUrl }],
		issues: [],
		status: 'planned',
		note: '試しの作り直し（版の不一致は無い）',
		previousSkips: 0,
	};
	return { ...state, targets: [...others, t] };
}

async function afterStages(state, ctx) {
	let current = state;
	if (current.phase === 'awaiting-conflict') {
		const t = current.targets.find((x) => x.status === 'conflict');
		const msg = [
			`[variant-watch] ${current.runId}: ${t.flavor} の${t.conflict.step === 'handfix' ? '手直しの積み直し' : '統合'}で衝突。解決待ち`,
			`作業場所: ${join(wt, 'misskey')}（ブランチ vw/ririca-main-${t.flavor}）`,
			`衝突: ${t.conflict.files.join(', ')}`,
			`見本: origin/ririca-main-${t.flavor}（前の統合の解き方）`,
			'解いたら: node script/variant-watch/run.mjs continue ／ 見送るなら: node script/variant-watch/run.mjs skip ' + t.flavor + ' --reason <理由>',
		].join('\n');
		console.log(msg);
		writeReport(current, msg);
		return { code: 3, state: current };
	}
	// 報告
	const resolved = ctx.resolved ?? [];
	const resolveFailed = ctx.resolveFailed ?? [];
	const text = formatReport(current, { resolved, resolveFailed, extra: ctx.extra ?? [] });
	writeReport(current, text);
	notify(text, { dryRun: current.dryRun });
	current = finish(current, ctx.history, { resolved, resolveFailed });
	const bad = current.targets?.some((t) => t.status === 'failed') || (current.halt != null && !current.dryHalt);
	return { code: bad ? 1 : 0, state: current };
}

async function startRun() {
	const dryRun = opts['dry-run'];
	const tryBuild = opts['try-build'] ?? null;
	if (tryBuild != null && !dryRun) throw new Error('--try-build は --dry-run と一緒に使う');
	const runId = newRunId();
	keepAwake();

	const got = acquireLock(lockPath(), { kind: 'auto', owner: OWNER, runId, stage: 'preflight', takeOver: !dryRun }); // 試しの実行は落ちた実行の鍵を引き継がない
	if (!got.ok) {
		const j = got.judged ?? judgeLock(got.existing);
		const text = `[variant-watch] 鍵が取られているので始めない: ${j.reason}${j.abandoned ? '（12 時間を超えている。放置された作業の可能性。持ち主を確かめる）' : ''}`;
		notify(text, { dryRun });
		return 2;
	}
	const lockRunId = got.lock.runId ?? runId;

	// 落ちた実行の扱い
	const previous = loadState(statePath());
	const recovery = previous?.phase === 'broken' ? { action: 'rollback', reason: 'state.json が読めない' } : decideRecovery(previous);
	const history = loadHistory();
	if (dryRun && previous != null && !previous.dryRun && (recovery.action === 'resume' || recovery.action === 'await-conflict')) {
		// 試しの実行が worktree を戻すと、本番の実行の続き（当てたデータ・衝突の途中）が消える
		console.log(`前の実行（${previous.runId}）の続きが残っている（${recovery.reason ?? recovery.flavor}）。試しの実行はしない。status で確かめる`);
		releaseLock(lockPath(), { kind: 'auto' });
		return 2;
	}
	if (recovery.action === 'await-conflict') {
		const age = Date.now() - Date.parse(previous.updatedAt ?? previous.startedAt);
		if (age < AWAIT_CONFLICT_MAX_MS) {
			console.log(`前の実行（${previous.runId}）が ${recovery.flavor} の衝突の解決を待っている。continue か skip を実行する`);
			return 3;
		}
		rollback(previous, `衝突の解決待ちのまま 12 時間を超えた（${previous.runId}）`);
		notify(`[variant-watch] 前の実行 ${previous.runId} は ${recovery.flavor} の衝突の解決待ちのまま 12 時間を超えたので戻した`, { dryRun });
	} else if (recovery.action === 'rollback' && previous != null) {
		rollback(previous, recovery.reason);
		if (!previous.dryRun) notify(`[variant-watch] 前の実行 ${previous.runId} は ${recovery.reason}`, { dryRun });
	}

	// preflight
	const pkgVersion = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf-8')).version;
	const cfgProbe = fetchUpdaterConfig(repoRoot, pkgVersion);
	const storeVersions = cfgProbe.ok ? (cfgProbe.config?.storeVersions ?? {}) : {};
	const natives = storeNatives(cfgProbe.config, pkgVersion);
	const resuming = recovery.action === 'resume' && !dryRun;
	const checks = runPreflight({ wt, native: natives[0], allowOwnLock: { runId: lockRunId }, skipWorktree: resuming });
	const summary = summarizePreflight(checks);
	console.log(formatChecks(checks));
	const dryOkNames = ['GitHub', 'Slack', 'OTA の鍵', '更新サーバーの管理 API', 'worktree'];
	const fatal = summary.failed.filter((c) => !(dryRun && dryOkNames.some((n) => c.name.startsWith(n))));
	if (fatal.length > 0) {
		const text = `[variant-watch] 始める前の確認で止めた（何も変えていない）\n${formatChecks(fatal)}`;
		notify(text, { dryRun });
		releaseLock(lockPath(), { kind: 'auto' });
		return 1;
	}

	// 作業場所
	const base = base20();
	if (base.sha == null) {
		notify(`[variant-watch] 始められない: ${base.reason}`, { dryRun });
		releaseLock(lockPath(), { kind: 'auto' });
		return 1;
	}

	let state;
	let from = 'collect';
	if (resuming) {
		state = { ...previous, phase: 'running', halt: null };
		from = recovery.from;
		console.log(`前の実行（${previous.runId}）を続きから: ${recovery.reason}`);
		if (from === 'finish') {
			// 報告まで済んでいる。後始末だけ（報告を二度送らない）
			finish(state, history, {});
			return 0;
		}
	} else {
		const ws = setupWorktree(wt, base.sha);
		if (!ws.ok) {
			notify(`[variant-watch] 作業場所を用意できない: ${ws.error}`, { dryRun });
			releaseLock(lockPath(), { kind: 'auto' });
			return 1;
		}
		const reset = resetWorktree(wt, base.sha);
		if (!reset.ok) throw new Error(reset.error);
		state = {
			runId: lockRunId,
			startedAt: new Date().toISOString(),
			dryRun,
			tryBuild,
			phase: 'running',
			completed: [],
			wt,
			base,
			natives,
			storeVersions,
			maxBuilds: tryBuild != null ? 1 : dryRun ? 0 : Number(opts['max-builds'] ?? 4),
			targets: [],
		};
	}
	const { resolved, failed: resolveFailed } = resolvePrevious(history, { dryRun });
	save(state);
	try {
		const failAfter = process.env.MISSRIRICA_VW_FAIL_AFTER ?? null;
		state = await runStages(state, stageImpl({ history, dryRun, tryBuild, storeVersions: state.storeVersions }), { from, save, failAfter });
	} catch (err) {
		const latest = loadState(statePath()) ?? state;
		const afterPush = (latest.completed ?? []).includes('push');
		const msg = `[variant-watch] ${latest.runId}: ${latest.stage} で失敗: ${err?.message ?? err}${afterPush ? '\n（fork への push の後なので、次の実行で続きから進める）' : '\n（push の前なので作業場所を戻した）'}`;
		writeReport(latest, msg);
		notify(msg, { dryRun });
		if (!afterPush) {
			rollback(latest, 'push の前で失敗した');
			saveState(statePath(), { ...latest, phase: 'aborted', error: String(err?.message ?? err) });
		}
		releaseLock(lockPath(), { kind: 'auto' });
		return 1;
	}
	return (await afterStages(state, { history, resolved, resolveFailed })).code;
}

async function continueRun({ skipFlavor = null, reason = null } = {}) {
	const state = loadState(statePath());
	if (state?.phase !== 'awaiting-conflict') {
		console.error('衝突の解決を待っている実行は無い');
		return 1;
	}
	const got = acquireLock(lockPath(), { kind: 'auto', owner: OWNER, runId: state.runId, takeOver: true });
	if (!got.ok) {
		console.error(`鍵が取れない: ${(got.judged ?? judgeLock(got.existing)).reason}`);
		return 2;
	}
	keepAwake();
	const target = state.targets.find((t) => t.status === 'conflict');
	const misskey = join(state.wt, 'misskey');
	let next;
	if (skipFlavor != null) {
		if (target?.flavor !== skipFlavor) {
			console.error(`衝突しているのは ${target?.flavor}（${skipFlavor} ではない）`);
			return 1;
		}
		cleanMisskey(state.wt);
		next = { ...state, phase: 'running', halt: null, targets: state.targets.map((t) => (t === target ? { ...t, status: 'skipped', note: reason ?? '衝突を解かずに見送った' } : t)) };
	} else {
		const { files, withMarkers } = conflictState(misskey);
		if (withMarkers.length > 0) {
			console.error(`まだ衝突の印が残っている: ${withMarkers.join(', ')}`);
			return 3;
		}
		// 解き方を rerere に記録してから、統合をやり直す（rerere が同じ解き方を当てる）
		if (files.length > 0) git(misskey, ['add', '--', ...files]);
		const rr = git(misskey, ['rerere']);
		if (!rr.ok) console.error(`git rerere: ${rr.stderr.trim()}`);
		cleanMisskey(state.wt);
		next = { ...state, phase: 'running', halt: null, targets: state.targets.map((t) => (t === target ? { ...t, status: 'planned', conflict: null, resolvedConflicts: [...(t.resolvedConflicts ?? []), { step: t.conflict.step, files: t.conflict.files }] } : t)) };
	}
	save(next);
	const history = loadHistory();
	let result;
	try {
		result = await runStages(next, stageImpl({ history, dryRun: next.dryRun, tryBuild: next.tryBuild, storeVersions: next.storeVersions }), { from: 'build', save });
	} catch (err) {
		const latest = loadState(statePath()) ?? next;
		const afterPush = (latest.completed ?? []).includes('push');
		const msg = `[variant-watch] ${latest.runId}: ${latest.stage} で失敗: ${err?.message ?? err}`;
		writeReport(latest, msg);
		notify(msg, { dryRun: latest.dryRun });
		if (!afterPush) {
			rollback(latest, 'push の前で失敗した');
			saveState(statePath(), { ...latest, phase: 'aborted' });
		}
		releaseLock(lockPath(), { kind: 'auto' });
		return 1;
	}
	return (await afterStages(result, { history })).code;
}

function abortRun() {
	const state = loadState(statePath());
	if (state == null || state.phase === 'done' || state.phase === 'aborted') {
		console.log('取りやめる実行は無い');
		return 0;
	}
	if ((state.completed ?? []).includes('push')) {
		console.error('fork への push の後なので取りやめない（run で続きから進める）');
		return 1;
	}
	const got = acquireLock(lockPath(), { kind: 'auto', owner: OWNER, runId: state.runId, takeOver: true });
	if (!got.ok) {
		console.error(`鍵が取れない: ${(got.judged ?? judgeLock(got.existing)).reason}`);
		return 2;
	}
	rollback(state, '取りやめ（abort）');
	saveState(statePath(), { ...state, phase: 'aborted' });
	notify(`[variant-watch] ${state.runId} を取りやめた（${state.stage} の途中。作業場所を戻した）`, { dryRun: state.dryRun });
	releaseLock(lockPath(), { kind: 'auto' });
	return 0;
}

function status() {
	const lock = readLock(lockPath());
	const st = loadState(statePath());
	const h = loadHistory();
	console.log(`鍵: ${lock == null ? '空いている' : `${lock.kind}（${lock.owner}、${lock.runId ?? '-'}、段 ${lock.stage ?? '-'}、${lock.startedAt}）→ ${judgeLock(lock).state}`}`);
	if (st == null) console.log('state: なし');
	else {
		console.log(`state: ${st.runId}（${st.phase}、段 ${st.stage}、済み ${(st.completed ?? []).join(' → ') || 'なし'}${st.dryRun ? '、試し' : ''}）→ 次: ${JSON.stringify(decideRecovery(st))}`);
		for (const t of st.targets ?? []) console.log(`  ${t.status.padEnd(18)} ${t.kind} ${t.flavor ?? '-'} ${t.targetVersion ?? ''}${t.note ? ` — ${t.note}` : ''}`);
	}
	console.log(`前回の実行: ${h.lastRunAt ?? 'なし'}、解決待ちの issue ${(h.pendingResolve ?? []).length} 件、見送りの記録 ${Object.keys(h.skips ?? {}).length} 件`);
	console.log(`作業場所: ${wt}${existsSync(join(wt, '.git')) ? '' : '（まだ無い）'}、ログ: ${st?.runId != null ? logsDir(st.runId) : '-'}`);
	return 0;
}

function lockCommand() {
	const owner = opts.owner ?? '対話のセッション';
	if (sub === 'acquire') {
		const r = acquireLock(lockPath(), { kind: 'manual', owner });
		console.log(r.ok ? `鍵を取った（manual、${owner}）` : `鍵が取れない: ${(r.judged ?? judgeLock(r.existing)).reason}`);
		return r.ok ? 0 : 2;
	}
	if (sub === 'release') {
		const r = releaseLock(lockPath(), { kind: 'manual', owner: opts.owner });
		console.log(r.ok ? (r.released ? '鍵を外した' : '鍵は無かった') : `外さない: ${r.reason}`);
		return r.ok ? 0 : 1;
	}
	const lock = readLock(lockPath());
	console.log(lock == null ? '空いている' : JSON.stringify({ ...lock, judged: judgeLock(lock) }, null, '\t'));
	return 0;
}

function preflightOnly() {
	const pkgVersion = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf-8')).version;
	const cfg = fetchUpdaterConfig(repoRoot, pkgVersion);
	const natives = storeNatives(cfg.config, pkgVersion);
	const checks = runPreflight({ wt, native: natives[0] });
	console.log(formatChecks(checks));
	return summarizePreflight(checks).ok ? 0 : 1;
}

async function main() {
	switch (command) {
		case 'run': return startRun();
		case 'continue': return continueRun();
		case 'skip': return continueRun({ skipFlavor: sub, reason: opts.reason ?? null });
		case 'abort': return abortRun();
		case 'status': return status();
		case 'preflight': return preflightOnly();
		case 'lock': return lockCommand();
		default:
			console.error(`不明なコマンド: ${command}`);
			return 1;
	}
}

main().then((code) => process.exit(code ?? 0), (err) => {
	console.error(err?.stack ?? err);
	process.exit(1);
});
