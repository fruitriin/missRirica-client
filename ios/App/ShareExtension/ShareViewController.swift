import UIKit
import UniformTypeIdentifiers

/// 共有シートから受けたテキスト / URL / 画像を App Group に置き、本体アプリを
/// missririca://share で開く（Plan 0012 Phase B）。
/// 本体側の読み出しは App/RiricaSharePlugin.swift（consumePendingShare）。
///
/// 送り先アカウントはシート内で選ぶ（オーナー要望 2026-12-02: 「シートの中で送り先を
/// 選ぶほうがメンタルモデル的に自然」）。一覧はシェルが台帳から写した表示用情報
/// （App Group の "shareAccounts"。トークンは含まない）。投稿自体は本体の投稿画面で
/// 行うので、絵文字・CW・チャンネルなど本家の機能はすべて使える。
/// 本体を開けなかった環境では「MissRirica を開くと投稿画面になります」の案内に退避する
/// （本体は起動時・復帰時にも App Group を確認するので、手動で開いても着地する）。
class ShareViewController: UIViewController {
	static let appGroup = "group.space.riinswork.missririca"
	static let payloadKey = "pendingShare"
	static let accountsKey = "shareAccounts"
	static let lastAccountKey = "shareLastAccount"
	static let inboxDir = "share-inbox"
	private let maxImages = 4

	private struct ShareAccount {
		let id: String
		let label: String
		let host: String
		let avatarUrl: URL?
	}

	private let card = UIView()
	private let statusLabel = UILabel()
	private let spinner = UIActivityIndicatorView(style: .medium)
	/// 共有内容の取り出し（画像の保存を含む）。選択 UI と並行して進める
	private var collectTask: Task<[String: Any]?, Never>?

	override func viewDidLoad() {
		super.viewDidLoad()
		view.backgroundColor = UIColor(white: 0, alpha: 0.35)

		card.backgroundColor = UIColor.systemBackground
		card.layer.cornerRadius = 14
		card.translatesAutoresizingMaskIntoConstraints = false
		view.addSubview(card)
		NSLayoutConstraint.activate([
			card.centerXAnchor.constraint(equalTo: view.centerXAnchor),
			card.centerYAnchor.constraint(equalTo: view.centerYAnchor),
			card.widthAnchor.constraint(equalTo: view.widthAnchor, multiplier: 0.86),
		])

		collectTask = Task { await self.collectPayload() }

		let accounts = Self.loadAccounts()
		if accounts.count >= 2 {
			showAccountPicker(accounts)
		} else {
			// 0件: 本体側でログイン後に着地 / 1件: 選ぶまでもないので直行
			showProgress()
			Task { await self.forward(accountId: accounts.first?.id) }
		}
	}

	// MARK: - 画面

