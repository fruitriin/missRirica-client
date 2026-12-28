// www/（Capacitor の webDir）を組み立てる（マルチ frontend variant 対応）。
// 前提: frontends/<flavor>/{_frontend_vite_, meta.json} が script/build-all-flavors.sh で
//       1 つ以上生成済みであること。
// 手順:
//   1. src/shell/（ランチャの静的ファイル）を www/ へコピー
//   2. 各 frontends/<flavor>/_frontend_vite_ を www/vite/<flavor>/ へコピー
//      （言語別バンドルは BUNDLED_LANGS だけに間引く — 複数版同梱の成立条件）
//   3. ランチャがブートに使うメタ情報を www/ririca-assets.json に variant マップで生成
//
// パスの仕組み: frontend は vite の base '/vite/' で絶対パスを焼き込む
// （boot.js のエントリ組み立て・チャンク内の CSS/asset preload など）。
// そこで variant 配下のテキストファイル中の '/vite/' をすべて '/vite/<flavor>/' に
// 書き換え、「variant サブツリーのルートは /vite/<flavor>/」として完結させる。
// fork 側の変更は不要で、clientEntry 等のメタは素のまま（flavor 前置なし）で済む。

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';

// 実体のディレクトリか（シンボリックリンクは false）。www の client-assets がリンクだと ota-publish の走査が中を見ず、
// 素材が丸ごと manifest から落ちる（2026-12-23 の 2.0.6+ota.2.1。variant-watch の view の client-assets はリンク）
const isRealDir = (p) => { try { const s = lstatSync(p); return s.isDirectory() && !s.isSymbolicLink(); } catch { return false; } };
import { parseArgs } from 'node:util';
import { parseChangelog } from '../src/shell/changelog.js';
import { computeShellHash, updateStoreShellRecord } from './lib/shell-hash.mjs';
import { normalizeVariantChangelog, variantChangelogForShell } from './lib/variant-changelog.mjs';
import { spkiBase64FromPem } from './lib/rules-signing.mjs';
import { variantLabelRows } from './lib/variant-labels.mjs';
import { join, dirname, relative, resolve, basename, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { BUNDLED_LANGS } from './lib/frontend-langs.mjs';
import { BUILD_FORMAT } from './lib/build-format.mjs';
import { runsForInsertAfter, shiftSourceMap, verifyRuns } from './lib/sourcemap-shift.mjs';
import { isMacJunkName, isVariantOnlyClientAsset, shouldSkipViteEntry, usesLocaleInlinedBoot } from './lib/shell-bundle-rules.mjs';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const shellSrc = join(repoRoot, 'src', 'shell');
// variant の置き場所。既定は frontends/。環境変数 RIRICA_FRONTENDS_DIR で別の場所にできる
// （variant-watch〔Plan 0010〕が、作ったばかりの variant を本体の frontends/ に入れる前に確かめるため。
// その場所の中身は frontends/ の各項目へのシンボリックリンクと、作った variant）
const frontendsDir = process.env.RIRICA_FRONTENDS_DIR ? resolve(process.env.RIRICA_FRONTENDS_DIR) : join(repoRoot, 'frontends');
// submodule misskey/ の場所（絵文字の素材と client-assets を取り出す）。テストでは環境変数 RIRICA_MISSKEY_DIR で無い場所を指して使わない
const misskeyRoot = process.env.RIRICA_MISSKEY_DIR ? resolve(process.env.RIRICA_MISSKEY_DIR) : join(repoRoot, 'misskey');

// 引数（すべて省略可。ライブアップデートの配信 script/ota-publish.mjs が使う）:
//   --out <dir>              組み立て先（既定 www/）
//   --variants <a,b,...>     入れる variant を絞る（既定は frontends/ の全部。環境変数 RIRICA_BUNDLE_VARIANTS でも指定できる。
//                            ストアの版に入れる variant を減らすときに使う）
//   --store                  ストアのビルド用に、script/bundled-variants.json の variant だけを入れる（2.0.4 から。--variants が優先）
//   --shell-version <name>   ririca-assets.json の shellVersion（既定 package.json の version。ライブアップデートの版では版名）
//   --sourcemaps             Sentry 用ソースマップを生成する（既定オフ。環境変数 RIRICA_BUILD_SOURCEMAPS=1 でも有効）
//   --sourcemaps-dir <dir>   ソースマップ出力先（既定: --out 未指定なら sourcemaps/、--out 指定時は <out の親>/sourcemaps/）
//   --clean                  増分キャッシュを使わず出力先を作り直す
//   --record-store-shell <ios|android|ios,android>
//                            ストアのビルドのとき（--store と併用）、同梱のシェルの指紋を script/store-shell-hashes.json に
//                            package.json の version のぶんとして記録する（Plan 0024。OTA の採番で n = 0〈同梱と同じシェル〉を見分ける）。
//                            npm run sync:store* が付ける。環境変数 RIRICA_SKIP_STORE_SHELL_RECORD=1 で記録しない（手元の確認だけのとき）
//   --reuse-from <json>      差分の配信（ota-publish.mjs publish --reuse-previous。Plan 0028）で、手元に無い variant を前の版の情報で埋める。
//                            json は { base, variants: { <名前>: <ririca-assets.json の項目から quirks を除いたもの> } }（ota-publish が書く）。
//                            その variant は ririca-assets.json の variants に入れるだけで www/vite/<名前>/ は作らない（ファイルは前の版の断片を参照する）。
//                            quirks は今の script/variant-rules.json から付け直す。手元の variant（--variants）と同じ名前は指定できない。
//                            絵文字（twemoji・fluent-emoji）は既定で www に置かない（ota-publish が基準の版のシェルの断片から項目を引き継ぐ）
//   --no-local-variants      --reuse-from と一緒に使い、手元の variant を 1 本も置かない（ota-publish の --only none。
//                            シェルだけ・variant-rules.json だけ・--drop だけの差分の配信）。--variants とは併用できない
//   --refresh-emoji          --reuse-from のときも絵文字を手元（frontends/emoji-assets）から www に置く（ota-publish の --refresh-emoji）
//   環境変数 RIRICA_UPDATER_URL  更新サーバーの URL（既定は本番。ririca-assets.json の updater.url に入る）
const { values: cli } = parseArgs({
	options: {
		out: { type: 'string' },
		variants: { type: 'string' },
		store: { type: 'boolean', default: false },
		'shell-version': { type: 'string' },
		sourcemaps: { type: 'boolean', default: false },
		'sourcemaps-dir': { type: 'string' },
		clean: { type: 'boolean', default: false },
		'record-store-shell': { type: 'string' },
		'reuse-from': { type: 'string' },
		'no-local-variants': { type: 'boolean', default: false },
		'refresh-emoji': { type: 'boolean', default: false },
	},
	strict: true,
});
const hasCustomOut = cli.out != null;
const wwwDir = hasCustomOut ? resolve(cli.out) : join(repoRoot, 'www');
const storeBundle = cli.store;
const buildSourcemaps = cli.sourcemaps || process.env.RIRICA_BUILD_SOURCEMAPS === '1';
const cleanBuild = cli.clean;
const storeVariants = storeBundle
	? JSON.parse(readFileSync(join(repoRoot, 'script', 'bundled-variants.json'), 'utf-8')).variants.join(',')
	: undefined;
// 手元の variant を置かない（--no-local-variants。--reuse-from の variant だけで組む）。環境変数 RIRICA_BUNDLE_VARIANTS も見ない
const noLocalVariants = cli['no-local-variants'];
const onlyVariants = noLocalVariants ? [] : (cli.variants ?? process.env.RIRICA_BUNDLE_VARIANTS ?? storeVariants ?? '')
	.split(',').map((v) => v.trim()).filter((v) => v !== '');
// 差分の配信で前の版から埋める variant（--reuse-from。Plan 0028）
const reuseFrom = cli['reuse-from'] != null ? JSON.parse(readFileSync(resolve(cli['reuse-from']), 'utf-8')) : null;
const reusedAssets = reuseFrom?.variants ?? {};
if (noLocalVariants && (reuseFrom == null || storeBundle || cli.variants != null)) {
	console.error('--no-local-variants は --reuse-from と一緒に使ってください（--variants・--store とは併用できません）');
	process.exit(1);
}
if (noLocalVariants && Object.keys(reusedAssets).length === 0) {
	console.error('--no-local-variants では --reuse-from に 1 本以上の variant が要ります（配る variant が 1 本もありません）');
	process.exit(1);
}
if (reuseFrom != null && !noLocalVariants && (storeBundle || onlyVariants.length === 0)) {
	console.error('--reuse-from は --variants（手元から取る variant）か --no-local-variants と一緒に使ってください（--store とは併用できません）');
	process.exit(1);
}
if (cli['refresh-emoji'] && reuseFrom == null) {
	console.error('--refresh-emoji は --reuse-from と一緒に使ってください（--reuse-from が無いときは絵文字を毎回置きます）');
	process.exit(1);
}
// 差分の配信では、絵文字は基準の版のシェルの断片から引き継ぐので www に置かない（約 43MB・数千ファイルのコピーとハッシュを省く）
const skipEmoji = reuseFrom != null && !cli['refresh-emoji'];
for (const name of Object.keys(reusedAssets)) {
	if (onlyVariants.includes(name)) {
		console.error(`--reuse-from の ${name} は --variants にもあります（手元から取るか前の版から埋めるかのどちらかにしてください）`);
		process.exit(1);
	}
	if (!/^[A-Za-z0-9][A-Za-z0-9.-]{0,63}$/.test(name) || name.includes('..') || name.includes('scripts')) {
		console.error(`--reuse-from の variant 名が不正です: ${name}`);
		process.exit(1);
	}
}
const UPDATER_URL = process.env.RIRICA_UPDATER_URL ?? 'https://ririca.riinswork.space';
// Sentry に上げるソースマップの置き場（www には入れない。git 管理外）
const sourcemapsDir = cli['sourcemaps-dir'] != null
	? resolve(cli['sourcemaps-dir'])
	: hasCustomOut
		? join(dirname(wwwDir), 'sourcemaps')
		: join(repoRoot, 'sourcemaps');

// 言語ディレクトリの見た目（ja-JP / en-US / ja-KS など）。
// 共有ディレクトリ（assets, scripts, loader 等）はこれに一致しない
const LANG_DIR_RE = /^[a-z]{2,3}-[A-Z]{2,3}$/;

// variant 配下のテキストファイルに焼き込まれた絶対パス '/vite/' を flavor 付きに書き換える
const REWRITE_EXTS = new Set(['.js', '.mjs', '.css', '.html', '.json', '.webmanifest']);
function rewriteViteBase(dir, flavor) {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			rewriteViteBase(full, flavor);
			continue;
		}
		const dot = entry.name.lastIndexOf('.');
		if (dot < 0 || !REWRITE_EXTS.has(entry.name.slice(dot))) continue;
		const text = readFileSync(full, 'utf-8');
		if (!text.includes('/vite/')) continue;
		writeFileSync(full, text.replaceAll('/vite/', `/vite/${flavor}/`));
	}
}

