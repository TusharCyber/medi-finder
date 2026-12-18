import 'package:flutter/material.dart';
import '../theme/app_theme.dart';
import 'botanical_motion.dart';

class LoadingView extends StatelessWidget {
  final String? message;
  const LoadingView({super.key, this.message});

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          CircularProgressIndicator(color: palette.primary),
          if (message != null) ...[
            const SizedBox(height: 12),
            Text(
              message!,
              style: TextStyle(color: palette.textSecondary),
            ),
          ],
        ],
      ),
    );
  }
}

class ErrorView extends StatelessWidget {
  final String message;
  final VoidCallback? onRetry;
  const ErrorView({super.key, required this.message, this.onRetry});

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: ClinicalBentoCard(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.error_outline, size: 48, color: palette.coral),
              const SizedBox(height: 12),
              Text(
                message,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodyLarge,
              ),
              if (onRetry != null) ...[
                const SizedBox(height: 16),
                GradientActionButton(
                  onPressed: onRetry,
                  icon: const Icon(Icons.refresh),
                  label: const Text('Retry'),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class EmptyView extends StatelessWidget {
  final IconData icon;
  final String title;
  final String? subtitle;
  final Widget? action;

  const EmptyView({
    super.key,
    required this.icon,
    required this.title,
    this.subtitle,
    this.action,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 440),
          child: ClinicalBentoCard(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 64,
                  height: 64,
                  decoration: BoxDecoration(
                    color: palette.mintSurface,
                    shape: BoxShape.circle,
                  ),
                  child: Icon(icon, size: 32, color: palette.primary),
                ),
                const SizedBox(height: 14),
                Text(
                  title,
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.bold,
                      ),
                ),
                if (subtitle != null) ...[
                  const SizedBox(height: 6),
                  Text(
                    subtitle!,
                    textAlign: TextAlign.center,
                    style: Theme.of(context)
                        .textTheme
                        .bodyMedium
                        ?.copyWith(color: palette.textSecondary),
                  ),
                ],
                if (action != null) ...[
                  const SizedBox(height: 16),
                  action!,
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class StatusBadge extends StatelessWidget {
  final String status;
  final bool showPulse;
  const StatusBadge({super.key, required this.status, this.showPulse = false});

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final upper = status.toUpperCase();
    Color bg;
    Color fg;
    switch (upper) {
      case 'APPROVED':
      case 'CONFIRMED':
      case 'COMPLETED':
      case 'FULFILLED':
      case 'TAKEN':
        bg = palette.mintSurface;
        fg = palette.primary;
        break;
      case 'PENDING':
        bg = palette.coral.withAlpha(palette.isDark ? 42 : 30);
        fg = palette.coral;
        break;
      case 'REJECTED':
      case 'CANCELLED':
      case 'EXPIRED':
      case 'SKIPPED':
        bg = (palette.isDark ? Colors.red.shade900 : Colors.red.shade100)
            .withAlpha(palette.isDark ? 120 : 255);
        fg = palette.isDark ? Colors.red.shade200 : Colors.red.shade900;
        break;
      default:
        bg = palette.inputFill;
        fg = palette.textSecondary;
    }

    final shouldPulse =
        showPulse && (upper == 'APPROVED' || upper == 'PENDING');

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(14),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (shouldPulse) ...[
            LivePulseDot(color: fg, size: 6),
            const SizedBox(width: 6),
          ],
          Text(
            upper,
            style: TextStyle(
              color: fg,
              fontWeight: FontWeight.w700,
              fontSize: 11,
            ),
          ),
        ],
      ),
    );
  }
}
