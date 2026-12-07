// サーバーの欄の候補に使う、サーバーの一覧を取り直す（2026-12-07 オーナー方針）。
// 使い方: npm run update:server-list（= node script/fetch-server-list.mjs [--out <path>]）
//
// データ元は非公式のサーバー一覧 servers.misskey.ink（新規登録の案内先 SIGNUP_GUIDE_URL と同じサービス）。
// 端末からは問い合わせず、中継もしない。ここで取ってリポジトリにコミットし、シェルに同梱する
// （build-shell は src/shell/ をそのまま www へコピーするので、src/shell/data/ に置けば入る。
// ビルドを外部に依存させないため、build-shell からは取りに行かない）。
//
// 取り方: GET /api/v1/instances?limit=100&offset=N を順に（並列にしない）取る。
// 残すもの: is_alive かつ suspension_state === 'none' のサーバーの host・name・users_count・version だけ
// （説明文などの HTML は入れない）。ユーザー数の多い順に並べる。

/* global Buffer, fetch, setTimeout */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const API = 'https://servers.misskey.ink/api/v1/instances';
const PAGE = 100;
// 一覧が想定外に長くなったとき（応答の total の誤りなど）に止める上限
const MAX_PAGES = 100;
// 汎用の名前だけを名乗る（個人の情報を入れない）
const USER_AGENT = 'MissRirica-server-list/1.0';
// ページの間を少し空ける（相手の負荷を考えて）
const PAGE_INTERVAL_MS = 300;

function argValue(name) {
	const i = process.argv.indexOf(name);
	return i >= 0 ? process.argv[i + 1] : undefined;
}
const outPath = argValue('--out') != null
	? resolve(argValue('--out'))
	: join(repoRoot, 'src', 'shell', 'data', 'server-list.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 名前を画面に出せる形にする（タグ・制御文字を除き、空白をまとめ、前後の空白を除く） */
function cleanName(name) {
	if (typeof name !== 'string') return '';
	return name
		.replace(/<[^>]*>/g, '')
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u001f\u007f]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 80);
}

/** ホスト名らしいか（小文字にして返す。おかしなものは null） */
function cleanHost(host) {
	if (typeof host !== 'string') return null;
	const h = host.trim().toLowerCase();
	return /^[a-z0-9.-]+(:\d+)?$/.test(h) && h.includes('.') ? h : null;
}

async function fetchPage(offset) {
	const url = `${API}?limit=${PAGE}&offset=${offset}`;
	for (let attempt = 1; ; attempt++) {
		try {
			const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const json = await res.json();
			if (!Array.isArray(json?.items)) throw new Error('items がありません');
			return json;
		} catch (error) {
			if (attempt >= 3) throw new Error(`${url} を取れませんでした: ${error.message}`);
			await sleep(2000 * attempt);
		}
	}
}

const raw = [];
let total = null;
for (let page = 0; page < MAX_PAGES; page++) {
	const offset = page * PAGE;
	const json = await fetchPage(offset);
	if (typeof json.total === 'number') total = json.total;
	raw.push(...json.items);
	process.stdout.write(`\r${raw.length}${total != null ? ` / ${total}` : ''} 件`);
	if (json.items.length < PAGE || (total != null && raw.length >= total)) break;
	await sleep(PAGE_INTERVAL_MS);
}
process.stdout.write('\n');

const byHost = new Map();
for (const item of raw) {
	if (item?.is_alive !== true || item?.suspension_state !== 'none') continue;
	const h = cleanHost(item.host);
	if (h == null || byHost.has(h)) continue;
	const n = cleanName(item.name);
	const u = Number.isFinite(item.users_count) ? Math.max(0, Math.trunc(item.users_count)) : 0;
	const v = typeof item.version === 'string' ? item.version.slice(0, 64) : '';
	byHost.set(h, { h, n: n === '' ? h : n, u, v });
}
const servers = [...byHost.values()].sort((a, b) => b.u - a.u || a.h.localeCompare(b.h));
if (servers.length === 0) {
	console.error('有効なサーバーが 1 件もありません。書き込みをやめます');
	process.exit(1);
}

// 差分を読みやすくするため、サーバーは 1 行に 1 件で書く
const body = [
	'{',
	`"source":${JSON.stringify(API)},`,
	`"fetchedAt":${JSON.stringify(new Date().toISOString())},`,
	`"count":${servers.length},`,
	'"servers":[',
	servers.map((s) => JSON.stringify(s)).join(',\n'),
	']',
	'}',
	'',
].join('\n');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, body);
console.log(`${raw.length} 件中 ${servers.length} 件を ${outPath} に書きました（${(Buffer.byteLength(body) / 1024).toFixed(1)} KB）`);
