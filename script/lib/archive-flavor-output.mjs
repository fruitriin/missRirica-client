// ビルド済みの misskey/built/_frontend_vite_ 等を frontends/<flavor>/ へ退避する。
// 同梱対象の言語（BUNDLED_LANGS）以外の言語ディレクトリは退避時点で間引き、frontends/ のディスク消費を約 1/4 に抑える。
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLED_LANGS } from './frontend-langs.mjs';
import { isMacJunkName, isVariantOnlyClientAsset } from './shell-bundle-rules.mjs';

const LANG_DIR_RE = /^[a-z]{2,3}-[A-Z]{2,3}$/;
const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const flavor = process.argv[2];

if (!flavor) {
	console.error('使い方: node script/lib/archive-flavor-output.mjs <flavor>');
	process.exit(1);
}

const builtDir = join(repoRoot, 'misskey', 'built');
const viteSrc = join(builtDir, '_frontend_vite_');
const metaSrc = join(builtDir, 'meta.json');
const mapsSrc = join(builtDir, '_sourcemaps_');
// Sentry の Debug ID の一覧（script/inject-debug-ids.mjs が書く。build-shell が組み方の印に含める。Plan 0028 項目 4）
const debugIdsSrc = join(builtDir, 'debug-ids.json');
// variant だけが持つ素材（*.sf2 など。isVariantOnlyClientAsset）。ビルドした作業ツリーの packages/frontend/assets から取り、
// frontends/<flavor>/_client-assets_/ に置く。build-shell はここを優先して読むので、misskey/ の git tree が無くても組める（Plan 0028 項目 2）
const assetsSrc = join(repoRoot, 'misskey', 'packages', 'frontend', 'assets');

if (!existsSync(viteSrc) || !existsSync(metaSrc)) {
	console.error(`[${flavor}] misskey/built/_frontend_vite_ または meta.json がありません`);
	process.exit(1);
}

// 退避先は既定で frontends/<flavor>。環境変数 RIRICA_FRONTENDS_DIR で別の場所にできる
// （variant-watch の試しのビルドで、本番の frontends/ に混ぜないため。Plan 0010）
const outRoot = join(process.env.RIRICA_FRONTENDS_DIR || join(repoRoot, 'frontends'), flavor);
const viteOut = join(outRoot, '_frontend_vite_');
rmSync(outRoot, { recursive: true, force: true });
mkdirSync(viteOut, { recursive: true });

const noMacJunk = (src) => !isMacJunkName(basename(src));
let prunedLangs = 0;
for (const entry of readdirSync(viteSrc, { withFileTypes: true })) {
	if (isMacJunkName(entry.name)) continue;
	if (entry.isDirectory() && LANG_DIR_RE.test(entry.name) && !BUNDLED_LANGS.includes(entry.name)) {
		prunedLangs++;
		continue;
	}
	cpSync(join(viteSrc, entry.name), join(viteOut, entry.name), { recursive: true, filter: noMacJunk });
}
cpSync(metaSrc, join(outRoot, 'meta.json'));
if (existsSync(mapsSrc)) {
	cpSync(mapsSrc, join(outRoot, '_sourcemaps_'), { recursive: true, filter: noMacJunk });
}
if (existsSync(debugIdsSrc)) cpSync(debugIdsSrc, join(outRoot, 'debug-ids.json'));
let variantOnlyAssets = 0;
if (existsSync(assetsSrc)) {
	const walk = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (isMacJunkName(entry.name)) continue;
			const full = join(dir, entry.name);
			if (entry.isDirectory()) { walk(full); continue; }
			if (!entry.isFile() || !isVariantOnlyClientAsset(entry.name)) continue;
			const out = join(outRoot, '_client-assets_', relative(assetsSrc, full));
			mkdirSync(dirname(out), { recursive: true });
			cpSync(full, out);
			variantOnlyAssets++;
		}
	};
	walk(assetsSrc);
}
console.log(`[${flavor}] 退避完了: ${outRoot}（未使用言語 ${prunedLangs} 件を除外${variantOnlyAssets > 0 ? `、variant だけの素材 ${variantOnlyAssets} 件` : ''}）`);
