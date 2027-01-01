import 'dart:convert';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:uuid/uuid.dart';
import '../network/api_client.dart';
import 'local_alarm_service.dart';

class OfflineAlarmItem {
  final String id;
  final String? scheduleId;
  final String? prescriptionItemId;
  final String rxNumber;
  final String medicineName;
  final String? strength;
  final String? dosageInstructions;
  final String mealRelation;
  final List<String> alarmTimes;
  final bool confirmedByPatient;
  final String? lastAction;
  final DateTime? snoozedUntil;

  bool get isManual =>
      (scheduleId == null || scheduleId!.isEmpty) &&
      (prescriptionItemId == null || prescriptionItemId!.isEmpty);

  const OfflineAlarmItem({
    required this.id,
    this.scheduleId,
    this.prescriptionItemId,
    required this.rxNumber,
    required this.medicineName,
    this.strength,
    this.dosageInstructions,
    required this.mealRelation,
    required this.alarmTimes,
    required this.confirmedByPatient,
    this.lastAction,
    this.snoozedUntil,
  });

  OfflineAlarmItem copyWith({
    String? lastAction,
    DateTime? snoozedUntil,
    bool clearSnooze = false,
  }) {
    return OfflineAlarmItem(
      id: id,
      scheduleId: scheduleId,
      prescriptionItemId: prescriptionItemId,
      rxNumber: rxNumber,
      medicineName: medicineName,
      strength: strength,
      dosageInstructions: dosageInstructions,
      mealRelation: mealRelation,
      alarmTimes: alarmTimes,
      confirmedByPatient: confirmedByPatient,
      lastAction: lastAction ?? this.lastAction,
      snoozedUntil: clearSnooze ? null : (snoozedUntil ?? this.snoozedUntil),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'schedule_id': scheduleId,
        'prescription_item_id': prescriptionItemId,
        'rx_number': rxNumber,
        'medicine_name': medicineName,
        'strength': strength,
        'dosage_instructions': dosageInstructions,
        'meal_relation': mealRelation,
        'alarm_times': alarmTimes,
        'confirmed_by_patient': confirmedByPatient,
        'last_action': lastAction,
        'snoozed_until': snoozedUntil?.toIso8601String(),
      };

  factory OfflineAlarmItem.fromJson(Map<String, dynamic> json) {
    final timesRaw = json['alarm_times'];
    final alarmTimes = timesRaw is List
        ? timesRaw.map((e) => e.toString()).toList()
        : const ['08:00'];
    final snoozeStr = json['snoozed_until']?.toString();
    return OfflineAlarmItem(
      id: json['id'].toString(),
      scheduleId: json['schedule_id']?.toString(),
      prescriptionItemId: json['prescription_item_id']?.toString(),
      rxNumber: (json['rx_number'] ?? '').toString(),
      medicineName: (json['medicine_name'] ?? 'Medicine').toString(),
      strength: json['strength']?.toString(),
      dosageInstructions: json['dosage_instructions']?.toString(),
      mealRelation: (json['meal_relation'] ?? 'ANYTIME').toString(),
      alarmTimes: alarmTimes,
      confirmedByPatient: json['confirmed_by_patient'] == true,
      lastAction: json['last_action']?.toString(),
      snoozedUntil: snoozeStr != null ? DateTime.tryParse(snoozeStr) : null,
    );
  }
}

class OfflineAdherenceEvent {
  final String clientEventUuid;
  final String? scheduleId;
  final String? prescriptionItemId;
  final String action; // TAKEN | SNOOZED | SKIPPED
  final String scheduledAt;
  final String actedAt;
  final String? skipReason;

  const OfflineAdherenceEvent({
    required this.clientEventUuid,
    this.scheduleId,
    this.prescriptionItemId,
    required this.action,
    required this.scheduledAt,
    required this.actedAt,
    this.skipReason,
  });

  Map<String, dynamic> toApiJson() => {
        'client_event_uuid': clientEventUuid,
        if (scheduleId != null && scheduleId!.isNotEmpty)
          'schedule_id': scheduleId,
        if (prescriptionItemId != null && prescriptionItemId!.isNotEmpty)
          'prescription_item_id': prescriptionItemId,
        'action': action,
        'scheduled_at': scheduledAt,
        'acted_at': actedAt,
        if (skipReason != null && skipReason!.trim().isNotEmpty)
          'skip_reason': skipReason!.trim(),
      };

