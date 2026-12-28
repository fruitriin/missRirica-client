// 差分の配信の判断（Plan 0028 項目 3。script/lib/ota-partial.mjs）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	checkBaseRelease,
	chooseBaseRelease,
	compareVariantVersions,
	inheritVariantRef,
	latestUpstream,
	mergeShellAssetEntries,
	missingFromLatestProduction,
	namesMissingDebugIds,
	parseDownloadUrl,
	parseOnlyList,
	parsePartText,
	planPartial,
	regressionsFromLatestProduction,
	reuseFromFor,
	sourcemapUploadTargets,
	variantAssetsForRelease,
} from '../../script/lib/ota-partial.mjs';

const r = (version, channel, withdrawn = false) => ({ version, channel, withdrawn });

test('chooseBaseRelease: --promote は取り下げていない最新の production を選ぶ', () => {
	const releases = [r('2.0.6+ota.1.0', 'production'), r('2.0.6+ota.1.1', 'production'), r('2.0.6+ota.1.2', 'production', true)];
	assert.deepEqual(chooseBaseRelease(releases, { promote: true }), { version: '2.0.6+ota.1.1' });
});

test('chooseBaseRelease: --promote でより新しい未取り下げの beta があれば止めて --base を求める', () => {
	const releases = [r('2.0.6+ota.1.0', 'production'), r('2.0.6+ota.1.1', 'beta')];
	const got = chooseBaseRelease(releases, { promote: true });
	assert.match(got.error, /--base/);
	assert.match(got.error, /2\.0\.6\+ota\.1\.1/);
	// 取り下げた beta は数えない
	assert.deepEqual(chooseBaseRelease([r('2.0.6+ota.1.0', 'production'), r('2.0.6+ota.1.1', 'beta', true)], { promote: true }), { version: '2.0.6+ota.1.0' });
	// production より古い beta は数えない
	assert.deepEqual(chooseBaseRelease([r('2.0.6+ota.1.0', 'beta'), r('2.0.6+ota.1.1', 'production')], { promote: true }), { version: '2.0.6+ota.1.1' });
});

test('chooseBaseRelease: --promote なしは beta を含む最新、--base は指定どおり（取り下げ済みは止める）', () => {
	const releases = [r('2.0.6+ota.1.0', 'production'), r('2.0.6+ota.1.1', 'beta'), r('2.0.6+ota.1.2', 'beta', true)];
	assert.deepEqual(chooseBaseRelease(releases, { promote: false }), { version: '2.0.6+ota.1.1' });
	assert.deepEqual(chooseBaseRelease(releases, { promote: true, baseVersion: '2.0.6+ota.1.1' }), { version: '2.0.6+ota.1.1' });
	assert.match(chooseBaseRelease(releases, { promote: false, baseVersion: '2.0.6+ota.1.2' }).error, /取り下げ済み/);
	assert.match(chooseBaseRelease(releases, { promote: false, baseVersion: '2.0.6+ota.9.9' }).error, /ありません/);
	assert.match(chooseBaseRelease([], { promote: true }).error, /全量/);
	assert.match(chooseBaseRelease([r('2.0.6+ota.1.0', 'beta')], { promote: true }).error, /production/);
});

const assets = (version) => ({ version, clientEntry: 'scripts/e.js', css: [], langs: ['ja-JP'] });
const baseRelease = {
	version: '2.0.6+ota.1.1',
	channel: 'production',
	withdrawn: false,
	keyId: 'k1',
	sessionKey: 'iv:enc',
	buildFormat: 4,
	shell: { part: 'a'.repeat(64), files: 1, bytes: 1 },
	variants: {
		'2026.11.1': { part: 'b'.repeat(64), files: 2, bytes: 3, version: '2026.11.1-ririca.0', assets: assets('2026.11.1-ririca.0'), debugIds: true },
		io: { part: 'c'.repeat(64), files: 2, bytes: 3, version: '2026.7.0-mhq.4a-ririca.0', assets: assets('2026.7.0-mhq.4a-ririca.0'), commonPart: { part: 'd'.repeat(64), files: 1, bytes: 1 }, langParts: { 'ja-JP': { part: 'e'.repeat(64), files: 1, bytes: 2 } } },
		mistems: { part: 'f'.repeat(64), files: 1, bytes: 1, version: '2026.12.0-MISTEMS.127-ririca.0', assets: assets('2026.12.0-MISTEMS.127-ririca.0') },
	},
};

