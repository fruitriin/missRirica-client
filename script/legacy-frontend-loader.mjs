#!/usr/bin/env node
// 旧い Misskey（2025.11 以前。locale inliner と frontend の loader/ が無い版）の variant を、
// シェルの読み込み方（/vite/<flavor>/loader/boot.js → CLIENT_ENTRY）に合わせる。
//
// 2025.11 以前の frontend は、起動の手前をバックエンドが受け持っていた:
//   - boot.js はバックエンドが /assets/boot.<版>.js として配り、翻訳を /assets/locales/<言語>.<版>.json から取る
//   - アイコンフォント（tabler-icons）もバックエンドが /assets/tabler-icons.<版>/ で配る
// シェルは接続先のバックエンドの HTML を使わないので、これらを variant の中に置く。
//   - loader/boot.js: その版のバックエンドの boot.js（packages/backend/src/server/web/boot.js）の
//     翻訳の取得だけを差し替えたもの（/vite/<言語>/locale.json を読む）
//   - loader/style.css: 同じくバックエンドの style.css
//   - <言語>/locale.json: built/_frontend_dist_/locales/<言語>.<版>.json（build-shell が同梱する言語に間引く）
//   - legacy-assets/tabler-icons/: アイコンフォントの CSS と woff2
// 本文中の '/vite/' は build-shell が '/vite/<flavor>/' に書き換えるので、ここでは '/vite/' のまま書く。
// シェルのコードは変えない（variant の追加はデータと素材だけで済ませる。Plan 0017 項目 7）。
//
// 使い方: node script/legacy-frontend-loader.mjs <misskey のディレクトリ>
//   pnpm build の直後（built/ がその版の成果物のとき）に呼ぶ。loader/boot.js がある新しい版では何もしない。

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const misskeyDir = process.argv[2];
if (misskeyDir == null) {
	console.error('使い方: node script/legacy-frontend-loader.mjs <misskey のディレクトリ>');
	process.exit(1);
}

const viteOut = join(misskeyDir, 'built', '_frontend_vite_');
if (existsSync(join(viteOut, 'loader', 'boot.js'))) {
	process.exit(0); // 新しい版（frontend が loader を持つ）
}

const version = JSON.parse(readFileSync(join(misskeyDir, 'built', 'meta.json'), 'utf-8')).version;
const webSrc = join(misskeyDir, 'packages', 'backend', 'src', 'server', 'web');
const distDir = join(misskeyDir, 'built', '_frontend_dist_');
for (const p of [join(webSrc, 'boot.js'), join(webSrc, 'style.css'), join(distDir, 'locales')]) {
	if (!existsSync(p)) {
		console.error(`legacy-frontend-loader: ${p} がありません（想定外の版です）`);
		process.exit(1);
	}
}

// ---- loader/boot.js ----
const REGION_START = '//#region Detect language & fetch translations';
let boot = readFileSync(join(webSrc, 'boot.js'), 'utf-8');
const start = boot.indexOf(REGION_START);
const end = start < 0 ? -1 : boot.indexOf('//#endregion', start);
if (start < 0 || end < 0 || !boot.includes('import(`/vite/${CLIENT_ENTRY}`)')) {
	console.error('legacy-frontend-loader: boot.js の形が想定と違います（翻訳の取得の region か CLIENT_ENTRY の import が見つからない）');
	process.exit(1);
}
const localeRegion = `${REGION_START}（MissRirica: variant に同梱した /vite/<言語>/locale.json を読む）
	{
		// LANGS・VERSION はシェルが置く（同梱した言語と variant の版）
		const langs = Array.isArray(window.LANGS) ? window.LANGS : [];
		let lang = localStorage.getItem('lang');
		if (lang == null || !langs.includes(lang)) {
			const browserLang = typeof navigator !== 'undefined' && typeof navigator.language === 'string'
				? navigator.language.toLowerCase()
				: '';
			lang = langs.find(l => l.toLowerCase() === browserLang)
				?? langs.find(l => l.slice(0, 2).toLowerCase() === browserLang.slice(0, 2))
				?? (langs.includes('ja-JP') ? 'ja-JP' : langs[0]);
		}
		if (localStorage.getItem('locale') === null || localStorage.getItem('localeVersion') !== window.VERSION || localStorage.getItem('lang') !== lang) {
			const localRes = await window.fetch(\`/vite/\${lang}/locale.json\`);
			if (localRes.status === 200) {
				localStorage.setItem('lang', lang);
				localStorage.setItem('locale', await localRes.text());
				localStorage.setItem('localeVersion', window.VERSION);
			} else {
				renderError('LOCALE_FETCH');
				return;
			}
		}
	}
	`;
