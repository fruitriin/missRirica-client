// variant-watch の段の中の純関数（手直しの印・持ち越し・解決の予約・規則の影響）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findHandFixes } from '../../script/variant-watch/lib/fork-git.mjs';
import { applyBuildCap, baseChangeText, builtMatchesServer, check, formatReport, isShellUpdate, keptReviewOps, latestReported, matchesByCalendarOnly, nextActionFor, nextUnfinished, opsForTarget, planResolve, staleTargets } from '../../script/variant-watch/lib/pipeline.mjs';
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

test('作った版の照合: 版の規則で選ぶ fork は接尾辞まで揃わなければ NG（2026-12-19 の hanami 29942 → 29936）', () => {
	// hanami: サーバーは統合したコミットの数（29942）を名乗るのに、手直しコミットが前の数（29936）を埋め込んだまま
	assert.equal(builtMatchesServer('2026.11.1-hanami.29936-ririca.0', '2026.11.1-hanami.29942+acea4e8f2c').ok, false);
	assert.equal(builtMatchesServer('2026.11.1-hanami.29942-ririca.0', '2026.11.1-hanami.29942+acea4e8f2c').ok, true);
	assert.equal(builtMatchesServer('2026.12.0-kinel.2-ririca.0', '2026.12.0-kinel.2').ok, true);
	// リポジトリの規則でしか見分けられない fork（resonite.love の anatawa12 など）だけ、元の本家の版が同じなら良し
	const repoOnly = builtMatchesServer('2026.12.0-vrtl.2-ririca.0', '2026.12.0-resonite-love.20', { calendarOnly: true });
	assert.equal(repoOnly.ok, true);
	assert.match(repoOnly.note, /元の本家の版は同じ/);
	assert.equal(builtMatchesServer('2026.12.0-vrtl.2-ririca.0', '2026.12.0-resonite-love.20').ok, false);
	assert.equal(builtMatchesServer('2026.11.1-vrtl.2-ririca.0', '2026.12.0-resonite-love.20', { calendarOnly: true }).ok, false);
	assert.equal(matchesByCalendarOnly({ kind: 'A', matchedBy: 'repository' }), true);
	assert.equal(matchesByCalendarOnly({ kind: 'A', matchedBy: 'version' }), false);
	assert.equal(matchesByCalendarOnly({ kind: 'A' }), false);
	assert.equal(matchesByCalendarOnly({ kind: 'C', versionRule: null, repositoryRule: { repository: 'r', version: 'v' } }), true);
	assert.equal(matchesByCalendarOnly({ kind: 'C', versionRule: '-buiso([.+\\d-]|$)', repositoryRule: { repository: 'r', version: 'v' } }), false);
});

test('check: 配った版も push したものも無いなら NG にせず通す（除外の一覧だけのコミット。2026-12-19 の初回の実行）', async () => {
	const { mkdtempSync, rmSync } = await import('node:fs');
	const { tmpdir } = await import('node:os');
	const { join } = await import('node:path');
	const home = mkdtempSync(join(tmpdir(), 'vw-check-'));
	const saved = process.env.MISSRIRICA_VW_HOME;
	process.env.MISSRIRICA_VW_HOME = home;
	try {
		const state = { runId: 'test-run', published: [], targets: [{ id: 'A:kinel', status: 'failed' }, { id: 'C:buiso', status: 'failed' }], heldCount: 0 };
		const out = await check(state, { mainRoot: home, storeVersions: { ios: '2.0.6', android: '2.0.6' }, waitMs: 0 });
		assert.equal(out.halt, undefined);
		assert.equal(out.held, null);
		assert.deepEqual(out.checkResults, []);
		assert.deepEqual(out.pendingResolve, []);
	} finally {
		if (saved == null) delete process.env.MISSRIRICA_VW_HOME;
		else process.env.MISSRIRICA_VW_HOME = saved;
		rmSync(home, { recursive: true, force: true });
	}
});

test('本数の上限: 既定は上限なしで全部作る。--max-builds を指定したときだけ報告の多い順に残して次の実行へ回す（2026-12-20）', () => {
	const t = (id, n, order, status = 'planned') => ({ id, status, issues: Array.from({ length: n }, (_, i) => `I${i}`), order });
	const targets = [t('a', 1, 0), t('b', 3, 1), t('c', 2, 2), t('d', 1, 3, 'needs-confirmation'), t('e', 1, 4), t('f', 1, 5)];
	assert.deepEqual(applyBuildCap(targets, {}).map((x) => x.status), ['planned', 'planned', 'planned', 'needs-confirmation', 'planned', 'planned'], '既定（state.maxBuilds が null）は全部');
	assert.deepEqual(applyBuildCap(targets, { maxBuilds: null }), targets);
	const capped = applyBuildCap(targets, { maxBuilds: 2 });
	assert.deepEqual(capped.filter((x) => x.status === 'planned').map((x) => x.id), ['b', 'c'], '報告の多い順に 2 本');
	assert.deepEqual(capped.filter((x) => x.status === 'deferred').map((x) => x.id), ['a', 'e', 'f']);
	assert.equal(capped.find((x) => x.id === 'd').status, 'needs-confirmation', '確認が必要なものは枠を使わない');
	assert.match(applyBuildCap(targets, { maxBuilds: 0, dryRun: true })[0].note, /試しの実行/);
});

