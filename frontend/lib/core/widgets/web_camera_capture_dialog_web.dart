import 'dart:convert';
import 'dart:js_interop';
import 'dart:typed_data';
import 'dart:ui_web' as ui_web;
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:web/web.dart' as web;
import 'botanical_motion.dart';

class WebCameraResult {
  final Uint8List bytes;
  final bool fellBackToGallery;
  final String? notice;

  const WebCameraResult({
    required this.bytes,
    this.fellBackToGallery = false,
    this.notice,
  });
}

Future<WebCameraResult?> showWebCameraCaptureDialog(BuildContext context) {
  return showDialog<WebCameraResult?>(
    context: context,
    barrierDismissible: false,
    builder: (ctx) => const _WebCameraCaptureDialog(),
  );
}

class _WebCameraCaptureDialog extends StatefulWidget {
  const _WebCameraCaptureDialog();

  @override
  State<_WebCameraCaptureDialog> createState() =>
      _WebCameraCaptureDialogState();
}

class _WebCameraCaptureDialogState extends State<_WebCameraCaptureDialog> {
  static int _viewCounter = 0;

  late final String _viewType;
  web.HTMLVideoElement? _video;
  web.MediaStream? _stream;
  bool _starting = true;
  bool _capturing = false;
  bool _fallingBack = false;
  String? _statusError;

  @override
  void initState() {
    super.initState();
    _viewCounter += 1;
    _viewType = 'botanical-webcam-preview-$_viewCounter';
    _video = web.HTMLVideoElement()
      ..autoplay = true
      ..muted = true
      ..playsInline = true
      ..style.width = '100%'
      ..style.height = '100%'
      ..style.objectFit = 'cover'
      ..style.borderRadius = '16px';

    ui_web.platformViewRegistry.registerViewFactory(
      _viewType,
      (int _) => _video!,
    );

    _startCamera();
  }

  @override
  void dispose() {
    _stopStream();
    super.dispose();
  }

  void _stopStream() {
    final stream = _stream;
    if (stream != null) {
      for (final track in stream.getTracks().toDart) {
        track.stop();
      }
      _stream = null;
    }
    if (_video != null) {
      _video!.srcObject = null;
    }
  }

  Future<void> _startCamera() async {
    try {
      web.MediaStream stream;
      try {
        stream = await web.window.navigator.mediaDevices
            .getUserMedia(
              web.MediaStreamConstraints(
                video: {'facingMode': 'environment'}.jsify()!,
              ),
            )
            .toDart;
      } catch (_) {
        // Fallback when facingMode: environment is rejected by desktop webcams
        stream = await web.window.navigator.mediaDevices
            .getUserMedia(web.MediaStreamConstraints(video: true.toJS))
            .toDart;
      }

      if (!mounted) {
        for (final track in stream.getTracks().toDart) {
          track.stop();
        }
        return;
      }

      _stream = stream;
      _video!.srcObject = stream;
      await _video!.play().toDart;
      if (mounted) {
        setState(() => _starting = false);
      }
    } catch (_) {
      await _fallbackToGallery();
    }
  }

  Future<void> _fallbackToGallery() async {
    if (_fallingBack || !mounted) return;
    setState(() {
      _fallingBack = true;
      _starting = false;
      _statusError =
          'Webcam unavailable or permission blocked. Opening photo picker...';
    });

    try {
      final picked = await ImagePicker().pickImage(
        source: ImageSource.gallery,
        maxWidth: 1600,
        imageQuality: 72,
      );
      if (!mounted) return;
      if (picked == null) {
        Navigator.pop(context, null);
        return;
      }
      final bytes = await picked.readAsBytes();
      if (!mounted) return;
      Navigator.pop(
        context,
        WebCameraResult(
          bytes: bytes,
          fellBackToGallery: true,
          notice:
              'Camera unavailable on this browser—used selected gallery image.',
        ),
      );
    } catch (_) {
      if (mounted) Navigator.pop(context, null);
    }
  }

  Future<void> _capturePhoto() async {
    final video = _video;
    if (video == null || _capturing) return;
    setState(() => _capturing = true);

    try {
      final rawW = video.videoWidth > 0 ? video.videoWidth : 1280;
      final rawH = video.videoHeight > 0 ? video.videoHeight : 720;
      final scale = rawW > 1600 ? (1600.0 / rawW) : 1.0;
      final targetW = (rawW * scale).round();
      final targetH = (rawH * scale).round();

      final canvas = web.HTMLCanvasElement()
        ..width = targetW
        ..height = targetH;
      final ctx = canvas.context2D;
      ctx.drawImage(video, 0, 0, targetW, targetH);

      final dataUrl = canvas.toDataURL('image/jpeg', 0.72.toJS);
      final commaIdx = dataUrl.indexOf(',');
      if (commaIdx == -1) {
        throw const FormatException('Failed to encode captured frame.');
      }
      final bytes = base64Decode(dataUrl.substring(commaIdx + 1));
      _stopStream();
      if (mounted) {
        Navigator.pop(
          context,
          WebCameraResult(bytes: bytes),
        );
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _capturing = false;
          _statusError = 'Capture failed: $e';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Dialog(
      backgroundColor: BotanicalColors.botanicalIvory,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 480),
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  const LivePulseDot(color: BotanicalColors.deepEmerald, size: 7),
                  const SizedBox(width: 8),
                  const Expanded(
                    child: Text(
                      'Camera Capture',
                      style: TextStyle(
                        fontWeight: FontWeight.bold,
                        fontSize: 18,
                        color: BotanicalColors.deepEmerald,
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: 'Close',
                    icon: const Icon(Icons.close),
                    onPressed: () {
                      _stopStream();
                      Navigator.pop(context, null);
                    },
                  ),
                ],
              ),
              const SizedBox(height: 12),
              AspectRatio(
                aspectRatio: 4 / 3,
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(16),
                  child: Container(
                    color: Colors.black87,
                    child: Stack(
                      alignment: Alignment.center,
                      children: [
                        if (_statusError == null)
                          HtmlElementView(viewType: _viewType),
                        if (_starting)
                          const Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              CircularProgressIndicator(color: Colors.white),
                              SizedBox(height: 10),
                              Text(
                                'Starting camera...',
                                style: TextStyle(color: Colors.white),
                              ),
                            ],
                          ),
                        if (_statusError != null)
                          Padding(
                            padding: const EdgeInsets.all(16),
                            child: Text(
                              _statusError!,
                              textAlign: TextAlign.center,
                              style: const TextStyle(color: Colors.white),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 16),
              Row(
                children: [
                  OutlinedButton.icon(
                    onPressed: _capturing ? null : _fallbackToGallery,
                    style: OutlinedButton.styleFrom(
                      foregroundColor: BotanicalColors.deepEmerald,
                      side: const BorderSide(color: BotanicalColors.deepEmerald),
                      shape: const StadiumBorder(),
                    ),
                    icon: const Icon(Icons.photo_library_outlined, size: 18),
                    label: const Text('Gallery'),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: FilledButton.icon(
                      onPressed: (_starting || _capturing || _statusError != null)
                          ? null
                          : _capturePhoto,
                      style: FilledButton.styleFrom(
                        backgroundColor: BotanicalColors.deepEmerald,
                        padding: const EdgeInsets.symmetric(vertical: 14),
                        shape: const StadiumBorder(),
                      ),
                      icon: _capturing
                          ? const SizedBox(
                              width: 16,
                              height: 16,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: Colors.white,
                              ),
                            )
                          : const Icon(Icons.camera_alt),
                      label: Text(_capturing ? 'Capturing...' : 'Capture Photo'),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
