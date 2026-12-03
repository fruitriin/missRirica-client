import Foundation
import AVFoundation
import Capacitor

/// Share Extension が App Group に置いた共有ペイロードをシェル（JS）へ渡す
/// ローカルプラグイン（Plan 0012 Phase B）。
/// - 書き込み側: ShareExtension/ShareViewController.swift
/// - 読み出し側: src/shell/launcher.js の collectNativeShare()
/// 形式: UserDefaults(suite) の "pendingShare" に JSON
///   { text?, url?, title?, images?: [ファイル名] }
///   画像・動画の実体は App Group コンテナの share-inbox/ 配下。アップロードは uploadShareFile がネイティブで行う。
@objc(RiricaSharePlugin)
public class RiricaSharePlugin: CAPPlugin, CAPBridgedPlugin {
	public let identifier = "RiricaSharePlugin"
	public let jsName = "RiricaShare"
	public let pluginMethods: [CAPPluginMethod] = [
		CAPPluginMethod(name: "consumePendingShare", returnType: CAPPluginReturnPromise),
		CAPPluginMethod(name: "syncAccounts", returnType: CAPPluginReturnPromise),
		CAPPluginMethod(name: "uploadShareFile", returnType: CAPPluginReturnPromise),
		CAPPluginMethod(name: "estimateVideoCompression", returnType: CAPPluginReturnPromise),
		CAPPluginMethod(name: "compressVideo", returnType: CAPPluginReturnPromise),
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
		for key in ["text", "url", "title", "account"] {
			if let value = payload[key] as? String, !value.isEmpty { share[key] = value }
		}

		// ファイルの実体は渡さない（大きな動画を base64 でブリッジに通さないため）。
		// 名前・種類・大きさだけを返し、アップロードは uploadShareFile がネイティブで行う
		var images: [[String: Any]] = []
		if let names = payload["images"] as? [String],
		   let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.appGroup) {
			let inbox = container.appendingPathComponent(Self.inboxDir, isDirectory: true)
			var keep = Set<String>()
			for name in names {
				// ファイル名はエクステンションが生成した UUID ベースのみを想定。パス区切りは拒否する
				guard !name.contains("/"), !name.contains("..") else { continue }
				let fileURL = inbox.appendingPathComponent(name)
				guard let size = (try? fileURL.resourceValues(forKeys: [.fileSizeKey]))?.fileSize else { continue }
				images.append([
					"name": name,
					"type": Self.mimeType(for: (name as NSString).pathExtension),
					"size": size,
				])
				keep.insert(name)
			}
			// 今回の共有以外の消し残り（前回クラッシュ等）は掃除する
			if let leftovers = try? FileManager.default.contentsOfDirectory(at: inbox, includingPropertiesForKeys: nil) {
				for url in leftovers where !keep.contains(url.lastPathComponent) { try? FileManager.default.removeItem(at: url) }
			}
		}
		if !images.isEmpty { share["images"] = images }

