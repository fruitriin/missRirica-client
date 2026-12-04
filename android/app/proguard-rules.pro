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

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile

# Room の DB（WorkManager の WorkDatabase_Impl など）は、Room がリフレクションで引数なしのコンストラクタを呼んで作る。
# R8 がこれを消すと、起動時に androidx.startup.InitializationProvider が NoSuchMethodException で落ちる
# （2026-12-04、Play の事前チェック〔16KB ページの仮想端末〕で 2.0.2 (20003) に検出）
-keep class * extends androidx.room.RoomDatabase { <init>(); }
