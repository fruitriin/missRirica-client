// variant の判定を表（script/variant-rules.json）に移しても、期待どおりに判定されることを確かめる。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hasQuirk, recommendVariant, variantLabelsFromRules } from '../../src/shell/variant-select.js';
import { variantLabelRows } from '../../script/lib/variant-labels.mjs';

const table = JSON.parse(readFileSync(new URL('../../script/variant-rules.json', import.meta.url), 'utf-8'));

// 2026-12-04 時点で同梱している 12 variant
const ALL = ['2026.10.1', '2026.11.1', '2026.3.2', '2026.5.4', '2026.6.0', '2026.7.0', '2026.9.1',
	'anatawa12', 'io', 'mistems', 'taiyme', 'tempura'];

// 表に移す前の launcher.js の recommendVariant（2.0 の ec3dfbf460 時点）を写したもの。比べるためだけに置く。
// 規則に当たった fork が選べないときの行き先だけは、2026-12-18 に「本家の最新」から「サーバーの版に近い本家の版」へ直したので合わせてある
function legacyRecommendVariant(versionString, variants) {
	const names = Object.keys(variants);
	const upstream = names.filter((n) => /^\d{4}\./.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
	const latestUpstream = upstream.at(-1) ?? null;
	if (typeof versionString !== 'string' || versionString === '') return latestUpstream;
	const forkOrNearest = (fork) => (names.includes(fork) ? fork : nearestOf(versionString, upstream, latestUpstream));
	if (versionString.includes('MISTEMS')) return forkOrNearest('mistems');
	if (/-(io|mhq)[.\d-]/.test(versionString) || /-(io|mhq)$/.test(versionString)) return forkOrNearest('io');
	if (versionString.includes('-tempura')) return forkOrNearest('tempura');
	if (versionString.includes('-vrtl')) return forkOrNearest('anatawa12');
	return nearestOf(versionString, upstream, latestUpstream);
}

function nearestOf(versionString, upstream, latestUpstream) {
	const parse = (v) => (v.match(/^(\d+)\.(\d+)\.(\d+)/) ?? []).slice(1, 4).map(Number);
	const target = parse(versionString);
	if (target.length !== 3 || upstream.length === 0) return latestUpstream;
	// 近い版の測り方だけは、2026-12-05 に通しの月数の差（同じ月ならパッチの差、同点なら古い方）へ直したので合わせてある。
	// このテストが見るのは「判定の表に移しても結果が変わらないこと」
	const months = (v) => v[0] * 12 + v[1];
	let best = latestUpstream;
	let bestMonth = Infinity;
	let bestPatch = Infinity;
	for (const name of upstream) {
		const own = parse(name);
		if (own.length !== 3) continue;
		const monthDiff = Math.abs(months(own) - months(target));
		const patchDiff = monthDiff === 0 ? Math.abs(own[2] - target[2]) : 0;
		if (monthDiff < bestMonth || (monthDiff === bestMonth && patchDiff < bestPatch)) {
			bestMonth = monthDiff; bestPatch = patchDiff; best = name;
		}
	}
	return best;
}

// 実在するサーバーの版の形と、境界の値
const VERSIONS = [
	undefined, null, '', 'garbage',
	'2026.11.1', '2026.11.0', '2026.12.0', '2026.10.1', '2026.9.0', '2026.8.0', '2026.7.0', '2026.6.0', '2026.5.4',
	'2026.4.0', '2026.3.2', '2026.1.0', '2025.12.2', '2027.1.0',
	'2026.12.0-alpha.2-MISTEMS.125', '2026.11.1-MISTEMS.120',
	'2026.7.0-mhq.3j', '2026.7.0-mhq.3i', '2025.4.0-io.5f', '2025.4.0-io', '2026.7.0-mhq', '2026.7.0-iox',
	'2026.11.1-tempura-2.0.27-dev', '2026.11.1-tempura-2.0.28-dev',
	'2026.11.1-vrtl.1', '2026.11.1-beta.3', '2026.11.1-rc.1',
];

const subsets = [
	ALL,
	['2026.11.1', 'mistems'],
	['2026.11.1'],
	['2026.3.2', '2026.7.0', 'io'],
	['2026.3.2', '2026.11.1', 'mistems'],
	['mistems', 'tempura'],
	[],
];

test('12 variant の判定が表に移す前と同じ', () => {
	for (const names of subsets) {
		const variants = Object.fromEntries(names.map((n) => [n, {}]));
		for (const v of VERSIONS) {
			assert.equal(recommendVariant(v, table.rules, names), legacyRecommendVariant(v, variants), `version=${v} names=${names.join(',')}`);
		}
	}
});

test('代表的なサーバーの版で期待どおりの variant を選ぶ', () => {
	assert.equal(recommendVariant('2026.12.0-alpha.2-MISTEMS.125', table.rules, ALL), 'mistems');
	assert.equal(recommendVariant('2026.7.0-mhq.3j', table.rules, ALL), 'io');
	assert.equal(recommendVariant('2026.11.1-tempura-2.0.28-dev', table.rules, ALL), 'tempura');
	assert.equal(recommendVariant('2026.11.1-vrtl.1', table.rules, ALL), 'anatawa12');
	assert.equal(recommendVariant('2026.10.0', table.rules, ALL), '2026.10.1');
	assert.equal(recommendVariant(null, table.rules, ALL), '2026.11.1');
});

test('近い版は通しの月数で比べる（年をまたいでも誤らない）', () => {
	// 以前の「年の差×10000＋月の差×100＋…」では、どれも 2026.11.1 を選んでいた
	assert.equal(recommendVariant('2024.11.0', table.rules, ALL), '2026.3.2');
	assert.equal(recommendVariant('2025.12.2', table.rules, ALL), '2026.3.2');
	assert.equal(recommendVariant('2025.4.1', table.rules, ALL), '2026.3.2');
	assert.equal(recommendVariant('2027.1.0', table.rules, ALL), '2026.11.1');
	assert.equal(recommendVariant('2026.12.0', table.rules, ALL), '2026.11.1');
	assert.equal(recommendVariant('2026.6.3', table.rules, ALL), '2026.6.0');
});

test('近い版が同点なら古い方を選ぶ', () => {
	// 2026.4 は 2026.3.2 と 2026.5.4 から 1 か月ずつ、2026.8 は 2026.7.0 と 2026.9.1 から 1 か月ずつ
	assert.equal(recommendVariant('2026.4.0', table.rules, ALL), '2026.3.2');
	assert.equal(recommendVariant('2026.8.9', table.rules, ALL), '2026.7.0');
	// 同じ月の版が 2 つあれば、パッチの近い方、同点なら古い方
	assert.equal(recommendVariant('2026.11.2', table.rules, ['2026.11.0', '2026.11.3']), '2026.11.3');
	assert.equal(recommendVariant('2026.11.1', table.rules, ['2026.11.0', '2026.11.2']), '2026.11.0');
});

test('やみすきー（yami.ski）の版で yami を選ぶ', () => {
	assert.equal(recommendVariant('2026.11.1-yami-1.9.41', table.rules, [...ALL, 'yami']), 'yami');
	// 同梱に無ければサーバーの版に近い本家の版
	assert.equal(recommendVariant('2026.11.1-yami-1.9.41', table.rules, ALL), '2026.11.1');
});

test('シュリンピア（mk.shrimpia.network）の版で shrimpia を選ぶ', () => {
	const names = [...ALL, 'yami', 'shrimpia'];
	assert.equal(recommendVariant('2026.11.1.sh-1', table.rules, names), 'shrimpia');
	assert.equal(recommendVariant('2026.7.0-sh.1', table.rules, names), 'shrimpia');
	// 同梱に無ければサーバーの版に近い本家の版
	assert.equal(recommendVariant('2026.11.1.sh-1', table.rules, ALL), '2026.11.1');
	assert.equal(recommendVariant('2026.7.0-sh.1', table.rules, ALL), '2026.7.0');
	// 本家の版や他の fork の版は巻き込まない
	assert.equal(recommendVariant('2026.11.1', table.rules, names), '2026.11.1');
	assert.equal(recommendVariant('2026.11.1-yami-1.9.41', table.rules, names), 'yami');
});

test('Maniakey Homes（maniakey.homes）の版で maniakey を選ぶ', () => {
	const names = [...ALL, 'yami', 'shrimpia', 'maniakey'];
	assert.equal(recommendVariant('2026.9.1-MA', table.rules, names), 'maniakey');
	assert.equal(recommendVariant('2026.10.0-MA.1', table.rules, names), 'maniakey');
	// 同梱に無ければサーバーの版に近い本家の版（2026-12-18 までは本家の最新の 2026.11.1）
	assert.equal(recommendVariant('2026.9.1-MA', table.rules, ALL), '2026.9.1');
	// 本家の版や他の fork の版は巻き込まない
	assert.equal(recommendVariant('2026.9.1', table.rules, names), '2026.9.1');
	assert.equal(recommendVariant('2026.11.1-MAIN', table.rules, names), '2026.11.1');
	assert.equal(recommendVariant('2026.11.1.sh-1', table.rules, names), 'shrimpia');
});

test('2026-12-06 に足した fork 10 本と io の新しい版の文字列を選ぶ', () => {
	const forks = ['nijimiss', 'ikaskey', 'mashiro', 'hanami', 'juice', 'kakurega', 'kinel', 'pie', 'voskey', 'design', 'io'];
	const names = [...ALL, 'yami', 'shrimpia', 'maniakey', ...forks];
	const cases = [
		['2025.4.1-nijimiss.7', 'nijimiss'],
		['2026.7.0-nijimiss.1-3c4e5da419', 'nijimiss'],
		['2026.10.1-ikaskey', 'ikaskey'],
		['2026.11.0-mashiro.9', 'mashiro'],
		['2026.11.1-hanami.1', 'hanami'],
		['2026.11.1-juice+5.1', 'juice'],
		['2026.11.1-kakurega.1.45.1', 'kakurega'],
		['2026.12.0-kakurega.1.45.1', 'kakurega'],
		['2026.11.1-kinel.1', 'kinel'],
		['2026.11.1-pie-3.7.3', 'pie'],
		['2026.11.1-voskey', 'voskey'],
		['2026.11.1.md-2.3', 'design'],
		['2026.7.0-io.3r-a65dea9cc7', 'io'],
		['2026.7.0-mhq.3r', 'io'],
	];
	for (const [version, expected] of cases) {
		assert.equal(recommendVariant(version, table.rules, names), expected, version);
	}
	// 本家の版は巻き込まない
	assert.equal(recommendVariant('2026.11.1', table.rules, names), '2026.11.1');
});

test('表に行を足すだけで新しい fork を選べる', () => {
	const rules = [...table.rules, { match: '-newfork', variant: 'newfork' }];
	assert.equal(recommendVariant('2026.11.1-newfork.1', rules, [...ALL, 'newfork']), 'newfork');
	// 同梱に無ければサーバーの版に近い本家の版
	assert.equal(recommendVariant('2026.11.1-newfork.1', rules, ALL), '2026.11.1');
	assert.equal(recommendVariant('2026.5.0-newfork.1', rules, ALL), '2026.5.4');
});

test('壊れた行は飛ばす', () => {
	const rules = [{ match: '(', variant: 'mistems' }, { variant: 'io' }, ...table.rules];
	assert.equal(recommendVariant('2026.12.0-MISTEMS.1', rules, ALL), 'mistems');
	assert.equal(recommendVariant('2026.10.0', undefined, ALL), '2026.10.1');
});

test('手当ての印は tempura にだけ付いている', () => {
	assert.deepEqual(Object.keys(table.quirks), ['tempura']);
	assert.equal(hasQuirk({ quirks: table.quirks.tempura }, 'dom-content-loaded'), true);
	assert.equal(hasQuirk({}, 'dom-content-loaded'), false);
});

test('版の不一致の判定: ハッシュと io / mhq の違いは同じ版とみなす', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	assert.equal(sameServerVersion('2026.7.0-io.3k-dfdb2e4ee2', '2026.7.0-mhq.3k'), true);
	assert.equal(sameServerVersion('2026.7.0-io.3j-1cd1657d04', '2026.7.0-mhq.3k'), false);
	assert.equal(sameServerVersion('2026.11.1', '2026.11.1'), true);
	assert.equal(sameServerVersion('2026.12.4+05cb07', '2026.11.1'), false);
	assert.equal(sameServerVersion('2026.11.1+abc1234', '2026.11.1'), true);
	assert.equal(sameServerVersion('2026.12.0-alpha.2-MISTEMS.125', '2026.12.0-alpha.2-MISTEMS.125'), true);
	assert.equal(sameServerVersion('', '2026.11.1'), false);
});

