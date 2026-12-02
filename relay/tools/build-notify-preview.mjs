// 通知文面プレビュー（1枚の HTML）を組み立てる。
// relay/src の buildNotification を esbuild で IIFE（グローバル RelayPreview）に束ね、
// tools/notify-preview/template.html の /*__RELAY_BUNDLE__*/ に差し込む。
// 使い方: cd relay && npm run preview:notify → tools/notify-preview/dist/notify-preview.html
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, 'notify-preview');

const result = await build({
	entryPoints: [join(dir, 'entry.ts')],
	bundle: true,
	format: 'iife',
	globalName: 'RelayPreview',
	platform: 'browser',
	target: 'es2022',
	write: false,
	legalComments: 'none',
});
const bundle = result.outputFiles[0].text;

const template = readFileSync(join(dir, 'template.html'), 'utf-8');
if (!template.includes('/*__RELAY_BUNDLE__*/')) {
	console.error('template.html に /*__RELAY_BUNDLE__*/ がありません');
	process.exit(1);
}
const html = template.replace('/*__RELAY_BUNDLE__*/', () => bundle);

mkdirSync(join(dir, 'dist'), { recursive: true });
const out = join(dir, 'dist', 'notify-preview.html');
writeFileSync(out, html);
console.log(`wrote ${out} (${(html.length / 1024).toFixed(1)} KiB)`);
