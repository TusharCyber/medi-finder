import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../network/api_client.dart';

final sessionEpochProvider = StateProvider<int>((ref) => 0);

/// Bridges "Find Nearby Stock" from claimed V2 Doctor Prescriptions into PatientSearchScreen.
final patientSearchPrefillProvider =
    StateProvider<({int seq, String query})?>((ref) => null);

/// Programmatic tab switch request inside PatientShell (e.g., to Find Medicines or Doctor Rx).
final patientTabTargetProvider =
    StateProvider<({int seq, int tabIndex})?>((ref) => null);

/// Pending deep-linked prescription QR token (e.g. `medifind://rx/claim/<token>`).
final pendingRxDeepLinkProvider = StateProvider<String?>((ref) => null);

// ---------------------------------------------------------------------------
// 1. Patient Reservations Provider
// ---------------------------------------------------------------------------
class PatientReservationsNotifier
    extends StateNotifier<AsyncValue<List<Map<String, dynamic>>>> {
  final ApiClient _api;

  PatientReservationsNotifier(this._api) : super(const AsyncValue.loading()) {
    refresh();
  }

  Future<void> refresh({bool silent = false}) async {
    if (!silent) {
      state = const AsyncValue.loading();
    }
    try {
      final res = await _api.dio.get('/reservations/mine');
      final list =
          List<Map<String, dynamic>>.from(res.data['reservations'] ?? []);
      if (mounted) state = AsyncValue.data(list);
    } catch (e, st) {
      if (!silent || !state.hasValue) {
        if (mounted) state = AsyncValue.error(e, st);
      }
    }
  }
}

final patientReservationsProvider = StateNotifierProvider<
    PatientReservationsNotifier, AsyncValue<List<Map<String, dynamic>>>>(
  (ref) => PatientReservationsNotifier(ref.watch(apiClientProvider)),
);

// ---------------------------------------------------------------------------
// 2. Patient Reminders Provider (family by optional patientId for Caregiver)
// ---------------------------------------------------------------------------
class PatientRemindersData {
  final List<Map<String, dynamic>> doses;
  final List<Map<String, dynamic>> medicines;
  final Map<String, dynamic> adherence;

  const PatientRemindersData({
    required this.doses,
    required this.medicines,
    required this.adherence,
  });
}

class PatientRemindersNotifier
    extends StateNotifier<AsyncValue<PatientRemindersData>> {
  final ApiClient _api;
  final int? patientId;

  PatientRemindersNotifier(this._api, this.patientId)
      : super(const AsyncValue.loading()) {
    refresh();
  }

  Map<String, dynamic> get _query =>
      patientId != null ? {'patient_id': patientId} : {};

  Future<void> refresh({bool silent = false}) async {
    if (!silent) {
      state = const AsyncValue.loading();
    }
    try {
      final responses = await Future.wait([
        _api.dio.get('/reminders/doses', queryParameters: _query),
        _api.dio.get('/reminders/medicines', queryParameters: _query),
        _api.dio.get('/reminders/adherence', queryParameters: _query),
      ]);
      final data = PatientRemindersData(
        doses:
            List<Map<String, dynamic>>.from(responses[0].data['doses'] ?? []),
        medicines: List<Map<String, dynamic>>.from(
            responses[1].data['medicines'] ?? []),
        adherence: Map<String, dynamic>.from(responses[2].data as Map),
      );
      if (mounted) state = AsyncValue.data(data);
    } catch (e, st) {
      if (!silent || !state.hasValue) {
        if (mounted) state = AsyncValue.error(e, st);
      }
    }
  }
}

final patientRemindersProvider = StateNotifierProvider.family<
    PatientRemindersNotifier, AsyncValue<PatientRemindersData>, int?>(
  (ref, patientId) =>
      PatientRemindersNotifier(ref.watch(apiClientProvider), patientId),
);

