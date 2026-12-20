import 'dart:async';
import 'dart:math' as math;
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_map_marker_cluster/flutter_map_marker_cluster.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../../core/config/app_config.dart';
import '../../../core/network/api_client.dart';
import '../../../core/providers/role_sync_providers.dart';
import '../../../core/services/location_service.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/botanical_motion.dart';

class NearbyPharmacyOffer {
  final int inventoryId;
  final int medicineId;
  final String brandName;
  final String genericSalt;
  final String dosageForm;
  final String strength;
  final double unitPrice;
  final int availableQty;
  final String stockStatus;
  final DateTime? lastVerifiedAt;

  const NearbyPharmacyOffer({
    required this.inventoryId,
    required this.medicineId,
    required this.brandName,
    required this.genericSalt,
    required this.dosageForm,
    required this.strength,
    required this.unitPrice,
    required this.availableQty,
    required this.stockStatus,
    this.lastVerifiedAt,
  });

  factory NearbyPharmacyOffer.fromJson(Map<String, dynamic> json) {
    final verifiedRaw = json['last_verified_at']?.toString();
    return NearbyPharmacyOffer(
      inventoryId: (json['inventory_id'] as num?)?.toInt() ?? 0,
      medicineId: (json['medicine_id'] as num?)?.toInt() ?? 0,
      brandName: (json['brand_name'] ?? '').toString(),
      genericSalt: (json['generic_salt'] ?? '').toString(),
      dosageForm: (json['dosage_form'] ?? '').toString(),
      strength: (json['strength'] ?? '').toString(),
      unitPrice: (json['price'] ?? json['unit_price'] as num?)?.toDouble() ?? 0,
      availableQty: (json['available_qty'] as num?)?.toInt() ?? 0,
      stockStatus: (json['stock_status'] ?? 'in_stock').toString(),
      lastVerifiedAt:
          verifiedRaw != null ? DateTime.tryParse(verifiedRaw) : null,
    );
  }
}

class NearbyPharmacyItem {
  final int pharmacyId;
  final String pharmacyName;
  final String address;
  final String city;
  final String? state;
  final String? pincode;
  final String country;
  final String? phone;
  final double latitude;
  final double longitude;
  final bool isVerified;
  final String openingHours;
  final bool is24Hours;
  final bool isOpenNow;
  final double distanceKm;
  final String stockStatus;
  final double? lowestPrice;
  final int? availableQty;
  final DateTime? lastVerifiedAt;
  final String source; // 'partner' | 'demo' | 'osm_directory'
  final bool isDemo;
  final List<NearbyPharmacyOffer> matchedMedicines;

  bool get isOsmDirectory => source == 'osm_directory';
  bool get isPartner => source == 'partner';

  const NearbyPharmacyItem({
    required this.pharmacyId,
    required this.pharmacyName,
    required this.address,
    required this.city,
    required this.state,
    required this.pincode,
    required this.country,
    required this.phone,
    required this.latitude,
    required this.longitude,
    required this.isVerified,
    required this.openingHours,
    required this.is24Hours,
    required this.isOpenNow,
    required this.distanceKm,
    required this.stockStatus,
    required this.lowestPrice,
    required this.availableQty,
    required this.lastVerifiedAt,
    required this.source,
    required this.isDemo,
    required this.matchedMedicines,
  });

  factory NearbyPharmacyItem.fromJson(Map<String, dynamic> json) {
    final verifiedRaw = json['last_verified_at']?.toString();
    final rawMeds =
        List<Map<String, dynamic>>.from(json['matched_medicines'] ?? []);
    final src = (json['source'] ?? 'partner').toString();
    return NearbyPharmacyItem(
      pharmacyId: (json['pharmacy_id'] as num).toInt(),
      pharmacyName: (json['pharmacy_name'] ?? '').toString(),
      address: (json['address'] ?? '').toString(),
      city: (json['city'] ?? 'India').toString(),
      state: json['state']?.toString(),
      pincode: json['pincode']?.toString(),
      country: (json['country'] ?? 'India').toString(),
      phone: json['phone']?.toString(),
      latitude: (json['latitude'] as num).toDouble(),
      longitude: (json['longitude'] as num).toDouble(),
      isVerified: src == 'partner' &&
          (json['is_verified'] == true ||
              json['verification_status'] == 'APPROVED'),
      openingHours: (json['opening_hours'] ?? '08:00-22:00').toString(),
      is24Hours: json['is_24_hours'] == true,
      isOpenNow: json['is_open_now'] != false,
      distanceKm: (json['distance_km'] as num?)?.toDouble() ?? 0.0,
      stockStatus: (json['stock_status'] ?? 'in_stock').toString(),
      lowestPrice: (json['lowest_price'] as num?)?.toDouble(),
      availableQty: (json['available_qty'] as num?)?.toInt(),
      lastVerifiedAt:
          verifiedRaw != null ? DateTime.tryParse(verifiedRaw) : null,
      source: src,
      isDemo: src == 'demo' || json['is_demo'] == true,
      matchedMedicines:
          rawMeds.map(NearbyPharmacyOffer.fromJson).toList(growable: false),
    );
  }
}

class _SuggestMedicine {
  final int medicineId;
  final String brandName;
  final String genericSalt;
  final String strength;

  const _SuggestMedicine({
    required this.medicineId,
    required this.brandName,
    required this.genericSalt,
    required this.strength,
  });

  factory _SuggestMedicine.fromJson(Map<String, dynamic> json) =>
      _SuggestMedicine(
        medicineId: (json['medicine_id'] as num).toInt(),
        brandName: (json['brand_name'] ?? '').toString(),
        genericSalt: (json['generic_salt'] ?? '').toString(),
        strength: (json['strength'] ?? '').toString(),
      );
}

class _GeocodePlace {
  final String label;
  final String? city;
  final String? state;
  final String? pincode;
  final double lat;
  final double lng;
  final String source;

  const _GeocodePlace({
    required this.label,
    required this.city,
    required this.state,
    required this.pincode,
    required this.lat,
    required this.lng,
    required this.source,
  });

  factory _GeocodePlace.fromJson(Map<String, dynamic> json) => _GeocodePlace(
        label: (json['label'] ?? '').toString(),
        city: json['city']?.toString(),
        state: json['state']?.toString(),
        pincode: json['pincode']?.toString(),
        lat: (json['lat'] as num).toDouble(),
        lng: (json['lng'] as num).toDouble(),
        source: (json['source'] ?? 'database').toString(),
      );
}

class _StateStat {
  final String state;
  final String region;
  final int pharmacyCount;
  final int demoCount;
  final int partnerCount;
  final double centerLat;
  final double centerLng;

  const _StateStat({
    required this.state,
    required this.region,
    required this.pharmacyCount,
    required this.demoCount,
    required this.partnerCount,
    required this.centerLat,
    required this.centerLng,
  });

  factory _StateStat.fromJson(Map<String, dynamic> json) => _StateStat(
        state: (json['state'] ?? '').toString(),
        region: (json['region'] ?? 'Other').toString(),
        pharmacyCount: (json['pharmacy_count'] as num?)?.toInt() ?? 0,
        demoCount: (json['demo_count'] as num?)?.toInt() ?? 0,
        partnerCount: (json['partner_count'] as num?)?.toInt() ?? 0,
        centerLat: (json['center_lat'] as num).toDouble(),
        centerLng: (json['center_lng'] as num).toDouble(),
      );
}

class _IndiaRegion {
  final String name;
  final LatLng center;
  final double zoom;
  const _IndiaRegion(this.name, this.center, this.zoom);
}

class InteractivePharmacyMap extends ConsumerStatefulWidget {
  final LocationResult? initialLocation;
  final String initialQuery;
  final VoidCallback onSwitchToList;
  final void Function(Map<String, dynamic> item) onReserveOffer;

  const InteractivePharmacyMap({
    super.key,
    required this.initialLocation,
    required this.initialQuery,
    required this.onSwitchToList,
    required this.onReserveOffer,
  });

  @override
  ConsumerState<InteractivePharmacyMap> createState() =>
      _InteractivePharmacyMapState();
}

