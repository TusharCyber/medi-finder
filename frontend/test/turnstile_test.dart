import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:medifind_remind/core/network/api_client.dart';
import 'package:medifind_remind/core/widgets/turnstile_widget.dart';

void main() {
  testWidgets(
      'TurnstileWidget degrades gracefully when TURNSTILE_SITE_KEY is unset',
      (tester) async {
    final ctrl = TurnstileController();
    addTearDown(ctrl.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: TurnstileWidget(
            action: 'login',
            controller: ctrl,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      find.textContaining('TURNSTILE_SITE_KEY not configured'),
      findsOneWidget,
    );
    expect(ctrl.token, isNull);
  });

  test('ApiClient.captchaOptions attaches X-Captcha-Token and maps error codes',
      () {
    expect(ApiClient.captchaOptions(null), isNull);
    expect(ApiClient.captchaOptions('   '), isNull);

    final opts = ApiClient.captchaOptions('test-turnstile-token');
    expect(opts?.headers?['X-Captcha-Token'], 'test-turnstile-token');

    final client = ApiClient();
    final err = DioException(
      requestOptions: RequestOptions(path: '/auth/login'),
      response: Response(
        requestOptions: RequestOptions(path: '/auth/login'),
        statusCode: 503,
        data: {
          'error': {
            'code': 'CAPTCHA_TIMEOUT',
            'message': 'Upstream timeout',
          },
        },
      ),
      type: DioExceptionType.badResponse,
    );

    final normalized = client.normalizeError(err);
    expect(normalized.code, 'CAPTCHA_TIMEOUT');
    expect(normalized.message, contains('timed out'));
  });
}
