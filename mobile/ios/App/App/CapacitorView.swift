import SwiftUI
import Capacitor

/// Capacitor's screen, with our own native code added.
class AppViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(AppToolsPlugin())
    }
}

struct CapacitorView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> AppViewController {
        AppViewController()
    }

    func updateUIViewController(_ vc: AppViewController, context: Context) {}
}
