import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../theme/app_theme.dart';

bool get _isWidgetTestBinding => WidgetsBinding.instance.runtimeType
    .toString()
    .contains('TestWidgetsFlutterBinding');

class BotanicalColors {
  static const Color deepEmerald = Color(0xFF0A4F46);
  static const Color tealAccent = Color(0xFF138A7B);
  static const Color vibrantTeal = Color(0xFF14B8A6);
  static const Color terracotta = Color(0xFFF26444);
  static const Color botanicalIvory = Color(0xFFF2F6F7);
  static const Color mintSage = Color(0xFFE3F5F2);
  static const Color shimmerBase = Color(0xFFE6EEF0);
  static const Color shimmerHighlight = Color(0xFFF6FAFB);
}

class ClinicalBentoCard extends StatelessWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;
  final EdgeInsetsGeometry margin;
  final Color? color;
  final double borderRadius;

  const ClinicalBentoCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(16),
    this.margin = EdgeInsets.zero,
    this.color,
    this.borderRadius = 20,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    return Container(
      margin: margin,
      padding: padding,
      decoration: BoxDecoration(
        color: color ?? palette.card,
        borderRadius: BorderRadius.circular(borderRadius),
        border: Border.all(color: palette.cardBorder, width: 1),
        boxShadow: palette.cardShadow,
      ),
      child: child,
    );
  }
}

class BotanicalShimmer extends StatefulWidget {
  final Widget child;
  const BotanicalShimmer({super.key, required this.child});

  @override
  State<BotanicalShimmer> createState() => _BotanicalShimmerState();
}

class _BotanicalShimmerState extends State<BotanicalShimmer>
    with SingleTickerProviderStateMixin {
  AnimationController? _ctrl;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final disableAnimations =
        MediaQuery.disableAnimationsOf(context) || _isWidgetTestBinding;
    if (disableAnimations) {
      _ctrl?.dispose();
      _ctrl = null;
    } else {
      _ctrl ??= AnimationController(
        vsync: this,
        duration: const Duration(milliseconds: 1300),
      )..repeat();
    }
  }

  @override
  void dispose() {
    _ctrl?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final ctrl = _ctrl;
    final palette = ClinicalPalette.of(context);
    if (ctrl == null) {
      return widget.child;
    }

    return AnimatedBuilder(
      animation: ctrl,
      builder: (context, child) {
        final slide = -1.0 + (ctrl.value * 3.0);
        return ShaderMask(
          blendMode: BlendMode.srcATop,
          shaderCallback: (bounds) {
            return LinearGradient(
              begin: Alignment(slide - 1.0, 0),
              end: Alignment(slide + 1.0, 0),
              colors: [
                palette.shimmerBase,
                palette.shimmerHighlight,
                palette.shimmerBase,
              ],
              stops: const [0.1, 0.5, 0.9],
            ).createShader(bounds);
          },
          child: child,
        );
      },
      child: widget.child,
    );
  }
}

