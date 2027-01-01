// variant のソースマップの取り出し（script/collect-frontend-sourcemaps.mjs）と、中身の無いマップの見分け（script/lib/sourcemap-shift.mjs）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasSourceMappings } from '../../script/lib/sourcemap-shift.mjs';

const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const script = join(repoRoot, 'script', 'collect-frontend-sourcemaps.mjs');

// vite 7 系（rollup）で renderChunk のプラグインが map を返さなかったときのマップ（SOURCEMAP_BROKEN）
const emptyMap = { version: 3, file: 'a.js', sources: [], sourcesContent: [], names: [], mappings: '' };
const goodMap = { version: 3, file: 'w.js', sources: ['../src/w.ts'], sourcesContent: ['x'], names: [], mappings: 'AAAA' };

test('hasSourceMappings: sources も元の位置も持つマップだけを中身ありとみなす', () => {
	assert.equal(hasSourceMappings(goodMap), true);
	assert.equal(hasSourceMappings(emptyMap), false);
	// 生成側の列だけのセグメント（長さ 1）しか無いマップも元のソースへは辿れない
	assert.equal(hasSourceMappings({ ...goodMap, mappings: 'A;C' }), false);
	assert.equal(hasSourceMappings({ ...goodMap, sources: [] }), false);
	assert.equal(hasSourceMappings({ ...goodMap, mappings: 'A!AA' }), false);
	assert.equal(hasSourceMappings({ version: 3, sections: [] }), false);
});

/**
 * fork の frontend-builder の代わり（locale inliner は何も書き換えない）を置いた misskey/ を作る。
 * chunks: { [fileName]: map }。scripts/ と ja-JP/ に同じ中身の JS を置く
 */
function fakeMisskey(tmp, chunks, workers = {}) {
	const misskeyDir = join(tmp, 'misskey');
	const viteDir = join(misskeyDir, 'built', '_frontend_vite_');
	const builderDir = join(misskeyDir, 'packages', 'frontend-builder');
	mkdirSync(join(viteDir, 'scripts'), { recursive: true });
	mkdirSync(join(viteDir, 'ja-JP'), { recursive: true });
	mkdirSync(join(builderDir, 'locale-inliner'), { recursive: true });
	mkdirSync(join(builderDir, 'node_modules', 'magic-string'), { recursive: true });
	mkdirSync(join(misskeyDir, 'packages', 'i18n', 'built'), { recursive: true });
	for (const [fileName, map] of Object.entries(chunks)) {
		writeFileSync(join(viteDir, 'scripts', fileName), `${fileName}();`);
		writeFileSync(join(viteDir, 'ja-JP', fileName), `${fileName}();`);
		writeFileSync(join(viteDir, 'scripts', `${fileName}.map`), JSON.stringify(map));
	}
	for (const [name, map] of Object.entries(workers)) writeFileSync(join(viteDir, name), JSON.stringify(map));
	writeFileSync(join(builderDir, 'package.json'), '{"name":"frontend-builder","type":"module"}');
	const chunkList = JSON.stringify(Object.keys(chunks).map((fileName) => ({ fileName, sourceCode: `${fileName}();`, modifications: [] })));
	writeFileSync(join(builderDir, 'locale-inliner.ts'), `export class LocaleInliner {
	static async create() { return new LocaleInliner(); }
	async loadFiles() {}
	collectsModifications() {}
	chunks = ${chunkList};
}
`);
	writeFileSync(join(builderDir, 'locale-inliner', 'apply-with-locale.ts'), 'export function applyWithLocale() {}\n');
	writeFileSync(join(builderDir, 'logger.ts'), 'export const blankLogger = {};\n');
	// 編集の無い MagicString（runsFromMagicString が読む chunk の連結リストだけを持つ）
	writeFileSync(join(builderDir, 'node_modules', 'magic-string', 'package.json'), '{"name":"magic-string","type":"module","main":"index.js"}');
	writeFileSync(join(builderDir, 'node_modules', 'magic-string', 'index.js'), `export default class MagicString {
	constructor(code) {
		this.code = code;
		this.intro = '';
		this.firstChunk = { start: 0, end: code.length, intro: '', outro: '', edited: false, content: code, next: null };
	}
	toString() { return this.code; }
}
`);
	writeFileSync(join(misskeyDir, 'packages', 'i18n', 'built', 'index.js'), 'export default { "ja-JP": {} };\n');
	return { misskeyDir, viteDir };
}

function collect(misskeyDir, outDir) {
	const result = spawnSync(process.execPath, [script, misskeyDir, outDir], { encoding: 'utf-8' });
	assert.equal(result.status, 0, result.stderr);
	return result;
}

