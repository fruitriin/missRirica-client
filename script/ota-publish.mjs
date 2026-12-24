// ライブアップデートの配信と運用。更新サーバーは updater/（Cloudflare Workers + R2 + KV）。
//
// 使い方（共通: --local は wrangler dev の http://localhost:8787、--remote は本番、--server <URL> で任意。
//         管理 API のトークンは環境変数 OTA_ADMIN_TOKEN、無ければ ~/.keystores/missririca-ota/admin-token を読む）
//   ふだんの配信は環境変数なしで `node script/ota-publish.mjs publish --remote --native <版> --promote --sentry` だけで動く
//   （トークンと鍵は既定の場所 ~/.keystores/missririca-ota/ から読む。値は出力しない）
//   node script/ota-publish.mjs publish --local|--remote [--key-dir <dir>] [--promote] [--variants a,b] [--native 2.0.1]
//                                       [--version <版名>] [--shell | --variants-only] [--dry-run] [--sentry]
//       1. build-shell で .ota/staging/ に全 variant 入りの www を組み（updater.url = サーバー）、シェルの指紋を求めて版名を決める
//          （下の「版名」。決めた版名を ririca-assets.json の shellVersion に書き、フォーク・バージョンの更新ログを足す）
//       2. シェルと variant ごとにファイルを分けてハッシュを取り、署名する（鍵は --key-dir か OTA_KEY_DIR、
//          どちらも無ければ ~/.keystores/missririca-ota/（ota-private.pem があるとき）。
//          script/ota-keygen.mjs が作ったもの。署名は .ota/cache/ に覚え、次からは新しいファイルだけ署名する）
//       3. R2 に無いファイルだけを上げ、manifest の断片と版のメタデータを登録する（既定は beta。--promote で production）
//       4. Sentry のソースマップを版名の release で上げる手順を表示する（既定は送らない。--sentry で送る）
//       --dry-run は 1〜2 と大きさの集計だけを行い、サーバーには何も送らない
//   node script/ota-publish.mjs promote <版名> --local|--remote    … beta の版を production にも出す
//   node script/ota-publish.mjs withdraw <版名> --local|--remote   … 版を取り下げる（端末は前の版か同梱へ戻る）
//   node script/ota-publish.mjs restore <版名> --local|--remote    … 取り下げを戻す
//   node script/ota-publish.mjs list [--native 2.0.1] --local|--remote
//   node script/ota-publish.mjs config --local|--remote [--pause|--resume] [--hold ios:23] [--unhold ios:23]
//                                       [--beta ios:24] [--unbeta ios:24] [--store ios:2.0.3] [--unstore ios]
//       … 緊急停止（全停止）・審査中のビルド（配らない）・beta のビルド（TestFlight / App Distribution）・
//         ストアで公開中の最新版（それより古い版の端末に「ストアの更新もあります」と知らせる。完全公開にしてから設定する）
//
// 版名: <ストアの版>+ota.<n>.<m>（例 2.0.6+ota.3.2。2026-12-18 から、Plan 0024）。ストアの版は package.json の version（--native で指定）。
//   n はシェル（MissRirica 自身のコード）の更新、m は同じシェルの上でのフォーク・バージョン（variant）の更新の番号。
//   シェルが変わったかは、シェルの指紋（script/lib/shell-hash.mjs）を直前の release の shell.hash と比べて自動で決める
//   （同じストアの版に新しい形の release が無ければ、ストアのビルドのときの記録 script/store-shell-hashes.json と比べ、
//   同じなら n = 0。決め方は script/lib/ota-numbering.mjs）。--shell（n を上げる）/ --variants-only（m を上げる）で上書きできる。
//   決めた版名と理由は出力に出る。端末は n が変わったときだけ「アプリを更新しました」と知らせる（src/shell/ota-version.js）
//   古い形 <ストアの版>+ota.<YYYYMMDD>.<連番>（2026-12-17 まで）は更新サーバーに残っており、新しい形はそれより新しいと扱われる。
// フォーク・バージョンの更新ログ: 直前の release（取り下げたものを除く）の variant の版・断片と今回を比べ、
//   script/variant-changelog.json に自動で足す（登録できたあとに書く。CHANGELOG.md には書かない）。この記録はコミットする
// バンドルはストアの版ごとに出す（プラグインは版の major.minor.patch がネイティブの版より小さいものを拒む）
//
// 注意: 管理 API は版の一覧・設定を読んでから書くので、このスクリプトを同時に 2 つ動かさないこと（運用は 1 人の前提）
//
// ファイルの配り先（manifest の download_url）は 1 本だけ: https://ririca-cdn.riinswork.space/files/<keyId>/<sha256>
// （R2 のカスタムドメイン。ゾーン riinswork.space の Cache Rule で /files/* をエッジに 1 年キャッシュする。2026-12-16）。
// 更新サーバー（Worker）の /files/<sha>?k= や r2.dev の公開 URL など、R2 から毎回取る経路では組まない
// （キャッシュされず遅く、取得の後半で失敗しやすい。MISSRIRICA-5G の調査で判明）。--cdn・--no-cdn は廃止した。
// 例外は --local（wrangler dev。手元には CDN が無いので Worker の /files を使う）だけ

