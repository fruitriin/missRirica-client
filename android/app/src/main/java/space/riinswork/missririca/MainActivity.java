package space.riinswork.missririca;

import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.MimeTypeMap;

import androidx.activity.EdgeToEdge;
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
		super.onCreate(savedInstanceState);
		EdgeToEdge.enable(this);
	}

	@Override
	protected void onNewIntent(Intent intent) {
		rewriteSendIntent(intent);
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
