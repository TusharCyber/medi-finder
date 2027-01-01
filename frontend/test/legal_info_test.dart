import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:medifind_remind/constants/legal_info.dart';
import 'package:medifind_remind/core/widgets/legal_dialogs.dart';
import 'package:medifind_remind/features/auth/register_screen.dart';
import 'package:medifind_remind/features/pharmacist/register_pharmacy_screen.dart';
import 'package:medifind_remind/main.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets(
      'LoginScreen shows medified-reminder copyright, disclaimer, and About & Legal -> LicensePage',
      (tester) async {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
    registerLegalLicenses();

    await tester.pumpWidget(const ProviderScope(child: MediFindRemindApp()));
    await tester.pumpAndSettle();

    expect(
      LegalInfo.copyrightNotice,
      '© 2026 medified-reminder. All rights reserved.',
    );
    expect(LegalInfo.supportEmail, 'medifindsupport@gmail.com');
    expect(LegalInfo.copyrightNotice.contains('['), isFalse);
    expect(LegalInfo.supportEmail.contains('['), isFalse);

    expect(
      find.text('© 2026 medified-reminder. All rights reserved.'),
      findsOneWidget,
    );
    expect(find.text('v1.2.0'), findsOneWidget);
    expect(find.text(LegalInfo.shortDisclaimer), findsOneWidget);
    expect(find.text('About & Legal'), findsOneWidget);

    await tester.drag(find.byType(CustomScrollView), const Offset(0, -250));
    await tester.pumpAndSettle();
    await tester.tap(find.text('About & Legal'));
    await tester.pumpAndSettle();

    expect(find.byType(AboutDialog), findsOneWidget);
    expect(find.text('v1.2.0'), findsAtLeastNWidgets(1));
    expect(find.textContaining('medifindsupport@gmail.com'), findsOneWidget);
    expect(
      find.textContaining('© 2026 medified-reminder. All rights reserved.'),
      findsAtLeastNWidgets(1),
    );
    expect(find.text(LegalInfo.medicalDisclaimer), findsOneWidget);

    final licensesBtn = find.text('VIEW LICENSES').evaluate().isNotEmpty
        ? find.text('VIEW LICENSES')
        : find.text('View licenses');
    expect(licensesBtn, findsOneWidget);

    await tester.tap(licensesBtn);
    await tester.pumpAndSettle();

    expect(find.byType(LicensePage), findsOneWidget);

    final entries = await LicenseRegistry.licenses.toList();
    final packages = entries.expand((e) => e.packages).toSet();
    expect(packages, contains(LegalInfo.appName));
    expect(packages, contains('OpenStreetMap & Nominatim'));
    expect(packages, contains('European Medicines Agency (EMA) Catalogue'));
    expect(packages, contains('NRCeS Common Drug Codes for India (CDCI)'));
    expect(packages, contains('openFDA National Drug Code (NDC) Directory'));
    expect(packages, contains('NLM RxNorm Terminology'));
    expect(packages, contains('WHO Model List of Essential Medicines (EML)'));

    final osmText = entries
        .where((e) => e.packages.contains('OpenStreetMap & Nominatim'))
        .expand((e) => e.paragraphs)
        .map((p) => p.text)
        .join('\n');
    expect(osmText, contains('© OpenStreetMap contributors'));
    expect(osmText, contains('ODbL'));
    expect(osmText, contains('CC-BY-SA'));
    expect(osmText, contains('https://www.openstreetmap.org/copyright'));

    final emaText = entries
        .where(
          (e) => e.packages.contains('European Medicines Agency (EMA) Catalogue'),
        )
        .expand((e) => e.paragraphs)
        .map((p) => p.text)
        .join('\n');
    expect(emaText, contains('https://www.ema.europa.eu/en/medicines'));
    expect(emaText, contains('December 2026'));
    expect(emaText, contains('no EMA endorsement'));
  });

  testWidgets('RegisterScreen renders copyright footer and About & Legal',
      (tester) async {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});

    await tester.pumpWidget(
      const ProviderScope(
        child: MaterialApp(home: RegisterScreen()),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text(LegalInfo.copyrightNotice), findsOneWidget);
    expect(find.text('v1.2.0'), findsOneWidget);
    expect(find.text('About & Legal'), findsOneWidget);
  });

  testWidgets(
      'RegisterPharmacyScreen shows OSM attribution on mini-map and copyright footer',
      (tester) async {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});

    await tester.pumpWidget(
      ProviderScope(
        child: MaterialApp(
          home: Scaffold(
            body: RegisterPharmacyScreen(onRegistered: () {}),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();

    final attrFinder = find.byType(RichAttributionWidget);
    expect(attrFinder, findsOneWidget);
    final attrWidget = tester.widget<RichAttributionWidget>(attrFinder);
    expect(
      attrWidget.attributions.whereType<TextSourceAttribution>().map((a) => a.text),
      contains('OpenStreetMap contributors'),
    );
    expect(find.text(LegalInfo.copyrightNotice), findsOneWidget);
    expect(find.text('About & Legal'), findsOneWidget);
  });
}
