import SwiftUI
import Capacitor

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            ZStack {
                // ステータスバー帯の色（ページの theme-color に追従。ThemeBand.swift）
                ThemeBandBackground()
                // WebView は上側のセーフエリアの内側から始める（Misskey frontend は上側の
                // safe-area を扱わないため、ブラウザと同じ座標系にする）。下は画面の端まで広げ、
                // キーボードの領域も無視してページの上に重ねる（ホームインジケータの回避は
                // frontend の env(safe-area-inset-bottom) に任せる）
                CapacitorView()
                    .ignoresSafeArea(.all, edges: .bottom)
                    .onOpenURL { url in
                        SceneDelegateProxy.shared.handle(openURL: url)
                    }
                    .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                        SceneDelegateProxy.shared.handle(userActivity: activity)
                    }
            }
        }
    }
}