import { createCipheriv, createHash, privateEncrypt, constants } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { defaultOtaDir, publicKeyFingerprint, resolveAdminToken, resolveKeyDir } from './lib/ota-keys.mjs';
import { signRules } from './lib/rules-signing.mjs';
import { checkChangelogHeading, decideNextOtaVersion } from './lib/ota-numbering.mjs';
import { computeShellHash, storeShellHashInfo } from './lib/shell-hash.mjs';
import { addVariantChangelogEntry, diffVariants, normalizeVariantChangelog, variantChangelogForShell, variantSummary } from './lib/variant-changelog.mjs';
import { compareOtaVersions, parseOtaVersion } from '../src/shell/ota-version.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const PRODUCTION_URL = 'https://ririca.riinswork.space';
const PRODUCTION_CDN_URL = 'https://ririca-cdn.riinswork.space';
const LOCAL_URL = 'http://localhost:8787';
const otaDir = join(repoRoot, '.ota');

const [command, ...rest] = process.argv.slice(2);
const { values: cli, positionals: positional } = parseArgs({
	args: rest,
	options: {
		local: { type: 'boolean', default: false },
		remote: { type: 'boolean', default: false },
		server: { type: 'string' },
		'key-dir': { type: 'string' },
		promote: { type: 'boolean', default: false },
		variants: { type: 'string' },
		native: { type: 'string', multiple: true },
		version: { type: 'string' },
		shell: { type: 'boolean', default: false },
		'variants-only': { type: 'boolean', default: false },
		'dry-run': { type: 'boolean', default: false },
		sentry: { type: 'boolean', default: false },
		plain: { type: 'boolean', default: false },
		pause: { type: 'boolean', default: false },
		resume: { type: 'boolean', default: false },
		hold: { type: 'string', multiple: true },
		unhold: { type: 'string', multiple: true },
		beta: { type: 'string', multiple: true },
		unbeta: { type: 'string', multiple: true },
		store: { type: 'string', multiple: true },
		unstore: { type: 'string', multiple: true },
	},
	allowPositionals: true,
	strict: true,
});
const flag = (name) => Boolean(cli[name.replace(/^--/, '')]);
const value = (name) => {
	const v = cli[name.replace(/^--/, '')];
	return Array.isArray(v) ? v.at(-1) : v;
};
const values = (name) => {
	const v = cli[name.replace(/^--/, '')];
	return Array.isArray(v) ? v : (v != null ? [v] : []);
};

function fail(message) {
	console.error(message);
	process.exit(1);
}

/** 同時実行で KV の版一覧・設定が競合しないようロックファイルを取る（一時ファイル＋linkSync で原子的に作成） */
function withPublishLock(fn) {
	mkdirSync(otaDir, { recursive: true });
	const lockPath = join(otaDir, '.publish.lock');
	const tmpLock = join(otaDir, `.publish.lock.${process.pid}.tmp`);
	const tryAcquire = () => {
		writeFileSync(tmpLock, `${process.pid}\n${new Date().toISOString()}\n`);
		try {
			linkSync(tmpLock, lockPath);
		} finally {
			try { unlinkSync(tmpLock); } catch { /* ignore */ }
		}
	};
	try {
		tryAcquire();
	} catch (err) {
		if (err?.code !== 'EEXIST') throw err;
		// 既存ロックの PID が読めない（空・破損等）場合は誤削除せず止める。明確に終了済み PID のときだけ回収する
		let content = '';
		try { content = readFileSync(lockPath, 'utf-8'); } catch { content = ''; }
		const pidStr = content.split('\n')[0]?.trim() ?? '';
		if (!/^\d+$/.test(pidStr)) {
			fail(`既存のロックファイル ${lockPath} を確認できません。他プロセスが動いていないか確認してください`);
		}
		const pid = Number(pidStr);
		let alive = false;
		try { process.kill(pid, 0); alive = true; } catch { alive = false; }
		if (alive) fail(`別の ota-publish.mjs（PID ${pid}）が実行中です。完了を待ってから実行してください`);
		rmSync(lockPath, { force: true });
		tryAcquire();
	}
	let released = false;
	const release = () => {
		if (released) return;
		released = true;
		try { rmSync(lockPath, { force: true }); } catch { /* ignore */ }
	};
	// fail() の process.exit(1) は finally を通らないため exit イベントでも確実に解放する
	process.once('exit', release);
	return Promise.resolve().then(fn).finally(() => {
		process.off('exit', release);
		release();
	});
}

function writeJsonAtomic(filePath, data) {
	const tmp = `${filePath}.${process.pid}.tmp`;
	writeFileSync(tmp, typeof data === 'string' ? data : JSON.stringify(data));
	renameSync(tmp, filePath);
}

function serverUrl() {
	if (value('--server') != null) return value('--server').replace(/\/$/, '');
	if (flag('--remote')) return PRODUCTION_URL;
	if (flag('--local')) return LOCAL_URL;
	return fail('送り先を --local（wrangler dev）か --remote（本番）か --server <URL> で指定してください');
}

/** 手元の wrangler dev（http の localhost 系）か。ここだけは CDN が無いので Worker の /files を使う */
const isLocalServer = (base) => {
	try {
		const { protocol, hostname } = new URL(base);
		return protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname.endsWith('.localhost'));
	} catch {
		return false;
	}
};

/**
 * manifest の download_url の組み立て方を決める。本番（と手元以外のサーバー）は必ず CDN（キャッシュされる 1 本）。
 * R2 から毎回取る経路（Worker の /files?k=・r2.dev）で組める抜け道は作らない（先祖返りの防止）
 */