test('2026-12-07 に足した fork 5 本（inokashiraskey・haibala・square・mewl・signalsky）の版の文字列を選ぶ', () => {
	const forks = ['inokashiraskey', 'haibala', 'square', 'mewl', 'signalsky'];
	const names = [...ALL, 'yami', 'shrimpia', 'maniakey', 'nijimiss', 'hanami', 'design', ...forks];
	const cases = [
		['2026.11.1-inokashiraskey.1', 'inokashiraskey'],
		['2025.12.2-haibala', 'haibala'],
		['2025.12.2-haibala.1', 'haibala'],
		['2026.11.0-square.0', 'square'],
		['2026.11.1-square.0', 'square'],
		['2026.11.1-mewl.4', 'mewl'],
		['2026.11.1-mewl.0', 'mewl'],
		['2025-9.0-Fix0', 'signalsky'],
		['2025-3.0-Fix2', 'signalsky'],
	];
	for (const [version, expected] of cases) {
		assert.equal(recommendVariant(version, table.rules, names), expected, version);
	}
	// 既存の fork と本家の版は巻き込まない
	assert.equal(recommendVariant('2026.11.1', table.rules, names), '2026.11.1');
	assert.equal(recommendVariant('2026.11.1-hanami.29936+2b22843f33', table.rules, names), 'hanami');
	assert.equal(recommendVariant('2026.11.1.md-2.3', table.rules, names), 'design');
	// 同梱に無ければサーバーの版に近い本家の版（2026-12-18 までは本家の最新の 2026.11.1）
	assert.equal(recommendVariant('2025-9.0-Fix0', table.rules, ALL), '2026.3.2');
});

test('「年-月.パッチ」の形の版も近い版の判定で年.月.パッチとして読む', () => {
	// 以前は読めずに本家の最新（2026.11.1）へ倒れていた
	assert.equal(recommendVariant('2025-9.0', table.rules, ALL), '2026.3.2');
	assert.equal(recommendVariant('2026-6.0-beta', table.rules, ALL), '2026.6.0');
	assert.equal(recommendVariant('2026-10.1', table.rules, ALL), '2026.10.1');
	// 近い版に 2025.9 があればそれを選ぶ
	assert.equal(recommendVariant('2025-9.0', table.rules, ['2025.9.0', '2026.11.1']), '2025.9.0');
});

test('版の不一致の判定: hanami はハッシュを外した -hanami.<コミット数> で比べる', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	// シェルは variant の版（2026.11.1-hanami.29936-ririca.0）から -ririca.N 以降を外して比べる
	assert.equal(sameServerVersion('2026.11.1-hanami.29936+2b22843f33', '2026.11.1-hanami.29936'), true);
	assert.equal(sameServerVersion('2026.11.1-hanami.29937+0b09be98b5', '2026.11.1-hanami.29936'), false);
	assert.equal(sameServerVersion('2025-9.0-Fix0', '2025-9.0-Fix0'), true);
	assert.equal(sameServerVersion('2025.12.2-haibala', '2025.12.2-haibala'), true);
});

// build-shell が ririca-assets.json に書く形（版の規則の後ろに、match の無いリポジトリの規則）
const shipped = [
	...table.rules.map(({ match, variant }) => ({ match, variant })),
	...table.repositoryRules.map(({ repository, version, variant, first }) => ({ repository, ...(version != null ? { version } : {}), variant, ...(first === true ? { first } : {}) })),
];
const TAIYME_REPO = 'https://github.com/taiyme/misskey';
const VRTL_REPO = 'https://github.com/anatawa12/misskey/tree/vmimi-relay-timeline-releases?tab=readme-ov-file#vmimi-relay-timeline';

test('2026-12-07: 版で見分けられない fork を repositoryUrl で選ぶ（submarin.online の taiyme・resonite.love の vrtl）', () => {
	assert.equal(recommendVariant('2026.3.2', shipped, ALL, TAIYME_REPO), 'taiyme');
	assert.equal(recommendVariant('2026.3.2', shipped, ALL, 'https://GitHub.com/taiyme/misskey.git'), 'taiyme');
	assert.equal(recommendVariant('2026.11.1-resonite-love.16', shipped, ALL, VRTL_REPO), 'anatawa12');
	// repositoryUrl が無い・本家のままなら、今までどおり近い本家の版
	assert.equal(recommendVariant('2026.3.2', shipped, ALL), '2026.3.2');
	assert.equal(recommendVariant('2026.3.2', shipped, ALL, 'https://github.com/misskey-dev/misskey'), '2026.3.2');
	// 名前が前方一致するだけの別リポジトリには当てない
	assert.equal(recommendVariant('2026.3.2', shipped, ALL, 'https://github.com/taiyme/misskey-fork'), '2026.3.2');
});