class PharmacySkeletonCard extends StatelessWidget {
  const PharmacySkeletonCard({super.key});

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: palette.card,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: palette.cardBorder),
        boxShadow: palette.cardShadow,
      ),
      child: BotanicalShimmer(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Container(
                    height: 18,
                    decoration: BoxDecoration(
                      color: palette.shimmerBase,
                      borderRadius: BorderRadius.circular(8),
                    ),
                  ),
                ),
                const SizedBox(width: 16),
                Container(
                  width: 82,
                  height: 24,
                  decoration: BoxDecoration(
                    color: palette.shimmerBase,
                    borderRadius: BorderRadius.circular(14),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Container(
              width: 190,
              height: 13,
              decoration: BoxDecoration(
                color: palette.shimmerBase,
                borderRadius: BorderRadius.circular(6),
              ),
            ),
            const SizedBox(height: 8),
            Container(
              width: 240,
              height: 12,
              decoration: BoxDecoration(
                color: palette.shimmerBase,
                borderRadius: BorderRadius.circular(6),
              ),
            ),
            const SizedBox(height: 14),
            Row(
              children: [
                Expanded(
                  child: Container(
                    height: 14,
                    decoration: BoxDecoration(
                      color: palette.shimmerBase,
                      borderRadius: BorderRadius.circular(6),
                    ),
                  ),
                ),
                const SizedBox(width: 20),
                Container(
                  width: 96,
                  height: 36,
                  decoration: BoxDecoration(
                    color: palette.shimmerBase,
                    borderRadius: BorderRadius.circular(18),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class SkeletonListView extends StatelessWidget {
  final int itemCount;
  const SkeletonListView({super.key, this.itemCount = 4});

  @override
  Widget build(BuildContext context) {
    return ListView.builder(
      padding: const EdgeInsets.all(16),
      itemCount: itemCount,
      itemBuilder: (_, __) => const PharmacySkeletonCard(),
    );
  }
}

class StaggeredEntrance extends StatefulWidget {
  final int index;
  final Widget child;
  final Duration duration;
  final int staggerMs;

  const StaggeredEntrance({
    super.key,
    required this.index,
    required this.child,
    this.duration = const Duration(milliseconds: 280),
    this.staggerMs = 35,
  });

  @override
  State<StaggeredEntrance> createState() => _StaggeredEntranceState();
}

class _StaggeredEntranceState extends State<StaggeredEntrance> {
  bool _visible = false;
  Timer? _timer;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_visible) return;
    if (MediaQuery.disableAnimationsOf(context) || _isWidgetTestBinding) {
      _visible = true;
      return;
    }
    if (_timer == null) {
      final delayMs = (widget.index.clamp(0, 12)) * widget.staggerMs;
      if (delayMs == 0) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) setState(() => _visible = true);
        });
      } else {
        _timer = Timer(Duration(milliseconds: delayMs), () {
          if (mounted) setState(() => _visible = true);
        });
      }
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (MediaQuery.disableAnimationsOf(context) || _isWidgetTestBinding) {
      return widget.child;
    }

    return AnimatedOpacity(
      opacity: _visible ? 1.0 : 0.0,
      duration: widget.duration,
      curve: Curves.easeOutCubic,
      child: AnimatedSlide(
        offset: _visible ? Offset.zero : const Offset(0, 0.04),
        duration: widget.duration,
        curve: Curves.easeOutCubic,
        child: widget.child,
      ),
    );
  }
}

class TactilePressCard extends StatefulWidget {
  final Widget child;
  final VoidCallback? onTap;
  final EdgeInsetsGeometry margin;
  final EdgeInsetsGeometry padding;
  final Color? color;

  const TactilePressCard({
    super.key,
    required this.child,
    this.onTap,
    this.margin = const EdgeInsets.only(bottom: 12),
    this.padding = const EdgeInsets.all(14),
    this.color,
  });

  @override
  State<TactilePressCard> createState() => _TactilePressCardState();
}

class _TactilePressCardState extends State<TactilePressCard> {
  bool _pressed = false;
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final disableAnim = MediaQuery.disableAnimationsOf(context);
    final palette = ClinicalPalette.of(context);
    final highlighted = _pressed || _hovered;

    return Padding(
      padding: widget.margin,
      child: MouseRegion(
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() => _hovered = false),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: widget.onTap,
          onTapDown: (_) => setState(() => _pressed = true),
          onTapUp: (_) => setState(() => _pressed = false),
          onTapCancel: () => setState(() => _pressed = false),
          child: AnimatedScale(
            scale: (!disableAnim && _pressed) ? 0.985 : 1.0,
            duration: disableAnim
                ? Duration.zero
                : const Duration(milliseconds: 120),
            curve: Curves.easeOutCubic,
            child: AnimatedContainer(
              duration: disableAnim
                  ? Duration.zero
                  : const Duration(milliseconds: 150),
              padding: widget.padding,
              decoration: BoxDecoration(
                color: widget.color ?? palette.card,
                borderRadius: BorderRadius.circular(20),
                border: Border.all(
                  color: highlighted ? palette.primary : palette.cardBorder,
                  width: highlighted ? 1.4 : 1.0,
                ),
                boxShadow: palette.cardShadow,
              ),
              child: widget.child,
            ),
          ),
        ),
      ),
    );
  }
}

class AnimatedAdherenceRing extends StatelessWidget {
  final num percent;
  final double size;

