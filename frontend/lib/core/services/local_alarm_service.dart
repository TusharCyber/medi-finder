import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:timezone/data/latest_all.dart' as tz_data;
import 'package:timezone/timezone.dart' as tz;
import '../network/api_client.dart';
import 'localized_strings.dart';
import 'offline_rx_store.dart';

class ScheduledDoseInstance {
  final int notificationId;
  final OfflineAlarmItem alarm;
  final DateTime scheduledAt;
  final String title;
  final String body;

  const ScheduledDoseInstance({
    required this.notificationId,
    required this.alarm,
    required this.scheduledAt,
    required this.title,
    required this.body,
  });
}

@pragma('vm:entry-point')
Future<void> notificationTapBackground(NotificationResponse response) async {
  await LocalAlarmService.handleNotificationResponse(response);
}

class LocalAlarmService {
  static const String _channelId = 'medifind_rx_pill_alarms';
  static const String _iosCategoryId = 'medifind_rx_dose_category';

  static const String actionTakenId = 'ACTION_TAKEN';
  static const String actionSnoozeId = 'ACTION_SNOOZE_15M';
  static const String actionSkipId = 'ACTION_SKIP';

  /// Safe caps well under Samsung's ~500 AlarmManager limit and iOS's 64-pending cap.
  static const int maxAndroidPendingAlarms = 450;
  static const int maxIosPendingNotifications = 60;

  static final FlutterLocalNotificationsPlugin _plugin =
      FlutterLocalNotificationsPlugin();
  static bool _initialized = false;
  static bool _tzInitialized = false;

  static bool get _isWidgetTest => WidgetsBinding.instance.runtimeType
      .toString()
      .contains('TestWidgetsFlutterBinding');

  static bool get _isMobileNative =>
      !kIsWeb &&
      !_isWidgetTest &&
      (defaultTargetPlatform == TargetPlatform.android ||
          defaultTargetPlatform == TargetPlatform.iOS);

  static Future<void> initialize({ApiClient? apiClient}) async {
    _ensureTzInitialized();
    if (!_isMobileNative || _initialized) return;

    const androidSettings = AndroidInitializationSettings('@drawable/ic_stat_medifind');
    final darwinSettings = DarwinInitializationSettings(
      requestAlertPermission: true,
      requestBadgePermission: true,
      requestSoundPermission: true,
      notificationCategories: [
        DarwinNotificationCategory(
          _iosCategoryId,
          actions: [
            DarwinNotificationAction.plain(actionTakenId, 'Taken'),
            DarwinNotificationAction.plain(actionSnoozeId, 'Snooze 15m'),
            DarwinNotificationAction.plain(
              actionSkipId,
              'Skip',
              options: {DarwinNotificationActionOption.destructive},
            ),
          ],
        ),
      ],
    );

    final initSettings = InitializationSettings(
      android: androidSettings,
      iOS: darwinSettings,
    );

    await _plugin.initialize(
      settings: initSettings,
      onDidReceiveNotificationResponse: (resp) async {
        await handleNotificationResponse(resp, apiClient: apiClient);
      },
      onDidReceiveBackgroundNotificationResponse: notificationTapBackground,
    );

    if (defaultTargetPlatform == TargetPlatform.android) {
      final androidImpl = _plugin.resolvePlatformSpecificImplementation<
          AndroidFlutterLocalNotificationsPlugin>();
      await androidImpl?.requestNotificationsPermission();
    }

    final launchDetails = await _plugin.getNotificationAppLaunchDetails();
    if (launchDetails != null &&
        launchDetails.didNotificationLaunchApp &&
        launchDetails.notificationResponse != null) {
      await handleNotificationResponse(
        launchDetails.notificationResponse!,
        apiClient: apiClient,
      );
    }

    _initialized = true;
  }

  static void _ensureTzInitialized() {
    if (_tzInitialized) return;
    tz_data.initializeTimeZones();
    _tzInitialized = true;
  }

