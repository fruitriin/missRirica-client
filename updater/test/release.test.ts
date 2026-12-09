import { describe, expect, it } from 'vitest';
import { decideCheck, normalizeConfig, parseVersion, selectVariants, storeFor, validateRelease } from '../src/release';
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

describe('parseVersion', () => {
	it('版名を分解する', () => {
		expect(parseVersion('2.0.1+ota.20261204.1')).toEqual({ native: '2.0.1', date: '20261204', n: 1 });
	});
	it('形の違う版名を拒む', () => {
		for (const v of ['2.0.1', '2.0.1-ota.1', '2.0.1+ota.2026124.1', '2.0+ota.20261204.1', '../x']) {
			expect(parseVersion(v)).toBeNull();
		}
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
});
