import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'core/providers/role_sync_providers.dart';
import 'core/services/push_notification_service.dart';
import 'core/theme/app_theme.dart';
import 'core/widgets/common_widgets.dart';
import 'features/admin/admin_shell.dart';
import 'features/auth/auth_provider.dart';
import 'features/auth/login_screen.dart';
import 'features/caregiver/caregiver_shell.dart';
import 'features/patient/patient_shell.dart';
import 'features/pharmacist/pharmacist_shell.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await PushNotificationService.initializeGracefully();
  runApp(const ProviderScope(child: MediFindRemindApp()));
}

class MediFindRemindApp extends ConsumerWidget {
  const MediFindRemindApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authProvider);
    final epoch = ref.watch(sessionEpochProvider);
    final themeMode = ref.watch(themeModeProvider);

    return MaterialApp(
      title: 'MediFind & Remind',
      debugShowCheckedModeBanner: false,
      themeMode: themeMode,
      theme: AppTheme.buildLight(),
      darkTheme: AppTheme.buildDark(),
      home: KeyedSubtree(
        key: ValueKey('session_${auth.user?.userId}_${auth.user?.role}_$epoch'),
        child: _buildHome(auth.initializing, auth.user?.role),
      ),
    );
  }

  Widget _buildHome(bool initializing, String? role) {
    if (initializing) {
      return const Scaffold(
        body: LoadingView(message: 'Restoring session...'),
      );
    }

    switch (role) {
      case 'PATIENT':
        return const PatientShell();
      case 'CAREGIVER':
        return const CaregiverShell();
      case 'PHARMACIST':
        return const PharmacistShell();
      case 'ADMIN':
        return const AdminShell();
      default:
        return const LoginScreen();
    }
  }
}
