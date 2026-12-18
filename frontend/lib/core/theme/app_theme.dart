import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

class ThemeModeNotifier extends StateNotifier<ThemeMode> {
  static const _prefKey = 'medifind_theme_mode';

  ThemeModeNotifier() : super(ThemeMode.light) {
    _load();
  }

  Future<void> _load() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final saved = prefs.getString(_prefKey);
      if (saved == 'dark') {
        state = ThemeMode.dark;
      } else if (saved == 'light') {
        state = ThemeMode.light;
      }
    } catch (_) {
      // Ignore storage error
    }
  }

  Future<void> toggle() async {
    final next = state == ThemeMode.dark ? ThemeMode.light : ThemeMode.dark;
    state = next;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_prefKey, next == ThemeMode.dark ? 'dark' : 'light');
    } catch (_) {}
  }
}

final themeModeProvider =
    StateNotifierProvider<ThemeModeNotifier, ThemeMode>((ref) {
  return ThemeModeNotifier();
});

class ClinicalPalette {
  final bool isDark;
  final Color background;
  final Color card;
  final Color cardBorder;
  final Color primary;
  final Color primaryGradientEnd;
  final Color secondary;
  final Color coral;
  final Color mintSurface;
  final Color inputFill;
  final Color textPrimary;
  final Color textSecondary;
  final Color shimmerBase;
  final Color shimmerHighlight;

  const ClinicalPalette({
    required this.isDark,
    required this.background,
    required this.card,
    required this.cardBorder,
    required this.primary,
    required this.primaryGradientEnd,
    required this.secondary,
    required this.coral,
    required this.mintSurface,
    required this.inputFill,
    required this.textPrimary,
    required this.textSecondary,
    required this.shimmerBase,
    required this.shimmerHighlight,
  });

  static const ClinicalPalette light = ClinicalPalette(
    isDark: false,
    background: Color(0xFFF2F6F7),
    card: Color(0xFFFFFFFF),
    cardBorder: Color(0xFFDCE7E9),
    primary: Color(0xFF0A4F46),
    primaryGradientEnd: Color(0xFF138A7B),
    secondary: Color(0xFF14B8A6),
    coral: Color(0xFFF26444),
    mintSurface: Color(0xFFE3F5F2),
    inputFill: Color(0xFFF5F8F9),
    textPrimary: Color(0xFF0D2322),
    textSecondary: Color(0xFF526B69),
    shimmerBase: Color(0xFFE6EEF0),
    shimmerHighlight: Color(0xFFF6FAFB),
  );

  static const ClinicalPalette dark = ClinicalPalette(
    isDark: true,
    background: Color(0xFF0B1416),
    card: Color(0xFF132125),
    cardBorder: Color(0xFF1E353A),
    primary: Color(0xFF2DD4BF),
    primaryGradientEnd: Color(0xFF14B8A6),
    secondary: Color(0xFF14B8A6),
    coral: Color(0xFFFF7B5C),
    mintSurface: Color(0xFF163332),
    inputFill: Color(0xFF0F1B1E),
    textPrimary: Color(0xFFEAF4F4),
    textSecondary: Color(0xFF93B3B0),
    shimmerBase: Color(0xFF192B30),
    shimmerHighlight: Color(0xFF223A40),
  );

  static ClinicalPalette of(BuildContext context) {
    return Theme.of(context).brightness == Brightness.dark ? dark : light;
  }

  List<BoxShadow> get cardShadow => isDark
      ? const []
      : [
          BoxShadow(
            color: const Color(0xFF0A4F46).withAlpha(18),
            blurRadius: 24,
            offset: const Offset(0, 8),
          ),
        ];
}

class AppTheme {
  static ThemeData buildLight() => _build(ClinicalPalette.light, Brightness.light);
  static ThemeData buildDark() => _build(ClinicalPalette.dark, Brightness.dark);

