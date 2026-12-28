// variant-watch の配信待ち（配信の判断で止まった実行）から、variant を見送って抜ける（run.mjs skip）。
// 見送った variant は配信の対象から外し、残りがあれば publish から続け、無ければ配らずに完了にする。
// 2.0 に足したデータ（新しい fork・本家のタグの規則・flavors.json）は、配る前に外す。実行: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyOpToText, opForIgnore, opForReviewed, opsForNewFork, opsForUpstreamTag, revertOpsFor } from '../../script/variant-watch/lib/data-ops.mjs';
import { check, formatReport, nextActionFor, planPublishSkip, publish, publishDecisionNextSteps, revertSkippedData, SKIPPABLE_DECISIONS, withPublishSkips } from '../../script/variant-watch/lib/pipeline.mjs';
import { publishArgs } from '../../script/variant-watch/lib/publish-mode.mjs';
import { decideRecovery, runStages } from '../../script/variant-watch/lib/state.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf-8');
const FLAVORS = '../fixtures/variant-watch/flavors.json';
const RULES = '../fixtures/variant-watch/variant-rules.json';

// 段の関数はログを ~/.cache/missririca-variant-watch/logs に書く。テストは一時ディレクトリに向ける（本番の state には触らない）
let home;
let savedHome;
before(() => {
	savedHome = process.env.MISSRIRICA_VW_HOME;
	home = mkdtempSync(join(tmpdir(), 'vw-skip-'));
	process.env.MISSRIRICA_VW_HOME = home;
});
after(() => {
	if (savedHome == null) delete process.env.MISSRIRICA_VW_HOME;
	else process.env.MISSRIRICA_VW_HOME = savedHome;
	rmSync(home, { recursive: true, force: true });
});

const target = (flavor, extra = {}) => ({
	id: `A:${flavor}`,
	kind: 'A',
	flavor,
	targetVersion: '2026.12.1',
	builtVersion: '2026.12.1-ririca.0',
	servers: [{ host: `${flavor}.example` }],
	issues: [`MISSRIRICA-${flavor}`],
	status: 'pushed',
	previousSkips: 0,
	firstSeenAt: '2026-12-28T04:00:00.000Z',
	...extra,
});

/** publish の段が ota-publish の終了コード 3 で止めたあと（finish が phase を held にした state） */
function heldState({ decisions = [{ kind: 'local-debug-ids', names: ['io'] }], targets = [target('io'), target('kinel')], ops = [], published = [] } = {}) {
	return {
		runId: '20261229-130000',
		startedAt: '2026-12-29T04:00:00.000Z',
		phase: 'held',
		resumeFrom: 'publish',
		heldReason: 'OTA を組むのに人の判断が要る（2.0.6: 手元の variant の Debug ID の欠け）',
		held: { resumeFrom: 'publish', reason: 'x' },
		halt: 'OTA を組めない（2.0.6、配り方 partial）: …',
		heldCount: 1,
		completed: ['collect', 'build', 'verify', 'push', 'commit'],
		natives: ['2.0.6'],
		storeVersions: { ios: '2.0.6', android: '2.0.6' },
		wt: '/nonexistent/vw-worktree',
		ops,
		published,
		publishPlanned: {},
		publishDecision: { native: '2.0.6', mode: 'partial', decisions, reason: '手元から取る variant に Sentry の Debug ID がありません: io。', next: [] },
		targets,
		issues: [],
		since: '2026-12-28T04:00:00.000Z',
	};
}

const REASON = 'io の JS に Debug ID が入らず、今日は直せないため';