  factory OfflineAdherenceEvent.fromJson(Map<String, dynamic> json) {
    return OfflineAdherenceEvent(
      clientEventUuid: json['client_event_uuid'].toString(),
      scheduleId: json['schedule_id']?.toString(),
      prescriptionItemId: json['prescription_item_id']?.toString(),
      action: json['action'].toString(),
      scheduledAt: json['scheduled_at'].toString(),
      actedAt: json['acted_at'].toString(),
      skipReason: json['skip_reason']?.toString(),
    );
  }
}

class OfflineRxStore {
  static const _rxArchiveKey = 'medifind_v2_offline_rx_archive';
  static const _rxDetailsKey = 'medifind_v2_offline_rx_details';
  static const _alarmsKey = 'medifind_v2_offline_alarms';
  static const _pendingQueueKey = 'medifind_v2_adherence_queue';
  static const _uuid = Uuid();

  static Future<List<Map<String, dynamic>>> loadCachedRxList() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_rxArchiveKey);
    if (raw == null || raw.isEmpty) return [];
    final decoded = jsonDecode(raw);
    if (decoded is! List) return [];
    return decoded
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
  }

  static Future<void> saveCachedRxList(List<Map<String, dynamic>> list) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_rxArchiveKey, jsonEncode(list));
  }

  static Future<Map<String, Map<String, dynamic>>> loadAllRxDetails() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_rxDetailsKey);
    if (raw == null || raw.isEmpty) return {};
    final decoded = jsonDecode(raw);
    if (decoded is! Map) return {};
    final result = <String, Map<String, dynamic>>{};
    for (final entry in decoded.entries) {
      if (entry.value is Map) {
        result[entry.key.toString()] =
            Map<String, dynamic>.from(entry.value as Map);
      }
    }
    return result;
  }

  static Future<void> saveRxDetail(
    String rxId,
    Map<String, dynamic> detail,
  ) async {
    final all = await loadAllRxDetails();
    all[rxId] = detail;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_rxDetailsKey, jsonEncode(all));
  }

  static Future<List<OfflineAlarmItem>> loadAlarms() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_alarmsKey);
    if (raw == null || raw.isEmpty) return [];
    final decoded = jsonDecode(raw);
    if (decoded is! List) return [];
    return decoded
        .whereType<Map>()
        .map((e) => OfflineAlarmItem.fromJson(Map<String, dynamic>.from(e)))
        .toList();
  }

  static Future<void> saveAlarms(List<OfflineAlarmItem> alarms) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      _alarmsKey,
      jsonEncode(alarms.map((a) => a.toJson()).toList()),
    );
  }

  static Future<void> upsertFromClaimResponse(
    Map<String, dynamic> claimPayload,
  ) async {
    final rx = claimPayload['prescription'] is Map
        ? Map<String, dynamic>.from(claimPayload['prescription'] as Map)
        : <String, dynamic>{};
    final items = (claimPayload['items'] as List? ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    final schedules = (claimPayload['schedules'] as List? ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();

    final rxId = (rx['id'] ?? '').toString();
    final rxNumber = (rx['rx_number'] ?? rxId).toString();
    if (rxId.isNotEmpty) {
      final existingList = await loadCachedRxList();
      final merged = [
        rx,
        ...existingList.where((r) => r['id']?.toString() != rxId),
      ];
      await saveCachedRxList(merged);
      await saveRxDetail(rxId, {
        'prescription': rx,
        'items': items,
        'schedules': schedules,
      });
    }

    final currentAlarms = await loadAlarms();
    final byId = <String, OfflineAlarmItem>{
      for (final a in currentAlarms) a.id: a,
    };

    for (final s in schedules) {
      final schedId = s['id']?.toString() ?? '';
      final itemId = s['prescription_item_id']?.toString();
      final id = schedId.isNotEmpty ? schedId : (itemId ?? _uuid.v4());
      final rawTimes = s['alarm_times_json'];
      final times = rawTimes is List && rawTimes.isNotEmpty
          ? rawTimes.map((e) => e.toString()).toList()
          : const ['08:00'];
      final prev = byId[id];
      byId[id] = OfflineAlarmItem(
        id: id,
        scheduleId: schedId.isNotEmpty ? schedId : prev?.scheduleId,
        prescriptionItemId: itemId ?? prev?.prescriptionItemId,
        rxNumber: rxNumber,
        medicineName:
            (s['medicine_name'] ?? prev?.medicineName ?? 'Medicine').toString(),
        strength: s['strength']?.toString() ?? prev?.strength,
        dosageInstructions:
            s['dosage_instructions']?.toString() ?? prev?.dosageInstructions,
        mealRelation: (s['meal_relation'] ?? 'ANYTIME').toString(),
        alarmTimes: times,
        confirmedByPatient: s['confirmed_by_patient'] == true,
        lastAction: prev?.lastAction,
        snoozedUntil: prev?.snoozedUntil,
      );
    }

    await saveAlarms(byId.values.toList());
  }

  static Future<List<OfflineAdherenceEvent>> loadPendingEvents() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_pendingQueueKey);
    if (raw == null || raw.isEmpty) return [];
    final decoded = jsonDecode(raw);
    if (decoded is! List) return [];
    return decoded
        .whereType<Map>()
        .map(
            (e) => OfflineAdherenceEvent.fromJson(Map<String, dynamic>.from(e)))
        .toList();
  }

  static Future<void> savePendingEvents(
    List<OfflineAdherenceEvent> events,
  ) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      _pendingQueueKey,
      jsonEncode(events.map((e) => e.toApiJson()).toList()),
    );
  }

  static Future<OfflineAdherenceEvent> queueAction({
    required OfflineAlarmItem alarm,
    required String action, // TAKEN | SNOOZED | SKIPPED
    String? skipReason,
  }) async {
    final now = DateTime.now().toUtc();
    final event = OfflineAdherenceEvent(
      clientEventUuid: _uuid.v4(),
      scheduleId: alarm.scheduleId,
      prescriptionItemId: alarm.prescriptionItemId,
      action: action,
      scheduledAt: now.toIso8601String(),
      actedAt: now.toIso8601String(),
      skipReason: skipReason,
    );

    final pending = await loadPendingEvents();
    if (!alarm.isManual) {
      pending.add(event);
      await savePendingEvents(pending);
    }

    final alarms = await loadAlarms();
    final updated = alarms.map((a) {
      if (a.id != alarm.id) return a;
      if (action == 'SNOOZED') {
        return a.copyWith(
          lastAction: 'SNOOZED',
          snoozedUntil: DateTime.now().add(const Duration(minutes: 15)),
        );
      }
      return a.copyWith(lastAction: action, clearSnooze: true);
    }).toList();
    await saveAlarms(updated);

    return event;
  }

  static Future<OfflineAlarmItem> upsertManualAlarm({
    String? id,
    required String medicineName,
    String? strength,
    String? dosageInstructions,
    required String mealRelation,
    required List<String> alarmTimes,
  }) async {
    final alarms = await loadAlarms();
    final targetId = (id != null && id.isNotEmpty) ? id : 'manual_${_uuid.v4()}';
    final existingIdx = alarms.indexWhere((a) => a.id == targetId);
    final prev = existingIdx >= 0 ? alarms[existingIdx] : null;

    final item = OfflineAlarmItem(
      id: targetId,
      scheduleId: null,
      prescriptionItemId: null,
      rxNumber: 'MANUAL',
      medicineName: medicineName.trim().toUpperCase(),
      strength: strength?.trim().isNotEmpty == true ? strength!.trim() : null,
      dosageInstructions: dosageInstructions?.trim().isNotEmpty == true
          ? dosageInstructions!.trim()
          : null,
      mealRelation: mealRelation,
      alarmTimes: alarmTimes.isNotEmpty ? alarmTimes : const ['08:00'],
      confirmedByPatient: true,
      lastAction: prev?.lastAction,
      snoozedUntil: prev?.snoozedUntil,
    );

    if (existingIdx >= 0) {
      alarms[existingIdx] = item;
    } else {
      alarms.insert(0, item);
    }
    await saveAlarms(alarms);
    return item;
  }

  static Future<void> deleteAlarm(String id) async {
    final alarms = await loadAlarms();
    final filtered = alarms.where((a) => a.id != id).toList();
    await saveAlarms(filtered);
  }

  static Future<({int syncedCount, int deduplicatedCount, int remainingCount})>
      syncPendingEvents(ApiClient api) async {
    final pending = await loadPendingEvents();
    if (pending.isEmpty) {
      return (syncedCount: 0, deduplicatedCount: 0, remainingCount: 0);
    }

    final payloadEvents = pending
        .where((e) =>
            (e.scheduleId?.isNotEmpty ?? false) ||
            (e.prescriptionItemId?.isNotEmpty ?? false))
        .toList();
    if (payloadEvents.isEmpty) {
      return (
        syncedCount: 0,
        deduplicatedCount: 0,
        remainingCount: pending.length,
      );
    }

    final res = await api.dio.post(
      '/v1/patient/adherence/sync',
      data: {
        'events': payloadEvents.map((e) => e.toApiJson()).toList(),
      },
    );

    final syncedUuids = payloadEvents.map((e) => e.clientEventUuid).toSet();
    final remaining = pending
        .where((e) => !syncedUuids.contains(e.clientEventUuid))
        .toList();
    await savePendingEvents(remaining);

    return (
      syncedCount: (res.data['synced_count'] as num?)?.toInt() ?? 0,
      deduplicatedCount:
          (res.data['deduplicated_count'] as num?)?.toInt() ?? 0,
      remainingCount: remaining.length,
    );
  }

  static Future<int> countManualAlarms() async {
    final alarms = await loadAlarms();
    return alarms.where((a) => a.isManual).length;
  }

  static Future<void> clearServerSyncedDataKeepingManualAlarms() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_rxArchiveKey);
    await prefs.remove(_rxDetailsKey);
    await prefs.remove(_pendingQueueKey);
    final alarms = await loadAlarms();
    final manualOnly = alarms.where((a) => a.isManual).toList();
    if (manualOnly.isEmpty) {
      await prefs.remove(_alarmsKey);
    } else {
      await saveAlarms(manualOnly);
    }
  }

  static Future<void> clearAllLocalData() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_rxArchiveKey);
    await prefs.remove(_rxDetailsKey);
    await prefs.remove(_alarmsKey);
    await prefs.remove(_pendingQueueKey);
  }
}

