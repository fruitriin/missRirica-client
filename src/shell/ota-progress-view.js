// 裏でダウンロードしている「サーバー用のフォーク」「本家 Misskey のバージョン」「言語データ」の進み具合を、System Message に出す文言（2026-12-10）。
// 画面の部品に依存しない部分だけを置き、node --test で確かめる（test/shell/ota-progress-view.test.mjs）。
// 文言は docs/design.md に従い、ソフトの事情の語（手元・同梱・バンドル・variant・OTA・版）を使わない。
// フォークや Misskey のバージョンがいくつもあるので「版」とは書かず、本家のタグは「本家 Misskey のバージョン 2026.12.0」、
// フォークはサーバーの名前（「misskey.io 用のフォーク」）で言う。variant を「画面」と呼ばない（本当の画面と区別がつかない。docs/design.md）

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

// フォークの呼び名（主に使われているサーバー）。無いものは variant の名前で呼ぶ
const FORK_SERVERS = {
	io: 'misskey.io',
	mistems: 'misskey.systems',
	nijimiss: 'nijimiss.moe',
	shrimpia: 'mk.shrimpia.network',
	mogestudio: 'msky.crawling-with-love.com',
	mewl: 'mewl.me',
};

/** フォークの呼び名のもとになるサーバーの名前（無ければ variant の名前）。フォーク・バージョンの更新ログ（variant-changelog.js）でも使う */
export function forkServerLabel(variantName) {
	return FORK_SERVERS[variantName] ?? variantName;
}

/**
 * 代わりに開いているフォーク・バージョンの言い方（「代わりに〇〇」の〇〇）。
 * 本家のタグ（2026.11.1 など数字で始まる名前）は「本家 Misskey として起動しています」、
 * フォークは「misskey.io 用のフォークで起動しています」
 */
export function fallbackScreenPhrase(variantName) {
	if (typeof variantName !== 'string' || variantName === '' || /^\d/.test(variantName)) return '本家 Misskey として起動しています';
	return `${FORK_SERVERS[variantName] ?? variantName} 用のフォークで起動しています`;
}

/**
 * 取りに行くフォーク・バージョンの言い方（System Message の主語）。
 * 本家のタグ（数字で始まる名前）は「本家 Misskey のバージョン 2026.12.0」、フォークは「misskey.io 用のフォーク」
 * （判定は fallbackScreenPhrase と同じく、名前が数字で始まるか）
 * @param {string} variantName 取りに行く variant の名前
 * @param {string} serverLabel フォークのときに使うサーバーの名前（接続先のホスト名）
 */
export function variantSubject(variantName, serverLabel) {
	if (typeof variantName === 'string' && /^\d/.test(variantName)) return `本家 Misskey のバージョン ${variantName}`;
	return `${serverLabel} 用のフォーク`;
}

/** 代わりの言語で表示しているときの言い方（「代わりに日本語で表示しています」の「日本語で表示しています」） */
export function fallbackLangPhrase(lang) {
	const name = langDisplayName(lang);
	return name === '' ? 'ほかの言語で表示しています' : `${name}で表示しています`;
}

/**
 * 裏でダウンロードしている間の System Message の本文。
 * @param {{ subject: string, fallback: string, stage: 'prepare' | 'download' | 'mostly' | 'finish' | 'ready' | 'failed', percent?: number }} options
 *   subject: 「misskey.example 用のフォーク」「本家 Misskey のバージョン 2026.12.0」「日本語（関西弁）の言語データ」（variantSubject の結果など）、
 *   fallback: ダウンロードが終わるまでの代わり（fallbackScreenPhrase / fallbackLangPhrase の結果）、
 *   stage と percent は ota-state.js の downloadStageOf の結果（ready・failed はダウンロードの終わり）
 */
export function backgroundFetchMessage({ subject, fallback, stage, percent }) {
	const meanwhile = `代わりに${fallback}`;
	switch (stage) {
		case 'download':
			return `${subject}をダウンロードしています ${Number.isFinite(percent) ? percent : 0}%。${meanwhile}`;
		case 'mostly':
			return `${subject}をダウンロードしています（7 割以上済み）。${meanwhile}`;
		case 'finish':
			return `${subject}のダウンロードを仕上げています。${meanwhile}`;
		case 'ready':
			return `${subject}を用意しました。次にアプリを開いたときに切り替わります`;
		case 'failed':
			return `${subject}をダウンロードできませんでした。通信できるところで開き直すと、もう一度ダウンロードします`;
		default:
			return `${subject}のダウンロードを準備しています。${meanwhile}`;
	}
}
