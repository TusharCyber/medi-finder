import 'package:flutter/material.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/botanical_motion.dart';

class MapMedicineOffer {
  final int inventoryId;
  final String brandName;
  final String genericSalt;
  final String strength;
  final double unitPrice;
  final int availableQty;

  const MapMedicineOffer({
    required this.inventoryId,
    required this.brandName,
    required this.genericSalt,
    required this.strength,
    required this.unitPrice,
    required this.availableQty,
  });
}

class MapPharmacyDetail {
  final int id;
  final String name;
  final String locationLabel;
  final double distanceKm;
  final bool hasHealthyStock;
  final String statusLabel;
  final List<MapMedicineOffer> medicines;

  const MapPharmacyDetail({
    required this.id,
    required this.name,
    required this.locationLabel,
    required this.distanceKm,
    required this.hasHealthyStock,
    required this.statusLabel,
    required this.medicines,
  });
}

/// Unified Bento slide-up card shared by both Local Radius and World Map.
class BotanicalMapDetailCard extends StatelessWidget {
  final MapPharmacyDetail? detail;
  final VoidCallback onClose;
  final void Function(MapMedicineOffer offer) onReserve;

  const BotanicalMapDetailCard({
    super.key,
    required this.detail,
    required this.onClose,
    required this.onReserve,
  });

  @override
  Widget build(BuildContext context) {
    final disableAnim = MediaQuery.disableAnimationsOf(context);
    final isVisible = detail != null;

    return IgnorePointer(
      ignoring: !isVisible,
      child: AnimatedSlide(
        offset: isVisible ? Offset.zero : const Offset(0, 0.25),
        duration:
            disableAnim ? Duration.zero : const Duration(milliseconds: 280),
        curve: Curves.easeOutCubic,
        child: AnimatedOpacity(
          opacity: isVisible ? 1.0 : 0.0,
          duration:
              disableAnim ? Duration.zero : const Duration(milliseconds: 220),
          child: detail == null
              ? const SizedBox.shrink()
              : _CardBody(
                  detail: detail!,
                  onClose: onClose,
                  onReserve: onReserve,
                ),
        ),
      ),
    );
  }
}

class _CardBody extends StatelessWidget {
  final MapPharmacyDetail detail;
  final VoidCallback onClose;
  final void Function(MapMedicineOffer offer) onReserve;

  const _CardBody({
    required this.detail,
    required this.onClose,
    required this.onReserve,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    final distText = detail.distanceKm < 10
        ? '${detail.distanceKm.toStringAsFixed(2)} km away'
        : '${detail.distanceKm.toStringAsFixed(0)} km away';
    final badgeColor = detail.hasHealthyStock ? palette.primary : palette.coral;
    final badgeBg = detail.hasHealthyStock
        ? palette.mintSurface
        : palette.coral.withAlpha(32);

    return Container(
      constraints: const BoxConstraints(maxHeight: 235),
      decoration: BoxDecoration(
        color: palette.card,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(
          color: palette.primary.withAlpha(70),
          width: 1.1,
        ),
        boxShadow: palette.cardShadow,
      ),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 12, 12),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        detail.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontWeight: FontWeight.bold,
                          fontSize: 16,
                          color: palette.primary,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        '${detail.locationLabel} • $distText',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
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
                    color: badgeBg,
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Text(
                    detail.statusLabel,
                    style: TextStyle(
                      color: badgeColor,
                      fontWeight: FontWeight.bold,
                      fontSize: 11,
                    ),
                  ),
                ),
                IconButton(
                  tooltip: 'Close',
                  icon: const Icon(Icons.close, size: 18),
                  onPressed: onClose,
                ),
              ],
            ),
            const SizedBox(height: 8),
            if (detail.medicines.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Text(
                  'No available stock batches listed for this filter.',
                  style: TextStyle(color: palette.textSecondary, fontSize: 13),
                ),
              )
            else
              Flexible(
                child: ListView.separated(
                  shrinkWrap: true,
                  itemCount: detail.medicines.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 6),
                  itemBuilder: (context, idx) {
                    final med = detail.medicines[idx];
                    return Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 12, vertical: 8),
                      decoration: BoxDecoration(
                        color: palette.inputFill,
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  '${med.brandName}${med.strength.isNotEmpty ? ' (${med.strength})' : ''}',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontWeight: FontWeight.w700,
                                    fontSize: 13,
                                  ),
                                ),
                                Text(
                                  '${med.genericSalt} • ₹${med.unitPrice.toStringAsFixed(0)} • ${med.availableQty} left',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 11,
                                    color: palette.textSecondary,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(width: 8),
                          GradientActionButton(
                            onPressed: med.availableQty > 0
                                ? () => onReserve(med)
                                : null,
                            borderRadius: 18,
                            padding: const EdgeInsets.symmetric(
                                horizontal: 14, vertical: 7),
                            label: const Text(
                              'Reserve',
                              style: TextStyle(fontSize: 12),
                            ),
                          ),
                        ],
                      ),
                    );
                  },
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class BotanicalMapZoomControls extends StatelessWidget {
  final VoidCallback onZoomIn;
  final VoidCallback onZoomOut;
  final VoidCallback onRecenter;

  const BotanicalMapZoomControls({
    super.key,
    required this.onZoomIn,
    required this.onZoomOut,
    required this.onRecenter,
  });

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        _CircleControlButton(
          tooltip: 'Zoom In',
          icon: Icons.add,
          onTap: onZoomIn,
        ),
        const SizedBox(height: 8),
        _CircleControlButton(
          tooltip: 'Zoom Out',
          icon: Icons.remove,
          onTap: onZoomOut,
        ),
        const SizedBox(height: 8),
        _CircleControlButton(
          tooltip: 'Recenter',
          icon: Icons.my_location,
          onTap: onRecenter,
        ),
      ],
    );
  }
}

class _CircleControlButton extends StatelessWidget {
  final String tooltip;
  final IconData icon;
  final VoidCallback onTap;

  const _CircleControlButton({
    required this.tooltip,
    required this.icon,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);
    return Tooltip(
      message: tooltip,
      child: Material(
        color: palette.card.withAlpha(245),
        elevation: 3,
        shadowColor: Colors.black.withAlpha(32),
        shape: CircleBorder(side: BorderSide(color: palette.cardBorder)),
        child: InkWell(
          onTap: onTap,
          customBorder: const CircleBorder(),
          child: SizedBox(
            width: 40,
            height: 40,
            child: Icon(
              icon,
              size: 20,
              color: palette.primary,
            ),
          ),
        ),
      ),
    );
  }
}