test('持ち越し: 初めて見た時刻（firstSeenAt）は版が変わっても配れるまで引き継ぐ（2026-12-25）', () => {
	const prev = { 'A:ltn': { count: 1, firstSeenAt: '2026-12-20T04:14:00.000Z' } };
	const targets = [
		{ id: 'A:ltn', kind: 'A', flavor: 'ltn', status: 'needs-review', targetVersion: '2026.12.1-ltn.29309', servers: [], issues: [] },
		{ id: 'A:type4ny', kind: 'A', flavor: 'type4ny', status: 'failed', servers: [], issues: [], firstSeenAt: '2026-12-23T08:00:00.000Z' },
		{ id: 'C:new', kind: 'C', flavor: 'new', status: 'needs-confirmation', servers: [], issues: [] },
	];
	const out = nextUnfinished(prev, targets, 'r', '2026-12-25T04:00:00.000Z');
	assert.equal(out['A:ltn'].firstSeenAt, '2026-12-20T04:14:00.000Z');
	assert.equal(out['A:ltn'].count, 2, '確認の段の判断待ちも数える');
	assert.equal(out['A:type4ny'].firstSeenAt, '2026-12-23T08:00:00.000Z', 'collect で付けた時刻');
	assert.equal(out['C:new'].firstSeenAt, '2026-12-25T04:00:00.000Z', '無ければこの実行の時刻');
});

test('自動化が追いついていない: 初めて見てから 2 日（46 時間）以上配れていないものを報告の先頭に出す（回数ではなく経過で）', () => {
	const now = Date.parse('2026-12-25T04:20:00.000Z');
	const targets = [
		{ id: 'A:ltn', kind: 'A', flavor: 'ltn', status: 'needs-review', targetVersion: '2026.12.1-ltn.29309', servers: [{ host: 'live-theater.net' }], issues: [], firstSeenAt: '2026-12-23T04:14:00.000Z', review: { file: '/x/review-ltn.md', blockers: [] }, previousSkips: 0 },
		{ id: 'A:hanami', kind: 'A', flavor: 'hanami', status: 'needs-confirmation', targetVersion: 'v', servers: [], issues: [], firstSeenAt: '2026-12-24T04:14:00.000Z', note: 'n', previousSkips: 5 },
		{ id: 'A:io', kind: 'A', flavor: 'io', status: 'pushed', targetVersion: 'v', servers: [], issues: [], firstSeenAt: '2026-12-01T00:00:00.000Z' },
	];
	assert.deepEqual(staleTargets(targets, { now }).map((t) => t.flavor), ['ltn'], '1 日しかたっていない hanami は（回数が多くても）出さない。配ったものは出さない');
	const text = formatReport({ runId: 'r', since: 's', issues: [], targets }, { now });
	const lines = text.split('\n');
	assert.match(lines[0], /^\[variant-watch 要対応\]/);
	assert.match(lines[1], /^【自動化が追いついていない】.*1 件/);
	assert.match(lines[2], /ltn.*初めて見たのは .*（2 日前）.*確認の段（判断待ち）.*次の手: .*review-ltn\.md.*review ltn --approve/);
	assert.doesNotMatch(formatReport({ runId: 'r', since: 's', issues: [], targets: targets.slice(1) }, { now }), /要対応|追いついていない/);
});

test('次の手: 止める項目のある review はオーナーへ、失敗はログ、衝突は見本に合わせて continue', () => {
	assert.match(nextActionFor({ flavor: 'x', status: 'needs-review', review: { file: 'f.md', blockers: [{ why: 'ネイティブのバイナリ' }] } }), /オーナーが f\.md を読んで/);
	assert.match(nextActionFor({ flavor: 'x', status: 'failed' }, { runId: 'r1' }), /logs\/r1\/x\.log/);
	assert.match(nextActionFor({ flavor: 'x', status: 'conflict' }), /origin\/ririca-main-x/);
	assert.match(nextActionFor({ flavor: 'x', status: 'needs-confirmation', note: 'base がタグ' }), /base がタグ/);
});