test('2026-12-07: リポジトリの規則は版の条件に合うときだけ当て、版の規則を先に見る', () => {
	// taiyme の古い版（2024.10.1-taiyme.3）に 2026.3.2 の taiyme を当てない
	assert.equal(recommendVariant('2024.10.1-taiyme.3', shipped, ALL, TAIYME_REPO), '2026.3.2');
	assert.equal(recommendVariant('2026.2.0', shipped, ALL, TAIYME_REPO), '2026.3.2');
	// 2026.3 より新しい taiyme には当てる（2026-12-18 まで 2026.3 系だけに当てていた。B）
	assert.equal(recommendVariant('2026.11.1', shipped, ALL, TAIYME_REPO), 'taiyme');
	// 版の規則が当たれば、repositoryUrl が何でも版の規則が勝つ（MISTEMS がリポジトリを taiyme と書いていても mistems）
	assert.equal(recommendVariant('2026.12.0-alpha.2-MISTEMS.125', shipped, ALL, TAIYME_REPO), 'mistems');
	// 選べる variant に無ければ次へ進む（本家の最新ではなく近い本家の版）
	assert.equal(recommendVariant('2026.3.2', shipped, ALL.filter((n) => n !== 'taiyme'), TAIYME_REPO), '2026.3.2');
	// 壊れた正規表現の行は飛ばす
	assert.equal(recommendVariant('2026.3.2', [{ repository: '(', variant: 'taiyme' }], ALL, TAIYME_REPO), '2026.3.2');
});

test('2026-12-07: 古いシェルの判定（match の行だけを見る）は、リポジトリの規則の行を読み飛ばす', () => {
	// 2.0.2・2.0.3 の同梱シェルの recommendVariant は match の無い行を ruleRegExp で null にして飛ばす。
	// repositoryUrl を渡さない呼び方（古いシェルと同じ）では結果が変わらないことを確かめる
	for (const v of ['2026.3.2', '2026.11.1', '2024.10.1-taiyme.3', '2026.11.1-resonite-love.16']) {
		assert.equal(recommendVariant(v, shipped, ALL), recommendVariant(v, table.rules, ALL), v);
	}
});

test('2026-12-08: 本家 2025.12.2 の variant（misskey.cloud）を近い版として選ぶ', () => {
	const names = [...ALL, '2025.12.2'];
	// misskey.cloud は 2025.12.2。repositoryUrl は fedibird/misskey だが規則は無いので、本家の近い版で選ぶ
	assert.equal(recommendVariant('2025.12.2', shipped, names, 'https://github.com/fedibird/misskey'), '2025.12.2');
	assert.equal(recommendVariant('2025.12.2', table.rules, names), '2025.12.2');
	assert.equal(recommendVariant('2025.12.0', table.rules, names), '2025.12.2');
	// 2026.1 は 2025.12 から 1 か月・2026.3 から 2 か月。2026.2 は 2026.3 から 1 か月
	assert.equal(recommendVariant('2026.1.0', table.rules, names), '2025.12.2');
	assert.equal(recommendVariant('2026.2.0', table.rules, names), '2026.3.2');
	// 2026.3.2 より古い版は 2025.12.2 へ（以前は 2026.3.2 に落ちていた）
	assert.equal(recommendVariant('2024.11.0', table.rules, names), '2025.12.2');
	assert.equal(recommendVariant('2025.4.1', table.rules, names), '2025.12.2');
	// 同梱に無い端末（2.0.4 のストア版など、OTA を取れていないとき）は今までどおり 2026.3.2
	assert.equal(recommendVariant('2025.12.2', table.rules, ALL), '2026.3.2');
});

test('2026-12-10: もげすきー（digitalsp/misskey-for-moge）の版の文字列で mogestudio を選ぶ', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	const names = [...ALL, '2025.12.2', 'signalsky', 'mogestudio'];
	assert.equal(recommendVariant('2026.10.0-mogestudio-v1.0.6', table.rules, names), 'mogestudio');
	assert.equal(recommendVariant('2026.10.0-mogestudio-v1.0.6', shipped, names, 'https://github.com/digitalsp/misskey-for-moge'), 'mogestudio');
	assert.equal(recommendVariant('2026.11.1-mogestudio-v1.0.7', table.rules, names), 'mogestudio');
	// 同梱に無ければサーバーの版に近い本家の版（2026-12-10〜12-18 は本家の最新の 2026.11.1 だった）
	assert.equal(recommendVariant('2026.10.0-mogestudio-v1.0.6', table.rules, ALL), '2026.10.1');
	// 本家の版は巻き込まない
	assert.equal(recommendVariant('2026.10.0', table.rules, names), '2026.10.1');
	// variant の版（-ririca.N を外したもの）とサーバーの版が同じなら不一致にしない
	assert.equal(sameServerVersion('2026.10.0-mogestudio-v1.0.6', '2026.10.0-mogestudio-v1.0.6'), true);
	assert.equal(sameServerVersion('2026.10.0-mogestudio-v1.0.7', '2026.10.0-mogestudio-v1.0.6'), false);
});

test('2026-12-13: 本家 2026.12.0 の variant があれば 2026.12.0 のサーバーはそれを選ぶ', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	const names = [...ALL, '2025.12.2', '2026.12.0'];
	// misskey.bakedmochacha.net・lokyoski.casacamelia.xyz・misskey.t1nyb0x.cloud・mi.lapiskey.xyz など
	assert.equal(recommendVariant('2026.12.0', table.rules, names), '2026.12.0');
	assert.equal(recommendVariant('2026.12.0', shipped, names, 'https://github.com/misskey-dev/misskey'), '2026.12.0');
	assert.equal(recommendVariant('2026.12.3', table.rules, names), '2026.12.0');
	assert.equal(recommendVariant('2027.1.0', table.rules, names), '2026.12.0');
	// 2026.11 系のサーバーは今までどおり 2026.11.1
	assert.equal(recommendVariant('2026.11.1', table.rules, names), '2026.11.1');
	assert.equal(recommendVariant('2026.11.0', table.rules, names), '2026.11.1');
	// 2026.12.0 を名乗る fork は fork の variant（tempura 2.0.30・MISTEMS）
	assert.equal(recommendVariant('2026.12.0-tempura-2.0.30', table.rules, names), 'tempura');
	assert.equal(recommendVariant('2026.12.0-alpha.2-MISTEMS.125', table.rules, names), 'mistems');
	// 2026.12.0 を取れていない端末（同梱 3 本のストア版など）は今までどおり 2026.11.1
	assert.equal(recommendVariant('2026.12.0', table.rules, ['2026.11.1', 'io', 'mistems']), '2026.11.1');
	assert.equal(sameServerVersion('2026.12.0', '2026.12.0'), true);
});

test('2026-12-13: io の新しい版（サーバー io.3t・io/main mhq.3u）も io を選ぶ', () => {
	assert.equal(recommendVariant('2026.7.0-io.3t-4cfccf6d7c', table.rules, ALL), 'io');
	assert.equal(recommendVariant('2026.7.0-mhq.3u', table.rules, ALL), 'io');
});

test('2026-12-14: io の新しい版（サーバー io.3v・io/main mhq.3v）も io を選び、同じ版として扱う', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	assert.equal(recommendVariant('2026.7.0-io.3v-205d83aa94', table.rules, ALL), 'io');
	assert.equal(sameServerVersion('2026.7.0-io.3v-205d83aa94', '2026.7.0-mhq.3v'), true);
	assert.equal(sameServerVersion('2026.7.0-io.3v-205d83aa94', '2026.7.0-mhq.3u'), false);
});

test('2026-12-16: io の新しい版（サーバー io.3w・io/main mhq.3w）も io を選び、同じ版として扱う', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	assert.equal(recommendVariant('2026.7.0-io.3w-c5ba2aad8a', table.rules, ALL), 'io');
	assert.equal(sameServerVersion('2026.7.0-io.3w-c5ba2aad8a', '2026.7.0-mhq.3w'), true);
	assert.equal(sameServerVersion('2026.7.0-io.3w-c5ba2aad8a', '2026.7.0-mhq.3v'), false);
});

test('2026-12-14: azkey（azuki774/azkey）の版の文字列で azkey を選ぶ', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	const names = [...ALL, '2025.12.2', '2026.12.0', 'mogestudio', 'azkey'];
	// azkey.azuki.blue（あずきインターネット）
	assert.equal(recommendVariant('2026.12.0-azk.1', table.rules, names), 'azkey');
	assert.equal(recommendVariant('2026.12.0-azk.1', shipped, names, 'https://github.com/azuki774/azkey'), 'azkey');
	assert.equal(recommendVariant('2027.1.0-azk.2', table.rules, names), 'azkey');
	// 同梱に無ければサーバーの版に近い本家の版
	assert.equal(recommendVariant('2026.12.0-azk.1', table.rules, ['2026.11.1', 'io', 'mistems']), '2026.11.1');
	assert.equal(recommendVariant('2026.12.0-azk.1', table.rules, ['2026.3.2', '2026.11.1', '2026.12.0', 'io', 'mistems']), '2026.12.0');
	// 本家の版は巻き込まない
	assert.equal(recommendVariant('2026.12.0', table.rules, names), '2026.12.0');
	assert.equal(sameServerVersion('2026.12.0-azk.1', '2026.12.0-azk.1'), true);
	assert.equal(sameServerVersion('2026.12.0-azk.2', '2026.12.0-azk.1'), false);
});

