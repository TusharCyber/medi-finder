import 'dart:math' as math;
import 'dart:ui';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../constants/legal_info.dart';
import '../config/app_config.dart';
import '../theme/app_theme.dart';
import 'botanical_motion.dart';
import 'clinical_adaptive_shell.dart';
import 'legal_dialogs.dart';

bool get _isWidgetTest => WidgetsBinding.instance.runtimeType
    .toString()
    .contains('TestWidgetsFlutterBinding');

/// Returns true for installed phone PWAs, Android APK, and narrow viewports (< 900px),
/// leaving desktop/laptop browsers (>= 900px) on Clinical Bento.
bool isAppExperience(BuildContext context) =>
    MediaQuery.sizeOf(context).width < 900;

/// Lightweight cross-tab OCR scan triggers used by SplitActionDock center buttons.
final patientScanTriggerProvider =
    StateProvider<({int seq, bool fromCamera})?>((ref) => null);
final pharmacistScanTriggerProvider =
    StateProvider<({int seq, bool fromCamera})?>((ref) => null);

/// Shows compact app release info (`v1.1.0`), theme switcher, and sign-out in a modal sheet.
Future<void> showPocketInfoSheet(
  BuildContext context, {
  required String roleLabel,
  String? userName,
  VoidCallback? onSignOut,
}) {
  final palette = ClinicalPalette.of(context);
  final rootContext = context;
  return showModalBottomSheet<void>(
    context: context,
    backgroundColor: palette.card,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
    ),
    builder: (ctx) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 12, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(
              child: Container(
                width: 40,
                height: 4,
                decoration: BoxDecoration(
                  color: palette.cardBorder,
                  borderRadius: BorderRadius.circular(4),
                ),
              ),
            ),
            const SizedBox(height: 16),
            Row(
              children: [
                Container(
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      colors: [palette.primary, palette.primaryGradientEnd],
                    ),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Icon(
                    Icons.local_pharmacy_rounded,
                    color:
                        palette.isDark ? const Color(0xFF07211D) : Colors.white,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        'MediFind & Remind',
                        style: TextStyle(
                          fontWeight: FontWeight.w800,
                          fontSize: 16,
                        ),
                      ),
                      Text(
                        userName != null && userName.isNotEmpty
                            ? '$roleLabel • $userName'
                            : roleLabel,
                        style: TextStyle(
                          fontSize: 12,
                          color: palette.textSecondary,
                        ),
                      ),
                    ],
                  ),
                ),
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                  decoration: BoxDecoration(
                    color: palette.mintSurface,
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Text(
                    'v${AppConfig.appVersion}',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w800,
                      color: palette.primary,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 16),
            const ThemeModeToggleButton(showLabel: true),
            const SizedBox(height: 12),
            const MedicalDisclaimerBlock(),
            const SizedBox(height: 8),
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: Icon(Icons.gavel_rounded, color: palette.primary),
              title: const Text(
                'About & Legal',
                style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
              ),
              subtitle: const Text(
                'Copyright, medical disclaimer & dataset licenses',
                style: TextStyle(fontSize: 12),
              ),
              trailing: const Icon(Icons.chevron_right_rounded),
              onTap: () {
                Navigator.pop(ctx);
                if (rootContext.mounted) {
                  showLegalAboutDialog(rootContext);
                }
              },
            ),
            if (onSignOut != null) ...[
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: () {
                  Navigator.pop(ctx);
                  onSignOut();
                },
                style: OutlinedButton.styleFrom(
                  foregroundColor: palette.coral,
                  side: BorderSide(color: palette.coral.withAlpha(110)),
                  padding: const EdgeInsets.symmetric(vertical: 14),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(16),
                  ),
                ),
                icon: const Icon(Icons.logout_rounded, size: 18),
                label: const Text('Sign Out'),
              ),
            ],
            const SizedBox(height: 10),
            Text(
              LegalInfo.copyrightNotice,
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 10.5,
                fontWeight: FontWeight.w600,
                color: palette.textSecondary,
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

/// Full-bleed gradient/aurora collapsing SliverAppBar that morphs into a compact pill header.
class PocketHeroSliver extends StatefulWidget {
  final String title;
  final String subtitle;
  final double expandedHeight;
  final Widget? expandedBody;
  final List<Widget> actions;
  final String? badgeText;
  final Widget? leading;

  const PocketHeroSliver({
    super.key,
    required this.title,
    required this.subtitle,
    this.expandedHeight = 200,
    this.expandedBody,
    this.actions = const [],
    this.badgeText,
    this.leading,
  });

  @override
  State<PocketHeroSliver> createState() => _PocketHeroSliverState();
}

class _PocketHeroSliverState extends State<PocketHeroSliver>
    with SingleTickerProviderStateMixin {
  AnimationController? _ctrl;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context) || _isWidgetTest) {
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
    final badge = widget.badgeText ?? 'v${AppConfig.appVersion}';

    return SliverAppBar(
      pinned: true,
      stretch: true,
      automaticallyImplyLeading: false,
      leading: widget.leading,
      expandedHeight: widget.expandedHeight,
      backgroundColor: palette.primary,
      foregroundColor: Colors.white,
      systemOverlayStyle: SystemUiOverlayStyle.light,
      elevation: 0,
      scrolledUnderElevation: 0,
      title: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
        decoration: BoxDecoration(
          color: Colors.black.withAlpha(42),
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: Colors.white.withAlpha(40)),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Flexible(
              child: Text(
                widget.title,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 15,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
            const SizedBox(width: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
              decoration: BoxDecoration(
                color: Colors.white.withAlpha(36),
                borderRadius: BorderRadius.circular(10),
              ),
              child: Text(
                badge,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 10,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ],
        ),
      ),
      actions: [
        ...widget.actions,
        const SizedBox(width: 6),
      ],
      flexibleSpace: FlexibleSpaceBar(
        collapseMode: CollapseMode.pin,
        background: Stack(
          fit: StackFit.expand,
          children: [
            if (_ctrl != null)
              AnimatedBuilder(
                animation: _ctrl!,
                builder: (context, _) {
                  return CustomPaint(
                    painter: _PocketAuroraPainter(
                      phase: _ctrl!.value,
                      isDark: palette.isDark,
                    ),
                  );
                },
              )
            else
              CustomPaint(
                painter: _PocketAuroraPainter(
                  phase: 0.2,
                  isDark: palette.isDark,
                ),
              ),
            SafeArea(
              bottom: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(20, 56, 20, 32),
                child: widget.expandedBody ??
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisAlignment: MainAxisAlignment.end,
                      children: [
                        Text(
                          widget.title,
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 24,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          widget.subtitle,
                          style: const TextStyle(
                            color: Colors.white70,
                            fontSize: 13,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                      ],
                    ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _PocketAuroraPainter extends CustomPainter {
  final double phase;
  final bool isDark;

  const _PocketAuroraPainter({required this.phase, required this.isDark});

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    final bgGrad = LinearGradient(
      begin: Alignment.topLeft,
      end: Alignment.bottomRight,
      colors: isDark
          ? const [Color(0xFF0A2220), Color(0xFF0F3531), Color(0xFF091719)]
          : const [Color(0xFF08423A), Color(0xFF0F6B5E), Color(0xFF148A7B)],
    );
    canvas.drawRect(rect, Paint()..shader = bgGrad.createShader(rect));

    final angle = phase * math.pi * 2;
    void drawOrb(Offset center, double radius, Color color) {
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

    final baseR = math.max(size.width, size.height) * 0.42;
    drawOrb(
      Offset(
        size.width * (0.18 + 0.10 * math.cos(angle)),
        size.height * (0.25 + 0.12 * math.sin(angle)),
      ),
      baseR,
      const Color(0xFF2DD4BF).withAlpha(65),
    );
    drawOrb(
      Offset(
        size.width * (0.85 - 0.10 * math.sin(angle)),
        size.height * (0.72 + 0.10 * math.cos(angle)),
      ),
      baseR * 0.8,
      const Color(0xFFF26444).withAlpha(48),
    );
  }

  @override
  bool shouldRepaint(covariant _PocketAuroraPainter oldDelegate) =>
      oldDelegate.phase != phase || oldDelegate.isDark != isDark;
}

/// Top-rounded (32px) foreground surface rising cleanly over the PocketHeroSliver edge.
class CurvedSheetContainer extends StatelessWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;
  final bool overlapHero;

  const CurvedSheetContainer({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.fromLTRB(16, 18, 16, 16),
    this.overlapHero = false,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final body = Container(
      width: double.infinity,
      padding: padding,
      decoration: BoxDecoration(
        color: palette.background,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(32)),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withAlpha(palette.isDark ? 70 : 18),
            blurRadius: 20,
            offset: const Offset(0, -6),
          ),
        ],
      ),
      child: child,
    );

    if (!overlapHero) return body;
    return Transform.translate(
      offset: const Offset(0, -22),
      child: body,
    );
  }
}

/// Ticket / prescription slip card with side cutouts and a dashed perforated divider.
class PharmacyTicketCard extends StatelessWidget {
  final Widget header;
  final Widget footer;
  final EdgeInsetsGeometry margin;
  final EdgeInsetsGeometry padding;
  final Color? color;

  const PharmacyTicketCard({
    super.key,
    required this.header,
    required this.footer,
    this.margin = const EdgeInsets.only(bottom: 14),
    this.padding = const EdgeInsets.all(16),
    this.color,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final cardColor = color ?? palette.card;

    return Container(
      margin: margin,
      decoration: BoxDecoration(
        boxShadow: palette.cardShadow,
        borderRadius: BorderRadius.circular(22),
      ),
      child: CustomPaint(
        painter: _TicketOutlinePainter(
          fillColor: cardColor,
          borderColor: palette.cardBorder,
        ),
        child: Padding(
          padding: padding,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              header,
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 14),
                child: SizedBox(
                  height: 2,
                  width: double.infinity,
                  child: CustomPaint(
                    painter: _PerforatedLinePainter(
                      color: palette.cardBorder,
                    ),
                  ),
                ),
              ),
              footer,
            ],
          ),
        ),
      ),
    );
  }
}

class _TicketOutlinePainter extends CustomPainter {
  final Color fillColor;
  final Color borderColor;

  const _TicketOutlinePainter({
    required this.fillColor,
    required this.borderColor,
  });

  @override
  void paint(Canvas canvas, Size size) {
    const r = 22.0;
    const notchR = 10.0;
    final notchY = size.height * 0.54;

    final path = Path()
      ..moveTo(r, 0)
      ..lineTo(size.width - r, 0)
      ..quadraticBezierTo(size.width, 0, size.width, r)
      ..lineTo(size.width, notchY - notchR)
      ..arcToPoint(
        Offset(size.width, notchY + notchR),
        radius: const Radius.circular(notchR),
        clockwise: false,
      )
      ..lineTo(size.width, size.height - r)
      ..quadraticBezierTo(size.width, size.height, size.width - r, size.height)
      ..lineTo(r, size.height)
      ..quadraticBezierTo(0, size.height, 0, size.height - r)
      ..lineTo(0, notchY + notchR)
      ..arcToPoint(
        Offset(0, notchY - notchR),
        radius: const Radius.circular(notchR),
        clockwise: false,
      )
      ..lineTo(0, r)
      ..quadraticBezierTo(0, 0, r, 0)
      ..close();

    canvas.drawPath(path, Paint()..color = fillColor);
    canvas.drawPath(
      path,
      Paint()
        ..color = borderColor
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.1,
    );
  }

  @override
  bool shouldRepaint(covariant _TicketOutlinePainter oldDelegate) =>
      oldDelegate.fillColor != fillColor ||
      oldDelegate.borderColor != borderColor;
}

class _PerforatedLinePainter extends CustomPainter {
  final Color color;
  const _PerforatedLinePainter({required this.color});

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..strokeWidth = 1.4
      ..strokeCap = StrokeCap.round;
    const dashW = 6.0;
    const gap = 5.0;
    double x = 8;
    while (x < size.width - 8) {
      canvas.drawLine(
        Offset(x, size.height / 2),
        Offset(math.min(x + dashW, size.width - 8), size.height / 2),
        paint,
      );
      x += dashW + gap;
    }
  }

  @override
  bool shouldRepaint(covariant _PerforatedLinePainter oldDelegate) =>
      oldDelegate.color != color;
}

/// Animated diagonal apothecary ink-seal stamp for FULFILLED / CONFIRMED / APPROVED states.
class FulfilledStampBadge extends StatelessWidget {
  final String label;
  final Color? color;

  const FulfilledStampBadge({
    super.key,
    this.label = 'FULFILLED',
    this.color,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final stampColor = color ?? palette.primary;
    final disableAnim =
        MediaQuery.disableAnimationsOf(context) || _isWidgetTest;

    return TweenAnimationBuilder<double>(
      tween: Tween<double>(begin: 1.32, end: 1.0),
      duration: disableAnim ? Duration.zero : const Duration(milliseconds: 360),
      curve: Curves.easeOutBack,
      builder: (context, scale, child) {
        return Transform.rotate(
          angle: -0.14,
          child: Transform.scale(scale: scale, child: child),
        );
      },
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
        decoration: BoxDecoration(
          color: stampColor.withAlpha(24),
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: stampColor, width: 1.6),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.verified_rounded, size: 13, color: stampColor),
            const SizedBox(width: 4),
            Text(
              label,
              style: TextStyle(
                fontSize: 10,
                fontWeight: FontWeight.w900,
                letterSpacing: 1.0,
                color: stampColor,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Breathing circular hero orb showing live adherence arc, count-up %, and next-dose label.
class PulseOrbHero extends StatefulWidget {
  final num percent;
  final String nextDoseLabel;
  final int pendingDoses;
  final double size;

  const PulseOrbHero({
    super.key,
    required this.percent,
    required this.nextDoseLabel,
    required this.pendingDoses,
    this.size = 112,
  });

  @override
  State<PulseOrbHero> createState() => _PulseOrbHeroState();
}

class _PulseOrbHeroState extends State<PulseOrbHero>
    with SingleTickerProviderStateMixin {
  AnimationController? _pulseCtrl;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context) || _isWidgetTest) {
      _pulseCtrl?.dispose();
      _pulseCtrl = null;
    } else {
      _pulseCtrl ??= AnimationController(
        vsync: this,
        duration: const Duration(milliseconds: 2400),
      )..repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _pulseCtrl?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final targetFraction = (widget.percent.toDouble() / 100.0).clamp(0.0, 1.0);
    final disableAnim =
        MediaQuery.disableAnimationsOf(context) || _isWidgetTest;

    return Row(
      children: [
        AnimatedBuilder(
          animation: _pulseCtrl ?? const AlwaysStoppedAnimation(0.5),
          builder: (context, child) {
            final pulse = _pulseCtrl?.value ?? 0.5;
            return Container(
              width: widget.size + 14,
              height: widget.size + 14,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: Colors.white.withAlpha((18 + pulse * 24).round()),
                border: Border.all(
                  color: Colors.white.withAlpha((45 + pulse * 55).round()),
                  width: 1.5,
                ),
              ),
              child: child,
            );
          },
          child: SizedBox(
            width: widget.size,
            height: widget.size,
            child: TweenAnimationBuilder<double>(
              tween: Tween<double>(end: targetFraction),
              duration:
                  disableAnim ? Duration.zero : const Duration(milliseconds: 850),
              curve: Curves.easeOutCubic,
              builder: (context, val, _) {
                return CustomPaint(
                  painter: _OrbArcPainter(progress: val),
                  child: Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        AnimatedCountText(
                          value: widget.percent,
                          suffix: '%',
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 24,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        const Text(
                          'Adherence',
                          style: TextStyle(
                            color: Colors.white70,
                            fontSize: 10,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
          ),
        ),
        const SizedBox(width: 16),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: Colors.white.withAlpha(32),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const LivePulseDot(color: Color(0xFF2DD4BF), size: 6),
                    const SizedBox(width: 6),
                    Text(
                      widget.pendingDoses > 0
                          ? '${widget.pendingDoses} dose(s) remaining'
                          : 'All doses complete',
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 8),
              Text(
                widget.nextDoseLabel,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: 15,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _OrbArcPainter extends CustomPainter {
  final double progress;
  const _OrbArcPainter({required this.progress});

  @override
  void paint(Canvas canvas, Size size) {
    final stroke = size.width * 0.085;
    final center = Offset(size.width / 2, size.height / 2);
    final radius = (math.min(size.width, size.height) - stroke) / 2;

    canvas.drawCircle(
      center,
      radius,
      Paint()
        ..color = Colors.white.withAlpha(38)
        ..style = PaintingStyle.stroke
        ..strokeWidth = stroke,
    );

    canvas.drawArc(
      Rect.fromCircle(center: center, radius: radius),
      -math.pi / 2,
      2 * math.pi * progress.clamp(0.0, 1.0),
      false,
      Paint()
        ..color = const Color(0xFF2DD4BF)
        ..style = PaintingStyle.stroke
        ..strokeWidth = stroke
        ..strokeCap = StrokeCap.round,
    );
  }

  @override
  bool shouldRepaint(covariant _OrbArcPainter oldDelegate) =>
      oldDelegate.progress != progress;
}

/// Signature Pocket Apothecary split bottom dock centered around an elevated glowing Scan FAB.
class SplitActionDock extends StatelessWidget {
  final int selectedIndex;
  final List<ClinicalNavDestination> destinations;
  final ValueChanged<int> onDestinationSelected;
  final IconData centerIcon;
  final String centerLabel;
  final VoidCallback onCenterAction;

  const SplitActionDock({
    super.key,
    required this.selectedIndex,
    required this.destinations,
    required this.onDestinationSelected,
    required this.centerIcon,
    required this.centerLabel,
    required this.onCenterAction,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final disableAnim = MediaQuery.disableAnimationsOf(context);
    final splitAt = (destinations.length / 2).ceil();
    final leftItems = destinations.take(splitAt).toList();
    final rightItems = destinations.skip(splitAt).toList();

    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 0, 12, 10),
        child: SizedBox(
          height: 82,
          child: Stack(
            alignment: Alignment.bottomCenter,
            clipBehavior: Clip.none,
            children: [
              ClipRRect(
                borderRadius: BorderRadius.circular(28),
                child: BackdropFilter(
                  filter: ImageFilter.blur(sigmaX: 14, sigmaY: 14),
                  child: Container(
                    height: 64,
                    padding: const EdgeInsets.symmetric(horizontal: 6),
                    decoration: BoxDecoration(
                      color: palette.card.withAlpha(242),
                      borderRadius: BorderRadius.circular(28),
                      border: Border.all(color: palette.cardBorder),
                      boxShadow: [
                        BoxShadow(
                          color: (palette.isDark
                                  ? Colors.black
                                  : palette.primary)
                              .withAlpha(palette.isDark ? 95 : 24),
                          blurRadius: 20,
                          offset: const Offset(0, 8),
                        ),
                      ],
                    ),
                    child: Row(
                      children: [
                        ...leftItems.asMap().entries.map(
                              (e) => _DockTabItem(
                                dest: e.value,
                                active: e.key == selectedIndex,
                                palette: palette,
                                disableAnim: disableAnim,
                                onTap: () {
                                  HapticFeedback.selectionClick();
                                  onDestinationSelected(e.key);
                                },
                              ),
                            ),
                        const SizedBox(width: 72),
                        ...rightItems.asMap().entries.map(
                              (e) => _DockTabItem(
                                dest: e.value,
                                active: (splitAt + e.key) == selectedIndex,
                                palette: palette,
                                disableAnim: disableAnim,
                                onTap: () {
                                  HapticFeedback.selectionClick();
                                  onDestinationSelected(splitAt + e.key);
                                },
                              ),
                            ),
                      ],
                    ),
                  ),
                ),
              ),
              Positioned(
                top: 0,
                child: Tooltip(
                  message: centerLabel,
                  child: GestureDetector(
                    onTap: () {
                      HapticFeedback.mediumImpact();
                      onCenterAction();
                    },
                    child: Container(
                      width: 60,
                      height: 60,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        gradient: LinearGradient(
                          begin: Alignment.topLeft,
                          end: Alignment.bottomRight,
                          colors: [
                            palette.primary,
                            palette.primaryGradientEnd,
                          ],
                        ),
                        border: Border.all(
                          color: palette.background,
                          width: 3.5,
                        ),
                        boxShadow: [
                          BoxShadow(
                            color: palette.primary.withAlpha(110),
                            blurRadius: 18,
                            offset: const Offset(0, 6),
                          ),
                        ],
                      ),
                      child: Icon(
                        centerIcon,
                        color: palette.isDark
                            ? const Color(0xFF07211D)
                            : Colors.white,
                        size: 26,
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _DockTabItem extends StatelessWidget {
  final ClinicalNavDestination dest;
  final bool active;
  final ClinicalPalette palette;
  final bool disableAnim;
  final VoidCallback onTap;

  const _DockTabItem({
    required this.dest,
    required this.active,
    required this.palette,
    required this.disableAnim,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: InkWell(
        borderRadius: BorderRadius.circular(20),
        onTap: onTap,
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(
              active ? dest.selectedIcon : dest.icon,
              size: 21,
              color: active ? palette.primary : palette.textSecondary,
            ),
            const SizedBox(height: 2),
            Text(
              dest.label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 10.5,
                fontWeight: active ? FontWeight.w800 : FontWeight.w500,
                color: active ? palette.primary : palette.textSecondary,
              ),
            ),
            const SizedBox(height: 2),
            AnimatedContainer(
              duration:
                  disableAnim ? Duration.zero : const Duration(milliseconds: 200),
              width: active ? 14 : 0,
              height: 3,
              decoration: BoxDecoration(
                color: palette.primary,
                borderRadius: BorderRadius.circular(4),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Horizontal swipe-to-take dose tile with emerald reveal and tap fallback.
class SwipeToTakeTile extends StatelessWidget {
  final String tileKey;
  final bool canSwipe;
  final VoidCallback onSwipeTake;
  final Widget child;

  const SwipeToTakeTile({
    super.key,
    required this.tileKey,
    required this.canSwipe,
    required this.onSwipeTake,
    required this.child,
  });

  @override
  Widget build(BuildContext context) {
    if (!canSwipe) return child;
    final palette = ClinicalPalette.of(context);

    return Dismissible(
      key: ValueKey(tileKey),
      direction: DismissDirection.startToEnd,
      confirmDismiss: (_) async {
        HapticFeedback.lightImpact();
        onSwipeTake();
        return false;
      },
      background: Container(
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.symmetric(horizontal: 20),
        alignment: Alignment.centerLeft,
        decoration: BoxDecoration(
          gradient: LinearGradient(
            colors: [palette.primary, palette.primaryGradientEnd],
          ),
          borderRadius: BorderRadius.circular(20),
        ),
        child: Row(
          children: [
            Icon(
              Icons.check_circle_rounded,
              color: palette.isDark ? const Color(0xFF07211D) : Colors.white,
            ),
            const SizedBox(width: 10),
            Text(
              'Mark Dose Taken',
              style: TextStyle(
                color: palette.isDark ? const Color(0xFF07211D) : Colors.white,
                fontWeight: FontWeight.w800,
              ),
            ),
          ],
        ),
      ),
      child: child,
    );
  }
}
