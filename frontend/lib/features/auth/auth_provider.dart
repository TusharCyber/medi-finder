import 'dart:convert';
import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../../core/network/api_client.dart';
import '../../core/providers/role_sync_providers.dart';
import '../../core/services/local_alarm_service.dart';
import '../../core/services/offline_rx_store.dart';
import '../../core/services/push_notification_service.dart';
import '../../core/services/token_storage.dart';
import 'auth_models.dart';

class AuthNotifier extends StateNotifier<AuthState> {
  static const _userKey = 'medifind_user_json';

  final Ref _ref;
  final ApiClient _api;

  AuthNotifier(this._ref, this._api) : super(const AuthState()) {
    restoreSession();
  }

  Future<void> restoreSession() async {
    try {
      final token = await TokenStorage.readToken();
      final v2Token = await TokenStorage.readV2PatientToken();
      final prefs = await SharedPreferences.getInstance();
      final userJson = prefs.getString(_userKey);
      if (token != null && token.isNotEmpty && userJson != null) {
        _api.setToken(token);
        _api.setV2PatientToken(v2Token);
        final cachedUser = UserModel.fromJson(
          jsonDecode(userJson) as Map<String, dynamic>,
        );
        state = AuthState(
          initializing: false,
          user: cachedUser,
          token: token,
        );
        try {
          final res = await _api.dio.get('/auth/me');
          final freshUser = UserModel.fromJson(
            res.data['user'] as Map<String, dynamic>,
          );
          state = state.copyWith(user: freshUser);
          await prefs.setString(_userKey, jsonEncode(freshUser.toJson()));
          await PushNotificationService.syncTokenWithBackend(_api);
        } catch (e) {
          final apiErr = _api.normalizeError(e);
          if (apiErr.statusCode == 401) {
            await logout();
          }
        }
        return;
      }
    } catch (_) {
      // Ignore corrupt cache
    }
    state = const AuthState(initializing: false);
  }

  Future<bool> login({
    required String identifier,
    required String password,
    String? captchaToken,
  }) async {
    state = state.copyWith(loading: true, clearError: true);
    try {
      final res = await _api.dio.post(
        '/auth/login',
        data: {'identifier': identifier.trim(), 'password': password},
        options: ApiClient.captchaOptions(captchaToken),
      );
      final token = res.data['token'] as String;
      final v2PatientToken = res.data['v2_patient_token'] as String?;
      final user = UserModel.fromJson(res.data['user'] as Map<String, dynamic>);

      await _persistSession(token, user, v2PatientToken: v2PatientToken);
      invalidateAllRoleProviders(_ref);
      state =
          AuthState(initializing: false, loading: false, user: user, token: token);
      await PushNotificationService.syncTokenWithBackend(_api);
      return true;
    } catch (e) {
      final apiErr = _api.normalizeError(e);
      state = state.copyWith(loading: false, error: apiErr.message);
      return false;
    }
  }

  Future<bool> register({
    required String fullName,
    String? email,
    String? phone,
    required String password,
    required String role,
    String? captchaToken,
  }) async {
    state = state.copyWith(loading: true, clearError: true);
    try {
      final res = await _api.dio.post(
        '/auth/register',
        data: {
          'full_name': fullName.trim(),
          if (email != null && email.trim().isNotEmpty) 'email': email.trim(),
          if (phone != null && phone.trim().isNotEmpty) 'phone': phone.trim(),
          'password': password,
          'role': role,
        },
        options: ApiClient.captchaOptions(captchaToken),
      );
      final token = res.data['token'] as String?;
      final v2PatientToken = res.data['v2_patient_token'] as String?;
      final user = UserModel.fromJson(res.data['user'] as Map<String, dynamic>);

      if (token == null) {
        state = state.copyWith(
          loading: false,
          error: (res.data['message'] ?? 'Verify your email before signing in.')
              .toString(),
        );
        return false;
      }

      await _persistSession(token, user, v2PatientToken: v2PatientToken);
      invalidateAllRoleProviders(_ref);
      state =
          AuthState(initializing: false, loading: false, user: user, token: token);
      await PushNotificationService.syncTokenWithBackend(_api);
      return true;
    } catch (e) {
      final apiErr = _api.normalizeError(e);
      state = state.copyWith(loading: false, error: apiErr.message);
      return false;
    }
  }

  void clearError() {
    state = state.copyWith(clearError: true);
  }

  Future<void> _persistSession(
    String token,
    UserModel user, {
    String? v2PatientToken,
  }) async {
    _api.setToken(token);
    await TokenStorage.writeToken(token);
    if (v2PatientToken != null && v2PatientToken.isNotEmpty) {
      _api.setV2PatientToken(v2PatientToken);
      await TokenStorage.writeV2PatientToken(v2PatientToken);
    } else {
      _api.setV2PatientToken(null);
      await TokenStorage.deleteV2PatientToken();
    }
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_userKey, jsonEncode(user.toJson()));
  }

  Future<void> logout({bool keepLocalManualAlarms = false}) async {
    if (_api.v2PatientToken != null && _api.v2PatientToken!.isNotEmpty) {
      try {
        await _api.dio.post(
          '/v1/auth/patient/logout',
          options: Options(
            sendTimeout: const Duration(seconds: 3),
            receiveTimeout: const Duration(seconds: 3),
          ),
        );
      } catch (_) {
        // Best-effort revocation; proceed with local sign-out cleanly even offline.
      }
    }
    _api.setToken(null);
    _api.setV2PatientToken(null);
    await TokenStorage.deleteToken();
    await TokenStorage.deleteV2PatientToken();
    if (keepLocalManualAlarms) {
      await OfflineRxStore.clearServerSyncedDataKeepingManualAlarms();
      await LocalAlarmService.rescheduleFromStore();
    } else {
      await LocalAlarmService.cancelAllMedicationAlarms();
      await OfflineRxStore.clearAllLocalData();
    }
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_userKey);
    invalidateAllRoleProviders(_ref);
    state = const AuthState(initializing: false, loading: false);
  }
}

final authProvider = StateNotifierProvider<AuthNotifier, AuthState>((ref) {
  return AuthNotifier(ref, ref.watch(apiClientProvider));
});
