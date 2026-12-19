// 報告に載せる外の文字列の整形（コードレビュー L3）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskUrls, safeError, safeText } from '../../script/variant-watch/lib/text.mjs';

test('制御文字・<>@・バッククォートを除き、長さを制限する', () => {
	assert.equal(safeText('2026.12.0-x\n<!channel> @here `rm`'), '2026.12.0-x !channel here rm');
	assert.equal(safeText('a‮b\u0007c'), 'a b c');
	assert.equal(safeText('x'.repeat(200), 10), `${'x'.repeat(9)}…`);
	assert.equal(safeText(null), '');
});

test('エラー文の URL を伏せる', () => {
	assert.equal(maskUrls('fatal: unable to access https://user:tok@github.com/a/b.git/: 403'), 'fatal: unable to access [URL] 403');
	assert.equal(maskUrls('push to git@github.com:fruitriin/misskey4ririca.git failed'), 'push to [URL] failed');
	assert.equal(safeError('error <https://x.example/y>\nnext'), 'error [URL] next');
});
