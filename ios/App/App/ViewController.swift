import UIKit
import WebKit
import Capacitor

// WebView をステータスバー（Dynamic Island）の下から開始させるブリッジ VC。
// Misskey frontend は上側 safe-area を扱わない（ブラウザの UI が上を占める前提）ため、
// WebView 自体を上側 safe area 内に収めて「ブラウザと同じ座標系」を作る。
// これにより 100dvh / env() / fixed / sticky のすべてがブラウザと同じ意味になる。
// 下端は画面端まで広げたままにし、ホームインジケータ回避は本家の
// env(safe-area-inset-bottom) 対応に任せる（Safari と同じ）。キーボード表示中は
// 下端をキーボードの上端に追従させる（keyboardLayoutGuide）。
class ViewController: CAPBridgeViewController {
	private var themeColorObservation: NSKeyValueObservation?
	private var didConstrainWebView = false

	override func viewDidLoad() {
		super.viewDidLoad()

		// ステータスバー帯の背景はページの meta theme-color に追従させる
		// （Misskey はテーマ適用時に theme-color を書き換えるので、テーマ切替にも追従する）。
		// 初期値はランチャの背景色
		if let webView {
			themeColorObservation = webView.observe(\.themeColor, options: [.initial, .new]) { [weak self] wv, _ in
				DispatchQueue.main.async {
					self?.applyThemeColor(wv.themeColor)
				}
			}
		}

		constrainWebViewIfReady()
	}

	private static let launcherColor = UIColor(red: 0x1F / 255, green: 0x2D / 255, blue: 0x23 / 255, alpha: 1)
	private var currentThemeColor: UIColor = ViewController.launcherColor

	/// ステータスバー帯（WebView の外側）の色と、ステータスバーの文字色をテーマに合わせる。
	/// Capacitor は `view = webView` にしているため、`view.backgroundColor` を変えても
	/// 帯には映らない（2026-12-02 に判明: 帯がテーマに関係なく黒かった原因）。帯に映るのは
	/// WebView の親とウィンドウの背景なので、そちらを塗る
	private func applyThemeColor(_ color: UIColor?) {
		if let color { currentThemeColor = color }
		let band = currentThemeColor
		webView?.superview?.backgroundColor = band
		view.window?.backgroundColor = band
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

	// NOTE: viewDidLoad の時点では webView はまだ view 階層に入っていない
	// （superview == nil・frame .zero。Capacitor が後から addSubview + frame 設定する）ため、
	// 制約はその後のフックで張る。capacitorDidLoad と viewWillAppear の両方から試み、
	// 最初に親が付いていたタイミングで一度だけ適用する
	override func capacitorDidLoad() {
		super.capacitorDidLoad()
		// アプリ内ローカルプラグインは自動登録されない（Capacitor 7）ため、ここで明示登録する
		bridge?.registerPluginInstance(RiricaSharePlugin())
		// 戻るはネイティブのエッジスワイプで行う。pushState だけの SPA でも発火することを
		// 実機で確認済み（2026-12-02）。シェル（launcher.js）の JS 実装は撤去した
		webView?.allowsBackForwardNavigationGestures = true
		// WebView の外側スクロールのバウンスを止める。WKWebView は中身が画面に収まっていても
		// 引っ張るとページ全体が動く（共有ページで「スクロールできてしまう」。2026-12-02
		// 実機報告）。Misskey のスクロールはページ内側のスクロール領域（_pageScrollable）で
		// 行われるので外側のバウンスは不要。中身が本当に長いページはこれまでどおり
		// スクロールできる（bounces は「余白への引っ張り」だけを止める）
		webView?.scrollView.bounces = false
		constrainWebViewIfReady()
	}

	override func viewWillAppear(_ animated: Bool) {
		super.viewWillAppear(animated)
		constrainWebViewIfReady()
	}

	// 初回の themeColor 通知は WebView に親・ウィンドウが付く前に来ることがあるので、
	// 表示後にもう一度塗る
	override func viewDidAppear(_ animated: Bool) {
		super.viewDidAppear(animated)
		applyThemeColor(nil)
	}

	private func constrainWebViewIfReady() {
		guard !didConstrainWebView, let webView, let superview = webView.superview else { return }
		didConstrainWebView = true

		webView.translatesAutoresizingMaskIntoConstraints = false
		// 下端はキーボードの上端に追従させる。キーボードが出ると WebView 自体が縮むので、
		// WebKit が入力欄を見せるために WebView の外側スクロールをずらす動き（共有ページなどで
		// 画面が微妙にずれる。2026-12-02 実機報告）が起きなくなり、100dvh / 100% の
		// レイアウトもキーボードの上に収まる。キーボードが無いときは従来どおり画面の
		// 下端まで（ホームインジケータ回避は本家の env(safe-area-inset-bottom) 対応に任せる）
		superview.keyboardLayoutGuide.usesBottomSafeArea = false
		NSLayoutConstraint.activate([
			webView.topAnchor.constraint(equalTo: superview.safeAreaLayoutGuide.topAnchor),
			webView.leadingAnchor.constraint(equalTo: superview.leadingAnchor),
			webView.trailingAnchor.constraint(equalTo: superview.trailingAnchor),
			webView.bottomAnchor.constraint(equalTo: superview.keyboardLayoutGuide.topAnchor),
		])
		applyThemeColor(nil)
	}
}
