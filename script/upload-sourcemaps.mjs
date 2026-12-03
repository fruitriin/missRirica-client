// variant のソースマップを Sentry に上げる（Plan 0013 項目 4）。
// 使い方: node script/upload-sourcemaps.mjs [<flavor>...]（省略時は sourcemaps/ にある全 flavor）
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
const version = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf-8')).version;
const release = `missririca@${version}`;

if (!existsSync(sourcemapsDir)) {
	console.error('sourcemaps/ がありません。FRONTEND_SOURCEMAP=hidden 対応の variant をビルドしてから `npm run build:shell` を実行してください');
	process.exit(1);
}
const available = readdirSync(sourcemapsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const flavors = process.argv.length > 2 ? process.argv.slice(2) : available;

let failed = 0;
for (const flavor of flavors) {
	if (!available.includes(flavor)) {
		console.error(`[${flavor}] sourcemaps/${flavor} がありません（この variant はマップ付きでビルドされていません）`);
		failed++;
		continue;
	}
	console.log(`==== [${flavor}] release=${release} url-prefix=app:///vite/${flavor}/`);
	const result = spawnSync('npx', [
		'sentry', 'sourcemap', 'upload', join(sourcemapsDir, flavor),
		'--release', release,
		'--url-prefix', `app:///vite/${flavor}/`,
		'--no-rewrite',
	], {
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
