import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_client.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/botanical_motion.dart';
import '../../core/widgets/common_widgets.dart';
import '../../core/widgets/pocket_apothecary_kit.dart';
import '../auth/auth_provider.dart';

class AdminReportsScreen extends ConsumerStatefulWidget {
  const AdminReportsScreen({super.key});

  @override
  ConsumerState<AdminReportsScreen> createState() => _AdminReportsScreenState();
}

class _AdminReportsScreenState extends ConsumerState<AdminReportsScreen> {
  bool _loading = true;
  String? _error;
  Map<String, dynamic>? _report;

  @override
  void initState() {
    super.initState();
    _fetch();
  }

  Future<void> _fetch() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await ref.read(apiClientProvider).dio.get('/admin/reports');
      setState(() {
        _report = Map<String, dynamic>.from(res.data as Map);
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

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final isMobileApp = isAppExperience(context);

    if (isMobileApp) {
      return _buildMobileAppView(context, palette);
    }

    if (_loading) return const SkeletonListView(itemCount: 4);
    if (_error != null) return ErrorView(message: _error!, onRetry: _fetch);

    final statusCounts =
        Map<String, dynamic>.from(_report?['pharmacies_by_status'] ?? {});
    final sales = Map<String, dynamic>.from(_report?['sales_summary'] ?? {});
    final topMeds =
        List<Map<String, dynamic>>.from(_report?['top_medicines'] ?? []);
    final expiring =
        List<Map<String, dynamic>>.from(_report?['expiring_stock'] ?? []);

    final approvedCount = (statusCounts['APPROVED'] as num?)?.toInt() ?? 0;
    final pendingCount = (statusCounts['PENDING'] as num?)?.toInt() ?? 0;
    final rejectedCount = (statusCounts['REJECTED'] as num?)?.toInt() ?? 0;

    return RefreshIndicator(
      onRefresh: _fetch,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
        children: [
          AuroraHeaderBanner(
            padding: const EdgeInsets.all(20),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Icon(Icons.analytics_outlined,
                        color: Colors.white, size: 22),
                    const SizedBox(width: 8),
                    const Expanded(
                      child: Text(
                        'Network Analytics & Compliance',
                        style: TextStyle(
                          color: Colors.white,
                          fontWeight: FontWeight.w800,
                          fontSize: 18,
                        ),
                      ),
                    ),
                    IconButton(
                      tooltip: 'Refresh Reports',
                      icon: const Icon(Icons.refresh, color: Colors.white),
                      onPressed: _fetch,
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                Wrap(
                  spacing: 10,
                  runSpacing: 8,
                  children: [
                    _ReportHeroPill(
                      label: 'Approved Hubs',
                      value: approvedCount,
                    ),
                    _ReportHeroPill(
                      label: 'Pending Review',
                      value: pendingCount,
                    ),
                    _ReportHeroPill(
                      label: 'Expiring <=30d',
                      value: expiring.length,
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          ..._buildReportSections(
            context,
            palette,
            approvedCount: approvedCount,
            pendingCount: pendingCount,
            rejectedCount: rejectedCount,
            sales: sales,
            topMeds: topMeds,
            expiring: expiring,
          ),
        ],
      ),
    );
  }

  Widget _buildMobileAppView(BuildContext context, ClinicalPalette palette) {
    final user = ref.watch(authProvider).user;
    final statusCounts =
        Map<String, dynamic>.from(_report?['pharmacies_by_status'] ?? {});
    final sales = Map<String, dynamic>.from(_report?['sales_summary'] ?? {});
    final topMeds =
        List<Map<String, dynamic>>.from(_report?['top_medicines'] ?? []);
    final expiring =
        List<Map<String, dynamic>>.from(_report?['expiring_stock'] ?? []);

    final approvedCount = (statusCounts['APPROVED'] as num?)?.toInt() ?? 0;
    final pendingCount = (statusCounts['PENDING'] as num?)?.toInt() ?? 0;
    final rejectedCount = (statusCounts['REJECTED'] as num?)?.toInt() ?? 0;

    return RefreshIndicator(
      onRefresh: _fetch,
      child: CustomScrollView(
        slivers: [
          PocketHeroSliver(
            title: 'Reports',
            subtitle: 'Network compliance & revenue',
            expandedHeight: 192,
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
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    _ReportHeroPill(label: 'Approved', value: approvedCount),
                    _ReportHeroPill(label: 'Pending', value: pendingCount),
                    _ReportHeroPill(
                        label: 'Expiring', value: expiring.length),
                  ],
                ),
              ],
            ),
          ),
          SliverToBoxAdapter(
            child: CurvedSheetContainer(
              overlapHero: true,
              padding: const EdgeInsets.fromLTRB(16, 18, 16, 110),
              child: _loading
                  ? const Column(
                      children: [
                        PharmacySkeletonCard(),
                        PharmacySkeletonCard(),
                      ],
                    )
                  : _error != null
                      ? ErrorView(message: _error!, onRetry: _fetch)
                      : Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: _buildReportSections(
                            context,
                            palette,
                            approvedCount: approvedCount,
                            pendingCount: pendingCount,
                            rejectedCount: rejectedCount,
                            sales: sales,
                            topMeds: topMeds,
                            expiring: expiring,
                          ),
                        ),
            ),
          ),
        ],
      ),
    );
  }