// ---------------------------------------------------------------------------
// 3. Pharmacist Reservations Provider
// ---------------------------------------------------------------------------
class PharmacistReservationsNotifier
    extends StateNotifier<AsyncValue<List<Map<String, dynamic>>>> {
  final ApiClient _api;

  PharmacistReservationsNotifier(this._api)
      : super(const AsyncValue.loading()) {
    refresh();
  }

  Future<void> refresh({bool silent = false}) async {
    if (!silent) {
      state = const AsyncValue.loading();
    }
    try {
      final res = await _api.dio.get('/reservations/pharmacy');
      final list =
          List<Map<String, dynamic>>.from(res.data['reservations'] ?? []);
      if (mounted) state = AsyncValue.data(list);
    } catch (e, st) {
      if (!silent || !state.hasValue) {
        if (mounted) state = AsyncValue.error(e, st);
      }
    }
  }
}

final pharmacistReservationsProvider = StateNotifierProvider<
    PharmacistReservationsNotifier, AsyncValue<List<Map<String, dynamic>>>>(
  (ref) => PharmacistReservationsNotifier(ref.watch(apiClientProvider)),
);

// ---------------------------------------------------------------------------
// 4. Pharmacist Inventory Provider
// ---------------------------------------------------------------------------
class PharmacistInventoryData {
  final Map<String, dynamic> pharmacy;
  final List<Map<String, dynamic>> inventory;

  const PharmacistInventoryData({
    required this.pharmacy,
    required this.inventory,
  });
}

class PharmacistInventoryNotifier
    extends StateNotifier<AsyncValue<PharmacistInventoryData>> {
  final ApiClient _api;

  PharmacistInventoryNotifier(this._api) : super(const AsyncValue.loading()) {
    refresh();
  }

  Future<void> refresh({bool silent = false}) async {
    if (!silent) {
      state = const AsyncValue.loading();
    }
    try {
      final res = await _api.dio.get('/inventory');
      final data = PharmacistInventoryData(
        pharmacy: Map<String, dynamic>.from(res.data['pharmacy'] as Map),
        inventory:
            List<Map<String, dynamic>>.from(res.data['inventory'] ?? []),
      );
      if (mounted) state = AsyncValue.data(data);
    } catch (e, st) {
      if (!silent || !state.hasValue) {
        if (mounted) state = AsyncValue.error(e, st);
      }
    }
  }
}

final pharmacistInventoryProvider = StateNotifierProvider<
    PharmacistInventoryNotifier, AsyncValue<PharmacistInventoryData>>(
  (ref) => PharmacistInventoryNotifier(ref.watch(apiClientProvider)),
);

// ---------------------------------------------------------------------------
// 5. Caregiver Dashboard Provider
// ---------------------------------------------------------------------------
class CaregiverDashboardData {
  final List<Map<String, dynamic>> links;
  final List<Map<String, dynamic>> patients;

  const CaregiverDashboardData({
    required this.links,
    required this.patients,
  });
}

class CaregiverDashboardNotifier
    extends StateNotifier<AsyncValue<CaregiverDashboardData>> {
  final ApiClient _api;

  CaregiverDashboardNotifier(this._api) : super(const AsyncValue.loading()) {
    refresh();
  }

  Future<void> refresh({bool silent = false}) async {
    if (!silent) {
      state = const AsyncValue.loading();
    }
    try {
      final responses = await Future.wait([
        _api.dio.get('/caregivers/links'),
        _api.dio.get('/caregivers/dashboard'),
      ]);
      final data = CaregiverDashboardData(
        links: List<Map<String, dynamic>>.from(responses[0].data['links'] ?? []),
        patients:
            List<Map<String, dynamic>>.from(responses[1].data['patients'] ?? []),
      );
      if (mounted) state = AsyncValue.data(data);
    } catch (e, st) {
      if (!silent || !state.hasValue) {
        if (mounted) state = AsyncValue.error(e, st);
      }
    }
  }
}

final caregiverDashboardProvider = StateNotifierProvider<
    CaregiverDashboardNotifier, AsyncValue<CaregiverDashboardData>>(
  (ref) => CaregiverDashboardNotifier(ref.watch(apiClientProvider)),
);

void invalidateAllRoleProviders(Ref ref) {
  ref.read(sessionEpochProvider.notifier).state++;
  ref.invalidate(patientReservationsProvider);
  ref.invalidate(patientRemindersProvider);
  ref.invalidate(pharmacistReservationsProvider);
  ref.invalidate(pharmacistInventoryProvider);
  ref.invalidate(caregiverDashboardProvider);
}
