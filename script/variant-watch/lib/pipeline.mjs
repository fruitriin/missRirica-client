// variant-watch の段の中身（Plan 0010 項目 1〜6）。段の順番と再開は state.mjs、入口は ../run.mjs。
// どの段も state を受け取って新しい state を返す。外に出る操作（fork への push・2.0 への push・OTA・Sentry の解決・Slack）は
// dryRun のときは行わない
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { classifyServer, compareServerVersions, composeRules, planTargets, splitCalendarVersion } from './classify.mjs';
import { applyOpToText, applyOps, opForBaseChange, opForIgnore, opsForNewFork, opsForUpstreamTag, revertOpsFor } from './data-ops.mjs';
import { conflictState, describeBase, ensureForkRemote, fetchForIntegration, findServerTag, forkRemoteFor, handFixCommits, pushFork, readLeases, remotes, replayHandFixes, updateLocalBranch } from './fork-git.mjs';
import { INTEGRATION_BRANCH_PREFIX, SENTRY_RELEASE_PREFIX, logsDir } from './paths.mjs';
import { git, gitLine, run, runLogged, tailOf } from './proc.mjs';
import { routingChanges } from './rules-impact.mjs';
import { safeError, safeText } from './text.mjs';
import { judgeBuildTrust, reviewedCommitsFor, riskyItemsOf, upstreamTagRef } from './trust.mjs';
import { buildReview, checkRegistry, formatReview, rejectionNextStep, rejectionRoute } from './review.mjs';
import { snapshotSource, tarballSnapshot, treeSnapshot } from './snapshot.mjs';
import { fetchCheck, fetchIssueHosts, fetchMismatchIssues, fetchServerInfo, mapLimit } from './sources.mjs';
import { visitorCheck } from './visitor-check.mjs';
import { EXIT_NEEDS_DECISION, publishArgs, readSettings } from './publish-mode.mjs';
import { DECISION_KINDS, parseDecisions } from '../../lib/ota-decision.mjs';
import { base20, cleanMisskey, mainMisskey, makeView, resetWorktree, stagingDir, swapIntoFrontends, viewDir } from './workspace.mjs';
import { sameServerVersion } from '../../../src/shell/variant-select.js';
import { variantBaseVersion } from '../../../src/shell/version-mismatch.js';

export const LIMITS = {
	// 1 回で作る本数の上限。既定は無し（null）で、時間の上限（deadlineMs）だけで区切る。
	// 見送りになる target（確認が必要・失敗）が枠を使い切って、作れるものが次の日に回るのを避け、
	// その日に更新が入ったフォークを 1 回の OTA にまとめて配るため（2026-12-20 オーナー方針）。
	// 実測ではビルドは 1 本 1〜5 分で、Plan 0010 の見積もり（10〜20 分）より短い
	maxBuilds: null,
	deadlineMs: 3 * 60 * 60_000,
	hostsPerIssue: 5,
	firstRunDays: 7,
	skipEscalateAfter: 3,
	// 初めて見てから配れないまま、この時間を超えたものを「自動化が追いついていない」として報告の先頭に出す（2026-12-25 オーナー要望「2 日以上」）。
	// 毎日 13:00 の 3 回目の実行（初めて見てから 2 日後）で上がるよう、実行の始まる時刻のずれを見込んで 2 時間引く
	staleAfterMs: 46 * 60 * 60_000,
};

const readJson = (path) => JSON.parse(readFileSync(path, 'utf-8'));

/**
 * 確かめ・push・OTA で使う frontends の見え方の作り方（Plan 0028 項目 5）。
 * 差分で配るとき（settings.json の publishMode が partial）は、作った variant と既定の variant だけを並べる
 */
function viewOptions(wt) {
	if (readSettings(wt).publishMode !== 'partial') return {};
	return { minimal: true, keep: [readJson(join(wt, 'script', 'bundled-variants.json')).default] };
}
const integrationBranch = (flavor) => `${INTEGRATION_BRANCH_PREFIX}${flavor}`;

function log(state, line) {
	const dir = logsDir(state.runId);
	mkdirSync(dir, { recursive: true });
	const text = `[${new Date().toISOString()}] ${line}`;
	writeFileSync(join(dir, 'run.log'), `${text}\n`, { flag: 'a' });
	console.log(text);
}

/**
 * 作るもの（status が planned）に本数の上限を当てる（純関数）。
 * 作る順は報告の多い順。上限（--max-builds）を指定したときだけ、超えた分を次の実行へ（deferred）回す。
 * 指定が無ければ全部を作り、時間の上限（build の overDeadline）だけで区切る
 */
export function applyBuildCap(targets, { maxBuilds = null, dryRun = false } = {}) {
	const cap = Number.isInteger(maxBuilds) ? maxBuilds : LIMITS.maxBuilds;
	if (cap == null) return targets;
	const buildable = targets.filter((t) => t.status === 'planned').sort((a, b) => b.issues.length - a.issues.length || a.order - b.order);
	const deferred = new Set(buildable.slice(cap).map((t) => t.id));
	const note = dryRun && cap === 0 ? '試しの実行（--dry-run）なので作らない' : `1 回の実行で作るのは ${cap} 本まで（--max-builds）。次の実行で作る`;
	return targets.map((t) => (deferred.has(t.id) ? { ...t, status: 'deferred', note } : t));
}

function overDeadline(state) {
	// 衝突・確認の段で Claude を待った時間（waitedMs）は数えない
	return Date.now() - Date.parse(state.startedAt) - (state.waitedMs ?? 0) > LIMITS.deadlineMs;
}

function patchTarget(state, id, patch) {
	return { ...state, targets: state.targets.map((t) => (t.id === id ? { ...t, ...patch } : t)) };
}

// ---------------------------------------------------------------- collect

/** 1 つのサーバーについて Sentry の issue の題名に出た版のうち、一番新しいもの（無ければ null） */
export function latestReported(versions) {
	return (versions ?? []).filter((v) => typeof v === 'string' && v !== '').sort((a, b) => compareServerVersions(b, a))[0] ?? null;
}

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
	// 前の実行で終わらなかったもの（見送り・確認待ち・失敗・次の実行へ）も、新しいイベントが無くても候補に戻す（コードレビュー M2）
	for (const u of Object.values(history.unfinished ?? {})) {
		for (const host of (u.hosts ?? []).slice(0, LIMITS.hostsPerIssue)) {
			const entry = hostIssues.get(host) ?? { host, issues: [], reported: [] };
			for (const issue of u.issues ?? []) if (!entry.issues.includes(issue)) entry.issues.push(issue);
			if (entry.reported.length === 0) entry.reported.push(u.version ?? null);
			hostIssues.set(host, entry);
		}
	}
	const servers = await mapLimit([...hostIssues.values()], 6, async (h) => ({ ...(await fetchServerInfo(h.host)), issues: h.issues, reportedVersion: latestReported(h.reported) }));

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
	const unfinished = history.unfinished ?? {};
	let order = 0;
	const targets = plan.targets.map((t) => {
		const id = `${t.kind}:${t.flavor ?? t.servers[0]?.host}`;
		const out = {
			id,
			kind: t.kind,
			flavor: t.flavor,
			targetVersion: t.targetVersion,
			servers: t.servers.map((s) => ({ host: s.host, version: s.version, repositoryUrl: s.repositoryUrl ?? null, ...(s.versionSource != null ? { versionSource: s.versionSource } : {}) })),
			issues: t.issues,
			source: t.source,
			versionRule: t.versionRule,
			repositoryRule: t.repositoryRule,
			matchedBy: t.matchedBy ?? null,
			reason: t.servers[0]?.reason ?? '',
			status: 'planned',
			previousSkips: unfinished[id]?.count ?? 0,
			firstSeenAt: unfinished[id]?.firstSeenAt ?? state.startedAt ?? null,
			order: order++,
		};
		if (t.needsConfirmation != null) return { ...out, status: 'needs-confirmation', note: t.needsConfirmation };
		if (t.kind === 'A' || t.kind === 'B') {
			const entry = flavors.find((f) => f.flavor === t.flavor);
			// Calckey 系（Cluckey）は ririca/* の統合では作れない。別の道具で手で作り直す（Plan 0018）
			if (entry?.kind === 'calckey') return { ...out, base: entry.base, status: 'needs-confirmation', note: `Calckey 系の variant（kind: calckey）。node script/build-calckey-flavor.mjs ${t.flavor} --integrate で手で作り直す（script/flavors.json の注記）` };
			const base = entry?.base ?? (t.kind === 'B' ? t.tag : null);
			if (base == null) return { ...out, status: 'needs-confirmation', note: 'script/flavors.json に base が無い' };
			const info = describeBase(base, remoteNames);
			if (info.kind === 'snapshot') {
				// 控え（origin/base-<flavor>）の variant は、flavors.json の snapshot の取得元（tarball・fork のツリー）から build で作り直す
				const snap = snapshotSource(entry, { flavor: t.flavor, base, servers: out.servers });
				return snap.ok ? { ...out, base, snapshot: snap.source } : { ...out, base, status: 'needs-confirmation', note: snap.note };
			}
			if (info.kind === 'tag' && t.kind === 'A') return retargetTagBase(out, { misskey: join(wt, 'misskey'), entry, base });
			return { ...out, base };
		}
		return out; // C（新しい fork）。base は build で remote を用意してから決める
	});
	const finalTargets = applyBuildCap(targets, { maxBuilds: state.maxBuilds, dryRun: state.dryRun });

	log(state, `collect: issue ${fetched.issues.length} 件・サーバー ${servers.length} 件 → 作る ${finalTargets.filter((t) => t.status === 'planned').length} 本`);
	return {
		...state,
		since: sinceIso,
		issues: fetched.issues.map((i) => ({ shortId: i.shortId, serverVersion: i.serverVersion, count: i.count, lastSeen: i.lastSeen })),
		classified: classified.map((c) => ({ host: c.host, version: c.version, kind: c.kind, flavor: c.flavor ?? null, reason: c.reason, issues: c.issues, repositoryUrl: c.repositoryUrl ?? null, ...(c.versionSource != null ? { versionSource: c.versionSource } : {}) })),
		catalog,
		targets: finalTargets,
		globalOps: plan.newIgnores.map((e) => opForIgnore(e)),
	};
}

/**
 * base が fork のタグに固定された variant（azkey・mogestudio）の作り直しで、サーバーの版に当たるタグを探して base を替える（collect の一部）。
 * 見つかれば base をそのタグにし、retarget（build がタグを取ってくる remote と、flavors.json の base の書き換え）を持たせる。
 * 見つからない・タグの付け替えに気づいた・remote が分からないときは確認が必要にする。
 * 新しいタグでも build の確認の段（前回の base・確かめ済みの commit からの、依存・ビルドの入口の差分）はそのまま通る
 */