test('collect-frontend-sourcemaps: vite が出した中身の無いマップは取り出さず、built からは消す', () => {
	const tmp = mkdtempSync(join(tmpdir(), 'collect-sourcemaps-'));
	try {
		const { misskeyDir, viteDir } = fakeMisskey(
			tmp,
			{ 'a.js': emptyMap, 'b.js': { ...goodMap, file: 'b.js' }, 'c.js': { ...goodMap, file: 'c.js' } },
			{ 'w.js.map': goodMap, 'broken-worker.js.map': { ...emptyMap, file: 'broken-worker.js' } },
		);
		const outDir = join(tmp, 'out');
		const { stdout, stderr } = collect(misskeyDir, outDir);
		assert.deepEqual(readdirSync(outDir).sort(), ['ja-JP', 'w.js.map']);
		assert.deepEqual(readdirSync(join(outDir, 'ja-JP')).sort(), ['b.js.map', 'c.js.map']);
		assert.match(stdout, /中身の無いマップ 2 本/);
		// データだけのチャンクのように一部が空なだけなら警告しない
		assert.doesNotMatch(stderr, /map を返していない/);
		assert.equal(existsSync(join(viteDir, 'broken-worker.js.map')), false);
		assert.equal(existsSync(join(viteDir, 'scripts', 'a.js.map')), false);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
});

test('collect-frontend-sourcemaps: scripts/ のマップの半分以上が空なら警告し、中身のあるマップが無ければ言語のディレクトリを作らない', () => {
	const tmp = mkdtempSync(join(tmpdir(), 'collect-sourcemaps-'));
	try {
		const { misskeyDir } = fakeMisskey(tmp, { 'a.js': emptyMap, 'b.js': { ...emptyMap, file: 'b.js' } }, { 'w.js.map': goodMap });
		const outDir = join(tmp, 'out');
		const { stderr } = collect(misskeyDir, outDir);
		assert.match(stderr, /scripts\/ のマップ 2 本のうち 2 本が元のソースへの対応を持ちません/);
		assert.deepEqual(readdirSync(outDir), ['w.js.map']);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
});

test('collect-frontend-sourcemaps: 壊れたワーカーのマップがあっても残りを取り出す', () => {
	const tmp = mkdtempSync(join(tmpdir(), 'collect-sourcemaps-'));
	try {
		const { misskeyDir, viteDir } = fakeMisskey(tmp, { 'b.js': { ...goodMap, file: 'b.js' } }, { 'w.js.map': goodMap });
		writeFileSync(join(viteDir, 'bad.js.map'), '{');
		const outDir = join(tmp, 'out');
		const { stderr } = collect(misskeyDir, outDir);
		assert.match(stderr, /bad\.js\.map: マップを読めませんでした/);
		assert.deepEqual(readdirSync(outDir).sort(), ['ja-JP', 'w.js.map']);
		assert.equal(existsSync(join(viteDir, 'bad.js.map')), false);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
});

test('collect-frontend-sourcemaps: locale inliner より前のベース（_frontend_vite_ の直下に JS とマップ）は直下のマップを取り出す', () => {
	const tmp = mkdtempSync(join(tmpdir(), 'collect-sourcemaps-'));
	try {
		// MisskeyIO の 2025.4.1-mhq のような形: scripts/ も frontend-builder も無い
		const misskeyDir = join(tmp, 'misskey');
		const viteDir = join(misskeyDir, 'built', '_frontend_vite_');
		mkdirSync(viteDir, { recursive: true });
		writeFileSync(join(viteDir, '2025.4.1.abc.js'), 'a();');
		writeFileSync(join(viteDir, '2025.4.1.abc.js.map'), JSON.stringify({ ...goodMap, file: '2025.4.1.abc.js' }));
		writeFileSync(join(viteDir, '2025.4.1.empty.js.map'), JSON.stringify({ ...emptyMap, file: '2025.4.1.empty.js' }));
		const outDir = join(tmp, 'out');
		const { stderr } = collect(misskeyDir, outDir);
		assert.deepEqual(readdirSync(outDir), ['2025.4.1.abc.js.map']);
		// locale inliner を読みに行かない（古いベースで毎回警告を出さない）
		assert.doesNotMatch(stderr, /言語別バンドルのマップを作れませんでした/);
		assert.equal(existsSync(join(viteDir, '2025.4.1.abc.js.map')), false);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
});

test('collect-frontend-sourcemaps: マップが 1 本も無ければ何もしない', () => {
	const tmp = mkdtempSync(join(tmpdir(), 'collect-sourcemaps-'));
	try {
		const misskeyDir = join(tmp, 'misskey');
		const viteDir = join(misskeyDir, 'built', '_frontend_vite_');
		mkdirSync(viteDir, { recursive: true });
		writeFileSync(join(viteDir, 'a.js'), 'a();');
		const outDir = join(tmp, 'out');
		const { stdout } = collect(misskeyDir, outDir);
		assert.match(stdout, /スキップします/);
		assert.equal(existsSync(outDir), false);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
});
