import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../core/network/api_client.dart';
import '../../core/services/license_doc_picker.dart';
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
  String _filter = 'PENDING';
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _pharmacies = [];
  final Set<int> _busyIds = {};
  final Set<int> _expandedLogIds = {};
  final Map<int, List<Map<String, dynamic>>> _logsByPharmacy = {};
  final Set<int> _loadingLogIds = {};

  @override
  void initState() {
    super.initState();
    _fetch();
  }

  int? _safeInt(dynamic v) => v is int ? v : int.tryParse('${v ?? ''}');

  Future<void> _fetch() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      Map<String, dynamic>? qp;
      if (_filter == 'FLAGGED') {
        qp = {'check_status': 'FLAGGED'};
      } else if (_filter != 'ALL') {
        qp = {'status': _filter};
      }
      final res = await ref.read(apiClientProvider).dio.get(
            '/admin/pharmacies',
            queryParameters: qp,
          );
      if (!mounted) return;
      final list = (res.data['pharmacies'] as List?)
              ?.map((e) => Map<String, dynamic>.from(e as Map))
              .toList() ??
          [];
      setState(() {
        _pharmacies = list;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      final err = ref.read(apiClientProvider).normalizeError(e);
      setState(() {
        _error = err.message;
        _loading = false;
      });
    }
  }

  void _showMsg(String message, {bool isError = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        backgroundColor: isError ? Theme.of(context).colorScheme.error : null,
      ),
    );
  }

  Future<void> _runAutoCheck(int pharmacyId) async {
    setState(() => _busyIds.add(pharmacyId));
    try {
      final res = await ref
          .read(apiClientProvider)
          .dio
          .post('/admin/pharmacies/$pharmacyId/verify-license');
      final check = res.data['license_check'];
      final status = check?['check_status'] ?? 'CHECKED';
      _showMsg('Pre-check completed: $status (manual portal check required for GENUINE).');
      await _fetch();
      if (_expandedLogIds.contains(pharmacyId)) {
        await _loadLogs(pharmacyId);
      }
    } catch (e) {
      _showMsg(ref.read(apiClientProvider).normalizeError(e).message, isError: true);
    } finally {
      if (mounted) setState(() => _busyIds.remove(pharmacyId));
    }
  }

  Future<void> _loadLogs(int pharmacyId) async {
    setState(() => _loadingLogIds.add(pharmacyId));
    try {
      final res = await ref
          .read(apiClientProvider)
          .dio
          .get('/admin/pharmacies/$pharmacyId/license-logs');
      if (!mounted) return;
      final logs = (res.data['logs'] as List?)
              ?.map((e) => Map<String, dynamic>.from(e as Map))
              .toList() ??
          [];
      setState(() {
        _logsByPharmacy[pharmacyId] = logs;
      });
    } catch (e) {
      _showMsg(ref.read(apiClientProvider).normalizeError(e).message, isError: true);
    } finally {
      if (mounted) setState(() => _loadingLogIds.remove(pharmacyId));
    }
  }

  Future<void> _toggleLogs(int pharmacyId) async {
    if (_expandedLogIds.contains(pharmacyId)) {
      setState(() => _expandedLogIds.remove(pharmacyId));
      return;
    }
    setState(() => _expandedLogIds.add(pharmacyId));
    await _loadLogs(pharmacyId);
  }

  Future<void> _viewCertificate(Map<String, dynamic> p, int pharmacyId) async {
    setState(() => _busyIds.add(pharmacyId));
    try {
      final res = await ref.read(apiClientProvider).dio.get<List<int>>(
            '/admin/pharmacies/$pharmacyId/license-document',
            options: Options(responseType: ResponseType.bytes),
          );
      if (!mounted) return;
      final bytes = Uint8List.fromList(res.data ?? const []);
      final fileName =
          (p['license_doc_file_name'] ?? 'license_certificate').toString();
      final mime =
          (p['license_doc_mime_type'] ?? res.headers.value('content-type') ?? '')
              .toString()
              .toLowerCase();
      final sha256 = (p['license_doc_sha256'] ?? '').toString();

      await showDialog<void>(
        context: context,
        builder: (ctx) => Dialog(
          insetPadding: const EdgeInsets.all(20),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 680, maxHeight: 620),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(18, 14, 10, 10),
                  child: Row(
                    children: [
                      const Icon(Icons.description_outlined),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              fileName,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                  fontWeight: FontWeight.w700, fontSize: 15),
                            ),
                            Text(
                              '$mime • ${(bytes.length / 1024).toStringAsFixed(1)} KB',
                              style: const TextStyle(fontSize: 12),
                            ),
                          ],
                        ),
                      ),
                      IconButton(
                        icon: const Icon(Icons.close),
                        onPressed: () => Navigator.pop(ctx),
                      ),
                    ],
                  ),
                ),
                const Divider(height: 1),
                Expanded(
                  child: mime.startsWith('image/')
                      ? Container(
                          color: Colors.black12,
                          child: InteractiveViewer(
                            minScale: 0.5,
                            maxScale: 4.0,
                            child: Center(
                              child: Image.memory(bytes, fit: BoxFit.contain),
                            ),
                          ),
                        )
                      : Padding(
                          padding: const EdgeInsets.all(24),
                          child: Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              const Icon(Icons.picture_as_pdf_rounded, size: 56),
                              const SizedBox(height: 12),
                              Text(
                                'PDF Certificate ($fileName)',
                                style: const TextStyle(
                                    fontWeight: FontWeight.w700, fontSize: 16),
                              ),
                              const SizedBox(height: 8),
                              if (sha256.isNotEmpty)
                                SelectableText(
                                  'SHA-256: $sha256',
                                  textAlign: TextAlign.center,
                                  style: const TextStyle(fontSize: 11.5),
                                ),
                              const SizedBox(height: 16),
                              if (kIsWeb)
                                FilledButton.icon(
                                  onPressed: () => LicenseDocPicker.openPdfInBrowserTab(
                                      bytes, fileName),
                                  icon: const Icon(Icons.open_in_new_rounded),
                                  label: const Text('Open PDF in Browser Tab'),
                                ),
                            ],
                          ),
                        ),
                ),
              ],
            ),
          ),
        ),
      );
    } catch (e) {
      _showMsg(ref.read(apiClientProvider).normalizeError(e).message, isError: true);
    } finally {
      if (mounted) setState(() => _busyIds.remove(pharmacyId));
    }
  }

  Future<void> _setManualVerdict(int pharmacyId, String verdict) async {
    final notesCtrl = TextEditingController();
    final isNotGenuine = verdict == 'NOT_GENUINE';

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(
          isNotGenuine
              ? 'Mark License NOT GENUINE'
              : 'Confirm Manual Portal Verification (GENUINE)',
        ),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              isNotGenuine
                  ? 'Provide clear findings explaining why this license failed manual Drugs Control verification (min 5 characters).'
                  : 'Confirm that you inspected the uploaded certificate and cross-checked this Drug License against official State Drugs Control records.',
            ),
            const SizedBox(height: 12),
            TextField(
              controller: notesCtrl,
              maxLines: 3,
              decoration: InputDecoration(
                labelText: isNotGenuine
                    ? 'Verification Notes (required)'
                    : 'Portal Reference / Notes (optional)',
                border: const OutlineInputBorder(),
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            style: isNotGenuine
                ? FilledButton.styleFrom(backgroundColor: Colors.redAccent)
                : null,
            onPressed: () {
              if (isNotGenuine && notesCtrl.text.trim().length < 5) {
                ScaffoldMessenger.of(ctx).showSnackBar(
                  const SnackBar(
                    content: Text('Please enter at least 5 characters of notes.'),
                  ),
                );
                return;
              }
              Navigator.pop(ctx, true);
            },
            child: Text(isNotGenuine ? 'Mark Not Genuine' : 'Mark Genuine'),
          ),
        ],
      ),
    );

    final notes = notesCtrl.text.trim();
    notesCtrl.dispose();
    if (confirmed != true) return;

    setState(() => _busyIds.add(pharmacyId));
    try {
      await ref.read(apiClientProvider).dio.patch(
        '/admin/pharmacies/$pharmacyId/license-verdict',
        data: {
          'verdict': verdict,
          if (notes.isNotEmpty) 'notes': notes,
        },
      );
      _showMsg('License verdict updated to $verdict.');
      await _fetch();
      if (_expandedLogIds.contains(pharmacyId)) await _loadLogs(pharmacyId);
    } catch (e) {
      _showMsg(ref.read(apiClientProvider).normalizeError(e).message, isError: true);
    } finally {
      if (mounted) setState(() => _busyIds.remove(pharmacyId));
    }
  }

  Future<void> _approvePharmacy(Map<String, dynamic> p, int pharmacyId) async {
    final checkStatus = (p['license_check_status'] ?? 'UNVERIFIED').toString();
    var overrideUnverified = false;
    var overrideNotes = '';

    if (checkStatus != 'GENUINE') {
      final notesCtrl = TextEditingController();
      var acknowledged = false;
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setDialogState) => AlertDialog(
            title: const Text('Override Unverified License Warning'),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'This pharmacy\'s license check status is "$checkStatus" (not manually marked GENUINE). Approving makes this pharmacy visible to patients.',
                ),
                const SizedBox(height: 10),
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  value: acknowledged,
                  onChanged: (v) => setDialogState(() => acknowledged = v ?? false),
                  title: const Text(
                    'I accept responsibility for approving via Admin override.',
                    style: TextStyle(fontSize: 13),
                  ),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: notesCtrl,
                  maxLines: 3,
                  decoration: const InputDecoration(
                    labelText: 'Override Justification (min 5 chars)',
                    border: OutlineInputBorder(),
                  ),
                ),
              ],
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: const Text('Cancel'),
              ),
              FilledButton(
                onPressed: () {
                  if (!acknowledged || notesCtrl.text.trim().length < 5) {
                    ScaffoldMessenger.of(ctx).showSnackBar(
                      const SnackBar(
                        content: Text(
                            'Check confirmation and enter at least 5 characters of override justification.'),
                      ),
                    );
                    return;
                  }
                  Navigator.pop(ctx, true);
                },
                child: const Text('Approve Override'),
              ),
            ],
          ),
        ),
      );
      overrideNotes = notesCtrl.text.trim();
      notesCtrl.dispose();
      if (confirmed != true) return;
      overrideUnverified = true;
    }

    setState(() => _busyIds.add(pharmacyId));
    try {
      await ref.read(apiClientProvider).dio.patch(
        '/admin/pharmacies/$pharmacyId/status',
        data: {
          'status': 'APPROVED',
          if (overrideUnverified) 'override_unverified': true,
          if (overrideNotes.isNotEmpty) 'override_notes': overrideNotes,
        },
      );
      _showMsg('Pharmacy approved.');
      await _fetch();
      if (_expandedLogIds.contains(pharmacyId)) await _loadLogs(pharmacyId);
    } catch (e) {
      _showMsg(ref.read(apiClientProvider).normalizeError(e).message, isError: true);
    } finally {
      if (mounted) setState(() => _busyIds.remove(pharmacyId));
    }
  }

  Future<void> _promptReject(int pharmacyId) async {
    final reasonCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Reject Pharmacy'),
        content: TextField(
          controller: reasonCtrl,
          maxLines: 3,
          decoration: const InputDecoration(
            labelText: 'Rejection Reason (required, min 3 chars)',
            border: OutlineInputBorder(),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Colors.redAccent),
            onPressed: () {
              if (reasonCtrl.text.trim().length < 3) {
                ScaffoldMessenger.of(ctx).showSnackBar(
                  const SnackBar(
                    content: Text('Please enter a rejection reason (min 3 chars).'),
                  ),
                );
                return;
              }
              Navigator.pop(ctx, true);
            },
            child: const Text('Reject'),
          ),
        ],
      ),
    );
    final reason = reasonCtrl.text.trim();
    reasonCtrl.dispose();
    if (ok != true) return;

    setState(() => _busyIds.add(pharmacyId));
    try {
      await ref.read(apiClientProvider).dio.patch(
        '/admin/pharmacies/$pharmacyId/status',
        data: {
          'status': 'REJECTED',
          'rejection_reason': reason,
        },
      );
      _showMsg('Pharmacy rejected.');
      await _fetch();
      if (_expandedLogIds.contains(pharmacyId)) await _loadLogs(pharmacyId);
    } catch (e) {
      _showMsg(ref.read(apiClientProvider).normalizeError(e).message, isError: true);
    } finally {
      if (mounted) setState(() => _busyIds.remove(pharmacyId));
    }
  }

  Future<void> _copyLicense(String license) async {
    await Clipboard.setData(ClipboardData(text: license));
    _showMsg('Copied license number: $license');
  }

  Future<void> _openPortalUrl(String rawUrl) async {
    final uri = Uri.tryParse(rawUrl.trim());
    if (uri == null || uri.scheme != 'https' || uri.host.isEmpty) return;
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final isMobileApp = isAppExperience(context);

    if (isMobileApp) {
      return _buildMobileAppView(context, palette);
    }

    return Column(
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
                        'Pharmacy Drug License Verification',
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
        _buildFilterBar(),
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
                            padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
                            itemCount: _pharmacies.length,
                            itemBuilder: (ctx, i) =>
                                _buildPharmacyItem(ctx, palette, _pharmacies[i], i),
                          ),
                        ),
        ),
      ],
    );
  }

  Widget _buildFilterBar() {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 6),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: SegmentedButton<String>(
          segments: const [
            ButtonSegment(value: 'PENDING', label: Text('Pending')),
            ButtonSegment(value: 'FLAGGED', label: Text('Flagged')),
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
    );
  }

  Widget _buildPharmacyItem(
    BuildContext context,
    ClinicalPalette palette,
    Map<String, dynamic> p,
    int index,
  ) {
    final id = _safeInt(p['pharmacy_id']);
    if (id == null) return const SizedBox.shrink();

    final status = (p['verification_status'] ?? '').toString();
    final checkStatus = (p['license_check_status'] ?? 'UNVERIFIED').toString();
    final checkMode = (p['license_check_mode'] ?? 'AUTO_PRECHECK').toString();
    final checkNotes = (p['license_check_notes'] ?? '').toString();
    final rejectionReason = (p['rejection_reason'] ?? '').toString();
    final license = (p['license_number'] ?? '').toString();
    final rawLicenseType = (p['license_type'] ?? '').toString().trim();
    final licenseType = rawLicenseType.isEmpty ? null : rawLicenseType;
    final expiryRaw = (p['license_expiry_date'] ?? '').toString();
    final expiryDate = expiryRaw.length >= 10 ? expiryRaw.substring(0, 10) : 'Not set';
    final hasDoc = p['has_license_document'] == true;
    final portalUrl = (p['official_portal_url'] ?? '').toString().trim();
    final isBusy = _busyIds.contains(id);
    final isLogsExpanded = _expandedLogIds.contains(id);
    final logs = _logsByPharmacy[id] ?? const [];
    final isLoadingLogs = _loadingLogIds.contains(id);

    return StaggeredEntrance(
      index: index,
      child: Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: ClinicalBentoCard(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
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
                        const SizedBox(height: 4),
                        Wrap(
                          spacing: 6,
                          runSpacing: 6,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            _LicenseCheckPill(
                              status: checkStatus,
                              checkMode: checkMode,
                              palette: palette,
                            ),
                            if (licenseType != null)
                              _TagPill(
                                label: licenseType,
                                bg: palette.inputFill,
                                fg: palette.textSecondary,
                              ),
                          ],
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
              const SizedBox(height: 10),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                decoration: BoxDecoration(
                  color: palette.inputFill,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: palette.cardBorder),
                ),
                child: Row(
                  children: [
                    Icon(Icons.badge_outlined, size: 18, color: palette.primary),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'License: $license  •  Expiry: $expiryDate',
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 13,
                          color: palette.textPrimary,
                        ),
                      ),
                    ),
                    IconButton(
                      tooltip: 'Copy License #',
                      visualDensity: VisualDensity.compact,
                      icon: const Icon(Icons.copy_rounded, size: 18),
                      onPressed: () => _copyLicense(license),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 8),
              Text(
                'Owner: ${p['owner_name']} (${p['owner_email'] ?? p['owner_phone'] ?? ''})',
                style: TextStyle(fontSize: 12.5, color: palette.textSecondary),
              ),
              Text(
                'Location: ${p['address']}${p['state'] != null ? ' • ${p['state']}' : ''}',
                style: TextStyle(fontSize: 12.5, color: palette.textSecondary),
              ),
              if (checkNotes.isNotEmpty) ...[
                const SizedBox(height: 8),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: palette.mintSurface.withAlpha(palette.isDark ? 45 : 90),
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Text(
                    checkNotes,
                    style: TextStyle(fontSize: 12, color: palette.textPrimary),
                  ),
                ),
              ],
              if (status == 'REJECTED' && rejectionReason.isNotEmpty) ...[
                const SizedBox(height: 6),
                Text(
                  'Rejection reason: $rejectionReason',
                  style: TextStyle(
                    color: palette.coral,
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  OutlinedButton.icon(
                    onPressed: isBusy ? null : () => _runAutoCheck(id),
                    icon: const Icon(Icons.fact_check_outlined, size: 17),
                    label: const Text('Run Auto Check'),
                  ),
                  if (hasDoc)
                    OutlinedButton.icon(
                      onPressed: isBusy ? null : () => _viewCertificate(p, id),
                      icon: const Icon(Icons.description_outlined, size: 17),
                      label: const Text('View Certificate'),
                    ),
                  if (portalUrl.isNotEmpty)
                    OutlinedButton.icon(
                      onPressed: () => _openPortalUrl(portalUrl),
                      icon: const Icon(Icons.open_in_new_rounded, size: 17),
                      label: const Text('Open Official Portal'),
                    ),
                  OutlinedButton.icon(
                    onPressed:
                        isBusy ? null : () => _setManualVerdict(id, 'GENUINE'),
                    icon: Icon(Icons.verified_outlined,
                        size: 17, color: palette.primary),
                    label: const Text('Mark Genuine'),
                  ),
                  OutlinedButton.icon(
                    onPressed:
                        isBusy ? null : () => _setManualVerdict(id, 'NOT_GENUINE'),
                    icon: Icon(Icons.gpp_bad_outlined,
                        size: 17, color: palette.coral),
                    label: const Text('Mark Not Genuine'),
                  ),
                  TextButton.icon(
                    onPressed: () => _toggleLogs(id),
                    icon: Icon(
                      isLogsExpanded ? Icons.expand_less : Icons.history_rounded,
                      size: 17,
                    ),
                    label: const Text('Audit Log'),
                  ),
                ],
              ),
              if (status != 'APPROVED') ...[
                const SizedBox(height: 10),
                Row(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    OutlinedButton(
                      onPressed: isBusy ? null : () => _promptReject(id),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: palette.coral,
                      ),
                      child: const Text('Reject'),
                    ),
                    const SizedBox(width: 8),
                    GradientActionButton(
                      onPressed: isBusy ? null : () => _approvePharmacy(p, id),
                      icon: isBusy
                          ? const SizedBox(
                              width: 16,
                              height: 16,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: Colors.white,
                              ),
                            )
                          : const Icon(Icons.check_circle_outline_rounded),
                      label: const Text('Approve'),
                      padding: const EdgeInsets.symmetric(
                          horizontal: 16, vertical: 10),
                    ),
                  ],
                ),
              ],
              if (isLogsExpanded) ...[
                const Divider(height: 20),
                if (isLoadingLogs)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 8),
                    child: LinearProgressIndicator(),
                  )
                else if (logs.isEmpty)
                  Text(
                    'No verification audit entries recorded yet.',
                    style: TextStyle(fontSize: 12, color: palette.textSecondary),
                  )
                else
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Verification Audit Trail',
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 12.5,
                          color: palette.textPrimary,
                        ),
                      ),
                      const SizedBox(height: 6),
                      ...logs.map((log) {
                        final action = (log['action'] ?? '').toString();
                        final after = (log['check_status_after'] ?? '').toString();
                        final actor = (log['actor_name'] ?? 'System').toString();
                        final note = (log['notes'] ?? '').toString();
                        final created = (log['created_at'] ?? '').toString();
                        return Padding(
                          padding: const EdgeInsets.only(bottom: 6),
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              const Icon(Icons.circle, size: 7),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  '$action${after.isNotEmpty ? ' → $after' : ''} by $actor${note.isNotEmpty ? ': $note' : ''}${created.length >= 16 ? ' (${created.substring(0, 16).replaceFirst('T', ' ')})' : ''}',
                                  style: TextStyle(
                                    fontSize: 11.5,
                                    color: palette.textSecondary,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        );
                      }),
                    ],
                  ),
              ],
            ],
          ),
        ),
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
            title: 'License Approvals',
            subtitle: 'Drug control compliance & review',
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
                onPressed: () =>
                    ref.read(themeModeProvider.notifier).toggle(),
              ),
              IconButton(
                tooltip: 'About & Legal',
                icon: const Icon(Icons.info_outline_rounded,
                    color: Colors.white),
                onPressed: () => showPocketInfoSheet(
                  context,
                  roleLabel: 'Admin Console',
                  userName: user?.fullName,
                  onSignOut: () => ref.read(authProvider.notifier).logout(),
                ),
              ),
              IconButton(
                tooltip: 'Sign Out',
                icon: const Icon(Icons.logout_rounded, color: Colors.white),
                onPressed: () => ref.read(authProvider.notifier).logout(),
              ),
            ],
            expandedBody: Column(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                Row(
                  children: [
                    if (user?.fullName != null)
                      Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 10, vertical: 5),
                        decoration: BoxDecoration(
                          color: Colors.white.withAlpha(32),
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: Text(
                          user!.fullName,
                          style: const TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w700,
                            fontSize: 12,
                          ),
                        ),
                      ),
                    const Spacer(),
                    AnimatedCountText(
                      value: _pharmacies.length,
                      style: const TextStyle(
                        color: Colors.white,
                        fontWeight: FontWeight.w800,
                        fontSize: 13,
                      ),
                    ),
                    Text(
                      ' $_filter',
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
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: SegmentedButton<String>(
                      segments: const [
                        ButtonSegment(value: 'PENDING', label: Text('Pending')),
                        ButtonSegment(value: 'FLAGGED', label: Text('Flagged')),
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
                  const SizedBox(height: 14),
                  if (_loading)
                    const SizedBox(
                      height: 360,
                      child: SkeletonListView(itemCount: 3),
                    )
                  else if (_error != null)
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
                    ..._pharmacies.asMap().entries.map(
                          (entry) => _buildPharmacyItem(
                            context,
                            palette,
                            entry.value,
                            entry.key,
                          ),
                        ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _LicenseCheckPill extends StatelessWidget {
  final String status;
  final String checkMode;
  final ClinicalPalette palette;

  const _LicenseCheckPill({
    required this.status,
    this.checkMode = 'AUTO_PRECHECK',
    required this.palette,
  });

  String _baseLabel() {
    switch (status) {
      case 'FORMAT_VALID':
        return 'Format OK — Not Verified';
      case 'FORMAT_INVALID':
        return 'Format Invalid';
      case 'DUPLICATE':
        return 'Duplicate';
      case 'EXPIRED':
        return 'Expired';
      case 'NEEDS_MANUAL_REVIEW':
        return 'Needs Manual Review';
      case 'OCR_MATCHED':
        return 'OCR Matched — Not Verified';
      case 'OCR_MISMATCH':
        return 'OCR Mismatch';
      case 'UNVERIFIED':
        return 'Unverified';
      case 'GENUINE':
        return 'Genuine';
      case 'NOT_GENUINE':
        return 'Not Genuine';
      default:
        return 'Unverified';
    }
  }

  String _displayLabel() {
    final base = _baseLabel();
    return checkMode == 'SANDBOX_DEMO' ? '$base (Sandbox)' : base;
  }

  @override
  Widget build(BuildContext context) {
    Color bg;
    Color fg;
    switch (status) {
      case 'GENUINE':
        bg = palette.mintSurface;
        fg = palette.primary;
        break;
      case 'FORMAT_VALID':
        bg = const Color(0xFF0EA5E9).withAlpha(28);
        fg = const Color(0xFF0369A1);
        break;
      case 'FORMAT_INVALID':
      case 'DUPLICATE':
      case 'EXPIRED':
      case 'NOT_GENUINE':
        bg = palette.coral.withAlpha(30);
        fg = palette.coral;
        break;
      case 'NEEDS_MANUAL_REVIEW':
        bg = const Color(0xFFFFB020).withAlpha(32);
        fg = const Color(0xFFB45309);
        break;
      default:
        bg = palette.inputFill;
        fg = palette.textSecondary;
    }

    return _TagPill(label: _displayLabel(), bg: bg, fg: fg);
  }
}

class _TagPill extends StatelessWidget {
  final String label;
  final Color bg;
  final Color fg;

  const _TagPill({required this.label, required this.bg, required this.fg});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(10),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 11,
          fontWeight: FontWeight.w700,
          color: fg,
        ),
      ),
    );
  }
}
