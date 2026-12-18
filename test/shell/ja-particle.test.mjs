// 名前のあとに助詞を続ける（src/shell/ja-particle.js）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withParticle } from '../../src/shell/ja-particle.js';

test('英数字で終わる名前のときだけ、助詞の前に空白を入れる', () => {
	assert.equal(withParticle('本家 Misskey のバージョン 2026.12.0', 'に'), '本家 Misskey のバージョン 2026.12.0 に');
	assert.equal(withParticle('misskey.io', 'を'), 'misskey.io を');
	assert.equal(withParticle('misskey.io 用のフォーク', 'を'), 'misskey.io 用のフォークを');
	assert.equal(withParticle('日本語（関西弁）の言語データ', 'の'), '日本語（関西弁）の言語データの');
	assert.equal(withParticle('', 'を'), 'を');
	assert.equal(withParticle(null, 'を'), 'を');
});
