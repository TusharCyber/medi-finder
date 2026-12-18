import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/widgets/clinical_adaptive_shell.dart';
import '../auth/auth_provider.dart';
import 'admin_catalogue_screen.dart';
import 'admin_pharmacies_screen.dart';
import 'admin_reports_screen.dart';

class AdminShell extends ConsumerStatefulWidget {
  const AdminShell({super.key});

  @override
  ConsumerState<AdminShell> createState() => _AdminShellState();
}

class _AdminShellState extends ConsumerState<AdminShell> {
  int _tabIndex = 0;

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(authProvider).user;

    const screens = [
      AdminPharmaciesScreen(),
      AdminCatalogueScreen(),
      AdminReportsScreen(),
    ];

    const titles = [
      'Admin • Pharmacies',
      'Admin • Catalogue',
      'Admin • Reports',
    ];

    const destinations = [
      ClinicalNavDestination(
        icon: Icons.verified_user_outlined,
        selectedIcon: Icons.verified_user_rounded,
        label: 'Approvals',
      ),
      ClinicalNavDestination(
        icon: Icons.medication_outlined,
        selectedIcon: Icons.medication_rounded,
        label: 'Catalogue',
      ),
      ClinicalNavDestination(
        icon: Icons.analytics_outlined,
        selectedIcon: Icons.analytics_rounded,
        label: 'Reports',
      ),
    ];

    return ClinicalAdaptiveShell(
      roleLabel: 'Admin Console',
      userName: user?.fullName,
      selectedIndex: _tabIndex,
      onDestinationSelected: (idx) => setState(() => _tabIndex = idx),
      destinations: destinations,
      titles: titles,
      screens: screens,
      onSignOut: () => ref.read(authProvider.notifier).logout(),
      mobileSliverTabs: const {0, 1, 2},
    );
  }
}
