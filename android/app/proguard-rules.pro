# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Preserve source file & line numbers so crash stack traces remain actionable
-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile

# Room の DB（WorkManager の WorkDatabase_Impl など）は、Room がリフレクションで引数なしのコンストラクタを呼んで作る。
# R8 がこれを消すと、起動時に androidx.startup.InitializationProvider が NoSuchMethodException で落ちる
# （2026-12-04、Play の事前チェック〔16KB ページの仮想端末〕で 2.0.2 (20003) に検出）
-keep class * extends androidx.room.RoomDatabase { <init>(); }

# @capgo/capacitor-updater は notifyAppReady の世代の印を、androidx.webkit.WebViewCompat.addDocumentStartJavaScript を
# リフレクションで探して付ける。プラグインの consumer-rules.pro は戻り値を void と書いているが、実際の戻り値は ScriptHandler なので
# 規則が当たらず、R8 がメソッドを消す（ログ「Unable to stamp notifyAppReady generation」「Readiness guard disabled」。2026-12-10 に 2.0.4 のリリース版で確認）。
# 戻り値を問わずに残す
-keep class androidx.webkit.WebViewCompat {
    public static *** addDocumentStartJavaScript(android.webkit.WebView, java.lang.String, java.util.Set);
}
-keep class androidx.webkit.ScriptHandler { *; }
