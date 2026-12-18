// 裏でダウンロードしている「サーバー用のフォーク」「本家 Misskey のバージョン」「言語データ」の進み具合を、System Message に出す文言（2026-12-10）。
// 画面の部品に依存しない部分だけを置き、node --test で確かめる（test/shell/ota-progress-view.test.mjs）。
// 文言は docs/design.md に従い、ソフトの事情の語（手元・同梱・バンドル・variant・OTA・版）を使わない。
// フォークや Misskey のバージョンがいくつもあるので「版」とは書かず、本家のタグは「本家 Misskey のバージョン 2026.12.0」、
// フォークはサーバーの名前（「misskey.io 用のフォーク」）で言う。variant を「画面」と呼ばない（本当の画面と区別がつかない。docs/design.md）

import { withParticle } from './ja-particle.js';

// 人が読める言語の名前（Misskey の言語の一覧のうち、よく使うもの。それ以外は Intl.DisplayNames に任せる）
const LANG_NAMES = {
	'ja-JP': '日本語',
	'ja-KS': '日本語（関西弁）',
	'en-US': '英語',
	'ko-KR': '韓国語',
	'zh-CN': '中国語（簡体字）',
	'zh-TW': '中国語（繁体字）',
};

/** 言語の名前（例: ja-KS → 日本語（関西弁））。分からなければコードのまま */
export function langDisplayName(lang) {
	if (typeof lang !== 'string' || lang === '') return '';
	if (LANG_NAMES[lang] != null) return LANG_NAMES[lang];
	try {
		const name = new Intl.DisplayNames(['ja'], { type: 'language' }).of(lang);
		if (typeof name === 'string' && name !== '' && name !== lang) return name;
	} catch { /* 読めない言語コード */ }
	return lang;
}

// フォークの呼び名（主に使われているサーバー）の表は、シェルのコードに持たない（2026-12-18）。
// script/variant-rules.json の labels を build-shell が ririca-assets.json の variantRules に { variant, label } の行として載せ、
// OTA の版では署名付きの規則（catalog.signedRules）でも届く。呼び出し側が variant-select.js の variantLabelsFromRules で表にして渡す。
// シェルのコードを直すとアプリの更新の番号（版名の n）が上がるので、フォークを足すたびに直さないで済むようにした（Plan 0024・0010）

/**
 * フォークの呼び名のもとになるサーバーの名前（表に無ければ variant の名前）。フォーク・バージョンの更新ログ（variant-changelog.js）でも使う
 * @param {string} variantName
 * @param {Record<string, string> | null | undefined} labels variant → サーバーの名前（variantLabelsFromRules の結果）
 */
export function forkServerLabel(variantName, labels) {
	if (labels != null && typeof variantName === 'string' && Object.hasOwn(labels, variantName) && typeof labels[variantName] === 'string') {
		return labels[variantName];
	}
	return variantName;
}

/**
 * 代わりに開いているフォーク・バージョンの言い方（「代わりに〇〇」の〇〇）。
 * 本家のタグ（2026.11.1 など数字で始まる名前）は「本家 Misskey として起動しています」、
 * フォークは「misskey.io 用のフォークで起動しています」
 * @param {string} variantName
 * @param {Record<string, string> | null | undefined} labels variant → サーバーの名前
 */
export function fallbackScreenPhrase(variantName, labels) {
	if (typeof variantName !== 'string' || variantName === '' || /^\d/.test(variantName)) return '本家 Misskey として起動しています';
	return `${forkServerLabel(variantName, labels)} 用のフォークで起動しています`;
}

/**
 * 取りに行くフォーク・バージョンの言い方（System Message の主語）。
 * 本家のタグ（数字で始まる名前）は「本家 Misskey のバージョン 2026.12.0」、フォークは「misskey.io 用のフォーク」
 * （判定は fallbackScreenPhrase と同じく、名前が数字で始まるか）。
 * フォークのサーバーの名前は、接続先のホスト名（serverLabel）があればそれ（利用者がいま開こうとしているサーバー）、
 * 無ければ表の名前、それも無ければ variant の名前
 * @param {string} variantName 取りに行く variant の名前
 * @param {string | null | undefined} serverLabel 接続先のホスト名
 * @param {Record<string, string> | null | undefined} [labels] variant → サーバーの名前
 */
export function variantSubject(variantName, serverLabel, labels) {
	if (typeof variantName === 'string' && /^\d/.test(variantName)) return `本家 Misskey のバージョン ${variantName}`;
	const server = typeof serverLabel === 'string' && serverLabel !== '' ? serverLabel : forkServerLabel(variantName, labels);
	return `${server} 用のフォーク`;
}

/** 代わりの言語で表示しているときの言い方（「代わりに日本語で表示しています」の「日本語で表示しています」） */
export function fallbackLangPhrase(lang) {
	const name = langDisplayName(lang);
	return name === '' ? 'ほかの言語で表示しています' : `${name}で表示しています`;
}

/**
 * 裏でダウンロードしている間の System Message の本文。
 * @param {{ subject: string, fallback: string, stage: 'prepare' | 'download' | 'mostly' | 'finish' | 'ready' | 'switching' | 'switched' | 'failed', percent?: number }} options
 *   subject: 「misskey.example 用のフォーク」「本家 Misskey のバージョン 2026.12.0」「日本語（関西弁）の言語データ」（variantSubject の結果など）、
 *   fallback: ダウンロードが終わるまでの代わり（fallbackScreenPhrase / fallbackLangPhrase の結果）、
 *   stage と percent は ota-state.js の downloadStageOf の結果（ready・failed はダウンロードの終わり。
 *   switching は自動で切り替える直前〔読み直す前〕、switched は読み直したあと）。
 *   subject が英数字で終わる（本家のバージョンの番号）ときは、助詞の前に空白を入れる（ja-particle.js）
 */
export function backgroundFetchMessage({ subject, fallback, stage, percent }) {
	const meanwhile = `代わりに${fallback}`;
	const s = (particle) => withParticle(subject, particle);
	switch (stage) {
		case 'download':
			return `${s('を')}ダウンロードしています ${Number.isFinite(percent) ? percent : 0}%。${meanwhile}`;
		case 'mostly':
			return `${s('を')}ダウンロードしています（7 割以上済み）。${meanwhile}`;
		case 'finish':
			return `${s('の')}ダウンロードを仕上げています。${meanwhile}`;
		case 'ready':
			return `${s('を')}用意しました。次にアプリを開いたときに切り替わります`;
		case 'switching':
			// 自動で切り替える直前（読み直す前）に出す。控えには残さない（variant-auto-switch.js。2026-12-18）
			return `${s('に')}切り替えています`;
		case 'switched':
			// 自動で切り替えて読み直したあとに出す（variant-auto-switch.js の takePendingSwitchNotice。2026-12-18）
			return `${s('に')}切り替えました`;
		case 'failed':
			return `${s('を')}ダウンロードできませんでした。通信できるところで開き直すと、もう一度ダウンロードします`;
		default:
			return `${s('の')}ダウンロードを準備しています。${meanwhile}`;
	}
}
