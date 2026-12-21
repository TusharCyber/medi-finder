import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/widgets/clinical_adaptive_shell.dart';
import '../auth/auth_provider.dart';
import 'admin_pharmacies_screen.dart';

class AdminShell extends ConsumerWidget {
  const AdminShell({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final user = ref.watch(authProvider).user;

    return ClinicalAdaptiveShell(
      roleLabel: 'Admin Console',
      userName: user?.fullName,
      selectedIndex: 0,
      onDestinationSelected: (_) {},
      destinations: const [
        ClinicalNavDestination(
          icon: Icons.verified_user_outlined,
          selectedIcon: Icons.verified_user_rounded,
          label: 'Approvals',
        ),
      ],
      titles: const ['License Approvals'],
      screens: const [AdminPharmaciesScreen()],
      onSignOut: () => ref.read(authProvider.notifier).logout(),
      mobileSliverTabs: const {0},
    );
  }
}
