package space.riinswork.missririca;

import android.content.SharedPreferences;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;

/**
 * MainActivity が共有インテントから退避したペイロードをシェル（JS）へ渡す
 * ローカルプラグイン（Plan 0012 Phase B）。iOS 版は App/RiricaSharePlugin.swift。
 * 形式: SharedPreferences("ririca-share") の "pendingShare" に JSON
 *   { text?, url?, title?, images?: [ファイル名] }、実体は filesDir/share-inbox/。
 */
@CapacitorPlugin(name = "RiricaShare")
public class RiricaSharePlugin extends Plugin {
	static final String PREFS = "ririca-share";
	static final String PAYLOAD_KEY = "pendingShare";
	static final String INBOX_DIR = "share-inbox";

	/**
	 * iOS では共有シート（拡張）に送り先一覧を写すためのメソッド。Android の共有は
	 * 受けた時点でアプリが前面に出て本体側で選べるので、何もせずに成功を返す
	 * （呼び出し側を OS で分岐させないための同名メソッド）。
	 */
	@PluginMethod
	public void syncAccounts(PluginCall call) {
		call.resolve();
	}

	@PluginMethod
	public void consumePendingShare(PluginCall call) {
		JSObject result = new JSObject();
		try {
			SharedPreferences prefs = getContext().getSharedPreferences(PREFS, 0);
			String json = prefs.getString(PAYLOAD_KEY, null);
			if (json == null) {
				result.put("share", JSObject.NULL);
				call.resolve(result);
				return;
			}
			prefs.edit().remove(PAYLOAD_KEY).apply();

			JSONObject payload = new JSONObject(json);
			JSObject share = new JSObject();
			for (String key : new String[] { "text", "url", "title" }) {
				String value = payload.optString(key, "");
				if (!value.isEmpty()) share.put(key, value);
			}

			File inbox = new File(getContext().getFilesDir(), INBOX_DIR);
			JSONArray names = payload.optJSONArray("images");
			JSArray images = new JSArray();
			if (names != null) {
				for (int i = 0; i < names.length(); i++) {
					String name = names.optString(i, "");
					// ファイル名は MainActivity が生成した UUID ベースのみを想定
					if (name.isEmpty() || name.contains("/") || name.contains("..")) continue;
					File file = new File(inbox, name);
					if (!file.isFile()) continue;
					byte[] bytes = readAll(file);
					if (bytes == null) continue;
					JSObject image = new JSObject();
					image.put("name", name);
					image.put("type", mimeType(name));
					image.put("data", Base64.encodeToString(bytes, Base64.NO_WRAP));
					images.put(image);
					file.delete();
				}
			}
			// 消し残り（前回クラッシュ等）も掃除する
			File[] leftovers = inbox.listFiles();
			if (leftovers != null) {
				for (File file : leftovers) file.delete();
			}
			if (images.length() > 0) share.put("images", images);

			result.put("share", share.length() > 0 ? share : JSObject.NULL);
			call.resolve(result);
		} catch (Exception e) {
			result.put("share", JSObject.NULL);
			call.resolve(result);
		}
	}

	private static byte[] readAll(File file) {
		try (InputStream in = new FileInputStream(file)) {
			java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
			byte[] buffer = new byte[65536];
			int n;
			while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
			return out.toByteArray();
		} catch (Exception e) {
			return null;
		}
	}

	static String mimeType(String name) {
		String lower = name.toLowerCase();
		if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
		if (lower.endsWith(".png")) return "image/png";
		if (lower.endsWith(".gif")) return "image/gif";
		if (lower.endsWith(".webp")) return "image/webp";
		if (lower.endsWith(".heic") || lower.endsWith(".heif")) return "image/heic";
		if (lower.endsWith(".mp4") || lower.endsWith(".m4v")) return "video/mp4";
		if (lower.endsWith(".mov")) return "video/quicktime";
		if (lower.endsWith(".webm")) return "video/webm";
		if (lower.endsWith(".3gp")) return "video/3gpp";
		return "application/octet-stream";
	}
}
