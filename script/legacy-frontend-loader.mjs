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
// もう 1 つの形（2026-12-07、square〔yuriha-chan/misskey〕）: frontend が loader/boot.js を持つのに、
// locale inliner を使わず（package.json の build が素の vite build）、翻訳をバックエンドの
// /assets/locales/<言語>.<版>.json から取るもの。このときは frontend の loader/boot.js の翻訳の取得だけを
// 同じように差し替え、<言語>/locale.json を置く（アイコンフォントは frontend が自分で持つので置かない）。
//
// さらに別の形（2026-12-07、Signalsky〔2025.9 ベース〕）: 言語別のバンドルはあるが boot.js がまだバックエンドにあるもの。
// boot.js は翻訳を取りに行かないので、バックエンドの boot.js と style.css をそのまま loader/ に置く。
//
// 使い方: node script/legacy-frontend-loader.mjs <misskey のディレクトリ>
//   pnpm build の直後（built/ がその版の成果物のとき）に呼ぶ。loader/boot.js があり、翻訳を自分で持つ新しい版では何もしない。

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const misskeyDir = process.argv[2];
if (misskeyDir == null) {
	console.error('使い方: node script/legacy-frontend-loader.mjs <misskey のディレクトリ>');
	process.exit(1);
}

const viteOut = join(misskeyDir, 'built', '_frontend_vite_');
const frontendBoot = join(viteOut, 'loader', 'boot.js');
// frontend の loader/boot.js があり、翻訳をバックエンドから取るもの（square など）
const frontendLoaderWithBackendLocale = existsSync(frontendBoot)
	&& readFileSync(frontendBoot, 'utf-8').includes('/assets/locales/');
if (existsSync(frontendBoot) && !frontendLoaderWithBackendLocale) {
	process.exit(0); // 新しい版（frontend が loader を持ち、翻訳も frontend の言語別のバンドルに入っている）
}

const version = JSON.parse(readFileSync(join(misskeyDir, 'built', 'meta.json'), 'utf-8')).version;
const webSrc = join(misskeyDir, 'packages', 'backend', 'src', 'server', 'web');
const distDir = join(misskeyDir, 'built', '_frontend_dist_');
// 翻訳（built/_frontend_dist_/locales）の有無は copyLocales で確かめる（言語別のバンドルを持つ版では使わない）
const required = frontendLoaderWithBackendLocale ? [] : [join(webSrc, 'boot.js'), join(webSrc, 'style.css')];
for (const p of required) {
	if (!existsSync(p)) {
		console.error(`legacy-frontend-loader: ${p} がありません（想定外の版です）`);
		process.exit(1);
	}
}

// ---- 言語別のバンドルはあるが、boot.js はまだバックエンドにある版（2025.9 前後。Signalsky）----
// 翻訳は言語別のバンドルに入っていて boot.js は翻訳を取りに行かない（CLIENT_ENTRY の 'scripts' を言語に置き換えて読む）。
// アイコンフォントも frontend が持つ（icons-subsetter）。boot.js と style.css をそのまま loader/ に置くだけでよい
if (!frontendLoaderWithBackendLocale) {
	const backendBoot = readFileSync(join(webSrc, 'boot.js'), 'utf-8');
	const hasLangBundles = readdirSync(viteOut, { withFileTypes: true }).some((e) => e.isDirectory() && /^[a-z]{2,3}-[A-Z]{2,3}$/.test(e.name));
	if (!backendBoot.includes('/assets/locales/') && backendBoot.includes("CLIENT_ENTRY.replace('scripts', lang)") && hasLangBundles) {
		mkdirSync(join(viteOut, 'loader'), { recursive: true });
		writeFileSync(join(viteOut, 'loader', 'boot.js'), backendBoot);
		copyFileSync(join(webSrc, 'style.css'), join(viteOut, 'loader', 'style.css'));
		console.log(`legacy-frontend-loader: ${version} のバックエンドの boot.js・style.css を loader/ に置きました（翻訳は言語別のバンドルにある）`);
		process.exit(0);
	}
}

// ---- loader/boot.js ----
const REGION_START = '//#region Detect language & fetch translations';
let boot = readFileSync(frontendLoaderWithBackendLocale ? frontendBoot : join(webSrc, 'boot.js'), 'utf-8');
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

if (frontendLoaderWithBackendLocale) {
	writeFileSync(frontendBoot, boot);
	const langCount = copyLocales();
	const rewritten = rewriteAppLocaleFetch();
	console.log(`legacy-frontend-loader: ${version} の frontend の loader/boot.js の翻訳の取得を差し替え、翻訳 ${langCount} 言語を置きました（本体の翻訳の取得の書き換え ${rewritten} か所）`);
	process.exit(0);
}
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
const langCount = copyLocales();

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

/** built/_frontend_dist_/locales/<言語>.<版>.json を <言語>/locale.json に置き、置いた言語の数を返す */
function copyLocales() {
	const suffix = `.${version}.json`;
	let count = 0;
	const names = existsSync(join(distDir, 'locales')) ? readdirSync(join(distDir, 'locales')) : [];
	for (const name of names) {
		if (!name.endsWith(suffix)) continue; // 前の版のビルドの残り物を拾わない
		const lang = name.slice(0, -suffix.length);
		mkdirSync(join(viteOut, lang), { recursive: true });
		copyFileSync(join(distDir, 'locales', name), join(viteOut, lang, 'locale.json'));
		count++;
	}
	if (count === 0) {
		console.error(`legacy-frontend-loader: built/_frontend_dist_/locales に ${version} の翻訳がありません`);
		process.exit(1);
	}
	return count;
}

/**
 * 本体（frontend-shared の locale.ts）も起動時に `/assets/locales/${lang}.${version}.json` を取るので、
 * `/vite/${lang}/locale.json` に書き換える（build-shell が /vite/ を /vite/<flavor>/ にする）。
 * ソースマップの列がずれないよう、${} の中に空白を足して同じ長さにする。書き換えた数を返す
 */
function rewriteAppLocaleFetch() {
	const re = /`\/assets\/locales\/\$\{([\w$]+)\}\.\$\{([\w$]+)\}\.json`/g;
	let count = 0;
	const walk = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const p = join(dir, entry.name);
			if (entry.isDirectory()) { walk(p); continue; }
			if (!entry.name.endsWith('.js') || p === frontendBoot) continue;
			const text = readFileSync(p, 'utf-8');
			if (!text.includes('/assets/locales/')) continue;
			const out = text.replace(re, (all, langVar) => {
				const short = `\`/vite/\${${langVar}}/locale.json\``;
				const pad = all.length - short.length;
				if (pad < 0) return all;
				count++;
				return `\`/vite/\${${langVar}${' '.repeat(pad)}}/locale.json\``;
			});
			if (out !== text) writeFileSync(p, out);
		}
	};
	walk(viteOut);
	return count;
}
