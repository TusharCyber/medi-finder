import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../config/app_config.dart';

class ApiException implements Exception {
  final int? statusCode;
  final String code;
  final String message;

  ApiException({
    this.statusCode,
    required this.code,
    required this.message,
  });

  @override
  String toString() => message;
}

class ApiClient {
  late final Dio dio;
  String? _token;
  String? _v2PatientToken;

  ApiClient() {
    dio = Dio(
      BaseOptions(
        baseUrl: AppConfig.apiBaseUrl,
        connectTimeout: const Duration(seconds: 12),
        receiveTimeout: const Duration(seconds: 15),
        headers: {'Content-Type': 'application/json'},
      ),
    );

    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) {
          if (!options.headers.containsKey('Authorization')) {
            final isV2PatientCall = options.path.startsWith('/v1/patient') ||
                options.path.startsWith('/v1/storage');
            final activeToken =
                isV2PatientCall && (_v2PatientToken?.isNotEmpty ?? false)
                    ? _v2PatientToken
                    : _token;
            if (activeToken != null && activeToken.isNotEmpty) {
              options.headers['Authorization'] = 'Bearer $activeToken';
            }
          }
          handler.next(options);
        },
        onError: (err, handler) {
          handler.next(err);
        },
      ),
    );
  }

  void setToken(String? token) {
    _token = token;
  }

  String? get token => _token;

  void setV2PatientToken(String? token) {
    _v2PatientToken = token;
  }

  String? get v2PatientToken => _v2PatientToken;

  static Options? captchaOptions(String? captchaToken) {
    final trimmed = captchaToken?.trim() ?? '';
    if (trimmed.isEmpty) return null;
    return Options(headers: {'X-Captcha-Token': trimmed});
  }

  ApiException normalizeError(Object error) {
    if (error is ApiException) return error;
    if (error is DioException) {
      final status = error.response?.statusCode;
      final data = error.response?.data;
      if (data is Map && data['error'] is Map) {
        final errMap = data['error'] as Map;
        final code = (errMap['code'] ?? 'API_ERROR').toString();
        final rawMsg = (errMap['message'] ?? 'Request failed').toString();
        final message = _friendlyCaptchaMessage(code) ?? rawMsg;
        return ApiException(
          statusCode: status,
          code: code,
          message: message,
        );
      }
      if (error.type == DioExceptionType.connectionTimeout ||
          error.type == DioExceptionType.connectionError ||
          error.type == DioExceptionType.receiveTimeout) {
        return ApiException(
          statusCode: status,
          code: 'NETWORK_ERROR',
          message:
              'Cannot reach server at ${AppConfig.apiBaseUrl}. Ensure backend is running.',
        );
      }
      return ApiException(
        statusCode: status,
        code: 'HTTP_${status ?? 0}',
        message: error.message ?? 'Unexpected network error',
      );
    }
    return ApiException(code: 'UNKNOWN', message: error.toString());
  }

  static String? _friendlyCaptchaMessage(String code) {
    switch (code) {
      case 'CAPTCHA_REQUIRED':
        return 'Please complete the human verification challenge and try again.';
      case 'CAPTCHA_FAILED':
      case 'CAPTCHA_ACTION_MISMATCH':
      case 'CAPTCHA_HOSTNAME_INVALID':
        return 'Security verification failed or expired. Please complete the challenge again.';
      case 'CAPTCHA_TIMEOUT':
      case 'CAPTCHA_UNAVAILABLE':
      case 'CAPTCHA_NOT_CONFIGURED':
        return 'Security verification timed out or is temporarily unavailable. Please retry.';
      default:
        return null;
    }
  }
}

final apiClientProvider = Provider<ApiClient>((ref) {
  return ApiClient();
});
