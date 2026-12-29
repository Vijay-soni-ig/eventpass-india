package com.exhibittix.app;

import android.os.Bundle;
import android.view.View;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import com.razorpay.PaymentData;
import com.razorpay.PaymentResultWithDataListener;

public class MainActivity extends BridgeActivity implements PaymentResultWithDataListener {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppToolsPlugin.class);
        super.onCreate(savedInstanceState);

        // The pages stay clear of the clock, the camera hole, the navigation bar and the keyboard; around them the brand's navy.
        int navy = getColor(R.color.brand_navy);
        EdgeToEdge.enable(this, SystemBarStyle.dark(navy), SystemBarStyle.dark(navy));
        View content = findViewById(android.R.id.content);
        content.setBackgroundColor(navy);
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            Insets space = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime()
            );
            view.setPadding(space.left, space.top, space.right, space.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
    }

    // Razorpay tells the activity that opened it, so the answers are passed on from here.
    @Override
    public void onPaymentSuccess(String paymentId, PaymentData data) {
        AppToolsPlugin.paymentDone(data);
    }

    @Override
    public void onPaymentError(int code, String message, PaymentData data) {
        AppToolsPlugin.paymentNotDone(code);
    }
}
