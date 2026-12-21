import 'dart:convert';
import 'dart:typed_data';

class PickedLicenseDocument {
  final String fileName;
  final String mimeType;
  final Uint8List bytes;

  const PickedLicenseDocument({
    required this.fileName,
    required this.mimeType,
    required this.bytes,
  });

  String get dataBase64 => base64Encode(bytes);

  Map<String, dynamic> toUploadPayload() => {
        'file_name': fileName,
        'data_base64': dataBase64,
      };
}

class LicenseDocumentValidationException implements Exception {
  final String message;
  const LicenseDocumentValidationException(this.message);

  @override
  String toString() => message;
}

const int maxLicenseDocBytes = 2 * 1024 * 1024; // 2 MB

String? detectMagicMimeType(Uint8List bytes) {
  if (bytes.length < 5) return null;
  if (bytes[0] == 0xff && bytes[1] == 0xd8 && bytes[2] == 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 8 &&
      bytes[0] == 0x89 &&
      bytes[1] == 0x50 &&
      bytes[2] == 0x4e &&
      bytes[3] == 0x47 &&
      bytes[4] == 0x0d &&
      bytes[5] == 0x0a &&
      bytes[6] == 0x1a &&
      bytes[7] == 0x0a) {
    return 'image/png';
  }
  if (bytes[0] == 0x25 &&
      bytes[1] == 0x50 &&
      bytes[2] == 0x44 &&
      bytes[3] == 0x46 &&
      bytes[4] == 0x2d) {
    return 'application/pdf';
  }
  return null;
}

PickedLicenseDocument validateLicenseDocumentBytes(
  String fileName,
  Uint8List bytes,
) {
  if (bytes.isEmpty) {
    throw const LicenseDocumentValidationException(
      'Selected certificate file is empty.',
    );
  }
  if (bytes.length > maxLicenseDocBytes) {
    throw const LicenseDocumentValidationException(
      'Certificate file exceeds the 2 MB maximum size limit.',
    );
  }
  final mime = detectMagicMimeType(bytes);
  if (mime == null) {
    throw const LicenseDocumentValidationException(
      'Unsupported format. Please select a valid JPG, PNG, or PDF certificate.',
    );
  }
  return PickedLicenseDocument(
    fileName: fileName.trim().isEmpty ? 'license_certificate' : fileName.trim(),
    mimeType: mime,
    bytes: bytes,
  );
}