class OfflineAdherenceState {
  final List<OfflineAlarmItem> alarms;
  final List<OfflineAdherenceEvent> pendingEvents;
  final bool syncing;
  final String? lastSyncMessage;

  const OfflineAdherenceState({
    this.alarms = const [],
    this.pendingEvents = const [],
    this.syncing = false,
    this.lastSyncMessage,
  });

  OfflineAdherenceState copyWith({
    List<OfflineAlarmItem>? alarms,
    List<OfflineAdherenceEvent>? pendingEvents,
    bool? syncing,
    String? lastSyncMessage,
  }) {
    return OfflineAdherenceState(
      alarms: alarms ?? this.alarms,
      pendingEvents: pendingEvents ?? this.pendingEvents,
      syncing: syncing ?? this.syncing,
      lastSyncMessage: lastSyncMessage ?? this.lastSyncMessage,
    );
  }
}

class OfflineAdherenceNotifier extends StateNotifier<OfflineAdherenceState> {
  final ApiClient _api;

  OfflineAdherenceNotifier(this._api) : super(const OfflineAdherenceState()) {
    reload();
  }

  Future<void> reload() async {
    final alarms = await OfflineRxStore.loadAlarms();
    final pending = await OfflineRxStore.loadPendingEvents();
    if (!mounted) return;
    state = state.copyWith(alarms: alarms, pendingEvents: pending);
  }

