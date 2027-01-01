import 'dart:convert';
import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:medifind_remind/core/network/api_client.dart';
import 'package:medifind_remind/features/admin/admin_pharmacies_screen.dart';
import 'package:medifind_remind/features/admin/admin_shell.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _MockAdapter implements HttpClientAdapter {
  final Map<String, dynamic> Function(RequestOptions options) handler;
  _MockAdapter(this.handler);

  @override
  void close({bool force = false}) {}

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final data = handler(options);
    final bytes = utf8.encode(jsonEncode(data));
    return ResponseBody.fromBytes(
      bytes,
      200,
      headers: {
        Headers.contentTypeHeader: ['application/json; charset=utf-8'],
      },
    );
  }
}

ApiClient _buildMockApiClient(
  Map<String, dynamic> Function(RequestOptions options) handler,
) {
  final client = ApiClient();
  client.dio.httpClientAdapter = _MockAdapter(handler);
  return client;
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
  });

  testWidgets(
      'AdminShell renders ONLY License Approvals and omits Catalogue & Reports',
      (tester) async {
    final mockApi = _buildMockApiClient((opts) {
      if (opts.path == '/admin/pharmacies') {
        return {'pharmacies': []};
      }
      return {};
    });

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          apiClientProvider.overrideWithValue(mockApi),
        ],
        child: const MaterialApp(
          home: AdminShell(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byType(AdminPharmaciesScreen), findsOneWidget);
    expect(find.text('Catalogue'), findsNothing);
    expect(find.text('Master Catalogue'), findsNothing);
    expect(find.text('Reports'), findsNothing);
    expect(find.text('Network Reports'), findsNothing);
    expect(find.byType(NavigationBar), findsNothing);
    expect(find.textContaining('License'), findsAtLeastNWidgets(1));
  });

  testWidgets(
      'AdminPharmaciesScreen renders check pills, Genuine/Not Genuine, and action buttons',
      (tester) async {
    tester.view.physicalSize = const Size(1280, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });

    final mockApi = _buildMockApiClient((opts) {
      if (opts.path == '/admin/pharmacies') {
        return {
          'pharmacies': [
            {
              'pharmacy_id': 901,
              'pharmacy_name': 'Kovai Care Apothecary',
              'license_number': 'TN/CBE/20/998877',
              'license_type': 'RETAIL_20_21',
              'license_expiry_date': '2029-12-31',
              'license_check_status': 'FORMAT_VALID',
              'license_check_mode': 'SANDBOX_DEMO',
              'license_check_notes': 'Format and expiry pre-checks passed.',
              'verification_status': 'PENDING',
              'has_license_document': true,
              'official_portal_url': null,
              'owner_name': 'Dr. Priya',
              'owner_email': 'priya@kovai.in',
              'address': '12 Race Course Rd, Coimbatore',
              'state': 'Tamil Nadu',
            }
          ],
        };
      }
      return {};
    });

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          apiClientProvider.overrideWithValue(mockApi),
        ],
        child: const MaterialApp(
          home: Scaffold(body: AdminPharmaciesScreen()),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Kovai Care Apothecary'), findsOneWidget);
    expect(find.text('Format OK — Not Verified (Sandbox)'), findsOneWidget);
    expect(find.text('SANDBOX_DEMO'), findsNothing);
    expect(find.text('Run Auto Check'), findsOneWidget);
    expect(find.text('View Certificate'), findsOneWidget);
    expect(find.text('Open Official Portal'), findsNothing);
    expect(find.text('Mark Genuine'), findsOneWidget);
    expect(find.text('Mark Not Genuine'), findsOneWidget);
    expect(find.text('Approve'), findsOneWidget);
    expect(find.text('Reject'), findsOneWidget);
    expect(find.text('Audit Log'), findsOneWidget);
  });
}
