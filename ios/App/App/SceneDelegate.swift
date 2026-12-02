import UIKit

// Capacitor 9 で起動点が SwiftUI（App.swift）に移り、ウィンドウとシーンは SwiftUI が持つ。
// URL（missririca:// の共有導線など）と Universal Link は App.swift の .onOpenURL /
// .onContinueUserActivity が SceneDelegateProxy 経由で Capacitor に渡す。
// ここに scene(_:openURLContexts:) や scene(_:continue:) を書くとそれらが動かなくなるため、
// このクラスは空のまま残す（Xcode のターゲットに登録済みのため、ファイルは消さない）
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
}
