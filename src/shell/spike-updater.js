// [spike] Plan 0017 項目 1: @capgo/capacitor-updater 9.0.1 を手元の仮サーバー（spike/updater-server.mjs）で試す。
// 本実装ではない。spike/live-update ブランチにだけ置く。
//
// 流れ（起動のたび）:
//   1. このバンドルの spike-marker.json を読み、画面の下に「bundle: <marker>」を出す
//   2. marker.skipReady が true でなければ notifyAppReady() を呼ぶ（わざと壊したバンドルは呼ばない）
//   3. current() / list() を仮サーバーの /log に送る
//   4. 仮サーバーの /command の指示に従う: update = getLatest() → download() → next()、reset = reset()、none = 何もしない
const SPIKE_SERVER = 'http://localhost:4790';

async function log(event, data) {
	try {
		await fetch(`${SPIKE_SERVER}/log`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ event, data, at: new Date().toISOString() }),
		});
	} catch { /* 仮サーバーが止まっていても起動は続ける */ }
}

function badge(text) {
	const el = document.createElement('div');
	el.id = 'spike-badge';
	el.textContent = text;
	el.style.cssText = 'position:fixed;left:8px;right:8px;bottom:calc(env(safe-area-inset-bottom) + 8px);z-index:2147483647;'
		+ 'padding:6px 10px;border-radius:8px;background:#b00020;color:#fff;font:600 14px/1.4 system-ui;text-align:center;pointer-events:none;';
	document.body.appendChild(el);
	return el;
}

async function main() {
	const U = window.Capacitor?.Plugins?.CapacitorUpdater;
	let marker = { marker: '(no marker)' };
	try {
		marker = await (await fetch('/spike-marker.json', { cache: 'no-store' })).json();
	} catch { /* マーカーなし */ }
	const el = badge(`bundle: ${marker.marker}`);
	if (!U) {
		el.textContent += '（updater なし）';
		return;
	}
	if (marker.skipReady) {
		await log('boot-skip-ready', { marker });
	} else {
		try {
			const r = await U.notifyAppReady();
			await log('notifyAppReady', r);
		} catch (e) {
			await log('notifyAppReady-error', String(e));
		}
	}
	try {
		const current = await U.current();
		const list = await U.list();
		await log('boot', { marker, current, list });
		el.textContent = `bundle: ${marker.marker} / ${current.bundle?.version ?? '?'} (${current.bundle?.id ?? '?'})`;
	} catch (e) {
		await log('current-error', String(e));
	}

	let command = { action: 'none' };
	try {
		command = await (await fetch(`${SPIKE_SERVER}/command`, { cache: 'no-store' })).json();
	} catch { /* 指示なし */ }
	await log('command', command);
	try {
		if (command.action === 'reset') {
			await log('reset-start');
			await U.reset({ toLastSuccessful: false });
		} else if (command.action === 'delete-others') {
			// 今使っていないダウンロード済みのバンドルを消す（容量の確認用）
			const current = await U.current();
			const { bundles } = await U.list();
			for (const b of bundles) {
				if (b.id === current.bundle?.id) continue;
				try {
					await U.delete({ id: b.id });
					await log('deleted', b.id);
				} catch (e) {
					await log('delete-error', { id: b.id, error: String(e?.message ?? e) });
				}
			}
		} else if (command.action === 'update') {
			const t0 = Date.now();
			const latest = await U.getLatest();
			const { manifest, ...rest } = latest;
			await log('getLatest', { ...rest, manifestCount: manifest?.length, ms: Date.now() - t0 });
			const current = await U.current();
			if (!latest.version || latest.error) return;
			if (latest.version === current.bundle?.version) {
				await log('already-current', latest.version);
				return;
			}
			const t1 = Date.now();
			const bundle = await U.download({
				url: latest.url || `${SPIKE_SERVER}/none`,
				version: latest.version,
				manifest,
				sessionKey: latest.sessionKey ?? latest.session_key,
				checksum: latest.checksum,
			});
			await log('downloaded', { bundle, ms: Date.now() - t1 });
			await U.next({ id: bundle.id });
			await log('next-set', bundle.id);
			if (command.reloadNow) await U.reload();
		}
	} catch (e) {
		await log('command-error', String(e?.message ?? e));
	}
}

main();
