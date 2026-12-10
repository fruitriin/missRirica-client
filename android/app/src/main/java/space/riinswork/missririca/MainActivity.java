package space.riinswork.missririca;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.view.View;
import android.view.Window;
import android.webkit.MimeTypeMap;
import android.webkit.WebView;

import androidx.activity.EdgeToEdge;
import androidx.core.content.IntentCompat;
import androidx.core.content.pm.PackageInfoCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends BridgeActivity {
	private final ExecutorService shareCopyExecutor = Executors.newSingleThreadExecutor();

	@Override
	public void onDestroy() {
		shareCopyExecutor.shutdownNow();
		super.onDestroy();
	}
	@Override
	public void onCreate(Bundle savedInstanceState) {
		registerPlugin(RiricaSharePlugin.class);
		registerPlugin(RiricaSystemBarsPlugin.class);
		rewriteSendIntent(getIntent());
		rewriteNotificationIntent(getIntent());
		super.onCreate(savedInstanceState);
		EdgeToEdge.enable(this);
		// 3 ボタンのナビゲーションの帯は自前でテーマの色に塗るので、システムの半透明の覆い（scrim）を外す。
		// API 28 以前は EdgeToEdge が帯に scrim の色を直接塗るので、透明に戻して decor の色を見せる
		if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
			getWindow().setNavigationBarContrastEnforced(false);
		} else {
			getWindow().setNavigationBarColor(Color.TRANSPARENT);
		}
		applySafeAreaInsets();
		// アプリ版または Capgo OTA バンドル切替時に WebView の HTTP キャッシュだけを掃除する（Plan 0022 項目 1）
		purgeWebCacheIfEpochChanged(bridge != null ? bridge.getWebView() : null);
		// SystemBars は load 時に端末のテーマで塗る処理をメインスレッドへ post する。その後に塗る
		getWindow().getDecorView().post(() -> applyThemeColor(themeColor));
		watchThemeColor();
	}

	private static final String WEB_CACHE_PREFS = "ririca_web_cache";
	private static final String WEB_CACHE_EPOCH_KEY = "epoch";
	private String lastObservedCacheEpoch = null;

	private String currentCacheEpoch() {
		long versionCode = 0;
		try {
			PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
			versionCode = PackageInfoCompat.getLongVersionCode(info);
		} catch (Exception ignored) { /* 取得できないときは 0 のままパスだけで判定 */ }
		String basePath = bridge != null ? bridge.getServerBasePath() : "";
		return versionCode + ":" + (basePath != null ? basePath : "");
	}

	/**
	 * アプリ版または Capgo OTA バンドルのパスが変わったときに、WebView の HTTP キャッシュ（RAM・ディスク）
	 * だけを掃除する（Plan 0022 項目 1）。localStorage / IndexedDB / Cookie は消さない。
	 */
	private void purgeWebCacheIfEpochChanged(WebView webView) {
		if (webView == null) return;
		String epoch = currentCacheEpoch();
		if (epoch.equals(lastObservedCacheEpoch)) return;
		lastObservedCacheEpoch = epoch;
		SharedPreferences prefs = getSharedPreferences(WEB_CACHE_PREFS, MODE_PRIVATE);
		String stored = prefs.getString(WEB_CACHE_EPOCH_KEY, null);
		if (epoch.equals(stored)) return;
		prefs.edit().putString(WEB_CACHE_EPOCH_KEY, epoch).apply();
		webView.clearCache(true);
	}

	/** Riricaメニュー（シェル）の theme-color。ページから色が届くまではこの色で塗る（iOS の launcherColor と同じ） */
	private static final int LAUNCHER_COLOR = 0xFF1F2D23;
	private int themeColor = LAUNCHER_COLOR;

	/**
	 * セーフエリアの扱い（Capacitor 9。capacitor.config.json で SystemBars の insetsHandling を
	 * disable にして、代わりにここで行う）。Capacitor 標準の native モードは、新しい WebView では
	 * セーフエリアを WebView の env() に任せるが、Misskey frontend は上側の safe-area を扱わないため、
	 * 投稿フォームなどがステータスバーの裏に潜る（2026-12-02 実機）。iOS と同じく:
	 * 上・左右はステータスバーとカットアウトの分だけ外側に余白を取る。
	 * 下は、ジェスチャーナビゲーション（細い帯だけ）なら WebView に渡して frontend の
	 * env(safe-area-inset-bottom) に任せ、帯の上まで描く。3 ボタン（と 2 ボタン）のナビゲーションでは
	 * 外側に余白を取る — frontend のドロワーなどは下の safe-area を避けないため、帯の裏に潜って
	 * 下端のボタン（プロフィール）が押しにくくなる（2026-12-04 利用者の報告）。見分けには
	 * tappableElement を使う（ジェスチャーでは下が 0、ボタンでは帯の高さになる。横向きでボタンが
	 * 横に付くときは下が 0 で、左右の余白に含まれる）。
	 * キーボードが出ている間はその高さだけ下を縮める（edge-to-edge では adjustResize が効かないため）。
	 * 余白の部分には decor の背景（applyThemeColor で塗るテーマの色）が見える
	 */
	private void applySafeAreaInsets() {
		android.view.View decor = getWindow().getDecorView();
		ViewCompat.setOnApplyWindowInsetsListener(decor, (v, insets) -> {
			int barsType = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout();
			Insets bars = insets.getInsets(barsType);
			Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
			Insets tappable = insets.getInsets(WindowInsetsCompat.Type.tappableElement());
			boolean keyboardVisible = insets.isVisible(WindowInsetsCompat.Type.ime());
			boolean buttonNavigation = tappable.bottom > 0;
			int bottom = keyboardVisible ? ime.bottom : buttonNavigation ? Math.max(bars.bottom, tappable.bottom) : 0;
			v.setPadding(bars.left, bars.top, bars.right, bottom);
			return new WindowInsetsCompat.Builder(insets)
				.setInsets(barsType, Insets.of(0, 0, 0, keyboardVisible || buttonNavigation ? 0 : bars.bottom))
				.setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
				.build();
		});
	}

	/**
	 * ステータスバーとナビゲーションの帯（decor の余白の部分）をテーマの色で塗り、アイコンの明暗を合わせる。
	 * 明るい帯なら暗いアイコン、暗い帯なら明るいアイコン（iOS の ViewController.applyThemeColor と同じ判定）。
	 * 注: 3 ボタンをランチャーが描く端末（Pixel ランチャーの taskbar 統合。2026-12-04 の API 35 エミュレータ）では、
	 * ボタンの明暗が端末のライト・ダークに従い、ここの指定は効かない（SystemUI 側の状態は指定どおりになる）
	 */
	void applyThemeColor(int color) {
		themeColor = color;
		Window window = getWindow();
		View decor = window.getDecorView();
		decor.setBackgroundColor(color);
		double luminance = (0.2126 * Color.red(color) + 0.7152 * Color.green(color) + 0.0722 * Color.blue(color)) / 255;
		boolean lightBand = luminance > 0.6;
		WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decor);
		controller.setAppearanceLightStatusBars(lightBand);
		controller.setAppearanceLightNavigationBars(lightBand);
	}

	/**
	 * Capacitor の SystemBars は、画面の回転やダークモードの切り替えのたびに decor の背景と
	 * アイコンの明暗を端末のテーマで塗り直す（insetsHandling が disable でも）。そのあとで塗り直す
	 */
	@Override
	public void onConfigurationChanged(Configuration newConfig) {
		super.onConfigurationChanged(newConfig);
		applyThemeColor(themeColor);
	}

	/**
	 * ページの meta theme-color を見張り、変わるたびに RiricaSystemBars.setThemeColor で知らせる
	 * スクリプトを、ページの読み込みごとに入れる。Misskey はテーマの適用時に theme-color を書き換えるので、
	 * テーマの切り替えにも追従する。Android の WebView には iOS の themeColor にあたる API がないための代わり
	 */
	private static final String THEME_COLOR_WATCHER =
		"(function(){" +
		"if(window.__riricaThemeColorWatcher)return;window.__riricaThemeColorWatcher=true;" +
		"var last=null;" +
		"function send(){" +
		"var m=document.querySelector('meta[name=\"theme-color\"]');" +
		"var c=m&&m.getAttribute('content');" +
		"if(!c||c===last)return;" +
		"var p=window.Capacitor&&window.Capacitor.Plugins&&window.Capacitor.Plugins.RiricaSystemBars;" +
		"if(!p)return;last=c;p.setThemeColor({color:c}).catch(function(){});" +
		"}" +
		"function attach(){" +
		"if(!document.head){document.addEventListener('DOMContentLoaded',attach,{once:true});return;}" +
		"send();" +
		"new MutationObserver(send).observe(document.head," +
		"{subtree:true,childList:true,attributes:true,attributeFilter:['content']});" +
		"}" +
		"attach();" +
		"})();";

	private void watchThemeColor() {
		if (bridge == null) return;
		bridge.addWebViewListener(new WebViewListener() {
			@Override
			public void onPageStarted(WebView webView) {
				purgeWebCacheIfEpochChanged(webView);
			}

			@Override
			public void onPageLoaded(WebView webView) {
				webView.evaluateJavascript(THEME_COLOR_WATCHER, null);
			}
		});
	}

	@Override
	protected void onNewIntent(Intent intent) {
		rewriteSendIntent(intent);
		rewriteNotificationIntent(intent);
		super.onNewIntent(intent);
	}

	/**
	 * 共有シート（ACTION_SEND / ACTION_SEND_MULTIPLE）を missririca://share の
	 * ACTION_VIEW に変換する（Plan 0012 / Plan 0020 Phase 1-C: ファイルコピーをバックグラウンド化して ANR 防止）。
	 * テキストのみの共有はその場で同期変換し、画像・動画を含む共有はバックグラウンドスレッドで
	 * filesDir/share-inbox/ へ退避したあとに missririca://share の ACTION_VIEW を渡す。
	 */
	private void rewriteSendIntent(Intent intent) {
		if (intent == null) return;
		if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
		String action = intent.getAction();
		boolean single = Intent.ACTION_SEND.equals(action);
		boolean multiple = Intent.ACTION_SEND_MULTIPLE.equals(action);
		if (!single && !multiple) return;

		String text = intent.getStringExtra(Intent.EXTRA_TEXT);
		String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
		String intentMimeType = intent.getType();

		List<Uri> imageUris = new ArrayList<>();
		if (single) {
			Uri uri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
			if (uri != null) imageUris.add(uri);
		} else {
			ArrayList<Uri> uris = IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri.class);
			if (uris != null) imageUris.addAll(uris);
		}
		if (imageUris.isEmpty() && intent.getClipData() != null) {
			ClipData clip = intent.getClipData();
			for (int i = 0; i < clip.getItemCount(); i++) {
				Uri uri = clip.getItemAt(i).getUri();
				if (uri != null) imageUris.add(uri);
			}
		}

		// テキストのみ（添付ファイルなし）は I/O 不要なので即時に ACTION_VIEW へ変換する
		if (imageUris.isEmpty()) {
			if (text == null && subject == null) return;
			Uri.Builder builder = new Uri.Builder().scheme("missririca").authority("share");
			if (text != null) builder.appendQueryParameter("text", text);
			if (subject != null) builder.appendQueryParameter("title", subject);
			intent.setAction(Intent.ACTION_VIEW);
			intent.setData(builder.build());
			return;
		}

		// 元の ACTION_SEND は消費済みにし、ファイルコピー（大きな動画・クラウド写真含む）は
		// バックグラウンドスレッドで実行して UI スレッドの ANR を防ぐ
		intent.setAction(Intent.ACTION_MAIN);
		final List<Uri> urisToCopy = new ArrayList<>(imageUris.subList(0, Math.min(4, imageUris.size())));
		shareCopyExecutor.execute(() -> {
			File inbox = new File(getFilesDir(), RiricaSharePlugin.INBOX_DIR);
			//noinspection ResultOfMethodCallIgnored
			inbox.mkdirs();
			List<String> copiedNames = new ArrayList<>();
			for (Uri uri : urisToCopy) {
				if (Thread.currentThread().isInterrupted() || isFinishing() || isDestroyed()) {
					deleteInboxFiles(inbox, copiedNames);
					return;
				}
				String name = copyToInbox(uri, inbox, intentMimeType);
				if (name != null) copiedNames.add(name);
			}
			if (text == null && subject == null && copiedNames.isEmpty()) return;

			String payloadJson = null;
			if (!copiedNames.isEmpty()) {
				try {
					JSONArray imageNames = new JSONArray(copiedNames);
					JSONObject payload = new JSONObject();
					if (text != null) payload.put("text", text);
					if (subject != null) payload.put("title", subject);
					payload.put("images", imageNames);
					payloadJson = payload.toString();
				} catch (Exception ignored) { /* 退避に失敗したらテキストのみで続行 */ }
			}

			Uri.Builder builder = new Uri.Builder().scheme("missririca").authority("share");
			if (text != null) builder.appendQueryParameter("text", text);
			if (subject != null) builder.appendQueryParameter("title", subject);
			builder.appendQueryParameter("nonce", UUID.randomUUID().toString());
			Intent viewIntent = new Intent(Intent.ACTION_VIEW, builder.build());
			final String finalPayloadJson = payloadJson;
			runOnUiThread(() -> {
				if (isFinishing() || isDestroyed()) {
					// 破棄済みなら prefs を書かずコピー済みファイルも片付けて次回共有への混入を防ぐ
					new Thread(() -> deleteInboxFiles(inbox, copiedNames)).start();
					return;
				}
				if (finalPayloadJson != null) {
					getSharedPreferences(RiricaSharePlugin.PREFS, 0).edit()
						.putString(RiricaSharePlugin.PAYLOAD_KEY, finalPayloadJson)
						.apply();
				}
				// Capacitor 9 の Bridge.onNewIntent 経由の appUrlOpen（retainUntilConsumed）で 1 回だけ届ける。
				// setIntent(viewIntent) はプロセス復元時に共有ダイアログを再発火させる恐れがあるため呼ばない
				if (bridge != null) {
					bridge.onNewIntent(viewIntent);
				}
			});
		});
	}

	private static void deleteInboxFiles(File inbox, List<String> names) {
		for (String name : names) {
			//noinspection ResultOfMethodCallIgnored
			new File(inbox, name).delete();
		}
	}

	/**
	 * FCM の通知のタップ（extras に google.message_id と data のキーが入って起動する）を
	 * missririca://notification の ACTION_VIEW に変換する。シェルは appUrlOpen / launchUrl から
	 * 受け取ったアカウントと開く先を読む（iOS は FirebaseMessaging の notificationActionPerformed）。
	 * プラグイン（@capacitor-firebase/messaging）はコールドスタートのタップを拾わない
	 * （handleOnNewIntent しか見ない）ため、起動時・起動中の両方をここで同じ経路にそろえる。
	 * google.message_id は外して、プラグイン側の notificationActionPerformed と二重にしない
	 */
	private void rewriteNotificationIntent(Intent intent) {
		if (intent == null) return;
		Bundle extras = intent.getExtras();
		if (extras == null || !extras.containsKey("google.message_id")) return;
		// 履歴（最近使ったアプリ）からの再起動は、元の通知の intent がそのまま再送される。
		// タップし直したわけではないので、開く先へ連れて行かない
		if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
		Uri.Builder builder = new Uri.Builder().scheme("missririca").authority("notification");
		String messageId = extras.getString("google.message_id");
		if (messageId != null) builder.appendQueryParameter("id", messageId);
		for (String key : new String[] { "ririca_sub", "ririca_account", "ririca_open", "payload" }) {
			String value = extras.getString(key);
			if (value != null) builder.appendQueryParameter(key, value);
		}
		intent.removeExtra("google.message_id");
		intent.setAction(Intent.ACTION_VIEW);
		intent.setData(builder.build());
	}

	private String resolveShareExtension(ContentResolver resolver, Uri uri, String intentMimeType) {
		String mime = resolver.getType(uri);
		// application/octet-stream は .bin になって動画判定を逃すため、DISPLAY_NAME 側の拡張子推定へフォールバックさせる
		if ("application/octet-stream".equalsIgnoreCase(mime)) mime = null;
		if (mime == null && intentMimeType != null && !intentMimeType.endsWith("/*")
				&& !"application/octet-stream".equalsIgnoreCase(intentMimeType)) {
			mime = intentMimeType;
		}
		if (mime != null) {
			String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
			if (ext != null && !ext.isEmpty() && !"bin".equalsIgnoreCase(ext)) {
				return ext.toLowerCase(Locale.ROOT);
			}
		}
		// ContentProvider の DISPLAY_NAME から拡張子を補う（動画が .img 扱いになって圧縮を逃すのを防ぐ）
		try (Cursor cursor = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
			if (cursor != null && cursor.moveToFirst()) {
				String displayName = cursor.getString(0);
				if (displayName != null) {
					int dot = displayName.lastIndexOf('.');
					if (dot > 0 && dot < displayName.length() - 1) {
						String ext = displayName.substring(dot + 1).toLowerCase(Locale.ROOT);
						if (ext.matches("[a-z0-9]{1,8}")) return ext;
					}
				}
			}
		} catch (Exception ignored) { /* 取得できなければフォールバックへ */ }
		if (intentMimeType != null && intentMimeType.startsWith("video/")) return "mp4";
		return "img";
	}

	private String copyToInbox(Uri uri, File inbox, String intentMimeType) {
		ContentResolver resolver = getContentResolver();
		String ext = resolveShareExtension(resolver, uri, intentMimeType);
		String name = UUID.randomUUID() + "." + ext;
		File dest = new File(inbox, name);
		try (InputStream in = resolver.openInputStream(uri)) {
			if (in == null) return null;
			try (FileOutputStream out = new FileOutputStream(dest)) {
				byte[] buffer = new byte[65536];
				int n;
				while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
			}
			return name;
		} catch (Exception e) {
			//noinspection ResultOfMethodCallIgnored
			dest.delete();
			return null;
		}
	}
}