/**
 * frontends/<flavor>/_sourcemaps_（collect-frontend-sourcemaps.mjs が作る、言語別バンドルに対応したマップ）を、
 * rewriteViteBase の書き換え後のファイルに合わせて sourcemaps/<flavor>/ に書き出す。
 * 書き換えで圧縮された行の中の列が '<flavor>/' の分ずつ伸びるので、マップの生成側の位置をずらす。
 * 配信するファイルそのもの（www の .js）も隣に置く（Sentry への upload は .js と .map の組で行う）
 */
function writeVariantSourcemaps(flavor, viteBuilt, dest) {
	const mapsSrc = join(frontendsDir, flavor, '_sourcemaps_');
	if (!existsSync(mapsSrc)) return 0;
	const outRoot = join(sourcemapsDir, flavor);
	let written = 0;
	const walk = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = join(dir, entry.name);
			if (entry.isDirectory()) {
				walk(full);
				continue;
			}
			if (!entry.name.endsWith('.js.map')) continue;
			const jsRel = relative(mapsSrc, full).slice(0, -'.map'.length);
			const shipped = join(dest, jsRel);
			if (!existsSync(shipped)) continue; // 同梱しない言語など
			const before = readFileSync(join(viteBuilt, jsRel), 'utf-8');
			const outJsPath = join(outRoot, jsRel);
			mkdirSync(dirname(outJsPath), { recursive: true });
			// /vite/ を含まないチャンク（全体の約 97.6%）は列ずれゼロなので VLQ デコード/エンコードを省いて直接コピーする
			if (!before.includes('/vite/')) {
				copyFileSync(full, `${outJsPath}.map`);
				copyFileSync(shipped, outJsPath);
				written++;
				continue;
			}
			const after = readFileSync(shipped, 'utf-8');
			const runs = runsForInsertAfter(before, '/vite/', `${flavor}/`);
			const problem = verifyRuns(runs, before, after);
			if (problem != null) {
				console.warn(`  [${flavor}] ${jsRel} のマップを作れません: ${problem}`);
				continue;
			}
			const map = shiftSourceMap(JSON.parse(readFileSync(full, 'utf-8')), before, after, runs);
			writeFileSync(`${outJsPath}.map`, JSON.stringify(map));
			writeFileSync(outJsPath, after);
			written++;
		}
	};
	walk(mapsSrc);
	return written;
}

