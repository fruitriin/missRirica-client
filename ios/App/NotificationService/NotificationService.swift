import UIKit
import UserNotifications
import Intents
import ImageIO
import UniformTypeIdentifiers


/// 通知サービス拡張（Plan 0011 項目5 / Plan 0020 Phase 1-C 最適化）。
/// relay（FCM）が APNs ペイロードの最上位に載せる ririca_* キーを読んで、通知を次の2点で組み直す:
/// 1. ririca_image（リアクション絵文字・アバター）を添付画像にする
/// 2. ririca_sender_*（送り主の名前・アバター）で通信通知（Communication Notification）にし、
///    アイコン位置に送り主のアバターを出す。表示名は通知のタイトル（relay が文面スタイルに
///    従って組み立てたもの）をそのまま使うので、見出しの文面は変わらない
/// relay は「内容を伏せる」設定のときは送り主も画像も送らないので、そのときは何もしない。
/// 失敗したときは元の通知のまま出す（拡張の持ち時間は約 30 秒・メモリ上限は 24 MB）。
class NotificationService: UNNotificationServiceExtension {
	private static let maxDownloadBytes = 2_000_000
	private static let maxAvatarPixels = 256
	private static let maxAttachmentPixels = 1024

	private let stateLock = NSLock()
	private var contentHandler: ((UNNotificationContent) -> Void)?
	private var bestAttempt: UNMutableNotificationContent?
	private var workTask: Task<Void, Never>?
	private var delivered = false

