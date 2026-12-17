// OTA の版名の採番（Plan 0024 項目 1）。script/ota-publish.mjs が使う。サーバーにも fs にも触らない純粋な関数だけを置く。
//
// 版名は `<ストアの版>+ota.<n>.<m>`（src/shell/ota-version.js）。n はシェルの更新、m はフォーク・バージョン（variant）の更新の番号。
// シェルが変わったかは、シェルの指紋（script/lib/shell-hash.mjs）を直前の release の shell.hash と比べて決める。
//   - 同じストアの版に新しい形の release が無い:
//       同梱のシェルの指紋（script/store-shell-hashes.json）と同じなら n = 0, m = 1、違う・記録が無いなら n = 1, m = 0
//       （古い形の release しか無いときも同じ。移行の最初の 1 回はシェルの更新として数える）
//   - 新しい形の release がある: いちばん新しい release（取り下げたものを含む。版名は重ねられないため）と比べ、
//       指紋が同じなら n はそのままで m を +1、違えば n を +1 して m を 0
//   - 上書き: shell（n を上げる）/ variants（m を上げる）

import { compareOtaVersions, formatOtaVersion, parseOtaVersion, shellChangelogKey } from '../../src/shell/ota-version.js';
import { parseChangelog } from '../../src/shell/changelog.js';

/**
 * 次の版名を決める。
 * @param {object} input
 * @param {string} input.native ストアの版（major.minor.patch）
 * @param {{ version: string, shellHash?: string|null }[]} input.releases そのストアの版向けに登録済みの release（順不同。古い形を含む）
 * @param {string} input.shellHash 今回のシェルの指紋
 * @param {string|null} [input.storeShellHash] 同梱のシェルの指紋（ストアのビルドのときの記録。無ければ null）
 * @param {string|null} [input.storeShellUnusable] 記録はあるが使わなかった理由（dirty など。shell-hash.mjs の storeShellHashInfo）
 * @param {'shell'|'variants'|null} [input.override] 判定の上書き
 * @returns {{ version: string, n: number, m: number, shellChanged: boolean, reason: string, previous: string|null }}
 */
export function decideNextOtaVersion({ native, releases, shellHash, storeShellHash = null, storeShellUnusable = null, override = null }) {
	const revs = (releases ?? [])
		.map((r) => ({ release: r, parsed: parseOtaVersion(r?.version) }))
		.filter(({ parsed }) => parsed != null && parsed.form === 'rev' && parsed.native === native)
		.sort((a, b) => compareOtaVersions(a.release.version, b.release.version));
	const latest = revs.at(-1) ?? null;
	const hasLegacy = (releases ?? []).some((r) => parseOtaVersion(r?.version)?.form === 'date');

	if (latest == null) {
		const sameAsStore = storeShellHash != null && storeShellHash === shellHash;
		let shellChanged;
		let reason;
		if (override === 'shell') {
			shellChanged = true;
			reason = '指定（--shell）でシェルの更新として数えます';
		} else if (override === 'variants') {
			shellChanged = false;
			reason = '指定（--variants-only）で同梱と同じシェルとして数えます';
		} else if (sameAsStore) {
			shellChanged = false;
			reason = `シェルの指紋がストアの同梱（${native}）と同じです`;
		} else if (storeShellHash == null) {
			shellChanged = true;
			reason = storeShellUnusable != null
				? `${storeShellUnusable}。シェルの更新として数えます`
				: `ストアの同梱（${native}）のシェルの指紋の記録がありません${hasLegacy ? '（古い形の版名から移行します）' : ''}`;
		} else {
			shellChanged = true;
			reason = `シェルの指紋がストアの同梱（${native}）と違います${hasLegacy ? '（古い形の版名から移行します）' : ''}`;
		}
		const [n, m] = shellChanged ? [1, 0] : [0, 1];
		return { version: formatOtaVersion(native, n, m), n, m, shellChanged, reason, previous: null };
	}

	const prev = latest.parsed;
	const prevHash = typeof latest.release.shellHash === 'string' && latest.release.shellHash !== '' ? latest.release.shellHash : null;
	let shellChanged;
	let reason;
	if (override === 'shell') {
		shellChanged = true;
		reason = '指定（--shell）でシェルの更新として数えます';
	} else if (override === 'variants') {
		shellChanged = false;
		reason = '指定（--variants-only）でフォーク・バージョンだけの更新として数えます';
	} else if (prevHash == null) {
		shellChanged = true;
		reason = `直前の ${latest.release.version} にシェルの指紋がありません`;
	} else if (prevHash === shellHash) {
		shellChanged = false;
		reason = `シェルの指紋が直前の ${latest.release.version} と同じです`;
	} else {
		shellChanged = true;
		reason = `シェルの指紋が直前の ${latest.release.version} と違います`;
	}
	const maxN = Math.max(...revs.map(({ parsed }) => parsed.n));
	let n;
	let m;
	if (shellChanged) {
		n = maxN + 1;
		m = 0;
	} else {
		n = prev.n;
		m = Math.max(...revs.filter(({ parsed }) => parsed.n === n).map(({ parsed }) => parsed.m)) + 1;
	}
	return { version: formatOtaVersion(native, n, m), n, m, shellChanged, reason, previous: latest.release.version };
}

/**
 * シェルの更新（n が上がる）の版に、CHANGELOG.md の見出し `### アプリ <ストアの版>+ota.<n>` があるか確かめる（Plan 0024 レビュー M2）。
 * 複数の版を並べた見出し（`### アプリ 2.0.6+ota.3 / 2.0.5+ota.4`）も当たる。シェルの更新でない版（m だけ・n = 0）は確かめない。
 * @returns {{ ok: boolean, heading: string|null }} heading は書くべき見出しの例
 */
export function checkChangelogHeading(markdown, { version, shellChanged }) {
	const parsed = parseOtaVersion(version);
	if (!shellChanged || parsed?.form !== 'rev' || parsed.n === 0) return { ok: true, heading: null };
	const key = shellChangelogKey(version);
	const found = parseChangelog(markdown).some((entry) => entry.kind === 'ota' && entry.versions.includes(key));
	return { ok: found, heading: `### アプリ ${key}` };
}
