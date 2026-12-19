// 判定の規則の確かめの例（test/variant-watch/rule-cases.json）が、いまの script/variant-rules.json と script/flavors.json で期待どおりに選ばれるか。
// variant-watch（Plan 0010）が新しい fork を足すと例が 1 行増える。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recommendVariant } from '../../src/shell/variant-select.js';
import { composeRules } from '../../script/variant-watch/lib/classify.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf-8'));
const table = read('../../script/variant-rules.json');
const names = read('../../script/flavors.json').flavors.map((f) => f.flavor);
const { cases } = read('./rule-cases.json');

for (const c of cases) {
	test(`${c.version}${c.repositoryUrl != null ? `（${c.repositoryUrl}）` : ''} → ${c.expect}`, () => {
		assert.ok(names.includes(c.expect), `${c.expect} が script/flavors.json に無い`);
		assert.equal(recommendVariant(c.version, composeRules(table), names, c.repositoryUrl ?? null), c.expect);
	});
}
