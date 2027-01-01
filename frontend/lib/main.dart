import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'constants/legal_info.dart';
import 'core/config/app_config.dart';
import 'core/network/api_client.dart';
import 'core/providers/role_sync_providers.dart';
import 'core/services/local_alarm_service.dart';
import 'core/services/push_notification_service.dart';
import 'core/services/rx_qr_parser.dart';
import 'core/theme/app_theme.dart';
import 'core/widgets/common_widgets.dart';
import 'core/widgets/legal_dialogs.dart';
import 'features/admin/admin_shell.dart';
import 'features/auth/auth_provider.dart';
import 'features/auth/login_screen.dart';
import 'features/caregiver/caregiver_shell.dart';
import 'features/patient/patient_shell.dart';
import 'features/pharmacist/pharmacist_shell.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  registerLegalLicenses();
  await PushNotificationService.initializeGracefully();
  runApp(const ProviderScope(child: MediFindRemindApp()));
}

class MediFindRemindApp extends ConsumerStatefulWidget {
  const MediFindRemindApp({super.key});

  @override
  ConsumerState<MediFindRemindApp> createState() => _MediFindRemindAppState();
}

class _MediFindRemindAppState extends ConsumerState<MediFindRemindApp>
    with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      LocalAlarmService.initialize(apiClient: ref.read(apiClientProvider));
      _captureColdStartDeepLink();
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  void _captureColdStartDeepLink() {
    final defaultRoute =
        WidgetsBinding.instance.platformDispatcher.defaultRouteName;
    if (_tryQueueDeepLink(defaultRoute)) return;
    if (kIsWeb) {
      _tryQueueDeepLink(Uri.base.toString());
    }
  }

  @override
  Future<bool> didPushRouteInformation(
    RouteInformation routeInformation,
  ) async {
    if (_tryQueueDeepLink(routeInformation.uri.toString())) {
      return true;
    }
    return super.didPushRouteInformation(routeInformation);
  }

  bool _tryQueueDeepLink(String? rawRoute) {
    if (!AppConfig.enableDoctorRxQr) {
      return false;
    }
    if (rawRoute == null || rawRoute.trim().isEmpty || rawRoute == '/') {
      return false;
    }
    final parsed = RxQrParser.parse(rawRoute);
    if (parsed.isValid && parsed.token != null) {
      ref.read(pendingRxDeepLinkProvider.notifier).state = parsed.token;
      return true;
    }
    return false;
  }

  @override
  Widget build(BuildContext context) {
    registerLegalLicenses();
    final auth = ref.watch(authProvider);
    final epoch = ref.watch(sessionEpochProvider);
    final themeMode = ref.watch(themeModeProvider);

    return MaterialApp(
      title: LegalInfo.appName,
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
        bottomNavigationBar: SafeArea(
          top: false,
          child: Padding(
            padding: EdgeInsets.fromLTRB(16, 4, 16, 12),
            child: Text(
              '${LegalInfo.copyrightNotice} • v${LegalInfo.appVersion}',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600),
            ),
          ),
        ),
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
