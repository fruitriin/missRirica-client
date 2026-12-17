// OTA の版名の読み方（Plan 0024、2026-12-18）。シェル・配信のスクリプト（script/ota-publish.mjs）・テストが同じ定義を使う。
// DOM に触れない純粋な関数だけを置く。更新サーバー（updater/src/release.ts。TypeScript の別パッケージ）にも同じ規則があり、
// 両方のテストに同じ例を通して揃える。
//
// 版名の形は 3 つある:
//   - ストアの版（同梱）: `2.0.6`
//   - 古い形の OTA（2026-12-17 まで）: `<ストアの版>+ota.<YYYYMMDD>.<連番>`（例 `2.0.5+ota.20261217.3`）
//   - 新しい形の OTA（2.0.6 から）: `<ストアの版>+ota.<n>.<m>`（例 `2.0.6+ota.3.2`）
//     n はシェル（MissRirica 自身のコード）の更新の番号、m は同じシェルの上でのフォーク・バージョン（variant）の更新の番号。
//     n = 0 はストアの同梱と同じシェル（`2.0.6+ota.0.1` は同梱のシェルに variant だけ足した版）。
//     シェルが変わったら n を +1 して m を 0 に、variant だけが変わったら m を +1 する
// 古い形の日付は 8 桁、新しい形の n・m は 6 桁までに限るので、2 つの形は取り違えない。
// プラグインは major.minor.patch だけをネイティブの版と比べる（`+` 以降は見ない）ので、どの形でも先頭はストアの版のまま

const STORE_RE = /^(\d+\.\d+\.\d+)$/;
const DATE_RE = /^(\d+\.\d+\.\d+)\+ota\.(\d{8})\.(\d{1,4})$/;
const REV_RE = /^(\d+\.\d+\.\d+)\+ota\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

/**
 * 版名を読む。読めなければ null
 * @returns {{ native: string, form: 'store' } | { native: string, form: 'date', date: string, seq: number } | { native: string, form: 'rev', n: number, m: number } | null}
 */
export function parseOtaVersion(version) {
	if (typeof version !== 'string') return null;
	let match = STORE_RE.exec(version);
	if (match != null) return { native: match[1], form: 'store' };
	match = DATE_RE.exec(version);
	if (match != null) return { native: match[1], form: 'date', date: match[2], seq: Number(match[3]) };
	match = REV_RE.exec(version);
	if (match != null) return { native: match[1], form: 'rev', n: Number(match[2]), m: Number(match[3]) };
	return null;
}

/** OTA の版名（古い形・新しい形のどちらか）か */
export const isOtaVersion = (version) => {
	const parsed = parseOtaVersion(version);
	return parsed != null && parsed.form !== 'store';
};

/** 新しい形の版名を組む */
export function formatOtaVersion(native, n, m) {
	return `${native}+ota.${n}.${m}`;
}

const FORM_ORDER = { store: 0, date: 1, rev: 2 };

/**
 * 同じストアの版の中での版名の順（a が古ければ負）。同梱 < 古い形 < 新しい形。
 * 古い形どうしは (日付, 連番)、新しい形どうしは (n, m) の数値で比べる
 * （そのまま数字で比べると、古い形の日付 20261217 が新しい形の n より大きく見えて、新しい版が選ばれなくなる）。
 * 読めない版名は文字列で比べ、読める版名より前に置く
 */
export function compareOtaVersions(a, b) {
	const pa = parseOtaVersion(a);
	const pb = parseOtaVersion(b);
	if (pa == null || pb == null) {
		if (pa == null && pb == null) return String(a).localeCompare(String(b));
		return pa == null ? -1 : 1;
	}
	if (pa.form !== pb.form) return FORM_ORDER[pa.form] - FORM_ORDER[pb.form];
	if (pa.form === 'date') return pa.date !== pb.date ? pa.date.localeCompare(pb.date) : pa.seq - pb.seq;
	if (pa.form === 'rev') return pa.n !== pb.n ? pa.n - pb.n : pa.m - pb.m;
	return 0;
}

/**
 * シェルの更新の番号（Sentry のタグ shell_rev）。同梱は 0、新しい形は n、古い形・読めない版名は null
 */
export function shellRevOf(version) {
	const parsed = parseOtaVersion(version);
	if (parsed == null) return null;
	if (parsed.form === 'store') return 0;
	return parsed.form === 'rev' ? parsed.n : null;
}

/**
 * 利用者に見せるアプリの版（2026-12-18 オーナー回答: n だけを見せる）。
 * 同梱・n = 0 は「2.0.6」、n > 0 は「2.0.6（更新 3）」。m はここには出さず、詳細の版名でだけ見せる。
 * 古い形・読めない版名はそのまま返す
 */
