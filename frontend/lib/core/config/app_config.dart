import 'package:flutter/foundation.dart';

class AppConfig {
  static const String appVersion = '1.0.0';

  static const String _envApiBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: '',
  );

  /// Uses --dart-define=API_BASE_URL=... if provided (normalizing trailing '/api').
  /// On Web (kIsWeb), defaults to relative '/api' for same-origin Express or Vercel rewrites.
  /// On Android emulator, uses http://10.0.2.2:5001/api.
  /// On macOS/desktop, uses http://localhost:5001/api.
  static String get apiBaseUrl {
    if (_envApiBaseUrl.isNotEmpty) {
      final trimmed = _envApiBaseUrl.replaceAll(RegExp(r'/+$'), '');
      return trimmed.endsWith('/api') ? trimmed : '$trimmed/api';
    }
    if (kIsWeb) {
      return '/api';
    }
    if (defaultTargetPlatform == TargetPlatform.android) {
      return 'http://10.0.2.2:5001/api';
    }
    return 'http://localhost:5001/api';
  }

  /// Fallback center (University Town seeded coordinates) if GPS is unavailable.
  static const double defaultLat = 12.9716;
  static const double defaultLng = 77.5946;
}
