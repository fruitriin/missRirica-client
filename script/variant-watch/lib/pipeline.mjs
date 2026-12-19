// variant-watch の段の中身（Plan 0010 項目 1〜6）。段の順番と再開は state.mjs、入口は ../run.mjs。
// どの段も state を受け取って新しい state を返す。外に出る操作（fork への push・2.0 への push・OTA・Sentry の解決・Slack）は
// dryRun のときは行わない
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { classifyServer, composeRules, planTargets, splitCalendarVersion } from './classify.mjs';
import { applyOpToText, applyOps, opForIgnore, opsForNewFork, opsForUpstreamTag } from './data-ops.mjs';
import { conflictState, describeBase, ensureForkRemote, fetchForIntegration, handFixCommits, pushFork, remotes, replayHandFixes, updateLocalBranch } from './fork-git.mjs';
import { INTEGRATION_BRANCH_PREFIX, SENTRY_RELEASE_PREFIX, logsDir } from './paths.mjs';
import { git, gitLine, run, runLogged, tailOf } from './proc.mjs';
import { routingChanges } from './rules-impact.mjs';
import { fetchCheck, fetchIssueHosts, fetchMismatchIssues, fetchServerInfo, mapLimit } from './sources.mjs';
import { visitorCheck } from './visitor-check.mjs';
import { base20, cleanMisskey, mainMisskey, makeView, resetWorktree, stagingDir, swapIntoFrontends, viewDir } from './workspace.mjs';
import { sameServerVersion } from '../../../src/shell/variant-select.js';
import { variantBaseVersion } from '../../../src/shell/version-mismatch.js';

export const LIMITS = {
	maxBuilds: 4,
	deadlineMs: 3 * 60 * 60_000,
	hostsPerIssue: 5,
	firstRunDays: 7,
	skipEscalateAfter: 3,
};

const readJson = (path) => JSON.parse(readFileSync(path, 'utf-8'));
const integrationBranch = (flavor) => `${INTEGRATION_BRANCH_PREFIX}${flavor}`;

function log(state, line) {
	const dir = logsDir(state.runId);
	mkdirSync(dir, { recursive: true });
	const text = `[${new Date().toISOString()}] ${line}`;
	writeFileSync(join(dir, 'run.log'), `${text}\n`, { flag: 'a' });
	console.log(text);
}

function overDeadline(state) {
	return Date.now() - Date.parse(state.startedAt) > LIMITS.deadlineMs;
}

function patchTarget(state, id, patch) {
	return { ...state, targets: state.targets.map((t) => (t.id === id ? { ...t, ...patch } : t)) };
}

// ---------------------------------------------------------------- collect

/**
 * 版の不一致を拾い、サーバーを分類して、作るものを決める（読むだけ）
 * @param {object} state
 * @param {{ history: object, since?: string | null }} ctx
 */
