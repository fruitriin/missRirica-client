// beforeSend のうち、報告の種類分け・まとめ方・題名・タグを整える部分（2026-12-05）。
// entry.js の beforeSend から呼ぶ。Sentry の SDK に依存せず、端末の状態（前面か・オンラインか・今のパス）は
// 引数で受け取るので、node --test で通しで確かめられる（test/shell/sentry-shape-event.test.mjs）。
//
// 種類（タグ kind）と題名の先頭:
//   boot-error [起動] / version-mismatch [版の不一致] / test [テスト] … 送る側（entry.js の withScope）でタグを付けてある
//   ota [OTA] … ライブアップデートの取得の失敗・ロールバック（entry.js の reportOtaFailure。2.0.4）
//   api [API] … Misskey の API のエラー（misskey-api-error.js）
//   network [通信] … 通信そのものの失敗（network-failure.js。端末の状態によるものは送らない）
//   screen [画面のエラー] / shell / native … それ以外（event-kind.js の classifyKind）
// 題名の先頭の種類は、まとめ方（fingerprint）を明示した報告と、題名を作り直した報告にだけ付ける（event-kind.js の冒頭の説明）
// 全イベントにタグ layer（出どころ: frontend / shell / native / unknown。2026-12-20、Plan 0015）も付ける

import { adjustInAppFrames, classifyKind, hasExplicitFingerprint, layerOf, prefixTitle, rewriteMeaninglessTitle } from './event-kind.js';
import { apiEndpointOf, isMisskeyApiError, rewriteMisskeyApiErrorEvent } from './misskey-api-error.js';
import { isNetworkFailureEvent, rewriteNetworkFailureEvent } from './network-failure.js';
import {
	isAbortError, isAiScriptError, isAlreadyStateApiError, isRemoteLookupFailure, isDevEvent, isEmptyRejectionAroundVisibilityChange, isRestrictedTokenAdminDenied,
	isVanishedNoteReaction, isViewTransitionAborted,
	shouldDropNetworkFailure, shouldDropNetworkFailureBeforeFirstApi,
} from './noise-filter.js';
import { routeShape } from './screen-route.js';
import { decideIdbLost, isIdbConnectionLost } from '../shell/idb-lost.js';
import { decideStorageFull, isQuotaExceededError, reloadDecidedOnThisPage } from '../shell/storage-full.js';

/**
 * @param {object} event Sentry のイベント（書き換える）
 * @param {object} [hint] beforeSend の hint
 * @param {object} env
 * @param {boolean} [env.devOptIn] 開発の環境からも送る（localStorage の ririca:sentryDevReports）
 * @param {{ first(reason: unknown): boolean }} env.seenApiErrors 同じ API のエラーを 2 回送らないための記録
 * @param {{ online?: boolean, visibilityState?: string, msSinceForeground?: number|null, msSinceVisibilityChange?: number|null }} [env.foreground] 端末の状態
 *   （msSinceVisibilityChange は前面に戻る・裏に回るのどちらかが最後に起きてからの時間）
 * @param {{ booting?: boolean, apiSucceeded?: boolean }|null} [env.apiState] Misskey の画面の起動を始めたか・API が 1 件でも成功したか（launcher.js の bootApiState）
 * @param {string} [env.pathname] 今のパス（タグ screen の元）
 * @param {Function} [env.capacitorException] window.Capacitor.Exception
 * @param {{ now: number, lastReloadAt: number|null, pageStartedAt: number }} [env.idbLost] IndexedDB の接続切れで読み直したかの記録（idb-lost.js）
 * @param {{ now: number, lastReloadAt: number|null, pageStartedAt: number }} [env.storageFull] localStorage の容量超過で読み直したかの記録（storage-full.js）
 * @param {{ allow(event: object): boolean }} [env.repeatLimiter] 同じエラーをページの読み込みごとに数件までにする数え（repeat-limit.js）
 * @returns {object|null} 送るイベント。送らないなら null
 */
