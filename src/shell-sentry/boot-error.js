// frontend の起動エラーの報告（entry.js の reportBootError）の題名と fingerprint（2026-12-05）。
// 以前は variant ごとに 1 つの issue にまとめていたため、通信の失敗と別の原因（APP_IMPORT の
// `reading 'accounts'` など）が同じ issue に混ざっていた。原因の種類（src/shell/boot-network.js の
// classifyBootError）と variant の組で issue を分け、題名にも原因の種類を出す

const CAUSE_LABELS = {
	network: '通信できない・API が全部失敗',
	// 2026-12-07: サーバーが CORS のヘッダーを返さない（アプリからの接続を受け付けない。Misskey 以外の実装など）
	cors: 'CORS なし・アプリからの接続を受け付けないサーバー',
	'app-import': 'APP_IMPORT・スクリプトの読み込みか初期化の失敗',
	// 2026-12-16: ネイティブの診断でサーバーが 5xx を返す（サーバーの停止。MISSRIRICA-6P）
	'server-down': 'サーバーが 5xx を返す・サーバーの停止',
	// 2026-12-16: IndexedDB が使えず、Misskey の画面が localStorage に逃げて容量超過（MISSRIRICA-6S・6R。シェルが一度読み直しても直らなかったもの）
	'storage-full': 'IndexedDB が使えず localStorage が容量超過',
	other: 'その他',
};

/** 知らない値は 'other' に寄せる（古い launcher.js から cause なしで呼ばれても動く） */
export function normalizeBootCause(cause) {
	return Object.hasOwn(CAUSE_LABELS, cause) ? cause : 'other';
}

/**
 * サーバーの停止（server-down）は、variant ではなくサーバー（host）ごとにまとめる（2026-12-16、MISSRIRICA-6P）。
 * MissRirica では直せないので、どのサーバーが止まっていたかの記録として残す
 */
export function bootErrorFingerprint(cause, variant, host) {
	const normalized = normalizeBootCause(cause);
	if (normalized === 'server-down') return ['boot-error', normalized, String(host ?? '')];
	return ['boot-error', normalized, String(variant ?? '')];
}

export function bootErrorTitle(cause, variant, host) {
	const normalized = normalizeBootCause(cause);
	const where = normalized === 'server-down' ? host : variant;
	return `frontend の起動に失敗（${CAUSE_LABELS[normalized]}）: ${where}`;
}

/** 報告の level。サーバーの停止は MissRirica の不具合ではないので warning、ほかは error */
export function bootErrorLevel(cause) {
	return normalizeBootCause(cause) === 'server-down' ? 'warning' : 'error';
}