export async function collect(state, { history, since = null }) {
	const wt = state.wt;
	const sinceIso = since ?? history.lastRunAt ?? new Date(Date.now() - LIMITS.firstRunDays * 86_400_000).toISOString();
	log(state, `collect: ${sinceIso} 以降に届いた版の不一致を読む`);
	const fetched = fetchMismatchIssues(wt, { since: sinceIso });
	if (!fetched.ok) throw new Error(`Sentry から版の不一致を読めない: ${fetched.error}`);

	// issue → サーバー（server_host のタグ）
	const hostIssues = new Map();
	for (const issue of fetched.issues) {
		const hosts = fetchIssueHosts(wt, issue.shortId).slice(0, LIMITS.hostsPerIssue);
		for (const host of hosts) {
			const entry = hostIssues.get(host) ?? { host, issues: [], reported: [] };
			entry.issues.push(issue.shortId);
			entry.reported.push(issue.serverVersion);
			hostIssues.set(host, entry);
		}
	}
	const servers = await mapLimit([...hostIssues.values()], 6, async (h) => ({ ...(await fetchServerInfo(h.host)), issues: h.issues, reportedVersion: h.reported[0] }));

	const rulesTable = readJson(join(wt, 'script', 'variant-rules.json'));
	const flavors = readJson(join(wt, 'script', 'flavors.json')).flavors;
	const ignorePath = join(wt, 'script', 'variant-watch', 'ignore.json');
	const ignore = existsSync(ignorePath) ? readJson(ignorePath).entries : [];
	const check = await fetchCheck('ios', state.natives[0]);
	const catalog = check?.catalog?.variants ?? {};
	const ctx = { rules: composeRules(rulesTable), flavors, catalog, ignore };
	const classified = servers.map((s) => ({ ...classifyServer(s, ctx), issues: s.issues }));
	const plan = planTargets(classified);

	const remoteNames = new Set(remotes(join(wt, 'misskey')).keys());
	const skips = history.skips ?? {};
	let order = 0;
	const targets = plan.targets.map((t) => {
		const id = `${t.kind}:${t.flavor ?? t.servers[0]?.host}`;
		const out = {
			id,
			kind: t.kind,
			flavor: t.flavor,
			targetVersion: t.targetVersion,
			servers: t.servers.map((s) => ({ host: s.host, version: s.version, repositoryUrl: s.repositoryUrl ?? null })),
			issues: t.issues,
			source: t.source,
			versionRule: t.versionRule,
			repositoryRule: t.repositoryRule,
			reason: t.servers[0]?.reason ?? '',
			status: 'planned',
			previousSkips: skips[id]?.count ?? 0,
			order: order++,
		};
		if (t.needsConfirmation != null) return { ...out, status: 'needs-confirmation', note: t.needsConfirmation };
		if (t.kind === 'A' || t.kind === 'B') {
			const entry = flavors.find((f) => f.flavor === t.flavor);
			const base = entry?.base ?? (t.kind === 'B' ? t.tag : null);
			if (base == null) return { ...out, status: 'needs-confirmation', note: 'script/flavors.json に base が無い' };
			const info = describeBase(base, remoteNames);
			if (info.kind === 'snapshot') return { ...out, base, status: 'needs-confirmation', note: `tarball から作った variant（base が ${base}）。新しい tarball から手で base-${t.flavor} を作り直す` };
			if (info.kind === 'tag' && t.kind === 'A') return { ...out, base, status: 'needs-confirmation', note: `base がタグ（${base}）に固定されている。新しい版のタグを選んで script/flavors.json を直す` };
			return { ...out, base };
		}
		return out; // C（新しい fork）。base は build で remote を用意してから決める
	});
	// 作るものは報告の多い順に最大 maxBuilds 本。残りは次の実行へ
	const buildable = targets.filter((t) => t.status === 'planned').sort((a, b) => b.issues.length - a.issues.length || a.order - b.order);
	const deferred = new Set(buildable.slice(state.maxBuilds ?? LIMITS.maxBuilds).map((t) => t.id));
	const limitNote = state.dryRun && state.maxBuilds === 0 ? '試しの実行（--dry-run）なので作らない' : `1 回の実行で作るのは ${state.maxBuilds ?? LIMITS.maxBuilds} 本まで。次の実行で作る`;
	const finalTargets = targets.map((t) => (deferred.has(t.id) ? { ...t, status: 'deferred', note: limitNote } : t));

	log(state, `collect: issue ${fetched.issues.length} 件・サーバー ${servers.length} 件 → 作る ${finalTargets.filter((t) => t.status === 'planned').length} 本`);
	return {
		...state,
		since: sinceIso,
		issues: fetched.issues.map((i) => ({ shortId: i.shortId, serverVersion: i.serverVersion, count: i.count, lastSeen: i.lastSeen })),
		classified: classified.map((c) => ({ host: c.host, version: c.version, kind: c.kind, flavor: c.flavor ?? null, reason: c.reason, issues: c.issues, repositoryUrl: c.repositoryUrl ?? null })),
		catalog,
		targets: finalTargets,
		globalOps: plan.newIgnores.map((e) => opForIgnore(e)),
	};
}

// ---------------------------------------------------------------- build

/** fork の base の LICENSE が AGPL か（Plan 0010「確認が必要なもの」） */
function licenseIsAgpl(dir, sha) {
	for (const name of ['LICENSE', 'LICENSE.md', 'COPYING']) {
		const r = git(dir, ['show', `${sha}:${name}`]);
		if (r.ok) return /GNU AFFERO GENERAL PUBLIC LICENSE/i.test(r.stdout);
	}
	return false;
}