  static tz.Location _resolveLocalLocation() {
    _ensureTzInitialized();
    final nowOffset = DateTime.now().timeZoneOffset;
    if (nowOffset.inMinutes == 330) {
      try {
        return tz.getLocation('Asia/Kolkata');
      } catch (_) {}
    }
    return tz.local;
  }

  static int get platformPendingCap =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.iOS
          ? maxIosPendingNotifications
          : maxAndroidPendingAlarms;

  /// Pure deterministic rolling scheduler prioritizing soonest doses cleanly under platform caps.
  static List<ScheduledDoseInstance> buildRollingSchedule({
    required List<OfflineAlarmItem> alarms,
    required DateTime now,
    required int maxCount,
    String lang = 'en',
    int horizonDays = 14,
  }) {
    final active = alarms.where((a) => a.confirmedByPatient).toList();
    final candidates = <ScheduledDoseInstance>[];

    for (final alarm in active) {
      final upperTitle = alarm.medicineName.toUpperCase();
      final strengthPart =
          (alarm.strength ?? '').trim().isNotEmpty ? ' ${alarm.strength}' : '';
      final title = '$upperTitle$strengthPart'.trim();
      final mealLabel = _localizedMeal(lang, alarm.mealRelation);
      final instr = (alarm.dosageInstructions ?? '').trim();
      final body = instr.isNotEmpty ? '$mealLabel • $instr' : mealLabel;

      for (final timeStr in alarm.alarmTimes) {
        final parts = timeStr.split(':');
        if (parts.length < 2) continue;
        final hour = int.tryParse(parts[0].trim());
        final minute = int.tryParse(parts[1].trim());
        if (hour == null || minute == null || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
          continue;
        }

        for (int dayOffset = 0; dayOffset < horizonDays; dayOffset++) {
          final target = DateTime(
            now.year,
            now.month,
            now.day + dayOffset,
            hour,
            minute,
          );
          if (!target.isAfter(now)) continue;

          final stableId = _computeNotificationId(alarm.id, target);
          candidates.add(
            ScheduledDoseInstance(
              notificationId: stableId,
              alarm: alarm,
              scheduledAt: target,
              title: title,
              body: body,
            ),
          );
        }
      }
    }

    candidates.sort((a, b) => a.scheduledAt.compareTo(b.scheduledAt));
    if (candidates.length <= maxCount) return candidates;
    return candidates.take(maxCount).toList();
  }

  static int _computeNotificationId(String alarmId, DateTime dt) {
    final raw = '$alarmId:${dt.year}-${dt.month}-${dt.day}T${dt.hour}:${dt.minute}';
    var hash = 0;
    for (final code in raw.codeUnits) {
      hash = ((hash * 31) + code) & 0x7fffffff;
    }
    return hash == 0 ? 1 : hash;
  }

  static String _localizedMeal(String lang, String mealRelation) {
    switch (mealRelation.toUpperCase()) {
      case 'BEFORE_FOOD':
        if (lang == 'ta') return 'உணவுக்கு முன்';
        if (lang == 'hi') return 'भोजन से पहले';
        return 'BEFORE FOOD';
      case 'AFTER_FOOD':
        if (lang == 'ta') return 'உணவுக்கு பின்';
        if (lang == 'hi') return 'भोजन के बाद';
        return 'AFTER FOOD';
      case 'BEDTIME':
        if (lang == 'ta') return 'உறங்கும் முன்';
        if (lang == 'hi') return 'सोने से पहले';
        return 'BEDTIME';
      default:
        return mealRelation.replaceAll('_', ' ');
    }
  }

  static Future<bool> canScheduleExactAlarms() async {
    if (_isWidgetTest || kIsWeb || defaultTargetPlatform != TargetPlatform.android) {
      return true;
    }
    final androidImpl = _plugin.resolvePlatformSpecificImplementation<
        AndroidFlutterLocalNotificationsPlugin>();
    if (androidImpl == null) return true;
    return (await androidImpl.canScheduleExactNotifications()) ?? false;
  }

