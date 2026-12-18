// 裏でダウンロードしているフォーク・バージョンと言語データの System Message の文言（ota-progress-view.js。2026-12-10）。実行: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backgroundFetchMessage, fallbackLangPhrase, fallbackScreenPhrase, forkServerLabel, langDisplayName, variantSubject } from '../../src/shell/ota-progress-view.js';

// サーバーの名前の表（元は script/variant-rules.json の labels。シェルのコードには持たず、呼び出し側が渡す）
const LABELS = { io: 'misskey.io', mistems: 'misskey.systems' };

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
	assert.equal(fallbackScreenPhrase('io', LABELS), 'misskey.io 用のフォークで起動しています');
	assert.equal(fallbackScreenPhrase('mistems', LABELS), 'misskey.systems 用のフォークで起動しています');
	assert.equal(fallbackScreenPhrase('2026.11.1', LABELS), '本家 Misskey として起動しています');
	// 表に無いフォーク・表を渡さないときは variant の名前で言う
	assert.equal(fallbackScreenPhrase('tempura', LABELS), 'tempura 用のフォークで起動しています');
	assert.equal(fallbackScreenPhrase('io'), 'io 用のフォークで起動しています');
	assert.equal(fallbackLangPhrase('ja-JP'), '日本語で表示しています');
	assert.equal(fallbackLangPhrase(null), 'ほかの言語で表示しています');
});

test('取りに行くフォーク・バージョンの言い方: 本家のタグは「本家 Misskey のバージョン」、フォークは「<サーバー> 用のフォーク」', () => {
	assert.equal(variantSubject('2026.12.0', 'misskey.example'), '本家 Misskey のバージョン 2026.12.0');
	assert.equal(variantSubject('io', 'misskey.io'), 'misskey.io 用のフォーク');
	assert.equal(variantSubject('tempura', 'misskey.vip'), 'misskey.vip 用のフォーク');
	// 接続先のホスト名が分からなければ、表の名前、それも無ければ variant の名前
	assert.equal(variantSubject('io', null, LABELS), 'misskey.io 用のフォーク');
	assert.equal(variantSubject('tempura', '', LABELS), 'tempura 用のフォーク');
	assert.equal(variantSubject('2026.12.0', null, LABELS), '本家 Misskey のバージョン 2026.12.0');
});

test('サーバーの名前の表を引く: 自分のキーだけを見る（Object の継承したプロパティを名前にしない）', () => {
	assert.equal(forkServerLabel('io', LABELS), 'misskey.io');
	assert.equal(forkServerLabel('nala', LABELS), 'nala');
	assert.equal(forkServerLabel('io', null), 'io');
	assert.equal(forkServerLabel('constructor', LABELS), 'constructor');
	assert.equal(forkServerLabel('toString', {}), 'toString');
});

test('段階ごとの本文（ダウンロードが終わるまでの代わりを添える）', () => {
	assert.equal(backgroundFetchMessage({ ...screen, stage: 'prepare' }), 'misskey.example 用のフォークのダウンロードを準備しています。代わりに本家 Misskey として起動しています');
	assert.equal(backgroundFetchMessage({ ...screen, stage: 'download', percent: 42 }), 'misskey.example 用のフォークをダウンロードしています 42%。代わりに本家 Misskey として起動しています');
	assert.equal(backgroundFetchMessage({ ...screen, stage: 'mostly' }), 'misskey.example 用のフォークをダウンロードしています（7 割以上済み）。代わりに本家 Misskey として起動しています');
	assert.equal(backgroundFetchMessage({ ...lang, stage: 'finish' }), '日本語（関西弁）の言語データのダウンロードを仕上げています。代わりに日本語で表示しています');
	assert.equal(backgroundFetchMessage({ ...screen, stage: 'ready' }), 'misskey.example 用のフォークを用意しました。次にアプリを開いたときに切り替わります');
	// 自動で切り替える直前（読み直す前）と、読み直したあと（2026-12-18）
	assert.equal(backgroundFetchMessage({ ...screen, stage: 'switching' }), 'misskey.example 用のフォークに切り替えています');
	assert.equal(backgroundFetchMessage({ ...screen, stage: 'switched' }), 'misskey.example 用のフォークに切り替えました');
	assert.equal(backgroundFetchMessage({ ...lang, stage: 'failed' }), '日本語（関西弁）の言語データをダウンロードできませんでした。通信できるところで開き直すと、もう一度ダウンロードします');
});

test('本家のバージョン（英数字で終わる主語）は、どの段階でも助詞の前に空白を入れる', () => {
	const upstream = { subject: variantSubject('2026.12.0', 'misskey.example'), fallback: fallbackScreenPhrase('2026.11.1') };
	const meanwhile = '代わりに本家 Misskey として起動しています';
	assert.equal(backgroundFetchMessage({ ...upstream, stage: 'prepare' }), `本家 Misskey のバージョン 2026.12.0 のダウンロードを準備しています。${meanwhile}`);
	assert.equal(backgroundFetchMessage({ ...upstream, stage: 'download', percent: 5 }), `本家 Misskey のバージョン 2026.12.0 をダウンロードしています 5%。${meanwhile}`);
	assert.equal(backgroundFetchMessage({ ...upstream, stage: 'mostly' }), `本家 Misskey のバージョン 2026.12.0 をダウンロードしています（7 割以上済み）。${meanwhile}`);
	assert.equal(backgroundFetchMessage({ ...upstream, stage: 'finish' }), `本家 Misskey のバージョン 2026.12.0 のダウンロードを仕上げています。${meanwhile}`);
	assert.equal(backgroundFetchMessage({ ...upstream, stage: 'ready' }), '本家 Misskey のバージョン 2026.12.0 を用意しました。次にアプリを開いたときに切り替わります');
	assert.equal(backgroundFetchMessage({ ...upstream, stage: 'switching' }), '本家 Misskey のバージョン 2026.12.0 に切り替えています');
	assert.equal(backgroundFetchMessage({ ...upstream, stage: 'switched' }), '本家 Misskey のバージョン 2026.12.0 に切り替えました');
	assert.equal(backgroundFetchMessage({ ...upstream, stage: 'failed' }), '本家 Misskey のバージョン 2026.12.0 をダウンロードできませんでした。通信できるところで開き直すと、もう一度ダウンロードします');
	// 英数字の後ろに空白を足すのは英数字で終わるときだけ（「フォーク」「言語データ」には足さない）
	for (const stage of ['prepare', 'download', 'mostly', 'finish', 'ready', 'switching', 'switched', 'failed']) {
		assert.doesNotMatch(backgroundFetchMessage({ ...screen, stage, percent: 1 }), /フォーク [をにの]/);
		assert.doesNotMatch(backgroundFetchMessage({ ...upstream, stage, percent: 1 }), /\d[をにの]/);
	}
});

test('ソフトの事情の語（手元・同梱・バンドル・variant・OTA・版）と、variant を指す「画面」を使わない', () => {
	for (const subject of [variantSubject('io', 'misskey.example'), variantSubject('2026.12.0', 'misskey.example')]) {
		for (const fallback of [fallbackScreenPhrase('2026.11.1'), fallbackScreenPhrase('io'), fallbackLangPhrase('ja-JP')]) {
			for (const stage of ['prepare', 'download', 'mostly', 'finish', 'ready', 'switching', 'switched', 'failed']) {
				const text = backgroundFetchMessage({ subject, fallback, stage, percent: 10 });
				assert.doesNotMatch(text, /手元|同梱|バンドル|variant|OTA|版|画面/);
			}
		}
	}
});
