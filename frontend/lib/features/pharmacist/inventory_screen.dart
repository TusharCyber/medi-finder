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

class PharmacistInventoryScreen extends ConsumerStatefulWidget {
  const PharmacistInventoryScreen({super.key});

  @override
  ConsumerState<PharmacistInventoryScreen> createState() =>
      _PharmacistInventoryScreenState();
}

class _PharmacistInventoryScreenState
    extends ConsumerState<PharmacistInventoryScreen> with LivePollingMixin {
  @override
  void initState() {
    super.initState();
    Future.microtask(
      () =>
          ref.read(pharmacistInventoryProvider.notifier).refresh(silent: false),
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
      ref.read(pharmacistInventoryProvider.notifier).refresh(silent: true);

  Future<void> _fetch({bool silent = false}) =>
      ref.read(pharmacistInventoryProvider.notifier).refresh(silent: silent);

  Future<void> _toggleAvailability(
      Map<String, dynamic> item, bool value) async {
    try {
      await ref.read(apiClientProvider).dio.patch(
        '/inventory/${item['inventory_id']}',
        data: {'is_available': value},
      );
      await _fetch(silent: true);
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(err.message)));
      }
    }
  }

  Future<void> _editPrice(Map<String, dynamic> item) async {
    final ctrl = TextEditingController(text: item['unit_price'].toString());
    final newPrice = await showDialog<double>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Update Price • ${item['brand_name']}'),
        content: TextField(
          controller: ctrl,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          decoration: const InputDecoration(
            labelText: 'Unit Price (₹)',
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () =>
                Navigator.pop(ctx, double.tryParse(ctrl.text.trim())),
            child: const Text('Save'),
          ),
        ],
      ),
    );
    ctrl.dispose();
    if (newPrice == null || newPrice < 0) return;

    try {
      await ref.read(apiClientProvider).dio.patch(
        '/inventory/${item['inventory_id']}',
        data: {'unit_price': newPrice},
      );
      await _fetch(silent: true);
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(err.message)));
      }
    }
  }

  Future<void> _openManualRefill() async {
    final api = ref.read(apiClientProvider);
    List<Map<String, dynamic>> catalogue = [];
    try {
      final catRes = await api.dio.get('/medicines');
      catalogue =
          List<Map<String, dynamic>>.from(catRes.data['medicines'] ?? []);
    } catch (_) {}

    if (!mounted || catalogue.isEmpty) return;

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => _ManualRefillDialog(catalogue: catalogue),
    );
    if (saved == true) {
      await _fetch(silent: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final asyncInv = ref.watch(pharmacistInventoryProvider);
    final palette = ClinicalPalette.of(context);
    final isMobileApp = isAppExperience(context);

    return asyncInv.when(
      loading: () => const SkeletonListView(itemCount: 4),
      error: (e, _) => ErrorView(
        message: ref.read(apiClientProvider).normalizeError(e).message,
        onRetry: () => _fetch(silent: false),
      ),
      data: (data) {
        if (isMobileApp) {
          return _buildMobileAppView(context, data, palette);
        }

        final pharmacy = data.pharmacy;
        final inventory = data.inventory;
        final status = (pharmacy['verification_status'] ?? 'PENDING').toString();
        final totalAvail = inventory.fold<int>(
          0,
          (sum, item) => sum + ((item['available_qty'] as num?)?.toInt() ?? 0),
        );
        final lowStockCount = inventory.where((item) {
          final total = (item['stock_qty'] as num?)?.toDouble() ?? 0;
          final avail = (item['available_qty'] as num?)?.toDouble() ?? 0;
          if (total <= 0) return avail <= 0;
          return (avail / total) < 0.35;
        }).length;

        return Scaffold(
          backgroundColor: Colors.transparent,
          floatingActionButton: FloatingActionButton.extended(
            onPressed: _openManualRefill,
            icon: const Icon(Icons.add_box_outlined),
            label: const Text('Manual Refill'),
          ),
          body: RefreshIndicator(
            onRefresh: () => _fetch(silent: false),
            child: ListView(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 88),
              children: [
                AuroraHeaderBanner(
                  padding: const EdgeInsets.all(20),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  (pharmacy['pharmacy_name'] ?? 'My Pharmacy')
                                      .toString(),
                                  style: const TextStyle(
                                    color: Colors.white,
                                    fontWeight: FontWeight.w800,
                                    fontSize: 20,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  'License: ${pharmacy['license_number']}',
                                  style: const TextStyle(
                                    color: Colors.white70,
                                    fontSize: 13,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          StatusBadge(status: status, showPulse: true),
                          const SizedBox(width: 6),
                          IconButton(
                            tooltip: 'Refresh Inventory',
                            icon:
                                const Icon(Icons.refresh, color: Colors.white),
                            onPressed: () => _fetch(silent: false),
                          ),
                        ],
                      ),
                      const SizedBox(height: 16),
                      Wrap(
                        spacing: 10,
                        runSpacing: 8,
                        children: [
                          _InventoryKpiTile(
                            label: 'Active Batches',
                            value: inventory.length,
                          ),
                          _InventoryKpiTile(
                            label: 'Units Available',
                            value: totalAvail,
                          ),
                          _InventoryKpiTile(
                            label: 'Low Stock Alerts',
                            value: lowStockCount,
                            highlight: lowStockCount > 0,
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 14),
                if (inventory.isEmpty)
                  const Padding(
                    padding: EdgeInsets.only(top: 40),
                    child: EmptyView(
                      icon: Icons.inventory_2_outlined,
                      title: 'No inventory batches yet',
                      subtitle:
                          'Scan a supplier invoice or tap Manual Refill to add stock.',
                    ),
                  )
                else
                  ...inventory.asMap().entries.map((entry) =>
                      _buildInventoryItemCard(
                          context, entry.key, entry.value, palette)),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _buildMobileAppView(
    BuildContext context,
    PharmacistInventoryData data,
    ClinicalPalette palette,
  ) {
    final user = ref.watch(authProvider).user;
    final pharmacy = data.pharmacy;
    final inventory = data.inventory;
    final status = (pharmacy['verification_status'] ?? 'PENDING').toString();
    final totalAvail = inventory.fold<int>(
      0,
      (sum, item) => sum + ((item['available_qty'] as num?)?.toInt() ?? 0),
    );
    final lowStockCount = inventory.where((item) {
      final total = (item['stock_qty'] as num?)?.toDouble() ?? 0;
      final avail = (item['available_qty'] as num?)?.toDouble() ?? 0;
      if (total <= 0) return avail <= 0;
      return (avail / total) < 0.35;
    }).length;

    return RefreshIndicator(
      onRefresh: () => _fetch(silent: false),
      child: CustomScrollView(
        slivers: [
          PocketHeroSliver(
            title: (pharmacy['pharmacy_name'] ?? 'Shift Radar').toString(),
            subtitle: 'Shift Radar • License ${pharmacy['license_number']}',
            expandedHeight: 204,
            actions: [
              IconButton(
                tooltip: 'Refresh',
                icon: const Icon(Icons.refresh_rounded, color: Colors.white),
                onPressed: () => _fetch(silent: false),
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
                  roleLabel: 'Pharmacy Portal',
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
                    _InventoryKpiTile(
                      label: 'Batches',
                      value: inventory.length,
                    ),
                    _InventoryKpiTile(
                      label: 'Avail',
                      value: totalAvail,
                    ),
                    _InventoryKpiTile(
                      label: 'Low',
                      value: lowStockCount,
                      highlight: lowStockCount > 0,
                    ),
                  ],
                ),
              ],
            ),
          ),
          SliverToBoxAdapter(
            child: CurvedSheetContainer(
              overlapHero: true,
              padding: const EdgeInsets.fromLTRB(16, 18, 16, 118),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      StatusBadge(status: status, showPulse: true),
                      const Spacer(),
                      FilledButton.tonalIcon(
                        onPressed: _openManualRefill,
                        icon: const Icon(Icons.add_box_outlined, size: 18),
                        label: const Text('Manual Refill'),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  if (inventory.isEmpty)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 42),
                      child: EmptyView(
                        icon: Icons.inventory_2_outlined,
                        title: 'No inventory batches yet',
                        subtitle:
                            'Tap the center Scan button or Manual Refill to add stock.',
                      ),
                    )
                  else
                    ...inventory.asMap().entries.map((entry) =>
                        _buildInventoryItemCard(
                            context, entry.key, entry.value, palette)),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildInventoryItemCard(
    BuildContext context,
    int idx,
    Map<String, dynamic> item,
    ClinicalPalette palette,
  ) {
    final avail = item['available_qty'] ?? 0;
    final exp = (item['expiry_date'] ?? '').toString().split('T').first;
    final isAvail = item['is_available'] == true;
    final totalQty = (item['stock_qty'] as num?)?.toDouble() ?? 0;
    final availQty = (avail as num?)?.toDouble() ?? 0;
    final ratio = totalQty > 0 ? (availQty / totalQty).clamp(0.0, 1.0) : 0.0;
    final disableAnim = MediaQuery.disableAnimationsOf(context);
    final barColor = ratio >= 0.35 ? palette.primary : palette.coral;

    return StaggeredEntrance(
      index: idx,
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
                      '${item['brand_name']} (${item['strength']})',
                      style: TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 16,
                        color: palette.textPrimary,
                      ),
                    ),
                  ),
                  Switch(
                    value: isAvail,
                    onChanged: (v) => _toggleAvailability(item, v),
                  ),
                ],
              ),
              Text(
                'Batch: ${item['batch_number']} • Exp: $exp',
                style: TextStyle(
                  fontSize: 12,
                  color: palette.textSecondary,
                ),
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: Wrap(
                      spacing: 8,
                      runSpacing: 6,
                      children: [
                        _StockChip(
                          label: 'Stock',
                          value: item['stock_qty'] ?? 0,
                          bg: palette.mintSurface,
                          fg: palette.primary,
                        ),
                        _StockChip(
                          label: 'Reserved',
                          value: item['reserved_qty'] ?? 0,
                          bg: palette.coral.withAlpha(28),
                          fg: palette.coral,
                        ),
                        _StockChip(
                          label: 'Avail',
                          value: avail,
                          bg: palette.primary.withAlpha(24),
                          fg: palette.primary,
                        ),
                      ],
                    ),
                  ),
                  ActionChip(
                    label: Text('₹${item['unit_price']}'),
                    avatar: Icon(Icons.edit, size: 15, color: palette.primary),
                    onPressed: () => _editPrice(item),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              TweenAnimationBuilder<double>(
                tween: Tween<double>(begin: 0, end: ratio),
                duration: disableAnim
                    ? Duration.zero
                    : const Duration(milliseconds: 550),
                curve: Curves.easeOutCubic,
                builder: (context, value, _) {
                  return ClipRRect(
                    borderRadius: BorderRadius.circular(6),
                    child: Container(
                      height: 8,
                      width: double.infinity,
                      color: palette.mintSurface,
                      alignment: Alignment.centerLeft,
                      child: FractionallySizedBox(
                        widthFactor: value,
                        child: Container(
                          decoration: BoxDecoration(
                            color: barColor,
                            borderRadius: BorderRadius.circular(6),
                          ),
                        ),
                      ),
                    ),
                  );
                },
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _InventoryKpiTile extends StatelessWidget {
  final String label;
  final int value;
  final bool highlight;

  const _InventoryKpiTile({
    required this.label,
    required this.value,
    this.highlight = false,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
      decoration: BoxDecoration(
        color: highlight
            ? const Color(0xFFF26444).withAlpha(65)
            : Colors.white.withAlpha(30),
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
              fontSize: 15,
              fontWeight: FontWeight.w800,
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

class _StockChip extends StatelessWidget {
  final String label;
  final dynamic value;
  final Color bg;
  final Color fg;

  const _StockChip({
    required this.label,
    required this.value,
    required this.bg,
    required this.fg,
  });

  @override
  Widget build(BuildContext context) {
    final numeric = (value is num) ? value : int.tryParse('$value') ?? 0;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            '$label: ',
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: fg,
            ),
          ),
          AnimatedCountText(
            value: numeric,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w800,
              color: fg,
            ),
          ),
        ],
      ),
    );
  }
}

class _ManualRefillDialog extends ConsumerStatefulWidget {
  final List<Map<String, dynamic>> catalogue;
  const _ManualRefillDialog({required this.catalogue});

  @override
  ConsumerState<_ManualRefillDialog> createState() =>
      _ManualRefillDialogState();
}

class _ManualRefillDialogState extends ConsumerState<_ManualRefillDialog> {
  late int _medicineId;
  final _batchCtrl = TextEditingController();
  final _expiryCtrl = TextEditingController(
    text: DateTime.now()
        .add(const Duration(days: 365))
        .toIso8601String()
        .substring(0, 10),
  );
  final _qtyCtrl = TextEditingController(text: '20');
  final _priceCtrl = TextEditingController(text: '45.00');
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _medicineId = safeInt(widget.catalogue.first['medicine_id']);
  }

  @override
  void dispose() {
    _batchCtrl.dispose();
    _expiryCtrl.dispose();
    _qtyCtrl.dispose();
    _priceCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final qty = int.tryParse(_qtyCtrl.text.trim()) ?? 0;
    final price = double.tryParse(_priceCtrl.text.trim()) ?? -1;
    if (_batchCtrl.text.trim().isEmpty || qty <= 0 || price < 0) {
      return;
    }

    setState(() => _saving = true);
    try {
      await ref.read(apiClientProvider).dio.post(
        '/inventory/refill',
        data: {
          'medicine_id': _medicineId,
          'batch_number': _batchCtrl.text.trim(),
          'expiry_date': _expiryCtrl.text.trim(),
          'quantity': qty,
          'unit_price': price,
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
      title: const Text('Manual Stock Refill'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            DropdownButtonFormField<int>(
              initialValue: _medicineId,
              isExpanded: true,
              decoration: const InputDecoration(
                labelText: 'Medicine',
              ),
              items: widget.catalogue
                  .map(
                    (m) => DropdownMenuItem<int>(
                      value: safeInt(m['medicine_id']),
                      child: Text('${m['brand_name']} (${m['strength']})'),
                    ),
                  )
                  .toList(),
              onChanged: (v) {
                if (v != null) setState(() => _medicineId = v);
              },
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _batchCtrl,
              decoration: const InputDecoration(
                labelText: 'Batch Number',
              ),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _expiryCtrl,
              decoration: const InputDecoration(
                labelText: 'Expiry Date (YYYY-MM-DD)',
              ),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _qtyCtrl,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(
                labelText: 'Quantity',
              ),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _priceCtrl,
              keyboardType:
                  const TextInputType.numberWithOptions(decimal: true),
              decoration: const InputDecoration(
                labelText: 'Unit Price (₹)',
              ),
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
          onPressed: _saving ? null : _submit,
          child: const Text('Add Stock'),
        ),
      ],
    );
  }
}
