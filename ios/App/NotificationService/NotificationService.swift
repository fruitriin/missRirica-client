import UIKit
import UserNotifications
import Intents
import ImageIO
import UniformTypeIdentifiers
import os

/// 実機の Console / idevicesyslog で追えるよう、各段階の結果を public で出す（URL・本文は出さない）
private let log = Logger(subsystem: "space.riinswork.missririca.nse", category: "nse")

/// 通知サービス拡張（Plan 0011 項目5）。relay（FCM）が APNs ペイロードの最上位に載せる
/// ririca_* キーを読んで、通知を次の2点で組み直す:
/// 1. ririca_image（リアクション絵文字・アバター）を添付画像にする
/// 2. ririca_sender_*（送り主の名前・アバター）で通信通知（Communication Notification）にし、
///    アイコン位置に送り主のアバターを出す。表示名は通知のタイトル（relay が文面スタイルに
///    従って組み立てたもの）をそのまま使うので、見出しの文面は変わらない
/// relay は「内容を伏せる」設定のときは送り主も画像も送らないので、そのときは何もしない。
/// 失敗したときは元の通知のまま出す（拡張の持ち時間は約 30 秒・メモリ上限は小さい）
class NotificationService: UNNotificationServiceExtension {
	private var contentHandler: ((UNNotificationContent) -> Void)?
	private var bestAttempt: UNMutableNotificationContent?

	override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
		self.contentHandler = contentHandler
		guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
			contentHandler(request.content)
			return
		}
		bestAttempt = content
		let info = request.content.userInfo

		Task {
			var result: UNNotificationContent = content

			// 1. 添付画像
			var attachments: [UNNotificationAttachment] = []
			if let imageString = info["ririca_image"] as? String,
			   let imageURL = URL(string: imageString) {
				if let attachment = await Self.downloadAttachment(imageURL) {
					attachments = [attachment]
					content.attachments = attachments
				}
			} else {
				log.notice("no ririca_image")
			}

			// 2. 通信通知（送り主のアバターをアイコン位置へ）
			if let senderID = info["ririca_sender_id"] as? String,
			   let senderName = info["ririca_sender_name"] as? String {
				var avatar: INImage?
				if let avatarString = info["ririca_sender_avatar"] as? String,
				   let avatarURL = URL(string: avatarString),
				   let data = await Self.download(avatarURL) {
					// アイコン位置の画像も PNG / JPEG にそろえる（WebP・アニメーションは先頭フレームの PNG）
					let isPNGorJPEG = data.starts(with: [0x89, 0x50, 0x4E, 0x47]) || data.starts(with: [0xFF, 0xD8, 0xFF])
					if let normalized = isPNGorJPEG ? data : Self.firstFramePNG(data) {
						avatar = INImage(imageData: normalized)
					} else {
						log.error("avatar decode failed")
					}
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
				do {
					let updated = try content.updating(from: intent)
					log.notice("updating(from:) ok, attachments \(updated.attachments.count, privacy: .public)")
					// 通信通知への差し替えで添付が落ちる場合に備えて付け直す
					if updated.attachments.isEmpty && !attachments.isEmpty,
					   let mutable = updated.mutableCopy() as? UNMutableNotificationContent {
						mutable.attachments = attachments
						result = mutable
						log.notice("reattached after updating")
					} else {
						result = updated
					}
				} catch {
					log.error("updating(from:) failed: \(String(describing: error), privacy: .public)")
				}
			}

			log.notice("deliver attachments \(result.attachments.count, privacy: .public)")
			contentHandler(result)
		}
	}

	override func serviceExtensionTimeWillExpire() {
		if let contentHandler, let bestAttempt {
			contentHandler(bestAttempt)
		}
	}

	private static func download(_ url: URL) async -> Data? {
		guard url.scheme == "https" else {
			log.error("download skipped: not https")
			return nil
		}
		do {
			let (data, response) = try await URLSession.shared.data(from: url)
			let status = (response as? HTTPURLResponse)?.statusCode ?? -1
			let type = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Type") ?? "?"
			log.notice("download status \(status, privacy: .public) type \(type, privacy: .public) bytes \(data.count, privacy: .public)")
			guard status == 200, data.count < 5_000_000 else { return nil }
			return data
		} catch {
			log.error("download failed: \(String(describing: error), privacy: .public)")
			return nil
		}
	}

	/// 先頭フレームを PNG にする。UIImage で読めなければ ImageIO で直接読む（アニメーション WebP など）
	private static func firstFramePNG(_ data: Data) -> Data? {
		if let png = UIImage(data: data)?.pngData() { return png }
		log.notice("UIImage decode failed, falling back to ImageIO")
		guard let source = CGImageSourceCreateWithData(data as CFData, nil),
			  let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return nil }
		let out = NSMutableData()
		guard let dest = CGImageDestinationCreateWithData(out, UTType.png.identifier as CFString, 1, nil) else { return nil }
		CGImageDestinationAddImage(dest, image, nil)
		return CGImageDestinationFinalize(dest) ? out as Data : nil
	}

	/// 画像を一時ファイルに保存して添付にする（拡張子が無いと iOS が種類を判定できないので補う）。
	/// 通知の添付に使える画像は JPEG / PNG / GIF だけなので、カスタム絵文字に多い WebP などは
	/// いったんデコードして PNG にする（アニメーションは最初の1コマになる。2026-12-02 実機で
	/// リアクション画像が付かなかった原因）
	private static func downloadAttachment(_ url: URL) async -> UNNotificationAttachment? {
		guard var data = await download(url) else { return nil }
		var ext: String
		if data.starts(with: [0x89, 0x50, 0x4E, 0x47]) { ext = "png" }
		else if data.starts(with: [0x47, 0x49, 0x46]) { ext = "gif" }
		else if data.starts(with: [0xFF, 0xD8, 0xFF]) { ext = "jpg" }
		else if data.starts(with: [0x3C]) { // SVG は使えない
			log.error("attachment skipped: svg")
			return nil
		}
		else {
			// WebP・AVIF・HEIC など: 先頭フレームを PNG に変換する
			guard let png = firstFramePNG(data) else {
				log.error("decode failed, head \(data.prefix(12).map { String(format: "%02x", $0) }.joined(), privacy: .public)")
				return nil
			}
			data = png
			ext = "png"
		}
		let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).\(ext)")
		do {
			try data.write(to: file)
			let attachment = try UNNotificationAttachment(identifier: "image", url: file, options: nil)
			log.notice("attachment ok (\(ext, privacy: .public), \(data.count, privacy: .public) bytes)")
			return attachment
		} catch {
			log.error("attachment failed (\(ext, privacy: .public)): \(String(describing: error), privacy: .public)")
			return nil
		}
	}
}