test('2026-12-16: すしすきー（mendakon/sushiski）の「+sushi.」の版で sushi を選び、fork の版まで比べる', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	const names = [...ALL, '2025.12.2', '2026.12.0', 'azkey', 'sushi', 'nala'];
	// sushi.ski（版の接尾辞が「-」ではなく「+sushi.」）
	assert.equal(recommendVariant('2026.11.0+sushi.1.1.2', table.rules, names), 'sushi');
	assert.equal(recommendVariant('2026.11.0+sushi.1.1.2', shipped, names, 'https://github.com/mendakon/sushiski'), 'sushi');
	assert.equal(recommendVariant('2026.12.0+sushi.1.2.0', table.rules, names), 'sushi');
	// 同梱に無ければサーバーの版に近い本家の版（本家 2026.12.0 があっても、2026.11.0 に近い 2026.11.1）
	assert.equal(recommendVariant('2026.11.0+sushi.1.1.2', table.rules, ['2026.11.1', 'io', 'mistems']), '2026.11.1');
	assert.equal(recommendVariant('2026.11.0+sushi.1.1.2', table.rules, ['2026.11.1', '2026.12.0', 'io', 'mistems']), '2026.11.1');
	// 本家の版・ハッシュ付きの本家の版は巻き込まない
	assert.equal(recommendVariant('2026.11.0', table.rules, names), '2026.11.1');
	assert.equal(recommendVariant('2026.12.4+05cb07', table.rules, names), '2026.12.0');
	// 「+」の後ろが fork の版なら外さずに比べる（sushi が上がったら不一致として知らせる）
	assert.equal(sameServerVersion('2026.11.0+sushi.1.1.2', '2026.11.0+sushi.1.1.2'), true);
	assert.equal(sameServerVersion('2026.11.0+sushi.1.1.3', '2026.11.0+sushi.1.1.2'), false);
	assert.equal(sameServerVersion('2026.11.0', '2026.11.0+sushi.1.1.2'), false);
	assert.equal(sameServerVersion('2026.11.1-juice+5.1', '2026.11.1-juice+5.1'), true);
	assert.equal(sameServerVersion('2026.11.1-juice+5.2', '2026.11.1-juice+5.1'), false);
	// 「+」の後ろがコミットのハッシュなら今までどおり外す
	assert.equal(sameServerVersion('2026.11.1+abc1234', '2026.11.1'), true);
	assert.equal(sameServerVersion('2026.11.1-hanami.29936+2b22843f33', '2026.11.1-hanami.29936'), true);
});

test('2026-12-16: ナーラ公苑内放牧地（t1nyb0x/misskey の nala）の版で nala を選ぶ', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	const names = [...ALL, '2025.12.2', '2026.12.0', 'azkey', 'sushi', 'nala'];
	// misskey.t1nyb0x.cloud
	assert.equal(recommendVariant('2026.12.0-nala.1', table.rules, names), 'nala');
	assert.equal(recommendVariant('2026.12.0-nala.1', shipped, names, 'https://github.com/t1nyb0x/misskey'), 'nala');
	assert.equal(recommendVariant('2027.1.0-nala.2', table.rules, names), 'nala');
	// 同梱に無ければサーバーの版に近い本家の版（その間に OTA で nala を取る）
	assert.equal(recommendVariant('2026.12.0-nala.1', table.rules, ['2026.11.1', 'io', 'mistems']), '2026.11.1');
	assert.equal(recommendVariant('2026.12.0-nala.1', table.rules, ['2026.11.1', '2026.12.0', 'io', 'mistems']), '2026.12.0');
	assert.equal(recommendVariant('2026.12.0', table.rules, names), '2026.12.0');
	assert.equal(sameServerVersion('2026.12.0-nala.1', '2026.12.0-nala.1'), true);
	assert.equal(sameServerVersion('2026.12.0-nala.2', '2026.12.0-nala.1'), false);
});

test('2026-12-17: LIVE THE@TER NET（live-theater.net）の「-ltn.」の版で ltn を選ぶ', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	const names = [...ALL, '2025.12.2', '2026.12.0', 'azkey', 'sushi', 'nala', 'ltn'];
	// live-theater.net（/api/meta の repositoryUrl は null）
	assert.equal(recommendVariant('2026.11.1-ltn.29149', table.rules, names), 'ltn');
	assert.equal(recommendVariant('2026.11.1-ltn.29149', shipped, names, null), 'ltn');
	assert.equal(recommendVariant('2026.12.0-ltn.30000', table.rules, names), 'ltn');
	// 同梱に無ければサーバーの版に近い本家の版（その間に OTA で ltn を取る。本家 2026.12.0 があっても 2026.11.1）
	assert.equal(recommendVariant('2026.11.1-ltn.29149', table.rules, ['2026.11.1', 'io', 'mistems']), '2026.11.1');
	assert.equal(recommendVariant('2026.11.1-ltn.29149', table.rules, ['2026.11.1', '2026.12.0', 'io', 'mistems']), '2026.11.1');
	assert.equal(recommendVariant('2026.11.1', table.rules, names), '2026.11.1');
	// variant の版は 2026.11.1-ltn.29149-ririca.0（-ririca.N を外して比べる）。サーバーが新しい tarball に上がったら不一致として知らせる
	const { variantBaseVersion } = await import('../../src/shell/version-mismatch.js');
	assert.equal(variantBaseVersion('2026.11.1-ltn.29149-ririca.0'), '2026.11.1-ltn.29149');
	assert.equal(sameServerVersion('2026.11.1-ltn.29149', variantBaseVersion('2026.11.1-ltn.29149-ririca.0')), true);
	assert.equal(sameServerVersion('2026.11.1-ltn.29150', variantBaseVersion('2026.11.1-ltn.29149-ririca.0')), false);
	// 2026-12-20: 本家 2026.12.0 の上の tarball（2026.12.0-ltn.29225）で作り直した
	assert.equal(recommendVariant('2026.12.0-ltn.29225', table.rules, names), 'ltn');
	assert.equal(recommendVariant('2026.12.0-ltn.29225', shipped, names, null), 'ltn');
	assert.equal(sameServerVersion('2026.12.0-ltn.29225', variantBaseVersion('2026.12.0-ltn.29225-ririca.0')), true);
});

test('2026-12-17: io の新しい版（サーバー io.4・io/main mhq.4a）も io を選ぶ', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	assert.equal(recommendVariant('2026.7.0-io.4-01ce5ab2fe', table.rules, ALL), 'io');
	assert.equal(recommendVariant('2026.7.0-io.4a-0123456789', table.rules, ALL), 'io');
	assert.equal(recommendVariant('2026.7.0-mhq.4a', table.rules, ALL), 'io');
	assert.equal(sameServerVersion('2026.7.0-io.4a-0123456789', '2026.7.0-mhq.4a'), true);
	// サーバーの io.4 と io/main の mhq.4a は別の版
	assert.equal(sameServerVersion('2026.7.0-io.4-01ce5ab2fe', '2026.7.0-mhq.4a'), false);
});

test('2026-12-17: mk-juice.dev の 2026.12.0-juice+6.0 で juice を選び、variant の版と同じ版として扱う', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	const { variantBaseVersion } = await import('../../src/shell/version-mismatch.js');
	const names = [...ALL, '2026.12.0', 'juice'];
	assert.equal(recommendVariant('2026.12.0-juice+6.0', table.rules, names), 'juice');
	assert.equal(recommendVariant('2026.12.0-juice+6.0', shipped, names, 'https://github.com/misskey-juice/misskey-juice'), 'juice');
	// variant の版は 2026.12.0-juice+6.0-ririca.0（「+6.0」はハッシュではないので外さない）
	assert.equal(variantBaseVersion('2026.12.0-juice+6.0-ririca.0'), '2026.12.0-juice+6.0');
	assert.equal(sameServerVersion('2026.12.0-juice+6.0', variantBaseVersion('2026.12.0-juice+6.0-ririca.0')), true);
	assert.equal(sameServerVersion('2026.12.0-juice+6.1', variantBaseVersion('2026.12.0-juice+6.0-ririca.0')), false);
	assert.equal(sameServerVersion('2026.11.1-juice+5.1', variantBaseVersion('2026.12.0-juice+6.0-ririca.0')), false);
});

