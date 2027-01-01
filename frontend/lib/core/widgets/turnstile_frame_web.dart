import 'dart:convert';
import 'dart:js_interop';
import 'dart:ui_web' as ui_web;
import 'package:flutter/material.dart';
import 'package:web/web.dart' as web;
import '../config/app_config.dart';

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
  static int _viewCounter = 0;

  late final String _viewType;
  web.HTMLIFrameElement? _iframe;
  JSFunction? _messageListener;

  @override
  void initState() {
    super.initState();
    _viewCounter += 1;
    _viewType = 'medifind-turnstile-frame-$_viewCounter';

    final helperUri = Uri.base.resolve('captcha.html').replace(
      queryParameters: {
        'siteKey': AppConfig.turnstileSiteKey.trim(),
        'action': widget.action,
        'theme': widget.isDark ? 'dark' : 'light',
      },
    );

    final iframe = web.HTMLIFrameElement()
      ..src = helperUri.toString()
      ..style.border = 'none'
      ..style.width = '100%'
      ..style.height = '84px'
      ..style.backgroundColor = 'transparent';
    _iframe = iframe;

    ui_web.platformViewRegistry.registerViewFactory(
      _viewType,
      (int _) => iframe,
    );

    _messageListener = ((web.Event rawEvent) {
      if (!mounted) return;
      final event = rawEvent as web.MessageEvent;
      if (event.origin != web.window.location.origin) return;
      final data = event.data.dartify();
      if (data is! Map) return;
      if (data['source'] != 'medifind-turnstile') return;
      if (data['action'] != widget.action) return;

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
    }).toJS;

    web.window.addEventListener('message', _messageListener);
  }

  @override
  void didUpdateWidget(covariant PlatformTurnstileFrame oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.resetSequence != widget.resetSequence) {
      final payload = jsonEncode({'type': 'reset'}).toJS;
      try {
        _iframe?.contentWindow?.postMessage(
          {'type': 'reset'}.jsify(),
          web.window.location.origin.toJS,
        );
      } catch (_) {
        // Fallback: reload iframe cleanly
        final currentSrc = _iframe?.src ?? '';
        if (currentSrc.isNotEmpty) {
          _iframe?.src = currentSrc;
        }
      }
      // Keep analyzer happy on payload reference if unused
      payload.toString();
    }
  }

  @override
  void dispose() {
    if (_messageListener != null) {
      web.window.removeEventListener('message', _messageListener);
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 84,
      width: double.infinity,
      child: HtmlElementView(viewType: _viewType),
    );
  }
}
