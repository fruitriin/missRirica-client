// 言語別の OTA 配信の純粋な判定ロジック。
// 端末が使う言語と「他のサーバー／variant で使っている言語」を自動収集して事前取得し、
// 未取得の言語へ切り替えたときはオンデマンド取得・オフライン時は手元言語へのフォールバックを行う。

export const USED_LANGS_KEY = 'ririca:usedLangs';
export const WANTED_LANGS_KEY = 'ririca:wantedLangs';
export const DEFAULT_BUNDLED_LANGS = ['ja-JP', 'en-US', 'ja-KS'];
export const LANG_GRACE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * 言語文字列を同梱候補（例: ['en-US', 'ja-JP', 'ja-KS']）の 1 つへ正規化する。
 * 同じ主言語サブタグ（例: 'ja'）が複数あるときは標準（ja-JP / en-US）を優先する。
 * @param {unknown} raw
 * @param {readonly string[]} [supportedLangs]
 * @returns {string | null}
 */
export function normalizeBundledLang(raw, supportedLangs = DEFAULT_BUNDLED_LANGS) {
	if (typeof raw !== 'string') return null;
	const trimmed = raw.trim().replaceAll('_', '-');
	if (trimmed === '') return null;
	const list = Array.isArray(supportedLangs) && supportedLangs.length > 0 ? supportedLangs : DEFAULT_BUNDLED_LANGS;
	if (list.includes(trimmed)) return trimmed;
	const lower = trimmed.toLowerCase();
	const ciExact = list.find((l) => l.toLowerCase() === lower);
	if (ciExact != null) return ciExact;
	const primary = lower.split('-')[0];
	if (primary === '') return null;
	// 'ja' はアルファベット順でも 'ja-JP' < 'ja-KS' だが、明示的に ja-JP / en-US を優先してぶれないようにする
	if (primary === 'ja' && list.includes('ja-JP')) return 'ja-JP';
	if (primary === 'en' && list.includes('en-US')) return 'en-US';
	return list.find((l) => l.toLowerCase().split('-')[0] === primary) ?? null;
}

/**
 * Misskey の loader/boot.js が実際に読み込む言語を予測する。
 * localStorage.lang → navigator.language → en-US → ja-JP → 先頭言語 の順（boot.js の判定に合わせる）。
 * @param {unknown} storedLang
 * @param {unknown} navigatorLang
 * @param {readonly string[]} [supportedLangs]
 * @returns {string}
 */
export function resolveBootLang(storedLang, navigatorLang, supportedLangs = DEFAULT_BUNDLED_LANGS) {
	const list = Array.isArray(supportedLangs) && supportedLangs.length > 0 ? supportedLangs : DEFAULT_BUNDLED_LANGS;
	// boot.js は localStorage.lang の完全一致をまず見る
	if (typeof storedLang === 'string' && list.includes(storedLang)) return storedLang;
	const fromStored = normalizeBundledLang(storedLang, list);
	if (fromStored != null) return fromStored;
	const fromNav = normalizeBundledLang(navigatorLang, list);
	if (fromNav != null) return fromNav;
	if (list.includes('en-US')) return 'en-US';
	if (list.includes('ja-JP')) return 'ja-JP';
	return list[0];
}

/**
 * 他サーバー（他 variant）の退避済みプロファイル（ririca:profile:*）から使われている言語をすべて集める。
 * これにより、別サーバー・別 variant で使っている言語をあらかじめ OTA で一括取得できる。
 * @param {{ length: number, key: (i: number) => string | null, getItem: (k: string) => string | null } | null} storage
 * @param {readonly string[]} [supportedLangs]
 * @param {string} [profilePrefix]
 * @returns {string[]}
 */
export function collectProfileLangs(storage, supportedLangs = DEFAULT_BUNDLED_LANGS, profilePrefix = 'ririca:profile:') {
	if (storage == null || typeof storage.length !== 'number') return [];
	const langs = new Set();
	for (let i = 0; i < storage.length; i++) {
		const key = storage.key(i);
		if (key == null || !key.startsWith(profilePrefix)) continue;
		try {
			const data = JSON.parse(storage.getItem(key) ?? 'null');
			if (data == null || typeof data !== 'object') continue;
			const lang = normalizeBundledLang(data.lang, supportedLangs);
			if (lang != null) langs.add(lang);
		} catch { /* 壊れたプロファイルは無視 */ }
	}
	return [...langs].sort();
}

