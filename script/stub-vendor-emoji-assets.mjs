#!/usr/bin/env node
// fork が git 管理外の vendor/<名前>.tgz を @misskey-dev/emoji-assets として要求するときに、ビルド用の代わりを置く
// （2026-12-07、mewl〔gitea.hs-sh.net/misskey/misskey。旧 m-hayabusa/misskey〕。vendor/misskey-dev-emoji-assets-<版>.tgz は m-hayabusa/misskey-emojis を
// pack したもので、リポジトリに入っていない）。
//
// frontend のビルドが読むのは fluent-emoji / twemoji の画像の一部だけなので、本家の素材
// （frontends/emoji-assets/。build-shell のキャッシュ）を同じ形の tgz にして置き、pnpm-lock.yaml の integrity を
// その tgz に合わせる（ロックの他の部分は変えないので frozen のまま入る）。blobmoji・noto-emoji は入れない
// （アプリでは画像を接続先のサーバーから読む）。pnpm-lock.yaml の書き換えはコミットしない（次の git reset --hard で戻る）。
//
// 使い方: node script/stub-vendor-emoji-assets.mjs <misskey のディレクトリ>   （pnpm-compat-fixups.sh が install の前に呼ぶ）
// 置いた tgz はビルドのあとで消す（`git clean -fdXq vendor`。消さないと他のブランチで misskey/ が汚れて見える）

import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMacJunkName } from './lib/shell-bundle-rules.mjs';

const misskeyDir = process.argv[2];
if (misskeyDir == null) {
	console.error('使い方: node script/stub-vendor-emoji-assets.mjs <misskey のディレクトリ>');
	process.exit(1);
}
const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const emojiSrc = join(repoRoot, 'frontends', 'emoji-assets');

// packages/*/package.json の "@misskey-dev/emoji-assets": "file:../../vendor/<名前>.tgz" を集める
const wanted = new Set();
for (const pkg of readdirSync(join(misskeyDir, 'packages'))) {
	const p = join(misskeyDir, 'packages', pkg, 'package.json');
	if (!existsSync(p)) continue;
	const json = JSON.parse(readFileSync(p, 'utf-8'));
	const spec = { ...json.dependencies, ...json.devDependencies }['@misskey-dev/emoji-assets'];
	const m = typeof spec === 'string' ? spec.match(/^file:\.\.\/\.\.\/(vendor\/[^/]+\.tgz)$/) : null;
	if (m) wanted.add(m[1]);
}

for (const rel of wanted) {
	const tgz = join(misskeyDir, rel);
	if (existsSync(tgz)) continue;
	if (!existsSync(join(emojiSrc, 'fluent-emoji')) || !existsSync(join(emojiSrc, 'twemoji'))) {
		console.error(`stub-vendor-emoji-assets: ${emojiSrc} に fluent-emoji / twemoji がありません（npm run build:shell を一度実行すると作られます）`);
		process.exit(1);
	}
	const lockPath = join(misskeyDir, 'pnpm-lock.yaml');
	const escaped = rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const resolutionRe = new RegExp(`resolution: \\{integrity: sha512-[^,\\n]+, tarball: file:${escaped}\\}`, 'g');
	// tgz を書く前に pnpm-lock.yaml 側の対象行を検証し、失敗時に未整合な tgz を作業ツリーへ残さない
	if (existsSync(lockPath)) {
		const preLock = readFileSync(lockPath, 'utf-8');
		if (!resolutionRe.test(preLock)) {
			console.error(`stub-vendor-emoji-assets: pnpm-lock.yaml 内で ${rel} の resolution が見つかりませんでした`);
			process.exit(1);
		}
		resolutionRe.lastIndex = 0;
	}
	const version = rel.match(/emoji-assets-(.+)\.tgz$/)?.[1] ?? '0.0.0';
	const work = mkdtempSync(join(tmpdir(), 'ririca-emoji-assets-'));
	try {
		const pkgDir = join(work, 'package');
		mkdirSync(join(pkgDir, 'built'), { recursive: true });
		writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({
			name: '@misskey-dev/emoji-assets',
			version,
			description: 'MissRirica: frontend のビルド用の代わり（fluent-emoji・twemoji は本家の @misskey-dev/emoji-assets のもの）',
			exports: {
				'./fluent-emoji/*.png': './built/fluent-emoji/*.png',
				'./twemoji/*.svg': './built/twemoji/*.svg',
				'./noto-emoji/*.svg': './built/noto-emoji/*.svg',
				'./blobmoji/*.svg': './built/blobmoji/*.svg',
			},
			type: 'module',
			license: 'MIT AND CC-BY-4.0',
		}, null, '\t'));
		const cpFilter = (src) => !isMacJunkName(basename(src));
		cpSync(join(emojiSrc, 'fluent-emoji'), join(pkgDir, 'built', 'fluent-emoji'), { recursive: true, filter: cpFilter });
		cpSync(join(emojiSrc, 'twemoji'), join(pkgDir, 'built', 'twemoji'), { recursive: true, filter: cpFilter });
		mkdirSync(dirname(tgz), { recursive: true });
		// macOS BSD tar が AppleDouble（._*）を詰め込まないよう COPYFILE_DISABLE=1 を必須にする
		execFileSync('tar', ['-czf', tgz, '-C', work, 'package'], {
			env: { ...process.env, COPYFILE_DISABLE: '1' },
		});
	} catch (error) {
		rmSync(tgz, { force: true });
		throw error;
	} finally {
		rmSync(work, { recursive: true, force: true });
	}

	// pnpm-lock.yaml の integrity をこの tgz に合わせる
	const integrity = `sha512-${createHash('sha512').update(readFileSync(tgz)).digest('base64')}`;
	if (existsSync(lockPath)) {
		const lock = readFileSync(lockPath, 'utf-8');
		const replaced = lock.replace(resolutionRe, `resolution: {integrity: ${integrity}, tarball: file:${rel}}`);
		if (replaced === lock && !lock.includes(integrity)) {
			rmSync(tgz, { force: true });
			console.error(`stub-vendor-emoji-assets: pnpm-lock.yaml 内で ${rel} の resolution を更新できませんでした`);
			process.exit(1);
		}
		writeFileSync(lockPath, replaced);
	}
	console.log(`stub-vendor-emoji-assets: ${rel} を本家の素材で作り、pnpm-lock.yaml の integrity を合わせた`);
}