	override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
		guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
			contentHandler(request.content)
			return
		}
		stateLock.lock()
		self.contentHandler = contentHandler
		self.bestAttempt = content
		self.delivered = false
		stateLock.unlock()

		let info = request.content.userInfo
		let imageURL = (info["ririca_image"] as? String).flatMap(URL.init(string:))
		let senderID = info["ririca_sender_id"] as? String
		let senderName = info["ririca_sender_name"] as? String
		let hasSender = !(senderID?.isEmpty ?? true) && !(senderName?.isEmpty ?? true)
		let avatarURL = hasSender
			? (info["ririca_sender_avatar"] as? String).flatMap(URL.init(string:))
			: nil

		let task = Task { [weak self] in
			guard let self else { return }
			// 24 MB の NSE メモリ上限に余裕を持たせるため、添付画像の展開・ファイル保存を終えて
			// Data を解放してからアバターを取得・縮小する（各 2MB 上限・8 秒タイムアウト）
			let attachment: UNNotificationAttachment? = if let imageURL {
				await Self.downloadAttachment(imageURL)
			} else {
				nil
			}
			guard !Task.isCancelled else { return }

			var attachments: [UNNotificationAttachment] = []
			if let attachment {
				attachments = [attachment]
				content.attachments = attachments
			}

			var result: UNNotificationContent = content

			// 2. 通信通知（送り主のアバターをアイコン位置へ）
			if let senderID, !senderID.isEmpty,
			   let senderName, !senderName.isEmpty {
				var avatar: INImage?
				if let avatarURL,
				   let avatarRawData = await Self.downloadCapped(avatarURL, maxBytes: Self.maxDownloadBytes),
				   !Task.isCancelled,
				   let normalized = Self.downsampledPNG(avatarRawData, maxPixelSize: Self.maxAvatarPixels) {
					avatar = INImage(imageData: normalized)
				}
				let displayName = content.title.isEmpty ? senderName : content.title
				let sender = INPerson(
					personHandle: INPersonHandle(value: senderID, type: .unknown),
					nameComponents: nil,
					displayName: displayName,
					image: avatar,
					contactIdentifier: nil,
					customIdentifier: senderID
				)
				let intent = INSendMessageIntent(
					recipients: nil,
					outgoingMessageType: .outgoingMessageText,
					content: content.body,
					speakableGroupName: nil,
					conversationIdentifier: senderID,
					serviceName: nil,
					sender: sender,
					attachments: nil
				)
				if let avatar {
					intent.setImage(avatar, forParameterNamed: \.sender)
				}
				let interaction = INInteraction(intent: intent, response: nil)
				interaction.direction = .incoming
				try? await interaction.donate()
				if !Task.isCancelled, let updated = try? content.updating(from: intent) {
					// 通信通知への差し替えで添付が落ちる場合に備えて付け直す
					if updated.attachments.isEmpty && !attachments.isEmpty,
					   let mutable = updated.mutableCopy() as? UNMutableNotificationContent {
						mutable.attachments = attachments
						result = mutable
					} else {
						result = updated
					}
				}
			}

			self.deliver(result)
		}

		stateLock.lock()
		if delivered {
			stateLock.unlock()
			task.cancel()
		} else {
			workTask = task
			stateLock.unlock()
		}
	}

	override func serviceExtensionTimeWillExpire() {
		stateLock.lock()
		let task = workTask
		workTask = nil
		let fallback = bestAttempt
		stateLock.unlock()
		task?.cancel()
		if let fallback {
			deliver(fallback)
		}
	}

	/// contentHandler をスレッドセーフに一度だけ呼ぶ（通常完了とタイムアウトの競合を防ぐ）
	private func deliver(_ content: UNNotificationContent) {
		stateLock.lock()
		guard !delivered, let handler = contentHandler else {
			stateLock.unlock()
			return
		}
		delivered = true
		contentHandler = nil
		bestAttempt = nil
		workTask = nil
		stateLock.unlock()
		handler(content)
	}

	/// 24 MB の NSE メモリ上限を超えないよう、専用 ephemeral セッション・短タイムアウト・
	/// ストリーミング受信で上限サイズを超えた瞬間に中断するダウンローダ
	private static func downloadCapped(_ url: URL, maxBytes: Int) async -> Data? {
		guard url.scheme?.lowercased() == "https" else { return nil }
		let config = URLSessionConfiguration.ephemeral
		config.timeoutIntervalForRequest = 8
		config.timeoutIntervalForResource = 12
		config.urlCache = nil
		config.httpCookieStorage = nil
		config.requestCachePolicy = .reloadIgnoringLocalCacheData

		let delegate = CappedDownloadDelegate(maxBytes: maxBytes)
		let session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
		defer { session.finishTasksAndInvalidate() }

		return await withTaskCancellationHandler {
			await withCheckedContinuation { continuation in
				delegate.start(url: url, session: session, continuation: continuation)
			}
		} onCancel: {
			delegate.cancel()
		}
	}

	/// ImageIO でフル解像度ビットマップを展開せずにサムネイル縮小して PNG 化する（24 MB NSE の OOM 防止）。
	/// 元の画像が maxPixelSize より小さい場合は元の辺にクランプし、小さい絵文字等の不要な拡大を防ぐ
	private static func downsampledPNG(_ data: Data, maxPixelSize: Int) -> Data? {
		let sourceOpts: [CFString: Any] = [kCGImageSourceShouldCache: false]
		guard let source = CGImageSourceCreateWithData(data as CFData, sourceOpts as CFDictionary) else { return nil }
		var targetMax = maxPixelSize
		if let props = CGImageSourceCopyPropertiesAtIndex(source, 0, sourceOpts as CFDictionary) as? [CFString: Any],
		   let w = props[kCGImagePropertyPixelWidth] as? Int,
		   let h = props[kCGImagePropertyPixelHeight] as? Int {
			let naturalMax = max(w, h)
			if naturalMax > 0 { targetMax = min(maxPixelSize, naturalMax) }
		}
		let thumbOpts: [CFString: Any] = [
			kCGImageSourceCreateThumbnailFromImageAlways: true,
			kCGImageSourceCreateThumbnailWithTransform: true,
			kCGImageSourceShouldCacheImmediately: false,
			kCGImageSourceThumbnailMaxPixelSize: targetMax,
		]
		guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOpts as CFDictionary) else { return nil }
		let out = NSMutableData()
		guard let dest = CGImageDestinationCreateWithData(out, UTType.png.identifier as CFString, 1, nil) else { return nil }
		CGImageDestinationAddImage(dest, image, nil)
		return CGImageDestinationFinalize(dest) ? out as Data : nil
	}

	/// UTF-8 BOM や先頭空白を含む SVG も検出する
	private static func looksLikeSVG(_ data: Data) -> Bool {
		var idx = data.startIndex
		if data.count >= 3, data[idx] == 0xEF, data[data.index(idx, offsetBy: 1)] == 0xBB, data[data.index(idx, offsetBy: 2)] == 0xBF {
			idx = data.index(idx, offsetBy: 3)
		}
		while idx < data.endIndex {
			let b = data[idx]
			if b == 0x20 || b == 0x09 || b == 0x0A || b == 0x0D {
				idx = data.index(after: idx)
			} else {
				return b == 0x3C // '<'
			}
		}
		return false
	}

	/// 画像をピクセル展開せずに最大辺を確認する（既に十分小さい PNG/JPEG はそのまま保存して CPU を節約）
	private static func maxDimension(_ data: Data) -> Int? {
		let opts: [CFString: Any] = [kCGImageSourceShouldCache: false]
		guard let source = CGImageSourceCreateWithData(data as CFData, opts as CFDictionary),
			  let props = CGImageSourceCopyPropertiesAtIndex(source, 0, opts as CFDictionary) as? [CFString: Any],
			  let w = props[kCGImagePropertyPixelWidth] as? Int,
			  let h = props[kCGImagePropertyPixelHeight] as? Int else { return nil }
		return max(w, h)
	}

	/// 画像を一時ファイルに保存して添付にする（拡張子が無いと iOS が種類を判定できないので補う）。
	/// 通知の添付に使える画像は JPEG / PNG / GIF だけなので、WebP 等や高解像度画像は
	/// ImageIO でダウンサンプリングした PNG にして OOM を防ぐ
	private static func downloadAttachment(_ url: URL) async -> UNNotificationAttachment? {
		guard var data = await downloadCapped(url, maxBytes: maxDownloadBytes) else { return nil }
		if looksLikeSVG(data) { return nil }
		var ext: String
		if data.starts(with: [0x47, 0x49, 0x46]) && data.count <= 2_000_000 {
			ext = "gif"
		} else if (data.starts(with: [0x89, 0x50, 0x4E, 0x47]) || data.starts(with: [0xFF, 0xD8, 0xFF])),
				  let dim = maxDimension(data), dim <= maxAttachmentPixels {
			ext = data.starts(with: [0x89, 0x50, 0x4E, 0x47]) ? "png" : "jpg"
		} else {
			guard let png = downsampledPNG(data, maxPixelSize: maxAttachmentPixels) else { return nil }
			data = png
			ext = "png"
		}
		let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).\(ext)")
		guard (try? data.write(to: file)) != nil else { return nil }
		do {
			return try UNNotificationAttachment(identifier: "image", url: file, options: nil)
		} catch {
			try? FileManager.default.removeItem(at: file)
			return nil
		}
	}
}

