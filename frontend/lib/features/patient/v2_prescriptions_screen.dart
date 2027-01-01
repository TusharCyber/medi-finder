import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../core/config/app_config.dart';
import '../../core/network/api_client.dart';
import '../../core/providers/role_sync_providers.dart';
import '../../core/services/local_alarm_service.dart';
import '../../core/services/localized_strings.dart';
import '../../core/services/offline_rx_store.dart';
import '../../core/services/rx_qr_parser.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/botanical_motion.dart';
import 'widgets/rx_qr_scanner_sheet.dart';

class V2PrescriptionsScreen extends ConsumerStatefulWidget {
  final bool? enableDoctorRxQr;

  const V2PrescriptionsScreen({super.key, this.enableDoctorRxQr});

  @override
  ConsumerState<V2PrescriptionsScreen> createState() =>
      _V2PrescriptionsScreenState();
}

class _V2PrescriptionsScreenState
    extends ConsumerState<V2PrescriptionsScreen> {
  final _qrCtrl = TextEditingController();

  bool get _doctorQrEnabled =>
      widget.enableDoctorRxQr ?? AppConfig.enableDoctorRxQr;

  bool _loading = true;
  bool _previewing = false;
  bool _claiming = false;
  bool _offlineMode = false;
  String? _error;
  String? _bannerNotice;

  Map<String, dynamic>? _preview;
  // DPDP: consent checkboxes MUST start unticked by default.
  bool _grantDoctorShare = false;
  bool _activateAlarms = false;

  List<Map<String, dynamic>> _prescriptions = [];
  final Map<String, Map<String, dynamic>> _rxDetails = {};
  final Set<String> _loadingDetailIds = {};

  int? _adherence7d;
  int? _adherence30d;

  @override
  void initState() {
    super.initState();
    _loadAll();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_doctorQrEnabled) return;
      final pendingToken = ref.read(pendingRxDeepLinkProvider);
      if (pendingToken != null && pendingToken.isNotEmpty) {
        _consumeDeepLink(pendingToken);
      }
    });
  }

  @override
  void dispose() {
    _qrCtrl.dispose();
    super.dispose();
  }

  void _consumeDeepLink(String token) {
    _qrCtrl.text = token;
    ref.read(pendingRxDeepLinkProvider.notifier).state = null;
    _previewQr();
  }

  Future<void> _loadAll() async {
    setState(() {
      _loading = true;
      _error = null;
    });

    final cachedList = await OfflineRxStore.loadCachedRxList();
    final cachedDetails = await OfflineRxStore.loadAllRxDetails();
    if (mounted) {
      setState(() {
        _prescriptions = cachedList;
        _rxDetails.addAll(cachedDetails);
      });
    }

    final api = ref.read(apiClientProvider);
    try {
      final responses = await Future.wait([
        if (_doctorQrEnabled)
          api.dio.get('/v1/patient/rx')
        else
          Future<dynamic>.value(null),
        api.dio.get('/v1/patient/adherence/summary', queryParameters: {'days': 7}),
        api.dio.get('/v1/patient/adherence/summary', queryParameters: {'days': 30}),
      ]);

      var rxList = cachedList;
      if (_doctorQrEnabled && responses[0] != null) {
        rxList = (responses[0].data['prescriptions'] as List? ?? const [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        await OfflineRxStore.saveCachedRxList(rxList);
      }

      // Sync any pending offline events opportunistically when connected.
      unawaited(ref.read(offlineAdherenceProvider.notifier).syncNow(silent: true));

      if (!mounted) return;
      setState(() {
        _prescriptions = rxList;
        _adherence7d =
            (responses[1].data['adherence_percent'] as num?)?.toInt();
        _adherence30d =
            (responses[2].data['adherence_percent'] as num?)?.toInt();
        _offlineMode = false;
        _loading = false;
      });
    } catch (e) {
      final err = api.normalizeError(e);
      if (!mounted) return;
      setState(() {
        _offlineMode = true;
        _loading = false;
        if (cachedList.isEmpty) {
          _error = err.message;
        }
      });
    }
  }

  Future<void> _pasteFromClipboard() async {
    final data = await Clipboard.getData(Clipboard.kTextPlain);
    final txt = data?.text?.trim() ?? '';
    if (txt.isEmpty) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Clipboard is empty')),
      );
      return;
    }
    _qrCtrl.text = txt;
    await _previewQr();
  }

  Future<void> _openQrScanner() async {
    if (!_doctorQrEnabled) return;
    final lang = ref.read(appLangProvider);
    final scanned = await Navigator.of(context).push<String>(
      MaterialPageRoute(
        fullscreenDialog: true,
        builder: (_) => RxQrScannerSheet(lang: lang),
      ),
    );
    if (!mounted || scanned == null || scanned.trim().isEmpty) return;
    _qrCtrl.text = scanned.trim();
    await _previewQr();
  }

  Future<void> _previewQr() async {
    final lang = ref.read(appLangProvider);
    final input = _qrCtrl.text.trim();
    final parsed = RxQrParser.parse(input);
    if (!parsed.isValid) {
      setState(() {
        _preview = null;
        _error = parsed.errorCode == 'INVALID_QR_DOMAIN'
            ? LocalizedStrings.t(lang, 'qrInvalidDomain')
            : LocalizedStrings.t(lang, 'qrInvalidFormat');
      });
      return;
    }
    setState(() {
      _previewing = true;
      _error = null;
      _bannerNotice = null;
    });
    final api = ref.read(apiClientProvider);
    try {
      final res = await api.dio.post(
        '/v1/patient/rx/preview-qr',
        data: {'qr_token_or_url': input},
      );
      if (!mounted) return;
      setState(() {
        _preview = res.data['preview'] is Map
            ? Map<String, dynamic>.from(res.data['preview'] as Map)
            : null;
        _grantDoctorShare = false;
        _activateAlarms = false;
        _previewing = false;
      });
    } catch (e) {
      final err = api.normalizeError(e);
      if (!mounted) return;
      setState(() {
        _previewing = false;
        _preview = null;
        _error = err.message;
      });
    }
  }

  Future<void> _claimQr() async {
    final input = _qrCtrl.text.trim();
    if (input.length < 8) return;

    final lang = ref.read(appLangProvider);
    final requestedAlarms = _activateAlarms;
    setState(() {
      _claiming = true;
      _error = null;
      _bannerNotice = null;
    });
    final api = ref.read(apiClientProvider);
    try {
      final res = await api.dio.post(
        '/v1/patient/rx/claim-qr',
        data: {
          'qr_token_or_url': input,
          'grant_doctor_share': _grantDoctorShare,
          'activate_alarms': requestedAlarms,
          'language': lang,
        },
      );
      final payload = Map<String, dynamic>.from(res.data as Map);
      await ref.read(offlineAdherenceProvider.notifier).ingestClaimPayload(payload);
      if (requestedAlarms) {
        await LocalAlarmService.rescheduleFromStore(lang: lang);
        final canExact = await LocalAlarmService.canScheduleExactAlarms();
        if (!canExact && mounted) {
          await LocalAlarmService.showExactAlarmRationaleDialog(context, lang);
        }
      }

      if (!mounted) return;
      setState(() {
        _claiming = false;
        _preview = null;
        _qrCtrl.clear();
        _grantDoctorShare = false;
        _activateAlarms = false;
        _bannerNotice = payload['already_claimed_by_you'] == true
            ? 'Prescription refreshed and cached for offline use.'
            : 'Prescription claimed and saved for offline reminders.';
      });
      await _loadAll();
    } catch (e) {
      final err = api.normalizeError(e);
      if (!mounted) return;
      setState(() {
        _claiming = false;
        _error = err.code == 'CONSENT_REQUIRED'
            ? LocalizedStrings.t(lang, 'consentRequiredWarn')
            : err.message;
      });
    }
  }

  Future<void> _loadRxDetail(String rxId) async {
    if (_loadingDetailIds.contains(rxId)) return;
    setState(() => _loadingDetailIds.add(rxId));
    final api = ref.read(apiClientProvider);
    try {
      final res = await api.dio.get('/v1/patient/rx/$rxId');
      final detail = Map<String, dynamic>.from(res.data as Map);
      await OfflineRxStore.saveRxDetail(rxId, detail);
      if (!mounted) return;
      setState(() {
        _rxDetails[rxId] = detail;
        _loadingDetailIds.remove(rxId);
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _loadingDetailIds.remove(rxId));
    }
  }

  Future<void> _openPdfDownload(Map<String, dynamic>? pdfDownload) async {
    final relativeUrl = pdfDownload?['url']?.toString() ?? '';
    if (relativeUrl.isEmpty) return;
    final origin = AppConfig.apiBaseUrl.replaceFirst(RegExp(r'/api$'), '');
    final uri = Uri.parse(
      relativeUrl.startsWith('http') ? relativeUrl : '$origin$relativeUrl',
    );
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  void _findNearbyStock(String medicineName) {
    final prevQuery = ref.read(patientSearchPrefillProvider);
    ref.read(patientSearchPrefillProvider.notifier).state = (
      seq: (prevQuery?.seq ?? 0) + 1,
      query: medicineName,
    );
    final prevTab = ref.read(patientTabTargetProvider);
    ref.read(patientTabTargetProvider.notifier).state = (
      seq: (prevTab?.seq ?? 0) + 1,
      tabIndex: 0,
    );
  }

  Future<void> _handleSkipAlarm(OfflineAlarmItem alarm) async {
    final reasonCtrl = TextEditingController();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Skip ${alarm.medicineName}?'),
        content: TextField(
          controller: reasonCtrl,
          decoration: const InputDecoration(
            labelText: 'Optional reason (e.g., side effects, out of stock)',
          ),
          maxLines: 2,
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Confirm Skip'),
          ),
        ],
      ),
    );
    if (confirmed == true) {
      await ref.read(offlineAdherenceProvider.notifier).recordAlarmAction(
            alarm: alarm,
            action: 'SKIPPED',
            skipReason: reasonCtrl.text.trim(),
          );
    }
    reasonCtrl.dispose();
  }

  Future<void> _openManualReminderDialog({OfflineAlarmItem? existing}) async {
    final lang = ref.read(appLangProvider);
    final result = await showDialog<
        ({
          String name,
          String strength,
          String dosage,
          String meal,
          List<String> times,
        })>(
      context: context,
      builder: (_) => _ManualReminderDialog(lang: lang, existing: existing),
    );

    if (result != null && mounted) {
      await ref.read(offlineAdherenceProvider.notifier).addOrUpdateManualAlarm(
            id: existing?.id,
            medicineName: result.name,
            strength: result.strength,
            dosageInstructions: result.dosage,
            mealRelation: result.meal,
            alarmTimes: result.times,
            lang: lang,
          );
      final canExact = await LocalAlarmService.canScheduleExactAlarms();
      if (!canExact && mounted) {
        await LocalAlarmService.showExactAlarmRationaleDialog(context, lang);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final lang = ref.watch(appLangProvider);
    final adherenceState = ref.watch(offlineAdherenceProvider);
    final palette = ClinicalPalette.of(context);

    ref.listen<String?>(pendingRxDeepLinkProvider, (prev, next) {
      if (_doctorQrEnabled && next != null && next.isNotEmpty) {
        _consumeDeepLink(next);
      }
    });

    return RefreshIndicator(
      onRefresh: _loadAll,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 110),
        children: [
          // Header + Language Switcher
          Row(
            children: [
              Expanded(
                child: Text(
                  _doctorQrEnabled
                      ? LocalizedStrings.t(lang, 'doctorRxTitle')
                      : LocalizedStrings.t(lang, 'pillAlarmsTitle'),
                  style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                ),
              ),
              SegmentedButton<String>(
                segments: LocalizedStrings.supportedLanguages
                    .map((l) => ButtonSegment(value: l.code, label: Text(l.label)))
                    .toList(),
                selected: {lang},
                onSelectionChanged: (sel) {
                  ref.read(appLangProvider.notifier).setLanguage(sel.first);
                },
                showSelectedIcon: false,
              ),
            ],
          ),
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            margin: const EdgeInsets.only(bottom: 12),
            decoration: BoxDecoration(
              color: palette.mintSurface,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: palette.cardBorder),
            ),
            child: Row(
              children: [
                Icon(Icons.info_outline_rounded, size: 18, color: palette.primary),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    LocalizedStrings.t(lang, 'nonMedicalDisclaimer'),
                    style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
                  ),
                ),
              ],
            ),
          ),

          if (_offlineMode)
            Container(
              padding: const EdgeInsets.all(12),
              margin: const EdgeInsets.only(bottom: 12),
              decoration: BoxDecoration(
                color: palette.mintSurface,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: palette.primary.withAlpha(60)),
              ),
              child: Row(
                children: [
                  Icon(Icons.cloud_off_rounded, color: palette.primary),
                  const SizedBox(width: 10),
                  const Expanded(
                    child: Text(
                      'Offline mode: showing cached prescriptions. Pill alarm actions stay queued safely until reconnected.',
                      style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                    ),
                  ),
                ],
              ),
            ),

          if (_error != null)
            Container(
              padding: const EdgeInsets.all(12),
              margin: const EdgeInsets.only(bottom: 12),
              decoration: BoxDecoration(
                color: palette.coral.withAlpha(24),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: palette.coral),
              ),
              child: Row(
                children: [
                  Icon(Icons.error_outline_rounded, color: palette.coral),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      _error!,
                      style: TextStyle(
                        color: palette.coral,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ],
              ),
            ),

          if (_bannerNotice != null)
            Container(
              padding: const EdgeInsets.all(12),
              margin: const EdgeInsets.only(bottom: 12),
              decoration: BoxDecoration(
                color: palette.mintSurface,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: palette.primary),
              ),
              child: Row(
                children: [
                  Icon(Icons.check_circle_rounded, color: palette.primary),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      _bannerNotice!,
                      style: TextStyle(
                        color: palette.primary,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ],
              ),
            ),

          // Adherence Summary & Offline Sync Strip
          StaggeredEntrance(
            index: 0,
            child: Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: palette.card,
                borderRadius: BorderRadius.circular(20),
                border: Border.all(color: palette.cardBorder),
              ),
              child: Wrap(
                spacing: 12,
                runSpacing: 10,
                crossAxisAlignment: WrapCrossAlignment.center,
                alignment: WrapAlignment.spaceBetween,
                children: [
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _StatBadge(
                        label: LocalizedStrings.t(lang, 'adherence7d'),
                        value: _adherence7d != null ? '$_adherence7d%' : '—',
                        palette: palette,
                      ),
                      const SizedBox(width: 10),
                      _StatBadge(
                        label: LocalizedStrings.t(lang, 'adherence30d'),
                        value: _adherence30d != null ? '$_adherence30d%' : '—',
                        palette: palette,
                      ),
                    ],
                  ),
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Chip(
                        avatar: Icon(
                          adherenceState.pendingEvents.isEmpty
                              ? Icons.cloud_done_rounded
                              : Icons.sync_problem_rounded,
                          size: 16,
                          color: adherenceState.pendingEvents.isEmpty
                              ? palette.primary
                              : palette.coral,
                        ),
                        label: Text(
                          '${adherenceState.pendingEvents.length} ${LocalizedStrings.t(lang, 'queuedOffline')}',
                          style: const TextStyle(fontSize: 12),
                        ),
                      ),
                      const SizedBox(width: 8),
                      FilledButton.tonalIcon(
                        onPressed: adherenceState.syncing ||
                                adherenceState.pendingEvents.isEmpty
                            ? null
                            : () => ref
                                .read(offlineAdherenceProvider.notifier)
                                .syncNow(),
                        icon: adherenceState.syncing
                            ? const SizedBox(
                                width: 14,
                                height: 14,
                                child: CircularProgressIndicator(strokeWidth: 2),
                              )
                            : const Icon(Icons.sync_rounded, size: 18),
                        label: Text(LocalizedStrings.t(lang, 'syncNow')),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),

          // Section 1: QR Claim Card (only when ENABLE_DOCTOR_RX_QR=true)
          if (_doctorQrEnabled) ...[
          StaggeredEntrance(
            index: 1,
            child: Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Icon(Icons.qr_code_scanner_rounded, color: palette.primary),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            LocalizedStrings.t(lang, 'claimSectionTitle'),
                            style: const TextStyle(
                              fontWeight: FontWeight.w800,
                              fontSize: 16,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: _qrCtrl,
                      decoration: InputDecoration(
                        hintText: LocalizedStrings.t(lang, 'qrHint'),
                        suffixIcon: TextButton(
                          onPressed: _pasteFromClipboard,
                          child: Text(LocalizedStrings.t(lang, 'paste')),
                        ),
                      ),
                    ),
                    const SizedBox(height: 10),
                    Wrap(
                      spacing: 10,
                      runSpacing: 8,
                      children: [
                        OutlinedButton.icon(
                          onPressed: _openQrScanner,
                          icon: const Icon(Icons.qr_code_scanner_rounded, size: 18),
                          label: Text(LocalizedStrings.t(lang, 'scanQrCamera')),
                        ),
                        FilledButton.icon(
                          onPressed: _previewing ? null : _previewQr,
                          icon: _previewing
                              ? const SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                    color: Colors.white,
                                  ),
                                )
                              : const Icon(Icons.visibility_rounded, size: 18),
                          label: Text(LocalizedStrings.t(lang, 'previewRx')),
                        ),
                      ],
                    ),
                    if (_preview != null) ...[
                      const SizedBox(height: 14),
                      Material(
                        color: palette.mintSurface,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(16),
                          side: BorderSide(color: palette.primary.withAlpha(70)),
                        ),
                        child: Padding(
                          padding: const EdgeInsets.all(14),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                            Text(
                              'Rx #${_preview!['rx_number'] ?? ''} • ${_preview!['hospital_name'] ?? ''}',
                              style: TextStyle(
                                fontWeight: FontWeight.w800,
                                color: palette.primary,
                              ),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              'Dr. ${_preview!['doctor_name'] ?? 'Verified Physician'} (${_preview!['doctor_qualification'] ?? ''}) • ${_preview!['medicine_count'] ?? 0} medicines',
                              style: const TextStyle(fontSize: 13),
                            ),
                            const SizedBox(height: 8),
                            // Explicit UN-TICKED DPDP consent checkboxes
                            CheckboxListTile(
                              contentPadding: EdgeInsets.zero,
                              controlAffinity: ListTileControlAffinity.leading,
                              value: _grantDoctorShare,
                              onChanged: (v) =>
                                  setState(() => _grantDoctorShare = v ?? false),
                              title: Text(
                                LocalizedStrings.t(lang, 'doctorShareConsent'),
                                style: const TextStyle(fontSize: 12.5),
                              ),
                            ),
                            CheckboxListTile(
                              contentPadding: EdgeInsets.zero,
                              controlAffinity: ListTileControlAffinity.leading,
                              value: _activateAlarms,
                              onChanged: (v) =>
                                  setState(() => _activateAlarms = v ?? false),
                              title: Text(
                                LocalizedStrings.t(lang, 'alarmsConsent'),
                                style: const TextStyle(fontSize: 12.5),
                              ),
                            ),
                            const SizedBox(height: 8),
                            SizedBox(
                              width: double.infinity,
                              child: FilledButton.icon(
                                onPressed: _claiming ? null : _claimQr,
                                icon: _claiming
                                    ? const SizedBox(
                                        width: 16,
                                        height: 16,
                                        child: CircularProgressIndicator(
                                          strokeWidth: 2,
                                          color: Colors.white,
                                        ),
                                      )
                                    : const Icon(Icons.verified_rounded),
                                label: Text(LocalizedStrings.t(lang, 'claimAndSave')),
                              ),
                            ),
                          ],
                        ),
                      ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(height: 18),
          ],

          // Section 2: Offline Pill Alarms
          Wrap(
            spacing: 8,
            runSpacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            alignment: WrapAlignment.spaceBetween,
            children: [
              Text(
                LocalizedStrings.t(lang, 'offlineAlarmsTitle'),
                style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 17),
              ),
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  FilledButton.icon(
                    onPressed: () => _openManualReminderDialog(),
                    icon: const Icon(Icons.add_alarm_rounded, size: 17),
                    label: Text(LocalizedStrings.t(lang, 'addManualReminder')),
                  ),
                  const SizedBox(width: 6),
                  TextButton.icon(
                    onPressed: () =>
                        LocalAlarmService.showBatteryOptimizationTipsSheet(context, lang),
                    icon: const Icon(Icons.battery_saver_rounded, size: 17),
                    label: Text(LocalizedStrings.t(lang, 'batteryTipsButton')),
                  ),
                ],
              ),
            ],
          ),
          const SizedBox(height: 8),
          if (adherenceState.alarms.isEmpty)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Text(
                  LocalizedStrings.t(lang, 'noAlarmsYet'),
                  style: TextStyle(color: palette.textSecondary),
                ),
              ),
            )
          else
            ...adherenceState.alarms.map(
              (alarm) => Card(
                margin: const EdgeInsets.only(bottom: 10),
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Icon(Icons.alarm_on_rounded, color: palette.primary),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              '${alarm.medicineName}${alarm.strength != null ? ' (${alarm.strength})' : ''}',
                              style: const TextStyle(
                                fontWeight: FontWeight.w800,
                                fontSize: 15,
                              ),
                            ),
                          ),
                          if (alarm.lastAction != null)
                            Chip(
                              label: Text(
                                alarm.lastAction!,
                                style: const TextStyle(fontSize: 11),
                              ),
                              visualDensity: VisualDensity.compact,
                            ),
                          if (alarm.isManual) ...[
                            IconButton(
                              tooltip: LocalizedStrings.t(lang, 'editReminder'),
                              icon: const Icon(Icons.edit_outlined, size: 18),
                              onPressed: () =>
                                  _openManualReminderDialog(existing: alarm),
                            ),
                            IconButton(
                              tooltip: LocalizedStrings.t(lang, 'deleteReminder'),
                              icon: const Icon(Icons.delete_outline_rounded, size: 18),
                              onPressed: () => ref
                                  .read(offlineAdherenceProvider.notifier)
                                  .deleteAlarm(alarm.id, lang: lang),
                            ),
                          ],
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '${alarm.dosageInstructions ?? ''} • ${alarm.mealRelation} • Times: ${alarm.alarmTimes.join(', ')}',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: palette.textSecondary,
                        ),
                      ),
                      if (alarm.snoozedUntil != null &&
                          alarm.snoozedUntil!.isAfter(DateTime.now()))
                        Padding(
                          padding: const EdgeInsets.only(top: 4),
                          child: Text(
                            'Snoozed until ${TimeOfDay.fromDateTime(alarm.snoozedUntil!).format(context)}',
                            style: TextStyle(
                              fontSize: 12,
                              color: palette.coral,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ),
                      const SizedBox(height: 10),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          FilledButton.icon(
                            onPressed: () => ref
                                .read(offlineAdherenceProvider.notifier)
                                .recordAlarmAction(
                                  alarm: alarm,
                                  action: 'TAKEN',
                                ),
                            icon: const Icon(Icons.check_rounded, size: 17),
                            label: Text(LocalizedStrings.t(lang, 'taken')),
                          ),
                          OutlinedButton.icon(
                            onPressed: () => ref
                                .read(offlineAdherenceProvider.notifier)
                                .recordAlarmAction(
                                  alarm: alarm,
                                  action: 'SNOOZED',
                                ),
                            icon: const Icon(Icons.snooze_rounded, size: 17),
                            label: Text(LocalizedStrings.t(lang, 'snooze15m')),
                          ),
                          TextButton.icon(
                            onPressed: () => _handleSkipAlarm(alarm),
                            icon: const Icon(Icons.skip_next_rounded, size: 17),
                            label: Text(LocalizedStrings.t(lang, 'skip')),
                          ),
                          TextButton.icon(
                            onPressed: () => _findNearbyStock(alarm.medicineName),
                            icon: const Icon(Icons.location_searching_rounded, size: 16),
                            label: Text(LocalizedStrings.t(lang, 'findNearbyStock')),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            ),

          if (_doctorQrEnabled) ...[
          const SizedBox(height: 18),

          // Section 3: Claimed Prescriptions Archive + Find Nearby Stock bridge
          Text(
            LocalizedStrings.t(lang, 'claimedArchiveTitle'),
            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 17),
          ),
          const SizedBox(height: 8),
          if (_loading && _prescriptions.isEmpty)
            const Padding(
              padding: EdgeInsets.all(20),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_prescriptions.isEmpty)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Text(
                  LocalizedStrings.t(lang, 'noClaimedRxYet'),
                  style: TextStyle(color: palette.textSecondary),
                ),
              ),
            )
          else
            ..._prescriptions.map((rx) {
              final rxId = (rx['id'] ?? '').toString();
              final detail = _rxDetails[rxId];
              final items = (detail?['items'] as List? ?? const [])
                  .whereType<Map>()
                  .map((e) => Map<String, dynamic>.from(e))
                  .toList();
              final pdfDownload = detail?['pdf_download'] as Map<String, dynamic>? ??
                  (rx['pdf_download'] is Map
                      ? Map<String, dynamic>.from(rx['pdf_download'] as Map)
                      : null);

              return Card(
                margin: const EdgeInsets.only(bottom: 10),
                child: ExpansionTile(
                  onExpansionChanged: (expanded) {
                    if (expanded && detail == null && rxId.isNotEmpty) {
                      _loadRxDetail(rxId);
                    }
                  },
                  leading: Icon(Icons.description_rounded, color: palette.primary),
                  title: Text(
                    'Rx #${rx['rx_number'] ?? rxId}',
                    style: const TextStyle(fontWeight: FontWeight.w800),
                  ),
                  subtitle: Text(
                    'Dr. ${rx['doctor_name'] ?? 'Verified'} • ${rx['hospital_name'] ?? ''} (${rx['consultation_mode'] ?? 'IN_PERSON'})',
                    style: const TextStyle(fontSize: 12.5),
                  ),
                  childrenPadding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
                  children: [
                    if (pdfDownload != null)
                      Align(
                        alignment: Alignment.centerLeft,
                        child: OutlinedButton.icon(
                          onPressed: () => _openPdfDownload(pdfDownload),
                          icon: const Icon(Icons.picture_as_pdf_rounded, size: 18),
                          label: Text(LocalizedStrings.t(lang, 'downloadPdf')),
                        ),
                      ),
                    if (_loadingDetailIds.contains(rxId))
                      const Padding(
                        padding: EdgeInsets.all(12),
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    else if (items.isEmpty)
                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 8),
                        child: Text(
                          'Expand while online once to cache individual medicines.',
                          style: TextStyle(fontSize: 12.5),
                        ),
                      )
                    else
                      ...items.map((item) {
                        final name = (item['generic_name_upper'] ??
                                item['generic_name'] ??
                                'Medicine')
                            .toString();
                        final strength = item['strength']?.toString() ?? '';
                        final searchQuery = strength.isNotEmpty
                            ? '$name $strength'
                            : name;
                        return Container(
                          margin: const EdgeInsets.only(top: 8),
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: palette.background,
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(color: palette.cardBorder),
                          ),
                          child: Row(
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      searchQuery,
                                      style: const TextStyle(
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                    Text(
                                      '${item['dose_instruction'] ?? item['dose_amount'] ?? ''} • ${item['meal_timing'] ?? item['meal_relation'] ?? ''} • ${item['duration_days'] ?? ''} days',
                                      style: TextStyle(
                                        fontSize: 12,
                                        color: palette.textSecondary,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              const SizedBox(width: 8),
                              FilledButton.tonalIcon(
                                onPressed: () => _findNearbyStock(name),
                                icon: const Icon(Icons.location_searching_rounded,
                                    size: 16),
                                label: Text(
                                  LocalizedStrings.t(lang, 'findNearbyStock'),
                                ),
                              ),
                            ],
                          ),
                        );
                      }),
                  ],
                ),
              );
            }),
          ],
        ],
      ),
    );
  }
}

