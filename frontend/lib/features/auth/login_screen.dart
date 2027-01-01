import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/config/app_config.dart';
import '../../core/providers/role_sync_providers.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/botanical_motion.dart';
import '../../core/widgets/legal_dialogs.dart';
import '../../core/widgets/pocket_apothecary_kit.dart';
import '../../core/widgets/turnstile_widget.dart';
import 'auth_provider.dart';
import 'register_screen.dart';

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  static const bool _enableDemoLogin = bool.fromEnvironment(
    'ENABLE_DEMO_LOGIN',
    defaultValue: false,
  );

  final _formKey = GlobalKey<FormState>();
  final _emailCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  final _captchaCtrl = TurnstileController();
  String? _captchaToken;
  bool _obscure = true;

  @override
  void dispose() {
    _emailCtrl.dispose();
    _passwordCtrl.dispose();
    _captchaCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    if (AppConfig.isTurnstileEnabled &&
        (_captchaToken == null || _captchaToken!.trim().isEmpty)) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            _captchaCtrl.errorMessage ??
                'Please complete the human verification check and retry.',
          ),
        ),
      );
      return;
    }

    final token = _captchaToken;
    try {
      await ref.read(authProvider.notifier).login(
            identifier: _emailCtrl.text,
            password: _passwordCtrl.text,
            captchaToken: token,
          );
    } finally {
      if (mounted) {
        _captchaCtrl.reset();
        setState(() => _captchaToken = null);
      }
    }
  }

  Future<void> _quickDemoLogin(String email) async {
    if (!_enableDemoLogin) return;
    _emailCtrl.text = email;
    _passwordCtrl.text = 'Password123!';
    await _submit();
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final cs = Theme.of(context).colorScheme;
    final palette = ClinicalPalette.of(context);
    final isMobileApp = isAppExperience(context);

    if (isMobileApp) {
      return AnnotatedRegion<SystemUiOverlayStyle>(
        value: SystemUiOverlayStyle.light,
        child: Scaffold(
          backgroundColor: palette.background,
          body: CustomScrollView(
            slivers: [
              SliverToBoxAdapter(
                child: _PocketMobileAuthHero(palette: palette),
              ),
              SliverToBoxAdapter(
                child: Transform.translate(
                  offset: const Offset(0, -24),
                  child: Container(
                    decoration: BoxDecoration(
                      color: palette.background,
                      borderRadius:
                          const BorderRadius.vertical(top: Radius.circular(32)),
                    ),
                    padding: const EdgeInsets.fromLTRB(16, 10, 16, 28),
                    child: Column(
                      children: [
                        Container(
                          width: 42,
                          height: 4,
                          margin: const EdgeInsets.only(bottom: 14),
                          decoration: BoxDecoration(
                            color: palette.cardBorder,
                            borderRadius: BorderRadius.circular(4),
                          ),
                        ),
                        _buildSignInCard(
                          context,
                          auth,
                          cs,
                          palette,
                          showCompactBrand: false,
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      );
    }

    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 32, vertical: 20),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 1080),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Expanded(
                    flex: 6,
                    child: _HeroPanel(palette: palette),
                  ),
                  const SizedBox(width: 28),
                  Expanded(
                    flex: 5,
                    child: _buildSignInCard(
                      context,
                      auth,
                      cs,
                      palette,
                      showCompactBrand: false,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildSignInCard(
    BuildContext context,
    dynamic auth,
    ColorScheme cs,
    ClinicalPalette palette, {
    required bool showCompactBrand,
  }) {
    return ClinicalBentoCard(
      padding: const EdgeInsets.all(24),
      borderRadius: 24,
      child: Form(
        key: _formKey,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (showCompactBrand)
                        Text(
                          'MediFind & Remind',
                          style: Theme.of(context)
                              .textTheme
                              .headlineSmall
                              ?.copyWith(fontWeight: FontWeight.bold),
                        )
                      else
                        Text(
                          'Welcome back',
                          style: Theme.of(context)
                              .textTheme
                              .headlineSmall
                              ?.copyWith(fontWeight: FontWeight.bold),
                        ),
                      const SizedBox(height: 4),
                      Text(
                        'Access live pharmacy stock, holds & dose care plans',
                        style: TextStyle(
                          fontSize: 13,
                          color: palette.textSecondary,
                        ),
                      ),
                    ],
                  ),
                ),
                const ThemeModeToggleButton(),
              ],
            ),
            const SizedBox(height: 20),
            if ((ref.watch(pendingRxDeepLinkProvider) ?? '').isNotEmpty) ...[
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: palette.mintSurface,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: palette.primary.withAlpha(80)),
                ),
                child: Row(
                  children: [
                    Icon(Icons.qr_code_2_rounded, color: palette.primary),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        'Prescription QR ready — sign in as Patient to preview & claim.',
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w700,
                          color: palette.primary,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 12),
            ],
            if (auth.error != null) ...[
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: cs.errorContainer,
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Text(
                  auth.error!,
                  style: TextStyle(color: cs.onErrorContainer),
                ),
              ),
              const SizedBox(height: 14),
            ],
            TextFormField(
              controller: _emailCtrl,
              decoration: const InputDecoration(
                labelText: 'Email',
                prefixIcon: Icon(Icons.email_outlined),
              ),
              keyboardType: TextInputType.emailAddress,
              validator: (v) =>
                  (v == null || v.trim().isEmpty) ? 'Enter your email' : null,
            ),
            const SizedBox(height: 14),
            TextFormField(
              controller: _passwordCtrl,
              obscureText: _obscure,
              decoration: InputDecoration(
                labelText: 'Password',
                prefixIcon: const Icon(Icons.lock_outline),
                suffixIcon: IconButton(
                  icon: Icon(_obscure ? Icons.visibility : Icons.visibility_off),
                  onPressed: () => setState(() => _obscure = !_obscure),
                ),
              ),
              validator: (v) =>
                  (v == null || v.isEmpty) ? 'Enter your password' : null,
            ),
            const SizedBox(height: 14),
            TurnstileWidget(
              action: 'login',
              controller: _captchaCtrl,
              onTokenChanged: (token) => setState(() => _captchaToken = token),
            ),
            const SizedBox(height: 16),
            GradientActionButton(
              onPressed: auth.loading ? null : _submit,
              loading: auth.loading,
              label: const Text('Sign In'),
              padding: const EdgeInsets.symmetric(vertical: 15),
            ),
            const SizedBox(height: 10),
            OutlinedButton.icon(
              onPressed: auth.loading
                  ? null
                  : () {
                      ref.read(authProvider.notifier).clearError();
                      Navigator.of(context).push(
                        MaterialPageRoute(
                          builder: (_) => const RegisterScreen(),
                        ),
                      );
                    },
              style: OutlinedButton.styleFrom(
                foregroundColor: palette.primary,
                side: BorderSide(color: palette.cardBorder),
                padding: const EdgeInsets.symmetric(vertical: 13),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(16),
                ),
              ),
              icon: const Icon(Icons.person_add_outlined, size: 18),
              label: const Text('Create Account'),
            ),
            if (_enableDemoLogin) ...[
              const SizedBox(height: 18),
              const Divider(),
              const SizedBox(height: 10),
              Text(
                'Quick Demo Login (Password123!)',
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                      color: palette.textSecondary,
                      fontWeight: FontWeight.w600,
                    ),
              ),
              const SizedBox(height: 10),
              Wrap(
                alignment: WrapAlignment.center,
                spacing: 8,
                runSpacing: 8,
                children: [
                  _DemoRoleChip(
                    icon: Icons.person_outline,
                    label: 'Patient',
                    onTap: auth.loading
                        ? null
                        : () => _quickDemoLogin('patient@medifind.local'),
                  ),
                  _DemoRoleChip(
                    icon: Icons.favorite_outline,
                    label: 'Caregiver',
                    onTap: auth.loading
                        ? null
                        : () => _quickDemoLogin('caregiver@medifind.local'),
                  ),
                  _DemoRoleChip(
                    icon: Icons.local_pharmacy_outlined,
                    label: 'Pharmacist 1',
                    onTap: auth.loading
                        ? null
                        : () => _quickDemoLogin('pharmacist@medifind.local'),
                  ),
                  _DemoRoleChip(
                    icon: Icons.local_pharmacy_outlined,
                    label: 'Pharmacist 2',
                    onTap: auth.loading
                        ? null
                        : () => _quickDemoLogin('pharmacist2@medifind.local'),
                  ),
                  _DemoRoleChip(
                    icon: Icons.hourglass_top_rounded,
                    label: 'Pharmacist 3',
                    onTap: auth.loading
                        ? null
                        : () => _quickDemoLogin('pharmacist3@medifind.local'),
                  ),
                  _DemoRoleChip(
                    icon: Icons.admin_panel_settings_outlined,
                    label: 'Admin',
                    onTap: auth.loading
                        ? null
                        : () => _quickDemoLogin('admin@medifind.local'),
                  ),
                ],
              ),
            ],
            const SizedBox(height: 14),
            const LegalFooter(),
          ],
        ),
      ),
    );
  }
}

