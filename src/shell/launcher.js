// MissRirica 2.0 ランチャ。
// 役割: 接続先インスタンスが保存済みなら、本家 base.tsx が生成する HTML と同等の
// ブート環境（instance_url メタ・グローバル定数・エントリ CSS・loader）をこのページ上に
// 組み立てて Misskey frontend を起動する。未設定ならインスタンス URL とトークンの
// 入力フォームを表示する。
//
// 制約（コードから読めないもの）:
// - instance_url メタとグローバル定数は、loader（boot.js）とアプリ本体の
//   config.ts がモジュール評価時に読むため、boot.js を挿入する「前」に置く必要がある
// - アカウント・インスタンス切替はリロード方式（1.x と同じ）。このキーを書き換えて
//   location.reload() すればよい

const INSTANCE_KEY = 'ririca:instanceUrl';

const launcherEl = document.getElementById('launcher');
const formEl = document.getElementById('launcher-form');
const instanceInput = document.getElementById('instance-url');
const tokenInput = document.getElementById('access-token');
const connectButton = document.getElementById('connect-button');
const errorEl = document.getElementById('launcher-error');

function showError(message) {
	errorEl.textContent = message;
	errorEl.hidden = false;
}

function normalizeInstanceUrl(input) {
	const withScheme = /^https?:\/\//.test(input) ? input : `https://${input}`;
	return new URL(withScheme).origin;
}

async function bootApp(instanceUrl) {
	const assets = await (await fetch('./ririca-assets.json')).json();

	// config.ts（frontend-shared）がモジュール評価時に読むメタ。boot.js より先に置く
	const meta = document.createElement('meta');
	meta.setAttribute('property', 'instance_url');
	meta.setAttribute('content', instanceUrl);
	document.head.appendChild(meta);

	// 本家 base.tsx のインライン定数相当（boot.js が LANGS / CLIENT_ENTRY を参照する）
	window.VERSION = assets.version;
	window.CLIENT_ENTRY = assets.clientEntry;
	window.LANGS = assets.langs;

	// エントリ CSS（本家 base.tsx の <link rel="stylesheet" href="/vite/..."> 相当）
	for (const href of [...assets.css.map((f) => `/vite/${f}`), '/vite/loader/style.css']) {
		const link = document.createElement('link');
		link.rel = 'stylesheet';
		link.href = href;
		document.head.appendChild(link);
	}

	launcherEl.remove();

	const script = document.createElement('script');
	script.src = '/vite/loader/boot.js';
	document.head.appendChild(script);
}

async function handleSubmit(event) {
	event.preventDefault();
	errorEl.hidden = true;
	connectButton.disabled = true;

	try {
		const instanceUrl = normalizeInstanceUrl(instanceInput.value.trim());
		const token = tokenInput.value.trim();

		let persist = localStorage;
		if (token !== '') {
			// トークンの有効性を確認しつつ、自分のユーザー情報を得る
			const res = await fetch(`${instanceUrl}/api/i`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ i: token }),
			});
			if (!res.ok) {
				const body = await res.json().catch(() => null);
				throw new Error(body?.error?.message ?? `認証に失敗しました（HTTP ${res.status}）`);
			}
			const me = await res.json();
			// 本家 frontend のログイン状態（accounts.ts の login() と同じ形式）
			localStorage.setItem('account', JSON.stringify({ ...me, token }));
		} else {
			// visitor モード: アプリを入れ直さなくてもランチャに戻れるよう、
			// 再起動で消える sessionStorage にだけ保存する（リロードは越える）
			localStorage.removeItem('account');
			localStorage.removeItem(INSTANCE_KEY);
			persist = sessionStorage;
		}

		persist.setItem(INSTANCE_KEY, instanceUrl);
		location.reload();
	} catch (error) {
		showError(error instanceof TypeError
			? `インスタンスに接続できませんでした。URL を確認してください。（${error.message}）`
			: String(error?.message ?? error));
		connectButton.disabled = false;
	}
}

function showLauncher(savedInstanceUrl) {
	if (savedInstanceUrl) instanceInput.value = savedInstanceUrl;
	launcherEl.hidden = false;
	formEl.addEventListener('submit', handleSubmit);
}

// エントリポイント。`?launcher` 付きで開くと保存済みでもフォームを出す（開発・退避用）
const savedInstanceUrl = localStorage.getItem(INSTANCE_KEY) ?? sessionStorage.getItem(INSTANCE_KEY);
const forceLauncher = new URLSearchParams(location.search).has('launcher');

if (savedInstanceUrl != null && !forceLauncher) {
	bootApp(savedInstanceUrl);
} else {
	showLauncher(savedInstanceUrl);
}
