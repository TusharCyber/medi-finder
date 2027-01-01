import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_client.dart';
import '../../core/providers/role_sync_providers.dart';
import '../../core/theme/app_theme.dart';
import '../../core/utils/json_parse.dart';
import '../../core/widgets/botanical_motion.dart';
import '../../core/widgets/common_widgets.dart';
import '../../core/widgets/live_polling_mixin.dart';
import '../../core/widgets/pocket_apothecary_kit.dart';
import '../auth/auth_provider.dart';
import '../auth/logout_dialog.dart';

class PatientRemindersScreen extends ConsumerStatefulWidget {
  final int? patientIdForCaregiver;
  const PatientRemindersScreen({super.key, this.patientIdForCaregiver});

  @override
  ConsumerState<PatientRemindersScreen> createState() =>
      _PatientRemindersScreenState();
}

class _PatientRemindersScreenState
    extends ConsumerState<PatientRemindersScreen> with LivePollingMixin {
  final Set<int> _markingTakenIds = {};
  final SuccessBurstController _burstCtrl = SuccessBurstController();
  int _mobileSubTab = 0; // 0 = Today's Doses, 1 = Home Cabinet
  String _slotFilter = 'ALL'; // ALL, MORNING, AFTERNOON, NIGHT

  @override
  void initState() {
    super.initState();
    Future.microtask(
      () => ref
          .read(patientRemindersProvider(widget.patientIdForCaregiver).notifier)
          .refresh(silent: false),
    );
    startLivePolling();
  }

  @override
  void dispose() {
    _burstCtrl.dispose();
    stopLivePolling();
    super.dispose();
  }

  @override
  Future<void> onLivePoll() => ref
      .read(patientRemindersProvider(widget.patientIdForCaregiver).notifier)
      .refresh(silent: true);

  Future<void> _fetchAll({bool showSkeleton = true}) => ref
      .read(patientRemindersProvider(widget.patientIdForCaregiver).notifier)
      .refresh(silent: !showSkeleton);

  Future<void> _markDose(int logId, String status) async {
    if (status == 'TAKEN') {
      setState(() => _markingTakenIds.add(logId));
    }
    try {
      await ref.read(apiClientProvider).dio.patch(
        '/reminders/doses/$logId',
        data: {'status': status},
      );
      await _fetchAll(showSkeleton: false);

      final latest = ref
          .read(patientRemindersProvider(widget.patientIdForCaregiver))
          .valueOrNull;
      if (status == 'TAKEN' && latest != null) {
        final pendingLeft = latest.doses
            .where((d) => (d['status'] ?? 'PENDING') == 'PENDING')
            .length;
        final pct = (latest.adherence['adherence_percent'] as num?) ?? 0;
        if (pendingLeft == 0 || pct >= 100) {
          _burstCtrl.trigger();
        }
      }

      if (widget.patientIdForCaregiver != null) {
        ref.read(caregiverDashboardProvider.notifier).refresh(silent: true);
      }
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(err.message)));
      }
    } finally {
      if (mounted) {
        setState(() => _markingTakenIds.remove(logId));
      }
    }
  }

  Future<void> _deletePatientMed(int patientMedId) async {
    try {
      await ref
          .read(apiClientProvider)
          .dio
          .delete('/reminders/medicines/$patientMedId');
      await _fetchAll(showSkeleton: false);
      if (widget.patientIdForCaregiver != null) {
        ref.read(caregiverDashboardProvider.notifier).refresh(silent: true);
      }
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(err.message)));
      }
    }
  }

  Future<void> _openAddMedicineDialog() async {
    final api = ref.read(apiClientProvider);
    List<Map<String, dynamic>> catalogue = [];
    try {
      final res = await api.dio.get('/medicines');
      catalogue = List<Map<String, dynamic>>.from(res.data['medicines'] ?? []);
    } catch (_) {}

    if (!mounted) return;
    final created = await showDialog<bool>(
      context: context,
      builder: (ctx) => _AddPatientMedicineDialog(
        catalogue: catalogue,
        patientId: widget.patientIdForCaregiver,
      ),
    );
    if (created == true) {
      await _fetchAll(showSkeleton: false);
      if (widget.patientIdForCaregiver != null) {
        ref.read(caregiverDashboardProvider.notifier).refresh(silent: true);
      }
    }
  }

  String _doseSlot(String scheduledIso) {
    final hhStr = scheduledIso.length >= 13
        ? scheduledIso.substring(11, 13)
        : '08';
    final hh = int.tryParse(hhStr) ?? 8;
    if (hh >= 4 && hh < 12) return 'MORNING';
    if (hh >= 12 && hh < 17) return 'AFTERNOON';
    return 'NIGHT';
  }

  String _nextDoseSummary(List<Map<String, dynamic>> doses) {
    for (final d in doses) {
      if ((d['status'] ?? 'PENDING') == 'PENDING') {
        final scheduled = (d['scheduled_for'] ?? '').toString();
        final hhmm =
            scheduled.length >= 16 ? scheduled.substring(11, 16) : scheduled;
        return 'Next: ${d['medicine_name']} at $hhmm UTC';
      }
    }
    return doses.isEmpty
        ? 'Add a medicine to schedule daily doses'
        : 'Today\'s dose routine is 100% complete';
  }

  @override
  Widget build(BuildContext context) {
    final asyncData =
        ref.watch(patientRemindersProvider(widget.patientIdForCaregiver));
    final palette = ClinicalPalette.of(context);
    final isMobileApp = isAppExperience(context);

    if (isMobileApp) {
      return SuccessBurstOverlay(
        controller: _burstCtrl,
        child: asyncData.when(
          loading: () => const SkeletonListView(itemCount: 4),
          error: (e, _) => ErrorView(
            message: ref.read(apiClientProvider).normalizeError(e).message,
            onRetry: () => _fetchAll(showSkeleton: true),
          ),
          data: (data) => _buildMobileAppView(context, data, palette),
        ),
      );
    }

    return SuccessBurstOverlay(
      controller: _burstCtrl,
      child: asyncData.when(
        loading: () => const SkeletonListView(itemCount: 4),
        error: (e, _) => ErrorView(
          message: ref.read(apiClientProvider).normalizeError(e).message,
          onRetry: () => _fetchAll(showSkeleton: true),
        ),
        data: (data) => DefaultTabController(
          length: 2,
          child: Scaffold(
            floatingActionButton: FloatingActionButton.extended(
              onPressed: _openAddMedicineDialog,
              icon: const Icon(Icons.add_rounded),
              label: const Text('Add Medicine'),
            ),
            body: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 6, 8, 0),
                  child: Row(
                    children: [
                      Expanded(
                        child: TabBar(
                          indicatorColor: palette.primary,
                          labelColor: palette.primary,
                          unselectedLabelColor: palette.textSecondary,
                          tabs: const [
                            Tab(text: "Today's Doses"),
                            Tab(text: 'Home Cabinet'),
                          ],
                        ),
                      ),
                      IconButton(
                        tooltip: 'Refresh Reminders',
                        icon:
                            Icon(Icons.refresh_rounded, color: palette.primary),
                        onPressed: () => _fetchAll(showSkeleton: false),
                      ),
                    ],
                  ),
                ),
                Expanded(
                  child: TabBarView(
                    children: [
                      _buildDosesTab(data, palette),
                      _buildMedicinesTab(data, palette),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildMobileAppView(
    BuildContext context,
    PatientRemindersData data,
    ClinicalPalette palette,
  ) {
    final rawPct = data.adherence['adherence_percent'];
    final num adherencePct = rawPct is num ? rawPct : 100;
    final doses = data.doses;
    final pendingCount =
        doses.where((d) => (d['status'] ?? 'PENDING') == 'PENDING').length;
    final user = ref.watch(authProvider).user;
    final disableAnim = MediaQuery.disableAnimationsOf(context);
    final isCaregiverView = widget.patientIdForCaregiver != null;

    final filteredDoses = _slotFilter == 'ALL'
        ? doses
        : doses
            .where(
              (d) => _doseSlot((d['scheduled_for'] ?? '').toString()) == _slotFilter,
            )
            .toList();

    Widget buildSlotChip(String value, String label, IconData icon) {
      final selected = _slotFilter == value;
      return Padding(
        padding: const EdgeInsets.only(right: 8),
        child: ChoiceChip(
          selected: selected,
          onSelected: (_) => setState(() => _slotFilter = value),
          avatar: Icon(
            icon,
            size: 16,
            color: selected
                ? (palette.isDark ? const Color(0xFF07211D) : Colors.white)
                : palette.primary,
          ),
          label: Text(label),
          selectedColor: palette.primary,
          backgroundColor: palette.card,
          labelStyle: TextStyle(
            fontWeight: FontWeight.w700,
            fontSize: 12,
            color: selected
                ? (palette.isDark ? const Color(0xFF07211D) : Colors.white)
                : palette.textPrimary,
          ),
        ),
      );
    }

    final sheetBody = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Container(
                padding: const EdgeInsets.all(4),
                decoration: BoxDecoration(
                  color: palette.card,
                  borderRadius: BorderRadius.circular(20),
                  border: Border.all(color: palette.cardBorder),
                ),
                child: Row(
                  children: [
                    _MobileSubTabButton(
                      label: "Today's Doses",
                      selected: _mobileSubTab == 0,
                      onTap: () => setState(() => _mobileSubTab = 0),
                    ),
                    _MobileSubTabButton(
                      label: 'Home Cabinet (${data.medicines.length})',
                      selected: _mobileSubTab == 1,
                      onTap: () => setState(() => _mobileSubTab = 1),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(width: 8),
            FloatingActionButton.small(
              heroTag: 'mobile_add_med_${widget.patientIdForCaregiver ?? 0}',
              tooltip: 'Add Medicine',
              onPressed: _openAddMedicineDialog,
              child: const Icon(Icons.add_rounded),
            ),
          ],
        ),
        const SizedBox(height: 12),
        if (_mobileSubTab == 0) ...[
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: [
                buildSlotChip('ALL', 'All (${doses.length})', Icons.schedule),
                buildSlotChip(
                    'MORNING', 'Morning', Icons.wb_sunny_outlined),
                buildSlotChip(
                    'AFTERNOON', 'Afternoon', Icons.light_mode_outlined),
                buildSlotChip(
                    'NIGHT', 'Night', Icons.nightlight_outlined),
              ],
            ),
          ),
          const SizedBox(height: 12),
          if (filteredDoses.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 36),
              child: EmptyView(
                icon: Icons.alarm_off_rounded,
                title: 'No doses in this time slot',
                subtitle: 'Switch slots above or tap + to add a schedule.',
              ),
            )
          else
            ...filteredDoses.asMap().entries.map((entry) {
              final idx = entry.key;
              final d = entry.value;
              final logId = safeInt(d['log_id']);
              final scheduled = (d['scheduled_for'] ?? '').toString();
              final hhmm = scheduled.length >= 16
                  ? scheduled.substring(11, 16)
                  : scheduled;
              final status = (d['status'] ?? 'PENDING').toString();
              final isMarkingTaken = _markingTakenIds.contains(logId);
              final showFilledCheck = status == 'TAKEN' || isMarkingTaken;
              final canSwipe = status == 'PENDING' && !isMarkingTaken;

              return StaggeredEntrance(
                index: idx,
                child: SwipeToTakeTile(
                  tileKey: 'swipe_dose_$logId',
                  canSwipe: canSwipe,
                  onSwipeTake: () => _markDose(logId, 'TAKEN'),
                  child: ClinicalBentoCard(
                    margin: const EdgeInsets.only(bottom: 10),
                    padding: const EdgeInsets.symmetric(
                        horizontal: 14, vertical: 12),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                '${d['medicine_name']} • $hhmm UTC',
                                style: const TextStyle(
                                  fontWeight: FontWeight.bold,
                                  fontSize: 15,
                                ),
                              ),
                              const SizedBox(height: 3),
                              Text(
                                canSwipe
                                    ? '${d['dosage_instructions']} • Swipe right to take'
                                    : '${d['dosage_instructions']}',
                                style: TextStyle(
                                  fontSize: 12.5,
                                  color: palette.textSecondary,
                                ),
                              ),
                            ],
                          ),
                        ),
                        if (canSwipe)
                          Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              GestureDetector(
                                onTap: () => _markDose(logId, 'TAKEN'),
                                child: Tooltip(
                                  message: 'Mark Taken',
                                  child: AnimatedContainer(
                                    duration: disableAnim
                                        ? Duration.zero
                                        : const Duration(milliseconds: 220),
                                    width: 38,
                                    height: 38,
                                    decoration: BoxDecoration(
                                      color: palette.mintSurface,
                                      shape: BoxShape.circle,
                                      border: Border.all(
                                        color: palette.primary,
                                        width: 1.5,
                                      ),
                                    ),
                                    child: Icon(
                                      Icons.check_rounded,
                                      size: 20,
                                      color: palette.primary,
                                    ),
                                  ),
                                ),
                              ),
                              IconButton(
                                tooltip: 'Skip',
                                icon: Icon(
                                  Icons.cancel_outlined,
                                  color: palette.coral,
                                ),
                                onPressed: () => _markDose(logId, 'SKIPPED'),
                              ),
                            ],
                          )
                        else if (showFilledCheck)
                          AnimatedScale(
                            scale: isMarkingTaken ? 1.15 : 1.0,
                            duration: disableAnim
                                ? Duration.zero
                                : const Duration(milliseconds: 220),
                            curve: Curves.easeOutBack,
                            child: Container(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 12, vertical: 6),
                              decoration: BoxDecoration(
                                gradient: LinearGradient(
                                  colors: [
                                    palette.primary,
                                    palette.primaryGradientEnd
                                  ],
                                ),
                                borderRadius: BorderRadius.circular(14),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(
                                    Icons.check_circle_rounded,
                                    size: 15,
                                    color: palette.isDark
                                        ? const Color(0xFF07211D)
                                        : Colors.white,
                                  ),
                                  const SizedBox(width: 4),
                                  Text(
                                    'TAKEN',
                                    style: TextStyle(
                                      color: palette.isDark
                                          ? const Color(0xFF07211D)
                                          : Colors.white,
                                      fontWeight: FontWeight.bold,
                                      fontSize: 12,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          )
                        else
                          StatusBadge(status: status),
                      ],
                    ),
                  ),
                ),
              );
            }),
        ] else ...[
          if (data.medicines.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 36),
              child: EmptyView(
                icon: Icons.medication_liquid_rounded,
                title: 'No home medicines tracked',
                subtitle:
                    'Tap + to track pill balances, schedules, and expiry dates.',
              ),
            )
          else
            ...data.medicines.asMap().entries.map((entry) {
              final i = entry.key;
              final m = entry.value;
              final times = List<String>.from(m['schedule_times'] ?? []);
              final expStr = m['expiry_date']?.toString().split('T').first;
              final isExpiringSoon = _isWithin30Days(expStr);
              final stockQty = (m['stock_qty'] as num?)?.toInt() ?? 0;
              final isLowStock = m['is_low_stock'] == true || stockQty <= 5;

              return StaggeredEntrance(
                index: i,
                child: ClinicalBentoCard(
                  margin: const EdgeInsets.only(bottom: 10),
                  padding: const EdgeInsets.fromLTRB(16, 14, 8, 14),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    (m['display_name'] ?? 'Medicine')
                                        .toString(),
                                    style: const TextStyle(
                                        fontWeight: FontWeight.bold,
                                        fontSize: 15),
                                  ),
                                ),
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 10, vertical: 4),
                                  decoration: BoxDecoration(
                                    color: isLowStock
                                        ? palette.coral.withAlpha(32)
                                        : palette.mintSurface,
                                    borderRadius: BorderRadius.circular(12),
                                  ),
                                  child: AnimatedCountText(
                                    value: stockQty,
                                    prefix: isLowStock ? 'Low: ' : '',
                                    suffix: isLowStock ? ' left' : ' units',
                                    style: TextStyle(
                                      color: isLowStock
                                          ? palette.coral
                                          : palette.primary,
                                      fontWeight: FontWeight.bold,
                                      fontSize: 11,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 4),
                            Text(
                              '${m['dosage_instructions']}',
                              style: TextStyle(color: palette.textSecondary),
                            ),
                            if (times.isNotEmpty)
                              Text(
                                'Times: ${times.join(', ')} UTC',
                                style: TextStyle(
                                    fontSize: 12, color: palette.textSecondary),
                              ),
                            if (expStr != null)
                              Text(
                                isExpiringSoon
                                    ? 'Expires: $expStr (Within 30 days!)'
                                    : 'Expires: $expStr',
                                style: TextStyle(
                                  fontSize: 12,
                                  color: isExpiringSoon
                                      ? palette.coral
                                      : palette.textSecondary,
                                  fontWeight: isExpiringSoon
                                      ? FontWeight.bold
                                      : FontWeight.normal,
                                ),
                              ),
                          ],
                        ),
                      ),
                      IconButton(
                        icon: Icon(Icons.delete_outline,
                            color: palette.textSecondary),
                        onPressed: () =>
                            _deletePatientMed(safeInt(m['patient_med_id'])),
                      ),
                    ],
                  ),
                ),
              );
            }),
        ],
      ],
    );

    if (isCaregiverView) {
      return RefreshIndicator(
        onRefresh: () => _fetchAll(showSkeleton: false),
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 32),
          children: [
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  colors: [palette.primary, palette.primaryGradientEnd],
                ),
                borderRadius: BorderRadius.circular(24),
              ),
              child: PulseOrbHero(
                percent: adherencePct,
                nextDoseLabel: _nextDoseSummary(doses),
                pendingDoses: pendingCount,
                size: 96,
              ),
            ),
            const SizedBox(height: 14),
            sheetBody,
          ],
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: () => _fetchAll(showSkeleton: false),
      child: CustomScrollView(
        slivers: [
          PocketHeroSliver(
            title: 'Daily Care',
            subtitle: 'Adherence & Home Cabinet',
            expandedHeight: 236,
            actions: [
              IconButton(
                tooltip: 'Refresh',
                icon: const Icon(Icons.refresh_rounded, color: Colors.white),
                onPressed: () => _fetchAll(showSkeleton: false),
              ),
              IconButton(
                tooltip: 'Toggle Theme',
                icon: Icon(
                  palette.isDark
                      ? Icons.light_mode_rounded
                      : Icons.dark_mode_rounded,
                  color: Colors.white,
                ),
                onPressed: () => ref.read(themeModeProvider.notifier).toggle(),
              ),
              IconButton(
                tooltip: 'Account & Info',
                icon:
                    const Icon(Icons.info_outline_rounded, color: Colors.white),
                onPressed: () => showPocketInfoSheet(
                  context,
                  roleLabel: 'Patient Portal',
                  userName: user?.fullName,
                  onSignOut: () => confirmAndLogoutPatient(context, ref),
                ),
              ),
            ],
            expandedBody: Column(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                PulseOrbHero(
                  percent: adherencePct,
                  nextDoseLabel: _nextDoseSummary(doses),
                  pendingDoses: pendingCount,
                  size: 102,
                ),
              ],
            ),
          ),
          SliverToBoxAdapter(
            child: CurvedSheetContainer(
              overlapHero: true,
              padding: const EdgeInsets.fromLTRB(16, 18, 16, 110),
              child: sheetBody,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildDosesTab(PatientRemindersData data, ClinicalPalette palette) {
    final rawPct = data.adherence['adherence_percent'];
    final num adherencePct = rawPct is num ? rawPct : 100;
    final taken = (data.adherence['taken_count'] as num?) ?? 0;
    final skipped = (data.adherence['skipped_count'] as num?) ?? 0;
    final disableAnim = MediaQuery.disableAnimationsOf(context);
    final doses = data.doses;
    final pendingCount =
        doses.where((d) => (d['status'] ?? 'PENDING') == 'PENDING').length;

    return RefreshIndicator(
      onRefresh: () => _fetchAll(showSkeleton: false),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 88),
        children: [
          StaggeredEntrance(
            index: 0,
            child: AuroraHeaderBanner(
              padding: const EdgeInsets.all(18),
              borderRadius: BorderRadius.circular(22),
              child: Row(
                children: [
                  AnimatedAdherenceRing(percent: adherencePct, size: 80),
                  const SizedBox(width: 16),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                '30-Day Adherence',
                                style: TextStyle(
                                  fontWeight: FontWeight.bold,
                                  fontSize: 16,
                                  color: palette.primary,
                                ),
                              ),
                            ),
                            Container(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 10, vertical: 4),
                              decoration: BoxDecoration(
                                color: palette.card.withAlpha(220),
                                borderRadius: BorderRadius.circular(14),
                              ),
                              child: AnimatedCountText(
                                value: pendingCount,
                                suffix: ' due',
                                style: TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.bold,
                                  color: pendingCount > 0
                                      ? palette.coral
                                      : palette.primary,
                                ),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 6),
                        Row(
                          children: [
                            AnimatedCountText(
                              value: taken,
                              prefix: 'Taken: ',
                              style: TextStyle(
                                color: palette.textPrimary,
                                fontWeight: FontWeight.w600,
                                fontSize: 13,
                              ),
                            ),
                            const SizedBox(width: 12),
                            AnimatedCountText(
                              value: skipped,
                              prefix: 'Skipped: ',
                              style: TextStyle(
                                color: palette.textSecondary,
                                fontWeight: FontWeight.w600,
                                fontSize: 13,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 4),
                        Text(
                          adherencePct >= 80
                              ? 'Steady routine — keep it up'
                              : 'Stay consistent with scheduled doses',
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
            ),
          ),
          const SizedBox(height: 14),
          if (doses.isEmpty)
            const Padding(
              padding: EdgeInsets.only(top: 32),
              child: EmptyView(
                icon: Icons.alarm_off_rounded,
                title: 'No scheduled doses today',
                subtitle: 'Tap "Add Medicine" to set dose reminder times.',
              ),
            )
          else
            ...doses.asMap().entries.map((entry) {
              final idx = entry.key;
              final d = entry.value;
              final logId = safeInt(d['log_id']);
              final scheduled = (d['scheduled_for'] ?? '').toString();
              final hhmm = scheduled.length >= 16
                  ? scheduled.substring(11, 16)
                  : scheduled;
              final status = (d['status'] ?? 'PENDING').toString();
              final isMarkingTaken = _markingTakenIds.contains(logId);
              final showFilledCheck = status == 'TAKEN' || isMarkingTaken;

              return StaggeredEntrance(
                index: idx + 1,
                child: ClinicalBentoCard(
                  margin: const EdgeInsets.only(bottom: 10),
                  padding:
                      const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '${d['medicine_name']} • $hhmm UTC',
                              style: const TextStyle(
                                fontWeight: FontWeight.bold,
                                fontSize: 15,
                              ),
                            ),
                            const SizedBox(height: 3),
                            Text(
                              '${d['dosage_instructions']}',
                              style: TextStyle(
                                fontSize: 13,
                                color: palette.textSecondary,
                              ),
                            ),
                          ],
                        ),
                      ),
                      if (status == 'PENDING' && !isMarkingTaken)
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            GestureDetector(
                              onTap: () => _markDose(logId, 'TAKEN'),
                              child: Tooltip(
                                message: 'Mark Taken',
                                child: AnimatedContainer(
                                  duration: disableAnim
                                      ? Duration.zero
                                      : const Duration(milliseconds: 220),
                                  width: 36,
                                  height: 36,
                                  decoration: BoxDecoration(
                                    color: palette.mintSurface,
                                    shape: BoxShape.circle,
                                    border: Border.all(
                                      color: palette.primary,
                                      width: 1.5,
                                    ),
                                  ),
                                  child: Icon(
                                    Icons.check_rounded,
                                    size: 19,
                                    color: palette.primary,
                                  ),
                                ),
                              ),
                            ),
                            IconButton(
                              tooltip: 'Skip',
                              icon: Icon(
                                Icons.cancel_outlined,
                                color: palette.coral,
                              ),
                              onPressed: () => _markDose(logId, 'SKIPPED'),
                            ),
                          ],
                        )
                      else if (showFilledCheck)
                        AnimatedScale(
                          scale: isMarkingTaken ? 1.15 : 1.0,
                          duration: disableAnim
                              ? Duration.zero
                              : const Duration(milliseconds: 220),
                          curve: Curves.easeOutBack,
                          child: AnimatedContainer(
                            duration: disableAnim
                                ? Duration.zero
                                : const Duration(milliseconds: 240),
                            padding: const EdgeInsets.symmetric(
                                horizontal: 12, vertical: 6),
                            decoration: BoxDecoration(
                              gradient: LinearGradient(
                                colors: [
                                  palette.primary,
                                  palette.primaryGradientEnd
                                ],
                              ),
                              borderRadius: BorderRadius.circular(14),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Icon(
                                  Icons.check_circle_rounded,
                                  size: 15,
                                  color: palette.isDark
                                      ? const Color(0xFF07211D)
                                      : Colors.white,
                                ),
                                const SizedBox(width: 4),
                                Text(
                                  'TAKEN',
                                  style: TextStyle(
                                    color: palette.isDark
                                        ? const Color(0xFF07211D)
                                        : Colors.white,
                                    fontWeight: FontWeight.bold,
                                    fontSize: 12,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        )
                      else
                        StatusBadge(status: status),
                    ],
                  ),
                ),
              );
            }),
        ],
      ),
    );
  }

  Widget _buildMedicinesTab(
      PatientRemindersData data, ClinicalPalette palette) {
    final medicines = data.medicines;
    if (medicines.isEmpty) {
      return RefreshIndicator(
        onRefresh: () => _fetchAll(showSkeleton: false),
        child: ListView(
          children: const [
            SizedBox(height: 100),
            EmptyView(
              icon: Icons.medication_liquid_rounded,
              title: 'No home medicines tracked',
              subtitle:
                  'Track schedules, pill balances, and expiry dates for medicines at home.',
            ),
          ],
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: () => _fetchAll(showSkeleton: false),
      child: ListView.builder(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 88),
        itemCount: medicines.length,
        itemBuilder: (ctx, i) {
          final m = medicines[i];
          final times = List<String>.from(m['schedule_times'] ?? []);
          final expStr = m['expiry_date']?.toString().split('T').first;
          final isExpiringSoon = _isWithin30Days(expStr);
          final stockQty = (m['stock_qty'] as num?)?.toInt() ?? 0;
          final isLowStock = m['is_low_stock'] == true || stockQty <= 5;

          return StaggeredEntrance(
            index: i,
            child: ClinicalBentoCard(
              margin: const EdgeInsets.only(bottom: 10),
              padding: const EdgeInsets.fromLTRB(16, 14, 8, 14),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                (m['display_name'] ?? 'Medicine').toString(),
                                style: const TextStyle(
                                    fontWeight: FontWeight.bold, fontSize: 15),
                              ),
                            ),
                            Container(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 10, vertical: 4),
                              decoration: BoxDecoration(
                                color: isLowStock
                                    ? palette.coral.withAlpha(32)
                                    : palette.mintSurface,
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: AnimatedCountText(
                                value: stockQty,
                                prefix: isLowStock ? 'Low: ' : '',
                                suffix: isLowStock ? ' left' : ' units',
                                style: TextStyle(
                                  color: isLowStock
                                      ? palette.coral
                                      : palette.primary,
                                  fontWeight: FontWeight.bold,
                                  fontSize: 11,
                                ),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 4),
                        Text(
                          '${m['dosage_instructions']}',
                          style: TextStyle(color: palette.textSecondary),
                        ),
                        if (times.isNotEmpty)
                          Text(
                            'Times: ${times.join(', ')} UTC',
                            style: TextStyle(
                                fontSize: 12, color: palette.textSecondary),
                          ),
                        if (expStr != null)
                          Text(
                            isExpiringSoon
                                ? 'Expires: $expStr (Within 30 days!)'
                                : 'Expires: $expStr',
                            style: TextStyle(
                              fontSize: 12,
                              color: isExpiringSoon
                                  ? palette.coral
                                  : palette.textSecondary,
                              fontWeight: isExpiringSoon
                                  ? FontWeight.bold
                                  : FontWeight.normal,
                            ),
                          ),
                      ],
                    ),
                  ),
                  IconButton(
                    icon: Icon(Icons.delete_outline,
                        color: palette.textSecondary),
                    onPressed: () =>
                        _deletePatientMed(safeInt(m['patient_med_id'])),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  bool _isWithin30Days(String? isoDate) {
    if (isoDate == null) return false;
    final dt = DateTime.tryParse(isoDate);
    if (dt == null) return false;
    return dt.difference(DateTime.now()).inDays <= 30;
  }
}

class _MobileSubTabButton extends StatelessWidget {
  final String label;
  final bool selected;
  final VoidCallback onTap;

  const _MobileSubTabButton({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    return Expanded(
      child: GestureDetector(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 9),
          decoration: BoxDecoration(
            color: selected ? palette.mintSurface : Colors.transparent,
            borderRadius: BorderRadius.circular(16),
          ),
          alignment: Alignment.center,
          child: Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 12.5,
              fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
              color: selected ? palette.primary : palette.textSecondary,
            ),
          ),
        ),
      ),
    );
  }
}

