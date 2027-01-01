-dontwarn com.google.mlkit.vision.text.chinese.**
-dontwarn com.google.mlkit.vision.text.devanagari.**
-dontwarn com.google.mlkit.vision.text.japanese.**
-dontwarn com.google.mlkit.vision.text.korean.**
-dontwarn com.google.errorprone.annotations.**
-dontwarn javax.annotation.**

# Keep Gson / TypeToken generics & flutter_local_notifications scheduled alarm models & receivers
-keepattributes Signature,InnerClasses,EnclosingMethod
-keep class com.dexterous.flutterlocalnotifications.models.** { *; }
-keep class com.dexterous.flutterlocalnotifications.ScheduledNotificationReceiver { *; }
-keep class com.dexterous.flutterlocalnotifications.ScheduledNotificationBootReceiver { *; }
-keep class com.dexterous.flutterlocalnotifications.ActionBroadcastReceiver { *; }
-keep class com.medifind.remind.AlarmRescheduleReceiver { *; }
-keepclassmembers class com.google.gson.reflect.TypeToken { *; }
-keepclassmembers class * extends com.google.gson.reflect.TypeToken

# Keep timezone database resources & mobile_scanner entrypoints if retained
-keep class dev.steenbakker.mobile_scanner.MobileScannerPlugin { *; }
