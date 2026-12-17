// 裏でダウンロードしているフォーク・バージョンと言語データの System Message の文言（ota-progress-view.js。2026-12-10）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backgroundFetchMessage, fallbackLangPhrase, fallbackScreenPhrase, langDisplayName, variantSubject } from '../../src/shell/ota-progress-view.js';

const screen = { subject: variantSubject('io', 'misskey.example'), fallback: fallbackScreenPhrase('2026.11.1') };
const lang = { subject: '日本語（関西弁）の言語データ', fallback: fallbackLangPhrase('ja-JP') };

test('言語の名前は人が読める形', () => {
	assert.equal(langDisplayName('ja-KS'), '日本語（関西弁）');
	assert.equal(langDisplayName('ja-JP'), '日本語');
	assert.equal(langDisplayName('en-US'), '英語');
	assert.match(langDisplayName('fr-FR'), /フランス語/);
	assert.equal(langDisplayName(''), '');
});

test('代わりのフォーク・バージョン: 本家のタグは「本家 Misskey」、フォークはサーバーの名前で言う', () => {
	assert.equal(fallbackScreenPhrase('2026.11.1'), '本家 Misskey として起動しています');
	assert.equal(fallbackScreenPhrase('2025.12.2'), '本家 Misskey として起動しています');
	assert.equal(fallbackScreenPhrase('io'), 'misskey.io 用のフォークで起動しています');
	assert.equal(fallbackScreenPhrase('mistems'), 'misskey.systems 用のフォークで起動しています');
	assert.equal(fallbackScreenPhrase('tempura'), 'tempura 用のフォークで起動しています');
	assert.equal(fallbackLangPhrase('ja-JP'), '日本語で表示しています');
	assert.equal(fallbackLangPhrase(null), 'ほかの言語で表示しています');
});

test('取りに行くフォーク・バージョンの言い方: 本家のタグは「本家 Misskey のバージョン」、フォークは「<サーバー> 用のフォーク」', () => {
	assert.equal(variantSubject('2026.12.0', 'misskey.example'), '本家 Misskey のバージョン 2026.12.0');
	assert.equal(variantSubject('io', 'misskey.io'), 'misskey.io 用のフォーク');
	assert.equal(variantSubject('tempura', 'misskey.vip'), 'misskey.vip 用のフォーク');
});

test('段階ごとの本文（ダウンロードが終わるまでの代わりを添える）', () => {
	assert.equal(backgroundFetchMessage({ ...screen, stage: 'prepare' }), 'misskey.example 用のフォークのダウンロードを準備しています。代わりに本家 Misskey として起動しています');
	assert.equal(backgroundFetchMessage({ ...screen, stage: 'download', percent: 42 }), 'misskey.example 用のフォークをダウンロードしています 42%。代わりに本家 Misskey として起動しています');
	assert.equal(backgroundFetchMessage({ ...screen, stage: 'mostly' }), 'misskey.example 用のフォークをダウンロードしています（7 割以上済み）。代わりに本家 Misskey として起動しています');
	assert.equal(backgroundFetchMessage({ ...lang, stage: 'finish' }), '日本語（関西弁）の言語データのダウンロードを仕上げています。代わりに日本語で表示しています');
	assert.equal(backgroundFetchMessage({ ...screen, stage: 'ready' }), 'misskey.example 用のフォークを用意しました。次にアプリを開いたときに切り替わります');
	assert.equal(backgroundFetchMessage({ ...lang, stage: 'failed' }), '日本語（関西弁）の言語データをダウンロードできませんでした。通信できるところで開き直すと、もう一度ダウンロードします');
});

test('ソフトの事情の語（手元・同梱・バンドル・variant・OTA・版）と、variant を指す「画面」を使わない', () => {
	for (const subject of [variantSubject('io', 'misskey.example'), variantSubject('2026.12.0', 'misskey.example')]) {
		for (const fallback of [fallbackScreenPhrase('2026.11.1'), fallbackScreenPhrase('io'), fallbackLangPhrase('ja-JP')]) {
			for (const stage of ['prepare', 'download', 'mostly', 'finish', 'ready', 'failed']) {
				const text = backgroundFetchMessage({ subject, fallback, stage, percent: 10 });
				assert.doesNotMatch(text, /手元|同梱|バンドル|variant|OTA|版|画面/);
			}
		}
	}
});