function collectViteAssetFiles(manifest) {
	const entryFile = Object.values(manifest).find((m) => m.isEntry);
	if (entryFile == null) return { entryJs: null, css: [] };
	// エントリから静的 import で推移的に届く全 chunk の CSS を先読みリストに含める
	// （HtmlTemplateService.collectViteAssetFiles 相当）。直下の import だけだと、
	// 2段目以降の chunk の CSS（例: 通知トーストの MkNotification）が漏れる。
	// 漏れた CSS は他の画面の遅延読み込みが偶然読むまで当たらず、/share のような
	// 軽いページで通知トーストが素の HTML 表示になる（2026-12-02 実機で発覚）
	const cssFiles = new Set();
	const seen = new Set();
	const stack = [Object.keys(manifest).find((k) => manifest[k] === entryFile)];
	while (stack.length > 0) {
		const key = stack.pop();
		if (key == null || seen.has(key)) continue;
		seen.add(key);
		const chunk = manifest[key];
		for (const css of chunk?.css ?? []) cssFiles.add(css);
		for (const imported of chunk?.imports ?? []) stack.push(imported);
	}
	return { entryJs: entryFile.file, css: Array.from(cssFiles) };
}

if (!noLocalVariants && (!existsSync(frontendsDir) || readdirSync(frontendsDir).length === 0)) {
	console.error('frontends/ に flavor がありません。先に `fish script/build-all-flavors.sh` を実行してください。');
	process.exit(1);
}
// 増分の状態（.www-build-state.json）を置くので、--no-local-variants で frontends/ が無くても作る
mkdirSync(frontendsDir, { recursive: true });

const flavorNames = noLocalVariants ? [] : readdirSync(frontendsDir, { withFileTypes: true })
	.filter((d) => d.isDirectory() || (d.isSymbolicLink() && statSync(join(frontendsDir, d.name), { throwIfNoEntry: false })?.isDirectory() === true))
	.map((d) => d.name)
	.filter((name) => existsSync(join(frontendsDir, name, '_frontend_vite_', 'manifest.json')))
	.filter((name) => onlyVariants.length === 0 || onlyVariants.includes(name));
for (const name of onlyVariants) {
	if (!flavorNames.includes(name)) {
		console.error(`--variants の ${name} が frontends/ にありません`);
		process.exit(1);
	}
}

if (flavorNames.length === 0 && !noLocalVariants) {
	console.error('frontends/ に有効な flavor（manifest.json を含む _frontend_vite_）がありません。');
	process.exit(1);
}
for (const name of flavorNames) {
	if (name.includes('scripts')) {
		console.error(`flavor 名に 'scripts' を含めないでください: ${name}（boot.js のパス置換と衝突します）`);
		process.exit(1);
	}
}

const shellVersion = cli['shell-version'] ?? JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf-8')).version;
// variant の判定の表。シェルのコードではなくデータとして ririca-assets.json に載せる
const variantRules = JSON.parse(readFileSync(join(repoRoot, 'script', 'variant-rules.json'), 'utf-8'));

const noMacJunk = (src) => !isMacJunkName(basename(src));

function listFilesPosix(root) {
	if (!existsSync(root)) return [];
	const out = [];
	const walk = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (isMacJunkName(entry.name)) continue;
			const full = join(dir, entry.name);
			if (entry.isDirectory()) walk(full);
			else if (entry.isFile()) out.push(relative(root, full).split(sep).join('/'));
		}
	};
	walk(root);
	return out.sort();
}

const shortHash = (content) => createHash('sha256').update(content).digest('hex').slice(0, 8);

// 出力先ディレクトリ（wwwDir）ごとの増分ビルド状態（出力先自体は汚さないよう frontends/ 配下に置く）
const buildStatePath = join(frontendsDir, '.www-build-state.json');
function readBuildState() {
	if (!existsSync(buildStatePath)) return {};
	try { return JSON.parse(readFileSync(buildStatePath, 'utf-8')); } catch { return {}; }
}
const allBuildStates = readBuildState();
const prevOutState = (!cleanBuild && existsSync(wwwDir)) ? (allBuildStates[wwwDir] ?? {}) : {};
const nextOutState = { variants: {} };
const PRESERVED_TOP_DIRS = new Set(['vite', 'twemoji', 'fluent-emoji', 'client-assets']);

