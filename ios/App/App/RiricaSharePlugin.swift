import Foundation
import Capacitor

/// Share Extension が App Group に置いた共有ペイロードをシェル（JS）へ渡す
/// ローカルプラグイン（Plan 0012 Phase B）。
/// - 書き込み側: ShareExtension/ShareViewController.swift
/// - 読み出し側: src/shell/launcher.js の collectNativeShare()
/// 形式: UserDefaults(suite) の "pendingShare" に JSON
///   { text?, url?, title?, images?: [ファイル名] }
///   画像の実体は App Group コンテナの share-inbox/ 配下。
@objc(RiricaSharePlugin)
public class RiricaSharePlugin: CAPPlugin, CAPBridgedPlugin {
	public let identifier = "RiricaSharePlugin"
	public let jsName = "RiricaShare"
	public let pluginMethods: [CAPPluginMethod] = [
		CAPPluginMethod(name: "consumePendingShare", returnType: CAPPluginReturnPromise),
		CAPPluginMethod(name: "syncAccounts", returnType: CAPPluginReturnPromise),
	]

	static let appGroup = "group.space.riinswork.missririca"
	static let payloadKey = "pendingShare"
	static let accountsKey = "shareAccounts"
	static let inboxDir = "share-inbox"

	/// 共有シート（拡張）で送り先を選べるよう、台帳の表示用情報だけを App Group へ写す。
	/// トークンは渡さない（拡張は選択して本体を開くだけで、投稿は本体が行う）。
	/// 形式: [{ id, label, host, avatarUrl? }]（シェルが表示順に並べて渡す）
	@objc func syncAccounts(_ call: CAPPluginCall) {
		guard let defaults = UserDefaults(suiteName: Self.appGroup) else {
			call.reject("App Group を開けません")
			return
		}
		let raw = call.getArray("accounts", JSObject.self) ?? []
		var accounts: [[String: String]] = []
		for item in raw {
			guard let id = item["id"] as? String, let label = item["label"] as? String else { continue }
			var entry: [String: String] = ["id": id, "label": label]
			if let host = item["host"] as? String { entry["host"] = host }
			if let avatar = item["avatarUrl"] as? String, avatar.hasPrefix("https://") { entry["avatarUrl"] = avatar }
			accounts.append(entry)
		}
		if let data = try? JSONSerialization.data(withJSONObject: accounts),
		   let json = String(data: data, encoding: .utf8) {
			defaults.set(json, forKey: Self.accountsKey)
		}
		call.resolve()
	}

	@objc func consumePendingShare(_ call: CAPPluginCall) {
		guard let defaults = UserDefaults(suiteName: Self.appGroup) else {
			call.resolve(["share": NSNull()])
			return
		}
		guard let json = defaults.string(forKey: Self.payloadKey),
			  let data = json.data(using: .utf8),
			  let payload = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
			call.resolve(["share": NSNull()])
			return
		}
		// 一度読んだら消す（再起動のたびに同じ共有が再生されるのを防ぐ）
		defaults.removeObject(forKey: Self.payloadKey)

		var share: [String: Any] = [:]
		// account は拡張のシート内で選ばれた台帳 entry の id
		for key in ["text", "url", "title", "account", "notice"] {
			if let value = payload[key] as? String, !value.isEmpty { share[key] = value }
		}

		var images: [[String: String]] = []
		if let names = payload["images"] as? [String],
		   let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.appGroup) {
			let inbox = container.appendingPathComponent(Self.inboxDir, isDirectory: true)
			for name in names {
				// ファイル名はエクステンションが生成した UUID ベースのみを想定。パス区切りは拒否する
				guard !name.contains("/"), !name.contains("..") else { continue }
				let fileURL = inbox.appendingPathComponent(name)
				guard let fileData = try? Data(contentsOf: fileURL) else { continue }
				images.append([
					"name": name,
					"type": Self.mimeType(for: (name as NSString).pathExtension),
					"data": fileData.base64EncodedString(),
				])
				try? FileManager.default.removeItem(at: fileURL)
			}
			// 消し残り（前回クラッシュ等）も掃除する
			if let leftovers = try? FileManager.default.contentsOfDirectory(at: inbox, includingPropertiesForKeys: nil) {
				for url in leftovers { try? FileManager.default.removeItem(at: url) }
			}
		}
		if !images.isEmpty { share["images"] = images }

		call.resolve(["share": share.isEmpty ? NSNull() : share])
	}

	static func mimeType(for ext: String) -> String {
		switch ext.lowercased() {
		case "jpg", "jpeg": return "image/jpeg"
		case "png": return "image/png"
		case "gif": return "image/gif"
		case "webp": return "image/webp"
		case "heic", "heif": return "image/heic"
		case "mp4", "m4v": return "video/mp4"
		case "mov": return "video/quicktime"
		default: return "application/octet-stream"
		}
	}
}
