package space.riinswork.missririca;

import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.MimeTypeMap;

import androidx.activity.EdgeToEdge;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

public class MainActivity extends BridgeActivity {
	@Override
	public void onCreate(Bundle savedInstanceState) {
		registerPlugin(RiricaSharePlugin.class);
		rewriteSendIntent(getIntent());
		rewriteNotificationIntent(getIntent());
		super.onCreate(savedInstanceState);
		EdgeToEdge.enable(this);
		applySafeAreaInsets();
	}

	/**
	 * セーフエリアの扱い（Capacitor 9。capacitor.config.json で SystemBars の insetsHandling を
	 * disable にして、代わりにここで行う）。Capacitor 標準の native モードは、新しい WebView では
	 * セーフエリアを WebView の env() に任せるが、Misskey frontend は上側の safe-area を扱わないため、
	 * 投稿フォームなどがステータスバーの裏に潜る（2026-12-02 実機）。iOS と同じく:
	 * 上・左右はステータスバーとカットアウトの分だけ外側に余白を取り、下（ナビゲーションバー）は
	 * WebView に渡して frontend の env(safe-area-inset-bottom) に任せる。キーボードが出ている間は
	 * その高さだけ下を縮める（edge-to-edge では adjustResize が効かないため）
	 */
	private void applySafeAreaInsets() {
		android.view.View decor = getWindow().getDecorView();
		ViewCompat.setOnApplyWindowInsetsListener(decor, (v, insets) -> {
			int barsType = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout();
			Insets bars = insets.getInsets(barsType);
			Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
			boolean keyboardVisible = insets.isVisible(WindowInsetsCompat.Type.ime());
			v.setPadding(bars.left, bars.top, bars.right, keyboardVisible ? ime.bottom : 0);
			return new WindowInsetsCompat.Builder(insets)
				.setInsets(barsType, Insets.of(0, 0, 0, keyboardVisible ? 0 : bars.bottom))
				.setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
				.build();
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
	 * ACTION_VIEW に変換する（Plan 0012）。テキストは URL パラメータに載せ、
	 * 画像は filesDir/share-inbox/ へ退避して RiricaSharePlugin（consumePendingShare）
	 * がシェルに渡す。Capacitor は VIEW+data を appUrlOpen / launchUrl として届ける。
	 */
	private void rewriteSendIntent(Intent intent) {
		if (intent == null) return;
		String action = intent.getAction();
		boolean single = Intent.ACTION_SEND.equals(action);
		boolean multiple = Intent.ACTION_SEND_MULTIPLE.equals(action);
		if (!single && !multiple) return;

		String text = intent.getStringExtra(Intent.EXTRA_TEXT);
		String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);

		List<Uri> imageUris = new ArrayList<>();
		if (single) {
			Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
			if (uri != null) imageUris.add(uri);
		} else {
			ArrayList<Uri> uris = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
			if (uris != null) imageUris.addAll(uris);
		}

		JSONArray imageNames = new JSONArray();
		if (!imageUris.isEmpty()) {
			File inbox = new File(getFilesDir(), RiricaSharePlugin.INBOX_DIR);
			//noinspection ResultOfMethodCallIgnored
			inbox.mkdirs();
			int saved = 0;
			for (Uri uri : imageUris) {
				if (saved >= 4) break;
				String name = copyToInbox(uri, inbox);
				if (name != null) {
					imageNames.put(name);
					saved++;
				}
			}
		}

		if (text == null && subject == null && imageNames.length() == 0) return;

		// 画像（とテキストの控え）はプラグイン経由で渡す
		if (imageNames.length() > 0) {
			try {
				JSONObject payload = new JSONObject();
				if (text != null) payload.put("text", text);
				if (subject != null) payload.put("title", subject);
				payload.put("images", imageNames);
				getSharedPreferences(RiricaSharePlugin.PREFS, 0).edit()
					.putString(RiricaSharePlugin.PAYLOAD_KEY, payload.toString())
					.apply();
			} catch (Exception ignored) { /* 退避に失敗したらテキストのみで続行 */ }
		}

		Uri.Builder builder = new Uri.Builder().scheme("missririca").authority("share");
		if (text != null) builder.appendQueryParameter("text", text);
		if (subject != null) builder.appendQueryParameter("title", subject);
		intent.setAction(Intent.ACTION_VIEW);
		intent.setData(builder.build());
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

	private String copyToInbox(Uri uri, File inbox) {
		ContentResolver resolver = getContentResolver();
		String ext = MimeTypeMap.getSingleton()
			.getExtensionFromMimeType(resolver.getType(uri));
		String name = UUID.randomUUID() + "." + (ext != null ? ext : "img");
		try (InputStream in = resolver.openInputStream(uri);
			 FileOutputStream out = new FileOutputStream(new File(inbox, name))) {
			if (in == null) return null;
			byte[] buffer = new byte[65536];
			int n;
			while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
			return name;
		} catch (Exception e) {
			return null;
		}
	}
}
