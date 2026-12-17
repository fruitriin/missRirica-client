import { describe, expect, it } from 'vitest';
import { collectReleasePartHashes, compareVersions, decideCheck, normalizeConfig, parseVersion, selectManifestParts, selectVariants, storeFor, validateRelease } from '../src/release';
import { DEFAULT_CONFIG, type Release } from '../src/types';

const sha = (c: string) => c.repeat(64);

function release(version: string, extra: Partial<Release> = {}): Release {
	return {
		version,
		native: version.split('+')[0],
		channel: 'production',
		withdrawn: false,
		publishedAt: '2026-12-04T00:00:00Z',
		keyId: 'plain',
		sessionKey: null,
		shell: { part: sha('a'), files: 10, bytes: 100 },
		variants: {
			'2026.11.1': { part: sha('b'), files: 5, bytes: 50, version: '2026.11.1-ririca.0' },
			mistems: { part: sha('c'), files: 5, bytes: 50, version: '2026.12.0-MISTEMS.125-ririca.0' },
		},
		catalog: { default: '2026.11.1', variants: { '2026.11.1': '2026.11.1-ririca.0', mistems: '2026.12.0-MISTEMS.125-ririca.0' } },
		...extra,
	};
}

const query = { platform: 'ios' as const, native: '2.0.1', build: '23', current: null, channel: 'production' as const };

// 版名の例はシェルの test/shell/ota-version.test.mjs と同じものを通す（src/shell/ota-version.js と規則を揃えるため）
describe('parseVersion', () => {
	it('古い形の版名を分解する', () => {
		expect(parseVersion('2.0.1+ota.20261204.1')).toEqual({ native: '2.0.1', form: 'date', date: '20261204', seq: 1 });
	});
	it('新しい形の版名を分解する（Plan 0024）', () => {
		expect(parseVersion('2.0.6+ota.3.2')).toEqual({ native: '2.0.6', form: 'rev', n: 3, m: 2 });
		expect(parseVersion('2.0.6+ota.0.1')).toEqual({ native: '2.0.6', form: 'rev', n: 0, m: 1 });
		expect(parseVersion('2.0.6+ota.12.0')).toEqual({ native: '2.0.6', form: 'rev', n: 12, m: 0 });
	});
	it('形の違う版名を拒む', () => {
		for (const v of ['2.0.1', '2.0.1-ota.1', '2.0.1+ota.2026124.1', '2.0+ota.20261204.1', '../x', '2.0.6+ota.01.0', '2.0.6+ota.1', '2.0.6+ota.1.2.3', '2.0.6+ota.1234567.0', '2.0.6+ota.-1.0']) {
			expect(parseVersion(v)).toBeNull();
		}
	});
});

describe('compareVersions', () => {
	it('古い形 < 新しい形。新しい形どうしは (n, m) の数値で比べる', () => {
		const sorted = ['2.0.5+ota.3.0', '2.0.5+ota.20261217.3', '2.0.5+ota.10.0', '2.0.5+ota.3.10', '2.0.5+ota.20261216.5', '2.0.5+ota.3.2', '2.0.5+ota.0.1']
			.sort(compareVersions);
		expect(sorted).toEqual(['2.0.5+ota.20261216.5', '2.0.5+ota.20261217.3', '2.0.5+ota.0.1', '2.0.5+ota.3.0', '2.0.5+ota.3.2', '2.0.5+ota.3.10', '2.0.5+ota.10.0']);
	});
});

describe('decideCheck（古い形と新しい形が並ぶとき。Plan 0024）', () => {
	it('古い形の release が並んでいても、新しい形の版を最新として返す', () => {
		const mixed = [release('2.0.1+ota.20261217.3'), release('2.0.1+ota.1.0'), release('2.0.1+ota.20261216.9')];
		expect(decideCheck(query, DEFAULT_CONFIG, mixed).version).toBe('2.0.1+ota.1.0');
	});
	it('新しい形どうしは m の数値で比べる（.10 > .9）', () => {
		const list = [release('2.0.1+ota.1.10'), release('2.0.1+ota.1.9')];
		expect(decideCheck(query, DEFAULT_CONFIG, list).version).toBe('2.0.1+ota.1.10');
	});
	it('古い形しか無いストアの版の端末には、今までどおり古い形の最新を返す', () => {
		const old = [release('2.0.1+ota.20261217.3'), release('2.0.1+ota.20261216.9'), release('2.0.2+ota.1.0', { native: '2.0.2' })];
		expect(decideCheck(query, DEFAULT_CONFIG, old).version).toBe('2.0.1+ota.20261217.3');
	});
});

