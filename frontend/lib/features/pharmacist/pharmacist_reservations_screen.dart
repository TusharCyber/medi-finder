import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';
import '../../core/network/api_client.dart';
import '../../core/providers/role_sync_providers.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/botanical_motion.dart';
import '../../core/widgets/common_widgets.dart';
import '../../core/widgets/live_polling_mixin.dart';

class PharmacistReservationsScreen extends ConsumerStatefulWidget {
  const PharmacistReservationsScreen({super.key});

  @override
  ConsumerState<PharmacistReservationsScreen> createState() =>
      _PharmacistReservationsScreenState();
}

class _PharmacistReservationsScreenState
    extends ConsumerState<PharmacistReservationsScreen> with LivePollingMixin {
  final _burstCtrl = SuccessBurstController();

  @override
  void initState() {
    super.initState();
    Future.microtask(
      () => ref
          .read(pharmacistReservationsProvider.notifier)
          .refresh(silent: false),
    );
    startLivePolling();
  }

  @override
  void dispose() {
    stopLivePolling();
    _burstCtrl.dispose();
    super.dispose();
  }

  @override
  Future<void> onLivePoll() =>
      ref.read(pharmacistReservationsProvider.notifier).refresh(silent: true);

  Future<void> _manualRefresh() =>
      ref.read(pharmacistReservationsProvider.notifier).refresh(silent: false);

  Future<void> _action(int id, String endpoint) async {
    try {
      await ref
          .read(apiClientProvider)
          .dio
          .post('/reservations/$id/$endpoint');
      if (endpoint == 'fulfill' && mounted) {
        _burstCtrl.trigger();
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Reservation fulfilled & synced to Patient Reminders cabinet!',
            ),
          ),
        );
      }
      await ref
          .read(pharmacistReservationsProvider.notifier)
          .refresh(silent: true);
      ref.read(pharmacistInventoryProvider.notifier).refresh(silent: true);
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(err.message)));
      }
    }
  }

  Future<void> _billReservation(int reservationId) async {
    try {
      await ref.read(apiClientProvider).dio.post(
        '/bills',
        data: {
          'idempotency_key': const Uuid().v4(),
          'reservation_id': reservationId,
        },
      );
      if (mounted) {
        _burstCtrl.trigger();
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Bill created, stock deducted, & synced to Patient Reminders!',
            ),
          ),
        );
      }
      await ref
          .read(pharmacistReservationsProvider.notifier)
          .refresh(silent: true);
      ref.read(pharmacistInventoryProvider.notifier).refresh(silent: true);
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
    final asyncList = ref.watch(pharmacistReservationsProvider);
    final palette = ClinicalPalette.of(context);
    final isDesktop = MediaQuery.sizeOf(context).width >= 900;

    return SuccessBurstOverlay(
      controller: _burstCtrl,
      child: asyncList.when(
        loading: () => const SkeletonListView(itemCount: 3),
        error: (e, _) => ErrorView(
          message: ref.read(apiClientProvider).normalizeError(e).message,
          onRetry: _manualRefresh,
        ),
        data: (reservations) {
          final pendingCount =
              reservations.where((r) => r['status'] == 'PENDING').length;
          final confirmedCount =
              reservations.where((r) => r['status'] == 'CONFIRMED').length;
          final fulfilledCount = reservations
              .where((r) =>
                  r['status'] == 'FULFILLED' || r['status'] == 'COMPLETED')
              .length;

          return RefreshIndicator(
            onRefresh: _manualRefresh,
            child: ListView(
              padding: EdgeInsets.fromLTRB(16, 12, 16, isDesktop ? 32 : 112),
              children: [
                AuroraHeaderBanner(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          const LivePulseDot(color: Colors.white, size: 7),
                          const SizedBox(width: 8),
                          const Expanded(
                            child: Text(
                              'Live Incoming Holds (12s Sync)',
                              style: TextStyle(
                                color: Colors.white,
                                fontWeight: FontWeight.w800,
                                fontSize: 16,
                              ),
                            ),
                          ),
                          IconButton(
                            tooltip: 'Refresh Reservations',
                            icon:
                                const Icon(Icons.refresh, color: Colors.white),
                            onPressed: _manualRefresh,
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      Wrap(
                        spacing: 10,
                        runSpacing: 8,
                        children: [
                          _ReservationStatPill(
                            label: 'Pending',
                            value: pendingCount,
                          ),
                          _ReservationStatPill(
                            label: 'Confirmed',
                            value: confirmedCount,
                          ),
                          _ReservationStatPill(
                            label: 'Fulfilled',
                            value: fulfilledCount,
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 14),
                if (reservations.isEmpty)
                  const Padding(
                    padding: EdgeInsets.only(top: 64),
                    child: EmptyView(
                      icon: Icons.inbox_outlined,
                      title: 'No reservation requests',
                      subtitle:
                          'Incoming 2-hour patient holds will appear here.',
                    ),
                  )
                else
                  ...reservations.asMap().entries.map((entry) {
                    final i = entry.key;
                    final r = entry.value;
                    final status = (r['status'] ?? '').toString();
                    final id = r['reservation_id'] as int;

                    return StaggeredEntrance(
                      index: i,
                      child: Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: ClinicalBentoCard(
                          padding: const EdgeInsets.all(16),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Expanded(
                                    child: Text(
                                      '${r['brand_name']} (${r['strength']}) × ${r['quantity']}',
                                      style: TextStyle(
                                        fontWeight: FontWeight.w800,
                                        fontSize: 16,
                                        color: palette.textPrimary,
                                      ),
                                    ),
                                  ),
                                  StatusBadge(status: status, showPulse: true),
                                ],
                              ),
                              const SizedBox(height: 6),
                              Text(
                                'Patient: ${r['patient_name']} (${r['patient_phone'] ?? r['patient_email'] ?? ''})',
                                style: TextStyle(color: palette.textPrimary),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                'Batch: ${r['batch_number']} • ₹${r['unit_price']}',
                                style: TextStyle(
                                  fontSize: 13,
                                  color: palette.textSecondary,
                                ),
                              ),
                              const SizedBox(height: 12),
                              if (status == 'PENDING')
                                Wrap(
                                  alignment: WrapAlignment.end,
                                  spacing: 8,
                                  runSpacing: 8,
                                  children: [
                                    OutlinedButton(
                                      onPressed: () => _action(id, 'reject'),
                                      child: const Text('Reject'),
                                    ),
                                    FilledButton.tonal(
                                      onPressed: () => _action(id, 'confirm'),
                                      child: const Text('Confirm'),
                                    ),
                                    GradientActionButton(
                                      onPressed: () => _action(id, 'fulfill'),
                                      icon: const Icon(
                                          Icons.check_circle_outline),
                                      label: const Text('Fulfill Handover'),
                                      padding: const EdgeInsets.symmetric(
                                          horizontal: 16, vertical: 10),
                                    ),
                                  ],
                                )
                              else if (status == 'CONFIRMED')
                                Wrap(
                                  alignment: WrapAlignment.end,
                                  spacing: 8,
                                  runSpacing: 8,
                                  children: [
                                    OutlinedButton(
                                      onPressed: () => _action(id, 'reject'),
                                      child: const Text('Cancel'),
                                    ),
                                    FilledButton.tonalIcon(
                                      onPressed: () => _action(id, 'fulfill'),
                                      icon: const Icon(
                                          Icons.check_circle_outline,
                                          size: 18),
                                      label: const Text('Fulfill Handover'),
                                    ),
                                    GradientActionButton(
                                      onPressed: () => _billReservation(id),
                                      icon: const Icon(Icons.receipt_long),
                                      label: const Text('Bill & Complete'),
                                      padding: const EdgeInsets.symmetric(
                                          horizontal: 16, vertical: 10),
                                    ),
                                  ],
                                ),
                            ],
                          ),
                        ),
                      ),
                    );
                  }),
              ],
            ),
          );
        },
      ),
    );
  }
}

class _ReservationStatPill extends StatelessWidget {
  final String label;
  final int value;

  const _ReservationStatPill({required this.label, required this.value});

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
