// 作った variant を、実際のサーバーに visitor（未ログイン）で開いて確かめる。Plan 0010 項目 5。
// worktree の www/ を dev-server で配り、Chrome（playwright-core の channel: 'chrome'）で開く。確かめること:
//   - 画面の描画先（#misskey_app / #cherrypick_app）に中身ができる
//   - 起動エラーの画面（「読み込みに失敗しました」・シェルの救済画面）が出ない
//   - 期待した variant（/vite/<flavor>/）の素材を読んでいる
// サーバーには GET と公開の API（/api/meta など）しか送らない（ログインしない）
/* global document, sessionStorage -- page.evaluate・addInitScript の中はブラウザで動く */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { CHROME_PATH } from './preflight.mjs';

const VISITOR_KEY = 'ririca:instanceUrl';

function freePort() {
	return new Promise((resolve, reject) => {
		const srv = createServer();
		srv.listen(0, '127.0.0.1', () => {
			const { port } = srv.address();
			srv.close(() => resolve(port));
		});
		srv.on('error', reject);
	});
}

async function waitForServer(url, timeoutMs = 15_000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
			if (res.ok) return true;
		} catch { /* まだ */ }
		await new Promise((r) => setTimeout(r, 300));
	}
	return false;
}

/**
 * @param {string} wt worktree（www/ を組み済み）
 * @param {Array<{ flavor: string, host: string }>} checks
 * @returns {Promise<Array<{ flavor: string, host: string, ok: boolean, detail: string }>>}
 */
export async function visitorCheck(wt, checks, { timeoutMs = 60_000 } = {}) {
	if (checks.length === 0) return [];
	let chromium;
	try {
		({ chromium } = await import('playwright-core'));
	} catch (err) {
		return checks.map((c) => ({ ...c, ok: false, detail: `playwright-core を読めない: ${err?.message ?? err}` }));
	}
	const port = await freePort();
	const server = spawn(process.execPath, [join(wt, 'script', 'dev-server.mjs'), String(port)], { cwd: wt, stdio: 'ignore' });
	const results = [];
	let browser = null;
	try {
		if (!(await waitForServer(`http://localhost:${port}/`))) return checks.map((c) => ({ ...c, ok: false, detail: 'dev-server が起動しない' }));
		browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
		for (const c of checks) {
			const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
			const page = await context.newPage();
			const viteRequests = new Set();
			const errors = [];
			page.on('request', (req) => {
				const m = /\/vite\/([^/]+)\//.exec(new URL(req.url()).pathname);
				if (m != null) viteRequests.add(m[1]);
			});
			page.on('pageerror', (err) => errors.push(String(err?.message ?? err).slice(0, 200)));
			await context.addInitScript(([key, value]) => {
				try { sessionStorage.setItem(key, value); } catch { /* 無視 */ }
			}, [VISITOR_KEY, `https://${c.host}`]);
			let ok = false;
			let detail = '';
			try {
				await page.goto(`http://localhost:${port}/`, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
				await page.waitForFunction(() => {
					const el = document.getElementById('misskey_app') ?? document.getElementById('cherrypick_app');
					const text = document.body?.innerText ?? '';
					return (el != null && el.children.length > 0) || text.includes('読み込みに失敗しました');
				}, null, { timeout: timeoutMs });
				const state = await page.evaluate(() => {
					const el = document.getElementById('misskey_app') ?? document.getElementById('cherrypick_app');
					return { mounted: el != null && el.children.length > 0, failed: (document.body?.innerText ?? '').includes('読み込みに失敗しました') };
				});
				if (state.failed) detail = '起動エラーの画面が出た';
				else if (!viteRequests.has(c.flavor)) detail = `期待した variant（${c.flavor}）ではなく ${[...viteRequests].join('・') || '何も'} を読んだ`;
				else if (!state.mounted) detail = '画面が描かれない';
				else ok = true;
			} catch (err) {
				detail = `${String(err?.message ?? err).split('\n')[0]}（読んだ variant: ${[...viteRequests].join('・') || 'なし'}）`;
			}
			if (!ok && errors.length > 0) detail += `／ページのエラー: ${errors.slice(0, 2).join(' | ')}`;
			results.push({ ...c, ok, detail: ok ? `/vite/${c.flavor}/ で開いた` : detail });
			await context.close();
		}
	} finally {
		await browser?.close().catch(() => {});
		server.kill('SIGTERM');
	}
	return results;
}
