// Sentry の issue を見やすくするための、報告の種類（タグ kind）・題名・in_app の整え方（2026-12-05）。
//   - 種類: 全イベントにタグ kind を付け、題名の先頭に「[起動]」「[通信]」などを付ける（prefixTitle）
//   - 題名: 圧縮後の名前（「le」「oe」）や Error でない値が投げられたときの意味のない題名を作り直す（rewriteMeaninglessTitle）
//   - in_app: シェルの fetch の包み・Sentry 自身のフレームを in_app から外し、culprit を呼び出し元にする（adjustInAppFrames）
//
// 題名の先頭の種類は、fingerprint を明示している報告（起動・版の不一致・API・通信・テスト・Error でない値）と、
// 題名を作り直した報告にだけ付ける。既定のまとめ方の報告（画面のエラーの大半）は、例外の型が issue のまとめ方の
// 材料に入っているため、型を書き換えると既存の issue が割れる。そのため題名はそのままにし、タグ kind だけを付ける。
//
// Sentry の SDK に依存しない部分だけを置き、node --test で確かめる（test/shell/sentry-event-kind.test.mjs）

import { dropSentryOnlyStack, isSentryBundleFrame } from './misskey-api-error.js';
import { mainException } from './network-failure.js';

/** タグ kind の値と、題名の先頭に付ける種類 */
export const KIND_LABELS = {
	'boot-error': '起動',
	'version-mismatch': '版の不一致',
	api: 'API',
	network: '通信',
	test: 'テスト',
	screen: '画面のエラー',
	shell: 'シェル',
	native: 'ネイティブ',
	ota: 'OTA',
};

/** fingerprint を明示しているか（既定のまとめ方なら false） */
export function hasExplicitFingerprint(event) {
	const fp = event?.fingerprint;
	return Array.isArray(fp) && fp.length > 0 && !(fp.length === 1 && fp[0] === '{{ default }}');
}

/**
 * 題名の先頭に「[種類]」を付ける。例外のイベントは主な例外の型に、メッセージのイベントは message に付ける。
 * 2 回呼んでも二重にしない。付けたら true
 */
export function prefixTitle(event, kind) {
	const label = KIND_LABELS[kind];
	if (label == null || event == null) return false;
	const prefix = `[${label}]`;
	const ex = mainException(event);
	if (ex != null) {
		const type = typeof ex.type === 'string' && ex.type !== '' ? ex.type : 'Error';
		ex.type = type.startsWith(prefix) ? type : `${prefix} ${type}`;
		return true;
	}
	if (typeof event.message === 'string') {
		if (!event.message.startsWith(prefix)) event.message = `${prefix} ${event.message}`;
		return true;
	}
	if (typeof event.logentry?.message === 'string') {
		if (!event.logentry.message.startsWith(prefix)) event.logentry.message = `${prefix} ${event.logentry.message}`;
		return true;
	}
	return false;
}

// 圧縮後の名前（3 文字以下の識別子。「le」「oe」「_e」など）
const MINIFIED_RE = /^[A-Za-z_$][\w$]{0,2}$/;

export function isMinifiedName(name) {
	return typeof name === 'string' && MINIFIED_RE.test(name);
}

// 題名に入れてよいキー名（識別子の形で、id やトークンらしくないもの）
function isSafeKey(key) {
	return /^[A-Za-z_$][\w$-]{0,31}$/.test(key) && !/\d{3,}/.test(key) && !/^[A-Za-z0-9]{16,}$/.test(key);
}

function constructorName(value) {
	try {
		const name = Object.getPrototypeOf(value)?.constructor?.name;
		return typeof name === 'string' ? name : null;
	} catch {
		return null;
	}
}

function isEventLike(value) {
	return typeof value.type === 'string' && 'target' in value && typeof value.preventDefault === 'function';
}

const MAX_KEYS = 8;

/**
 * Error でない値の「型とキーの一覧」を、値そのものを含めずに書く。
 * label は題名用、key は fingerprint 用（文字列の長さなど、毎回変わるものを入れない）
 * @returns {{ label: string, key: string }}
 */