test('2026-12-17: PrisMisskey（Type4ny）は本家と同じ版を名乗るので repositoryUrl で type4ny を選ぶ', () => {
	const names = [...ALL, '2026.12.0', 'type4ny'];
	// prismisskey.space の repositoryUrl は旧リポジトリ Type4ny-project/type4ny のまま
	assert.equal(recommendVariant('2026.12.0', shipped, names, 'https://github.com/Type4ny-project/type4ny'), 'type4ny');
	assert.equal(recommendVariant('2026.12.0', shipped, names, 'https://github.com/Type4ny-Project/Misskey'), 'type4ny');
	// repositoryUrl が無い・本家なら本家の 2026.12.0
	assert.equal(recommendVariant('2026.12.0', shipped, names, null), '2026.12.0');
	assert.equal(recommendVariant('2026.12.0', shipped, names, 'https://github.com/misskey-dev/misskey'), '2026.12.0');
	// 1.x の独自の版の旧 Type4ny には当てない
	assert.notEqual(recommendVariant('1.3.2-beta.4', shipped, names, 'https://github.com/Type4ny-project/type4ny'), 'type4ny');
	// 似た名前のリポジトリには当てない
	assert.equal(recommendVariant('2026.12.0', shipped, names, 'https://github.com/Type4ny-project/type4ny-fork'), '2026.12.0');
	// 同梱にも OTA にも無ければ本家の版
	assert.equal(recommendVariant('2026.12.0', shipped, ['2026.11.1', '2026.12.0', 'io', 'mistems'], 'https://github.com/Type4ny-project/type4ny'), '2026.12.0');
});

test('2026-12-17: CherryPick 本流（4.17.0）は独自の番号の版でも規則で cherrypick を選ぶ', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	const { variantBaseVersion } = await import('../../src/shell/version-mismatch.js');
	const names = [...ALL, '2025.12.2', '2026.12.0', 'cherrypick'];
	const CP_REPO = 'https://github.com/kokonect-link/cherrypick';
	// 版の規則は版の形によらず、version の文字列そのものに当てる
	assert.equal(recommendVariant('4.17.0', table.rules, names), 'cherrypick');
	assert.equal(recommendVariant('4.17.0', shipped, names, CP_REPO, '2025.10.2'), 'cherrypick');
	assert.equal(recommendVariant('4.17.0', shipped, names, null, '2025.10.2'), 'cherrypick');
	// yodangang の variant が無い（同梱にも OTA にも無い）なら、요단강 익스프레스も版の規則で cherrypick
	assert.equal(recommendVariant('4.17.0', shipped, names, 'https://github.com/yodangang-express/cherrypick', '2025.10.2'), 'cherrypick');
	assert.equal(recommendVariant('4.18.0-beta.1', shipped, names, 'https://github.com/kokonect-link/cherrypick', '2025.12.2'), 'cherrypick');
	assert.equal(recommendVariant('4.15.1', shipped, names), 'cherrypick');
	// Misskey 12・13 の版には当てない
	assert.notEqual(recommendVariant('13.14.2', shipped, names), 'cherrypick');
	assert.notEqual(recommendVariant('12.119.2', shipped, names), 'cherrypick');
	// 4.14 以前は CherryPick のリポジトリを名乗るときだけ
	assert.equal(recommendVariant('4.14.2', shipped, names, 'https://github.com/kokonect-link/cherrypick.git', '2024.11.0'), 'cherrypick');
	assert.notEqual(recommendVariant('4.14.2', shipped, names, null, '2024.11.0'), 'cherrypick');
	// 同梱にも OTA にも無ければ、basedMisskeyVersion に近い本家の版
	assert.equal(recommendVariant('4.17.0', shipped, ['2026.11.1', 'io', 'mistems'], CP_REPO, '2025.10.2'), '2026.11.1');
	assert.equal(recommendVariant('4.17.0', shipped, ['2025.12.2', '2026.11.1', 'io', 'mistems'], CP_REPO, '2025.10.2'), '2025.12.2');
	assert.equal(recommendVariant('4.17.0', shipped, ['2026.11.1', 'io', 'mistems', 'yodangang'], CP_REPO, '2025.10.2'), '2026.11.1');
	// variant の版は 4.17.0-ririca.0。サーバーの 4.17.0 と同じ版として扱う
	assert.equal(variantBaseVersion('4.17.0-ririca.0'), '4.17.0');
	assert.equal(sameServerVersion('4.17.0', variantBaseVersion('4.17.0-ririca.0')), true);
	assert.equal(sameServerVersion('4.17.1', variantBaseVersion('4.17.0-ririca.0')), false);
});

test('2026-12-17: 요단강 익스프레스（yodangang.express）は CherryPick 本流と同じ 4.17.0 でも、first のリポジトリの規則で yodangang を選ぶ', async () => {
	const { reselectAutoVariants } = await import('../../src/shell/variant-reselect.js');
	const names = [...ALL, '2025.12.2', '2026.12.0', 'cherrypick', 'yodangang'];
	const YDG_REPO = 'https://github.com/yodangang-express/cherrypick';
	const CP_REPO = 'https://github.com/kokonect-link/cherrypick';
	// yodangang.express の /api/meta（2026-12-17 実測: version 4.17.0・basedMisskeyVersion 2025.10.2）
	assert.equal(recommendVariant('4.17.0', shipped, names, YDG_REPO, '2025.10.2'), 'yodangang');
	assert.equal(recommendVariant('4.17.0', shipped, names, `${YDG_REPO}.git`, '2025.10.2'), 'yodangang');
	assert.equal(recommendVariant('4.17.0', shipped, names, 'https://GitHub.com/Yodangang-Express/CherryPick/', '2025.10.2'), 'yodangang');
	// 素の CherryPick 4.17.0（repositoryUrl が kokonect-link か無し）は本流の cherrypick
	assert.equal(recommendVariant('4.17.0', shipped, names, CP_REPO, '2025.10.2'), 'cherrypick');
	assert.equal(recommendVariant('4.17.0', shipped, names, null, '2025.10.2'), 'cherrypick');
	assert.equal(recommendVariant('4.17.0', shipped, names), 'cherrypick');
	// 似た名前のリポジトリには当てない
	assert.equal(recommendVariant('4.17.0', shipped, names, 'https://github.com/yodangang-express/cherrypick-fork', '2025.10.2'), 'cherrypick');
	// first の行でも版の条件（4.x）は見る（Misskey の年月の版を名乗っていたら当てない）
	assert.notEqual(recommendVariant('2026.11.1', shipped, names, YDG_REPO), 'yodangang');
	// first を知らない古いシェルは、この行を版の規則のあとに見る（first を外した表で同じ結果になる）。
	// 4.15 以降は版の規則が先に当たって本流の cherrypick で開く
	const withoutFirst = shipped.map((rule) => { const rest = { ...rule }; delete rest.first; return rest; });
	assert.equal(recommendVariant('4.17.0', withoutFirst, names, YDG_REPO, '2025.10.2'), 'cherrypick');
	// 起動時の選び直し: 2026-12-17 の配信までに cherrypick を自動で保存した yodangang.express のアカウントは yodangang に移る。
	// 手で cherrypick を選んだサーバーは動かさない
	const YDG = 'https://yodangang.express';
	const recommended = recommendVariant('4.17.0', shipped, names, YDG_REPO, '2025.10.2');
	const auto = [{ id: 'y1', instanceUrl: YDG, frontendVariant: 'cherrypick' }];
	assert.deepEqual(reselectAutoVariants(auto, YDG, recommended).map((e) => [e.id, e.frontendVariant]), [['y1', 'yodangang']]);
	const manual = [{ id: 'y1', instanceUrl: YDG, frontendVariant: 'cherrypick', frontendVariantManual: true }];
	assert.deepEqual(reselectAutoVariants(manual, YDG, recommended), []);
});

test('2026-12-17: 年月の版でないサーバーは basedMisskeyVersion で近い本家の版を選ぶ', () => {
	const names = ['2025.12.2', '2026.3.2', '2026.11.1', '2026.12.0', 'io', 'mistems'];
	// 規則に当たらない独自の番号（CherryPick 4.14 以前で repositoryUrl が無い、など）
	assert.equal(recommendVariant('4.14.2', shipped, names, null, '2024.11.0'), '2025.12.2');
	assert.equal(recommendVariant('4.14.2', shipped, names, null, '2026.2.0'), '2026.3.2');
	// basedMisskeyVersion が無い・読めなければ、これまでどおり本家系の最新
	assert.equal(recommendVariant('4.14.2', shipped, names), '2026.12.0');
	assert.equal(recommendVariant('4.14.2', shipped, names, null, 'garbage'), '2026.12.0');
	// 年月の版なら basedMisskeyVersion は見ない（版そのものが近さの基準）
	assert.equal(recommendVariant('2026.3.2', shipped, names, null, '2026.11.0'), '2026.3.2');
});

