-dontwarn com.google.mlkit.vision.text.chinese.**
-dontwarn com.google.mlkit.vision.text.devanagari.**
-dontwarn com.google.mlkit.vision.text.japanese.**
-dontwarn com.google.mlkit.vision.text.korean.**

# Keep Gson / TypeToken generics & classes used by flutter_local_notifications scheduled alarm persistence
-keepattributes Signature
-keep class com.google.gson.** { *; }
-keep class com.dexterous.flutterlocalnotifications.** { *; }
-keep class com.medifind.remind.AlarmRescheduleReceiver { *; }

# Keep mobile_scanner CameraX / MLKit barcode classes
-keep class dev.steenbakker.mobile_scanner.** { *; }
-keep class com.google.mlkit.vision.barcode.** { *; }