	private func showProgress(_ text: String = "MissRirica へ送っています…") {
		card.subviews.forEach { $0.removeFromSuperview() }
		spinner.startAnimating()
		spinner.translatesAutoresizingMaskIntoConstraints = false
		statusLabel.text = text
		statusLabel.font = .preferredFont(forTextStyle: .subheadline)
		statusLabel.numberOfLines = 0
		statusLabel.textAlignment = .center
		statusLabel.translatesAutoresizingMaskIntoConstraints = false
		card.addSubview(spinner)
		card.addSubview(statusLabel)
		NSLayoutConstraint.activate([
			spinner.topAnchor.constraint(equalTo: card.topAnchor, constant: 20),
			spinner.centerXAnchor.constraint(equalTo: card.centerXAnchor),
			statusLabel.topAnchor.constraint(equalTo: spinner.bottomAnchor, constant: 12),
			statusLabel.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 20),
			statusLabel.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -20),
			statusLabel.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -20),
		])
	}

	private func showAccountPicker(_ accounts: [ShareAccount]) {
		let title = UILabel()
		title.text = "投稿するアカウント"
		title.font = .preferredFont(forTextStyle: .headline)
		title.textAlignment = .center

		let stack = UIStackView()
		stack.axis = .vertical
		stack.spacing = 6
		stack.translatesAutoresizingMaskIntoConstraints = false
		stack.addArrangedSubview(title)
		stack.setCustomSpacing(12, after: title)

		// 前回使ったアカウントを先頭に置く
		let last = UserDefaults(suiteName: Self.appGroup)?.string(forKey: Self.lastAccountKey)
		let ordered = accounts.filter { $0.id == last } + accounts.filter { $0.id != last }
		for account in ordered {
			stack.addArrangedSubview(makeAccountRow(account, highlighted: account.id == last))
		}

		var cancelConfig = UIButton.Configuration.plain()
		cancelConfig.title = "キャンセル"
		let cancel = UIButton(configuration: cancelConfig, primaryAction: UIAction { [weak self] _ in
			Task { await self?.cancel() }
		})
		stack.setCustomSpacing(10, after: stack.arrangedSubviews.last!)
		stack.addArrangedSubview(cancel)

		// アカウントが多いときに画面からはみ出さないようスクロールさせる
		let scroll = UIScrollView()
		scroll.translatesAutoresizingMaskIntoConstraints = false
		scroll.addSubview(stack)
		card.addSubview(scroll)
		let fitHeight = scroll.heightAnchor.constraint(equalTo: stack.heightAnchor, constant: 32)
		fitHeight.priority = .defaultHigh
		NSLayoutConstraint.activate([
			scroll.topAnchor.constraint(equalTo: card.topAnchor),
			scroll.bottomAnchor.constraint(equalTo: card.bottomAnchor),
			scroll.leadingAnchor.constraint(equalTo: card.leadingAnchor),
			scroll.trailingAnchor.constraint(equalTo: card.trailingAnchor),
			fitHeight,
			scroll.heightAnchor.constraint(lessThanOrEqualTo: view.heightAnchor, multiplier: 0.7),
			stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 16),
			stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -16),
			stack.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 16),
			stack.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -16),
		])
	}

	private func makeAccountRow(_ account: ShareAccount, highlighted: Bool) -> UIView {
		var config = UIButton.Configuration.gray()
		config.cornerStyle = .large
		config.contentInsets = NSDirectionalEdgeInsets(top: 10, leading: 12, bottom: 10, trailing: 12)
		config.title = account.label
		config.subtitle = account.host
		config.titleLineBreakMode = .byTruncatingTail
		config.subtitleLineBreakMode = .byTruncatingTail
		config.imagePadding = 12
		config.image = UIImage(systemName: "person.crop.circle.fill")?
			.applyingSymbolConfiguration(.init(pointSize: 30))
		if highlighted {
			config.baseBackgroundColor = UIColor.tintColor.withAlphaComponent(0.15)
		}
		let button = UIButton(configuration: config, primaryAction: UIAction { [weak self] _ in
			Task { await self?.choose(account) }
		})
		button.contentHorizontalAlignment = .leading

		if let avatarUrl = account.avatarUrl {
			Task { [weak button] in
				guard let (data, _) = try? await URLSession.shared.data(from: avatarUrl),
					  let image = UIImage(data: data) else { return }
				let size = CGSize(width: 36, height: 36)
				let rounded = UIGraphicsImageRenderer(size: size).image { _ in
					UIBezierPath(ovalIn: CGRect(origin: .zero, size: size)).addClip()
					image.draw(in: CGRect(origin: .zero, size: size))
				}
				await MainActor.run {
					guard let button else { return }
					var updated = button.configuration
					updated?.image = rounded
					button.configuration = updated
				}
			}
		}
		return button
	}

	// MARK: - 流れ

	private func choose(_ account: ShareAccount) async {
		UserDefaults(suiteName: Self.appGroup)?.set(account.id, forKey: Self.lastAccountKey)
		await MainActor.run { showProgress() }
		await forward(accountId: account.id)
	}

	private func forward(accountId: String?) async {
		guard var payload = await collectTask?.value else {
			await finish(message: "共有できる内容がありませんでした")
			return
		}
		if let accountId { payload["account"] = accountId }
		guard let defaults = UserDefaults(suiteName: Self.appGroup),
			  let data = try? JSONSerialization.data(withJSONObject: payload),
			  let json = String(data: data, encoding: .utf8) else {
			await finish(message: "共有できる内容がありませんでした")
			return
		}
		defaults.set(json, forKey: Self.payloadKey)

		if await openContainerApp("missririca://share") {
			await finish(message: nil)
		} else {
			await finish(message: "MissRirica を開くと投稿画面になります", delay: 1.6)
		}
	}

	private func cancel() async {
		// 先に保存した画像を片付けてから閉じる
		if let payload = await collectTask?.value,
		   let names = payload["images"] as? [String],
		   let inbox = Self.inboxURL() {
			for name in names { try? FileManager.default.removeItem(at: inbox.appendingPathComponent(name)) }
		}
		await MainActor.run {
			extensionContext?.cancelRequest(withError: NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError))
		}
	}

	/// 共有内容を取り出し、画像は App Group の inbox に保存する。中身が無ければ nil
	private func collectPayload() async -> [String: Any]? {
		var text: String?
		var urlString: String?
		var imageNames: [String] = []
		var movieTooLarge = false

		let inbox = Self.inboxURL()
		if let inbox { try? FileManager.default.createDirectory(at: inbox, withIntermediateDirectories: true) }

		let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
		for item in items {
			if text == nil, let attributed = item.attributedContentText?.string, !attributed.isEmpty {
				text = attributed
			}
			for provider in item.attachments ?? [] {
				if provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier) {
					// 動画: 写真アプリからの共有（2026-12-03 オーナー要望）。画像と同じ inbox に置き、
					// 本体がドライブにアップロードして添付する
					if imageNames.count < maxImages, let inbox {
						switch await Self.saveMovie(provider: provider, inbox: inbox) {
						case .saved(let name): imageNames.append(name)
						case .tooLarge: movieTooLarge = true
						case .failed: break
						}
					}
				} else if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
					if imageNames.count < maxImages, let inbox,
					   let name = await Self.saveImage(provider: provider, inbox: inbox) {
						imageNames.append(name)
					}
				} else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
					if urlString == nil,
					   let url = await Self.loadItem(provider: provider, type: UTType.url.identifier) as? URL,
					   url.scheme == "http" || url.scheme == "https" {
						urlString = url.absoluteString
					}
				} else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
					if text == nil,
					   let value = await Self.loadItem(provider: provider, type: UTType.plainText.identifier) as? String,
					   !value.isEmpty {
						text = value
					}
				}
			}
		}

		var payload: [String: Any] = [:]
		if let text { payload["text"] = text }
		if let urlString { payload["url"] = urlString }
		if !imageNames.isEmpty { payload["images"] = imageNames }
		// 大きすぎて添付できなかった動画があったことを本体に知らせる（本体がトーストで伝える）
		if movieTooLarge { payload["notice"] = "movieTooLarge" }
		return payload.isEmpty ? nil : payload
	}

	@MainActor
	private func finish(message: String?, delay: TimeInterval = 0.4) async {
		if let message { statusLabel.text = message }
		try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
		extensionContext?.completeRequest(returningItems: nil)
	}

	private static func loadAccounts() -> [ShareAccount] {
		guard let json = UserDefaults(suiteName: appGroup)?.string(forKey: accountsKey),
			  let data = json.data(using: .utf8),
			  let raw = (try? JSONSerialization.jsonObject(with: data)) as? [[String: String]] else { return [] }
		return raw.compactMap { item in
			guard let id = item["id"], let label = item["label"] else { return nil }
			return ShareAccount(
				id: id,
				label: label,
				host: item["host"] ?? "",
				avatarUrl: item["avatarUrl"].flatMap(URL.init(string:))
			)
		}
	}

	// MARK: - 本体アプリの起動（responder chain 経由。App Store 審査で弾かれたら
	// この呼び出しを外して案内表示のみにする）
	// iOS 18 以降、旧 `openURL:` セレクタは何もせず黙って失敗する（2026-12-02 実機で確認）。
	// responder chain 上の UIApplication に現行の open(_:options:completionHandler:) を
	// 呼ぶ。UIApplication.shared は拡張では使えないが、chain 上のインスタンスへの
	// キャストはできる。completion の結果で成否を判定する

	@MainActor
	private func openContainerApp(_ urlString: String) async -> Bool {
		guard let url = URL(string: urlString) else { return false }
		var responder: UIResponder? = self
		while let current = responder {
			if let application = current as? UIApplication {
				return await withCheckedContinuation { continuation in
					application.open(url, options: [:]) { success in
						continuation.resume(returning: success)
					}
				}
			}
			responder = current.next
		}
		return false
	}

	// MARK: - 添付の取り出し

	static func inboxURL() -> URL? {
		FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)?
			.appendingPathComponent(inboxDir, isDirectory: true)
	}

	static func loadItem(provider: NSItemProvider, type: String) async -> NSSecureCoding? {
		await withCheckedContinuation { continuation in
			provider.loadItem(forTypeIdentifier: type, options: nil) { value, _ in
				continuation.resume(returning: value)
			}
		}
	}

	enum MovieSaveResult { case saved(String), tooLarge, failed }

	/// 動画の上限。本体へは base64 でブリッジを渡るため、大きすぎる動画は WebView のメモリを圧迫する
	static let maxMovieBytes = 100 * 1024 * 1024

	/// 動画を App Group の inbox にコピーしてファイル名を返す（拡張子は元のまま。MIME は本体が判定）
	static func saveMovie(provider: NSItemProvider, inbox: URL) async -> MovieSaveResult {
		await withCheckedContinuation { continuation in
			provider.loadFileRepresentation(forTypeIdentifier: UTType.movie.identifier) { url, _ in
				guard let url else {
					continuation.resume(returning: .failed)
					return
				}
				let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
				if size > maxMovieBytes {
					continuation.resume(returning: .tooLarge)
					return
				}
				let ext = url.pathExtension.isEmpty ? "mov" : url.pathExtension.lowercased()
				let name = "\(UUID().uuidString).\(ext)"
				do {
					try FileManager.default.copyItem(at: url, to: inbox.appendingPathComponent(name))
					continuation.resume(returning: .saved(name))
				} catch {
					continuation.resume(returning: .failed)
				}
			}
		}
	}

	/// 画像を App Group の inbox に保存してファイル名を返す。
	/// まず file representation（拡張子つきの実ファイル）を試し、駄目なら Data で受けて
	/// 種別不明のまま保存する（MIME は本体側で拡張子から推定する）
	static func saveImage(provider: NSItemProvider, inbox: URL) async -> String? {
		if let copied: String = await withCheckedContinuation({ continuation in
			provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
				guard let url else {
					continuation.resume(returning: nil)
					return
				}
				let ext = url.pathExtension.isEmpty ? "img" : url.pathExtension
				let name = "\(UUID().uuidString).\(ext)"
				do {
					try FileManager.default.copyItem(at: url, to: inbox.appendingPathComponent(name))
					continuation.resume(returning: name)
				} catch {
					continuation.resume(returning: nil)
				}
			}
		}) {
			return copied
		}
		if let data = await loadItem(provider: provider, type: UTType.image.identifier) as? Data {
			let name = "\(UUID().uuidString).img"
			if (try? data.write(to: inbox.appendingPathComponent(name))) != nil { return name }
		}
		if let image = await loadItem(provider: provider, type: UTType.image.identifier) as? UIImage,
		   let data = image.jpegData(compressionQuality: 0.9) {
			let name = "\(UUID().uuidString).jpg"
			if (try? data.write(to: inbox.appendingPathComponent(name))) != nil { return name }
		}
		return nil
	}
}
