// variant-watch の確認の段（review）。fork のソースが依存・ビルドの入口を変えたとき（lib/trust.mjs が「増えた」と判定した項目）に、
// 差分の要点を機械で抜き出して logs/<runId>/review-<flavor>.md に書く。読んで判断するのは /variant-watch を実行している Claude で、
// 判断の基準は .claude/skills/variant-watch/SKILL.md の「確認の段（review）」にある。
//
// 抜き出すもの:
//   - lockfile（pnpm-lock.yaml）の追加・版上げ・削除と、足された依存の取得元（npm レジストリ・git・tarball の URL）。
//     npm の依存は、レジストリの dist.integrity と lockfile の integrity が一致するか・install スクリプトがあるかも確かめる
//   - package.json の scripts・依存・pnpm の設定の変化（install・postinstall などのライフサイクルの新設を含む）
//   - pnpm-workspace.yaml の allowBuilds・onlyBuiltDependencies（install スクリプトの実行を許すもの）の追加
//   - .npmrc のレジストリの変更、.pnpmfile.cjs（install のときに動くコード）
//   - ビルドの入口のファイル（scripts/・*.config.*・patches/）の差分と、足された行の怪しいパターン（難読化・外部からの取得・秘密の読み出し）
//   - ネイティブのバイナリ（.node・.so・.dylib・.exe・.wasm や ELF・Mach-O・PE の中身）
//
// 「止める項目」（blockers）が 1 つでもあれば、Claude は通せない（run.mjs review --approve が断る）。オーナーへ報告して止まる。
// 「確かめる項目」（warnings）は、Claude が中身を読んで判断する
import { posix } from 'node:path';
import { git, runBuffer } from './proc.mjs';
import { safeText } from './text.mjs';

/** 差分を書き出す上限（1 ファイル・全体の行数） */
export const REVIEW_LIMITS = { diffLinesPerFile: 300, diffLinesTotal: 2500, registryChecks: 150, registryConcurrency: 8 };

/** 足された依存の取得元として、それだけで止めない場所（npm レジストリ。integrity で中身を確かめる） */
const REGISTRY_HOSTS = ['registry.npmjs.org', 'registry.yarnpkg.com'];

/** install のときに動くライフサイクル（package.json の scripts。pnpm install はルートとワークスペースのこれを実行する） */
export const LIFECYCLE_SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepare', 'preprepare', 'postprepare', 'prepublish'];

