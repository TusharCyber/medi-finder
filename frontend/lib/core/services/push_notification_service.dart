import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import '../network/api_client.dart';

@pragma('vm:entry-point')
Future<void> firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  try {
    await Firebase.initializeApp();
  } catch (_) {
    // Graceful fallback when google-services.json is absent
  }
}

class PushNotificationService {
  static bool _firebaseAvailable = false;

  static bool get isAvailable => _firebaseAvailable;

  static Future<void> initializeGracefully() async {
    try {
      await Firebase.initializeApp();
      _firebaseAvailable = true;
      FirebaseMessaging.onBackgroundMessage(firebaseMessagingBackgroundHandler);
      await FirebaseMessaging.instance.requestPermission(
        alert: true,
        badge: true,
        sound: true,
      );
      FirebaseMessaging.onMessage.listen((message) {
        debugPrint(
          'FCM foreground notification: ${message.notification?.title} - ${message.notification?.body}',
        );
      });
    } catch (e) {
      _firebaseAvailable = false;
      debugPrint(
        'Firebase not configured (google-services.json missing or invalid). Running without push notifications: $e',
      );
    }
  }

  static Future<void> syncTokenWithBackend(ApiClient api) async {
    if (!_firebaseAvailable) return;
    try {
      final token = await FirebaseMessaging.instance.getToken();
      if (token != null && token.isNotEmpty) {
        await api.dio.put('/auth/fcm-token', data: {'fcm_token': token});
      }
    } catch (e) {
      debugPrint('Failed to sync FCM token: $e');
    }
  }
}
