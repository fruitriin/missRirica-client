import SwiftUI

/// ステータスバー帯（WebView の外側の上端）に敷く色。ViewController がページの theme-color を見て更新し、
/// App.swift が WebView の後ろに全画面で敷く（Capacitor 9 で起動点が SwiftUI になり、
/// UIKit 側でウィンドウや親ビューを塗っても帯に映らなくなったため）
final class ThemeBand: ObservableObject {
	static let shared = ThemeBand()
	/// 初期値はランチャの背景色
	@Published var color = Color(red: 0x1F / 255, green: 0x2D / 255, blue: 0x23 / 255)
}

struct ThemeBandBackground: View {
	@ObservedObject var band = ThemeBand.shared

	var body: some View {
		band.color.ignoresSafeArea()
	}
}