/** 統合 → 手直しの積み直し → ビルド（staging へ）。衝突は halt で止める */
export async function build(state) {
	let current = state;
	const wt = current.wt;
	const misskey = join(wt, 'misskey');
	// 成果物を本体の frontends/ に書かないための前提（worktree の 2.0 が RIRICA_FRONTENDS_DIR を扱える版か）
	for (const rel of ['script/lib/archive-flavor-output.mjs', 'script/build-shell.mjs']) {
		if (!readFileSync(join(wt, rel), 'utf-8').includes('RIRICA_FRONTENDS_DIR')) {
			throw new Error(`worktree の ${rel} が RIRICA_FRONTENDS_DIR を扱わない（2.0 が古い）。作った variant が本体の frontends/ に入ってしまうので作らない`);
		}
	}
	for (const target of current.targets) {
		if (!['planned', 'building'].includes(target.status)) continue;
		if (overDeadline(current)) {
			current = patchTarget(current, target.id, { status: 'deferred', note: '制限時間（3 時間）を超えた。次の実行で作る' });
			continue;
		}
		const flavor = target.flavor;
		log(current, `build: ${flavor}（${target.kind}、${target.targetVersion}）`);
		current = patchTarget(current, target.id, { status: 'building' });
		cleanMisskey(wt);

		// base を決めて取ってくる
		let base = target.base ?? null;
		let pushBase = target.kind !== 'B';
		if (target.kind === 'C') {
			const r = ensureForkRemote(misskey, { name: flavor, url: target.source.url, branch: target.source.branch });
			if (!r.ok) {
				current = patchTarget(current, target.id, { status: 'needs-confirmation', note: r.error });
				continue;
			}
			base = r.base;
			current = patchTarget(current, target.id, { base, remoteAdded: r.added ? r.remote : null });
		}
		const info = describeBase(base, new Set(remotes(misskey).keys()));
		if (info.kind === 'upstream-tag') pushBase = false;
		const fetched = fetchForIntegration(misskey, info);
		if (!fetched.ok) {
			current = patchTarget(current, target.id, { status: 'failed', note: fetched.error });
			continue;
		}
		if (target.kind === 'C' && !licenseIsAgpl(misskey, fetched.sha)) {
			current = patchTarget(current, target.id, { status: 'needs-confirmation', note: `ライセンスが AGPL と確かめられない（${base} の LICENSE）` });
			continue;
		}

		// 統合（入力を待たない。衝突なら終了コード 3）
		const logPath = join(logsDir(current.runId), `${flavor}.log`);
		const integ = await runLogged('fish', ['script/ririca-統合.sh', '--base', info.ref, '--flavor', flavor], {
			cwd: wt,
			logPath,
			env: { RIRICA_TARGET_BRANCH: integrationBranch(flavor), RIRICA_SKIP_FETCH: '1', RIRICA_NONINTERACTIVE: '1' },
			timeoutMs: 30 * 60_000,
		});
		if (integ.status === 3) {
			const { files } = conflictState(misskey);
			log(current, `build: ${flavor} の統合で衝突（${files.join(', ')}）`);
			return { ...patchTarget(current, target.id, { status: 'conflict', conflict: { step: 'integrate', files, log: logPath } }), phase: 'awaiting-conflict', halt: `${flavor} の統合で衝突` };
		}
		if (integ.status !== 0) {
			current = patchTarget(current, target.id, { status: 'failed', note: `統合に失敗（終了コード ${integ.status}）`, logTail: tailOf(logPath, 15) });
			continue;
		}

		// 手直しコミットの積み直し（旧 ririca-main-<flavor> の「Version updated to:」より後）
		const fixes = target.kind === 'A' ? handFixCommits(misskey, flavor) : [];
		const replay = replayHandFixes(misskey, fixes);
		if (!replay.ok && replay.conflict) {
			log(current, `build: ${flavor} の手直し ${replay.commit.sha.slice(0, 10)} の積み直しで衝突`);
			return { ...patchTarget(current, target.id, { status: 'conflict', conflict: { step: 'handfix', commit: replay.commit, files: replay.files, log: logPath } }), phase: 'awaiting-conflict', halt: `${flavor} の手直しの積み直しで衝突` };
		}
		if (!replay.ok) {
			current = patchTarget(current, target.id, { status: 'failed', note: replay.error });
			continue;
		}

		// ビルド（成果物は staging へ。本体の frontends/ には入れない）
		const staging = stagingDir(current.runId);
		mkdirSync(staging, { recursive: true });
		const built = await runLogged('fish', ['script/lib/build-checked-out-flavor.fish', flavor], {
			cwd: wt,
			logPath,
			env: { RIRICA_FRONTENDS_DIR: staging },
			timeoutMs: 60 * 60_000,
		});
		const metaPath = join(staging, flavor, 'meta.json');
		if (built.status !== 0 || !existsSync(metaPath)) {
			current = patchTarget(current, target.id, { status: 'failed', note: `ビルドに失敗（終了コード ${built.status}）`, logTail: tailOf(logPath, 20) });
			continue;
		}
		const builtVersion = readJson(metaPath).version;
		current = patchTarget(current, target.id, {
			status: 'built',
			builtVersion,
			base,
			pushBase,
			baseSha: fetched.sha,
			integrationSha: gitLine(misskey, ['rev-parse', integrationBranch(flavor)]),
			handFixes: fixes.map((f) => f.subject),
			buildMinutes: Math.round(built.ms / 60_000),
		});
		log(current, `build: ${flavor} → ${builtVersion}（${Math.round(built.ms / 60_000)} 分）`);
	}
	cleanMisskey(wt);
	return current;
}

// ---------------------------------------------------------------- verify

