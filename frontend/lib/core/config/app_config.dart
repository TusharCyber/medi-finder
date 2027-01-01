import 'package:flutter/foundation.dart';

class AppConfig {
  static const String appVersion = '1.2.0';
  static const String appDomain = String.fromEnvironment(
    'APP_DOMAIN',
    defaultValue: 'medifind-remind.vercel.app',
  );
  static const bool enableDoctorRxQr = bool.fromEnvironment(
    'ENABLE_DOCTOR_RX_QR',
    defaultValue: false,
  );

  static const String _envApiBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: '',
  );
  static const String cartoApiKey = String.fromEnvironment(
    'CARTO_API_KEY',
    defaultValue: '',
  );
  static const String turnstileSiteKey = String.fromEnvironment(
    'TURNSTILE_SITE_KEY',
    defaultValue: '',
  );
  static const String _envTurnstilePageUrl = String.fromEnvironment(
    'TURNSTILE_PAGE_URL',
    defaultValue: '',
  );

  static bool get isTurnstileEnabled => turnstileSiteKey.trim().isNotEmpty;

  /// Hosted HTTPS origin serving captcha.html (for native Android WebView hostname validation).
  static String get turnstileHelperBaseUrl {
    if (_envTurnstilePageUrl.trim().isNotEmpty) {
      return _envTurnstilePageUrl.trim().replaceAll(RegExp(r'/+$'), '');
    }
    if (kIsWeb) {
      return Uri.base.origin;
    }
    return 'https://$appDomain';
  }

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

  /// All-India default fallback center & overview zoom when GPS is unavailable.
  static const double defaultLat = 22.5937;
  static const double defaultLng = 78.9629;
  static const double defaultOverviewZoom = 4.8;
  static const String osmUserAgentPackage = 'com.medifind.remind';
}
