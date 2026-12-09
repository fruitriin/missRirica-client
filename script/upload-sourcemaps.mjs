// variant のソースマップを Sentry に上げる（Plan 0013 項目 4）。
// 使い方: node script/upload-sourcemaps.mjs [--release <名前>] [--sourcemaps-dir <dir>] [--concurrency <n>] [--dry-run] [<flavor>...]
//   --release         リリース名（既定 missririca@<package.json の version>）。ライブアップデートの版では
//                     missririca@<版名>（script/ota-publish.mjs が渡す。Plan 0017）
//   --sourcemaps-dir  ソースマップのディレクトリ（既定 sourcemaps/）
//   --concurrency     並列アップロード数（既定 4）
//   --dry-run         Sentry には送らず、実行するコマンドだけを表示する
// 前提: `npm run build:shell -- --sourcemaps` 済み（sourcemaps/<flavor>/ は --sourcemaps 指定時に生成される）。
//       認証は `npx sentry auth login` 済みの資格情報か、環境変数 SENTRY_AUTH_TOKEN。
//
// 突き合わせはリリース名 + URL で行う:
//   - release: missririca@<package.json の version>（launcher.js の startErrorReporting と同じ）
//   - URL: app:///vite/<flavor>/<lang>/<hash>.js（src/shell-sentry/entry.js の rewriteFrame がそろえる形）
// 配信する .js にデバッグ ID を埋め込むと www の中身が変わるので、--no-rewrite で上げる。
// リリース名が変わったら（package.json の version を上げたら）上げ直しが要る。

import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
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
		'dry-run': { type: 'boolean', default: false },
	},
	allowPositionals: true,
	strict: true,
});
const sourcemapsDir = cli['sourcemaps-dir'] != null ? resolve(cli['sourcemaps-dir']) : join(repoRoot, 'sourcemaps');
const dryRun = cli['dry-run'];
const version = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf-8')).version;
const release = cli.release ?? `missririca@${version}`;
if (!release.startsWith('missririca@')) {
	console.error('--release には missririca@<版> を渡してください');
	process.exit(1);
}
const concurrency = Math.max(1, Math.min(8, Number(cli.concurrency ?? 4) || 4));

if (!existsSync(sourcemapsDir)) {
	console.error(`${sourcemapsDir} がありません。FRONTEND_SOURCEMAP=hidden 対応の variant をビルドしてから \`npm run build:shell -- --sourcemaps\` を実行してください`);
	process.exit(1);
}
const available = readdirSync(sourcemapsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const flavors = positionals.length > 0 ? positionals : available;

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
		console.log(`==== [${flavor}] release=${release} url-prefix=app:///vite/${flavor}/`);
		const subArgs = [
			'sourcemap', 'upload', join(sourcemapsDir, flavor),
			'--release', release,
			'--url-prefix', `app:///vite/${flavor}/`,
			'--no-rewrite',
		];
		if (dryRun) {
			console.log(`（--dry-run: 送らない）${useLocalBin ? localSentryBin : 'npx sentry'} ${subArgs.join(' ')}`);
			continue;
		}
		const code = useLocalBin
			? await runCommand(localSentryBin, subArgs)
			: await runCommand('npx', ['sentry', ...subArgs]);
		if (code !== 0) {
			console.error(`[${flavor}] アップロードに失敗しました（終了コード ${code}）`);
			failed++;
		}
	}
}

await Promise.all(Array.from({ length: Math.min(concurrency, flavors.length) }, () => worker()));
process.exit(failed > 0 ? 1 : 0);
