import SwiftUI
import Capacitor

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            // The pages stay clear of the clock, the camera hole and the home bar; around them the brand's navy.
            ZStack {
                Color("BrandNavy").ignoresSafeArea()
                // The web view makes room for the keyboard itself.
                CapacitorView().ignoresSafeArea(.keyboard)
            }
            .onOpenURL { url in
                SceneDelegateProxy.shared.handle(openURL: url)
            }
            .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                SceneDelegateProxy.shared.handle(userActivity: activity)
            }
        }
    }
}
