// 差分の配信の組み立ての一致（Plan 0028 のテスト方針「全量と差分の --dry-run で .ota/last-release.json を比べる」）。
// 小さな variant の fixture と、管理 API の読み取りだけを真似た更新サーバーで、ota-publish.mjs を --dry-run で 3 回動かす:
//   1. 全量（variant 3 本）→ その結果を基準の版として更新サーバーに置く
//   2. 全量（io だけを変えた 3 本）
//   3. 差分（手元は変えた io だけ。--reuse-previous --only io）
// 2 と 3 の版のメタデータ（断片・断片の分け方・assets・version・catalog）とシェルの断片の項目（素材を含む）が一致することを確かめる。
// 後半は外部レビューの 4 件（2026-12-29）: マップの無い variant の Sentry、--only none、絵文字の引き継ぎ、手元の variant の Debug ID
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDecisions } from '../../script/lib/ota-decision.mjs';
import { publishDecisionNextSteps } from '../../script/variant-watch/lib/pipeline.mjs';

const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const TOKEN = 'test-admin-token-0123456789abcdefghij';

/**
 * variant の fixture を作る。maps: false はソースマップを作らない variant（cluckey など。_sourcemaps_ が無い）、
 * ids: false は Debug ID の注入に失敗した variant（マップはあるが debug-ids.json が無い）
 */
function writeVariant(root, name, version, salt, { maps = true, ids = true } = {}) {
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
	if (!maps) return;
	// マップは 1 本（ja-JP/c.js）だけ。Debug ID は入れてある（debug-ids.json の数とマップの数が同じなので debugIds: true）
	mkdirSync(join(root, name, '_sourcemaps_', 'ja-JP'), { recursive: true });
	writeFileSync(join(root, name, '_sourcemaps_', 'ja-JP', 'c.js.map'), JSON.stringify({ version: 3, sources: [], names: [], mappings: '' }));
	if (ids) writeFileSync(join(root, name, 'debug-ids.json'), JSON.stringify({ 'ja-JP/c.js': '0d6b6c9f-2b55-4b2e-9a43-6d1f0a9a0d11' }));
}

/** 絵文字の素材のキャッシュ（frontends/emoji-assets。build-shell は misskey/ が無いときこれを使う） */
function writeEmoji(root, tag) {
	for (const [rel, content] of [['twemoji/1f600.svg', `<svg>${tag}</svg>`], ['fluent-emoji/1f600.png', `png ${tag}`]]) {
		mkdirSync(dirname(join(root, 'emoji-assets', rel)), { recursive: true });
		writeFileSync(join(root, 'emoji-assets', rel), content);
	}
	writeFileSync(join(root, 'emoji-assets', '.stamp'), `test:${tag}`);
}

function writeClientAssets(root) {
	for (const [rel, content] of [['sounds/a.mp3', 'snd'], ['drop-and-fusion/b.png', 'png']]) {
		mkdirSync(dirname(join(root, 'client-assets', rel)), { recursive: true });
		writeFileSync(join(root, 'client-assets', rel), content);
	}
}

