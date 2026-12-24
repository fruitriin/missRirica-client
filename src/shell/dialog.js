// シェルの確認・お知らせの表示（2026-12-25、MISSRIRICA-2Z）。window.confirm / window.alert の代わりに、ページの中に重ねる。
//
// iOS で JS の confirm / alert（WKWebView の UI デリゲートのパネル）を出したままアプリが裏に回ってシーンが破棄されると、
// Capacitor 9 の WebViewDelegationHandler が completionHandler を呼ばずに解放し、NSInternalInconsistencyException で落ちる
// （7 件すべてが inactive → background の直後）。ページの中の表示ならネイティブのパネルを使わないので、この落ち方をしない。
// 表示中に画面が裏に回っても、何もしない（閉じない・答えを決めない）。前面に戻れば同じ表示が残っている。
//
// Misskey の画面の上でも使う（3 本指の診断）。Misskey の起動後は launcher.css が外れるので、見た目はここで直に付ける
// （Riricaメニューのよくある質問のパネル・救済画面と同じ色）。
// 置き場所は body ではなく <html> の直下にする（本家の boot.js の起動エラーの表示は body.innerHTML を丸ごと置き換えるので、
// body に置くと表示だけが消えて Promise が終わらないまま残る）。
// Android の戻るは一番上の表示をキャンセルする（closeTopDialog。back-button.js）
// 画面に依存しない部分だけを document を差し替えて node --test で確かめる（test/shell/dialog.test.mjs）

const Z_INDEX = 2147483647;

// 開いている表示（あとから開いたものが上。キーボードは一番上のものだけが受ける）
const openStack = [];

/**
 * 確認の表示を出す。OK で true、キャンセル（Esc を含む）で false を返す
 * @param {string} message
 * @param {{ okLabel?: string, cancelLabel?: string, doc?: Document }} [options]
 * @returns {Promise<boolean>}
 */
export function confirmDialog(message, { okLabel = 'OK', cancelLabel = 'キャンセル', doc = globalThis.document } = {}) {
	return openDialog(doc, { message, okLabel, cancelLabel });
}

/**
 * お知らせの表示を出す。閉じたら（OK・Esc・Enter）終わる
 * @param {string} message
 * @param {{ okLabel?: string, monospace?: boolean, doc?: Document }} [options] monospace は診断のような整形済みの文に使う
 * @returns {Promise<void>}
 */
export function alertDialog(message, { okLabel = 'OK', monospace = false, doc = globalThis.document } = {}) {
	return openDialog(doc, { message, okLabel, cancelLabel: null, monospace }).then(() => undefined);
}

/** 開いている表示の数（テスト用） */
export function openDialogCount() {
	return openStack.length;
}

/** 一番上の表示をキャンセル（確認なら false）で閉じる。閉じたら true（Android の戻る。back-button.js） */
export function closeTopDialog() {
	const top = openStack[openStack.length - 1];
	if (top == null) return false;
	top.finish(false);
	return true;
}

