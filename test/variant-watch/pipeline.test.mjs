// variant-watch の段の中の純関数（手直しの印・持ち越し・解決の予約・規則の影響）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findHandFixes } from '../../script/variant-watch/lib/fork-git.mjs';
import { formatReport, isShellUpdate, nextUnfinished, planResolve } from '../../script/variant-watch/lib/pipeline.mjs';
import { routingChanges } from '../../script/variant-watch/lib/rules-impact.mjs';

test('手直しは「Version updated to:」より後。印が無ければ確認が必要（コードレビュー H4）', () => {
	const r = findHandFixes(['c3\t[io] メール未設定のバナーを出さない', 'c2\t[io] minimize を送らない', 'c1\tVersion updated to: 2026.7.0-io.4a-ririca.0', 'c0\t[fork] …']);
	assert.equal(r.ok, true);
	assert.deepEqual(r.fixes.map((f) => f.sha), ['c2', 'c3'], '古い順');
	assert.deepEqual(findHandFixes(['c1\tVersion updated to: x']).fixes, []);
	assert.equal(findHandFixes(['c2\tなにか', 'c1\tべつの']).ok, false);
});

test('持ち越し: 見送り・確認待ち・失敗は数え、次の実行へは数えずに残し、配ったものは外す（コードレビュー M2）', () => {
	const prev = { 'A:kinel': { count: 2 }, 'C:buicha.social': { count: 1 }, 'A:gone': { count: 5 } };
	const targets = [
		{ id: 'A:kinel', kind: 'A', flavor: 'kinel', status: 'needs-confirmation', note: 'x', servers: [{ host: 'misskey.niri.la' }], issues: ['MISSRIRICA-7M'] },
		{ id: 'C:buicha.social', kind: 'C', flavor: 'buiso', status: 'deferred', servers: [{ host: 'buicha.social' }], issues: ['MISSRIRICA-7J'] },
		{ id: 'A:hanami', kind: 'A', flavor: 'hanami', status: 'pushed', servers: [], issues: [] },
	];
	const out = nextUnfinished(prev, targets, 'r2');
	assert.deepEqual(Object.keys(out).sort(), ['A:kinel', 'C:buicha.social'], '配ったもの・候補に出なかったものは外す');
	assert.equal(out['A:kinel'].count, 3);
	assert.deepEqual(out['A:kinel'].hosts, ['misskey.niri.la']);
	assert.equal(out['C:buicha.social'].count, 1, '次の実行へは数えない');
});

test('解決の予約: 1 つの issue に関わる target が全部配れたときだけ（コードレビュー M5）', () => {
	const targets = [
		{ flavor: 'io', status: 'pushed', issues: ['I-1', 'I-2'] },
		{ flavor: 'mistems', status: 'failed', issues: ['I-2'] },
		{ flavor: 'kinel', status: 'pushed', issues: ['I-3'] },
	];
	assert.deepEqual(planResolve(targets, 'missririca@2.0.6+ota.0.2', 't').map((p) => p.issue), ['I-1', 'I-3']);
});

test('本家のタグを足すと近い版への落ち方が変わるサーバーを拾う（コードレビュー M6）', () => {
	const rules = { rules: [], repositoryRules: [], labels: {} };
	const servers = [{ host: 'old.example', version: '2026.12.3' }, { host: 'new.example', version: '2026.12.5' }];
	const names = ['2026.11.1', '2026.12.0'];
	const changes = routingChanges({ before: rules, after: rules, names, namesAfter: [...names, '2026.12.5'], servers, intended: { 'new.example': '2026.12.5' } });
	assert.deepEqual(changes.map((c) => c.host), ['old.example']);
	assert.deepEqual(routingChanges({ before: rules, after: rules, names, servers }), [], 'namesAfter が無ければ前後で同じ一覧');
});

test('報告はサーバー由来の文字列を整える（コードレビュー L3）', () => {
	const text = formatReport({
		runId: 'r1',
		since: '2026-12-18T00:00:00Z',
		issues: [{}],
		targets: [{ id: 'C:x', kind: 'C', flavor: 'evil', status: 'needs-confirmation', targetVersion: '2026.12.0-x\n<!channel>', servers: [{ host: 'a@b.example' }], issues: ['MISSRIRICA-1'], note: 'fatal: https://tok@github.com/x', previousSkips: 2 }],
	});
	assert.doesNotMatch(text, /<!channel>|@|https:/);
	assert.match(text, /\[URL\]/);
	assert.match(text, /3 回続けて見送り/);
	assert.equal(isShellUpdate('2.0.6+ota.2.0'), true);
	assert.equal(isShellUpdate('2.0.6+ota.2.1'), false);
});

test('いつものチェックアウトの 2.0 は、2.0 で・綺麗で・早送りできるときだけ動かす（コードレビュー H1）', async () => {
	const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
	const { tmpdir } = await import('node:os');
	const { join } = await import('node:path');
	const { execFileSync } = await import('node:child_process');
	const { fastForwardMain } = await import('../../script/variant-watch/lib/pipeline.mjs');
	const dir = mkdtempSync(join(tmpdir(), 'vw-ff-'));
	const g = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf-8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
	try {
		g('init', '-q', '-b', '2.0');
		writeFileSync(join(dir, 'a.txt'), '1');
		g('add', 'a.txt');
		g('commit', '-q', '-m', 'c1');
		g('checkout', '-q', '--detach');
		writeFileSync(join(dir, 'a.txt'), '2');
		g('commit', '-q', '-am', 'c2');
		const c2 = g('rev-parse', 'HEAD');
		g('checkout', '-q', '2.0');
		writeFileSync(join(dir, 'a.txt'), 'dirty');
		assert.match(fastForwardMain(dir, c2), /変更があるので揃えない/);
		g('checkout', '-q', '--', 'a.txt');
		g('checkout', '-q', '-b', 'other');
		assert.match(fastForwardMain(dir, c2), /2\.0 ではない（other）/);
		g('checkout', '-q', '2.0');
		assert.equal(fastForwardMain(dir, c2), '早送りした');
		assert.equal(g('rev-parse', '2.0'), c2);
		// 手元の 2.0 が先に進んでいる（未 push のコミット）なら動かさない
		writeFileSync(join(dir, 'a.txt'), '3');
		g('commit', '-q', '-am', 'local');
		g('checkout', '-q', '--detach', c2);
		writeFileSync(join(dir, 'b.txt'), 'x');
		g('add', 'b.txt');
		g('commit', '-q', '-m', 'run');
		const run = g('rev-parse', 'HEAD');
		g('checkout', '-q', '2.0');
		assert.match(fastForwardMain(dir, run), /先に進んでいる（または分かれている）ので揃えない/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