export function shellDisplayVersion(version) {
	const parsed = parseOtaVersion(version);
	if (parsed == null) return typeof version === 'string' && version !== '' ? version : '?';
	if (parsed.form === 'date') return version;
	if (parsed.form === 'store' || parsed.n === 0) return parsed.native;
	return `${parsed.native}（更新 ${parsed.n}）`;
}

/**
 * CHANGELOG.md（アプリの更新）の項目を探すときの名前。新しい形は n までの `2.0.6+ota.3`（見出しにはこの形で書く）、
 * n = 0 と同梱はストアの版 `2.0.6`（ストアの項目）、古い形は版名そのもの
 */
export function shellChangelogKey(version) {
	const parsed = parseOtaVersion(version);
	if (parsed == null) return null;
	if (parsed.form === 'date') return version;
	if (parsed.form === 'store' || parsed.n === 0) return parsed.native;
	return `${parsed.native}+ota.${parsed.n}`;
}

/**
 * 新しい版で起動したときの案内を決める（Plan 0024 項目 3）。
 * @param {string|null} previous 前に起動して案内を済ませた版名（ririca:otaApplied。同梱で起動したときはストアの版）
 * @param {string|null} current 今の版名
 * @returns {'shell' | 'variants' | 'none'} shell: 「アプリを更新しました」を出す、variants: フォーク・バージョンだけが変わった（トーストは出さない）、
 *   none: 何も変わっていない
 */
export function decideUpdateNotice(previous, current) {
	if (previous != null && previous === current) return 'none';
	const cur = parseOtaVersion(current);
	if (cur == null) return 'none';
	// 同梱で起動している（ストアの更新・同梱へ戻した）ときは案内しない（今までどおり）
	if (cur.form === 'store') return 'none';
	// 古い形の版は、今までどおり版名が変われば案内する
	if (cur.form === 'date') return 'shell';
	const prev = parseOtaVersion(previous);
	if (prev != null && prev.native === cur.native) {
		if (prev.form === 'rev') return prev.n === cur.n ? 'variants' : 'shell';
		if (prev.form === 'store') return cur.n === 0 ? 'variants' : 'shell';
		// 古い形の版から新しい形へ（シェルが変わったとみなす）
		return 'shell';
	}
	// 前の版を覚えていない・ストアの版が違う: n = 0 なら同梱と同じシェルなので案内しない
	return cur.n === 0 ? 'variants' : 'shell';
}

/**
 * 取得した版へ切り替えるときに「新しい版を用意しました」を出すか（Plan 0024 項目 3。announce）。
 * 新しい形で n が同じ（フォーク・バージョンだけが変わる）なら出さず、裏に回ったときに黙って切り替える
 */
export function isShellChange(fromVersion, toVersion) {
	const from = parseOtaVersion(fromVersion);
	const to = parseOtaVersion(toVersion);
	if (from == null || to == null || to.form !== 'rev' || from.native !== to.native) return true;
	if (from.form === 'rev') return from.n !== to.n;
	if (from.form === 'store') return to.n !== 0;
	return true;
}

/**
 * 「案内した最大の n」の印（Plan 0024 レビュー L3・L4）。形は { native, n }（ストアの版が変わったら数え直す）。
 * ロールバック・取り下げ・同梱に戻ったあとで同じ n の版にまた来ても、案内を繰り返さないために使う
 */
export function parseShellNoticeMark(raw) {
	try {
		const mark = typeof raw === 'string' ? JSON.parse(raw) : raw;
		if (mark != null && typeof mark.native === 'string' && Number.isInteger(mark.n) && mark.n >= 0) return { native: mark.native, n: mark.n };
	} catch { /* 壊れた印は無いものとして扱う */ }
	return null;
}

/**
 * その版のシェルの更新を、印より先のものとして案内してよいか。新しい形は n が印の n（同じストアの版のとき）より大きいときだけ。
 * 古い形はこれまでどおり（版名の一致だけで判断する）。同梱の版（ストアの版）は案内しない
 */
export function isNewShellRevision(mark, version) {
	const parsed = parseOtaVersion(version);
	if (parsed == null || parsed.form === 'store') return false;
	if (parsed.form === 'date') return true;
	if (parsed.n === 0) return false;
	return mark == null || mark.native !== parsed.native || parsed.n > mark.n;
}

/** 案内したあとの印。新しい形の版だけを覚え、同じストアの版なら大きいほうの n を残す */
export function nextShellNoticeMark(mark, version) {
	const parsed = parseOtaVersion(version);
	if (parsed?.form !== 'rev') return mark ?? null;
	if (mark != null && mark.native === parsed.native && mark.n >= parsed.n) return mark;
	return { native: parsed.native, n: parsed.n };
}