test('配信待ちで 1 本見送る: 見送ったものは skipped にし、残りだけを差分で配る state にする', () => {
	const plan = planPublishSkip(heldState(), { flavors: ['io'], reason: REASON, at: '2026-12-29T05:00:00.000Z' });
	assert.equal(plan.ok, true, plan.error);
	assert.deepEqual(plan.skipped, ['io']);
	assert.deepEqual(plan.remaining, ['kinel']);
	assert.deepEqual(plan.warnings, []);
	const st = plan.state;
	assert.equal(st.phase, 'running');
	assert.equal(st.held, null);
	assert.equal(st.halt, null);
	assert.equal(st.publishDecision, null);
	assert.equal(st.resumedFrom, 'publish');
	const io = st.targets.find((t) => t.flavor === 'io');
	assert.equal(io.status, 'skipped');
	assert.equal(io.publishSkip.reason, REASON);
	assert.deepEqual(io.publishSkip.decisions, ['local-debug-ids']);
	assert.equal(io.publishSkip.revert, 'none', '作り直しの variant は 2.0 に足したデータが無い');
	assert.equal(st.targets.find((t) => t.flavor === 'kinel').status, 'pushed');
	// publish の段は pushed のものだけを --only に渡す
	const remaining = st.targets.filter((t) => t.status === 'pushed').map((t) => t.flavor);
	assert.deepEqual(publishArgs({ mode: 'partial', native: '2.0.6', flavors: remaining, dryRun: true }).slice(5, 8), ['--reuse-previous', '--only', 'kinel']);
	// history に見送りと理由を残す
	assert.deepEqual(plan.historyEntries.map((e) => [e.flavor, e.reason, e.decisions.join()]), [['io', REASON, 'local-debug-ids']]);
	// 報告・Slack に見送ったものと理由が出る
	const report = formatReport(st);
	assert.match(report, /配信の段で見送った: io（止めた理由: 手元の variant の Debug ID の欠け、2\.0\.6）/);
	assert.match(report, new RegExp(`見送った理由: ${REASON}`));
	assert.match(report, /残りの kinel を配る/);
	assert.match(report, /- 見送り: io（作り直し/);
	assert.match(nextActionFor(io, { runId: st.runId }), /次の run が版の不一致からもう一度作り直す/);
	assert.doesNotMatch(nextActionFor(io, { runId: st.runId }), /衝突/, '衝突の見送りの案内を出さない');
});

test('見送ったものは次の実行へ持ち越す（同じ実行の中で二度数えない）', () => {
	const st = planPublishSkip(heldState(), { flavors: ['io'], reason: REASON }).state;
	const prev = { 'A:other': { count: 1, last: 'r0' } };
	const once = withPublishSkips(prev, st.targets, st.runId, st.startedAt);
	assert.deepEqual(Object.keys(once).sort(), ['A:io', 'A:other']);
	assert.equal(once['A:io'].count, 1);
	assert.equal(once['A:io'].status, 'skipped');
	assert.deepEqual(once['A:io'].hosts, ['io.example']);
	assert.equal(once['A:io'].firstSeenAt, '2026-12-28T04:00:00.000Z', '初めて見た時刻を引き継ぐ（自動化が追いついていないの判定）');
	assert.equal(withPublishSkips(once, st.targets, st.runId)['A:io'].count, 1, '同じ runId なら数えない');
	assert.equal(withPublishSkips(once, st.targets, 'next-run')['A:io'].count, 2);
	// 前の実行で数えていた見送り（配れたので外れた）の回数は previousSkips から引き継ぐ
	const withPrev = planPublishSkip(heldState({ targets: [target('io', { previousSkips: 2 }), target('kinel')] }), { flavors: ['io'], reason: REASON }).state;
	assert.equal(withPublishSkips({}, withPrev.targets, withPrev.runId)['A:io'].count, 3);
});

test('全部見送る（--all）: 配らずに publish・check・report を終え、実行を完了にできる', async () => {
	const plan = planPublishSkip(heldState(), { all: true, reason: REASON });
	assert.equal(plan.ok, true, plan.error);
	assert.deepEqual(plan.skipped, ['io', 'kinel']);
	assert.deepEqual(plan.remaining, []);
	const saved = [];
	// 配るものが無いので、publish・check は外（OTA・/check・git）に出ない
	const result = await runStages(plan.state, {
		publish: (st) => publish(st, { save: (s) => saved.push(s) }),
		check: (st) => check(st, { mainRoot: '/nonexistent', storeVersions: st.storeVersions }),
		report: async (st) => st,
	}, { from: 'publish', save: () => {} });
	assert.deepEqual(result.completed.slice(-3), ['publish', 'check', 'report']);
	assert.equal(result.halt, null);
	assert.equal(result.held, null);
	assert.deepEqual(result.published, []);
	assert.deepEqual(result.pendingResolve, [], '見送った variant の issue は解決しない');
	assert.ok(result.targets.every((t) => t.status === 'skipped'));
	assert.match(formatReport(result), /配るものが残らないので、OTA は出さずに実行を終える/);
	assert.deepEqual(decideRecovery({ ...result, phase: 'done' }), { action: 'fresh' }, '完了にしたら次の run は最初から（新しい版の不一致を拾う）');
});

