import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_client.dart';
import '../../core/providers/role_sync_providers.dart';
import '../../core/services/location_service.dart';
import '../../core/services/ocr_service.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/botanical_motion.dart';
import '../../core/widgets/common_widgets.dart';
import '../../core/widgets/pocket_apothecary_kit.dart';
import '../auth/auth_provider.dart';
import 'widgets/botanical_local_radius_map.dart';
import 'widgets/botanical_map_detail_card.dart';
import 'widgets/botanical_world_map.dart';

class PatientSearchScreen extends ConsumerStatefulWidget {
  const PatientSearchScreen({super.key});

  @override
  ConsumerState<PatientSearchScreen> createState() =>
      _PatientSearchScreenState();
}

class _PatientSearchScreenState extends ConsumerState<PatientSearchScreen> {
  final _queryCtrl = TextEditingController();
  double _radiusKm = 10;
  bool _mapMode = false;
  bool _loading = false;
  String? _error;
  LocationResult? _location;
  List<Map<String, dynamic>> _directResults = [];
  List<Map<String, dynamic>> _genericAlternatives = [];
  bool _hasSearched = false;

  // Bulk Search state
  bool _isBulkMode = false;
  List<String> _lastBulkQueries = [];
  Map<String, dynamic>? _bulkResult;
  int? _reservingPharmacyId;

  // Dual-Mode Map state (false = Local Radius, true = World Map)
  bool _fullWorldMap = false;
  bool _worldLoading = false;
  List<WorldPharmacyHub> _worldHubs = [];
  String? _worldLoadedQuery;

  @override
  void initState() {
    super.initState();
    _initLocation();
  }

  @override
  void dispose() {
    _queryCtrl.dispose();
    super.dispose();
  }

  Future<void> _initLocation() async {
    final loc = await LocationService.getCurrentOrFallback();
    if (mounted) {
      setState(() => _location = loc);
    }
  }

