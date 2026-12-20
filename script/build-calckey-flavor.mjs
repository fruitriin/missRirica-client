#!/usr/bin/env node
// Calckey 系（Cluckey〔もこきー、emtkmkk/mkkey〕）の frontend variant を作る（Plan 0018）。
//
// 本家 Misskey の variant（ririca-統合.sh → build-checked-out-flavor.fish）とは土台がまるで違うので、別の道具にする:
//   - 画面は packages/client（Vue 3.2・vite 4）。出力は built/_client_dist_・/assets/ で、翻訳はサーバーの /assets/locales/ から取る
//   - fork（misskey4ririca）の ririca/* は packages/frontend 向けで当たらない。Calckey 用の改造は別のブランチ
//     （script/flavors.json の ririca。例: ririca-cluckey/standalone）に持ち、それを base の上に cherry-pick する
//   - 改造のうち RIRICA_STANDALONE_BUILD=1 のビルドが、出力を本家と同じ built/_frontend_vite_・/vite/ にそろえる
//
// 手順:
//   1. （--integrate のとき）ririca-main-<flavor> を base から作り直し、ririca ブランチの改造を cherry-pick する
//   2. pnpm 8（lockfile v6。packageManager は pnpm@8.x）で、ルートと packages/client とその依存だけを入れる。
//      --frozen-lockfile と --ignore-scripts で入れる（依存のインストールスクリプトは動かさない。fork の依存を確かめずに動かさないため）
//   3. calckey-js（tsc）と packages/client（vite）をビルドする
//   4. 起動の手前の素材を置く: loader/boot.js（バックエンドの boot.js の /assets/${CLIENT_ENTRY} を /vite/ に）、
//      loader/style.css、<言語>/locale.json（同梱する言語だけ。gulp の copy:client:locales と同じ中身）
//   5. frontends/<flavor>/ に退避する（RIRICA_FRONTENDS_DIR があればそちら）。.br は入れない
//
// 版: Cluckey はビルドのときに「最後のコミットの日付（月日はゼロ埋めなし）+ コミットの先頭 6 文字」を名乗る（vite.config.ts）。
// 画面の版（_VERSION_）は元にしたもこきーのコミットのものにそろえ（例 2026.12.19+350c8c）、variant の版は
// 2026.12.19-ririca.0+350c8c とする（シェルの variantBaseVersion が -ririca.N を外し、normalizeServerVersion が +<16 進> を外して比べる）
//
// 使い方: node script/build-calckey-flavor.mjs <flavor> [--dir <misskey の作業ツリー>] [--integrate]
//   --dir の既定は misskey/。ビルドは指定した作業ツリーの今のチェックアウト（ririca-main-<flavor>）で行う

import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BUNDLED_LANGS } from './lib/frontend-langs.mjs';
import { isMacJunkName } from './lib/shell-bundle-rules.mjs';
import { calckeyVersions, rewriteCalckeyBoot } from './lib/calckey-flavor.mjs';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const { values: cli, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		dir: { type: 'string' },
		integrate: { type: 'boolean', default: false },
	},
});
const flavor = positionals[0];
if (flavor == null) {
	console.error('使い方: node script/build-calckey-flavor.mjs <flavor> [--dir <misskey の作業ツリー>] [--integrate]');
	process.exit(1);
}
const entry = JSON.parse(readFileSync(join(repoRoot, 'script', 'flavors.json'), 'utf-8')).flavors.find((f) => f.flavor === flavor);
if (entry == null || entry.kind !== 'calckey') {
	console.error(`[${flavor}] script/flavors.json に kind: "calckey" の項目がありません`);
	process.exit(1);
}
const dir = resolve(cli.dir ?? join(repoRoot, 'misskey'));
// pnpm は lockfile v6 を読める 8 系に固定する（今の pnpm は v6 を frozen で入れられない）
const PNPM = ['-y', 'pnpm@8.15.9'];

const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf-8' }).trim();
function run(cmd, args, env = {}) {
	console.log(`$ ${cmd} ${args.join(' ')}`);
	const r = spawnSync(cmd, args, { cwd: dir, stdio: 'inherit', env: { ...process.env, CI: 'true', ...env } });
	if (r.status !== 0) {
		console.error(`[${flavor}] 失敗しました（終了コード ${r.status}）: ${cmd} ${args.join(' ')}`);
		process.exit(1);
	}
}

