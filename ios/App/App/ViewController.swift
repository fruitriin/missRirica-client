import UIKit
import SwiftUI
import WebKit
import Capacitor

// MissRirica のブリッジ VC。WebView の配置（上はセーフエリアの内側、下は画面の端まで）は
// Capacitor 9 から SwiftUI（App.swift）が受け持つ。ここではステータスバー帯の色と文字色、
// スクロールの挙動、ローカルプラグインの登録を行う。
class ViewController: CAPBridgeViewController {
	private var themeColorObservation: NSKeyValueObservation?
	private var contentSizeObservation: NSKeyValueObservation?
	private var isLoadingObservation: NSKeyValueObservation?
	private var lastObservedCacheEpoch: String?

	private static let webCacheEpochDefaultsKey = "ririca:webCacheEpoch"

	override func viewDidLoad() {
		super.viewDidLoad()

		// ステータスバー帯の背景はページの meta theme-color に追従させる
		// （Misskey はテーマ適用時に theme-color を書き換えるので、テーマ切替にも追従する）。
		// 初期値はランチャの背景色
		if let webView {
			themeColorObservation = webView.observe(\.themeColor, options: [.initial, .new]) { [weak self] wv, _ in
				let apply: () -> Void = { self?.applyThemeColor(wv.themeColor) }
				if Thread.isMainThread { apply() } else { DispatchQueue.main.async(execute: apply) }
			}
		}

	}

	private static let launcherColor = UIColor(red: 0x1F / 255, green: 0x2D / 255, blue: 0x23 / 255, alpha: 1)
	private var currentThemeColor: UIColor = ViewController.launcherColor
	private var lastAppliedThemeColor: UIColor?

	/// ステータスバー帯（WebView の外側）の色と、ステータスバーの文字色をテーマに合わせる。
	/// 帯は SwiftUI 側（App.swift の ThemeBandBackground）が WebView の後ろに敷いているので、
	/// その色を更新する
	private func applyThemeColor(_ color: UIColor?, force: Bool = false) {
		if let color { currentThemeColor = color }
		let band = currentThemeColor
		if !force, let last = lastAppliedThemeColor, last.isEqual(band) {
			return
		}
		lastAppliedThemeColor = band
		ThemeBand.shared.color = Color(uiColor: band)
		// 明るい帯なら黒文字、暗い帯なら白文字（PWA のステータスバーと同じ見え方）
		var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
		let style: UIStatusBarStyle
		if band.getRed(&red, green: &green, blue: &blue, alpha: &alpha) {
			let luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue
			style = luminance > 0.6 ? .darkContent : .lightContent
		} else {
			style = .lightContent
		}
		if style != statusBarStyle {
			setStatusBarStyle(style)
		}
	}

	private func syncOuterScrollEnabled(_ scrollView: UIScrollView) {
		let shouldScroll = scrollView.contentSize.height > scrollView.bounds.height + 1
		if scrollView.isScrollEnabled != shouldScroll {
			scrollView.isScrollEnabled = shouldScroll
		}
	}

	private func currentCacheEpoch() -> String {
		let info = Bundle.main.infoDictionary
		let shortVer = info?["CFBundleShortVersionString"] as? String ?? ""
		let buildVer = info?["CFBundleVersion"] as? String ?? ""
		// アプリ更新で変わるデータコンテナの UUID を含めないよう、パスの末尾 2 要素（例: versions/<id> / App.app/public）を使う
		let components = URL(fileURLWithPath: getServerBasePath()).pathComponents.filter { $0 != "/" }
		let stablePath = components.suffix(2).joined(separator: "/")
		return "\(shortVer)+\(buildVer):\(stablePath)"
	}

