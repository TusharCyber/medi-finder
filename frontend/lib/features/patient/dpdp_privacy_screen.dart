import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/config/app_config.dart';
import '../../core/network/api_client.dart';
import '../../core/services/local_alarm_service.dart';
import '../../core/services/localized_strings.dart';
import '../../core/services/offline_rx_store.dart';
import '../../core/theme/app_theme.dart';
import '../auth/auth_provider.dart';

class DpdpPrivacyScreen extends ConsumerStatefulWidget {
  final bool? enableDoctorRxQr;

  const DpdpPrivacyScreen({super.key, this.enableDoctorRxQr});

  @override
  ConsumerState<DpdpPrivacyScreen> createState() => _DpdpPrivacyScreenState();
}

class _DpdpPrivacyScreenState extends ConsumerState<DpdpPrivacyScreen> {
  static const List<String> _allPurposes = [
    'MEDICATION_ALARMS',
    'DOCTOR_SHARE',
    'CAREGIVER_ALERTS',
  ];

  List<String> get _visiblePurposes =>
      (widget.enableDoctorRxQr ?? AppConfig.enableDoctorRxQr)
          ? _allPurposes
          : const ['MEDICATION_ALARMS', 'CAREGIVER_ALERTS'];

  final _caregiverNameCtrl = TextEditingController();
  final _caregiverContactCtrl = TextEditingController();
  final _grievanceDescCtrl = TextEditingController();

  String _grievanceCategory = 'CONSENT_ISSUE';
  bool _loading = true;
  bool _submitting = false;
  String? _error;
  String? _statusMessage;

  Set<String> _activePurposes = {};
  Map<String, dynamic>? _notice;
  List<Map<String, dynamic>> _caregivers = [];
  List<Map<String, dynamic>> _grievances = [];

  @override
  void initState() {
    super.initState();
    _loadData();
  }

