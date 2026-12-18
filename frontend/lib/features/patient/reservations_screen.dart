import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_client.dart';
import '../../core/providers/role_sync_providers.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/botanical_motion.dart';
import '../../core/widgets/common_widgets.dart';
import '../../core/widgets/live_polling_mixin.dart';

class PatientReservationsScreen extends ConsumerStatefulWidget {
  const PatientReservationsScreen({super.key});

  @override
  ConsumerState<PatientReservationsScreen> createState() =>
      _PatientReservationsScreenState();
}

class _PatientReservationsScreenState
    extends ConsumerState<PatientReservationsScreen> with LivePollingMixin {
  Timer? _countdownTimer;

  @override
  void initState() {
    super.initState();
    Future.microtask(
      () => ref.read(patientReservationsProvider.notifier).refresh(silent: false),
    );
    startLivePolling();
    _countdownTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _countdownTimer?.cancel();
    stopLivePolling();
    super.dispose();
  }

  @override
  Future<void> onLivePoll() =>
      ref.read(patientReservationsProvider.notifier).refresh(silent: true);

  Future<void> _manualRefresh() =>
      ref.read(patientReservationsProvider.notifier).refresh(silent: false);

  Future<void> _cancelReservation(int reservationId) async {
    try {
      await ref
          .read(apiClientProvider)
          .dio
          .post('/reservations/$reservationId/cancel');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
              content: Text('Reservation cancelled and stock released.')),
        );
      }
      await ref
          .read(patientReservationsProvider.notifier)
          .refresh(silent: true);
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(err.message)));
      }
    }
  }

  String _formatCountdown(String expiresAtIso) {
    final expiresAt = DateTime.tryParse(expiresAtIso)?.toUtc();
    if (expiresAt == null) return '';
    final diff = expiresAt.difference(DateTime.now().toUtc());
    if (diff.isNegative) return 'Expiring soon...';
    final h = diff.inHours.toString().padLeft(2, '0');
    final m = (diff.inMinutes % 60).toString().padLeft(2, '0');
    final s = (diff.inSeconds % 60).toString().padLeft(2, '0');
    return '$h:$m:$s left';
  }

  @override
  Widget build(BuildContext context) {
    final asyncList = ref.watch(patientReservationsProvider);
    final palette = ClinicalPalette.of(context);

    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
          child: asyncList.whenOrNull(
                data: (reservations) {
                  final activeCount = reservations
                      .where((r) =>
                          r['status'] == 'PENDING' ||
                          r['status'] == 'CONFIRMED')
                      .length;
                  final fulfilledCount = reservations
                      .where((r) =>
                          r['status'] == 'FULFILLED' ||
                          r['status'] == 'COMPLETED')
                      .length;

                  return AuroraHeaderBanner(
                    padding: const EdgeInsets.symmetric(
                        horizontal: 16, vertical: 14),
                    borderRadius: BorderRadius.circular(20),
                    child: Row(
                      children: [
                        Expanded(
                          child: Row(
                            children: [
                              _KpiPill(
                                label: 'Active Holds',
                                value: activeCount,
                                color: palette.coral,
                                palette: palette,
                              ),
                              const SizedBox(width: 10),
                              _KpiPill(
                                label: 'Fulfilled',
                                value: fulfilledCount,
                                color: palette.primary,
                                palette: palette,
                              ),
                            ],
                          ),
                        ),
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            LivePulseDot(color: palette.primary, size: 6),
                            const SizedBox(width: 6),
                            Text(
                              '12s',
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w700,
                                color: palette.textSecondary,
                              ),
                            ),
                            IconButton(
                              tooltip: 'Refresh Reservations',
                              icon: Icon(Icons.refresh_rounded,
                                  color: palette.primary),
                              onPressed: _manualRefresh,
                            ),
                          ],
                        ),
                      ],
                    ),
                  );
                },
              ) ??
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(
                  children: [
                    LivePulseDot(color: palette.primary, size: 6),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Live reservation sync (12s)',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                          color: palette.textSecondary,
                        ),
                      ),
                    ),
                    IconButton(
                      tooltip: 'Refresh Reservations',
                      icon: Icon(Icons.refresh_rounded, color: palette.primary),
                      onPressed: _manualRefresh,
                    ),
                  ],
                ),
              ),
        ),
        Expanded(
          child: asyncList.when(
            loading: () => const SkeletonListView(itemCount: 3),
            error: (e, _) => ErrorView(
              message: ref.read(apiClientProvider).normalizeError(e).message,
              onRetry: _manualRefresh,
            ),
            data: (reservations) {
              if (reservations.isEmpty) {
                return RefreshIndicator(
                  onRefresh: _manualRefresh,
                  child: ListView(
                    children: const [
                      SizedBox(height: 80),
                      EmptyView(
                        icon: Icons.bookmark_border_rounded,
                        title: 'No reservations yet',
                        subtitle:
                            'Reserve available medicines from Search to hold them for 2 hours.',
                      ),
                    ],
                  ),
                );
              }

              return RefreshIndicator(
                onRefresh: _manualRefresh,
                child: ListView.builder(
                  padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
                  itemCount: reservations.length,
                  itemBuilder: (ctx, i) {
                    final r = reservations[i];
                    final status = (r['status'] ?? '').toString();
                    final isActive =
                        status == 'PENDING' || status == 'CONFIRMED';

                    return StaggeredEntrance(
                      index: i,
                      child: ClinicalBentoCard(
                        margin: const EdgeInsets.only(bottom: 12),
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    '${r['brand_name']} (${r['strength']})',
                                    style: Theme.of(context)
                                        .textTheme
                                        .titleMedium
                                        ?.copyWith(fontWeight: FontWeight.bold),
                                  ),
                                ),
                                StatusBadge(status: status, showPulse: true),
                              ],
                            ),
                            const SizedBox(height: 6),
                            Text(
                              '${r['pharmacy_name']} • ${r['pharmacy_address']}',
                              style: TextStyle(color: palette.textSecondary),
                            ),
                            const SizedBox(height: 6),
                            Text(
                              'Qty: ${r['quantity']} • Batch: ${r['batch_number']} • ₹${r['unit_price']}/unit',
                              style:
                                  const TextStyle(fontWeight: FontWeight.w600),
                            ),
                            if (status == 'FULFILLED' ||
                                status == 'COMPLETED') ...[
                              const SizedBox(height: 8),
                              Container(
                                padding: const EdgeInsets.symmetric(
                                    horizontal: 10, vertical: 6),
                                decoration: BoxDecoration(
                                  color: palette.mintSurface,
                                  borderRadius: BorderRadius.circular(12),
                                ),
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Icon(Icons.check_circle_rounded,
                                        size: 15, color: palette.primary),
                                    const SizedBox(width: 6),
                                    Text(
                                      'Added to Home Cabinet in Reminders',
                                      style: TextStyle(
                                        fontSize: 12,
                                        fontWeight: FontWeight.w600,
                                        color: palette.primary,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                            if (isActive) ...[
                              const SizedBox(height: 10),
                              Row(
                                mainAxisAlignment:
                                    MainAxisAlignment.spaceBetween,
                                children: [
                                  Container(
                                    padding: const EdgeInsets.symmetric(
                                        horizontal: 10, vertical: 5),
                                    decoration: BoxDecoration(
                                      color: palette.coral.withAlpha(28),
                                      borderRadius: BorderRadius.circular(12),
                                    ),
                                    child: Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Icon(Icons.timer_outlined,
                                            size: 16, color: palette.coral),
                                        const SizedBox(width: 6),
                                        Text(
                                          _formatCountdown(
                                              r['expires_at'].toString()),
                                          style: TextStyle(
                                            fontWeight: FontWeight.bold,
                                            fontSize: 12,
                                            color: palette.coral,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  OutlinedButton(
                                    onPressed: () => _cancelReservation(
                                        r['reservation_id'] as int),
                                    style: OutlinedButton.styleFrom(
                                      foregroundColor: palette.coral,
                                      side: BorderSide(
                                          color: palette.coral.withAlpha(110)),
                                      shape: const StadiumBorder(),
                                    ),
                                    child: const Text('Cancel Hold'),
                                  ),
                                ],
                              ),
                            ],
                          ],
                        ),
                      ),
                    );
                  },
                ),
              );
            },
          ),
        ),
      ],
    );
  }
}

class _KpiPill extends StatelessWidget {
  final String label;
  final int value;
  final Color color;
  final ClinicalPalette palette;

  const _KpiPill({
    required this.label,
    required this.value,
    required this.color,
    required this.palette,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: palette.card.withAlpha(230),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: palette.cardBorder),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          AnimatedCountText(
            value: value,
            style: TextStyle(
              fontWeight: FontWeight.bold,
              fontSize: 16,
              color: color,
            ),
          ),
          const SizedBox(width: 6),
          Text(
            label,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: palette.textSecondary,
            ),
          ),
        ],
      ),
    );
  }
}
