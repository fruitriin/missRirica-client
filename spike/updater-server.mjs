#!/usr/bin/env node
/* global process, Buffer, console, URL */
// [spike] Plan 0017 項目 1 の仮の更新サーバー。本実装ではない（spike/live-update ブランチのみ）。
//
// 使い方: node spike/updater-server.mjs <作業ディレクトリ>   （既定ポート 4790。PORT で変更）
//   作業ディレクトリ（scratchpad 推奨。コミットしない）:
//     state.json        … 今の指示 { action: 'none'|'update'|'reset', serve: '<bundle 名>', reloadNow?: bool }
//     bundles/<名>.json  … { version, overrides: { '<相対パス>': '<中身の文字列>' }, signed?: { checksumFor: {...} } }
//     access.log        … 全リクエストの記録（ファイル配信はバイト数つき）
//   バンドルの中身 = 同梱の public（プラットフォーム別）+ overrides。manifest には全ファイルを載せ、
//   ハッシュが同梱と同じファイルはアプリ側が同梱から取る（はず）→ 実際に取りに来たファイルを access.log で見る
//
// エンドポイント:
//   POST /updates          … getLatest() の問い合わせ（updateUrl）。state.serve のバンドルを manifest つきで返す
//   POST /updates/manifest_size … ダウンロード量の見積もり（未実装。404 を返す）
//   GET  /command          … シェルの spike-updater.js が起動時に読む指示
//   POST /log              … シェルからの記録
//   GET  /files/<bundle>/<path> … manifest の download_url
//   GET  /admin?action=..&serve=..&reloadNow=1 … 指示を変える（curl 用）
//   GET  /stats            … バンドルごとの配信バイト数・ファイル数
import { createServer } from 'node:http';
import { createCipheriv, createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const workDir = process.argv[2];
if (!workDir) {
	console.error('usage: node spike/updater-server.mjs <workDir>');
	process.exit(1);
}
const PORT = Number(process.env.PORT ?? 4790);
const BASE = `http://localhost:${PORT}`;
const PUBLIC_DIRS = {
	ios: join(repoRoot, 'ios', 'App', 'App', 'public'),
	android: join(repoRoot, 'android', 'app', 'src', 'main', 'assets', 'public'),
};
const SKIP = new Set(['ota-builtin-hashes.json']);

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

// 同梱の public のファイル一覧とハッシュ（ota-builtin-hashes.json があればそれを使う。無ければ全部ハッシュする）
const baseCache = {};
function baseFiles(platform) {
	if (baseCache[platform]) return baseCache[platform];
	const dir = PUBLIC_DIRS[platform];
	const table = join(dir, 'ota-builtin-hashes.json');
	let files = {};
	if (existsSync(table)) {
		const json = JSON.parse(readFileSync(table, 'utf8'));
		for (const [k, v] of Object.entries(json.files)) files[k] = typeof v === 'string' ? v : v.sha256;
	} else {
		const walk = (d) => {
			for (const e of readdirSync(d, { withFileTypes: true })) {
				const full = join(d, e.name);
				if (e.isDirectory()) walk(full);
				else if (e.isFile() && !SKIP.has(e.name)) files[relative(dir, full).split(sep).join('/')] = sha256(readFileSync(full));
			}
		};
		walk(dir);
	}
	baseCache[platform] = files;
	console.log(`[base] ${platform}: ${Object.keys(files).length} files`);
	return files;
}

function loadBundle(name) {
	return JSON.parse(readFileSync(join(workDir, 'bundles', `${name}.json`), 'utf8'));
}

function state() {
	try {
		return JSON.parse(readFileSync(join(workDir, 'state.json'), 'utf8'));
	} catch {
		return { action: 'none' };
	}
}

function manifestFor(name, platform) {
	const bundle = loadBundle(name);
	const files = { ...baseFiles(platform) };
	for (const [path, content] of Object.entries(bundle.overrides ?? {})) files[path] = sha256(Buffer.from(content));
	for (const path of bundle.remove ?? []) delete files[path];
	return Object.entries(files).map(([file_name, file_hash]) => ({
		file_name,
		// 署名つきのバンドルでは、file_hash を秘密鍵で暗号化したものに差し替える（bundles/<名>.json の signedHashes）
		file_hash: bundle.signedHashes?.[file_name] ?? file_hash,
		download_url: `${BASE}/files/${platform}/${encodeURIComponent(name)}/${file_name.split('/').map(encodeURIComponent).join('/')}`,
	}));
}

const stats = {};
function logLine(line) {
	appendFileSync(join(workDir, 'access.log'), `${new Date().toISOString()} ${line}\n`);
}

function readBody(req) {
	return new Promise((resolve) => {
		const chunks = [];
		req.on('data', (c) => chunks.push(c));
		req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
	});
}

function send(res, status, body, type = 'application/json') {
	const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
	res.writeHead(status, { 'Content-Type': type, 'Content-Length': buf.length, 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' });
	res.end(buf);
	return buf.length;
}

createServer(async (req, res) => {
	const url = new URL(req.url, BASE);
	if (req.method === 'OPTIONS') return send(res, 204, '');
	try {
		if (url.pathname === '/updates' && req.method === 'POST') {
			const body = JSON.parse((await readBody(req)) || '{}');
			const s = state();
			const platform = body.platform === 'android' ? 'android' : 'ios';
			logLine(`POST /updates platform=${platform} version_name=${body.version_name} version_build=${body.version_build} is_prod=${body.is_prod} serve=${s.serve}`);
			console.log('[updates] request keys:', Object.keys(body).join(','));
			if (!s.serve) return send(res, 200, { error: 'no_new_version_available', message: 'spike: nothing to serve' });
			const bundle = loadBundle(s.serve);
			const manifest = manifestFor(s.serve, platform);
			const payload = { version: bundle.version, manifest };
			if (bundle.sessionKey) payload.session_key = bundle.sessionKey;
			if (bundle.checksum) payload.checksum = bundle.checksum;
			if (bundle.url) payload.url = bundle.url;
			const n = send(res, 200, payload);
			logLine(`  -> version=${bundle.version} manifest=${manifest.length} entries response=${n} bytes`);
			return;
		}
		if (url.pathname === '/command') {
			const s = state();
			send(res, 200, { action: s.action ?? 'none', reloadNow: !!s.reloadNow });
			logLine(`GET /command -> ${s.action}`);
			return;
		}
		if (url.pathname === '/log' && req.method === 'POST') {
			const body = await readBody(req);
			logLine(`LOG ${body}`);
			console.log('[shell]', body.length > 600 ? `${body.slice(0, 600)}…` : body);
			return send(res, 204, '');
		}
		if (url.pathname.startsWith('/files/')) {
			const [, , platform, name, ...rest] = url.pathname.split('/');
			const path = rest.map(decodeURIComponent).join('/');
			const bundleName = decodeURIComponent(name);
			const bundle = loadBundle(bundleName);
			let buf;
			if (bundle.servedOverrides?.[path] != null) buf = Buffer.from(bundle.servedOverrides[path], bundle.servedOverridesEncoding ?? 'utf8');
			else if (bundle.overrides?.[path] != null) buf = Buffer.from(bundle.overrides[path]);
			else {
				const full = join(PUBLIC_DIRS[platform], path);
				if (!full.startsWith(PUBLIC_DIRS[platform]) || !existsSync(full) || !statSync(full).isFile()) {
					logLine(`GET ${url.pathname} 404`);
					return send(res, 404, 'not found', 'text/plain');
				}
				buf = readFileSync(full);
			}
			// 署名・暗号化したバンドル（spike/sign-bundle.mjs）は、配るときに AES-128-CBC で暗号化する
			if (bundle.aesKeyHex) {
				const c = createCipheriv('aes-128-cbc', Buffer.from(bundle.aesKeyHex, 'hex'), Buffer.from(bundle.ivHex, 'hex'));
				buf = Buffer.concat([c.update(buf), c.final()]);
			}
			// 改ざんの確認用: 配る途中で 1 バイト書き換える
			if (bundle.tamperFiles?.includes(path)) {
				buf = Buffer.from(buf);
				buf[0] ^= 0xff;
			}
			const n = send(res, 200, buf, 'application/octet-stream');
			stats[bundleName] ??= { files: 0, bytes: 0 };
			stats[bundleName].files += 1;
			stats[bundleName].bytes += n;
			logLine(`GET /files/${platform}/${bundleName}/${path} ${n} bytes`);
			return;
		}
		if (url.pathname === '/admin') {
			const s = state();
			for (const k of ['action', 'serve']) if (url.searchParams.has(k)) s[k] = url.searchParams.get(k);
			if (url.searchParams.has('reloadNow')) s.reloadNow = url.searchParams.get('reloadNow') === '1';
			writeFileSync(join(workDir, 'state.json'), JSON.stringify(s, null, 2));
			logLine(`ADMIN ${JSON.stringify(s)}`);
			return send(res, 200, s);
		}
		if (url.pathname === '/stats') return send(res, 200, stats);
		logLine(`${req.method} ${url.pathname} 404`);
		return send(res, 404, { error: 'not_found' });
	} catch (e) {
		logLine(`ERROR ${req.method} ${url.pathname} ${e?.stack ?? e}`);
		return send(res, 500, { error: 'server_error', message: String(e) });
	}
}).listen(PORT, () => console.log(`[spike updater] ${BASE} workDir=${workDir}`));
