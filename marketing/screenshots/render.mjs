// ストア用スクリーンショットを描く（Plan 0016）。
// captions.json の各 shot を、template.html に素撮り画像（store/screenshots/）を載せて、
// sizes の各サイズの PNG にする。出力は marketing/screenshots/out/<version>/<size>/<id>.png
//
//   node marketing/screenshots/render.mjs               # 全部
//   node marketing/screenshots/render.mjs --only 01     # 1 枚だけ（全サイズ）
//   node marketing/screenshots/render.mjs --size ipad-13
/* global process, console, window, document -- Node で動き、page.evaluate の中はブラウザで動く */
import { chromium } from 'playwright-core';
import { mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const config = JSON.parse(await readFile(join(here, 'captions.json'), 'utf8'));

const args = process.argv.slice(2);
const pick = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
const only = pick('--only');
const onlySize = pick('--size');

// テンプレートから読む素材（Twemoji とキャラクター）を 1 か所に見せる
const assetsDir = join(here, '.assets');
await mkdir(assetsDir, { recursive: true });
const { symlink, rm } = await import('node:fs/promises');
for (const [name, target] of [
	['twemoji', join(repo, 'frontends/emoji-assets/twemoji')],
	['ririca-hero.png', join(repo, 'src/shell/ririca-hero.png')],
	['ririca-icon.png', join(repo, 'src/shell/ririca-icon.png')],
]) {
	if (!existsSync(target)) throw new Error(`素材がありません: ${target}（twemoji は build:shell で frontends/emoji-assets に入る）`);
	await rm(join(assetsDir, name), { force: true, recursive: false }).catch(() => {});
	await symlink(target, join(assetsDir, name));
}

// 素撮りの画面サイズ（場面の HTML をこのサイズで撮る）
const RAW_SIZES = { 'iphone-6.9': { width: 1320, height: 2868 }, 'ipad-13': { width: 2064, height: 2752 } };

const kindOf = (size) => (size.startsWith('ipad') ? 'tablet' : size.startsWith('play') ? 'play' : 'phone');

// インストール済みの Google Chrome を使う（Playwright のブラウザのダウンロードは不要）
const browser = await chromium.launch({ channel: 'chrome' });
try {
	// Google Play のフィーチャー グラフィック（1024×500）
	if (!only && !onlySize) {
		const fg = await browser.newPage({ viewport: { width: 1024, height: 500 }, deviceScaleFactor: 1 });
		await fg.goto(pathToFileURL(join(here, 'feature-graphic.html')).href);
		await fg.waitForLoadState('networkidle');
		await mkdir(join(here, 'out', config.version, 'play'), { recursive: true });
		await fg.screenshot({ path: join(here, 'out', config.version, 'play', 'feature-graphic.png') });
		await fg.close();
		console.log('play/feature-graphic.png');
	}
	for (const [sizeName, size] of Object.entries(config.sizes)) {
		if (onlySize && sizeName !== onlySize) continue;
		const outDir = join(here, 'out', config.version, sizeName);
		await mkdir(outDir, { recursive: true });
		const page = await browser.newPage({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 1 });
		for (const shot of config.shots) {
			if (only && shot.id !== only) continue;
			const files = [].concat(shot.raw[size.raw] ?? []);
			const raws = [];
			for (const f of files) {
				// "scene:<名前>" は scenes/<名前>.html を端末の画面サイズで撮ったもの（実機でしか撮れない画面の再現）
				if (f.startsWith('scene:')) {
					const name = f.slice('scene:'.length);
					const rawSize = RAW_SIZES[size.raw];
					const scenePage = await browser.newPage({ viewport: rawSize, deviceScaleFactor: 1 });
					await scenePage.goto(`${pathToFileURL(join(here, 'scenes', `${name}.html`)).href}?w=${rawSize.width}&h=${rawSize.height}`);
					await scenePage.waitForLoadState('networkidle');
					const out = join(here, 'scenes/out', size.raw, `${name}.png`);
					await mkdir(dirname(out), { recursive: true });
					await scenePage.screenshot({ path: out });
					await scenePage.close();
					raws.push(pathToFileURL(out).href);
					continue;
				}
				const p = join(repo, 'store/screenshots', size.raw, f);
				if (!existsSync(p)) throw new Error(`素撮りがありません: ${p}`);
				raws.push(pathToFileURL(p).href);
			}
			await page.goto(pathToFileURL(join(here, 'template.html')).href);
			await page.evaluate((a) => { window.ASSETS = a; }, pathToFileURL(assetsDir).href);
			await page.evaluate((d) => window.renderShot(d), { width: size.width, height: size.height, kind: kindOf(sizeName), shot, raws });
			await page.evaluate(() => document.fonts.ready);
			const out = join(outDir, `${shot.id}.png`);
			await page.screenshot({ path: out });
			console.log(`${sizeName}/${shot.id}.png`);
		}
		await page.close();
	}
} finally {
	await browser.close();
}
