// variant のソースマップを Sentry に上げる（Plan 0013 項目 4）。
// 使い方: node script/upload-sourcemaps.mjs [--release <名前>] [--dry-run] [<flavor>...]（省略時は sourcemaps/ にある全 flavor）
//   --release  リリース名（既定 missririca@<package.json の version>）。ライブアップデートの版では
//              missririca@<版名>（script/ota-publish.mjs が渡す。Plan 0017）
//   --dry-run  Sentry には送らず、実行するコマンドだけを表示する
// 前提: `npm run build:shell` 済み（sourcemaps/<flavor>/ は build-shell が www と同時に作る）。
//       認証は `npx sentry auth login` 済みの資格情報か、環境変数 SENTRY_AUTH_TOKEN。
//
// 突き合わせはリリース名 + URL で行う:
//   - release: missririca@<package.json の version>（launcher.js の startErrorReporting と同じ）
//   - URL: app:///vite/<flavor>/<lang>/<hash>.js（src/shell-sentry/entry.js の rewriteFrame がそろえる形）
// 配信する .js にデバッグ ID を埋め込むと www の中身が変わるので、--no-rewrite で上げる。
// リリース名が変わったら（package.json の version を上げたら）上げ直しが要る。

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ORG = 'riins-workspace-cp';
const PROJECT = 'missririca';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const sourcemapsDir = join(repoRoot, 'sourcemaps');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const releaseIndex = args.indexOf('--release');
const version = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf-8')).version;
const release = releaseIndex >= 0 ? args[releaseIndex + 1] : `missririca@${version}`;
if (typeof release !== 'string' || !release.startsWith('missririca@')) {
	console.error('--release には missririca@<版> を渡してください');
	process.exit(1);
}
const positional = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--release');

if (!existsSync(sourcemapsDir)) {
	console.error('sourcemaps/ がありません。FRONTEND_SOURCEMAP=hidden 対応の variant をビルドしてから `npm run build:shell` を実行してください');
	process.exit(1);
}
const available = readdirSync(sourcemapsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const flavors = positional.length > 0 ? positional : available;

let failed = 0;
for (const flavor of flavors) {
	if (!available.includes(flavor)) {
		console.error(`[${flavor}] sourcemaps/${flavor} がありません（この variant はマップ付きでビルドされていません）`);
		failed++;
		continue;
	}
	console.log(`==== [${flavor}] release=${release} url-prefix=app:///vite/${flavor}/`);
	const command = [
		'sentry', 'sourcemap', 'upload', join(sourcemapsDir, flavor),
		'--release', release,
		'--url-prefix', `app:///vite/${flavor}/`,
		'--no-rewrite',
	];
	if (dryRun) {
		console.log(`（--dry-run: 送らない）npx ${command.join(' ')}`);
		continue;
	}
	const result = spawnSync('npx', command, {
		cwd: repoRoot,
		stdio: 'inherit',
		env: { ...process.env, SENTRY_CLI_NO_TELEMETRY: '1', SENTRY_ORG: ORG, SENTRY_PROJECT: PROJECT },
	});
	if (result.status !== 0) {
		console.error(`[${flavor}] アップロードに失敗しました（終了コード ${result.status}）`);
		failed++;
	}
}
process.exit(failed > 0 ? 1 : 0);