private final class CappedDownloadDelegate: NSObject, URLSessionDataDelegate, @unchecked Sendable {
	private let maxBytes: Int
	private let lock = NSLock()
	private var buffer = Data()
	private var task: URLSessionDataTask?
	private var continuation: CheckedContinuation<Data?, Never>?
	private var finished = false

	init(maxBytes: Int) {
		self.maxBytes = maxBytes
	}

	func start(url: URL, session: URLSession, continuation: CheckedContinuation<Data?, Never>) {
		lock.lock()
		if finished {
			lock.unlock()
			continuation.resume(returning: nil)
			return
		}
		self.continuation = continuation
		let dataTask = session.dataTask(with: url)
		self.task = dataTask
		lock.unlock()
		dataTask.resume()
	}

	func cancel() {
		lock.lock()
		let t = task
		lock.unlock()
		t?.cancel()
		complete(with: nil)
	}

	private func complete(with result: Data?) {
		lock.lock()
		guard !finished else {
			lock.unlock()
			return
		}
		finished = true
		let cont = continuation
		continuation = nil
		task = nil
		buffer = Data()
		lock.unlock()
		cont?.resume(returning: result)
	}

	func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
		guard let http = response as? HTTPURLResponse,
			  http.statusCode == 200,
			  response.expectedContentLength <= Int64(maxBytes) else {
			completionHandler(.cancel)
			complete(with: nil)
			return
		}
		completionHandler(.allow)
	}

	func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
		lock.lock()
		if finished || buffer.count + data.count > maxBytes {
			lock.unlock()
			dataTask.cancel()
			complete(with: nil)
			return
		}
		buffer.append(data)
		lock.unlock()
	}

	func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
		if error != nil {
			complete(with: nil)
			return
		}
		lock.lock()
		let data = buffer
		lock.unlock()
		complete(with: data.isEmpty ? nil : data)
	}
}
