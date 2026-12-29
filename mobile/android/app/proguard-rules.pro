# Razorpay finds its own classes and our two payment answers by name (from its Android guide).
-keepattributes *Annotation*,JavascriptInterface
-dontwarn com.razorpay.**
-keep class com.razorpay.** { *; }
-keepclasseswithmembers class * {
  public void onPayment*(...);
}
# Readable crash reports in the Play Console.
-keepattributes SourceFile,LineNumberTable
