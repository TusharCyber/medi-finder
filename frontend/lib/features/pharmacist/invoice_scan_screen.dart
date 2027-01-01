import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_client.dart';
import '../../core/providers/role_sync_providers.dart';
import '../../core/services/ocr_service.dart';
import '../../core/theme/app_theme.dart';
import '../../core/utils/json_parse.dart';
import '../../core/widgets/botanical_motion.dart';
import '../../core/widgets/pocket_apothecary_kit.dart';
import '../auth/auth_provider.dart';

class PharmacistInvoiceScanScreen extends ConsumerStatefulWidget {
  const PharmacistInvoiceScanScreen({super.key});

  @override
  ConsumerState<PharmacistInvoiceScanScreen> createState() =>
      _PharmacistInvoiceScanScreenState();
}

class _PharmacistInvoiceScanScreenState
    extends ConsumerState<PharmacistInvoiceScanScreen> {
  final _supplierCtrl = TextEditingController();
  final _invoiceNoCtrl = TextEditingController();
  final _invoiceDateCtrl = TextEditingController(
    text: DateTime.now().toIso8601String().substring(0, 10),
  );
  final _burstCtrl = SuccessBurstController();

  List<Map<String, dynamic>> _catalogue = [];
  List<ParsedInvoiceLine> _lines = [];
  bool _loadingCatalogue = true;
  bool _scanning = false;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _loadCatalogue();
  }

  @override
  void dispose() {
    _supplierCtrl.dispose();
    _invoiceNoCtrl.dispose();
    _invoiceDateCtrl.dispose();
    _burstCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadCatalogue() async {
    try {
      final res = await ref.read(apiClientProvider).dio.get('/medicines');
      if (mounted) {
        setState(() {
          _catalogue =
              List<Map<String, dynamic>>.from(res.data['medicines'] ?? []);
          _loadingCatalogue = false;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() => _loadingCatalogue = false);
      }
    }
  }

  Future<void> _scanInvoice({required bool fromCamera}) async {
    setState(() => _scanning = true);
    try {
      final api = ref.read(apiClientProvider);
      final extracted = await OcrService.pickAndExtract(
        context: context,
        api: api,
        fromCamera: fromCamera,
        mode: 'invoice',
        catalogue: _catalogue,
      );

      if (!mounted) return;
      if (extracted == null || extracted.invoiceData == null) {
        setState(() => _scanning = false);
        return;
      }

      final parsed = extracted.invoiceData!;
      setState(() {
        if (parsed.supplierName.isNotEmpty) {
          _supplierCtrl.text = parsed.supplierName;
        }
        if (parsed.invoiceNumber.isNotEmpty) {
          _invoiceNoCtrl.text = parsed.invoiceNumber;
        }
        if (parsed.invoiceDate.isNotEmpty) {
          _invoiceDateCtrl.text = parsed.invoiceDate;
        }
        _lines = parsed.lines;
        _scanning = false;
      });

      final msg = extracted.notice ??
          (parsed.lines.isEmpty
              ? 'OCR completed—no medicine lines matched automatically; tap Add Row if needed.'
              : 'Extracted ${parsed.lines.length} invoice line(s). Review and confirm.');
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
    } catch (e) {
      if (mounted) {
        setState(() => _scanning = false);
        final err = ref.read(apiClientProvider).normalizeError(e);
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('OCR failed: ${err.message}')));
      }
    }
  }

  void _addBlankLine() {
    setState(() {
      _lines.add(
        ParsedInvoiceLine(
          rawMedicineName: 'Select medicine',
          medicineId: null,
          batchNumber: 'B-${101 + _lines.length}',
          expiryDate: DateTime.now()
              .add(const Duration(days: 365))
              .toIso8601String()
              .substring(0, 10),
          quantity: 10,
          unitPrice: 25.0,
          flagged: true,
        ),
      );
    });
  }

  Future<void> _confirmAndSubmit() async {
    if (_supplierCtrl.text.trim().isEmpty ||
        _invoiceNoCtrl.text.trim().isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Supplier name and invoice number are required.'),
        ),
      );
      return;
    }

    final unmatched = _lines.where((l) => l.medicineId == null).length;
    if (_lines.isEmpty || unmatched > 0) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            _lines.isEmpty
                ? 'Add at least one medicine line before confirming.'
                : 'Match or remove $unmatched flagged/unmatched line(s) first.',
          ),
        ),
      );
      return;
    }

    setState(() => _submitting = true);
    try {
      await ref.read(apiClientProvider).dio.post(
        '/inventory/purchase',
        data: {
          'supplier_name': _supplierCtrl.text.trim(),
          'invoice_number': _invoiceNoCtrl.text.trim(),
          'invoice_date': _invoiceDateCtrl.text.trim(),
          'items': _lines
              .map(
                (l) => {
                  'medicine_id': l.medicineId,
                  'batch_number': l.batchNumber.trim(),
                  'expiry_date': l.expiryDate.trim(),
                  'quantity': l.quantity,
                  'unit_price': l.unitPrice,
                },
              )
              .toList(),
        },
      );

      ref.read(pharmacistInventoryProvider.notifier).refresh(silent: true);

      if (mounted) {
        _burstCtrl.trigger();
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Purchase invoice saved and inventory updated!'),
          ),
        );
        setState(() {
          _supplierCtrl.clear();
          _invoiceNoCtrl.clear();
          _lines = [];
          _submitting = false;
        });
      }
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      setState(() => _submitting = false);
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(err.message)));
      }
    }
  }

  Widget _buildScanDropzoneCard(ClinicalPalette palette) {
    return OcrLaserScannerOverlay(
      active: _scanning,
      borderRadius: const BorderRadius.all(Radius.circular(20)),
      child: ClinicalBentoCard(
        padding: const EdgeInsets.all(18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: palette.mintSurface,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(
                  color: _scanning
                      ? palette.primary
                      : palette.primary.withAlpha(55),
                  width: _scanning ? 1.6 : 1,
                ),
              ),
              child: Column(
                children: [
                  Icon(
                    _scanning
                        ? Icons.qr_code_scanner_rounded
                        : Icons.receipt_long_rounded,
                    size: 36,
                    color: palette.primary,
                  ),
                  const SizedBox(height: 8),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      if (_scanning) ...[
                        LivePulseDot(color: palette.primary, size: 7),
                        const SizedBox(width: 8),
                      ],
                      Flexible(
                        child: Text(
                          _scanning
                              ? 'Scanning supplier invoice & matching catalogue...'
                              : 'Dropzone ready • Camera or Gallery',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            color: palette.primary,
                            fontWeight: FontWeight.w700,
                            fontSize: 13,
                          ),
                        ),
                      ),
                    ],
                  ),
                  if (_scanning) ...[
                    const SizedBox(height: 10),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(4),
                      child: LinearProgressIndicator(
                        color: palette.primary,
                        backgroundColor: palette.card,
                      ),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 14),
            Row(
              children: [
                Expanded(
                  child: GradientActionButton(
                    onPressed:
                        _scanning ? null : () => _scanInvoice(fromCamera: true),
                    icon: const Icon(Icons.camera_alt_rounded),
                    label: const Text('Scan Invoice'),
                    loading: _scanning,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _scanning
                        ? null
                        : () => _scanInvoice(fromCamera: false),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: palette.primary,
                      side: BorderSide(color: palette.primary, width: 1.4),
                      padding: const EdgeInsets.symmetric(vertical: 14),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(16),
                      ),
                    ),
                    icon: const Icon(Icons.photo_library_outlined),
                    label: const Text('From Gallery'),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildMetadataCard(ClinicalPalette palette) {
    final unmatchedCount = _lines.where((l) => l.medicineId == null).length;
    return ClinicalBentoCard(
      padding: const EdgeInsets.all(18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.storefront_rounded, size: 18, color: palette.primary),
              const SizedBox(width: 8),
              Text(
                'Supplier & Invoice Metadata',
                style: TextStyle(
                  fontWeight: FontWeight.w700,
                  fontSize: 15,
                  color: palette.textPrimary,
                ),
              ),
              const Spacer(),
              if (unmatchedCount > 0)
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: palette.coral.withAlpha(30),
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    '$unmatchedCount Unmatched',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                      color: palette.coral,
                    ),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _supplierCtrl,
            decoration: const InputDecoration(
              labelText: 'Supplier Name',
              prefixIcon: Icon(Icons.local_shipping_outlined),
            ),
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _invoiceNoCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Invoice Number',
                    prefixIcon: Icon(Icons.tag_rounded),
                  ),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: TextField(
                  controller: _invoiceDateCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Date (YYYY-MM-DD)',
                    prefixIcon: Icon(Icons.calendar_today_outlined),
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildScanAndMetadataPanel(ClinicalPalette palette) {
    final totalUnits = _lines.fold<int>(0, (sum, l) => sum + l.quantity);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AuroraHeaderBanner(
          padding: const EdgeInsets.all(18),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: Colors.white.withAlpha(32),
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: const Icon(
                      Icons.document_scanner_rounded,
                      color: Colors.white,
                      size: 22,
                    ),
                  ),
                  const SizedBox(width: 12),
                  const Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Smart Invoice OCR',
                          style: TextStyle(
                            color: Colors.white,
                            fontSize: 18,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        SizedBox(height: 2),
                        Text(
                          'Capture or upload supplier bills for instant batch matching',
                          style: TextStyle(
                            color: Colors.white70,
                            fontSize: 12,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 14),
              Wrap(
                spacing: 10,
                runSpacing: 8,
                children: [
                  _HeroStatPill(
                    label: 'Catalogue',
                    value: _catalogue.length,
                    suffix: ' SKUs',
                  ),
                  _HeroStatPill(
                    label: 'Parsed Lines',
                    value: _lines.length,
                  ),
                  _HeroStatPill(
                    label: 'Incoming Units',
                    value: totalUnits,
                  ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        _buildScanDropzoneCard(palette),
        const SizedBox(height: 14),
        _buildMetadataCard(palette),
      ],
    );
  }

  Widget _buildReviewLinesList(ClinicalPalette palette) {
    final totalEstimate = _lines.fold<double>(
      0,
      (sum, l) => sum + (l.quantity * l.unitPrice),
    );

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ClinicalBentoCard(
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 14),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Editable Review Table (${_lines.length})',
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                            fontWeight: FontWeight.w800,
                            color: palette.primary,
                          ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      'Estimated Invoice Value: ₹${totalEstimate.toStringAsFixed(2)}',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: palette.textSecondary,
                      ),
                    ),
                  ],
                ),
              ),
              FilledButton.tonalIcon(
                onPressed: _addBlankLine,
                icon: const Icon(Icons.add_rounded, size: 18),
                label: const Text('Add Row'),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        AnimatedSize(
          duration: MediaQuery.disableAnimationsOf(context)
              ? Duration.zero
              : const Duration(milliseconds: 240),
          curve: Curves.easeOutCubic,
          child: _lines.isEmpty
              ? ClinicalBentoCard(
                  padding: const EdgeInsets.all(28),
                  child: Column(
                    children: [
                      Icon(
                        Icons.playlist_add_check_rounded,
                        size: 40,
                        color: palette.primary.withAlpha(170),
                      ),
                      const SizedBox(height: 10),
                      Text(
                        'No review rows yet',
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 16,
                          color: palette.textPrimary,
                        ),
                      ),
                      const SizedBox(height: 6),
                      Text(
                        'Scan a supplier invoice, choose a photo from Gallery, or tap "Add Row" to review items. Nothing is saved until you press Confirm.',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 13,
                          color: palette.textSecondary,
                        ),
                      ),
                    ],
                  ),
                )
              : Column(
                  children: List.generate(_lines.length, (idx) {
                    final line = _lines[idx];
                    final unmatched = line.medicineId == null;

                    return StaggeredEntrance(
                      index: idx,
                      child: Padding(
                        key: ObjectKey(line),
                        padding: const EdgeInsets.only(bottom: 12),
                        child: ClinicalBentoCard(
                          color: unmatched
                              ? palette.coral.withAlpha(palette.isDark ? 34 : 20)
                              : palette.card,
                          padding: const EdgeInsets.all(16),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Container(
                                    padding: const EdgeInsets.symmetric(
                                        horizontal: 8, vertical: 3),
                                    decoration: BoxDecoration(
                                      color: palette.mintSurface,
                                      borderRadius: BorderRadius.circular(8),
                                    ),
                                    child: Text(
                                      '#${idx + 1}',
                                      style: TextStyle(
                                        fontWeight: FontWeight.w800,
                                        fontSize: 11,
                                        color: palette.primary,
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: Text(
                                      'OCR: ${line.rawMedicineName}',
                                      style: TextStyle(
                                        fontWeight: FontWeight.w700,
                                        color: palette.textPrimary,
                                      ),
                                    ),
                                  ),
                                  if (unmatched)
                                    Container(
                                      padding: const EdgeInsets.symmetric(
                                          horizontal: 10, vertical: 4),
                                      decoration: BoxDecoration(
                                        color: palette.coral.withAlpha(35),
                                        borderRadius:
                                            BorderRadius.circular(999),
                                      ),
                                      child: Text(
                                        'Match Required',
                                        style: TextStyle(
                                          fontSize: 11,
                                          fontWeight: FontWeight.w700,
                                          color: palette.coral,
                                        ),
                                      ),
                                    ),
                                  IconButton(
                                    tooltip: 'Remove Row',
                                    icon: Icon(Icons.delete_outline,
                                        color: palette.coral),
                                    onPressed: () =>
                                        setState(() => _lines.removeAt(idx)),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 10),
                              DropdownButtonFormField<int?>(
                                initialValue: line.medicineId,
                                isExpanded: true,
                                decoration: const InputDecoration(
                                  labelText: 'Catalogue Medicine',
                                ),
                                items: [
                                  const DropdownMenuItem<int?>(
                                    value: null,
                                    child:
                                        Text('-- Select Catalogue Medicine --'),
                                  ),
                                  ..._catalogue.map(
                                    (m) => DropdownMenuItem<int?>(
                                      value: safeInt(m['medicine_id']),
                                      child: Text(
                                          '${m['brand_name']} (${m['strength']})'),
                                    ),
                                  ),
                                ],
                                onChanged: (v) {
                                  setState(() {
                                    line.medicineId = v;
                                    line.flagged = v == null;
                                  });
                                },
                              ),
                              const SizedBox(height: 10),
                              Row(
                                children: [
                                  Expanded(
                                    child: TextFormField(
                                      initialValue: line.batchNumber,
                                      decoration: const InputDecoration(
                                        labelText: 'Batch',
                                      ),
                                      onChanged: (v) => line.batchNumber = v,
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: TextFormField(
                                      initialValue: line.expiryDate,
                                      decoration: const InputDecoration(
                                        labelText: 'Expiry',
                                      ),
                                      onChanged: (v) => line.expiryDate = v,
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 10),
                              Row(
                                children: [
                                  Expanded(
                                    child: TextFormField(
                                      initialValue: line.quantity.toString(),
                                      keyboardType: TextInputType.number,
                                      decoration: const InputDecoration(
                                        labelText: 'Qty',
                                      ),
                                      onChanged: (v) =>
                                          line.quantity = int.tryParse(v) ?? 1,
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: TextFormField(
                                      initialValue: line.unitPrice.toString(),
                                      keyboardType:
                                          const TextInputType.numberWithOptions(
                                              decimal: true),
                                      decoration: const InputDecoration(
                                        labelText: 'Unit Price (₹)',
                                      ),
                                      onChanged: (v) => line.unitPrice =
                                          double.tryParse(v) ?? 0,
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                    );
                  }),
                ),
        ),
      ],
    );
  }

  Widget _buildReviewTablePanel(ClinicalPalette palette) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _buildReviewLinesList(palette),
        const SizedBox(height: 14),
        GradientActionButton(
          onPressed: _submitting ? null : _confirmAndSubmit,
          loading: _submitting,
          icon: const Icon(Icons.check_circle_outline_rounded),
          label: const Text('Confirm Purchase & Update Stock'),
        ),
      ],
    );
  }

  Widget _buildMobileAppView(BuildContext context, ClinicalPalette palette) {
    final user = ref.watch(authProvider).user;
    final totalUnits = _lines.fold<int>(0, (sum, l) => sum + l.quantity);

    return Stack(
      children: [
        CustomScrollView(
          slivers: [
            PocketHeroSliver(
              title: 'Scan Stock',
              subtitle: 'Shift Radar • Purchase Invoice OCR',
              expandedHeight: 192,
              actions: [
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
                  icon: const Icon(Icons.info_outline_rounded,
                      color: Colors.white),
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
                      _HeroStatPill(
                        label: 'Catalogue',
                        value: _catalogue.length,
                        suffix: ' SKUs',
                      ),
                      _HeroStatPill(
                        label: 'Rows',
                        value: _lines.length,
                      ),
                      _HeroStatPill(
                        label: 'Units',
                        value: totalUnits,
                      ),
                    ],
                  ),
                ],
              ),
            ),
            SliverToBoxAdapter(
              child: CurvedSheetContainer(
                overlapHero: true,
                padding: const EdgeInsets.fromLTRB(16, 18, 16, 175),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    _buildScanDropzoneCard(palette),
                    const SizedBox(height: 12),
                    _buildMetadataCard(palette),
                    const SizedBox(height: 12),
                    _buildReviewLinesList(palette),
                  ],
                ),
              ),
            ),
          ],
        ),
        Positioned(
          left: 16,
          right: 16,
          bottom: 92,
          child: Container(
            padding: const EdgeInsets.all(6),
            decoration: BoxDecoration(
              color: palette.card.withAlpha(242),
              borderRadius: BorderRadius.circular(24),
              border: Border.all(color: palette.cardBorder),
              boxShadow: palette.cardShadow,
            ),
            child: GradientActionButton(
              onPressed: _submitting ? null : _confirmAndSubmit,
              loading: _submitting,
              borderRadius: 20,
              icon: const Icon(Icons.check_circle_outline_rounded),
              label: const Text('Confirm Purchase & Update Stock'),
            ),
          ),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    ref.listen<({int seq, bool fromCamera})?>(
      pharmacistScanTriggerProvider,
      (prev, next) {
        if (next != null && next.seq != prev?.seq && !_scanning) {
          _scanInvoice(fromCamera: next.fromCamera);
        }
      },
    );

    if (_loadingCatalogue) return const SkeletonListView(itemCount: 3);
    final palette = ClinicalPalette.of(context);
    final isMobileApp = isAppExperience(context);

    return SuccessBurstOverlay(
      controller: _burstCtrl,
      child: isMobileApp
          ? _buildMobileAppView(context, palette)
          : SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 16, 20, 32),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    width: 410,
                    child: _buildScanAndMetadataPanel(palette),
                  ),
                  const SizedBox(width: 20),
                  Expanded(
                    child: _buildReviewTablePanel(palette),
                  ),
                ],
              ),
            ),
    );
  }
}

class _HeroStatPill extends StatelessWidget {
  final String label;
  final int value;
  final String suffix;

  const _HeroStatPill({
    required this.label,
    required this.value,
    this.suffix = '',
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
      decoration: BoxDecoration(
        color: Colors.white.withAlpha(30),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: Colors.white.withAlpha(42)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          AnimatedCountText(
            value: value,
            suffix: suffix,
            style: const TextStyle(
              color: Colors.white,
              fontWeight: FontWeight.w800,
              fontSize: 13,
            ),
          ),
          const SizedBox(width: 6),
          Text(
            label,
            style: const TextStyle(
              color: Colors.white70,
              fontSize: 12,
              fontWeight: FontWeight.w500,
            ),
          ),
        ],
      ),
    );
  }
}