test('checkBaseRelease: 鍵・セッションの鍵・組み方の版・assets・取り下げの違いを挙げる', () => {
	const now = { keyId: 'k1', sessionKey: 'iv:enc', buildFormat: 4 };
	assert.deepEqual(checkBaseRelease(baseRelease, now), []);
	assert.match(checkBaseRelease(baseRelease, { ...now, keyId: 'k2' }).join(), /鍵が違う/);
	assert.match(checkBaseRelease(baseRelease, { ...now, sessionKey: 'iv:other' }).join(), /セッションの鍵/);
	assert.match(checkBaseRelease(baseRelease, { ...now, buildFormat: 5 }).join(), /組み方の版/);
	assert.match(checkBaseRelease({ ...baseRelease, withdrawn: true }, now).join(), /取り下げ済み/);
	const old = { ...baseRelease, buildFormat: undefined, variants: { ...baseRelease.variants, io: { ...baseRelease.variants.io, assets: undefined } } };
	const problems = checkBaseRelease(old, now).join('\n');
	assert.match(problems, /組み方の版/);
	assert.match(problems, /assets.*io/);
});

test('compareVariantVersions: 数字の並びで比べる', () => {
	assert.equal(compareVariantVersions('2026.12.1-azk.1-ririca.0', '2026.12.1-azk.2-ririca.0'), -1);
	assert.equal(compareVariantVersions('2026.12.0-MISTEMS.127-ririca.0', '2026.12.0-MISTEMS.125-ririca.0'), 1);
	assert.equal(compareVariantVersions('2026.11.1-ririca.1', '2026.11.1-ririca.1'), 0);
	assert.equal(compareVariantVersions('2026.11.1-ririca.0', '2026.11.1'), 1);
});

test('compareVariantVersions: prerelease は正式版より前、sha だけ違うものと印の違うものは比べない', () => {
	assert.equal(compareVariantVersions('2026.12.0-ririca.0', '2026.12.0-beta.1-ririca.0'), 1);
	assert.equal(compareVariantVersions('2026.12.1-beta.3-ririca.0', '2026.12.1-beta.4-ririca.0'), -1);
	assert.equal(compareVariantVersions('2026.12.1-beta.3-ririca.0', '2026.12.0-ririca.0'), 1);
	assert.equal(compareVariantVersions('2026.12.19-ririca.0+350c8c', '2026.12.19-ririca.0+abc123'), null);
	assert.equal(compareVariantVersions('2026.12.19-ririca.0+350c8c', '2026.12.20-ririca.0+abc123'), -1);
	assert.equal(compareVariantVersions('2026.12.19-ririca.0+350c8c', '2026.12.19-ririca.0+350c8c'), 0);
	assert.equal(compareVariantVersions('2026.7.0-mhq.4a-ririca.0', '2026.7.0-mhq.5-ririca.0'), null);
	assert.equal(compareVariantVersions('2026.7.0-mhq.5-ririca.0', '2026.7.0-mhq.5-ririca.1'), -1);
	// 比べられないもの（null）は planPartial で巻き戻しとみなさない
	assert.deepEqual(planPartial({ base: { version: 'b', variants: { c: { version: '2026.12.19-ririca.0+350c8c' } } }, only: ['c'], drop: [], localVersions: { c: '2026.12.19-ririca.0+abc' } }).errors, []);
});

test('missingFromLatestProduction: 全量で配ると消える variant', () => {
	const releases = [
		{ version: '2.0.6+ota.1.0', channel: 'production', withdrawn: false, variants: ['a', 'b', 'c'] },
		{ version: '2.0.6+ota.1.1', channel: 'production', withdrawn: true, variants: ['a'] },
		{ version: '2.0.6+ota.1.2', channel: 'beta', withdrawn: false, variants: ['a', 'd'] },
	];
	assert.deepEqual(missingFromLatestProduction(releases, ['a']), { reference: '2.0.6+ota.1.0', missing: ['b', 'c'] });
	assert.deepEqual(missingFromLatestProduction([], ['a']), { reference: null, missing: [] });
});

test('regressionsFromLatestProduction: 古い基準の版から戻る・消える variant', () => {
	const releases = [
		{ version: '2.0.6+ota.1.0', channel: 'production', withdrawn: false },
		{ version: '2.0.6+ota.1.1', channel: 'production', withdrawn: false, variantInfo: { a: { version: '1.1' }, b: { version: '2.0' }, c: { version: '1' }, d: { version: '1' } } },
	];
	const base = { version: '2.0.6+ota.1.0', variants: { a: { version: '1.0' }, b: { version: '2.0' } } };
	const got = regressionsFromLatestProduction({ releases, base, only: ['c'], drop: [] });
	assert.equal(got.length, 2);
	assert.match(got[0], /a が最新の production の版 2\.0\.6\+ota\.1\.1 の 1\.1 から 1\.0 に戻る/);
	assert.match(got[1], /d は.*無い（配ると消える）/);
	assert.deepEqual(regressionsFromLatestProduction({ releases, base: { version: '2.0.6+ota.1.1', variants: {} }, only: [], drop: [] }), []);
});

