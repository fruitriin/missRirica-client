// 手元に無いフォーク・バージョンを代わりの版で開いたあと、裏でのダウンロードが終わったら利用者の操作を待たずに切り替える（2026-12-18）。
// それまでは「今すぐ切り替える」を押すか、アプリが裏に回るまで代わりの版のままだった。ストアの更新で同梱の版に戻ると、
// サーバーに合ったフォーク（シュリンピアの独自機能など）が消えたように見えていた（mk.shrimpia.network の利用者の報告）。
//
// 切り替えはページの読み直しなので、書きかけの投稿や入力中の文字を失わないときだけ自動で行う。
// 自動で切り替えるのはタイムライン（パスが `/`）を出しているときだけ。入力中・入力欄に文字がある・投稿フォームに添付やアップロード中のファイルがある・
// ダイアログやメニュー・画像のビューアーが開いている・動画や音声を再生している・投稿などの送信の途中（GET 以外の通信が終わっていない）のときは、
// 今までどおり「今すぐ切り替える」のボタンで待つ（裏に回ったときにも切り替わる）。
// 画面に依存しない判定だけをここに置き、node --test で確かめる（test/shell/variant-auto-switch.test.mjs）

// 文字を入力しない input の type（これらは値があっても「書きかけ」ではない）
const NON_TEXT_INPUT_TYPES = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'hidden', 'image']);

/** 利用者が文字を入力できる要素か */
export function isTextEditable(el) {
	if (el == null || typeof el !== 'object') return false;
	if (el.isContentEditable === true) return true;
	const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
	if (el.disabled === true || el.readOnly === true) return false;
	if (tag === 'TEXTAREA') return true;
	if (tag === 'INPUT') return !NON_TEXT_INPUT_TYPES.has(String(el.type ?? 'text').toLowerCase());
	return false;
}

/** 入力欄に文字が入っているか（空白だけなら空とみなす） */
function hasText(el) {
	const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
	if (tag === 'TEXTAREA' || tag === 'INPUT') return String(el.value ?? '').trim() !== '';
	return String(el.textContent ?? '').trim() !== '';
}

// 投稿フォーム（MkPostForm）の添付とアップロードの目印。Misskey の CSS のクラス名は本番のビルドでハッシュ（x + 4 文字）になり、
// フォークごとにも変わるので使わない。全 variant（ririca-main-*、2026-12-18 時点の 41 本）のソースで確かめた、クラス名に頼らない目印にする:
// - [data-id]: 添付の一覧（MkPostFormAttaches）のサムネイル（MkDriveFileThumbnail の :data-id）。全 variant にある
// - [style*="--p:"]: アップロード待ち・アップロード中のファイルの一覧（MkUploaderItems の :style の --p〔進み具合〕）。hanami 以外の全 variant
// - circle[stroke-dasharray]: hanami の添付の一覧の中のアップロードの進み具合（MkPostFormAttaches の uploaderItem）
// 投稿フォームの外（タイムラインのノートの画像 MkMediaList も :data-id を持つ）では見ないよう、投稿フォームの中だけを探す
export const POST_FORM_BUSY_SELECTOR = '[data-id], [style*="--p:"], circle[stroke-dasharray]';
// 投稿フォームの本文の欄から、投稿フォームの外枠（<header> と <footer> を両方含む最も近い祖先）までさかのぼる段数の上限。
// 本文の欄は外枠の 2〜4 段下にある（kakurega は footer が 1 段深い）。上限を越えたら投稿フォームではないとみなす
// （メモのウィジェットの textarea などからページ全体までさかのぼって、タイムラインのノートの画像を拾わないため）
const POST_FORM_MAX_DEPTH = 8;

/**
 * 本文の欄（textarea）から投稿フォームの外枠をさかのぼって探す。見つからなければ null
 * @param {Element} textarea
 */
export function postFormRootOf(textarea) {
	let el = textarea?.parentElement ?? null;
	for (let depth = 0; el != null && depth < POST_FORM_MAX_DEPTH; depth++, el = el.parentElement ?? null) {
		if (el.querySelector?.('header') != null && el.querySelector?.('footer') != null) return el;
	}
	return null;
}

