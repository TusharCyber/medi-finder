import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:medifind_remind/main.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('LoginScreen renders empty fields and all 6 demo accounts',
      (tester) async {
    SharedPreferences.setMockInitialValues({});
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

    expect(find.text('Patient'), findsOneWidget);
    expect(find.text('Caregiver'), findsOneWidget);
    expect(find.text('Pharmacist 1'), findsOneWidget);
    expect(find.text('Pharmacist 2'), findsOneWidget);
    expect(find.text('Pharmacist 3'), findsOneWidget);
    expect(find.text('Admin'), findsOneWidget);
  });
}