test('planPartial: --only を手元から、ほかを引き継ぎ、--drop を外す', () => {
	const got = planPartial({ base: baseRelease, only: ['io'], drop: ['mistems'], localVersions: { io: '2026.7.0-mhq.5-ririca.0' } });
	assert.deepEqual(got, { inherited: ['2026.11.1'], errors: [] });
	// 新しい variant（基準の版に無い）も --only で足せる
	assert.deepEqual(planPartial({ base: baseRelease, only: ['cluckey'], drop: [], localVersions: { cluckey: '1.0.0' } }).inherited, ['2026.11.1', 'io', 'mistems']);
});

test('planPartial: --only なし・手元に無い・古い版・--drop の誤りで止める', () => {
	assert.match(planPartial({ base: baseRelease, only: [], drop: [], localVersions: {} }).errors.join(), /--only/);
	assert.match(planPartial({ base: baseRelease, only: ['io'], drop: [], localVersions: {} }).errors.join(), /手元の frontends/);
	const down = planPartial({ base: baseRelease, only: ['mistems'], drop: [], localVersions: { mistems: '2026.12.0-MISTEMS.125-ririca.0' } });
	assert.match(down.errors.join(), /古い.*--allow-downgrade/);
	assert.deepEqual(planPartial({ base: baseRelease, only: ['mistems'], drop: [], localVersions: { mistems: '2026.12.0-MISTEMS.125-ririca.0' }, allowDowngrade: true }).errors, []);
	assert.match(planPartial({ base: baseRelease, only: ['io'], drop: ['nope'], localVersions: { io: '2026.7.0-mhq.4a-ririca.0' } }).errors.join(), /--drop の nope/);
	assert.match(planPartial({ base: baseRelease, only: ['io'], drop: ['io'], localVersions: { io: '2026.7.0-mhq.4a-ririca.0' } }).errors.join(), /両方/);
});

test('parseOnlyList: --only none は単独のときだけ「手元から取らない」', () => {
	assert.deepEqual(parseOnlyList(['io', 'cluckey']), { only: ['io', 'cluckey'], noLocal: false, error: null });
	assert.deepEqual(parseOnlyList(['none']), { only: [], noLocal: true, error: null });
	assert.deepEqual(parseOnlyList([]), { only: [], noLocal: false, error: null });
	assert.match(parseOnlyList(['none', 'io']).error, /一緒に挙げられません/);
});

test('planPartial: --only none は手元から取らずに全部を引き継ぐ（--drop だけも組める）', () => {
	assert.deepEqual(planPartial({ base: baseRelease, only: [], drop: [], localVersions: {}, noLocal: true }), { inherited: ['2026.11.1', 'io', 'mistems'], errors: [] });
	assert.deepEqual(planPartial({ base: baseRelease, only: [], drop: ['io'], localVersions: {}, noLocal: true }), { inherited: ['2026.11.1', 'mistems'], errors: [] });
	assert.match(planPartial({ base: baseRelease, only: [], drop: ['2026.11.1', 'io', 'mistems'], localVersions: {}, noLocal: true }).errors.join(), /1 本もありません/);
	// 「--only が要る」は none を案内する
	assert.match(planPartial({ base: baseRelease, only: [], drop: [], localVersions: {} }).errors.join(), /--only none/);
});

test('sourcemapUploadTargets: マップを作らない variant とマップのディレクトリが無い variant を渡さない', () => {
	const got = sourcemapUploadTargets({
		names: ['cluckey', 'io', 'mistems'],
		states: { cluckey: 'no-maps', io: true, mistems: false },
		hasMapsDir: (name) => name !== 'mistems',
	});
	assert.deepEqual(got, { targets: ['io'], skipped: [{ name: 'cluckey', reason: 'no-maps' }, { name: 'mistems', reason: 'no-dir' }] });
	assert.deepEqual(sourcemapUploadTargets({ names: [], states: {}, hasMapsDir: () => true }), { targets: [], skipped: [] });
});

test('namesMissingDebugIds: false だけを挙げ、no-maps は通す', () => {
	assert.deepEqual(namesMissingDebugIds(['a', 'b', 'c'], { a: true, b: false, c: 'no-maps' }), ['b']);
});

test('reuseFromFor・inheritVariantRef・variantAssetsForRelease: 写すものと除くもの', () => {
	assert.deepEqual(reuseFromFor(baseRelease, ['io']), { base: '2.0.6+ota.1.1', variants: { io: assets('2026.7.0-mhq.4a-ririca.0') } });
	const copied = inheritVariantRef(baseRelease.variants.io);
	assert.deepEqual(copied, baseRelease.variants.io);
	copied.langParts['ja-JP'].files = 99;
	assert.equal(baseRelease.variants.io.langParts['ja-JP'].files, 1, '複製して写す');
	assert.equal(inheritVariantRef(baseRelease.variants['2026.11.1']).debugIds, true);
	assert.deepEqual(variantAssetsForRelease({ ...assets('1'), quirks: ['x'] }), assets('1'));
});

