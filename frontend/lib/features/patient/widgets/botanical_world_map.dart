import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../../core/theme/app_theme.dart';
import '../data/world_map_geo_data.dart';
import 'botanical_map_detail_card.dart';

class WorldHubMedicine {
  final int inventoryId;
  final int medicineId;
  final String brandName;
  final String genericSalt;
  final String dosageForm;
  final String strength;
  final String batchNumber;
  final double unitPrice;
  final int availableQty;

  const WorldHubMedicine({
    required this.inventoryId,
    required this.medicineId,
    required this.brandName,
    required this.genericSalt,
    required this.dosageForm,
    required this.strength,
    required this.batchNumber,
    required this.unitPrice,
    required this.availableQty,
  });

  factory WorldHubMedicine.fromJson(Map<String, dynamic> json) {
    return WorldHubMedicine(
      inventoryId: (json['inventoryId'] as num).toInt(),
      medicineId: (json['medicineId'] as num).toInt(),
      brandName: (json['brandName'] ?? '').toString(),
      genericSalt: (json['genericSalt'] ?? '').toString(),
      dosageForm: (json['dosageForm'] ?? '').toString(),
      strength: (json['strength'] ?? '').toString(),
      batchNumber: (json['batchNumber'] ?? '').toString(),
      unitPrice: (json['unitPrice'] as num?)?.toDouble() ?? 0,
      availableQty: (json['availableQty'] as num?)?.toInt() ?? 0,
    );
  }

  MapMedicineOffer toOffer() => MapMedicineOffer(
        inventoryId: inventoryId,
        brandName: brandName,
        genericSalt: genericSalt,
        strength: strength,
        unitPrice: unitPrice,
        availableQty: availableQty,
      );
}

class WorldPharmacyHub {
  final int id;
  final String name;
  final String city;
  final String country;
  final String address;
  final double lat;
  final double lng;
  final int totalMedicinesInStock;
  final int totalAvailableUnits;
  final bool isLowStock;
  final bool hasMatch;
  final List<WorldHubMedicine> matchedMedicines;
  final List<WorldHubMedicine> featuredMedicines;

  const WorldPharmacyHub({
    required this.id,
    required this.name,
    required this.city,
    required this.country,
    required this.address,
    required this.lat,
    required this.lng,
    required this.totalMedicinesInStock,
    required this.totalAvailableUnits,
    required this.isLowStock,
    required this.hasMatch,
    required this.matchedMedicines,
    required this.featuredMedicines,
  });

  factory WorldPharmacyHub.fromJson(Map<String, dynamic> json) {
    List<WorldHubMedicine> parseMeds(dynamic raw) {
      if (raw is! List) return const [];
      return raw
          .whereType<Map>()
          .map((e) => WorldHubMedicine.fromJson(Map<String, dynamic>.from(e)))
          .toList();
    }

    return WorldPharmacyHub(
      id: (json['id'] as num).toInt(),
      name: (json['name'] ?? '').toString(),
      city: (json['city'] ?? '').toString(),
      country: (json['country'] ?? '').toString(),
      address: (json['address'] ?? '').toString(),
      lat: (json['lat'] as num).toDouble(),
      lng: (json['lng'] as num).toDouble(),
      totalMedicinesInStock:
          (json['totalMedicinesInStock'] as num?)?.toInt() ?? 0,
      totalAvailableUnits:
          (json['totalAvailableUnits'] as num?)?.toInt() ?? 0,
      isLowStock: json['isLowStock'] == true,
      hasMatch: json['hasMatch'] == true,
      matchedMedicines: parseMeds(json['matchedMedicines']),
      featuredMedicines: parseMeds(json['featuredMedicines']),
    );
  }

  List<WorldHubMedicine> get displayMedicines =>
      matchedMedicines.isNotEmpty ? matchedMedicines : featuredMedicines;
}

class BotanicalWorldMap extends StatefulWidget {
  final List<WorldPharmacyHub> hubs;
  final double userLat;
  final double userLng;
  final String? activeQuery;
  final bool loading;
  final double topHudInset;
  final void Function(WorldPharmacyHub hub, MapMedicineOffer offer)
      onReserveMedicine;

