import 'package:flutter/material.dart';
import '../config/app_config.dart';
import '../theme/app_theme.dart';
import 'turnstile_frame_mobile.dart'
    if (dart.library.js_interop) 'turnstile_frame_web.dart';
import 'turnstile_types.dart';

export 'turnstile_types.dart';

class TurnstileWidget extends StatefulWidget {
  final String action;
  final TurnstileController controller;
  final ValueChanged<String?>? onTokenChanged;

  const TurnstileWidget({
    super.key,
    required this.action,
    required this.controller,
    this.onTokenChanged,
  });

  @override
  State<TurnstileWidget> createState() => _TurnstileWidgetState();
}

class _TurnstileWidgetState extends State<TurnstileWidget> {
  @override
  void initState() {
    super.initState();
    widget.controller.addListener(_onControllerChanged);
  }

  @override
  void didUpdateWidget(covariant TurnstileWidget oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.controller != widget.controller) {
      oldWidget.controller.removeListener(_onControllerChanged);
      widget.controller.addListener(_onControllerChanged);
    }
  }

  @override
  void dispose() {
    widget.controller.removeListener(_onControllerChanged);
    super.dispose();
  }

  void _onControllerChanged() {
    if (mounted) {
      setState(() {});
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);

    if (!AppConfig.isTurnstileEnabled) {
      return Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: palette.inputFill,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: palette.cardBorder),
        ),
        child: Row(
          children: [
            Icon(
              Icons.verified_user_outlined,
              size: 18,
              color: palette.textSecondary,
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                'Human verification unavailable in local dev build (TURNSTILE_SITE_KEY not configured).',
                style: TextStyle(
                  fontSize: 11.5,
                  color: palette.textSecondary,
                ),
              ),
            ),
          ],
        ),
      );
    }

    final errorMessage = widget.controller.errorMessage;
    final hasToken = widget.controller.token != null;

    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: palette.inputFill,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(
          color: errorMessage != null
              ? Theme.of(context).colorScheme.error
              : (hasToken ? palette.primary.withAlpha(110) : palette.cardBorder),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(
                hasToken ? Icons.verified_user_rounded : Icons.security_rounded,
                size: 16,
                color: hasToken ? palette.primary : palette.textSecondary,
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  hasToken ? 'Human check verified' : 'Human verification',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: hasToken ? palette.primary : palette.textSecondary,
                  ),
                ),
              ),
              TextButton.icon(
                onPressed: () {
                  widget.controller.reset();
                  widget.onTokenChanged?.call(null);
                },
                icon: const Icon(Icons.refresh_rounded, size: 15),
                label: const Text('Reset'),
                style: TextButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                ),
              ),
            ],
          ),
          PlatformTurnstileFrame(
            action: widget.action,
            isDark: palette.isDark,
            resetSequence: widget.controller.resetSequence,
            onToken: (token) {
              widget.controller.updateToken(token);
              widget.onTokenChanged?.call(widget.controller.token);
            },
            onError: (msg) {
              widget.controller.setError(msg);
              widget.onTokenChanged?.call(null);
            },
          ),
          if (errorMessage != null) ...[
            const SizedBox(height: 6),
            Text(
              errorMessage,
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
                color: Theme.of(context).colorScheme.error,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// Modal Turnstile verification prompt for action-triggered flows such as OCR.
Future<String?> showTurnstileVerificationDialog(
  BuildContext context, {
  required String action,
  String title = 'Verify Before Scanning',
}) {
  return showDialog<String?>(
    context: context,
    barrierDismissible: false,
    builder: (ctx) => _TurnstileDialog(action: action, title: title),
  );
}

class _TurnstileDialog extends StatefulWidget {
  final String action;
  final String title;

  const _TurnstileDialog({required this.action, required this.title});

  @override
  State<_TurnstileDialog> createState() => _TurnstileDialogState();
}

class _TurnstileDialogState extends State<_TurnstileDialog> {
  final _ctrl = TurnstileController();
  String? _token;

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.title),
      content: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 360),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text(
              'Complete the Cloudflare Turnstile check before sending this scan to the server.',
              style: TextStyle(fontSize: 13),
            ),
            const SizedBox(height: 12),
            TurnstileWidget(
              action: widget.action,
              controller: _ctrl,
              onTokenChanged: (t) => setState(() => _token = t),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(null),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: _token == null ? null : () => Navigator.of(context).pop(_token),
          child: const Text('Continue'),
        ),
      ],
    );
  }
}
