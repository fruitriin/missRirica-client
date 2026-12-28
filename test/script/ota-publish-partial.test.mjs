// 差分の配信の組み立ての一致（Plan 0028 のテスト方針「全量と差分の --dry-run で .ota/last-release.json を比べる」）。
// 小さな variant の fixture と、管理 API の読み取りだけを真似た更新サーバーで、ota-publish.mjs を --dry-run で 3 回動かす:
//   1. 全量（variant 3 本）→ その結果を基準の版として更新サーバーに置く
//   2. 全量（io だけを変えた 3 本）
//   3. 差分（手元は変えた io だけ。--reuse-previous --only io）
// 2 と 3 の版のメタデータ（断片・断片の分け方・assets・version・catalog）とシェルの断片の項目（素材を含む）が一致することを確かめる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const TOKEN = 'test-admin-token-0123456789abcdefghij';

function writeVariant(root, name, version, salt) {
	const vite = join(root, name, '_frontend_vite_');
	const files = {
		'manifest.json': JSON.stringify({ 'src/_boot_.ts': { file: `scripts/entry-${name}.js`, isEntry: true, css: [`assets/${name}.css`] } }),
		'loader/boot.js': 'console.log("/vite/loader/x");',
		[`scripts/entry-${name}.js`]: `import"/vite/scripts/c.js";console.log(${JSON.stringify(salt)});`,
		[`assets/${name}.css`]: `.${name}{color:red}`,
		'ja-JP/c.js': `console.log("ja ${salt}");\n;!function(){try{var e=globalThis,n=(new e.Error).stack;n&&(e._sentryDebugIds=e._sentryDebugIds||{},e._sentryDebugIds[n]="0d6b6c9f-2b55-4b2e-9a43-6d1f0a9a0d11")}catch(e){}}();\n//# debugId=0d6b6c9f-2b55-4b2e-9a43-6d1f0a9a0d11\n`,
		'en-US/c.js': `console.log("en ${salt}");`,
	};
	for (const [rel, content] of Object.entries(files)) {
		mkdirSync(dirname(join(vite, rel)), { recursive: true });
		writeFileSync(join(vite, rel), content);
	}
	writeFileSync(join(root, name, 'meta.json'), JSON.stringify({ version }));
	// マップは 1 本（ja-JP/c.js）だけ。Debug ID は入れてある（debug-ids.json の数とマップの数が同じなので debugIds: true）
	mkdirSync(join(root, name, '_sourcemaps_', 'ja-JP'), { recursive: true });
	writeFileSync(join(root, name, '_sourcemaps_', 'ja-JP', 'c.js.map'), JSON.stringify({ version: 3, sources: [], names: [], mappings: '' }));
	writeFileSync(join(root, name, 'debug-ids.json'), JSON.stringify({ 'ja-JP/c.js': '0d6b6c9f-2b55-4b2e-9a43-6d1f0a9a0d11' }));
}

function writeClientAssets(root) {
	for (const [rel, content] of [['sounds/a.mp3', 'snd'], ['drop-and-fusion/b.png', 'png']]) {
		mkdirSync(dirname(join(root, 'client-assets', rel)), { recursive: true });
		writeFileSync(join(root, 'client-assets', rel), content);
	}
}

/** 管理 API の読み取り（版の一覧・版 1 件・断片）だけを返す更新サーバー */
function fakeUpdater() {
	const state = { releases: [], parts: new Map() };
	const server = createServer((req, res) => {
		const send = (status, body, type = 'application/json') => { res.writeHead(status, { 'Content-Type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
		if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: 'unauthorized' });
		const url = new URL(req.url, 'http://x');
		const m = /^\/admin\/(releases|parts)(?:\/([^/]+))?$/.exec(url.pathname);
		if (req.method !== 'GET' || m == null) return send(404, { error: 'not_found' });
		if (m[1] === 'parts') return state.parts.has(m[2]) ? send(200, state.parts.get(m[2])) : send(404, { error: 'not_found' });
		if (m[2] != null) {
			const release = state.releases.find((r) => r.version === decodeURIComponent(m[2]));
			return release == null ? send(404, { error: 'not_found' }) : send(200, { release });
		}
		return send(200, {
			releases: state.releases.map((r) => ({
				version: r.version, channel: r.channel, withdrawn: r.withdrawn, publishedAt: r.publishedAt, keyId: r.keyId,
				variants: Object.keys(r.variants), shellHash: r.shell.hash ?? null, buildFormat: r.buildFormat ?? null,
				hasAssets: Object.values(r.variants).every((v) => v.assets != null),
				variantInfo: Object.fromEntries(Object.entries(r.variants).map(([n, v]) => [n, { version: v.version, part: v.part }])),
			})),
		});
	});
	return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, state, url: `http://127.0.0.1:${server.address().port}` })));
}