if (cleanBuild || !existsSync(wwwDir)) {
	rmSync(wwwDir, { recursive: true, force: true });
	mkdirSync(wwwDir, { recursive: true });
} else {
	// シェル配下（トップの静的ファイル等）だけ掃除し、増分再利用する大容量ディレクトリは保持する
	for (const entry of readdirSync(wwwDir, { withFileTypes: true })) {
		if (PRESERVED_TOP_DIRS.has(entry.name)) continue;
		rmSync(join(wwwDir, entry.name), { recursive: true, force: true });
	}
}
// --sourcemaps 未指定時も対象 flavor の古い sourcemaps/<flavor> を消して、古いマップが新 release 名で誤送信されるのを防ぐ
for (const flavor of flavorNames) rmSync(join(sourcemapsDir, flavor), { recursive: true, force: true });
// シェルの JS は下の esbuild で 1 本にまとめる。ririca-hero.png はマーケティング素材用（アプリは ririca-hero.webp を使用）
cpSync(shellSrc, wwwDir, {
	recursive: true,
	filter: (src) => {
		const name = basename(src);
		if (isMacJunkName(name)) return false;
		if (name === 'ririca-hero.png') return false;
		if (name.endsWith('.js') && dirname(src) === shellSrc) return false;
		return true;
	},
});

