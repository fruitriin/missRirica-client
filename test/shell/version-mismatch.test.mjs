// 版の不一致を送るかの判定（src/shell/version-mismatch.js）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogVariantFor, variantBaseVersion } from '../../src/shell/version-mismatch.js';
import { sameServerVersion } from '../../src/shell/variant-select.js';

const catalog = { variants: { '2026.11.1': '2026.11.1-ririca.3', io: '2026.11.1-io.3r-ririca.2', mistems: '2026.11.0-mistems.5-ririca.1' } };

test('variant の版から元の版を取り出す', () => {
	assert.equal(variantBaseVersion('2026.11.1-io.3r-ririca.2'), '2026.11.1-io.3r');
	assert.equal(variantBaseVersion('2026.11.1'), '2026.11.1');
	assert.equal(variantBaseVersion(undefined), '');
	// 旧ビルドの「-ririca.N-<flavor>」
	assert.equal(variantBaseVersion('2026.11.1-ririca.0-mistems'), '2026.11.1');
	// sushi.ski はビルドで -ririca.N の後ろに「+sushi.…」が付く。-ririca.N だけを外す
	assert.equal(variantBaseVersion('2026.11.0-ririca.0+sushi.1.1.2'), '2026.11.0+sushi.1.1.2');
	assert.equal(variantBaseVersion('2026.11.1-juice+5.1-ririca.0'), '2026.11.1-juice+5.1');
});

test('sushi.ski の variant の版はサーバーの「+sushi.」の版に合う', () => {
	const sushiCatalog = { variants: { sushi: '2026.11.0-ririca.0+sushi.1.1.2' } };
	assert.equal(catalogVariantFor(sushiCatalog, '2026.11.0+sushi.1.1.2', sameServerVersion), 'sushi');
	assert.equal(catalogVariantFor(sushiCatalog, '2026.11.0+sushi.1.1.3', sameServerVersion), null);
	assert.equal(catalogVariantFor(sushiCatalog, '2026.11.0', sameServerVersion), null);
});

test('OTA で取れる variant がサーバーの版に合えば、その名前を返す（報告しない）', () => {
	assert.equal(catalogVariantFor(catalog, '2026.11.1-io.3r', sameServerVersion), 'io');
	// io / mhq の名前の違い・コミットのハッシュは同じ版とみなす（sameServerVersion）
	assert.equal(catalogVariantFor(catalog, '2026.11.1-mhq.3r', sameServerVersion), 'io');
	assert.equal(catalogVariantFor(catalog, '2026.11.1', sameServerVersion), '2026.11.1');
});

test('catalog に合う版が無い・catalog が無いときは null（これまでどおり報告する）', () => {
	assert.equal(catalogVariantFor(catalog, '2026.12.0', sameServerVersion), null);
	assert.equal(catalogVariantFor(null, '2026.11.1', sameServerVersion), null);
	assert.equal(catalogVariantFor({}, '2026.11.1', sameServerVersion), null);
	assert.equal(catalogVariantFor({ variants: { x: 42 } }, '2026.11.1', sameServerVersion), null);
});
