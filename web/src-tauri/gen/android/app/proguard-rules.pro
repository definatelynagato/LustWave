# LustWave R8 / ProGuard keep rules

-keep class com.lustwave.app.MainActivity { *; }
-keepclassmembers class com.lustwave.app.MainActivity$* {
  @android.webkit.JavascriptInterface <methods>;
}

-keep class app.tauri.** { *; }
-dontwarn app.tauri.**
-dontwarn org.jetbrains.annotations.**