// チェンジログ（Riricaメニューの「システムメッセージ」タブで見せる。src/shell/changelog.js）
writeFileSync(join(wwwDir, 'changelog.json'), JSON.stringify(parseChangelog(readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf-8'))));
// フォーク・バージョンの更新ログ（script/ota-publish.mjs が配信のたびに script/variant-changelog.json へ自動で書く。
// 表示は src/shell/variant-changelog.js。Plan 0024）。配信のときは ota-publish が版名を決めてから組み立て先のものを書き直す
{
	const variantLogPath = join(repoRoot, 'script', 'variant-changelog.json');
	const variantLog = existsSync(variantLogPath) ? normalizeVariantChangelog(JSON.parse(readFileSync(variantLogPath, 'utf-8'))) : { entries: [] };
	writeFileSync(join(wwwDir, 'changelog-variants.json'), JSON.stringify(variantChangelogForShell(variantLog)));
}

// Sentry の SDK: launcher.js はエラー報告がオンのときだけ /sentry.js を動的 import する
await esbuild.build({
	entryPoints: [join(repoRoot, 'src', 'shell-sentry', 'entry.js')],
	outfile: join(wwwDir, 'sentry.js'),
	bundle: true,
	format: 'esm',
	platform: 'browser',
	target: 'es2022',
	minify: true,
	keepNames: true,
	legalComments: 'none',
	logLevel: 'warning',
});

// シェル本体（launcher.js と配下のモジュール群）を esbuild で 1 本にまとめて圧縮する。
// 27 本の HTTP モジュール取得を 1 本にし、live-update.js 経由の store-update.js 二重評価も根本解消する。
// keepNames: true により Sentry の SHELL_FETCH_FN_RE（nativeFetch / originalFetch / nativeGetJson）とスタック可読性を保つ
await esbuild.build({
	entryPoints: [join(shellSrc, 'launcher.js')],
	outfile: join(wwwDir, 'launcher.js'),
	bundle: true,
	format: 'esm',
	platform: 'browser',
	target: 'es2022',
	minify: true,
	keepNames: true,
	legalComments: 'none',
	external: ['/sentry.js'],
	logLevel: 'warning',
});

// シェルの CSS（toast.css / launcher.css）も圧縮する
for (const cssName of ['toast.css', 'launcher.css']) {
	const cssPath = join(wwwDir, cssName);
	if (!existsSync(cssPath)) continue;
	const { code } = await esbuild.transform(readFileSync(cssPath, 'utf-8'), { loader: 'css', minify: true });
	writeFileSync(cssPath, code);
}

// WKWebView はシェルの JS/CSS をキャッシュし、アプリ更新後も古いまま使うことがある
// （2026-12-02 にシミュレータで実害を確認）。各ファイルの内容ハッシュで決定的クエリを付けて無効化する
{
	const sentryHash = shortHash(readFileSync(join(wwwDir, 'sentry.js')));
	const serverListPath = join(wwwDir, 'data', 'server-list.json');
	const serverListHash = existsSync(serverListPath) ? shortHash(readFileSync(serverListPath)) : shortHash(shellVersion);
	const launcherPath = join(wwwDir, 'launcher.js');
	const rewrittenLauncher = readFileSync(launcherPath, 'utf-8')
		.replaceAll('"/sentry.js"', `"/sentry.js?v=${sentryHash}"`)
		.replaceAll("'/sentry.js'", `'/sentry.js?v=${sentryHash}'`)
		.replaceAll('"/data/server-list.json"', `"/data/server-list.json?v=${serverListHash}"`)
		.replaceAll("'/data/server-list.json'", `'/data/server-list.json?v=${serverListHash}'`);
	writeFileSync(launcherPath, rewrittenLauncher);

	const toastHash = shortHash(readFileSync(join(wwwDir, 'toast.css')));
	const launcherCssHash = shortHash(readFileSync(join(wwwDir, 'launcher.css')));
	const launcherJsHash = shortHash(rewrittenLauncher);
	const indexPath = join(wwwDir, 'index.html');
	const html = readFileSync(indexPath, 'utf-8')
		.replace('href="/toast.css"', `href="/toast.css?v=${toastHash}"`)
		.replace('href="/launcher.css"', `href="/launcher.css?v=${launcherCssHash}"`)
		.replace('src="/launcher.js"', `src="/launcher.js?v=${launcherJsHash}"`);
	writeFileSync(indexPath, html);
}

// 絵文字アセットの同梱（twemoji / fluent-emoji）: frontend はルート相対の
// /twemoji/*.svg・/fluent-emoji/*.png を参照し、standalone ではシェルオリジンに来る。
// @misskey-dev/emoji-assets を www に同梱してローカル解決させる（全 variant 共通の
// 1コピー、計約43MB。launcher.js のエラー時救済は「同梱に無い新しい絵文字」の
// フォールバックとして残る）。submodule のブランチ切替で node_modules が無い状態でも
// 組めるよう、frontends/emoji-assets/ にキャッシュを持つ
if (skipEmoji) {
	rmSync(join(wwwDir, 'twemoji'), { recursive: true, force: true });
	rmSync(join(wwwDir, 'fluent-emoji'), { recursive: true, force: true });
	console.log('  emoji-assets: 置かない（--reuse-from。基準の版の項目を引き継ぐ。新しくするときは --refresh-emoji）');
} else {
	const emojiPkgRoot = join(misskeyRoot, 'packages', 'backend', 'node_modules', '@misskey-dev', 'emoji-assets');
	const emojiSrc = join(emojiPkgRoot, 'built');
	const emojiCache = join(frontendsDir, 'emoji-assets');
	const emojiCacheStampPath = join(emojiCache, '.stamp');
	let emojiStamp = null;
	if (existsSync(join(emojiSrc, 'twemoji')) && existsSync(join(emojiSrc, 'fluent-emoji'))) {
		const pkgJsonPath = join(emojiPkgRoot, 'package.json');
		const pkgVer = existsSync(pkgJsonPath) ? (JSON.parse(readFileSync(pkgJsonPath, 'utf-8')).version ?? 'unknown') : 'unknown';
		emojiStamp = `pkg:${pkgVer}`;
		const cachedStamp = existsSync(emojiCacheStampPath) ? readFileSync(emojiCacheStampPath, 'utf-8').trim() : null;
		if (cachedStamp !== emojiStamp || !existsSync(join(emojiCache, 'twemoji')) || !existsSync(join(emojiCache, 'fluent-emoji'))) {
			rmSync(emojiCache, { recursive: true, force: true });
			mkdirSync(emojiCache, { recursive: true });
			cpSync(join(emojiSrc, 'twemoji'), join(emojiCache, 'twemoji'), { recursive: true, filter: noMacJunk });
			cpSync(join(emojiSrc, 'fluent-emoji'), join(emojiCache, 'fluent-emoji'), { recursive: true, filter: noMacJunk });
			writeFileSync(emojiCacheStampPath, emojiStamp);
		}
	} else if (existsSync(emojiCacheStampPath)) {
		emojiStamp = readFileSync(emojiCacheStampPath, 'utf-8').trim();
	} else if (existsSync(join(emojiCache, 'twemoji'))) {
		emojiStamp = 'cache:present';
	}
	if (existsSync(join(emojiCache, 'twemoji'))) {
		const canReuseWww = !cleanBuild && emojiStamp != null && prevOutState.emojiStamp === emojiStamp
			&& existsSync(join(wwwDir, 'twemoji')) && existsSync(join(wwwDir, 'fluent-emoji'));
		if (!canReuseWww) {
			rmSync(join(wwwDir, 'twemoji'), { recursive: true, force: true });
			rmSync(join(wwwDir, 'fluent-emoji'), { recursive: true, force: true });
			cpSync(join(emojiCache, 'twemoji'), join(wwwDir, 'twemoji'), { recursive: true, filter: noMacJunk });
			cpSync(join(emojiCache, 'fluent-emoji'), join(wwwDir, 'fluent-emoji'), { recursive: true, filter: noMacJunk });
			console.log('  emoji-assets: twemoji / fluent-emoji を同梱');
		} else {
			console.log('  emoji-assets: 変更なし（増分再利用）');
		}
		nextOutState.emojiStamp = emojiStamp;
	} else {
		// --refresh-emoji は新しい絵文字を入れるための指定なので、手元に無ければ止める（黙って基準の版の古い絵文字を配らない）
		if (cli['refresh-emoji']) {
			console.error(`--refresh-emoji ですが、絵文字の素材がありません（${emojiCache} と ${emojiSrc}）`);
			process.exit(1);
		}
		rmSync(join(wwwDir, 'twemoji'), { recursive: true, force: true });
		rmSync(join(wwwDir, 'fluent-emoji'), { recursive: true, force: true });
		console.warn('  emoji-assets が見つかりません（絵文字は launcher.js の救済でインスタンスから取得します）');
	}
}

// frontend の静的素材（/client-assets/。効果音 sounds/・ゲームの画像 drop-and-fusion/・チュートリアルの画像・
// dummy.png など）の同梱（2026-12-05、Sentry MISSRIRICA-1W・1X）。本家ではサーバーが packages/frontend/assets を
// /client-assets/ で配るが、standalone ではシェルのオリジンに来て 404 になり、効果音の decodeAudioData や
// バブルゲームの drawImage が失敗していた。接続先の /client-assets/ には CORS の許可が無いので fetch では取れない。
// fork が足した素材（io の sounds/flush.mp3 など）も拾えるよう、全 variant の ririca-main-<flavor> の
// packages/frontend/assets を既定 variant → ほかの順に重ねる（先に入れたファイルは上書きしない）。
// submodule が無い・ブランチが無いときに備え、frontends/client-assets/ にキャッシュを持つ。
// --no-local-variants のときは置かない（手元の variant が無いので、ota-publish が基準の版の項目だけを使う。古いキャッシュの名前を混ぜない）
if (noLocalVariants) {
	rmSync(join(wwwDir, 'client-assets'), { recursive: true, force: true });
	console.log('  client-assets: 置かない（--no-local-variants。基準の版の項目を引き継ぐ）');
} else {
	const assetsCache = join(frontendsDir, 'client-assets');
	const assetsCacheStampPath = join(assetsCache, '.stamp');
	const misskeyDir = misskeyRoot;
	const latestUpstream = flavorNames.filter((n) => /^\d{4}\./.test(n))
		.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
	const order = [latestUpstream, ...flavorNames.filter((n) => n !== latestUpstream)].filter((n) => n != null);
	const resolveAssetsTree = (flavor) => {
		for (const ref of [`refs/heads/ririca-main-${flavor}`, `refs/remotes/origin/ririca-main-${flavor}`]) {
			try {
				const oid = execFileSync('git', ['-C', misskeyDir, 'rev-parse', '--verify', '--quiet', `${ref}:packages/frontend/assets`], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
				if (oid !== '') return { ref, oid };
			} catch { /* 次の候補 */ }
		}
		return null;
	};
	const resolvedRefs = [];
	if (existsSync(join(misskeyDir, '.git'))) {
		for (const flavor of order) {
			const hit = resolveAssetsTree(flavor);
			if (hit != null) resolvedRefs.push({ flavor, ...hit });
		}
	}
	const isFilteredBuild = onlyVariants.length > 0 || noLocalVariants;
	const combinedTreeStamp = resolvedRefs.length > 0
		? shortHash(resolvedRefs.map((r) => `${r.flavor}:${r.oid}`).join('\n'))
		: null;
	const cachedAssetsStamp = existsSync(assetsCacheStampPath) ? readFileSync(assetsCacheStampPath, 'utf-8').trim() : null;
	// 全体ビルドかつ全 tree OID がキャッシュと一致するなら 31 本の git archive | tar を丸ごと省略できる
	const variantAssetsRoot = join(frontendsDir, '_variant-client-assets');
	const canReuseAssetsCache = !isFilteredBuild && combinedTreeStamp != null
		&& cachedAssetsStamp === combinedTreeStamp && existsSync(assetsCache) && existsSync(variantAssetsRoot);
	const canReuseFilteredWwwAssets = isFilteredBuild && !cleanBuild && combinedTreeStamp != null
		&& prevOutState.clientAssetsStamp === combinedTreeStamp && isRealDir(join(wwwDir, 'client-assets'))
		&& existsSync(variantAssetsRoot);

	let activeClientAssetsStamp = combinedTreeStamp ?? cachedAssetsStamp;
	if (canReuseFilteredWwwAssets) {
		nextOutState.clientAssetsStamp = activeClientAssetsStamp;
		console.log('  client-assets: 変更なし（増分再利用）');
	} else if (canReuseAssetsCache) {
		const canReuseWww = !cleanBuild && activeClientAssetsStamp != null
			&& prevOutState.clientAssetsStamp === activeClientAssetsStamp
			&& isRealDir(join(wwwDir, 'client-assets'));
		if (!canReuseWww) {
			rmSync(join(wwwDir, 'client-assets'), { recursive: true, force: true });
			cpSync(realpathSync(assetsCache), join(wwwDir, 'client-assets'), {
				recursive: true,
				dereference: true,
				filter: (src) => {
					const name = basename(src);
					return name !== '.stamp' && !isMacJunkName(name) && !isVariantOnlyClientAsset(name);
				},
			});
			console.log('  client-assets: 同梱（キャッシュ再利用）');
		} else {
			console.log('  client-assets: 変更なし（増分再利用）');
		}
		nextOutState.clientAssetsStamp = activeClientAssetsStamp;
	} else if (resolvedRefs.length > 0) {
		const staging = join(frontendsDir, '.client-assets-staging');
		rmSync(staging, { recursive: true, force: true });
		const merged = [];
		for (const { flavor, ref } of resolvedRefs) {
			const extracted = join(staging, '.extract', flavor);
			mkdirSync(extracted, { recursive: true });
			try {
				const tar = execFileSync('git', ['-C', misskeyDir, 'archive', '--format=tar', ref, 'packages/frontend/assets'], { maxBuffer: 512 * 1024 * 1024 });
				execFileSync('tar', ['-x', '-C', extracted], { input: tar });
			} catch {
				continue;
			}
			const assetsSrc = join(extracted, 'packages', 'frontend', 'assets');
			// 巨大な fork 独自アセット（*.sf2 等）は共通 client-assets/ に入れず、その variant 配下に限定して同梱する
			cpSync(assetsSrc, join(staging, 'assets'), {
				recursive: true,
				force: false,
				errorOnExist: false,
				filter: (src) => {
					const name = basename(src);
					return !isMacJunkName(name) && !isVariantOnlyClientAsset(name);
				},
			});
			// variant 専用素材（*.sf2 等）は frontends/<flavor>/ の外（frontends/_variant-client-assets/<flavor>/）に置き、
			// flavor 再ビルド（archive-flavor-output.mjs による frontends/<flavor> 作り直し）で消えないようにする
			const variantOnlyDir = join(variantAssetsRoot, flavor);
			const variantFiles = listFilesPosix(assetsSrc).filter((rel) => isVariantOnlyClientAsset(basename(rel)));
			rmSync(variantOnlyDir, { recursive: true, force: true });
			for (const rel of variantFiles) {
				const outFile = join(variantOnlyDir, rel);
				mkdirSync(dirname(outFile), { recursive: true });
				cpSync(join(assetsSrc, rel), outFile);
			}
			merged.push(flavor);
		}
		if (merged.length > 0) {
			if (!isFilteredBuild) {
				rmSync(assetsCache, { recursive: true, force: true });
				cpSync(join(staging, 'assets'), assetsCache, { recursive: true, filter: noMacJunk });
				if (combinedTreeStamp != null) writeFileSync(assetsCacheStampPath, combinedTreeStamp);
			}
			rmSync(join(wwwDir, 'client-assets'), { recursive: true, force: true });
			cpSync(join(staging, 'assets'), join(wwwDir, 'client-assets'), { recursive: true, filter: noMacJunk });
			nextOutState.clientAssetsStamp = activeClientAssetsStamp;
			console.log(`  client-assets: 同梱（${merged.join(',')} の素材）`);
		}
		rmSync(staging, { recursive: true, force: true });
	} else if (existsSync(assetsCache)) {
		const canReuseWww = !cleanBuild && activeClientAssetsStamp != null
			&& prevOutState.clientAssetsStamp === activeClientAssetsStamp
			&& isRealDir(join(wwwDir, 'client-assets'));
		if (!canReuseWww) {
			rmSync(join(wwwDir, 'client-assets'), { recursive: true, force: true });
			cpSync(realpathSync(assetsCache), join(wwwDir, 'client-assets'), {
				recursive: true,
				dereference: true,
				filter: (src) => {
					const name = basename(src);
					return name !== '.stamp' && !isMacJunkName(name) && !isVariantOnlyClientAsset(name);
				},
			});
		}
		nextOutState.clientAssetsStamp = activeClientAssetsStamp ?? 'cache:present';
		console.log('  client-assets: 同梱（キャッシュ の素材）');
	} else {
		rmSync(join(wwwDir, 'client-assets'), { recursive: true, force: true });
		console.warn('  client-assets が見つかりません（画像は launcher.js の救済でインスタンスから取得します。効果音は鳴りません）');
	}
}

// www/vite/ に残っている対象外 flavor（--variants 切替や削除済み flavor）を掃除する
const viteOutRoot = join(wwwDir, 'vite');
if (existsSync(viteOutRoot)) {
	const wanted = new Set(flavorNames);
	for (const entry of readdirSync(viteOutRoot, { withFileTypes: true })) {
		if (!wanted.has(entry.name)) rmSync(join(viteOutRoot, entry.name), { recursive: true, force: true });
	}
}

const variants = {};
let reusedVariants = 0;
for (const flavor of flavorNames) {
	const viteBuilt = join(frontendsDir, flavor, '_frontend_vite_');
	const metaRaw = readFileSync(join(frontendsDir, flavor, 'meta.json'), 'utf-8');
	const manifestRaw = readFileSync(join(viteBuilt, 'manifest.json'), 'utf-8');
	const version = JSON.parse(metaRaw).version;
	const manifest = JSON.parse(manifestRaw);
	const { entryJs, css } = collectViteAssetFiles(manifest);
	if (entryJs == null) {
		console.error(`[${flavor}] manifest.json にエントリチャンクが見つかりません。ビルドが不完全です。`);
		process.exit(1);
	}

	const bootPath = join(viteBuilt, 'loader', 'boot.js');
	const bootText = existsSync(bootPath) ? readFileSync(bootPath, 'utf-8') : '';
	const stylePath = join(viteBuilt, 'loader', 'style.css');
	const styleText = existsSync(stylePath) ? readFileSync(stylePath, 'utf-8') : '';
	const usesLocaleInlined = bootText !== '' && usesLocaleInlinedBoot(bootText);

	// variant だけの素材（*.sf2 など）。ビルドの成果物に退避したもの（frontends/<flavor>/_client-assets_/。archive-flavor-output.mjs）を優先し、
	// 無ければ misskey/ の git tree から取り出したキャッシュ（frontends/_variant-client-assets/<flavor>/。上の client-assets の段）を使う
	const ownAssetsDir = join(frontendsDir, flavor, '_client-assets_');
	const variantOnlyDir = existsSync(ownAssetsDir) ? ownAssetsDir : join(frontendsDir, '_variant-client-assets', flavor);
	const clientAssets = listFilesPosix(variantOnlyDir);
	// Sentry の Debug ID の一覧（script/inject-debug-ids.mjs。入れ直すと JS の中身が変わるので、組み方の印に含める）
	const debugIdsPath = join(frontendsDir, flavor, 'debug-ids.json');
	const debugIdsText = existsSync(debugIdsPath) ? readFileSync(debugIdsPath, 'utf-8') : '';
	const langs = [];
	for (const entry of readdirSync(viteBuilt, { withFileTypes: true })) {
		if (shouldSkipViteEntry(entry.name, entry.isDirectory(), { usesLocaleInlined })) continue;
		if (entry.isDirectory() && LANG_DIR_RE.test(entry.name)) {
			if (!BUNDLED_LANGS.includes(entry.name)) continue;
			langs.push(entry.name);
		}
	}

	// build-shell.mjs の展開・書き換えロジックを変更したときは組み方の版（script/lib/build-format.mjs）を上げてキャッシュを無効化する
	const flavorStamp = shortHash(JSON.stringify({
		v: BUILD_FORMAT,
		metaRaw,
		manifestRaw,
		bootSha: shortHash(bootText),
		styleSha: shortHash(styleText),
		usesLocaleInlined,
		langs,
		clientAssets,
		debugIdsSha: shortHash(debugIdsText),
	}));
	const dest = join(wwwDir, 'vite', flavor);
	const canReuseVariant = !cleanBuild && prevOutState.variants?.[flavor] === flavorStamp && existsSync(dest);

	if (!canReuseVariant) {
		rmSync(dest, { recursive: true, force: true });
		mkdirSync(dest, { recursive: true });
		for (const entry of readdirSync(viteBuilt, { withFileTypes: true })) {
			if (shouldSkipViteEntry(entry.name, entry.isDirectory(), { usesLocaleInlined })) continue;
			if (entry.isDirectory() && LANG_DIR_RE.test(entry.name) && !BUNDLED_LANGS.includes(entry.name)) continue;
			// .map と macOS メタデータ（._* / .DS_Store）はアプリに同梱しない
			cpSync(join(viteBuilt, entry.name), join(dest, entry.name), {
				recursive: true,
				filter: (src) => !src.endsWith('.map') && !isMacJunkName(basename(src)),
			});
		}
		// variant 専用 client-assets（例: juice の GeneralUser-GS.sf2）は www/vite/<flavor>/client-assets/ に置く
		if (clientAssets.length > 0) {
			cpSync(variantOnlyDir, join(dest, 'client-assets'), { recursive: true, filter: noMacJunk });
		}
		rewriteViteBase(dest, flavor);
	} else {
		reusedVariants++;
	}
	nextOutState.variants[flavor] = flavorStamp;

	if (buildSourcemaps) {
		const mapCount = writeVariantSourcemaps(flavor, viteBuilt, dest);
		if (mapCount > 0) console.log(`  variant ${flavor}: Sentry 用ソースマップ ${mapCount} 本 → ${relative(repoRoot, join(sourcemapsDir, flavor))}/`);
	}

	variants[flavor] = {
		version,
		clientEntry: entryJs,
		css,
		langs,
		...(clientAssets.length > 0 ? { clientAssets } : {}),
		// 起動の仕方が違う fork への手当ての印（script/variant-rules.json の quirks）
		...(variantRules.quirks?.[flavor] != null ? { quirks: variantRules.quirks[flavor] } : {}),
	};
	if (!canReuseVariant) console.log(`  variant ${flavor}: version=${version}, langs=${langs.join(',')}`);
}
if (reusedVariants > 0) console.log(`  variants: ${reusedVariants} / ${flavorNames.length} 件は変更なし（増分再利用）`);
// 差分の配信: 手元に無い variant は前の版の起動情報で埋める（www/vite/<名前>/ は作らない）。quirks は今の規則から付け直す
for (const [flavor, entry] of Object.entries(reusedAssets)) {
	if (entry == null || typeof entry.version !== 'string' || typeof entry.clientEntry !== 'string' || !Array.isArray(entry.css) || !Array.isArray(entry.langs)) {
		console.error(`--reuse-from の ${flavor} の項目の形が違います`);
		process.exit(1);
	}
	const rest = { ...entry };
	delete rest.quirks;
	variants[flavor] = {
		...rest,
		...(variantRules.quirks?.[flavor] != null ? { quirks: variantRules.quirks[flavor] } : {}),
	};
}
if (Object.keys(reusedAssets).length > 0) console.log(`  variants: ${Object.keys(reusedAssets).length} 件は前の版（${reuseFrom.base ?? '?'}）から引き継ぐ（www/vite/ には置かない）`);
// ririca-assets.json の variants は名前順に並べる（全量と差分で同じ中身になるように）
const sortedVariants = Object.fromEntries(Object.keys(variants).sort().map((name) => [name, variants[name]]));
const allVariantNames = Object.keys(sortedVariants);

allBuildStates[wwwDir] = nextOutState;
writeFileSync(buildStatePath, JSON.stringify(allBuildStates, null, '\t'));

// OTA の公開鍵（capacitor.config.json の plugins.CapacitorUpdater.publicKey）。無ければ新しい規則は使わない
const rulesPublicKey = (() => {
	const pem = JSON.parse(readFileSync(join(repoRoot, 'capacitor.config.json'), 'utf-8')).plugins?.CapacitorUpdater?.publicKey;
	return typeof pem === 'string' && pem !== '' ? spkiBase64FromPem(pem) : null;
})();

// 既定 variant: script/bundled-variants.json の default（入れる variant に含まれていれば）。
// 無ければ upstream 系（数字始まりの flavor）の最新版、それも無ければ名前順の先頭。
// 本家の新しい月次の variant を足しただけで既定（OTA の端末が必ず取得する variant）が動かないよう、明示して固定する（2026-12-13）
const pinnedDefault = JSON.parse(readFileSync(join(repoRoot, 'script', 'bundled-variants.json'), 'utf-8')).default;
const upstreamFlavors = allVariantNames
	.filter((n) => /^\d{4}\./.test(n))
	.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
const defaultFlavor = (typeof pinnedDefault === 'string' && allVariantNames.includes(pinnedDefault) ? pinnedDefault : null)
	?? upstreamFlavors.at(-1) ?? allVariantNames.slice().sort()[0];

writeFileSync(join(wwwDir, 'ririca-assets.json'), JSON.stringify({
	shellVersion,
	// 更新サーバー。シェルはここに問い合わせる
	updater: { url: UPDATER_URL },
	default: defaultFlavor,
	// 版の規則（match）の後ろに、リポジトリの規則（repository・version。match を持たない行）を足す。
	// 古いシェルは match の無い行を読み飛ばすので、署名付きの規則に混ぜて OTA で配っても害がない。
	// さらに後ろに、利用者に見せるサーバーの名前の行（{ variant, label }。match も repository も持たない）を足す。
	// 規則と一緒に署名されて catalog.signedRules に載るので、フォークを足したときにシェルのコードを直さずに済む
	// （ririca-assets.json はシェルの指紋の対象外なので、表を直してもアプリの更新の番号 n は上がらない。Plan 0024）
	variantRules: [
		...variantRules.rules.map(({ match, variant }) => ({ match, variant })),
		...(variantRules.repositoryRules ?? []).map(({ repository, version, variant, first }) => ({ repository, ...(version != null ? { version } : {}), variant, ...(first === true ? { first } : {}) })),
		...variantLabelRows(variantRules.labels),
	],
	// /check で届く新しい規則の署名を確かめる公開鍵（OTA の公開鍵を WebCrypto が読める SPKI にしたもの）
	...(rulesPublicKey != null ? { rulesPublicKey } : {}),
	variants: sortedVariants,
}, null, '\t'));

// シェルの指紋（script/lib/shell-hash.mjs。OTA の採番でシェルが変わったかを決める。Plan 0024）
const shellHash = computeShellHash(wwwDir).hash;
console.log(`www/ を組み立てました（shell: ${shellVersion}, variants: ${allVariantNames.length}件${Object.keys(reusedAssets).length > 0 ? `〔手元 ${flavorNames.length}・引き継ぎ ${Object.keys(reusedAssets).length}〕` : ''}, default: ${defaultFlavor}, シェルの指紋: ${shellHash.slice(0, 16)}…）`);

// ストアのビルドの同梱のシェルの指紋を記録する（npm run sync:store* の --record-store-shell）。記録はコミットする
if (cli['record-store-shell'] != null) {
	const platforms = cli['record-store-shell'].split(',').map((p) => p.trim()).filter(Boolean);
	if (!storeBundle) {
		console.error('--record-store-shell は --store と一緒に使ってください（ストアのビルドの同梱のシェルを記録するためのものです）');
		process.exit(1);
	}
	if (platforms.length === 0 || platforms.some((p) => p !== 'ios' && p !== 'android')) {
		console.error(`--record-store-shell には ios・android・ios,android のどれかを指定してください: ${cli['record-store-shell']}`);
		process.exit(1);
	}
	if (process.env.RIRICA_SKIP_STORE_SHELL_RECORD === '1') {
		console.log('同梱のシェルの指紋は記録しません（RIRICA_SKIP_STORE_SHELL_RECORD=1）');
	} else {
		const native = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf-8')).version;
		const recordPath = join(repoRoot, 'script', 'store-shell-hashes.json');
		const git = (...args) => {
			try { return execFileSync('git', ['-C', repoRoot, ...args], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
		};
		const commit = git('rev-parse', 'HEAD');
		// submodule misskey のポインタは variant の作業で動くのでシェルの変更として数えない
		const dirty = (git('status', '--porcelain', '--', 'src', 'script/build-shell.mjs', 'CHANGELOG.md') ?? '') !== '';
		const current = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf-8')) : {};
		const next = updateStoreShellRecord(current, { native, platforms, hash: shellHash, commit, dirty });
		writeFileSync(recordPath, `${JSON.stringify(next, null, '\t')}\n`);
		console.log(`同梱のシェルの指紋を記録しました: ${native}（${platforms.join('・')}）→ script/store-shell-hashes.json${dirty ? '（作業ツリーに未コミットのシェルの変更があります）' : ''}。この記録をコミットしてください`);
	}
}
