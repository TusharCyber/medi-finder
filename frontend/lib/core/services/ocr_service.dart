import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:google_mlkit_text_recognition/google_mlkit_text_recognition.dart';
import 'package:image_picker/image_picker.dart';
import '../config/app_config.dart';
import '../network/api_client.dart';
import '../utils/json_parse.dart';
import '../widgets/turnstile_widget.dart';
import '../widgets/web_camera_capture_dialog.dart';

class ParsedInvoiceLine {
  String rawMedicineName;
  int? medicineId;
  String batchNumber;
  String expiryDate; // YYYY-MM-DD
  int quantity;
  double unitPrice;
  bool flagged;

  ParsedInvoiceLine({
    required this.rawMedicineName,
    this.medicineId,
    required this.batchNumber,
    required this.expiryDate,
    required this.quantity,
    required this.unitPrice,
    this.flagged = false,
  });
}

class ParsedInvoiceData {
  String supplierName;
  String invoiceNumber;
  String invoiceDate; // YYYY-MM-DD
  List<ParsedInvoiceLine> lines;
  String rawText;

  ParsedInvoiceData({
    required this.supplierName,
    required this.invoiceNumber,
    required this.invoiceDate,
    required this.lines,
    required this.rawText,
  });
}

class OcrExtractResult {
  final String mode;
  final String rawText;
  final ParsedInvoiceData? invoiceData;
  final List<Map<String, dynamic>> matchedMedicines;
  final List<String> candidates;
  final String? notice;

  const OcrExtractResult({
    required this.mode,
    required this.rawText,
    this.invoiceData,
    this.matchedMedicines = const [],
    this.candidates = const [],
    this.notice,
  });
}

class OcrService {
  static final ImagePicker _picker = ImagePicker();
  static const int maxImageBytes = 4 * 1024 * 1024; // 4 MB
  static const double maxUploadWidth = 1600;
  static const int jpegUploadQuality = 72;
  static const Set<String> allowedExtensions = {
    'jpg',
    'jpeg',
    'png',
    'webp',
    'heic',
    'heif',
  };
  static const Set<String> allowedMimeTypes = {
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/heic',
    'image/heif',
  };

  static Future<void> validatePickedImage(XFile file) async {
    final mime = file.mimeType?.toLowerCase().trim();
    if (mime != null && mime.isNotEmpty && !allowedMimeTypes.contains(mime)) {
      throw const FormatException(
        'Unsupported image MIME type. Use JPG, PNG, WEBP, or HEIC.',
      );
    }

    final nameParts = file.name.toLowerCase().split('.');
    final ext = nameParts.length > 1 ? nameParts.last : '';
    if (ext.isNotEmpty && !allowedExtensions.contains(ext)) {
      throw const FormatException(
        'Unsupported image file extension. Use JPG, PNG, WEBP, or HEIC.',
      );
    }

    final bytes = await file.length();
    if (bytes <= 0 || bytes > maxImageBytes) {
      throw const FormatException(
        'Image size must be greater than 0 bytes and at most 4 MB.',
      );
    }
  }

  static void validateBytes(Uint8List bytes) {
    if (bytes.isEmpty || bytes.length > maxImageBytes) {
      throw const FormatException(
        'Image size must be greater than 0 bytes and at most 4 MB.',
      );
    }
  }

  static bool get isSupportedPlatform =>
      !kIsWeb &&
      (defaultTargetPlatform == TargetPlatform.android ||
          defaultTargetPlatform == TargetPlatform.iOS);