/** 管理 API（版の一覧・版 1 件・断片の読み取りと、ファイル・断片・版の登録）を真似た更新サーバー */
function fakeUpdater() {
	const state = { releases: [], parts: new Map(), files: new Set() };
	const server = createServer(async (req, res) => {
		const send = (status, body, type = 'application/json') => { res.writeHead(status, { 'Content-Type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
		if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: 'unauthorized' });
		const url = new URL(req.url, 'http://x');
		const chunks = [];
		for await (const c of req) chunks.push(c);
		const body = Buffer.concat(chunks);
		// 登録（--dry-run なしの配信）
		if (req.method === 'GET' && url.pathname === '/admin/files/list') return send(200, { hashes: [...state.files], cursor: null });
		if (req.method === 'PUT') {
			let w = /^\/admin\/files\/[^/]+\/([0-9a-f]{64})$/.exec(url.pathname);
			if (w != null) { state.files.add(w[1]); return send(200, { ok: true }); }
			w = /^\/admin\/parts\/([0-9a-f]{64})$/.exec(url.pathname);
			if (w != null) { state.parts.set(w[1], body.toString('utf-8')); return send(200, { ok: true }); }
			w = /^\/admin\/releases\/([^/]+)$/.exec(url.pathname);
			if (w != null) { state.releases.push({ ...JSON.parse(body.toString('utf-8')), withdrawn: false }); return send(200, { ok: true }); }
		}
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

/**
 * ota-publish.mjs publish を動かす。dryRun: false は偽の更新サーバーに登録まで行う（Sentry へは
 * RIRICA_SOURCEMAP_UPLOAD_DRY_RUN=1 で送らない。フォーク・バージョンの更新ログは otaDir の中に書く）
 */
function publish(args, { frontends, otaDir, dryRun = true }) {
	return new Promise((resolve) => {
		const child = spawn(process.execPath, [join(repoRoot, 'script', 'ota-publish.mjs'), 'publish', '--plain', ...(dryRun ? ['--dry-run'] : []), '--native', '2.0.6', ...args], {
			cwd: repoRoot,
			env: {
				...process.env,
				OTA_ADMIN_TOKEN: TOKEN,
				RIRICA_FRONTENDS_DIR: frontends,
				RIRICA_OTA_DIR: otaDir,
				RIRICA_MISSKEY_DIR: join(otaDir, 'no-misskey'),
				RIRICA_VARIANT_CHANGELOG: join(otaDir, 'variant-changelog.json'),
				RIRICA_SOURCEMAP_UPLOAD_DRY_RUN: '1',
			},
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

describe('全量と差分の --dry-run（偽の管理 API）', () => {
	let work;
	let server;
	let state;
	let url;
	let full1Dir;
	let full1;
	let full2Dir;
	let full2;
	const partialDir = () => join(work, 'partial');
	const emojiOf = (shellPart) => JSON.parse(shellPart).filter((e) => /^(twemoji|fluent-emoji)\//.test(e.file_name));

	before(async () => {
		work = mkdtempSync(join(tmpdir(), 'ota-partial-'));
		({ server, state, url } = await fakeUpdater());
		// 1. 全量（3 本）→ 基準の版
		full1Dir = join(work, 'full1');
		writeVariant(full1Dir, '2026.11.1', '2026.11.1-ririca.0', 'up');
		writeVariant(full1Dir, 'io', '2026.7.0-mhq.4a-ririca.0', 'io-old');
		writeVariant(full1Dir, 'mistems', '2026.12.0-MISTEMS.127-ririca.0', 'ms');
		writeClientAssets(full1Dir);
		writeEmoji(full1Dir, 'v1');
		full1 = await publish(['--server', url, '--version', '2.0.6+ota.5.0'], { frontends: full1Dir, otaDir: join(work, 'ota1') });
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
		full2Dir = join(work, 'full2');
		cpSync(full1Dir, full2Dir, { recursive: true });
		rmSync(join(full2Dir, '.www-build-state.json'), { force: true });
		rmSync(join(full2Dir, 'io'), { recursive: true });
		writeVariant(full2Dir, 'io', '2026.7.0-mhq.5-ririca.0', 'io-new');
		full2 = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote'], { frontends: full2Dir, otaDir: join(work, 'ota2') });
		assert.equal(full2.code, 0, full2.out);

		// 3 の手元（io だけ。client-assets も無い。絵文字のキャッシュは基準の版と中身が違う）
		writeVariant(partialDir(), 'io', '2026.7.0-mhq.5-ririca.0', 'io-new');
		writeEmoji(partialDir(), 'v2');
	});

	after(() => {
		server?.close();
		if (work != null) rmSync(work, { recursive: true, force: true });
	});

	test('版のメタデータとシェルの断片の項目が一致する（絵文字は基準の版から引き継ぐ）・引き継げないときは止める', { timeout: 180_000 }, async () => {
		// 3. 差分（手元は io だけ。client-assets も無い。絵文字のキャッシュは基準の版と中身が違う）
		const partial = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'io'], { frontends: partialDir(), otaDir: join(work, 'ota3') });
		assert.equal(partial.code, 0, partial.out);
		assert.match(partial.out, /基準の版 2\.0\.6\+ota\.5\.0/);
		// 絵文字は手元から組まず、基準の版の項目を引き継ぐ（手元の v2 は使わないので、下の全量との一致が成り立つ）
		assert.match(partial.out, /emoji-assets: 置かない/);
		assert.equal(emojiOf(partial.shellPart).length, 2);
		assert.deepEqual(emojiOf(partial.shellPart), emojiOf(full1.shellPart));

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
		assert.equal(down.code, 3, down.out);
		assert.match(down.out, /--allow-downgrade/);
		// 止める理由の種類は機械が読める 1 行で出す（variant-watch が halt の案内に使う）
		assert.match(down.out, /^\[decision:downgrade\] mistems$/m);

		// 鍵・組み方の版が違う、取り下げ済みの基準の版からは引き継がない
		const original = state.releases[0];
		const refuse = async (patch, args, pattern, dir, kind = 'base-incompatible') => {
			state.releases[0] = { ...original, ...patch };
			const r = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'io', ...args], { frontends: partialDir(), otaDir: join(work, dir) });
			assert.equal(r.code, 3, r.out);
			assert.match(r.out, pattern);
			assert.match(r.out, new RegExp(`^\\[decision:${kind}\\]$`, 'm'));
		};
		await refuse({ buildFormat: 3 }, [], /組み方の版が違う/, 'ota5');
		await refuse({ keyId: 'prod-2026-12' }, [], /鍵が違う/, 'ota7');
		await refuse({ sessionKey: 'other:other' }, [], /セッションの鍵/, 'ota8');
		// --base に取り下げ済みの版を挙げたのは、基準の版の選び直し（base-choice）
		await refuse({ withdrawn: true }, ['--base', '2.0.6+ota.5.0'], /取り下げ済み/, 'ota9', 'base-choice');
		state.releases[0] = original;

		// 全量の配信で、最新の production にある variant が手元に無ければ止める（終了コード 3）。--drop で挙げれば外せる
		const lacking = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote'], { frontends: partialDir(), otaDir: join(work, 'ota10') });
		assert.equal(lacking.code, 3, lacking.out);
		assert.match(lacking.out, /2026\.11\.1・mistems/);
		assert.match(lacking.out, /^\[decision:missing-variants\] 2026\.11\.1,mistems$/m);
		const dropDir = join(work, 'drop');
		cpSync(partialDir(), dropDir, { recursive: true });
		writeClientAssets(dropDir);
		const dropped = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--drop', '2026.11.1,mistems'], { frontends: dropDir, otaDir: join(work, 'ota11') });
		assert.equal(dropped.code, 0, dropped.out);
		assert.deepEqual(Object.keys(dropped.release.variants), ['io']);

		// 引き継ぐ variant に Debug ID が無ければ、--require-debug-ids の --dry-run で止める。ソースマップを作らない variant（no-maps）は通す
		state.releases[0] = { ...original, variants: { ...original.variants, mistems: { ...original.variants.mistems, debugIds: false } } };
		const noIds = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'io', '--require-debug-ids'], { frontends: partialDir(), otaDir: join(work, 'ota12') });
		assert.equal(noIds.code, 3, noIds.out);
		assert.match(noIds.out, /Debug ID がありません: mistems/);
		assert.match(noIds.out, /^\[decision:inherited-debug-ids\] mistems$/m);
		state.releases[0] = { ...original, variants: { ...original.variants, mistems: { ...original.variants.mistems, debugIds: 'no-maps' } } };
		const noMaps = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'io', '--require-debug-ids'], { frontends: partialDir(), otaDir: join(work, 'ota13') });
		assert.equal(noMaps.code, 0, noMaps.out);
		assert.equal(noMaps.release.variants.mistems.debugIds, 'no-maps');
		state.releases[0] = original;

		// --promote で最新の production より古い --base を選ぶと、引き継ぐ variant が戻るので止める
		state.releases.push({ ...original, version: '2.0.6+ota.5.2', variants: { ...original.variants, mistems: { ...original.variants.mistems, version: '2026.12.0-MISTEMS.130-ririca.0' } } });
		const older = await publish(['--server', url, '--version', '2.0.6+ota.5.3', '--promote', '--reuse-previous', '--only', 'io', '--base', '2.0.6+ota.5.0'], { frontends: partialDir(), otaDir: join(work, 'ota14') });
		assert.equal(older.code, 3, older.out);
		assert.match(older.out, /mistems が最新の production の版 2\.0\.6\+ota\.5\.2 の 2026\.12\.0-MISTEMS\.130-ririca\.0 から/);
		assert.match(older.out, /^\[decision:production-regression\]$/m);
		state.releases.pop();

		// --promote で、最新の production より新しい未取り下げの beta があれば、土台を人が選ぶ（--base）
		state.releases.push({ ...original, version: '2.0.6+ota.5.2', channel: 'beta' });
		const newerBeta = await publish(['--server', url, '--version', '2.0.6+ota.5.3', '--promote', '--reuse-previous', '--only', 'io'], { frontends: partialDir(), otaDir: join(work, 'ota15') });
		assert.equal(newerBeta.code, 3, newerBeta.out);
		assert.match(newerBeta.out, /^\[decision:base-choice\]$/m);
		state.releases.pop();

		// --only なしの --reuse-previous は止める
		const noOnly = await publish(['--server', url, '--reuse-previous'], { frontends: partialDir(), otaDir: join(work, 'ota6') });
		assert.notEqual(noOnly.code, 0);
		assert.match(noOnly.out, /--only/);
	});

	test('--refresh-emoji のときだけ絵文字を手元から入れる', { timeout: 180_000 }, async () => {
		// --refresh-emoji のときだけ、絵文字を手元（v2）から入れる。全量の配信には付けられない
		const refreshed = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'io', '--refresh-emoji'], { frontends: partialDir(), otaDir: join(work, 'ota3e') });
		assert.equal(refreshed.code, 0, refreshed.out);
		assert.match(refreshed.out, /emoji-assets: twemoji \/ fluent-emoji を同梱/);
		const refreshedEmoji = emojiOf(refreshed.shellPart);
		assert.equal(refreshedEmoji.length, 2);
		for (const e of refreshedEmoji) assert.notEqual(e.file_hash, emojiOf(full1.shellPart).find((b) => b.file_name === e.file_name).file_hash, `${e.file_name} は手元の中身`);
		// 手元に絵文字が無いのに --refresh-emoji なら止める（黙って基準の版の古い絵文字を配らない）
		const noEmojiDir = join(work, 'no-emoji');
		writeVariant(noEmojiDir, 'io', '2026.7.0-mhq.5-ririca.0', 'io-new');
		const noEmoji = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'io', '--refresh-emoji'], { frontends: noEmojiDir, otaDir: join(work, 'ota3g') });
		assert.notEqual(noEmoji.code, 0);
		assert.match(noEmoji.out, /--refresh-emoji ですが、絵文字の素材がありません/);
		// テスト用の環境変数（publish() が付ける）が残ったまま本番（--remote）には配らない。サーバーに触る前に止まる
		const remote = await publish(['--remote', '--promote', '--reuse-previous', '--only', 'io'], { frontends: partialDir(), otaDir: join(work, 'ota3r') });
		assert.notEqual(remote.code, 0);
		assert.match(remote.out, /テスト用の環境変数 RIRICA_VARIANT_CHANGELOG・RIRICA_SOURCEMAP_UPLOAD_DRY_RUN/);
		const refreshFull = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--refresh-emoji'], { frontends: full2Dir, otaDir: join(work, 'ota3f') });
		assert.notEqual(refreshFull.code, 0);
		assert.match(refreshFull.out, /--refresh-emoji は --reuse-previous と一緒に/);

	});

	test('--only none で、手元の variant を組まずにシェルだけ・--drop だけを配れる', { timeout: 180_000 }, async () => {
		// --only none: 手元の variant を 1 本も組まずに、シェルだけ・--drop だけを配る。既定の variant も前の版から埋まる
		const noneDir = join(work, 'none');
		mkdirSync(noneDir, { recursive: true });
		const shellOnly = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'none'], { frontends: noneDir, otaDir: join(work, 'ota3n') });
		assert.equal(shellOnly.code, 0, shellOnly.out);
		assert.match(shellOnly.out, /手元から なし（--only none）/);
		assert.deepEqual(shellOnly.release.variants, full1.release.variants);
		assert.deepEqual(shellOnly.release.catalog, full1.release.catalog);
		assert.equal(shellOnly.release.catalog.default, '2026.11.1');
		assert.deepEqual(emojiOf(shellOnly.shellPart), emojiOf(full1.shellPart));
		const dropOnly = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'none', '--drop', 'io'], { frontends: noneDir, otaDir: join(work, 'ota3d') });
		assert.equal(dropOnly.code, 0, dropOnly.out);
		assert.deepEqual(Object.keys(dropOnly.release.variants), ['2026.11.1', 'mistems']);
		assert.deepEqual(dropOnly.release.variants.mistems, full1.release.variants.mistems);
		// --only none は手元の client-assets のキャッシュを混ぜない（基準の版の項目だけ）
		const staleDir = join(work, 'none-stale');
		writeClientAssets(staleDir);
		writeFileSync(join(staleDir, 'client-assets', 'sounds', 'stale.mp3'), 'old');
		const stale = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'none'], { frontends: staleDir, otaDir: join(work, 'ota3s') });
		assert.equal(stale.code, 0, stale.out);
		assert.deepEqual(JSON.parse(stale.shellPart).filter((e) => e.file_name.startsWith('client-assets/')), JSON.parse(full1.shellPart).filter((e) => e.file_name.startsWith('client-assets/')));
		const noneMixed = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'none,io'], { frontends: partialDir(), otaDir: join(work, 'ota3m') });
		assert.notEqual(noneMixed.code, 0);
		assert.match(noneMixed.out, /--only none とほかの variant は一緒に挙げられません/);
		const dropAll = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'none', '--drop', '2026.11.1,io,mistems'], { frontends: noneDir, otaDir: join(work, 'ota3a') });
		assert.equal(dropAll.code, 3, dropAll.out);
		assert.match(dropAll.out, /配る variant が 1 本もありません/);
		assert.match(dropAll.out, /^\[decision:partial-plan\]$/m);

	});

	test('手元から取る variant の Debug ID の欠けを --require-debug-ids で止める（全量の --sentry は警告）', { timeout: 180_000 }, async () => {
		// 手元から取る variant 自身の Debug ID が欠けていれば、--require-debug-ids の --dry-run で止める（終了コード 3）。
		// ソースマップを作らない variant（no-maps）は通す
		const localNoIdsDir = join(work, 'local-no-ids');
		writeVariant(localNoIdsDir, 'io', '2026.7.0-mhq.5-ririca.0', 'io-new', { ids: false });
		const localNoIds = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'io', '--require-debug-ids'], { frontends: localNoIdsDir, otaDir: join(work, 'ota3i') });
		assert.equal(localNoIds.code, 3, localNoIds.out);
		assert.match(localNoIds.out, /手元から取る variant に Sentry の Debug ID がありません.*: io/);
		assert.match(localNoIds.out, /^\[decision:local-debug-ids\] io$/m);
		// variant-watch はこの出力から、staging の io に Debug ID を入れ直す手を案内する
		const next = publishDecisionNextSteps(parseDecisions(localNoIds.out).decisions, { runId: 'r1', native: '2.0.6' }).join('\n');
		assert.match(next, /inject-debug-ids\.mjs frontends\.bak\/vw-r1\/staging\/io/);
		const localNoMapsDir = join(work, 'local-no-maps');
		writeVariant(localNoMapsDir, 'cluckey', '1.0.0-ririca.0', 'ck', { maps: false });
		const localNoMaps = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'cluckey', '--require-debug-ids'], { frontends: localNoMapsDir, otaDir: join(work, 'ota3j') });
		assert.equal(localNoMaps.code, 0, localNoMaps.out);
		assert.equal(localNoMaps.release.variants.cluckey.debugIds, 'no-maps');
		// マップを作らない kind（script/flavors.json の calckey）でない variant にマップが無いのは取り出しの失敗なので止める
		const lostMapsDir = join(work, 'lost-maps');
		writeVariant(lostMapsDir, 'io', '2026.7.0-mhq.5-ririca.0', 'io-new', { maps: false });
		const lostMaps = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'io', '--require-debug-ids'], { frontends: lostMapsDir, otaDir: join(work, 'ota3l') });
		assert.equal(lostMaps.code, 3, lostMaps.out);
		assert.match(lostMaps.out, /Debug ID がありません.*: io/);
		// マップの取り出しの失敗は、Debug ID の入れ直しでは直らない（作り直し）ので、別の種類にする
		assert.match(lostMaps.out, /^\[decision:local-maps-missing\] io$/m);
		assert.doesNotMatch(lostMaps.out, /^\[decision:local-debug-ids\]/m);
		// 件数が合わない（一部の JS に Debug ID が無い）ときも止める。--sentry でも同じ
		const partialIdsDir = join(work, 'partial-ids');
		writeVariant(partialIdsDir, 'io', '2026.7.0-mhq.5-ririca.0', 'io-new');
		writeFileSync(join(partialIdsDir, 'io', '_sourcemaps_', 'ja-JP', 'd.js.map'), JSON.stringify({ version: 3, sources: [], names: [], mappings: '' }));
		const partialIds = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--reuse-previous', '--only', 'io', '--sentry'], { frontends: partialIdsDir, otaDir: join(work, 'ota3p') });
		assert.equal(partialIds.code, 3, partialIds.out);
		assert.match(partialIds.out, /Debug ID がありません.*: io/);
		assert.match(partialIds.out, /^\[decision:local-debug-ids\] io$/m);
		// 全量の配信の --sentry は止めずに警告する（この版は release + URL で読めるが、次の差分の配信で止まる）
		const fullNoIdsDir = join(work, 'full-no-ids');
		cpSync(full2Dir, fullNoIdsDir, { recursive: true });
		rmSync(join(fullNoIdsDir, '.www-build-state.json'), { force: true });
		rmSync(join(fullNoIdsDir, 'io', 'debug-ids.json'));
		const fullNoIds = await publish(['--server', url, '--version', '2.0.6+ota.5.1', '--promote', '--sentry'], { frontends: fullNoIdsDir, otaDir: join(work, 'ota3k') });
		assert.equal(fullNoIds.code, 0, fullNoIds.out);
		assert.match(fullNoIds.out, /警告: io に Sentry の Debug ID がありません/);
		assert.equal(fullNoIds.release.variants.io.debugIds, false);
	});
});

