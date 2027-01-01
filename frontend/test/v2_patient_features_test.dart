import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:medifind_remind/core/config/app_config.dart';
import 'package:medifind_remind/core/network/api_client.dart';
import 'package:medifind_remind/core/providers/role_sync_providers.dart';
import 'package:medifind_remind/core/services/local_alarm_service.dart';
import 'package:medifind_remind/core/services/localized_strings.dart';
import 'package:medifind_remind/core/services/offline_rx_store.dart';
import 'package:medifind_remind/core/services/rx_qr_parser.dart';
import 'package:medifind_remind/core/theme/app_theme.dart';
import 'package:medifind_remind/features/auth/login_screen.dart';
import 'package:medifind_remind/features/auth/logout_dialog.dart';
import 'package:medifind_remind/features/patient/dpdp_privacy_screen.dart';
import 'package:medifind_remind/features/patient/v2_prescriptions_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _FakeV2BackendAdapter implements HttpClientAdapter {
  final Set<String> activePurposes = {'MEDICATION_ALARMS'};
  bool doctorShareGrantedOnClaim = false;
  final List<Map<String, dynamic>> syncedEvents = [];

  @override
  void close({bool force = false}) {}

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<List<int>>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final path = options.path;

    if (path == '/v1/patient/rx') {
      return _jsonResponse(200, '{"prescriptions":[]}');
    }
    if (path == '/v1/patient/adherence/summary') {
      return _jsonResponse(
        200,
        '{"days":7,"adherence_percent":92,"total_events":12,"taken_events":11}',
      );
    }
    if (path == '/v1/patient/rx/preview-qr') {
      return _jsonResponse(
        200,
        '{"preview":{"rx_number":"RX-2026-0001","hospital_name":"KMCH Coimbatore","doctor_name":"Meenakshi Sundaram","doctor_qualification":"MD","medicine_count":1,"already_claimed_by_you":false}}',
      );
    }
    if (path == '/v1/patient/rx/claim-qr') {
      final data = options.data as Map? ?? {};
      doctorShareGrantedOnClaim = data['grant_doctor_share'] == true;
      return _jsonResponse(
        200,
        '{"claimed":true,"prescription":{"id":"rx-1","rx_number":"RX-2026-0001","doctor_name":"Meenakshi Sundaram"},"items":[{"id":"item-1","generic_name_upper":"PARACETAMOL","strength":"500mg","dose_instruction":"1 tablet","meal_timing":"AFTER_FOOD","duration_days":5}],"schedules":[{"id":"11111111-1111-1111-1111-111111111111","prescription_item_id":"item-1","medicine_name":"PARACETAMOL","strength":"500mg","dosage_instructions":"1 tablet","meal_relation":"AFTER_FOOD","alarm_times_json":["08:00","20:00"],"confirmed_by_patient":true}]}',
      );
    }
    if (path == '/v1/patient/adherence/sync') {
      final data = options.data as Map? ?? {};
      final events = (data['events'] as List? ?? const []);
      for (final ev in events) {
        if (ev is Map) {
          syncedEvents.add(Map<String, dynamic>.from(ev));
        }
      }
      return _jsonResponse(
        200,
        '{"synced_count":${events.length},"deduplicated_count":0}',
      );
    }
    if (path == '/v1/patient/consent/notices') {
      final lang = options.queryParameters['lang'] ?? 'en';
      return _jsonResponse(
        200,
        '{"language":"$lang","notice_version":"v1.0.0","grievance_contact":"medifindsupport@gmail.com","withdrawal_method":"One-tap withdraw","purposes":{"MEDICATION_ALARMS":{"title":"Medication Alarms","data_collected":"Times","purpose_detail":"Alarms"},"DOCTOR_SHARE":{"title":"Doctor Share","data_collected":"Adherence","purpose_detail":"Sharing"},"CAREGIVER_ALERTS":{"title":"Caregiver Alerts","data_collected":"Alerts","purpose_detail":"Family"}}}',
      );
    }
    if (path == '/v1/patient/consents') {
      final list = activePurposes.map((e) => '"$e"').join(',');
      return _jsonResponse(
        200,
        '{"notice_version":"v1.0.0","active_purposes":[$list],"consents":[]}',
      );
    }
    if (path == '/v1/patient/caregivers') {
      return _jsonResponse(200, '{"caregivers":[]}');
    }
    if (path == '/v1/patient/grievances') {
      return _jsonResponse(200, '{"grievances":[]}');
    }
    return _jsonResponse(404, '{"error":{"code":"NOT_FOUND","message":"Not found"}}');
  }

  ResponseBody _jsonResponse(int statusCode, String body) {
    return ResponseBody.fromString(
      body,
      statusCode,
      headers: {
        Headers.contentTypeHeader: ['application/json; charset=utf-8'],
      },
    );
  }
}