test('確認の段で通した記録: ビルドまで進んだものだけ 2.0 にコミットする（失敗したもの・push していない控えの commit を記録しない）', () => {
	const op = (flavor) => ({ file: 'script/variant-watch/reviewed-bases.json', path: ['entries'], key: 'commit', value: { flavor, commit: 'a'.repeat(40) } });
	const state = {
		reviewOps: [op('ltn'), op('hanami'), op('type4ny')],
		targets: [
			{ flavor: 'ltn', snapshot: { from: 'tarball' }, status: 'failed' },
			{ flavor: 'hanami', status: 'failed' },
			{ flavor: 'type4ny', snapshot: { from: 'tree' }, status: 'pushed' },
		],
	};
	assert.deepEqual(keptReviewOps(state).map((o) => o.value.flavor), ['type4ny']);
});

test('12-30 narikiri: base が fork のタグの新しい fork は、flavors.json にタグの名前と取り方の notes を書く（azkey と同じ書き方）', () => {
	const t = {
		kind: 'C', flavor: 'narikiri', base: '2026.12.1-narikiri.6', targetVersion: '2026.12.1-narikiri.6', versionRule: '-narikiri([.+\\d-]|$)', repositoryRule: null,
		servers: [{ host: 'n-kaiwai.work', version: '2026.12.1-narikiri.6', repositoryUrl: 'https://github.com/kokoisan/misskey-narikiri/tree/2026.12.1-narikiri.2' }],
		baseTag: { tag: '2026.12.1-narikiri.6', remote: 'narikiri', url: 'https://github.com/kokoisan/misskey-narikiri' },
	};
	const flavor = opsForTarget(t).find((o) => o.file === 'script/flavors.json').value;
	assert.equal(flavor.base, '2026.12.1-narikiri.6');
	assert.match(flavor.notes, /kokoisan\/misskey-narikiri（n-kaiwai\.work）。ベースは fork のタグ（misskey\/ にリモート narikiri = https:\/\/github\.com\/kokoisan\/misskey-narikiri\.git が要る/);
	// ブランチの fork は今までどおり notes を書かない
	const branch = opsForTarget({ ...t, base: 'narikiri/main', baseTag: null }).find((o) => o.file === 'script/flavors.json').value;
	assert.deepEqual(branch, { flavor: 'narikiri', base: 'narikiri/main' });
});

test('Sentry の版は、サーバーごとに一番新しいものを使う', () => {
	assert.equal(latestReported(['2026.12.0-pie-3.7.3', '2026.12.0-pie-3.7.10', null, '2026.11.1-pie-3.7.3']), '2026.12.0-pie-3.7.10');
	assert.equal(latestReported([null]), null);
	assert.equal(latestReported(undefined), null);
});

test('2027-01-01 azkey: base がタグの作り直しでタグを替えたら、flavors.json の base も替え、報告・コミットに書く', () => {
	const t = {
		kind: 'A', flavor: 'azkey', base: '2026.12.1-azk.2', targetVersion: '2026.12.1-azk.2', servers: [{ host: 'azkey.azuki.blue', version: '2026.12.1-azk.2' }],
		retarget: { from: '2026.12.1-azk.1', to: '2026.12.1-azk.2', remote: 'azkey', commit: 'a'.repeat(40), by: 'name' },
	};
	assert.deepEqual(opsForTarget(t), [{ file: 'script/flavors.json', path: ['flavors'], key: 'flavor', update: { id: 'azkey', field: 'base', from: '2026.12.1-azk.1', to: '2026.12.1-azk.2' } }]);
	assert.equal(baseChangeText(t), '、base のタグ 2026.12.1-azk.1 → 2026.12.1-azk.2');
	assert.match(baseChangeText({ ...t, retarget: { ...t.retarget, by: 'version' } }), /package\.json の version で選んだ/);
	// タグが同じまま（サーバーの版が今のタグと同じ）・タグでない作り直しは、データを変えない
	assert.deepEqual(opsForTarget({ ...t, retarget: { ...t.retarget, to: '2026.12.1-azk.1' } }), []);
	assert.deepEqual(opsForTarget({ ...t, retarget: undefined }), []);
	assert.equal(baseChangeText({ ...t, retarget: undefined }), '');
});

