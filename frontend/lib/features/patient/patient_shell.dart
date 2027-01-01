import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/config/app_config.dart';
import '../../core/providers/role_sync_providers.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/clinical_adaptive_shell.dart';
import '../../core/widgets/pocket_apothecary_kit.dart';
import '../auth/auth_provider.dart';
import '../auth/logout_dialog.dart';
import 'dpdp_privacy_screen.dart';
import 'patient_caregivers_screen.dart';
import 'reminders_screen.dart';
import 'reservations_screen.dart';
import 'search_screen.dart';
import 'v2_prescriptions_screen.dart';

class PatientShell extends ConsumerStatefulWidget {
  const PatientShell({super.key});

  @override
  ConsumerState<PatientShell> createState() => _PatientShellState();
}

class _PatientShellState extends ConsumerState<PatientShell> {
  int _tabIndex = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final pendingToken = ref.read(pendingRxDeepLinkProvider);
      if (pendingToken != null && pendingToken.isNotEmpty) {
        setState(() => _tabIndex = 3);
      }
    });
  }

  void _triggerScanRx(bool fromCamera) {
    setState(() => _tabIndex = 0);
    final prev = ref.read(patientScanTriggerProvider);
    final nextSeq = (prev?.seq ?? 0) + 1;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      ref.read(patientScanTriggerProvider.notifier).state = (
        seq: nextSeq,
        fromCamera: fromCamera,
      );
    });
  }

  void _openScanRxSheet() {
    final palette = ClinicalPalette.of(context);
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: palette.card,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 40,
                height: 4,
                margin: const EdgeInsets.only(bottom: 12),
                decoration: BoxDecoration(
                  color: palette.cardBorder,
                  borderRadius: BorderRadius.circular(4),
                ),
              ),
              Text(
                'Scan Prescription',
                style: TextStyle(
                  fontWeight: FontWeight.w800,
                  fontSize: 17,
                  color: palette.textPrimary,
                ),
              ),
              const SizedBox(height: 6),
              ListTile(
                leading: Icon(Icons.camera_alt_rounded, color: palette.primary),
                title: const Text('Take Prescription Photo'),
                subtitle: const Text('Uses phone camera or webcam'),
                onTap: () {
                  Navigator.pop(ctx);
                  _triggerScanRx(true);
                },
              ),
              ListTile(
                leading:
                    Icon(Icons.photo_library_rounded, color: palette.primary),
                title: const Text('Choose from Gallery'),
                subtitle: const Text('Pick a saved prescription image'),
                onTap: () {
                  Navigator.pop(ctx);
                  _triggerScanRx(false);
                },
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(authProvider).user;

    ref.listen<({int seq, int tabIndex})?>(patientTabTargetProvider,
        (prev, next) {
      if (next != null && next.tabIndex >= 0 && next.tabIndex <= 5) {
        setState(() => _tabIndex = next.tabIndex);
      }
    });

    ref.listen<String?>(pendingRxDeepLinkProvider, (prev, next) {
      if (next != null && next.isNotEmpty) {
        setState(() => _tabIndex = 3);
      }
    });

    const screens = [
      PatientSearchScreen(),
      PatientReservationsScreen(),
      PatientRemindersScreen(),
      V2PrescriptionsScreen(),
      DpdpPrivacyScreen(),
      PatientCaregiversScreen(),
    ];

    final titles = [
      'Find Medicines',
      'My Reservations',
      'Reminders & Meds',
      AppConfig.enableDoctorRxQr ? 'Doctor Prescriptions' : 'Pill Alarms',
      'Privacy & Consent',
      'Caregivers',
    ];

    final destinations = [
      const ClinicalNavDestination(
        icon: Icons.search_outlined,
        selectedIcon: Icons.search_rounded,
        label: 'Search',
      ),
      const ClinicalNavDestination(
        icon: Icons.bookmark_border_rounded,
        selectedIcon: Icons.bookmark_added_rounded,
        label: 'Reserved',
      ),
      const ClinicalNavDestination(
        icon: Icons.alarm_outlined,
        selectedIcon: Icons.alarm_on_rounded,
        label: 'Alarms',
      ),
      const ClinicalNavDestination(
        icon: AppConfig.enableDoctorRxQr
            ? Icons.qr_code_2_outlined
            : Icons.medication_outlined,
        selectedIcon: AppConfig.enableDoctorRxQr
            ? Icons.qr_code_2_rounded
            : Icons.medication_rounded,
        label: AppConfig.enableDoctorRxQr ? 'Rx' : 'Schedule',
      ),
      const ClinicalNavDestination(
        icon: Icons.verified_user_outlined,
        selectedIcon: Icons.verified_user_rounded,
        label: 'Privacy',
      ),
      const ClinicalNavDestination(
        icon: Icons.people_outline_rounded,
        selectedIcon: Icons.people_rounded,
        label: 'Care',
      ),
    ];

    return ClinicalAdaptiveShell(
      roleLabel: 'Patient Portal',
      userName: user?.fullName,
      selectedIndex: _tabIndex,
      onDestinationSelected: (idx) => setState(() => _tabIndex = idx),
      destinations: destinations,
      titles: titles,
      screens: screens,
      onSignOut: () => confirmAndLogoutPatient(context, ref),
      centerActionIcon: Icons.document_scanner_rounded,
      centerActionLabel: 'Scan Prescription',
      onCenterAction: _openScanRxSheet,
      mobileSliverTabs: const {0, 1, 2},
    );
  }
}