class _InteractivePharmacyMapState
    extends ConsumerState<InteractivePharmacyMap> {
  final MapController _mapCtrl = MapController();
  final TextEditingController _searchCtrl = TextEditingController();
  final FocusNode _searchFocus = FocusNode();
  final DraggableScrollableController _sheetCtrl =
      DraggableScrollableController();
  final ScrollController _sidebarScrollCtrl = ScrollController();

  StreamSubscription<MapEvent>? _mapEventSub;
  Timer? _boundsDebounce;
  Timer? _suggestDebounce;
  CancelToken? _activeFetchCancel;

  late LatLng _activeCenter;
  late double _currentZoom;
  bool _locationDenied = false;
  bool _usingFallbackCenter = true;

  String _countryScope = 'IN'; // 'IN' | 'ALL'
  String _selectedRegion = 'All India';
  String? _selectedState;
  int? _selectedMedicineId;
  double? _radiusKm; // null = All
  bool _inStockOnly = false;
  bool _openNowOnly = false;
  bool _is24HoursOnly = false;
  bool _includeDirectory = false;
  String _sortBy = 'nearest'; // 'nearest' | 'lowest_price'

  bool _loading = true;
  String? _error;
  bool _areaMoved = false;
  bool _showSuggestions = false;
  List<_SuggestMedicine> _suggestMeds = [];
  List<_GeocodePlace> _suggestPlaces = [];
  List<_StateStat> _allStates = [];

  List<NearbyPharmacyItem> _pharmacies = [];
  int? _selectedPharmacyId;

  static const List<_IndiaRegion> _indiaRegions = [
    _IndiaRegion(
      'All India',
      LatLng(AppConfig.defaultLat, AppConfig.defaultLng),
      AppConfig.defaultOverviewZoom,
    ),
    _IndiaRegion('North', LatLng(30.4, 77.2), 5.8),
    _IndiaRegion('South', LatLng(12.6, 78.0), 5.8),
    _IndiaRegion('East', LatLng(23.2, 86.2), 6.1),
    _IndiaRegion('West', LatLng(20.2, 73.4), 5.8),
    _IndiaRegion('Central', LatLng(22.5, 79.2), 6.1),
    _IndiaRegion('Northeast', LatLng(25.8, 92.6), 6.4),
    _IndiaRegion('Islands', LatLng(11.1, 82.8), 4.9),
  ];

  @override
  void initState() {
    super.initState();
    _searchCtrl.text = widget.initialQuery;
    final loc = widget.initialLocation;
    if (loc != null && !loc.isFallback) {
      _activeCenter = LatLng(loc.lat, loc.lng);
      _currentZoom = 12.6;
      _radiusKm = 25;
      _usingFallbackCenter = false;
      _locationDenied = false;
    } else {
      _activeCenter = const LatLng(AppConfig.defaultLat, AppConfig.defaultLng);
      _currentZoom = AppConfig.defaultOverviewZoom;
      _radiusKm = null;
      _usingFallbackCenter = true;
      _locationDenied = loc?.permissionDenied ?? false;
    }

    _mapEventSub = _mapCtrl.mapEventStream.listen(_handleMapEvent);
    _searchFocus.addListener(() {
      if (_searchFocus.hasFocus && mounted) {
        _fetchSuggestions(_searchCtrl.text);
        setState(() => _showSuggestions = true);
      }
    });

    WidgetsBinding.instance.addPostFrameCallback((_) {
      _loadStatesCatalog();
      _fetchNearby();
    });
  }

  @override
  void dispose() {
    _mapEventSub?.cancel();
    _boundsDebounce?.cancel();
    _suggestDebounce?.cancel();
    _activeFetchCancel?.cancel();
    _searchCtrl.dispose();
    _searchFocus.dispose();
    _sheetCtrl.dispose();
    _sidebarScrollCtrl.dispose();
    _mapCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadStatesCatalog() async {
    try {
      final res =
          await ref.read(apiClientProvider).dio.get('/locations/states');
      if (!mounted) return;
      final list = List<Map<String, dynamic>>.from(res.data['states'] ?? [])
          .map(_StateStat.fromJson)
          .toList();
      setState(() => _allStates = list);
    } catch (_) {}
  }

  void _handleMapEvent(MapEvent event) {
    if (!mounted) return;
    _currentZoom = event.camera.zoom;

    if (event.source == MapEventSource.mapController) return;
    if (event is MapEventMoveEnd ||
        event is MapEventFlingAnimationEnd ||
        event is MapEventScrollWheelZoom ||
        event is MapEventDoubleTapZoomEnd) {
      if (!_areaMoved) {
        setState(() => _areaMoved = true);
      }
      _boundsDebounce?.cancel();
      _boundsDebounce = Timer(const Duration(milliseconds: 350), () {
        if (mounted) {
          _fetchInBounds();
        }
      });
    }
  }

  void _onSearchChanged(String val) {
    _selectedMedicineId = null;
    _suggestDebounce?.cancel();
    _suggestDebounce = Timer(const Duration(milliseconds: 240), () {
      _fetchSuggestions(val);
    });
    setState(() => _showSuggestions = true);
  }

  Future<void> _fetchSuggestions(String q) async {
    final trimmed = q.trim();
    try {
      final dio = ref.read(apiClientProvider).dio;
      final medsFuture = dio.get(
        '/medicines/suggest',
        queryParameters: {'q': trimmed},
      );
      final geocodeFuture = trimmed.length >= 2
          ? dio.get('/locations/geocode', queryParameters: {'q': trimmed})
          : null;

      final medRes = await medsFuture;
      final geoRes = geocodeFuture != null ? await geocodeFuture : null;

      if (!mounted) return;
      final meds =
          List<Map<String, dynamic>>.from(medRes.data['medicines'] ?? [])
              .map(_SuggestMedicine.fromJson)
              .toList();
      final places = geoRes == null
          ? <_GeocodePlace>[]
          : List<Map<String, dynamic>>.from(geoRes.data['results'] ?? [])
              .map(_GeocodePlace.fromJson)
              .toList();

      setState(() {
        _suggestMeds = meds;
        _suggestPlaces = places;
      });
    } catch (_) {}
  }

  Future<void> _submitSearchText() async {
    final q = _searchCtrl.text.trim();
    _searchFocus.unfocus();
    setState(() => _showSuggestions = false);

    // If the user typed a 6-digit Indian PIN code or a place/town, geocode & jump first
    if (RegExp(r'^\d{6}$').hasMatch(q)) {
      try {
        final geoRes = await ref.read(apiClientProvider).dio.get(
              '/locations/geocode',
              queryParameters: {'q': q},
            );
        final places =
            List<Map<String, dynamic>>.from(geoRes.data['results'] ?? [])
                .map(_GeocodePlace.fromJson)
                .toList();
        if (places.isNotEmpty && mounted) {
          final p = places.first;
          _jumpToCoordinates(
            LatLng(p.lat, p.lng),
            zoom: 12.6,
            clearText: false,
            stateFilter: p.state,
            radius: 25,
          );
          return;
        }
      } catch (_) {}
    }

    await _fetchNearby();
  }

  Future<void> _fetchNearby() async {
    _activeFetchCancel?.cancel();
    final cancelToken = CancelToken();
    _activeFetchCancel = cancelToken;

    setState(() {
      _loading = true;
      _error = null;
      _areaMoved = false;
    });

    try {
      final queryParams = <String, dynamic>{
        'lat': _activeCenter.latitude,
        'lng': _activeCenter.longitude,
        'country': _countryScope,
        'radius_km': _radiusKm != null ? _radiusKm!.toString() : 'all',
        'sort': _sortBy,
        'limit': 300,
        if (_selectedState != null) 'state': _selectedState,
        if (_inStockOnly) 'in_stock_only': 'true',
        if (_openNowOnly) 'open_now': 'true',
        if (_is24HoursOnly) 'is_24_hours': 'true',
        if (_includeDirectory) 'include_directory': 'true',
        if (_selectedMedicineId != null) 'medicine_id': _selectedMedicineId,
        if (_selectedMedicineId == null && _searchCtrl.text.trim().isNotEmpty)
          'q': _searchCtrl.text.trim(),
      };

      final res = await ref.read(apiClientProvider).dio.get(
            '/pharmacies/nearby',
            queryParameters: queryParams,
            cancelToken: cancelToken,
          );
      if (!mounted || cancelToken.isCancelled) return;

      final list = List<Map<String, dynamic>>.from(res.data['pharmacies'] ?? [])
          .map(NearbyPharmacyItem.fromJson)
          .toList();

      setState(() {
        _pharmacies = list;
        _loading = false;
        if (_selectedPharmacyId != null &&
            !list.any((p) => p.pharmacyId == _selectedPharmacyId)) {
          _selectedPharmacyId = null;
        }
      });
    } catch (e) {
      if (e is DioException && CancelToken.isCancel(e)) return;
      if (!mounted) return;
      final err = ref.read(apiClientProvider).normalizeError(e);
      setState(() {
        _loading = false;
        _error = err.message;
      });
    }
  }

  Future<void> _fetchInBounds() async {
    LatLngBounds? bounds;
    try {
      bounds = _mapCtrl.camera.visibleBounds;
    } catch (_) {
      return;
    }

    _activeFetchCancel?.cancel();
    final cancelToken = CancelToken();
    _activeFetchCancel = cancelToken;

    setState(() {
      _loading = true;
      _error = null;
      _areaMoved = false;
    });

    try {
      final queryParams = <String, dynamic>{
        'minLat': bounds.south,
        'minLng': bounds.west,
        'maxLat': bounds.north,
        'maxLng': bounds.east,
        'lat': _activeCenter.latitude,
        'lng': _activeCenter.longitude,
        'country': _countryScope,
        'sort': _sortBy,
        'limit': 300,
        if (_selectedState != null) 'state': _selectedState,
        if (_inStockOnly) 'in_stock_only': 'true',
        if (_openNowOnly) 'open_now': 'true',
        if (_is24HoursOnly) 'is_24_hours': 'true',
        if (_includeDirectory && _currentZoom >= 11.5)
          'include_directory': 'true',
        if (_selectedMedicineId != null) 'medicine_id': _selectedMedicineId,
        if (_selectedMedicineId == null && _searchCtrl.text.trim().isNotEmpty)
          'q': _searchCtrl.text.trim(),
      };

      final res = await ref.read(apiClientProvider).dio.get(
            '/pharmacies/in-bounds',
            queryParameters: queryParams,
            cancelToken: cancelToken,
          );
      if (!mounted || cancelToken.isCancelled) return;

      final list = List<Map<String, dynamic>>.from(res.data['pharmacies'] ?? [])
          .map(NearbyPharmacyItem.fromJson)
          .toList();

      setState(() {
        _pharmacies = list;
        _loading = false;
      });
    } catch (e) {
      if (e is DioException && CancelToken.isCancel(e)) return;
      if (!mounted) return;
      final err = ref.read(apiClientProvider).normalizeError(e);
      setState(() {
        _loading = false;
        _error = err.message;
      });
    }
  }

  Future<void> _recenterGps() async {
    final loc = await LocationService.getCurrentOrFallback(requestIfNeeded: true);
    if (!mounted) return;
    final nextCenter = LatLng(loc.lat, loc.lng);
    final zoom = loc.isFallback ? AppConfig.defaultOverviewZoom : 13.0;
    setState(() {
      _activeCenter = nextCenter;
      _usingFallbackCenter = loc.isFallback;
      _locationDenied = loc.permissionDenied;
      _selectedPharmacyId = null;
      _selectedState = null;
      _currentZoom = zoom;
      _radiusKm = loc.isFallback ? null : 25;
      if (loc.isFallback) _selectedRegion = 'All India';
    });
    _mapCtrl.move(nextCenter, zoom);
    await _fetchNearby();
  }

  void _selectRegion(_IndiaRegion region) {
    _searchFocus.unfocus();
    setState(() {
      _showSuggestions = false;
      _countryScope = 'IN';
      _selectedRegion = region.name;
      _selectedState = null;
      _activeCenter = region.center;
      _currentZoom = region.zoom;
      _radiusKm = null;
      _selectedPharmacyId = null;
    });
    _mapCtrl.move(region.center, region.zoom);
    _fetchNearby();
  }

  void _jumpToCoordinates(
    LatLng target, {
    double zoom = 12.2,
    bool clearText = false,
    String? stateFilter,
    double? radius,
  }) {
    _searchFocus.unfocus();
    setState(() {
      _showSuggestions = false;
      if (clearText) {
        _searchCtrl.clear();
        _selectedMedicineId = null;
      }
      _countryScope = 'IN';
      _selectedState = stateFilter;
      _activeCenter = target;
      _currentZoom = zoom;
      _radiusKm = radius;
      _selectedPharmacyId = null;
    });
    _mapCtrl.move(target, zoom);
    _fetchNearby();
  }

  Future<void> _openStatePicker() async {
    if (_allStates.isEmpty) {
      await _loadStatesCatalog();
    }
    if (!mounted) return;

    final palette = ClinicalPalette.of(context);
    String filter = '';

    final picked = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      backgroundColor: palette.card,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) {
          final filtered = _allStates.where((s) {
            if (filter.isEmpty) return true;
            return s.state.toLowerCase().contains(filter) ||
                s.region.toLowerCase().contains(filter);
          }).toList();

          return DraggableScrollableSheet(
            expand: false,
            initialChildSize: 0.72,
            maxChildSize: 0.92,
            minChildSize: 0.45,
            builder: (ctx, scrollCtrl) => Column(
              children: [
                const SizedBox(height: 10),
                Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: palette.cardBorder,
                    borderRadius: BorderRadius.circular(4),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          'All India States & UTs (${_allStates.length})',
                          style:
                              Theme.of(ctx).textTheme.titleMedium?.copyWith(
                                    fontWeight: FontWeight.w800,
                                  ),
                        ),
                      ),
                      if (_selectedState != null)
                        TextButton(
                          onPressed: () => Navigator.pop(ctx, '__ALL__'),
                          child: const Text('Show All'),
                        ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  child: TextField(
                    decoration: const InputDecoration(
                      hintText: 'Filter state, UT, or region...',
                      prefixIcon: Icon(Icons.search_rounded),
                    ),
                    onChanged: (v) =>
                        setModalState(() => filter = v.trim().toLowerCase()),
                  ),
                ),
                const SizedBox(height: 8),
                Expanded(
                  child: ListView.builder(
                    controller: scrollCtrl,
                    itemCount: filtered.length,
                    itemBuilder: (ctx, idx) {
                      final st = filtered[idx];
                      final isSel = st.state == _selectedState;
                      return ListTile(
                        leading: CircleAvatar(
                          backgroundColor:
                              isSel ? palette.primary : palette.mintSurface,
                          child: Text(
                            '${st.pharmacyCount}',
                            style: TextStyle(
                              color: isSel ? Colors.white : palette.primary,
                              fontWeight: FontWeight.w800,
                              fontSize: 12,
                            ),
                          ),
                        ),
                        title: Text(
                          st.state,
                          style: TextStyle(
                            fontWeight:
                                isSel ? FontWeight.w800 : FontWeight.w600,
                          ),
                        ),
                        subtitle: Text(
                          '${st.region} • ${st.partnerCount} partner • ${st.demoCount} demo',
                          style: TextStyle(
                            fontSize: 12,
                            color: palette.textSecondary,
                          ),
                        ),
                        trailing: isSel
                            ? Icon(Icons.check_circle, color: palette.primary)
                            : const Icon(Icons.chevron_right_rounded),
                        onTap: () => Navigator.pop(ctx, st.state),
                      );
                    },
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );

    if (picked == null || !mounted) return;
    if (picked == '__ALL__') {
      _selectRegion(_indiaRegions.first);
      return;
    }

    final match = _allStates.where((s) => s.state == picked).firstOrNull;
    if (match != null) {
      _jumpToCoordinates(
        LatLng(match.centerLat, match.centerLng),
        zoom: 7.4,
        stateFilter: match.state,
        radius: null,
      );
    }
  }

  void _toggleCountryScope(String scope) {
    setState(() {
      _countryScope = scope;
      _selectedState = null;
      _radiusKm = null;
      _selectedPharmacyId = null;
      if (scope == 'ALL') {
        _currentZoom = 2.3;
        _activeCenter = const LatLng(20.0, 40.0);
      } else {
        _selectedRegion = 'All India';
        _activeCenter =
            const LatLng(AppConfig.defaultLat, AppConfig.defaultLng);
        _currentZoom = AppConfig.defaultOverviewZoom;
      }
    });
    _mapCtrl.move(_activeCenter, _currentZoom);
    _fetchNearby();
  }

  void _selectPharmacy(NearbyPharmacyItem item, {bool moveMap = false}) {
    setState(() {
      _selectedPharmacyId = item.pharmacyId;
      _showSuggestions = false;
    });
    _searchFocus.unfocus();
    if (moveMap) {
      final targetZoom = math.max(_currentZoom, 13.5);
      _currentZoom = targetZoom;
      _mapCtrl.move(LatLng(item.latitude, item.longitude), targetZoom);
    }
    if (_sheetCtrl.isAttached) {
      try {
        if (_sheetCtrl.size < 0.36) {
          _sheetCtrl.animateTo(
            0.46,
            duration: const Duration(milliseconds: 240),
            curve: Curves.easeOutCubic,
          );
        }
      } catch (_) {}
    }
  }

  Future<void> _openDirections(NearbyPharmacyItem p) async {
    final uri = Uri.parse(
      'https://www.google.com/maps/dir/?api=1&destination=${p.latitude},${p.longitude}',
    );
    final launched = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!launched && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Could not open Maps application.')),
      );
    }
  }

  Future<void> _callPharmacy(NearbyPharmacyItem p) async {
    final rawPhone = (p.phone ?? '').trim();
    if (rawPhone.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
              content: Text('No phone number listed for this pharmacy.')),
        );
      }
      return;
    }
    final cleanPhone = rawPhone.replaceAll(RegExp(r'[^0-9+]'), '');
    final uri = Uri.parse('tel:$cleanPhone');
    final launched = await launchUrl(uri);
    if (!launched && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Call pharmacy directly: $rawPhone')),
      );
    }
  }

  Future<void> _openSetReminderSheet(NearbyPharmacyItem p) async {
    final palette = ClinicalPalette.of(context);
    final firstOffer =
        p.matchedMedicines.isNotEmpty ? p.matchedMedicines.first : null;
    final nameCtrl = TextEditingController(
      text: firstOffer != null ? firstOffer.brandName : '',
    );
    final dosageCtrl = TextEditingController(
      text: '1 tablet after meals',
    );
    final selectedTimes = <String>{'08:00', '20:00'};
    bool saving = false;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: palette.card,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheetState) => Padding(
          padding: EdgeInsets.fromLTRB(
            20,
            16,
            20,
            MediaQuery.of(ctx).viewInsets.bottom + 20,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'Set Medicine Reminder',
                style: Theme.of(ctx).textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
              ),
              const SizedBox(height: 4),
              Text(
                'From ${p.pharmacyName}',
                style: TextStyle(color: palette.textSecondary, fontSize: 12),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: nameCtrl,
                decoration: const InputDecoration(
                  labelText: 'Medicine Name',
                  prefixIcon: Icon(Icons.medication_outlined),
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: dosageCtrl,
                decoration: const InputDecoration(
                  labelText: 'Dosage Instructions',
                  prefixIcon: Icon(Icons.schedule_outlined),
                ),
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                children: ['08:00', '13:00', '20:00'].map((slot) {
                  final active = selectedTimes.contains(slot);
                  return FilterChip(
                    selected: active,
                    label: Text(slot),
                    onSelected: (v) {
                      setSheetState(() {
                        if (v) {
                          selectedTimes.add(slot);
                        } else if (selectedTimes.length > 1) {
                          selectedTimes.remove(slot);
                        }
                      });
                    },
                  );
                }).toList(),
              ),
              const SizedBox(height: 14),
              FilledButton.icon(
                style: FilledButton.styleFrom(
                  minimumSize: const Size.fromHeight(48),
                ),
                onPressed: saving
                    ? null
                    : () async {
                        final medName = nameCtrl.text.trim();
                        if (medName.isEmpty) return;
                        setSheetState(() => saving = true);
                        try {
                          await ref.read(apiClientProvider).dio.post(
                            '/reminders/medicines',
                            data: {
                              if (firstOffer != null &&
                                  firstOffer.brandName == medName)
                                'medicine_id': firstOffer.medicineId
                              else
                                'custom_medicine_name': medName,
                              'dosage_instructions':
                                  dosageCtrl.text.trim().isEmpty
                                      ? '1 dose as prescribed'
                                      : dosageCtrl.text.trim(),
                              'schedule_times': selectedTimes.toList()..sort(),
                              'stock_qty': 10,
                            },
                          );
                          ref
                              .read(patientRemindersProvider(null).notifier)
                              .refresh(silent: true);
                          if (ctx.mounted) Navigator.pop(ctx);
                          if (mounted) {
                            ScaffoldMessenger.of(context).showSnackBar(
                              SnackBar(
                                content: Text(
                                  'Reminder added for $medName! Check Reminders tab.',
                                ),
                              ),
                            );
                          }
                        } catch (e) {
                          setSheetState(() => saving = false);
                          if (mounted) {
                            final err =
                                ref.read(apiClientProvider).normalizeError(e);
                            ScaffoldMessenger.of(context).showSnackBar(
                              SnackBar(content: Text(err.message)),
                            );
                          }
                        }
                      },
                icon: saving
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : const Icon(Icons.alarm_add_rounded),
                label: const Text('Save Dose Reminder'),
              ),
            ],
          ),
        ),
      ),
    );
    nameCtrl.dispose();
    dosageCtrl.dispose();
  }

  Color _pinColor(NearbyPharmacyItem p, ClinicalPalette palette) {
    if (p.isOsmDirectory) return const Color(0xFF4F46E5); // directory indigo
    final hasMedSearch =
        _selectedMedicineId != null || _searchCtrl.text.trim().isNotEmpty;
    if (p.stockStatus == 'out_of_stock') return palette.coral;
    if (p.stockStatus == 'low_stock') return const Color(0xFFD97706); // amber
    if (!hasMedSearch) return const Color(0xFF2563EB); // blue general pharmacy
    return const Color(0xFF0F9D58); // green in stock
  }

  String _stockLabel(NearbyPharmacyItem p) {
    if (p.isOsmDirectory) return 'Confirm Stock';
    switch (p.stockStatus) {
      case 'low_stock':
        return 'Low Stock';
      case 'out_of_stock':
        return 'Out of Stock';
      default:
        return 'In Stock';
    }
  }

  String _sourceLabel(NearbyPharmacyItem p) {
    if (p.isOsmDirectory) return 'OSM Directory';
    if (p.isPartner) return 'Verified Partner';
    return 'Demo Hub';
  }

  Color _sourceColor(NearbyPharmacyItem p, ClinicalPalette palette) {
    if (p.isOsmDirectory) return const Color(0xFF4F46E5);
    if (p.isPartner) return palette.primary;
    return palette.secondary;
  }

  String _freshnessText(NearbyPharmacyItem p) {
    if (p.isOsmDirectory) {
      return 'Live OpenStreetMap directory — call or visit to confirm stock';
    }
    final ts = p.lastVerifiedAt;
    if (ts == null) return 'Stock verified recently';
    final diff = DateTime.now().difference(ts);
    if (diff.inMinutes < 2) return 'Stock updated just now';
    if (diff.inMinutes < 60) return 'Stock updated ${diff.inMinutes}m ago';
    if (diff.inHours < 24) return 'Stock updated ${diff.inHours}h ago';
    return 'Stock updated ${diff.inDays}d ago';
  }

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final selectedItem = _selectedPharmacyId == null
        ? null
        : _pharmacies
            .where((p) => p.pharmacyId == _selectedPharmacyId)
            .firstOrNull;

    return LayoutBuilder(
      builder: (context, constraints) {
        final isWide = constraints.maxWidth >= 900;
        if (isWide) {
          return Row(
            children: [
              SizedBox(
                width: 390,
                child: Material(
                  color: palette.background,
                  child: Container(
                    decoration: BoxDecoration(
                      border: Border(
                        right: BorderSide(color: palette.cardBorder),
                      ),
                    ),
                    child: _buildSidebarOrSheetContent(
                      palette: palette,
                      selectedItem: selectedItem,
                      scrollCtrl: _sidebarScrollCtrl,
                      isSidebar: true,
                    ),
                  ),
                ),
              ),
              Expanded(
                child: _buildMapStage(palette, isWide: true),
              ),
            ],
          );
        }

        return Stack(
          children: [
            Positioned.fill(
              child: _buildMapStage(palette, isWide: false),
            ),
            DraggableScrollableSheet(
              controller: _sheetCtrl,
              minChildSize: 0.17,
              initialChildSize: 0.40,
              maxChildSize: 0.85,
              snap: true,
              snapSizes: const [0.17, 0.40, 0.85],
              builder: (context, scrollCtrl) {
                return Container(
                  decoration: BoxDecoration(
                    color: palette.card,
                    borderRadius:
                        const BorderRadius.vertical(top: Radius.circular(24)),
                    border: Border.all(color: palette.cardBorder),
                    boxShadow: palette.cardShadow,
                  ),
                  child: Column(
                    children: [
                      const SizedBox(height: 8),
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 14),
                        child: Row(
                          children: [
                            const SizedBox(width: 48),
                            const Spacer(),
                            Container(
                              width: 42,
                              height: 4,
                              decoration: BoxDecoration(
                                color: palette.cardBorder,
                                borderRadius: BorderRadius.circular(4),
                              ),
                            ),
                            const Spacer(),
                            GestureDetector(
                              onTap: () => launchUrl(
                                Uri.parse(
                                  'https://www.openstreetmap.org/copyright',
                                ),
                                mode: LaunchMode.externalApplication,
                              ),
                              child: Text(
                                AppConfig.cartoApiKey.isNotEmpty
                                    ? '© OSM • CARTO'
                                    : '© OpenStreetMap',
                                style: TextStyle(
                                  fontSize: 10.5,
                                  fontWeight: FontWeight.w600,
                                  color: palette.textSecondary,
                                  decoration: TextDecoration.underline,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 6),
                      Expanded(
                        child: _buildSidebarOrSheetContent(
                          palette: palette,
                          selectedItem: selectedItem,
                          scrollCtrl: scrollCtrl,
                          isSidebar: false,
                        ),
                      ),
                    ],
                  ),
                );
              },
            ),
          ],
        );
      },
    );
  }

  Widget _buildMapStage(ClinicalPalette palette, {required bool isWide}) {
    final useCarto = AppConfig.cartoApiKey.isNotEmpty;
    final cartoStyle = palette.isDark ? 'dark_all' : 'light_all';
    final tileUrl = useCarto
        ? 'https://{s}.basemaps.cartocdn.com/$cartoStyle/{z}/{x}/{y}.png?api_key=${AppConfig.cartoApiKey}'
        : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

    final pharmacyMarkers = _pharmacies.map((p) {
      final isSelected = p.pharmacyId == _selectedPharmacyId;
      final color = _pinColor(p, palette);
      return Marker(
        key: ValueKey('pharm_${p.pharmacyId}'),
        point: LatLng(p.latitude, p.longitude),
        width: isSelected ? 124 : 42,
        height: isSelected ? 52 : 42,
        alignment: Alignment.center,
        child: GestureDetector(
          onTap: () => _selectPharmacy(p),
          child: AnimatedScale(
            scale: isSelected ? 1.12 : 1.0,
            duration: const Duration(milliseconds: 160),
            child: isSelected
                ? Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                    decoration: BoxDecoration(
                      color: color,
                      borderRadius: BorderRadius.circular(22),
                      border: Border.all(color: Colors.white, width: 2.2),
                      boxShadow: [
                        BoxShadow(
                          color: color.withAlpha(110),
                          blurRadius: 12,
                          offset: const Offset(0, 4),
                        ),
                      ],
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          p.isOsmDirectory
                              ? Icons.public_rounded
                              : Icons.local_pharmacy_rounded,
                          color: Colors.white,
                          size: 16,
                        ),
                        const SizedBox(width: 4),
                        Flexible(
                          child: Text(
                            p.isOsmDirectory
                                ? p.city
                                : (p.lowestPrice != null
                                    ? '₹${p.lowestPrice!.toStringAsFixed(0)}'
                                    : p.city),
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              color: Colors.white,
                              fontWeight: FontWeight.w800,
                              fontSize: 12,
                            ),
                          ),
                        ),
                      ],
                    ),
                  )
                : Container(
                    decoration: BoxDecoration(
                      color: color,
                      shape: BoxShape.circle,
                      border: Border.all(color: Colors.white, width: 2),
                      boxShadow: [
                        BoxShadow(
                          color: color.withAlpha(90),
                          blurRadius: 8,
                          offset: const Offset(0, 3),
                        ),
                      ],
                    ),
                    child: Icon(
                      p.isOsmDirectory
                          ? Icons.public_rounded
                          : Icons.local_pharmacy_rounded,
                      color: Colors.white,
                      size: 17,
                    ),
                  ),
          ),
        ),
      );
    }).toList();

    return Stack(
      children: [
        FlutterMap(
          mapController: _mapCtrl,
          options: MapOptions(
            initialCenter: _activeCenter,
            initialZoom: _currentZoom,
            minZoom: 2.0,
            maxZoom: 18.0,
            onTap: (_, __) {
              if (_showSuggestions || _selectedPharmacyId != null) {
                _searchFocus.unfocus();
                setState(() => _showSuggestions = false);
              }
            },
          ),
          children: [
            TileLayer(
              urlTemplate: tileUrl,
              subdomains: useCarto ? const ['a', 'b', 'c', 'd'] : const [],
              userAgentPackageName: AppConfig.osmUserAgentPackage,
            ),
            if (_radiusKm != null)
              CircleLayer(
                circles: [
                  CircleMarker(
                    point: _activeCenter,
                    radius: _radiusKm! * 1000.0,
                    useRadiusInMeter: true,
                    color: palette.primary.withAlpha(24),
                    borderColor: palette.primary.withAlpha(140),
                    borderStrokeWidth: 1.8,
                  ),
                ],
              ),
            MarkerLayer(
              markers: [
                Marker(
                  point: _activeCenter,
                  width: 34,
                  height: 34,
                  child: Container(
                    decoration: BoxDecoration(
                      color: palette.primary.withAlpha(50),
                      shape: BoxShape.circle,
                    ),
                    alignment: Alignment.center,
                    child: Container(
                      width: 13,
                      height: 13,
                      decoration: BoxDecoration(
                        color: palette.primary,
                        shape: BoxShape.circle,
                        border: Border.all(color: Colors.white, width: 2.4),
                      ),
                    ),
                  ),
                ),
              ],
            ),
            MarkerClusterLayerWidget(
              options: MarkerClusterLayerOptions(
                maxClusterRadius: 48,
                disableClusteringAtZoom: 11,
                size: const Size(44, 44),
                alignment: Alignment.center,
                markers: pharmacyMarkers,
                builder: (context, markers) {
                  return Container(
                    decoration: BoxDecoration(
                      color: palette.primary,
                      shape: BoxShape.circle,
                      border: Border.all(color: Colors.white, width: 2.5),
                      boxShadow: palette.cardShadow,
                    ),
                    alignment: Alignment.center,
                    child: Text(
                      '${markers.length}',
                      style: const TextStyle(
                        color: Colors.white,
                        fontWeight: FontWeight.w800,
                        fontSize: 13,
                      ),
                    ),
                  );
                },
              ),
            ),
            RichAttributionWidget(
              alignment: AttributionAlignment.bottomLeft,
              attributions: [
                TextSourceAttribution(
                  useCarto
                      ? 'OpenStreetMap contributors • CARTO'
                      : 'OpenStreetMap contributors',
                  onTap: () => launchUrl(
                    Uri.parse('https://www.openstreetmap.org/copyright'),
                    mode: LaunchMode.externalApplication,
                  ),
                ),
              ],
            ),
          ],
        ),

        if (_loading)
          const Positioned(
            top: 0,
            left: 0,
            right: 0,
            child: LinearProgressIndicator(minHeight: 3),
          ),

        // Floating top search pill + filters + autocomplete dropdown
        Positioned(
          top: 12,
          left: 12,
          right: 12,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Container(
                      decoration: BoxDecoration(
                        color: palette.card,
                        borderRadius: BorderRadius.circular(28),
                        border: Border.all(color: palette.cardBorder),
                        boxShadow: palette.cardShadow,
                      ),
                      child: TextField(
                        controller: _searchCtrl,
                        focusNode: _searchFocus,
                        textInputAction: TextInputAction.search,
                        onChanged: _onSearchChanged,
                        onSubmitted: (_) => _submitSearchText(),
                        decoration: InputDecoration(
                          hintText:
                              'Search medicine, salt, city, or 6-digit PIN...',
                          border: InputBorder.none,
                          enabledBorder: InputBorder.none,
                          focusedBorder: InputBorder.none,
                          filled: false,
                          contentPadding: const EdgeInsets.symmetric(
                            horizontal: 14,
                            vertical: 13,
                          ),
                          prefixIcon:
                              Icon(Icons.search_rounded, color: palette.primary),
                          suffixIcon: _searchCtrl.text.isNotEmpty
                              ? IconButton(
                                  tooltip: 'Clear search',
                                  icon: const Icon(Icons.close_rounded),
                                  onPressed: () {
                                    _searchCtrl.clear();
                                    _selectedMedicineId = null;
                                    setState(() => _showSuggestions = false);
                                    _fetchNearby();
                                  },
                                )
                              : null,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Material(
                    color: palette.card,
                    shape: const StadiumBorder(),
                    elevation: 2,
                    child: InkWell(
                      borderRadius: BorderRadius.circular(24),
                      onTap: widget.onSwitchToList,
                      child: Container(
                        height: 48,
                        padding: const EdgeInsets.symmetric(horizontal: 14),
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(24),
                          border: Border.all(color: palette.cardBorder),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(Icons.list_rounded,
                                color: palette.primary, size: 18),
                            const SizedBox(width: 5),
                            Text(
                              'List',
                              style: TextStyle(
                                color: palette.primary,
                                fontWeight: FontWeight.w700,
                                fontSize: 13,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ],
              ),
              if (_showSuggestions &&
                  (_suggestPlaces.isNotEmpty || _suggestMeds.isNotEmpty))
                Container(
                  margin: const EdgeInsets.only(top: 6),
                  constraints: const BoxConstraints(maxHeight: 250),
                  decoration: BoxDecoration(
                    color: palette.card,
                    borderRadius: BorderRadius.circular(18),
                    border: Border.all(color: palette.cardBorder),
                    boxShadow: palette.cardShadow,
                  ),
                  child: ListView(
                    shrinkWrap: true,
                    padding: const EdgeInsets.symmetric(vertical: 6),
                    children: [
                      for (final place in _suggestPlaces)
                        ListTile(
                          dense: true,
                          leading: Icon(Icons.place_rounded,
                              color: palette.primary, size: 18),
                          title: Text(place.label),
                          subtitle: Text(
                            place.source == 'nominatim'
                                ? 'All-India Place / PIN Lookup'
                                : 'Seeded City / PIN Hub',
                          ),
                          onTap: () {
                            _searchCtrl.text = place.city ?? place.label;
                            _selectedMedicineId = null;
                            _jumpToCoordinates(
                              LatLng(place.lat, place.lng),
                              zoom: 12.2,
                              stateFilter: place.state,
                              radius: 25,
                            );
                          },
                        ),
                      for (final m in _suggestMeds)
                        ListTile(
                          dense: true,
                          leading: Icon(Icons.medication_rounded,
                              color: palette.secondary, size: 18),
                          title: Text('${m.brandName} (${m.strength})'),
                          subtitle: Text(m.genericSalt),
                          onTap: () {
                            _searchCtrl.text = m.brandName;
                            _selectedMedicineId = m.medicineId;
                            setState(() => _showSuggestions = false);
                            _searchFocus.unfocus();
                            _fetchNearby();
                          },
                        ),
                    ],
                  ),
                ),
              const SizedBox(height: 8),
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: [
                    _MapFilterChip(
                      label: _countryScope == 'IN' ? 'India' : 'Global',
                      selected: true,
                      icon: _countryScope == 'IN'
                          ? Icons.flag_rounded
                          : Icons.public_rounded,
                      onTap: () => _toggleCountryScope(
                        _countryScope == 'IN' ? 'ALL' : 'IN',
                      ),
                    ),
                    _MapFilterChip(
                      label: _selectedState ??
                          'States (${_allStates.isEmpty ? 36 : _allStates.length})',
                      selected: _selectedState != null,
                      icon: Icons.map_outlined,
                      onTap: _openStatePicker,
                    ),
                    _MapFilterChip(
                      label: 'In stock',
                      selected: _inStockOnly,
                      onTap: () {
                        setState(() => _inStockOnly = !_inStockOnly);
                        _fetchNearby();
                      },
                    ),
                    _MapFilterChip(
                      label: 'Open now',
                      selected: _openNowOnly,
                      onTap: () {
                        setState(() => _openNowOnly = !_openNowOnly);
                        _fetchNearby();
                      },
                    ),
                    _MapFilterChip(
                      label: '24/7',
                      selected: _is24HoursOnly,
                      onTap: () {
                        setState(() => _is24HoursOnly = !_is24HoursOnly);
                        _fetchNearby();
                      },
                    ),
                    _MapFilterChip(
                      label: 'OSM Directory',
                      selected: _includeDirectory,
                      icon: Icons.explore_outlined,
                      onTap: () {
                        setState(() => _includeDirectory = !_includeDirectory);
                        if (_currentZoom >= 11.5) {
                          _fetchInBounds();
                        } else {
                          _fetchNearby();
                        }
                      },
                    ),
                    for (final r in const [5.0, 10.0, 25.0, null])
                      _MapFilterChip(
                        label: r == null ? 'All' : '${r.toInt()} km',
                        selected: _radiusKm == r,
                        onTap: () {
                          setState(() => _radiusKm = r);
                          _fetchNearby();
                        },
                      ),
                    _MapFilterChip(
                      label: _sortBy == 'lowest_price'
                          ? 'Sort: Lowest price'
                          : 'Sort: Nearest',
                      selected: _sortBy == 'lowest_price',
                      icon: Icons.swap_vert_rounded,
                      onTap: () {
                        setState(() {
                          _sortBy = _sortBy == 'nearest'
                              ? 'lowest_price'
                              : 'nearest';
                        });
                        _fetchNearby();
                      },
                    ),
                  ],
                ),
              ),
              if (_areaMoved)
                Padding(
                  padding: const EdgeInsets.only(top: 10),
                  child: Center(
                    child: ActionChip(
                      avatar: Icon(Icons.refresh_rounded,
                          size: 16, color: palette.primary),
                      label: Text(
                        'Search this area',
                        style: TextStyle(
                          color: palette.primary,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      backgroundColor: palette.card,
                      side: BorderSide(color: palette.primary.withAlpha(90)),
                      onPressed: _fetchInBounds,
                    ),
                  ),
                ),
            ],
          ),
        ),

        // Right-side Recenter + Zoom controls
        Positioned(
          right: 12,
          bottom: isWide ? 24 : 155,
          child: Column(
            children: [
              _MapRoundButton(
                tooltip: 'All India Overview',
                icon: Icons.public_rounded,
                onTap: () => _selectRegion(_indiaRegions.first),
              ),
              const SizedBox(height: 8),
              _MapRoundButton(
                tooltip: 'Recenter GPS',
                icon: Icons.my_location_rounded,
                onTap: _recenterGps,
              ),
              const SizedBox(height: 8),
              _MapRoundButton(
                tooltip: 'Zoom in',
                icon: Icons.add_rounded,
                onTap: () {
                  final nextZoom = (_currentZoom + 1.0).clamp(2.0, 18.0);
                  _currentZoom = nextZoom;
                  _mapCtrl.move(_mapCtrl.camera.center, nextZoom);
                },
              ),
              const SizedBox(height: 6),
              _MapRoundButton(
                tooltip: 'Zoom out',
                icon: Icons.remove_rounded,
                onTap: () {
                  final nextZoom = (_currentZoom - 1.0).clamp(2.0, 18.0);
                  _currentZoom = nextZoom;
                  _mapCtrl.move(_mapCtrl.camera.center, nextZoom);
                },
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildSidebarOrSheetContent({
    required ClinicalPalette palette,
    required NearbyPharmacyItem? selectedItem,
    required ScrollController scrollCtrl,
    required bool isSidebar,
  }) {
    if (selectedItem != null) {
      return ListView(
        controller: scrollCtrl,
        padding: const EdgeInsets.fromLTRB(14, 8, 14, 24),
        children: [
          Row(
            children: [
              TextButton.icon(
                onPressed: () => setState(() => _selectedPharmacyId = null),
                icon: const Icon(Icons.arrow_back_rounded, size: 18),
                label: Text('All results (${_pharmacies.length})'),
              ),
              const Spacer(),
              _PinLegendRow(palette: palette),
            ],
          ),
          _PharmacyDetailCard(
            pharmacy: selectedItem,
            stockLabel: _stockLabel(selectedItem),
            stockColor: _pinColor(selectedItem, palette),
            sourceLabel: _sourceLabel(selectedItem),
            sourceColor: _sourceColor(selectedItem, palette),
            freshnessText: _freshnessText(selectedItem),
            onDirections: () => _openDirections(selectedItem),
            onCall: () => _callPharmacy(selectedItem),
            onSetReminder: () => _openSetReminderSheet(selectedItem),
            onReserveOffer: (offer) {
              widget.onReserveOffer({
                'inventory_id': offer.inventoryId,
                'brand_name':
                    '${offer.brandName}${offer.strength.isNotEmpty ? ' (${offer.strength})' : ''}',
                'pharmacy_name': selectedItem.pharmacyName,
                'unit_price': offer.unitPrice,
                'available_qty': offer.availableQty,
              });
            },
          ),
        ],
      );
    }

    return ListView(
      controller: scrollCtrl,
      padding: EdgeInsets.fromLTRB(14, isSidebar ? 12 : 4, 14, 24),
      children: [
        // Quick India Region Chips
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(
            children: _indiaRegions.map((reg) {
              final active =
                  _countryScope == 'IN' && _selectedRegion == reg.name && _selectedState == null;
              return Padding(
                padding: const EdgeInsets.only(right: 6),
                child: ChoiceChip(
                  label: Text(reg.name),
                  selected: active,
                  onSelected: (_) => _selectRegion(reg),
                ),
              );
            }).toList(),
          ),
        ),
        const SizedBox(height: 8),

        if (_locationDenied || _usingFallbackCenter)
          Container(
            margin: const EdgeInsets.only(bottom: 10),
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: palette.mintSurface,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: palette.primary.withAlpha(55)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(Icons.location_searching_rounded,
                        size: 16, color: palette.primary),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        _locationDenied
                            ? 'Location permission denied — showing pharmacies across India'
                            : 'Browsing All-India pharmacy network (28 states + 8 UTs)',
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 12.5,
                          color: palette.primary,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    ActionChip(
                      label: const Text('Use My GPS'),
                      avatar: const Icon(Icons.my_location_rounded, size: 15),
                      onPressed: _recenterGps,
                    ),
                    ActionChip(
                      label: const Text('Pick State / UT'),
                      avatar: const Icon(Icons.map_outlined, size: 15),
                      onPressed: _openStatePicker,
                    ),
                    ActionChip(
                      label: Text(_countryScope == 'IN' ? 'Show Global' : 'Show India'),
                      avatar: const Icon(Icons.public_rounded, size: 15),
                      onPressed: () => _toggleCountryScope(
                        _countryScope == 'IN' ? 'ALL' : 'IN',
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),

        Row(
          children: [
            Expanded(
              child: Text(
                '${_pharmacies.length} Pharmacies${_selectedState != null ? ' • $_selectedState' : ''}',
                style: Theme.of(context).textTheme.titleSmall?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
              ),
            ),
            _PinLegendRow(palette: palette),
          ],
        ),
        const SizedBox(height: 8),

        if (_loading && _pharmacies.isEmpty) ...[
          const PharmacySkeletonCard(),
          const PharmacySkeletonCard(),
          const PharmacySkeletonCard(),
        ] else if (_error != null) ...[
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: palette.card,
              borderRadius: BorderRadius.circular(18),
              border: Border.all(color: palette.coral.withAlpha(90)),
            ),
            child: Column(
              children: [
                Icon(Icons.wifi_off_rounded, color: palette.coral, size: 32),
                const SizedBox(height: 8),
                Text(
                  _error!,
                  textAlign: TextAlign.center,
                  style: TextStyle(color: palette.textSecondary),
                ),
                const SizedBox(height: 10),
                FilledButton.icon(
                  onPressed: _fetchNearby,
                  icon: const Icon(Icons.refresh_rounded),
                  label: const Text('Retry'),
                ),
              ],
            ),
          ),
        ] else if (_pharmacies.isEmpty) ...[
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(
              color: palette.card,
              borderRadius: BorderRadius.circular(18),
              border: Border.all(color: palette.cardBorder),
            ),
            child: Column(
              children: [
                Icon(Icons.search_off_rounded,
                    color: palette.textSecondary, size: 34),
                const SizedBox(height: 8),
                const Text(
                  'No pharmacies matched your active filters.',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 4),
                Text(
                  'Try expanding radius or clearing stock/state/hours filters.',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: palette.textSecondary, fontSize: 12),
                ),
                const SizedBox(height: 12),
                FilledButton.icon(
                  style: FilledButton.styleFrom(
                    minimumSize: const Size(160, 48),
                  ),
                  onPressed: () {
                    setState(() {
                      _radiusKm = null;
                      _selectedState = null;
                      _inStockOnly = false;
                      _openNowOnly = false;
                      _is24HoursOnly = false;
                    });
                    _fetchNearby();
                  },
                  icon: const Icon(Icons.zoom_out_map_rounded),
                  label: const Text('Expand radius (All)'),
                ),
              ],
            ),
          ),
        ] else
          ..._pharmacies.map((p) {
            final statusColor = _pinColor(p, palette);
            final srcColor = _sourceColor(p, palette);
            return Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: TactilePressCard(
                padding: const EdgeInsets.all(14),
                onTap: () => _selectPharmacy(p, moveMap: true),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Container(
                          width: 10,
                          height: 10,
                          decoration: BoxDecoration(
                            color: statusColor,
                            shape: BoxShape.circle,
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            p.pharmacyName,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontWeight: FontWeight.w800,
                              fontSize: 14.5,
                            ),
                          ),
                        ),
                        if (p.isPartner)
                          Icon(Icons.verified_rounded,
                              size: 16, color: palette.primary),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      '${p.city}${p.state != null ? ', ${p.state}' : ''}${p.pincode != null ? ' • ${p.pincode}' : ''} • ${p.distanceKm.toStringAsFixed(1)} km',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        color: palette.textSecondary,
                        fontSize: 12,
                      ),
                    ),
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: [
                        _MiniStatusBadge(
                          text: _sourceLabel(p),
                          color: srcColor,
                        ),
                        _MiniStatusBadge(
                          text: _stockLabel(p),
                          color: statusColor,
                        ),
                        if (!p.isOsmDirectory)
                          _MiniStatusBadge(
                            text: p.isOpenNow ? 'Open now' : 'Closed',
                            color:
                                p.isOpenNow ? palette.primary : palette.coral,
                          ),
                        if (p.lowestPrice != null)
                          _MiniStatusBadge(
                            text: 'From ₹${p.lowestPrice!.toStringAsFixed(0)}',
                            color: palette.primary,
                          ),
                      ],
                    ),
                  ],
                ),
              ),
            );
          }),
      ],
    );
  }
}

