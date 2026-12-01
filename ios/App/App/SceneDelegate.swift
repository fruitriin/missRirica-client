import UIKit
import Capacitor

// iOS 27 SDK は UIScene ライフサイクルの採用を必須にしたため、
// Capacitor 7 のテンプレート（AppDelegate のみ）に本クラスと
// Info.plist の UIApplicationSceneManifest を追加している。
// ルート VC は UISceneStoryboardFile（Main.storyboard）が組み立てる。
class SceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        // ルート VC は Main.storyboard（UISceneStoryboardFile）が組み立てる。
        // コールドスタートで URL / Universal Link から起動した場合、URL はここの
        // connectionOptions に入り、openURLContexts / continue は呼ばれない
        if let context = connectionOptions.urlContexts.first {
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: context.url, options: [:])
        }
        if let userActivity = connectionOptions.userActivities.first {
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
        }
    }

    // Scene ライフサイクル下では URL オープンがここに届く（AppDelegate には来ない）
    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        guard let context = URLContexts.first else { return }
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: context.url, options: [:])
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
    }
}
