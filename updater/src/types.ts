// 更新サーバーの型。保存の形は README ではなくここを正とする。
//
// R2（BUCKET）
//   files/<keyId>/<sha256>  … 配るファイル本体。sha256 は平文の sha256（hex）。keyId が 'plain' 以外なら
//                             AES-128-CBC で暗号化したもの（鍵は版をまたいで固定。script/ota-keygen.mjs 参照）
//   parts/<sha256>.json     … manifest の断片（エントリの JSON をカンマでつないだもの。前後の [] は無い）。
//                             シェル 1 つ・variant ごとに 1 つ。中身が同じなら版をまたいで同じキーになる
// KV（UPDATER）
//   config                  … 配信の設定（UpdaterConfig）
//   releases:<ストアの版>    … その版向けに出した版名の一覧（古い順）
//   release:<版名>           … 版のメタデータ（Release）。variant の起動情報（assets）と組み方の版（buildFormat）も持つ（Plan 0028）
//   recent:<ストアの版>      … /check 用のスナップショット（最新 RECENT_RELEASES 件の ReleaseSummary）。
//                             /check が読む項目だけを持ち、断片の分け方・assets は持たない（Plan 0028 項目 1。古い形の全項目入りでも読める）

export interface Env {
	BUCKET: R2Bucket;
	UPDATER: KVNamespace;
	/** 管理 API（/admin/*）の Bearer トークン（wrangler secret put ADMIN_TOKEN）。未設定なら管理 API は使えない */
	ADMIN_TOKEN?: string;
}

export type Platform = 'ios' | 'android';
export type Channel = 'beta' | 'production';

export interface UpdaterConfig {
	/** 緊急停止。true のあいだ /check は新しい版を返さない */
	paused: boolean;
	/** 審査中など、配らないビルド番号（プラットフォームごと） */
	holdBuilds: Record<Platform, string[]>;
	/** beta の版も受け取るビルド番号（TestFlight / App Distribution のビルド） */
	betaBuilds: Record<Platform, string[]>;
	/**
	 * ストアで公開中の最新版（major.minor.patch。プラットフォームごと）。設定されていれば /check の応答の store に載せ、
	 * それより古い版の端末のシェルが「ストアの更新もあります」と知らせる。段階的公開のあいだは設定しない
	 * （完全公開にしてから設定する。CLAUDE.repo.md のライブアップデートの節）
	 */
	storeVersions: Record<Platform, string | null>;
}

/** /check の応答の store（ストアで公開中の最新版と、そのストアのページ） */
export interface StoreInfo {
	version: string;
	url: string;
}

/** manifest の断片 1 つ（シェルか variant 1 本）の要約 */
export interface PartRef {
	/** parts/<sha256>.json の sha256 */
	part: string;
	files: number;
	/** 平文の合計バイト数 */
	bytes: number;
}

/** シェルの断片。hash はシェルの指紋（script/lib/shell-hash.mjs。次の版の採番で比べる。Plan 0024。古い release には無い） */
export interface ShellRef extends PartRef {
	hash?: string;
}

export interface VariantRef extends PartRef {
	/** variant の frontend の版（ririca-assets.json の variants[name].version） */
	version: string;
	/** 言語に依存しない共通ファイルの断片（未設定の旧版は part のみで配信する） */
	commonPart?: PartRef;
	/** 言語ディレクトリごとの断片（キーは ja-JP / en-US / ja-KS 等） */
	langParts?: Record<string, PartRef>;
	/**
	 * variant の起動情報（ririca-assets.json の variants[name] から quirks を除いたもの）。
	 * 差分の配信（Plan 0028）で、手元に無い variant の ririca-assets.json の項目を前の版から埋めるのに使う。古い版には無い
	 */
	assets?: VariantAssets;
	/** variant の JS に Sentry の Debug ID が入っているか（Plan 0028 項目 4。差分の配信で引き継ぐときの確かめに使う。'no-maps' はソースマップを作らない variant〔calckey 系〕。古い版には無い） */
	debugIds?: boolean | 'no-maps';
}

/** ririca-assets.json の variants[name]（quirks を除く。quirks は配信のたびに script/variant-rules.json から付け直す） */
export interface VariantAssets {
	version: string;
	clientEntry: string;
	css: string[];
	langs: string[];
	clientAssets?: string[];
}

/** 端末が variant を選ぶための情報（/check で返す。ririca-assets.json から作る） */
export interface Catalog {
	default: string;
	variants: Record<string, string>;
	/** variant の判定の表（ririca-assets.json の variantRules。中身はシェルが解釈する） */
	variantRules?: unknown;
	/** 署名済みの variantRules（ota-publish.mjs が署名して載せる） */
	signedRules?: unknown;
}

/** /check が読む項目だけの版の要約（recent:<ストアの版> に置く。Plan 0028 項目 1） */
export interface ReleaseSummary {
	/** 版名。<ストアの版>+ota.<n>.<m>（2.0.6 から。Plan 0024）か、古い形の <ストアの版>+ota.<YYYYMMDD>.<連番> */
	version: string;
	/** 対応するストアの版（major.minor.patch） */
	native: string;
	channel: Channel;
	withdrawn: boolean;
	catalog: Catalog;
}

export interface Release extends ReleaseSummary {
	publishedAt: string;
	/**
	 * 組み方の版（build-shell の variant の展開・書き換えと、ota-publish の断片の作り方の版。script/lib/build-format.mjs）。
	 * 差分の配信で、前の版の variant を引き継げるかの判定に使う（違えば引き継がない。Plan 0028）。古い版には無い
	 */
	buildFormat?: number;
	/** 暗号化の鍵の名前。'plain' は暗号化なし（開発用） */
	keyId: string;
	/** @capgo/capacitor-updater の session_key。暗号化なしなら null */
	sessionKey: string | null;
	shell: ShellRef;
	variants: Record<string, VariantRef>;
}

export const PLATFORMS: readonly Platform[] = ['ios', 'android'];

export const DEFAULT_CONFIG: UpdaterConfig = {
	paused: false,
	holdBuilds: { ios: [], android: [] },
	betaBuilds: { ios: [], android: [] },
	storeVersions: { ios: null, android: null },
};

/** ストアのページ（iOS は App Store の app ID 1659214999、Android は Play のパッケージ space.riinswork.missririca） */
export const STORE_URLS: Record<Platform, string> = {
	ios: 'https://apps.apple.com/app/id1659214999',
	android: 'https://play.google.com/store/apps/details?id=space.riinswork.missririca',
};