test('2026-12-17: はたすきー（tolehata/hataskey）の「-hata.」の版で hataskey を選ぶ', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	const { variantBaseVersion } = await import('../../src/shell/version-mismatch.js');
	const names = [...ALL, '2026.12.0', 'cherrypick', 'hataskey'];
	assert.equal(recommendVariant('2026.11.0-hata.14.0', table.rules, names), 'hataskey');
	assert.equal(recommendVariant('2026.11.0-hata.14.0', shipped, names, 'https://github.com/tolehata/hataskey', '2026.11.0'), 'hataskey');
	// 同梱にも OTA にも無ければサーバーの版に近い本家の版
	assert.equal(recommendVariant('2026.11.0-hata.14.0', shipped, ['2026.11.1', 'io', 'mistems']), '2026.11.1');
	assert.equal(recommendVariant('2026.11.0-hata.14.0', shipped, ['2026.3.2', '2026.11.1', '2026.12.0', 'io', 'mistems']), '2026.11.1');
	// variant の版は 2026.11.0-hata.14.0-ririca.0
	assert.equal(variantBaseVersion('2026.11.0-hata.14.0-ririca.0'), '2026.11.0-hata.14.0');
	assert.equal(sameServerVersion('2026.11.0-hata.14.0', variantBaseVersion('2026.11.0-hata.14.0-ririca.0')), true);
	assert.equal(sameServerVersion('2026.11.0-hata.14.1', variantBaseVersion('2026.11.0-hata.14.0-ririca.0')), false);
});

test('サーバーの名前の表（labels）: build-shell が足す行と同じ形にして、シェルが読み戻せる', () => {
	const rows = variantLabelRows(table.labels);
	assert.ok(rows.length > 0);
	// 名前の順・{ variant, label } だけ（署名する body を安定させる）
	assert.deepEqual(rows.map((r) => r.variant), [...rows.map((r) => r.variant)].sort());
	for (const row of rows) assert.deepEqual(Object.keys(row), ['variant', 'label']);
	assert.deepEqual(variantLabelsFromRules(rows), table.labels);
	assert.equal(variantLabelsFromRules(rows).io, 'misskey.io');
	assert.equal(variantLabelsFromRules(rows).mistems, 'misskey.systems');
});

test('サーバーの名前の表（labels）: 載せるのは判定の規則に出てくるフォークだけ（本家のタグ・書き間違いの名前を載せない）', () => {
	const forks = new Set([...table.rules, ...table.repositoryRules].map((r) => r.variant));
	for (const variant of Object.keys(table.labels)) {
		assert.ok(!/^\d/.test(variant), `本家のタグに名前を付けない: ${variant}`);
		assert.ok(forks.has(variant), `判定の規則に無い variant: ${variant}`);
	}
});

test('サーバーの名前の行は判定では読み飛ばす（新しいシェルも、match も repository も無い行を読まない）', () => {
	const rules = [
		...table.rules.map(({ match, variant }) => ({ match, variant })),
		...table.repositoryRules.map(({ repository, version, variant, first }) => ({ repository, ...(version != null ? { version } : {}), variant, ...(first === true ? { first } : {}) })),
		...variantLabelRows(table.labels),
	];
	const names = ['2026.11.1', '2026.12.0', 'io', 'mistems', 'nala'];
	assert.equal(recommendVariant('2026.7.0-io.4', rules, names), 'io');
	assert.equal(recommendVariant('2026.12.0-nala.1', rules, names), 'nala');
	assert.equal(recommendVariant('2026.12.0', rules, names, 'https://github.com/misskey-dev/misskey'), '2026.12.0');
	// 名前の行だけの表でも、どの variant も選ばない（近い本家の版に倒れる）
	assert.equal(recommendVariant('2026.12.0-nala.1', variantLabelRows(table.labels), names), '2026.12.0');
});

test('サーバーの名前の表を作る: 後ろの規則が前を上書きし、壊れた行・規則の行は使わない', () => {
	const bundled = [{ match: 'MISTEMS', variant: 'mistems' }, { variant: 'io', label: 'misskey.io' }, { variant: 'mistems', label: 'misskey.systems' }];
	const signed = [{ variant: 'io', label: 'io.example' }, { variant: 'nala', label: 'misskey.t1nyb0x.cloud' }];
	assert.deepEqual(variantLabelsFromRules(bundled, signed), { io: 'io.example', mistems: 'misskey.systems', nala: 'misskey.t1nyb0x.cloud' });
	assert.deepEqual(variantLabelsFromRules(bundled, null), { io: 'misskey.io', mistems: 'misskey.systems' });
	assert.deepEqual(variantLabelsFromRules(undefined, 'x', [null, 1, {}]), {});
	assert.deepEqual(variantLabelsFromRules([
		{ match: 'x', variant: 'a', label: 'match の行' },
		{ repository: 'x', variant: 'b', label: 'repository の行' },
		{ variant: 'c', label: '' },
		{ variant: 'd', label: 'x'.repeat(101) },
		{ variant: 'e', label: 1 },
		{ variant: '__proto__', label: 'p' },
		{ variant: 'f', label: ' f.example ' },
	]), { f: 'f.example' });
});

test('サーバーの名前の表を行にする: 書き間違いはビルドで止める', () => {
	assert.deepEqual(variantLabelRows(undefined), []);
	assert.deepEqual(variantLabelRows({ b: 'b.example', a: 'a.example' }), [{ variant: 'a', label: 'a.example' }, { variant: 'b', label: 'b.example' }]);
	assert.throws(() => variantLabelRows(['io']));
	assert.throws(() => variantLabelRows({ io: '' }));
	assert.throws(() => variantLabelRows({ io: ' misskey.io' }));
	assert.throws(() => variantLabelRows({ io: 1 }));
});

// 2026-12-18 に各サーバーの /api/meta で確かめた version と repositoryUrl
const SERVERS_20261218 = [
	['mk.shrimpia.network', '2026.11.1.sh-1', 'https://github.com/shrimpia/misskey', 'shrimpia'],
	['mk-juice.dev', '2026.12.0-juice+6.0', 'https://github.com/misskey-juice/misskey-juice', 'juice'],
	['misskey.io', '2026.7.0-io.4a-0cc67fbe1c', 'https://github.com/MisskeyIO/misskey', 'io'],
	['misskey.systems', '2026.12.0-MISTEMS.127', 'https://github.com/mistems/mistems/tree/mistems-main', 'mistems'],
	['misskey.vip', '2026.12.0-tempura-2.0.30', 'https://github.com/lqvp/misskey-tempura', 'tempura'],
	['yami.ski', '2026.11.1-yami-1.9.41', 'https://github.com/yamisskey-dev/yamisskey', 'yami'],
	['maniakey.homes', '2026.9.1-MA', 'https://github.com/Otaku-Social/maniakey', 'maniakey'],
	['nijimiss.moe', '2026.7.0-nijimiss.1-3c4e5da419', 'https://github.com/TeamNijimiss/misskey/', 'nijimiss'],
	['ikaskey.bktsk.com', '2026.10.1-ikaskey', 'https://github.com/sasagar/misskey', 'ikaskey'],
	['mi.mashiro.site', '2026.11.1-mashiro.9', 'https://github.com/AyumuNekozuki/misskey', 'mashiro'],
	['misskey.flowers', '2026.11.1-hanami.29942+acea4e8f2c', 'https://github.com/hanamisskey/misskey', 'hanami'],
	['misskey.yukineko.me', '2026.12.0-kakurega.1.45.1', 'https://github.com/hideki0403/kakurega.app', 'kakurega'],
	['misskey.niri.la', '2026.11.1-kinel.1', 'https://github.com/niri-la/misskey.niri.la', 'kinel'],
	['misskey.04.si', '2026.11.1-pie-3.7.3', 'https://github.com/grapeapple0/misskey', 'pie'],
	['voskey.icalo.net', '2026.11.1-voskey', 'https://github.com/icalo35/voskey', 'voskey'],
	['misskey.design', '2026.11.1.md-2.3', 'https://github.com/kiyo4act/misskey.design', 'design'],
	['inokashiraskey.jp', '2026.11.1-inokashiraskey.1', 'https://github.com/huideyeren/misskey', 'inokashiraskey'],
	['msky.haibala.com', '2025.12.2-haibala', 'https://github.com/haibalaryo/misskey', 'haibala'],
	['misskey-square.net', '2026.11.1-square.0', 'https://github.com/yuriha-chan/misskey/tree/yuriha-master', 'square'],
	['mewl.me', '2026.11.1-mewl.4', 'https://gitea.hs-sh.net/misskey/misskey', 'mewl'],
	['signalskey.signal-st.com', '2025-9.0-Fix0', 'https://github.com/Gingarenpo/Signalsky', 'signalsky'],
	['msky.crawling-with-love.com', '2026.10.0-mogestudio-v1.0.6', 'https://github.com/digitalsp/misskey-for-moge', 'mogestudio'],
	['azkey.azuki.blue', '2026.12.0-azk.1', 'https://github.com/azuki774/azkey', 'azkey'],
	['sushi.ski', '2026.11.0+sushi.1.1.2', 'https://github.com/mendakon/sushiski', 'sushi'],
	['misskey.t1nyb0x.cloud', '2026.12.0-nala.1', 'https://github.com/t1nyb0x/misskey', 'nala'],
	['misskey.hatachanoima.net', '2026.11.0-hata.14.0', 'https://github.com/tolehata/hataskey', 'hataskey'],
];
// 2026-12-18 の catalog（2.0.5 向けの OTA）にある variant
const CATALOG_20261218 = ['2025.12.2', '2026.10.1', '2026.11.1', '2026.12.0', '2026.3.2', '2026.5.4', '2026.6.0', '2026.7.0', '2026.9.1',
	'anatawa12', 'azkey', 'cherrypick', 'design', 'haibala', 'hanami', 'hataskey', 'ikaskey', 'inokashiraskey', 'io', 'juice', 'kakurega',
	'kinel', 'ltn', 'maniakey', 'mashiro', 'mewl', 'mistems', 'mogestudio', 'nala', 'nijimiss', 'pie', 'shrimpia', 'signalsky', 'square',
	'sushi', 'taiyme', 'tempura', 'type4ny', 'voskey', 'yami', 'yodangang'];