describe('decideCheck', () => {
	const releases = [
		release('2.0.1+ota.20261204.1'),
		release('2.0.1+ota.20261205.1', { channel: 'beta' }),
	];

	it('production の端末には production の最新を返す', () => {
		expect(decideCheck(query, DEFAULT_CONFIG, releases).version).toBe('2.0.1+ota.20261204.1');
	});
	it('beta の端末には beta を含めた最新を返す', () => {
		expect(decideCheck({ ...query, channel: 'beta' }, DEFAULT_CONFIG, releases).version).toBe('2.0.1+ota.20261205.1');
	});
	it('設定の betaBuilds に入っているビルドは beta として扱う', () => {
		const config = normalizeConfig({ betaBuilds: { ios: ['23'] } });
		const result = decideCheck(query, config, releases);
		expect(result.version).toBe('2.0.1+ota.20261205.1');
		expect(result.channel).toBe('beta');
	});
	it('審査中のビルドには返さない', () => {
		const config = normalizeConfig({ holdBuilds: { ios: ['23'] } });
		expect(decideCheck(query, config, releases)).toMatchObject({ version: null, reason: 'hold' });
		// 別のプラットフォームの同じ番号には影響しない
		expect(decideCheck({ ...query, platform: 'android' }, config, releases).version).toBe('2.0.1+ota.20261204.1');
	});
	it('緊急停止中は何も返さない', () => {
		expect(decideCheck(query, normalizeConfig({ paused: true }), releases)).toMatchObject({ version: null, reason: 'paused' });
	});
	it('取り下げた版を飛ばし、端末の今の版が取り下げられていれば知らせる', () => {
		const list = [release('2.0.1+ota.20261204.1'), release('2.0.1+ota.20261204.2', { withdrawn: true })];
		const result = decideCheck({ ...query, current: '2.0.1+ota.20261204.2' }, DEFAULT_CONFIG, list);
		expect(result.version).toBe('2.0.1+ota.20261204.1');
		expect(result.currentWithdrawn).toBe(true);
	});
	it('配れる版が無ければ null（取り下げなら同梱へ戻す合図）', () => {
		const list = [release('2.0.1+ota.20261204.1', { withdrawn: true })];
		expect(decideCheck({ ...query, current: '2.0.1+ota.20261204.1' }, DEFAULT_CONFIG, list))
			.toMatchObject({ version: null, reason: 'none', currentWithdrawn: true });
	});
	it('ストアの版が違う版は返さない', () => {
		expect(decideCheck({ ...query, native: '2.0.2' }, DEFAULT_CONFIG, releases).version).toBeNull();
	});
	it('返すときは variant の情報を付ける', () => {
		expect(decideCheck(query, DEFAULT_CONFIG, releases).catalog?.default).toBe('2026.11.1');
	});
	it('ストアの最新版が設定されていなければ store を付けない', () => {
		expect('store' in decideCheck(query, DEFAULT_CONFIG, releases)).toBe(false);
	});
	it('ストアの最新版をプラットフォームごとに付ける（緊急停止中・審査中・配る版が無いときも）', () => {
		const config = normalizeConfig({ storeVersions: { ios: '2.0.3' } });
		expect(decideCheck(query, config, releases).store).toEqual({ version: '2.0.3', url: 'https://apps.apple.com/app/id1659214999' });
		expect('store' in decideCheck({ ...query, platform: 'android' }, config, releases)).toBe(false);
		const held = normalizeConfig({ storeVersions: { ios: '2.0.3' }, holdBuilds: { ios: ['23'] } });
		expect(decideCheck(query, held, releases)).toMatchObject({ version: null, reason: 'hold', store: { version: '2.0.3' } });
		const paused = normalizeConfig({ storeVersions: { ios: '2.0.3' }, paused: true });
		expect(decideCheck(query, paused, releases)).toMatchObject({ version: null, reason: 'paused', store: { version: '2.0.3' } });
		expect(decideCheck({ ...query, native: '2.0.9' }, config, releases)).toMatchObject({ version: null, reason: 'none', store: { version: '2.0.3' } });
	});
});

describe('storeFor', () => {
	it('Android は Play のページを返す', () => {
		const config = normalizeConfig({ storeVersions: { android: '2.0.3' } });
		expect(storeFor(config, 'android')).toEqual({ version: '2.0.3', url: 'https://play.google.com/store/apps/details?id=space.riinswork.missririca' });
		expect(storeFor(config, 'ios')).toBeNull();
	});
});

