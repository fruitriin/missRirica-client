// variant のソースマップを Sentry に上げる。
// 使い方: node script/upload-sourcemaps.mjs [--release <名前>] [--sourcemaps-dir <dir>] [--concurrency <n>] [--store] [--optional] [--dry-run] [<flavor>...]
//   --release         リリース名（既定 missririca@<package.json の version>）。ライブアップデートの版では
//                     missririca@<版名>（script/ota-publish.mjs が渡す）
//   --sourcemaps-dir  ソースマップのディレクトリ（既定 sourcemaps/）
//   --concurrency     並列アップロード数（既定 4）
//   --store           ストアのビルドの同梱分（script/bundled-variants.json の variant）を上げる（npm run sourcemaps:store）。
//                     上げる前に、sourcemaps/<flavor>/ の .js が www/vite/<flavor>/ の同じパスのファイルと同じ中身かを確かめ、
//                     違えば上げない（古いマップを今の版の名前で上げないため）
//   --optional        Sentry の認証が無い・上げられないときは警告だけ出して終了コード 0 で終える（ストアのビルドを止めない）
//   --dry-run         Sentry には送らず、実行するコマンドだけを表示する
//   環境変数 RIRICA_SKIP_SOURCEMAP_UPLOAD=1  何もせずに終える（sync:store を手元の確認だけに使うとき）
//   環境変数 RIRICA_SOURCEMAP_UPLOAD_DRY_RUN=1  --dry-run と同じ（ota-publish.mjs のテストが、引数の確かめまでを本物どおりに通すため）
// 前提: `npm run build:shell -- --sourcemaps` 済み（sourcemaps/<flavor>/ は --sourcemaps 指定時に生成される）。
//       認証は `npx sentry auth login` 済みの資格情報か、環境変数 SENTRY_AUTH_TOKEN。
//
// 突き合わせは 2 通り（variant ごとに自動で選ぶ。Plan 0028 項目 4）:
//   - Debug ID（variant のビルドで JS とマップに入れたもの。script/inject-debug-ids.mjs）: sourcemaps/<flavor>/ の .js が
//     すべて `//# debugId=` を持つとき。sentry CLI は入っている ID をそのまま使い、ファイルを書き換えない（--no-rewrite を付けない）。
//     release に依存しないので、variant を作ったときに 1 回上げれば、その variant を引き継いだ後の版でもスタックが読める
//   - リリース名 + URL（Debug ID の無い variant。今までの方式）: release は missririca@<版>、URL は app:///vite/<flavor>/<lang>/<hash>.js
//     （src/shell-sentry/entry.js の rewriteFrame がそろえる形）。配信する .js に ID を書き込むと www の中身が変わるので --no-rewrite で上げる。
//     リリース名が変わったら（package.json の version を上げたら・OTA の版ごとに）上げ直しが要る
// どちらでも --release と --url-prefix は付ける（Debug ID のある variant も、release + URL でも引ける）。

import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { existingDebugId } from './lib/debug-ids.mjs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ORG = 'riins-workspace-cp';
const PROJECT = 'missririca';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const { values: cli, positionals } = parseArgs({
	options: {
		release: { type: 'string' },
		'sourcemaps-dir': { type: 'string' },
		concurrency: { type: 'string' },
		store: { type: 'boolean', default: false },
		optional: { type: 'boolean', default: false },
		'dry-run': { type: 'boolean', default: false },
	},
	allowPositionals: true,
	strict: true,
});
const sourcemapsDir = cli['sourcemaps-dir'] != null ? resolve(cli['sourcemaps-dir']) : join(repoRoot, 'sourcemaps');
const dryRun = cli['dry-run'] || process.env.RIRICA_SOURCEMAP_UPLOAD_DRY_RUN === '1';
const optional = cli.optional;
const version = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf-8')).version;
const release = cli.release ?? `missririca@${version}`;
if (!release.startsWith('missririca@')) {
	console.error('--release には missririca@<版> を渡してください');
	process.exit(1);
}
const concurrency = Math.max(1, Math.min(8, Number(cli.concurrency ?? 4) || 4));

/** 上げられないとき: --optional なら警告だけで 0、そうでなければ 1 で終える */
function giveUp(message) {
	if (optional) {
		console.warn(`警告: ${message}（Sentry にソースマップを上げずに続けます。あとで \`node script/upload-sourcemaps.mjs${cli.store ? ' --store' : ''} --release ${release}\` で上げ直せます）`);
		process.exit(0);
	}
	console.error(message);
	process.exit(1);
}

if (process.env.RIRICA_SKIP_SOURCEMAP_UPLOAD === '1') {
	console.log('RIRICA_SKIP_SOURCEMAP_UPLOAD=1 のため、ソースマップは上げません');
	process.exit(0);
}