/**
 * 使った言語を ririca:usedLangs に記録する（30 日猶予の基準時刻を更新）。
 * @param {{ getItem: (k: string) => string | null, setItem: (k: string, v: string) => void } | null} storage
 * @param {unknown} lang
 * @param {readonly string[]} [supportedLangs]
 * @param {number} [now]
 * @returns {string | null}
 */
export function recordUsedLang(storage, lang, supportedLangs = DEFAULT_BUNDLED_LANGS, now = Date.now()) {
	const normalized = normalizeBundledLang(lang, supportedLangs);
	if (normalized == null || storage == null) return normalized;
	let usage = {};
	try {
		const parsed = JSON.parse(storage.getItem(USED_LANGS_KEY) ?? '{}');
		if (parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)) usage = parsed;
	} catch { usage = {}; }
	usage[normalized] = now;
	try { storage.setItem(USED_LANGS_KEY, JSON.stringify(usage)); } catch { /* 書けなくても続ける */ }
	return normalized;
}

/**
 * この端末が OTA で取得すべき言語一覧（ソート済み・重複なし）を返す。
 * 現在の言語・他サーバーのプロファイル（他 variant で使っている言語）・直近 30 日の使用履歴・extra を合算する。
 * @param {{
 *   storage: { length: number, key: (i: number) => string | null, getItem: (k: string) => string | null, setItem?: (k: string, v: string) => void } | null,
 *   navigatorLang?: string,
 *   supportedLangs?: readonly string[],
 *   extra?: readonly unknown[],
 *   now?: number,
 *   graceMs?: number,
 * }} options
 * @returns {string[]}
 */
export function collectNeededLangs({
	storage,
	navigatorLang = '',
	supportedLangs = DEFAULT_BUNDLED_LANGS,
	extra = [],
	now = Date.now(),
	graceMs = LANG_GRACE_MS,
}) {
	const langs = new Set();
	for (const raw of extra ?? []) {
		const n = normalizeBundledLang(raw, supportedLangs);
		if (n != null) langs.add(n);
	}
	const currentStored = storage?.getItem?.('lang') ?? null;
	const currentNorm = normalizeBundledLang(currentStored, supportedLangs);
	if (currentNorm != null) langs.add(currentNorm);
	for (const pLang of collectProfileLangs(storage, supportedLangs)) langs.add(pLang);
	for (const wLang of collectDeferredWantedLangs(storage, supportedLangs)) langs.add(wLang);

	// 30 日以内に使った言語を残し、期限切れは掃除する
	if (storage != null) {
		let usage = {};
		let dirty = false;
		try {
			const parsed = JSON.parse(storage.getItem(USED_LANGS_KEY) ?? '{}');
			if (parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)) usage = parsed;
		} catch { usage = {}; }
		const kept = {};
		for (const [k, at] of Object.entries(usage)) {
			const norm = normalizeBundledLang(k, supportedLangs);
			const ts = Number(at);
			if (norm != null && Number.isFinite(ts) && now - ts <= graceMs) {
				langs.add(norm);
				kept[norm] = Math.max(kept[norm] ?? 0, ts);
				if (norm !== k) dirty = true;
			} else {
				dirty = true;
			}
		}
		if (dirty) {
			try { storage.setItem?.(USED_LANGS_KEY, JSON.stringify(kept)); } catch { /* 書けなくても続ける */ }
		}
	}

	// 初回起動などでまだ lang が決まっていない場合は OS 言語（または boot.js の既定）を入れる
	if (currentNorm == null || langs.size === 0) {
		langs.add(resolveBootLang(currentStored, navigatorLang, supportedLangs));
	}
	return [...langs].sort();
}

/**
 * 要求言語がオフライン等で取得できないとき、手元にある言語から最適なフォールバックを選ぶ。
 * 同じ主言語（ja-KS → ja-JP など）→ ja-JP → en-US → 先頭の順。
 * @param {string} requestedLang
 * @param {readonly string[]} availableLangs
 * @returns {string | null}
 */
export function pickFallbackLang(requestedLang, availableLangs) {
	if (!Array.isArray(availableLangs) || availableLangs.length === 0) return null;
	if (availableLangs.includes(requestedLang)) return requestedLang;
	const primary = typeof requestedLang === 'string' ? requestedLang.toLowerCase().split('-')[0] : '';
	if (primary !== '') {
		if (primary === 'ja' && availableLangs.includes('ja-JP')) return 'ja-JP';
		if (primary === 'en' && availableLangs.includes('en-US')) return 'en-US';
		const samePrimary = availableLangs.find((l) => l.toLowerCase().split('-')[0] === primary);
		if (samePrimary != null) return samePrimary;
	}
	if (availableLangs.includes('ja-JP')) return 'ja-JP';
	if (availableLangs.includes('en-US')) return 'en-US';
	return availableLangs[0];
}

