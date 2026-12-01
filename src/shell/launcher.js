// MissRirica 2.0 ランチャ。
// 役割: 接続先インスタンスが保存済みなら、本家 base.tsx が生成する HTML と同等の
// ブート環境（instance_url メタ・グローバル定数・エントリ CSS・loader）をこのページ上に
// 組み立てて Misskey frontend を起動する。未設定ならインスタンス URL とトークンの
// 入力フォームを表示する。
//
// 制約（コードから読めないもの）:
// - instance_url メタとグローバル定数は、loader（boot.js）とアプリ本体の
//   config.ts がモジュール評価時に読むため、boot.js を挿入する「前」に置く必要がある
// - アカウント・インスタンス切替はリロード方式（1.x と同じ）。保存キーを書き換えて
//   location.reload() すればよい。ランチャへ戻る恒久的な導線（長押し等）は U4 で設計する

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

// http を許すのはローカル開発ホストだけ（トークンを平文で送らない）
function isLocalHostname(hostname) {
	return hostname === 'localhost'
		|| hostname === '127.0.0.1'
		|| hostname === '[::1]' || hostname === '::1'
		|| hostname.endsWith('.localhost')
		|| hostname.endsWith('.test')
		|| hostname.endsWith('.orb.local');
}

function normalizeInstanceUrl(input) {
	const withScheme = /^https?:\/\//.test(input) ? input : `https://${input}`;
	let url;
	try {
		url = new URL(withScheme);
	} catch {
		throw new Error('インスタンス URL の形式が正しくありません。');
	}
	if (url.protocol === 'http:' && !isLocalHostname(url.hostname)) {
		throw new Error('http:// はローカル開発ホストにのみ使えます。https:// を指定してください。');
	}
	return url.origin;
}

async function bootApp(instanceUrl) {
	try {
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

		await new Promise((resolve, reject) => {
			const script = document.createElement('script');
			script.src = '/vite/loader/boot.js';
			script.onload = resolve;
			script.onerror = () => reject(new Error('loader（boot.js）を読み込めませんでした。'));
			document.head.appendChild(script);
		});

		// ここまで来ればアプリ側（boot.js の renderError 含む）が画面を引き継ぐ
		launcherEl.remove();
	} catch (error) {
		// ブートに失敗したらランチャへ戻し、保存済み設定での自動ブートループを防ぐ
		localStorage.removeItem(INSTANCE_KEY);
		sessionStorage.removeItem(INSTANCE_KEY);
		showLauncher(instanceUrl);
		showError(`起動に失敗しました: ${String(error?.message ?? error)}`);
	}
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
				signal: AbortSignal.timeout(15_000),
			});
			if (!res.ok) {
				const body = await res.json().catch(() => null);
				throw new Error(body?.error?.message ?? `認証に失敗しました（HTTP ${res.status}）`);
			}
			const me = await res.json();
			// 本家 frontend のログイン状態（accounts.ts の login() と同じ形式）
			localStorage.setItem('account', JSON.stringify({ ...me, token }));
		} else {
			// visitor モード: 接続のやり直しなので、以前のログイン状態は破棄する（フォームにも明記）。
			// アプリを入れ直さなくてもランチャに戻れるよう、再起動で消える sessionStorage にだけ保存する
			localStorage.removeItem('account');
			localStorage.removeItem(INSTANCE_KEY);
			persist = sessionStorage;
		}

		persist.setItem(INSTANCE_KEY, instanceUrl);
		location.reload();
	} catch (error) {
		showError(error instanceof TypeError
			? `インスタンスに接続できませんでした。URL とネットワークを確認してください。（${error.message}）`
			: String(error?.message ?? error));
		connectButton.disabled = false;
	}
}

function showLauncher(savedInstanceUrl) {
	if (savedInstanceUrl) instanceInput.value = savedInstanceUrl;
	launcherEl.hidden = false;
	connectButton.disabled = false;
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
