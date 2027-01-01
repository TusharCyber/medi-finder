import 'dart:ui';
import 'package:flutter/material.dart';
import '../../constants/legal_info.dart';
import '../config/app_config.dart';
import '../theme/app_theme.dart';
import 'botanical_motion.dart';
import 'legal_dialogs.dart';
import 'pocket_apothecary_kit.dart';

class ClinicalNavDestination {
  final IconData icon;
  final IconData selectedIcon;
  final String label;

  const ClinicalNavDestination({
    required this.icon,
    required this.selectedIcon,
    required this.label,
  });
}

/// Responsive role navigation shell:
/// - Desktop (`>= 900px`): Clinical Bento Side Navigation Rail + centered 1200px stage
/// - Mobile (`< 900px`): Pocket Apothecary (`SplitActionDock` or frosted pill dock + full-bleed slivers)
class ClinicalAdaptiveShell extends StatelessWidget {
  final String roleLabel;
  final String? userName;
  final int selectedIndex;
  final ValueChanged<int> onDestinationSelected;
  final List<ClinicalNavDestination> destinations;
  final List<String> titles;
  final List<Widget> screens;
  final VoidCallback onSignOut;
  final List<Widget> extraActions;
  final IconData? centerActionIcon;
  final String? centerActionLabel;
  final VoidCallback? onCenterAction;
  final Set<int> mobileSliverTabs;

