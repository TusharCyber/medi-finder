import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../constants/legal_info.dart';
import '../../core/network/api_client.dart';
import '../../core/providers/role_sync_providers.dart';
import '../../core/theme/app_theme.dart';
import '../../core/utils/json_parse.dart';
import '../../core/widgets/botanical_motion.dart';
import '../../core/widgets/common_widgets.dart';
import '../../core/widgets/legal_dialogs.dart';
import '../../core/widgets/live_polling_mixin.dart';
import '../../core/widgets/pocket_apothecary_kit.dart';
import '../auth/auth_provider.dart';
import '../patient/reminders_screen.dart';

class CaregiverShell extends ConsumerStatefulWidget {
  const CaregiverShell({super.key});

  @override
  ConsumerState<CaregiverShell> createState() => _CaregiverShellState();
}

class _CaregiverShellState extends ConsumerState<CaregiverShell>
    with LivePollingMixin {
  @override
  void initState() {
    super.initState();
    Future.microtask(
      () =>
          ref.read(caregiverDashboardProvider.notifier).refresh(silent: false),
    );
    startLivePolling();
  }

  @override
  void dispose() {
    stopLivePolling();
    super.dispose();
  }

  @override
  Future<void> onLivePoll() =>
      ref.read(caregiverDashboardProvider.notifier).refresh(silent: true);

  Future<void> _manualRefresh() =>
      ref.read(caregiverDashboardProvider.notifier).refresh(silent: false);

  Future<void> _requestLink() async {
    final ctrl = TextEditingController();
    final identifier = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Link to a Patient'),
        content: TextField(
          controller: ctrl,
          decoration: const InputDecoration(
            labelText: 'Patient Email or Phone',
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, ctrl.text.trim()),
            child: const Text('Send Request'),
          ),
        ],
      ),
    );
    ctrl.dispose();
    if (identifier == null || identifier.isEmpty) return;

    try {
      await ref.read(apiClientProvider).dio.post(
        '/caregivers/links',
        data: {'patient_identifier': identifier},
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Link request sent! Waiting for patient approval.'),
          ),
        );
      }
      await ref.read(caregiverDashboardProvider.notifier).refresh(silent: true);
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(err.message)));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(authProvider).user;
    final asyncDash = ref.watch(caregiverDashboardProvider);
    final palette = ClinicalPalette.of(context);
    final isMobileApp = isAppExperience(context);

    if (isMobileApp) {
      return _buildMobileAppView(context, user?.fullName, asyncDash, palette);
    }

    return Scaffold(
      appBar: AppBar(
        title: Text('Caregiver • ${user?.fullName ?? ''}'),
        actions: [
          const ThemeModeToggleButton(),
          IconButton(
            tooltip: 'About & Legal',
            icon: const Icon(Icons.info_outline_rounded),
            onPressed: () => showLegalAboutDialog(context),
          ),
          IconButton(
            tooltip: 'Refresh Dashboard',
            icon: const Icon(Icons.refresh),
            onPressed: _manualRefresh,
          ),
          IconButton(
            tooltip: 'Sign Out',
            icon: const Icon(Icons.logout),
            onPressed: () => ref.read(authProvider.notifier).logout(),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _requestLink,
        icon: const Icon(Icons.person_add),
        label: const Text('Link Patient'),
      ),
      bottomNavigationBar: Container(
        decoration: BoxDecoration(
          color: palette.card,
          border: Border(top: BorderSide(color: palette.cardBorder)),
        ),
        child: SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 8),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(
                  '${LegalInfo.appName} • v${LegalInfo.appVersion} • ${LegalInfo.copyrightNotice}',
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    color: palette.textSecondary,
                  ),
                ),
                const SizedBox(width: 12),
                TextButton(
                  onPressed: () => showLegalAboutDialog(context),
                  style: TextButton.styleFrom(
                    visualDensity: VisualDensity.compact,
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                  ),
                  child: const Text(
                    'About & Legal',
                    style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 1200),
          child: asyncDash.when(
            loading: () => const SkeletonListView(itemCount: 3),
            error: (e, _) => ErrorView(
              message: ref.read(apiClientProvider).normalizeError(e).message,
              onRetry: _manualRefresh,
            ),
            data: (dash) {
              final pendingLinks =
                  dash.links.where((l) => l['status'] != 'APPROVED').toList();

              if (dash.patients.isEmpty && pendingLinks.isEmpty) {
                return RefreshIndicator(
                  onRefresh: _manualRefresh,
                  child: ListView(
                    children: const [
                      SizedBox(height: 110),
                      EmptyView(
                        icon: Icons.favorite_border,
                        title: 'No linked patients yet',
                        subtitle:
                            'Tap "Link Patient" and enter the patient email or phone to request access.',
                      ),
                    ],
                  ),
                );
              }

              final totalLowStock = dash.patients.fold<int>(
                0,
                (sum, p) =>
                    sum +
                    (List.from(p['low_stock_warnings'] ?? const []).length),
              );
              final totalActiveRes = dash.patients.fold<int>(
                0,
                (sum, p) =>
                    sum +
                    (List.from(p['active_reservations'] ?? const []).length),
              );

              return RefreshIndicator(
                onRefresh: _manualRefresh,
                child: ListView(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
                  children: [
                    AuroraHeaderBanner(
                      padding: const EdgeInsets.all(20),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Row(
                            children: [
                              LivePulseDot(color: Colors.white, size: 7),
                              SizedBox(width: 8),
                              Text(
                                'Live Caregiver Sync (12s)',
                                style: TextStyle(
                                  color: Colors.white,
                                  fontWeight: FontWeight.w800,
                                  fontSize: 16,
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 12),
                          Wrap(
                            spacing: 10,
                            runSpacing: 8,
                            children: [
                              _CaregiverHeroStat(
                                label: 'Linked Patients',
                                value: dash.patients.length,
                              ),
                              _CaregiverHeroStat(
                                label: 'Low Stock Alerts',
                                value: totalLowStock,
                              ),
                              _CaregiverHeroStat(
                                label: 'Active Holds',
                                value: totalActiveRes,
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 14),
                    ...dash.patients.asMap().entries.map((entry) {
                      final idx = entry.key;
                      final p = entry.value;
                      return StaggeredEntrance(
                        index: idx,
                        child: _CaregiverPatientCard(
                          overview: p,
                          onOpenPlan: () {
                            Navigator.of(context).push(
                              MaterialPageRoute(
                                builder: (_) => CaregiverPatientDetailScreen(
                                  patientId: safeInt(p['patient_id']),
                                  patientName:
                                      (p['patient_name'] ?? 'Patient')
                                          .toString(),
                                ),
                              ),
                            );
                          },
                        ),
                      );
                    }),
                    if (pendingLinks.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      Text(
                        'Other Requests',
                        style: Theme.of(context).textTheme.titleSmall?.copyWith(
                              fontWeight: FontWeight.bold,
                              color: palette.textPrimary,
                            ),
                      ),
                      const SizedBox(height: 8),
                      ...pendingLinks.map((l) {
                        final status = (l['status'] ?? '').toString();
                        return Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: ClinicalBentoCard(
                            padding: const EdgeInsets.symmetric(
                                horizontal: 14, vertical: 8),
                            child: ListTile(
                              contentPadding: EdgeInsets.zero,
                              title: Text(
                                (l['patient_name'] ?? 'Patient').toString(),
                                style: TextStyle(
                                  fontWeight: FontWeight.w700,
                                  color: palette.textPrimary,
                                ),
                              ),
                              subtitle: Text(
                                '${l['patient_email'] ?? l['patient_phone'] ?? ''}',
                                style: TextStyle(color: palette.textSecondary),
                              ),
                              trailing:
                                  StatusBadge(status: status, showPulse: true),
                            ),
                          ),
                        );
                      }),
                    ],
                  ],
                ),
              );
            },
          ),
        ),
      ),
    );
  }

  Widget _buildMobileAppView(
    BuildContext context,
    String? caregiverName,
    AsyncValue<CaregiverDashboardData> asyncDash,
    ClinicalPalette palette,
  ) {
    final dash = asyncDash.valueOrNull;
    final firstPatient =
        (dash != null && dash.patients.isNotEmpty) ? dash.patients.first : null;
    final adherenceMap = firstPatient != null
        ? Map<String, dynamic>.from(firstPatient['adherence'] ?? const {})
        : const <String, dynamic>{};
    final pct = (adherenceMap['adherence_percent'] as num?) ?? 100;
    final firstPatientName =
        (firstPatient?['patient_name'] ?? 'Family Heartbeat').toString();
    final todayDosesCount = firstPatient != null
        ? List.from(firstPatient['today_doses'] ?? const []).length
        : 0;

    return Scaffold(
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _requestLink,
        icon: const Icon(Icons.person_add),
        label: const Text('Link Patient'),
      ),
      body: RefreshIndicator(
        onRefresh: _manualRefresh,
        child: CustomScrollView(
          slivers: [
            PocketHeroSliver(
              title: 'Family Heartbeat',
              subtitle: 'Live caregiver care sync • 12s',
              expandedHeight: 244,
              actions: [
                IconButton(
                  tooltip: 'Refresh',
                  icon: const Icon(Icons.refresh_rounded, color: Colors.white),
                  onPressed: _manualRefresh,
                ),
                IconButton(
                  tooltip: 'Toggle Theme',
                  icon: Icon(
                    palette.isDark
                        ? Icons.light_mode_rounded
                        : Icons.dark_mode_rounded,
                    color: Colors.white,
                  ),
                  onPressed: () =>
                      ref.read(themeModeProvider.notifier).toggle(),
                ),
                IconButton(
                  tooltip: 'Account & Info',
                  icon: const Icon(Icons.info_outline_rounded,
                      color: Colors.white),
                  onPressed: () => showPocketInfoSheet(
                    context,
                    roleLabel: 'Caregiver Portal',
                    userName: caregiverName,
                    onSignOut: () => ref.read(authProvider.notifier).logout(),
                  ),
                ),
              ],
              expandedBody: Column(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  Row(
                    children: [
                      Container(
                        width: 54,
                        height: 54,
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          color: Colors.white.withAlpha(36),
                          border: Border.all(
                            color: const Color(0xFF2DD4BF),
                            width: 2.2,
                          ),
                        ),
                        child: Center(
                          child: Text(
                            firstPatientName.isNotEmpty
                                ? firstPatientName[0].toUpperCase()
                                : 'F',
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 22,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: PulseOrbHero(
                          percent: pct,
                          nextDoseLabel: firstPatient != null
                              ? '$firstPatientName • $todayDosesCount dose(s) today'
                              : 'Link a patient to monitor adherence & stock',
                          pendingDoses: todayDosesCount,
                          size: 86,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            SliverToBoxAdapter(
              child: CurvedSheetContainer(
                overlapHero: true,
                padding: const EdgeInsets.fromLTRB(16, 18, 16, 110),
                child: asyncDash.when(
                  loading: () => const Column(
                    children: [
                      PharmacySkeletonCard(),
                      PharmacySkeletonCard(),
                    ],
                  ),
                  error: (e, _) => ErrorView(
                    message:
                        ref.read(apiClientProvider).normalizeError(e).message,
                    onRetry: _manualRefresh,
                  ),
                  data: (dash) {
                    final pendingLinks = dash.links
                        .where((l) => l['status'] != 'APPROVED')
                        .toList();

                    if (dash.patients.isEmpty && pendingLinks.isEmpty) {
                      return const Padding(
                        padding: EdgeInsets.symmetric(vertical: 42),
                        child: EmptyView(
                          icon: Icons.favorite_border,
                          title: 'No linked patients yet',
                          subtitle:
                              'Tap "Link Patient" to request access to a patient\'s dose & stock plan.',
                        ),
                      );
                    }

                    final allActiveHolds = <Map<String, dynamic>>[];
                    for (final p in dash.patients) {
                      final resList = List<Map<String, dynamic>>.from(
                        p['active_reservations'] ?? const [],
                      );
                      for (final r in resList) {
                        allActiveHolds.add({
                          ...r,
                          'patient_name': p['patient_name'],
                        });
                      }
                    }

                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        ...dash.patients.asMap().entries.map((entry) {
                          final idx = entry.key;
                          final p = entry.value;
                          return StaggeredEntrance(
                            index: idx,
                            child: _CaregiverPatientCard(
                              overview: p,
                              onOpenPlan: () {
                                Navigator.of(context).push(
                                  MaterialPageRoute(
                                    builder: (_) =>
                                        CaregiverPatientDetailScreen(
                                      patientId: safeInt(p['patient_id']),
                                      patientName:
                                          (p['patient_name'] ?? 'Patient')
                                              .toString(),
                                    ),
                                  ),
                                );
                              },
                            ),
                          );
                        }),
                        if (allActiveHolds.isNotEmpty) ...[
                          const SizedBox(height: 8),
                          Text(
                            'Active Hold Tickets (${allActiveHolds.length})',
                            style: Theme.of(context)
                                .textTheme
                                .titleSmall
                                ?.copyWith(fontWeight: FontWeight.w800),
                          ),
                          const SizedBox(height: 8),
                          ...allActiveHolds.map(
                            (r) => PharmacyTicketCard(
                              header: Row(
                                children: [
                                  Expanded(
                                    child: Text(
                                      '${r['brand_name']} × ${r['quantity']}',
                                      style: TextStyle(
                                        fontWeight: FontWeight.w800,
                                        color: palette.textPrimary,
                                      ),
                                    ),
                                  ),
                                  StatusBadge(
                                    status: (r['status'] ?? '').toString(),
                                    showPulse: true,
                                  ),
                                ],
                              ),
                              footer: Text(
                                '${r['patient_name']} • ${r['pharmacy_name']}',
                                style: TextStyle(
                                  fontSize: 12.5,
                                  color: palette.textSecondary,
                                ),
                              ),
                            ),
                          ),
                        ],
                        if (pendingLinks.isNotEmpty) ...[
                          const SizedBox(height: 8),
                          Text(
                            'Other Link Requests',
                            style: Theme.of(context)
                                .textTheme
                                .titleSmall
                                ?.copyWith(fontWeight: FontWeight.w800),
                          ),
                          const SizedBox(height: 8),
                          ...pendingLinks.map((l) {
                            final status = (l['status'] ?? '').toString();
                            return ClinicalBentoCard(
                              margin: const EdgeInsets.only(bottom: 8),
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 14, vertical: 8),
                              child: ListTile(
                                contentPadding: EdgeInsets.zero,
                                title: Text(
                                  (l['patient_name'] ?? 'Patient').toString(),
                                  style: const TextStyle(
                                      fontWeight: FontWeight.w700),
                                ),
                                subtitle: Text(
                                  '${l['patient_email'] ?? l['patient_phone'] ?? ''}',
                                ),
                                trailing: StatusBadge(
                                    status: status, showPulse: true),
                              ),
                            );
                          }),
                        ],
                      ],
                    );
                  },
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _CaregiverHeroStat extends StatelessWidget {
  final String label;
  final int value;

  const _CaregiverHeroStat({required this.label, required this.value});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
      decoration: BoxDecoration(
        color: Colors.white.withAlpha(30),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: Colors.white.withAlpha(45)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          AnimatedCountText(
            value: value,
            style: const TextStyle(
              color: Colors.white,
              fontWeight: FontWeight.w800,
              fontSize: 16,
            ),
          ),
          const SizedBox(width: 8),
          Text(
            label,
            style: const TextStyle(
              color: Colors.white70,
              fontSize: 12,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

class _CaregiverPatientCard extends StatelessWidget {
  final Map<String, dynamic> overview;
  final VoidCallback onOpenPlan;

  const _CaregiverPatientCard({
    required this.overview,
    required this.onOpenPlan,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final adherence =
        Map<String, dynamic>.from(overview['adherence'] ?? const {});
    final pct = (adherence['adherence_percent'] as num?) ?? 100;
    final taken = (adherence['taken_count'] as num?) ?? 0;
    final total = (adherence['total_doses'] as num?) ?? 0;
    final todayDoses =
        List<Map<String, dynamic>>.from(overview['today_doses'] ?? const []);
    final lowStock = List<Map<String, dynamic>>.from(
        overview['low_stock_warnings'] ?? const []);
    final activeRes = List<Map<String, dynamic>>.from(
        overview['active_reservations'] ?? const []);

    return TactilePressCard(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(16),
      onTap: onOpenPlan,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              AnimatedAdherenceRing(percent: pct, size: 68),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      (overview['patient_name'] ?? 'Patient').toString(),
                      style: TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 17,
                        color: palette.primary,
                      ),
                    ),
                    Text(
                      '${overview['patient_email'] ?? overview['patient_phone'] ?? ''}',
                      style: TextStyle(
                        fontSize: 12,
                        color: palette.textSecondary,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'Today Doses: ${todayDoses.length} • 30d Taken: $taken/$total',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: palette.textPrimary,
                      ),
                    ),
                  ],
                ),
              ),
              Icon(Icons.chevron_right, color: palette.primary),
            ],
          ),
          if (lowStock.isNotEmpty) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(
                color: palette.coral.withAlpha(26),
                borderRadius: BorderRadius.circular(14),
              ),
              child: Row(
                children: [
                  Icon(Icons.warning_amber_rounded,
                      size: 18, color: palette.coral),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Low stock: ${lowStock.map((m) => '${m['display_name']} (${m['stock_qty']}u)').join(', ')}',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: palette.coral,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
          if (activeRes.isNotEmpty) ...[
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(
                color: palette.mintSurface,
                borderRadius: BorderRadius.circular(14),
              ),
              child: Row(
                children: [
                  Icon(Icons.bookmark_added_outlined,
                      size: 18, color: palette.primary),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Active Reservations (${activeRes.length}): ${activeRes.map((r) => '${r['brand_name']} ×${r['quantity']} at ${r['pharmacy_name']}').join('; ')}',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: palette.primary,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class CaregiverPatientDetailScreen extends ConsumerWidget {
  final int patientId;
  final String patientName;

  const CaregiverPatientDetailScreen({
    super.key,
    required this.patientId,
    required this.patientName,
  });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final asyncDash = ref.watch(caregiverDashboardProvider);
    final palette = ClinicalPalette.of(context);
    final overview = asyncDash.valueOrNull?.patients
        .where((p) => p['patient_id'] == patientId)
        .cast<Map<String, dynamic>?>()
        .firstWhere((_) => true, orElse: () => null);
    final activeRes = List<Map<String, dynamic>>.from(
        overview?['active_reservations'] ?? const []);

    return Scaffold(
      appBar: AppBar(
        title: Text('$patientName — Care Plan'),
        actions: [
          const ThemeModeToggleButton(),
          IconButton(
            tooltip: 'About & Legal',
            icon: const Icon(Icons.info_outline_rounded),
            onPressed: () => showLegalAboutDialog(context),
          ),
          IconButton(
            tooltip: 'Refresh Patient Plan',
            icon: const Icon(Icons.refresh),
            onPressed: () {
              ref
                  .read(patientRemindersProvider(patientId).notifier)
                  .refresh(silent: false);
              ref.read(caregiverDashboardProvider.notifier).refresh(silent: true);
            },
          ),
        ],
      ),
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 1200),
          child: Column(
            children: [
              if (activeRes.isNotEmpty)
                Container(
                  width: double.infinity,
                  margin: const EdgeInsets.fromLTRB(16, 8, 16, 4),
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: palette.mintSurface,
                    borderRadius: BorderRadius.circular(18),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Active Pharmacy Reservations',
                        style: TextStyle(
                          fontWeight: FontWeight.bold,
                          fontSize: 13,
                          color: palette.primary,
                        ),
                      ),
                      const SizedBox(height: 4),
                      ...activeRes.map(
                        (r) => Text(
                          '• ${r['brand_name']} × ${r['quantity']} (${r['status']}) at ${r['pharmacy_name']}',
                          style: TextStyle(
                            fontSize: 12,
                            color: palette.textPrimary,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              Expanded(
                child: PatientRemindersScreen(patientIdForCaregiver: patientId),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