	/// アプリ版または Capgo OTA バンドルのパスが変わったときに、WKWebView の HTTP キャッシュ（メモリ・ディスク）だけを掃除する。
	/// Plan 0022 項目 1（安定チャンク名）で同一 URL の中身が更新された際に古い JS が残るのを防ぐ。
	/// localStorage / IndexedDB / Cookie は消さない。
	private func purgeWebCacheIfEpochChanged(reloadAfterPurge: Bool) {
		let epoch = currentCacheEpoch()
		if epoch == lastObservedCacheEpoch {
			return
		}
		lastObservedCacheEpoch = epoch
		let defaults = UserDefaults.standard
		let stored = defaults.string(forKey: Self.webCacheEpochDefaultsKey)
		guard stored != epoch else {
			return
		}
		defaults.set(epoch, forKey: Self.webCacheEpochDefaultsKey)
		URLCache.shared.removeAllCachedResponses()
		let hadPreviousEpoch = stored != nil
		let cacheTypes: Set<String> = [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache]
		WKWebsiteDataStore.default().removeData(ofTypes: cacheTypes, modifiedSince: .distantPast) { [weak self] in
			guard reloadAfterPurge && hadPreviousEpoch else { return }
			DispatchQueue.main.async {
				guard let webView = self?.webView, webView.url != nil else { return }
				webView.reloadFromOrigin()
			}
		}
	}

	override func capacitorDidLoad() {
		super.capacitorDidLoad()
		// 起動直前（loadWebView の前）に版・OTA パスの変化を検出し、必要なら HTTP キャッシュを掃除する
		purgeWebCacheIfEpochChanged(reloadAfterPurge: true)
		// 起動中の OTA バンドル切替（CapacitorUpdater.set / reload）でもパス変化を検出してキャッシュ掃除＋再読込する
		if let webView {
			isLoadingObservation = webView.observe(\.isLoading, options: [.new]) { [weak self] _, change in
				guard change.newValue == true else { return }
				let check: () -> Void = { self?.purgeWebCacheIfEpochChanged(reloadAfterPurge: true) }
				if Thread.isMainThread { check() } else { DispatchQueue.main.async(execute: check) }
			}
		}
		// アプリ内ローカルプラグインは自動登録されない（Capacitor 7）ため、ここで明示登録する
		bridge?.registerPluginInstance(RiricaSharePlugin())
		// 通知のタップで起動したとき、ブリッジができる前に届いたタップを渡す（AppDelegate.swift）
		if let router = bridge?.notificationRouter {
			LaunchNotificationBuffer.shared.flush(to: router)
		}
		// 戻るはネイティブのエッジスワイプで行う。pushState だけの SPA でも発火することを
		// 実機で確認済み（2026-12-02）。シェル（launcher.js）の JS 実装は撤去した
		webView?.allowsBackForwardNavigationGestures = true
		// WebView の外側スクロールのバウンスを止める。WKWebView は中身が画面に収まっていても
		// 引っ張るとページ全体が動く（共有ページで「スクロールできてしまう」。2026-12-02
		// 実機報告）。Misskey のスクロールはページ内側のスクロール領域（_pageScrollable）で
		// 行われるので外側のバウンスは不要。中身が本当に長いページはこれまでどおり
		// スクロールできる（bounces は「余白への引っ張り」だけを止める）
		webView?.scrollView.bounces = false
		// さらに、中身が画面に収まっているときは外側スクロール自体を止める。キーボード表示中は
		// WebKit が外側スクロールの下に余白（inset）を足すため、bounces を止めても
		// 余白の分だけ手で引っ張れてしまう（共有ページで「スクロールできてしまう」）。
		// 中身が本当に長いページ（未ログイン画面など）はスクロールできるよう、
		// コンテンツの高さを見て切り替える。入力欄がキーボードに隠れるときに WebKit が
		// 自動で寄せる動き（プログラムによるスクロール）は isScrollEnabled の影響を受けない
		if let scrollView = webView?.scrollView {
			contentSizeObservation = scrollView.observe(\.contentSize, options: [.initial, .new]) { [weak self] sv, _ in
				let update: () -> Void = { self?.syncOuterScrollEnabled(sv) }
				if Thread.isMainThread { update() } else { DispatchQueue.main.async(execute: update) }
			}
		}
	}

	// 画面回転などで bounds.height が変わったときにも外側スクロール可否を再判定する
	override func viewDidLayoutSubviews() {
		super.viewDidLayoutSubviews()
		if let scrollView = webView?.scrollView {
			syncOuterScrollEnabled(scrollView)
		}
	}

	// 初回の themeColor 通知は表示前に来ることがあるので、表示後にもう一度塗る
	override func viewDidAppear(_ animated: Bool) {
		super.viewDidAppear(animated)
		applyThemeColor(nil, force: true)
	}
}