  const BotanicalWorldMap({
    super.key,
    required this.hubs,
    required this.userLat,
    required this.userLng,
    required this.onReserveMedicine,
    this.activeQuery,
    this.loading = false,
    this.topHudInset = 62.0,
  });

  @override
  State<BotanicalWorldMap> createState() => _BotanicalWorldMapState();
}

class _BotanicalWorldMapState extends State<BotanicalWorldMap>
    with TickerProviderStateMixin {
  final TransformationController _transformCtrl = TransformationController();
  AnimationController? _pulseCtrl;
  AnimationController? _cameraCtrl;
  Animation<Matrix4>? _cameraAnim;

  WorldPharmacyHub? _selectedHub;
  String _activePresetId = 'world';
  Size _viewportSize = Size.zero;

  @override
  void initState() {
    super.initState();
    _transformCtrl.addListener(_onTransformChanged);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final disableAnim = MediaQuery.disableAnimationsOf(context);
    if (disableAnim) {
      _pulseCtrl?.dispose();
      _pulseCtrl = null;
    } else {
      _pulseCtrl ??= AnimationController(
        vsync: this,
        duration: const Duration(milliseconds: 2800),
      )..repeat();
    }
  }

  @override
  void didUpdateWidget(covariant BotanicalWorldMap oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (_selectedHub != null) {
      final updated = widget.hubs
          .where((h) => h.id == _selectedHub!.id)
          .cast<WorldPharmacyHub?>()
          .firstWhere((_) => true, orElse: () => null);
      if (updated != null) {
        _selectedHub = updated;
      }
    }
  }

  @override
  void dispose() {
    _transformCtrl.removeListener(_onTransformChanged);
    _transformCtrl.dispose();
    _pulseCtrl?.dispose();
    _cameraCtrl?.dispose();
    super.dispose();
  }

  void _onTransformChanged() {
    if (mounted) setState(() {});
  }

  double get _currentScale => _transformCtrl.value.getMaxScaleOnAxis();

  Rect _computeMapRect(Size canvasSize) {
    const targetAspect = 2.05;
    final topPad = widget.topHudInset + 36;
    final availableW = canvasSize.width;
    final availableH = math.max(120.0, canvasSize.height - topPad);
    if (availableW <= 0 || availableH <= 0) return Rect.zero;

    double w = availableW;
    double h = w / targetAspect;
    if (h > availableH) {
      h = availableH;
      w = h * targetAspect;
    }
    final dx = (availableW - w) / 2;
    final dy = topPad + (availableH - h) / 2;
    return Rect.fromLTWH(dx, dy, w, h);
  }

  Offset _projectInCanvas(double lng, double lat, Size canvasSize) {
    final mapRect = _computeMapRect(canvasSize);
    final local = WorldMapProjection.project(lng, lat, mapRect.size);
    return Offset(mapRect.left + local.dx, mapRect.top + local.dy);
  }

  Matrix4 _matrixForPoint({
    required double lng,
    required double lat,
    required double zoomScale,
  }) {
    if (_viewportSize == Size.zero) return Matrix4.identity();
    final scale = zoomScale.clamp(1.0, 8.0);
    if (scale <= 1.01) {
      return Matrix4.identity();
    }

    final targetPt = _projectInCanvas(lng, lat, _viewportSize);
    final minTx = _viewportSize.width - (_viewportSize.width * scale);
    final minTy = _viewportSize.height - (_viewportSize.height * scale);

    final tx =
        (_viewportSize.width / 2 - scale * targetPt.dx).clamp(minTx, 0.0);
    final ty =
        (_viewportSize.height / 2 - scale * targetPt.dy).clamp(minTy, 0.0);

    return Matrix4.identity()
      ..setEntry(0, 0, scale)
      ..setEntry(1, 1, scale)
      ..setEntry(0, 3, tx)
      ..setEntry(1, 3, ty);
  }

  void _flyTo({
    required double lng,
    required double lat,
    required double zoomScale,
  }) {
    final targetMatrix = _matrixForPoint(
      lng: lng,
      lat: lat,
      zoomScale: zoomScale,
    );

    if (MediaQuery.disableAnimationsOf(context)) {
      _transformCtrl.value = targetMatrix;
      return;
    }

    _cameraCtrl?.dispose();
    final ctrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 520),
    );
    _cameraCtrl = ctrl;
    final anim = Matrix4Tween(
      begin: _transformCtrl.value,
      end: targetMatrix,
    ).animate(CurvedAnimation(parent: ctrl, curve: Curves.easeOutCubic));
    _cameraAnim = anim;

    ctrl.addListener(() {
      if (mounted && _cameraAnim != null) {
        _transformCtrl.value = _cameraAnim!.value;
      }
    });
    ctrl.forward();
  }

  void _zoomBy(double factor) {
    if (_viewportSize == Size.zero) return;
    final nextScale = (_currentScale * factor).clamp(1.0, 8.0);
    if (nextScale <= 1.02) {
      _selectPreset(worldRegionPresets.first);
      return;
    }
    final centerScene = _transformCtrl.toScene(
      Offset(_viewportSize.width / 2, _viewportSize.height / 2),
    );
    final mapRect = _computeMapRect(_viewportSize);
    final nx = ((centerScene.dx - mapRect.left) / mapRect.width).clamp(0.0, 1.0);
    final ny = ((centerScene.dy - mapRect.top) / mapRect.height).clamp(0.0, 1.0);
    final lng = WorldMapProjection.minLng +
        nx * (WorldMapProjection.maxLng - WorldMapProjection.minLng);
    final lat = WorldMapProjection.maxLat -
        ny * (WorldMapProjection.maxLat - WorldMapProjection.minLat);

    setState(() => _activePresetId = '');
    _flyTo(lng: lng, lat: lat, zoomScale: nextScale);
  }

  void _selectPreset(WorldRegionPreset preset) {
    setState(() => _activePresetId = preset.id);
    _flyTo(
      lng: preset.centerLng,
      lat: preset.centerLat,
      zoomScale: preset.zoomScale,
    );
  }

  void _handleMapTap(TapUpDetails details) {
    if (_viewportSize == Size.zero) return;
    final scenePoint = _transformCtrl.toScene(details.localPosition);
    final hitThreshold = 26.0 / _currentScale.clamp(1.0, 8.0);

    WorldPharmacyHub? closest;
    double bestDist = double.infinity;
    for (final hub in widget.hubs) {
      final pt = _projectInCanvas(hub.lng, hub.lat, _viewportSize);
      final dist = (pt - scenePoint).distance;
      if (dist <= hitThreshold && dist < bestDist) {
        bestDist = dist;
        closest = hub;
      }
    }

    if (closest != null) {
      setState(() {
        _selectedHub = closest;
        _activePresetId = '';
      });
      _flyTo(
        lng: closest.lng,
        lat: closest.lat,
        zoomScale: math.max(_currentScale, 2.8),
      );
    } else if (_selectedHub != null) {
      setState(() => _selectedHub = null);
    }
  }

  double _haversineKm(double lat1, double lng1, double lat2, double lng2) {
    const r = 6371.0;
    final dLat = _degToRad(lat2 - lat1);
    final dLng = _degToRad(lng2 - lng1);
    final a = math.sin(dLat / 2) * math.sin(dLat / 2) +
        math.cos(_degToRad(lat1)) *
            math.cos(_degToRad(lat2)) *
            math.sin(dLng / 2) *
            math.sin(dLng / 2);
    final c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a));
    return r * c;
  }

  double _degToRad(double deg) => deg * (math.pi / 180.0);

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final hasQuery =
        widget.activeQuery != null && widget.activeQuery!.trim().isNotEmpty;
    final selected = _selectedHub;
    final detail = selected == null
        ? null
        : MapPharmacyDetail(
            id: selected.id,
            name: selected.name,
            locationLabel: '${selected.city}, ${selected.country}',
            distanceKm: _haversineKm(
              widget.userLat,
              widget.userLng,
              selected.lat,
              selected.lng,
            ),
            hasHealthyStock: hasQuery ? selected.hasMatch : !selected.isLowStock,
            statusLabel: hasQuery
                ? (selected.hasMatch
                    ? '${selected.matchedMedicines.length} Match'
                    : 'No Match')
                : (selected.isLowStock
                    ? 'Low Stock'
                    : '${selected.totalMedicinesInStock} Meds'),
            medicines: selected.displayMedicines.map((m) => m.toOffer()).toList(),
          );

    return Container(
      color: palette.background,
      child: LayoutBuilder(
        builder: (context, constraints) {
          final size = Size(constraints.maxWidth, constraints.maxHeight);
          _viewportSize = size;

          return Stack(
            children: [
              GestureDetector(
                onTapUp: _handleMapTap,
                child: InteractiveViewer(
                  transformationController: _transformCtrl,
                  minScale: 1.0,
                  maxScale: 8.0,
                  boundaryMargin: EdgeInsets.zero,
                  child: SizedBox(
                    width: size.width,
                    height: size.height,
                    child: AnimatedBuilder(
                      animation: _pulseCtrl ?? kAlwaysDismissedAnimation,
                      builder: (context, _) {
                        return CustomPaint(
                          size: size,
                          painter: _BotanicalWorldPainter(
                            palette: palette,
                            hubs: widget.hubs,
                            selectedHub: _selectedHub,
                            userLat: widget.userLat,
                            userLng: widget.userLng,
                            hasActiveQuery: hasQuery,
                            pulsePhase: _pulseCtrl?.value ?? 0.35,
                            zoomScale: _currentScale,
                            mapRect: _computeMapRect(size),
                          ),
                        );
                      },
                    ),
                  ),
                ),
              ),
              Positioned(
                top: widget.topHudInset,
                left: 12,
                right: 12,
                height: 36,
                child: SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(
                    children: worldRegionPresets.map((preset) {
                      final active = _activePresetId == preset.id;
                      return Padding(
                        padding: const EdgeInsets.only(right: 6),
                        child: ChoiceChip(
                          label: Text(preset.label),
                          selected: active,
                          selectedColor: palette.primary,
                          backgroundColor: palette.card.withAlpha(240),
                          labelStyle: TextStyle(
                            color: active
                                ? (palette.isDark
                                    ? const Color(0xFF07211D)
                                    : Colors.white)
                                : palette.primary,
                            fontWeight: FontWeight.w600,
                            fontSize: 12,
                          ),
                          side: BorderSide(
                            color: active ? palette.primary : palette.cardBorder,
                          ),
                          showCheckmark: false,
                          onSelected: (_) => _selectPreset(preset),
                        ),
                      );
                    }).toList(),
                  ),
                ),
              ),
              Positioned(
                right: 14,
                bottom: selected != null ? 248 : 16,
                child: BotanicalMapZoomControls(
                  onZoomIn: () => _zoomBy(1.65),
                  onZoomOut: () => _zoomBy(1 / 1.65),
                  onRecenter: () => _selectPreset(worldRegionPresets.first),
                ),
              ),
              Positioned(
                left: 12,
                right: 12,
                bottom: 12,
                child: BotanicalMapDetailCard(
                  detail: detail,
                  onClose: () => setState(() => _selectedHub = null),
                  onReserve: (offer) {
                    if (selected != null) {
                      widget.onReserveMedicine(selected, offer);
                    }
                  },
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}

class _BotanicalWorldPainter extends CustomPainter {
  final ClinicalPalette palette;
  final List<WorldPharmacyHub> hubs;
  final WorldPharmacyHub? selectedHub;
  final double userLat;
  final double userLng;
  final bool hasActiveQuery;
  final double pulsePhase;
  final double zoomScale;
  final Rect mapRect;

  _BotanicalWorldPainter({
    required this.palette,
    required this.hubs,
    required this.selectedHub,
    required this.userLat,
    required this.userLng,
    required this.hasActiveQuery,
    required this.pulsePhase,
    required this.zoomScale,
    required this.mapRect,
  });

  Offset _project(double lng, double lat) {
    final pt = WorldMapProjection.project(lng, lat, mapRect.size);
    return Offset(mapRect.left + pt.dx, mapRect.top + pt.dy);
  }

  @override
  void paint(Canvas canvas, Size size) {
    canvas.drawRect(
      Offset.zero & size,
      Paint()..color = palette.background,
    );

    if (mapRect.isEmpty) return;

    final gridPaint = Paint()
      ..color = palette.cardBorder.withAlpha(palette.isDark ? 120 : 180)
      ..strokeWidth = (0.8 / zoomScale).clamp(0.15, 0.9)
      ..style = PaintingStyle.stroke;

    for (double lng = -150; lng <= 150; lng += 30) {
      final p1 = _project(lng, WorldMapProjection.maxLat);
      final p2 = _project(lng, WorldMapProjection.minLat);
      canvas.drawLine(p1, p2, gridPaint);
    }
    for (double lat = -45; lat <= 75; lat += 30) {
      final p1 = _project(WorldMapProjection.minLng, lat);
      final p2 = _project(WorldMapProjection.maxLng, lat);
      canvas.drawLine(p1, p2, gridPaint);
    }

    final shadowPaint = Paint()
      ..color = palette.primary.withAlpha(palette.isDark ? 25 : 20)
      ..style = PaintingStyle.fill;
    final landFill = Paint()
      ..color = palette.isDark
          ? const Color(0xFF15292C)
          : const Color(0xFFE3F2EF)
      ..style = PaintingStyle.fill;
    final landBorder = Paint()
      ..color = palette.primary.withAlpha(palette.isDark ? 140 : 155)
      ..strokeWidth = (1.05 / zoomScale).clamp(0.2, 1.1)
      ..strokeJoin = StrokeJoin.round
      ..style = PaintingStyle.stroke;

    final shadowShift = Offset(1.5 / zoomScale, 2.0 / zoomScale);
    for (final landmass in worldLandmasses) {
      if (landmass.polygon.length < 3) continue;
      final path = Path();
      final first = _project(
        landmass.polygon.first.lng,
        landmass.polygon.first.lat,
      );
      path.moveTo(first.dx, first.dy);
      for (int i = 1; i < landmass.polygon.length; i++) {
        final pt = _project(
          landmass.polygon[i].lng,
          landmass.polygon[i].lat,
        );
        path.lineTo(pt.dx, pt.dy);
      }
      path.close();

      canvas.drawPath(path.shift(shadowShift), shadowPaint);
      canvas.drawPath(path, landFill);
      canvas.drawPath(path, landBorder);
    }

    final userPos = _project(userLng, userLat);

    if (hasActiveQuery) {
      final matchingHubs = hubs.where((h) => h.hasMatch).toList();
      for (int i = 0; i < matchingHubs.length; i++) {
        final hub = matchingHubs[i];
        final dest = _project(hub.lng, hub.lat);
        if ((dest - userPos).distance < 2.0) continue;

        final mid = Offset(
          (userPos.dx + dest.dx) / 2,
          (userPos.dy + dest.dy) / 2,
        );
        final span = (dest - userPos).distance;
        final lift = (span * 0.24).clamp(10.0 / zoomScale, 72.0);
        final ctrl = Offset(mid.dx, mid.dy - lift);

        final arcPath = Path()
          ..moveTo(userPos.dx, userPos.dy)
          ..quadraticBezierTo(ctrl.dx, ctrl.dy, dest.dx, dest.dy);

        canvas.drawPath(
          arcPath,
          Paint()
            ..color = palette.primary.withAlpha(110)
            ..strokeWidth = (1.5 / zoomScale).clamp(0.35, 1.6)
            ..style = PaintingStyle.stroke,
        );

        final t = (pulsePhase + (i * 0.13)) % 1.0;
        final u = 1.0 - t;
        final dot = Offset(
          u * u * userPos.dx + 2 * u * t * ctrl.dx + t * t * dest.dx,
          u * u * userPos.dy + 2 * u * t * ctrl.dy + t * t * dest.dy,
        );
        canvas.drawCircle(
          dot,
          (5.2 / zoomScale).clamp(1.2, 5.5),
          Paint()..color = palette.secondary.withAlpha(85),
        );
        canvas.drawCircle(
          dot,
          (2.6 / zoomScale).clamp(0.6, 2.8),
          Paint()..color = palette.secondary,
        );
      }
    }

    canvas.drawCircle(
      userPos,
      ((8.0 + pulsePhase * 14.0) / zoomScale).clamp(2.0, 22.0),
      Paint()
        ..color = palette.primary.withAlpha(((1.0 - pulsePhase) * 110).round())
        ..style = PaintingStyle.stroke
        ..strokeWidth = (1.5 / zoomScale).clamp(0.3, 1.5),
    );
    canvas.drawCircle(
      userPos,
      (4.5 / zoomScale).clamp(1.1, 4.8),
      Paint()..color = palette.primary,
    );
    canvas.drawCircle(
      userPos,
      (2.0 / zoomScale).clamp(0.5, 2.2),
      Paint()..color = palette.card,
    );

    for (int i = 0; i < hubs.length; i++) {
      final hub = hubs[i];
      final pt = _project(hub.lng, hub.lat);
      final isSelected = selectedHub?.id == hub.id;
      final isHealthyOrMatch = hasActiveQuery ? hub.hasMatch : !hub.isLowStock;
      final pinColor = isHealthyOrMatch ? palette.primary : palette.coral;
      final dimmed = hasActiveQuery && !hub.hasMatch && !isSelected;

      if (!dimmed) {
        final localPulse = (pulsePhase + (i * 0.09)) % 1.0;
        final sonarRadius =
            ((5.0 + localPulse * (isSelected ? 22.0 : 15.0)) / zoomScale)
                .clamp(1.8, 28.0);
        canvas.drawCircle(
          pt,
          sonarRadius,
          Paint()
            ..color = pinColor.withAlpha(((1.0 - localPulse) * 150).round())
            ..strokeWidth = (1.6 / zoomScale).clamp(0.35, 1.6)
            ..style = PaintingStyle.stroke,
        );
      }

      if (isSelected) {
        canvas.drawCircle(
          pt,
          (10.5 / zoomScale).clamp(2.8, 11.0),
          Paint()..color = pinColor.withAlpha(55),
        );
      }

      final pinRadius =
          ((isSelected ? 6.4 : (dimmed ? 3.5 : 5.0)) / zoomScale)
              .clamp(1.0, 6.8);
      canvas.drawCircle(
        pt,
        pinRadius,
        Paint()..color = dimmed ? pinColor.withAlpha(115) : pinColor,
      );
      canvas.drawCircle(
        pt,
        pinRadius * 0.42,
        Paint()..color = palette.card.withAlpha(dimmed ? 170 : 255),
      );

      if (isSelected || zoomScale >= 2.2 || (hasActiveQuery && hub.hasMatch)) {
        final fontSize = (10.5 / zoomScale).clamp(2.2, 11.0);
        final tp = TextPainter(
          text: TextSpan(
            text: hub.city,
            style: TextStyle(
              fontFamily: 'AppFont',
              fontSize: fontSize,
              fontWeight: isSelected ? FontWeight.bold : FontWeight.w600,
              color: dimmed ? palette.textSecondary : palette.primary,
            ),
          ),
          textDirection: TextDirection.ltr,
        )..layout();

        final labelPos = Offset(
          pt.dx - tp.width / 2,
          pt.dy - pinRadius - tp.height - (3.0 / zoomScale),
        );
        final bgRect = RRect.fromRectAndRadius(
          Rect.fromLTWH(
            labelPos.dx - (4.0 / zoomScale),
            labelPos.dy - (1.5 / zoomScale),
            tp.width + (8.0 / zoomScale),
            tp.height + (3.0 / zoomScale),
          ),
          Radius.circular(5.0 / zoomScale),
        );
        canvas.drawRRect(
          bgRect,
          Paint()..color = palette.card.withAlpha(isSelected ? 245 : 220),
        );
        tp.paint(canvas, labelPos);
      }
    }
  }

  @override
  bool shouldRepaint(covariant _BotanicalWorldPainter oldDelegate) {
    return oldDelegate.palette.isDark != palette.isDark ||
        oldDelegate.hubs != hubs ||
        oldDelegate.selectedHub?.id != selectedHub?.id ||
        oldDelegate.hasActiveQuery != hasActiveQuery ||
        oldDelegate.pulsePhase != pulsePhase ||
        oldDelegate.zoomScale != zoomScale ||
        oldDelegate.mapRect != mapRect ||
        oldDelegate.userLat != userLat ||
        oldDelegate.userLng != userLng;
  }
}