describe('selectVariants', () => {
	const r = release('2.0.1+ota.20261204.1');
	it('版に無い名前と重複を捨てる', () => {
		expect(selectVariants(r, ['mistems', 'nothing', 'mistems', '../etc'])).toEqual(['mistems']);
	});
	it('何も残らなければ既定を入れる', () => {
		expect(selectVariants(r, [])).toEqual(['2026.11.1']);
		expect(selectVariants(r, 'x')).toEqual(['2026.11.1']);
	});
	it('Object.prototype のプロパティ名は variant として扱わない', () => {
		expect(selectVariants(r, ['toString', 'constructor', 'valueOf', 'hasOwnProperty'])).toEqual(['2026.11.1']);
	});
});

describe('normalizeConfig', () => {
	it('欠けた項目を補い、ビルド番号でない値を捨てる', () => {
		expect(normalizeConfig({ holdBuilds: { ios: ['23', 'x', 24] } })).toEqual({
			paused: false,
			holdBuilds: { ios: ['23', '24'], android: [] },
			betaBuilds: { ios: [], android: [] },
			storeVersions: { ios: null, android: null },
		});
		expect(normalizeConfig(null)).toEqual(DEFAULT_CONFIG);
	});
	it('ストアの最新版は major.minor.patch の形だけを受け付ける', () => {
		expect(normalizeConfig({ storeVersions: { ios: '2.0.3', android: '2.0' } }).storeVersions).toEqual({ ios: '2.0.3', android: null });
		expect(normalizeConfig({ storeVersions: { ios: '2.0.3+ota.20261205.1', android: 203 } }).storeVersions).toEqual({ ios: null, android: null });
		expect(normalizeConfig({ storeVersions: 'x' }).storeVersions).toEqual({ ios: null, android: null });
	});
});

describe('validateRelease', () => {
	it('新しい形の版名とシェルの指紋（shell.hash）を受け付けて保つ', () => {
		const checked = validateRelease(release('2.0.6+ota.1.0', { shell: { part: sha('a'), files: 10, bytes: 100, hash: sha('d') } }));
		expect('release' in checked && checked.release.shell).toEqual({ part: sha('a'), files: 10, bytes: 100, hash: sha('d') });
	});
	it('シェルの指紋が無い release（古い配信のスクリプト）も通し、形の違う指紋は拒む', () => {
		const old = validateRelease(release('2.0.5+ota.20261217.3'));
		expect('release' in old && old.release.shell).toEqual({ part: sha('a'), files: 10, bytes: 100 });
		expect(validateRelease(release('2.0.6+ota.1.0', { shell: { part: sha('a'), files: 10, bytes: 100, hash: 'xyz' } }))).toHaveProperty('error');
	});
	it('正しいメタデータを通す', () => {
		expect('release' in validateRelease(release('2.0.1+ota.20261204.1'))).toBe(true);
	});
	it('暗号化ありなのに sessionKey が無ければ拒む', () => {
		expect(validateRelease(release('2.0.1+ota.20261204.1', { keyId: 'k1' }))).toEqual({ error: 'sessionKey required' });
	});
	it('既定の variant が無ければ拒む', () => {
		const r = release('2.0.1+ota.20261204.1');
		r.catalog.default = 'io';
		expect('error' in validateRelease(r)).toBe(true);
	});
	it('native と版名が食い違えば拒む', () => {
		expect('error' in validateRelease(release('2.0.1+ota.20261204.1', { native: '2.0.2' }))).toBe(true);
	});
	it('catalog.default に Object.prototype 名は使えない', () => {
		const r = release('2.0.1+ota.20261204.1');
		r.catalog.default = 'toString';
		expect('error' in validateRelease(r)).toBe(true);
	});
	it('files / bytes が非負整数でない断片を拒む', () => {
		const bad = release('2.0.1+ota.20261204.1');
		bad.shell = { part: sha('a'), files: -1, bytes: 100 };
		expect('error' in validateRelease(bad)).toBe(true);
		const badVar = release('2.0.1+ota.20261204.1');
		badVar.variants.mistems = { part: sha('c'), files: 5, bytes: Number.NaN, version: '1' };
		expect('error' in validateRelease(badVar)).toBe(true);
	});
	it('commonPart / langParts の検証を行う', () => {
		const ok = release('2.0.1+ota.20261204.1');
		ok.variants['2026.11.1'] = {
			...ok.variants['2026.11.1'],
			commonPart: { part: sha('1'), files: 2, bytes: 20 },
			langParts: {
				'ja-JP': { part: sha('2'), files: 2, bytes: 20 },
				'en-US': { part: sha('3'), files: 1, bytes: 10 },
			},
		};
		const res = validateRelease(ok);
		expect('release' in res).toBe(true);
		if ('release' in res) {
			expect(res.release.variants['2026.11.1'].commonPart?.part).toBe(sha('1'));
			expect(Object.keys(res.release.variants['2026.11.1'].langParts ?? {})).toEqual(['ja-JP', 'en-US']);
		}
		const badLang = release('2.0.1+ota.20261204.1');
		badLang.variants['2026.11.1'].langParts = { '../bad': { part: sha('2'), files: 1, bytes: 10 } };
		expect('error' in validateRelease(badLang)).toBe(true);
		const zeroFiles = release('2.0.1+ota.20261204.1');
		zeroFiles.variants['2026.11.1'].commonPart = { part: sha('1'), files: 0, bytes: 0 };
		expect('error' in validateRelease(zeroFiles)).toBe(true);
		const mismatch = release('2.0.1+ota.20261204.1');
		mismatch.variants['2026.11.1'] = {
			...mismatch.variants['2026.11.1'],
			commonPart: { part: sha('1'), files: 1, bytes: 10 },
			langParts: { 'ja-JP': { part: sha('2'), files: 1, bytes: 10 } },
		};
		expect('error' in validateRelease(mismatch)).toBe(true);
	});
});