class _ManualReminderDialog extends StatefulWidget {
  final String lang;
  final OfflineAlarmItem? existing;

  const _ManualReminderDialog({
    required this.lang,
    this.existing,
  });

  @override
  State<_ManualReminderDialog> createState() => _ManualReminderDialogState();
}

class _ManualReminderDialogState extends State<_ManualReminderDialog> {
  late final TextEditingController _nameCtrl;
  late final TextEditingController _strengthCtrl;
  late final TextEditingController _dosageCtrl;
  late final TextEditingController _timesCtrl;
  late String _meal;
  String? _formError;

  @override
  void initState() {
    super.initState();
    _nameCtrl = TextEditingController(text: widget.existing?.medicineName ?? '');
    _strengthCtrl = TextEditingController(text: widget.existing?.strength ?? '');
    _dosageCtrl = TextEditingController(
      text: widget.existing?.dosageInstructions ?? '1 tablet',
    );
    _timesCtrl = TextEditingController(
      text: (widget.existing?.alarmTimes ?? const ['08:00', '20:00']).join(', '),
    );
    _meal = widget.existing?.mealRelation ?? 'AFTER_FOOD';
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _strengthCtrl.dispose();
    _dosageCtrl.dispose();
    _timesCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final lang = widget.lang;
    return AlertDialog(
      title: Text(
        widget.existing == null
            ? LocalizedStrings.t(lang, 'addManualReminder')
            : LocalizedStrings.t(lang, 'editReminder'),
      ),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              LocalizedStrings.t(lang, 'nonMedicalDisclaimer'),
              style: const TextStyle(fontSize: 11.5),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _nameCtrl,
              decoration: InputDecoration(
                labelText: LocalizedStrings.t(lang, 'medicineNameLabel'),
              ),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _strengthCtrl,
              decoration: InputDecoration(
                labelText: LocalizedStrings.t(lang, 'strengthLabel'),
              ),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _dosageCtrl,
              decoration: InputDecoration(
                labelText: LocalizedStrings.t(lang, 'dosageLabel'),
              ),
            ),
            const SizedBox(height: 8),
            DropdownButtonFormField<String>(
              initialValue: _meal,
              decoration: InputDecoration(
                labelText: LocalizedStrings.t(lang, 'mealRelationLabel'),
              ),
              items: const [
                DropdownMenuItem(value: 'AFTER_FOOD', child: Text('After Food')),
                DropdownMenuItem(value: 'BEFORE_FOOD', child: Text('Before Food')),
                DropdownMenuItem(value: 'WITH_FOOD', child: Text('With Food')),
                DropdownMenuItem(value: 'BEDTIME', child: Text('Bedtime')),
                DropdownMenuItem(value: 'ANYTIME', child: Text('Anytime')),
              ],
              onChanged: (v) {
                if (v != null) setState(() => _meal = v);
              },
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _timesCtrl,
              decoration: InputDecoration(
                labelText: LocalizedStrings.t(lang, 'alarmTimesLabel'),
              ),
            ),
            if (_formError != null) ...[
              const SizedBox(height: 8),
              Text(
                _formError!,
                style: TextStyle(color: Colors.red.shade700, fontSize: 12),
              ),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: () {
            if (_nameCtrl.text.trim().isEmpty) {
              setState(() => _formError = 'Enter a medicine name.');
              return;
            }
            final parsedTimes = _timesCtrl.text
                .split(',')
                .map((s) => s.trim())
                .where((s) => RegExp(r'^\d{1,2}:\d{2}$').hasMatch(s))
                .toList();
            if (parsedTimes.isEmpty) {
              setState(
                () => _formError = 'Enter at least one HH:mm time (e.g. 08:00).',
              );
              return;
            }
            Navigator.pop(context, (
              name: _nameCtrl.text,
              strength: _strengthCtrl.text,
              dosage: _dosageCtrl.text,
              meal: _meal,
              times: parsedTimes,
            ));
          },
          child: Text(LocalizedStrings.t(lang, 'saveReminder')),
        ),
      ],
    );
  }
}

class _StatBadge extends StatelessWidget {
  final String label;
  final String value;
  final ClinicalPalette palette;

  const _StatBadge({
    required this.label,
    required this.value,
    required this.palette,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: palette.mintSurface,
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: TextStyle(
              fontSize: 11,
              color: palette.textSecondary,
              fontWeight: FontWeight.w600,
            ),
          ),
          Text(
            value,
            style: TextStyle(
              fontSize: 18,
              fontWeight: FontWeight.w800,
              color: palette.primary,
            ),
          ),
        ],
      ),
    );
  }
}
