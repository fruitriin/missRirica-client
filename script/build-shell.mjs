// www/（Capacitor の webDir）を組み立てるスクリプト。
// 前提: misskey/ submodule がビルド済み（built/_frontend_vite_ と built/meta.json が存在する）。
//
// やること:
//   1. src/shell/（ランチャの静的ファイル）を www/ へコピー
//   2. misskey/built/_frontend_vite_ を www/vite/ へコピー（loader・言語別バンドル込み）
//   3. ランチャが本家 base.tsx 相当のブートに使うメタ情報を www/ririca-assets.json に生成
//      （VERSION / CLIENT_ENTRY / LANGS / エントリ CSS。解決ロジックは本家
//      HtmlTemplateService.collectViteAssetFiles の移植）

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const viteBuilt = join(repoRoot, 'misskey', 'built', '_frontend_vite_');
const metaJsonPath = join(repoRoot, 'misskey', 'built', 'meta.json');
const shellSrc = join(repoRoot, 'src', 'shell');
const wwwDir = join(repoRoot, 'www');

if (!existsSync(viteBuilt) || !existsSync(metaJsonPath) || !existsSync(join(viteBuilt, 'manifest.json'))) {
	console.error('misskey のビルド成果物が見つかりません。先に `npm run build:frontend` を実行してください。');
	process.exit(1);
}

// 本家 HtmlTemplateService.collectViteAssetFiles の移植:
// エントリチャンクの CSS と、import しているチャンクの CSS を再帰収集する
function collectViteAssetFiles(manifest) {
	const entryFile = Object.values(manifest).find((chunk) => chunk.isEntry);
	if (!entryFile) {
		return { entryJs: null, css: [] };
	}

	const seenChunkIds = new Set();
	const cssFiles = new Set(entryFile.css ?? []);

	function collectImports(imports) {
		for (const importId of imports ?? []) {
			if (seenChunkIds.has(importId)) continue;
			seenChunkIds.add(importId);

			const importedChunk = manifest[importId];
			if (!importedChunk) continue;

			for (const css of importedChunk.css ?? []) cssFiles.add(css);
			collectImports(importedChunk.imports);
		}
	}
	collectImports(entryFile.imports);

	return { entryJs: entryFile.file, css: Array.from(cssFiles) };
}

const version = JSON.parse(readFileSync(metaJsonPath, 'utf-8')).version;
const shellVersion = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf-8')).version;
const manifest = JSON.parse(readFileSync(join(viteBuilt, 'manifest.json'), 'utf-8'));
const { entryJs, css } = collectViteAssetFiles(manifest);

if (entryJs == null) {
	console.error('manifest.json にエントリチャンクが見つかりません。misskey のビルドが不完全です。');
	process.exit(1);
}

// LANGS は本家では i18n/const の languages（= locales/*.yml の一覧）
const langs = readdirSync(join(repoRoot, 'misskey', 'locales'))
	.filter((f) => f.endsWith('.yml'))
	.map((f) => f.replace(/\.yml$/, ''));

rmSync(wwwDir, { recursive: true, force: true });
mkdirSync(wwwDir, { recursive: true });
cpSync(shellSrc, wwwDir, { recursive: true });
cpSync(viteBuilt, join(wwwDir, 'vite'), { recursive: true });

writeFileSync(join(wwwDir, 'ririca-assets.json'), JSON.stringify({
	version,
	shellVersion,
	clientEntry: entryJs,
	css,
	langs,
}, null, '\t'));

console.log(`www/ を組み立てました（version: ${version}, entry: ${entryJs}, css: ${css.length}件, langs: ${langs.length}言語）`);
