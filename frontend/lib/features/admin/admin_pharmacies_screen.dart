import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_client.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/botanical_motion.dart';
import '../../core/widgets/common_widgets.dart';
import '../../core/widgets/pocket_apothecary_kit.dart';
import '../auth/auth_provider.dart';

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
    final isMobileApp = isAppExperience(context);

    if (isMobileApp) {
      return SuccessBurstOverlay(
        controller: _burstCtrl,
        child: _buildMobileAppView(context, palette),
      );
    }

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
                              padding:
                                  const EdgeInsets.fromLTRB(16, 8, 16, 32),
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

  Widget _buildMobileAppView(BuildContext context, ClinicalPalette palette) {
    final user = ref.watch(authProvider).user;

    return RefreshIndicator(
      onRefresh: _fetch,
      child: CustomScrollView(
        slivers: [
          PocketHeroSliver(
            title: 'Approvals',
            subtitle: 'License verification passes',
            expandedHeight: 190,
            actions: [
              IconButton(
                tooltip: 'Refresh',
                icon: const Icon(Icons.refresh_rounded, color: Colors.white),
                onPressed: _fetch,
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
                  roleLabel: 'Admin Console',
                  userName: user?.fullName,
                  onSignOut: () => ref.read(authProvider.notifier).logout(),
                ),
              ),
            ],
            expandedBody: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
                  decoration: BoxDecoration(
                    color: Colors.white.withAlpha(32),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      AnimatedCountText(
                        value: _pharmacies.length,
                        style: const TextStyle(
                          color: Colors.white,
                          fontWeight: FontWeight.w800,
                          fontSize: 15,
                        ),
                      ),
                      const SizedBox(width: 6),
                      Text(
                        '$_filter passes',
                        style: const TextStyle(
                          color: Colors.white70,
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          SliverToBoxAdapter(
            child: CurvedSheetContainer(
              overlapHero: true,
              padding: const EdgeInsets.fromLTRB(16, 18, 16, 110),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: SegmentedButton<String>(
                      segments: const [
                        ButtonSegment(value: 'PENDING', label: Text('Pending')),
                        ButtonSegment(
                            value: 'APPROVED', label: Text('Approved')),
                        ButtonSegment(
                            value: 'REJECTED', label: Text('Rejected')),
                        ButtonSegment(value: 'ALL', label: Text('All')),
                      ],
                      selected: {_filter},
                      onSelectionChanged: (s) {
                        setState(() => _filter = s.first);
                        _fetch();
                      },
                    ),
                  ),
                  const SizedBox(height: 14),
                  if (_loading) ...[
                    const PharmacySkeletonCard(),
                    const PharmacySkeletonCard(),
                  ] else if (_error != null)
                    ErrorView(message: _error!, onRetry: _fetch)
                  else if (_pharmacies.isEmpty)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 42),
                      child: EmptyView(
                        icon: Icons.store_mall_directory_outlined,
                        title: 'No $_filter pharmacies',
                      ),
                    )
                  else
                    ..._pharmacies.asMap().entries.map((entry) {
                      final i = entry.key;
                      final p = entry.value;
                      final status =
                          (p['verification_status'] ?? '').toString();
                      final id = p['pharmacy_id'] as int;

                      return StaggeredEntrance(
                        index: i,
                        child: PharmacyTicketCard(
                          header: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      (p['pharmacy_name'] ?? '').toString(),
                                      style: TextStyle(
                                        fontWeight: FontWeight.w800,
                                        fontSize: 16,
                                        color: palette.textPrimary,
                                      ),
                                    ),
                                    const SizedBox(height: 3),
                                    Text(
                                      'License: ${p['license_number']}',
                                      style: TextStyle(
                                        fontSize: 12.5,
                                        fontWeight: FontWeight.w700,
                                        color: palette.primary,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              if (status == 'APPROVED')
                                const FulfilledStampBadge(label: 'APPROVED')
                              else
                                StatusBadge(status: status, showPulse: true),
                            ],
                          ),
                          footer: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Owner: ${p['owner_name']} (${p['owner_email'] ?? p['owner_phone'] ?? ''})',
                                style: TextStyle(
                                  fontSize: 12.5,
                                  color: palette.textSecondary,
                                ),
                              ),
                              Text(
                                'Address: ${p['address']}',
                                style: TextStyle(
                                  fontSize: 12.5,
                                  color: palette.textSecondary,
                                ),
                              ),
                              if (status == 'PENDING') ...[
                                const SizedBox(height: 12),
                                Row(
                                  mainAxisAlignment: MainAxisAlignment.end,
                                  children: [
                                    OutlinedButton(
                                      onPressed: () => _promptReject(id),
                                      child: const Text('Reject'),
                                    ),
                                    const SizedBox(width: 8),
                                    GradientActionButton(
                                      onPressed: () => _verify(id, 'APPROVED'),
                                      icon: const Icon(Icons.verified_outlined),
                                      label: const Text('Approve'),
                                      padding: const EdgeInsets.symmetric(
                                          horizontal: 16, vertical: 10),
                                    ),
                                  ],
                                ),
                              ],
                            ],
                          ),
                        ),
                      );
                    }),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