const BUNDLED = ['2026.11.1', 'io', 'mistems'];

test('2026-12-18: 規則が指した fork が選べないときは、近い本家の版で開き、その fork の名前を wanted で返す', async () => {
	const { recommendVariantDetail } = await import('../../src/shell/variant-select.js');
	// シュリンピア: 同梱 3 本だけ（catalog が無い）なら本家 2026.11.1 で開き、wanted に shrimpia
	assert.deepEqual(recommendVariantDetail('2026.11.1.sh-1', shipped, BUNDLED, 'https://github.com/shrimpia/misskey'), { variant: '2026.11.1', wanted: 'shrimpia' });
	// catalog に shrimpia があれば shrimpia を選び、wanted は無い
	assert.deepEqual(recommendVariantDetail('2026.11.1.sh-1', shipped, CATALOG_20261218, 'https://github.com/shrimpia/misskey'), { variant: 'shrimpia', wanted: null });
	// 手元に新しい本家（2026.12.0）があっても、サーバーの版に近い 2026.11.1 で開く（以前は本家の最新の 2026.12.0）
	assert.deepEqual(recommendVariantDetail('2026.11.1.sh-1', shipped, ['2026.11.1', '2026.12.0', 'io', 'mistems']), { variant: '2026.11.1', wanted: 'shrimpia' });
	// リポジトリの規則だけで見分ける fork（taiyme）も同じ
	assert.deepEqual(recommendVariantDetail('2026.3.2', shipped, ['2026.3.2', '2026.11.1'], 'https://github.com/taiyme/misskey'), { variant: '2026.3.2', wanted: 'taiyme' });
	// first の行（yodangang）が選べず、版の規則の cherrypick は選べるなら cherrypick で開き、wanted に yodangang
	assert.deepEqual(recommendVariantDetail('4.17.0', shipped, ['2025.12.2', 'cherrypick'], 'https://github.com/yodangang-express/cherrypick', '2025.10.2'), { variant: 'cherrypick', wanted: 'yodangang' });
	// 規則に当たらない本家の版・版の無いサーバーは wanted なし
	assert.deepEqual(recommendVariantDetail('2026.11.1', shipped, BUNDLED, 'https://github.com/misskey-dev/misskey'), { variant: '2026.11.1', wanted: null });
	assert.deepEqual(recommendVariantDetail(null, shipped, BUNDLED), { variant: '2026.11.1', wanted: null });
	// 本家の版が 1 つも無ければ variant は null
	assert.deepEqual(recommendVariantDetail('2026.11.1.sh-1', shipped, ['io', 'mistems']), { variant: null, wanted: 'shrimpia' });
	// recommendVariant は variant だけを返す
	assert.equal(recommendVariant('2026.11.1.sh-1', shipped, BUNDLED, 'https://github.com/shrimpia/misskey'), '2026.11.1');
});

test('2026-12-18: 版の規則が当たった fork が選べないときは、リポジトリの規則を見ずに近い本家の版（版の規則が勝つ）', async () => {
	const { recommendVariantDetail } = await import('../../src/shell/variant-select.js');
	// MISTEMS を名乗りリポジトリを taiyme と書いたサーバーで mistems が無くても、taiyme には落とさない
	assert.deepEqual(recommendVariantDetail('2026.12.0-alpha.2-MISTEMS.125', shipped, ['2026.11.1', 'taiyme'], 'https://github.com/taiyme/misskey'), { variant: '2026.11.1', wanted: 'mistems' });
});

test('2026-12-18: 実在のサーバーの版と repositoryUrl で、どれも自分のフォークを選ぶ', () => {
	for (const [host, version, repositoryUrl, expected] of SERVERS_20261218) {
		assert.equal(recommendVariant(version, shipped, CATALOG_20261218, repositoryUrl), expected, host);
		// リポジトリの規則（C）を足しても、版の規則だけの結果と同じ（版の規則が先に当たる）
		assert.equal(recommendVariant(version, table.rules, CATALOG_20261218), expected, `${host}（版の規則だけ）`);
	}
});

test('2026-12-18 B: リポジトリの規則の version は「その月以降」（taiyme・anatawa12・type4ny）', () => {
	const names = CATALOG_20261218;
	const TYPE4NY_REPO = 'https://github.com/Type4ny-project/type4ny';
	// taiyme は 2026.3 以降
	assert.equal(recommendVariant('2026.3.2', shipped, names, TAIYME_REPO), 'taiyme');
	assert.equal(recommendVariant('2026.12.0', shipped, names, TAIYME_REPO), 'taiyme');
	assert.equal(recommendVariant('2027.1.0', shipped, names, TAIYME_REPO), 'taiyme');
	assert.equal(recommendVariant('2026.2.0', shipped, names, TAIYME_REPO), '2026.3.2');
	assert.equal(recommendVariant('2025.12.2', shipped, names, TAIYME_REPO), '2025.12.2');
	assert.equal(recommendVariant('2024.10.1-taiyme.3', shipped, names, TAIYME_REPO), '2025.12.2');
	// anatawa12（resonite.love）は 2026.11 以降
	assert.equal(recommendVariant('2026.12.0-resonite-love.17', shipped, names, VRTL_REPO), 'anatawa12');
	assert.equal(recommendVariant('2027.2.0-resonite-love.20', shipped, names, VRTL_REPO), 'anatawa12');
	assert.equal(recommendVariant('2026.10.1-resonite-love.10', shipped, names, VRTL_REPO), '2026.10.1');
	// type4ny は 2026.12 以降（1.x の旧 Type4ny には当てない）
	assert.equal(recommendVariant('2027.1.0', shipped, names, TYPE4NY_REPO), 'type4ny');
	assert.equal(recommendVariant('2026.11.1', shipped, names, TYPE4NY_REPO), '2026.11.1');
	assert.notEqual(recommendVariant('1.3.2-beta.4', shipped, names, TYPE4NY_REPO), 'type4ny');
	// 月の数字の境目（2026.1 と 2026.10〜12）を取り違えない
	const rule = table.repositoryRules.find((r) => r.variant === 'taiyme');
	const re = new RegExp(rule.version);
	for (const v of ['2026.3.0', '2026.9.9', '2026.10.1', '2026.11.1', '2026.12.0', '2030.1.0', '2026-4.0']) assert.ok(re.test(v), v);
	for (const v of ['2026.1.0', '2026.2.9', '2025.12.2', '2026.30.0', '4.17.0', '13.14.2']) assert.ok(!re.test(v), v);
});