  Future<void> _fetchWorldHubs({String? queryOverride}) async {
    final q = (queryOverride ?? _queryCtrl.text).trim();
    if (mounted) {
      setState(() => _worldLoading = true);
    }
    try {
      final api = ref.read(apiClientProvider);
      final res = await api.dio.get(
        '/pharmacies/world',
        queryParameters: q.isNotEmpty ? {'q': q} : null,
      );
      final rawList = List<Map<String, dynamic>>.from(
        res.data['pharmacies'] ?? [],
      );
      final hubs = rawList.map(WorldPharmacyHub.fromJson).toList();
      if (mounted) {
        setState(() {
          _worldHubs = hubs;
          _worldLoadedQuery = q;
          _worldLoading = false;
        });
      }
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      if (mounted) {
        setState(() => _worldLoading = false);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Map sync: ${err.message}')),
        );
      }
    }
  }

  Future<void> _searchText({bool showLoading = true}) async {
    final q = _queryCtrl.text.trim();
    if (q.isEmpty) return;

    setState(() {
      _isBulkMode = false;
      if (showLoading) _loading = true;
      _error = null;
      _hasSearched = true;
    });

    try {
      final loc = _location ?? await LocationService.getCurrentOrFallback();
      _location = loc;
      final api = ref.read(apiClientProvider);
      final res = await api.dio.get(
        '/search',
        queryParameters: {
          'q': q,
          'lat': loc.lat,
          'lng': loc.lng,
          'radius_km': _radiusKm,
        },
      );
      setState(() {
        _directResults =
            List<Map<String, dynamic>>.from(res.data['results'] ?? []);
        _genericAlternatives = List<Map<String, dynamic>>.from(
            res.data['generic_alternatives'] ?? []);
        _loading = false;
      });
      if (_mapMode) {
        _fetchWorldHubs(queryOverride: q);
      }
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      setState(() {
        _error = err.message;
        _loading = false;
      });
    }
  }

  Future<void> _runBulkSearch(List<String> medicines) async {
    setState(() {
      _isBulkMode = true;
      _lastBulkQueries = medicines;
      _loading = true;
      _error = null;
      _hasSearched = true;
    });

    try {
      final loc = _location ?? await LocationService.getCurrentOrFallback();
      _location = loc;
      final api = ref.read(apiClientProvider);
      final res = await api.dio.post(
        '/medicines/bulk-search',
        data: {
          'medicines': medicines,
          'lat': loc.lat,
          'lng': loc.lng,
          'radiusKm': _radiusKm,
        },
      );
      setState(() {
        _bulkResult = Map<String, dynamic>.from(res.data as Map);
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

  Future<void> _openBulkSearchModal() async {
    final submittedList = await showModalBottomSheet<List<String>>(
      context: context,
      isScrollControlled: true,
      backgroundColor: ClinicalPalette.of(context).background,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (ctx) => _BulkSearchModalSheet(initialQueries: _lastBulkQueries),
    );

    if (submittedList != null && submittedList.isNotEmpty) {
      await _runBulkSearch(submittedList);
    }
  }

  Future<void> _reserveBulkAvailableItems(Map<String, dynamic> pharmacy) async {
    final items =
        List<Map<String, dynamic>>.from(pharmacy['availableItems'] ?? []);
    if (items.isEmpty) return;

    final pharmacyId = pharmacy['pharmacyId'] as int;
    setState(() => _reservingPharmacyId = pharmacyId);

    final api = ref.read(apiClientProvider);
    int reservedCount = 0;
    String? lastError;

    for (final item in items) {
      try {
        await api.dio.post(
          '/reservations',
          data: {
            'inventory_id': item['inventoryId'],
            'quantity': 1,
          },
        );
        reservedCount += 1;
      } catch (e) {
        lastError = api.normalizeError(e).message;
      }
    }

    if (mounted) {
      setState(() => _reservingPharmacyId = null);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            reservedCount > 0
                ? 'Reserved $reservedCount / ${items.length} items at ${pharmacy['pharmacyName']} for 2 hours!'
                : (lastError ?? 'Could not reserve items.'),
          ),
        ),
      );
      if (reservedCount > 0) {
        ref.read(patientReservationsProvider.notifier).refresh(silent: true);
        if (_lastBulkQueries.isNotEmpty) {
          await _runBulkSearch(_lastBulkQueries);
        }
      }
    }
  }

  Future<void> _scanPrescription({required bool fromCamera}) async {
    setState(() {
      _loading = true;
      _error = null;
    });

    try {
      final api = ref.read(apiClientProvider);
      List<Map<String, dynamic>> catalogue = [];
      try {
        final catRes = await api.dio.get('/medicines');
        catalogue =
            List<Map<String, dynamic>>.from(catRes.data['medicines'] ?? []);
      } catch (_) {}

      if (!mounted) return;
      final extracted = await OcrService.pickAndExtract(
        context: context,
        api: api,
        fromCamera: fromCamera,
        mode: 'prescription',
        catalogue: catalogue,
      );

      if (!mounted) return;
      if (extracted == null) {
        setState(() => _loading = false);
        return;
      }
      if (extracted.notice != null) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(extracted.notice!)));
      }

      final candidates = extracted.candidates;
      if (candidates.isEmpty) {
        setState(() => _loading = false);
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content:
                Text('Could not detect medicine names. Try typing manually.'),
          ),
        );
        return;
      }

      setState(() => _loading = false);
      final selected = await showDialog<List<String>>(
        context: context,
        builder: (ctx) => _PrescriptionCandidateDialog(candidates: candidates),
      );

      if (selected == null || selected.isEmpty) return;
      if (selected.length == 1) {
        _queryCtrl.text = selected.first;
        await _searchText();
      } else {
        _queryCtrl.text = selected.join(', ');
        await _runBulkSearch(selected);
      }
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      if (mounted) {
        setState(() => _loading = false);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Scan failed: ${err.message}')),
        );
      }
    }
  }

  Future<void> _reserveItem(Map<String, dynamic> item) async {
    final maxQty = (item['available_qty'] as num).toInt();
    int qty = 1;

    final confirmedQty = await showDialog<int>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: Text('Reserve ${item['brand_name']}'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('${item['pharmacy_name']} • ₹${item['unit_price']}'),
              const SizedBox(height: 4),
              Text('Available: $maxQty units • Hold valid for 2 hours'),
              const SizedBox(height: 16),
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  IconButton(
                    onPressed:
                        qty > 1 ? () => setDialogState(() => qty -= 1) : null,
                    icon: const Icon(Icons.remove_circle_outline),
                  ),
                  Text(
                    '$qty',
                    style: Theme.of(ctx).textTheme.titleLarge,
                  ),
                  IconButton(
                    onPressed: qty < maxQty
                        ? () => setDialogState(() => qty += 1)
                        : null,
                    icon: const Icon(Icons.add_circle_outline),
                  ),
                ],
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, qty),
              child: const Text('Confirm Hold'),
            ),
          ],
        ),
      ),
    );

    if (confirmedQty == null) return;

    try {
      await ref.read(apiClientProvider).dio.post(
        '/reservations',
        data: {
          'inventory_id': item['inventory_id'],
          'quantity': confirmedQty,
        },
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Reserved for 2 hours! Check "Reserved" tab.'),
          ),
        );
        ref.read(patientReservationsProvider.notifier).refresh(silent: true);
        if (_queryCtrl.text.trim().isNotEmpty) {
          _searchText(showLoading: false);
        }
        if (_mapMode) {
          _fetchWorldHubs();
        }
      }
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(err.message)),
        );
      }
    }
  }

  double _haversineKm(double lat1, double lng1, double lat2, double lng2) {
    const r = 6371.0;
    final dLat = (lat2 - lat1) * (math.pi / 180.0);
    final dLng = (lng2 - lng1) * (math.pi / 180.0);
    final a = math.sin(dLat / 2) * math.sin(dLat / 2) +
        math.cos(lat1 * (math.pi / 180.0)) *
            math.cos(lat2 * (math.pi / 180.0)) *
            math.sin(dLng / 2) *
            math.sin(dLng / 2);
    final c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a));
    return r * c;
  }

  List<LocalRadarPharmacy> _buildLocalRadarPharmacies(
    List<Map<String, dynamic>> allResults,
    double userLat,
    double userLng,
  ) {
    final grouped = <int, LocalRadarPharmacy>{};
    final offersByPharm = <int, List<MapMedicineOffer>>{};

    for (final row in allResults) {
      final pid = (row['pharmacy_id'] as num).toInt();
      offersByPharm.putIfAbsent(pid, () => []).add(
            MapMedicineOffer(
              inventoryId: (row['inventory_id'] as num).toInt(),
              brandName: (row['brand_name'] ?? '').toString(),
              genericSalt: (row['generic_salt'] ?? '').toString(),
              strength: (row['strength'] ?? '').toString(),
              unitPrice: (row['unit_price'] as num?)?.toDouble() ?? 0,
              availableQty: (row['available_qty'] as num?)?.toInt() ?? 0,
            ),
          );
      if (!grouped.containsKey(pid)) {
        final dist = (row['distance_km'] as num?)?.toDouble() ??
            _haversineKm(
              userLat,
              userLng,
              (row['latitude'] as num).toDouble(),
              (row['longitude'] as num).toDouble(),
            );
        grouped[pid] = LocalRadarPharmacy(
          id: pid,
          name: (row['pharmacy_name'] ?? '').toString(),
          address: (row['address'] ?? '').toString(),
          lat: (row['latitude'] as num).toDouble(),
          lng: (row['longitude'] as num).toDouble(),
          distanceKm: dist,
          hasStock: true,
          isLowStock: false,
          medicines: offersByPharm[pid]!,
        );
      }
    }

    final regionalCapKm = math.max(_radiusKm * 3.0, 65.0);
    final hasQuery = _hasSearched && _queryCtrl.text.trim().isNotEmpty;
    for (final hub in _worldHubs) {
      if (grouped.containsKey(hub.id)) continue;
      final dist = _haversineKm(userLat, userLng, hub.lat, hub.lng);
      if (dist > regionalCapKm) continue;
      final offers = hub.displayMedicines.map((m) => m.toOffer()).toList();
      final available = hasQuery ? hub.hasMatch : hub.totalAvailableUnits > 0;
      grouped[hub.id] = LocalRadarPharmacy(
        id: hub.id,
        name: hub.name,
        address: '${hub.city}, ${hub.country}',
        lat: hub.lat,
        lng: hub.lng,
        distanceKm: dist,
        hasStock: available,
        isLowStock: !available || hub.isLowStock,
        medicines: offers,
      );
    }

    final list = grouped.values.toList()
      ..sort((a, b) => a.distanceKm.compareTo(b.distanceKm));
    return list;
  }

  @override
  Widget build(BuildContext context) {
    ref.listen<({int seq, bool fromCamera})?>(
      patientScanTriggerProvider,
      (prev, next) {
        if (next != null && next.seq != prev?.seq && !_loading) {
          _scanPrescription(fromCamera: next.fromCamera);
        }
      },
    );

    final allResults = [..._directResults, ..._genericAlternatives];
    final palette = ClinicalPalette.of(context);
    final disableAnim = MediaQuery.disableAnimationsOf(context);

    if (isAppExperience(context)) {
      return _buildMobileAppView(allResults, disableAnim, palette);
    }

    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
          child: Column(
            children: [
              if (!_mapMode) ...[
                AuroraHeaderBanner(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                  borderRadius: BorderRadius.circular(20),
                  child: Row(
                    children: [
                      Expanded(
                        child: Wrap(
                          spacing: 8,
                          runSpacing: 6,
                          children: [
                            _SearchBentoChip(
                              label: 'Direct',
                              value: _directResults.length,
                              color: palette.primary,
                              palette: palette,
                            ),
                            _SearchBentoChip(
                              label: 'Generics',
                              value: _genericAlternatives.length,
                              color: palette.secondary,
                              palette: palette,
                            ),
                            _SearchBentoChip(
                              label: 'km Radius',
                              value: _radiusKm.round(),
                              color: palette.coral,
                              palette: palette,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 10),
              ],
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _queryCtrl,
                      textInputAction: TextInputAction.search,
                      onSubmitted: (_) => _searchText(),
                      decoration: InputDecoration(
                        hintText: 'Search medicine or generic salt...',
                        prefixIcon: const Icon(Icons.search_rounded),
                        suffixIcon: IconButton(
                          tooltip: 'Scan Prescription',
                          icon: const Icon(Icons.document_scanner_outlined),
                          onPressed: _showScanOptions,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  GradientActionButton(
                    onPressed: _loading ? null : _searchText,
                    padding: const EdgeInsets.symmetric(
                        horizontal: 20, vertical: 15),
                    label: const Text('Go'),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: _loading ? null : _showScanOptions,
                      style: OutlinedButton.styleFrom(
                        foregroundColor: palette.primary,
                        side: BorderSide(color: palette.cardBorder),
                        backgroundColor: palette.card,
                        shape: const StadiumBorder(),
                      ),
                      icon: const Icon(Icons.document_scanner_outlined,
                          size: 18),
                      label: const Text('Scan Prescription'),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: _loading ? null : _openBulkSearchModal,
                      style: OutlinedButton.styleFrom(
                        foregroundColor: palette.primary,
                        side: BorderSide(color: palette.cardBorder),
                        backgroundColor: palette.card,
                        shape: const StadiumBorder(),
                      ),
                      icon: const Icon(Icons.playlist_add_check_rounded,
                          size: 18),
                      label: const Text('Bulk Search (100)'),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Row(
                children: [
                  if (!_mapMode) ...[
                    Text(
                      'Radius: ${_radiusKm.toStringAsFixed(0)} km',
                      style: TextStyle(
                        fontWeight: FontWeight.w600,
                        color: palette.textSecondary,
                      ),
                    ),
                    Expanded(
                      child: Slider(
                        value: _radiusKm.clamp(1.0, 50.0),
                        min: 1,
                        max: 50,
                        divisions: 49,
                        activeColor: palette.primary,
                        onChanged: (v) => setState(() => _radiusKm = v),
                        onChangeEnd: (_) {
                          if (_hasSearched &&
                              !_isBulkMode &&
                              _queryCtrl.text.trim().isNotEmpty) {
                            _searchText(showLoading: false);
                          }
                        },
                      ),
                    ),
                  ] else
                    Expanded(
                      child: Row(
                        children: [
                          LivePulseDot(color: palette.primary, size: 6),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              _location?.notice ??
                                  'Interactive Botanical Map active',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: Theme.of(context)
                                  .textTheme
                                  .bodySmall
                                  ?.copyWith(color: palette.textSecondary),
                            ),
                          ),
                        ],
                      ),
                    ),
                  if (!_isBulkMode)
                    SegmentedButton<bool>(
                      segments: const [
                        ButtonSegment(
                          value: false,
                          icon: Icon(Icons.list_rounded),
                          label: Text('List'),
                        ),
                        ButtonSegment(
                          value: true,
                          icon: Icon(Icons.map_rounded),
                          label: Text('Map'),
                        ),
                      ],
                      selected: {_mapMode},
                      onSelectionChanged: (s) {
                        final nextMap = s.first;
                        setState(() => _mapMode = nextMap);
                        if (nextMap &&
                            (_worldHubs.isEmpty ||
                                _worldLoadedQuery != _queryCtrl.text.trim())) {
                          _fetchWorldHubs();
                        }
                      },
                    ),
                ],
              ),
              if (!_mapMode && _location?.notice != null)
                Align(
                  alignment: Alignment.centerLeft,
                  child: Row(
                    children: [
                      LivePulseDot(color: palette.primary, size: 5),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          _location!.notice!,
                          style: Theme.of(context)
                              .textTheme
                              .bodySmall
                              ?.copyWith(color: palette.textSecondary),
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
        const Divider(height: 1),
        Expanded(
          child: _loading
              ? Column(
                  children: [
                    if (_isBulkMode)
                      Padding(
                        padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                        child: Row(
                          children: [
                            LivePulseDot(color: palette.primary, size: 7),
                            const SizedBox(width: 8),
                            Text(
                              'Scanning ${_lastBulkQueries.length} medicines across nearby pharmacies...',
                              style: TextStyle(
                                color: palette.primary,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ],
                        ),
                      ),
                    const Expanded(child: SkeletonListView(itemCount: 4)),
                  ],
                )
              : _error != null
                  ? ErrorView(
                      message: _error!,
                      onRetry: _isBulkMode
                          ? () => _runBulkSearch(_lastBulkQueries)
                          : _searchText,
                    )
                  : _isBulkMode && _bulkResult != null
                      ? _buildBulkResultsView(palette)
                      : _mapMode
                          ? _buildDualModeMap(allResults, disableAnim, palette)
                          : !_hasSearched
                              ? EmptyView(
                                  icon: Icons.medication_outlined,
                                  title: 'Search nearby medicines',
                                  subtitle:
                                      'Type a medicine name, scan a prescription, or use Bulk Search for up to 100 medicines at once.',
                                  action: Wrap(
                                    alignment: WrapAlignment.center,
                                    spacing: 10,
                                    runSpacing: 10,
                                    children: [
                                      OutlinedButton.icon(
                                        onPressed: _showScanOptions,
                                        style: OutlinedButton.styleFrom(
                                          foregroundColor: palette.primary,
                                          side: BorderSide(
                                              color: palette.cardBorder),
                                          shape: const StadiumBorder(),
                                        ),
                                        icon: const Icon(
                                            Icons.document_scanner_outlined),
                                        label: const Text('Scan Prescription'),
                                      ),
                                      OutlinedButton.icon(
                                        onPressed: _openBulkSearchModal,
                                        style: OutlinedButton.styleFrom(
                                          foregroundColor: palette.primary,
                                          side: BorderSide(
                                              color: palette.cardBorder),
                                          shape: const StadiumBorder(),
                                        ),
                                        icon: const Icon(
                                            Icons.playlist_add_check_rounded),
                                        label: const Text('Bulk Search (100)'),
                                      ),
                                    ],
                                  ),
                                )
                              : allResults.isEmpty
                                  ? const EmptyView(
                                      icon: Icons.location_off_outlined,
                                      title: 'No matching stock nearby',
                                      subtitle:
                                          'Try expanding the search radius, switching to Map, or searching by generic salt.',
                                    )
                                  : AnimatedSwitcher(
                                      duration: disableAnim
                                          ? Duration.zero
                                          : const Duration(milliseconds: 250),
                                      transitionBuilder: (child, animation) {
                                        return FadeTransition(
                                          opacity: animation,
                                          child: ScaleTransition(
                                            scale: Tween<double>(
                                              begin: 0.97,
                                              end: 1.0,
                                            ).animate(animation),
                                            child: child,
                                          ),
                                        );
                                      },
                                      child: KeyedSubtree(
                                        key: const ValueKey('list_view'),
                                        child: _buildListView(),
                                      ),
                                    ),
        ),
      ],
    );
  }

  Widget _buildDualModeMap(
    List<Map<String, dynamic>> allResults,
    bool disableAnim,
    ClinicalPalette palette,
  ) {
    final userLat = _location?.lat ?? 12.9716;
    final userLng = _location?.lng ?? 77.5946;
    final radarPharmacies = _buildLocalRadarPharmacies(
      allResults,
      userLat,
      userLng,
    );
    final inRadiusCount = radarPharmacies
        .where((p) => p.distanceKm <= _radiusKm + 0.001)
        .length;

    final hasQuery = _queryCtrl.text.trim().isNotEmpty;
    final matchedWorldCount = _worldHubs.where((h) => h.hasMatch).length;
    final hudStatusText = _fullWorldMap
        ? (hasQuery
            ? '$matchedWorldCount / ${_worldHubs.length} Match'
            : '${_worldHubs.length} Global Hubs')
        : '$inRadiusCount in ${_radiusKm.toStringAsFixed(0)} km';

    return Stack(
      children: [
        Positioned.fill(
          child: AnimatedSwitcher(
            duration: disableAnim
                ? Duration.zero
                : const Duration(milliseconds: 260),
            transitionBuilder: (child, animation) {
              return FadeTransition(
                opacity: animation,
                child: ScaleTransition(
                  scale:
                      Tween<double>(begin: 0.98, end: 1.0).animate(animation),
                  child: child,
                ),
              );
            },
            child: _fullWorldMap
                ? KeyedSubtree(
                    key: const ValueKey('world_map'),
                    child: BotanicalWorldMap(
                      hubs: _worldHubs,
                      userLat: userLat,
                      userLng: userLng,
                      activeQuery: hasQuery ? _queryCtrl.text.trim() : null,
                      loading: _worldLoading,
                      topHudInset: 62,
                      onReserveMedicine: (hub, offer) {
                        _reserveItem({
                          'inventory_id': offer.inventoryId,
                          'brand_name':
                              '${offer.brandName}${offer.strength.isNotEmpty ? ' (${offer.strength})' : ''}',
                          'pharmacy_name': '${hub.name} • ${hub.city}',
                          'unit_price': offer.unitPrice,
                          'available_qty': offer.availableQty,
                        });
                      },
                    ),
                  )
                : KeyedSubtree(
                    key: const ValueKey('local_radius_map'),
                    child: BotanicalLocalRadiusMap(
                      pharmacies: radarPharmacies,
                      userLat: userLat,
                      userLng: userLng,
                      radiusKm: _radiusKm,
                      activeQuery: hasQuery ? _queryCtrl.text.trim() : null,
                      onRadiusChanged: (v) => setState(() => _radiusKm = v),
                      onRadiusChangeEnd: (_) {
                        if (_hasSearched && !_isBulkMode && hasQuery) {
                          _searchText(showLoading: false);
                        }
                      },
                      onReserveOffer: (pharm, offer) {
                        _reserveItem({
                          'inventory_id': offer.inventoryId,
                          'brand_name':
                              '${offer.brandName}${offer.strength.isNotEmpty ? ' (${offer.strength})' : ''}',
                          'pharmacy_name': pharm.name,
                          'unit_price': offer.unitPrice,
                          'available_qty': offer.availableQty,
                        });
                      },
                    ),
                  ),
          ),
        ),
        Positioned(
          top: 10,
          left: 12,
          right: 12,
          child: Row(
            children: [
              Container(
                padding: const EdgeInsets.all(3),
                decoration: BoxDecoration(
                  color: palette.card.withAlpha(245),
                  borderRadius: BorderRadius.circular(24),
                  border: Border.all(color: palette.cardBorder),
                  boxShadow: palette.cardShadow,
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    _HudModeSegment(
                      label: 'Local Radius',
                      icon: Icons.radar_rounded,
                      selected: !_fullWorldMap,
                      onTap: () => setState(() => _fullWorldMap = false),
                    ),
                    _HudModeSegment(
                      label: 'World Map',
                      icon: Icons.public_rounded,
                      selected: _fullWorldMap,
                      onTap: () {
                        setState(() => _fullWorldMap = true);
                        if (_worldHubs.isEmpty ||
                            _worldLoadedQuery != _queryCtrl.text.trim()) {
                          _fetchWorldHubs();
                        }
                      },
                    ),
                  ],
                ),
              ),
              const Spacer(),
              Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                decoration: BoxDecoration(
                  color: palette.mintSurface.withAlpha(245),
                  borderRadius: BorderRadius.circular(20),
                  border: Border.all(color: palette.primary.withAlpha(55)),
                  boxShadow: palette.cardShadow,
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (_worldLoading)
                      SizedBox(
                        width: 12,
                        height: 12,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: palette.primary,
                        ),
                      )
                    else
                      LivePulseDot(color: palette.primary, size: 6),
                    const SizedBox(width: 6),
                    Text(
                      hudStatusText,
                      style: TextStyle(
                        color: palette.primary,
                        fontWeight: FontWeight.bold,
                        fontSize: 12,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildBulkResultsView(ClinicalPalette palette) {
    final requestedCount = (_bulkResult?['requestedCount'] ?? 0) as int;
    final pharmacies =
        List<Map<String, dynamic>>.from(_bulkResult?['pharmacies'] ?? []);
    final itemSummary =
        List<Map<String, dynamic>>.from(_bulkResult?['itemSummary'] ?? []);

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                'Bulk Search ($requestedCount medicines)',
                style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.bold,
                      color: palette.primary,
                    ),
              ),
            ),
            TextButton.icon(
              onPressed: _openBulkSearchModal,
              icon: const Icon(Icons.edit_outlined, size: 18),
              label: const Text('Edit List'),
            ),
            TextButton(
              onPressed: () {
                setState(() {
                  _isBulkMode = false;
                  _hasSearched = false;
                  _bulkResult = null;
                });
              },
              child: const Text('Single Search'),
            ),
          ],
        ),
        const SizedBox(height: 8),
        Text(
          'Best Pharmacy Matches',
          style: Theme.of(context).textTheme.titleMedium?.copyWith(
                fontWeight: FontWeight.bold,
              ),
        ),
        const SizedBox(height: 8),
        if (pharmacies.isEmpty)
          ClinicalBentoCard(
            padding: const EdgeInsets.all(20),
            child: Column(
              children: [
                Icon(Icons.storefront_outlined, size: 40, color: palette.coral),
                const SizedBox(height: 8),
                const Text(
                  'No nearby approved pharmacies stock items from your list.',
                  textAlign: TextAlign.center,
                ),
              ],
            ),
          )
        else
          ...List.generate(pharmacies.length, (idx) {
            final p = pharmacies[idx];
            final pharmacyId = p['pharmacyId'] as int;
            return StaggeredEntrance(
              index: idx,
              child: _BulkPharmacyCard(
                pharmacy: p,
                requestedCount: requestedCount,
                isReserving: _reservingPharmacyId == pharmacyId,
                onReserveAll: () => _reserveBulkAvailableItems(p),
              ),
            );
          }),
        const SizedBox(height: 16),
        Text(
          'Medicine-by-Medicine Availability',
          style: Theme.of(context).textTheme.titleMedium?.copyWith(
                fontWeight: FontWeight.bold,
              ),
        ),
        const SizedBox(height: 8),
        StaggeredEntrance(
          index: pharmacies.length,
          child: ClinicalBentoCard(
            padding: const EdgeInsets.symmetric(vertical: 8),
            child: Column(
              children: itemSummary.map((item) {
                final found = item['found'] == true;
                return ListTile(
                  dense: true,
                  leading: Icon(
                    found ? Icons.check_circle : Icons.error_outline,
                    color: found ? palette.primary : palette.coral,
                  ),
                  title: Text(
                    (item['query'] ?? '').toString(),
                    style: const TextStyle(fontWeight: FontWeight.w600),
                  ),
                  subtitle: found
                      ? Text(
                          'Best at ${item['bestPharmacyName']} (${item['matchingPharmacyCount']} pharmacies)',
                        )
                      : const Text('Not stocked within radius'),
                  trailing: found
                      ? Container(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 10, vertical: 4),
                          decoration: BoxDecoration(
                            color: palette.mintSurface,
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: Text(
                            'From ₹${item['lowestPrice']}',
                            style: TextStyle(
                              color: palette.primary,
                              fontWeight: FontWeight.bold,
                              fontSize: 12,
                            ),
                          ),
                        )
                      : Container(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 10, vertical: 4),
                          decoration: BoxDecoration(
                            color: palette.coral.withAlpha(32),
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: Text(
                            'Out of Stock',
                            style: TextStyle(
                              color: palette.coral,
                              fontWeight: FontWeight.bold,
                              fontSize: 12,
                            ),
                          ),
                        ),
                );
              }).toList(),
            ),
          ),
        ),
      ],
    );
  }

  void _showScanOptions() {
    final palette = ClinicalPalette.of(context);
    showModalBottomSheet(
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: Icon(Icons.camera_alt_rounded, color: palette.primary),
              title: const Text('Take Prescription Photo'),
              subtitle: const Text('Uses phone camera or laptop webcam'),
              onTap: () {
                Navigator.pop(ctx);
                _scanPrescription(fromCamera: true);
              },
            ),
            ListTile(
              leading:
                  Icon(Icons.photo_library_rounded, color: palette.primary),
              title: const Text('Choose from Gallery'),
              subtitle: const Text('Pick a saved prescription image'),
              onTap: () {
                Navigator.pop(ctx);
                _scanPrescription(fromCamera: false);
              },
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildMobileAppView(
    List<Map<String, dynamic>> allResults,
    bool disableAnim,
    ClinicalPalette palette,
  ) {
    final user = ref.watch(authProvider).user;

    Widget quickPill({
      required String label,
      required IconData icon,
      required bool active,
      required VoidCallback onTap,
    }) {
      return Padding(
        padding: const EdgeInsets.only(right: 8),
        child: ActionChip(
          onPressed: onTap,
          avatar: Icon(
            icon,
            size: 16,
            color: active
                ? (palette.isDark ? const Color(0xFF07211D) : Colors.white)
                : palette.primary,
          ),
          label: Text(label),
          backgroundColor: active ? palette.primary : palette.card,
          side: BorderSide(color: active ? palette.primary : palette.cardBorder),
          labelStyle: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w700,
            color: active
                ? (palette.isDark ? const Color(0xFF07211D) : Colors.white)
                : palette.textPrimary,
          ),
        ),
      );
    }

    Widget searchBarRow() {
      return Row(
        children: [
          Expanded(
            child: TextField(
              controller: _queryCtrl,
              textInputAction: TextInputAction.search,
              onSubmitted: (_) => _searchText(),
              decoration: InputDecoration(
                hintText: 'Search medicine or salt...',
                prefixIcon: const Icon(Icons.search_rounded),
                suffixIcon: IconButton(
                  tooltip: 'Scan Prescription',
                  icon: const Icon(Icons.document_scanner_outlined),
                  onPressed: _showScanOptions,
                ),
              ),
            ),
          ),
          const SizedBox(width: 8),
          GradientActionButton(
            onPressed: _loading ? null : _searchText,
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 15),
            label: const Text('Go'),
          ),
        ],
      );
    }

    Widget quickFilterStrip() {
      return SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Row(
          children: [
            quickPill(
              label: _mapMode ? 'List View' : 'Map View',
              icon: _mapMode ? Icons.list_rounded : Icons.map_rounded,
              active: _mapMode,
              onTap: () {
                final nextMap = !_mapMode;
                setState(() => _mapMode = nextMap);
                if (nextMap &&
                    (_worldHubs.isEmpty ||
                        _worldLoadedQuery != _queryCtrl.text.trim())) {
                  _fetchWorldHubs();
                }
              },
            ),
            quickPill(
              label: 'Bulk (100)',
              icon: Icons.playlist_add_check_rounded,
              active: _isBulkMode,
              onTap: _openBulkSearchModal,
            ),
            quickPill(
              label: 'Scan Rx',
              icon: Icons.document_scanner_outlined,
              active: false,
              onTap: _showScanOptions,
            ),
            for (final km in const [2.0, 5.0, 10.0, 25.0])
              quickPill(
                label: '${km.round()} km',
                icon: Icons.radar_rounded,
                active: (_radiusKm - km).abs() < 0.5,
                onTap: () {
                  setState(() => _radiusKm = km);
                  if (_hasSearched &&
                      !_isBulkMode &&
                      _queryCtrl.text.trim().isNotEmpty) {
                    _searchText(showLoading: false);
                  }
                },
              ),
          ],
        ),
      );
    }

    if (_mapMode) {
      return Column(
        children: [
          Container(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: palette.isDark
                    ? const [Color(0xFF0A2220), Color(0xFF0F3531)]
                    : const [Color(0xFF08423A), Color(0xFF138A7B)],
              ),
            ),
            child: SafeArea(
              bottom: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 10, 12, 12),
                child: Column(
                  children: [
                    Row(
                      children: [
                        const Expanded(
                          child: Text(
                            'Pharmacy Radar',
                            style: TextStyle(
                              color: Colors.white,
                              fontWeight: FontWeight.w800,
                              fontSize: 18,
                            ),
                          ),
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
                          tooltip: 'Account & Info',
                          icon: const Icon(Icons.info_outline_rounded,
                              color: Colors.white),
                          onPressed: () => showPocketInfoSheet(
                            context,
                            roleLabel: 'Patient Portal',
                            userName: user?.fullName,
                            onSignOut: () =>
                                ref.read(authProvider.notifier).logout(),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    searchBarRow(),
                    const SizedBox(height: 8),
                    quickFilterStrip(),
                  ],
                ),
              ),
            ),
          ),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.only(bottom: 76),
              child: _buildDualModeMap(allResults, disableAnim, palette),
            ),
          ),
        ],
      );
    }

    return CustomScrollView(
      slivers: [
        PocketHeroSliver(
          title: 'Find Meds',
          subtitle: 'Live pharmacy stock & 2-hour pickup holds',
          expandedHeight: 190,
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
              icon: const Icon(Icons.info_outline_rounded, color: Colors.white),
              onPressed: () => showPocketInfoSheet(
                context,
                roleLabel: 'Patient Portal',
                userName: user?.fullName,
                onSignOut: () => ref.read(authProvider.notifier).logout(),
              ),
            ),
          ],
          expandedBody: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              Row(
                children: [
                  _SearchHeroStat(label: 'Direct', value: _directResults.length),
                  const SizedBox(width: 8),
                  _SearchHeroStat(
                      label: 'Generics', value: _genericAlternatives.length),
                  const SizedBox(width: 8),
                  _SearchHeroStat(
                    label: 'km',
                    value: _radiusKm.round(),
                  ),
                ],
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
                searchBarRow(),
                const SizedBox(height: 10),
                quickFilterStrip(),
                if (_location?.notice != null) ...[
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      LivePulseDot(color: palette.primary, size: 5),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          _location!.notice!,
                          style: Theme.of(context)
                              .textTheme
                              .bodySmall
                              ?.copyWith(color: palette.textSecondary),
                        ),
                      ),
                    ],
                  ),
                ],
                const SizedBox(height: 14),
                if (_loading) ...[
                  if (_isBulkMode)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 10),
                      child: Row(
                        children: [
                          LivePulseDot(color: palette.primary, size: 7),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              'Scanning ${_lastBulkQueries.length} medicines nearby...',
                              style: TextStyle(
                                color: palette.primary,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  const PharmacySkeletonCard(),
                  const PharmacySkeletonCard(),
                  const PharmacySkeletonCard(),
                ] else if (_error != null)
                  ErrorView(
                    message: _error!,
                    onRetry: _isBulkMode
                        ? () => _runBulkSearch(_lastBulkQueries)
                        : _searchText,
                  )
                else if (_isBulkMode && _bulkResult != null)
                  _buildBulkResultsColumn(palette)
                else if (!_hasSearched)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 28),
                    child: EmptyView(
                      icon: Icons.medication_outlined,
                      title: 'Search nearby medicines',
                      subtitle:
                          'Search by brand/salt, tap the center Scan Rx button, or use Bulk (100).',
                      action: Wrap(
                        alignment: WrapAlignment.center,
                        spacing: 10,
                        runSpacing: 10,
                        children: [
                          OutlinedButton.icon(
                            onPressed: _showScanOptions,
                            icon:
                                const Icon(Icons.document_scanner_outlined),
                            label: const Text('Scan Prescription'),
                          ),
                          OutlinedButton.icon(
                            onPressed: _openBulkSearchModal,
                            icon: const Icon(Icons.playlist_add_check_rounded),
                            label: const Text('Bulk Search (100)'),
                          ),
                        ],
                      ),
                    ),
                  )
                else if (allResults.isEmpty)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 28),
                    child: EmptyView(
                      icon: Icons.location_off_outlined,
                      title: 'No matching stock nearby',
                      subtitle:
                          'Try expanding the km chip above, switching to Map View, or searching by generic salt.',
                    ),
                  )
                else ...[
                  if (_directResults.isNotEmpty) ...[
                    Text(
                      'Matching Pharmacies (${_directResults.length})',
                      style: Theme.of(context)
                          .textTheme
                          .titleMedium
                          ?.copyWith(fontWeight: FontWeight.bold),
                    ),
                    const SizedBox(height: 8),
                    ...List.generate(
                      _directResults.length,
                      (idx) => StaggeredEntrance(
                        index: idx,
                        child: _ResultCard(
                          item: _directResults[idx],
                          isGenericAlt: false,
                          onReserve: () => _reserveItem(_directResults[idx]),
                        ),
                      ),
                    ),
                  ],
                  if (_genericAlternatives.isNotEmpty) ...[
                    const SizedBox(height: 14),
                    Text(
                      'Generic Alternatives (${_genericAlternatives.length})',
                      style: Theme.of(context)
                          .textTheme
                          .titleMedium
                          ?.copyWith(fontWeight: FontWeight.bold),
                    ),
                    const SizedBox(height: 8),
                    ...List.generate(
                      _genericAlternatives.length,
                      (idx) => StaggeredEntrance(
                        index: _directResults.length + idx,
                        child: _ResultCard(
                          item: _genericAlternatives[idx],
                          isGenericAlt: true,
                          onReserve: () =>
                              _reserveItem(_genericAlternatives[idx]),
                        ),
                      ),
                    ),
                  ],
                ],
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildBulkResultsColumn(ClinicalPalette palette) {
    final requestedCount = (_bulkResult?['requestedCount'] ?? 0) as int;
    final pharmacies =
        List<Map<String, dynamic>>.from(_bulkResult?['pharmacies'] ?? []);
    final itemSummary =
        List<Map<String, dynamic>>.from(_bulkResult?['itemSummary'] ?? []);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                'Bulk Search ($requestedCount)',
                style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.bold,
                      color: palette.primary,
                    ),
              ),
            ),
            TextButton.icon(
              onPressed: _openBulkSearchModal,
              icon: const Icon(Icons.edit_outlined, size: 17),
              label: const Text('Edit'),
            ),
            TextButton(
              onPressed: () {
                setState(() {
                  _isBulkMode = false;
                  _hasSearched = false;
                  _bulkResult = null;
                });
              },
              child: const Text('Reset'),
            ),
          ],
        ),
        const SizedBox(height: 8),
        if (pharmacies.isEmpty)
          ClinicalBentoCard(
            padding: const EdgeInsets.all(20),
            child: Column(
              children: [
                Icon(Icons.storefront_outlined, size: 38, color: palette.coral),
                const SizedBox(height: 8),
                const Text(
                  'No nearby approved pharmacies stock items from your list.',
                  textAlign: TextAlign.center,
                ),
              ],
            ),
          )
        else
          ...List.generate(pharmacies.length, (idx) {
            final p = pharmacies[idx];
            final pharmacyId = p['pharmacyId'] as int;
            return StaggeredEntrance(
              index: idx,
              child: _BulkPharmacyCard(
                pharmacy: p,
                requestedCount: requestedCount,
                isReserving: _reservingPharmacyId == pharmacyId,
                onReserveAll: () => _reserveBulkAvailableItems(p),
              ),
            );
          }),
        const SizedBox(height: 14),
        Text(
          'Medicine-by-Medicine Availability',
          style: Theme.of(context)
              .textTheme
              .titleMedium
              ?.copyWith(fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 8),
        ClinicalBentoCard(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: Column(
            children: itemSummary.map((item) {
              final found = item['found'] == true;
              return ListTile(
                dense: true,
                leading: Icon(
                  found ? Icons.check_circle : Icons.error_outline,
                  color: found ? palette.primary : palette.coral,
                ),
                title: Text(
                  (item['query'] ?? '').toString(),
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
                subtitle: found
                    ? Text(
                        'Best at ${item['bestPharmacyName']} (${item['matchingPharmacyCount']} hubs)',
                      )
                    : const Text('Not stocked within radius'),
                trailing: found
                    ? Text(
                        '₹${item['lowestPrice']}',
                        style: TextStyle(
                          color: palette.primary,
                          fontWeight: FontWeight.bold,
                        ),
                      )
                    : Text(
                        'Out',
                        style: TextStyle(
                          color: palette.coral,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
              );
            }).toList(),
          ),
        ),
      ],
    );
  }

  Widget _buildListView() {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        if (_directResults.isNotEmpty) ...[
          Text(
            'Matching Pharmacies (${_directResults.length})',
            style: Theme.of(context)
                .textTheme
                .titleMedium
                ?.copyWith(fontWeight: FontWeight.bold),
          ),
          const SizedBox(height: 8),
          ...List.generate(
            _directResults.length,
            (idx) => StaggeredEntrance(
              index: idx,
              child: _ResultCard(
                item: _directResults[idx],
                isGenericAlt: false,
                onReserve: () => _reserveItem(_directResults[idx]),
              ),
            ),
          ),
        ],
        if (_genericAlternatives.isNotEmpty) ...[
          const SizedBox(height: 16),
          Text(
            'Generic Alternatives (Same Salt) (${_genericAlternatives.length})',
            style: Theme.of(context)
                .textTheme
                .titleMedium
                ?.copyWith(fontWeight: FontWeight.bold),
          ),
          const SizedBox(height: 8),
          ...List.generate(
            _genericAlternatives.length,
            (idx) => StaggeredEntrance(
              index: _directResults.length + idx,
              child: _ResultCard(
                item: _genericAlternatives[idx],
                isGenericAlt: true,
                onReserve: () => _reserveItem(_genericAlternatives[idx]),
              ),
            ),
          ),
        ],
      ],
    );
  }
}