test('parseDownloadUrl: 本番の CDN と手元の Worker の形を読む', () => {
	const sha = '0'.repeat(64);
	assert.deepEqual(parseDownloadUrl(`https://ririca-cdn.riinswork.space/files/k1/${sha}`), { keyId: 'k1', sha });
	assert.deepEqual(parseDownloadUrl(`http://localhost:8787/files/${sha}?k=plain`), { keyId: 'plain', sha });
	assert.equal(parseDownloadUrl('https://example.com/x'), null);
	assert.equal(parseDownloadUrl('not a url'), null);
});

test('latestUpstream: 本家の月次の variant のうち最新', () => {
	assert.equal(latestUpstream(['io', '2026.9.1', '2026.11.1', '2026.10.1']), '2026.11.1');
	assert.equal(latestUpstream(['io']), null);
});

test('mergeShellAssetEntries: 基準の版の素材を土台に、手元にしかない名前を足す', () => {
	const CDN = 'https://ririca-cdn.riinswork.space';
	const fileUrl = (keyId, sha) => `${CDN}/files/${keyId}/${sha}`;
	const h = (c) => c.repeat(64);
	const baseEntries = [
		{ file_name: 'index.html', file_hash: 'old', download_url: fileUrl('k1', h('1')), file_size: 1 },
		{ file_name: 'client-assets/sounds/a.mp3', file_hash: 's-a', download_url: fileUrl('k1', h('2')), file_size: 2 },
		{ file_name: 'twemoji/1f600.svg', file_hash: 's-t', download_url: fileUrl('k1', h('3')), file_size: 3 },
	];
	const localEntries = [
		{ file_name: 'index.html', file_hash: 'new', download_url: fileUrl('k1', h('4')), file_size: 4, sha: h('4') },
		{ file_name: 'client-assets/sounds/a.mp3', file_hash: 'l-a', download_url: fileUrl('k1', h('5')), file_size: 5, sha: h('5') },
		{ file_name: 'client-assets/sounds/flush.mp3', file_hash: 'l-f', download_url: fileUrl('k1', h('6')), file_size: 6, sha: h('6') },
	];
	const got = mergeShellAssetEntries({ localEntries, baseEntries, fileUrl, keyId: 'k1', preferLocalClientAssets: false });
	assert.deepEqual(got.errors, []);
	assert.equal(got.inheritedCount, 2);
	assert.deepEqual(got.entries.map((e) => [e.file_name, e.file_hash]), [
		['client-assets/sounds/a.mp3', 's-a'],
		['client-assets/sounds/flush.mp3', 'l-f'],
		['index.html', 'new'],
		['twemoji/1f600.svg', 's-t'],
	]);
	assert.equal(got.entries.find((e) => e.file_name === 'twemoji/1f600.svg').sha, h('3'));
	// 手元に本家の最新があるときは、同じ名前の client-assets も手元を使う
	const preferLocal = mergeShellAssetEntries({ localEntries, baseEntries, fileUrl, keyId: 'k1', preferLocalClientAssets: true });
	assert.equal(preferLocal.entries.find((e) => e.file_name === 'client-assets/sounds/a.mp3').file_hash, 'l-a');
});

test('mergeShellAssetEntries: 引き継ぐ項目の download_url が送り先・鍵と違えば止める', () => {
	const sha = '7'.repeat(64);
	const local = (keyId, s) => `http://localhost:8787/files/${s}?k=${keyId}`;
	const baseEntries = [{ file_name: 'client-assets/sounds/a.mp3', file_hash: 'x', download_url: `https://ririca-cdn.riinswork.space/files/k1/${sha}`, file_size: 1 }];
	const got = mergeShellAssetEntries({ localEntries: [], baseEntries, fileUrl: local, keyId: 'k1', preferLocalClientAssets: false });
	assert.equal(got.errors.length, 1);
	assert.match(got.errors[0], /download_url/);
	const otherKey = mergeShellAssetEntries({ localEntries: [], baseEntries, fileUrl: (k, s) => `https://ririca-cdn.riinswork.space/files/${k}/${s}`, keyId: 'k2', preferLocalClientAssets: false });
	assert.equal(otherKey.errors.length, 1);
});

test('parsePartText: 断片の本文を項目の配列にする', () => {
	assert.deepEqual(parsePartText('{"a":1},{"a":2}'), [{ a: 1 }, { a: 2 }]);
	assert.deepEqual(parsePartText(''), []);
});
