import UIKit
import ImageIO
import UniformTypeIdentifiers

/// 共有シートから受けたテキスト / URL / 画像を App Group に置き、本体アプリを
/// missririca://share で開く（Plan 0012 Phase B / Plan 0020 Phase 1-C 最適化）。
/// 本体側の読み出しは App/RiricaSharePlugin.swift（consumePendingShare）。
///
/// 送り先アカウントはシート内で選ぶ（オーナー要望 2026-12-02: 「シートの中で送り先を
/// 選ぶほうがメンタルモデル的に自然」）。一覧はシェルが台帳から写した表示用情報
/// （App Group の "shareAccounts"。トークンは含まない）。投稿自体は本体の投稿画面で
/// 行うので、絵文字・CW・チャンネルなど本家の機能はすべて使える。
/// 本体を開けなかった環境では「MissRirica を開くと投稿画面になります」の案内に退避する
/// （本体は起動時・復帰時にも App Group を確認するので、手動で開いても着地する）。
class ShareViewController: UIViewController {
	nonisolated static let appGroup = "group.space.riinswork.missririca"
	static let payloadKey = "pendingShare"
	static let accountsKey = "shareAccounts"
	static let lastAccountKey = "shareLastAccount"
	nonisolated static let inboxDir = "share-inbox"
	nonisolated private static let maxImages = 4
	nonisolated private static let maxAvatarDownloadBytes = 2_000_000

	private struct ShareAccount {
		let id: String
		let label: String
		let host: String
		let avatarUrl: URL?
	}

	private struct CollectedPayload: Sendable {
		let text: String?
		let url: String?
		let images: [String]

		func toJsonObject(accountId: String?) -> [String: Any] {
			var dict: [String: Any] = [:]
			if let text { dict["text"] = text }
			if let url { dict["url"] = url }
			if !images.isEmpty { dict["images"] = images }
			if let accountId { dict["account"] = accountId }
			return dict
		}
	}

	private let card = UIView()
	private let statusLabel = UILabel()
	private let spinner = UIActivityIndicatorView(style: .medium)
	/// 共有内容の取り出し（画像の保存を含む）。@MainActor 外で選択 UI と並行して進める
	private var collectTask: Task<CollectedPayload?, Never>?
	private var avatarTasks: [Task<Void, Never>] = []
	private var isFinishing = false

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

		let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
		collectTask = Task.detached(priority: .userInitiated) {
			await Self.collectPayload(items: items)
		}