test('見送りで片付かない種類・配信の判断でない配信待ちは断る', () => {
	for (const kind of ['base-incompatible', 'base-choice', 'inherited-debug-ids', 'production-regression', 'missing-variants', 'unknown']) {
		const r = planPublishSkip(heldState({ decisions: [{ kind, names: [] }] }), { all: true, reason: REASON });
		assert.equal(r.ok, false, `${kind} は見送れない`);
		assert.match(r.error, /片付かない/);
	}
	// 見送れる種類と見送れない種類が混ざっていたら断る
	const mixed = planPublishSkip(heldState({ decisions: [{ kind: 'local-debug-ids', names: ['io'] }, { kind: 'inherited-debug-ids', names: ['mistems'] }] }), { flavors: ['io'], reason: REASON });
	assert.equal(mixed.ok, false);
	assert.match(mixed.error, /inherited-debug-ids/);
	for (const kind of SKIPPABLE_DECISIONS) assert.equal(planPublishSkip(heldState({ decisions: [{ kind, names: ['io'] }] }), { flavors: ['io'], reason: REASON }).ok, true, `${kind} は見送れる`);
	// シェルの更新・/check の NG の配信待ち（publishDecision が無い）
	assert.match(planPublishSkip({ ...heldState(), publishDecision: null }, { flavors: ['io'], reason: REASON }).error, /配信の判断/);
	assert.match(planPublishSkip({ ...heldState(), resumeFrom: 'check' }, { flavors: ['io'], reason: REASON }).error, /配信の判断/);
	// 配信待ちでない・試しの実行・ほかのストアの版に配り済み・理由が短い・配る予定に無い variant
	assert.equal(planPublishSkip({ ...heldState(), phase: 'done' }, { flavors: ['io'], reason: REASON }).ok, false);
	assert.equal(planPublishSkip({ ...heldState(), dryRun: true }, { flavors: ['io'], reason: REASON }).ok, false);
	assert.match(planPublishSkip(heldState({ published: [{ native: '2.0.7', version: '2.0.7+ota.0.1' }] }), { flavors: ['io'], reason: REASON }).error, /もう配っている/);
	assert.match(planPublishSkip(heldState(), { flavors: ['io'], reason: '短い' }).error, /10 文字以上/);
	assert.match(planPublishSkip(heldState(), { flavors: ['nala'], reason: REASON }).error, /nala は配る予定の variant ではない/);
	assert.match(planPublishSkip(heldState(), { flavors: [], reason: REASON }).error, /--all/);
	// 止めた理由に挙がった variant を見送らなければ、注意を出す（見送りはできる）
	const other = planPublishSkip(heldState(), { flavors: ['kinel'], reason: REASON });
	assert.equal(other.ok, true);
	assert.match(other.warnings.join(), /io を見送っていない/);
});

