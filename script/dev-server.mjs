// www/ をそのまま配信する開発用静的サーバ。
// capacitor.config.json の server.url と組み合わせて、ネイティブ再ビルドなしで
// シェル（src/shell → npm run build:shell）の変更をアプリで確認するために使う。
// 使い方: node script/dev-server.mjs [port]   （既定 4780。4747 は magia serve が掴むので避ける）
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize, extname, sep } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

const wwwDir = normalize(join(fileURLToPath(new URL('..', import.meta.url)), 'www'));
const wwwPrefix = wwwDir.endsWith(sep) ? wwwDir : `${wwwDir}${sep}`;
const port = Number(process.argv[2] ?? 4780);

const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.webp': 'image/webp',
	'.woff2': 'font/woff2',
	'.woff': 'font/woff',
	'.map': 'application/json',
	'.txt': 'text/plain; charset=utf-8',
};

createServer(async (req, res) => {
	let pathname = '';
	try {
		const url = new URL(req.url, 'http://localhost');
		pathname = decodeURIComponent(url.pathname);
		if (pathname.endsWith('/')) pathname += 'index.html';
		const filePath = normalize(join(wwwDir, pathname));
		if (filePath !== wwwDir && !filePath.startsWith(wwwPrefix)) {
			res.writeHead(403).end();
			return;
		}
		const body = await readFile(filePath);
		res.writeHead(200, {
			'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream',
			// 開発用途なのでキャッシュさせない（リロードで常に最新を取る）
			'Cache-Control': 'no-store',
		});
		res.end(body);
	} catch {
		// 拡張子なしのパスは SPA のルート（frontend の history ルーティング）として
		// index.html にフォールバックする（/settings/... の直接リロード用）
		if (extname(pathname) === '') {
			try {
				const index = await readFile(join(wwwDir, 'index.html'));
				res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
				res.end(index);
				return;
			} catch { /* index.html が無ければ 404 へ */ }
		}
		res.writeHead(404).end('not found');
	}
}).listen(port, () => {
	console.log(`dev-server: http://localhost:${port} で www/ を配信中`);
});
