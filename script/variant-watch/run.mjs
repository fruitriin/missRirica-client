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
//   node script/variant-watch/run.mjs continue          統合の衝突を解いたあと（rerere に記録して統合からやり直す。衝突の印が残っていれば終了コード 3）、
//                                                        または確認の段（review）の判断を全部済ませたあと（判断待ちが残っていれば終了コード 5）
//   node script/variant-watch/run.mjs review [<flavor> --approve|--reject --reason <理由>]
//       確認の段: 引数なしで判断待ちの一覧。--approve は reviewed-bases.json に記録して作り直しに戻す（止める項目があれば断る）、
//       --reject は「確認が必要」にする。止める項目があって止めただけなら、実行が終わったら Claude が上流と突き合わせて監査し、問題が無ければ
//       reviewed-bases.json に記録して作る。止める項目が無いのに止めた・理由の先頭が「怪しい:」（怪しいものを見つけた）なら、オーナーに回す。どちらも、全部済んだら continue
//   node script/variant-watch/run.mjs skip <flavor> [--reason <理由>]   衝突した variant を見送って続ける
//   node script/variant-watch/run.mjs skip <flavor>[,<flavor>…]|--all --reason <理由>
//       配信待ち（配信の判断で止まった）のとき: その variant を配信の対象から外し、残りを publish → check → report まで進める。
//       残りが無ければ配らずに実行を完了にする。見送れない種類（基準の版・引き継ぐ variant の問題）は断る
//   node script/variant-watch/run.mjs abort [--no-slack] 実行を取りやめて作業場所を戻す（push 前のときだけ）
//   node script/variant-watch/run.mjs status             鍵・段・作るものの状態を出す
//   node script/variant-watch/run.mjs preflight          始める前の確認だけ行う（何も変えない）
//   node script/variant-watch/run.mjs lock acquire|release|status [--owner <名前>]
//       対話のセッションが misskey/ や frontends/ を長く触るときに鍵を取る（kind: manual）。終わったら release
//
// 終了コード: 0 完了 / 1 失敗・配信待ち（報告済み） / 2 鍵が取られている・試しの実行を断った / 3 統合の衝突の解決待ち /
//             5 確認の段（review）の判断待ち（logs/<runId>/review-<flavor>.md を読んで review を実行する）
// 配信待ち（OTA の版名がシェルの更新・/check が NG・配信の判断）は state.json の phase が held になり、次の run がその段からやり直す。
// 配信の判断で止まったものは skip で variant を見送って抜けられる
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { acquireLock, judgeLock, readLock, releaseLock, updateLock } from './lib/lock.mjs';
import { SLACK_CHANNEL, SLACK_SEND, defaultWorktree, historyPath, lockPath, logsDir, repoRoot, reportsDir, statePath } from './lib/paths.mjs';
import { build, check, collect, commit, formatReport, nextUnfinished, planPublishSkip, push, publish, publishDecisionNextSteps, verify, withPublishSkips } from './lib/pipeline.mjs';
import { opForReviewed } from './lib/data-ops.mjs';
import { SUSPICIOUS_REASON_PREFIX, rejectionNextStep, rejectionRoute } from './lib/review.mjs';
import { safeError, safeText } from './lib/text.mjs';
import { formatChecks, runPreflight, summarizePreflight } from './lib/preflight.mjs';
import { git, run as runCmd } from './lib/proc.mjs';
import { conflictState } from './lib/fork-git.mjs';
import { fetchCheck, fetchServerInfo, fetchUpdaterConfig, resolveIssueIn, storeNatives } from './lib/sources.mjs';
import { sameServerVersion } from '../../src/shell/variant-select.js';
import { variantBaseVersion } from '../../src/shell/version-mismatch.js';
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
		approve: { type: 'boolean', default: false },
		reject: { type: 'boolean', default: false },
		all: { type: 'boolean', default: false },
	},
});
const [command = 'run', sub, ...restPositionals] = positionals;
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
		const h = JSON.parse(readFileSync(historyPath(), 'utf-8'));
		return { lastRunAt: null, unfinished: {}, pendingResolve: [], ...h };
	} catch {
		return { lastRunAt: null, unfinished: {}, pendingResolve: [] };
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

/** origin/2.0（worktree の土台）の package.json の版。読めなければいつものチェックアウトのもの（コードレビュー L2） */
function pkgVersionAt(sha) {
	const r = sha != null ? git(repoRoot, ['show', `${sha}:package.json`]) : { ok: false };
	try {
		if (r.ok) return JSON.parse(r.stdout).version;
	} catch { /* 下で読む */ }
	return JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf-8')).version;
}

/** 前の実行で配った版の issue を解決する（版のイベントが届くまでは失敗するので、7 日まで毎回試す。7 日を超えたらあきらめて報告する） */
function resolvePrevious(history, { dryRun }) {
	const resolved = [];
	const gaveUp = [];
	const keep = [];
	for (const p of history.pendingResolve ?? []) {
		if (dryRun) {
			keep.push(p);
			continue;
		}
		const r = resolveIssueIn(repoRoot, p.issue, p.release);
		if (r.ok) resolved.push(p);
		else if (Date.now() - Date.parse(p.since) > RESOLVE_GIVE_UP_DAYS * 86_400_000) gaveUp.push({ ...p, error: safeError(r.error) });
		else keep.push(p);
	}
	return { resolved, gaveUp, keep };
}

/**
 * 後始末と記録。配信待ち（state.held。OTA の版名がシェルの更新・/check が NG）のときは、作った variant（staging）を残し、
 * phase を held にして次の実行が resumeFrom の段からやり直す
 */
function finish(state, history, { resolved = [], gaveUp = [] }) {
	const pushedAny = (state.targets ?? []).some((t) => t.status === 'pushed');
	const held = !state.dryRun && state.held?.resumeFrom != null;
	if (state.dryRun || !pushedAny) rollback(state, state.dryRun ? '試しの実行の後始末' : '配ったものが無いので作業場所を戻す');
	else {
		cleanMisskey(wt);
		if (!held) {
			rmSync(join(runBackupDir(state.runId), 'staging'), { recursive: true, force: true });
			rmSync(join(runBackupDir(state.runId), 'view'), { recursive: true, force: true });
		}
	}
	pruneOldBackups(7, state.runId);
	if (!state.dryRun) {
		const done = new Set([...resolved, ...gaveUp].map((r) => `${r.issue}|${r.release}`));
		const pending = [...(history.pendingResolve ?? []).filter((p) => !done.has(`${p.issue}|${p.release}`)), ...(held ? [] : (state.pendingResolve ?? []))];
		// 続きの実行（collect を通らない）では target の一覧は同じなので、数え直さない
		// 配信の段で見送ったもの（skip）は続きの実行でも持ち越しに足す（次の run がもう一度作り直す）
		const counted = state.resumedFrom != null ? (history.unfinished ?? {}) : nextUnfinished(history.unfinished ?? {}, state.targets ?? [], state.runId, state.startedAt);
		const unfinished = withPublishSkips(counted, state.targets ?? [], state.runId, state.startedAt);
		// 確認の段で止めた commit・配信の段の見送りは、実行の途中（review --reject・skip）で書かれるので、書く直前に読み直して残す
		const latest = loadHistory();
		saveHistory({ lastRunAt: state.collectedAt ?? history.lastRunAt, unfinished, pendingResolve: pending, rejectedReviews: latest.rejectedReviews ?? [], publishSkips: latest.publishSkips ?? [] });
	}
	const final = held
		? { ...state, phase: 'held', resumeFrom: state.held.resumeFrom, heldReason: state.held.reason }
		: { ...state, phase: 'done', halt: state.halt ?? null };
	saveState(statePath(), final);
	releaseLock(lockPath(), { kind: 'auto' });
	return final;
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
		commit: (st) => commit(st, { mainRoot: repoRoot, save }),
		publish: (st) => publish(st, { save, mainRoot: repoRoot }),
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

/** 確認の段の判断待ちの案内（Claude が読む） */
function reviewMessage(state) {
	const waiting = (state.targets ?? []).filter((t) => t.status === 'needs-review');
	return [
		`[variant-watch] ${state.runId}: 確認の段（review）の判断待ち ${waiting.length} 件`,
		...waiting.map((t) => `- ${t.flavor}（${safeText(t.targetVersion, 80)}）: ${t.review?.summary ?? ''}\n  要点: ${t.review?.file ?? '?'}${(t.review?.blockers ?? []).length > 0 ? `\n  止める項目あり（この段では通せない。--reject のあと、上流と突き合わせて監査する。怪しいものを見つけたら理由の先頭を「${SUSPICIOUS_REASON_PREFIX}」にする。variant-watch スキルの「止める項目に当たったとき」）: ${t.review.blockers.slice(0, 3).map((b) => safeText(b.why, 120)).join('／')}` : ''}`),
		'要点を読み、基準（variant-watch スキルの「確認の段（review）」）で判断する:',
		'  node script/variant-watch/run.mjs review <flavor> --approve --reason "<何を読んで、なぜ問題ないか>"',
		`  node script/variant-watch/run.mjs review <flavor> --reject --reason "<止める理由>"（止める項目とは別に怪しいものを見つけたら、理由の先頭を「${SUSPICIOUS_REASON_PREFIX}」にする。オーナーに回す）`,
		'全部済んだら: node script/variant-watch/run.mjs continue',
	].join('\n');
}

async function afterStages(state, ctx) {
	let current = state;
	if (current.phase === 'awaiting-conflict') {
		const t = current.targets.find((x) => x.status === 'conflict');
		const msg = [
			`[variant-watch] ${current.runId}: ${t.flavor} の${t.conflict.step === 'handfix' ? '手直しの積み直し' : '統合'}で衝突。解決待ち`,
			`作業場所: ${join(wt, 'misskey')}（ブランチ vw/ririca-main-${t.flavor}）`,
			`衝突: ${t.conflict.files.map((f) => safeText(f, 160)).join(', ')}`,
			`見本: origin/ririca-main-${t.flavor}（前の統合の解き方）`,
			'解いたら: node script/variant-watch/run.mjs continue ／ 見送るなら: node script/variant-watch/run.mjs skip ' + t.flavor + ' --reason <理由>',
		].join('\n');
		console.log(msg);
		writeReport(current, msg);
		return { code: 3, state: current };
	}
	if (current.phase === 'awaiting-review') {
		const msg = reviewMessage(current);
		console.log(msg);
		writeReport(current, msg);
		return { code: 5, state: current };
	}
	// 報告
	const resolved = ctx.resolved ?? [];
	const gaveUp = ctx.gaveUp ?? [];
	const pendingCount = (ctx.keep ?? []).length;
	const text = formatReport(current, { resolved, gaveUp, pendingCount, extra: ctx.extra ?? [] });
	writeReport(current, text);
	notify(text, { dryRun: current.dryRun });
	current = finish(current, ctx.history, { resolved, gaveUp });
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
	// ここから先で予期しない例外が出たら、鍵を外してから投げ直す（コードレビュー L2。段の失敗は runLocked の中の failedStage で扱う）
	try {
		return await runLocked({ dryRun, tryBuild, lockRunId: got.lock.runId ?? runId });
	} catch (err) {
		releaseLock(lockPath(), { kind: 'auto' });
		notify(`[variant-watch] 予期しない失敗（鍵は外した。status で段を確かめる）: ${safeError(err?.message ?? err)}`, { dryRun });
		throw err;
	}
}

async function runLocked({ dryRun, tryBuild, lockRunId }) {
	const release = () => releaseLock(lockPath(), { kind: 'auto' });
	// 落ちた実行の扱い
	const previous = loadState(statePath());
	const recovery = previous?.phase === 'broken' ? { action: 'rollback', reason: 'state.json が読めない' } : decideRecovery(previous);
	const history = loadHistory();
	if (dryRun && previous != null && !previous.dryRun && (recovery.action === 'resume' || recovery.action === 'await-conflict' || recovery.action === 'await-review')) {
		// 試しの実行が worktree を戻すと、本番の実行の続き（当てたデータ・衝突の途中・配信待ち）が消える
		console.log(`前の実行（${previous.runId}）の続きが残っている（${recovery.reason ?? recovery.flavor}）。試しの実行はしない。status で確かめる`);
		release();
		return 2;
	}
	if (recovery.action === 'await-conflict') {
		const age = Date.now() - Date.parse(previous.updatedAt ?? previous.startedAt);
		if (age < AWAIT_CONFLICT_MAX_MS) {
			// 衝突の途中を守るため鍵は持ったままにする（pid が止まった鍵になり、continue・skip・abort が引き継ぐ）
			console.log(`前の実行（${previous.runId}）が ${recovery.flavor} の衝突の解決を待っている。continue か skip を実行する`);
			return 3;
		}
		rollback(previous, `衝突の解決待ちのまま 12 時間を超えた（${previous.runId}）`);
		saveState(statePath(), { ...previous, phase: 'aborted' });
		notify(`[variant-watch] 前の実行 ${previous.runId} は ${recovery.flavor} の衝突の解決待ちのまま 12 時間を超えたので戻した`, { dryRun });
	} else if (recovery.action === 'await-review') {
		const age = Date.now() - Date.parse(previous.updatedAt ?? previous.startedAt);
		if (age < AWAIT_CONFLICT_MAX_MS) {
			// 確認の段の途中を守るため鍵は持ったままにする（review・continue・abort が引き継ぐ）
			console.log(`前の実行（${previous.runId}）が確認の段（review）の判断を待っている（${recovery.flavors.join('・')}）`);
			console.log(reviewMessage(previous));
			return 5;
		}
		rollback(previous, `確認の段の判断待ちのまま 12 時間を超えた（${previous.runId}）`);
		saveState(statePath(), { ...previous, phase: 'aborted' });
		notify(`[variant-watch] 前の実行 ${previous.runId} は確認の段（${recovery.flavors.join('・')}）の判断待ちのまま 12 時間を超えたので戻した。次の run でもう一度 review になる`, { dryRun });
	} else if (recovery.action === 'rollback' && previous != null) {
		rollback(previous, recovery.reason);
		if (!previous.dryRun) notify(`[variant-watch] 前の実行 ${previous.runId} は ${recovery.reason}`, { dryRun });
	}

	// 作業場所の土台（常に origin/2.0。コードレビュー H1）と、その版の package.json。
	// 試しの実行（--dry-run）だけは MISSRIRICA_VW_DRY_BASE（例 refs/heads/2.0）で、まだ push していないスクリプトの変更を試せる
	const dryBase = dryRun ? (process.env.MISSRIRICA_VW_DRY_BASE ?? null) : null;
	const base = base20(dryBase != null ? { ref: dryBase } : {});
	if (base.sha == null) {
		notify(`[variant-watch] 始められない: ${base.reason}`, { dryRun });
		release();
		return 1;
	}
	const pkgVersion = pkgVersionAt(base.sha);

	// preflight
	const cfgProbe = fetchUpdaterConfig(repoRoot, pkgVersion);
	const storeVersions = cfgProbe.ok ? (cfgProbe.config?.storeVersions ?? {}) : {};
	const natives = storeNatives(cfgProbe.config, pkgVersion);
	const resuming = recovery.action === 'resume' && !dryRun;
	const checks = runPreflight({ wt, native: (resuming ? previous.natives?.[0] : null) ?? natives[0], allowOwnLock: { runId: lockRunId }, skipWorktree: resuming });
	const summary = summarizePreflight(checks);
	console.log(formatChecks(checks));
	const dryOkNames = ['GitHub', 'Slack', 'OTA の鍵', '更新サーバーの管理 API', 'worktree'];
	const fatal = summary.failed.filter((c) => !(dryRun && dryOkNames.some((n) => c.name.startsWith(n))));
	if (fatal.length > 0) {
		const text = `[variant-watch] 始める前の確認で止めた（何も変えていない）\n${formatChecks(fatal)}`;
		notify(text, { dryRun });
		release();
		return 1;
	}

	let state;
	let from = 'collect';
	if (resuming) {
		state = { ...previous, phase: 'running', halt: null, resumedFrom: recovery.from };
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
			notify(`[variant-watch] 作業場所を用意できない: ${safeError(ws.error)}`, { dryRun });
			release();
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
			maxBuilds: tryBuild != null ? 1 : dryRun ? 0 : opts['max-builds'] != null ? Number(opts['max-builds']) : null, // null は上限なし（時間の上限だけ）
			rejectedReviews: history.rejectedReviews ?? [], // 確認の段で止めた commit（同じ commit をまた通さない）
			targets: [],
		};
	}
	const prev = resolvePrevious(history, { dryRun });
	save(state);
	try {
		const failAfter = process.env.MISSRIRICA_VW_FAIL_AFTER ?? null;
		state = await runStages(state, stageImpl({ history, dryRun, tryBuild, storeVersions: state.storeVersions }), { from, save, failAfter });
	} catch (err) {
		return failedStage(err, state);
	}
	return (await afterStages(state, { history, resolved: prev.resolved, gaveUp: prev.gaveUp, keep: prev.keep })).code;
}

/** 段の途中の失敗。push の前なら作業場所を戻し、後なら state を残して次の実行で続きから進める */
function failedStage(err, state) {
	const latest = loadState(statePath()) ?? state;
	const afterPush = (latest.completed ?? []).includes('push') || (latest.targets ?? []).some((t) => t.status === 'pushed');
	const msg = `[variant-watch] ${latest.runId}: ${latest.stage} で失敗: ${safeError(err?.message ?? err, 500)}${afterPush ? '\n（fork への push の後なので、次の実行で続きから進める）' : '\n（push の前なので作業場所を戻した）'}`;
	writeReport(latest, msg);
	notify(msg, { dryRun: latest.dryRun });
	if (!afterPush) {
		rollback(latest, 'push の前で失敗した');
		saveState(statePath(), { ...latest, phase: 'aborted', error: safeError(err?.message ?? err, 500) });
	}
	releaseLock(lockPath(), { kind: 'auto' });
	return 1;
}

async function continueRun({ skipFlavor = null, reason = null } = {}) {
	const state = loadState(statePath());
	if (state?.phase === 'awaiting-review' && skipFlavor == null) return continueAfterReview(state);
	if (state?.phase !== 'awaiting-conflict') {
		console.error('衝突の解決・確認の段の判断を待っている実行は無い');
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
			// 衝突の途中を守るため鍵は持ったままにする（pid が止まった鍵になり、もう一度の continue が引き継ぐ）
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
	next = { ...next, waitedMs: waitedSince(state), haltedAt: null };
	save(next);
	const history = loadHistory();
	let result;
	try {
		result = await runStages(next, stageImpl({ history, dryRun: next.dryRun, tryBuild: next.tryBuild, storeVersions: next.storeVersions }), { from: 'build', save });
	} catch (err) {
		return failedStage(err, next);
	}
	return (await afterStages(result, { history })).code;
}

/**
 * skip の振り分け。配信待ち（phase: held）なら配信の段の見送り、そうでなければ今までどおり衝突した variant の見送り（continueRun）
 */
function skipCommand() {
	const state = loadState(statePath());
	const names = [sub, ...restPositionals].filter((x) => x != null).flatMap((x) => String(x).split(',')).map((x) => x.trim()).filter(Boolean);
	if (state?.phase === 'held') return skipHeldRun(state, { flavors: names, all: opts.all, reason: opts.reason ?? null });
	if (opts.all || names.length > 1) {
		console.error('--all と複数の variant の指定は、配信待ち（配信の判断で止まった）のときだけ使える');
		return 1;
	}
	return continueRun({ skipFlavor: sub, reason: opts.reason ?? null });
}

/**
 * 配信待ち（配信の判断で止まった）の実行から、variant を見送って publish から続ける。
 * 見送ったものは配信の対象から外し（status: skipped）、2.0 に足したそのデータは publish の段が配る前に外す。残りを配って check・report まで進め、
 * 残りが無ければ配らずに完了にする。history.json の publishSkips に見送りと理由を残す
 */
async function skipHeldRun(state, { flavors, all, reason }) {
	const plan = planPublishSkip(state, { flavors, all, reason });
	if (!plan.ok) {
		console.error(plan.error);
		return 1;
	}
	const got = acquireLock(lockPath(), { kind: 'auto', owner: OWNER, runId: state.runId, stage: 'publish', takeOver: true });
	if (!got.ok) {
		console.error(`鍵が取れない: ${(got.judged ?? judgeLock(got.existing)).reason}`);
		return 2;
	}
	// ここから先で予期しない例外が出たら、鍵を外してから投げ直す（段の失敗は failedStage で扱う）
	try {
		return await skipHeldLocked(state, plan, { flavors, all, reason });
	} catch (err) {
		releaseLock(lockPath(), { kind: 'auto' });
		throw err;
	}
}

async function skipHeldLocked(state, plan, { flavors, all, reason }) {
	const release = () => releaseLock(lockPath(), { kind: 'auto' });
	// 鍵を取ってから読み直す（ほかの run・skip が先に進めていたら、その state で判断し直す）
	const latest = loadState(statePath());
	const again = latest?.runId === state.runId ? planPublishSkip(latest, { flavors, all, reason, at: plan.state.publishSkips.at(-1).at }) : { ok: false, error: '配信待ちの実行が変わった。status で確かめ直す' };
	if (!again.ok) {
		release();
		console.error(again.error);
		return 1;
	}
	// run の再開と同じ、始める前の確認（Sentry・GitHub・OTA の鍵・管理 API・ディスクの空き。作業場所は前の実行のもの）
	const checks = runPreflight({ wt, native: latest.natives?.[0], allowOwnLock: { runId: latest.runId }, skipWorktree: true });
	console.log(formatChecks(checks));
	const failed = summarizePreflight(checks).failed;
	if (failed.length > 0) {
		release();
		console.error(`始める前の確認で止めた（見送りも記録していない）\n${formatChecks(failed)}`);
		return 1;
	}
	keepAwake();
	console.log(`見送る: ${again.skipped.join('・')}（理由: ${safeText(String(reason), 200)}）`);
	console.log(again.remaining.length > 0 ? `残りの ${again.remaining.join('・')} を配る（publish → check → report）` : '配るものが残らないので、配らずに実行を終える');
	for (const w of again.warnings) console.log(`注意: ${w}`);
	const history = loadHistory();
	saveHistory({ ...history, publishSkips: [...(history.publishSkips ?? []), ...again.historyEntries].slice(-200) });
	const next = again.state;
	save(next);
	let result;
	try {
		result = await runStages(next, stageImpl({ history: loadHistory(), dryRun: false, tryBuild: null, storeVersions: next.storeVersions }), { from: 'publish', save });
	} catch (err) {
		return failedStage(err, next);
	}
	return (await afterStages(result, { history: loadHistory() })).code;
}

/** 衝突・確認の段で Claude を待った時間を足す（制限時間の 3 時間に数えない）。止まった時刻（haltedAt）から数える */
function waitedSince(state) {
	const since = Date.parse(state.haltedAt ?? state.updatedAt ?? state.startedAt);
	return (state.waitedMs ?? 0) + (Number.isNaN(since) ? 0 : Math.max(0, Date.now() - since));
}

/** 確認の段の判断が全部済んだら、build の段から続ける（通したものは作り直し、止めたものは「確認が必要」のまま） */
async function continueAfterReview(state) {
	const waiting = state.targets.filter((t) => t.status === 'needs-review');
	if (waiting.length > 0) {
		console.error(`まだ判断していない review がある: ${waiting.map((t) => t.flavor).join('・')}`);
		console.error(reviewMessage(state));
		return 5;
	}
	const got = acquireLock(lockPath(), { kind: 'auto', owner: OWNER, runId: state.runId, takeOver: true });
	if (!got.ok) {
		console.error(`鍵が取れない: ${(got.judged ?? judgeLock(got.existing)).reason}`);
		return 2;
	}
	keepAwake();
	const next = { ...state, phase: 'running', halt: null, waitedMs: waitedSince(state), haltedAt: null };
	save(next);
	const history = loadHistory();
	let result;
	try {
		result = await runStages(next, stageImpl({ history, dryRun: next.dryRun, tryBuild: next.tryBuild, storeVersions: next.storeVersions }), { from: 'build', save });
	} catch (err) {
		return failedStage(err, next);
	}
	return (await afterStages(result, { history })).code;
}

/** 確認の段の判断（review）。引数なしなら判断待ちの一覧 */
function reviewCommand(flavor) {
	let state = loadState(statePath());
	if (flavor == null || flavor === 'list') {
		if (state?.phase !== 'awaiting-review') {
			console.log('確認の段の判断を待っている実行は無い');
			return 0;
		}
		console.log(reviewMessage(state));
		return 0;
	}
	if (state?.phase !== 'awaiting-review') {
		console.error('確認の段の判断を待っている実行は無い');
		return 1;
	}
	const target = state.targets.find((t) => t.flavor === flavor && t.status === 'needs-review');
	if (target == null) {
		console.error(`${flavor} は判断待ちではない（判断待ち: ${state.targets.filter((t) => t.status === 'needs-review').map((t) => t.flavor).join('・') || 'なし'}）`);
		return 1;
	}
	if (opts.approve === opts.reject) {
		console.error('--approve か --reject のどちらか 1 つを付ける');
		return 1;
	}
	const reason = String(opts.reason ?? '').trim();
	if (reason.length < 10) {
		console.error('--reason に、何を読んで、なぜその判断にしたかを書く（10 文字以上）');
		return 1;
	}
	if (opts.approve && (target.review?.blockers ?? []).length > 0) {
		console.error(`止める項目があるので通せない（${target.review.blockers.slice(0, 3).map((b) => safeText(b.why, 160)).join('／')}）。--reject で止め、実行が終わったら上流と突き合わせて監査する（variant-watch スキルの「止める項目に当たったとき」）`);
		return 1;
	}
	const history = loadHistory();
	const rejectedBefore = opts.approve ? (history.rejectedReviews ?? []).find((r) => r.flavor === flavor && r.commit === target.review?.commit) : null;
	if (rejectedBefore != null) {
		console.error(`この commit は前に確認の段で止めている（${rejectedBefore.date}、${safeText(rejectedBefore.reason, 200)}）。${rejectionNextStep(rejectionRoute(rejectedBefore))}`);
		return 1;
	}
	const got = acquireLock(lockPath(), { kind: 'auto', owner: OWNER, runId: state.runId, takeOver: true });
	if (!got.ok) {
		console.error(`鍵が取れない: ${(got.judged ?? judgeLock(got.existing)).reason}`);
		return 2;
	}
	// 鍵を取ってから読み直す（並んで実行された review の判断を消さない）
	state = loadState(statePath());
	const current = state?.phase === 'awaiting-review' ? state.targets.find((t) => t.flavor === flavor && t.status === 'needs-review') : null;
	if (current == null || current.review?.commit !== target.review?.commit) {
		console.error(`${flavor} の判断待ちが変わった。review で一覧を確かめ直す`);
		return 1;
	}
	const at = new Date().toISOString();
	// 止めた commit をあとでだれが扱うか（止める項目があって止めただけなら Claude の監査、怪しいと判断して止めたならオーナー）
	const blockerCount = (target.review?.blockers ?? []).length;
	const route = rejectionRoute({ reason, blockers: blockerCount });
	let next;
	if (opts.approve) {
		const op = opForReviewed({ flavor, commit: target.review.commit, reason: `${reason}（variant-watch の確認の段で ${basename(target.review.file)} を読んで通した。${state.runId}）`, date: at.slice(0, 10) });
		next = {
			...state,
			reviewOps: [...(state.reviewOps ?? []).filter((o) => o.value.commit !== op.value.commit), op],
			targets: state.targets.map((t) => (t === current ? { ...t, status: 'planned', note: null, reviewDecision: { decision: 'approve', reason, at } } : t)),
		};
	} else {
		next = {
			...state,
			targets: state.targets.map((t) => (t === current ? { ...t, status: 'needs-confirmation', note: `確認の段で止めた: ${reason}（要点: ${target.review.file}）。${rejectionNextStep(route)}`, reviewDecision: { decision: 'reject', reason, at, blockers: blockerCount } } : t)),
		};
		// 止めた commit は history に残し、次の実行でまた確認の段に来ても通さない（試しの実行は残さない）
		if (!state.dryRun) {
			const rejectedReviews = [...(history.rejectedReviews ?? []).filter((r) => !(r.flavor === flavor && r.commit === target.review.commit)), { flavor, commit: target.review.commit, reason, blockers: blockerCount, date: at.slice(0, 10), runId: state.runId }].slice(-200);
			saveHistory({ ...history, rejectedReviews });
		}
	}
	// 鍵は持ったままにする（pid が止まった鍵になり、continue が引き継ぐ）
	save(next);
	const left = next.targets.filter((t) => t.status === 'needs-review').map((t) => t.flavor);
	console.log(`${flavor}: ${opts.approve ? '通した（reviewed-bases.json に記録し、作り直しに戻した）' : `止めた（確認が必要。${rejectionNextStep(route)}）`}`);
	console.log(left.length > 0 ? `残りの判断待ち: ${left.join('・')}` : '判断待ちは全部済んだ。node script/variant-watch/run.mjs continue で続ける');
	return 0;
}

function abortRun() {
	const state = loadState(statePath());
	if (state == null || state.phase === 'done' || state.phase === 'aborted') {
		console.log('取りやめる実行は無い');
		return 0;
	}
	if ((state.completed ?? []).includes('push') || (state.targets ?? []).some((t) => t.status === 'pushed')) {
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

async function status() {
	const lock = readLock(lockPath());
	const st = loadState(statePath());
	const h = loadHistory();
	console.log(`鍵: ${lock == null ? '空いている' : `${lock.kind}（${lock.owner}、${lock.runId ?? '-'}、段 ${lock.stage ?? '-'}、${lock.startedAt}）→ ${judgeLock(lock).state}`}`);
	if (st == null) console.log('state: なし');
	else {
		console.log(`state: ${st.runId}（${st.phase}、段 ${st.stage}、済み ${(st.completed ?? []).join(' → ') || 'なし'}${st.dryRun ? '、試し' : ''}）→ 次: ${JSON.stringify(decideRecovery(st))}`);
		for (const t of st.targets ?? []) console.log(`  ${t.status.padEnd(18)} ${t.kind} ${t.flavor ?? '-'} ${t.targetVersion ?? ''}${t.note ? ` — ${t.note}` : ''}`);
		if (st.phase === 'awaiting-review') console.log(reviewMessage(st));
		if (st.phase === 'held' && st.publishDecision != null) {
			const d = st.publishDecision;
			console.log(`配信の判断で止まっている（${d.native}、配り方 ${d.mode}）: ${safeError(d.reason, 400)}`);
			for (const step of d.next ?? publishDecisionNextSteps(d.decisions ?? [], { runId: st.runId, native: d.native })) console.log(`  - ${step}`);
		}
	}
	// 持ち越しは次の run の collect で照らし直されるまで前の結果のまま。手で配ったものは、いまの production の catalog と比べて印を付ける
	let catalog = null;
	if (Object.keys(h.unfinished ?? {}).length > 0) {
		try {
			catalog = (await fetchCheck('ios', st?.natives?.[0] ?? pkgVersionAt(null)))?.catalog?.variants ?? null;
		} catch { /* 読めなくても状態は出す */ }
	}
	console.log(`前回の実行: ${h.lastRunAt ?? 'なし'}、解決待ちの issue ${(h.pendingResolve ?? []).length} 件、持ち越し（見送り・確認待ち・失敗・次の実行へ） ${Object.keys(h.unfinished ?? {}).length} 件`);
	for (const [id, u] of Object.entries(h.unfinished ?? {})) {
		const deployed = u.flavor != null ? catalog?.[u.flavor] : null;
		const done = typeof deployed === 'string' && u.version != null && sameServerVersion(u.version, variantBaseVersion(deployed));
		const since = u.firstSeenAt != null ? `、初めて見たのは ${u.firstSeenAt}` : '';
		console.log(`  ${id}: ${u.status}（${u.count} 回の実行で続けて${since}）${u.note ? ` — ${u.note}` : ''}${done ? `\n    → いまの production は ${deployed} を配っている（手で配った）。次の run で外れる` : ''}`);
	}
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
	const pkgVersion = pkgVersionAt(base20().sha);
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
		case 'skip': return skipCommand();
		case 'abort': return abortRun();
		case 'status': return status();
		case 'review': return reviewCommand(sub);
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