test('2.0 に足したデータの戻し方: 見送った variant の規則・flavors.json・確かめの例だけを外し、元のテキストに戻る', async () => {
	const fork = opsForNewFork({ flavor: 'buiso', base: 'buiso/main', versionRule: '-buiso([.+\\d-]|$)', repositoryRule: { repository: 'r' }, label: 'buicha.social', exampleVersion: '2026.10.1-buiso.1' });
	const tag = opsForUpstreamTag('2026.12.1');
	const reviewed = opForReviewed({ flavor: 'buiso', commit: 'a'.repeat(40), reason: '読んだ', date: '2026-12-29' });
	const ignore = opForIgnore({ host: 'sharkey.example', reason: 'Sharkey' });
	const ops = [...fork, ...tag, reviewed, ignore];
	const back = revertOpsFor(ops, ['buiso']);
	assert.ok(back.every((o) => o.remove === true));
	assert.deepEqual(back.map((o) => `${o.file}:${o.path[0]}`).sort(), [
		'script/flavors.json:flavors', 'script/variant-rules.json:labels', 'script/variant-rules.json:repositoryRules', 'script/variant-rules.json:rules', 'test/variant-watch/rule-cases.json:cases',
	], '確認の段の記録（reviewed-bases.json）と除外の一覧（ignore.json）は外さない');
	assert.deepEqual(revertOpsFor(ops, ['2026.12.1']).map((o) => o.file), ['script/flavors.json'], '本家のタグは flavors.json の 1 行');
	// 足して外すと、元のテキストにそのまま戻る（ほかの行の書き方を変えない）
	for (const [rel, file] of [[RULES, 'script/variant-rules.json'], [FLAVORS, 'script/flavors.json']]) {
		const original = read(rel);
		let text = original;
		for (const op of ops.filter((o) => o.file === file)) text = applyOpToText(text, op).text;
		assert.notEqual(text, original);
		for (const op of back.filter((o) => o.file === file)) text = applyOpToText(text, op).text;
		if (file === 'script/flavors.json') text = applyOpToText(text, revertOpsFor(ops, ['2026.12.1'])[0]).text;
		assert.equal(text, original, `${file} が元に戻る`);
		// 何度外してもよい
		for (const op of back.filter((o) => o.file === file)) assert.equal(applyOpToText(text, op).changed, false);
	}
	// 中身が変わった要素（手で直したもの）は外さない
	const flavorsOp = fork.find((o) => o.file === 'script/flavors.json');
	const edited = applyOpToText(read(FLAVORS), { ...flavorsOp, value: { ...flavorsOp.value, base: 'buiso/develop' } }).text;
	assert.equal(applyOpToText(edited, { ...flavorsOp, remove: true }).changed, false);
	// 空になる配列・最後の要素のカンマ
	const one = '{\n\t"entries": [\n\t\t{ "host": "a.example" }\n\t]\n}\n';
	assert.equal(applyOpToText(one, { file: 'x', path: ['entries'], value: { host: 'a.example' }, remove: true }).text, '{\n\t"entries": []\n}\n');
	const two = '{\n\t"entries": [\n\t\t{ "host": "a.example" },\n\t\t{ "host": "b.example" }\n\t]\n}\n';
	assert.equal(applyOpToText(two, { file: 'x', path: ['entries'], value: { host: 'b.example' }, remove: true }).text, one);

	// 新しい fork を見送ると、publish の段が配る前に外す（pending）。作り直しの variant は外すものが無い（none）
	const st = planPublishSkip(heldState({ targets: [target('buiso', { id: 'C:buicha.social', kind: 'C' }), target('kinel')], ops }), { flavors: ['buiso'], reason: REASON }).state;
	assert.equal(st.targets.find((t) => t.flavor === 'buiso').publishSkip.revert, 'pending');
	const none = planPublishSkip(heldState({ ops }), { flavors: ['io'], reason: REASON }).state;
	assert.equal((await revertSkippedData(none)).targets.find((t) => t.flavor === 'io').publishSkip.revert, 'none', '外すものが無ければコミットしない');
	// 手元の frontends/ は check の段まで入れ替えないので、見送ったもの（pushed でない）は check でも入れ替えの対象にならない
	assert.ok(st.targets.filter((t) => t.status === 'pushed').every((t) => t.flavor !== 'buiso'));
});

test('配信の判断の次の手: 見送れる種類には skip を出し、見送れない種類には出さない', () => {
	for (const kind of SKIPPABLE_DECISIONS) {
		const steps = publishDecisionNextSteps([{ kind, names: ['io'] }], { runId: 'r1', native: '2.0.6' }).join('\n');
		assert.match(steps, /node script\/variant-watch\/run\.mjs skip io --reason/, `${kind} に skip の案内がある`);
		assert.match(steps, /--all/);
	}
	for (const kind of ['base-incompatible', 'base-choice', 'inherited-debug-ids', 'production-regression', 'missing-variants', 'unknown']) {
		const steps = publishDecisionNextSteps([{ kind, names: ['io'] }], { runId: 'r1', native: '2.0.6' }).join('\n');
		assert.doesNotMatch(steps, /run\.mjs skip/, `${kind} は見送りで片付かない`);
	}
});