  Future<void> ingestClaimPayload(Map<String, dynamic> payload) async {
    await OfflineRxStore.upsertFromClaimResponse(payload);
    await reload();
  }

  Future<OfflineAlarmItem> addOrUpdateManualAlarm({
    String? id,
    required String medicineName,
    String? strength,
    String? dosageInstructions,
    required String mealRelation,
    required List<String> alarmTimes,
    String lang = 'en',
  }) async {
    final item = await OfflineRxStore.upsertManualAlarm(
      id: id,
      medicineName: medicineName,
      strength: strength,
      dosageInstructions: dosageInstructions,
      mealRelation: mealRelation,
      alarmTimes: alarmTimes,
    );
    await reload();
    await LocalAlarmService.rescheduleFromStore(lang: lang);
    return item;
  }

  Future<void> deleteAlarm(String id, {String lang = 'en'}) async {
    await OfflineRxStore.deleteAlarm(id);
    await reload();
    await LocalAlarmService.rescheduleFromStore(lang: lang);
  }

  Future<void> recordAlarmAction({
    required OfflineAlarmItem alarm,
    required String action,
    String? skipReason,
  }) async {
    await OfflineRxStore.queueAction(
      alarm: alarm,
      action: action,
      skipReason: skipReason,
    );
    await reload();
    // Opportunistic silent sync when online; stays queued locally if offline.
    await syncNow(silent: true);
  }

  Future<void> syncNow({bool silent = false}) async {
    if (state.pendingEvents.isEmpty || state.syncing) return;
    state = state.copyWith(syncing: true);
    try {
      final result = await OfflineRxStore.syncPendingEvents(_api);
      await reload();
      if (!mounted) return;
      state = state.copyWith(
        syncing: false,
        lastSyncMessage:
            'Synced ${result.syncedCount} (${result.deduplicatedCount} deduplicated)',
      );
    } catch (_) {
      if (!mounted) return;
      state = state.copyWith(
        syncing: false,
        lastSyncMessage:
            silent ? null : 'Offline: events saved locally and queued.',
      );
    }
  }
}

final offlineAdherenceProvider =
    StateNotifierProvider<OfflineAdherenceNotifier, OfflineAdherenceState>(
  (ref) => OfflineAdherenceNotifier(ref.watch(apiClientProvider)),
);
