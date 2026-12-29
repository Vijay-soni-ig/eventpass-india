import Capacitor
import Razorpay
import UIKit
import WebKit

/// What the website's pages cannot do by themselves inside an app. The other side is mobile/web/nativeApp.ts.
@objc(AppToolsPlugin)
class AppToolsPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "AppToolsPlugin"
    let jsName = "AppTools"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pay", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "print", returnType: CAPPluginReturnPromise)
    ]

    /// The payment on screen; there is one at most. The checkout is kept because Razorpay does not keep it.
    private var payment: CAPPluginCall?
    private var checkout: Razorpay.RazorpayCheckout?

    /// Kept until the page has loaded and gone to the print screen.
    private var printing: (page: WKWebView, name: String, call: CAPPluginCall)?

    /// Opens Razorpay's payment screen. A result only says what the phone was told: the server checks the signature, and
    /// Razorpay tells it directly too, before anything counts as paid.
    @objc func pay(_ call: CAPPluginCall) {
        guard let options = call.getObject("options"), let key = options["key"] as? String else {
            call.reject("No payment to open")
            return
        }
        DispatchQueue.main.async {
            guard let screen = self.bridge?.viewController else {
                call.reject("Payment not completed")
                return
            }
            self.payment?.reject("Another payment was opened")
            self.payment = call
            let checkout = Razorpay.RazorpayCheckout.initWithKey(key, andDelegateWithData: self)
            self.checkout = checkout
            checkout.open(options, displayController: screen)
        }
    }

    /// Prints the page on screen, or the given page. The phone's print screen can also save it as a PDF.
    @objc func print(_ call: CAPPluginCall) {
        let name = call.getString("name") ?? "ExhibitTix"
        let html = call.getString("html")
        DispatchQueue.main.async {
            guard let html = html else {
                if let page = self.bridge?.webView { self.show(page, name: name) }
                call.resolve()
                return
            }
            // No scripts are switched on here: these pages hold text that people typed.
            let settings = WKWebViewConfiguration()
            settings.defaultWebpagePreferences.allowsContentJavaScript = false
            let page = WKWebView(frame: CGRect(x: 0, y: 0, width: 794, height: 1123), configuration: settings)
            page.navigationDelegate = self
            self.printing?.call.reject("Another page was printed")
            self.printing = (page, name, call)
            page.loadHTMLString(html, baseURL: nil)
        }
    }

    private func show(_ page: WKWebView, name: String) {
        let job = UIPrintInfo(dictionary: nil)
        job.jobName = name
        job.outputType = .general
        let printer = UIPrintInteractionController.shared
        printer.printInfo = job
        printer.printFormatter = page.viewPrintFormatter()
        if UIDevice.current.userInterfaceIdiom == .pad, let view = bridge?.viewController?.view {
            // An iPad shows it in a bubble that has to point at something.
            printer.present(from: CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1), in: view, animated: true)
        } else {
            printer.present(animated: true)
        }
    }

    private func endPayment() -> CAPPluginCall? {
        let call = payment
        payment = nil
        checkout = nil
        return call
    }
}

extension AppToolsPlugin: RazorpayPaymentCompletionProtocolWithData {
    func onPaymentSuccess(_ payment_id: String, andData response: [AnyHashable: Any]?) {
        endPayment()?.resolve([
            "razorpay_payment_id": payment_id,
            "razorpay_order_id": response?["razorpay_order_id"] as? String ?? "",
            "razorpay_signature": response?["razorpay_signature"] as? String ?? ""
        ])
    }

    func onPaymentError(_ code: Int32, description str: String, andData response: [AnyHashable: Any]?) {
        endPayment()?.reject("Payment not completed", String(code))
    }
}

extension AppToolsPlugin: WKNavigationDelegate {
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let job = printing, job.page === webView else { return }
        show(webView, name: job.name)
        job.call.resolve()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard let job = printing, job.page === webView else { return }
        printing = nil
        job.call.reject("The page could not be printed")
    }
}
