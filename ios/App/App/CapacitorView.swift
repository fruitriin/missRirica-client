import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    // 独自のブリッジ VC（ViewController.swift: セーフエリアの制約・テーマ色の帯・ステータスバーの文字色）を返す。
    // Capacitor 9 で Main.storyboard が無くなったので、ここで生成する
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        ViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