		let accounts = Self.loadAccounts()
		if accounts.count >= 2 {
			showAccountPicker(accounts)
		} else {
			// 0件: 本体側でログイン後に着地 / 1件: 選ぶまでもないので直行
			isFinishing = true
			showProgress()
			Task { [weak self] in await self?.forward(accountId: accounts.first?.id) }
		}
	}

	override func viewWillDisappear(_ animated: Bool) {
		super.viewWillDisappear(animated)
		// 下スワイプ等でキャンセルボタンを経ずに閉じられたときも、途中タスクと保存済みファイルを片付ける
		if isBeingDismissed && !isFinishing {
			isFinishing = true
			cancelBackgroundWorkAndCleanup()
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
			self?.cancel()
		})
		if let lastRow = stack.arrangedSubviews.last {
			stack.setCustomSpacing(10, after: lastRow)
		}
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
			Task { [weak self] in await self?.choose(account) }
		})
		button.contentHorizontalAlignment = .leading

		if let avatarUrl = account.avatarUrl {
			let task = Task { @MainActor [weak button] in
				let rounded = await Task.detached(priority: .utility) {
					await Self.fetchRoundedAvatar(avatarUrl)
				}.value
				guard let rounded, !Task.isCancelled, let button else { return }
				var updated = button.configuration
				updated?.image = rounded
				button.configuration = updated
			}
			avatarTasks.append(task)
		}
		return button
	}

	// MARK: - 流れ

	private func choose(_ account: ShareAccount) async {
		guard !isFinishing else { return }
		isFinishing = true
		cancelAvatarTasks()
		UserDefaults(suiteName: Self.appGroup)?.set(account.id, forKey: Self.lastAccountKey)
		showProgress()
		await forward(accountId: account.id)
	}

	private func forward(accountId: String?) async {
		guard let collected = await collectTask?.value else {
			await finish(message: "共有できる内容がありませんでした")
			return
		}
		let payload = collected.toJsonObject(accountId: accountId)
		guard let defaults = UserDefaults(suiteName: Self.appGroup),
			  let data = try? JSONSerialization.data(withJSONObject: payload),
			  let json = String(data: data, encoding: .utf8) else {
			await finish(message: "共有できる内容がありませんでした")
			return
		}
		defaults.set(json, forKey: Self.payloadKey)

		if await openContainerApp("missririca://share") {
			await finish(message: nil, delay: 0)
		} else {
			await finish(message: "MissRirica を開くと投稿画面になります", delay: 1.6)
		}
	}

	private func cancel() {
		guard !isFinishing else { return }
		isFinishing = true
		cancelBackgroundWorkAndCleanup()
		extensionContext?.cancelRequest(withError: NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError))
	}

	private func cancelAvatarTasks() {
		for t in avatarTasks { t.cancel() }
		avatarTasks.removeAll()
	}

	private func cancelBackgroundWorkAndCleanup() {
		cancelAvatarTasks()
		let task = collectTask
		collectTask = nil
		task?.cancel()
		// 動画コピー中でもキャンセル操作をブロックしないよう、掃除はバックグラウンドで行う
		Task.detached(priority: .utility) {
			if let collected = await task?.value,
			   !collected.images.isEmpty,
			   let inbox = Self.inboxURL() {
				for name in collected.images { try? FileManager.default.removeItem(at: inbox.appendingPathComponent(name)) }
			}
		}
	}

	/// 共有内容を取り出し、画像は App Group の inbox に保存する（@MainActor 外で実行）。中身が無ければ nil
	nonisolated private static func collectPayload(items: [NSExtensionItem]) async -> CollectedPayload? {
		var text: String?
		var urlString: String?
		var imageNames: [String] = []

		let inbox = inboxURL()
		if let inbox { try? FileManager.default.createDirectory(at: inbox, withIntermediateDirectories: true) }

		for item in items {
			if Task.isCancelled { break }
			if text == nil, let attributed = item.attributedContentText?.string, !attributed.isEmpty {
				text = attributed
			}
			for provider in item.attachments ?? [] {
				if Task.isCancelled { break }
				if provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier) {
					// 動画: 写真アプリからの共有（2026-12-03 オーナー要望）。画像と同じ inbox に置き、
					// 本体がドライブにアップロードして添付する
					if imageNames.count < maxImages, let inbox {
						switch await saveMovie(provider: provider, inbox: inbox) {
						case .saved(let name): imageNames.append(name)
						case .failed: break
						}
					}
				} else if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
					if imageNames.count < maxImages, let inbox,
					   let name = await saveImage(provider: provider, inbox: inbox) {
						imageNames.append(name)
					}
				} else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
					if urlString == nil,
					   let url = await loadItem(provider: provider, type: UTType.url.identifier) as? URL,
					   url.scheme == "http" || url.scheme == "https" {
						urlString = url.absoluteString
					}
				} else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
					if text == nil,
					   let value = await loadItem(provider: provider, type: UTType.plainText.identifier) as? String,
					   !value.isEmpty {
						text = value
					}
				}
			}
		}

		if text == nil && urlString == nil && imageNames.isEmpty { return nil }
		return CollectedPayload(text: text, url: urlString, images: imageNames)
	}

	/// アバター画像を @MainActor 外でダウンロード＋ImageIO ダウンサンプリングして丸アイコン化する
	nonisolated private static func fetchRoundedAvatar(_ url: URL) async -> UIImage? {
		guard url.scheme?.lowercased() == "https" else { return nil }
		let config = URLSessionConfiguration.ephemeral
		config.timeoutIntervalForRequest = 5
		config.timeoutIntervalForResource = 8
		config.urlCache = nil
		config.httpCookieStorage = nil
		let session = URLSession(configuration: config)
		defer { session.finishTasksAndInvalidate() }
		guard let (data, response) = try? await session.data(from: url),
			  !Task.isCancelled,
			  (response as? HTTPURLResponse)?.statusCode == 200,
			  data.count <= maxAvatarDownloadBytes else { return nil }
		let sourceOpts: [CFString: Any] = [kCGImageSourceShouldCache: false]
		guard let source = CGImageSourceCreateWithData(data as CFData, sourceOpts as CFDictionary) else { return nil }
		let thumbOpts: [CFString: Any] = [
			kCGImageSourceCreateThumbnailFromImageAlways: true,
			kCGImageSourceCreateThumbnailWithTransform: true,
			kCGImageSourceShouldCacheImmediately: false,
			kCGImageSourceThumbnailMaxPixelSize: 108, // 36pt @3x
		]
		guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOpts as CFDictionary) else { return nil }
		let image = UIImage(cgImage: cgImage)
		let size = CGSize(width: 36, height: 36)
		let format = UIGraphicsImageRendererFormat()
		format.opaque = false
		return UIGraphicsImageRenderer(size: size, format: format).image { _ in
			UIBezierPath(ovalIn: CGRect(origin: .zero, size: size)).addClip()
			image.draw(in: CGRect(origin: .zero, size: size))
		}
	}

	@MainActor
	private func finish(message: String?, delay: TimeInterval = 0.4) async {
		if let message { statusLabel.text = message }
		if delay > 0 {
			try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
		}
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

	nonisolated static func inboxURL() -> URL? {
		FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)?
			.appendingPathComponent(inboxDir, isDirectory: true)
	}

	nonisolated static func loadItem(provider: NSItemProvider, type: String) async -> NSSecureCoding? {
		await withCheckedContinuation { continuation in
			provider.loadItem(forTypeIdentifier: type, options: nil) { value, _ in
				continuation.resume(returning: value)
			}
		}
	}

	nonisolated private static func sniffImageExtension(_ data: Data) -> String {
		if data.starts(with: [0x89, 0x50, 0x4E, 0x47]) { return "png" }
		if data.starts(with: [0xFF, 0xD8, 0xFF]) { return "jpg" }
		if data.starts(with: [0x47, 0x49, 0x46]) { return "gif" }
		if data.count >= 12,
		   data.starts(with: [0x52, 0x49, 0x46, 0x46]),
		   data[8] == 0x57, data[9] == 0x45, data[10] == 0x42, data[11] == 0x50 {
			return "webp"
		}
		if data.count >= 12,
		   data[4] == 0x66, data[5] == 0x74, data[6] == 0x79, data[7] == 0x70,
		   let brand = String(data: data[8..<12], encoding: .ascii) {
			switch brand {
			case "avif", "avis": return "avif"
			case "heic", "heix", "hevc", "hevx", "mif1", "msf1": return "heic"
			case "qt  ": return "mov"
			case "mp41", "mp42", "isom", "M4V ", "M4A ": return "mp4"
			default: break
			}
		}
		return "img"
	}

	enum MovieSaveResult { case saved(String), failed }

	/// 動画を App Group の inbox にコピーしてファイル名を返す（拡張子は元のまま。MIME は本体が判定）
	nonisolated static func saveMovie(provider: NSItemProvider, inbox: URL) async -> MovieSaveResult {
		await withCheckedContinuation { continuation in
			provider.loadFileRepresentation(forTypeIdentifier: UTType.movie.identifier) { url, _ in
				guard let url else {
					continuation.resume(returning: .failed)
					return
				}
				let ext = url.pathExtension.isEmpty ? "mov" : url.pathExtension.lowercased()
				let name = "\(UUID().uuidString).\(ext)"
				let dest = inbox.appendingPathComponent(name)
				do {
					try FileManager.default.copyItem(at: url, to: dest)
					// APFS の copyItem は元ファイルの更新日時を引き継ぐため、受け渡し時刻へ更新しておく
					try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: dest.path)
					continuation.resume(returning: .saved(name))
				} catch {
					continuation.resume(returning: .failed)
				}
			}
		}
	}

	/// 画像を App Group の inbox に保存してファイル名を返す。
	/// まず file representation（拡張子つきの実ファイル）を試し、駄目なら 1 回の loadItem で
	/// URL / Data / UIImage を振り分けて保存する（マジックバイトで拡張子を推定）
	nonisolated static func saveImage(provider: NSItemProvider, inbox: URL) async -> String? {
		if let copied: String = await withCheckedContinuation({ continuation in
			provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
				guard let url else {
					continuation.resume(returning: nil)
					return
				}
				let ext = url.pathExtension.isEmpty ? "img" : url.pathExtension.lowercased()
				let name = "\(UUID().uuidString).\(ext)"
				let dest = inbox.appendingPathComponent(name)
				do {
					try FileManager.default.copyItem(at: url, to: dest)
					try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: dest.path)
					continuation.resume(returning: name)
				} catch {
					continuation.resume(returning: nil)
				}
			}
		}) {
			return copied
		}
		switch await loadItem(provider: provider, type: UTType.image.identifier) {
		case let url as URL:
			let ext = url.pathExtension.isEmpty ? "img" : url.pathExtension.lowercased()
			let name = "\(UUID().uuidString).\(ext)"
			let dest = inbox.appendingPathComponent(name)
			if (try? FileManager.default.copyItem(at: url, to: dest)) != nil {
				try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: dest.path)
				return name
			}
		case let data as Data:
			let ext = sniffImageExtension(data)
			let name = "\(UUID().uuidString).\(ext)"
			if (try? data.write(to: inbox.appendingPathComponent(name))) != nil { return name }
		case let image as UIImage:
			if let data = image.jpegData(compressionQuality: 0.9) {
				let name = "\(UUID().uuidString).jpg"
				if (try? data.write(to: inbox.appendingPathComponent(name))) != nil { return name }
			}
		default:
			break
		}
		return nil
	}
}
