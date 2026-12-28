// variant のビルドの成果物に Sentry の Debug ID を入れる（Plan 0028 項目 4。入れ方は script/lib/debug-ids.mjs）。
//
// 使い方:
//   node script/inject-debug-ids.mjs <root> [--flavor <名前>] [--dry-run] [--frontends-in-place]
//       <root> は _frontend_vite_/ と _sourcemaps_/ を持つ場所（misskey/built か frontends/<flavor>）。
//       --flavor は variant の名前（ID に混ぜる。script/lib/debug-ids.mjs の debugIdFor）。省略すると <root> のディレクトリ名（misskey/built では必須）。
//       _sourcemaps_/ のマップごとに、_frontend_vite_/ の同じパスの JS とマップの組に ID を入れ、<root>/debug-ids.json に一覧を書く。
//       マップの無い JS には入れない（Sentry で読むものが無い）。すでに入っていれば変えない（何度実行しても同じ結果）
//   node script/inject-debug-ids.mjs --all <frontendsDir> [--dry-run] [--frontends-in-place]
//       <frontendsDir> の各 variant（meta.json と _sourcemaps_/ を持つもの）に入れる。既存の frontends/ への後付け（移行）に使う。
//       リポジトリの frontends/ そのものに書くときは --frontends-in-place が要る（毎日 13:00 の variant-watch が使うので、
//       手で移行するときは鍵を取ってから。ふだんはコピーした場所で試す）
// variant のビルド（collect-sourcemaps-step.fish）が、マップを取り出した直後に misskey/built に対して呼ぶ。
// 入れたあとの JS は中身が変わる（末尾に snippet が付く）。build-shell は debug-ids.json の中身を組み方の印に含めるので、増分の再利用で古い JS が残ることはない

import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { injectDebugId } from './lib/debug-ids.mjs';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const { values: cli, positionals } = parseArgs({
	options: {
		all: { type: 'string' },
		'dry-run': { type: 'boolean', default: false },
		'frontends-in-place': { type: 'boolean', default: false },
		flavor: { type: 'string' },
	},
	allowPositionals: true,
	strict: true,
});
const dryRun = cli['dry-run'];

function fail(message) {
	console.error(message);
	process.exit(1);
}

/** <root> に入れる。戻り値は入れた数・入っていた数・JS が無くて飛ばした数 */
function injectRoot(root, flavor) {
	const viteDir = join(root, '_frontend_vite_');
	const mapsDir = join(root, '_sourcemaps_');
	if (!existsSync(viteDir)) fail(`${viteDir} がありません`);
	const ids = {};
	let injected = 0;
	let kept = 0;
	let missing = 0;
	if (existsSync(mapsDir)) {
		const walk = (dir) => {
			for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
				const full = join(dir, entry.name);
				if (entry.isDirectory()) { walk(full); continue; }
				if (!entry.name.endsWith('.js.map')) continue;
				const rel = relative(mapsDir, full).split(sep).join('/').slice(0, -'.map'.length);
				const jsPath = join(viteDir, rel);
				if (!existsSync(jsPath)) { missing++; continue; }
				const result = injectDebugId(readFileSync(jsPath, 'utf-8'), readFileSync(full, 'utf-8'), { flavor });
				ids[rel] = result.id;
				if (!result.changed) { kept++; continue; }
				injected++;
				if (!dryRun) {
					writeFileSync(jsPath, result.js);
					writeFileSync(full, result.map);
				}
			}
		};
		walk(mapsDir);
	}
	if (!dryRun) {
		const sorted = Object.fromEntries(Object.entries(ids).sort(([a], [b]) => (a < b ? -1 : 1)));
		writeFileSync(join(root, 'debug-ids.json'), `${JSON.stringify(sorted, null, '\t')}\n`);
	}
	return { injected, kept, missing, total: Object.keys(ids).length };
}

const report = (name, r) => console.log(`[${name}] Debug ID: 入れた ${r.injected} 本・入っていた ${r.kept} 本（計 ${r.total} 本、JS が無いマップ ${r.missing} 本）${dryRun ? '（--dry-run: 書かない）' : ''}`);

const realFrontends = existsSync(join(repoRoot, 'frontends')) ? realpathSync(join(repoRoot, 'frontends')) : null;
/** リポジトリの frontends/ そのもの（か、その中）に書くときは --frontends-in-place を求める */
function guardFrontends(dir) {
	if (dryRun || realFrontends == null || cli['frontends-in-place'] || !existsSync(dir)) return;
	const real = realpathSync(dir);
	if (real === realFrontends || real.startsWith(`${realFrontends}${sep}`)) {
		fail(`${dir} はリポジトリの frontends/ です。書き換えるときは --frontends-in-place を付けてください（variant-watch の鍵を取ってから）`);
	}
}

if (cli.all != null) {
	const dir = resolve(cli.all);
	guardFrontends(dir);
	for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
		const root = join(dir, entry.name);
		if (!(entry.isDirectory() || entry.isSymbolicLink()) || !existsSync(join(root, 'meta.json')) || !existsSync(join(root, '_frontend_vite_'))) continue;
		if (!existsSync(join(root, '_sourcemaps_'))) {
			console.log(`[${entry.name}] _sourcemaps_ が無いので入れない（マップ付きでビルドされていない）`);
			continue;
		}
		report(entry.name, injectRoot(root, entry.name));
	}
} else {
	if (positionals.length !== 1) fail('使い方: node script/inject-debug-ids.mjs <root> [--dry-run]  /  --all <frontendsDir> [--dry-run] [--frontends-in-place]');
	const root = resolve(positionals[0]);
	guardFrontends(root);
	const flavor = cli.flavor ?? (basename(root) === 'built' ? null : basename(root));
	if (flavor == null) fail('misskey/built に入れるときは --flavor <名前> を付けてください（Debug ID に variant の名前を混ぜるため）');
	report(relative(repoRoot, root) || root, injectRoot(root, flavor));
}
