// Android でクリップボードの読み取りをネイティブ経由にする（2026-12-05、Sentry MISSRIRICA-11）。
//
// Android の WebView は navigator.clipboard.readText() を常に NotAllowedError（Read permission denied）で
// 拒否する（クリップボードの読み取りの許可を WebView から求める手段が無い）。そのため Misskey の
// 「絵文字パレットの貼り付け」（pages/settings/emoji-palette.palette.vue）と、カスタム絵文字の管理画面の
// 表への貼り付け（components/grid/grid-utils.ts）が、何も起きずにエラーになっていた。
// そこで Android では readText を @capacitor/clipboard の Clipboard.read() に差し替える。
// iOS の WKWebView は readText で「ペースト」の確認を出して読めるので、差し替えない。
//
// プラグインを持たない古いビルドに、この JS が OTA で届くこともある。プラグインが無ければ何もしない
// （元の readText のまま）。画面に依存しない判断はここに置き、node --test で確かめる
// （test/shell/clipboard.test.mjs）。

/** Clipboard.read() の結果から readText と同じ文字列を取り出す（文字でなければ空文字） */
export function textFromClipboardResult(result) {
	if (result == null || typeof result.value !== 'string') return '';
	const type = typeof result.type === 'string' ? result.type : 'text/plain';
	// 画像などは data URL で来る。readText は文字の無いときに空文字を返すので、それに合わせる
	if (!type.startsWith('text/')) return '';
	return result.value;
}

/**
 * Android なら navigator.clipboard.readText をネイティブ経由に差し替える。
 * 差し替えたら true を返す。
 */
export function setupAndroidClipboardRead({ cap = globalThis.Capacitor, nav = globalThis.navigator } = {}) {
	if (cap?.getPlatform == null || cap.getPlatform() !== 'android') return false;
	if (typeof cap.isPluginAvailable === 'function' && !cap.isPluginAvailable('Clipboard')) return false;
	const plugin = cap.Plugins?.Clipboard;
	if (plugin == null || typeof plugin.read !== 'function') return false;
	if (nav == null) return false;

	const readText = async () => textFromClipboardResult(await plugin.read());
	if (nav.clipboard == null) {
		Object.defineProperty(nav, 'clipboard', { value: { readText }, configurable: true });
	} else {
		// Clipboard のインスタンスに自前のプロパティを置き、プロトタイプの readText を覆う
		Object.defineProperty(nav.clipboard, 'readText', { value: readText, configurable: true, writable: true });
	}
	return true;
}
