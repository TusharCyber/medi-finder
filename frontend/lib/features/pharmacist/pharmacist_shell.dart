import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_client.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/botanical_motion.dart';
import '../../core/widgets/clinical_adaptive_shell.dart';
import '../../core/widgets/common_widgets.dart';
import '../../core/widgets/legal_dialogs.dart';
import '../../core/widgets/pocket_apothecary_kit.dart';
import '../auth/auth_provider.dart';
import 'billing_screen.dart';
import 'inventory_screen.dart';
import 'invoice_scan_screen.dart';
import 'pharmacist_reservations_screen.dart';
import 'register_pharmacy_screen.dart';

class PharmacistShell extends ConsumerStatefulWidget {
  const PharmacistShell({super.key});

  @override
  ConsumerState<PharmacistShell> createState() => _PharmacistShellState();
}

class _PharmacistShellState extends ConsumerState<PharmacistShell> {
  bool _checkingPharmacy = true;
  Map<String, dynamic>? _pharmacy;
  String? _error;
  int _tabIndex = 0;

  @override
  void initState() {
    super.initState();
    _checkPharmacy();
  }

  Future<void> _checkPharmacy() async {
    setState(() {
      _checkingPharmacy = true;
      _error = null;
    });
    try {
      final res = await ref.read(apiClientProvider).dio.get('/pharmacies/mine');
      setState(() {
        _pharmacy = Map<String, dynamic>.from(res.data['pharmacy'] as Map);
        _checkingPharmacy = false;
      });
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      if (err.statusCode == 404) {
        setState(() {
          _pharmacy = null;
          _checkingPharmacy = false;
        });
      } else {
        setState(() {
          _error = err.message;
          _checkingPharmacy = false;
        });
      }
    }
  }