/** target が足すデータ（規則・flavors・確かめの例） */
export function opsForTarget(t) {
	if (t.kind === 'B') return opsForUpstreamTag(t.flavor);
	if (t.kind !== 'C') return [];
	const rep = t.servers[0];
	return opsForNewFork({
		flavor: t.flavor,
		base: t.base,
		versionRule: t.versionRule,
		repositoryRule: t.repositoryRule,
		label: rep?.host ?? null,
		exampleVersion: rep?.version ?? t.targetVersion,
		exampleRepositoryUrl: rep?.repositoryUrl ?? null,
	});
}

/** 作ったものの版がサーバーと揃っているか（純関数） */
export function builtMatchesServer(builtVersion, serverVersion) {
	const own = variantBaseVersion(builtVersion);
	if (sameServerVersion(serverVersion, own)) return { ok: true };
	const a = splitCalendarVersion(serverVersion);
	const b = splitCalendarVersion(own);
	if (a != null && b != null && a.base === b.base) return { ok: true, note: `接尾辞が違う（サーバー ${serverVersion}・作った版 ${own}）が、元の本家の版は同じ` };
	return { ok: false, note: `作った版（${own}）がサーバー（${serverVersion}）と違う。サーバーが使っているブランチ・タグを確かめる` };
}

async function labelServers(rulesTable) {
	const hosts = [...new Set(Object.values(rulesTable.labels ?? {}).filter((h) => typeof h === 'string'))];
	const infos = await mapLimit(hosts, 6, (h) => fetchServerInfo(h));
	return infos.filter((i) => i.meta?.version != null).map((i) => ({ host: i.host, version: i.meta.version, repositoryUrl: i.meta.repositoryUrl, basedMisskeyVersion: i.meta.basedMisskeyVersion }));
}

/** 確かめ: 版の一致・規則の影響・データの当て込み・npm test・lint・build:shell・visitor で開く */
export async function verify(state) {
	let current = state;
	const wt = current.wt;
	const built = current.targets.filter((t) => t.status === 'built');
	// 1. 版がサーバーと揃っているか
	for (const t of built) {
		const m = builtMatchesServer(t.builtVersion, t.targetVersion);
		current = patchTarget(current, t.id, m.ok ? { versionNote: m.note ?? null } : { status: 'needs-confirmation', note: m.note });
	}
	// 2. 規則を足すもの（C・B）の影響。足す前と後で、ほかのサーバーの振り分けが変わらないか
	const rulesPath = join(wt, 'script', 'variant-rules.json');
	const flavorsPath = join(wt, 'script', 'flavors.json');
	const before = readJson(rulesPath);
	const names = readJson(flavorsPath).flavors.map((f) => f.flavor);
	const withRules = current.targets.filter((t) => t.status === 'built' && t.kind === 'C');
	if (withRules.length > 0) {
		const servers = [...(current.classified ?? []).filter((c) => c.version != null), ...(await labelServers(before))];
		for (const t of withRules) {
			let text = readFileSync(rulesPath, 'utf-8');
			for (const op of opsForTarget(t).filter((o) => o.file === 'script/variant-rules.json')) text = applyOpToText(text, op).text;
			const after = JSON.parse(text);
			const intended = Object.fromEntries(t.servers.map((s) => [s.host, t.flavor]));
			const changes = routingChanges({ before, after, names: [...names, t.flavor], servers, intended });
			if (changes.length > 0) {
				current = patchTarget(current, t.id, { status: 'needs-confirmation', note: `足す規則で、ほかのサーバーの振り分けが変わる: ${changes.map((c) => `${c.host} ${c.before}→${c.after}`).join('、')}` });
			}
		}
	}
	// 3. データを当てる（作れたものの分と、除外の一覧）
	const okTargets = current.targets.filter((t) => t.status === 'built');
	const ops = [...okTargets.flatMap(opsForTarget), ...(current.globalOps ?? [])];
	resetWorktree(wt, current.base.sha);
	const changedFiles = applyOps(wt, ops);
	current = { ...current, ops, changedFiles };
	// 4. npm test・lint（データを足したときに確かめの例・規則の表が壊れていないか）
	const test = run('npm', ['test'], { cwd: wt, timeoutMs: 15 * 60_000 });
	const lint = run('npm', ['run', 'lint'], { cwd: wt, timeoutMs: 10 * 60_000 });
	writeFileSync(join(logsDir(current.runId), 'verify-test.log'), `${test.stdout}\n${test.stderr}\n----lint\n${lint.stdout}\n${lint.stderr}`);
	if (!test.ok || !lint.ok) {
		// データの追加が原因か、2.0 がもともと壊れているかは区別しない。作ったものは配らずに報告する
		const why = `${!test.ok ? 'npm test' : 'npm run lint'} が失敗した（logs/${current.runId}/verify-test.log）`;
		current = { ...current, targets: current.targets.map((t) => (t.status === 'built' ? { ...t, status: 'failed', note: why } : t)) };
		resetWorktree(wt, current.base.sha);
		return { ...current, ops: [], changedFiles: [], verifyError: why };
	}
	// 5. build:shell（作った variant を見え方に入れて）→ visitor で開く
	const readyNow = current.targets.filter((t) => t.status === 'built');
	if (readyNow.length === 0) return current;
	const view = makeView(current.runId, readyNow.map((t) => t.flavor));
	const defaultVariant = readJson(join(wt, 'script', 'bundled-variants.json')).default;
	const variantsArg = [...new Set([defaultVariant, ...readyNow.map((t) => t.flavor)])].join(',');
	const shellLog = join(logsDir(current.runId), 'build-shell.log');
	const shell = await runLogged(process.execPath, ['script/build-shell.mjs', '--variants', variantsArg], { cwd: wt, logPath: shellLog, env: { RIRICA_FRONTENDS_DIR: view }, timeoutMs: 20 * 60_000 });
	if (shell.status !== 0) {
		current = { ...current, targets: current.targets.map((t) => (t.status === 'built' ? { ...t, status: 'failed', note: `build:shell が失敗（logs/${current.runId}/build-shell.log）` } : t)) };
		return current;
	}
	const checks = readyNow.flatMap((t) => t.servers.slice(0, 2).map((s) => ({ flavor: t.flavor, host: s.host })));
	const results = await visitorCheck(wt, checks);
	for (const t of readyNow) {
		const mine = results.filter((r) => r.flavor === t.flavor);
		const ok = mine.length > 0 && mine.some((r) => r.ok);
		current = patchTarget(current, t.id, ok ? { status: 'verified', visitor: mine } : { status: 'needs-confirmation', visitor: mine, note: `visitor で開けない: ${mine.map((r) => `${r.host} ${r.detail}`).join('／')}` });
	}
	// visitor で落ちたものの分のデータは外す
	const finalOk = current.targets.filter((t) => t.status === 'verified');
	if (finalOk.length !== okTargets.length) {
		const ops2 = [...finalOk.flatMap(opsForTarget), ...(current.globalOps ?? [])];
		resetWorktree(wt, current.base.sha);
		current = { ...current, ops: ops2, changedFiles: applyOps(wt, ops2) };
		makeView(current.runId, finalOk.map((t) => t.flavor));
	}
	log(current, `verify: 配れるもの ${finalOk.map((t) => t.flavor).join('・') || 'なし'}`);
	return current;
}

