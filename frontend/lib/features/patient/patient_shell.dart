import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/widgets/clinical_adaptive_shell.dart';
import '../auth/auth_provider.dart';
import 'patient_caregivers_screen.dart';
import 'reminders_screen.dart';
import 'reservations_screen.dart';
import 'search_screen.dart';

class PatientShell extends ConsumerStatefulWidget {
  const PatientShell({super.key});

  @override
  ConsumerState<PatientShell> createState() => _PatientShellState();
}

class _PatientShellState extends ConsumerState<PatientShell> {
  int _tabIndex = 0;

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(authProvider).user;

    const screens = [
      PatientSearchScreen(),
      PatientReservationsScreen(),
      PatientRemindersScreen(),
      PatientCaregiversScreen(),
    ];

    const titles = [
      'Find Medicines',
      'My Reservations',
      'Reminders & Meds',
      'Caregivers',
    ];

    const destinations = [
      ClinicalNavDestination(
        icon: Icons.search_outlined,
        selectedIcon: Icons.search_rounded,
        label: 'Search',
      ),
      ClinicalNavDestination(
        icon: Icons.bookmark_border_rounded,
        selectedIcon: Icons.bookmark_added_rounded,
        label: 'Reserved',
      ),
      ClinicalNavDestination(
        icon: Icons.alarm_outlined,
        selectedIcon: Icons.alarm_on_rounded,
        label: 'Reminders',
      ),
      ClinicalNavDestination(
        icon: Icons.people_outline_rounded,
        selectedIcon: Icons.people_rounded,
        label: 'Caregivers',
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
      onSignOut: () => ref.read(authProvider.notifier).logout(),
    );
  }
}
