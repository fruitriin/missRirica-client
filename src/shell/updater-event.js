// @capgo/capacitor-updater 9.x のイベントの読み取り（Plan 0019）。
// 9.0.0 から、プラグインはすべてのイベントを 'updaterEvent' 1 本で { type, data } として送る（iOS・Android とも）。
// 'download' などの個別のイベント名で addListener しても何も届かない

/**
 * updaterEvent が取得の進み具合（type: 'download'）なら 0〜100 の percent を返す。それ以外は null
 * @param {unknown} event
 */
export function downloadPercentOf(event) {
	if (event == null || typeof event !== 'object') return null;
	const { type, data } = /** @type {{ type?: unknown, data?: { percent?: unknown } }} */ (event);
	if (type !== 'download') return null;
	const percent = Number(data?.percent);
	if (!Number.isFinite(percent)) return null;
	return Math.max(0, Math.min(100, percent));
}
