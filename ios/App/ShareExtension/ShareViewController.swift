import UIKit
import UniformTypeIdentifiers

/// 共有シートから受けたテキスト / URL / 画像を App Group に置き、本体アプリを
/// missririca://share で開く（Plan 0012 Phase B）。
/// 本体側の読み出しは App/RiricaSharePlugin.swift（consumePendingShare）。
/// 拡張から本体を開く openURL は公式保証のない操作のため、失敗時は
/// 「MissRirica を開くと投稿画面になります」の案内に退避する（本体は起動時にも
/// App Group を確認するので、手動で開いても着地する）。
class ShareViewController: UIViewController {
	static let appGroup = "group.space.riinswork.missririca"
	static let payloadKey = "pendingShare"
	static let inboxDir = "share-inbox"
	private let maxImages = 4

	private let statusLabel = UILabel()

	override func viewDidLoad() {
		super.viewDidLoad()
		view.backgroundColor = UIColor(white: 0, alpha: 0.35)

		let card = UIView()
		card.backgroundColor = UIColor.systemBackground
		card.layer.cornerRadius = 14
		card.translatesAutoresizingMaskIntoConstraints = false
		view.addSubview(card)

		let spinner = UIActivityIndicatorView(style: .medium)
		spinner.startAnimating()
		spinner.translatesAutoresizingMaskIntoConstraints = false
		card.addSubview(spinner)

		statusLabel.text = "MissRirica へ送っています…"
		statusLabel.font = .preferredFont(forTextStyle: .subheadline)
		statusLabel.numberOfLines = 0
		statusLabel.textAlignment = .center
		statusLabel.translatesAutoresizingMaskIntoConstraints = false
		card.addSubview(statusLabel)

		NSLayoutConstraint.activate([
			card.centerXAnchor.constraint(equalTo: view.centerXAnchor),
			card.centerYAnchor.constraint(equalTo: view.centerYAnchor),
			card.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, multiplier: 0.8),
			spinner.topAnchor.constraint(equalTo: card.topAnchor, constant: 20),
			spinner.centerXAnchor.constraint(equalTo: card.centerXAnchor),
			statusLabel.topAnchor.constraint(equalTo: spinner.bottomAnchor, constant: 12),
			statusLabel.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 20),
			statusLabel.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -20),
			statusLabel.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -20),
		])

		Task { await processAndForward() }
	}

	private func processAndForward() async {
		var text: String?
		var urlString: String?
		var imageNames: [String] = []

		let inbox = Self.inboxURL()
		if let inbox { try? FileManager.default.createDirectory(at: inbox, withIntermediateDirectories: true) }

		let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
		for item in items {
			if text == nil, let attributed = item.attributedContentText?.string, !attributed.isEmpty {
				text = attributed
			}
			for provider in item.attachments ?? [] {
				if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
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

		guard !payload.isEmpty,
			  let defaults = UserDefaults(suiteName: Self.appGroup),
			  let data = try? JSONSerialization.data(withJSONObject: payload),
			  let json = String(data: data, encoding: .utf8) else {
			await finish(message: "共有できる内容がありませんでした")
			return
		}
		defaults.set(json, forKey: Self.payloadKey)

		if openContainerApp("missririca://share") {
			await finish(message: nil)
		} else {
			// openURL が効かない環境では手動起動に退避（本体は起動時に App Group を見る）
			await finish(message: "MissRirica を開くと投稿画面になります", delay: 1.6)
		}
	}

	@MainActor
	private func finish(message: String?, delay: TimeInterval = 0.4) async {
		if let message { statusLabel.text = message }
		try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
		extensionContext?.completeRequest(returningItems: nil)
	}

	// MARK: - 本体アプリの起動（responder chain 経由。App Store 審査で弾かれたら
	// この呼び出しを外して案内表示のみにする）

	@discardableResult
	private func openContainerApp(_ urlString: String) -> Bool {
		guard let url = URL(string: urlString) else { return false }
		let selector = NSSelectorFromString("openURL:")
		var responder: UIResponder? = self
		while let current = responder {
			if current.responds(to: selector), !(current is UIViewController) {
				current.perform(selector, with: url)
				return true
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