export function shapeEvent(event, hint, env) {
	const reason = hint?.originalException;
	// MissRirica では直せない報告は送らない（判定と落とす理由は noise-filter.js）
	if (isAiScriptError(reason)) return null;
	if (isAbortError(reason)) return null;
	if (isViewTransitionAborted(reason)) return null;
	// 前面に戻る・裏に回る瞬間の reject(null / undefined)（WebKit の IndexedDB の切断。noise-filter.js）
	if (isEmptyRejectionAroundVisibilityChange(reason, { hasReason: hint != null && 'originalException' in hint, ...env.foreground })) return null;
	if (isDevEvent(event, { optIn: env.devOptIn === true })) return null;
	// IndexedDB の接続切れ（WebKit）は、シェルが自動で読み直すので送らない。読み直した直後にまた出て、
	// 読み直しをあきらめたものだけ、タグ idb_lost: after-reload を付けて送る（launcher.js の installIdbLostReload）
	if (isIdbConnectionLost(reason) || isIdbConnectionLost(event.exception?.values?.[0]?.value)) {
		if (decideIdbLost(env.idbLost ?? { now: 0, lastReloadAt: null, pageStartedAt: 0 }) === 'reload') return null;
		event.tags = { ...event.tags, idb_lost: 'after-reload' };
	}
	// 起動中の localStorage の容量超過（IndexedDB が使えず Misskey の画面が localStorage に逃げたもの）。シェルがこのページで
	// 読み直しを決めたものは送らない。読み直したあとのページでまた出たものは、タグ storage_full: after-reload を付けて送る
	// （起動の失敗としては launcher.js が原因 storage-full で別に報告する。2026-12-16、MISSRIRICA-6S・6R。storage-full.js）
	if (isQuotaExceededError(reason) || isQuotaExceededError(event.exception?.values?.[0]?.type)) {
		const state = env.storageFull ?? { now: 0, lastReloadAt: null, pageStartedAt: 0 };
		if (reloadDecidedOnThisPage(state)) return null;
		if (state.lastReloadAt != null && decideStorageFull(state) === 'give-up') event.tags = { ...event.tags, storage_full: 'after-reload' };
	}
	const variant = event.tags?.variant;
	let kind = typeof event.tags?.kind === 'string' && event.tags.kind !== '' ? event.tags.kind : null;
	let retitled = null;
	if (kind == null) {
		if (isMisskeyApiError(reason)) {
			// Misskey の API のエラー（{ code, id, kind, message }）は読める形に直し、code ごとに 1 issue にまとめる。
			// ALREADY_* は利用者の操作とサーバーの状態がぶつかっただけなので送らない（noise-filter.js）
			if (isAlreadyStateApiError(reason)) return null;
			// MiAuth・手入力のトークンで管理用の API が権限不足になったもの（トークンに管理の権限が付かない）は送らない
			if (isRestrictedTokenAdminDenied(reason, { tokenKind: event.tags?.token_kind, endpoint: apiEndpointOf(reason, event.breadcrumbs) })) return null;
			// リモートの投稿・ユーザーを取りに行って取れなかった（ap/show の REQUEST_FAILED）は送らない
			if (isRemoteLookupFailure(reason, { endpoint: apiEndpointOf(reason, event.breadcrumbs) })) return null;
			// 消えたノートへのリアクション（notes/reactions/create・delete・notes/reactions の NO_SUCH_NOTE）は送らない
			if (isVanishedNoteReaction(reason, { endpoint: apiEndpointOf(reason, event.breadcrumbs) })) return null;
			if (!env.seenApiErrors.first(reason)) return null;
			rewriteMisskeyApiErrorEvent(event, reason);
			kind = 'api';
		} else if (isNetworkFailureEvent(event, reason)) {
			// 通信そのものの失敗。端末の状態によるもの・起動から API がまだ 1 件も成功していない間のもの（起動の経路が扱う）は
			// 送らず、それ以外は接続先のホストと variant ごとにまとめる
			if (shouldDropNetworkFailure(env.foreground)) return null;
			if (shouldDropNetworkFailureBeforeFirstApi(env.apiState)) return null;
			rewriteNetworkFailureEvent(event, { variant });
			kind = 'network';
		} else {
			// 圧縮後の名前・Error でない値の、意味のない題名を作り直す
			retitled = rewriteMeaninglessTitle(event, reason, { variant, hasReason: hint != null && 'originalException' in hint });
		}
	}
	adjustInAppFrames(event, { network: kind === 'network' });
	kind ??= classifyKind(event, reason, { capacitorException: env.capacitorException });
	if (retitled === 'non-error' || retitled === 'minified-type' || hasExplicitFingerprint(event)) prefixTitle(event, kind);
	// layer は出どころ（frontend / shell / native / unknown。event-kind.js の layerOf）
	event.tags = { ...event.tags, kind, layer: layerOf(event, kind), screen: routeShape(env.pathname) };
	// 同じエラーはページの読み込みごとに数件まで（起動エラー・版の不一致・テスト送信・フィードバックは数えない）
	if (env.repeatLimiter != null && !env.repeatLimiter.allow(event)) return null;
	return event;
}