// ---- 1. 統合 ----
if (cli.integrate) {
	if (git('status', '--porcelain', '--untracked-files=no') !== '') {
		console.error(`[${flavor}] ${dir} に未コミットの変更があります`);
		process.exit(1);
	}
	const branch = `ririca-main-${flavor}`;
	const ririca = entry.ririca;
	const oldBase = git('merge-base', ririca, entry.base);
	const picks = git('rev-list', '--reverse', `${oldBase}..${ririca}`).split('\n').filter(Boolean);
	console.log(`[${flavor}] ${branch} を ${entry.base} から作り直し、${ririca} の ${picks.length} コミットを積みます`);
	git('switch', '-C', branch, entry.base);
	for (const sha of picks) {
		const r = spawnSync('git', ['-C', dir, 'cherry-pick', sha], { stdio: 'inherit' });
		if (r.status !== 0) {
			console.error(`[${flavor}] ${sha} の cherry-pick で衝突しました。解いて git cherry-pick --continue し、${ririca} にも同じ解き方を反映してから、--integrate なしで実行し直してください`);
			process.exit(3);
		}
	}
}

// ---- 版 ----
const head = git('rev-parse', 'HEAD');
const baseSha = git('merge-base', 'HEAD', entry.base);
if (baseSha === head) {
	console.error(`[${flavor}] HEAD が ${entry.base} と同じです（MissRirica の改造が積まれていない）。--integrate で作り直してください`);
	process.exit(1);
}
const baseDate = git('log', '-1', '--format=%cd', '--date=format:%Y.%m.%d', baseSha);
const { frontendVersion, variantVersion } = calckeyVersions(baseDate, baseSha);
console.log(`[${flavor}] 元のコミット ${baseSha.slice(0, 10)} → 画面の版 ${frontendVersion}・variant の版 ${variantVersion}`);

// ---- 2・3. 依存とビルド ----
run('npx', [...PNPM, 'install', '--frozen-lockfile', '--ignore-scripts', '--filter', '.', '--filter', 'client...']);
rmSync(join(dir, 'built', '_frontend_vite_'), { recursive: true, force: true });
run('npx', [...PNPM, '--filter', 'calckey-js', 'build']);
run('npx', [...PNPM, '--filter', 'client', 'build'], {
	NODE_ENV: 'production',
	RIRICA_STANDALONE_BUILD: '1',
	FRONTEND_VERSION: frontendVersion,
	COMMIT_HASH: baseSha,
});

const viteOut = join(dir, 'built', '_frontend_vite_');
if (!existsSync(join(viteOut, 'manifest.json'))) {
	console.error(`[${flavor}] built/_frontend_vite_/manifest.json がありません（MissRirica 用のビルド出力の改造が当たっていない可能性）`);
	process.exit(1);
}

// ---- 4. 起動の手前の素材 ----
const webSrc = join(dir, 'packages', 'backend', 'src', 'server', 'web');
mkdirSync(join(viteOut, 'loader'), { recursive: true });
writeFileSync(join(viteOut, 'loader', 'boot.js'), rewriteCalckeyBoot(readFileSync(join(webSrc, 'boot.js'), 'utf-8')));
cpSync(join(webSrc, 'style.css'), join(viteOut, 'loader', 'style.css'));

const locales = createRequire(join(dir, 'package.json'))('./locales/index.js');
let langCount = 0;
for (const lang of BUNDLED_LANGS) {
	if (locales[lang] == null) continue;
	mkdirSync(join(viteOut, lang), { recursive: true });
	writeFileSync(join(viteOut, lang, 'locale.json'), JSON.stringify({ ...locales[lang], _version_: frontendVersion }));
	langCount++;
}
if (langCount === 0) {
	console.error(`[${flavor}] 同梱する言語（${BUNDLED_LANGS.join('・')}）の翻訳がありません`);
	process.exit(1);
}

// ---- 5. 退避 ----
const outRoot = join(process.env.RIRICA_FRONTENDS_DIR || join(repoRoot, 'frontends'), flavor);
rmSync(outRoot, { recursive: true, force: true });
mkdirSync(outRoot, { recursive: true });
cpSync(viteOut, join(outRoot, '_frontend_vite_'), {
	recursive: true,
	filter: (src) => !src.endsWith('.br') && !src.endsWith('.map') && !isMacJunkName(basename(src)),
});
writeFileSync(join(outRoot, 'meta.json'), JSON.stringify({ version: variantVersion }));
const files = readdirSync(join(outRoot, '_frontend_vite_')).length;
console.log(`[${flavor}] 退避しました: ${outRoot}（${files} 件、言語 ${langCount} 件、版 ${variantVersion}）`);
