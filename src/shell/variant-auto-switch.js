// 手元に無いフォーク・バージョンを代わりの版で開いたあと、裏でのダウンロードが終わったら利用者の操作を待たずに切り替える（2026-12-18）。
// それまでは「今すぐ切り替える」を押すか、アプリが裏に回るまで代わりの版のままだった。ストアの更新で同梱の版に戻ると、
// サーバーに合ったフォーク（シュリンピアの独自機能など）が消えたように見えていた（mk.shrimpia.network の利用者の報告）。
//
// 切り替えはページの読み直しなので、書きかけの投稿や入力中の文字を失わないときだけ自動で行う。
// 入力中・入力欄に文字がある・ダイアログやメニュー・画像のビューアーが開いている・動画や音声を再生しているときは、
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

/**
 * 切り替えてよいかを決めるための、今の画面のようす。
 * - activeEditable: 入力欄にフォーカスがある（キーボードが出ている）
 * - filledEditable: どこかの入力欄に文字が入っている（投稿フォーム・チャット・検索など。フォーカスが外れていても失う）
 * - modalOpen: Misskey のダイアログ・メニュー・ドロワー（MkModal の背景 ._modalBg）、画像のビューアー（.pswp--open）、<dialog open> が開いている
 * - mediaPlaying: 動画・音声を再生している
 * @param {Document} doc
 */
export function snapshotForSwitch(doc) {
	const editables = [...doc.querySelectorAll('textarea, input, [contenteditable]')].filter(isTextEditable);
	return {
		activeEditable: isTextEditable(doc.activeElement),
		filledEditable: editables.some(hasText),
		modalOpen: doc.querySelector('._modalBg, .pswp--open, dialog[open]') != null,
		mediaPlaying: [...doc.querySelectorAll('video, audio')].some((m) => m.paused === false && m.ended !== true),
	};
}

/**
 * 自動で切り替えない理由の一覧（空なら切り替えてよい）。
 * @param {{ onMisskeyScreen: boolean, alreadyTried?: boolean, activeEditable?: boolean, filledEditable?: boolean, modalOpen?: boolean, mediaPlaying?: boolean }} state
 *   onMisskeyScreen: Misskey の画面を出し終えている（Riricaメニューや起動の途中では切り替えない）。
 *   alreadyTried: このセッションで同じ版・同じフォーク・バージョンへ自動で切り替えたことがある（読み直しの繰り返しを防ぐ）
 * @returns {string[]}
 */
export function switchBlockers(state) {
	const reasons = [];
	if (state?.onMisskeyScreen !== true) reasons.push('not-on-misskey');
	if (state?.alreadyTried === true) reasons.push('already-tried');
	if (state?.activeEditable === true) reasons.push('typing');
	if (state?.filledEditable === true) reasons.push('unsent-text');
	if (state?.modalOpen === true) reasons.push('dialog');
	if (state?.mediaPlaying === true) reasons.push('media');
	return reasons;
}

const ATTEMPT_KEY = 'ririca:variantAutoSwitch';
const NOTICE_KEY = 'ririca:variantSwitchNotice';
const NOTICE_TTL_MS = 10 * 60 * 1000;

/** 自動の切り替えを重ねないための名前（版とフォーク・バージョン） */
export function autoSwitchKey(bundle, variantName) {
	return `${bundle?.id ?? bundle?.version ?? '?'}|${variantName}`;
}

/** このセッションで同じ切り替えをもう試したか */
export function autoSwitchTried(session, key) {
	try { return session.getItem(ATTEMPT_KEY) === key; } catch { return false; }
}

/** 自動で切り替えることを覚える（読み直したあとも同じセッションの中では繰り返さない） */
export function markAutoSwitch(session, key) {
	try { session.setItem(ATTEMPT_KEY, key); } catch { /* 覚えられなければ、次の起動で同じ判定になるだけ */ }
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