function openDialog(doc, { message, okLabel, cancelLabel, monospace = false }) {
	return new Promise((resolve) => {
		const backdrop = doc.createElement('div');
		backdrop.setAttribute('data-ririca-dialog', '');
		backdrop.setAttribute('style', [
			'position:fixed', 'inset:0', `z-index:${Z_INDEX}`, 'display:flex', 'align-items:center', 'justify-content:center',
			'padding:calc(env(safe-area-inset-top) + 16px) 16px calc(env(safe-area-inset-bottom) + 16px)',
			'background:rgba(0,0,0,.55)', 'box-sizing:border-box',
		].join(';'));

		const card = doc.createElement('div');
		card.setAttribute('role', cancelLabel == null ? 'alertdialog' : 'dialog');
		card.setAttribute('aria-modal', 'true');
		card.setAttribute('style', [
			'width:min(420px,100%)', 'max-height:100%', 'display:flex', 'flex-direction:column', 'gap:14px',
			'padding:18px', 'border-radius:16px', 'background:#1a261d', 'color:#dfddcc', 'box-sizing:border-box',
			'font:15px/1.6 -apple-system,BlinkMacSystemFont,"Hiragino Sans","Noto Sans JP",sans-serif',
			'box-shadow:0 8px 32px rgba(0,0,0,.45)',
		].join(';'));

		const text = doc.createElement(monospace ? 'pre' : 'div');
		text.textContent = message;
		text.setAttribute('style', monospace
			? 'margin:0;min-height:0;overflow:auto;white-space:pre-wrap;word-break:break-all;font:12px/1.45 ui-monospace,Menlo,monospace'
			: 'min-height:0;overflow:auto;white-space:pre-wrap;word-break:break-word');

		const actions = doc.createElement('div');
		actions.setAttribute('style', 'display:flex;gap:10px;justify-content:flex-end');

		let settled = false;
		const finish = (value) => {
			if (settled) return;
			settled = true;
			doc.removeEventListener('keydown', onKey, true);
			const index = openStack.indexOf(entry);
			if (index >= 0) openStack.splice(index, 1);
			backdrop.remove();
			resolve(value);
		};
		const onKey = (e) => {
			// 上に別の表示が重なっていれば、そちらに任せる
			if (openStack[openStack.length - 1] !== entry) return;
			// 押しっぱなしの繰り返しでは閉じない（開いたときの Enter の続きで、そのまま OK にしない）
			if (e.repeat === true) return;
			if (e.key === 'Escape') {
				e.preventDefault();
				e.stopPropagation?.();
				finish(false);
			} else if (e.key === 'Enter') {
				e.preventDefault();
				e.stopPropagation?.();
				// キャンセルにフォーカスを移していればキャンセル、それ以外は OK（window.confirm と同じ）。
				// フォーカスが表示の外（Tab で後ろの要素へ移った）なら、どちらにも決めない
				if (cancel != null && e.target === cancel) finish(false);
				else if (e.target === ok || e.target == null || e.target === doc.body || e.target === doc.documentElement || card.contains?.(e.target)) finish(true);
			}
		};
		const entry = { finish };

		const cancel = cancelLabel == null ? null : dialogButton(doc, cancelLabel, false, () => finish(false));
		if (cancel != null) actions.appendChild(cancel);
		const ok = dialogButton(doc, okLabel, true, () => finish(true));
		actions.appendChild(ok);

		card.appendChild(text);
		card.appendChild(actions);
		backdrop.appendChild(card);
		(doc.documentElement ?? doc.body).appendChild(backdrop);
		openStack.push(entry);
		doc.addEventListener('keydown', onKey, true);
		try { ok.focus({ preventScroll: true }); } catch { /* フォーカスできなくても押せる */ }
	});
}

function dialogButton(doc, label, primary, onPress) {
	const b = doc.createElement('button');
	b.type = 'button';
	b.textContent = label;
	b.setAttribute('style', [
		'flex:1', 'max-width:200px', 'padding:12px', 'border-radius:999px', 'font:inherit', 'font-weight:bold', 'cursor:pointer',
		primary
			? 'border:none;background:linear-gradient(90deg,rgb(134,179,0),rgb(74,179,0));color:#1a2214'
			: 'border:1px solid #4a5a4e;background:transparent;color:#cfe3a8',
	].join(';'));
	// click が合成されない状態（3 本指の診断を出すのはそういうとき）でも押せるよう、touchend でも反応させる（救済画面のボタンと同じ）。
	// touchend は触れ始めた要素に届くので、指をボタンの外へずらして離したときは押さない（window.confirm と同じくやめられるように）
	let done = false;
	const run = (e) => {
		e?.preventDefault?.();
		if (done) return;
		done = true;
		onPress();
	};
	b.addEventListener('click', run);
	b.addEventListener('touchend', (e) => {
		const t = e?.changedTouches?.[0];
		const r = t == null ? null : b.getBoundingClientRect?.();
		if (r != null && (t.clientX < r.left || t.clientX > r.right || t.clientY < r.top || t.clientY > r.bottom)) {
			e.preventDefault?.();
			return;
		}
		run(e);
	});
	return b;
}
