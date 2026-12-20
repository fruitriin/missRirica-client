// Misskey の画面から Riricaメニューを開くとき（__ririca.openLauncher）に、どの画面で開くかを決める。
//
// fork のアカウントメニュー（accounts.ts の standalone 分岐）は、「Riricaメニューへ戻る」と「アカウントを追加」の
// どちらからも引数なしで openLauncher() を呼ぶ。そのままでは「アカウントを追加」でもアカウントのタブが開くので、
// 呼び出し中の click（window.event）の押された項目を見て、「アカウントを追加」ならログインの入力画面で開く。
// 見分けは項目のアイコン（ti-plus）で行う（文言は言語で変わるため。ほかの項目はアバターでアイコンを持たない）。
// fork が将来 openLauncher({ view: 'signin' }) と指定して呼ぶようになっても同じ結果になる。

export const LAUNCHER_VIEW_KEY = 'ririca:openLauncherView'; // sessionStorage。リロード後のシェルが読む

// 「アカウントを追加」の項目が押された click か
export function isAddAccountMenuClick(event) {
	if (event == null || event.type !== 'click') return false;
	const target = event.target;
	if (target == null || typeof target.closest !== 'function') return false;
	const item = target.closest('[role="menuitem"]');
	if (item == null || typeof item.querySelector !== 'function') return false;
	return item.querySelector('i.ti-plus') != null;
}

// 開く画面: 'signin'（ログインのタブのサーバーの入力欄）か null（いつもどおり）
export function launcherViewFor(options, event) {
	if (options != null && typeof options === 'object' && options.view === 'signin') return 'signin';
	if (isAddAccountMenuClick(event)) return 'signin';
	return null;
}