test('差分の配信の --sentry: ソースマップを作らない variant を --only に含めても、上げられる variant だけを上げて通る', { timeout: 180_000 }, async () => {
	const work = mkdtempSync(join(tmpdir(), 'ota-partial-sentry-'));
	const { server, state, url } = await fakeUpdater();
	try {
		// 基準の版（全量・登録まで行う）。版名は n = 0（シェルの更新ではない）にして、CHANGELOG.md の見出しの確かめに左右されないようにする
		const baseDir = join(work, 'base');
		writeVariant(baseDir, '2026.11.1', '2026.11.1-ririca.0', 'up');
		writeVariant(baseDir, 'io', '2026.7.0-mhq.4a-ririca.0', 'io-old');
		writeClientAssets(baseDir);
		writeEmoji(baseDir, 'v1');
		const base = await publish(['--server', url, '--version', '2.0.6+ota.0.0', '--promote'], { frontends: baseDir, otaDir: join(work, 'ota-base'), dryRun: false });
		assert.equal(base.code, 0, base.out);
		assert.equal(state.releases.length, 1);
		assert.equal(state.releases[0].channel, 'production');

		// cluckey（マップなし）と io（マップあり）を手元から。cluckey を upload-sourcemaps.mjs に渡すと終了コード 1 で失敗していた
		const localDir = join(work, 'local');
		writeVariant(localDir, 'cluckey', '1.0.0-ririca.0', 'ck', { maps: false });
		writeVariant(localDir, 'io', '2026.7.0-mhq.5-ririca.0', 'io-new');
		const both = await publish(['--server', url, '--version', '2.0.6+ota.0.1', '--promote', '--sentry', '--reuse-previous', '--only', 'cluckey,io'], { frontends: localDir, otaDir: join(work, 'ota-both'), dryRun: false });
		assert.equal(both.code, 0, both.out);
		assert.match(both.out, /ソースマップを作らない variant（cluckey）は上げません/);
		assert.match(both.out, /==== \[io\] release=missririca@2\.0\.6\+ota\.0\.1/);
		assert.doesNotMatch(both.out, /\[cluckey\].*がありません/);
		assert.equal(state.releases.at(-1).version, '2.0.6+ota.0.1');
		assert.equal(state.releases.at(-1).variants.cluckey.debugIds, 'no-maps');

		// マップの無い variant だけなら、upload-sourcemaps.mjs を呼ばない（位置引数なしで呼ぶと、ディレクトリにある全 variant を上げてしまう）
		const onlyDir = join(work, 'only-cluckey');
		writeVariant(onlyDir, 'cluckey', '1.0.1-ririca.0', 'ck2', { maps: false });
		const onlyNoMaps = await publish(['--server', url, '--version', '2.0.6+ota.0.2', '--promote', '--sentry', '--reuse-previous', '--only', 'cluckey'], { frontends: onlyDir, otaDir: join(work, 'ota-both'), dryRun: false });
		assert.equal(onlyNoMaps.code, 0, onlyNoMaps.out);
		assert.match(onlyNoMaps.out, /上げるソースマップはありません/);
		assert.doesNotMatch(onlyNoMaps.out, /==== \[/);

		// --only none の --sentry も、Sentry には何も上げずに通る
		const noneDir = join(work, 'none');
		mkdirSync(noneDir, { recursive: true });
		const none = await publish(['--server', url, '--version', '2.0.6+ota.0.3', '--promote', '--sentry', '--reuse-previous', '--only', 'none'], { frontends: noneDir, otaDir: join(work, 'ota-both'), dryRun: false });
		assert.equal(none.code, 0, none.out);
		assert.doesNotMatch(none.out, /==== \[/);
		assert.deepEqual(state.releases.at(-1).variants, state.releases.at(-2).variants);
	} finally {
		server.close();
		rmSync(work, { recursive: true, force: true });
	}
});

test('全量の配信の --variants --sentry: ソースマップを作らない variant を含めても、上げられる variant だけを上げて通る', { timeout: 180_000 }, async () => {
	const work = mkdtempSync(join(tmpdir(), 'ota-full-variants-sentry-'));
	const { server, state, url } = await fakeUpdater();
	try {
		// production の版がまだ無いストアの版（手元の欠けを確かめない）に、--variants で絞った全量を配る
		const localDir = join(work, 'local');
		writeVariant(localDir, '2026.11.1', '2026.11.1-ririca.0', 'up');
		writeVariant(localDir, 'cluckey', '1.0.0-ririca.0', 'ck', { maps: false });
		writeVariant(localDir, 'io', '2026.7.0-mhq.5-ririca.0', 'io-new');
		writeClientAssets(localDir);
		writeEmoji(localDir, 'v1');
		// cluckey を upload-sourcemaps.mjs に渡すと「マップ付きでビルドされていません」で終了コード 1 になっていた
		const both = await publish(['--server', url, '--version', '2.0.6+ota.0.0', '--sentry', '--variants', '2026.11.1,cluckey,io'], { frontends: localDir, otaDir: join(work, 'ota-both'), dryRun: false });
		assert.equal(both.code, 0, both.out);
		assert.match(both.out, /ソースマップを作らない variant（cluckey）は上げません/);
		assert.match(both.out, /==== \[io\] release=missririca@2\.0\.6\+ota\.0\.0/);
		assert.match(both.out, /==== \[2026\.11\.1\] release=missririca@2\.0\.6\+ota\.0\.0/);
		assert.doesNotMatch(both.out, /\[cluckey\].*がありません/);
		assert.equal(state.releases.at(-1).variants.cluckey.debugIds, 'no-maps');

		// マップの無い variant だけなら upload-sourcemaps.mjs を呼ばない（位置引数なしで呼ぶと、ディレクトリにある全 variant を上げてしまう）
		const onlyNoMaps = await publish(['--server', url, '--version', '2.0.6+ota.0.1', '--sentry', '--variants', 'cluckey'], { frontends: localDir, otaDir: join(work, 'ota-only'), dryRun: false });
		assert.equal(onlyNoMaps.code, 0, onlyNoMaps.out);
		assert.match(onlyNoMaps.out, /上げるソースマップはありません/);
		assert.doesNotMatch(onlyNoMaps.out, /==== \[/);

		// マップの取り出しに失敗した variant（calckey 系でないのに _sourcemaps_ が無い）は、上げずに「作り直す」と警告する
		const lostDir = join(work, 'lost');
		cpSync(localDir, lostDir, { recursive: true });
		rmSync(join(lostDir, '.www-build-state.json'), { force: true });
		writeVariant(lostDir, 'kinel', '2026.12.0-kinel.1-ririca.0', 'kn', { maps: false });
		const lost = await publish(['--server', url, '--version', '2.0.6+ota.0.3', '--sentry', '--variants', 'io,kinel'], { frontends: lostDir, otaDir: join(work, 'ota-lost'), dryRun: false });
		assert.equal(lost.code, 0, lost.out);
		assert.match(lost.out, /警告: kinel はソースマップの取り出しに失敗しています/);
		assert.match(lost.out, /==== \[io\] release=missririca@2\.0\.6\+ota\.0\.3/);
		assert.doesNotMatch(lost.out, /==== \[kinel\]/);

		// --variants なしの全量は今までどおり（位置引数なしで、ディレクトリにある全 variant を上げる）
		const all = await publish(['--server', url, '--version', '2.0.6+ota.0.2', '--sentry'], { frontends: localDir, otaDir: join(work, 'ota-all'), dryRun: false });
		assert.equal(all.code, 0, all.out);
		assert.match(all.out, /==== \[io\] release=missririca@2\.0\.6\+ota\.0\.2/);
		assert.match(all.out, /==== \[2026\.11\.1\] release=missririca@2\.0\.6\+ota\.0\.2/);
	} finally {
		server.close();
		rmSync(work, { recursive: true, force: true });
	}
});