test('2027-01-01 azkey: collect の retargetTagBase（タグを替える・remote が分からない・通信の失敗・タグが無い）', async (t) => {
	const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
	const { tmpdir } = await import('node:os');
	const { join } = await import('node:path');
	const { execFileSync } = await import('node:child_process');
	const { retargetTagBase } = await import('../../script/variant-watch/lib/pipeline.mjs');
	const root = mkdtempSync(join(tmpdir(), 'vw-retarget-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
	const g = (dir, ...args) => execFileSync('git', args, { cwd: dir, env, encoding: 'utf-8' }).trim();
	const fork = join(root, 'fork');
	const misskey = join(root, 'misskey');
	for (const d of [fork, misskey]) g(root, 'init', '-q', '-b', 'main', d);
	for (const v of ['2026.12.1-azk.1', '2026.12.1-azk.2']) {
		writeFileSync(join(fork, 'package.json'), JSON.stringify({ version: v }));
		g(fork, 'add', 'package.json');
		g(fork, 'commit', '-q', '-m', v);
		g(fork, 'tag', v);
	}
	const a2 = g(fork, 'rev-parse', 'HEAD');
	g(misskey, 'commit', '-q', '--allow-empty', '-m', 'x');
	const out = { id: 'A:azkey', kind: 'A', flavor: 'azkey', targetVersion: '2026.12.1-azk.2', servers: [{ host: 'azkey.azuki.blue', version: '2026.12.1-azk.2', repositoryUrl: null }], status: 'planned' };
	const entry = { flavor: 'azkey', base: '2026.12.1-azk.1' };
	// remote が無い
	const none = retargetTagBase(out, { misskey, entry, base: entry.base });
	assert.equal(none.status, 'needs-confirmation');
	assert.match(none.note, /remote が分からない/);
	// 通信の失敗は「失敗」（次の実行でやり直す）
	g(misskey, 'remote', 'add', 'azkey', join(root, 'no-such-repo'));
	assert.equal(retargetTagBase(out, { misskey, entry, base: entry.base }).status, 'failed');
	g(misskey, 'remote', 'set-url', 'azkey', fork);
	// サーバーの版のタグに替える
	const ok = retargetTagBase(out, { misskey, entry, base: entry.base });
	assert.equal(ok.status, 'planned');
	assert.equal(ok.base, '2026.12.1-azk.2');
	assert.deepEqual(ok.retarget, { from: '2026.12.1-azk.1', to: '2026.12.1-azk.2', remote: 'azkey', commit: a2, by: 'name' });
	// 当たるタグが無ければ確認が必要
	const missing = retargetTagBase({ ...out, targetVersion: '2026.12.1-azk.3' }, { misskey, entry, base: entry.base });
	assert.equal(missing.status, 'needs-confirmation');
	assert.match(missing.note, /サーバーの版（2026\.12\.1-azk\.3）に当たるタグが fork（azkey）に無い/);
});

test('2027-01-01 azkey: base を fork のタグに固定した variant は、配っている版より古いサーバーのために古いタグへ戻さない（記録だけ）', async () => {
	const { classifyServer } = await import('../../script/variant-watch/lib/classify.mjs');
	const ctx = {
		rules: [{ match: '-azk\\.', variant: 'azkey' }, { match: '-juice', variant: 'juice' }],
		flavors: [{ flavor: 'azkey', base: '2026.12.1-azk.2' }, { flavor: 'juice', base: 'juice/main' }, { flavor: '2026.12.1', base: '2026.12.1' }],
		catalog: { azkey: '2026.12.1-azk.2-ririca.0', juice: '2026.12.1-juice.3-ririca.0' },
		ignore: [],
	};
	const old = classifyServer({ host: 'old.example', meta: { version: '2026.12.1-azk.1' } }, ctx);
	assert.equal(old.kind, 'E');
	assert.match(old.reason, /古いタグに戻さない/);
	assert.equal(classifyServer({ host: 'new.example', meta: { version: '2026.12.1-azk.3' } }, ctx).kind, 'A', '新しい版は作り直す');
	assert.equal(classifyServer({ host: 'j.example', meta: { version: '2026.12.1-juice.2' } }, ctx).kind, 'A', 'base がブランチの variant は今までどおり');
	// 試験版を配っているとき、正式版に上がったサーバーは作り直す（文字列の比べ方では正式版が古く見える）
	const rc = { ...ctx, catalog: { ...ctx.catalog, azkey: '2026.12.1-azk.3-rc.1-ririca.0' } };
	assert.equal(classifyServer({ host: 'rc.example', meta: { version: '2026.12.1-azk.3' } }, rc).kind, 'A');
	assert.equal(classifyServer({ host: 'rc.example', meta: { version: '2026.12.1-azk.2' } }, rc).kind, 'E');
	const { isNewerRelease } = await import('../../script/variant-watch/lib/classify.mjs');
	assert.equal(isNewerRelease('4.18.0', '4.18.0-beta.1'), true);
	assert.equal(isNewerRelease('4.18.0-beta.1', '4.18.0'), false);
	assert.equal(isNewerRelease('4.18.0-beta.2', '4.18.0-beta.1'), true);
	assert.equal(isNewerRelease('4.17.0', '4.18.0-beta.1'), false);
});