function readWantedMap(storage) {
	if (storage == null) return {};
	try {
		const parsed = JSON.parse(storage.getItem(WANTED_LANGS_KEY) ?? '{}');
		return parsed != null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
	} catch {
		return {};
	}
}

function writeWantedMap(storage, map) {
	if (storage == null) return;
	try {
		if (Object.keys(map).length === 0) storage.removeItem?.(WANTED_LANGS_KEY);
		else storage.setItem?.(WANTED_LANGS_KEY, JSON.stringify(map));
	} catch { /* 書けなくても続ける */ }
}

/** 一時フォールバックで保留している希望言語を全サーバー分から集める（裏の OTA 更新で自動取得するため） */
export function collectDeferredWantedLangs(storage, supportedLangs = DEFAULT_BUNDLED_LANGS) {
	const map = readWantedMap(storage);
	const langs = new Set();
	for (const entry of Object.values(map)) {
		const norm = normalizeBundledLang(entry?.wanted, supportedLangs);
		if (norm != null) langs.add(norm);
	}
	return [...langs].sort();
}

/**
 * オフライン等で一時的に fallback 言語で開くとき、本来の希望言語（wanted）を覚えておく。
 * 次回起動時に localStorage.lang が fallback のままなら wanted を再試行し、利用者が設定で別言語へ変えていればそちらを尊重する。
 */
export function saveDeferredWantedLang(storage, instanceUrl, wanted, fallback) {
	if (storage == null || typeof instanceUrl !== 'string' || instanceUrl === '') return;
	const map = readWantedMap(storage);
	map[instanceUrl] = { wanted, fallback };
	writeWantedMap(storage, map);
}

/** 希望言語の保留を解除する（取得できた・利用者が別言語を選んだ） */
export function clearDeferredWantedLang(storage, instanceUrl) {
	if (storage == null || typeof instanceUrl !== 'string' || instanceUrl === '') return;
	const map = readWantedMap(storage);
	if (!Object.hasOwn(map, instanceUrl)) return;
	delete map[instanceUrl];
	writeWantedMap(storage, map);
}

/**
 * 保留中の希望言語（ririca:wantedLangs）を踏まえて、今回の起動で使うべき言語を決める。
 * @returns {{ wantedLang: string, fromDeferred: boolean }}
 */
/**
 * 起動の前に localStorage.lang へ書いておく言語を返す（書かなくてよいときは null）。
 * シェルが「揃っている」と確かめた言語を、boot.js にそのまま使わせるため。
 * fork の boot.js は言語の決め方が本家と違うことがある（misskey.io は lang が無いと navigator を見ずに ja-JP にする）。
 * 予測が外れると、言語別の配信で届いていない言語を読みに行って APP_IMPORT で止まる（MISSRIRICA-6X）
 * @param {unknown} storedLang 今の localStorage.lang
 * @param {string} bootLang シェルが確かめた言語
 * @returns {string | null}
 */
export function langToPin(storedLang, bootLang) {
	if (typeof bootLang !== 'string' || bootLang === '') return null;
	return storedLang === bootLang ? null : bootLang;
}

export function resolveDesiredBootLang({ storage, instanceUrl, navigatorLang = '', supportedLangs = DEFAULT_BUNDLED_LANGS }) {
	const storedLang = storage?.getItem?.('lang') ?? null;
	const map = readWantedMap(storage);
	const deferred = typeof instanceUrl === 'string' && Object.hasOwn(map, instanceUrl) ? map[instanceUrl] : null;
	const deferredWanted = normalizeBundledLang(deferred?.wanted, supportedLangs);
	if (deferredWanted != null) {
		if (storedLang == null || storedLang === deferred?.fallback) {
			return { wantedLang: deferredWanted, fromDeferred: true };
		}
		// 利用者が一時フォールバック中に設定から別言語へ切り替えたので保留を消す
		clearDeferredWantedLang(storage, instanceUrl);
	}
	return { wantedLang: resolveBootLang(storedLang, navigatorLang, supportedLangs), fromDeferred: false };
}