/** 足された行で止めるパターン（難読化・外部のスクリプトを取ってくる） */
const BLOCK_PATTERNS = [
	{ re: /\beval\s*\(/, why: 'eval(' },
	{ re: /\bnew\s+Function\s*\(/, why: 'new Function(' },
	{ re: /\b(?:curl|wget)\s/, why: 'curl・wget でのダウンロード' },
	{ re: /Invoke-WebRequest|iwr\s+-/i, why: 'PowerShell でのダウンロード' },
	{ re: /[A-Za-z0-9+/]{400,}={0,2}/, why: '長い base64 らしい文字列（埋め込まれたコード・バイナリの疑い）' },
	{ re: /(?:\\x[0-9a-fA-F]{2}){24,}/, why: '\\x のエスケープの連続（難読化の疑い）' },
	{ re: /String\.fromCharCode\((?:\s*\d+\s*,){16,}/, why: 'String.fromCharCode に多数の数値（難読化の疑い）' },
	{ re: /\bimport\s*\(\s*['"`]https?:/, why: 'URL からの動的 import' },
];

/** 足された行で確かめるパターン（呼ばれ方と使い道を Claude が読む） */
const WARN_PATTERNS = [
	{ re: /\b(?:child_process|execSync|execFileSync|spawnSync|spawn|exec|execa|execaSync|execaCommand|execaNode)\s*[(`]|\$`/, why: 'コマンドの実行' },
	{ re: /\bfetch\s*\(|\bhttps?\.(?:get|request)\s*\(|\baxios\b|\bnode-fetch\b|\bundici\b|\bXMLHttpRequest\b|\bWebSocket\s*\(/, why: '通信' },
	{ re: /https?:\/\/(?!(?:github\.com\/misskey-dev|misskey-hub\.net|www\.w3\.org|json-schema\.org|localhost|127\.0\.0\.1))[^\s'"`)]+/, why: 'URL' },
	{ re: /process\.env\.[A-Z0-9_]*(?:TOKEN|SECRET|KEY|PASSWORD|PASS|CREDENTIAL)/, why: '秘密らしい環境変数の読み出し' },
	{ re: /\bos\.homedir\b|['"`]~\/|\.ssh\b|\.aws\b|\.npmrc\b|\.netrc\b|\.gitconfig\b|Keychain/i, why: 'ホームディレクトリ・認証情報の場所' },
	{ re: /\brm\s+-rf?\s+[/~$]/, why: 'リポジトリの外を消す疑い' },
	{ re: /\b(?:writeFile|writeFileSync|appendFile|createWriteStream)\s*\(\s*['"`]\//, why: '絶対パスへの書き込み' },
];

/** バイナリのうち、画面の素材として普通にあるもの（拡張子）。これ以外のバイナリは中身の先頭を見る */
const MEDIA_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff?|woff2?|ttf|otf|eot|mp3|ogg|oga|wav|flac|m4a|mp4|webm|mov|glb|gltf|pdf|zip|gz|br|psd|ai|sketch|blend|fbx|obj|mtl)$/i;
const NATIVE_EXT_RE = /\.(?:node|so|dylib|dll|exe|wasm|bin|o|a|lib|jar|class|pyc)$/i;

// ---------------------------------------------------------------- 純関数（テストする）

/**
 * pnpm-lock.yaml の packages: の項目（name@version → 取得元）。複数の YAML 文書（--- 区切り。pnpm 自身の lockfile が先に付く）を全部読む。
 * 取得元は { integrity?, tarball?, repo?, commit?, directory?, raw }。純関数
 * @returns {Map<string, object>}
 */
export function parsePnpmLockPackages(text) {
	const out = new Map();
	let inPackages = false;
	let current = null;
	for (const line of String(text ?? '').split('\n')) {
		if (/^---\s*$/.test(line)) {
			inPackages = false;
			current = null;
			continue;
		}
		if (/^\S/.test(line)) {
			inPackages = /^packages:\s*$/.test(line);
			current = null;
			continue;
		}
		if (!inPackages) continue;
		const key = /^ {2}(?:'([^']+)'|"([^"]+)"|([^\s'"].*?)):\s*$/.exec(line);
		if (key != null) {
			current = key[1] ?? key[2] ?? key[3];
			out.set(current, { raw: '' });
			continue;
		}
		if (current == null) continue;
		const res = /^ {4}resolution:\s*\{(.*)\}\s*$/.exec(line);
		if (res != null) out.set(current, parseResolution(res[1]));
	}
	return out;
}

/** resolution の {…} の中身（integrity: …, tarball: …）を読む。純関数 */
export function parseResolution(inner) {
	const out = { raw: inner.trim() };
	for (const part of inner.split(/,\s*(?=[a-zA-Z]+:)/)) {
		const m = /^\s*([a-zA-Z]+):\s*(.*?)\s*$/.exec(part);
		if (m != null) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
	}
	return out;
}

/** name@version の鍵を名前と版に分ける（@scope/name@1.2.3、name@1.2.3(peer@x) の peer の部分は外す）。純関数 */
export function splitPackageKey(key) {
	const k = String(key).replace(/\(.*$/, '');
	const at = k.lastIndexOf('@');
	if (at <= 0) return { name: k, version: '' };
	return { name: k.slice(0, at), version: k.slice(at + 1) };
}

/** 取得元の種類と場所（registry・git・tarball・local）。純関数 */
export function resolutionSource(res) {
	if (res == null) return { type: 'unknown', where: '' };
	if (res.directory != null || /^(?:link|file|workspace):/.test(res.raw ?? '')) return { type: 'local', where: res.directory ?? res.raw };
	if (res.repo != null) return { type: 'git', where: `${res.repo}${res.commit != null ? `#${res.commit}` : ''}` };
	if (res.tarball != null) {
		let host = '';
		try {
			host = new URL(res.tarball).hostname;
		} catch { /* 下で unknown */ }
		if (REGISTRY_HOSTS.includes(host) && res.integrity != null) return { type: 'registry', where: host };
		return { type: 'tarball', where: res.tarball, host };
	}
	if (res.integrity != null) return { type: 'registry', where: 'registry.npmjs.org' };
	return { type: 'unknown', where: res.raw ?? '' };
}

/** 取得元の同一視の鍵（git は repo、tarball は URL のホストとパスの先頭 2 段＝GitHub の owner/repo） */
function sourceKey(src) {
	if (src.type === 'git') return `git:${String(src.where).replace(/#.*$/, '').toLowerCase()}`;
	if (src.type === 'tarball') {
		try {
			const u = new URL(src.where);
			return `tarball:${u.hostname}/${u.pathname.split('/').filter(Boolean).slice(0, 2).join('/')}`.toLowerCase();
		} catch {
			return `tarball:${src.where}`;
		}
	}
	return `${src.type}:${src.where}`;
}

/**
 * lockfile の比べ（純関数）。next にあって、本家（upstream）にも基準（baselines。前回の base・確かめ済みの commit）にも無い項目を「足された」とする。
 * @param {Map<string, object>} next
 * @param {Map<string, object>} upstream
 * @param {Map<string, object>[]} baselines
 */
export function compareLockfiles(next, upstream, baselines = []) {
	const known = [upstream, ...baselines];
	const knownNames = new Map();
	const knownSources = new Set();
	for (const m of known) {
		for (const [key, res] of m) {
			const { name, version } = splitPackageKey(key);
			if (!knownNames.has(name)) knownNames.set(name, new Set());
			knownNames.get(name).add(version);
			const src = resolutionSource(res);
			if (src.type !== 'registry' && src.type !== 'local') knownSources.add(sourceKey(src));
		}
	}
	const added = [];
	const integrityChanged = [];
	for (const [key, res] of next) {
		const same = known.map((m) => m.get(key)).filter((x) => x != null);
		if (same.length > 0) {
			// 同じ名前・版なのに integrity が違う（どの基準とも一致しない）
			if (res.integrity != null && same.every((s) => s.integrity != null && s.integrity !== res.integrity)) integrityChanged.push({ key, integrity: res.integrity, known: same[0].integrity });
			continue;
		}
		const { name, version } = splitPackageKey(key);
		const src = resolutionSource(res);
		const before = knownNames.get(name);
		added.push({
			key,
			name,
			version,
			integrity: res.integrity ?? null,
			source: src,
			knownSource: src.type === 'registry' || src.type === 'local' || knownSources.has(sourceKey(src)),
			previousVersions: before != null ? [...before].sort() : [],
		});
	}
	const removed = [];
	for (const key of upstream.keys()) if (!next.has(key)) removed.push(key);
	return { added, integrityChanged, removed };
}

/**
 * pnpm-workspace.yaml の install スクリプトの許可（allowBuilds の true・onlyBuiltDependencies・dangerouslyAllowAllBuilds）を読む。純関数。
 * 形が想定と違う行は数えない（許可が読めなくても、差分は review の本文に出る）
 * @returns {{ allowed: Set<string>, allowAll: boolean }}
 */
export function parseBuildAllowlist(text) {
	const allowed = new Set();
	let allowAll = false;
	let section = null;
	for (const raw of String(text ?? '').split('\n')) {
		const line = raw.replace(/\s+#.*$/, '');
		if (/^\S/.test(line)) {
			const top = /^([A-Za-z]+):\s*(.*)$/.exec(line);
			section = top?.[1] ?? null;
			if (section === 'dangerouslyAllowAllBuilds' && /^true$/i.test(top?.[2]?.trim() ?? '')) allowAll = true;
			continue;
		}
		const unq = (s) => s.trim().replace(/^['"]|['"]$/g, '');
		if (section === 'allowBuilds') {
			const m = /^\s+(.+?):\s*(\S+)\s*$/.exec(line);
			if (m != null && /^true$/i.test(m[2])) allowed.add(unq(m[1]));
		} else if (section === 'onlyBuiltDependencies') {
			const m = /^\s+-\s+(.+?)\s*$/.exec(line);
			if (m != null) allowed.add(unq(m[1]));
		}
	}
	return { allowed, allowAll };
}

/** package.json の pnpm.onlyBuiltDependencies（古い書き方）。純関数 */
export function packageBuildAllowlist(pkg) {
	const list = pkg?.pnpm?.onlyBuiltDependencies;
	return new Set(Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []);
}

/** 依存の指定（package.json の値）が npm レジストリ以外から取るものか。純関数 */
export function isRemoteSpec(spec) {
	const s = String(spec ?? '').trim();
	if (/^(?:workspace|link|catalog):/.test(s)) return false;
	if (/^npm:/.test(s)) return false; // 別名（npm のレジストリから取る）
	if (/^file:/.test(s)) return !/^file:(?:\.{1,2}\/|[A-Za-z0-9_@-])/.test(s); // リポジトリの中の相対パスは除く
	if (/^(?:git\+|git:|github:|gitlab:|bitbucket:|gist:|https?:)/.test(s)) return true;
	if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:#.*)?$/.test(s)) return true; // user/repo の短縮形（GitHub）
	return false;
}

/**
 * 差分の足された行を、パターンで調べる（純関数）。行が長すぎるもの（1 行 2000 文字以上）も難読化・minify の疑いとして止める
 * @param {string} diffText git diff の出力
 * @returns {{ blockers: Array<{ line: string, why: string }>, warnings: Array<{ line: string, why: string }> }}
 */
export function scanAddedLines(diffText) {
	const blockers = [];
	const warnings = [];
	for (const line of String(diffText ?? '').split('\n')) {
		if (!line.startsWith('+') || line.startsWith('+++')) continue;
		const body = line.slice(1);
		if (body.length >= 2000) {
			blockers.push({ line: `${body.slice(0, 120)}…`, why: `1 行が ${body.length} 文字（minify・難読化の疑い）` });
			continue;
		}
		const b = BLOCK_PATTERNS.find((p) => p.re.test(body));
		if (b != null) {
			blockers.push({ line: safeText(body.trim(), 200), why: b.why });
			continue;
		}
		const w = WARN_PATTERNS.find((p) => p.re.test(body));
		if (w != null) warnings.push({ line: safeText(body.trim(), 200), why: w.why });
	}
	return { blockers, warnings };
}

/** バイナリの先頭のバイト列から、実行できる形式か（ELF・Mach-O・PE・wasm）。純関数 */
export function nativeMagic(buf) {
	if (buf == null || buf.length < 4) return null;
	const hex = Buffer.from(buf.subarray(0, 4)).toString('hex');
	if (hex === '7f454c46') return 'ELF';
	if (['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', 'bebafeca'].includes(hex)) return 'Mach-O';
	if (hex.startsWith('4d5a')) return 'PE（Windows の実行形式）';
	if (hex === '0061736d') return 'wasm';
	return null;
}

/** package.json の scripts の比べ（純関数）。fork が足した・変えたライフサイクルと、ほかの変わった scripts */
export function compareScripts(upstreamScripts, nextScripts, baselineScripts = []) {
	const up = upstreamScripts ?? {};
	const next = nextScripts ?? {};
	const lifecycle = [];
	const changed = [];
	for (const [name, value] of Object.entries(next)) {
		if (up[name] === value) continue;
		if (baselineScripts.some((b) => b?.[name] === value)) continue; // 前回の base・確かめ済みの commit と同じ
		const entry = { name, value: String(value), upstream: up[name] ?? null };
		if (LIFECYCLE_SCRIPTS.includes(name)) lifecycle.push(entry);
		else changed.push(entry);
	}
	const removed = Object.keys(up).filter((k) => !(k in next));
	return { lifecycle, changed, removed };
}

/**
 * scripts の値から、実行しているリポジトリの中のファイル（node ./build.js など）を拾う（純関数）。パスは package.json の場所からの相対で解く
 * @returns {string[]} リポジトリのルートからのパス
 */
export function referencedScriptFiles(packageJsonPath, value) {
	const dir = posix.dirname(packageJsonPath);
	const out = [];
	const re = /(?:^|[\s;&|(])(?:node|tsx|ts-node|bun|sh|bash|zsh|python3?)\s+(?:-{1,2}[\w-]+(?:=\S+)?\s+)*((?:\.{0,2}\/)?[\w@./-]+\.(?:[cm]?[jt]s|sh|py))(?=$|[\s;&|)])/g;
	for (const m of String(value ?? '').matchAll(re)) {
		const p = posix.normalize(posix.join(dir === '.' ? '' : dir, m[1]));
		if (!p.startsWith('..') && !p.startsWith('/')) out.push(p);
	}
	return [...new Set(out)];
}

/** markdown に載せる値（制御文字・バッククォートを除く。@ は残す）。純関数 */
function md(value, max = 200) {
	let out = '';
	for (const ch of String(value ?? '')) {
		const cp = ch.codePointAt(0);
		out += cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f) || (cp >= 0x200b && cp <= 0x200f) || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069) || ch === '`' ? ' ' : ch;
	}
	out = out.replace(/\s+/g, ' ').trim();
	return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

// ---------------------------------------------------------------- git を読む

function show(dir, sha, path) {
	const r = git(dir, ['show', `${sha}:${path}`]);
	return r.ok ? r.stdout : null;
}

function parseJson(text) {
	try {
		return text == null ? null : JSON.parse(text);
	} catch {
		return null;
	}
}

/** fork の差分の中のバイナリ（本家にも基準にも同じ中身が無いもの）のうち、実行できる形式・種類不明のもの */
function findBinaries(dir, { mergeBase, sha, baselines }) {
	const r = git(dir, ['diff', '--numstat', '--no-renames', '--diff-filter=AM', mergeBase, sha]);
	if (!r.ok) return { native: [], unknown: [], error: '差分を読めない' };
	const paths = r.stdout.split('\n').filter((l) => l.startsWith('-\t-\t')).map((l) => l.slice(4));
	const native = [];
	const unknown = [];
	for (const p of paths) {
		const blob = git(dir, ['rev-parse', '--verify', '--quiet', `${sha}:${p}`]).stdout.trim();
		if (baselines.some((b) => git(dir, ['rev-parse', '--verify', '--quiet', `${b.sha}:${p}`]).stdout.trim() === blob)) continue;
		if (MEDIA_EXT_RE.test(p) && !NATIVE_EXT_RE.test(p)) continue;
		const magic = nativeMagic(runBuffer('git', ['cat-file', 'blob', blob], { cwd: dir }));
		if (magic != null || NATIVE_EXT_RE.test(p)) native.push({ path: p, kind: magic ?? p.split('.').pop() });
		else unknown.push({ path: p });
	}
	return { native, unknown };
}

/**
 * review の中身を作る（git を読む。ネットワークには出ない。npm の確かめは checkRegistry）
 * @param {string} dir misskey/
 * @param {{ sha: string, mergeBase: string, items: Array<{ path: string }>, baselines: Array<{ label: string, sha: string, mergeBase?: string | null }> }} input
 *   items は trust.mjs が「増えた」とした項目。baselines は前回の base・確かめ済みの commit（その commit の本家との共通の祖先も）
 */
export function buildReview(dir, { sha, mergeBase, items, baselines = [] }) {
	const blockers = [];
	const warnings = [];
	const files = [];
	const lockfiles = [];
	const packages = [];
	let budget = REVIEW_LIMITS.diffLinesTotal;
	const block = (where, why) => blockers.push({ where, why });
	const warn = (where, why) => warnings.push({ where, why });

	// install スクリプトの許可（足された依存の install スクリプトが実際に動くか）
	const nextWs = parseBuildAllowlist(show(dir, sha, 'pnpm-workspace.yaml'));
	const upWs = parseBuildAllowlist(show(dir, mergeBase, 'pnpm-workspace.yaml'));
	const baseWs = baselines.map((b) => parseBuildAllowlist(show(dir, b.sha, 'pnpm-workspace.yaml')));
	const rootPkg = parseJson(show(dir, sha, 'package.json'));
	const allowed = new Set([...nextWs.allowed, ...packageBuildAllowlist(rootPkg)]);

	const paths = [...new Set(items.map((i) => i.path.replace(/#.*$/, '')))];
	const referenced = new Set();
	/** ファイルの差分を載せて、足された行を調べる */
	const reviewFile = (path, why = null) => {
		const d = git(dir, ['diff', '--no-renames', '--no-color', mergeBase, sha, '--', path]);
		const diffText = d.ok ? d.stdout : '';
		if (diffText.trim() === '') return null;
		const lines = diffText.split('\n');
		const shown = lines.slice(0, Math.max(0, Math.min(REVIEW_LIMITS.diffLinesPerFile, budget)));
		budget -= shown.length;
		files.push({ path, why, diff: shown.join('\n'), truncated: shown.length < lines.length, totalLines: lines.length });
		const scan = scanAddedLines(diffText);
		for (const b of scan.blockers) block(path, `${b.why}: ${b.line}`);
		for (const w of scan.warnings) warn(path, `${w.why}: ${w.line}`);
		return { diffText, lines };
	};
	for (const path of paths) {
		const keys = items.filter((i) => i.path.startsWith(`${path}#`)).map((i) => i.path.slice(path.length + 1));
		if (/(^|\/)package\.json$/.test(path)) {
			const next = parseJson(show(dir, sha, path)) ?? {};
			const up = parseJson(show(dir, mergeBase, path)) ?? {};
			const bases = baselines.map((b) => parseJson(show(dir, b.sha, path)) ?? {});
			const entry = { path, keys, scripts: null, deps: [] };
			if (keys.includes('scripts')) {
				const s = compareScripts(up.scripts, next.scripts, bases.map((b) => b.scripts));
				entry.scripts = s;
				for (const l of s.lifecycle) block(`${path} の scripts.${l.name}`, `install のときに動くスクリプト（${l.name}）を${l.upstream == null ? '足した' : '変えた'}: ${safeText(l.value, 200)}`);
				for (const c of [...s.lifecycle, ...s.changed]) for (const f of referencedScriptFiles(path, c.value)) referenced.add(f);
				for (const c of s.changed) {
					const scan = scanAddedLines(`+${c.value}`);
					for (const b of scan.blockers) block(`${path} の scripts.${c.name}`, `${b.why}: ${b.line}`);
					for (const w of scan.warnings) warn(`${path} の scripts.${c.name}`, `${w.why}: ${w.line}`);
				}
			}
			for (const key of keys.filter((k) => ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides', 'resolutions'].includes(k))) {
				const a = next[key] ?? {};
				const b = up[key] ?? {};
				for (const [name, spec] of Object.entries(a)) {
					if (b[name] === spec || bases.some((x) => x[key]?.[name] === spec)) continue;
					entry.deps.push({ key, name, spec: String(spec), upstream: b[name] ?? null });
					if (typeof spec === 'string' && isRemoteSpec(spec)) block(`${path} の ${key}.${name}`, `npm レジストリ以外から取る指定: ${safeText(spec, 200)}`);
				}
				for (const name of Object.keys(b)) if (!(name in a)) entry.deps.push({ key, name, spec: null, upstream: String(b[name]) });
			}
			if (keys.includes('pnpm')) {
				const nextAllowed = packageBuildAllowlist(next);
				const known = [packageBuildAllowlist(up), ...bases.map(packageBuildAllowlist)];
				for (const n of nextAllowed) if (!known.some((k) => k.has(n))) block(`${path} の pnpm.onlyBuiltDependencies`, `install スクリプトの実行を新たに許した: ${n}`);
				const overrides = next.pnpm?.overrides ?? {};
				for (const [n, spec] of Object.entries(overrides)) {
					if (up.pnpm?.overrides?.[n] === spec || bases.some((x) => x.pnpm?.overrides?.[n] === spec)) continue;
					if (typeof spec === 'string' && isRemoteSpec(spec)) block(`${path} の pnpm.overrides.${n}`, `npm レジストリ以外から取る指定: ${safeText(spec, 200)}`);
					else entry.deps.push({ key: 'pnpm.overrides', name: n, spec: String(spec), upstream: up.pnpm?.overrides?.[n] ?? null });
				}
			}
			if (keys.includes('packageManager')) warn(`${path} の packageManager`, `${safeText(String(up.packageManager ?? 'なし'), 60)} → ${safeText(String(next.packageManager ?? 'なし'), 60)}`);
			if (keys.includes('(読めない)')) block(path, 'package.json を JSON として読めない');
			packages.push(entry);
			continue;
		}
		// lockfile
		if (/(^|\/)pnpm-lock\.yaml$/.test(path)) {
			const next = parsePnpmLockPackages(show(dir, sha, path));
			const up = parsePnpmLockPackages(show(dir, mergeBase, path));
			const bases = baselines.map((b) => parsePnpmLockPackages(show(dir, b.sha, path)));
			const cmp = compareLockfiles(next, up, bases);
			lockfiles.push({ path, ...cmp });
			for (const c of cmp.integrityChanged) block(`${path} の ${c.key}`, `同じ名前・版なのに integrity が本家・前回と違う（${safeText(c.integrity, 40)}）`);
			for (const a of cmp.added) {
				if (!a.knownSource) block(`${path} の ${a.key}`, `知らない取得元（${a.source.type}: ${safeText(a.source.where, 200)}）`);
				else if (a.source.type === 'unknown') block(`${path} の ${a.key}`, `取得元を読めない（${safeText(a.source.where, 120)}）`);
			}
			if (cmp.added.filter((a) => a.source.type === 'registry').length > REVIEW_LIMITS.registryChecks) {
				block(path, `足された npm の依存が ${cmp.added.length} 件あり、全部は確かめられない（上限 ${REVIEW_LIMITS.registryChecks} 件）`);
			}
			continue;
		}
		// ほかのファイル（pnpm-workspace.yaml・.npmrc・.pnpmfile・scripts/・*.config.*・patches/）は差分を載せて調べる
		const f = reviewFile(path) ?? { diffText: '', lines: [] };
		const lines = f.lines;
		if (/(^|\/)\.pnpmfile\.c?js$/.test(path)) block(path, 'install のときに動くフック（.pnpmfile）を足した・変えた');
		if (/(^|\/)\.npmrc$/.test(path)) {
			for (const l of lines.filter((x) => x.startsWith('+') && !x.startsWith('+++'))) {
				const m = /^\+\s*(?:@[^:]+:)?registry\s*=\s*(\S+)/.exec(l);
				if (m != null && !REGISTRY_HOSTS.some((h) => m[1].includes(h))) block(path, `レジストリを変えた: ${safeText(m[1], 120)}`);
				if (/^\+\s*(?:ignore-scripts\s*=\s*false|unsafe-perm|dangerously)/.test(l)) block(path, `install の安全側の設定を外した: ${safeText(l.slice(1), 120)}`);
			}
		}
		if (/(^|\/)pnpm-workspace\.yaml$/.test(path)) {
			if (nextWs.allowAll && !upWs.allowAll) block(path, 'dangerouslyAllowAllBuilds: true（全部の依存の install スクリプトを許す）');
			for (const n of nextWs.allowed) {
				if (upWs.allowed.has(n) || baseWs.some((w) => w.allowed.has(n))) continue;
				block(path, `install スクリプトの実行を新たに許した: ${n}`);
			}
		}
		if (/(^|\/)\.gitmodules$/.test(path)) warn(path, 'submodule の取得元が変わった（ビルドでは submodule を取らないが、URL を確かめる）');
	}
	// package.json の scripts が実行するファイル（node ./build.js など）は、ビルドの入口の正規表現に当たらなくても差分を載せる
	for (const path of referenced) {
		if (paths.includes(path)) continue;
		reviewFile(path, 'package.json の scripts が実行するファイル');
	}

	const bins = findBinaries(dir, { mergeBase, sha, baselines });
	for (const b of bins.native) block(b.path, `ネイティブのバイナリ（${b.kind}）`);
	for (const b of bins.unknown) warn(b.path, '種類の分からないバイナリ（素材の拡張子ではない）');
	if (bins.error != null) warn('(全体)', `バイナリを調べられない（${bins.error}）`);

	// 足された npm の依存のうち、install スクリプトの実行を許されているもの（checkRegistry の結果と突き合わせる）
	return { sha, mergeBase, blockers, warnings, files, lockfiles, packages, allowed: [...allowed], allowAll: nextWs.allowAll };
}

/**
 * 足された npm の依存を、npm レジストリで確かめる（公開の GET だけ）。integrity の一致・install スクリプトの有無・ライセンス。
 * review の blockers・warnings に足す
 * @param {object} review buildReview の結果
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number }} opts
 */
export async function checkRegistry(review, { fetchImpl = fetch, timeoutMs = 15_000 } = {}) {
	const targets = review.lockfiles.flatMap((l) => l.added.filter((a) => a.source.type === 'registry').map((a) => ({ ...a, lockfile: l.path }))).slice(0, REVIEW_LIMITS.registryChecks);
	const results = [];
	let next = 0;
	const worker = async () => {
		while (next < targets.length) {
			const a = targets[next++];
			const url = `https://registry.npmjs.org/${a.name.startsWith('@') ? `@${encodeURIComponent(a.name.slice(1))}` : encodeURIComponent(a.name)}/${encodeURIComponent(a.version)}`;
			try {
				const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json', 'user-agent': 'MissRirica-variant-watch' } });
				if (res.status === 404) {
					results.push({ ...a, found: false });
					continue;
				}
				if (!res.ok) throw new Error(String(res.status));
				const doc = await res.json();
				const scripts = doc?.scripts ?? {};
				const install = ['preinstall', 'install', 'postinstall'].filter((k) => typeof scripts[k] === 'string');
				results.push({
					...a,
					found: true,
					integrityMatches: a.integrity == null ? null : doc?.dist?.integrity === a.integrity,
					install: install.length > 0 || doc?.hasInstallScript === true ? (install.length > 0 ? install : ['(hasInstallScript)']) : [],
					license: typeof doc?.license === 'string' ? doc.license : null,
					repository: typeof doc?.repository === 'string' ? doc.repository : doc?.repository?.url ?? null,
				});
			} catch (err) {
				results.push({ ...a, found: null, error: String(err?.message ?? err) });
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(REVIEW_LIMITS.registryConcurrency, targets.length) }, worker));
	const allowed = new Set(review.allowed ?? []);
	for (const r of results) {
		const where = `${r.lockfile} の ${r.key}`;
		if (r.found === false) review.blockers.push({ where, why: 'npm レジストリにその版が無い' });
		else if (r.found == null) review.warnings.push({ where, why: `npm レジストリで確かめられなかった（${safeText(r.error, 80)}）。npm view ${r.name}@${r.version} dist.integrity で確かめる` });
		else {
			if (r.integrityMatches === false) review.blockers.push({ where, why: 'lockfile の integrity が npm レジストリの dist.integrity と違う' });
			if (r.install.length > 0) {
				if (review.allowAll || allowed.has(r.name)) review.blockers.push({ where, why: `install スクリプト（${r.install.join('・')}）があり、pnpm の許可（allowBuilds など）で実行される` });
				else review.warnings.push({ where, why: `install スクリプト（${r.install.join('・')}）がある。pnpm の許可（allowBuilds など）に無いので実行されない` });
			}
		}
	}
	review.registry = results;
	return review;
}

// ---------------------------------------------------------------- 書き出し

/** review の要点の markdown（logs/<runId>/review-<flavor>.md）。純関数 */
export function formatReview(review, { flavor, runId, targetVersion, baselines = [], source = null }) {
	const L = [];
	L.push(`# review: ${flavor}（${md(targetVersion, 80)}）`);
	L.push('');
	L.push(`- 実行: ${runId}`);
	L.push(`- 見る commit: ${review.sha}（本家との共通の祖先 ${review.mergeBase}）`);
	if (source != null) L.push(`- ソース: ${md(source, 300)}`);
	L.push(`- 比べた基準: ${baselines.length === 0 ? 'なし（新しい fork。本家との差分を全部見る）' : baselines.map((b) => `${b.label} ${b.sha.slice(0, 10)}`).join('、')}`);
	L.push(`- 止める項目 ${review.blockers.length} 件・確かめる項目 ${review.warnings.length} 件`);
	L.push('');
	L.push('判断の基準は .claude/skills/variant-watch/SKILL.md の「確認の段（review）」。');
	if (review.blockers.length > 0) L.push(`止める項目があるので通せない。オーナーに報告する: \`node script/variant-watch/run.mjs review ${flavor} --reject --reason "<理由>"\``);
	else L.push(`通すなら: \`node script/variant-watch/run.mjs review ${flavor} --approve --reason "<何を読んで、なぜ問題ないか>"\`／止めるなら \`--reject --reason "<理由>"\``);
	L.push('');
	L.push('## 止める項目');
	L.push(...(review.blockers.length === 0 ? ['（なし）'] : review.blockers.map((b) => `- ${md(b.where, 200)}: ${md(b.why, 400)}`)));
	L.push('');
	L.push('## 確かめる項目');
	L.push(...(review.warnings.length === 0 ? ['（なし）'] : review.warnings.slice(0, 200).map((w) => `- ${md(w.where, 200)}: ${md(w.why, 400)}`)));
	if (review.warnings.length > 200) L.push(`- ほか ${review.warnings.length - 200} 件`);
	for (const l of review.lockfiles) {
		L.push('');
		L.push(`## lockfile: ${l.path}`);
		const reg = new Map((review.registry ?? []).filter((r) => r.lockfile === l.path).map((r) => [r.key, r]));
		const bumps = l.added.filter((a) => a.previousVersions.length > 0);
		const fresh = l.added.filter((a) => a.previousVersions.length === 0);
		const describe = (a) => {
			const r = reg.get(a.key);
			const check = r == null ? '' : r.found === false ? '、npm に無い' : r.found == null ? '、npm で確かめられない' : `、integrity ${r.integrityMatches === false ? '不一致' : r.integrityMatches ? '一致' : '—'}${r.install.length > 0 ? `、install スクリプト ${r.install.join('・')}` : ''}${r.license ? `、${safeText(r.license, 40)}` : ''}`;
			const src = a.source.type === 'registry' ? 'npm' : `${a.source.type}: ${md(a.source.where, 160)}`;
			return `- ${md(a.name, 100)} ${md(a.version, 60)}${a.previousVersions.length > 0 ? `（本家・前回は ${a.previousVersions.slice(-3).map((v) => md(v, 40)).join('・')}）` : ''}（${src}${check}）`;
		};
		L.push(`- 新しい依存 ${fresh.length} 件・版上げ ${bumps.length} 件・本家から消えた ${l.removed.length} 件・integrity が違う ${l.integrityChanged.length} 件`);
		if (fresh.length > 0) L.push('', '### 新しい依存', ...fresh.slice(0, 150).map(describe));
		if (bumps.length > 0) L.push('', '### 版上げ', ...bumps.slice(0, 150).map(describe));
		if (l.removed.length > 0) L.push('', '### 本家から消えた（fork が外した）', `- ${l.removed.slice(0, 60).map((k) => md(k, 80)).join('、')}${l.removed.length > 60 ? ` ほか ${l.removed.length - 60} 件` : ''}`);
	}
	for (const p of review.packages) {
		L.push('');
		L.push(`## ${p.path}（${p.keys.join('・')}）`);
		if (p.scripts != null) {
			for (const s of [...p.scripts.lifecycle, ...p.scripts.changed]) L.push(`- scripts.${md(s.name, 60)}: \`${md(s.value, 300)}\`${s.upstream != null ? `（本家: \`${md(s.upstream, 200)}\`）` : '（本家に無い）'}`);
			if (p.scripts.removed.length > 0) L.push(`- 本家から消した scripts: ${p.scripts.removed.join('、')}`);
		}
		for (const d of p.deps.slice(0, 100)) L.push(`- ${d.key}.${md(d.name, 100)}: ${d.spec == null ? '消した' : `\`${md(d.spec, 200)}\``}${d.upstream != null ? `（本家: \`${md(d.upstream, 120)}\`）` : ''}`);
	}
	for (const f of review.files) {
		L.push('');
		L.push(`## ${md(f.path, 200)}${f.why != null ? `（${f.why}）` : ''}${f.truncated ? `（差分 ${f.totalLines} 行のうち先頭だけ）` : ''}`);
		L.push('');
		const fence = '`'.repeat(Math.max(3, ...[...f.diff.matchAll(/`+/g)].map((m) => m[0].length + 1)));
		L.push(`${fence}diff`);
		L.push(f.diff);
		L.push(fence);
	}
	L.push('');
	return L.join('\n');
}
