package space.riinswork.missririca;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
	@Override
	public void onCreate(Bundle savedInstanceState) {
		rewriteSendIntent(getIntent());
		super.onCreate(savedInstanceState);
	}

	@Override
	protected void onNewIntent(Intent intent) {
		rewriteSendIntent(intent);
		super.onNewIntent(intent);
	}

	/**
	 * 共有シート（ACTION_SEND, text/plain）を missririca://share の ACTION_VIEW に
	 * 変換する（Plan 0012 Phase A）。Capacitor はそれを appUrlOpen / launchUrl として
	 * WebView（シェル）へ届けるので、ネイティブ側の独自ブリッジを増やさずに済む。
	 */
	private void rewriteSendIntent(Intent intent) {
		if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
		String text = intent.getStringExtra(Intent.EXTRA_TEXT);
		String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
		if (text == null && subject == null) return;
		Uri.Builder builder = new Uri.Builder().scheme("missririca").authority("share");
		if (text != null) builder.appendQueryParameter("text", text);
		if (subject != null) builder.appendQueryParameter("title", subject);
		intent.setAction(Intent.ACTION_VIEW);
		intent.setData(builder.build());
	}
}