/**
 * 投稿フォーム（タイムラインの上のインラインの投稿欄を含む）に、添付・アップロード待ち・アップロード中のファイルがあるか
 * @param {Document} doc
 */
export function postFormHasFiles(doc) {
	const roots = new Set();
	for (const textarea of doc.querySelectorAll('textarea')) {
		const root = postFormRootOf(textarea);
		if (root != null) roots.add(root);
	}
	for (const root of roots) {
		if (root.querySelector(POST_FORM_BUSY_SELECTOR) != null) return true;
	}
	return false;
}

/**
 * 切り替えてよいかを決めるための、今の画面のようす。
 * - path: 今のパス（タイムラインの `/` のときだけ自動で切り替える）
 * - activeEditable: 入力欄にフォーカスがある（キーボードが出ている）
 * - filledEditable: どこかの入力欄に文字が入っている（投稿フォームの本文・注釈〔CW〕・ハッシュタグ・アンケートの選択肢、チャット・検索など。
 *   注釈とアンケートの選択肢も <input>〔type なし＝text〕なのでここで拾う。フォーカスが外れていても失う）
 * - postFormFiles: 投稿フォームに添付・アップロード待ち・アップロード中のファイルがある（postFormHasFiles）
 * - modalOpen: Misskey のダイアログ・メニュー・ドロワー（MkModal の背景 ._modalBg）、画像のビューアー（.pswp--open）、<dialog open> が開いている
 * - mediaPlaying: 動画・音声を再生している
 * @param {Document} doc
 * @param {{ pathname?: string }} [loc] location
 */
export function snapshotForSwitch(doc, loc) {
	const editables = [...doc.querySelectorAll('textarea, input, [contenteditable]')].filter(isTextEditable);
	return {
		path: typeof loc?.pathname === 'string' ? loc.pathname : null,
		activeEditable: isTextEditable(doc.activeElement),
		filledEditable: editables.some(hasText),
		postFormFiles: postFormHasFiles(doc),
		// [data-ririca-dialog] はシェルの確認・お知らせの表示（dialog.js）
		modalOpen: doc.querySelector('._modalBg, .pswp--open, dialog[open], [data-ririca-dialog]') != null,
		mediaPlaying: [...doc.querySelectorAll('video, audio')].some((m) => m.paused === false && m.ended !== true),
	};
}

/**
 * 自動で切り替えない理由の一覧（空なら切り替えてよい）。
 * @param {{ onMisskeyScreen: boolean, path?: string | null, alreadyTried?: boolean, activeEditable?: boolean, filledEditable?: boolean,
 *   postFormFiles?: boolean, modalOpen?: boolean, mediaPlaying?: boolean, sending?: number }} state
 *   onMisskeyScreen: Misskey の画面を描き終えている（Riricaメニューや起動の途中では切り替えない）。
 *   path: 今のパス。タイムライン（`/`）以外では切り替えない（読み直すとページの位置を失うため）。
 *   alreadyTried: このセッションで同じ版・同じフォーク・バージョンへ自動で切り替えたことがある（読み直しの繰り返しを防ぐ）。
 *   sending: 終わっていない送信（GET・HEAD・OPTIONS 以外の fetch・XHR）の件数（createSendingCounter）
 * @returns {string[]}
 */
export function switchBlockers(state) {
	const reasons = [];
	if (state?.onMisskeyScreen !== true) reasons.push('not-on-misskey');
	if (state?.path !== '/') reasons.push('not-top');
	if (state?.alreadyTried === true) reasons.push('already-tried');
	if (state?.activeEditable === true) reasons.push('typing');
	if (state?.filledEditable === true) reasons.push('unsent-text');
	if (state?.postFormFiles === true) reasons.push('attachments');
	if (state?.modalOpen === true) reasons.push('dialog');
	if (state?.mediaPlaying === true) reasons.push('media');
	if (Number.isFinite(state?.sending) && state.sending > 0) reasons.push('sending');
	return reasons;
}

