import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_client.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/botanical_motion.dart';
import '../../core/widgets/common_widgets.dart';

class AdminPharmaciesScreen extends ConsumerStatefulWidget {
  const AdminPharmaciesScreen({super.key});

  @override
  ConsumerState<AdminPharmaciesScreen> createState() =>
      _AdminPharmaciesScreenState();
}

class _AdminPharmaciesScreenState extends ConsumerState<AdminPharmaciesScreen> {
  final _burstCtrl = SuccessBurstController();
  bool _loading = true;
  String? _error;
  String _filter = 'PENDING';
  List<Map<String, dynamic>> _pharmacies = [];

  @override
  void initState() {
    super.initState();
    _fetch();
  }

  @override
  void dispose() {
    _burstCtrl.dispose();
    super.dispose();
  }

  Future<void> _fetch() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await ref.read(apiClientProvider).dio.get(
        '/admin/pharmacies',
        queryParameters: _filter == 'ALL' ? null : {'status': _filter},
      );
      setState(() {
        _pharmacies =
            List<Map<String, dynamic>>.from(res.data['pharmacies'] ?? []);
        _loading = false;
      });
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      setState(() {
        _error = err.message;
        _loading = false;
      });
    }
  }

  Future<void> _verify(int pharmacyId, String status, {String? reason}) async {
    try {
      await ref.read(apiClientProvider).dio.patch(
        '/admin/pharmacies/$pharmacyId/verify',
        data: {
          'status': status,
          if (reason != null && reason.isNotEmpty) 'rejection_reason': reason,
        },
      );
      if (status == 'APPROVED' && mounted) {
        _burstCtrl.trigger();
      }
      await _fetch();
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(err.message)));
      }
    }
  }

  Future<void> _promptReject(int pharmacyId) async {
    final ctrl = TextEditingController();
    final reason = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Reject Pharmacy'),
        content: TextField(
          controller: ctrl,
          decoration: const InputDecoration(
            labelText: 'Rejection Reason (Optional)',
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, ctrl.text.trim()),
            child: const Text('Reject'),
          ),
        ],
      ),
    );
    ctrl.dispose();
    if (reason != null) {
      await _verify(pharmacyId, 'REJECTED', reason: reason);
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final isDesktop = MediaQuery.sizeOf(context).width >= 900;

    return SuccessBurstOverlay(
      controller: _burstCtrl,
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
            child: AuroraHeaderBanner(
              padding: const EdgeInsets.all(18),
              child: Row(
                children: [
                  const LivePulseDot(color: Colors.white, size: 8),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'Pharmacy License Verification',
                          style: TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w800,
                            fontSize: 17,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Row(
                          children: [
                            AnimatedCountText(
                              value: _pharmacies.length,
                              style: const TextStyle(
                                color: Colors.white,
                                fontWeight: FontWeight.w800,
                                fontSize: 13,
                              ),
                            ),
                            Text(
                              ' $_filter record(s)',
                              style: const TextStyle(
                                color: Colors.white70,
                                fontSize: 12,
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    tooltip: 'Refresh Pharmacies',
                    icon: const Icon(Icons.refresh, color: Colors.white),
                    onPressed: _fetch,
                  ),
                ],
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 6),
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: SegmentedButton<String>(
                segments: const [
                  ButtonSegment(value: 'PENDING', label: Text('Pending')),
                  ButtonSegment(value: 'APPROVED', label: Text('Approved')),
                  ButtonSegment(value: 'REJECTED', label: Text('Rejected')),
                  ButtonSegment(value: 'ALL', label: Text('All')),
                ],
                selected: {_filter},
                onSelectionChanged: (s) {
                  setState(() => _filter = s.first);
                  _fetch();
                },
              ),
            ),
          ),
          Expanded(
            child: _loading
                ? const SkeletonListView(itemCount: 4)
                : _error != null
                    ? ErrorView(message: _error!, onRetry: _fetch)
                    : _pharmacies.isEmpty
                        ? EmptyView(
                            icon: Icons.store_mall_directory_outlined,
                            title: 'No $_filter pharmacies',
                          )
                        : RefreshIndicator(
                            onRefresh: _fetch,
                            child: ListView.builder(
                              padding: EdgeInsets.fromLTRB(
                                  16, 8, 16, isDesktop ? 32 : 110),
                              itemCount: _pharmacies.length,
                              itemBuilder: (ctx, i) {
                                final p = _pharmacies[i];
                                final status = (p['verification_status'] ?? '')
                                    .toString();
                                final id = p['pharmacy_id'] as int;

                                return StaggeredEntrance(
                                  index: i,
                                  child: Padding(
                                    padding: const EdgeInsets.only(bottom: 12),
                                    child: ClinicalBentoCard(
                                      padding: const EdgeInsets.all(16),
                                      child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Row(
                                            children: [
                                              Expanded(
                                                child: Text(
                                                  (p['pharmacy_name'] ?? '')
                                                      .toString(),
                                                  style: TextStyle(
                                                    fontWeight: FontWeight.w800,
                                                    fontSize: 16,
                                                    color: palette.textPrimary,
                                                  ),
                                                ),
                                              ),
                                              StatusBadge(
                                                status: status,
                                                showPulse: true,
                                              ),
                                            ],
                                          ),
                                          const SizedBox(height: 6),
                                          Text(
                                            'License: ${p['license_number']}',
                                            style: TextStyle(
                                              fontWeight: FontWeight.w600,
                                              color: palette.primary,
                                            ),
                                          ),
                                          const SizedBox(height: 2),
                                          Text(
                                            'Owner: ${p['owner_name']} (${p['owner_email'] ?? p['owner_phone'] ?? ''})',
                                            style: TextStyle(
                                              fontSize: 13,
                                              color: palette.textSecondary,
                                            ),
                                          ),
                                          Text(
                                            'Address: ${p['address']}',
                                            style: TextStyle(
                                              fontSize: 13,
                                              color: palette.textSecondary,
                                            ),
                                          ),
                                          if (status == 'PENDING') ...[
                                            const SizedBox(height: 12),
                                            Row(
                                              mainAxisAlignment:
                                                  MainAxisAlignment.end,
                                              children: [
                                                OutlinedButton(
                                                  onPressed: () =>
                                                      _promptReject(id),
                                                  child: const Text('Reject'),
                                                ),
                                                const SizedBox(width: 8),
                                                GradientActionButton(
                                                  onPressed: () =>
                                                      _verify(id, 'APPROVED'),
                                                  icon: const Icon(
                                                      Icons.verified_outlined),
                                                  label: const Text('Approve'),
                                                  padding:
                                                      const EdgeInsets.symmetric(
                                                          horizontal: 18,
                                                          vertical: 10),
                                                ),
                                              ],
                                            ),
                                          ],
                                        ],
                                      ),
                                    ),
                                  ),
                                );
                              },
                            ),
                          ),
          ),
        ],
      ),
    );
  }
}
