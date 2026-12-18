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
          if (_token != null && _token!.isNotEmpty) {
            options.headers['Authorization'] = 'Bearer $_token';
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

  ApiException normalizeError(Object error) {
    if (error is ApiException) return error;
    if (error is DioException) {
      final status = error.response?.statusCode;
      final data = error.response?.data;
      if (data is Map && data['error'] is Map) {
        final errMap = data['error'] as Map;
        return ApiException(
          statusCode: status,
          code: (errMap['code'] ?? 'API_ERROR').toString(),
          message: (errMap['message'] ?? 'Request failed').toString(),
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
}

final apiClientProvider = Provider<ApiClient>((ref) {
  return ApiClient();
});