function fileUrlBuilder(base) {
	if (isLocalServer(base)) return (keyId, sha) => `${base}/files/${sha}?k=${keyId}`;
	return (keyId, sha) => `${PRODUCTION_CDN_URL}/files/${keyId}/${sha}`;
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
// 大きさ 0 のファイルは改行 1 文字にして配る（MISSRIRICA-6A）。プラグインは復号した結果が空だと失敗にする
// （iOS CryptoCipher.decryptPreparedFile「Empty decrypted data」・Android も同じ）ので、空の CSS が 1 つあるだけで
// その variant を含む取得が毎回 integrity で落ちる。CSS・JS などのテキストは改行 1 文字でも意味が変わらない
const readPayload = (abs) => {
	const buf = readFileSync(abs);
	return buf.length === 0 ? Buffer.from('\n') : buf;
};

async function admin(method, path, body, contentType = 'application/json') {
	const token = resolveAdminToken();
	if (token == null) fail(`更新サーバーの管理 API のトークンがありません（環境変数 OTA_ADMIN_TOKEN か ${join(defaultOtaDir(), 'admin-token')} に置いてください）`);
	const headers = { Authorization: `Bearer ${token}` };
	let payload = body;
	if (body !== undefined && typeof body !== 'string' && !Buffer.isBuffer(body)) payload = JSON.stringify(body);
	if (body !== undefined) headers['Content-Type'] = contentType;
	for (let attempt = 1; ; attempt++) {
		try {
			const res = await fetch(`${serverUrl()}${path}`, { method, headers, body: payload });
			const text = await res.text();
			if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${text.slice(0, 300)}`);
			return text === '' ? null : JSON.parse(text);
		} catch (error) {
			// 4xx は直らないのでやり直さない
			if (attempt >= 3 || /→ 4\d\d /.test(String(error.message))) throw error;
			await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
		}
	}
}

/** 並列数を絞って順に処理する */
async function forEachLimit(items, limit, fn) {
	let next = 0;
	const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (next < items.length) {
			const item = items[next++];
			await fn(item);
		}
	});
	await Promise.all(workers);
}

// ---- 鍵と署名 -----------------------------------------------------------------

function loadKeys() {
	if (flag('--plain')) {
		if (flag('--remote')) fail('--plain（暗号化なし）は手元の確認用です。本番（--remote）には使えません');
		return { keyId: 'plain', privateKey: null, aesKey: null, iv: null, sessionKey: null, fingerprint: 'plain' };
	}
	const keyDir = resolveKeyDir({ flagValue: value('--key-dir') });
	if (keyDir == null) fail(`署名鍵のディレクトリを --key-dir か OTA_KEY_DIR で指定するか、${defaultOtaDir()} に置いてください（script/ota-keygen.mjs が作ったもの）`);
	const privateKey = readFileSync(join(keyDir, 'ota-private.pem'), 'utf-8');
	const session = JSON.parse(readFileSync(join(keyDir, 'ota-session.json'), 'utf-8'));
	// 配信の鍵とアプリに入る公開鍵が違うと、配った版はすべて署名の検証で拒まれる。上げる前に止める
	const fingerprint = publicKeyFingerprint(readFileSync(join(keyDir, 'ota-public.pem'), 'utf-8'));
	const appKey = JSON.parse(readFileSync(join(repoRoot, 'capacitor.config.json'), 'utf-8')).plugins?.CapacitorUpdater?.publicKey ?? '';
	if (publicKeyFingerprint(appKey) !== fingerprint) {
		fail(`鍵が合いません: ${keyDir} の公開鍵と capacitor.config.json の publicKey が違います（配った版はアプリに拒まれます）`);
	}
	if (flag('--remote')) {
		const releaseKeys = JSON.parse(readFileSync(join(repoRoot, 'script', 'ota-release-keys.json'), 'utf-8')).fingerprints ?? [];
		if (!releaseKeys.includes(fingerprint)) {
			fail(`本番の鍵として登録されていない鍵です（指紋 ${fingerprint}）。本番には script/ota-release-keys.json に載せた鍵だけで配信します`);
		}
	}
	const aesKey = Buffer.from(session.aesKeyHex, 'hex');
	const iv = Buffer.from(session.ivHex, 'hex');
	// @capgo/capacitor-updater 9 の形式: base64(IV) + ':' + base64(privateEncrypt(秘密鍵, AES の鍵))（PKCS#1 v1.5）
	const sessionKey = `${iv.toString('base64')}:${privateEncrypt({ key: privateKey, padding: constants.RSA_PKCS1_PADDING }, aesKey).toString('base64')}`;
	return { keyId: session.keyId, privateKey, aesKey, iv, sessionKey, fingerprint };
}

function encrypt(keys, plain) {
	if (keys.aesKey == null) return plain;
	const cipher = createCipheriv('aes-128-cbc', keys.aesKey, keys.iv);
	return Buffer.concat([cipher.update(plain), cipher.final()]);
}

// ---- publish ------------------------------------------------------------------

function walkFiles(root) {
	const out = [];
	const walk = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = join(dir, entry.name);
			// シンボリックリンクは黙って飛ばさずに止める。2.0.6+ota.2.1 は www の client-assets がリンクで、素材が丸ごと manifest から落ちた
			if (entry.isSymbolicLink()) fail(`組んだ www にシンボリックリンクがあります（${relative(root, full)}）。中身が manifest に入らないので配れません`);
			if (entry.isDirectory()) walk(full);
			else if (entry.isFile() && entry.name !== '.DS_Store' && !entry.name.startsWith('._') && entry.name !== 'ota-builtin-hashes.json') {
				out.push(relative(root, full).split(sep).join('/'));
			}
		}
	};
	walk(root);
	return out.sort();
}

function today() {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const storeShellHashesPath = join(repoRoot, 'script', 'store-shell-hashes.json');
const variantChangelogPath = join(repoRoot, 'script', 'variant-changelog.json');

/**
 * そのストアの版向けに登録済みの release（採番とフォーク・バージョンの更新ログに使う）。
 * --dry-run で管理 API のトークンが無ければ空として扱う（サーバーに触らない確かめのため）
 */
async function listReleases(native, dryRun) {
	if (dryRun && resolveAdminToken() == null) {
		console.warn('警告: 管理 API のトークンが無いので、登録済みの版を読まずに版名を決めます（--dry-run）');
		return [];
	}
	const { releases } = await admin('GET', `/admin/releases?native=${native}`);
	// 古い更新サーバー（Plan 0024 の前）は一覧にシェルの指紋を載せない。新しい形の版名も受け付けないので、先にデプロイが要る
	if (releases.length > 0 && releases.some((r) => !Object.hasOwn(r, 'shellHash'))) {
		const message = '更新サーバーが古いままです（版の一覧にシェルの指紋 shellHash がありません）。updater をデプロイしてから配信してください';
		if (dryRun) console.warn(`警告: ${message}`);
		else fail(message);
	}
	return releases;
}

/** 版名を決める（--version があればそれ。無ければシェルの指紋から採番する。script/lib/ota-numbering.mjs） */
function decideVersion(native, releases, shellHash) {
	if (flag('--shell') && flag('--variants-only')) fail('--shell と --variants-only は一緒に使えません');
	if (value('--version') != null) {
		const version = value('--version');
		const parsed = parseOtaVersion(version);
		if (parsed?.form === 'date') fail(`古い形の版名（<ストアの版>+ota.<日付>.<連番>）はもう登録しません: ${version}（<ストアの版>+ota.<n>.<m> の形で指定してください）`);
		if (parsed == null || parsed.form !== 'rev' || parsed.native !== native) fail(`版名の形が違います: ${version}（<ストアの版>+ota.<n>.<m> の形で、ストアの版は ${native}）`);
		// シェルの更新かは、同じ n の版がすでにあるかで決める（CHANGELOG の見出しの確かめに使う）
		const sameN = releases.some((r) => { const p = parseOtaVersion(r.version); return p?.form === 'rev' && p.n === parsed.n; });
		return { version, n: parsed.n, m: parsed.m, shellChanged: parsed.n > 0 && !sameN, reason: '指定（--version）', previous: null };
	}
	const storeRecord = existsSync(storeShellHashesPath) ? JSON.parse(readFileSync(storeShellHashesPath, 'utf-8')) : null;
	const store = storeShellHashInfo(storeRecord, native);
	return decideNextOtaVersion({
		native,
		releases,
		shellHash,
		storeShellHash: store.hash,
		storeShellUnusable: store.unusable,
		override: flag('--shell') ? 'shell' : flag('--variants-only') ? 'variants' : null,
	});
}

const mb = (n) => `${(n / 1024 / 1024).toFixed(1)}MB`;

/** R2 に既に存在するハッシュ一覧を取得する。新 API（GET /admin/files/list）を優先し、旧サーバーなら POST /admin/files/missing を並列で呼ぶ */
async function findMissingHashes(keyId, allHashes) {
	try {
		const existing = new Set();
		let cursor = null;
		do {
			const qs = cursor != null ? `?keyId=${encodeURIComponent(keyId)}&cursor=${encodeURIComponent(cursor)}` : `?keyId=${encodeURIComponent(keyId)}`;
			const page = await admin('GET', `/admin/files/list${qs}`);
			for (const h of page.hashes ?? []) existing.add(h);
			cursor = page.cursor ?? null;
		} while (cursor != null);
		return allHashes.filter((h) => !existing.has(h));
	} catch (err) {
		// 旧デプロイの updater（/admin/files/list 未対応）では 404 が返るため /admin/files/missing へフォールバック
		if (!/→ 404 /.test(String(err?.message))) throw err;
		const chunks = [];
		for (let i = 0; i < allHashes.length; i += 200) chunks.push(allHashes.slice(i, i + 200));
		const missing = [];
		await forEachLimit(chunks, 8, async (hashes) => {
			const res = await admin('POST', '/admin/files/missing', { keyId, hashes });
			missing.push(...res.missing);
		});
		return missing;
	}
}

async function publishOneNative(native, { dryRun, base, fileUrl, keys, cache, cachePath, uploadedShas, uploadedParts, sentryFailures, variantLog }) {
	// 1. 全 variant 入りの www を組む（ソースマップは --sentry 時だけ生成し、.ota/sourcemaps へ分けて出力）。
	//    版名はシェルの指紋から決めるので、ここでは仮の版名で組み、決めたあとで ririca-assets.json を書き直す
	const staging = join(otaDir, 'staging');
	const otaSourcemapsDir = join(otaDir, 'sourcemaps');
	const buildArgs = [join(repoRoot, 'script', 'build-shell.mjs'), '--out', staging, '--shell-version', `${native}+ota.pending`];
	if (flag('--sentry')) buildArgs.push('--sourcemaps', '--sourcemaps-dir', otaSourcemapsDir);
	if (value('--variants') != null) buildArgs.push('--variants', value('--variants'));
	const built = spawnSync(process.execPath, buildArgs, { stdio: 'inherit', env: { ...process.env, RIRICA_UPDATER_URL: base } });
	if (built.status !== 0) fail('build-shell に失敗しました');
	const assetsPath = join(staging, 'ririca-assets.json');
	const assets = JSON.parse(readFileSync(assetsPath, 'utf-8'));
	if (assets.updater?.url !== base) fail('組んだ ririca-assets.json の更新サーバーの URL が合いません');

	// 2. 版名を決める（シェルの指紋を直前の release と比べる。Plan 0024）
	const { hash: shellHash } = computeShellHash(staging);
	const releases = await listReleases(native, dryRun);
	const decided = decideVersion(native, releases, shellHash);
	const version = decided.version;
	console.log(`版 ${version}（ストアの版 ${native}、鍵 ${keys.keyId}、送り先 ${dryRun ? '（--dry-run: 送らない）' : base}、ファイル ${fileUrl(keys.keyId, '<sha256>')}）`);
	console.log(`  採番: ${decided.reason}（シェルの指紋 ${shellHash.slice(0, 16)}…${decided.previous != null ? `、直前の版 ${decided.previous}` : ''}）`);
	if (releases.some((r) => r.version === version)) fail(`版 ${version} はもう登録されています`);
	// シェルの更新なら、CHANGELOG.md にその n の見出しが要る（無いと「アプリを更新しました」の「›」が当たらない）。ファイルを上げる前に止める
	const changelogCheck = checkChangelogHeading(readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf-8'), decided);
	if (!changelogCheck.ok) {
		const message = `シェルの更新ですが、CHANGELOG.md に「${changelogCheck.heading}」の見出しがありません。`
			+ '見出しと箇条を書いてから組み直してください（同じ n を複数のストアの版に配るときは「 / 」で並べる）';
		if (dryRun) console.warn(`警告: ${message}`);
		else fail(message);
	}
	assets.shellVersion = version;
	writeJsonAtomic(assetsPath, JSON.stringify(assets, null, '\t'));

	// 3. ハッシュと署名（署名は平文の sha256 ごとに覚えておく。鍵と IV が固定なので結果は毎回同じ）。
	//    フォーク・バージョンの更新ログ（changelog-variants.json）は variant の断片が決まってから書くので、あとで足す
	const LATE_SHELL_FILES = ['changelog-variants.json'];
	const LANG_DIR_RE = /^vite\/[^/]+\/([a-z]{2,3}-[A-Z]{2,3})\//;
	const groups = { shell: [] };
	const variantCommonGroups = {};
	const variantLangGroups = {};
	const files = new Map(); // sha → 絶対パス（上げるときに読む）
	const freshEncrypted = new Map(); // 今回新しく暗号化した分は二重暗号化を避けて再利用する
	let signedNow = 0;
	const started = Date.now();
	const unknownDirs = new Set();
	const addFile = (path) => {
		const m = /^vite\/([^/]+)\//.exec(path);
		const group = m != null ? m[1] : 'shell';
		// ririca-assets.json に載っていない vite/<名前>/ は、シェルが使わないので上げない
		if (group !== 'shell' && assets.variants?.[group] == null) {
			unknownDirs.add(group);
			return;
		}
		const abs = join(staging, path);
		const plain = readPayload(abs);
		const sha = sha256(plain);
		let fileHash = cache[sha];
		if (fileHash == null) {
			const cipher = encrypt(keys, plain);
			if (keys.privateKey == null) {
				fileHash = sha;
			} else {
				const payload = Buffer.concat([Buffer.from(sha, 'hex'), createHash('sha256').update(cipher).digest()]);
				fileHash = privateEncrypt({ key: keys.privateKey, padding: constants.RSA_PKCS1_PADDING }, payload).toString('hex');
			}
			cache[sha] = fileHash;
			if (!dryRun && freshEncrypted.size < 2000) freshEncrypted.set(sha, cipher);
			signedNow++;
		}
		files.set(sha, abs);
		const downloadUrl = fileUrl(keys.keyId, sha);
		const entry = { file_name: path, file_hash: fileHash, download_url: downloadUrl, file_size: plain.length, sha };
		(groups[group] ??= []).push(entry);
		if (group !== 'shell') {
			const langMatch = LANG_DIR_RE.exec(path);
			if (langMatch != null) {
				const lang = langMatch[1];
				((variantLangGroups[group] ??= {})[lang] ??= []).push(entry);
			} else {
				(variantCommonGroups[group] ??= []).push(entry);
			}
		}
	};
	const stagedFiles = walkFiles(staging);
	// 素材（効果音・バブルゲームなど）が入っていない www は配らない。シェルの指紋は client-assets を除くので、欠けても版名では気付けない
	if (!stagedFiles.some((p) => p.startsWith('client-assets/sounds/')) || !stagedFiles.some((p) => p.startsWith('client-assets/drop-and-fusion/'))) {
		fail('組んだ www に client-assets（効果音・バブルゲームの素材）がありません。npm run build:shell を確かめてください');
	}
	for (const path of stagedFiles) {
		if (!LATE_SHELL_FILES.includes(path)) addFile(path);
	}
	for (const dir of unknownDirs) console.warn(`警告: vite/${dir}/ は ririca-assets.json の variants に無いので上げません`);
	console.log(`ファイル ${files.size} 種（新しく署名 ${signedNow} 件、${((Date.now() - started) / 1000).toFixed(1)} 秒）`);

	const buildPart = (entries) => {
		const text = entries.map(({ file_name, file_hash, download_url, file_size }) => JSON.stringify({ file_name, file_hash, download_url, file_size })).join(',');
		return { text, sha: sha256(text), files: entries.length, bytes: entries.reduce((n, e) => n + e.file_size, 0) };
	};
	const parts = {};
	const allPartsBySha = new Map();
	const registerPart = (part) => {
		allPartsBySha.set(part.sha, part);
		return part;
	};
	for (const [name, entries] of Object.entries(groups)) {
		if (name !== 'shell') parts[name] = registerPart(buildPart(entries));
	}
	const variantNames = Object.keys(assets.variants);
	for (const name of variantNames) if (parts[name] == null) fail(`variant ${name} のファイルがありません`);

	// フォーク・バージョンの更新ログ: 直前の release（取り下げたものを除く）の variant と今回を比べる。
	// 直前の release が無い（ストアの版の最初の OTA）か一覧に variant の情報が無ければ、記録の snapshot（最後に配った版）と比べる
	const nextVariants = Object.fromEntries(variantNames.map((name) => [name, { version: assets.variants[name].version, part: parts[name].sha }]));
	const previousRelease = releases
		.filter((r) => !r.withdrawn && r.variantInfo != null)
		.sort((a, b) => compareOtaVersions(a.version, b.version))
		.at(-1) ?? null;
	const baseVariants = previousRelease != null ? variantSummary(previousRelease.variantInfo) : variantLog.current.snapshot?.variants ?? null;
	const variantChanges = baseVariants == null ? [] : diffVariants(baseVariants, nextVariants);
	if (baseVariants == null) {
		console.warn('警告: 比べる前の版が無いので、フォーク・バージョンの更新ログには足しません');
	} else {
		const from = previousRelease?.version ?? `記録 ${variantLog.current.snapshot?.versions?.join('・') ?? ''}`;
		console.log(`  フォーク・バージョンの更新（${from} から）: ${variantChanges.length === 0 ? 'なし' : variantChanges.map((c) => `${c.variant} ${c.change}`).join('、')}`);
	}
	const nextVariantLog = addVariantChangelogEntry(variantLog.current, { version, date: today(), changes: variantChanges, variants: nextVariants });
	writeJsonAtomic(join(staging, 'changelog-variants.json'), JSON.stringify(variantChangelogForShell(nextVariantLog)));
	for (const path of LATE_SHELL_FILES) addFile(path);
	writeJsonAtomic(cachePath, cache);
	groups.shell.sort((a, b) => (a.file_name < b.file_name ? -1 : a.file_name > b.file_name ? 1 : 0));
	parts.shell = registerPart(buildPart(groups.shell));
	const variantSplitMeta = {};
	for (const name of variantNames) {
		const langMap = variantLangGroups[name];
		const langKeys = langMap != null ? Object.keys(langMap).sort() : [];
		if (langKeys.length === 0) continue;
		const commonEntries = variantCommonGroups[name] ?? [];
		const commonPartObj = commonEntries.length > 0 ? registerPart(buildPart(commonEntries)) : null;
		const langPartRefs = {};
		for (const lang of langKeys) {
			const lp = registerPart(buildPart(langMap[lang]));
			langPartRefs[lang] = { part: lp.sha, files: lp.files, bytes: lp.bytes };
		}
		variantSplitMeta[name] = {
			...(commonPartObj != null ? { commonPart: { part: commonPartObj.sha, files: commonPartObj.files, bytes: commonPartObj.bytes } } : {}),
			langParts: langPartRefs,
		};
	}
	console.log(`  shell: ${parts.shell.files} ファイル・${mb(parts.shell.bytes)}・manifest の断片 ${mb(parts.shell.text.length)}`);
	for (const name of variantNames) {
		const split = variantSplitMeta[name];
		const jaBytes = split?.langParts?.['ja-JP'] != null
			? (split.commonPart?.bytes ?? 0) + split.langParts['ja-JP'].bytes
			: null;
		const langNote = jaBytes != null ? `（ja-JP のみ ${mb(jaBytes)} / 言語: ${Object.keys(split.langParts).join(',')}）` : '';
		console.log(`  ${name}: ${parts[name].files} ファイル・${mb(parts[name].bytes)}・manifest の断片 ${mb(parts[name].text.length)}${langNote}`);
	}
	const avgVariant = variantNames.reduce((n, v) => n + parts[v].text.length, 0) / variantNames.length;
	const all = parts.shell.text.length + variantNames.reduce((n, v) => n + parts[v].text.length, 0);
	console.log(`  manifest の大きさの目安: シェル＋1 本 ${mb(parts.shell.text.length + avgVariant)}、シェル＋2 本 ${mb(parts.shell.text.length + avgVariant * 2)}、全 ${variantNames.length} 本 ${mb(all)}`);

	const release = {
		version,
		native,
		channel: flag('--promote') ? 'production' : 'beta',
		publishedAt: new Date().toISOString(),
		keyId: keys.keyId,
		sessionKey: keys.sessionKey,
		shell: { part: parts.shell.sha, files: parts.shell.files, bytes: parts.shell.bytes, hash: shellHash },
		variants: Object.fromEntries(variantNames.map((name) => [name, {
			part: parts[name].sha,
			files: parts[name].files,
			bytes: parts[name].bytes,
			version: assets.variants[name].version,
			...(variantSplitMeta[name] ?? {}),
		}])),
		catalog: {
			default: assets.default,
			variantRules: assets.variantRules,
			// 規則の署名。/check の応答は署名されないので、シェルはこの署名が通ったときだけ同梱より新しい規則として使う
			...(keys.privateKey == null ? {} : { signedRules: signRules(assets.variantRules, keys.privateKey, keys.keyId) }),
			variants: Object.fromEntries(variantNames.map((name) => [name, assets.variants[name].version])),
		},
	};
	writeFileSync(join(otaDir, 'last-release.json'), JSON.stringify(release, null, '\t'));
	if (dryRun) {
		console.log('--dry-run なのでサーバーには送りません（版のメタデータは .ota/last-release.json）');
		return;
	}

	// 3. R2 に無いファイルだけを上げる → 断片（並列） → 版
	const uncheckedHashes = [...files.keys()].filter((sha) => !uploadedShas.has(sha));
	const missing = uncheckedHashes.length > 0 ? await findMissingHashes(keys.keyId, uncheckedHashes) : [];
	let uploadedBytes = 0;
	let done = 0;
	await forEachLimit(missing, 16, async (sha) => {
		const body = freshEncrypted.get(sha) ?? encrypt(keys, readPayload(files.get(sha)));
		freshEncrypted.delete(sha);
		await admin('PUT', `/admin/files/${keys.keyId}/${sha}`, body, 'application/octet-stream');
		uploadedBytes += body.length;
		done++;
		if (done % 1000 === 0) console.log(`  ファイルを上げています: ${done} / ${missing.length}`);
	});
	for (const sha of files.keys()) uploadedShas.add(sha);
	console.log(`ファイルを上げました: ${missing.length} 件・${mb(uploadedBytes)}（R2 にあった ${files.size - missing.length} 件は上げていません）`);

	const partsToUpload = [...allPartsBySha.values()].filter((part) => !uploadedParts.has(part.sha));
	await forEachLimit(partsToUpload, 8, async (part) => {
		await admin('PUT', `/admin/parts/${part.sha}`, part.text, 'application/json');
		uploadedParts.add(part.sha);
	});
	// 本番の配り先（CDN）では、版を登録する前に実ファイル 1 件で TLS・経路・CORS・エッジのキャッシュを確かめる
	// （壊れた URL や、キャッシュされない経路を全端末へ配らない）。cf-cache-status が DYNAMIC・BYPASS なら
	// ゾーン riinswork.space の Cache Rule（ririca-cdn の /files/* を 1 年キャッシュ）が外れている
	if (!isLocalServer(base)) {
		const sampleSha = files.keys().next().value;
		if (sampleSha != null) {
			const probeUrl = fileUrl(keys.keyId, sampleSha);
			let probeRes;
			try {
				probeRes = await fetch(probeUrl, {
					headers: { Origin: 'capacitor://localhost' },
					signal: AbortSignal.timeout(15_000),
				});
				await probeRes.arrayBuffer();
			} catch (err) {
				fail(`配り先（CDN）の確認に失敗しました（${probeUrl}）: ${String(err?.message ?? err)}`);
			}
			const acao = probeRes.headers.get('access-control-allow-origin');
			if (!probeRes.ok || (acao !== '*' && acao !== 'capacitor://localhost')) {
				fail(`配り先（CDN）の確認に失敗しました（${probeUrl} → HTTP ${probeRes.status}, ACAO=${String(acao)}）。R2 のカスタムドメインと CORS を確かめてください`);
			}
			const cacheStatus = (probeRes.headers.get('cf-cache-status') ?? '').toUpperCase();
			if (cacheStatus === '' || cacheStatus === 'DYNAMIC' || cacheStatus === 'BYPASS') {
				fail(`配り先（CDN）がエッジでキャッシュされていません（${probeUrl} → cf-cache-status: ${cacheStatus || 'なし'}）。`
					+ 'ゾーン riinswork.space の Cache Rule（ririca-cdn.riinswork.space の /files/* を Eligible for cache・Edge TTL 1 年）を確かめてください。'
					+ 'R2 から毎回取る経路では配りません');
			}
		}
	}
	await admin('PUT', `/admin/releases/${encodeURIComponent(version)}`, release);
	console.log(`版 ${version} を ${release.channel} に出しました`);
	// 登録できた版だけを更新ログに残す（このファイルはコミットする）
	variantLog.current = nextVariantLog;
	writeFileSync(variantChangelogPath, `${JSON.stringify(nextVariantLog, null, '\t')}\n`);
	if (variantChanges.length > 0) console.log('script/variant-changelog.json にフォーク・バージョンの更新を足しました（コミットしてください）');

	// 4. Sentry のソースマップ（複数 --native 時は他の native の配信を止めず最後にまとめて失敗報告する）
	if (flag('--sentry')) {
		const sentryArgs = [
			join(repoRoot, 'script', 'upload-sourcemaps.mjs'),
			'--release', `missririca@${version}`,
			'--sourcemaps-dir', otaSourcemapsDir,
		];
		if (value('--variants') != null) sentryArgs.push(...value('--variants').split(','));
		const uploaded = spawnSync(process.execPath, sentryArgs, { stdio: 'inherit' });
		if (uploaded.status !== 0) {
			const msg = `版 ${version}: Sentry ソースマップのアップロードに失敗しました（終了コード ${uploaded.status}）`;
			console.error(msg);
			sentryFailures.push(msg);
		}
	} else {
		console.log(`Sentry のソースマップを上げる場合: node script/build-shell.mjs --sourcemaps && node script/upload-sourcemaps.mjs --release missririca@${version}`);
	}
}

async function publish() {
	const dryRun = flag('--dry-run');
	const base = serverUrl();
	const fileUrl = fileUrlBuilder(base);
	const rawNatives = values('--native').flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
	const natives = rawNatives.length > 0 ? rawNatives : [JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf-8')).version];
	for (const native of natives) {
		if (!/^\d+\.\d+\.\d+$/.test(native)) fail(`ストアの版の形が違います: ${native}`);
	}
	if (natives.length > 1 && value('--version') != null) fail('複数の --native と --version は併用できません');
	const keys = loadKeys();

	mkdirSync(join(otaDir, 'cache'), { recursive: true });
	const cachePath = join(otaDir, 'cache', `signatures-${keys.keyId}-${keys.fingerprint.slice(0, 16)}.json`);
	const cache = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf-8')) : {};
	const uploadedShas = new Set();
	const uploadedParts = new Set();
	const sentryFailures = [];
	const variantLog = { current: normalizeVariantChangelog(existsSync(variantChangelogPath) ? JSON.parse(readFileSync(variantChangelogPath, 'utf-8')) : null) };

	for (const native of natives) {
		await publishOneNative(native, { dryRun, base, fileUrl, keys, cache, cachePath, uploadedShas, uploadedParts, sentryFailures, variantLog });
	}
	if (sentryFailures.length > 0) {
		fail(`一部の Sentry ソースマップのアップロードに失敗しました:\n${sentryFailures.join('\n')}`);
	}
}

// ---- 運用 ---------------------------------------------------------------------

async function changeRelease(action) {
	const version = positional[0];
	if (version == null) fail(`使い方: node script/ota-publish.mjs ${action} <版名> --local|--remote`);
	const result = await admin('POST', `/admin/releases/${encodeURIComponent(version)}/${action}`);
	console.log(JSON.stringify(result));
}

async function list() {
	const native = value('--native') ?? JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf-8')).version;
	const { releases } = await admin('GET', `/admin/releases?native=${native}`);
	for (const r of releases) {
		const hash = typeof r.shellHash === 'string' ? `\tシェル ${r.shellHash.slice(0, 12)}` : '';
		console.log(`${r.version}\t${r.channel}${r.withdrawn ? '\t取り下げ済み' : ''}\t${r.publishedAt}${hash}\t${r.variants.join(',')}`);
	}
	console.log(JSON.stringify(await admin('GET', '/admin/config')));
}

function parseBuild(arg) {
	const m = /^(ios|android):(\d+)$/.exec(arg ?? '');
	if (m == null) fail(`ビルドは ios:23 / android:20003 の形で指定してください: ${arg}`);
	return { platform: m[1], build: m[2] };
}

function parseStore(arg) {
	const m = /^(ios|android):(\d+\.\d+\.\d+)$/.exec(arg ?? '');
	if (m == null) fail(`ストアの版は ios:2.0.3 / android:2.0.3 の形で指定してください: ${arg}`);
	return { platform: m[1], version: m[2] };
}

async function config() {
	// 引数の誤りで止めるときは、サーバーに触る前に止める
	const stores = values('--store').map(parseStore);
	const unstores = values('--unstore').map((arg) => (arg === 'ios' || arg === 'android' ? arg : fail(`--unstore には ios か android を指定してください: ${arg}`)));
	const current = await admin('GET', '/admin/config');
	if (flag('--pause')) current.paused = true;
	if (flag('--resume')) current.paused = false;
	const edit = (listName, args, add) => {
		for (const arg of args) {
			const { platform, build } = parseBuild(arg);
			const list = new Set(current[listName][platform]);
			if (add) list.add(build);
			else list.delete(build);
			current[listName][platform] = [...list];
		}
	};
	edit('holdBuilds', values('--hold'), true);
	edit('holdBuilds', values('--unhold'), false);
	edit('betaBuilds', values('--beta'), true);
	edit('betaBuilds', values('--unbeta'), false);
	// 古い更新サーバー（storeVersions を知らない）から読んだ設定にも足せるようにする
	current.storeVersions ??= { ios: null, android: null };
	for (const { platform, version } of stores) current.storeVersions[platform] = version;
	for (const platform of unstores) current.storeVersions[platform] = null;
	const saved = await admin('PUT', '/admin/config', current);
	console.log(JSON.stringify(saved, null, '\t'));
	if ((stores.length > 0 || unstores.length > 0) && saved?.storeVersions == null) {
		fail('更新サーバーがストアの版（storeVersions）を知りません。updater をデプロイしてから設定し直してください');
	}
}

const commands = {
	publish: () => withPublishLock(publish),
	promote: () => withPublishLock(() => changeRelease('promote')),
	withdraw: () => withPublishLock(() => changeRelease('withdraw')),
	restore: () => withPublishLock(() => changeRelease('restore')),
	list,
	config: () => withPublishLock(config),
};
if (commands[command] == null) fail('使い方: node script/ota-publish.mjs publish|promote|withdraw|restore|list|config ...（先頭のコメント参照）');
await commands[command]().catch((error) => fail(String(error?.message ?? error)));