class _SearchHeroStat extends StatelessWidget {
  final String label;
  final int value;

  const _SearchHeroStat({required this.label, required this.value});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
      decoration: BoxDecoration(
        color: Colors.white.withAlpha(32),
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
              fontSize: 14,
            ),
          ),
          const SizedBox(width: 5),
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

class _SearchBentoChip extends StatelessWidget {
  final String label;
  final int value;
  final Color color;
  final ClinicalPalette palette;

  const _SearchBentoChip({
    required this.label,
    required this.value,
    required this.color,
    required this.palette,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: palette.card.withAlpha(225),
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
              fontSize: 14,
              color: color,
            ),
          ),
          const SizedBox(width: 5),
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

class _HudModeSegment extends StatelessWidget {
  final String label;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  const _HudModeSegment({
    required this.label,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final disableAnim = MediaQuery.disableAnimationsOf(context);
    final selectedFg =
        palette.isDark ? const Color(0xFF07211D) : Colors.white;
    return GestureDetector(
      onTap: onTap,
      child: AnimatedContainer(
        duration:
            disableAnim ? Duration.zero : const Duration(milliseconds: 180),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
        decoration: BoxDecoration(
          color: selected ? palette.primary : Colors.transparent,
          borderRadius: BorderRadius.circular(20),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              icon,
              size: 15,
              color: selected ? selectedFg : palette.primary,
            ),
            const SizedBox(width: 5),
            Text(
              label,
              style: TextStyle(
                color: selected ? selectedFg : palette.primary,
                fontWeight: FontWeight.w600,
                fontSize: 12,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _BulkPharmacyCard extends StatefulWidget {
  final Map<String, dynamic> pharmacy;
  final int requestedCount;
  final bool isReserving;
  final VoidCallback onReserveAll;

  const _BulkPharmacyCard({
    required this.pharmacy,
    required this.requestedCount,
    required this.isReserving,
    required this.onReserveAll,
  });

  @override
  State<_BulkPharmacyCard> createState() => _BulkPharmacyCardState();
}

class _BulkPharmacyCardState extends State<_BulkPharmacyCard> {
  bool _expanded = false;

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final p = widget.pharmacy;
    final matchedCount = (p['matchedCount'] ?? 0) as int;
    final totalReq = (p['totalRequested'] ?? widget.requestedCount) as int;
    final ratio = totalReq > 0 ? (matchedCount / totalReq).clamp(0.0, 1.0) : 0.0;
    final distKm = (p['distanceKm'] as num).toStringAsFixed(2);
    final totalPrice = (p['estimatedTotalPrice'] as num).toStringAsFixed(2);
    final avail = List<Map<String, dynamic>>.from(p['availableItems'] ?? []);
    final missing = List<String>.from(p['missingItems'] ?? []);
    final disableAnim = MediaQuery.disableAnimationsOf(context);

    return TactilePressCard(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  (p['pharmacyName'] ?? '').toString(),
                  style: Theme.of(context)
                      .textTheme
                      .titleMedium
                      ?.copyWith(fontWeight: FontWeight.bold),
                ),
              ),
              Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                decoration: BoxDecoration(
                  color: palette.mintSurface,
                  borderRadius: BorderRadius.circular(20),
                ),
                child: Text(
                  '$matchedCount / $totalReq In Stock',
                  style: TextStyle(
                    color: palette.primary,
                    fontWeight: FontWeight.bold,
                    fontSize: 12,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          TweenAnimationBuilder<double>(
            tween: Tween<double>(begin: 0, end: ratio),
            duration:
                disableAnim ? Duration.zero : const Duration(milliseconds: 500),
            curve: Curves.easeOutCubic,
            builder: (context, val, _) {
              return ClipRRect(
                borderRadius: BorderRadius.circular(6),
                child: LinearProgressIndicator(
                  value: val,
                  minHeight: 6,
                  backgroundColor: palette.mintSurface,
                  color: palette.primary,
                ),
              );
            },
          ),
          const SizedBox(height: 8),
          Text(
            '$distKm km away • Est. Total: ₹$totalPrice',
            style: const TextStyle(fontWeight: FontWeight.w600),
          ),
          if (p['address'] != null)
            Text(
              p['address'].toString(),
              style: Theme.of(context)
                  .textTheme
                  .bodySmall
                  ?.copyWith(color: palette.textSecondary),
            ),
          const SizedBox(height: 6),
          InkWell(
            borderRadius: BorderRadius.circular(10),
            onTap: () => setState(() => _expanded = !_expanded),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      'View Available (${avail.length}) & Missing (${missing.length})',
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: palette.primary,
                      ),
                    ),
                  ),
                  AnimatedRotation(
                    turns: _expanded ? 0.5 : 0.0,
                    duration: disableAnim
                        ? Duration.zero
                        : const Duration(milliseconds: 220),
                    curve: Curves.easeOutCubic,
                    child: Icon(Icons.expand_more, color: palette.primary),
                  ),
                ],
              ),
            ),
          ),
          AnimatedSize(
            duration:
                disableAnim ? Duration.zero : const Duration(milliseconds: 240),
            curve: Curves.easeOutCubic,
            child: _expanded
                ? Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        ...avail.map(
                          (it) => Padding(
                            padding: const EdgeInsets.symmetric(vertical: 3),
                            child: Row(
                              children: [
                                Icon(Icons.check_circle,
                                    size: 16, color: palette.primary),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Text(
                                    '${it['query']} → ${it['medicineName']} (${it['availableStock']} avail)',
                                    style: const TextStyle(fontSize: 13),
                                  ),
                                ),
                                Text(
                                  '₹${it['price']}',
                                  style: const TextStyle(
                                      fontWeight: FontWeight.bold,
                                      fontSize: 13),
                                ),
                              ],
                            ),
                          ),
                        ),
                        if (missing.isNotEmpty) ...[
                          const SizedBox(height: 6),
                          ...missing.map(
                            (m) => Padding(
                              padding: const EdgeInsets.symmetric(vertical: 2),
                              child: Row(
                                children: [
                                  Icon(Icons.cancel_outlined,
                                      size: 16, color: palette.coral),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: Text(
                                      '$m — Out of stock',
                                      style: TextStyle(
                                          fontSize: 13, color: palette.coral),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                  )
                : const SizedBox.shrink(),
          ),
          const SizedBox(height: 6),
          SizedBox(
            width: double.infinity,
            child: GradientActionButton(
              onPressed: widget.isReserving ? null : widget.onReserveAll,
              loading: widget.isReserving,
              icon: const Icon(Icons.bookmark_add_outlined),
              label: Text(
                widget.isReserving
                    ? 'Reserving...'
                    : 'Reserve Available Items (${avail.length})',
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _BulkSearchModalSheet extends StatefulWidget {
  final List<String> initialQueries;
  const _BulkSearchModalSheet({required this.initialQueries});

  @override
  State<_BulkSearchModalSheet> createState() => _BulkSearchModalSheetState();
}

class _BulkSearchModalSheetState extends State<_BulkSearchModalSheet> {
  late final TextEditingController _ctrl;

  static const _sampleMedicines = [
    'Dolo 650mg',
    'Metformin 500mg',
    'Atorvastatin 10mg',
    'Azithromycin 500mg',
    'Pantoprazole 40mg',
    'Cetirizine 10mg',
    'Vitamin D3',
    'Amoxicillin 500mg',
  ];

  @override
  void initState() {
    super.initState();
    _ctrl = TextEditingController(text: widget.initialQueries.join('\n'));
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  List<String> _parseMedicines() {
    final seen = <String>{};
    final result = <String>[];
    for (final raw in _ctrl.text.split(RegExp(r'[\n,]+'))) {
      final clean = raw.trim();
      if (clean.isEmpty) continue;
      if (seen.add(clean.toLowerCase())) {
        result.add(clean);
      }
    }
    return result;
  }

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final parsed = _parseMedicines();
    final count = parsed.length;
    final highOrOver = count > 90;
    final overLimit = count > 100;
    final disableAnim = MediaQuery.disableAnimationsOf(context);

    return Padding(
      padding: EdgeInsets.fromLTRB(
        20,
        20,
        20,
        MediaQuery.of(context).viewInsets.bottom + 20,
      ),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                LivePulseDot(color: palette.primary, size: 6),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'Bulk Medicine Search',
                    style: Theme.of(context).textTheme.titleLarge?.copyWith(
                          fontWeight: FontWeight.bold,
                          color: palette.primary,
                        ),
                  ),
                ),
                AnimatedContainer(
                  duration: disableAnim
                      ? Duration.zero
                      : const Duration(milliseconds: 220),
                  padding:
                      const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  decoration: BoxDecoration(
                    color: highOrOver
                        ? palette.coral.withAlpha(36)
                        : palette.mintSurface,
                    borderRadius: BorderRadius.circular(20),
                  ),
                  child: AnimatedDefaultTextStyle(
                    duration: disableAnim
                        ? Duration.zero
                        : const Duration(milliseconds: 220),
                    style: TextStyle(
                      color: highOrOver ? palette.coral : palette.primary,
                      fontWeight: FontWeight.bold,
                      fontSize: 12,
                      fontFamily: 'AppFont',
                    ),
                    child: Text('$count / 100 medicines'),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            const Text(
              'Paste up to 100 medicines separated by new lines or commas.',
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _ctrl,
              maxLines: 7,
              onChanged: (_) => setState(() {}),
              decoration: const InputDecoration(
                hintText: 'Dolo 650mg\nMetformin 500mg\nAtorvastatin 10mg...',
              ),
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                OutlinedButton.icon(
                  onPressed: () {
                    setState(() {
                      _ctrl.text = _sampleMedicines.join('\n');
                    });
                  },
                  style: OutlinedButton.styleFrom(
                    foregroundColor: palette.primary,
                    side: BorderSide(color: palette.primary),
                    shape: const StadiumBorder(),
                  ),
                  icon: const Icon(Icons.auto_awesome, size: 16),
                  label: const Text('Load Sample List'),
                ),
                const Spacer(),
                TextButton(
                  onPressed:
                      count == 0 ? null : () => setState(() => _ctrl.clear()),
                  child: const Text('Clear'),
                ),
              ],
            ),
            if (overLimit)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  'Limit exceeded: please enter at most 100 unique medicines.',
                  style: TextStyle(color: palette.coral, fontSize: 12),
                ),
              ),
            const SizedBox(height: 14),
            GradientActionButton(
              onPressed: count == 0 || overLimit
                  ? null
                  : () => Navigator.pop(context, parsed),
              padding: const EdgeInsets.symmetric(vertical: 15),
              label: const Text('Search All Medicines'),
            ),
          ],
        ),
      ),
    );
  }
}

class _ResultCard extends StatelessWidget {
  final Map<String, dynamic> item;
  final bool isGenericAlt;
  final VoidCallback onReserve;

  const _ResultCard({
    required this.item,
    required this.isGenericAlt,
    required this.onReserve,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final dist = (item['distance_km'] as num).toStringAsFixed(2);
    final exp = (item['expiry_date'] ?? '').toString().split('T').first;
    return TactilePressCard(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  '${item['brand_name']} (${item['strength']})',
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.bold,
                      ),
                ),
              ),
              if (isGenericAlt)
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: palette.mintSurface,
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Text(
                    'Generic Alt',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.bold,
                      color: palette.primary,
                    ),
                  ),
                ),
            ],
          ),
          Text(
            'Salt: ${item['generic_salt']} • ${item['dosage_form']}',
            style: TextStyle(color: palette.textSecondary),
          ),
          const SizedBox(height: 6),
          Text(
            '${item['pharmacy_name']} ($dist km)',
            style: const TextStyle(fontWeight: FontWeight.w600),
          ),
          Text(
            '${item['address']}',
            style: Theme.of(context)
                .textTheme
                .bodySmall
                ?.copyWith(color: palette.textSecondary),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: Text(
                  '₹${item['unit_price']} • ${item['available_qty']} avail • Exp $exp',
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
              ),
              GradientActionButton(
                onPressed: onReserve,
                borderRadius: 18,
                padding:
                    const EdgeInsets.symmetric(horizontal: 16, vertical: 9),
                label: const Text('Reserve 2h'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _PrescriptionCandidateDialog extends StatefulWidget {
  final List<String> candidates;
  const _PrescriptionCandidateDialog({required this.candidates});

  @override
  State<_PrescriptionCandidateDialog> createState() =>
      _PrescriptionCandidateDialogState();
}

class _PrescriptionCandidateDialogState
    extends State<_PrescriptionCandidateDialog> {
  late final Set<String> _selected;

  @override
  void initState() {
    super.initState();
    _selected = widget.candidates.toSet();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Detected Medicines'),
      content: SizedBox(
        width: double.maxFinite,
        child: ListView(
          shrinkWrap: true,
          children: widget.candidates
              .map(
                (name) => CheckboxListTile(
                  value: _selected.contains(name),
                  title: Text(name),
                  onChanged: (checked) {
                    setState(() {
                      if (checked == true) {
                        _selected.add(name);
                      } else {
                        _selected.remove(name);
                      }
                    });
                  },
                ),
              )
              .toList(),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: _selected.isEmpty
              ? null
              : () => Navigator.pop(context, _selected.toList()),
          child: const Text('Search Selected'),
        ),
      ],
    );
  }
}
