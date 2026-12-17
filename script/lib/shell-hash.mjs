// シェルの指紋（Plan 0024 項目 1）。組んだ www のうち、MissRirica 自身のコード（シェル）だけのハッシュを求める。
// OTA の採番（script/lib/ota-numbering.mjs）で「シェルが変わったか」を決めるのに使う。
//
// 対象: www のうち、下の対象外を除いたもの（launcher の JS・CSS・index.html・sentry.js・画像・privacy.html など）
// 対象外:
//   - vite/                  … フォーク・バージョン（variant）の frontend
//   - client-assets/         … 全 variant の packages/frontend/assets を重ねたもの（variant の更新で変わる）
//   - twemoji/・fluent-emoji/ … 絵文字の素材（Misskey の emoji-assets。シェルのコードではない）
//   - ririca-assets.json     … 版名・variant の一覧（毎回変わる）
//   - changelog.json・changelog-variants.json … 更新ログ（版名と一緒に毎回変わりうる）
//   - data/server-list.json  … サーバー候補の一覧（ときどき取り直すデータ）
//   - ota-builtin-hashes.json・*.map・macOS のメタデータ
// 正規化: build-shell はキャッシュ避けに `?v=<内容のハッシュ 8 桁>` を付ける（launcher.js の server-list.json?v= など）。
//   付けた先のファイルは別に数えるか対象外なので、テキストの中の `?v=<8 桁>` は外してから数える
//   （サーバー候補の一覧を取り直しただけで launcher.js の指紋が変わらないように）

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const EXCLUDED_DIRS = new Set(['vite', 'client-assets', 'twemoji', 'fluent-emoji']);
const EXCLUDED_FILES = new Set([
	'ririca-assets.json',
	'changelog.json',
	'changelog-variants.json',
	'data/server-list.json',
	'ota-builtin-hashes.json',
]);
const TEXT_EXTS = /\.(js|mjs|css|html|json|webmanifest|svg|txt)$/;
const CACHE_QUERY_RE = /\?v=[0-9a-f]{8}/g;

/** その相対パス（/ 区切り）を指紋に数えるか */
export function isShellHashTarget(path) {
	const first = path.split('/')[0];
	if (EXCLUDED_DIRS.has(first)) return false;
	if (EXCLUDED_FILES.has(path)) return false;
	const name = path.split('/').at(-1);
	if (name.endsWith('.map') || name === '.DS_Store' || name.startsWith('._')) return false;
	return true;
}

function listFiles(root) {
	const out = [];
	const walk = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = join(dir, entry.name);
			const rel = relative(root, full).split(sep).join('/');
			if (entry.isDirectory()) {
				if (dir === root && EXCLUDED_DIRS.has(entry.name)) continue;
				walk(full);
			} else if (entry.isFile() && isShellHashTarget(rel)) {
				out.push(rel);
			}
		}
	};
	walk(root);
	return out.sort();
}

/**
 * www のシェルの指紋（sha256 の hex）と、数えたファイルの一覧を返す。
 * パスの並びを固定し、「パス NUL 中身の sha256 改行」をつないだものの sha256 を取る
 * @param {string} wwwDir
 * @returns {{ hash: string, files: string[] }}
 */
export function computeShellHash(wwwDir) {
	if (!existsSync(wwwDir)) throw new Error(`シェルの指紋: ${wwwDir} がありません`);
	const files = listFiles(wwwDir);
	const outer = createHash('sha256');
	for (const path of files) {
		let content = readFileSync(join(wwwDir, path));
		if (TEXT_EXTS.test(path)) content = Buffer.from(content.toString('utf-8').replace(CACHE_QUERY_RE, '?v='), 'utf-8');
		outer.update(`${path}\0${createHash('sha256').update(content).digest('hex')}\n`);
	}
	return { hash: outer.digest('hex'), files };
}

/**
 * ストアのビルドのときの同梱のシェルの指紋の記録（script/store-shell-hashes.json）を更新した中身を返す。
 * 形: { "<ストアの版>": { "ios": { hash, commit, dirty, recordedAt }, "android": {...} } }
 * @param {object|null} record 今の中身
 * @param {{ native: string, platforms: string[], hash: string, commit?: string|null, dirty?: boolean, recordedAt?: string }} entry
 */
export function updateStoreShellRecord(record, { native, platforms, hash, commit = null, dirty = false, recordedAt = new Date().toISOString() }) {
	const next = record != null && typeof record === 'object' && !Array.isArray(record) ? JSON.parse(JSON.stringify(record)) : {};
	const forNative = next[native] != null && typeof next[native] === 'object' ? next[native] : {};
	for (const platform of platforms) {
		forNative[platform] = { hash, ...(commit != null ? { commit } : {}), ...(dirty ? { dirty: true } : {}), recordedAt };
	}
	next[native] = forNative;
	return next;
}

/**
 * 記録から、そのストアの版の同梱のシェルの指紋を 1 つ選ぶ。記録のあるプラットフォームの指紋がすべて同じときだけ返す
 * （iOS と Android で同梱のシェルが違えば、n = 0（同梱と同じシェル）とは言えない）。
 * 未コミットのシェルの変更を含む作業ツリーで組んだ記録（dirty）は使わない。ストアに出したビルドと同じ中身か分からず、
 * n = 0 と誤って数えると「アプリを更新しました」が出なくなるため、同梱の指紋が無いもの（n = 1 側）として扱う
 * @returns {{ hash: string|null, unusable: string|null }} unusable は使わなかった理由（記録が無いときは null）
 */
export function storeShellHashInfo(record, native) {
	const forNative = record?.[native];
	if (forNative == null || typeof forNative !== 'object') return { hash: null, unusable: null };
	const entries = Object.entries(forNative).filter(([, v]) => typeof v?.hash === 'string' && v.hash !== '');
	if (entries.length === 0) return { hash: null, unusable: null };
	const dirty = entries.filter(([, v]) => v.dirty === true).map(([platform]) => platform);
	if (dirty.length > 0) {
		return { hash: null, unusable: `同梱のシェルの指紋の記録（${dirty.join('・')}）は未コミットの変更を含む作業ツリーで組んだもの（dirty）なので使いません` };
	}
	const hashes = new Set(entries.map(([, v]) => v.hash));
	if (hashes.size !== 1) return { hash: null, unusable: '同梱のシェルの指紋の記録が iOS と Android で違うので使いません' };
	return { hash: [...hashes][0], unusable: null };
}

/** storeShellHashInfo の指紋だけを返す */
export function storeShellHashFor(record, native) {
	return storeShellHashInfo(record, native).hash;
}