if (!existsSync(sourcemapsDir)) {
	giveUp(`${sourcemapsDir} がありません。FRONTEND_SOURCEMAP=hidden 対応の variant をビルドしてから \`npm run build:shell -- --sourcemaps\`（ストアのビルドは build:shell:store）を実行してください`);
}
const available = readdirSync(sourcemapsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const storeVariants = cli.store
	? JSON.parse(readFileSync(join(repoRoot, 'script', 'bundled-variants.json'), 'utf-8')).variants
	: null;
const flavors = positionals.length > 0 ? positionals : (storeVariants ?? available);

// --store: sourcemaps/<flavor>/ の .js が、アプリに入る www/vite/<flavor>/ と同じ中身かを確かめる
if (cli.store) {
	const wwwVite = join(repoRoot, 'www', 'vite');
	for (const flavor of flavors) {
		const smRoot = join(sourcemapsDir, flavor);
		if (!existsSync(smRoot)) giveUp(`${smRoot} がありません（build:shell:store が --sourcemaps 付きで動いていないか、この variant がマップ付きでビルドされていません）`);
		let checked = 0;
		const walk = (dir) => {
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				const full = join(dir, entry.name);
				if (entry.isDirectory()) { walk(full); continue; }
				if (!entry.name.endsWith('.js')) continue;
				const shipped = join(wwwVite, flavor, relative(smRoot, full));
				if (!existsSync(shipped) || !readFileSync(shipped).equals(readFileSync(full))) {
					giveUp(`[${flavor}] ${relative(smRoot, full)} が www/vite/${flavor}/ の中身と一致しません。www とマップを同じ build:shell:store で作り直してください`);
				}
				checked++;
			}
		};
		walk(smRoot);
		if (checked === 0) giveUp(`[${flavor}] ${smRoot} に .js がありません`);
		console.log(`[${flavor}] www/vite/${flavor}/ と一致: ${checked} 本`);
	}
}

const localSentryBin = join(repoRoot, 'node_modules', '.bin', process.platform === 'win32' ? 'sentry.cmd' : 'sentry');
const useLocalBin = existsSync(localSentryBin);

function runCommand(bin, cmdArgs) {
	return new Promise((resolveCode) => {
		const child = spawn(bin, cmdArgs, {
			cwd: repoRoot,
			stdio: 'inherit',
			env: { ...process.env, SENTRY_CLI_NO_TELEMETRY: '1', SENTRY_ORG: ORG, SENTRY_PROJECT: PROJECT },
		});
		child.on('error', () => resolveCode(1));
		child.on('close', (code) => resolveCode(code ?? 1));
	});
}

function runSentry(cmdArgs) {
	return useLocalBin ? runCommand(localSentryBin, cmdArgs) : runCommand('npx', ['sentry', ...cmdArgs]);
}

// --optional: 認証が無い環境（CI・別の端末）では、上げに行って失敗する前に警告して終える
if (optional && !dryRun && !process.env.SENTRY_AUTH_TOKEN) {
	const authCode = await new Promise((resolveCode) => {
		const child = spawn(useLocalBin ? localSentryBin : 'npx', useLocalBin ? ['auth', 'status'] : ['sentry', 'auth', 'status'], {
			cwd: repoRoot,
			stdio: 'ignore',
			env: { ...process.env, SENTRY_CLI_NO_TELEMETRY: '1' },
		});
		child.on('error', () => resolveCode(1));
		child.on('close', (code) => resolveCode(code ?? 1));
	});
	if (authCode !== 0) giveUp('Sentry の認証がありません（`npx sentry auth login` か環境変数 SENTRY_AUTH_TOKEN）');
}

/** sourcemaps/<flavor>/ の .js がすべて Debug ID を持つか（1 本でも無ければ今までの release + URL の方式で上げる） */
function hasDebugIds(dir) {
	let js = 0;
	let withId = 0;
	const walk = (d) => {
		for (const entry of readdirSync(d, { withFileTypes: true })) {
			const full = join(d, entry.name);
			if (entry.isDirectory()) { walk(full); continue; }
			if (!entry.name.endsWith('.js')) continue;
			js++;
			if (existingDebugId(readFileSync(full, 'utf-8')) != null) withId++;
		}
	};
	walk(dir);
	return js > 0 && js === withId;
}

let failed = 0;
let next = 0;
async function worker() {
	while (next < flavors.length) {
		const flavor = flavors[next++];
		if (!available.includes(flavor)) {
			console.error(`[${flavor}] ${sourcemapsDir}/${flavor} がありません（この variant はマップ付きでビルドされていません）`);
			failed++;
			continue;
		}
		const debugIds = hasDebugIds(join(sourcemapsDir, flavor));
		console.log(`==== [${flavor}] release=${release} url-prefix=app:///vite/${flavor}/ 突き合わせ=${debugIds ? 'Debug ID' : 'release + URL'}`);
		const subArgs = [
			'sourcemap', 'upload', join(sourcemapsDir, flavor),
			'--release', release,
			'--url-prefix', `app:///vite/${flavor}/`,
			// Debug ID の無い variant は書き換えずに上げる（CLI が ID を入れると、上げるファイルが配ったファイルと食い違う）
			...(debugIds ? [] : ['--no-rewrite']),
		];
		if (dryRun) {
			console.log(`（--dry-run: 送らない）${useLocalBin ? localSentryBin : 'npx sentry'} ${subArgs.join(' ')}`);
			continue;
		}
		const code = await runSentry(subArgs);
		if (code !== 0) {
			console.error(`[${flavor}] アップロードに失敗しました（終了コード ${code}）`);
			failed++;
		}
	}
}

await Promise.all(Array.from({ length: Math.min(concurrency, flavors.length) }, () => worker()));
if (failed > 0) giveUp(`${failed} 件の variant のソースマップを上げられませんでした（release=${release}）`);
process.exit(0);
