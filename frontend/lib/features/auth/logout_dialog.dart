import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/services/localized_strings.dart';
import '../../core/services/offline_rx_store.dart';
import '../../core/theme/app_theme.dart';
import 'auth_provider.dart';

/// Prompts the patient before signing out so locally created manual pill
/// reminders are never silently wiped unless explicitly requested.
Future<void> confirmAndLogoutPatient(
  BuildContext context,
  WidgetRef ref,
) async {
  final lang = ref.read(appLangProvider);
  final manualCount = await OfflineRxStore.countManualAlarms();
  if (!context.mounted) return;

  final palette = ClinicalPalette.of(context);
  final message = LocalizedStrings.t(lang, 'logoutManualCountMsg')
      .replaceAll('{count}', '$manualCount');

  final choice = await showDialog<String>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(LocalizedStrings.t(lang, 'logoutConfirmTitle')),
      content: Text(message),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(ctx, 'cancel'),
          child: Text(LocalizedStrings.t(lang, 'staySignedIn')),
        ),
        if (manualCount > 0)
          TextButton(
            style: TextButton.styleFrom(foregroundColor: palette.coral),
            onPressed: () => Navigator.pop(ctx, 'clear_all'),
            child: Text(LocalizedStrings.t(lang, 'logoutClearAllBtn')),
          ),
        FilledButton(
          onPressed: () => Navigator.pop(ctx, 'keep_local'),
          child: Text(LocalizedStrings.t(lang, 'logoutKeepLocalBtn')),
        ),
      ],
    ),
  );

  if (choice == 'keep_local') {
    await ref.read(authProvider.notifier).logout(keepLocalManualAlarms: true);
  } else if (choice == 'clear_all') {
    await ref.read(authProvider.notifier).logout(keepLocalManualAlarms: false);
  }
}