  /// Cross-platform capture & OCR extraction for Web (laptop + mobile browser)
  /// and native Android/iOS. Resizes/compresses images (max 1600px width, ~72% JPEG).
  static Future<OcrExtractResult?> pickAndExtract({
    required BuildContext context,
    required ApiClient api,
    required bool fromCamera,
    required String mode,
    List<Map<String, dynamic>> catalogue = const [],
  }) async {
    Uint8List? imageBytes;
    String? nativePath;
    String? notice;

    if (isSupportedPlatform) {
      final picked = await _picker.pickImage(
        source: fromCamera ? ImageSource.camera : ImageSource.gallery,
        maxWidth: maxUploadWidth,
        imageQuality: jpegUploadQuality,
      );
      if (picked == null) return null;
      imageBytes = await picked.readAsBytes();
      nativePath = picked.path;
    } else if (kIsWeb && fromCamera) {
      final captured = await showWebCameraCaptureDialog(context);
      if (captured == null) return null;
      imageBytes = captured.bytes;
      notice = captured.notice;
    } else {
      final picked = await _picker.pickImage(
        source: ImageSource.gallery,
        maxWidth: maxUploadWidth,
        imageQuality: jpegUploadQuality,
      );
      if (picked == null) return null;
      await validatePickedImage(picked);
      imageBytes = await picked.readAsBytes();
    }

    validateBytes(imageBytes);

    // 1. On native Android/iOS, run fast on-device ML Kit OCR first.
    String? localRawText;
    if (isSupportedPlatform && nativePath != null) {
      localRawText = await _recognizeWithMlKit(nativePath);
    }

    String? captchaToken;
    if (AppConfig.isTurnstileEnabled) {
      if (!context.mounted) return null;
      captchaToken = await showTurnstileVerificationDialog(
        context,
        action: 'ocr_extract',
        title: 'Verify Scan Request',
      );
      if (captchaToken == null || captchaToken.trim().isEmpty) {
        return null;
      }
    }

    // 2. Call backend /api/ocr/extract (using rawText when ML Kit succeeded,
    //    or base64 bytes for Web / fallback).
    try {
      final payload = <String, dynamic>{
        'mode': mode,
        if (localRawText != null && localRawText.trim().isNotEmpty)
          'rawText': localRawText
        else
          'imageBase64': base64Encode(imageBytes),
      };
      final res = await api.dio.post(
        '/ocr/extract',
        data: payload,
        options: ApiClient.captchaOptions(captchaToken),
      );
      return _parseExtractResponse(
        Map<String, dynamic>.from(res.data as Map),
        mode: mode,
        notice: notice,
      );
    } catch (e) {
      if (localRawText != null && localRawText.trim().isNotEmpty) {
        if (mode == 'invoice') {
          return OcrExtractResult(
            mode: mode,
            rawText: localRawText,
            invoiceData: parseSupplierInvoice(localRawText, catalogue),
            notice: notice,
          );
        }
        return OcrExtractResult(
          mode: mode,
          rawText: localRawText,
          candidates: extractPrescriptionCandidates(localRawText, catalogue),
          notice: notice,
        );
      }
      rethrow;
    }
  }

  static Future<String?> _recognizeWithMlKit(String filePath) async {
    if (!isSupportedPlatform) return null;
    final inputImage = InputImage.fromFilePath(filePath);
    TextRecognizer? textRecognizer;
    try {
      textRecognizer = TextRecognizer(script: TextRecognitionScript.latin);
      final recognizedText = await textRecognizer.processImage(inputImage);
      return recognizedText.text;
    } finally {
      if (textRecognizer != null) {
        await textRecognizer.close();
      }
    }
  }

  static OcrExtractResult _parseExtractResponse(
    Map<String, dynamic> data, {
    required String mode,
    String? notice,
  }) {
    final rawText = (data['rawText'] ?? '').toString();

    if (mode == 'invoice') {
      final rawItems = List<Map<String, dynamic>>.from(data['items'] ?? []);
      final lines = rawItems
          .map(
            (item) => ParsedInvoiceLine(
              rawMedicineName:
                  (item['rawMedicineName'] ?? item['medicineName'] ?? 'Unknown')
                      .toString(),
              medicineId: (item['medicineId'] as num?)?.toInt(),
              batchNumber: (item['batchNumber'] ?? 'B-101').toString(),
              expiryDate: (item['expiryDate'] ??
                      DateTime.now()
                          .add(const Duration(days: 365))
                          .toIso8601String()
                          .substring(0, 10))
                  .toString(),
              quantity: (item['quantity'] as num?)?.toInt() ?? 10,
              unitPrice: (item['unitPrice'] as num?)?.toDouble() ?? 25.0,
              flagged:
                  item['flagged'] == true || item['medicineId'] == null,
            ),
          )
          .toList();

      return OcrExtractResult(
        mode: mode,
        rawText: rawText,
        invoiceData: ParsedInvoiceData(
          supplierName: (data['supplierName'] ?? '').toString(),
          invoiceNumber: (data['invoiceNumber'] ?? '').toString(),
          invoiceDate: (data['invoiceDate'] ??
                  DateTime.now().toIso8601String().substring(0, 10))
              .toString(),
          lines: lines,
          rawText: rawText,
        ),
        notice: notice,
      );
    }

    final matched =
        List<Map<String, dynamic>>.from(data['matchedMedicines'] ?? []);
    final candidates = <String>{
      ...matched
          .map((m) => (m['brandName'] ?? '').toString())
          .where((s) => s.isNotEmpty),
      ...List<String>.from(data['candidates'] ?? const []),
    }.toList();

    return OcrExtractResult(
      mode: mode,
      rawText: rawText,
      matchedMedicines: matched,
      candidates: candidates,
      notice: notice,
    );
  }

