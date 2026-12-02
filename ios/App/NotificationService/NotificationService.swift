import UIKit
import UserNotifications
import Intents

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
			if let imageString = info["ririca_image"] as? String,
			   let imageURL = URL(string: imageString),
			   let attachment = await Self.downloadAttachment(imageURL) {
				content.attachments = [attachment]
			}

			// 2. 通信通知（送り主のアバターをアイコン位置へ）
			if let senderID = info["ririca_sender_id"] as? String,
			   let senderName = info["ririca_sender_name"] as? String {
				var avatar: INImage?
				if let avatarString = info["ririca_sender_avatar"] as? String,
				   let avatarURL = URL(string: avatarString),
				   let data = await Self.download(avatarURL) {
					avatar = INImage(imageData: data)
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
				if let updated = try? content.updating(from: intent) {
					result = updated
				}
			}

			contentHandler(result)
		}
	}

	override func serviceExtensionTimeWillExpire() {
		if let contentHandler, let bestAttempt {
			contentHandler(bestAttempt)
		}
	}

	private static func download(_ url: URL) async -> Data? {
		guard url.scheme == "https" else { return nil }
		guard let (data, response) = try? await URLSession.shared.data(from: url),
			  (response as? HTTPURLResponse)?.statusCode == 200,
			  data.count < 5_000_000 else { return nil }
		return data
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
		else if data.starts(with: [0x3C]) { return nil } // SVG は使えない
		else {
			// WebP・AVIF・HEIC など: UIImage で読めれば PNG に変換する
			guard let image = UIImage(data: data), let png = image.pngData() else { return nil }
			data = png
			ext = "png"
		}
		let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).\(ext)")
		guard (try? data.write(to: file)) != nil else { return nil }
		return try? UNNotificationAttachment(identifier: "image", url: file, options: nil)
	}
}