		call.resolve(["share": share.isEmpty ? NSNull() : share])
	}

	/// 共有で受け取ったファイルを、選んだアカウントのドライブへネイティブでアップロードする。
	/// 本文はファイルから少しずつ読んで送る（メモリに全部載せない）ので、アプリ側の大きさの上限は無い。
	/// 引数: name（inbox のファイル名）、instanceUrl、token。成功で { id }、失敗はサーバーのエラーを伝える
	@objc func uploadShareFile(_ call: CAPPluginCall) {
		guard let name = call.getString("name"), !name.contains("/"), !name.contains(".."),
			  let instanceUrl = call.getString("instanceUrl"), let base = URL(string: instanceUrl),
			  let token = call.getString("token"),
			  let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.appGroup) else {
			call.reject("引数が不正です")
			return
		}
		let fileURL = container.appendingPathComponent(Self.inboxDir, isDirectory: true).appendingPathComponent(name)
		guard FileManager.default.fileExists(atPath: fileURL.path) else {
			call.reject("共有されたファイルが見つかりません")
			return
		}
		Task {
			let boundary = "ririca-\(UUID().uuidString)"
			let bodyURL = FileManager.default.temporaryDirectory.appendingPathComponent("upload-\(UUID().uuidString)")
			defer { try? FileManager.default.removeItem(at: bodyURL) }
			do {
				// multipart の本文を一時ファイルに組み立てる（ファイル部分はストリームでコピー）
				FileManager.default.createFile(atPath: bodyURL.path, contents: nil)
				let out = try FileHandle(forWritingTo: bodyURL)
				func write(_ text: String) throws { try out.write(contentsOf: Data(text.utf8)) }
				try write("--\(boundary)\r\nContent-Disposition: form-data; name=\"i\"\r\n\r\n\(token)\r\n")
				try write("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(name)\"\r\n")
				try write("Content-Type: \(Self.mimeType(for: (name as NSString).pathExtension))\r\n\r\n")
				let input = try FileHandle(forReadingFrom: fileURL)
				while let chunk = try input.read(upToCount: 1 << 20), !chunk.isEmpty {
					try out.write(contentsOf: chunk)
				}
				try input.close()
				try write("\r\n--\(boundary)--\r\n")
				try out.close()

				var request = URLRequest(url: base.appendingPathComponent("api/drive/files/create"))
				request.httpMethod = "POST"
				request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
				request.timeoutInterval = 600
				let (data, response) = try await URLSession.shared.upload(for: request, fromFile: bodyURL)
				let status = (response as? HTTPURLResponse)?.statusCode ?? 0
				let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
				if (200..<300).contains(status), let id = json?["id"] as? String {
					try? FileManager.default.removeItem(at: fileURL)
					call.resolve(["id": id])
				} else {
					let err = json?["error"] as? [String: Any]
					let message = (err?["message"] as? String) ?? "HTTP \(status)"
					call.reject(message, (err?["code"] as? String) ?? "HTTP_\(status)")
				}
			} catch {
				call.reject("アップロードに失敗しました: \(error.localizedDescription)")
			}
		}
	}

	// MARK: - 動画の圧縮（アップロード前。Cloudflare の 100MB 上限などに収めるため）

	/// 圧縮の選択肢（解像度の上限 → AVFoundation の書き出し設定）
	static let videoPresets: [(id: String, label: String, preset: String)] = [
		("1080p", "1080p", AVAssetExportPreset1920x1080),
		("720p", "720p", AVAssetExportPreset1280x720),
		("540p", "540p", AVAssetExportPreset960x540),
		("480p", "480p", AVAssetExportPreset640x480),
	]

	private func inboxFile(_ name: String?) -> URL? {
		guard let name, !name.contains("/"), !name.contains(".."),
			  let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.appGroup) else { return nil }
		let url = container.appendingPathComponent(Self.inboxDir, isDirectory: true).appendingPathComponent(name)
		return FileManager.default.fileExists(atPath: url.path) ? url : nil
	}

	/// 動画の長さと、各画質で圧縮したときの予想サイズを返す（書き出す前に AVFoundation が見積もる）。
	/// 戻り値: { duration, options: [{ id, label, bytes }] }（元の解像度より大きい設定と、使えない設定は含めない）
	@objc func estimateVideoCompression(_ call: CAPPluginCall) {
		guard let fileURL = inboxFile(call.getString("name")) else {
			call.reject("共有されたファイルが見つかりません")
			return
		}
		Task {
			let asset = AVURLAsset(url: fileURL)
			let duration = (try? await asset.load(.duration).seconds) ?? 0
			var options: [[String: Any]] = []
			for item in Self.videoPresets {
				guard let session = AVAssetExportSession(asset: asset, presetName: item.preset) else { continue }
				session.outputFileType = .mp4
				if let bytes = try? await session.estimatedOutputFileLengthInBytes, bytes > 0 {
					options.append(["id": item.id, "label": item.label, "bytes": bytes])
				}
			}
			call.resolve(["duration": duration, "options": options])
		}
	}

	/// 動画を選んだ画質で圧縮し、inbox の元のファイルを置き換える。進み具合は "compressProgress" で通知する。
	/// 戻り値: { name, size, type }
	@objc func compressVideo(_ call: CAPPluginCall) {
		guard let fileURL = inboxFile(call.getString("name")),
			  let item = Self.videoPresets.first(where: { $0.id == call.getString("preset") }) else {
			call.reject("引数が不正です")
			return
		}
		Task {
			let asset = AVURLAsset(url: fileURL)
			guard let session = AVAssetExportSession(asset: asset, presetName: item.preset) else {
				call.reject("この動画はこの画質で圧縮できません")
				return
			}
			let outName = "\(UUID().uuidString).mp4"
			let outURL = fileURL.deletingLastPathComponent().appendingPathComponent(outName)
			let progressTask = Task { [weak self] in
				for await state in session.states(updateInterval: 0.5) {
					if case .exporting(let progress) = state {
						self?.notifyListeners("compressProgress", data: ["progress": progress.fractionCompleted])
					}
				}
			}
			do {
				try await session.export(to: outURL, as: .mp4)
				progressTask.cancel()
				let size = (try? outURL.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
				try? FileManager.default.removeItem(at: fileURL)
				call.resolve(["name": outName, "size": size, "type": "video/mp4"])
			} catch {
				progressTask.cancel()
				try? FileManager.default.removeItem(at: outURL)
				call.reject("圧縮に失敗しました: \(error.localizedDescription)")
			}
		}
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