  static Future<String?> pickAndRecognizeText(ImageSource source) async {
    if (!isSupportedPlatform) {
      throw UnsupportedError(
        'Direct ML Kit OCR is available on Android & iOS; use OcrService.pickAndExtract on Web.',
      );
    }

    final picked = await _picker.pickImage(
      source: source,
      maxWidth: maxUploadWidth,
      imageQuality: jpegUploadQuality,
    );
    if (picked == null) return null;

    await validatePickedImage(picked);
    return _recognizeWithMlKit(picked.path);
  }

  /// Extracts candidate medicine names from prescription OCR text.
  static List<String> extractPrescriptionCandidates(
    String rawText,
    List<Map<String, dynamic>> catalogue,
  ) {
    final candidates = <String>{};
    final lowerText = rawText.toLowerCase();

    for (final med in catalogue) {
      final brand = (med['brand_name'] ?? '').toString();
      final salt = (med['generic_salt'] ?? '').toString();
      final brandWord = brand.split(' ').first.toLowerCase();
      if (brandWord.length >= 3 && lowerText.contains(brandWord)) {
        candidates.add(brand);
      } else if (salt.length >= 4 && lowerText.contains(salt.toLowerCase())) {
        candidates.add(salt);
      }
    }

    final ignoreWords = RegExp(
      r'^(rx|dr\.?|doctor|clinic|hospital|patient|name|age|date|signature|sig|take|daily|morning|night|after|before|meal|food|phone|address)\b',
      caseSensitive: false,
    );
    final dosageOnly = RegExp(
      r'^[\d\s\-/xX]+(mg|ml|tab|tabs|cap|caps|od|bd|tds|hs)?$',
      caseSensitive: false,
    );

    for (final rawLine in rawText.split('\n')) {
      var line = rawLine.trim();
      if (line.length < 3) continue;
      if (ignoreWords.hasMatch(line)) continue;
      if (dosageOnly.hasMatch(line)) continue;

      line = line
          .replaceFirst(RegExp(r'^\d+[.)]\s*'), '')
          .replaceFirst(
            RegExp(
              r'^(tab|tablet|cap|capsule|syp|syrup|inj)\.?\s+',
              caseSensitive: false,
            ),
            '',
          )
          .trim();

      final match = RegExp(r'^([A-Za-z][A-Za-z0-9\-]*(?:\s+[A-Za-z0-9\-]+)?)')
          .firstMatch(line);
      if (match != null) {
        final phrase = match.group(1)!.trim();
        if (phrase.length >= 3 && !ignoreWords.hasMatch(phrase)) {
          candidates.add(phrase);
        }
      }
    }

    return candidates.take(12).toList();
  }