  @override
  void dispose() {
    _caregiverNameCtrl.dispose();
    _caregiverContactCtrl.dispose();
    _grievanceDescCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadData() async {
    final lang = ref.read(appLangProvider);
    setState(() {
      _loading = true;
      _error = null;
    });
    final api = ref.read(apiClientProvider);
    try {
      final responses = await Future.wait([
        api.dio.get('/v1/patient/consent/notices', queryParameters: {'lang': lang}),
        api.dio.get('/v1/patient/consents'),
        api.dio.get('/v1/patient/caregivers'),
        api.dio.get('/v1/patient/grievances'),
      ]);

      final active = (responses[1].data['active_purposes'] as List? ?? const [])
          .map((e) => e.toString())
          .toSet();

      if (!mounted) return;
      setState(() {
        _notice = responses[0].data is Map
            ? Map<String, dynamic>.from(responses[0].data as Map)
            : null;
        _activePurposes = active;
        _caregivers = (responses[2].data['caregivers'] as List? ?? const [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        _grievances = (responses[3].data['grievances'] as List? ?? const [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        _loading = false;
      });
    } catch (e) {
      final err = api.normalizeError(e);
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = err.message;
      });
    }
  }

  Future<void> _toggleConsent(String purpose, bool enable) async {
    final lang = ref.read(appLangProvider);
    setState(() {
      _submitting = true;
      _error = null;
      _statusMessage = null;
    });
    final api = ref.read(apiClientProvider);
    try {
      final endpoint = enable
          ? '/v1/patient/consents/$purpose/grant'
          : '/v1/patient/consents/$purpose/withdraw';
      await api.dio.post(
        endpoint,
        data: {'channel': 'MOBILE_APP', 'language': lang},
      );
      if (!mounted) return;
      setState(() {
        if (enable) {
          _activePurposes.add(purpose);
          _statusMessage = 'Consent granted for $purpose.';
        } else {
          _activePurposes.remove(purpose);
          _statusMessage = purpose == 'DOCTOR_SHARE'
              ? 'DOCTOR_SHARE withdrawn — doctor sharing revoked immediately.'
              : 'Consent withdrawn for $purpose.';
        }
        _submitting = false;
      });
      await _loadData();
    } catch (e) {
      final err = api.normalizeError(e);
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _error = err.message;
      });
    }
  }

  Future<void> _inviteCaregiver() async {
    final contact = _caregiverContactCtrl.text.trim();
    if (contact.length < 3) {
      setState(() => _error = 'Enter caregiver email or phone number.');
      return;
    }
    setState(() {
      _submitting = true;
      _error = null;
      _statusMessage = null;
    });
    final api = ref.read(apiClientProvider);
    try {
      await api.dio.post(
        '/v1/patient/caregivers/invite',
        data: {
          'caregiver_contact': contact,
          if (_caregiverNameCtrl.text.trim().length >= 2)
            'caregiver_name': _caregiverNameCtrl.text.trim(),
        },
      );
      _caregiverNameCtrl.clear();
      _caregiverContactCtrl.clear();
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _statusMessage = 'Caregiver invited under CAREGIVER_ALERTS consent.';
      });
      await _loadData();
    } catch (e) {
      final err = api.normalizeError(e);
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _error = err.message;
      });
    }
  }

  Future<void> _revokeCaregiver(String id) async {
    setState(() {
      _submitting = true;
      _error = null;
    });
    final api = ref.read(apiClientProvider);
    try {
      await api.dio.post('/v1/patient/caregivers/$id/revoke');
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _statusMessage = 'Caregiver access revoked.';
      });
      await _loadData();
    } catch (e) {
      final err = api.normalizeError(e);
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _error = err.message;
      });
    }
  }

  Future<void> _submitGrievance() async {
    final desc = _grievanceDescCtrl.text.trim();
    if (desc.length < 10) {
      setState(() => _error = 'Please enter at least 10 characters for your grievance.');
      return;
    }
    setState(() {
      _submitting = true;
      _error = null;
      _statusMessage = null;
    });
    final api = ref.read(apiClientProvider);
    try {
      await api.dio.post(
        '/v1/patient/grievances',
        data: {
          'category': _grievanceCategory,
          'description': desc,
        },
      );
      _grievanceDescCtrl.clear();
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _statusMessage = 'Privacy grievance submitted (90-day SLA tracked).';
      });
      await _loadData();
    } catch (e) {
      final err = api.normalizeError(e);
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _error = err.message;
      });
    }
  }

  Future<void> _confirmAndEraseAccount() async {
    final lang = ref.read(appLangProvider);
    final confirmCtrl = TextEditingController();
    final palette = ClinicalPalette.of(context);

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(LocalizedStrings.t(lang, 'deleteMyData')),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(LocalizedStrings.t(lang, 'eraseWarning')),
            const SizedBox(height: 12),
            Text(
              LocalizedStrings.t(lang, 'typeDeletePrompt'),
              style: const TextStyle(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: confirmCtrl,
              decoration: const InputDecoration(hintText: 'DELETE'),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: palette.coral),
            onPressed: () {
              if (confirmCtrl.text.trim() == 'DELETE') {
                Navigator.pop(ctx, true);
              }
            },
            child: Text(LocalizedStrings.t(lang, 'confirmErase')),
          ),
        ],
      ),
    );
    confirmCtrl.dispose();

    if (confirmed != true) return;
    setState(() => _submitting = true);
    final api = ref.read(apiClientProvider);
    try {
      await api.dio.post(
        '/v1/patient/account/erasure-request',
        data: {'confirm_phrase': 'DELETE'},
      );
      await LocalAlarmService.cancelAllMedicationAlarms();
      await OfflineRxStore.clearAllLocalData();
      if (!mounted) return;
      await ref.read(authProvider.notifier).logout();
    } catch (e) {
      final err = api.normalizeError(e);
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _error = err.message;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final lang = ref.watch(appLangProvider);
    final palette = ClinicalPalette.of(context);
    final purposesNotice = _notice?['purposes'] is Map
        ? Map<String, dynamic>.from(_notice!['purposes'] as Map)
        : <String, dynamic>{};

    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 110),
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      LocalizedStrings.t(lang, 'privacyTitle'),
                      style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                            fontWeight: FontWeight.w800,
                          ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      LocalizedStrings.t(lang, 'privacySubtitle'),
                      style: TextStyle(
                        fontSize: 12.5,
                        color: palette.textSecondary,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              SegmentedButton<String>(
                segments: LocalizedStrings.supportedLanguages
                    .map((l) => ButtonSegment(value: l.code, label: Text(l.label)))
                    .toList(),
                selected: {lang},
                onSelectionChanged: (sel) async {
                  await ref
                      .read(appLangProvider.notifier)
                      .setLanguage(sel.first);
                  await _loadData();
                },
                showSelectedIcon: false,
              ),
            ],
          ),
          const SizedBox(height: 12),

          if (_error != null)
            Container(
              padding: const EdgeInsets.all(12),
              margin: const EdgeInsets.only(bottom: 12),
              decoration: BoxDecoration(
                color: palette.coral.withAlpha(24),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: palette.coral),
              ),
              child: Text(_error!, style: TextStyle(color: palette.coral)),
            ),

          if (_statusMessage != null)
            Container(
              padding: const EdgeInsets.all(12),
              margin: const EdgeInsets.only(bottom: 12),
              decoration: BoxDecoration(
                color: palette.mintSurface,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: palette.primary),
              ),
              child: Text(
                _statusMessage!,
                style: TextStyle(
                  color: palette.primary,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),

          if (_loading && _notice == null)
            const Padding(
              padding: EdgeInsets.all(24),
              child: Center(child: CircularProgressIndicator()),
            )
          else ...[
            // Consent Notice Header
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Icon(Icons.verified_user_rounded, color: palette.primary),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            'DPDP Consent Controls (${_notice?['notice_version'] ?? 'v1.0.0'})',
                            style: const TextStyle(
                              fontWeight: FontWeight.w800,
                              fontSize: 16,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    Text(
                      (_notice?['withdrawal_method'] ??
                              'Withdraw consent anytime with one tap.')
                          .toString(),
                      style: TextStyle(
                        fontSize: 12.5,
                        color: palette.textSecondary,
                      ),
                    ),
                    const SizedBox(height: 12),
                    ..._visiblePurposes.map((purpose) {
                      final info = purposesNotice[purpose] is Map
                          ? Map<String, dynamic>.from(
                              purposesNotice[purpose] as Map,
                            )
                          : <String, dynamic>{};
                      final active = _activePurposes.contains(purpose);
                      return Padding(
                        padding: const EdgeInsets.only(bottom: 10),
                        child: Material(
                          color: active ? palette.mintSurface : palette.background,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(14),
                            side: BorderSide(
                              color: active
                                  ? palette.primary.withAlpha(90)
                                  : palette.cardBorder,
                            ),
                          ),
                          child: Padding(
                            padding: const EdgeInsets.all(12),
                            child: SwitchListTile(
                              contentPadding: EdgeInsets.zero,
                              value: active,
                              onChanged: _submitting
                                  ? null
                                  : (v) => _toggleConsent(purpose, v),
                              title: Text(
                                (info['title'] ?? purpose).toString(),
                                style: const TextStyle(fontWeight: FontWeight.w800),
                              ),
                              subtitle: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  if (info['data_collected'] != null)
                                    Padding(
                                      padding: const EdgeInsets.only(top: 4),
                                      child: Text(
                                        'Data: ${info['data_collected']}',
                                        style: const TextStyle(fontSize: 12),
                                      ),
                                    ),
                                  if (info['purpose_detail'] != null)
                                    Padding(
                                      padding: const EdgeInsets.only(top: 2),
                                      child: Text(
                                        info['purpose_detail'].toString(),
                                        style: TextStyle(
                                          fontSize: 12,
                                          color: palette.textSecondary,
                                        ),
                                      ),
                                    ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      );
                    }),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 14),

            // Caregiver Alerts Scoped to CAREGIVER_ALERTS
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      LocalizedStrings.t(lang, 'caregiversTitle'),
                      style: const TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 16,
                      ),
                    ),
                    const SizedBox(height: 6),
                    if (!_activePurposes.contains('CAREGIVER_ALERTS'))
                      Text(
                        'Enable CAREGIVER_ALERTS above before inviting a caregiver.',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: palette.coral,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: _caregiverNameCtrl,
                      decoration: const InputDecoration(
                        labelText: 'Caregiver Name (optional)',
                      ),
                    ),
                    const SizedBox(height: 8),
                    TextField(
                      controller: _caregiverContactCtrl,
                      decoration: const InputDecoration(
                        labelText: 'Caregiver Email or Phone',
                      ),
                    ),
                    const SizedBox(height: 10),
                    FilledButton.icon(
                      onPressed: _submitting ? null : _inviteCaregiver,
                      icon: const Icon(Icons.person_add_alt_1_rounded, size: 18),
                      label: Text(LocalizedStrings.t(lang, 'inviteCaregiver')),
                    ),
                    if (_caregivers.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      ..._caregivers.map((cg) {
                        final isActive = cg['status'] == 'ACTIVE';
                        return ListTile(
                          contentPadding: EdgeInsets.zero,
                          leading: Icon(
                            Icons.people_alt_rounded,
                            color: isActive ? palette.primary : palette.textSecondary,
                          ),
                          title: Text(
                            (cg['caregiver_name'] ?? cg['caregiver_contact'])
                                .toString(),
                            style: const TextStyle(fontWeight: FontWeight.w700),
                          ),
                          subtitle: Text(
                            '${cg['caregiver_contact']} • ${cg['status']}',
                            style: const TextStyle(fontSize: 12),
                          ),
                          trailing: isActive
                              ? TextButton(
                                  onPressed: _submitting
                                      ? null
                                      : () => _revokeCaregiver(
                                            cg['id'].toString(),
                                          ),
                                  child: Text(LocalizedStrings.t(lang, 'revoke')),
                                )
                              : null,
                        );
                      }),
                    ],
                  ],
                ),
              ),
            ),
            const SizedBox(height: 14),

            // Privacy Grievances (<= 90-day SLA)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      LocalizedStrings.t(lang, 'grievancesTitle'),
                      style: const TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 16,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'Data Protection Contact: ${_notice?['grievance_contact'] ?? 'medifindsupport@gmail.com'}',
                      style: TextStyle(
                        fontSize: 12,
                        color: palette.textSecondary,
                      ),
                    ),
                    const SizedBox(height: 10),
                    DropdownButtonFormField<String>(
                      initialValue: _grievanceCategory,
                      decoration: const InputDecoration(labelText: 'Category'),
                      items: const [
                        DropdownMenuItem(
                            value: 'CONSENT_ISSUE',
                            child: Text('Consent Issue')),
                        DropdownMenuItem(
                            value: 'CORRECTION_REQUEST',
                            child: Text('Data Correction')),
                        DropdownMenuItem(
                            value: 'ERASURE_REQUEST',
                            child: Text('Erasure Request')),
                        DropdownMenuItem(
                            value: 'ACCESS_REQUEST',
                            child: Text('Data Access Request')),
                        DropdownMenuItem(
                            value: 'SECURITY_CONCERN',
                            child: Text('Security Concern')),
                        DropdownMenuItem(value: 'OTHER', child: Text('Other')),
                      ],
                      onChanged: (v) {
                        if (v != null) setState(() => _grievanceCategory = v);
                      },
                    ),
                    const SizedBox(height: 8),
                    TextField(
                      controller: _grievanceDescCtrl,
                      maxLines: 3,
                      decoration: const InputDecoration(
                        labelText: 'Describe your privacy request or grievance',
                      ),
                    ),
                    const SizedBox(height: 10),
                    FilledButton.tonalIcon(
                      onPressed: _submitting ? null : _submitGrievance,
                      icon: const Icon(Icons.support_agent_rounded, size: 18),
                      label: Text(LocalizedStrings.t(lang, 'submitGrievance')),
                    ),
                    if (_grievances.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      ..._grievances.map(
                        (g) => ListTile(
                          contentPadding: EdgeInsets.zero,
                          title: Text('${g['category']} • ${g['status']}'),
                          subtitle: Text(
                            (g['description'] ?? '').toString(),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
            const SizedBox(height: 14),

            // Account Erasure / Delete My Data
            Card(
              color: palette.coral.withAlpha(14),
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Icon(Icons.delete_forever_rounded, color: palette.coral),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            LocalizedStrings.t(lang, 'deleteMyData'),
                            style: TextStyle(
                              fontWeight: FontWeight.w800,
                              fontSize: 16,
                              color: palette.coral,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Text(
                      LocalizedStrings.t(lang, 'eraseWarning'),
                      style: const TextStyle(fontSize: 12.5),
                    ),
                    const SizedBox(height: 12),
                    FilledButton.icon(
                      style: FilledButton.styleFrom(
                        backgroundColor: palette.coral,
                      ),
                      onPressed: _submitting ? null : _confirmAndEraseAccount,
                      icon: const Icon(Icons.warning_amber_rounded),
                      label: Text(LocalizedStrings.t(lang, 'deleteMyData')),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