// ---------------------------------------------------------------- push

export async function push(state) {
	let current = state;
	const misskey = join(current.wt, 'misskey');
	for (const t of current.targets.filter((x) => x.status === 'verified')) {
		const r = pushFork(misskey, { flavor: t.flavor, branch: integrationBranch(t.flavor), baseSha: t.baseSha, pushBase: t.pushBase });
		if (!r.ok) {
			current = patchTarget(current, t.id, { status: r.pushProtection ? 'needs-confirmation' : 'failed', note: `fork への push: ${r.error}` });
			continue;
		}
		const local = updateLocalBranch(mainMisskey(), t.flavor, t.integrationSha);
		current = patchTarget(current, t.id, { status: 'pushed', localBranch: local.ok ? 'updated' : `更新せず（${local.error}）` });
		log(current, `push: ririca-main-${t.flavor} を fork へ`);
	}
	git(misskey, ['fetch', '--no-tags', 'origin']);
	// push できなかったものの分のデータは外す
	const pushed = current.targets.filter((t) => t.status === 'pushed');
	const ops = [...pushed.flatMap(opsForTarget), ...(current.globalOps ?? [])];
	if (ops.length !== (current.ops ?? []).length) {
		resetWorktree(current.wt, current.base.sha);
		current = { ...current, ops, changedFiles: applyOps(current.wt, ops) };
		makeView(current.runId, pushed.map((t) => t.flavor));
	}
	return current;
}

// ---------------------------------------------------------------- commit

function commitMessage(state) {
	const pushed = state.targets.filter((t) => t.status === 'pushed');
	const lines = pushed.map((t) => `- ${t.flavor}（${t.kind === 'C' ? '新しい fork' : t.kind === 'B' ? '本家のタグ' : '作り直し'}、${t.targetVersion}、${t.servers.map((s) => s.host).join('・')}）`);
	const ignores = (state.globalOps ?? []).map((o) => `- 除外: ${o.value.host ?? o.value.repository}（${o.value.reason}）`);
	return `[script] variant-watch: フォーク・バージョンの追加と除外（${state.runId}）\n\n${[...lines, ...ignores].join('\n')}\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`;
}