test('run.mjs skip: 見送れない配信待ちは鍵も state も触らずに断り、配信待ちでないときは今までの skip のまま', async () => {
	const { spawnSync } = await import('node:child_process');
	const { existsSync, mkdirSync, writeFileSync } = await import('node:fs');
	const dir = mkdtempSync(join(tmpdir(), 'vw-skip-cli-'));
	const runMjs = new URL('../../script/variant-watch/run.mjs', import.meta.url).pathname;
	const cli = (args) => spawnSync(process.execPath, [runMjs, ...args, '--no-slack', '--worktree', join(dir, 'wt')], { env: { ...process.env, MISSRIRICA_VW_HOME: dir }, encoding: 'utf-8' });
	const statePath = join(dir, 'state.json');
	try {
		mkdirSync(dir, { recursive: true });
		const held = heldState({ decisions: [{ kind: 'base-incompatible', names: [] }] });
		writeFileSync(statePath, JSON.stringify(held));
		const before = readFileSync(statePath, 'utf-8');
		const r = cli(['skip', '--all', '--reason', REASON]);
		assert.equal(r.status, 1);
		assert.match(r.stderr, /片付かない/);
		assert.equal(readFileSync(statePath, 'utf-8'), before, 'state を書き換えない');
		assert.equal(existsSync(join(dir, 'lock')), false, '鍵を取らない');
		// 衝突の解決待ちでない・配信待ちでもない: 今までどおり continueRun が断る。--all・複数の指定は配信待ちのときだけ
		writeFileSync(statePath, JSON.stringify({ ...held, phase: 'done' }));
		const plain = cli(['skip', 'io']);
		assert.equal(plain.status, 1);
		assert.match(plain.stderr, /衝突の解決・確認の段の判断を待っている実行は無い/);
		const many = cli(['skip', 'io,kinel', '--reason', REASON]);
		assert.equal(many.status, 1);
		assert.match(many.stderr, /配信待ち（配信の判断で止まった）のときだけ/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('2.0 から外すコミット: 外した op を記録し、production にある variant は外さず、push 済みの再開は記録だけ進める', async () => {
	const fork = opsForNewFork({ flavor: 'buiso', base: 'buiso/main', versionRule: '-buiso([.+\\d-]|$)', label: 'buicha.social', exampleVersion: '2026.10.1-buiso.1' });
	const tag = opsForUpstreamTag('2026.12.1');
	const ops = [...fork, ...tag];
	const held = heldState({ targets: [target('buiso', { id: 'C:buicha.social', kind: 'C' }), target('2026.12.1', { id: 'B:2026.12.1', kind: 'B' }), target('kinel')], ops });
	const st = planPublishSkip(held, { flavors: ['buiso', '2026.12.1'], reason: REASON }).state;
	const calls = [];
	const saved = [];
	const deps = (overrides = {}) => ({
		productionVariants: async () => new Set(['kinel']),
		commitAndPush: async (_s, input) => {
			calls.push(input);
			return { ok: true, sha: 'b'.repeat(40) };
		},
		fastForwardMain: () => '早送りした',
		...overrides,
	});
	const out = await revertSkippedData(st, { mainRoot: '/main', save: (s) => saved.push(s), deps: deps() });
	assert.equal(calls.length, 1);
	assert.ok(calls[0].ops.every((o) => o.remove === true));
	assert.deepEqual([...new Set(calls[0].ops.map((o) => o.file))].sort(), ['script/flavors.json', 'script/variant-rules.json', 'test/variant-watch/rule-cases.json']);
	assert.match(calls[0].message, /^\[script\] variant-watch: 配信を見送った buiso・2026\.12\.1 の規則・flavors\.json を外す/);
	assert.match(calls[0].message, /Co-Authored-By: Claude Opus 5\.5/);
	assert.ok(out.targets.filter((t) => t.status === 'skipped').every((t) => t.publishSkip.revert === 'b'.repeat(40)));
	assert.deepEqual(out.ops, [], '外した op は state.ops から除く');
	assert.equal(out.skipRevertStarted, false);
	assert.equal(saved[0].skipRevertStarted, true, 'push の前に始めた印を書く');
	assert.match(formatReport(out), /2\.0: 見送った buiso・2026\.12\.1 の規則・flavors\.json を外した bbbbbbbbbb を origin\/2\.0 に push（いつものチェックアウト: 早送りした）/);
	// 何度呼んでもよい（もう pending が無い）
	assert.equal(await revertSkippedData(out, { deps: deps({ commitAndPush: async () => assert.fail('二度コミットしない') }) }), out);

	// production にもうある variant（見送っているあいだに別の配信が出した）は外さない
	const kept = await revertSkippedData(st, { deps: deps({ productionVariants: async () => new Set(['buiso']) }) });
	assert.equal(kept.targets.find((t) => t.flavor === 'buiso').publishSkip.revert, 'kept');
	assert.ok(calls.at(-1).ops.every((o) => o.value?.variant !== 'buiso' && o.name !== 'buiso' && o.value?.flavor !== 'buiso' && o.value?.expect !== 'buiso'), 'buiso の行は外す op に入れない');
	assert.match(formatReport(kept), /いまの production にあるので、2\.0 の規則・flavors\.json は外さない/);
	// catalog を読めなければ外さずに投げる（次の run が publish からやり直す）
	await assert.rejects(revertSkippedData(st, { deps: deps({ productionVariants: async () => { throw new Error('/check を読めない'); } }) }), /\/check/);

	// push したあと記録する前に落ちた: 次は「変更なし」で、始めた印を見て push 済みとして記録し、早送りも試す
	let ff = 0;
	const resumed = await revertSkippedData({ ...st, skipRevertStarted: true }, { mainRoot: '/main', deps: deps({ commitAndPush: async () => ({ ok: true, sha: 'c'.repeat(40), nothing: true }), fastForwardMain: () => { ff++; return '早送りした'; } }) });
	assert.equal(ff, 1);
	assert.ok(resumed.targets.filter((t) => t.status === 'skipped').every((t) => t.publishSkip.revert === 'resumed'));
	assert.match(formatReport(resumed), /前の試みで外して push 済み/);
	// 始めていないのに変更なし（2.0 の行を手で直した・外した）は、何もせず報告に注意を出す
	const nothing = await revertSkippedData(st, { mainRoot: '/main', deps: deps({ commitAndPush: async () => ({ ok: true, sha: 'c'.repeat(40), nothing: true }), fastForwardMain: () => assert.fail('早送りしない') }) });
	assert.match(formatReport(nothing), /2\.0 に外す行が無かった/);
	// コミットに失敗したら投げる（state は publish の段のまま残り、次の run が続きからやり直す）
	await assert.rejects(revertSkippedData(st, { deps: deps({ commitAndPush: async () => ({ ok: false, error: '2.0 の上に当て直したら npm test が失敗した' }) }) }), /npm test/);
});

test('--all と variant の指定は一緒に使わない。2 回見送ったら、残りは最後の見送りのものだけを出す', () => {
	assert.match(planPublishSkip(heldState(), { all: true, flavors: ['io'], reason: REASON }).error, /一緒に使わない/);
	const first = planPublishSkip(heldState(), { flavors: ['io'], reason: REASON }).state;
	// 残りを配ったら、また配信の判断で止まった（kinel の Debug ID）
	const heldAgain = { ...first, phase: 'held', resumeFrom: 'publish', publishDecision: { native: '2.0.6', mode: 'partial', decisions: [{ kind: 'local-debug-ids', names: ['kinel'] }], reason: 'kinel' } };
	const second = planPublishSkip(heldAgain, { flavors: ['kinel'], reason: 'kinel も今日は直せないので見送る' }).state;
	const report = formatReport(second);
	assert.doesNotMatch(report, /残りの kinel を配る/);
	assert.match(report, /配るものが残らないので、OTA は出さずに実行を終える/);
	assert.equal((report.match(/^配信の段で見送った: /gm) ?? []).length, 2);
});
