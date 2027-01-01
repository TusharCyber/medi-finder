import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';
import '../config/app_config.dart';

bool get _isWidgetTest => WidgetsBinding.instance.runtimeType
    .toString()
    .contains('TestWidgetsFlutterBinding');

class PlatformTurnstileFrame extends StatefulWidget {
  final String action;
  final bool isDark;
  final int resetSequence;
  final ValueChanged<String?> onToken;
  final ValueChanged<String?> onError;

  const PlatformTurnstileFrame({
    super.key,
    required this.action,
    required this.isDark,
    required this.resetSequence,
    required this.onToken,
    required this.onError,
  });

  @override
  State<PlatformTurnstileFrame> createState() => _PlatformTurnstileFrameState();
}

class _PlatformTurnstileFrameState extends State<PlatformTurnstileFrame> {
  WebViewController? _controller;
  late final String _allowedHelperHost;

  @override
  void initState() {
    super.initState();
    _allowedHelperHost =
        Uri.parse(AppConfig.turnstileHelperBaseUrl).host.toLowerCase();

    final isNativeMobile = !kIsWeb &&
        !_isWidgetTest &&
        (defaultTargetPlatform == TargetPlatform.android ||
            defaultTargetPlatform == TargetPlatform.iOS);
    if (!isNativeMobile) return;

    final helperUri = Uri.parse('${AppConfig.turnstileHelperBaseUrl}/captcha.html')
        .replace(
      queryParameters: {
        'siteKey': AppConfig.turnstileSiteKey.trim(),
        'action': widget.action,
        'theme': widget.isDark ? 'dark' : 'light',
      },
    );

    final ctrl = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(Colors.transparent)
      ..setNavigationDelegate(
        NavigationDelegate(
          onNavigationRequest: (request) {
            final uri = Uri.tryParse(request.url);
            if (uri == null || uri.scheme != 'https') {
              return NavigationDecision.prevent;
            }
            final host = uri.host.toLowerCase();
            final allowed = host == _allowedHelperHost ||
                host == 'challenges.cloudflare.com' ||
                host.endsWith('.challenges.cloudflare.com');
            return allowed
                ? NavigationDecision.navigate
                : NavigationDecision.prevent;
          },
          onWebResourceError: (_) {
            if (mounted) {
              widget.onError(
                'Unable to load verification widget. Check internet connection and retry.',
              );
            }
          },
        ),
      )
      ..addJavaScriptChannel(
        'TurnstileBridge',
        onMessageReceived: (message) {
          if (!mounted) return;
          try {
            final data = jsonDecode(message.message);
            if (data is! Map) return;
            final type = data['type']?.toString() ?? '';
            switch (type) {
              case 'token':
                widget.onToken(data['token']?.toString());
                break;
              case 'expired':
                widget.onError('Verification expired. Please verify again.');
                break;
              case 'timeout':
                widget.onError('Verification timed out. Please retry.');
                break;
              case 'error':
                widget.onError('Verification failed. Please retry.');
                break;
              case 'reset':
                widget.onToken(null);
                break;
            }
          } catch (_) {
            widget.onError('Verification response error. Please retry.');
          }
        },
      )
      ..loadRequest(helperUri);

    _controller = ctrl;
  }

  @override
  void didUpdateWidget(covariant PlatformTurnstileFrame oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.resetSequence != widget.resetSequence && _controller != null) {
      _controller!.runJavaScript(
        'if (window.resetTurnstile) { window.resetTurnstile(); }',
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_controller == null) {
      return const Padding(
        padding: EdgeInsets.symmetric(vertical: 8),
        child: Text(
          'Human verification runs in Web, Android, and iOS builds.',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 12),
        ),
      );
    }
    return SizedBox(
      height: 84,
      width: double.infinity,
      child: WebViewWidget(controller: _controller!),
    );
  }
}