export function retargetTagBase(out, { misskey, entry, base }) {
	const found = forkRemoteFor(remotes(misskey), { flavor: out.flavor, repositoryUrl: out.servers[0]?.repositoryUrl ?? null });
	if (found == null) return { ...out, base, status: 'needs-confirmation', note: `base がタグ（${base}）に固定されているが、タグを取る fork の remote が分からない（${out.flavor} という名前の remote も、代表のサーバーの repositoryUrl と同じ URL の remote も無い）` };
	const r = findServerTag(misskey, { remote: found.remote, currentTag: base, serverVersion: out.targetVersion, versionSpec: entry?.versionFromCommitCount ?? null });
	if (!r.ok) return { ...out, base, status: r.transient ? 'failed' : 'needs-confirmation', note: r.error };
	return { ...out, base: r.tag, retarget: { from: base, to: r.tag, remote: found.remote, commit: r.commit, by: r.by } };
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

/**
 * fork のソースの「依存・ビルドの入口」の変更を確かめる（コードレビュー C1）。
 * 新しい fork（C）は本家に対して 1 つでも変えていれば確認が必要。既知の variant（A）は前回のビルドの base（origin/base-<flavor>）から増えたら確認が必要。
 * 控えから作る variant（snapshot）は、本家との共通の祖先ではなく控えの親（1 コミットの親）と比べる
 * @returns {{ ok: boolean, note?: string, items: object[], mergeBase?: string, baselines: Array<{ label: string, sha: string }>, reviewable?: boolean }}
 */
function buildTrust(misskey, state, target, sha, { upstreamRef = null } = {}) {
	const calendar = (v) => splitCalendarVersion(variantBaseVersion(v ?? '') ?? '')?.base ?? null;
	const nextRef = upstreamRef ?? ensureUpstreamTag(misskey, calendar(target.targetVersion));
	const next = riskyItemsOf(misskey, sha, nextRef);
	if (!next.ok) return { ok: false, note: `依存・ビルドの入口の変更を確かめられない（${next.error}）`, items: [], baselines: [] };
	const reviewed = reviewedItemsFor(misskey, state, target, nextRef);
	const reviewedItems = reviewed.map((r) => r.items);
	const reviewedBaselines = reviewed.map((r) => ({ label: '確かめ済みの commit', sha: r.commit }));
	const withInfo = (j, baselines) => ({ ...j, mergeBase: next.mergeBase, baselines, reviewable: !j.ok && j.items.length > 0 });
	if (target.kind === 'C') return withInfo(judgeBuildTrust({ isNewFork: true, nextItems: next.items, prevItems: [], reviewedItems }), reviewedBaselines);
	const prevSha = gitLine(misskey, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/base-${target.flavor}^{commit}`]);
	if (prevSha == null) {
		const j = judgeBuildTrust({ isNewFork: true, nextItems: next.items, prevItems: [], reviewedItems });
		return withInfo(j.ok ? j : { ...j, note: `前回のビルドの base（origin/base-${target.flavor}）が無いので比べられない。${j.note}` }, reviewedBaselines);
	}
	if (prevSha === sha) return { ok: true, items: next.items, mergeBase: next.mergeBase, baselines: [] };
	const prevRef = target.snapshot != null ? firstParent(misskey, prevSha) : ensureUpstreamTag(misskey, calendar(state.catalog?.[target.flavor]));
	const prev = riskyItemsOf(misskey, prevSha, prevRef ?? nextRef);
	if (!prev.ok) return { ok: false, note: `前回のビルドの base と比べられない（${prev.error}）`, items: [], baselines: [] };
	return withInfo(judgeBuildTrust({ isNewFork: false, nextItems: next.items, prevItems: prev.items, reviewedItems }), [{ label: '前回の base', sha: prevSha }, ...reviewedBaselines]);
}

/** 1 コミットの控え（base-ltn・base-type4ny）の親。親が 1 つでなければ null */
function firstParent(dir, sha) {
	const line = gitLine(dir, ['rev-list', '--parents', '-n', '1', sha]);
	const parts = (line ?? '').split(' ').filter(Boolean);
	return parts.length === 2 ? parts[1] : null;
}

/**
 * 人が中身を確かめた commit（script/variant-watch/reviewed-bases.json と、この実行の review で通したもの）ごとの、依存・ビルドの入口の項目。
 * 手元に無い commit（fork が履歴を書き換えたなど）は使わない（確かめ済みとして扱わず、確認が必要のままにする）
 * @returns {Array<{ commit: string, items: object[] }>}
 */
function reviewedItemsFor(misskey, state, target, upstreamRef) {
	const path = join(state.wt, 'script', 'variant-watch', 'reviewed-bases.json');
	let entries = [];
	if (existsSync(path)) {
		try {
			entries = readJson(path).entries ?? [];
		} catch {
			log(state, `build: ${path} を読めない。確かめ済みの記録を使わない`);
		}
	}
	entries = [...entries, ...(state.reviewOps ?? []).map((o) => o.value)];
	const lists = [];
	for (const commit of reviewedCommitsFor(entries, target.flavor)) {
		if (gitLine(misskey, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]) == null) {
			log(state, `build: ${target.flavor} の確かめ済みの commit ${commit.slice(0, 10)} が手元に無い。使わない`);
			continue;
		}
		// 控えの commit は、その親（本家の版）と比べた項目にする（今回の親と比べると、本家の差分まで fork の変更に見える）
		const ref = target.snapshot != null ? (firstParent(misskey, commit) ?? upstreamRef) : upstreamRef;
		const r = riskyItemsOf(misskey, commit, ref);
		if (r.ok) lists.push({ commit, items: r.items });
	}
	return lists;
}

/**
 * review（確認の段）の要点を書き出す。lib/review.mjs が抜き出し、Claude が logs/<runId>/review-<flavor>.md を読んで判断する
 * @returns {Promise<{ file: string, commit: string, blockers: object[], warnings: number, summary: string }>}
 */
async function writeReview(misskey, state, target, { sha, trust, source }) {
	const review = await checkRegistry(buildReview(misskey, { sha, mergeBase: trust.mergeBase, items: trust.items, baselines: trust.baselines }));
	const file = join(logsDir(state.runId), `review-${target.flavor}.md`);
	mkdirSync(logsDir(state.runId), { recursive: true });
	writeFileSync(file, formatReview(review, { flavor: target.flavor, runId: state.runId, targetVersion: target.targetVersion, baselines: trust.baselines, source }));
	writeFileSync(join(logsDir(state.runId), `review-${target.flavor}.diff`), review.fullDiff ?? '');
	const added = review.lockfiles.reduce((n, l) => n + l.added.length, 0);
	return {
		file,
		commit: sha,
		blockers: review.blockers.slice(0, 20),
		warnings: review.warnings.length,
		items: trust.items.map((i) => i.path),
		summary: `入口の変更 ${trust.items.length} 件（lockfile で足された依存 ${added} 件）・止める項目 ${review.blockers.length} 件・確かめる項目 ${review.warnings.length} 件`,
	};
}

/** 本家のタグを手元に用意して ref を返す（無ければ null。riskyItemsOf は upstream/develop との共通の祖先で比べる） */
function ensureUpstreamTag(dir, tag) {
	if (tag == null || !/^\d{4}\.\d{1,2}\.\d+$/.test(tag)) return null;
	const have = upstreamTagRef(dir, tag);
	if (have != null) return have;
	git(dir, ['fetch', '--no-tags', 'upstream', `refs/tags/${tag}:refs/tags/${tag}`], { timeoutMs: 5 * 60_000 });
	return upstreamTagRef(dir, tag);
}

/** 統合 → 手直しの積み直し → ビルド（staging へ）。衝突は halt で止める */
export async function build(state) {
	let current = state;
	const wt = current.wt;
	const misskey = join(wt, 'misskey');
	// 成果物を本体の frontends/ に書かないための前提（worktree の 2.0 が RIRICA_FRONTENDS_DIR を扱える版か）
	// fork のソースを --dangerously-allow-all-builds で入れ直さないための前提（build-checked-out-flavor.fish が RIRICA_STRICT_INSTALL を扱う版か）
	for (const [rel, word, why] of [
		['script/lib/archive-flavor-output.mjs', 'RIRICA_FRONTENDS_DIR', '作った variant が本体の frontends/ に入ってしまう'],
		['script/build-shell.mjs', 'RIRICA_FRONTENDS_DIR', '作った variant が本体の frontends/ に入ってしまう'],
		['script/lib/build-checked-out-flavor.fish', 'RIRICA_STRICT_INSTALL', 'fork の依存を確かめずに入れてしまう'],
		// flavors.json の versionFromCommitCount（hanami の -hanami.<コミット数>）を統合で当てる版か
		['script/ririca-統合.sh', 'flavor-version.mjs', '版をコミット数で付け直す flavor（hanami）の版がサーバーと揃わない'],
	]) {
		if (!readFileSync(join(wt, rel), 'utf-8').includes(word)) {
			throw new Error(`worktree の ${rel} が ${word} を扱わない（2.0 が古い）。${why}ので作らない`);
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
		let tagRemote = null;
		if (target.kind === 'C') {
			// repositoryUrl の /tree/<ref> がタグのこともある（narikiri。MISSRIRICA-9C）。タグなら base はタグの名前になる
			const r = ensureForkRemote(misskey, { name: flavor, url: target.source.url, branch: target.source.branch, serverVersion: target.targetVersion });
			if (!r.ok) {
				// ls-remote の通信の失敗は「失敗」（次の実行でやり直す）。ref が見つからない・形が想定外は「確認が必要」
				current = patchTarget(current, target.id, { status: r.transient ? 'failed' : 'needs-confirmation', note: r.error });
				continue;
			}
			base = r.base;
			tagRemote = r.tag != null ? r.remote : null;
			current = patchTarget(current, target.id, { base, remoteAdded: r.added ? r.remote : null, baseTag: r.tag != null ? { tag: r.tag, remote: r.remote, url: target.source.url } : null });
		}
		// base がタグの作り直しで、collect がサーバーの版のタグを選んだもの（retargetTagBase）は、そのタグを fork から取ってくる
		if (target.retarget != null) tagRemote = target.retarget.remote;
		const info = { ...describeBase(base, new Set(remotes(misskey).keys())), ...(tagRemote != null ? { remote: tagRemote } : {}) };
		if (info.kind === 'upstream-tag') pushBase = false;
		const fetched = fetchForIntegration(misskey, info);
		if (!fetched.ok) {
			// fork のタグは上書きせずに取るので、同じ名前のタグが手元で別の commit を指していると断られる（タグの付け替え）
			const clobbered = info.kind === 'tag' && /clobber|\[rejected\]|would clobber/i.test(fetched.error);
			current = patchTarget(current, target.id, clobbered
				? { status: 'needs-confirmation', note: `fork のタグ ${base} が手元のタグと別の commit を指す（タグの付け替え）。どちらが正しいか確かめてから作る: ${safeError(fetched.error, 300)}` }
				: { status: 'failed', note: fetched.error });
			continue;
		}
		if (target.retarget != null && fetched.sha !== target.retarget.commit) {
			current = patchTarget(current, target.id, { status: 'needs-confirmation', note: `fork のタグ ${base} が、collect で読んだ commit（${target.retarget.commit.slice(0, 10)}）と違う commit（${fetched.sha.slice(0, 10)}）を指す（実行のあいだにタグが付け替えられた）` });
			continue;
		}
		if (target.kind === 'C' && !licenseIsAgpl(misskey, fetched.sha)) {
			current = patchTarget(current, target.id, { status: 'needs-confirmation', note: `ライセンスが AGPL と確かめられない（${base} の LICENSE）` });
			continue;
		}
		// 控え（origin/base-<flavor>）から作る variant は、取得元（tarball・fork のツリー）から新しい控えを作る
		let baseSha = fetched.sha;
		let baseRef = info.ref;
		let trustUpstream = null;
		let sourceNote = null;
		if (target.snapshot != null) {
			const snap = await ensureSnapshot(misskey, current, target, fetched.sha);
			if (!snap.ok) {
				current = patchTarget(current, target.id, { status: snap.unsafe ? 'needs-confirmation' : 'failed', note: `控え（base-${flavor}）を作り直せない: ${safeError(snap.error, 400)}` });
				continue;
			}
			current = patchTarget(current, target.id, { snapshotBase: snap });
			log(current, `build: ${flavor} の控え ${snap.sha.slice(0, 10)}（${snap.reused ? '前の控えと同じ' : '新しく作った'}。${snap.source}）`);
			baseSha = snap.sha;
			baseRef = snap.sha;
			trustUpstream = snap.parentSha;
			sourceNote = snap.source;
		}
		// fork のソースが依存・ビルドの入口を変えていないか（ビルドの信頼境界。コードレビュー C1）。
		// 増えた変更は確認の段（review）に回し、Claude が要点（logs/<runId>/review-<flavor>.md）を読んで判断する
		const forkSource = info.kind !== 'upstream-tag';
		if (forkSource) {
			const trust = buildTrust(misskey, current, target, baseSha, { upstreamRef: trustUpstream });
			const rejected = (current.rejectedReviews ?? []).find((r) => r.flavor === flavor && r.commit === baseSha);
			if (!trust.ok && trust.reviewable && rejected != null) {
				current = patchTarget(current, target.id, { status: 'needs-confirmation', note: `前に確認の段で止めた commit（${rejected.date}、${safeText(rejected.reason, 200)}）。reviewed-bases.json に記録するまで作らない。${rejectionNextStep(rejectionRoute(rejected))}` });
				continue;
			}
			if (!trust.ok && trust.reviewable) {
				const review = await writeReview(misskey, current, target, { sha: baseSha, trust, source: sourceNote ?? `${base}（${baseSha.slice(0, 10)}）` });
				log(current, `build: ${flavor} は確認の段へ（${review.summary}。${review.file}）`);
				current = patchTarget(current, target.id, { status: 'needs-review', review, note: `${trust.note}。要点: ${review.file}（${review.summary}）` });
				continue;
			}
			if (!trust.ok) {
				current = patchTarget(current, target.id, { status: 'needs-confirmation', note: trust.note });
				continue;
			}
			current = patchTarget(current, target.id, { buildEntryNew: trust.items.length });
		}
		// push の lease（作り始めた今の origin の位置。fetchForIntegration が origin を取ってきた直後に読む）
		const leases = readLeases(misskey, flavor);

		// 統合（入力を待たない。衝突なら終了コード 3）
		const logPath = join(logsDir(current.runId), `${flavor}.log`);
		const integ = await runLogged('fish', ['script/ririca-統合.sh', '--base', baseRef, '--flavor', flavor], {
			cwd: wt,
			logPath,
			env: { RIRICA_TARGET_BRANCH: integrationBranch(flavor), RIRICA_SKIP_FETCH: '1', RIRICA_NONINTERACTIVE: '1' },
			timeoutMs: 30 * 60_000,
		});
		if (integ.status === 3) {
			const { files } = conflictState(misskey);
			log(current, `build: ${flavor} の統合で衝突（${files.join(', ')}）`);
			return { ...patchTarget(current, target.id, { status: 'conflict', conflict: { step: 'integrate', files, log: logPath } }), phase: 'awaiting-conflict', haltedAt: new Date().toISOString(), halt: `${flavor} の統合で衝突` };
		}
		if (integ.status !== 0) {
			current = patchTarget(current, target.id, { status: 'failed', note: `統合に失敗（終了コード ${integ.status}）`, logTail: tailOf(logPath, 15) });
			continue;
		}

		// 手直しコミットの積み直し（旧 ririca-main-<flavor> の「Version updated to:」より後）
		const found = target.kind === 'A' ? handFixCommits(misskey, flavor) : { ok: true, fixes: [] };
		if (!found.ok) {
			current = patchTarget(current, target.id, { status: 'needs-confirmation', note: found.error });
			continue;
		}
		const fixes = found.fixes;
		const replay = replayHandFixes(misskey, fixes);
		if (!replay.ok && replay.conflict) {
			log(current, `build: ${flavor} の手直し ${replay.commit.sha.slice(0, 10)} の積み直しで衝突`);
			return { ...patchTarget(current, target.id, { status: 'conflict', conflict: { step: 'handfix', commit: replay.commit, files: replay.files, log: logPath } }), phase: 'awaiting-conflict', haltedAt: new Date().toISOString(), halt: `${flavor} の手直しの積み直しで衝突` };
		}
		if (!replay.ok) {
			current = patchTarget(current, target.id, { status: 'failed', note: replay.error });
			continue;
		}

		// ビルド（成果物は staging へ。本体の frontends/ には入れない）
		const staging = stagingDir(current.runId);
		mkdirSync(staging, { recursive: true });
		// fork のソースは lockfile どおりにしか入れない（--dangerously-allow-all-builds で再試行しない。終了コード 4）
		const built = await runLogged('fish', ['script/lib/build-checked-out-flavor.fish', flavor], {
			cwd: wt,
			logPath,
			env: { RIRICA_FRONTENDS_DIR: staging, ...(forkSource ? { RIRICA_STRICT_INSTALL: '1' } : {}) },
			timeoutMs: 60 * 60_000,
		});
		const metaPath = join(staging, flavor, 'meta.json');
		if (built.status === 4) {
			current = patchTarget(current, target.id, { status: 'needs-confirmation', note: 'frozen-lockfile の install に失敗した（fork の lockfile が package.json と合わない）。依存を確かめてから手で作る', logTail: tailOf(logPath, 10) });
			continue;
		}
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
			baseSha,
			leases,
			integrationSha: gitLine(misskey, ['rev-parse', integrationBranch(flavor)]),
			handFixes: fixes.map((f) => f.subject),
			hadOldBranch: found.hadBranch === true,
			buildMinutes: Math.round(built.ms / 60_000),
		});
		log(current, `build: ${flavor} → ${builtVersion}（${Math.round(built.ms / 60_000)} 分）`);
	}
	cleanMisskey(wt);
	const waiting = current.targets.filter((t) => t.status === 'needs-review');
	if (waiting.length > 0) {
		// 確認の段: Claude が review の要点を読み、run.mjs review <flavor> --approve|--reject で判断してから run.mjs continue で続ける
		return { ...current, phase: 'awaiting-review', haltedAt: new Date().toISOString(), halt: `確認の段（review）で ${waiting.map((t) => t.flavor).join('・')} の判断を待っている` };
	}
	return current;
}

/**
 * 控えを作る（tarball・fork のツリー）。review で通したあとの続きでは、前に作った控えをそのまま使う（同じ commit を review したので）
 * @returns {Promise<{ ok: boolean, sha?: string, parentSha?: string, source?: string, reused?: boolean, unsafe?: boolean, error?: string }>}
 */
async function ensureSnapshot(misskey, state, target, existingSha) {
	const prev = target.snapshotBase;
	if (prev?.sha != null && gitLine(misskey, ['rev-parse', '--verify', '--quiet', `${prev.sha}^{commit}`]) === prev.sha) return { ...prev, ok: true };
	const date = state.startedAt ?? new Date().toISOString();
	if (target.snapshot.from === 'tree') {
		return treeSnapshot({ misskey, remote: target.snapshot.remote, branch: target.snapshot.branch, flavor: target.flavor, existingSha, date });
	}
	const server = (target.servers ?? []).find((s) => s.host === target.snapshot.host);
	if (server?.version == null) return { ok: false, error: `${target.snapshot.host} の版が分からない` };
	return tarballSnapshot({ misskey, workDir: join(logsDir(state.runId), `snapshot-${target.flavor}`), host: target.snapshot.host, version: server.version, flavor: target.flavor, existingSha, date });
}

// ---------------------------------------------------------------- verify

/** target が足すデータ（規則・flavors・確かめの例） */
export function opsForTarget(t) {
	if (t.kind === 'B') return opsForUpstreamTag(t.flavor);
	// base がタグの作り直しで、サーバーの版のタグに替えたもの: flavors.json の base も替える
	if (t.kind === 'A' && t.retarget != null && t.retarget.from !== t.retarget.to) return [opForBaseChange({ flavor: t.flavor, from: t.retarget.from, to: t.retarget.to })];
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
		baseNote: t.baseTag != null ? tagBaseNote(t) : null,
	});
}

/** base が fork のタグの新しい fork の、script/flavors.json の notes（azkey・mogestudio の書き方に合わせる） */
function tagBaseNote(t) {
	const repo = String(t.baseTag.url ?? '').replace(/^https?:\/\/github\.com\//, '');
	const hosts = (t.servers ?? []).map((s) => s.host).filter(Boolean).join('・');
	return `${repo}${hosts !== '' ? `（${hosts}）` : ''}。ベースは fork のタグ（misskey/ にリモート ${t.baseTag.remote} = ${t.baseTag.url}.git が要る。`
		+ 'タグは git -C misskey fetch --no-tags <リモート> refs/tags/<タグ>:refs/tags/<タグ> で取る）。サーバーが新しいタグに上がったら、variant-watch がサーバーの版に当たるタグに base を替えて作り直す';
}

/**
 * 作ったものの版がサーバーと揃っているか（純関数）。
 * 「接尾辞が違っても元の本家の版が同じなら良し」とするのは、版の文字列で見分けられない fork（calendarOnly）だけ。
 * 版の規則で選ぶ fork（hanami の -hanami.<コミット数> など）は接尾辞まで揃わなければ確認が必要にする
 * （2026-12-19、hanami 29942 のサーバーに 29936 の版を作ったのを見逃した）
 * @param {string} builtVersion meta.json の版（-ririca.N つき）
 * @param {string} serverVersion サーバーの /api/meta の版
 * @param {{ calendarOnly?: boolean }} [opts]
 */
export function builtMatchesServer(builtVersion, serverVersion, { calendarOnly = false } = {}) {
	const own = variantBaseVersion(builtVersion);
	if (sameServerVersion(serverVersion, own)) return { ok: true };
	const a = splitCalendarVersion(serverVersion);
	const b = splitCalendarVersion(own);
	if (calendarOnly && a != null && b != null && a.base === b.base) return { ok: true, note: `接尾辞が違う（サーバー ${serverVersion}・作った版 ${own}）が、元の本家の版は同じ` };
	return { ok: false, note: `作った版（${own}）がサーバー（${serverVersion}）と違う。サーバーが使っているブランチ・タグを確かめる` };
}

/** 版の文字列ではなくリポジトリで見分ける target か（作り直しても版の接尾辞はサーバーと揃わない） */
export function matchesByCalendarOnly(t) {
	if (t.matchedBy === 'repository') return true;
	return t.kind === 'C' && t.versionRule == null && t.repositoryRule != null;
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
		const m = builtMatchesServer(t.builtVersion, t.targetVersion, { calendarOnly: matchesByCalendarOnly(t) });
		// 手直しコミットが版を固定の値に書き換えていることがある（hanami の「版を hanami の名乗りに合わせる」は統合したコミットの数を埋め込む）
		const hint = !m.ok && (t.handFixes ?? []).length > 0 ? `。手直しコミット（${t.handFixes.map((s) => safeText(s, 40)).join('／')}）が版を固定の値に書き換えていないかも確かめる` : '';
		current = patchTarget(current, t.id, m.ok ? { versionNote: m.note ?? null } : { status: 'needs-confirmation', note: `${m.note}${hint}` });
	}
	// 2. 規則・variant を足すもの（C・B）の影響。足す前と後で、ほかのサーバーの振り分け（近い版への落ち方を含む）が変わらないか
	//    （コードレビュー M6。本家のタグ B も、近い版の候補が増えるので比べる）
	const rulesPath = join(wt, 'script', 'variant-rules.json');
	const flavorsPath = join(wt, 'script', 'flavors.json');
	const before = readJson(rulesPath);
	const names = readJson(flavorsPath).flavors.map((f) => f.flavor);
	// 既定（取れないときの代わり）は script/bundled-variants.json の default で固定する。無ければ build-shell が本家の最新を既定にするので、
	// 本家のタグを足すと既定が変わる。既定は自動では変えない
	const bundledDefault = readJson(join(wt, 'script', 'bundled-variants.json')).default ?? null;
	for (const t of current.targets.filter((x) => x.status === 'built' && x.kind === 'B' && bundledDefault == null)) {
		current = patchTarget(current, t.id, { status: 'needs-confirmation', note: 'script/bundled-variants.json に default が無いので、本家のタグを足すと既定の variant が変わる。既定を決めてから足す' });
	}
	const withRules = current.targets.filter((t) => t.status === 'built' && (t.kind === 'C' || t.kind === 'B'));
	if (withRules.length > 0) {
		const servers = [...(current.classified ?? []).filter((c) => c.version != null), ...(await labelServers(before))];
		for (const t of withRules) {
			let text = readFileSync(rulesPath, 'utf-8');
			for (const op of opsForTarget(t).filter((o) => o.file === 'script/variant-rules.json')) text = applyOpToText(text, op).text;
			const after = JSON.parse(text);
			const intended = Object.fromEntries(t.servers.map((s) => [s.host, t.flavor]));
			const changes = t.kind === 'B'
				? routingChanges({ before, after, names, namesAfter: [...names, t.flavor], servers, intended })
				: routingChanges({ before, after, names: [...names, t.flavor], servers, intended });
			if (changes.length > 0) {
				current = patchTarget(current, t.id, { status: 'needs-confirmation', note: `${t.kind === 'B' ? '本家のタグを足すと' : '足す規則で'}、ほかのサーバーの振り分けが変わる: ${changes.slice(0, 8).map((c) => `${safeText(c.host, 60)} ${c.before}→${c.after}`).join('、')}${changes.length > 8 ? ` ほか ${changes.length - 8} 件` : ''}` });
			}
		}
	}
	// 3. データを当てる（作れたものの分と、除外の一覧）
	const okTargets = current.targets.filter((t) => t.status === 'built');
	const ops = [...okTargets.flatMap(opsForTarget), ...(current.globalOps ?? []), ...keptReviewOps(current)];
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
	const view = makeView(current.runId, readyNow.map((t) => t.flavor), viewOptions(wt));
	const defaultVariant = readJson(join(wt, 'script', 'bundled-variants.json')).default;
	const variantsArg = [...new Set([defaultVariant, ...readyNow.map((t) => t.flavor)])].join(',');
	const shellLog = join(logsDir(current.runId), 'build-shell.log');
	const shell = await runLogged(process.execPath, ['script/build-shell.mjs', '--variants', variantsArg], { cwd: wt, logPath: shellLog, env: { RIRICA_FRONTENDS_DIR: view }, timeoutMs: 20 * 60_000 });
	if (shell.status !== 0) {
		current = { ...current, targets: current.targets.map((t) => (t.status === 'built' ? { ...t, status: 'failed', note: `build:shell が失敗（logs/${current.runId}/build-shell.log）` } : t)) };
		return current;
	}
	// /api/meta が取れたサーバーを先に確かめる（Sentry の版で拾ったサーバーはここから届かないことがある）
	const checks = readyNow.flatMap((t) => [...t.servers].sort((a, b) => (a.versionSource === 'sentry') - (b.versionSource === 'sentry')).slice(0, 2).map((s) => ({ flavor: t.flavor, host: s.host })));
	const results = await visitorCheck(wt, checks);
	for (const t of readyNow) {
		const mine = results.filter((r) => r.flavor === t.flavor);
		const ok = mine.length > 0 && mine.some((r) => r.ok);
		// /api/meta が取れなかったサーバー（Sentry の版で作ったもの）は、ここから届かないだけのことがある。visitor の確かめは緩めず、そのことを添える
		const unreachable = (t.servers ?? []).some((s) => s.versionSource === 'sentry') ? '（/api/meta も取れなかったサーバー。ここから届かないだけなら、届く場所で開いて確かめる）' : '';
		current = patchTarget(current, t.id, ok ? { status: 'verified', visitor: mine } : { status: 'needs-confirmation', visitor: mine, note: `visitor で開けない: ${mine.map((r) => `${r.host} ${r.detail}`).join('／')}${unreachable}` });
	}
	// visitor で落ちたものの分のデータは外す
	const finalOk = current.targets.filter((t) => t.status === 'verified');
	if (finalOk.length !== okTargets.length) {
		const ops2 = [...finalOk.flatMap(opsForTarget), ...(current.globalOps ?? []), ...keptReviewOps(current)];
		resetWorktree(wt, current.base.sha);
		current = { ...current, ops: ops2, changedFiles: applyOps(wt, ops2) };
		makeView(current.runId, finalOk.map((t) => t.flavor), viewOptions(wt));
	}
	log(current, `verify: 配れるもの ${finalOk.map((t) => t.flavor).join('・') || 'なし'}`);
	return current;
}

/**
 * 確認の段で通した記録（reviewed-bases.json に足す op）のうち、2.0 にコミットするもの（純関数）。
 * ビルドまで進んだものだけを記録する（ビルドの失敗・visitor の NG で配れなかったものは、次の実行でまた review する。
 * 控えから作る variant の commit は fork へ push するまで手元にしか無いので、なおさら記録しない）
 */
export function keptReviewOps(state) {
	return (state.reviewOps ?? []).filter((o) => {
		const t = (state.targets ?? []).find((x) => x.flavor === o.value?.flavor);
		return t != null && ['built', 'verified', 'pushed'].includes(t.status);
	});
}

// ---------------------------------------------------------------- push

export async function push(state) {
	let current = state;
	const misskey = join(current.wt, 'misskey');
	git(misskey, ['fetch', '--no-tags', 'origin'], { timeoutMs: 10 * 60_000 });
	for (const t of current.targets.filter((x) => x.status === 'verified')) {
		// 前の実行が push したあと記録する前に落ちた: origin がもう新しい統合を指していれば push 済みとして扱う
		const now = readLeases(misskey, t.flavor);
		if (now.main === t.integrationSha && (!t.pushBase || now.base === t.baseSha)) {
			current = patchTarget(current, t.id, { status: 'pushed', localBranch: '前の実行で push 済み' });
			continue;
		}
		const r = pushFork(misskey, { flavor: t.flavor, branch: integrationBranch(t.flavor), baseSha: t.baseSha, pushBase: t.pushBase, leases: t.leases });
		if (!r.ok) {
			current = patchTarget(current, t.id, { status: r.pushProtection || r.leaseFailed ? 'needs-confirmation' : 'failed', note: `fork への push: ${safeError(r.error)}` });
			continue;
		}
		const local = updateLocalBranch(mainMisskey(), t.flavor, t.integrationSha, t.leases?.main ?? '');
		current = patchTarget(current, t.id, { status: 'pushed', localBranch: local.ok ? 'updated' : `更新せず（${local.error}）` });
		log(current, `push: ririca-main-${t.flavor} を fork へ`);
	}
	git(misskey, ['fetch', '--no-tags', 'origin']);
	// push できなかったものの分のデータは外す
	const pushed = current.targets.filter((t) => t.status === 'pushed');
	const ops = [...pushed.flatMap(opsForTarget), ...(current.globalOps ?? []), ...keptReviewOps(current)];
	if (ops.length !== (current.ops ?? []).length) {
		resetWorktree(current.wt, current.base.sha);
		current = { ...current, ops, changedFiles: applyOps(current.wt, ops) };
		makeView(current.runId, pushed.map((t) => t.flavor), viewOptions(current.wt));
	}
	return current;
}

// ---------------------------------------------------------------- commit

/** base のタグを替える作り直しなら「、base のタグ X → Y」（報告・コミットの 1 行に足す） */
export function baseChangeText(t) {
	const r = t.retarget;
	if (r == null || r.from === r.to) return '';
	return `、base のタグ ${safeText(r.from, 80)} → ${safeText(r.to, 80)}${r.by === 'version' ? '（package.json の version で選んだ）' : ''}`;
}

function commitMessage(state) {
	const pushed = state.targets.filter((t) => t.status === 'pushed');
	// サーバー由来の文字列（版・host・理由）は整えてから載せる（コードレビュー L3）
	const lines = pushed.map((t) => `- ${t.flavor}（${t.kind === 'C' ? '新しい fork' : t.kind === 'B' ? '本家のタグ' : '作り直し'}、${safeText(t.targetVersion, 80)}、${t.servers.map((s) => safeText(s.host, 80)).join('・')}${baseChangeText(t)}）`);
	const ignores = (state.globalOps ?? []).map((o) => `- 除外: ${safeText(o.value.host ?? o.value.repository, 120)}（${safeText(o.value.reason, 120)}）`);
	const reviewed = keptReviewOps(state).map((o) => `- 確認の段で通した: ${o.value.flavor} ${String(o.value.commit).slice(0, 10)}`);
	return `[script] variant-watch: フォーク・バージョンの追加と除外（${state.runId}）\n\n${[...lines, ...ignores, ...reviewed].join('\n')}\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`;
}

/** worktree のコミットを origin の 2.0 に push する（早送りだけ。force しない） */
function pushTo20(state, sha) {
	const r = git(state.wt, ['push', '--porcelain', 'origin', `${sha}:refs/heads/2.0`], { timeoutMs: 5 * 60_000 });
	if (!r.ok) return { ok: false, error: safeError(r.stderr.trim().split('\n').slice(-2).join(' ')) };
	return { ok: true };
}

/**
 * いつものチェックアウトの 2.0 を、push したコミット（origin/2.0 の上）へ早送りする（コードレビュー H1）。
 * いつものチェックアウトが 2.0 で、手元の 2.0 が早送りできる（origin より後ろ）、作業ツリーが綺麗、のときだけ動かす。
 * 手元の 2.0 が origin より先・分かれている、2.0 以外をチェックアウトしている、作業ツリーに変更があるときは動かさない
 */
export function fastForwardMain(mainRoot, sha) {
	const local = gitLine(mainRoot, ['rev-parse', '--verify', '--quiet', 'refs/heads/2.0']);
	if (local === sha) return 'もう揃っている';
	if (local != null && !git(mainRoot, ['merge-base', '--is-ancestor', local, sha]).ok) {
		return '手元の 2.0 が origin/2.0 より先に進んでいる（または分かれている）ので揃えない。手元の 2.0 を origin/2.0 に揃えたら取り込める';
	}
	const head = gitLine(mainRoot, ['symbolic-ref', '-q', 'HEAD']);
	if (head === 'refs/heads/2.0') {
		const dirty = git(mainRoot, ['status', '--porcelain', '--untracked-files=no', '--ignore-submodules=all']);
		if (!dirty.ok || dirty.stdout.trim() !== '') return 'いつものチェックアウトに変更があるので揃えない。変更を片付けてから git merge --ff-only origin/2.0 で取り込める';
		const r = git(mainRoot, ['merge', '--ff-only', sha]);
		return r.ok ? '早送りした' : `早送りできない（${safeError(r.stderr.trim().split('\n')[0])}）。git merge --ff-only origin/2.0 で取り込める`;
	}
	const where = head == null ? 'detached HEAD' : head.replace('refs/heads/', '');
	return `いつものチェックアウトが 2.0 ではない（${where}）ので揃えない。2.0 に戻ったら git merge --ff-only origin/2.0 で取り込める`;
}

/** 変えたファイルをコミットして push する（土台は常に origin/2.0。進んでいれば、その上にデータを当て直す） */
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
		if (files.length === 0) return { ok: true, sha: base.sha, nothing: true, local: base.local };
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
		const pushed = pushTo20(state, sha);
		if (pushed.ok) return { ok: true, sha, local: base.local };
		if (attempt === 3) return { ok: false, error: `${label}: 2.0 への push に 3 回失敗 ${pushed.error}` };
	}
	return { ok: false, error: '到達しない' };
}

export async function commit(state, { mainRoot, save = () => {} }) {
	const pushed = state.targets.filter((t) => t.status === 'pushed');
	if (pushed.length === 0 && (state.globalOps ?? []).length === 0 && keptReviewOps(state).length === 0) {
		const base = base20();
		if (base.sha != null) resetWorktree(state.wt, base.sha);
		return { ...state, commitResult: { nothing: true } };
	}
	// コミットを始めた印（push したあと記録する前に落ちると、続きの実行では「変更なし」になる。そのときも早送りを試す。コードレビュー L2）
	const started = state.commitStarted === true;
	save({ ...state, commitStarted: true });
	const ops = state.ops ?? [];
	const opFiles = [...new Set(ops.map((o) => o.file))];
	const files = () => changedTracked(state.wt).filter((f) => opFiles.includes(f));
	const res = await commitAndPush(state, { ops, files, message: commitMessage(state), label: 'データのコミット' });
	if (!res.ok) throw new Error(res.error);
	const ff = res.nothing && !started ? '変更なし' : fastForwardMain(mainRoot, res.sha);
	log(state, `commit: ${res.nothing ? `変更なし${started ? '（前の実行で push 済みとみなす）' : ''}` : res.sha.slice(0, 10)}（いつものチェックアウト: ${ff}）`);
	const baseMismatches = baseChangeMismatches(state.wt, pushed);
	for (const m of baseMismatches) log(state, `commit: ${m}`);
	return { ...state, commitStarted: true, commitResult: { sha: res.sha, nothing: res.nothing === true, resumed: res.nothing === true && started, fastForward: ff, local: res.local, ...(baseMismatches.length > 0 ? { baseMismatches } : {}) } };
}

/**
 * base のタグを替えた作り直しのうち、コミットした flavors.json の base が新しいタグになっていないもの（2.0 で別の手が base を替えていた。
 * update の op はいまの値が元のタグのときだけ書き換えるので、黙って抜ける。2027-01-01 コードレビュー L1）
 */
function baseChangeMismatches(wt, pushed) {
	const changed = pushed.filter((t) => t.kind === 'A' && t.retarget != null && t.retarget.from !== t.retarget.to);
	if (changed.length === 0) return [];
	let flavors;
	try {
		flavors = readJson(join(wt, 'script', 'flavors.json')).flavors;
	} catch {
		return [`script/flavors.json を読めないので、base のタグ（${changed.map((t) => t.flavor).join('・')}）の書き換えを確かめられない`];
	}
	return changed.flatMap((t) => {
		const now = flavors.find((f) => f.flavor === t.flavor)?.base;
		return now === t.retarget.to ? [] : [`${t.flavor} の script/flavors.json の base は ${safeText(now ?? 'なし', 80)} のまま（作ったのは ${safeText(t.retarget.to, 80)}。2.0 で別の手が base を替えていた。どちらにするか確かめる）`];
	});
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

/** native の版に当たるプラットフォーム（/check を引くため）。storeVersions は { ios: '2.0.6', android: '2.0.6' } */
function platformOf(storeVersions, native) {
	return Object.entries(storeVersions ?? {}).find(([, v]) => v === native)?.[0] ?? 'ios';
}

/** /check の production がもう期待の版・catalog になっているか */
async function productionHas(state, native, version) {
	try {
		const c = await fetchCheck(platformOf(state.storeVersions, native), native);
		const variants = c?.catalog?.variants ?? {};
		const missing = state.targets.filter((t) => t.status === 'pushed' && variants[t.flavor] !== t.builtVersion).map((t) => t.flavor);
		return { ok: c?.version === version && missing.length === 0, version: c?.version ?? null, missing };
	} catch (err) {
		return { ok: false, version: null, missing: [], error: safeError(err?.message ?? err) };
	}
}

/**
 * ota-publish が配信の判断（終了コード 3）で止まったときの次の手（純関数）。decisions は ota-publish の印（script/lib/ota-decision.mjs）。
 * 報告と最後のメッセージにそのまま載せる。コマンドはいつものチェックアウト（missRirica-client）のルートで実行する形で書く。
 * Slack で意味を持つ `<>` は書かない（報告は整えずに載せるため）
 * @param {{ kind: string, names: string[] }[]} decisions
 * @param {{ runId: string, native: string, flavors?: string[] }} ctx flavors はこの実行で作って配ろうとした variant
 * @returns {string[]}
 */
export function publishDecisionNextSteps(decisions, { runId, native, flavors = [] }) {
	const list = (names) => names.join('・');
	const lock = 'node script/variant-watch/run.mjs lock acquire --owner vw-decision';
	const resume = 'node script/variant-watch/run.mjs run（publish からやり直す）';
	// 配信待ちのあいだは、毎日の run が publish で止まり続ける（新しい版の不一致も拾わない）。片付けるまでオーナーに伝え続ける
	const stuck = '片付くまで、毎日の run は publish で止まり続ける';
	// 見送りで抜けられる種類（SKIPPABLE_DECISIONS）の案内。variant の名前は印の形で確かめ済み
	const skip = (names, why) => `${why}、その variant を見送って残りを配れる: node script/variant-watch/run.mjs skip ${names.length > 0 ? names.join(',') : '見送る-variant'} --reason "見送る理由（10 文字以上）"`
		+ '（全部なら --all。配るものが残らなければ配らずに実行を終える。次の run が版の不一致からもう一度作り直す）';
	const steps = [];
	for (const { kind, names = [] } of decisions) {
		switch (kind) {
			case 'local-debug-ids':
				steps.push(`${list(names)} は、この実行で作った variant の一部の JS に Debug ID が入っていない（マップはある）。鍵を取って入れ直す: ${lock}`
					+ ` → ${names.map((n) => `node script/inject-debug-ids.mjs frontends.bak/vw-${runId}/staging/${n}`).join(' → ')}`
					+ ` → node script/variant-watch/run.mjs lock release → ${resume}。入れ直しても同じ所で止まるなら、原因（JS の無いマップなど）を inject-debug-ids の出力で見て直せなければ skip で残りを配る`);
				steps.push(skip(names, '入れ直せない・すぐ直せないなら'));
				break;
			case 'local-maps-missing':
				steps.push(`${list(names)} はソースマップの取り出しに失敗している（_sourcemaps_ が無いので、Debug ID の入れ直しでは直らない）。`
					+ `${names.map((n) => `logs/${runId}/${n}.log`).join('・')} の「ソースマップの取り出しに失敗しました」「tsx が無い」を見て原因を直し、`
					+ `variant を作り直す（variant-watch スキルの「配信の判断で止まったとき」）。作り直したら ${resume}。すぐ直せなければ skip で残りを配る（${stuck}）`);
				steps.push(skip(names, 'すぐ直せないなら'));
				break;
			case 'inherited-debug-ids':
				steps.push(`引き継ぐ ${list(names)} が、前の production の版に Debug ID なしで載っている。鍵を取って（${lock}）`
					+ `${names.map((n) => `node script/inject-debug-ids.mjs frontends/${n} --frontends-in-place`).join(' → ')} で入れ（_sourcemaps_ が無ければ作り直す）、`
					+ `Debug ID の入った全量の配信（node script/ota-publish.mjs publish --remote --native ${native} --promote --sentry。マップも上げる）を先に行う（--dry-run でシェル指紋不変〔m のみ上昇〕かつ既存 production の variant が減らない・戻らないことを確認できれば進めてよい。そうでなければオーナーに確かめる）。そのあと lock release → ${resume}`);
				break;
			case 'base-incompatible':
				steps.push('前の production の版から引き継げない（鍵・セッションの鍵・組み方の版の違い、起動情報が無い、取り下げ済みなど）。全量の配信が要る。'
					+ `--dry-run でシェル指紋不変（m のみ上昇）かつ既存 production の variant が減らない・戻らないことを確認できれば全量で配り（live-update スキルの「差分の配信」）、そうでなければオーナーに確かめる。そのあと ${resume}（${stuck}）`);
				break;
			case 'base-choice':
				steps.push('基準の版を決められない（最新の production より新しい beta がある、など）。どの版を土台にするかをオーナーに確かめる'
					+ `（beta を promote するか取り下げると、次の run が最新の production を土台にする）。片付いたら ${resume}`);
				break;
			case 'downgrade':
				steps.push(`作った ${list(names)} の版が、前の production の版より古い（別の配信が新しい版を出した可能性。前の版は上の理由の「基準の版の … より古い」にある）。`
					+ `別の配信が新しい版を出しただけなら skip で見送って残りを配る（次の run が版の一致を見て外す）。わざと戻すならオーナーの了承を得て --allow-downgrade で手で配る（${stuck}）`);
				steps.push(skip(names, '戻さない（新しい版を配った側に合わせる）なら'));
				break;
			case 'production-regression':
				steps.push(`基準の版を土台にすると、最新の production の variant が戻る・消える。どの版を土台にするかをオーナーに確かめる（${stuck}）`);
				break;
			case 'partial-plan':
				steps.push('差分の配信を組めない（上の理由を読む）。この実行で作った variant を並べた場所で確かめる: '
					+ `RIRICA_FRONTENDS_DIR=frontends.bak/vw-${runId}/view node script/ota-publish.mjs publish --remote --native ${native} --reuse-previous --only ${flavors.length > 0 ? [...flavors].sort().join(',') : '作った-variant'} --promote --dry-run --require-debug-ids。`
					+ `直してから ${resume}。原因が特定の variant にあってすぐ直せなければ skip で残りを配る（${stuck}）`);
				steps.push(skip(names, '原因が特定の variant にあって、すぐ直せないなら'));
				break;
			case 'missing-variants':
				steps.push(`最新の production の版にある ${list(names)} が frontends/ に無い（全量で配ると本番から消える）。`
					+ 'frontends/ にそろえるか、script/variant-watch/settings.json の publishMode を partial（差分の配信）にする（publish の段は worktree の origin/2.0 の設定を読むので、2.0 にコミットして push する）。'
					+ `外してよいかはオーナーに確かめる（${stuck}）`);
				break;
			default:
				steps.push(`止める理由の種類が分からない（ota-publish が印を出していない）。上の理由と logs/${runId}/ のログを読んで判断する（${stuck}）`);
		}
	}
	return steps;
}

/**
 * ota-publish が配信の判断（終了コード 3）で止まったときの state（純関数）。配らずに配信待ち（held）にし、次の実行が publish からやり直す。
 * 理由（ota-publish が印のあとに書いた文）と次の手を publishDecision に入れ、報告（formatReport）に出す
 * @param {object} current
 * planned からはこの native の予定の版名を外す（登録していないと分かっているので。残すと次の run が worktree を origin/2.0 に合わせ直さない）
 * @param {{ native: string, mode: string, output: string, published: object[], planned: Record<string, string>, flavors?: string[] }} input
 */
export function publishDecisionState(current, { native, mode, output, published, planned, flavors = [] }) {
	const { decisions, reason } = parseDecisions(output);
	const count = (current.heldCount ?? 0) + 1;
	const kinds = decisions.map((d) => DECISION_KINDS[d.kind] ?? '種類が分からない').join('・');
	const restPlanned = Object.fromEntries(Object.entries(planned ?? {}).filter(([n]) => n !== native));
	return {
		...current,
		published,
		publishPlanned: restPlanned,
		halt: `OTA を組めない（${native}、配り方 ${mode}）: ${safeError(reason, 240)}（配信待ち ${count} 回目。次の手は報告の「配信の判断で止まった」）`,
		held: { resumeFrom: 'publish', reason: `OTA を組むのに人の判断が要る（${native}: ${kinds}）` },
		heldCount: count,
		publishDecision: { native, mode, decisions, reason: safeError(reason, 800), next: publishDecisionNextSteps(decisions, { runId: current.runId, native, flavors }) },
	};
}

/**
 * OTA を native ごとに production へ。配れた native はその場で state に書く（落ちても二度配らない。コードレビュー H2）。
 * 版名がシェルの更新（m = 0）になるときは配らず、配信待ち（held）として残す（次の実行が publish からやり直す。コードレビュー M4）
 */
export async function publish(state, { save = () => {}, mainRoot = null } = {}) {
	// 前の実行の配信の判断（publishDecision）は、やり直すたびに消す（通ったあとや別の理由で止まったときに古い案内を出さない）
	let current = { ...state, publishDecision: null };
	// 配信の段で見送った variant（skip）の規則・flavors.json を、配る前に 2.0 から外す（外さないと、残りの OTA と次の配信に規則だけが載る）
	current = await revertSkippedData(current, { mainRoot, save });
	const pushed = current.targets.filter((t) => t.status === 'pushed');
	if (pushed.length === 0) return { ...current, published: [] };
	const wt = current.wt;
	// 配信待ちのやり直し: worktree を今の origin/2.0（この実行のコミットを含むこと）に合わせる。まだ 1 つも配っていないときだけ
	if ((current.published ?? []).length === 0 && Object.keys(current.publishPlanned ?? {}).length === 0) {
		const base = base20();
		const mine = current.commitResult?.sha;
		if (base.sha == null) throw new Error(`OTA の前に 2.0 を確かめられない: ${base.reason}`);
		if (mine != null && !git(wt, ['merge-base', '--is-ancestor', mine, base.sha]).ok) throw new Error(`この実行のコミット ${mine.slice(0, 10)} が origin/2.0 に無い（2.0 が書き換えられた）。配らない`);
		if (gitLine(wt, ['rev-parse', 'HEAD']) !== base.sha) resetWorktree(wt, base.sha);
	}
	// 配り方（全量か差分か。script/variant-watch/settings.json の publishMode。Plan 0028 項目 5）
	const mode = readSettings(wt).publishMode;
	const flavors = pushed.map((t) => t.flavor);
	const view = makeView(current.runId, flavors, viewOptions(wt));
	const env = { RIRICA_FRONTENDS_DIR: view };
	if (mode === 'partial') log(current, `publish: 差分で配る（${flavors.join('・')} だけを手元から。ほかは前の production の版から引き継ぐ）`);
	const published = [...(current.published ?? [])];
	const planned = { ...(current.publishPlanned ?? {}) };
	for (const native of current.natives) {
		if (published.some((p) => p.native === native)) continue;
		// 前の実行が配ったあと記録する前に落ちた: production がもう予定の版なら配り済みとして扱う
		if (planned[native] != null) {
			const has = await productionHas(current, native, planned[native]);
			if (has.ok) {
				published.push({ native, version: planned[native], recovered: true });
				current = { ...current, published: [...published] };
				save(current);
				log(current, `publish: ${planned[native]} は前の実行で production に出ていた`);
				continue;
			}
		}
		const dry = run(process.execPath, publishArgs({ mode, native, flavors, dryRun: true }), { cwd: wt, env, timeoutMs: 40 * 60_000 });
		const version = parsePublishedVersion(dry.stdout);
		if (dry.status === EXIT_NEEDS_DECISION) {
			// 差分の配信の基準の版が決まらない・全量の配信を求められた・Debug ID の欠け・手元に無い variant が本番から消えるなど（Plan 0028）。
			// ota-publish が出した理由の種類の印（[decision:<種類>]）から次の手を決め、配らずに配信待ちにする。次の実行が publish からやり直す
			return publishDecisionState(current, { native, mode, output: dry.stderr || dry.stdout, published, planned, flavors });
		}
		if (!dry.ok || version == null) throw new Error(`OTA の --dry-run に失敗（${native}）: ${safeError((dry.stderr || dry.stdout).trim().split('\n').slice(-3).join(' '))}`);
		if (isShellUpdate(version)) {
			// シェルが変わった版名になる＝フォーク・バージョン以外の変更が混ざっている。Plan 0010「確認が必要なもの」
			const count = (current.heldCount ?? 0) + 1;
			return {
				...current,
				published,
				publishPlanned: planned,
				halt: `OTA の版名が ${version}（シェルの更新）になる。フォーク・バージョン以外の変更が 2.0 に混ざっているので配らない（配信待ち ${count} 回目。シェルの更新を出したあとの実行で配る）`,
				held: { resumeFrom: 'publish', reason: `OTA の版名がシェルの更新（${version}）になる` },
				heldCount: count,
			};
		}
		planned[native] = version;
		current = { ...current, publishPlanned: { ...planned } };
		save(current);
		const logPath = join(logsDir(current.runId), `ota-${native}.log`);
		// ログは追記で書かれ、配信待ちのやり直しでは同じ runId のログに前の試行が残る。今回の呼び出しの分だけを読む
		const logOffset = existsSync(logPath) ? statSync(logPath).size : 0;
		const r = await runLogged(process.execPath, publishArgs({ mode, native, flavors, dryRun: false }), { cwd: wt, env, logPath, timeoutMs: 90 * 60_000 });
		const logText = readFileSync(logPath).subarray(logOffset).toString('utf-8');
		// --dry-run を通ったあとで判断が要ると分かった（--sentry の確かめなど）。まだ登録していないので配信待ちにする
		if (r.status === EXIT_NEEDS_DECISION) return publishDecisionState(current, { native, mode, output: logText, published, planned, flavors });
		const got = parsePublishedVersion(logText);
		if (r.status !== 0 || got == null) throw new Error(`OTA の配信に失敗（${native}、logs/${current.runId}/ota-${native}.log）`);
		published.push({ native, version: got });
		current = { ...current, published: [...published] };
		save(current); // 配れたらすぐ書く
		log(current, `publish: ${got} を production に`);
	}
	return { ...current, published, held: null, publishDecision: null };
}

// ---------------------------------------------------------------- 配信の段の見送り（skip）

/**
 * 見送りで抜けられる配信の判断の種類。作った variant のどれかが原因で、それを配らなければ残りは配れるもの。
 * 基準の版・引き継ぐ variant・手元の frontends/ が原因のもの（base-incompatible・base-choice・inherited-debug-ids・production-regression・missing-variants）は、
 * 作った variant を外しても同じ所で止まるので見送れない（オーナー判断の全量の配信や beta の片付けで直す）
 */
export const SKIPPABLE_DECISIONS = Object.freeze(['downgrade', 'local-debug-ids', 'local-maps-missing', 'partial-plan']);

/**
 * 配信待ち（配信の判断で止まった）の実行から、variant を見送って続ける state を作る（純関数。run.mjs skip が使う）。
 * 見送った variant は status を skipped にして配信の対象から外し、publishSkip に理由を残す。fork に push した統合ブランチはそのまま。
 * 手元の frontends/ は check の段まで入れ替えないので、戻すものは無い（作った成果物は frontends.bak/vw-<runId>/staging に残り、実行の後始末で消える）。
 * 2.0 に足したデータ（新しい fork・本家のタグの規則・flavors.json）は、publish の段が配る前に外す（publishSkip.revert が pending）
 * @param {object} state 配信待ちの state（phase: held）
 * @param {{ flavors?: string[], all?: boolean, reason: string, at?: string }} input
 * @returns {{ ok: false, error: string } | { ok: true, state: object, skipped: string[], remaining: string[], warnings: string[], historyEntries: object[] }}
 */
export function planPublishSkip(state, { flavors = [], all = false, reason, at = new Date().toISOString() }) {
	if (state?.phase !== 'held') return { ok: false, error: '配信待ちの実行は無い（status で確かめる）' };
	if (state.dryRun === true) return { ok: false, error: '試しの実行は見送りで続けない' };
	if (state.resumeFrom !== 'publish' || state.publishDecision == null) {
		return { ok: false, error: `見送れるのは、配信の判断（ota-publish の終了コード 3）で止まった配信待ちだけ（今の配信待ち: ${state.heldReason ?? '理由不明'}）。シェルの更新・/check の NG は見送りでは片付かない` };
	}
	if ((state.published ?? []).length > 0) {
		return { ok: false, error: `ほかのストアの版にはもう配っている（${state.published.map((p) => p.version).join('・')}）。見送ると版ごとに variant が分かれるので見送らない。オーナーに伝える` };
	}
	const text = String(reason ?? '').trim();
	if (text.length < 10) return { ok: false, error: '--reason に、なぜ見送るか（直せない理由・待てない理由）を書く（10 文字以上）' };
	const decisions = state.publishDecision.decisions ?? [];
	const blocked = decisions.filter((d) => !SKIPPABLE_DECISIONS.includes(d.kind));
	if (blocked.length > 0) {
		const kinds = blocked.map((d) => `${d.kind}（${DECISION_KINDS[d.kind] ?? '種類が分からない'}）`).join('・');
		return { ok: false, error: `止めた理由 ${kinds} は、作った variant を見送っても片付かない（基準の版・引き継ぐ variant・手元の frontends/ の問題）。報告の「次の手」のとおり、オーナーに確かめて片付ける` };
	}
	const pushed = (state.targets ?? []).filter((t) => t.status === 'pushed').map((t) => t.flavor);
	if (all && flavors.filter(Boolean).length > 0) return { ok: false, error: '--all と variant の指定は一緒に使わない（どちらか 1 つ）' };
	const wanted = all ? pushed : [...new Set(flavors.filter(Boolean))];
	if (wanted.length === 0) return { ok: false, error: `見送る variant を指定する（配る予定のもの: ${pushed.join('・') || 'なし'}。全部なら --all）` };
	const unknown = wanted.filter((f) => !pushed.includes(f));
	if (unknown.length > 0) return { ok: false, error: `${unknown.join('・')} は配る予定の variant ではない（配る予定のもの: ${pushed.join('・') || 'なし'}）` };
	const remaining = pushed.filter((f) => !wanted.includes(f));
	const kindsText = decisions.map((d) => DECISION_KINDS[d.kind] ?? d.kind).join('・');
	const named = [...new Set(decisions.flatMap((d) => d.names ?? []))];
	const left = named.filter((n) => remaining.includes(n));
	const warnings = left.length > 0 ? [`止めた理由に挙がった ${left.join('・')} を見送っていない。残りを配ると、同じ理由でまた配信待ちになる`] : [];
	const targets = state.targets.map((t) => {
		if (t.status !== 'pushed' || !wanted.includes(t.flavor)) return t;
		const revert = revertOpsFor(state.ops, [t.flavor]).length > 0 ? 'pending' : 'none';
		return { ...t, status: 'skipped', note: `配信の段で見送った: ${text}（止めた理由: ${kindsText}）`, publishSkip: { reason: text, at, decisions: decisions.map((d) => d.kind), revert } };
	});
	const record = { at, flavors: wanted, remaining, reason: text, decisions, decisionReason: state.publishDecision.reason ?? null, native: state.publishDecision.native ?? null };
	const historyEntries = targets.filter((t) => t.publishSkip?.at === at && wanted.includes(t.flavor)).map((t) => ({
		runId: state.runId, flavor: t.flavor, kind: t.kind, version: t.targetVersion ?? null, builtVersion: t.builtVersion ?? null, reason: text, decisions: decisions.map((d) => d.kind), at,
	}));
	const next = {
		...state,
		phase: 'running',
		halt: null,
		held: null,
		resumeFrom: null,
		heldReason: null,
		publishDecision: null,
		resumedFrom: 'publish',
		haltedAt: null,
		targets,
		publishSkips: [...(state.publishSkips ?? []), record],
	};
	return { ok: true, state: next, skipped: wanted, remaining, warnings, historyEntries };
}

/** いまの production の catalog（ストアの版ごと）に入っている variant の名前。読めなければ投げる */
async function productionVariants(state) {
	const names = new Set();
	for (const native of state.natives ?? []) {
		const c = await fetchCheck(platformOf(state.storeVersions, native), native);
		const variants = c?.catalog?.variants;
		if (variants == null || typeof variants !== 'object') throw new Error(`/check（${native}）の catalog を読めない`);
		for (const name of Object.keys(variants)) names.add(name);
	}
	return names;
}

/**
 * 見送った variant の分としてこの実行が 2.0 に足したデータ（判定の規則・flavors.json・規則の確かめの例）を外すコミットを、origin/2.0 に push する。
 * 外したあとで npm test・lint を通す（commitAndPush）。外すものが無い（作り直しの variant・もう外してある・手で直してある）ならコミットしない。
 * いまの production の catalog にもうある variant（見送っているあいだに別の配信が出した。downgrade で止まったときなど）は、production の定義なので外さない。
 * catalog を読めなければ外さずに投げる（次の run が publish からやり直す）。
 * 何度呼んでもよい（push したあと記録する前に落ちても、次は「変更なし」になり、始めた印〔skipRevertStarted〕を見て push 済みとして記録する）
 * @param {object} state
 * @param {{ mainRoot?: string | null, save?: (s: object) => void, deps?: { commitAndPush?: Function, productionVariants?: Function, fastForwardMain?: Function } }} [opts]
 */
export async function revertSkippedData(state, { mainRoot = null, save = () => {}, deps = {} } = {}) {
	const pending = (state.targets ?? []).filter((t) => t.publishSkip?.revert === 'pending');
	if (pending.length === 0) return state;
	const commitFn = deps.commitAndPush ?? commitAndPush;
	const ffFn = deps.fastForwardMain ?? fastForwardMain;
	const mark = (current, names, value) => ({ ...current, targets: current.targets.map((t) => (names.includes(t.flavor) && t.publishSkip?.revert === 'pending' ? { ...t, publishSkip: { ...t.publishSkip, revert: value } } : t)) });
	let current = state;
	const inProduction = await (deps.productionVariants ?? productionVariants)(state);
	const kept = pending.map((t) => t.flavor).filter((f) => inProduction.has(f));
	if (kept.length > 0) {
		current = mark(current, kept, 'kept');
		current = { ...current, skipReverts: [...(current.skipReverts ?? []), { flavors: kept, sha: null, kept: true, note: 'いまの production にあるので、2.0 の規則・flavors.json は外さない' }] };
		log(current, `publish: 見送った ${kept.join('・')} は production にあるので、2.0 のデータを外さない`);
	}
	const flavors = pending.map((t) => t.flavor).filter((f) => !kept.includes(f));
	const ops = revertOpsFor(state.ops, flavors);
	if (flavors.length === 0 || ops.length === 0) {
		current = mark(current, flavors, 'none');
		save(current);
		return current;
	}
	const started = current.skipRevertStarted === true;
	save({ ...current, skipRevertStarted: true });
	const opFiles = [...new Set(ops.map((o) => o.file))];
	const files = () => changedTracked(state.wt).filter((f) => opFiles.includes(f));
	const targets = pending.filter((t) => flavors.includes(t.flavor));
	const message = `[script] variant-watch: 配信を見送った ${flavors.join('・')} の規則・flavors.json を外す（${state.runId}）\n\n`
		+ `${targets.map((t) => `- ${t.flavor}（${t.kind === 'C' ? '新しい fork' : t.kind === 'B' ? '本家のタグ' : '作り直し'}、${safeText(t.targetVersion, 80)}）: ${safeText(t.publishSkip.reason, 200)}`).join('\n')}\n\n`
		+ 'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>';
	const res = await commitFn(current, { ops, files, message, label: '見送った variant のデータを外すコミット' });
	if (!res.ok) throw new Error(res.error);
	// 変更なし: 前の試みが push してから記録する前に落ちた（started）か、2.0 にもう外す行が無い（手で外した・手で直した）
	const resumed = res.nothing === true && started;
	const ff = mainRoot == null || (res.nothing && !started) ? '変更なし' : ffFn(mainRoot, res.sha);
	const removed = new Set(ops.map((o) => JSON.stringify({ ...o, remove: undefined })));
	current = mark(current, flavors, res.nothing ? (resumed ? 'resumed' : 'none') : res.sha);
	current = {
		...current,
		skipRevertStarted: false,
		ops: (current.ops ?? []).filter((o) => !removed.has(JSON.stringify({ ...o, remove: undefined }))),
		skipReverts: [...(current.skipReverts ?? []), {
			flavors,
			sha: res.nothing ? null : res.sha,
			nothing: res.nothing === true,
			resumed,
			fastForward: ff,
			files: opFiles,
			...(res.nothing && !started ? { note: '2.0 に外す行が無かった（手で外した・手で直した）。2.0 の規則・flavors.json を確かめる' } : {}),
		}],
	};
	save(current);
	log(current, `publish: 見送った ${flavors.join('・')} のデータを 2.0 から外した（${res.nothing ? (resumed ? '前の試みで push 済み' : '変更なし') : res.sha.slice(0, 10)}、いつものチェックアウト: ${ff}）`);
	return current;
}

/**
 * 配信の段で見送った target を、次の実行へ持ち越す（純関数）。続きの実行（skip で publish から続けた実行）は collect を通らないので、
 * nextUnfinished で数え直さない。見送ったものだけをここで足す。同じ実行の中で二度数えない（last が同じ runId なら回数を足さない）
 * @param {Record<string, object>} prev history.unfinished
 * @param {object[]} targets
 * @param {string} runId
 * @param {string} [now]
 */
export function withPublishSkips(prev, targets, runId, now = new Date().toISOString()) {
	const out = { ...(prev ?? {}) };
	for (const t of targets ?? []) {
		if (t.status !== 'skipped' || t.publishSkip == null) continue;
		const before = out[t.id];
		const sameRun = before?.last === runId;
		out[t.id] = {
			kind: t.kind,
			flavor: t.flavor ?? null,
			version: t.targetVersion ?? null,
			hosts: (t.servers ?? []).map((s) => s.host).slice(0, LIMITS.hostsPerIssue),
			issues: t.issues ?? [],
			status: t.status,
			note: t.note ?? null,
			count: sameRun ? (before.count ?? 1) : (before?.count ?? t.previousSkips ?? 0) + 1,
			firstSeenAt: before?.firstSeenAt ?? t.firstSeenAt ?? now,
			last: runId,
		};
	}
	return out;
}

// ---------------------------------------------------------------- check

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * /check で新しい版が返るかを確かめる。NG・確かめる版が無いときは止める（frontends/ の入れ替えも、issue の解決の予約もしない。
 * 次の実行が check からやり直す。コードレビュー M3）。KV は最大 60 秒遅れるので、NG なら 30 秒おきに 3 回まで読み直す
 */
export async function check(state, { mainRoot, storeVersions, waitMs = 30_000 }) {
	// 配った版が無い（作ったものが全部落ちた・除外の一覧だけのコミット）なら、確かめるものも配信を待つものも無い
	if ((state.published ?? []).length === 0 && !(state.targets ?? []).some((t) => t.status === 'pushed')) {
		log(state, 'check: 配った版が無いので確かめない（配信は不要）');
		return { ...state, checkResults: [], pendingResolve: [], held: null };
	}
	let results = [];
	for (let attempt = 1; attempt <= 3; attempt++) {
		results = [];
		for (const [platform, native] of Object.entries(storeVersions ?? {})) {
			const expected = (state.published ?? []).find((p) => p.native === native);
			if (expected == null) continue;
			const has = await productionHas({ ...state, storeVersions: { [platform]: native } }, native, expected.version);
			const detail = has.ok ? `${has.version}` : has.error != null ? `/check を読めない: ${has.error}` : `版 ${has.version}（期待 ${expected.version}）${has.missing.length > 0 ? `、catalog に無い・古い: ${has.missing.join('・')}` : ''}`;
			results.push({ platform, native, ok: has.ok, detail });
		}
		if (results.length > 0 && results.every((r) => r.ok)) break;
		if (attempt < 3 && results.length > 0) await sleep(waitMs);
	}
	if (results.length === 0 || results.some((r) => !r.ok)) {
		const why = results.length === 0 ? '確かめる版が無い（配った版と、ストアの版の対応が見つからない）' : results.filter((r) => !r.ok).map((r) => `${r.platform} ${r.native}: ${r.detail}`).join('／');
		log(state, `check: NG（${why}）`);
		const count = (state.heldCount ?? 0) + 1;
		return { ...state, checkResults: results, halt: `/check で新しい版を確かめられない: ${why}（配信待ち ${count} 回目。frontends/ の入れ替えと Sentry の解決はしていない）`, held: { resumeFrom: 'check', reason: '/check が NG' }, heldCount: count };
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
			message: `[script] ${(state.published ?? []).map((p) => safeText(p.version, 60)).join(' / ')} のフォーク・バージョンの更新ログを記録する\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`,
			label: '更新ログのコミット',
		});
		changelog = res.ok ? { sha: res.sha, fastForward: res.nothing ? '変更なし' : fastForwardMain(mainRoot, res.sha) } : { error: res.error };
	}
	const resolveRelease = (state.published ?? []).map((p) => p.version).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
	const pendingResolve = resolveRelease == null ? [] : planResolve(state.targets, `${SENTRY_RELEASE_PREFIX}${resolveRelease}`, new Date().toISOString());
	log(state, `check: ${results.map((r) => `${r.platform} ${r.ok ? 'OK' : 'NG'}`).join('・')}`);
	return { ...state, checkResults: results, swaps, changelogCommit: changelog, pendingResolve, held: null };
}

/**
 * 解決を予約する issue（純関数）。1 つの issue が複数の target に関わるときは、全部 pushed のときだけ解決する（コードレビュー M5）
 * @returns {Array<{ issue: string, release: string, flavors: string[], since: string }>}
 */
export function planResolve(targets, release, since) {
	const byIssue = new Map();
	for (const t of targets ?? []) for (const issue of t.issues ?? []) byIssue.set(issue, [...(byIssue.get(issue) ?? []), t]);
	const out = [];
	for (const [issue, ts] of byIssue) {
		if (ts.every((t) => t.status === 'pushed')) out.push({ issue, release, flavors: ts.map((t) => t.flavor), since });
	}
	return out;
}

// ---------------------------------------------------------------- history

/**
 * 次の実行へ持ち越す「終わらなかった target」（純関数。コードレビュー M2）。
 * 見送り・確認待ち・失敗・衝突は続けた回数を数え、次の実行へ（deferred）は数えずに持ち越す。配ったもの・今回の候補に出なかったもの
 * （ほかの手で直った・分類が変わった）は外す。「3 回続けて見送り」はこの count で数える。
 * firstSeenAt は初めて候補に出た時刻で、版が変わっても配れるまで引き継ぐ（「自動化が追いついていない」の判定は回数ではなくこの経過で行う。
 * 回数は手で実行し直すと 1 日に何回も増えるため）
 * @param {Record<string, object>} prev history.unfinished
 * @param {object[]} targets この実行の target
 * @param {string} runId
 * @param {string} [now] この実行の始まった時刻（firstSeenAt が無いときに使う）
 */
export function nextUnfinished(prev, targets, runId, now = new Date().toISOString()) {
	const out = {};
	for (const t of targets ?? []) {
		if (t.status === 'pushed') continue;
		const counted = ['needs-confirmation', 'needs-review', 'failed', 'skipped', 'conflict', 'verified', 'built', 'building', 'planned'].includes(t.status);
		const before = prev?.[t.id]?.count ?? 0;
		out[t.id] = {
			kind: t.kind,
			flavor: t.flavor ?? null,
			version: t.targetVersion ?? null,
			hosts: (t.servers ?? []).map((s) => s.host).slice(0, LIMITS.hostsPerIssue),
			issues: t.issues ?? [],
			status: t.status,
			note: t.note ?? null,
			count: counted ? before + 1 : before,
			firstSeenAt: prev?.[t.id]?.firstSeenAt ?? t.firstSeenAt ?? now,
			last: runId,
		};
	}
	return out;
}

/** 配れていないまま初めて見てから staleAfterMs を超えた target（純関数） */
export function staleTargets(targets, { now = Date.now(), staleAfterMs = LIMITS.staleAfterMs } = {}) {
	return (targets ?? []).filter((t) => t.status !== 'pushed' && t.firstSeenAt != null && now - Date.parse(t.firstSeenAt) >= staleAfterMs);
}

/** 配れていない target の次の手（報告に書く。純関数） */
export function nextActionFor(t, { runId = null } = {}) {
	const flavor = t.flavor ?? t.servers?.[0]?.host ?? '?';
	switch (t.status) {
		case 'needs-review':
			if ((t.review?.blockers ?? []).length > 0) return `止める項目（${t.review.blockers.slice(0, 2).map((b) => safeText(b.why, 80)).join('／')}）がある。${t.review.file} を読み、上流と突き合わせて fork が足した・変えたものを監査する（問題が無ければ reviewed-bases.json に記録して 2.0 に push し、作る。fork 由来の怪しいものがあれば、理由の先頭を「怪しい:」にして --reject し、オーナーに回す）`;
			return `${t.review?.file ?? 'review の要点'} を読み、node script/variant-watch/run.mjs review ${flavor} --approve か --reject を実行してから continue`;
		case 'skipped':
			if (t.publishSkip != null) return `配信の段で見送った（${safeError(t.publishSkip.reason, 160)}）。次の run が版の不一致からもう一度作り直す。同じ理由で止まり続けるなら原因（${runId != null ? `logs/${runId}/` : 'logs/<runId>/'}${flavor}.log）を直す`;
		// falls through
		case 'conflict':
			return `衝突を見本 origin/ririca-main-${flavor} に合わせて解き、run.mjs continue（見送ったなら次の run でもう一度当たる）`;
		case 'failed':
			return `ログ（${runId != null ? `logs/${runId}/` : 'logs/<runId>/'}${flavor}.log）を見て原因を直す`;
		case 'deferred':
			return '制限時間・本数の上限で回された。次の run（--max-builds なし）で作る';
		default:
			return `理由を調べて片付ける（variant-watch スキルの「確認が必要なもの」で分け、Claude が片付けるものはその場で片付ける）: ${safeError(t.note ?? '理由不明', 200)}`;
	}
}

// ---------------------------------------------------------------- report

const KIND_LABEL = { A: '作り直し', B: '本家のタグ', C: '新しい fork', D: '対象外', E: '記録だけ', F: '配信済み' };

const STATUS_LABEL = { pushed: '配った', verified: '確かめ済み（配っていない）', built: 'ビルド済み', 'needs-confirmation': '確認が必要', 'needs-review': '確認の段（判断待ち）', failed: '失敗', deferred: '次の実行へ', skipped: '見送り', conflict: '衝突の解決待ち', planned: '未着手', building: '途中' };

const fmtDate = (iso) => {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '?';
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/**
 * 報告の文面（Slack・reports/ に書く）。純関数。サーバー由来の文字列（版・host・issue の題）とエラー文は整えてから載せる（コードレビュー L3）
 * @param {object} state
 * @param {{ resolved?: object[], gaveUp?: object[], pendingCount?: number, extra?: string[] }} opts
 */
export function formatReport(state, { resolved = [], gaveUp = [], pendingCount = 0, extra = [], now = Date.now() } = {}) {
	const lines = [];
	const stale = staleTargets(state.targets, { now });
	const head = `[variant-watch${state.dryRun ? ' 試し' : ''}${stale.length > 0 ? ' 要対応' : ''}]`;
	const pushed = (state.targets ?? []).filter((t) => t.status === 'pushed');
	lines.push(`${head} ${state.runId}（${safeText(state.since ?? '?', 40)} 以降の版の不一致 ${state.issues?.length ?? 0} 件）`);
	if (stale.length > 0) {
		// 自動化が追いついていないもの（初めて見てから 2 日以上配れていない）を先頭に出す。プロセスを詰める手がかりにする
		lines.push(`【自動化が追いついていない】初めて見てから 2 日以上配れていないもの ${stale.length} 件`);
		for (const t of stale) {
			const days = Math.floor((now - Date.parse(t.firstSeenAt)) / 86_400_000);
			lines.push(`- ${t.flavor ?? safeText(t.servers?.[0]?.host, 80)}（${KIND_LABEL[t.kind]}、${safeText(t.targetVersion, 80)}）: 初めて見たのは ${fmtDate(t.firstSeenAt)}（${days} 日前）。いま ${STATUS_LABEL[t.status] ?? t.status}。次の手: ${nextActionFor(t, { runId: state.runId })}`);
		}
		lines.push('');
	}
	if (state.resumedFrom != null) lines.push(`前の実行の続き（${state.resumedFrom} から）`);
	if (state.halt != null) lines.push(`止まった: ${safeError(state.halt, 400)}`);
	const decision = state.publishDecision;
	if (decision != null) {
		// 配信の判断（ota-publish の終了コード 3）の理由と次の手。次の手はスクリプトが組んだ文なので整えずに載せる（variant の名前は印の形で確かめ済み）
		lines.push(`配信の判断で止まった（${safeText(decision.native, 40)}、配り方 ${safeText(decision.mode, 20)}）: ${(decision.decisions ?? []).map((d) => DECISION_KINDS[d.kind] ?? '種類が分からない').join('・')}`);
		lines.push(`  理由: ${safeError(decision.reason, 800)}`);
		lines.push('  次の手:');
		for (const step of decision.next ?? []) lines.push(`  - ${step}`);
	}
	const skips = state.publishSkips ?? [];
	for (const [i, s] of skips.entries()) {
		// 配信の段で見送ったもの（run.mjs skip）。止めた理由と見送った理由を出す
		lines.push(`配信の段で見送った: ${(s.flavors ?? []).map((f) => safeText(f, 60)).join('・')}（止めた理由: ${(s.decisions ?? []).map((d) => DECISION_KINDS[d.kind] ?? '種類が分からない').join('・')}${s.native != null ? `、${safeText(s.native, 40)}` : ''}）`);
		lines.push(`  見送った理由: ${safeError(s.reason, 300)}`);
		if (s.decisionReason != null) lines.push(`  ota-publish の理由: ${safeError(s.decisionReason, 400)}`);
		// 残りは最後の見送りのものだけが今の予定（2 回見送ったとき、前の「残りを配る」を出さない）
		if (i === skips.length - 1) lines.push(`  ${(s.remaining ?? []).length > 0 ? `残りの ${s.remaining.map((f) => safeText(f, 60)).join('・')} を配る` : '配るものが残らないので、OTA は出さずに実行を終える'}。見送ったものは次の run が版の不一致からもう一度作り直す`);
	}
	for (const r of state.skipReverts ?? []) {
		const names = (r.flavors ?? []).map((f) => safeText(f, 60)).join('・');
		if (r.sha != null) lines.push(`2.0: 見送った ${names} の規則・flavors.json を外した ${r.sha.slice(0, 10)} を origin/2.0 に push（いつものチェックアウト: ${r.fastForward}）`);
		else if (r.resumed) lines.push(`2.0: 見送った ${names} の規則・flavors.json は前の試みで外して push 済み（いつものチェックアウト: ${r.fastForward}）`);
		else if (r.note != null) lines.push(`2.0: 見送った ${names}: ${r.note}`);
	}
	if ((state.published ?? []).length > 0) lines.push(`OTA: ${state.published.map((p) => safeText(p.version, 60)).join(' / ')}（production）`);
	for (const t of state.targets ?? []) {
		const status = STATUS_LABEL[t.status] ?? t.status;
		const name = t.flavor ?? safeText(t.servers?.[0]?.host, 80);
		const version = `${safeText(t.targetVersion, 80)}${t.builtVersion ? ` → ${safeText(t.builtVersion, 80)}` : ''}`;
		const hosts = (t.servers ?? []).map((s) => safeText(s.host, 80)).join('・');
		const issues = t.issues?.length ? `、${t.issues.map((i) => safeText(i, 30)).join(' ')}` : '';
		const fixes = t.kind === 'A' && ['built', 'verified', 'pushed'].includes(t.status) ? `、手直し ${(t.handFixes ?? []).length} 件を積み直し` : '';
		const note = t.note ? `: ${safeError(t.note, 300)}` : '';
		const streak = t.previousSkips >= LIMITS.skipEscalateAfter - 1 && t.status !== 'pushed' && t.status !== 'deferred' ? `（${t.previousSkips + 1} 回続けて見送り。原因を調べて片付ける。variant-watch スキルの「確認が必要なもの」）` : '';
		lines.push(`- ${status}: ${name}（${KIND_LABEL[t.kind]}、${version}、${hosts}${issues}${fixes}${baseChangeText(t)}）${note}${streak}`);
	}
	const records = (state.classified ?? []).filter((c) => ['D', 'E', 'F'].includes(c.kind));
	if (records.length > 0) lines.push(`記録だけ: ${records.map((c) => `${safeText(c.host, 80)}（${KIND_LABEL[c.kind]}、${safeText(c.version ?? '?', 60)}）`).join('、')}`);
	for (const o of state.globalOps ?? []) lines.push(`除外の一覧に追加: ${safeText(o.value.host ?? o.value.repository, 120)}（${safeText(o.value.reason, 120)}）`);
	for (const m of state.commitResult?.baseMismatches ?? []) lines.push(`2.0: ${m}`);
	if (state.commitResult?.sha && !state.commitResult.nothing) lines.push(`2.0: ${state.commitResult.sha.slice(0, 10)} を origin/2.0 に push（いつものチェックアウト: ${state.commitResult.fastForward}）`);
	else if (state.commitResult?.resumed) lines.push(`2.0: 前の実行で push 済み（いつものチェックアウト: ${state.commitResult.fastForward}）`);
	for (const r of state.checkResults ?? []) lines.push(`/check ${r.platform} ${r.native}: ${r.ok ? 'OK' : 'NG'} ${safeError(r.detail, 200)}`);
	if (resolved.length > 0) lines.push(`Sentry を解決: ${resolved.map((r) => `${safeText(r.issue, 30)}（${safeText(r.release, 60)}）`).join('、')}`);
	if (gaveUp.length > 0) lines.push(`Sentry の解決をあきらめた（7 日たっても配った版のイベントが届かず、解決できなかった。手で確かめる）: ${gaveUp.map((r) => `${safeText(r.issue, 30)}（${safeText(r.release, 60)}）`).join('、')}`);
	if (pendingCount > 0) lines.push(`Sentry の解決待ち（配った版のイベントが届くのを待っている）: ${pendingCount} 件`);
	lines.push(...extra);
	if (pushed.length === 0 && (state.targets ?? []).length === 0) lines.push('作るものはなかった');
	return lines.join('\n');
}

export { viewDir };