export function describeNonErrorValue(value) {
	if (value === null) return { label: 'null', key: 'null' };
	const type = typeof value;
	if (type === 'string') return { label: `文字列（${value.length} 文字）`, key: 'string' };
	if (type !== 'object') return { label: type, key: type };
	if (Array.isArray(value)) return { label: `配列（${value.length} 件）`, key: 'array' };
	const ctor = constructorName(value);
	const named = ctor != null && ctor !== 'Object' && ctor !== '' && !isMinifiedName(ctor) ? ctor : null;
	if (isEventLike(value)) {
		const eventType = /^[A-Za-z][A-Za-z-]{0,31}$/.test(value.type) ? value.type : '?';
		const name = named ?? 'Event';
		return { label: `${name}（type: ${eventType}）`, key: `event:${name}:${eventType}` };
	}
	let keys;
	try {
		keys = Object.keys(value);
	} catch {
		keys = [];
	}
	const safe = keys.filter(isSafeKey).sort().slice(0, MAX_KEYS);
	const rest = keys.length - safe.length;
	let keyText;
	if (safe.length > 0) keyText = `キー: ${safe.join(', ')}${rest > 0 ? ` ほか ${rest} 件` : ''}`;
	else keyText = keys.length > 0 ? `キー ${keys.length} 件` : 'キーなし';
	const name = named ?? 'オブジェクト';
	return { label: `${name}（${keyText}）`, key: `object:${named ?? 'Object'}:${safe.join(',')}` };
}

/**
 * 意味のない題名を作り直す。対象と書き換え:
 *   - Error でない値（オブジェクト・文字列・null・Event など）が投げられた・reject された
 *       → 型「Error でない値」、値「<型とキーの一覧>・<variant>」、fingerprint ['non-error', <型とキー>, <variant>]
 *         （null・undefined で reject されたときだけは ['non-error', 'null' | 'undefined'] で variant を分けない）。
 *         値そのもの（SDK が message・value・extra.__serialized__ に入れる写し）は消す（トークンなどが混ざりうる）
 *   - 例外の型が圧縮後の名前（「le」など） → 型「名前が圧縮された例外」、値「<元の値>・<variant>」
 *   - 例外の値が圧縮後の名前 → 値「意味のないメッセージ「le」・<variant>」（型は変えない）
 * hasReason は hint.originalException があるか（undefined で reject されたときと、元の値が無いときを分ける）。
 * 書き換えた種類（'non-error' / 'minified-type' / 'minified-value'）を返す。対象でなければ null
 */
export function rewriteMeaninglessTitle(event, reason, { variant, hasReason = reason !== undefined } = {}) {
	const ex = mainException(event);
	if (ex == null) return null;
	const v = typeof variant === 'string' && variant !== '' ? variant : 'variant なし';
	const nonError = hasReason ? !(reason instanceof Error) : ex.mechanism?.synthetic === true;
	if (nonError) {
		const d = describeNonErrorValue(reason);
		ex.type = 'Error でない値';
		ex.value = `${d.label}・${v}`;
		// synthetic のままだと Sentry は題名にスタックの関数名（圧縮後の名前）を使う
		if (ex.mechanism != null && 'synthetic' in ex.mechanism) delete ex.mechanism.synthetic;
		dropSentryOnlyStack(ex);
		delete event.message;
		if (event.extra != null) delete event.extra.__serialized__;
		// null・undefined は variant で分けない（2026-12-10、MISSRIRICA-5F と 4N。idb-keyval のトランザクションが error なしで止まり
		// reject(tx.error = null) になる Misskey 本体の同じ原因が、variant ごとに別の issue になっていた）。variant はタグに残る。
		// 元の値が渡らない（hasReason が false。synthetic で判定した）ときは値が分からないので、今までどおり variant で分ける
		const plainEmpty = hasReason && (reason === null || reason === undefined);
		event.fingerprint = plainEmpty ? ['non-error', d.key] : ['non-error', d.key, v];
		return 'non-error';
	}
	if (isMinifiedName(ex.type)) {
		const value = typeof ex.value === 'string' && ex.value !== '' && !isMinifiedName(ex.value) ? ex.value : 'メッセージなし';
		ex.type = '名前が圧縮された例外';
		ex.value = `${value}・${v}`;
		return 'minified-type';
	}
	if (isMinifiedName(ex.value)) {
		ex.value = `意味のないメッセージ「${ex.value}」・${v}`;
		return 'minified-value';
	}
	return null;
}

// シェルの同梱のファイル（app:///launcher.js など。variant の app:///vite/… は含まない）
const SHELL_FILE_RE = /^app:\/\/\/(?!vite\/)[^/]+\.js$/;
// シェルの fetch の包み（launcher.js の window.fetch = … と、その中の nativeFetch など）
const SHELL_FETCH_FN_RE = /(^|[.\s])(fetch|nativeFetch|originalFetch|nativeGetJson)$/;
const VITE_FILE_RE = /^app:\/\/\/vite\//;

function isShellFrame(frame) {
	return typeof frame?.filename === 'string' && SHELL_FILE_RE.test(frame.filename);
}

/**
 * in_app を整え、culprit（Sentry が題名の下に出す「どこで」）を呼び出し元にする。
 *   - Sentry 自身（app:///sentry.js）のフレームは in_app にしない
 *   - シェルの fetch の包みのフレーム（関数名が window.fetch など）は in_app にしない
 *   - 通信の失敗（network が true）では、Misskey のコード（app:///vite/…）より上（呼ばれた側）のシェルのフレームを
 *     すべて in_app にしない（関数名の無い包みの中の無名関数も含めるため）
 *   - Misskey のコード（app:///vite/…）は in_app にする
 */
