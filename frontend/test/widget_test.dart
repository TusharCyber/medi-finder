import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:medifind_remind/main.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('LoginScreen renders empty fields and hides demo logins by default',
      (tester) async {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
    await tester.pumpWidget(const ProviderScope(child: MediFindRemindApp()));
    await tester.pumpAndSettle();

    expect(find.text('MediFind & Remind'), findsOneWidget);
    expect(find.text('Sign In'), findsOneWidget);
    expect(find.text('Create Account'), findsOneWidget);
    expect(find.textContaining('OTP'), findsNothing);

    final fields =
        tester.widgetList<TextFormField>(find.byType(TextFormField)).toList();
    expect(fields.length, 2);
    for (final field in fields) {
      expect(field.controller?.text ?? '', isEmpty);
    }

    expect(find.text('Quick Demo Login (Password123!)'), findsNothing);
    expect(find.text('Patient'), findsNothing);
    expect(find.text('Admin'), findsNothing);
  });
}
