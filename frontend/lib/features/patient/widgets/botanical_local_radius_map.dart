import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../../core/theme/app_theme.dart';
import 'botanical_map_detail_card.dart';

class LocalRadarPharmacy {
  final int id;
  final String name;
  final String address;
  final double lat;
  final double lng;
  final double distanceKm;
  final bool hasStock;
  final bool isLowStock;
  final List<MapMedicineOffer> medicines;

  const LocalRadarPharmacy({
    required this.id,
    required this.name,
    required this.address,
    required this.lat,
    required this.lng,
    required this.distanceKm,
    required this.hasStock,
    required this.isLowStock,
    required this.medicines,
  });
}

class BotanicalLocalRadiusMap extends StatefulWidget {
  final List<LocalRadarPharmacy> pharmacies;
  final double userLat;
  final double userLng;
  final double radiusKm;
  final String? activeQuery;
  final ValueChanged<double> onRadiusChanged;
  final ValueChanged<double>? onRadiusChangeEnd;
  final void Function(LocalRadarPharmacy pharmacy, MapMedicineOffer offer)
      onReserveOffer;

  const BotanicalLocalRadiusMap({
    super.key,
    required this.pharmacies,
    required this.userLat,
    required this.userLng,
    required this.radiusKm,
    required this.onRadiusChanged,
    required this.onReserveOffer,
    this.activeQuery,
    this.onRadiusChangeEnd,
  });

  @override
  State<BotanicalLocalRadiusMap> createState() =>
      _BotanicalLocalRadiusMapState();
}

