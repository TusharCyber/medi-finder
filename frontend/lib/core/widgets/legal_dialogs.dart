import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import '../../constants/legal_info.dart';
import '../theme/app_theme.dart';

bool _legalLicensesRegistered = false;

/// Registers MediFind & Remind and referenced third-party dataset notices
/// in Flutter's [LicenseRegistry] so they appear on [LicensePage].
void registerLegalLicenses() {
  if (_legalLicensesRegistered) return;
  _legalLicensesRegistered = true;

  LicenseRegistry.addLicense(() async* {
    yield const LicenseEntryWithLineBreaks(
      [LegalInfo.appName],
      '${LegalInfo.copyrightNotice}\n'
      'Support: ${LegalInfo.supportEmail}\n\n'
      'MEDICAL DISCLAIMER:\n'
      '${LegalInfo.medicalDisclaimer}\n\n'
      'Note: The built-in starter seed catalogue provides 31 sample reference entries '
      'for demonstration and local testing. External medicine datasets listed separately '
      'are supported via the backend catalogue importer and are attributed solely '
      'to their respective publishers.',
    );

    for (final item in LegalInfo.dataAttributions) {
      final buffer = StringBuffer()
        ..writeln('Publisher / Credit: ${item.publisher}');
      if (item.licenseSummary != null) {
        buffer.writeln('License / Scope: ${item.licenseSummary}');
      }
      if (item.sourceUrl != null) {
        buffer.writeln('Source URL: ${item.sourceUrl}');
      }
      buffer
        ..writeln()
        ..write(item.notice);

      yield LicenseEntryWithLineBreaks(
        [item.name],
        buffer.toString(),
      );
    }
  });
}

/// Reusable warning card displaying the medical reference disclaimer.
class MedicalDisclaimerBlock extends StatelessWidget {
  final EdgeInsetsGeometry padding;

  const MedicalDisclaimerBlock({
    super.key,
    this.padding = const EdgeInsets.all(12),
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    return Container(
      padding: padding,
      decoration: BoxDecoration(
        color: palette.coral.withAlpha(22),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: palette.coral.withAlpha(75)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
            Icons.medical_information_outlined,
            size: 18,
            color: palette.coral,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Medical Disclaimer',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w800,
                    color: palette.coral,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  LegalInfo.medicalDisclaimer,
                  style: TextStyle(
                    fontSize: 11.5,
                    height: 1.35,
                    color: palette.textPrimary,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Opens Flutter's [showAboutDialog] with MediFind & Remind version, copyright,
/// support email, medical disclaimer, dataset attributions, and the Licenses button.
void showLegalAboutDialog(BuildContext context) {
  final palette = ClinicalPalette.of(context);
  showAboutDialog(
    context: context,
    applicationName: LegalInfo.appName,
    applicationVersion: 'v${LegalInfo.appVersion}',
    applicationIcon: Container(
      width: 44,
      height: 44,
      decoration: BoxDecoration(
        gradient: LinearGradient(
          colors: [palette.primary, palette.primaryGradientEnd],
        ),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Icon(
        Icons.local_pharmacy_rounded,
        color: palette.isDark ? const Color(0xFF07211D) : Colors.white,
      ),
    ),
    applicationLegalese:
        '${LegalInfo.copyrightNotice}\n'
        'Support: ${LegalInfo.supportEmail}\n\n'
        '${LegalInfo.shortDisclaimer}',
    children: [
      const SizedBox(height: 14),
      const MedicalDisclaimerBlock(),
      const SizedBox(height: 14),
      Text(
        'Third-Party Data & Map Attributions',
        style: TextStyle(
          fontSize: 12.5,
          fontWeight: FontWeight.w800,
          color: palette.textPrimary,
        ),
      ),
      const SizedBox(height: 6),
      ...LegalInfo.dataAttributions.map(
        (d) => Padding(
          padding: const EdgeInsets.only(bottom: 6),
          child: Text(
            '• ${d.name} — ${d.publisher}${d.licenseSummary != null ? ' (${d.licenseSummary})' : ''}',
            style: TextStyle(
              fontSize: 11.5,
              color: palette.textSecondary,
            ),
          ),
        ),
      ),
    ],
  );
}

/// Compact reusable legal footer displaying version pill, copyright notice,
/// short medical disclaimer, and About & Legal trigger.
class LegalFooter extends StatelessWidget {
  final bool includeVersionPill;
  final bool includeDisclaimer;

  const LegalFooter({
    super.key,
    this.includeVersionPill = true,
    this.includeDisclaimer = true,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (includeVersionPill) ...[
          Center(
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              decoration: BoxDecoration(
                color: palette.inputFill,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: palette.cardBorder),
              ),
              child: Text(
                'v${LegalInfo.appVersion}',
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w600,
                  color: palette.textSecondary,
                ),
              ),
            ),
          ),
          const SizedBox(height: 10),
        ],
        Text(
          LegalInfo.copyrightNotice,
          textAlign: TextAlign.center,
          style: TextStyle(
            fontSize: 11,
            fontWeight: FontWeight.w600,
            color: palette.textSecondary,
          ),
        ),
        if (includeDisclaimer) ...[
          const SizedBox(height: 4),
          Text(
            LegalInfo.shortDisclaimer,
            textAlign: TextAlign.center,
            style: TextStyle(
              fontSize: 10.5,
              color: palette.textSecondary,
            ),
          ),
        ],
        Center(
          child: TextButton.icon(
            onPressed: () => showLegalAboutDialog(context),
            icon: const Icon(Icons.info_outline_rounded, size: 16),
            label: const Text('About & Legal'),
            style: TextButton.styleFrom(
              foregroundColor: palette.primary,
              textStyle: const TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ),
      ],
    );
  }
}
