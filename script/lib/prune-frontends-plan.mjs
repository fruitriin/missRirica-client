// 手元の frontends/ をキャッシュとして扱うときの、残すもの・外すものの決め方（Plan 0028 項目 6）。純関数（test/script/prune-frontends.test.mjs）

/**
 * @param {{ entries: { name: string, isVariant: boolean, mtimeMs: number, bytes?: number }[], bundled: string[], keep: string[], recentDays: number, now: number }} input
 *   isVariant は meta.json を持つ項目（variant の成果物）。持たない項目（client-assets・emoji-assets・_variant-client-assets など素材のキャッシュ）は残す
 * @returns {{ keep: { name: string, reason: string }[], prune: { name: string, bytes: number }[] }}
 */
export function planPrune({ entries, bundled, keep, recentDays, now }) {
	const out = { keep: [], prune: [] };
	const recentMs = recentDays * 86_400_000;
	for (const e of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
		if (e.name.startsWith('.')) continue;
		if (!e.isVariant) out.keep.push({ name: e.name, reason: '素材のキャッシュ。variant ではない' });
		else if (bundled.includes(e.name)) out.keep.push({ name: e.name, reason: 'ストアのビルドに同梱する' });
		else if (keep.includes(e.name)) out.keep.push({ name: e.name, reason: '--keep で指定' });
		else if (now - e.mtimeMs < recentMs) out.keep.push({ name: e.name, reason: `直近 ${recentDays} 日に作った` });
		else out.prune.push({ name: e.name, bytes: e.bytes ?? 0 });
	}
	return out;
}
