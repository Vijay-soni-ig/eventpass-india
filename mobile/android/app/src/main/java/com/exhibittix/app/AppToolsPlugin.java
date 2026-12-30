package com.exhibittix.app;

import android.app.Activity;
import android.content.Context;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.razorpay.Checkout;
import com.razorpay.PaymentData;

/** What the website's pages cannot do by themselves inside an app. The other side is mobile/web/nativeApp.ts. */
@CapacitorPlugin(name = "AppTools")
public class AppToolsPlugin extends Plugin {

    /** The payment on screen; there is one at most. */
    private static PluginCall payment;

    /** Kept until the print job has read it. */
    private WebView printing;

    /**
     * Opens Razorpay's payment screen. A result only says what the phone was told: the server checks the signature, and
     * Razorpay tells it directly too, before anything counts as paid.
     */
    @PluginMethod
    public void pay(PluginCall call) {
        JSObject options = call.getObject("options");
        String key = options == null ? null : options.getString("key");
        if (key == null) {
            call.reject("No payment to open");
            return;
        }
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            if (payment != null) payment.reject("Another payment was opened");
            payment = call;
            try {
                Checkout checkout = new Checkout();
                checkout.setKeyID(key);
                checkout.open(activity, options);
            } catch (Exception error) {
                paymentNotDone(0);
            }
        });
    }

    static void paymentDone(PaymentData data) {
        PluginCall call = payment;
        payment = null;
        if (call == null) return;
        JSObject result = new JSObject();
        result.put("razorpay_payment_id", data.getPaymentId());
        result.put("razorpay_order_id", data.getOrderId());
        result.put("razorpay_signature", data.getSignature());
        call.resolve(result);
    }

    static void paymentNotDone(int code) {
        PluginCall call = payment;
        payment = null;
        if (call != null) call.reject("Payment not completed", String.valueOf(code));
    }

    /** Prints the page on screen, or the given page. The phone's print screen can also save it as a PDF. */
    @PluginMethod
    public void print(PluginCall call) {
        String html = call.getString("html");
        String name = call.getString("name", "ExhibitTix");
        getActivity().runOnUiThread(() -> {
            if (html == null) {
                print(getBridge().getWebView(), name);
                call.resolve();
                return;
            }
            // No scripts are switched on here: these pages hold text that people typed.
            WebView page = new WebView(getActivity());
            page.setWebViewClient(new WebViewClient() {
                @Override
                public void onPageFinished(WebView view, String url) {
                    print(view, name);
                    call.resolve();
                }
            });
            printing = page;
            page.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
        });
    }

    private void print(WebView view, String name) {
        PrintManager manager = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
        manager.print(name, view.createPrintDocumentAdapter(name), new PrintAttributes.Builder().build());
    }
}
