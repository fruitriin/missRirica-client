package space.riinswork.missririca;

import android.app.Activity;
import android.graphics.Color;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * ページの meta theme-color をネイティブに知らせる口（Android 専用）。
 * MainActivity がページの読み込みごとに注入する監視スクリプト（THEME_COLOR_WATCHER）から呼ばれ、
 * ステータスバーと 3 ボタンのナビゲーションの帯の色をそろえる。iOS は WKWebView の themeColor を
 * KVO で見ている（ViewController.swift）ので、この口は持たない。
 */
@CapacitorPlugin(name = "RiricaSystemBars")
public class RiricaSystemBarsPlugin extends Plugin {
	private static final Pattern HEX3 = Pattern.compile("#[0-9a-f]{3}");
	private static final Pattern HEX6_OR_8 = Pattern.compile("#[0-9a-f]{6}([0-9a-f]{2})?");
	private static final Pattern RGB_FUNC = Pattern.compile("rgba?\\(\\s*(\\d{1,3})\\s*[,\\s]\\s*(\\d{1,3})\\s*[,\\s]\\s*(\\d{1,3}).*\\)");

	@PluginMethod
	public void setThemeColor(PluginCall call) {
		String value = call.getString("color");
		Integer color = parseCssColor(value);
		if (color == null) {
			call.reject("unsupported color: " + value);
			return;
		}
		Activity activity = getActivity();
		if (activity == null) {
			call.resolve();
			return;
		}
		activity.runOnUiThread(() -> {
			Activity current = getActivity();
			if (current instanceof MainActivity) {
				((MainActivity) current).applyThemeColor(color);
			}
		});
		call.resolve();
	}

	/**
	 * Misskey が書く theme-color（#rgb / #rrggbb / #rrggbbaa、まれに rgb() / rgba()）を読む。
	 * 読めない値は null を返し、帯の色を変えない。透明度は捨てる（帯は不透明で塗る）
	 */
	static Integer parseCssColor(String value) {
		if (value == null) return null;
		String s = value.trim().toLowerCase(Locale.ROOT);
		try {
			if (HEX3.matcher(s).matches()) {
				return Color.rgb(
					Integer.parseInt(s.substring(1, 2), 16) * 17,
					Integer.parseInt(s.substring(2, 3), 16) * 17,
					Integer.parseInt(s.substring(3, 4), 16) * 17);
			}
			if (HEX6_OR_8.matcher(s).matches()) {
				return Color.rgb(
					Integer.parseInt(s.substring(1, 3), 16),
					Integer.parseInt(s.substring(3, 5), 16),
					Integer.parseInt(s.substring(5, 7), 16));
			}
			Matcher m = RGB_FUNC.matcher(s);
			if (m.matches()) {
				return Color.rgb(
					Math.min(255, Integer.parseInt(m.group(1))),
					Math.min(255, Integer.parseInt(m.group(2))),
					Math.min(255, Integer.parseInt(m.group(3))));
			}
		} catch (NumberFormatException ignored) { /* 読めない値は無視する */ }
		return null;
	}
}