  void _triggerScanInvoice(bool fromCamera) {
    setState(() => _tabIndex = 1);
    final prev = ref.read(pharmacistScanTriggerProvider);
    final nextSeq = (prev?.seq ?? 0) + 1;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      ref.read(pharmacistScanTriggerProvider.notifier).state = (
        seq: nextSeq,
        fromCamera: fromCamera,
      );
    });
  }

  void _openScanInvoiceSheet() {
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
                'Scan Purchase Invoice',
                style: TextStyle(
                  fontWeight: FontWeight.w800,
                  fontSize: 17,
                  color: palette.textPrimary,
                ),
              ),
              const SizedBox(height: 6),
              ListTile(
                leading: Icon(Icons.camera_alt_rounded, color: palette.primary),
                title: const Text('Scan with Camera'),
                subtitle: const Text('Uses phone camera or webcam'),
                onTap: () {
                  Navigator.pop(ctx);
                  _triggerScanInvoice(true);
                },
              ),
              ListTile(
                leading:
                    Icon(Icons.photo_library_rounded, color: palette.primary),
                title: const Text('Choose from Gallery'),
                subtitle: const Text('Pick a saved supplier invoice photo'),
                onTap: () {
                  Navigator.pop(ctx);
                  _triggerScanInvoice(false);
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
    final palette = ClinicalPalette.of(context);

    if (_checkingPharmacy) {
      return const Scaffold(
        body: SkeletonListView(itemCount: 3),
      );
    }

    if (_error != null) {
      return Scaffold(
        appBar: AppBar(
          title: const Text('Pharmacy Portal'),
          actions: [
            const Padding(
              padding: EdgeInsets.only(right: 6),
              child: ThemeModeToggleButton(),
            ),
            IconButton(
              tooltip: 'About & Legal',
              icon: const Icon(Icons.info_outline_rounded),
              onPressed: () => showLegalAboutDialog(context),
            ),
            IconButton(
              icon: const Icon(Icons.logout_rounded),
              onPressed: () => ref.read(authProvider.notifier).logout(),
            ),
          ],
        ),
        body: ErrorView(message: _error!, onRetry: _checkPharmacy),
      );
    }

    if (_pharmacy == null) {
      return Scaffold(
        appBar: AppBar(
          title: const Text('Register Your Pharmacy'),
          actions: [
            const Padding(
              padding: EdgeInsets.only(right: 6),
              child: ThemeModeToggleButton(),
            ),
            IconButton(
              tooltip: 'About & Legal',
              icon: const Icon(Icons.info_outline_rounded),
              onPressed: () => showLegalAboutDialog(context),
            ),
            IconButton(
              tooltip: 'Sign Out',
              icon: const Icon(Icons.logout_rounded),
              onPressed: () => ref.read(authProvider.notifier).logout(),
            ),
          ],
        ),
        body: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 820),
            child: RegisterPharmacyScreen(onRegistered: _checkPharmacy),
          ),
        ),
      );
    }

    final status = (_pharmacy!['verification_status'] ?? 'PENDING').toString();
    if (status != 'APPROVED') {
      return Scaffold(
        appBar: AppBar(
          title: const Text('Pharmacy Verification'),
          actions: [
            const Padding(
              padding: EdgeInsets.only(right: 6),
              child: ThemeModeToggleButton(),
            ),
            IconButton(
              tooltip: 'About & Legal',
              icon: const Icon(Icons.info_outline_rounded),
              onPressed: () => showLegalAboutDialog(context),
            ),
            IconButton(
              tooltip: 'Sign Out',
              icon: const Icon(Icons.logout_rounded),
              onPressed: () => ref.read(authProvider.notifier).logout(),
            ),
          ],
        ),
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 480),
              child: ClinicalBentoCard(
                padding: const EdgeInsets.all(28),
                borderRadius: 24,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      width: 68,
                      height: 68,
                      decoration: BoxDecoration(
                        color: status == 'REJECTED'
                            ? Colors.red.withAlpha(32)
                            : palette.coral.withAlpha(32),
                        shape: BoxShape.circle,
                      ),
                      child: Icon(
                        status == 'REJECTED'
                            ? Icons.cancel_outlined
                            : Icons.verified_user_outlined,
                        size: 36,
                        color: status == 'REJECTED'
                            ? Colors.red.shade400
                            : palette.coral,
                      ),
                    ),
                    const SizedBox(height: 16),
                    Text(
                      (_pharmacy!['pharmacy_name'] ?? 'Your Pharmacy')
                          .toString(),
                      style: Theme.of(context).textTheme.titleLarge?.copyWith(
                            fontWeight: FontWeight.bold,
                          ),
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'License: ${_pharmacy!['license_number']}',
                      style: TextStyle(color: palette.textSecondary),
                    ),
                    const SizedBox(height: 12),
                    StatusBadge(status: status, showPulse: true),
                    const SizedBox(height: 8),
                    if (_pharmacy!['license_check_status'] != null)
                      Text(
                        'License Check: ${_pharmacy!['license_check_status']}${_pharmacy!['has_license_document'] == true ? ' • Certificate on file' : ' • No certificate attached'}',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w600,
                          color: palette.primary,
                        ),
                      ),
                    const SizedBox(height: 12),
                    Text(
                      status == 'REJECTED'
                          ? 'Your pharmacy application was rejected${_pharmacy!['rejection_reason'] != null ? ': ${_pharmacy!['rejection_reason']}' : '.'}'
                          : 'Your pharmacy license is awaiting Admin approval. Inventory, holds, and billing unlock once approved.',
                      textAlign: TextAlign.center,
                      style: TextStyle(color: palette.textSecondary),
                    ),
                    if ((_pharmacy!['license_check_notes'] ?? '')
                        .toString()
                        .trim()
                        .isNotEmpty) ...[
                      const SizedBox(height: 8),
                      Text(
                        (_pharmacy!['license_check_notes'] ?? '').toString(),
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 12,
                          color: palette.textSecondary,
                        ),
                      ),
                    ],
                    const SizedBox(height: 22),
                    Wrap(
                      spacing: 10,
                      runSpacing: 10,
                      alignment: WrapAlignment.center,
                      children: [
                        GradientActionButton(
                          onPressed: _checkPharmacy,
                          icon: const Icon(Icons.refresh_rounded),
                          label: const Text('Refresh Status'),
                        ),
                        OutlinedButton.icon(
                          onPressed: () {
                            Navigator.of(context).push(
                              MaterialPageRoute<void>(
                                builder: (ctx) => Scaffold(
                                  appBar: AppBar(
                                    title: const Text('Edit & Resubmit License'),
                                  ),
                                  body: RegisterPharmacyScreen(
                                    initialPharmacy: _pharmacy,
                                    onRegistered: () {
                                      Navigator.of(ctx).pop();
                                      _checkPharmacy();
                                    },
                                  ),
                                ),
                              ),
                            );
                          },
                          icon: const Icon(Icons.edit_document),
                          label: const Text('Edit & Resubmit License'),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
    }

    const screens = [
      PharmacistInventoryScreen(),
      PharmacistInvoiceScanScreen(),
      PharmacistReservationsScreen(),
      PharmacistBillingScreen(),
    ];

    const titles = [
      'Inventory',
      'Scan Purchase Invoice',
      'Reservations',
      'Billing & Ledger',
    ];

    const destinations = [
      ClinicalNavDestination(
        icon: Icons.inventory_2_outlined,
        selectedIcon: Icons.inventory_2_rounded,
        label: 'Inventory',
      ),
      ClinicalNavDestination(
        icon: Icons.document_scanner_outlined,
        selectedIcon: Icons.document_scanner_rounded,
        label: 'Scan Stock',
      ),
      ClinicalNavDestination(
        icon: Icons.bookmark_outline_rounded,
        selectedIcon: Icons.bookmark_added_rounded,
        label: 'Holds',
      ),
      ClinicalNavDestination(
        icon: Icons.receipt_long_outlined,
        selectedIcon: Icons.receipt_long_rounded,
        label: 'Billing',
      ),
    ];

    return ClinicalAdaptiveShell(
      roleLabel: 'Pharmacy Portal',
      userName: user?.fullName,
      selectedIndex: _tabIndex,
      onDestinationSelected: (idx) => setState(() => _tabIndex = idx),
      destinations: destinations,
      titles: titles,
      screens: screens,
      onSignOut: () => ref.read(authProvider.notifier).logout(),
      centerActionIcon: Icons.qr_code_scanner_rounded,
      centerActionLabel: 'Scan Invoice',
      onCenterAction: _openScanInvoiceSheet,
      mobileSliverTabs: const {0, 1, 2},
    );
  }
}