describe('selectManifestParts / collectReleasePartHashes', () => {
	const splitRelease = release('2.0.1+ota.20261204.1', {
		variants: {
			'2026.11.1': {
				part: sha('b'),
				files: 7,
				bytes: 70,
				version: '2026.11.1-ririca.0',
				commonPart: { part: sha('1'), files: 1, bytes: 10 },
				langParts: {
					'ja-JP': { part: sha('2'), files: 2, bytes: 20 },
					'en-US': { part: sha('3'), files: 2, bytes: 20 },
					'ja-KS': { part: sha('4'), files: 2, bytes: 20 },
				},
			},
			mistems: { part: sha('c'), files: 5, bytes: 50, version: '2026.12.0-MISTEMS.125-ririca.0' },
		},
	});

	it('langs 未指定または空なら従来の全言語断片を返す', () => {
		expect(selectManifestParts(splitRelease, ['2026.11.1'], undefined)).toEqual({
			refs: [splitRelease.shell, splitRelease.variants['2026.11.1']],
			langs: null,
		});
		expect(selectManifestParts(splitRelease, ['2026.11.1'], [])).toEqual({
			refs: [splitRelease.shell, splitRelease.variants['2026.11.1']],
			langs: null,
		});
	});

	it('langs 指定時は共通断片＋指定言語のみを返す', () => {
		const res = selectManifestParts(splitRelease, ['2026.11.1'], ['ja-JP']);
		expect(res.langs).toEqual(['ja-JP']);
		expect(res.refs.map((r) => r.part)).toEqual([sha('a'), sha('1'), sha('2')]);
	});

	it('複数言語を指定すると必要な言語だけ返す', () => {
		const res = selectManifestParts(splitRelease, ['2026.11.1'], ['ja-JP', 'en-US', 'ja-JP']);
		expect(res.langs).toEqual(['en-US', 'ja-JP']);
		expect(res.refs.map((r) => r.part)).toEqual([sha('a'), sha('1'), sha('3'), sha('2')]);
	});

	it('全言語カバー時は結合済みの従来断片 1 つを使い R2 読み出しを減らす', () => {
		const res = selectManifestParts(splitRelease, ['2026.11.1'], ['ja-JP', 'en-US', 'ja-KS']);
		expect(res.langs).toEqual(['en-US', 'ja-JP', 'ja-KS']);
		expect(res.refs.map((r) => r.part)).toEqual([sha('a'), sha('b')]);
	});

	it('未知言語のみのときは ja-JP へフォールバックする', () => {
		const res = selectManifestParts(splitRelease, ['2026.11.1'], ['fr-FR']);
		expect(res.langs).toEqual(['ja-JP']);
		expect(res.refs.map((r) => r.part)).toEqual([sha('a'), sha('1'), sha('2')]);
	});

	it('langParts を持たない旧 variant は従来断片のまま返す', () => {
		const res = selectManifestParts(splitRelease, ['mistems'], ['ja-JP']);
		expect(res.langs).toBeNull();
		expect(res.refs.map((r) => r.part)).toEqual([sha('a'), sha('c')]);
	});

	it('collectReleasePartHashes が全断片ハッシュを重複なく集める', () => {
		const hashes = collectReleasePartHashes(splitRelease).sort();
		expect(hashes).toEqual([sha('1'), sha('2'), sha('3'), sha('4'), sha('a'), sha('b'), sha('c')].sort());
	});
});
