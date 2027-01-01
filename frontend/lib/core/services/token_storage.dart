import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Persists authentication JWTs in platform secure storage (Keystore / Keychain)
/// on mobile/desktop builds, and in SharedPreferences on Web.
class TokenStorage {
  static const String tokenKey = 'medifind_jwt_token';
  static const String v2PatientTokenKey = 'medifind_v2_patient_jwt';

  static const FlutterSecureStorage _secureStorage = FlutterSecureStorage(
    aOptions: AndroidOptions(),
  );

  static Future<String?> _readKey(String key) async {
    if (kIsWeb) {
      final prefs = await SharedPreferences.getInstance();
      return prefs.getString(key);
    }
    final secureToken = await _secureStorage.read(key: key);
    if (secureToken != null && secureToken.isNotEmpty) {
      return secureToken;
    }
    // Migrate and scrub any legacy plaintext token stored before v1.2+
    final prefs = await SharedPreferences.getInstance();
    final legacy = prefs.getString(key);
    if (legacy != null && legacy.isNotEmpty) {
      await _secureStorage.write(key: key, value: legacy);
      await prefs.remove(key);
      return legacy;
    }
    return null;
  }

  static Future<void> _writeKey(String key, String value) async {
    final prefs = await SharedPreferences.getInstance();
    if (kIsWeb) {
      await prefs.setString(key, value);
      return;
    }
    await _secureStorage.write(key: key, value: value);
    await prefs.remove(key);
  }

  static Future<void> _deleteKey(String key) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(key);
    if (!kIsWeb) {
      await _secureStorage.delete(key: key);
    }
  }

  static Future<String?> readToken() => _readKey(tokenKey);

  static Future<void> writeToken(String token) => _writeKey(tokenKey, token);

  static Future<void> deleteToken() => _deleteKey(tokenKey);

  static Future<String?> readV2PatientToken() => _readKey(v2PatientTokenKey);

  static Future<void> writeV2PatientToken(String token) =>
      _writeKey(v2PatientTokenKey, token);

  static Future<void> deleteV2PatientToken() => _deleteKey(v2PatientTokenKey);
}