/**
 * 理由が「送信の途中」だけなら、少し待ってから見直してよい（Misskey の API は読み込みも POST なので、タイムラインの読み込みと重なることがある）
 * @param {string[]} reasons switchBlockers の結果
 */
export function onlyWaitingForSend(reasons) {
	return reasons.length === 1 && reasons[0] === 'sending';
}

// 送信として数えない method（読み込み）。ストリーミング（WebSocket）は fetch・XHR を通らないので数えない
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * 終わっていない送信（投稿・リアクション・アップロードなど、GET・HEAD・OPTIONS 以外の fetch・XHR）の件数を数える。
 * シェルの fetch・XHR の包みが begin を呼び、返った関数を終わったとき（成功・失敗・中断とも）に呼ぶ
 * @returns {{ begin(method?: string): () => void, count(): number }}
 */
export function createSendingCounter() {
	let pending = 0;
	return {
		begin(method) {
			const m = String(method ?? 'GET').toUpperCase();
			if (READ_METHODS.has(m)) return () => {};
			pending += 1;
			let ended = false;
			return () => {
				if (ended) return;
				ended = true;
				pending = Math.max(0, pending - 1);
			};
		},
		count: () => pending,
	};
}

const ATTEMPT_KEY = 'ririca:variantAutoSwitch';
const NOTICE_KEY = 'ririca:variantSwitchNotice';
const NOTICE_TTL_MS = 10 * 60 * 1000;

/** 自動の切り替えを重ねないための名前（版とフォーク・バージョン） */
export function autoSwitchKey(bundle, variantName) {
	return `${bundle?.id ?? bundle?.version ?? '?'}|${variantName}`;
}

const ATTEMPT_LIMIT = 50;

function readAttempts(session) {
	try {
		const parsed = JSON.parse(session.getItem(ATTEMPT_KEY) ?? '[]');
		return Array.isArray(parsed) ? parsed.filter((k) => typeof k === 'string') : [];
	} catch { return []; }
}

/** このセッションで同じ切り替え（版とフォーク・バージョンの組）をもう試したか。試した組は集合で覚える（別の組を試しても前の組を忘れない） */
export function autoSwitchTried(session, key) {
	return readAttempts(session).includes(key);
}

/** 自動で切り替えることを覚える（読み直したあとも同じセッションの中では繰り返さない。古い組から捨てて 50 組まで） */
export function markAutoSwitch(session, key) {
	const keys = readAttempts(session).filter((k) => k !== key);
	keys.push(key);
	try { session.setItem(ATTEMPT_KEY, JSON.stringify(keys.slice(-ATTEMPT_LIMIT))); } catch { /* 覚えられなければ、次の起動で同じ判定になるだけ */ }
}

/** 読み直したあとに知らせる文を残す（切り替えはページの読み直しなので、知らせるのは読み直したあと） */
export function savePendingSwitchNotice(storage, body, variantName, now = Date.now()) {
	try { storage.setItem(NOTICE_KEY, JSON.stringify({ body, variant: variantName, at: now })); } catch { /* 知らせられなくても切り替えは続ける */ }
}

/** 残した文を消す（切り替えられなかったとき） */
export function clearPendingSwitchNotice(storage) {
	try { storage.removeItem(NOTICE_KEY); } catch { /* 続行 */ }
}

/**
 * 読み直したあとに知らせる文を取り出して消す。切り替えた先のフォーク・バージョンで起動していないとき、古いときは null
 * @param {Storage} storage
 * @param {string} bootedVariant 起動した variant
 */
export function takePendingSwitchNotice(storage, bootedVariant, now = Date.now()) {
	let raw = null;
	try { raw = storage.getItem(NOTICE_KEY); } catch { return null; }
	if (raw == null) return null;
	clearPendingSwitchNotice(storage);
	let notice = null;
	try { notice = JSON.parse(raw); } catch { return null; }
	if (typeof notice?.body !== 'string' || notice.body === '' || typeof notice.at !== 'number') return null;
	if (notice.variant !== bootedVariant || now - notice.at > NOTICE_TTL_MS || now < notice.at) return null;
	return notice.body;
}
