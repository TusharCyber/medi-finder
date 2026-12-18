import 'dart:typed_data';
import 'package:flutter/material.dart';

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

Future<WebCameraResult?> showWebCameraCaptureDialog(BuildContext context) async {
  return null;
}