class _AddPatientMedicineDialog extends ConsumerStatefulWidget {
  final List<Map<String, dynamic>> catalogue;
  final int? patientId;

  const _AddPatientMedicineDialog({
    required this.catalogue,
    this.patientId,
  });

  @override
  ConsumerState<_AddPatientMedicineDialog> createState() =>
      _AddPatientMedicineDialogState();
}

class _AddPatientMedicineDialogState
    extends ConsumerState<_AddPatientMedicineDialog> {
  int? _selectedMedId;
  final _customNameCtrl = TextEditingController();
  final _dosageCtrl = TextEditingController(text: '1 tablet after meal');
  final _qtyCtrl = TextEditingController(text: '10');
  final List<String> _times = ['08:00'];
  String? _expiryDate;
  bool _saving = false;

  @override
  void dispose() {
    _customNameCtrl.dispose();
    _dosageCtrl.dispose();
    _qtyCtrl.dispose();
    super.dispose();
  }

  Future<void> _addTime() async {
    final picked = await showTimePicker(
      context: context,
      initialTime: const TimeOfDay(hour: 20, minute: 0),
    );
    if (picked == null) return;
    final formatted =
        '${picked.hour.toString().padLeft(2, '0')}:${picked.minute.toString().padLeft(2, '0')}';
    if (!_times.contains(formatted)) {
      setState(() => _times.add(formatted));
    }
  }

  Future<void> _pickExpiry() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: DateTime.now().add(const Duration(days: 90)),
      firstDate: DateTime.now(),
      lastDate: DateTime.now().add(const Duration(days: 3650)),
    );
    if (picked != null) {
      setState(() => _expiryDate = picked.toIso8601String().substring(0, 10));
    }
  }

  Future<void> _save() async {
    if (_selectedMedId == null && _customNameCtrl.text.trim().isEmpty) {
      return;
    }
    setState(() => _saving = true);
    try {
      final qty = int.tryParse(_qtyCtrl.text.trim()) ?? 0;
      await ref.read(apiClientProvider).dio.post(
        '/reminders/medicines',
        data: {
          if (widget.patientId != null) 'patient_id': widget.patientId,
          if (_selectedMedId != null) 'medicine_id': _selectedMedId,
          if (_selectedMedId == null)
            'custom_medicine_name': _customNameCtrl.text.trim(),
          'dosage_instructions': _dosageCtrl.text.trim(),
          'schedule_times': _times,
          'stock_qty': qty < 0 ? 0 : qty,
          if (_expiryDate != null) 'expiry_date': _expiryDate,
        },
      );
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (!mounted) return;
      final err = ref.read(apiClientProvider).normalizeError(e);
      setState(() => _saving = false);
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(err.message)));
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Add Home Medicine'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            DropdownButtonFormField<int?>(
              initialValue: _selectedMedId,
              isExpanded: true,
              decoration: const InputDecoration(
                labelText: 'Catalogue Medicine (Optional)',
              ),
              items: [
                const DropdownMenuItem<int?>(
                  value: null,
                  child: Text('-- Enter Custom Name Below --'),
                ),
                ...widget.catalogue.map(
                  (m) => DropdownMenuItem<int?>(
                    value: safeInt(m['medicine_id']),
                    child: Text('${m['brand_name']} (${m['strength']})'),
                  ),
                ),
              ],
              onChanged: (v) => setState(() => _selectedMedId = v),
            ),
            if (_selectedMedId == null) ...[
              const SizedBox(height: 12),
              TextField(
                controller: _customNameCtrl,
                decoration: const InputDecoration(
                  labelText: 'Custom Medicine Name',
                ),
              ),
            ],
            const SizedBox(height: 12),
            TextField(
              controller: _dosageCtrl,
              decoration: const InputDecoration(
                labelText: 'Dosage Instructions',
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _qtyCtrl,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(
                labelText: 'Pill / Unit Balance',
              ),
            ),
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              children: [
                ..._times.map(
                  (t) => InputChip(
                    label: Text(t),
                    onDeleted: () => setState(() => _times.remove(t)),
                  ),
                ),
                ActionChip(
                  avatar: const Icon(Icons.add_alarm, size: 16),
                  label: const Text('Add Time'),
                  onPressed: _addTime,
                ),
              ],
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: Text(
                    _expiryDate == null
                        ? 'No expiry set'
                        : 'Expiry: $_expiryDate',
                  ),
                ),
                TextButton(
                  onPressed: _pickExpiry,
                  child: const Text('Pick Expiry'),
                ),
              ],
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: _saving ? null : () => Navigator.pop(context, false),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: _saving ? null : _save,
          child: const Text('Save'),
        ),
      ],
    );
  }
}
