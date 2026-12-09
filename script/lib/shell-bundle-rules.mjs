// build-shell.mjs・ota-publish.mjs・stub-vendor-emoji-assets.mjs が共有する同梱判定（Plan 0020 Phase 1-A）。
// 副作用のない純粋関数だけを置き、node --test で確かめる（test/script/shell-bundle-rules.test.mjs）

/** macOS のメタデータ・不要ファイル（AppleDouble `._*`・`.DS_Store`）か */
export function isMacJunkName(name) {
	return name === '.DS_Store' || name.startsWith('._');
}

/**
 * 共通 client-assets/ には入れず、その fork の variant 配下（www/vite/<flavor>/client-assets/）だけに置くアセットか。
 * 例: juice 独自の 32MB MIDI SoundFont（GeneralUser-GS.sf2）が他サーバーの全 OTA 利用者に配られるのを防ぐ
 */
export function isVariantOnlyClientAsset(name) {
	return name.toLowerCase().endsWith('.sf2');
}

/**
 * loader/boot.js が言語インライン済みバンドル（`/vite/<lang>/...`）を読み、
 * `scripts/` ディレクトリを一切使わない方式か（31 本中 square 以外の 30 本が該当）
 */
export function usesLocaleInlinedBoot(bootJsSource) {
	return typeof bootJsSource === 'string' && /CLIENT_ENTRY\.replace\(\s*['"]scripts['"]/.test(bootJsSource);
}

/**
 * frontends/<flavor>/_frontend_vite_/ 直下のエントリを www/vite/<flavor>/ へのコピーから除外するか。
 * - `manifest.json`: ビルド時に build-shell が読むだけで実行時には使わない
 * - `mockServiceWorker.js`: 開発・テスト用モック SW
 * - `scripts/`: locale-inlined variant では実行時に一度も参照されない（約 162MB 削減）
 */
export function shouldSkipViteEntry(name, isDirectory, { usesLocaleInlined }) {
	if (isMacJunkName(name)) return true;
	if (!isDirectory && (name === 'manifest.json' || name === 'mockServiceWorker.js')) return true;
	if (isDirectory && name === 'scripts' && usesLocaleInlined) return true;
	return false;
}
