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
@androidx.annotation.OptIn(markerClass = androidx.media3.common.util.UnstableApi.class)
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

			// ファイルの実体は渡さない（大きな動画を base64 でブリッジに通さないため）。
			// 名前・種類・大きさだけを返し、アップロードは uploadShareFile がネイティブで行う
			File inbox = new File(getContext().getFilesDir(), INBOX_DIR);
			JSONArray names = payload.optJSONArray("images");
			JSArray images = new JSArray();
			java.util.HashSet<String> keep = new java.util.HashSet<>();
			if (names != null) {
				for (int i = 0; i < names.length(); i++) {
					String name = names.optString(i, "");
					// ファイル名は MainActivity が生成した UUID ベースのみを想定
					if (name.isEmpty() || name.contains("/") || name.contains("..")) continue;
					File file = new File(inbox, name);
					if (!file.isFile()) continue;
					JSObject image = new JSObject();
					image.put("name", name);
					image.put("type", mimeType(name));
					image.put("size", file.length());
					images.put(image);
					keep.add(name);
				}
			}
			// 今回の共有以外の消し残り（前回クラッシュ等）は掃除する
			File[] leftovers = inbox.listFiles();
			if (leftovers != null) {
				for (File file : leftovers) if (!keep.contains(file.getName())) file.delete();
			}
			if (images.length() > 0) share.put("images", images);

			result.put("share", share.length() > 0 ? share : JSObject.NULL);
			call.resolve(result);
		} catch (Exception e) {
			result.put("share", JSObject.NULL);
			call.resolve(result);
		}
	}

	/**
	 * 共有で受け取ったファイルを、選んだアカウントのドライブへネイティブでアップロードする。
	 * 本文はファイルから少しずつ読んで送る（チャンク転送）ので、アプリ側の大きさの上限は無い。
	 * 引数: name（inbox のファイル名）、instanceUrl、token。成功で { id }、失敗はサーバーのエラーを伝える
	 */
	@PluginMethod
	public void uploadShareFile(PluginCall call) {
		String name = call.getString("name");
		String instanceUrl = call.getString("instanceUrl");
		String token = call.getString("token");
		if (name == null || name.contains("/") || name.contains("..") || instanceUrl == null || token == null) {
			call.reject("引数が不正です");
			return;
		}
		File file = new File(new File(getContext().getFilesDir(), INBOX_DIR), name);
		if (!file.isFile()) {
			call.reject("共有されたファイルが見つかりません");
			return;
		}
		new Thread(() -> {
			java.net.HttpURLConnection conn = null;
			try {
				String boundary = "ririca-" + java.util.UUID.randomUUID();
				java.net.URL url = new java.net.URL(instanceUrl.replaceAll("/+$", "") + "/api/drive/files/create");
				conn = (java.net.HttpURLConnection) url.openConnection();
				conn.setRequestMethod("POST");
				conn.setDoOutput(true);
				conn.setChunkedStreamingMode(1 << 16);
				conn.setConnectTimeout(30_000);
				conn.setReadTimeout(600_000);
				conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
				try (java.io.OutputStream out = new java.io.BufferedOutputStream(conn.getOutputStream());
					 InputStream in = new FileInputStream(file)) {
					java.nio.charset.Charset utf8 = java.nio.charset.StandardCharsets.UTF_8;
					out.write(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"i\"\r\n\r\n" + token + "\r\n").getBytes(utf8));
					out.write(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + name + "\"\r\n"
						+ "Content-Type: " + mimeType(name) + "\r\n\r\n").getBytes(utf8));
					byte[] buffer = new byte[1 << 16];
					int n;
					while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
					out.write(("\r\n--" + boundary + "--\r\n").getBytes(utf8));
				}
				int status = conn.getResponseCode();
				InputStream body = status >= 200 && status < 300 ? conn.getInputStream() : conn.getErrorStream();
				String text = body != null ? new String(readStream(body), java.nio.charset.StandardCharsets.UTF_8) : "";
				JSONObject json = null;
				try { json = new JSONObject(text); } catch (Exception ignored) { }
				if (status >= 200 && status < 300 && json != null && json.has("id")) {
					file.delete();
					JSObject result = new JSObject();
					result.put("id", json.getString("id"));
					call.resolve(result);
				} else {
					JSONObject err = json != null ? json.optJSONObject("error") : null;
					String message = err != null ? err.optString("message", "HTTP " + status) : "HTTP " + status;
					String code = err != null ? err.optString("code", "HTTP_" + status) : "HTTP_" + status;
					call.reject(message, code);
				}
			} catch (Exception e) {
				call.reject("アップロードに失敗しました: " + e.getMessage());
			} finally {
				if (conn != null) conn.disconnect();
			}
		}).start();
	}

	// ---- 共有動画の圧縮（アップロード前） ----

	/** 圧縮の選択肢: id・短辺の画素数・映像の目標ビットレート（bps） */
	private static final Object[][] VIDEO_PRESETS = {
		{ "1080p", 1080, 8_000_000 },
		{ "720p", 720, 5_000_000 },
		{ "540p", 540, 2_500_000 },
		{ "480p", 480, 1_500_000 },
	};
	private static final int AUDIO_BITRATE = 128_000;

	private File inboxFile(String name) {
		if (name == null || name.contains("/") || name.contains("..")) return null;
		File file = new File(new File(getContext().getFilesDir(), INBOX_DIR), name);
		return file.isFile() ? file : null;
	}

	/**
	 * 動画の長さと、各画質で圧縮したときの予想サイズを返す。Media3 には見積もりの API が無いので、
	 * 目標ビットレート（映像 + 音声）× 長さで計算する（ビットレートを指定して圧縮するので、ほぼこの値に収まる）。
	 * 元の短辺以上の画質は含めない。戻り値: { duration, options: [{ id, label, bytes }] }
	 */
	@PluginMethod
	public void estimateVideoCompression(PluginCall call) {
		File file = inboxFile(call.getString("name"));
		if (file == null) {
			call.reject("共有されたファイルが見つかりません");
			return;
		}
		android.media.MediaMetadataRetriever retriever = new android.media.MediaMetadataRetriever();
		try {
			retriever.setDataSource(file.getAbsolutePath());
			long durationMs = parseLong(retriever.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION));
			long width = parseLong(retriever.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
			long height = parseLong(retriever.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
			long shortSide = Math.min(width, height);
			JSArray options = new JSArray();
			for (Object[] preset : VIDEO_PRESETS) {
				int side = (Integer) preset[1];
				if (shortSide > 0 && side >= shortSide) continue;
				long bytes = (long) (((Integer) preset[2] + AUDIO_BITRATE) / 8.0 * durationMs / 1000.0);
				JSObject option = new JSObject();
				option.put("id", preset[0]);
				option.put("label", preset[0]);
				option.put("bytes", bytes);
				options.put(option);
			}
			JSObject result = new JSObject();
			result.put("duration", durationMs / 1000.0);
			result.put("options", options);
			call.resolve(result);
		} catch (Exception e) {
			call.reject("動画の情報を読めませんでした: " + e.getMessage());
		} finally {
			try { retriever.release(); } catch (Exception ignored) { }
		}
	}

	private static long parseLong(String value) {
		try { return value != null ? Long.parseLong(value) : 0; } catch (NumberFormatException e) { return 0; }
	}

	/**
	 * 動画を選んだ画質（短辺の画素数と目標ビットレート）で H.264 / AAC に圧縮し、inbox の元のファイルを置き換える。
	 * 進み具合は "compressProgress" で通知する。Transformer はメインスレッド（Looper）で動かす。
	 * 戻り値: { name, size, type }
	 */
	@PluginMethod
	public void compressVideo(PluginCall call) {
		File file = inboxFile(call.getString("name"));
		Object[] preset = null;
		for (Object[] p : VIDEO_PRESETS) if (p[0].equals(call.getString("preset"))) preset = p;
		if (file == null || preset == null) {
			call.reject("引数が不正です");
			return;
		}
		final int side = (Integer) preset[1];
		final int bitrate = (Integer) preset[2];
		final File out = new File(file.getParentFile(), java.util.UUID.randomUUID() + ".mp4");
		final android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
		main.post(() -> {
			try {
				androidx.media3.transformer.EditedMediaItem item = new androidx.media3.transformer.EditedMediaItem.Builder(
					androidx.media3.common.MediaItem.fromUri(android.net.Uri.fromFile(file)))
					.setEffects(new androidx.media3.transformer.Effects(
						java.util.Collections.emptyList(),
						java.util.Collections.singletonList(androidx.media3.effect.Presentation.createForShortSide(side))))
					.build();
				androidx.media3.transformer.Transformer[] holder = new androidx.media3.transformer.Transformer[1];
				Runnable[] poll = new Runnable[1];
				androidx.media3.transformer.Transformer transformer = new androidx.media3.transformer.Transformer.Builder(getContext())
					.setVideoMimeType(androidx.media3.common.MimeTypes.VIDEO_H264)
					.setAudioMimeType(androidx.media3.common.MimeTypes.AUDIO_AAC)
					.setEncoderFactory(new androidx.media3.transformer.DefaultEncoderFactory.Builder(getContext())
						.setRequestedVideoEncoderSettings(new androidx.media3.transformer.VideoEncoderSettings.Builder()
							.setBitrate(bitrate).build())
						.build())
					.addListener(new androidx.media3.transformer.Transformer.Listener() {
						@Override
						public void onCompleted(androidx.media3.transformer.Composition composition,
								androidx.media3.transformer.ExportResult result) {
							main.removeCallbacks(poll[0]);
							file.delete();
							JSObject done = new JSObject();
							done.put("name", out.getName());
							done.put("size", out.length());
							done.put("type", "video/mp4");
							call.resolve(done);
						}

						@Override
						public void onError(androidx.media3.transformer.Composition composition,
								androidx.media3.transformer.ExportResult result,
								androidx.media3.transformer.ExportException exception) {
							main.removeCallbacks(poll[0]);
							out.delete();
							call.reject("圧縮に失敗しました: " + exception.getMessage());
						}
					})
					.build();
				holder[0] = transformer;
				androidx.media3.transformer.ProgressHolder progressHolder = new androidx.media3.transformer.ProgressHolder();
				poll[0] = () -> {
					if (holder[0].getProgress(progressHolder) == androidx.media3.transformer.Transformer.PROGRESS_STATE_AVAILABLE) {
						JSObject data = new JSObject();
						data.put("progress", progressHolder.progress / 100.0);
						notifyListeners("compressProgress", data);
					}
					main.postDelayed(poll[0], 500);
				};
				transformer.start(item, out.getAbsolutePath());
				main.postDelayed(poll[0], 500);
			} catch (Exception e) {
				out.delete();
				call.reject("圧縮を始められませんでした: " + e.getMessage());
			}
		});
	}

	private static byte[] readStream(InputStream in) throws java.io.IOException {
		java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
		byte[] buffer = new byte[8192];
		int n;
		while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
		return out.toByteArray();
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
