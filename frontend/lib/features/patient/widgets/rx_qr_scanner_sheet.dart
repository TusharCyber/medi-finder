import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import '../../../core/services/localized_strings.dart';
import '../../../core/services/rx_qr_parser.dart';

class RxQrScannerSheet extends StatefulWidget {
  final String lang;

  const RxQrScannerSheet({
    super.key,
    required this.lang,
  });

  @override
  State<RxQrScannerSheet> createState() => _RxQrScannerSheetState();
}

class _RxQrScannerSheetState extends State<RxQrScannerSheet>
    with WidgetsBindingObserver {
  late final MobileScannerController _controller;
  bool _handled = false;
  bool _torchOn = false;
  String? _inlineError;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _controller = MobileScannerController(
      detectionSpeed: DetectionSpeed.noDuplicates,
      autoStart: true,
    );
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (!_controller.value.hasCameraPermission) return;
    switch (state) {
      case AppLifecycleState.resumed:
        _controller.start();
        break;
      case AppLifecycleState.inactive:
      case AppLifecycleState.paused:
      case AppLifecycleState.detached:
      case AppLifecycleState.hidden:
        _controller.stop();
        break;
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _controller.dispose();
    super.dispose();
  }

  void _onDetect(BarcodeCapture capture) {
    if (_handled) return;
    for (final barcode in capture.barcodes) {
      final raw = barcode.rawValue;
      if (raw == null || raw.trim().isEmpty) continue;
      final parsed = RxQrParser.parse(raw);
      if (parsed.isValid && parsed.token != null) {
        _handled = true;
        Navigator.of(context).pop(raw.trim());
        return;
      }
      setState(() {
        _inlineError = parsed.errorCode == 'INVALID_QR_DOMAIN'
            ? LocalizedStrings.t(widget.lang, 'qrInvalidDomain')
            : LocalizedStrings.t(widget.lang, 'qrInvalidFormat');
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(LocalizedStrings.t(widget.lang, 'qrScannerTitle')),
        actions: [
          IconButton(
            tooltip: 'Toggle Flash',
            icon: Icon(_torchOn ? Icons.flash_on_rounded : Icons.flash_off_rounded),
            onPressed: () async {
              await _controller.toggleTorch();
              if (mounted) setState(() => _torchOn = !_torchOn);
            },
          ),
        ],
      ),
      body: Column(
        children: [
          Expanded(
            child: MobileScanner(
              controller: _controller,
              onDetect: _onDetect,
              errorBuilder: (ctx, error) {
                return Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.no_photography_rounded, size: 52),
                        const SizedBox(height: 12),
                        Text(
                          LocalizedStrings.t(widget.lang, 'cameraDeniedTitle'),
                          style: const TextStyle(
                            fontSize: 17,
                            fontWeight: FontWeight.w800,
                          ),
                          textAlign: TextAlign.center,
                        ),
                        const SizedBox(height: 8),
                        Text(
                          LocalizedStrings.t(widget.lang, 'cameraDeniedBody'),
                          textAlign: TextAlign.center,
                        ),
                        const SizedBox(height: 16),
                        FilledButton(
                          onPressed: () => Navigator.of(context).pop(),
                          child: const Text('Enter Code Manually'),
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
          ),
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    _inlineError ??
                        LocalizedStrings.t(widget.lang, 'qrScannerHint'),
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      fontWeight: FontWeight.w600,
                      color: _inlineError != null ? Colors.red.shade700 : null,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