// 元のビルドは LANGS を言語の一覧の JSON に置き換えていた（scripts/build-assets.mjs）。差し替える region の外に残っていたら止める
if (/\bLANGS\b/.test(boot.slice(0, start) + boot.slice(end))) {
	console.error('legacy-frontend-loader: boot.js に差し替えていない LANGS の参照が残っています');
	process.exit(1);
}
boot = boot.slice(0, start) + localeRegion + boot.slice(end);
// アイコンフォント（本来はバックエンドの HTML が <link> で読む）
const iconCss = `// MissRirica: アイコンフォント（本来はサーバーの HTML が /assets/tabler-icons.<版>/ から読む）
for (const name of ['tabler-icons-outline.min.css', 'tabler-icons-filled.min.css']) {
	const link = document.createElement('link');
	link.rel = 'stylesheet';
	link.href = \`/vite/legacy-assets/tabler-icons/\${name}\`;
	document.head.appendChild(link);
}

`;
const iifeAt = boot.indexOf('(async () => {');
if (iifeAt < 0) {
	console.error('legacy-frontend-loader: boot.js の本体（(async () => {）が見つかりません');
	process.exit(1);
}
boot = boot.slice(0, iifeAt) + iconCss + boot.slice(iifeAt);

mkdirSync(join(viteOut, 'loader'), { recursive: true });
writeFileSync(join(viteOut, 'loader', 'boot.js'), boot);
copyFileSync(join(webSrc, 'style.css'), join(viteOut, 'loader', 'style.css'));

// ---- <言語>/locale.json ----
const suffix = `.${version}.json`;
let langCount = 0;
for (const name of readdirSync(join(distDir, 'locales'))) {
	if (!name.endsWith(suffix)) continue; // 前の版のビルドの残り物を拾わない
	const lang = name.slice(0, -suffix.length);
	mkdirSync(join(viteOut, lang), { recursive: true });
	copyFileSync(join(distDir, 'locales', name), join(viteOut, lang, 'locale.json'));
	langCount++;
}
if (langCount === 0) {
	console.error(`legacy-frontend-loader: built/_frontend_dist_/locales に ${version} の翻訳がありません`);
	process.exit(1);
}

// ---- legacy-assets/tabler-icons/ ----
const tablerCandidates = readdirSync(distDir).filter((n) => n === `tabler-icons.${version}` || n === 'tabler-icons');
const tablerDist = tablerCandidates.map((n) => join(distDir, n, 'dist')).find((p) => existsSync(join(p, 'tabler-icons-outline.min.css')));
if (tablerDist == null) {
	console.error('legacy-frontend-loader: tabler-icons の dist が見つかりません');
	process.exit(1);
}
const tablerOut = join(viteOut, 'legacy-assets', 'tabler-icons');
mkdirSync(join(tablerOut, 'fonts'), { recursive: true });
for (const name of ['tabler-icons-outline', 'tabler-icons-filled']) {
	copyFileSync(join(tablerDist, `${name}.min.css`), join(tablerOut, `${name}.min.css`));
	// CSS は woff2 → woff → ttf の順に挙げる。WebView は woff2 を読めるので woff2 だけ同梱する
	copyFileSync(join(tablerDist, 'fonts', `${name}.woff2`), join(tablerOut, 'fonts', `${name}.woff2`));
}

console.log(`legacy-frontend-loader: ${version} に loader/boot.js・翻訳 ${langCount} 言語・アイコンフォントを置きました`);
