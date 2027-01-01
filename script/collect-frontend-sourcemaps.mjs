// variant のビルド直後に、Sentry に上げるソースマップを取り出す。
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
// 元のソースへの対応を 1 つも持たないマップ（sources: [] など）は取り出さない（Debug ID も入らない）。
// データだけのチャンク（テーマの JSON5 など）は vite の時点でこの形になる。ほとんどのチャンクがこの形なら、
// renderChunk のプラグインが map を返していない（rollup〔vite 7 系〕はチャンクのマップを丸ごと空にする）ので警告する。
// 最後に built/_frontend_vite_ の .map をすべて消す（アプリに同梱しない）。
// tsx で動かすのは、fork の locale inliner（TypeScript）をそのまま import するため。

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BUNDLED_LANGS } from './lib/frontend-langs.mjs';
import { hasSourceMappings, runsFromMagicString, shiftSourceMap, verifyRuns } from './lib/sourcemap-shift.mjs';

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
// locale inliner より前のベース（本家 2025.4 系・MisskeyIO の 2025.4.1-mhq など）は、言語別に分けずに
// _frontend_vite_ の直下に JS とマップを出す（翻訳は実行時にサーバーから取る）。その形は下のワーカーと同じく、
// vite のマップがそのまま配る JS に対応するので、直下のマップを取り出す（2027-01-01、sylph）
const flatLayout = !existsSync(scriptsDir) && readdirSync(viteDir).some((f) => f.endsWith('.js.map'));
if (!hasMaps && !flatLayout) {
	console.log('[sourcemaps] scripts/*.js.map がありません（FRONTEND_SOURCEMAP=hidden 未対応のベースか未設定）。スキップします');
	process.exit(0);
}

let written = 0;
let mismatched = 0;
// vite の出力の時点で中身の無いマップ（scripts/ のマップは言語ごとに数えず 1 本と数える）
const viteMaps = new Set();
const emptyMaps = new Set();
const isEmptyViteMap = (name, map) => {
	// scripts/ のマップは言語ごとに読むので、2 回目からは前の判定を使う
	if (viteMaps.has(name)) return emptyMaps.has(name);
	viteMaps.add(name);
	if (hasSourceMappings(map)) return false;
	emptyMaps.add(name);
	return true;
};
// 言語別バンドル（scripts/ と <lang>/）のマップ。直下に出す形（flatLayout）には無い
if (hasMaps) try {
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
		for (const chunk of inliner.chunks) {
			const mapPath = join(scriptsDir, `${chunk.fileName}.map`);
			const localizedPath = join(viteDir, lang, chunk.fileName);
			if (!existsSync(mapPath) || !existsSync(localizedPath)) continue;
			const map = JSON.parse(readFileSync(mapPath, 'utf-8'));
			if (isEmptyViteMap(`scripts/${chunk.fileName}`, map)) continue;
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
			// scripts/ と <lang>/ は同じ階層なので、sources の相対パスはそのまま使える
			const shifted = shiftSourceMap(map, chunk.sourceCode, localized, runs);
			shifted.file = chunk.fileName;
			// 言語のディレクトリは最初に書くときに作る（中身のあるマップが 1 本も無ければ _sourcemaps_ を作らない）
			mkdirSync(join(outDir, lang), { recursive: true });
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
	const raw = readFileSync(join(viteDir, name));
	let map;
	try {
		map = JSON.parse(raw.toString('utf-8'));
	} catch (err) {
		// 壊れたマップが 1 本あっても、残りの取り出しと built の .map の削除は続ける
		console.warn(`[sourcemaps] ${name}: マップを読めませんでした（取り出しません）: ${err?.message ?? err}`);
		continue;
	}
	if (isEmptyViteMap(name, map)) continue;
	mkdirSync(outDir, { recursive: true });
	writeFileSync(join(outDir, name), raw);
	written++;
}

const scriptMaps = [...viteMaps].filter((name) => name.startsWith('scripts/')).length;
const emptyScriptMaps = [...emptyMaps].filter((name) => name.startsWith('scripts/')).length;
if (scriptMaps > 0 && emptyScriptMaps * 2 >= scriptMaps) {
	console.warn(`[sourcemaps] vite が出した scripts/ のマップ ${scriptMaps} 本のうち ${emptyScriptMaps} 本が元のソースへの対応を持ちません（取り出しません）。`
		+ 'renderChunk のプラグインが map を返していない見込みです（rollup〔vite 7 系〕はチャンクのマップを空にする。vite のビルドのログの SOURCEMAP_BROKEN）。'
		+ 'sentry-check スキルの「variant のソースマップ」を参照');
}
const removed = removeMaps(viteDir);
console.log(`[sourcemaps] ${written} 本のマップを ${outDir} に出力（不一致 ${mismatched} 本・中身の無いマップ ${emptyMaps.size} 本）。built から .map を ${removed} 本削除`);