function publish(args, { frontends, otaDir }) {
	return new Promise((resolve) => {
		const child = spawn(process.execPath, [join(repoRoot, 'script', 'ota-publish.mjs'), 'publish', '--plain', '--dry-run', '--native', '2.0.6', ...args], {
			cwd: repoRoot,
			env: { ...process.env, OTA_ADMIN_TOKEN: TOKEN, RIRICA_FRONTENDS_DIR: frontends, RIRICA_OTA_DIR: otaDir, RIRICA_MISSKEY_DIR: join(otaDir, 'no-misskey') },
		});
		let out = '';
		child.stdout.on('data', (d) => { out += d; });
		child.stderr.on('data', (d) => { out += d; });
		child.on('close', (code) => resolve({
			code,
			out,
			release: code === 0 ? JSON.parse(readFileSync(join(otaDir, 'last-release.json'), 'utf-8')) : null,
			shellPart: code === 0 ? readFileSync(join(otaDir, 'last-shell-part.json'), 'utf-8') : null,
		}));
	});
}

const withoutTime = (r) => ({ ...r, publishedAt: null });

test('全量と差分の --dry-run で、版のメタデータとシェルの断片の項目が一致する', { timeout: 180_000 }, async () => {
	const work = mkdtempSync(join(tmpdir(), 'ota-partial-'));
	const { server, state, url } = await fakeUpdater();
	try {
		// 1. 全量（3 本）→ 基準の版
		const full1Dir = join(work, 'full1');
		writeVariant(full1Dir, '2026.11.1', '2026.11.1-ririca.0', 'up');
		writeVariant(full1Dir, 'io', '2026.7.0-mhq.4a-ririca.0', 'io-old');
		writeVariant(full1Dir, 'mistems', '2026.12.0-MISTEMS.127-ririca.0', 'ms');
		writeClientAssets(full1Dir);
		const full1 = await publish(['--server', url, '--version', '2.0.6+ota.5.0'], { frontends: full1Dir, otaDir: join(work, 'ota1') });
		assert.equal(full1.code, 0, full1.out);
		assert.equal(full1.release.buildFormat, 4);
		for (const v of Object.values(full1.release.variants)) assert.ok(v.assets != null, '全量でも起動情報を載せる');
		assert.equal(full1.release.variants.io.debugIds, true);
		const shellText = full1.shellPart.slice(1, -1);
		const { createHash } = await import('node:crypto');
		state.parts.set(createHash('sha256').update(shellText).digest('hex'), shellText);
		assert.equal(createHash('sha256').update(shellText).digest('hex'), full1.release.shell.part);
		state.releases.push({ ...full1.release, channel: 'production', withdrawn: false });

		// 2. 全量（io だけ変えた 3 本）
		const full2Dir = join(work, 'full2');
		cpSync(full1Dir, full2Dir, { recursive: true });
		rmSync(join(full2Dir, '.www-build-state.json'), { force: true });
		rmSync(join(full2Dir, 'io'), { recursive: true });
		writeVariant(full2Dir, 'io', '2026.7.0-mhq.5-ririca.0', 'io-new');
		const full2 = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote'], { frontends: full2Dir, otaDir: join(work, 'ota2') });
		assert.equal(full2.code, 0, full2.out);

		// 3. 差分（手元は io だけ。client-assets も無い）
		const partialDir = join(work, 'partial');
		writeVariant(partialDir, 'io', '2026.7.0-mhq.5-ririca.0', 'io-new');
		const partial = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'io'], { frontends: partialDir, otaDir: join(work, 'ota3') });
		assert.equal(partial.code, 0, partial.out);
		assert.match(partial.out, /基準の版 2\.0\.6\+ota\.5\.0/);

		assert.deepEqual(withoutTime(partial.release), withoutTime(full2.release));
		assert.deepEqual(JSON.parse(partial.shellPart), JSON.parse(full2.shellPart));
		// 変えた io だけが基準の版と違う
		assert.notEqual(partial.release.variants.io.part, full1.release.variants.io.part);
		assert.equal(partial.release.variants.io.version, '2026.7.0-mhq.5-ririca.0');
		assert.deepEqual(partial.release.variants.mistems, full1.release.variants.mistems);
		assert.deepEqual(partial.release.variants['2026.11.1'], full1.release.variants['2026.11.1']);
		assert.ok(JSON.parse(partial.shellPart).some((e) => e.file_name === 'client-assets/sounds/a.mp3'), '素材は基準の版から引き継ぐ');

		// 手元の版が基準の版より古ければ止める
		const downDir = join(work, 'down');
		writeVariant(downDir, 'mistems', '2026.12.0-MISTEMS.125-ririca.0', 'ms-old');
		const down = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'mistems'], { frontends: downDir, otaDir: join(work, 'ota4') });
		assert.notEqual(down.code, 0);
		assert.match(down.out, /--allow-downgrade/);

		// 鍵・組み方の版が違う、取り下げ済みの基準の版からは引き継がない
		const original = state.releases[0];
		const refuse = async (patch, args, pattern, dir) => {
			state.releases[0] = { ...original, ...patch };
			const r = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'io', ...args], { frontends: partialDir, otaDir: join(work, dir) });
			assert.equal(r.code, 3, r.out);
			assert.match(r.out, pattern);
		};
		await refuse({ buildFormat: 3 }, [], /組み方の版が違う/, 'ota5');
		await refuse({ keyId: 'prod-2026-12' }, [], /鍵が違う/, 'ota7');
		await refuse({ sessionKey: 'other:other' }, [], /セッションの鍵/, 'ota8');
		await refuse({ withdrawn: true }, ['--base', '2.0.6+ota.5.0'], /取り下げ済み/, 'ota9');
		state.releases[0] = original;

		// 全量の配信で、最新の production にある variant が手元に無ければ止める（終了コード 3）。--drop で挙げれば外せる
		const lacking = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote'], { frontends: partialDir, otaDir: join(work, 'ota10') });
		assert.equal(lacking.code, 3, lacking.out);
		assert.match(lacking.out, /2026\.11\.1・mistems/);
		const dropDir = join(work, 'drop');
		cpSync(partialDir, dropDir, { recursive: true });
		writeClientAssets(dropDir);
		const dropped = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--drop', '2026.11.1,mistems'], { frontends: dropDir, otaDir: join(work, 'ota11') });
		assert.equal(dropped.code, 0, dropped.out);
		assert.deepEqual(Object.keys(dropped.release.variants), ['io']);

		// 引き継ぐ variant に Debug ID が無ければ、--require-debug-ids の --dry-run で止める。ソースマップを作らない variant（no-maps）は通す
		state.releases[0] = { ...original, variants: { ...original.variants, mistems: { ...original.variants.mistems, debugIds: false } } };
		const noIds = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'io', '--require-debug-ids'], { frontends: partialDir, otaDir: join(work, 'ota12') });
		assert.equal(noIds.code, 3, noIds.out);
		assert.match(noIds.out, /Debug ID がありません: mistems/);
		state.releases[0] = { ...original, variants: { ...original.variants, mistems: { ...original.variants.mistems, debugIds: 'no-maps' } } };
		const noMaps = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'io', '--require-debug-ids'], { frontends: partialDir, otaDir: join(work, 'ota13') });
		assert.equal(noMaps.code, 0, noMaps.out);
		assert.equal(noMaps.release.variants.mistems.debugIds, 'no-maps');
		state.releases[0] = original;

		// --promote で最新の production より古い --base を選ぶと、引き継ぐ variant が戻るので止める
		state.releases.push({ ...original, version: '2.0.6+ota.5.2', variants: { ...original.variants, mistems: { ...original.variants.mistems, version: '2026.12.0-MISTEMS.130-ririca.0' } } });
		const older = await publish(['--server', url, '--version', '2.0.6+ota.5.3', '--promote', '--reuse-previous', '--only', 'io', '--base', '2.0.6+ota.5.0'], { frontends: partialDir, otaDir: join(work, 'ota14') });
		assert.equal(older.code, 3, older.out);
		assert.match(older.out, /mistems が最新の production の版 2\.0\.6\+ota\.5\.2 の 2026\.12\.0-MISTEMS\.130-ririca\.0 から/);
		state.releases.pop();

		// --only なしの --reuse-previous は止める
		const noOnly = await publish(['--server', url, '--reuse-previous'], { frontends: partialDir, otaDir: join(work, 'ota6') });
		assert.notEqual(noOnly.code, 0);
		assert.match(noOnly.out, /--only/);
	} finally {
		server.close();
		rmSync(work, { recursive: true, force: true });
	}
});
