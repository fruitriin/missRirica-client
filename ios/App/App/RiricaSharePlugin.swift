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
	/// 共有アップロード専用の ephemeral セッション（URLSession.shared のクッキー・キャッシュと分離）
	private static let uploadSession: URLSession = {
		let config = URLSessionConfiguration.ephemeral
		config.timeoutIntervalForRequest = 60
		// 300MB 級の未圧縮動画アップロード（5Mbps で約 8〜10 分超）が途中で切れないよう 1 時間確保する
		config.timeoutIntervalForResource = 3600
		return URLSession(configuration: config)
	}()
	/// 消し残り掃除の猶予（進行中の共有・アップロードと衝突しないよう 1 時間以上前のファイルだけ消す）
	private static let staleFileAge: TimeInterval = 3600

	private let exportLock = NSLock()
	private var activeExportTasks: [UUID: Task<Void, Never>] = [:]
	/// consumePendingShare で JS へ引き渡し済み（選択・圧縮・アップロード中）のファイル名。sweepStaleFiles で消さない
	private var activeInboxNames: Set<String> = []

	private func addActiveInboxNames(_ names: Set<String>) {
		exportLock.withLock { activeInboxNames.formUnion(names) }
	}

	private func replaceActiveInboxName(old oldName: String, new newName: String) {
		exportLock.withLock {
			activeInboxNames.remove(oldName)
			activeInboxNames.insert(newName)
		}
	}

	private func removeActiveInboxName(_ name: String) {
		exportLock.withLock { _ = activeInboxNames.remove(name) }
	}

	private func snapshotActiveInboxNames() -> Set<String> {
		exportLock.withLock { activeInboxNames }
	}

	private func registerExportTask(_ id: UUID, _ task: Task<Void, Never>) {
		exportLock.withLock { activeExportTasks[id] = task }
	}

	private func unregisterExportTask(_ id: UUID) {
		exportLock.withLock { _ = activeExportTasks.removeValue(forKey: id) }
	}

	deinit {
		let tasks = exportLock.withLock {
			let current = Array(activeExportTasks.values)
			activeExportTasks.removeAll()
			return current
		}
		for task in tasks { task.cancel() }
	}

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
			Self.sweepStaleFiles(excluding: snapshotActiveInboxNames())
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
				guard Self.isSafeFilename(name) else { continue }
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
			addActiveInboxNames(keep)
			let protected = snapshotActiveInboxNames()
			if let leftovers = try? FileManager.default.contentsOfDirectory(at: inbox, includingPropertiesForKeys: nil) {
				for url in leftovers where !protected.contains(url.lastPathComponent) { try? FileManager.default.removeItem(at: url) }
			}
		}
		Self.sweepStaleTempUploads()
		if !images.isEmpty { share["images"] = images }

		call.resolve(["share": share.isEmpty ? NSNull() : share])
	}

	private static func isSafeFilename(_ name: String) -> Bool {
		!name.isEmpty && !name.contains("/") && !name.contains("..") && !name.contains("\\")
			&& !name.contains("\r") && !name.contains("\n") && !name.contains("\"")
	}

	private static func isSafeHeaderValue(_ value: String) -> Bool {
		!value.contains("\r") && !value.contains("\n")
	}

	/// inbox の消し残り掃除。APFS の copyItem は元ファイルの creationDate / contentModificationDate を
	/// 引き継ぐことがあるため、addedToDirectoryDate / creationDate / contentModificationDate の最新日時で判定し、
	/// さらに受け渡し中（activeInboxNames）のファイルは除外する
	private static func sweepStaleFiles(excluding protectedNames: Set<String>) {
		let cutoff = Date().addingTimeInterval(-staleFileAge)
		let keys: [URLResourceKey] = [.addedToDirectoryDateKey, .creationDateKey, .contentModificationDateKey]
		if let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) {
			let inbox = container.appendingPathComponent(inboxDir, isDirectory: true)
			if let entries = try? FileManager.default.contentsOfDirectory(at: inbox, includingPropertiesForKeys: keys) {
				for url in entries where !protectedNames.contains(url.lastPathComponent) {
					if let values = try? url.resourceValues(forKeys: Set(keys)) {
						let newest = [values.addedToDirectoryDate, values.creationDate, values.contentModificationDate]
							.compactMap { $0 }
							.max()
						if let newest, newest < cutoff {
							try? FileManager.default.removeItem(at: url)
						}
					}
				}
			}
		}
		sweepStaleTempUploads()
	}

	private static func sweepStaleTempUploads() {
		let cutoff = Date().addingTimeInterval(-staleFileAge)
		let tmp = FileManager.default.temporaryDirectory
		if let entries = try? FileManager.default.contentsOfDirectory(at: tmp, includingPropertiesForKeys: [.contentModificationDateKey]) {
			for url in entries where url.lastPathComponent.hasPrefix("upload-") {
				if let mtime = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate,
				   mtime < cutoff {
					try? FileManager.default.removeItem(at: url)
				}
			}
		}
	}

	/// 共有で受け取ったファイルを、選んだアカウントのドライブへネイティブでアップロードする。
	/// 本文はファイルから少しずつ読んで送る（メモリに全部載せない）ので、アプリ側の大きさの上限は無い。
	/// 引数: name（inbox のファイル名）、instanceUrl、token。成功で { id }、失敗はサーバーのエラーを伝える
	@objc func uploadShareFile(_ call: CAPPluginCall) {
		guard let name = call.getString("name"), Self.isSafeFilename(name),
			  let instanceUrl = call.getString("instanceUrl"), let base = URL(string: instanceUrl),
			  let scheme = base.scheme?.lowercased(), (scheme == "https" || scheme == "http"), base.host != nil,
			  let token = call.getString("token"), Self.isSafeHeaderValue(token),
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
				do {
					let out = try FileHandle(forWritingTo: bodyURL)
					defer { try? out.close() }
					func write(_ text: String) throws { try out.write(contentsOf: Data(text.utf8)) }
					try write("--\(boundary)\r\nContent-Disposition: form-data; name=\"i\"\r\n\r\n\(token)\r\n")
					try write("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(name)\"\r\n")
					try write("Content-Type: \(Self.mimeType(for: (name as NSString).pathExtension))\r\n\r\n")
					do {
						let input = try FileHandle(forReadingFrom: fileURL)
						defer { try? input.close() }
						while let chunk = try input.read(upToCount: 1 << 20), !chunk.isEmpty {
							try out.write(contentsOf: chunk)
						}
					}
					try write("\r\n--\(boundary)--\r\n")
				}

				var request = URLRequest(url: base.appendingPathComponent("api/drive/files/create"))
				request.httpMethod = "POST"
				request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
				request.timeoutInterval = 3600
				let (data, response) = try await Self.uploadSession.upload(for: request, fromFile: bodyURL)
				let status = (response as? HTTPURLResponse)?.statusCode ?? 0
				let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
				if (200..<300).contains(status), let id = json?["id"] as? String {
					try? FileManager.default.removeItem(at: fileURL)
					self.removeActiveInboxName(name)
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

	/// 圧縮の選択肢（解像度の上限・短辺ピクセル数 → AVFoundation の書き出し設定）
	static let videoPresets: [(id: String, label: String, shortSide: Int, preset: String)] = [
		("1080p", "1080p", 1080, AVAssetExportPreset1920x1080),
		("720p", "720p", 720, AVAssetExportPreset1280x720),
		("540p", "540p", 540, AVAssetExportPreset960x540),
		("480p", "480p", 480, AVAssetExportPreset640x480),
	]

	private func inboxFile(_ name: String?) -> URL? {
		guard let name, Self.isSafeFilename(name),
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
			let rawDuration = (try? await asset.load(.duration).seconds) ?? 0
			let duration = rawDuration.isFinite && rawDuration > 0 ? rawDuration : 0

			// 元の短辺解像度を取得し、元以上の画質プリセットは見積もらずに省く
			var sourceShortSide = 0
			if let videoTrack = (try? await asset.loadTracks(withMediaType: .video))?.first,
			   let naturalSize = try? await videoTrack.load(.naturalSize),
			   let transform = try? await videoTrack.load(.preferredTransform) {
				let transformed = naturalSize.applying(transform)
				sourceShortSide = Int(min(abs(transformed.width), abs(transformed.height)).rounded())
			}

			let candidates = Self.videoPresets.enumerated().filter { _, item in
				sourceShortSide <= 0 || item.shortSide < sourceShortSide
			}
			let estimated: [(Int, [String: Any])] = await withTaskGroup(of: (Int, [String: Any])?.self) { group in
				for (idx, item) in candidates {
					group.addTask {
						guard let session = AVAssetExportSession(asset: asset, presetName: item.preset) else { return nil }
						session.outputFileType = .mp4
						guard let bytes = try? await session.estimatedOutputFileLengthInBytes, bytes > 0 else { return nil }
						return (idx, ["id": item.id, "label": item.label, "bytes": bytes])
					}
				}
				var results: [(Int, [String: Any])] = []
				for await entry in group {
					if let entry { results.append(entry) }
				}
				return results.sorted { $0.0 < $1.0 }
			}
			let options = estimated.map { $0.1 }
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
		let taskId = UUID()
		let task = Task { [weak self] in
			defer {
				self?.unregisterExportTask(taskId)
			}
			let asset = AVURLAsset(url: fileURL)
			guard let session = AVAssetExportSession(asset: asset, presetName: item.preset) else {
				call.reject("この動画はこの画質で圧縮できません")
				return
			}
			session.shouldOptimizeForNetworkUse = true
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
				self?.replaceActiveInboxName(old: fileURL.lastPathComponent, new: outName)
				call.resolve(["name": outName, "size": size, "type": "video/mp4"])
			} catch {
				progressTask.cancel()
				try? FileManager.default.removeItem(at: outURL)
				call.reject("圧縮に失敗しました: \(error.localizedDescription)")
			}
		}
		registerExportTask(taskId, task)
	}

	static func mimeType(for ext: String) -> String {
		switch ext.lowercased() {
		case "jpg", "jpeg": return "image/jpeg"
		case "png": return "image/png"
		case "gif": return "image/gif"
		case "webp": return "image/webp"
		case "avif": return "image/avif"
		case "heic", "heif": return "image/heic"
		case "mp4", "m4v": return "video/mp4"
		case "mov": return "video/quicktime"
		case "webm": return "video/webm"
		case "3gp": return "video/3gpp"
		default: return "application/octet-stream"
		}
	}
}