test('2026-12-18 C: 版の形が変わっても repositoryUrl で自分のフォークを選ぶ（variant の元の月より古い版には当てない）', () => {
	const names = CATALOG_20261218;
	// 版の接尾辞を変えた（または外した）場合
	assert.equal(recommendVariant('2026.12.0-shrimpia.1', shipped, names, 'https://github.com/shrimpia/misskey'), 'shrimpia');
	assert.equal(recommendVariant('2026.12.0', shipped, names, 'https://github.com/shrimpia/misskey'), 'shrimpia');
	assert.equal(recommendVariant('2026.12.1-juice.7', shipped, names, 'https://github.com/misskey-juice/misskey-juice'), 'juice');
	assert.equal(recommendVariant('2026.12.0', shipped, names, 'https://github.com/MisskeyIO/misskey'), 'io');
	assert.equal(recommendVariant('2026.12.0', shipped, names, 'https://gitea.hs-sh.net/misskey/misskey'), 'mewl');
	assert.equal(recommendVariant('2025.9.0', shipped, names, 'https://github.com/Gingarenpo/Signalsky'), 'signalsky');
	assert.equal(recommendVariant('2026.12.0', shipped, names, 'https://github.com/hideki0403/kakurega.app.git'), 'kakurega');
	// variant の元の月より古い版には当てない（shrimpia の variant は 2026.11.1 から作っている）
	assert.equal(recommendVariant('2026.10.0', shipped, names, 'https://github.com/shrimpia/misskey'), '2026.10.1');
	// 似た名前のリポジトリには当てない
	assert.equal(recommendVariant('2026.12.0', shipped, names, 'https://github.com/shrimpia/misskey-fork'), '2026.12.0');
	assert.equal(recommendVariant('2026.12.0', shipped, names, 'https://github.com/hideki0403/kakurega-app'), '2026.12.0');
	// 版の規則が当たれば、リポジトリの規則より版の規則（今までの判定のまま）
	assert.equal(recommendVariant('2026.12.0-MISTEMS.127', shipped, names, 'https://github.com/shrimpia/misskey'), 'mistems');
});

test('2026-12-18 C: リポジトリの規則は、版の規則で見分けている fork のうち repositoryUrl を確かめたものだけ（ltn は repositoryUrl が null なので置かない）', () => {
	const repoVariants = new Set(table.repositoryRules.map((r) => r.variant));
	for (const [, , , variant] of SERVERS_20261218) assert.ok(repoVariants.has(variant), variant);
	assert.ok(!repoVariants.has('ltn'));
	// どのリポジトリの規則も、正規表現として読め、version を持つ（古いシェルは version の無い行をどの版にも当てるため）
	for (const rule of table.repositoryRules) {
		assert.doesNotThrow(() => new RegExp(rule.repository, 'i'), rule.variant);
		assert.equal(typeof rule.version, 'string', rule.variant);
		assert.doesNotThrow(() => new RegExp(rule.version), rule.variant);
	}
});

test('2026-12-20: jiskey（jiskey.dev）は本家と同じ版を名乗るので repositoryUrl で jiskey を選び、本家の 2026.12.0 のサーバーは jiskey にしない', async () => {
	const { recommendVariantDetail } = await import('../../src/shell/variant-select.js');
	const names = [...CATALOG_20261218, 'jiskey'];
	const JISKEY_REPO = 'https://github.com/jj1guj/jiskey';
	// jiskey.dev の /api/meta（2026-12-20）: version 2026.12.0、repositoryUrl https://github.com/jj1guj/jiskey
	assert.equal(recommendVariant('2026.12.0', shipped, names, JISKEY_REPO), 'jiskey');
	assert.equal(recommendVariant('2027.1.0', shipped, names, JISKEY_REPO), 'jiskey');
	assert.equal(recommendVariant('2026.12.0', shipped, names, 'https://github.com/jj1guj/jiskey.git'), 'jiskey');
	// 本家の 2026.12.0 のサーバー（repositoryUrl が本家・無い）は本家の 2026.12.0
	assert.equal(recommendVariant('2026.12.0', shipped, names, 'https://github.com/misskey-dev/misskey'), '2026.12.0');
	assert.equal(recommendVariant('2026.12.0', shipped, names, null), '2026.12.0');
	// 似た名前のリポジトリには当てない
	assert.equal(recommendVariant('2026.12.0', shipped, names, 'https://github.com/jj1guj/jiskey-fork'), '2026.12.0');
	// variant の元の月（2026.12）より古い版には当てない
	assert.equal(recommendVariant('2026.11.1', shipped, names, JISKEY_REPO), '2026.11.1');
	// 版の規則が当たる fork はそのまま
	assert.equal(recommendVariant('2026.12.0-MISTEMS.127', shipped, names, JISKEY_REPO), 'mistems');
	// 手元に jiskey が無ければ本家の 2026.12.0 で開き、wanted に jiskey
	assert.deepEqual(recommendVariantDetail('2026.12.0', shipped, CATALOG_20261218, JISKEY_REPO), { variant: '2026.12.0', wanted: 'jiskey' });
});

test('2026-12-20: Cluckey（mkkey.net）は Calckey のリポジトリと日付 + SHA の版の両方が合うときだけ cluckey を選ぶ', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	const { variantBaseVersion } = await import('../../src/shell/version-mismatch.js');
	const names = [...ALL, '2026.12.0', 'cluckey'];
	const CALCKEY_REPO = 'https://codeberg.org/calckey/calckey';
	// mkkey.net の /api/meta（2026-12-20 実測: version 2026.12.19+350c8c・repositoryUrl は Calckey 本流）
	assert.equal(recommendVariant('2026.12.19+350c8c', shipped, names, CALCKEY_REPO), 'cluckey');
	assert.equal(recommendVariant('2026.1.5+0a1b2c', shipped, names, 'https://github.com/emtkmkk/mkkey'), 'cluckey');
	// 本家の開発版の形（2026.11.1+<SHA>）でも、本家のリポジトリなら cluckey にしない
	assert.notEqual(recommendVariant('2026.11.1+abcdef', shipped, names, 'https://github.com/misskey-dev/misskey'), 'cluckey');
	assert.notEqual(recommendVariant('2026.11.1+abcdef', shipped, names, null), 'cluckey');
	// Calckey 本流・Firefish の版の形には当てない
	assert.notEqual(recommendVariant('14.0.0-rc3', shipped, names, CALCKEY_REPO), 'cluckey');
	assert.notEqual(recommendVariant('1.0.4-beta', shipped, names, 'https://git.joinfirefish.org/firefish/firefish'), 'cluckey');
	// variant の版は 2026.12.19-ririca.0+350c8c。サーバーの 2026.12.19+350c8c と同じ版、次のコミットは別の版
	assert.equal(variantBaseVersion('2026.12.19-ririca.0+350c8c'), '2026.12.19+350c8c');
	assert.equal(sameServerVersion('2026.12.19+350c8c', variantBaseVersion('2026.12.19-ririca.0+350c8c')), true);
	assert.equal(sameServerVersion('2026.12.20+1b2c3d', variantBaseVersion('2026.12.19-ririca.0+350c8c')), false);
});

test('2026-12-24: 밀키웨이 아틀리에（milkiyatelier.quest）の bscone は +bscone.<x> の版で選び、版の比べ方で +bscone.b を外さない', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	const { variantBaseVersion } = await import('../../src/shell/version-mismatch.js');
	const names = [...ALL, '2026.10.1', 'bscone'];
	const BSCONE_REPO = 'https://github.com/ZerglingGo/misskey';
	assert.equal(recommendVariant('2026.10.1+bscone.b', table.rules, names), 'bscone');
	assert.equal(recommendVariant('2026.10.1+bscone.b', shipped, names, BSCONE_REPO), 'bscone');
	// 本家の版を名乗っても、ZerglingGo/misskey なら bscone（版の形が変わったときの保険）
	assert.equal(recommendVariant('2026.10.1', shipped, names, BSCONE_REPO), 'bscone');
	// variant の版は 2026.10.1+bscone.b-ririca.0（「+bscone.b」はハッシュではないので外さない）
	assert.equal(variantBaseVersion('2026.10.1+bscone.b-ririca.0'), '2026.10.1+bscone.b');
	assert.equal(sameServerVersion('2026.10.1+bscone.b', variantBaseVersion('2026.10.1+bscone.b-ririca.0')), true);
	assert.equal(sameServerVersion('2026.10.1+bscone.c', variantBaseVersion('2026.10.1+bscone.b-ririca.0')), false);
});

test('2026-12-24: PrisMisskey（Type4ny）の 2026.12.1 の試験版も repositoryUrl で type4ny を選ぶ', async () => {
	const { sameServerVersion } = await import('../../src/shell/variant-select.js');
	const { variantBaseVersion } = await import('../../src/shell/version-mismatch.js');
	const names = [...ALL, '2026.12.0', 'type4ny'];
	assert.equal(recommendVariant('2026.12.1-beta.3', shipped, names, 'https://github.com/Type4ny-project/type4ny'), 'type4ny');
	assert.equal(sameServerVersion('2026.12.1-beta.3', variantBaseVersion('2026.12.1-beta.3-ririca.0')), true);
});