  /// Parses supplier invoice OCR text into header metadata + editable line items.
  static ParsedInvoiceData parseSupplierInvoice(
    String rawText,
    List<Map<String, dynamic>> catalogue,
  ) {
    final lines = rawText
        .split('\n')
        .map((l) => l.trim())
        .where((l) => l.isNotEmpty)
        .toList();

    String supplierName = '';
    String invoiceNumber = '';
    String invoiceDate = DateTime.now().toIso8601String().substring(0, 10);
    bool invoiceDateFound = false;

    final invNumRegex = RegExp(
      r'(?:inv(?:oice)?\s*(?:no\.?|#|number)?[:\s-]*)([A-Za-z0-9\-/]{3,})',
      caseSensitive: false,
    );
    final dateRegex =
        RegExp(r'(\d{4}[-/]\d{2}[-/]\d{2}|\d{2}[-/]\d{2}[-/]\d{4})');

    for (var i = 0; i < lines.length; i++) {
      final l = lines[i];
      if (supplierName.isEmpty &&
          i < 4 &&
          !l.toLowerCase().contains('invoice') &&
          !l.toLowerCase().contains('gst') &&
          l.length >= 4) {
        supplierName = l;
      }
      if (invoiceNumber.isEmpty) {
        final m = invNumRegex.firstMatch(l);
        if (m != null) {
          invoiceNumber = m.group(1)!;
        }
      }
      if (!invoiceDateFound && _matchCatalogueMedicine(l, catalogue) == null) {
        final dm = dateRegex.firstMatch(l);
        if (dm != null) {
          invoiceDate = _normalizeDate(dm.group(1)!);
          invoiceDateFound = true;
        }
      }
    }

    final parsedLines = <ParsedInvoiceLine>[];
    final expiryRegex = RegExp(r'(\d{4}[-/]\d{2}[-/]\d{2}|\d{2}[-/]\d{2,4})');
    final batchRegex = RegExp(r'\b([A-Z0-9]{2,}[A-Z0-9\-]{2,})\b');

    for (final line in lines) {
      final lower = line.toLowerCase();
      if (lower.contains('invoice') ||
          lower.contains('total') ||
          lower.contains('gst') ||
          lower.contains('supplier') ||
          lower.contains('qty') && lower.contains('price')) {
        continue;
      }

      final matchedMed = _matchCatalogueMedicine(line, catalogue);
      final expMatch = expiryRegex.firstMatch(line);
      final expiry = expMatch != null
          ? _normalizeExpiryDate(expMatch.group(1)!)
          : DateTime.now()
              .add(const Duration(days: 365))
              .toIso8601String()
              .substring(0, 10);

      final nums = RegExp(r'\b\d+(?:\.\d{1,2})?\b')
          .allMatches(line.replaceFirst(expiryRegex, ' '))
          .map((m) => double.tryParse(m.group(0)!) ?? 0)
          .toList();

      if (matchedMed == null && nums.length < 2) {
        continue;
      }

      String batch = 'B-${101 + parsedLines.length}';
      for (final bm in batchRegex.allMatches(line)) {
        final token = bm.group(1)!;
        if (RegExp(r'[A-Z]').hasMatch(token) && RegExp(r'\d').hasMatch(token)) {
          batch = token;
          break;
        }
      }

      final qty = nums.isNotEmpty && nums.first >= 1 && nums.first <= 10000
          ? nums.first.toInt()
          : 10;
      final price = nums.length >= 2 ? nums.last : 25.0;

      final rawName = line
          .replaceAll(RegExp(r'\s+'), ' ')
          .split(RegExp(r'\s{2,}|\t|\|'))
          .first
          .trim();

      parsedLines.add(
        ParsedInvoiceLine(
          rawMedicineName:
              matchedMed != null ? matchedMed['brand_name'].toString() : rawName,
          medicineId: matchedMed != null ? safeIntOrNull(matchedMed['medicine_id']) : null,
          batchNumber: batch,
          expiryDate: expiry,
          quantity: qty > 0 ? qty : 10,
          unitPrice: price >= 0 ? price : 25.0,
          flagged: matchedMed == null,
        ),
      );
    }

    return ParsedInvoiceData(
      supplierName: supplierName,
      invoiceNumber: invoiceNumber,
      invoiceDate: invoiceDate,
      lines: parsedLines,
      rawText: rawText,
    );
  }

  static Map<String, dynamic>? _matchCatalogueMedicine(
    String line,
    List<Map<String, dynamic>> catalogue,
  ) {
    final lower = line.toLowerCase();
    for (final med in catalogue) {
      final brand = (med['brand_name'] ?? '').toString().toLowerCase();
      final firstToken = brand.split(' ').first;
      if (brand.isNotEmpty && lower.contains(brand)) return med;
      if (firstToken.length >= 4 && lower.contains(firstToken)) return med;
    }
    return null;
  }

  static String _normalizeDate(String raw) {
    final clean = raw.replaceAll('/', '-');
    final parts = clean.split('-');
    if (parts.length == 3 && parts[0].length == 4) {
      return '${parts[0]}-${parts[1].padLeft(2, '0')}-${parts[2].padLeft(2, '0')}';
    }
    if (parts.length == 3 && parts[2].length == 4) {
      return '${parts[2]}-${parts[1].padLeft(2, '0')}-${parts[0].padLeft(2, '0')}';
    }
    return DateTime.now().toIso8601String().substring(0, 10);
  }

  static String _normalizeExpiryDate(String raw) {
    final clean = raw.replaceAll('/', '-');
    final parts = clean.split('-');
    if (parts.length == 3) {
      return _normalizeDate(raw);
    }
    if (parts.length == 2) {
      final month = parts[0].padLeft(2, '0');
      final year = parts[1].length == 2 ? '20${parts[1]}' : parts[1];
      return '$year-$month-28';
    }
    return DateTime.now()
        .add(const Duration(days: 365))
        .toIso8601String()
        .substring(0, 10);
  }
}
