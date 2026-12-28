// variant-watch が OTA の配信の判断（ota-publish の終了コード 3）で止まったときの案内（Plan 0028 の本番投入後のレビューの反映）。
// ota-publish は止める理由の種類を `[decision:<種類>] <variant,...>` の 1 行で出し（script/lib/ota-decision.mjs）、
// pipeline はそれを読んで、理由と次の手を halt・報告に載せる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decisionLine, parseDecisions } from '../../script/lib/ota-decision.mjs';
import { formatReport, publishDecisionNextSteps, publishDecisionState } from '../../script/variant-watch/lib/pipeline.mjs';

test('decisionLine と parseDecisions: 種類と variant を読み、理由は最後の印より後の行', () => {
	assert.equal(decisionLine('local-debug-ids', ['io', 'kinel']), '[decision:local-debug-ids] io,kinel');
	assert.equal(decisionLine('base-incompatible'), '[decision:base-incompatible]');
	const stderr = [
		'警告: 何かの警告（理由ではない）',
		decisionLine('local-maps-missing', ['io']),
		decisionLine('local-debug-ids', ['kinel']),
		'手元から取る variant に Sentry の Debug ID がありません: io・kinel。',
		'続きの行',
	].join('\n');
	const got = parseDecisions(stderr);
	assert.deepEqual(got.decisions, [{ kind: 'local-maps-missing', names: ['io'] }, { kind: 'local-debug-ids', names: ['kinel'] }]);
	assert.equal(got.reason, '手元から取る variant に Sentry の Debug ID がありません: io・kinel。 続きの行');
	// 印の無い出力（古い ota-publish）は種類 unknown、理由は末尾の数行
	const old = parseDecisions('a\nb\nc\nd\ne\n最後の行');
	assert.deepEqual(old.decisions, [{ kind: 'unknown', names: [] }]);
	assert.match(old.reason, /最後の行$/);
	assert.doesNotMatch(old.reason, /^a/);
	// 知らない種類・形の崩れた行は印とみなさない（variant の名前に使えない文字を含む行など）
	assert.deepEqual(parseDecisions('[decision:x] a b\n[decision:Bad]\n理由').decisions, [{ kind: 'unknown', names: [] }]);
});

test('次の手: Debug ID の欠けは staging の variant に入れ直し、マップの取り出しの失敗は作り直し', () => {
	const steps = publishDecisionNextSteps([{ kind: 'local-debug-ids', names: ['io'] }], { runId: 'r1', native: '2.0.6' }).join('\n');
	assert.match(steps, /node script\/variant-watch\/run\.mjs lock acquire --owner/);
	assert.match(steps, /node script\/inject-debug-ids\.mjs frontends\.bak\/vw-r1\/staging\/io/);
	assert.doesNotMatch(steps, /--frontends-in-place/, 'この実行で作った variant は frontends/ ではなく staging にある');
	assert.match(steps, /lock release/);
	assert.match(steps, /node script\/variant-watch\/run\.mjs run/);
	const maps = publishDecisionNextSteps([{ kind: 'local-maps-missing', names: ['io'] }], { runId: 'r1', native: '2.0.6' }).join('\n');
	assert.match(maps, /作り直/);
	assert.match(maps, /logs\/r1\/io\.log/);
	assert.doesNotMatch(maps, /inject-debug-ids/, 'マップが無ければ入れ直しでは直らない');
	// 引き継ぐ variant は frontends/ にある。入れ直してから Debug ID の入った全量の配信を先に（オーナーの了承）
	const inherited = publishDecisionNextSteps([{ kind: 'inherited-debug-ids', names: ['mistems'] }], { runId: 'r1', native: '2.0.6' }).join('\n');
	assert.match(inherited, /node script\/inject-debug-ids\.mjs frontends\/mistems --frontends-in-place/);
	assert.match(inherited, /全量の配信/);
	assert.match(inherited, /オーナー/);
	// 鍵・組み方の版の違いは全量の配信（オーナーに確かめる）
	const full = publishDecisionNextSteps([{ kind: 'base-incompatible', names: [] }], { runId: 'r1', native: '2.0.6' }).join('\n');
	assert.match(full, /全量の配信/);
	assert.match(full, /オーナー/);
	// 組み立ての誤りは、作った variant を並べた view で確かめる（作った variant はまだ frontends/ に無い）
	const plan = publishDecisionNextSteps([{ kind: 'partial-plan', names: [] }], { runId: 'r1', native: '2.0.6', flavors: ['kinel', 'io'] }).join('\n');
	assert.match(plan, /RIRICA_FRONTENDS_DIR=frontends\.bak\/vw-r1\/view node script\/ota-publish\.mjs publish --remote --native 2\.0\.6 --reuse-previous --only io,kinel --promote --dry-run --require-debug-ids/);
	assert.match(inherited, /--promote --sentry/, '全量の配信でマップも上げる');
	for (const kind of ['base-choice', 'base-incompatible', 'downgrade', 'production-regression', 'partial-plan', 'missing-variants', 'local-debug-ids', 'local-maps-missing', 'inherited-debug-ids', 'unknown']) {
		const s = publishDecisionNextSteps([{ kind, names: ['x'] }], { runId: 'r1', native: '2.0.6' });
		assert.ok(s.length > 0 && s.every((line) => line.length > 10), `${kind} にも次の手がある`);
		// 報告は整えずに載せるので、Slack で意味を持つ < > を書かない
		assert.ok(s.every((line) => !/[<>]/.test(line)), `${kind} の次の手に < > が無い`);
	}
});

test('配信の判断で止めた state: halt に理由を載せ、報告に理由と次の手が出る', () => {
	const output = [
		decisionLine('local-debug-ids', ['io']),
		'手元から取る variant に Sentry の Debug ID がありません（または一部の JS に欠けています）: io。',
	].join('\n');
	const state = publishDecisionState({ runId: 'r1', heldCount: 1, targets: [] }, { native: '2.0.6', mode: 'partial', output, published: [], planned: { '2.0.6': '2.0.6+ota.5.4', '2.0.7': '2.0.7+ota.0.1' } });
	assert.equal(state.heldCount, 2);
	// 登録していないと分かった native の予定の版名は外す（残すと次の run が worktree を origin/2.0 に合わせ直さない）
	assert.deepEqual(state.publishPlanned, { '2.0.7': '2.0.7+ota.0.1' });
	assert.equal(state.held.resumeFrom, 'publish');
	assert.match(state.halt, /OTA を組めない（2\.0\.6、配り方 partial）/);
	assert.match(state.halt, /Debug ID がありません/);
	assert.doesNotMatch(state.halt, /全量で配り直すか・基準の版を選ぶか/, '理由に合わない決まり文句を出さない');
	assert.deepEqual(state.publishDecision.decisions, [{ kind: 'local-debug-ids', names: ['io'] }]);
	const report = formatReport({ ...state, issues: [], since: 'x' });
	assert.match(report, /配信の判断で止まった（2\.0\.6、配り方 partial）/);
	assert.match(report, /理由: 手元から取る variant に Sentry の Debug ID がありません/);
	assert.match(report, /inject-debug-ids\.mjs frontends\.bak\/vw-r1\/staging\/io/);
});