  List<Widget> _buildReportSections(
    BuildContext context,
    ClinicalPalette palette, {
    required int approvedCount,
    required int pendingCount,
    required int rejectedCount,
    required Map<String, dynamic> sales,
    required List<Map<String, dynamic>> topMeds,
    required List<Map<String, dynamic>> expiring,
  }) {
    final totalRevenue = (sales['total_revenue'] as num?)?.toDouble() ?? 0;
    final totalBills = (sales['total_bills'] as num?)?.toInt() ?? 0;
    final last30dRevenue =
        (sales['revenue_last_30d'] as num?)?.toDouble() ?? 0;

    return [
      Text(
        'Pharmacies by Status',
        style: Theme.of(context).textTheme.titleMedium?.copyWith(
              fontWeight: FontWeight.w800,
              color: palette.textPrimary,
            ),
      ),
      const SizedBox(height: 8),
      StaggeredEntrance(
        index: 0,
        child: Row(
          children: [
            _StatCard(
              label: 'Approved',
              value: approvedCount,
              bg: palette.mintSurface,
              fg: palette.primary,
              showPulse: true,
            ),
            const SizedBox(width: 10),
            _StatCard(
              label: 'Pending',
              value: pendingCount,
              bg: const Color(0xFFFFB020).withAlpha(palette.isDark ? 36 : 32),
              fg: palette.isDark
                  ? const Color(0xFFFCD34D)
                  : const Color(0xFFB45309),
              showPulse: pendingCount > 0,
            ),
            const SizedBox(width: 10),
            _StatCard(
              label: 'Rejected',
              value: rejectedCount,
              bg: palette.coral.withAlpha(palette.isDark ? 36 : 28),
              fg: palette.coral,
            ),
          ],
        ),
      ),
      const SizedBox(height: 18),
      Text(
        'Sales Overview',
        style: Theme.of(context).textTheme.titleMedium?.copyWith(
              fontWeight: FontWeight.w800,
              color: palette.textPrimary,
            ),
      ),
      const SizedBox(height: 8),
      StaggeredEntrance(
        index: 1,
        child: ClinicalBentoCard(
          padding: const EdgeInsets.all(18),
          child: Row(
            children: [
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: palette.mintSurface,
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Icon(Icons.payments_outlined, color: palette.primary),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Text(
                          'Total Revenue: ',
                          style: TextStyle(
                            fontWeight: FontWeight.w700,
                            fontSize: 16,
                            color: palette.textPrimary,
                          ),
                        ),
                        AnimatedCountText(
                          value: totalRevenue,
                          decimals: 2,
                          prefix: '₹',
                          style: TextStyle(
                            fontWeight: FontWeight.w800,
                            fontSize: 16,
                            color: palette.primary,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'Total Bills: $totalBills • Last 30d: ₹${last30dRevenue.toStringAsFixed(2)}',
                      style: TextStyle(
                        fontSize: 13,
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
      const SizedBox(height: 18),
      Text(
        'Top Medicines Sold',
        style: Theme.of(context).textTheme.titleMedium?.copyWith(
              fontWeight: FontWeight.w800,
              color: palette.textPrimary,
            ),
      ),
      const SizedBox(height: 8),
      if (topMeds.isEmpty)
        const ClinicalBentoCard(
          padding: EdgeInsets.all(18),
          child: Text('No billed sales recorded yet.'),
        )
      else
        ...topMeds.asMap().entries.map(
          (entry) {
            final m = entry.value;
            return StaggeredEntrance(
              index: entry.key + 2,
              child: Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: ClinicalBentoCard(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                  child: ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(
                      '${m['brand_name']} (${m['strength']})',
                      style: TextStyle(
                        fontWeight: FontWeight.w700,
                        color: palette.textPrimary,
                      ),
                    ),
                    subtitle: Text(
                      '${m['generic_salt']}',
                      style: TextStyle(color: palette.textSecondary),
                    ),
                    trailing: Text(
                      '${m['total_units_sold']} units\n₹${m['total_sales_amount']}',
                      textAlign: TextAlign.right,
                      style: TextStyle(
                        fontWeight: FontWeight.w800,
                        color: palette.primary,
                      ),
                    ),
                  ),
                ),
              ),
            );
          },
        ),
      const SizedBox(height: 18),
      Text(
        'Expiring Stock (<= 30 Days)',
        style: Theme.of(context).textTheme.titleMedium?.copyWith(
              fontWeight: FontWeight.w800,
              color: palette.textPrimary,
            ),
      ),
      const SizedBox(height: 8),
      if (expiring.isEmpty)
        const ClinicalBentoCard(
          padding: EdgeInsets.all(18),
          child: Text('No pharmacy batches expiring within 30 days.'),
        )
      else
        ...expiring.asMap().entries.map(
          (entry) {
            final e = entry.value;
            return StaggeredEntrance(
              index: entry.key + 2 + topMeds.length,
              child: Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: ClinicalBentoCard(
                  color: palette.coral.withAlpha(palette.isDark ? 34 : 20),
                  padding:
                      const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                  child: ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(
                      '${e['brand_name']} (${e['batch_number']})',
                      style: TextStyle(
                        fontWeight: FontWeight.w700,
                        color: palette.textPrimary,
                      ),
                    ),
                    subtitle: Text(
                      '${e['pharmacy_name']} • Stock: ${e['stock_qty']}',
                      style: TextStyle(color: palette.textSecondary),
                    ),
                    trailing: Text(
                      (e['expiry_date'] ?? '').toString().split('T').first,
                      style: TextStyle(
                        color: palette.coral,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ),
              ),
            );
          },
        ),
    ];
  }
}

class _ReportHeroPill extends StatelessWidget {
  final String label;
  final int value;

  const _ReportHeroPill({required this.label, required this.value});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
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
              fontSize: 15,
            ),
          ),
          const SizedBox(width: 6),
          Text(
            label,
            style: const TextStyle(
              color: Colors.white70,
              fontSize: 11.5,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

class _StatCard extends StatelessWidget {
  final String label;
  final int value;
  final Color bg;
  final Color fg;
  final bool showPulse;

  const _StatCard({
    required this.label,
    required this.value,
    required this.bg,
    required this.fg,
    this.showPulse = false,
  });

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: ClinicalBentoCard(
        color: bg,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 14),
        child: Column(
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                if (showPulse) ...[
                  LivePulseDot(color: fg, size: 6),
                  const SizedBox(width: 6),
                ],
                AnimatedCountText(
                  value: value,
                  style: TextStyle(
                    fontSize: 22,
                    fontWeight: FontWeight.w800,
                    color: fg,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 4),
            Text(
              label,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color: fg,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