export function adjustInAppFrames(event, { network = false } = {}) {
	for (const ex of event?.exception?.values ?? []) {
		const frames = ex?.stacktrace?.frames;
		if (!Array.isArray(frames)) continue;
		// frames は古い順（最後が例外の起きた場所）
		let lastVite = -1;
		frames.forEach((f, i) => {
			if (typeof f?.filename === 'string' && VITE_FILE_RE.test(f.filename)) lastVite = i;
		});
		frames.forEach((f, i) => {
			if (f == null) return;
			if (isSentryBundleFrame(f)) f.in_app = false;
			else if (typeof f.filename === 'string' && VITE_FILE_RE.test(f.filename)) f.in_app = true;
			else if (isShellFrame(f) && SHELL_FETCH_FN_RE.test(f.function ?? '')) f.in_app = false;
			else if (network && lastVite >= 0 && i > lastVite && isShellFrame(f)) f.in_app = false;
		});
	}
}

/** 主な例外のスタックの、いちばん上（例外の起きた側）の in_app のフレーム */
export function topInAppFrame(event) {
	const frames = mainException(event)?.stacktrace?.frames;
	if (!Array.isArray(frames)) return null;
	for (let i = frames.length - 1; i >= 0; i--) {
		if (frames[i]?.in_app === true) return frames[i];
	}
	return null;
}

/**
 * Capacitor のプラグインの呼び出しの失敗（CapacitorException）か。
 * capacitorException は window.Capacitor.Exception（ネイティブブリッジのクラス）。無ければクラス名で見る
 */
export function isCapacitorException(reason, capacitorException) {
	if (reason == null || typeof reason !== 'object') return false;
	if (typeof capacitorException === 'function' && reason instanceof capacitorException) return true;
	return constructorName(reason) === 'CapacitorException';
}

/**
 * 既定のまとめ方の報告の種類。'native'（プラグインの呼び出しの失敗）/ 'shell'（例外の起きた側がシェルのファイル）/
 * 'screen'（それ以外。Misskey の画面のエラー）
 */
export function classifyKind(event, reason, { capacitorException } = {}) {
	if (isCapacitorException(reason, capacitorException)) return 'native';
	const top = topInAppFrame(event);
	if (top != null && isShellFrame(top)) return 'shell';
	return 'screen';
}

// 送る側（launcher.js・live-update.js）が作る報告の種類。シェル自身の報告なので layer は shell
const SHELL_REPORT_KINDS = new Set(['boot-error', 'version-mismatch', 'ota', 'test']);

/**
 * どこで起きたか（タグ layer: 'frontend' | 'shell' | 'native' | 'unknown'。2026-12-20、Plan 0015 項目 2）。
 * kind は報告の種類（通信・API・画面のエラーなど）で、layer は出どころ。通信の失敗と API のエラーでも、
 * Misskey の画面（frontend）が呼んだのか、シェル（Riricaメニュー・ログイン・通知など）が呼んだのかを一覧で絞れるようにする。
 *   - 送る側でタグを付けたシェルの報告（起動・版の不一致・OTA・テスト）→ shell
 *   - プラグインの呼び出しの失敗（kind: native）→ native
 *   - それ以外は、主な例外のスタックを例外の起きた側から見て、in_app のフレームが Misskey のコード（app:///vite/…）なら frontend、
 *     シェルの同梱のファイルなら shell。adjustInAppFrames のあとに呼ぶ（シェルの fetch の包みは in_app から外れていて、
 *     通信の失敗では呼び出し元を見る）
 *   - スタックが無い（Error でない値・SDK だけのスタックを消した API のエラーなど）→ unknown
 * Sentry のサーバーは app:// のフレームを in_app にし直すので（sentry/lang/javascript/processing.py の is_in_app）、
 * 一覧の culprit はシェルの fetch の包みを指すことがある。layer は端末側で決めるのでその影響を受けない
 */
export function layerOf(event, kind) {
	if (SHELL_REPORT_KINDS.has(kind)) return 'shell';
	if (kind === 'native') return 'native';
	const frames = mainException(event)?.stacktrace?.frames;
	if (!Array.isArray(frames)) return 'unknown';
	for (let i = frames.length - 1; i >= 0; i--) {
		const f = frames[i];
		if (f == null || f.in_app === false || isSentryBundleFrame(f)) continue;
		if (typeof f.filename === 'string' && VITE_FILE_RE.test(f.filename)) return 'frontend';
		if (isShellFrame(f)) return 'shell';
	}
	return 'unknown';
}