/** worktree のコミットを origin の 2.0 に push する（早送りだけ。force しない） */
function pushTo20(state, sha) {
	const r = git(state.wt, ['push', '--porcelain', 'origin', `${sha}:refs/heads/2.0`], { timeoutMs: 5 * 60_000 });
	if (!r.ok) return { ok: false, error: r.stderr.trim().split('\n').slice(-2).join(' ') };
	return { ok: true };
}

function fastForwardMain(mainRoot, sha) {
	const head = gitLine(mainRoot, ['symbolic-ref', '-q', 'HEAD']);
	if (head === 'refs/heads/2.0') {
		const r = git(mainRoot, ['merge', '--ff-only', sha]);
		return r.ok ? '早送りした' : `早送りできない（${r.stderr.trim().split('\n')[0]}）。いつものセッションで git merge --ff-only origin/2.0 を実行する`;
	}
	const r = git(mainRoot, ['fetch', '.', `${sha}:refs/heads/2.0`]);
	return r.ok ? '早送りした（チェックアウトしていないブランチ）' : `早送りできない（${r.stderr.trim().split('\n')[0]}）`;
}

/** 変えたファイルをコミットして push する（2.0 が進んでいれば、その上にデータを当て直す） */
async function commitAndPush(state, { ops, files: filesFn, message, label }) {
	const wt = state.wt;
	for (let attempt = 1; attempt <= 3; attempt++) {
		const base = base20();
		if (base.sha == null) return { ok: false, error: base.reason };
		if (gitLine(wt, ['rev-parse', 'HEAD']) !== base.sha || attempt > 1) {
			const keep = filesFn.snapshot?.(base.sha);
			if (keep?.error != null) return { ok: false, error: `${label}: ${keep.error}` };
			resetWorktree(wt, base.sha);
			if (ops != null) applyOps(wt, ops);
			keep?.restore?.();
		} else if (ops != null) {
			applyOps(wt, ops); // 何度当ててもよい（落ちた実行の続きで worktree が戻っていても、データを当て直す）
		}
		const files = filesFn();
		if (files.length === 0) return { ok: true, sha: base.sha, nothing: true };
		if (ops != null) {
			const test = run('npm', ['test'], { cwd: wt, timeoutMs: 15 * 60_000 });
			const lint = run('npm', ['run', 'lint'], { cwd: wt, timeoutMs: 10 * 60_000 });
			if (!test.ok || !lint.ok) return { ok: false, error: `${label}: 2.0 の上に当て直したら ${!test.ok ? 'npm test' : 'lint'} が失敗した` };
		}
		const add = git(wt, ['add', '--', ...files]);
		if (!add.ok) return { ok: false, error: add.stderr.trim() };
		const commit = git(wt, ['commit', '-m', message, '--', ...files]);
		if (!commit.ok) return { ok: false, error: `${label}: commit に失敗 ${commit.stderr.trim()}` };
		const sha = gitLine(wt, ['rev-parse', 'HEAD']);
		// いつものチェックアウトの 2.0 が origin より先に進んでいる（未 push のコミットがある）と、それも一緒に push される。報告に数を残す
		const carried = Number(gitLine(wt, ['rev-list', '--count', `refs/remotes/origin/2.0..${sha}`]) ?? 1) - 1;
		const pushed = pushTo20(state, sha);
		if (pushed.ok) return { ok: true, sha, carried };
		if (attempt === 3) return { ok: false, error: `${label}: 2.0 への push に 3 回失敗 ${pushed.error}` };
	}
	return { ok: false, error: '到達しない' };
}

export async function commit(state, { mainRoot }) {
	const pushed = state.targets.filter((t) => t.status === 'pushed');
	if (pushed.length === 0 && (state.globalOps ?? []).length === 0) {
		const base = base20();
		if (base.sha != null) resetWorktree(state.wt, base.sha);
		return { ...state, commitResult: { nothing: true } };
	}
	const ops = state.ops ?? [];
	const opFiles = [...new Set(ops.map((o) => o.file))];
	const files = () => changedTracked(state.wt).filter((f) => opFiles.includes(f));
	const res = await commitAndPush(state, { ops, files, message: commitMessage(state), label: 'データのコミット' });
	if (!res.ok) throw new Error(res.error);
	const ff = res.nothing ? '変更なし' : fastForwardMain(mainRoot, res.sha);
	log(state, `commit: ${res.nothing ? '変更なし' : res.sha.slice(0, 10)}（いつものチェックアウト: ${ff}）`);
	return { ...state, commitResult: { sha: res.sha, nothing: res.nothing === true, fastForward: ff, carried: res.carried ?? 0 } };
}