  const AnimatedAdherenceRing({
    super.key,
    required this.percent,
    this.size = 76,
  });

  @override
  Widget build(BuildContext context) {
    final target = (percent.clamp(0, 100) / 100.0).toDouble();
    final disableAnim =
        MediaQuery.disableAnimationsOf(context) || _isWidgetTestBinding;
    final palette = ClinicalPalette.of(context);

    return TweenAnimationBuilder<double>(
      tween: Tween<double>(begin: 0, end: target),
      duration: disableAnim ? Duration.zero : const Duration(milliseconds: 650),
      curve: Curves.easeOutCubic,
      builder: (context, value, _) {
        final displayPct = (value * 100).round();
        return SizedBox(
          width: size,
          height: size,
          child: CustomPaint(
            painter: _AdherenceRingPainter(
              progress: value,
              trackColor: palette.isDark
                  ? const Color(0xFF1E353A)
                  : palette.mintSurface,
              progressColor: palette.primary,
            ),
            child: Center(
              child: Text(
                '$displayPct%',
                style: TextStyle(
                  fontWeight: FontWeight.bold,
                  fontSize: 16,
                  color: palette.primary,
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

class _AdherenceRingPainter extends CustomPainter {
  final double progress;
  final Color trackColor;
  final Color progressColor;
  const _AdherenceRingPainter({
    required this.progress,
    required this.trackColor,
    required this.progressColor,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    const strokeWidth = 8.0;
    final radius = (size.shortestSide - strokeWidth) / 2;

    final trackPaint = Paint()
      ..color = trackColor
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth;

    final progressPaint = Paint()
      ..color = progressColor
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth
      ..strokeCap = StrokeCap.round;

    canvas.drawCircle(center, radius, trackPaint);
    if (progress > 0) {
      final sweep = 2 * math.pi * progress;
      canvas.drawArc(
        Rect.fromCircle(center: center, radius: radius),
        -math.pi / 2,
        sweep,
        false,
        progressPaint,
      );
    }
  }

  @override
  bool shouldRepaint(covariant _AdherenceRingPainter oldDelegate) {
    return oldDelegate.progress != progress ||
        oldDelegate.trackColor != trackColor ||
        oldDelegate.progressColor != progressColor;
  }
}

class LivePulseDot extends StatefulWidget {
  final Color color;
  final double size;

  const LivePulseDot({
    super.key,
    this.color = BotanicalColors.deepEmerald,
    this.size = 8,
  });

  @override
  State<LivePulseDot> createState() => _LivePulseDotState();
}

class _LivePulseDotState extends State<LivePulseDot>
    with SingleTickerProviderStateMixin {
  AnimationController? _ctrl;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context) || _isWidgetTestBinding) {
      _ctrl?.dispose();
      _ctrl = null;
    } else {
      _ctrl ??= AnimationController(
        vsync: this,
        duration: const Duration(milliseconds: 1400),
      )..repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _ctrl?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final ctrl = _ctrl;
    if (ctrl == null) {
      return Container(
        width: widget.size,
        height: widget.size,
        decoration: BoxDecoration(
          color: widget.color,
          shape: BoxShape.circle,
        ),
      );
    }

    return AnimatedBuilder(
      animation: ctrl,
      builder: (context, _) {
        final t = Curves.easeInOut.transform(ctrl.value);
        final scale = 0.85 + (t * 0.4);
        final opacity = 0.5 + (t * 0.5);
        return SizedBox(
          width: widget.size * 2,
          height: widget.size * 2,
          child: Stack(
            alignment: Alignment.center,
            children: [
              Transform.scale(
                scale: scale,
                child: Container(
                  width: widget.size * 1.6,
                  height: widget.size * 1.6,
                  decoration: BoxDecoration(
                    color: widget.color.withAlpha((opacity * 65).round()),
                    shape: BoxShape.circle,
                  ),
                ),
              ),
              Opacity(
                opacity: opacity,
                child: Container(
                  width: widget.size,
                  height: widget.size,
                  decoration: BoxDecoration(
                    color: widget.color,
                    shape: BoxShape.circle,
                  ),
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

class BotanicalTabSwitcher extends StatelessWidget {
  final int index;
  final List<Widget> children;

  const BotanicalTabSwitcher({
    super.key,
    required this.index,
    required this.children,
  });

  @override
  Widget build(BuildContext context) {
    final disableAnim =
        MediaQuery.disableAnimationsOf(context) || _isWidgetTestBinding;
    return AnimatedSwitcher(
      duration: disableAnim ? Duration.zero : const Duration(milliseconds: 240),
      switchInCurve: Curves.easeOutCubic,
      switchOutCurve: Curves.easeInCubic,
      transitionBuilder: (child, animation) {
        if (disableAnim) return child;
        final slide = Tween<Offset>(
          begin: const Offset(0, 0.025),
          end: Offset.zero,
        ).animate(animation);
        return FadeTransition(
          opacity: animation,
          child: SlideTransition(position: slide, child: child),
        );
      },
      child: KeyedSubtree(
        key: ValueKey<int>(index),
        child: children[index],
      ),
    );
  }
}

/// Smooth slowly-drifting soft gradient blobs for hero & Bento headers.
class AuroraHeaderBanner extends StatefulWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;
  final BorderRadius borderRadius;

  const AuroraHeaderBanner({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(20),
    this.borderRadius = const BorderRadius.all(Radius.circular(24)),
  });

  @override
  State<AuroraHeaderBanner> createState() => _AuroraHeaderBannerState();
}

class _AuroraHeaderBannerState extends State<AuroraHeaderBanner>
    with SingleTickerProviderStateMixin {
  AnimationController? _ctrl;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context) || _isWidgetTestBinding) {
      _ctrl?.dispose();
      _ctrl = null;
    } else {
      _ctrl ??= AnimationController(
        vsync: this,
        duration: const Duration(seconds: 9),
      )..repeat();
    }
  }

  @override
  void dispose() {
    _ctrl?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    return ClipRRect(
      borderRadius: widget.borderRadius,
      child: Stack(
        children: [
          Positioned.fill(
            child: AnimatedBuilder(
              animation: _ctrl ?? kAlwaysDismissedAnimation,
              builder: (context, _) {
                return CustomPaint(
                  painter: _AuroraPainter(
                    phase: _ctrl?.value ?? 0.25,
                    isDark: palette.isDark,
                  ),
                );
              },
            ),
          ),
          Container(
            padding: widget.padding,
            decoration: BoxDecoration(
              borderRadius: widget.borderRadius,
              border: Border.all(
                color: palette.isDark
                    ? const Color(0xFF214043)
                    : palette.primary.withAlpha(32),
              ),
            ),
            child: widget.child,
          ),
        ],
      ),
    );
  }
}

class _AuroraPainter extends CustomPainter {
  final double phase;
  final bool isDark;

  const _AuroraPainter({required this.phase, required this.isDark});

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    final bgGrad = LinearGradient(
      begin: Alignment.topLeft,
      end: Alignment.bottomRight,
      colors: isDark
          ? const [Color(0xFF0E2426), Color(0xFF132D30), Color(0xFF102024)]
          : const [Color(0xFFE5F6F3), Color(0xFFF3FAF9), Color(0xFFE9F4F2)],
    );
    canvas.drawRect(rect, Paint()..shader = bgGrad.createShader(rect));

    final angle = phase * math.pi * 2;
    final blob1Center = Offset(
      size.width * (0.25 + 0.12 * math.cos(angle)),
      size.height * (0.30 + 0.14 * math.sin(angle)),
    );
    final blob2Center = Offset(
      size.width * (0.78 + 0.11 * math.sin(angle)),
      size.height * (0.68 + 0.13 * math.cos(angle)),
    );
    final blob3Center = Offset(
      size.width * (0.62 - 0.10 * math.cos(angle)),
      size.height * (0.22 + 0.10 * math.sin(angle * 1.2)),
    );

    void drawBlob(Offset center, double radius, Color color) {
      final rRect = Rect.fromCircle(center: center, radius: radius);
      canvas.drawCircle(
        center,
        radius,
        Paint()
          ..shader = RadialGradient(
            colors: [color, color.withAlpha(0)],
          ).createShader(rRect),
      );
    }

    final rBase = math.max(size.width, size.height) * 0.45;
    drawBlob(
      blob1Center,
      rBase,
      (isDark ? const Color(0xFF2DD4BF) : const Color(0xFF14B8A6))
          .withAlpha(isDark ? 42 : 52),
    );
    drawBlob(
      blob2Center,
      rBase * 0.85,
      (isDark ? const Color(0xFFFF7B5C) : const Color(0xFFF26444))
          .withAlpha(isDark ? 34 : 36),
    );
    drawBlob(
      blob3Center,
      rBase * 0.7,
      (isDark ? const Color(0xFF138A7B) : const Color(0xFF0A4F46))
          .withAlpha(isDark ? 45 : 30),
    );
  }

  @override
  bool shouldRepaint(covariant _AuroraPainter oldDelegate) {
    return oldDelegate.phase != phase || oldDelegate.isDark != isDark;
  }
}

/// Smoothly rolls numeric KPI counters on load or live sync updates.
class AnimatedCountText extends StatelessWidget {
  final num value;
  final int decimals;
  final String prefix;
  final String suffix;
  final TextStyle? style;

  const AnimatedCountText({
    super.key,
    required this.value,
    this.decimals = 0,
    this.prefix = '',
    this.suffix = '',
    this.style,
  });

  @override
  Widget build(BuildContext context) {
    final disableAnim =
        MediaQuery.disableAnimationsOf(context) || _isWidgetTestBinding;
    return TweenAnimationBuilder<double>(
      tween: Tween<double>(end: value.toDouble()),
      duration: disableAnim ? Duration.zero : const Duration(milliseconds: 520),
      curve: Curves.easeOutCubic,
      builder: (context, animated, _) {
        final formatted = decimals > 0
            ? animated.toStringAsFixed(decimals)
            : animated.round().toString();
        return Text('$prefix$formatted$suffix', style: style);
      },
    );
  }
}

/// Glowing horizontal emerald scan bar sweeping across a scan box during active OCR.
class OcrLaserScannerOverlay extends StatefulWidget {
  final bool active;
  final Widget child;
  final BorderRadius borderRadius;

  const OcrLaserScannerOverlay({
    super.key,
    required this.active,
    required this.child,
    this.borderRadius = const BorderRadius.all(Radius.circular(18)),
  });

  @override
  State<OcrLaserScannerOverlay> createState() => _OcrLaserScannerOverlayState();
}

class _OcrLaserScannerOverlayState extends State<OcrLaserScannerOverlay>
    with SingleTickerProviderStateMixin {
  AnimationController? _ctrl;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncController();
  }

  @override
  void didUpdateWidget(covariant OcrLaserScannerOverlay oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.active != widget.active) {
      _syncController();
    }
  }

  void _syncController() {
    final disableAnim =
        MediaQuery.disableAnimationsOf(context) || _isWidgetTestBinding;
    if (!widget.active || disableAnim) {
      _ctrl?.dispose();
      _ctrl = null;
    } else {
      _ctrl ??= AnimationController(
        vsync: this,
        duration: const Duration(milliseconds: 1450),
      )..repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _ctrl?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    return ClipRRect(
      borderRadius: widget.borderRadius,
      child: Stack(
        children: [
          widget.child,
          if (widget.active && _ctrl != null)
            Positioned.fill(
              child: IgnorePointer(
                child: AnimatedBuilder(
                  animation: _ctrl!,
                  builder: (context, _) {
                    final yFrac = Curves.easeInOut.transform(_ctrl!.value);
                    return LayoutBuilder(
                      builder: (context, constraints) {
                        final h = constraints.maxHeight;
                        final lineY = 8 + yFrac * math.max(0.0, h - 16);
                        return Stack(
                          children: [
                            Positioned(
                              top: math.max(0, lineY - 22),
                              left: 0,
                              right: 0,
                              height: 44,
                              child: Container(
                                decoration: BoxDecoration(
                                  gradient: LinearGradient(
                                    begin: Alignment.topCenter,
                                    end: Alignment.bottomCenter,
                                    colors: [
                                      palette.secondary.withAlpha(0),
                                      palette.secondary.withAlpha(65),
                                      palette.secondary.withAlpha(0),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                            Positioned(
                              top: lineY,
                              left: 6,
                              right: 6,
                              height: 2.5,
                              child: Container(
                                decoration: BoxDecoration(
                                  color: palette.secondary,
                                  borderRadius: BorderRadius.circular(2),
                                  boxShadow: [
                                    BoxShadow(
                                      color: palette.secondary.withAlpha(180),
                                      blurRadius: 10,
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ],
                        );
                      },
                    );
                  },
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class SuccessBurstController extends ChangeNotifier {
  int _burstCount = 0;
  int get burstCount => _burstCount;

  void trigger() {
    _burstCount += 1;
    notifyListeners();
  }
}

/// Lightweight CustomPainter particle burst triggered on key confirmations.
class SuccessBurstOverlay extends StatefulWidget {
  final SuccessBurstController controller;
  final Widget child;

  const SuccessBurstOverlay({
    super.key,
    required this.controller,
    required this.child,
  });

  @override
  State<SuccessBurstOverlay> createState() => _SuccessBurstOverlayState();
}

class _SuccessBurstOverlayState extends State<SuccessBurstOverlay>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;
  int _lastSeen = 0;

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 780),
    );
    _lastSeen = widget.controller.burstCount;
    widget.controller.addListener(_onTrigger);
  }

  @override
  void didUpdateWidget(covariant SuccessBurstOverlay oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.controller != widget.controller) {
      oldWidget.controller.removeListener(_onTrigger);
      _lastSeen = widget.controller.burstCount;
      widget.controller.addListener(_onTrigger);
    }
  }

  void _onTrigger() {
    if (!mounted) return;
    if (MediaQuery.disableAnimationsOf(context) || _isWidgetTestBinding) {
      return;
    }
    if (widget.controller.burstCount != _lastSeen) {
      _lastSeen = widget.controller.burstCount;
      _ctrl.forward(from: 0.0);
    }
  }

  @override
  void dispose() {
    widget.controller.removeListener(_onTrigger);
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Stack(
      children: [
        widget.child,
        Positioned.fill(
          child: IgnorePointer(
            child: AnimatedBuilder(
              animation: _ctrl,
              builder: (context, _) {
                if (!_ctrl.isAnimating && _ctrl.value == 0) {
                  return const SizedBox.shrink();
                }
                return CustomPaint(
                  painter: _SuccessBurstPainter(
                    progress: Curves.easeOutCubic.transform(_ctrl.value),
                    fadeOut: 1.0 - _ctrl.value,
                  ),
                );
              },
            ),
          ),
        ),
      ],
    );
  }
}

class _SuccessBurstPainter extends CustomPainter {
  final double progress;
  final double fadeOut;

  const _SuccessBurstPainter({required this.progress, required this.fadeOut});

  @override
  void paint(Canvas canvas, Size size) {
    if (progress <= 0 || fadeOut <= 0) return;
    final center = Offset(size.width / 2, size.height * 0.42);
    final maxDist = math.min(size.width, size.height) * 0.36;
    const colors = [
      Color(0xFF0A4F46),
      Color(0xFF14B8A6),
      Color(0xFF2DD4BF),
      Color(0xFFF26444),
    ];

    const count = 24;
    for (int i = 0; i < count; i++) {
      final angle = (i / count) * math.pi * 2 + (i.isEven ? 0.12 : -0.08);
      final speed = 0.65 + (i % 4) * 0.15;
      final dist = progress * maxDist * speed;
      final pt = Offset(
        center.dx + math.cos(angle) * dist,
        center.dy + math.sin(angle) * dist - (progress * 18),
      );
      final radius = (3.5 + (i % 3) * 1.4) * (0.6 + fadeOut * 0.4);
      final paint = Paint()
        ..color = colors[i % colors.length].withAlpha((fadeOut * 235).round());
      canvas.drawCircle(pt, radius, paint);
    }
  }

  @override
  bool shouldRepaint(covariant _SuccessBurstPainter oldDelegate) {
    return oldDelegate.progress != progress || oldDelegate.fadeOut != fadeOut;
  }
}

/// Pill/rounded gradient CTA button with tactile press scale and periodic light sheen sweep.
class GradientActionButton extends StatefulWidget {
  final VoidCallback? onPressed;
  final Widget label;
  final Widget? icon;
  final bool loading;
  final double borderRadius;
  final EdgeInsetsGeometry padding;

  const GradientActionButton({
    super.key,
    required this.onPressed,
    required this.label,
    this.icon,
    this.loading = false,
    this.borderRadius = 16,
    this.padding = const EdgeInsets.symmetric(horizontal: 20, vertical: 14),
  });

  @override
  State<GradientActionButton> createState() => _GradientActionButtonState();
}

class _GradientActionButtonState extends State<GradientActionButton>
    with SingleTickerProviderStateMixin {
  AnimationController? _sheenCtrl;
  bool _pressed = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context) || _isWidgetTestBinding) {
      _sheenCtrl?.dispose();
      _sheenCtrl = null;
    } else {
      _sheenCtrl ??= AnimationController(
        vsync: this,
        duration: const Duration(milliseconds: 3400),
      )..repeat();
    }
  }

  @override
  void dispose() {
    _sheenCtrl?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final disableAnim =
        MediaQuery.disableAnimationsOf(context) || _isWidgetTestBinding;
    final enabled = widget.onPressed != null && !widget.loading;
    final fgColor = palette.isDark ? const Color(0xFF06201C) : Colors.white;

    return GestureDetector(
      onTapDown: enabled ? (_) => setState(() => _pressed = true) : null,
      onTapUp: enabled ? (_) => setState(() => _pressed = false) : null,
      onTapCancel: () => setState(() => _pressed = false),
      child: AnimatedScale(
        scale: (!disableAnim && _pressed) ? 0.97 : 1.0,
        duration:
            disableAnim ? Duration.zero : const Duration(milliseconds: 110),
        curve: Curves.easeOutCubic,
        child: ClipRRect(
          borderRadius: BorderRadius.circular(widget.borderRadius),
          child: Material(
            color: Colors.transparent,
            child: InkWell(
              onTap: enabled ? widget.onPressed : null,
              child: Ink(
                decoration: BoxDecoration(
                  gradient: enabled
                      ? LinearGradient(
                          begin: Alignment.centerLeft,
                          end: Alignment.centerRight,
                          colors: [
                            palette.primary,
                            palette.primaryGradientEnd,
                          ],
                        )
                      : null,
                  color: enabled ? null : Colors.grey.withAlpha(80),
                  borderRadius: BorderRadius.circular(widget.borderRadius),
                ),
                child: Stack(
                  alignment: Alignment.center,
                  children: [
                    if (enabled && _sheenCtrl != null)
                      Positioned.fill(
                        child: AnimatedBuilder(
                          animation: _sheenCtrl!,
                          builder: (context, _) {
                            final v = _sheenCtrl!.value;
                            if (v > 0.35) return const SizedBox.shrink();
                            final t = v / 0.35;
                            final x = -1.4 + t * 2.8;
                            return Container(
                              decoration: BoxDecoration(
                                gradient: LinearGradient(
                                  begin: Alignment(x - 0.35, -0.4),
                                  end: Alignment(x + 0.35, 0.4),
                                  colors: [
                                    Colors.white.withAlpha(0),
                                    Colors.white.withAlpha(42),
                                    Colors.white.withAlpha(0),
                                  ],
                                ),
                              ),
                            );
                          },
                        ),
                      ),
                    Padding(
                      padding: widget.padding,
                      child: IconTheme(
                        data: IconThemeData(color: fgColor, size: 18),
                        child: DefaultTextStyle(
                          style: TextStyle(
                            fontFamily: 'AppFont',
                            color: fgColor,
                            fontWeight: FontWeight.w700,
                            fontSize: 14,
                          ),
                          child: widget.loading
                              ? SizedBox(
                                  height: 18,
                                  width: 18,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                    color: fgColor,
                                  ),
                                )
                              : Row(
                                  mainAxisSize: MainAxisSize.min,
                                  mainAxisAlignment: MainAxisAlignment.center,
                                  children: [
                                    if (widget.icon != null) ...[
                                      widget.icon!,
                                      const SizedBox(width: 8),
                                    ],
                                    widget.label,
                                  ],
                                ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