class _PocketMobileAuthHero extends StatelessWidget {
  final ClinicalPalette palette;
  const _PocketMobileAuthHero({required this.palette});

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: palette.isDark
              ? const [Color(0xFF0A2220), Color(0xFF103A35)]
              : const [Color(0xFF08423A), Color(0xFF138A7B)],
        ),
      ),
      child: SafeArea(
        bottom: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 22, 20, 44),
          child: Row(
            children: [
              Container(
                width: 58,
                height: 58,
                decoration: BoxDecoration(
                  color: Colors.white.withAlpha(32),
                  borderRadius: BorderRadius.circular(20),
                  border: Border.all(color: Colors.white.withAlpha(55)),
                ),
                child: const Icon(
                  Icons.medication_liquid_rounded,
                  size: 32,
                  color: Colors.white,
                ),
              ),
              const SizedBox(width: 14),
              const Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'MediFind & Remind',
                      style: TextStyle(
                        color: Colors.white,
                        fontSize: 22,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    SizedBox(height: 4),
                    Row(
                      children: [
                        LivePulseDot(color: Color(0xFF2DD4BF), size: 6),
                        SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            'Pocket Apothecary • Pharmacy & Dose Radar',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              color: Colors.white70,
                              fontSize: 12,
                              fontWeight: FontWeight.w500,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _HeroPanel extends StatelessWidget {
  final ClinicalPalette palette;
  const _HeroPanel({required this.palette});

  @override
  Widget build(BuildContext context) {
    return AuroraHeaderBanner(
      padding: const EdgeInsets.all(32),
      borderRadius: BorderRadius.circular(28),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 60,
                height: 60,
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    colors: [palette.primary, palette.primaryGradientEnd],
                  ),
                  borderRadius: BorderRadius.circular(20),
                ),
                child: Icon(
                  Icons.local_pharmacy_rounded,
                  size: 32,
                  color: palette.isDark ? const Color(0xFF07211D) : Colors.white,
                ),
              ),
              const SizedBox(width: 14),
              Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                decoration: BoxDecoration(
                  color: palette.card.withAlpha(210),
                  borderRadius: BorderRadius.circular(20),
                  border: Border.all(color: palette.cardBorder),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    LivePulseDot(color: palette.secondary, size: 6),
                    const SizedBox(width: 6),
                    Text(
                      '22 Approved Global Hubs',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                        color: palette.primary,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 24),
          Text(
            'MediFind & Remind',
            style: Theme.of(context).textTheme.displaySmall?.copyWith(
                  fontWeight: FontWeight.bold,
                  color: palette.textPrimary,
                ),
          ),
          const SizedBox(height: 8),
          Text(
            'Local Medicine Availability & Dose Reminders',
            style: Theme.of(context).textTheme.titleMedium?.copyWith(
                  color: palette.textSecondary,
                  fontWeight: FontWeight.w500,
                ),
          ),
          const SizedBox(height: 28),
          _HeroFeatureRow(
            icon: Icons.radar_rounded,
            title: 'Real-Time Pharmacy Radar & World Map',
            subtitle:
                'Discover verified nearby stock, generic alternatives, and 2-hour holds.',
            palette: palette,
          ),
          const SizedBox(height: 14),
          _HeroFeatureRow(
            icon: Icons.document_scanner_rounded,
            title: 'Cross-Platform OCR Invoice & Rx Scan',
            subtitle:
                'Scan bills or prescriptions via phone camera, webcam, or gallery.',
            palette: palette,
          ),
          const SizedBox(height: 14),
          _HeroFeatureRow(
            icon: Icons.favorite_rounded,
            title: 'Automated Home Cabinet & Caregiver Sync',
            subtitle:
                'Fulfilled holds automatically replenish home pill balances & alerts.',
            palette: palette,
          ),
        ],
      ),
    );
  }
}

class _HeroFeatureRow extends StatelessWidget {
  final IconData icon;
  final String title;
  final String subtitle;
  final ClinicalPalette palette;

  const _HeroFeatureRow({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.palette,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: palette.card.withAlpha(palette.isDark ? 190 : 225),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: palette.cardBorder),
      ),
      child: Row(
        children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: palette.mintSurface,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(icon, color: palette.primary, size: 20),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    fontWeight: FontWeight.w700,
                    fontSize: 13,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  subtitle,
                  style: TextStyle(
                    fontSize: 12,
                    color: palette.textSecondary,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _DemoRoleChip extends StatelessWidget {
  final IconData icon;
  final String label;
  final VoidCallback? onTap;

  const _DemoRoleChip({
    required this.icon,
    required this.label,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    return OutlinedButton.icon(
      onPressed: onTap,
      style: OutlinedButton.styleFrom(
        foregroundColor: palette.primary,
        backgroundColor: palette.inputFill,
        side: BorderSide(color: palette.cardBorder),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        shape: const StadiumBorder(),
      ),
      icon: Icon(icon, size: 16),
      label: Text(label, style: const TextStyle(fontSize: 12)),
    );
  }
}