void main() {
  test('LocalizedStrings returns English, Tamil, and Hindi translations', () {
    expect(LocalizedStrings.t('en', 'doctorRxTitle'), 'Doctor Prescriptions');
    expect(LocalizedStrings.t('ta', 'doctorRxTitle'), 'மருத்துவர் மருந்து சீட்டுகள்');
    expect(LocalizedStrings.t('hi', 'doctorRxTitle'), 'डॉक्टर प्रिस्क्रिप्शन');
  });

  test('OfflineRxStore caches Rx, queues UUID events, and clears on erasure',
      () async {
    SharedPreferences.setMockInitialValues({});
    await OfflineRxStore.upsertFromClaimResponse({
      'prescription': {
        'id': 'rx-local-1',
        'rx_number': 'RX-LOCAL-01',
        'doctor_name': 'Dr. Rao',
      },
      'items': [
        {
          'id': 'item-local-1',
          'generic_name_upper': 'METFORMIN',
          'strength': '500mg',
        }
      ],
      'schedules': [
        {
          'id': 'sched-local-1',
          'prescription_item_id': 'item-local-1',
          'medicine_name': 'METFORMIN',
          'strength': '500mg',
          'dosage_instructions': '1 tab',
          'meal_relation': 'AFTER_FOOD',
          'alarm_times_json': ['08:00'],
          'confirmed_by_patient': true,
        }
      ],
    });

    final alarms = await OfflineRxStore.loadAlarms();
    expect(alarms.length, 1);
    expect(alarms.first.medicineName, 'METFORMIN');

    final ev = await OfflineRxStore.queueAction(
      alarm: alarms.first,
      action: 'TAKEN',
    );
    expect(ev.clientEventUuid.length, greaterThan(10));

    final pending = await OfflineRxStore.loadPendingEvents();
    expect(pending.length, 1);
    expect(pending.first.action, 'TAKEN');

    await OfflineRxStore.clearAllLocalData();
    expect(await OfflineRxStore.loadAlarms(), isEmpty);
    expect(await OfflineRxStore.loadPendingEvents(), isEmpty);
  });

  testWidgets(
      'V2PrescriptionsScreen shows unticked consents on preview, bridges Find Nearby Stock, and logs offline dose',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(900, 1200));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    SharedPreferences.setMockInitialValues({});
    final fakeAdapter = _FakeV2BackendAdapter();
    final apiClient = ApiClient();
    apiClient.dio.httpClientAdapter = fakeAdapter;
    apiClient.setV2PatientToken('test-patient-jwt');

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          apiClientProvider.overrideWithValue(apiClient),
        ],
        child: MaterialApp(
          theme: AppTheme.buildLight(),
          home: const Scaffold(
            body: V2PrescriptionsScreen(enableDoctorRxQr: true),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Doctor Prescriptions'), findsOneWidget);

    await tester.enterText(
      find.byType(TextField).first,
      'https://medifind-remind.vercel.app/rx/claim/token1234',
    );
    await tester.tap(find.text('Preview Rx'));
    await tester.pumpAndSettle();

    expect(find.textContaining('RX-2026-0001'), findsOneWidget);
    final checkboxes =
        tester.widgetList<Checkbox>(find.byType(Checkbox)).toList();
    expect(checkboxes.length, 2);
    expect(checkboxes[0].value, isFalse);
    expect(checkboxes[1].value, isFalse);

    // Explicitly tick consent boxes and claim
    await tester.ensureVisible(find.byType(Checkbox).at(0));
    await tester.tap(find.byType(Checkbox).at(0));
    await tester.ensureVisible(find.byType(Checkbox).at(1));
    await tester.tap(find.byType(Checkbox).at(1));
    await tester.pump();
    await tester.ensureVisible(find.text('Claim & Save Offline'));
    await tester.tap(find.text('Claim & Save Offline'));
    await tester.pumpAndSettle();

    expect(fakeAdapter.doctorShareGrantedOnClaim, isTrue);
    expect(find.textContaining('PARACETAMOL'), findsWidgets);

    // Record Taken offline alarm action
    await tester.ensureVisible(find.text('Taken'));
    await tester.tap(find.text('Taken'));
    await tester.pumpAndSettle();
    expect(fakeAdapter.syncedEvents.length, 1);
    expect(fakeAdapter.syncedEvents.first['action'], 'TAKEN');
  });

  testWidgets('DpdpPrivacyScreen renders consent toggles and Delete/Erase card',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(900, 1200));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    SharedPreferences.setMockInitialValues({});
    final fakeAdapter = _FakeV2BackendAdapter();
    final apiClient = ApiClient();
    apiClient.dio.httpClientAdapter = fakeAdapter;
    apiClient.setV2PatientToken('test-patient-jwt');

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          apiClientProvider.overrideWithValue(apiClient),
        ],
        child: MaterialApp(
          theme: AppTheme.buildLight(),
          home: const Scaffold(
            body: DpdpPrivacyScreen(enableDoctorRxQr: true),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('DPDP Privacy & Caregivers'), findsOneWidget);
    expect(find.text('Medication Alarms'), findsOneWidget);
    expect(find.text('Doctor Share'), findsOneWidget);
    expect(find.text('Caregiver Alerts'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('Delete / Erase My Data').first,
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('Delete / Erase My Data'), findsWidgets);
  });

  test('patientSearchPrefillProvider updates sequence and query cleanly', () {
    final container = ProviderContainer();
    addTearDown(container.dispose);

    expect(container.read(patientSearchPrefillProvider), isNull);
    container.read(patientSearchPrefillProvider.notifier).state = (
      seq: 1,
      query: 'PARACETAMOL',
    );
    expect(container.read(patientSearchPrefillProvider)?.query, 'PARACETAMOL');
  });

  test('RxQrParser accepts valid MediFind URLs/tokens and rejects external domains', () {
    final httpsRes = RxQrParser.parse(
      'https://medifind-remind.vercel.app/rx/claim/RxClaim_Token_2026',
    );
    expect(httpsRes.isValid, isTrue);
    expect(httpsRes.token, 'RxClaim_Token_2026');

    final schemeRes = RxQrParser.parse('medifind://rx/claim/RxClaim_Token_2026');
    expect(schemeRes.isValid, isTrue);
    expect(schemeRes.token, 'RxClaim_Token_2026');

    final manualRes = RxQrParser.parse('RxClaim_Token_2026');
    expect(manualRes.isValid, isTrue);
    expect(manualRes.token, 'RxClaim_Token_2026');

    final evilDomain = RxQrParser.parse(
      'https://phishing.example.com/rx/claim/RxClaim_Token_2026',
    );
    expect(evilDomain.isValid, isFalse);
    expect(evilDomain.errorCode, 'INVALID_QR_DOMAIN');

    final badText = RxQrParser.parse('not a valid qr!!');
    expect(badText.isValid, isFalse);
    expect(badText.errorCode, 'INVALID_QR_FORMAT');
  });

  test('LocalAlarmService rolling scheduler respects iOS/Android caps and prioritizes soonest', () {
    final alarms = List.generate(
      10,
      (i) => OfflineAlarmItem(
        id: 'alarm-$i',
        rxNumber: 'RX-$i',
        medicineName: 'amoxicillin',
        strength: '500mg',
        dosageInstructions: '1 cap',
        mealRelation: 'AFTER_FOOD',
        alarmTimes: const ['08:00', '14:00', '20:00'],
        confirmedByPatient: true,
      ),
    );
    final now = DateTime(2026, 12, 30, 7, 30);

    final iosPlan = LocalAlarmService.buildRollingSchedule(
      alarms: alarms,
      now: now,
      maxCount: LocalAlarmService.maxIosPendingNotifications,
      horizonDays: 14,
    );
    expect(iosPlan.length, LocalAlarmService.maxIosPendingNotifications);
    expect(iosPlan.first.title, 'AMOXICILLIN 500mg');
    expect(iosPlan.first.body, contains('AFTER FOOD'));
    expect(
      iosPlan.first.scheduledAt.isBefore(iosPlan.last.scheduledAt) ||
          iosPlan.first.scheduledAt.isAtSameMomentAs(iosPlan.last.scheduledAt),
      isTrue,
    );

    final androidPlan = LocalAlarmService.buildRollingSchedule(
      alarms: alarms,
      now: now,
      maxCount: LocalAlarmService.maxAndroidPendingAlarms,
      horizonDays: 30,
    );
    expect(androidPlan.length, lessThanOrEqualTo(LocalAlarmService.maxAndroidPendingAlarms));
  });

  testWidgets('Cold-start logged-out deep link survives LoginScreen and previews on V2PrescriptionsScreen',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(900, 1200));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    SharedPreferences.setMockInitialValues({});
    final fakeAdapter = _FakeV2BackendAdapter();
    final apiClient = ApiClient();
    apiClient.dio.httpClientAdapter = fakeAdapter;

    final container = ProviderContainer(
      overrides: [apiClientProvider.overrideWithValue(apiClient)],
    );
    addTearDown(container.dispose);

    // Cold start queues deep link while logged out
    container.read(pendingRxDeepLinkProvider.notifier).state = 'ColdStartToken_99';

    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MaterialApp(
          theme: AppTheme.buildLight(),
          home: const LoginScreen(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.textContaining('Prescription QR ready'), findsOneWidget);
    expect(container.read(pendingRxDeepLinkProvider), 'ColdStartToken_99');

    // After sign-in, Patient opens V2PrescriptionsScreen -> automatically previews without auto-claiming
    apiClient.setV2PatientToken('test-patient-jwt');
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MaterialApp(
          theme: AppTheme.buildLight(),
          home: const Scaffold(
            body: V2PrescriptionsScreen(enableDoctorRxQr: true),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.textContaining('RX-2026-0001'), findsOneWidget);
    final checkboxes =
        tester.widgetList<Checkbox>(find.byType(Checkbox)).toList();
    expect(checkboxes[0].value, isFalse);
  });

  testWidgets(
      'Parked mode (AppConfig.enableDoctorRxQr == false) hides Doctor QR & DOCTOR_SHARE and supports offline manual Add/Edit/Delete pill reminders',
      (tester) async {
    expect(AppConfig.enableDoctorRxQr, isFalse);

    await tester.binding.setSurfaceSize(const Size(900, 1200));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    SharedPreferences.setMockInitialValues({});
    final fakeAdapter = _FakeV2BackendAdapter();
    final apiClient = ApiClient();
    apiClient.dio.httpClientAdapter = fakeAdapter;
    apiClient.setV2PatientToken('test-patient-jwt');

    // 1. DpdpPrivacyScreen omits DOCTOR_SHARE while keeping MEDICATION_ALARMS & CAREGIVER_ALERTS
    await tester.pumpWidget(
      ProviderScope(
        overrides: [apiClientProvider.overrideWithValue(apiClient)],
        child: MaterialApp(
          theme: AppTheme.buildLight(),
          home: const Scaffold(body: DpdpPrivacyScreen()),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Medication Alarms'), findsOneWidget);
    expect(find.text('Caregiver Alerts'), findsOneWidget);
    expect(find.text('Doctor Share'), findsNothing);

    // 2. V2PrescriptionsScreen hides QR claim/scanner & supports Add/Edit/Log/Delete manual alarms offline
    await tester.pumpWidget(
      ProviderScope(
        overrides: [apiClientProvider.overrideWithValue(apiClient)],
        child: MaterialApp(
          theme: AppTheme.buildLight(),
          home: const Scaffold(body: V2PrescriptionsScreen()),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Pill Alarms & Schedules'), findsOneWidget);
    expect(find.text('Claim Doctor Prescription via QR / Code'), findsNothing);
    expect(find.text('Scan QR'), findsNothing);
    expect(find.textContaining('not a medical device'), findsWidgets);

    // Add manual reminder offline
    await tester.tap(find.text('Add Reminder'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).at(0), 'Metformin');
    await tester.enterText(find.byType(TextField).at(1), '500 mg');
    await tester.tap(find.text('Save Reminder'));
    await tester.pumpAndSettle();

    expect(find.text('METFORMIN (500 mg)'), findsOneWidget);

    // Edit manual reminder
    await tester.tap(find.byTooltip('Edit Reminder'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).at(1), '850 mg');
    await tester.tap(find.text('Save Reminder'));
    await tester.pumpAndSettle();

    expect(find.text('METFORMIN (850 mg)'), findsOneWidget);

    // Record Taken locally on manual alarm
    await tester.ensureVisible(find.text('Taken'));
    await tester.tap(find.text('Taken'));
    await tester.pumpAndSettle();
    expect(find.text('TAKEN'), findsOneWidget);

    // Delete manual reminder
    await tester.ensureVisible(find.byTooltip('Delete Reminder'));
    await tester.tap(find.byTooltip('Delete Reminder'));
    await tester.pumpAndSettle();
    expect(find.text('METFORMIN (850 mg)'), findsNothing);
  });

  testWidgets(
      'confirmAndLogoutPatient keeps manual alarms when chosen or wipes all on clear_all / DPDP erasure',
      (tester) async {
    SharedPreferences.setMockInitialValues({});
    const secureStorageChannel =
        MethodChannel('plugins.it_nomads.com/flutter_secure_storage');
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(secureStorageChannel, (call) async => null);
    addTearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(secureStorageChannel, null);
    });

    final fakeAdapter = _FakeV2BackendAdapter();
    final apiClient = ApiClient();
    apiClient.dio.httpClientAdapter = fakeAdapter;
    apiClient.setToken('v1-jwt');
    apiClient.setV2PatientToken('v2-jwt');

    // Seed 1 manual alarm + 1 server-synced Rx alarm
    await OfflineRxStore.upsertManualAlarm(
      medicineName: 'Atorvastatin',
      strength: '10 mg',
      mealRelation: 'AFTER_FOOD',
      alarmTimes: const ['21:00'],
    );
    await OfflineRxStore.upsertFromClaimResponse({
      'prescription': {'id': 'rx-sync-1', 'rx_number': 'RX-999'},
      'items': [
        {
          'id': 'item-1',
          'generic_name_upper': 'PARACETAMOL',
          'strength': '500mg',
        }
      ],
      'schedules': [
        {
          'id': 'sched-sync-1',
          'prescription_item_id': 'item-1',
          'medicine_name': 'PARACETAMOL',
          'alarm_times_json': ['08:00'],
        }
      ],
    });
    expect(await OfflineRxStore.countManualAlarms(), 1);
    expect((await OfflineRxStore.loadAlarms()).length, 2);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [apiClientProvider.overrideWithValue(apiClient)],
        child: MaterialApp(
          theme: AppTheme.buildLight(),
          home: Scaffold(
            body: Consumer(
              builder: (context, ref, _) => FilledButton(
                onPressed: () => confirmAndLogoutPatient(context, ref),
                child: const Text('Trigger Logout'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // Case 1: Sign out & keep local reminders
    await tester.tap(find.text('Trigger Logout'));
    await tester.pumpAndSettle();
    expect(find.text('Sign Out of MediFind?'), findsOneWidget);
    expect(
      find.textContaining('1 local manual pill reminder(s)'),
      findsOneWidget,
    );
    await tester.tap(find.text('Sign out & keep local reminders'));
    await tester.pumpAndSettle();

    final remainingAfterKeep = await OfflineRxStore.loadAlarms();
    expect(remainingAfterKeep.length, 1);
    expect(remainingAfterKeep.first.isManual, isTrue);
    expect(remainingAfterKeep.first.medicineName, 'ATORVASTATIN');
    expect(await OfflineRxStore.loadCachedRxList(), isEmpty);

    // Case 2: Sign out & clear all local reminders wipes manual alarms too
    apiClient.setToken('v1-jwt-2');
    apiClient.setV2PatientToken('v2-jwt-2');
    await tester.tap(find.text('Trigger Logout'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Sign out & clear all local reminders'));
    await tester.pumpAndSettle();

    expect(await OfflineRxStore.countManualAlarms(), 0);
    expect(await OfflineRxStore.loadAlarms(), isEmpty);
  });
}
