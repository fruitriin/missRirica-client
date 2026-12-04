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

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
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
final class LaunchNotificationBuffer: NSObject, UNUserNotificationCenterDelegate {
    static let shared = LaunchNotificationBuffer()
    private var pending: [(UNNotificationResponse, () -> Void)] = []

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        pending.append((response, completionHandler))
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }

    /// 預かっていたタップを router に渡す（FirebaseMessaging は notificationActionPerformed を
    /// JS のリスナーが付くまで保持するので、ページの読み込み前に渡してよい）
    func flush(to router: NotificationRouter) {
        let items = pending
        pending.removeAll()
        let center = UNUserNotificationCenter.current()
        for (response, completion) in items {
            router.userNotificationCenter(center, didReceive: response, withCompletionHandler: completion)
        }
    }
}
