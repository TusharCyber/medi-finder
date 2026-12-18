import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_client.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/botanical_motion.dart';
import '../../core/widgets/common_widgets.dart';
import '../../core/widgets/pocket_apothecary_kit.dart';
import '../auth/auth_provider.dart';

class AdminCatalogueScreen extends ConsumerStatefulWidget {
  const AdminCatalogueScreen({super.key});

  @override
  ConsumerState<AdminCatalogueScreen> createState() =>
      _AdminCatalogueScreenState();
}

class _AdminCatalogueScreenState extends ConsumerState<AdminCatalogueScreen> {
  final _searchCtrl = TextEditingController();
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _medicines = [];

  @override
  void initState() {
    super.initState();
    _fetch();
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _fetch() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final q = _searchCtrl.text.trim();
      final res = await ref.read(apiClientProvider).dio.get(
        '/medicines',
        queryParameters: q.isEmpty ? null : {'q': q},
      );
      setState(() {
        _medicines =
            List<Map<String, dynamic>>.from(res.data['medicines'] ?? []);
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

  Future<void> _openEditor([Map<String, dynamic>? existing]) async {
    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => _MedicineEditorDialog(existing: existing),
    );
    if (saved == true) {
      await _fetch();
    }
  }

  Future<void> _delete(int medicineId) async {
    try {
      await ref.read(apiClientProvider).dio.delete('/medicines/$medicineId');
      await _fetch();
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
    final palette = ClinicalPalette.of(context);
    final isMobileApp = isAppExperience(context);

    if (isMobileApp) {
      return _buildMobileAppView(context, palette);
    }

    return Scaffold(
      backgroundColor: Colors.transparent,
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _openEditor(),
        icon: const Icon(Icons.add),
        label: const Text('Add Medicine'),
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
            child: AuroraHeaderBanner(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.medication_liquid_rounded,
                          color: Colors.white, size: 22),
                      const SizedBox(width: 8),
                      const Expanded(
                        child: Text(
                          'Master Medicine Catalogue',
                          style: TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w800,
                            fontSize: 17,
                          ),
                        ),
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 12, vertical: 5),
                        decoration: BoxDecoration(
                          color: Colors.white.withAlpha(32),
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: AnimatedCountText(
                          value: _medicines.length,
                          suffix: ' SKUs',
                          style: const TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w800,
                            fontSize: 13,
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Container(
                    decoration: BoxDecoration(
                      color: palette.card,
                      borderRadius: BorderRadius.circular(16),
                    ),
                    child: TextField(
                      controller: _searchCtrl,
                      onSubmitted: (_) => _fetch(),
                      decoration: InputDecoration(
                        hintText:
                            'Filter catalogue by brand, salt, or manufacturer...',
                        prefixIcon: const Icon(Icons.search),
                        filled: false,
                        border: InputBorder.none,
                        enabledBorder: InputBorder.none,
                        focusedBorder: InputBorder.none,
                        suffixIcon: IconButton(
                          icon: const Icon(Icons.refresh),
                          onPressed: _fetch,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
          Expanded(
            child: _loading
                ? const SkeletonListView(itemCount: 5)
                : _error != null
                    ? ErrorView(message: _error!, onRetry: _fetch)
                    : _medicines.isEmpty
                        ? const EmptyView(
                            icon: Icons.medication_outlined,
                            title: 'No medicines in catalogue',
                          )
                        : RefreshIndicator(
                            onRefresh: _fetch,
                            child: ListView.builder(
                              padding: const EdgeInsets.fromLTRB(16, 4, 16, 88),
                              itemCount: _medicines.length,
                              itemBuilder: (ctx, i) => _buildMedicineCard(
                                  palette, i, _medicines[i]),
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
            title: 'Catalogue',
            subtitle: 'Master medicine SKUs & salts',
            expandedHeight: 186,
            actions: [
              IconButton(
                tooltip: 'Add Medicine',
                icon: const Icon(Icons.add_circle_outline_rounded,
                    color: Colors.white),
                onPressed: () => _openEditor(),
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
                      const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  decoration: BoxDecoration(
                    color: Colors.white.withAlpha(32),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: AnimatedCountText(
                    value: _medicines.length,
                    suffix: ' SKUs in catalogue',
                    style: const TextStyle(
                      color: Colors.white,
                      fontWeight: FontWeight.w800,
                      fontSize: 13,
                    ),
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
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: _searchCtrl,
                          onSubmitted: (_) => _fetch(),
                          decoration: InputDecoration(
                            hintText: 'Filter brand, salt, manufacturer...',
                            prefixIcon: const Icon(Icons.search),
                            suffixIcon: IconButton(
                              icon: const Icon(Icons.refresh),
                              onPressed: _fetch,
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      FloatingActionButton.small(
                        heroTag: 'admin_add_med_mobile',
                        onPressed: () => _openEditor(),
                        child: const Icon(Icons.add),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  if (_loading) ...[
                    const PharmacySkeletonCard(),
                    const PharmacySkeletonCard(),
                  ] else if (_error != null)
                    ErrorView(message: _error!, onRetry: _fetch)
                  else if (_medicines.isEmpty)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 42),
                      child: EmptyView(
                        icon: Icons.medication_outlined,
                        title: 'No medicines in catalogue',
                      ),
                    )
                  else
                    ..._medicines.asMap().entries.map(
                          (e) => _buildMedicineCard(palette, e.key, e.value),
                        ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildMedicineCard(
      ClinicalPalette palette, int i, Map<String, dynamic> m) {
    return StaggeredEntrance(
      index: i,
      child: Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: ClinicalBentoCard(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
          child: ListTile(
            contentPadding: EdgeInsets.zero,
            leading: Container(
              width: 42,
              height: 42,
              decoration: BoxDecoration(
                color: palette.mintSurface,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Icon(
                Icons.medication_outlined,
                color: palette.primary,
              ),
            ),
            title: Text(
              '${m['brand_name']} (${m['strength']})',
              style: TextStyle(
                fontWeight: FontWeight.w800,
                color: palette.textPrimary,
              ),
            ),
            subtitle: Text(
              '${m['generic_salt']} • ${m['dosage_form']} • ${m['manufacturer']}',
              style: TextStyle(color: palette.textSecondary),
            ),
            trailing: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                IconButton(
                  tooltip: 'Edit Medicine',
                  icon: Icon(Icons.edit_outlined, color: palette.primary),
                  onPressed: () => _openEditor(m),
                ),
                IconButton(
                  tooltip: 'Delete Medicine',
                  icon: Icon(Icons.delete_outline, color: palette.coral),
                  onPressed: () => _delete(m['medicine_id'] as int),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _MedicineEditorDialog extends ConsumerStatefulWidget {
  final Map<String, dynamic>? existing;
  const _MedicineEditorDialog({this.existing});

  @override
  ConsumerState<_MedicineEditorDialog> createState() =>
      _MedicineEditorDialogState();
}

class _MedicineEditorDialogState extends ConsumerState<_MedicineEditorDialog> {
  late final TextEditingController _brandCtrl;
  late final TextEditingController _saltCtrl;
  late final TextEditingController _formCtrl;
  late final TextEditingController _strengthCtrl;
  late final TextEditingController _mfgCtrl;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    final e = widget.existing;
    _brandCtrl =
        TextEditingController(text: e?['brand_name']?.toString() ?? '');
    _saltCtrl =
        TextEditingController(text: e?['generic_salt']?.toString() ?? '');
    _formCtrl =
        TextEditingController(text: e?['dosage_form']?.toString() ?? 'Tablet');
    _strengthCtrl =
        TextEditingController(text: e?['strength']?.toString() ?? '');
    _mfgCtrl =
        TextEditingController(text: e?['manufacturer']?.toString() ?? '');
  }

  @override
  void dispose() {
    _brandCtrl.dispose();
    _saltCtrl.dispose();
    _formCtrl.dispose();
    _strengthCtrl.dispose();
    _mfgCtrl.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    setState(() => _saving = true);
    final data = {
      'brand_name': _brandCtrl.text.trim(),
      'generic_salt': _saltCtrl.text.trim(),
      'dosage_form': _formCtrl.text.trim(),
      'strength': _strengthCtrl.text.trim(),
      'manufacturer': _mfgCtrl.text.trim(),
    };
    try {
      final api = ref.read(apiClientProvider);
      if (widget.existing == null) {
        await api.dio.post('/medicines', data: data);
      } else {
        await api.dio.put(
          '/medicines/${widget.existing!['medicine_id']}',
          data: data,
        );
      }
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      setState(() => _saving = false);
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(err.message)));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.existing == null ? 'Add Medicine' : 'Edit Medicine'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: _brandCtrl,
              decoration: const InputDecoration(labelText: 'Brand Name'),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _saltCtrl,
              decoration: const InputDecoration(labelText: 'Generic Salt'),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _formCtrl,
              decoration: const InputDecoration(labelText: 'Dosage Form'),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _strengthCtrl,
              decoration: const InputDecoration(labelText: 'Strength'),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _mfgCtrl,
              decoration: const InputDecoration(labelText: 'Manufacturer'),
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