  static Future<bool> requestExactAlarmsPermission() async {
    if (_isWidgetTest || kIsWeb || defaultTargetPlatform != TargetPlatform.android) {
      return true;
    }
    final androidImpl = _plugin.resolvePlatformSpecificImplementation<
        AndroidFlutterLocalNotificationsPlugin>();
    if (androidImpl == null) return true;
    return (await androidImpl.requestExactAlarmsPermission()) ?? false;
  }

  static Future<int> rescheduleFromStore({String lang = 'en'}) async {
    if (!_isMobileNative) return 0;
    await initialize();

    final alarms = await OfflineRxStore.loadAlarms();
    await _plugin.cancelAll();

    final plan = buildRollingSchedule(
      alarms: alarms,
      now: DateTime.now(),
      maxCount: platformPendingCap,
      lang: lang,
    );
    if (plan.isEmpty) return 0;

    final canExact = await canScheduleExactAlarms();
    final scheduleMode = canExact
        ? AndroidScheduleMode.exactAllowWhileIdle
        : AndroidScheduleMode.inexactAllowWhileIdle;
    final loc = _resolveLocalLocation();

    final androidDetails = AndroidNotificationDetails(
      _channelId,
      lang == 'ta'
          ? 'மருந்து நினைவூட்டல்கள்'
          : lang == 'hi'
              ? 'दवा अलार्म'
              : 'Medication Pill Alarms',
      channelDescription: 'Reboot-safe scheduled medication dose reminders',
      importance: Importance.max,
      priority: Priority.high,
      actions: [
        AndroidNotificationAction(
          actionTakenId,
          LocalizedStrings.t(lang, 'taken'),
          showsUserInterface: false,
          cancelNotification: true,
        ),
        AndroidNotificationAction(
          actionSnoozeId,
          LocalizedStrings.t(lang, 'snooze15m'),
          showsUserInterface: false,
          cancelNotification: true,
        ),
        AndroidNotificationAction(
          actionSkipId,
          LocalizedStrings.t(lang, 'skip'),
          showsUserInterface: false,
          cancelNotification: true,
        ),
      ],
    );

    const iosDetails = DarwinNotificationDetails(
      categoryIdentifier: _iosCategoryId,
      presentAlert: true,
      presentSound: true,
    );

    final details = NotificationDetails(
      android: androidDetails,
      iOS: iosDetails,
    );

    for (final item in plan) {
      final tzDt = tz.TZDateTime.from(item.scheduledAt, loc);
      final payload = jsonEncode({
        'alarm_id': item.alarm.id,
        'schedule_id': item.alarm.scheduleId,
        'prescription_item_id': item.alarm.prescriptionItemId,
        'rx_number': item.alarm.rxNumber,
        'medicine_name': item.alarm.medicineName,
        'strength': item.alarm.strength,
        'meal_relation': item.alarm.mealRelation,
        'lang': lang,
      });

      await _plugin.zonedSchedule(
        id: item.notificationId,
        title: item.title,
        body: item.body,
        scheduledDate: tzDt,
        notificationDetails: details,
        androidScheduleMode: scheduleMode,
        payload: payload,
      );
    }

    return plan.length;
  }

  static Future<void> scheduleSnooze15Minutes(
    Map<String, dynamic> payloadMap,
  ) async {
    if (!_isMobileNative) return;
    await initialize();
    final lang = (payloadMap['lang'] ?? 'en').toString();
    final loc = _resolveLocalLocation();
    final target = DateTime.now().add(const Duration(minutes: 15));
    final medName = (payloadMap['medicine_name'] ?? 'MEDICINE').toString().toUpperCase();
    final strength = (payloadMap['strength'] ?? '').toString().trim();
    final title = strength.isNotEmpty ? '$medName $strength' : medName;
    final meal = _localizedMeal(lang, (payloadMap['meal_relation'] ?? '').toString());
    final canExact = await canScheduleExactAlarms();

    await _plugin.zonedSchedule(
      id: DateTime.now().millisecondsSinceEpoch & 0x7fffffff,
      title: title,
      body: 'Snoozed • $meal',
      scheduledDate: tz.TZDateTime.from(target, loc),
      notificationDetails: const NotificationDetails(
        android: AndroidNotificationDetails(
          _channelId,
          'Medication Pill Alarms',
          importance: Importance.max,
          priority: Priority.high,
        ),
        iOS: DarwinNotificationDetails(
          categoryIdentifier: _iosCategoryId,
          presentAlert: true,
          presentSound: true,
        ),
      ),
      androidScheduleMode: canExact
          ? AndroidScheduleMode.exactAllowWhileIdle
          : AndroidScheduleMode.inexactAllowWhileIdle,
      payload: jsonEncode(payloadMap),
    );
  }