class _PharmacyDetailCard extends StatelessWidget {
  final NearbyPharmacyItem pharmacy;
  final String stockLabel;
  final Color stockColor;
  final String sourceLabel;
  final Color sourceColor;
  final String freshnessText;
  final VoidCallback onDirections;
  final VoidCallback onCall;
  final VoidCallback onSetReminder;
  final void Function(NearbyPharmacyOffer offer) onReserveOffer;

  const _PharmacyDetailCard({
    required this.pharmacy,
    required this.stockLabel,
    required this.stockColor,
    required this.sourceLabel,
    required this.sourceColor,
    required this.freshnessText,
    required this.onDirections,
    required this.onCall,
    required this.onSetReminder,
    required this.onReserveOffer,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: palette.card,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: palette.primary.withAlpha(70)),
        boxShadow: palette.cardShadow,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  pharmacy.pharmacyName,
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                ),
              ),
              if (pharmacy.isPartner)
                Tooltip(
                  message: 'Verified Partner Pharmacy',
                  child: Icon(Icons.verified_rounded,
                      color: palette.primary, size: 20),
                ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            '${pharmacy.address}${pharmacy.pincode != null ? ' • PIN ${pharmacy.pincode}' : ''}',
            style: TextStyle(color: palette.textSecondary, fontSize: 12.5),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              _MiniStatusBadge(
                text: sourceLabel,
                color: sourceColor,
              ),
              _MiniStatusBadge(
                text: '${pharmacy.distanceKm.toStringAsFixed(1)} km',
                color: palette.primary,
              ),
              if (!pharmacy.isOsmDirectory)
                _MiniStatusBadge(
                  text: pharmacy.isOpenNow
                      ? (pharmacy.is24Hours ? 'Open 24/7' : 'Open now')
                      : 'Closed (${pharmacy.openingHours})',
                  color: pharmacy.isOpenNow ? palette.primary : palette.coral,
                ),
              _MiniStatusBadge(
                text: stockLabel,
                color: stockColor,
              ),
              if (pharmacy.lowestPrice != null)
                _MiniStatusBadge(
                  text: '₹${pharmacy.lowestPrice!.toStringAsFixed(2)}',
                  color: palette.secondary,
                ),
            ],
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Icon(Icons.update_rounded,
                  size: 14, color: palette.textSecondary),
              const SizedBox(width: 5),
              Expanded(
                child: Text(
                  freshnessText,
                  style: TextStyle(
                    color: palette.textSecondary,
                    fontSize: 11.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                child: FilledButton.icon(
                  style: FilledButton.styleFrom(
                    minimumSize: const Size(48, 48),
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                  ),
                  onPressed: onDirections,
                  icon: const Icon(Icons.directions_rounded, size: 18),
                  label:
                      const Text('Directions', overflow: TextOverflow.ellipsis),
                ),
              ),
              const SizedBox(width: 8),
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size(48, 48),
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                ),
                onPressed: onCall,
                icon: const Icon(Icons.call_rounded, size: 18),
                label: const Text('Call'),
              ),
              const SizedBox(width: 8),
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size(48, 48),
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                ),
                onPressed: onSetReminder,
                icon: const Icon(Icons.alarm_add_rounded, size: 18),
                label: const Text('Remind'),
              ),
            ],
          ),
          if (pharmacy.isOsmDirectory) ...[
            const SizedBox(height: 12),
            Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: const Color(0xFF4F46E5).withAlpha(20),
                borderRadius: BorderRadius.circular(12),
              ),
              child: const Text(
                '2-hour holds are available only for Verified Partner and Demo Hub inventories. Use Call or Directions to confirm stock with this OpenStreetMap directory pharmacy.',
                style: TextStyle(fontSize: 11.5),
              ),
            ),
          ] else if (pharmacy.matchedMedicines.isNotEmpty) ...[
            const SizedBox(height: 14),
            const Divider(height: 1),
            const SizedBox(height: 10),
            Text(
              'Available Medicines (${pharmacy.matchedMedicines.length})',
              style:
                  const TextStyle(fontWeight: FontWeight.w800, fontSize: 13),
            ),
            const SizedBox(height: 8),
            ...pharmacy.matchedMedicines.map((offer) {
              final isOut = offer.availableQty <= 0 ||
                  offer.stockStatus == 'out_of_stock';
              return Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '${offer.brandName}${offer.strength.isNotEmpty ? ' (${offer.strength})' : ''}',
                            style: const TextStyle(
                              fontWeight: FontWeight.w700,
                              fontSize: 13,
                            ),
                          ),
                          Text(
                            '${offer.genericSalt} • ₹${offer.unitPrice.toStringAsFixed(2)} • ${isOut ? 'Out of stock' : '${offer.availableQty} left'}',
                            style: TextStyle(
                              color:
                                  isOut ? palette.coral : palette.textSecondary,
                              fontSize: 11.5,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    FilledButton(
                      style: FilledButton.styleFrom(
                        minimumSize: const Size(84, 48),
                        padding: const EdgeInsets.symmetric(horizontal: 12),
                      ),
                      onPressed: isOut ? null : () => onReserveOffer(offer),
                      child: Text(isOut ? 'Empty' : 'Reserve'),
                    ),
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

class _MapFilterChip extends StatelessWidget {
  final String label;
  final bool selected;
  final IconData? icon;
  final VoidCallback onTap;

  const _MapFilterChip({
    required this.label,
    required this.selected,
    required this.onTap,
    this.icon,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    return Padding(
      padding: const EdgeInsets.only(right: 6),
      child: FilterChip(
        selected: selected,
        showCheckmark: false,
        avatar: icon != null
            ? Icon(
                icon,
                size: 15,
                color: selected ? Colors.white : palette.primary,
              )
            : null,
        label: Text(label),
        selectedColor: palette.primary,
        backgroundColor: palette.card,
        side: BorderSide(
          color: selected ? palette.primary : palette.cardBorder,
        ),
        labelStyle: TextStyle(
          fontSize: 12,
          fontWeight: FontWeight.w700,
          color: selected ? Colors.white : palette.textPrimary,
        ),
        onSelected: (_) => onTap(),
      ),
    );
  }
}

class _MapRoundButton extends StatelessWidget {
  final String tooltip;
  final IconData icon;
  final VoidCallback onTap;

  const _MapRoundButton({
    required this.tooltip,
    required this.icon,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    return Material(
      color: palette.card,
      shape: const CircleBorder(),
      elevation: 3,
      child: IconButton(
        tooltip: tooltip,
        constraints: const BoxConstraints.tightFor(width: 48, height: 48),
        icon: Icon(icon, color: palette.primary, size: 20),
        onPressed: onTap,
      ),
    );
  }
}

class _MiniStatusBadge extends StatelessWidget {
  final String text;
  final Color color;

  const _MiniStatusBadge({required this.text, required this.color});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withAlpha(28),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Text(
        text,
        style: TextStyle(
          color: color,
          fontWeight: FontWeight.w700,
          fontSize: 11,
        ),
      ),
    );
  }
}

class _PinLegendRow extends StatelessWidget {
  final ClinicalPalette palette;
  const _PinLegendRow({required this.palette});

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        _dot(const Color(0xFF0F9D58)),
        const SizedBox(width: 4),
        _dot(const Color(0xFFD97706)),
        const SizedBox(width: 4),
        _dot(palette.coral),
        const SizedBox(width: 4),
        _dot(const Color(0xFF2563EB)),
        const SizedBox(width: 4),
        _dot(const Color(0xFF4F46E5)),
      ],
    );
  }

  Widget _dot(Color c) => Container(
        width: 8,
        height: 8,
        decoration: BoxDecoration(color: c, shape: BoxShape.circle),
      );
}