/** script/・test/ の変わったファイル（git status。名前に空白や日本語を含むものは扱わない＝データのファイルだけを見る） */
function changedTracked(wt) {
	const r = git(wt, ['status', '--porcelain', '--untracked-files=all', '--', 'script', 'test']);
	return r.stdout.split('\n').filter(Boolean).map((l) => l.slice(3).trim()).filter((f) => !f.startsWith('"'));
}

// ---------------------------------------------------------------- publish

/** ota-publish の出力から版名を読む */
export function parsePublishedVersion(stdout) {
	const m = /^版 (\S+?)（/m.exec(stdout);
	return m?.[1] ?? null;
}

/** 版名が「シェルの更新」（m = 0）か */
export function isShellUpdate(version) {
	const m = /\+ota\.(\d+)\.(\d+)$/.exec(version ?? '');
	return m != null && m[2] === '0';
}

export async function publish(state) {
	const pushed = state.targets.filter((t) => t.status === 'pushed');
	if (pushed.length === 0) return { ...state, published: [] };
	const view = makeView(state.runId, pushed.map((t) => t.flavor));
	const env = { RIRICA_FRONTENDS_DIR: view };
	const published = [...(state.published ?? [])];
	for (const native of state.natives) {
		if (published.some((p) => p.native === native)) continue;
		const dry = run(process.execPath, ['script/ota-publish.mjs', 'publish', '--remote', '--native', native, '--dry-run'], { cwd: state.wt, env, timeoutMs: 40 * 60_000 });
		const planned = parsePublishedVersion(dry.stdout);
		if (!dry.ok || planned == null) throw new Error(`OTA の --dry-run に失敗（${native}）: ${(dry.stderr || dry.stdout).trim().split('\n').slice(-3).join(' ')}`);
		if (isShellUpdate(planned)) {
			// シェルが変わった版名になる＝フォーク・バージョン以外の変更が混ざっている。Plan 0010「確認が必要なもの」
			return { ...state, published, halt: `OTA の版名が ${planned}（シェルの更新）になる。フォーク・バージョン以外の変更が混ざっているので配らない`, publishHeld: planned };
		}
		const logPath = join(logsDir(state.runId), `ota-${native}.log`);
		const r = await runLogged(process.execPath, ['script/ota-publish.mjs', 'publish', '--remote', '--native', native, '--promote', '--sentry'], { cwd: state.wt, env, logPath, timeoutMs: 90 * 60_000 });
		const version = parsePublishedVersion(readFileSync(logPath, 'utf-8'));
		if (r.status !== 0 || version == null) throw new Error(`OTA の配信に失敗（${native}、logs/${state.runId}/ota-${native}.log）`);
		published.push({ native, version });
		log(state, `publish: ${version} を production に`);
	}
	return { ...state, published };
}

// ---------------------------------------------------------------- check

export async function check(state, { mainRoot, storeVersions }) {
	const results = [];
	for (const [platform, native] of Object.entries(storeVersions ?? {})) {
		const expected = (state.published ?? []).find((p) => p.native === native);
		if (expected == null) continue;
		let ok = false;
		let detail = '';
		try {
			const c = await fetchCheck(platform, native);
			const variants = c?.catalog?.variants ?? {};
			const missing = state.targets.filter((t) => t.status === 'pushed' && variants[t.flavor] !== t.builtVersion).map((t) => t.flavor);
			ok = c?.version === expected.version && missing.length === 0;
			detail = ok ? `${c.version}` : `版 ${c?.version}（期待 ${expected.version}）${missing.length > 0 ? `、catalog に無い・古い: ${missing.join('・')}` : ''}`;
		} catch (err) {
			detail = `/check を読めない: ${err?.message ?? err}`;
		}
		results.push({ platform, native, ok, detail });
	}
	// 配り終えたので、本体の frontends/ に入れる
	const swaps = [];
	for (const t of state.targets.filter((x) => x.status === 'pushed')) {
		if (!existsSync(join(stagingDir(state.runId), t.flavor))) continue;
		const r = swapIntoFrontends(state.runId, t.flavor);
		swaps.push({ flavor: t.flavor, ...r });
	}
	// フォーク・バージョンの更新ログ（ota-publish が足した script/variant-changelog.json）をコミット
	let changelog = { nothing: true };
	const changed = changedTracked(state.wt).filter((f) => f === 'script/variant-changelog.json');
	if (changed.length > 0) {
		const snapshotText = readFileSync(join(state.wt, 'script', 'variant-changelog.json'), 'utf-8');
		const files = () => changedTracked(state.wt).filter((f) => f === 'script/variant-changelog.json');
		files.snapshot = (newBase) => {
			// 2.0 が進んでいても、更新ログが別の配信で変わっていなければ、書いた内容をそのまま新しい 2.0 の上に載せる
			const head = gitLine(state.wt, ['rev-parse', 'HEAD']);
			if (!git(state.wt, ['diff', '--quiet', head, newBase, '--', 'script/variant-changelog.json']).ok) {
				return { error: '2.0 の script/variant-changelog.json が別の配信で変わった。手で合わせてコミットする' };
			}
			return { restore: () => writeFileSync(join(state.wt, 'script', 'variant-changelog.json'), snapshotText) };
		};
		const res = await commitAndPush(state, {
			ops: null,
			files,
			message: `[script] ${(state.published ?? []).map((p) => p.version).join(' / ')} のフォーク・バージョンの更新ログを記録する\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`,
			label: '更新ログのコミット',
		});
		changelog = res.ok ? { sha: res.sha, fastForward: res.nothing ? '変更なし' : fastForwardMain(mainRoot, res.sha) } : { error: res.error };
	}
	const resolveRelease = (state.published ?? []).map((p) => p.version).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
	const pendingResolve = resolveRelease == null ? [] : state.targets.filter((t) => t.status === 'pushed').flatMap((t) => t.issues.map((issue) => ({ issue, release: `${SENTRY_RELEASE_PREFIX}${resolveRelease}`, flavor: t.flavor, since: new Date().toISOString() })));
	log(state, `check: ${results.map((r) => `${r.platform} ${r.ok ? 'OK' : 'NG'}`).join('・') || '確かめる版なし'}`);
	return { ...state, checkResults: results, swaps, changelogCommit: changelog, pendingResolve };
}