  static Future<void> handleNotificationResponse(
    NotificationResponse response, {
    ApiClient? apiClient,
  }) async {
    final payloadStr = response.payload;
    if (payloadStr == null || payloadStr.isEmpty) return;

    Map<String, dynamic> parsed;
    try {
      parsed = Map<String, dynamic>.from(jsonDecode(payloadStr) as Map);
    } catch (_) {
      return;
    }

    final actionId = response.actionId;
    String action;
    if (actionId == actionSnoozeId) {
      action = 'SNOOZED';
      await scheduleSnooze15Minutes(parsed);
    } else if (actionId == actionSkipId) {
      action = 'SKIPPED';
    } else {
      action = 'TAKEN';
    }

    final alarms = await OfflineRxStore.loadAlarms();
    final alarmId = (parsed['alarm_id'] ?? '').toString();
    final matched = alarms.firstWhere(
      (a) => a.id == alarmId,
      orElse: () => OfflineAlarmItem(
        id: alarmId,
        scheduleId: parsed['schedule_id']?.toString(),
        prescriptionItemId: parsed['prescription_item_id']?.toString(),
        rxNumber: (parsed['rx_number'] ?? '').toString(),
        medicineName: (parsed['medicine_name'] ?? 'MEDICINE').toString(),
        strength: parsed['strength']?.toString(),
        mealRelation: (parsed['meal_relation'] ?? 'ANYTIME').toString(),
        alarmTimes: const ['08:00'],
        confirmedByPatient: true,
      ),
    );

    await OfflineRxStore.queueAction(alarm: matched, action: action);
    if (apiClient != null) {
      try {
        await OfflineRxStore.syncPendingEvents(apiClient);
      } catch (_) {
        // Remains queued in OfflineRxStore for retry when online.
      }
    }
  }

  static Future<void> cancelAllMedicationAlarms() async {
    if (!_isMobileNative) return;
    try {
      await _plugin.cancelAll();
    } catch (_) {}
  }

  static Future<void> showExactAlarmRationaleDialog(
    BuildContext context,
    String lang,
  ) async {
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(LocalizedStrings.t(lang, 'exactAlarmTitle')),
        content: Text(LocalizedStrings.t(lang, 'exactAlarmBody')),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: Text(LocalizedStrings.t(lang, 'later')),
          ),
          FilledButton(
            onPressed: () async {
              Navigator.pop(ctx);
              await requestExactAlarmsPermission();
              await rescheduleFromStore(lang: lang);
            },
            child: Text(LocalizedStrings.t(lang, 'openAlarmSettings')),
          ),
        ],
      ),
    );
  }

  static Future<void> showBatteryOptimizationTipsSheet(
    BuildContext context,
    String lang,
  ) async {
    await showModalBottomSheet<void>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  const Icon(Icons.battery_saver_rounded),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      LocalizedStrings.t(lang, 'batteryTipsTitle'),
                      style: const TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 16,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              Text(
                LocalizedStrings.t(lang, 'batteryTipsBody'),
                style: const TextStyle(fontSize: 13, height: 1.45),
              ),
              const SizedBox(height: 16),
              Align(
                alignment: Alignment.centerRight,
                child: FilledButton(
                  onPressed: () => Navigator.pop(ctx),
                  child: const Text('OK'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