  const ClinicalAdaptiveShell({
    super.key,
    required this.roleLabel,
    required this.userName,
    required this.selectedIndex,
    required this.onDestinationSelected,
    required this.destinations,
    required this.titles,
    required this.screens,
    required this.onSignOut,
    this.extraActions = const [],
    this.centerActionIcon,
    this.centerActionLabel,
    this.onCenterAction,
    this.mobileSliverTabs = const {},
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final disableAnim = MediaQuery.disableAnimationsOf(context);

    return LayoutBuilder(
      builder: (context, constraints) {
        final isDesktop = constraints.maxWidth >= 900;

        if (isDesktop) {
          return Scaffold(
            body: Row(
              children: [
                _DesktopSideRail(
                  roleLabel: roleLabel,
                  userName: userName,
                  selectedIndex: selectedIndex,
                  destinations: destinations,
                  onDestinationSelected: onDestinationSelected,
                  onSignOut: onSignOut,
                  disableAnim: disableAnim,
                ),
                Expanded(
                  child: Column(
                    children: [
                      Container(
                        height: 64,
                        padding: const EdgeInsets.symmetric(horizontal: 24),
                        decoration: BoxDecoration(
                          color: palette.background,
                          border: Border(
                            bottom: BorderSide(color: palette.cardBorder),
                          ),
                        ),
                        child: Row(
                          children: [
                            Expanded(
                              child: Center(
                                child: ConstrainedBox(
                                  constraints:
                                      const BoxConstraints(maxWidth: 1200),
                                  child: Row(
                                    children: [
                                      Text(
                                        titles[selectedIndex],
                                        style: Theme.of(context)
                                            .textTheme
                                            .titleLarge
                                            ?.copyWith(
                                              fontWeight: FontWeight.bold,
                                            ),
                                      ),
                                      const Spacer(),
                                      ...extraActions,
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                      Expanded(
                        child: Center(
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 1200),
                            child: BotanicalTabSwitcher(
                              index: selectedIndex.clamp(0, screens.length - 1),
                              children: screens,
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          );
        }

        final safeIndex = selectedIndex.clamp(0, screens.length - 1);
        final usesSliverHero = mobileSliverTabs.contains(safeIndex);

        return Scaffold(
          extendBody: true,
          appBar: usesSliverHero
              ? null
              : AppBar(
                  title: Text(titles[safeIndex]),
                  actions: [
                    ...extraActions,
                    if (userName != null && userName!.trim().isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(right: 6),
                        child: Center(
                          child: InkWell(
                            borderRadius: BorderRadius.circular(14),
                            onTap: () => showPocketInfoSheet(
                              context,
                              roleLabel: roleLabel,
                              userName: userName,
                              onSignOut: onSignOut,
                            ),
                            child: Container(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 10, vertical: 5),
                              decoration: BoxDecoration(
                                color: palette.mintSurface,
                                borderRadius: BorderRadius.circular(14),
                              ),
                              child: Text(
                                '${userName!.split(' ').first} • v${AppConfig.appVersion}',
                                style: TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w700,
                                  color: palette.primary,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    const Padding(
                      padding: EdgeInsets.only(right: 4),
                      child: ThemeModeToggleButton(),
                    ),
                    IconButton(
                      tooltip: 'Sign Out',
                      icon: const Icon(Icons.logout_rounded),
                      onPressed: onSignOut,
                    ),
                  ],
                ),
          body: BotanicalTabSwitcher(
            index: safeIndex,
            children: screens,
          ),
          bottomNavigationBar: (onCenterAction != null &&
                  centerActionIcon != null &&
                  centerActionLabel != null)
              ? SplitActionDock(
                  selectedIndex: safeIndex,
                  destinations: destinations,
                  onDestinationSelected: onDestinationSelected,
                  centerIcon: centerActionIcon!,
                  centerLabel: centerActionLabel!,
                  onCenterAction: onCenterAction!,
                )
              : destinations.length <= 1
                  ? null
                  : SafeArea(
                      top: false,
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
                        child: _MobileFrostedPillDock(
                          selectedIndex: safeIndex,
                          destinations: destinations,
                          onDestinationSelected: onDestinationSelected,
                          disableAnim: disableAnim,
                        ),
                      ),
                    ),
        );
      },
    );
  }
}

class _DesktopSideRail extends StatelessWidget {
  final String roleLabel;
  final String? userName;
  final int selectedIndex;
  final List<ClinicalNavDestination> destinations;
  final ValueChanged<int> onDestinationSelected;
  final VoidCallback onSignOut;
  final bool disableAnim;

  const _DesktopSideRail({
    required this.roleLabel,
    required this.userName,
    required this.selectedIndex,
    required this.destinations,
    required this.onDestinationSelected,
    required this.onSignOut,
    required this.disableAnim,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);

    return Container(
      width: 248,
      decoration: BoxDecoration(
        color: palette.card,
        border: Border(right: BorderSide(color: palette.cardBorder)),
      ),
      padding: const EdgeInsets.fromLTRB(16, 20, 16, 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    colors: [palette.primary, palette.primaryGradientEnd],
                  ),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Icon(
                  Icons.local_pharmacy_rounded,
                  color: palette.isDark ? const Color(0xFF07211D) : Colors.white,
                  size: 22,
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'MediFind',
                      style: TextStyle(
                        fontWeight: FontWeight.bold,
                        fontSize: 16,
                      ),
                    ),
                    Text(
                      roleLabel,
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: palette.primary,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          if (userName != null && userName!.trim().isNotEmpty) ...[
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: palette.inputFill,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: palette.cardBorder),
              ),
              child: Row(
                children: [
                  LivePulseDot(color: palette.primary, size: 6),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      userName!,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontWeight: FontWeight.w600,
                        fontSize: 13,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 20),
          Expanded(
            child: destinations.length <= 1
                ? const SizedBox.shrink()
                : LayoutBuilder(
                    builder: (context, navConstraints) {
                const itemHeight = 52.0;
                return Stack(
                  children: [
                    AnimatedPositioned(
                      duration: disableAnim
                          ? Duration.zero
                          : const Duration(milliseconds: 240),
                      curve: Curves.easeOutCubic,
                      top: selectedIndex * itemHeight,
                      left: 0,
                      right: 0,
                      height: itemHeight - 4,
                      child: Container(
                        decoration: BoxDecoration(
                          color: palette.mintSurface,
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(
                            color: palette.primary.withAlpha(50),
                          ),
                        ),
                      ),
                    ),
                    Column(
                      children: List.generate(destinations.length, (i) {
                        final dest = destinations[i];
                        final active = i == selectedIndex;
                        return SizedBox(
                          height: itemHeight,
                          child: InkWell(
                            borderRadius: BorderRadius.circular(16),
                            onTap: () => onDestinationSelected(i),
                            child: Padding(
                              padding:
                                  const EdgeInsets.symmetric(horizontal: 14),
                              child: Row(
                                children: [
                                  Icon(
                                    active ? dest.selectedIcon : dest.icon,
                                    size: 20,
                                    color: active
                                        ? palette.primary
                                        : palette.textSecondary,
                                  ),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: Text(
                                      dest.label,
                                      style: TextStyle(
                                        fontWeight: active
                                            ? FontWeight.w700
                                            : FontWeight.w500,
                                        color: active
                                            ? palette.primary
                                            : palette.textSecondary,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        );
                      }),
                    ),
                  ],
                );
              },
            ),
          ),
          const Divider(height: 20),
          const ThemeModeToggleButton(showLabel: true),
          const SizedBox(height: 8),
          OutlinedButton.icon(
            onPressed: () => showLegalAboutDialog(context),
            style: OutlinedButton.styleFrom(
              foregroundColor: palette.primary,
              side: BorderSide(color: palette.cardBorder),
              padding: const EdgeInsets.symmetric(vertical: 11),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(14),
              ),
            ),
            icon: const Icon(Icons.gavel_rounded, size: 17),
            label: const Text('About & Legal'),
          ),
          const SizedBox(height: 8),
          OutlinedButton.icon(
            onPressed: onSignOut,
            style: OutlinedButton.styleFrom(
              foregroundColor: palette.coral,
              side: BorderSide(color: palette.coral.withAlpha(110)),
              padding: const EdgeInsets.symmetric(vertical: 12),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(14),
              ),
            ),
            icon: const Icon(Icons.logout_rounded, size: 18),
            label: const Text('Sign Out'),
          ),
          const SizedBox(height: 10),
          Center(
            child: Column(
              children: [
                Text(
                  '${LegalInfo.appName} • v${AppConfig.appVersion}',
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    color: palette.textSecondary,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  LegalInfo.copyrightNotice,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 10,
                    color: palette.textSecondary,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _MobileFrostedPillDock extends StatelessWidget {
  final int selectedIndex;
  final List<ClinicalNavDestination> destinations;
  final ValueChanged<int> onDestinationSelected;
  final bool disableAnim;

  const _MobileFrostedPillDock({
    required this.selectedIndex,
    required this.destinations,
    required this.onDestinationSelected,
    required this.disableAnim,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final count = destinations.length;

    return Container(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(28),
        boxShadow: [
          BoxShadow(
            color: (palette.isDark ? Colors.black : palette.primary)
                .withAlpha(palette.isDark ? 95 : 26),
            blurRadius: 20,
            offset: const Offset(0, 8),
          ),
        ],
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(28),
        child: BackdropFilter(
          filter: ImageFilter.blur(sigmaX: 14, sigmaY: 14),
          child: Container(
            height: 64,
            padding: const EdgeInsets.all(6),
            decoration: BoxDecoration(
              color: palette.card.withAlpha(232),
              borderRadius: BorderRadius.circular(28),
              border: Border.all(color: palette.cardBorder),
            ),
            child: LayoutBuilder(
              builder: (context, constraints) {
                final itemW = constraints.maxWidth / count;
                return Stack(
                  children: [
                    AnimatedPositioned(
                      duration: disableAnim
                          ? Duration.zero
                          : const Duration(milliseconds: 240),
                      curve: Curves.easeOutCubic,
                      left: selectedIndex * itemW,
                      top: 0,
                      bottom: 0,
                      width: itemW,
                      child: Container(
                        decoration: BoxDecoration(
                          color: palette.mintSurface,
                          borderRadius: BorderRadius.circular(22),
                        ),
                      ),
                    ),
                    Row(
                      children: List.generate(count, (i) {
                        final dest = destinations[i];
                        final active = i == selectedIndex;
                        return Expanded(
                          child: InkWell(
                            borderRadius: BorderRadius.circular(22),
                            onTap: () => onDestinationSelected(i),
                            child: Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                Icon(
                                  active ? dest.selectedIcon : dest.icon,
                                  size: 20,
                                  color: active
                                      ? palette.primary
                                      : palette.textSecondary,
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  dest.label,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 11,
                                    fontWeight: active
                                        ? FontWeight.w700
                                        : FontWeight.w500,
                                    color: active
                                        ? palette.primary
                                        : palette.textSecondary,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        );
                      }),
                    ),
                  ],
                );
              },
            ),
          ),
        ),
      ),
    );
  }
}
