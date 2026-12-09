import UIKit
import Capacitor
import UserNotifications

class AppDelegate: NSObject, UIApplicationDelegate {

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // 通知のタップでアプリが起動したとき、その応答は「起動が終わるまでに設定された」通知センターの
        // delegate にしか届かない。Capacitor のブリッジ（notificationRouter を delegate にする）は
        // SwiftUI の CapacitorView が作られるときに初めてできるので間に合わず、タップが失われていた
        // （2026-12-04 シミュレータで確認）。ここで仮の delegate を置いて受け取り、ブリッジができたら
        // ViewController.capacitorDidLoad で notificationRouter に渡す
        UNUserNotificationCenter.current().delegate = LaunchNotificationBuffer.shared
        return true
    }

    // APNs デバイストークンを Capacitor 経由でプラグイン（FirebaseMessaging）へ渡す。
    // これが無いと iOS で FCM トークンが確定しない
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

    func application(
        _ application: UIApplication,
        supportedInterfaceOrientationsFor window: UIWindow?
    ) -> UIInterfaceOrientationMask {
        ApplicationDelegateProxy.shared.application(application, supportedInterfaceOrientationsFor: window)
    }
}

/// 起動直後（ブリッジができる前）に届いた通知のタップを預かり、ブリッジの notificationRouter へ渡す
final class LaunchNotificationBuffer: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable {
    static let shared = LaunchNotificationBuffer()
    private let lock = NSLock()
    private var pending: [(UNNotificationResponse, () -> Void)] = []

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        lock.lock()
        pending.append((response, completionHandler))
        lock.unlock()
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }

    /// 預かっていたタップを router に渡す（FirebaseMessaging は notificationActionPerformed を
    /// JS のリスナーが付くまで保持するので、ページの読み込み前に渡してよい）
    func flush(to router: NotificationRouter) {
        lock.lock()
        let items = pending
        pending.removeAll()
        lock.unlock()
        let center = UNUserNotificationCenter.current()
        for (response, completion) in items {
            router.userNotificationCenter(center, didReceive: response, withCompletionHandler: completion)
        }
    }
}