class _BotanicalLocalRadiusMapState extends State<BotanicalLocalRadiusMap>
    with TickerProviderStateMixin {
  final TransformationController _transformCtrl = TransformationController();
  AnimationController? _pulseCtrl;
  AnimationController? _cameraCtrl;
  Animation<Matrix4>? _cameraAnim;

  int? _selectedPharmacyId;
  Size _viewportSize = Size.zero;

  static const _quickRadii = [2.0, 5.0, 10.0, 25.0];

  @override
  void initState() {
    super.initState();
    _transformCtrl.addListener(_onTransformChanged);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      _pulseCtrl?.dispose();
      _pulseCtrl = null;
    } else {
      _pulseCtrl ??= AnimationController(
        vsync: this,
        duration: const Duration(milliseconds: 2400),
      )..repeat();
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

  Offset _pharmacyCanvasOffset(
    LocalRadarPharmacy p,
    Size canvasSize,
    double animRadiusKm,
  ) {
    final center = Offset(canvasSize.width / 2, canvasSize.height * 0.45);
    final baseHalf = math.min(canvasSize.width, canvasSize.height) * 0.41;
    final geofencePx = _geofenceRadiusPx(baseHalf, animRadiusKm);
    final kmToPx = geofencePx / math.max(animRadiusKm, 0.5);

    final dLat = p.lat - widget.userLat;
    final avgLatRad = ((p.lat + widget.userLat) / 2) * (math.pi / 180.0);
    final dLng = (p.lng - widget.userLng) * math.cos(avgLatRad);

    final bearing = math.atan2(dLng, dLat);
    final rawDistPx = p.distanceKm * kmToPx;
    final maxVisualPx = baseHalf * 1.38;
    final clampedDistPx = rawDistPx.clamp(0.0, maxVisualPx);

    return Offset(
      center.dx + math.sin(bearing) * clampedDistPx,
      center.dy - math.cos(bearing) * clampedDistPx,
    );
  }

  double _geofenceRadiusPx(double baseHalf, double animRadiusKm) {
    return baseHalf * (0.58 + 0.16 * (animRadiusKm / 50.0).clamp(0.0, 1.0));
  }

  void _animateToMatrix(Matrix4 target) {
    if (MediaQuery.disableAnimationsOf(context)) {
      _transformCtrl.value = target;
      return;
    }
    _cameraCtrl?.dispose();
    final ctrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 360),
    );
    _cameraCtrl = ctrl;
    _cameraAnim = Matrix4Tween(begin: _transformCtrl.value, end: target).animate(
      CurvedAnimation(parent: ctrl, curve: Curves.easeOutCubic),
    );
    ctrl.addListener(() {
      if (mounted && _cameraAnim != null) {
        _transformCtrl.value = _cameraAnim!.value;
      }
    });
    ctrl.forward();
  }

  void _zoomBy(double factor) {
    if (_viewportSize == Size.zero) return;
    final nextScale = (_currentScale * factor).clamp(1.0, 6.0);
    if ((nextScale - 1.0).abs() < 0.02) {
      _animateToMatrix(Matrix4.identity());
      return;
    }

    final center = Offset(_viewportSize.width / 2, _viewportSize.height * 0.45);
    final sceneCenter = _transformCtrl.toScene(center);
    final minTx = _viewportSize.width - _viewportSize.width * nextScale;
    final minTy = _viewportSize.height - _viewportSize.height * nextScale;

    final tx = (center.dx - nextScale * sceneCenter.dx).clamp(minTx, 0.0);
    final ty = (center.dy - nextScale * sceneCenter.dy).clamp(minTy, 0.0);

    _animateToMatrix(
      Matrix4.identity()
        ..setEntry(0, 0, nextScale)
        ..setEntry(1, 1, nextScale)
        ..setEntry(0, 3, tx)
        ..setEntry(1, 3, ty),
    );
  }

  void _recenter() {
    _animateToMatrix(Matrix4.identity());
  }

  void _handleTap(TapUpDetails details) {
    if (_viewportSize == Size.zero) return;
    final scenePt = _transformCtrl.toScene(details.localPosition);
    final threshold = 28.0 / _currentScale.clamp(1.0, 6.0);

    LocalRadarPharmacy? closest;
    double best = double.infinity;
    for (final p in widget.pharmacies) {
      final pt = _pharmacyCanvasOffset(p, _viewportSize, widget.radiusKm);
      final d = (pt - scenePt).distance;
      if (d <= threshold && d < best) {
        best = d;
        closest = p;
      }
    }

    if (closest != null) {
      setState(() => _selectedPharmacyId = closest!.id);
    } else if (_selectedPharmacyId != null) {
      setState(() => _selectedPharmacyId = null);
    }
  }

  LocalRadarPharmacy? get _selectedPharmacy {
    if (_selectedPharmacyId == null) return null;
    for (final p in widget.pharmacies) {
      if (p.id == _selectedPharmacyId) return p;
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final disableAnim = MediaQuery.disableAnimationsOf(context);
    final palette = ClinicalPalette.of(context);
    final selected = _selectedPharmacy;
    final detail = selected == null
        ? null
        : MapPharmacyDetail(
            id: selected.id,
            name: selected.name,
            locationLabel: selected.address,
            distanceKm: selected.distanceKm,
            hasHealthyStock: selected.hasStock && !selected.isLowStock,
            statusLabel: selected.distanceKm <= widget.radiusKm
                ? (selected.isLowStock
                    ? 'Low Stock'
                    : (selected.hasStock ? 'In Radius' : 'Out of Stock'))
                : 'Outside ${widget.radiusKm.toStringAsFixed(0)} km',
            medicines: selected.medicines,
          );

    return Container(
      color: palette.background,
      child: Column(
        children: [
          Expanded(
            child: LayoutBuilder(
              builder: (context, constraints) {
                final size = Size(constraints.maxWidth, constraints.maxHeight);
                _viewportSize = size;

                return Stack(
                  children: [
                    TweenAnimationBuilder<double>(
                      tween: Tween<double>(end: widget.radiusKm),
                      duration: disableAnim
                          ? Duration.zero
                          : const Duration(milliseconds: 380),
                      curve: Curves.easeOutCubic,
                      builder: (context, animRadiusKm, _) {
                        return GestureDetector(
                          onTapUp: _handleTap,
                          child: InteractiveViewer(
                            transformationController: _transformCtrl,
                            minScale: 1.0,
                            maxScale: 6.0,
                            boundaryMargin: EdgeInsets.zero,
                            child: SizedBox(
                              width: size.width,
                              height: size.height,
                              child: AnimatedBuilder(
                                animation:
                                    _pulseCtrl ?? kAlwaysDismissedAnimation,
                                builder: (context, _) {
                                  return CustomPaint(
                                    size: size,
                                    painter: _LocalRadarPainter(
                                      palette: palette,
                                      pharmacies: widget.pharmacies,
                                      selectedId: _selectedPharmacyId,
                                      activeRadiusKm: widget.radiusKm,
                                      animRadiusKm: animRadiusKm,
                                      pulsePhase: _pulseCtrl?.value ?? 0.35,
                                      zoomScale: _currentScale,
                                      offsetForPharmacy: (p) =>
                                          _pharmacyCanvasOffset(
                                              p, size, animRadiusKm),
                                      geofenceRadiusPx: _geofenceRadiusPx(
                                        math.min(size.width, size.height) *
                                            0.41,
                                        animRadiusKm,
                                      ),
                                    ),
                                  );
                                },
                              ),
                            ),
                          ),
                        );
                      },
                    ),
                    Positioned(
                      right: 14,
                      bottom: selected != null ? 248 : 14,
                      child: BotanicalMapZoomControls(
                        onZoomIn: () => _zoomBy(1.5),
                        onZoomOut: () => _zoomBy(1 / 1.5),
                        onRecenter: _recenter,
                      ),
                    ),
                    Positioned(
                      left: 12,
                      right: 12,
                      bottom: 12,
                      child: BotanicalMapDetailCard(
                        detail: detail,
                        onClose: () =>
                            setState(() => _selectedPharmacyId = null),
                        onReserve: (offer) {
                          if (selected != null) {
                            widget.onReserveOffer(selected, offer);
                          }
                        },
                      ),
                    ),
                  ],
                );
              },
            ),
          ),

          // Sleek Bottom-Docked Radius Control Bar
          Container(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
            decoration: BoxDecoration(
              color: palette.card,
              border: Border(
                top: BorderSide(color: palette.cardBorder),
              ),
              boxShadow: palette.cardShadow,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 10, vertical: 4),
                      decoration: BoxDecoration(
                        color: palette.mintSurface,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Text(
                        'Radius: ${widget.radiusKm.toStringAsFixed(0)} km',
                        style: TextStyle(
                          color: palette.primary,
                          fontWeight: FontWeight.bold,
                          fontSize: 12,
                        ),
                      ),
                    ),
                    Expanded(
                      child: Slider(
                        value: widget.radiusKm.clamp(1.0, 50.0),
                        min: 1,
                        max: 50,
                        divisions: 49,
                        activeColor: palette.primary,
                        onChanged: widget.onRadiusChanged,
                        onChangeEnd: widget.onRadiusChangeEnd,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 4),
                Row(
                  children: _quickRadii.map((r) {
                    final active = (widget.radiusKm - r).abs() < 0.5;
                    return Expanded(
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 3),
                        child: ChoiceChip(
                          label: Center(
                            child: Text('${r.toStringAsFixed(0)} km'),
                          ),
                          selected: active,
                          selectedColor: palette.primary,
                          backgroundColor: palette.inputFill,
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
                            color: active
                                ? palette.primary
                                : palette.cardBorder,
                          ),
                          showCheckmark: false,
                          onSelected: (_) {
                            widget.onRadiusChanged(r);
                            widget.onRadiusChangeEnd?.call(r);
                          },
                        ),
                      ),
                    );
                  }).toList(),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _LocalRadarPainter extends CustomPainter {
  final ClinicalPalette palette;
  final List<LocalRadarPharmacy> pharmacies;
  final int? selectedId;
  final double activeRadiusKm;
  final double animRadiusKm;
  final double pulsePhase;
  final double zoomScale;
  final Offset Function(LocalRadarPharmacy p) offsetForPharmacy;
  final double geofenceRadiusPx;

  _LocalRadarPainter({
    required this.palette,
    required this.pharmacies,
    required this.selectedId,
    required this.activeRadiusKm,
    required this.animRadiusKm,
    required this.pulsePhase,
    required this.zoomScale,
    required this.offsetForPharmacy,
    required this.geofenceRadiusPx,
  });

  @override
  void paint(Canvas canvas, Size size) {
    canvas.drawRect(
      Offset.zero & size,
      Paint()..color = palette.background,
    );

    final center = Offset(size.width / 2, size.height * 0.45);

    final gridPaint = Paint()
      ..color = palette.cardBorder.withAlpha(palette.isDark ? 140 : 185)
      ..strokeWidth = (0.8 / zoomScale).clamp(0.18, 0.9);
    const step = 44.0;
    for (double x = center.dx % step; x < size.width; x += step) {
      canvas.drawLine(Offset(x, 0), Offset(x, size.height), gridPaint);
    }
    for (double y = center.dy % step; y < size.height; y += step) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y), gridPaint);
    }

    canvas.drawCircle(
      center,
      geofenceRadiusPx,
      Paint()..color = palette.mintSurface.withAlpha(palette.isDark ? 120 : 140),
    );

    final ringPaint = Paint()
      ..color = palette.primary.withAlpha(46)
      ..style = PaintingStyle.stroke
      ..strokeWidth = (0.9 / zoomScale).clamp(0.2, 1.0);
    for (final factor in [0.33, 0.66, 1.32]) {
      canvas.drawCircle(center, geofenceRadiusPx * factor, ringPaint);
    }

    canvas.drawCircle(
      center,
      geofenceRadiusPx,
      Paint()
        ..color = palette.primary
        ..style = PaintingStyle.stroke
        ..strokeWidth = (2.2 / zoomScale).clamp(0.5, 2.4),
    );

    final boundaryLabel = TextPainter(
      text: TextSpan(
        text: '${animRadiusKm.toStringAsFixed(0)} km',
        style: TextStyle(
          fontFamily: 'AppFont',
          fontSize: (10.5 / zoomScale).clamp(2.5, 11.0),
          fontWeight: FontWeight.bold,
          color: palette.primary,
        ),
      ),
      textDirection: TextDirection.ltr,
    )..layout();
    final tagCenter = Offset(center.dx, center.dy - geofenceRadiusPx);
    final tagRRect = RRect.fromRectAndRadius(
      Rect.fromCenter(
        center: tagCenter,
        width: boundaryLabel.width + (12 / zoomScale),
        height: boundaryLabel.height + (5 / zoomScale),
      ),
      Radius.circular(10 / zoomScale),
    );
    canvas.drawRRect(tagRRect, Paint()..color = palette.card.withAlpha(242));
    canvas.drawRRect(
      tagRRect,
      Paint()
        ..color = palette.primary.withAlpha(90)
        ..style = PaintingStyle.stroke
        ..strokeWidth = (0.9 / zoomScale).clamp(0.2, 1.0),
    );
    boundaryLabel.paint(
      canvas,
      Offset(
        tagCenter.dx - boundaryLabel.width / 2,
        tagCenter.dy - boundaryLabel.height / 2,
      ),
    );

    canvas.drawCircle(
      center,
      ((8.0 + pulsePhase * 18.0) / zoomScale).clamp(2.0, 26.0),
      Paint()
        ..color = palette.primary.withAlpha(((1.0 - pulsePhase) * 130).round())
        ..style = PaintingStyle.stroke
        ..strokeWidth = (1.6 / zoomScale).clamp(0.35, 1.7),
    );
    canvas.drawCircle(
      center,
      (6.5 / zoomScale).clamp(1.6, 7.0),
      Paint()..color = palette.primary,
    );
    canvas.drawCircle(
      center,
      (2.7 / zoomScale).clamp(0.7, 3.0),
      Paint()..color = palette.card,
    );

    final youTp = TextPainter(
      text: TextSpan(
        text: 'You',
        style: TextStyle(
          fontFamily: 'AppFont',
          fontSize: (10.0 / zoomScale).clamp(2.2, 10.5),
          fontWeight: FontWeight.bold,
          color: palette.primary,
        ),
      ),
      textDirection: TextDirection.ltr,
    )..layout();
    youTp.paint(
      canvas,
      Offset(center.dx - youTp.width / 2, center.dy + (9.0 / zoomScale)),
    );

    for (int i = 0; i < pharmacies.length; i++) {
      final p = pharmacies[i];
      final pt = offsetForPharmacy(p);
      final inRadius = p.distanceKm <= activeRadiusKm + 0.001;
      final isSelected = p.id == selectedId;
      final baseColor = (p.hasStock && !p.isLowStock)
          ? palette.primary
          : palette.coral;
      final pinColor = inRadius ? baseColor : baseColor.withAlpha(95);

      if (inRadius) {
        final localPulse = (pulsePhase + i * 0.14) % 1.0;
        canvas.drawCircle(
          pt,
          ((6.0 + localPulse * (isSelected ? 22.0 : 14.0)) / zoomScale)
              .clamp(2.0, 28.0),
          Paint()
            ..color = baseColor.withAlpha(((1.0 - localPulse) * 145).round())
            ..style = PaintingStyle.stroke
            ..strokeWidth = (1.5 / zoomScale).clamp(0.35, 1.6),
        );
      }

      if (isSelected) {
        canvas.drawCircle(
          pt,
          (12.5 / zoomScale).clamp(3.0, 13.0),
          Paint()..color = baseColor.withAlpha(55),
        );
      }

      final r = ((isSelected ? 7.4 : (inRadius ? 6.0 : 4.8)) / zoomScale)
          .clamp(1.2, 8.0);
      canvas.drawCircle(pt, r, Paint()..color = pinColor);
      canvas.drawCircle(
        pt,
        r * 0.42,
        Paint()..color = palette.card.withAlpha(inRadius ? 255 : 190),
      );

      final distStr = p.distanceKm < 10
          ? '${p.distanceKm.toStringAsFixed(1)} km'
          : '${p.distanceKm.toStringAsFixed(0)} km';
      final tp = TextPainter(
        text: TextSpan(
          text: isSelected ? '${p.name.split(' ').first} • $distStr' : distStr,
          style: TextStyle(
            fontFamily: 'AppFont',
            fontSize: (10.0 / zoomScale).clamp(2.4, 10.5),
            fontWeight: isSelected ? FontWeight.bold : FontWeight.w600,
            color: inRadius ? baseColor : palette.textSecondary,
          ),
        ),
        textDirection: TextDirection.ltr,
      )..layout();

      final labelCenter = Offset(pt.dx, pt.dy - r - (10.5 / zoomScale));
      final pill = RRect.fromRectAndRadius(
        Rect.fromCenter(
          center: labelCenter,
          width: tp.width + (10 / zoomScale),
          height: tp.height + (4 / zoomScale),
        ),
        Radius.circular(8 / zoomScale),
      );
      canvas.drawRRect(
        pill,
        Paint()..color = palette.card.withAlpha(inRadius ? 242 : 185),
      );
      canvas.drawRRect(
        pill,
        Paint()
          ..color = (inRadius ? baseColor : palette.cardBorder).withAlpha(110)
          ..style = PaintingStyle.stroke
          ..strokeWidth = (0.7 / zoomScale).clamp(0.18, 0.8),
      );
      tp.paint(
        canvas,
        Offset(
          labelCenter.dx - tp.width / 2,
          labelCenter.dy - tp.height / 2,
        ),
      );
    }
  }

  @override
  bool shouldRepaint(covariant _LocalRadarPainter oldDelegate) {
    return oldDelegate.palette.isDark != palette.isDark ||
        oldDelegate.pharmacies != pharmacies ||
        oldDelegate.selectedId != selectedId ||
        oldDelegate.activeRadiusKm != activeRadiusKm ||
        oldDelegate.animRadiusKm != animRadiusKm ||
        oldDelegate.pulsePhase != pulsePhase ||
        oldDelegate.zoomScale != zoomScale;
  }
}