  static ThemeData _build(ClinicalPalette p, Brightness brightness) {
    final colorScheme = ColorScheme(
      brightness: brightness,
      primary: p.primary,
      onPrimary: p.isDark ? const Color(0xFF07211D) : Colors.white,
      primaryContainer: p.mintSurface,
      onPrimaryContainer: p.primary,
      secondary: p.coral,
      onSecondary: Colors.white,
      secondaryContainer: p.coral.withAlpha(p.isDark ? 45 : 32),
      onSecondaryContainer: p.coral,
      tertiary: p.secondary,
      onTertiary: p.isDark ? const Color(0xFF07211D) : Colors.white,
      error: p.isDark ? const Color(0xFFFF8A80) : const Color(0xFFC62828),
      onError: Colors.white,
      surface: p.card,
      onSurface: p.textPrimary,
      surfaceContainerHighest: p.inputFill,
      onSurfaceVariant: p.textSecondary,
      outline: p.cardBorder,
      outlineVariant: p.cardBorder,
    );

    return ThemeData(
      useMaterial3: true,
      colorScheme: colorScheme,
      scaffoldBackgroundColor: p.background,
      fontFamily: 'AppFont',
      appBarTheme: AppBarTheme(
        backgroundColor: p.background,
        foregroundColor: p.primary,
        elevation: 0,
        scrolledUnderElevation: 0,
        titleTextStyle: TextStyle(
          fontFamily: 'AppFont',
          fontSize: 20,
          fontWeight: FontWeight.w700,
          color: p.textPrimary,
        ),
      ),
      cardTheme: CardThemeData(
        color: p.card,
        elevation: 0,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(20),
          side: BorderSide(color: p.cardBorder, width: 1),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: p.inputFill,
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: BorderSide(color: p.cardBorder),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: BorderSide(color: p.cardBorder),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: BorderSide(color: p.secondary, width: 2),
        ),
      ),
      dividerTheme: DividerThemeData(color: p.cardBorder, thickness: 1),
      floatingActionButtonTheme: FloatingActionButtonThemeData(
        backgroundColor: p.primary,
        foregroundColor: colorScheme.onPrimary,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(18),
        ),
      ),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      ),
    );
  }
}

class ThemeModeToggleButton extends ConsumerWidget {
  final bool showLabel;
  const ThemeModeToggleButton({super.key, this.showLabel = false});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final mode = ref.watch(themeModeProvider);
    final isDark = mode == ThemeMode.dark;
    final palette = ClinicalPalette.of(context);
    final disableAnim = MediaQuery.disableAnimationsOf(context);

    final iconWidget = AnimatedSwitcher(
      duration: disableAnim ? Duration.zero : const Duration(milliseconds: 280),
      transitionBuilder: (child, anim) {
        if (disableAnim) return child;
        return RotationTransition(
          turns: Tween<double>(begin: 0.75, end: 1.0).animate(anim),
          child: FadeTransition(opacity: anim, child: child),
        );
      },
      child: Icon(
        isDark ? Icons.light_mode_rounded : Icons.dark_mode_rounded,
        key: ValueKey<bool>(isDark),
        color: palette.primary,
        size: 20,
      ),
    );

    if (showLabel) {
      return InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () => ref.read(themeModeProvider.notifier).toggle(),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(
            color: palette.mintSurface,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: palette.cardBorder),
          ),
          child: Row(
            children: [
              iconWidget,
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  isDark ? 'Midnight Apothecary' : 'Clinical Daylight',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontWeight: FontWeight.w600,
                    fontSize: 13,
                    color: palette.textPrimary,
                  ),
                ),
              ),
              Icon(
                Icons.swap_horiz_rounded,
                size: 16,
                color: palette.textSecondary,
              ),
            ],
          ),
        ),
      );
    }

    return Tooltip(
      message: isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode',
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () => ref.read(themeModeProvider.notifier).toggle(),
        child: Container(
          padding: const EdgeInsets.all(8),
          decoration: BoxDecoration(
            color: palette.mintSurface,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: palette.cardBorder),
          ),
          child: iconWidget,
        ),
      ),
    );
  }
}