// ---------------------------------------------------------------- report

const KIND_LABEL = { A: '作り直し', B: '本家のタグ', C: '新しい fork', D: '対象外', E: '記録だけ', F: '配信済み' };

/** 報告の文面（Slack・reports/ に書く）。純関数 */
export function formatReport(state, { resolved = [], resolveFailed = [], extra = [] } = {}) {
	const lines = [];
	const head = state.dryRun ? '[variant-watch 試し]' : '[variant-watch]';
	const pushed = (state.targets ?? []).filter((t) => t.status === 'pushed');
	lines.push(`${head} ${state.runId}（${state.since ?? '?'} 以降の版の不一致 ${state.issues?.length ?? 0} 件）`);
	if (state.halt != null) lines.push(`止まった: ${state.halt}`);
	if ((state.published ?? []).length > 0) lines.push(`OTA: ${state.published.map((p) => p.version).join(' / ')}（production）`);
	for (const t of state.targets ?? []) {
		const status = { pushed: '配った', verified: '確かめ済み（配っていない）', built: 'ビルド済み', 'needs-confirmation': '確認が必要', failed: '失敗', deferred: '次の実行へ', skipped: '見送り', conflict: '衝突の解決待ち', planned: '未着手', building: '途中' }[t.status] ?? t.status;
		lines.push(`- ${status}: ${t.flavor ?? t.servers?.[0]?.host}（${KIND_LABEL[t.kind]}、${t.targetVersion}${t.builtVersion ? ` → ${t.builtVersion}` : ''}、${(t.servers ?? []).map((s) => s.host).join('・')}${t.issues?.length ? `、${t.issues.join(' ')}` : ''}）${t.note ? `: ${t.note}` : ''}${t.previousSkips >= LIMITS.skipEscalateAfter - 1 && t.status !== 'pushed' ? `（${t.previousSkips + 1} 回続けて見送り）` : ''}`);
	}
	const records = (state.classified ?? []).filter((c) => ['D', 'E', 'F'].includes(c.kind));
	if (records.length > 0) lines.push(`記録だけ: ${records.map((c) => `${c.host}（${KIND_LABEL[c.kind]}、${c.version ?? '?'}）`).join('、')}`);
	for (const o of state.globalOps ?? []) lines.push(`除外の一覧に追加: ${o.value.host ?? o.value.repository}（${o.value.reason}）`);
	if (state.commitResult?.sha && !state.commitResult.nothing) {
		lines.push(`2.0: ${state.commitResult.sha.slice(0, 10)}（${state.commitResult.fastForward}）${state.commitResult.carried > 0 ? `。いつものチェックアウトの未 push のコミット ${state.commitResult.carried} 件も一緒に push した` : ''}`);
	}
	for (const r of state.checkResults ?? []) lines.push(`/check ${r.platform} ${r.native}: ${r.ok ? 'OK' : 'NG'} ${r.detail}`);
	if (resolved.length > 0) lines.push(`Sentry を解決: ${resolved.map((r) => `${r.issue}（${r.release}）`).join('、')}`);
	if (resolveFailed.length > 0) lines.push(`Sentry の解決は次回に持ち越し: ${resolveFailed.map((r) => r.issue).join('、')}`);
	lines.push(...extra);
	if (pushed.length === 0 && (state.targets ?? []).length === 0) lines.push('作るものはなかった');
	return lines.join('\n');
}

export { viewDir };
