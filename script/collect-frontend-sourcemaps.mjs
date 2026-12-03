// variant のビルド直後に、Sentry に上げるソースマップを取り出す（Plan 0013 項目 4）。
// 使い方（build-frontend-flavor.sh / build-flavor-only.sh が pnpm build の直後に呼ぶ）:
//   misskey/packages/frontend/node_modules/.bin/tsx script/collect-frontend-sourcemaps.mjs <misskeyDir> <outDir>
// 前提: FRONTEND_SOURCEMAP=hidden でビルドしてあること（fork ririca/standalone-frontend の vite 設定。
//       未対応のベースや未設定のビルドでは .map が無いので、何もせずに終わる）。
//
// vite のマップは scripts/<hash>.js に対応しているが、実際に読み込まれるのは locale inliner が
// 言語ごとに文字列を埋め込んだ <lang>/<hash>.js で、列がずれている。そこで fork 自身の
// locale inliner を同じ入力でもう一度動かして編集の位置を読み取り、マップの生成側の位置を写す
// （再現した出力が実ファイルと一致したものだけマップを書く）。
// 出力: <outDir>/<lang>/<hash>.js.map（同梱する言語のみ）と <outDir>/<worker>.js.map
// 最後に built/_frontend_vite_ の .map をすべて消す（アプリに同梱しない）。
// tsx で動かすのは、fork の locale inliner（TypeScript）をそのまま import するため。

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BUNDLED_LANGS } from './lib/frontend-langs.mjs';
import { runsFromMagicString, shiftSourceMap, verifyRuns } from './lib/sourcemap-shift.mjs';

const [misskeyArg, outArg] = process.argv.slice(2);
if (misskeyArg == null || outArg == null) {
	console.error('使い方: tsx script/collect-frontend-sourcemaps.mjs <misskeyDir> <outDir>');
	process.exit(1);
}
const misskeyDir = resolve(misskeyArg);
const outDir = resolve(outArg);
const viteDir = join(misskeyDir, 'built', '_frontend_vite_');
const scriptsDir = join(viteDir, 'scripts');

function removeMaps(dir) {
	let n = 0;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) n += removeMaps(full);
		else if (entry.name.endsWith('.map')) {
			rmSync(full);
			n++;
		}
	}
	return n;
}

rmSync(outDir, { recursive: true, force: true });

const hasMaps = existsSync(scriptsDir) && readdirSync(scriptsDir).some((f) => f.endsWith('.js.map'));
if (!hasMaps) {
	console.log('[sourcemaps] scripts/*.js.map がありません（FRONTEND_SOURCEMAP=hidden 未対応のベースか未設定）。スキップします');
	process.exit(0);
}

let written = 0;
let mismatched = 0;
try {
	const builderDir = join(misskeyDir, 'packages', 'frontend-builder');
	const { LocaleInliner } = await import(pathToFileURL(join(builderDir, 'locale-inliner.ts')).href);
	const { applyWithLocale } = await import(pathToFileURL(join(builderDir, 'locale-inliner', 'apply-with-locale.ts')).href);
	const { blankLogger } = await import(pathToFileURL(join(builderDir, 'logger.ts')).href);
	// locale inliner と同じ magic-string を使う（frontend-builder の依存から解決）
	const requireFromBuilder = createRequire(join(builderDir, 'package.json'));
	const MagicString = (await import(pathToFileURL(requireFromBuilder.resolve('magic-string')).href)).default;
	const locales = (await import(pathToFileURL(join(misskeyDir, 'packages', 'i18n', 'built', 'index.js')).href)).default;

	const inliner = await LocaleInliner.create({
		outputDir: viteDir,
		scriptsDir: 'scripts',
		i18nFile: 'src/i18n.ts',
		logger: blankLogger,
	});
	await inliner.loadFiles();
	inliner.collectsModifications();

	for (const lang of BUNDLED_LANGS) {
		if (locales[lang] == null || !existsSync(join(viteDir, lang))) continue;
		mkdirSync(join(outDir, lang), { recursive: true });
		for (const chunk of inliner.chunks) {
			const mapPath = join(scriptsDir, `${chunk.fileName}.map`);
			const localizedPath = join(viteDir, lang, chunk.fileName);
			if (!existsSync(mapPath) || !existsSync(localizedPath)) continue;
			const ms = new MagicString(chunk.sourceCode);
			applyWithLocale(ms, chunk.modifications, lang, locales[lang], blankLogger);
			const localized = readFileSync(localizedPath, 'utf-8');
			const runs = runsFromMagicString(ms);
			const problem = ms.toString() !== localized ? '再現した出力が実ファイルと一致しない' : verifyRuns(runs, chunk.sourceCode, localized);
			if (problem != null) {
				mismatched++;
				if (mismatched <= 5) console.warn(`[sourcemaps] ${lang}/${chunk.fileName}: ${problem}（マップを作りません）`);
				continue;
			}
			const map = JSON.parse(readFileSync(mapPath, 'utf-8'));
			// scripts/ と <lang>/ は同じ階層なので、sources の相対パスはそのまま使える
			const shifted = shiftSourceMap(map, chunk.sourceCode, localized, runs);
			shifted.file = chunk.fileName;
			writeFileSync(join(outDir, lang, `${chunk.fileName}.map`), JSON.stringify(shifted));
			written++;
		}
	}
} catch (err) {
	// locale inliner の作りが違う古いベース等。マップは諦めてビルドは続ける
	console.warn(`[sourcemaps] 言語別バンドルのマップを作れませんでした: ${err?.stack ?? err}`);
}

// 言語に依存しないファイル（ワーカー: draw-blurhash 等）は vite のマップをそのまま使う
for (const name of readdirSync(viteDir)) {
	if (!name.endsWith('.js.map')) continue;
	mkdirSync(outDir, { recursive: true });
	writeFileSync(join(outDir, name), readFileSync(join(viteDir, name)));
	written++;
}

const removed = removeMaps(viteDir);
console.log(`[sourcemaps] ${written} 本のマップを ${outDir} に出力（不一致 ${mismatched} 本）。built から .map を ${removed} 本削除`);
