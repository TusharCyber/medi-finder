import '../config/app_config.dart';

class RxQrParseResult {
  final bool isValid;
  final String? token;
  final String? errorCode;

  const RxQrParseResult._({
    required this.isValid,
    this.token,
    this.errorCode,
  });

  factory RxQrParseResult.valid(String token) =>
      RxQrParseResult._(isValid: true, token: token);

  factory RxQrParseResult.invalid(String errorCode) =>
      RxQrParseResult._(isValid: false, errorCode: errorCode);
}

/// Strictly parses MediFind prescription QR URLs, deep links, or opaque claim tokens.
/// Rejects arbitrary external URLs so untrusted barcodes cannot spoof claims or redirects.
class RxQrParser {
  static final RegExp _tokenRegex = RegExp(r'^[A-Za-z0-9_-]{8,128}$');

  static RxQrParseResult parse(
    String? raw, {
    String? allowedDomain,
  }) {
    final trimmed = raw?.trim() ?? '';
    if (trimmed.isEmpty) {
      return RxQrParseResult.invalid('INVALID_QR_FORMAT');
    }

    // Direct opaque token (manual code fallback)
    if (!trimmed.contains('://') && !trimmed.contains('/')) {
      if (_tokenRegex.hasMatch(trimmed)) {
        return RxQrParseResult.valid(trimmed);
      }
      return RxQrParseResult.invalid('INVALID_QR_FORMAT');
    }

    // Relative path cold-start route: /rx/claim/<token>
    if (trimmed.startsWith('/')) {
      final pathUri = Uri.tryParse(trimmed);
      if (pathUri == null) return RxQrParseResult.invalid('INVALID_QR_FORMAT');
      return _extractFromSegments(pathUri.pathSegments);
    }

    final uri = Uri.tryParse(trimmed);
    if (uri == null || !uri.hasScheme) {
      return RxQrParseResult.invalid('INVALID_QR_FORMAT');
    }

    final scheme = uri.scheme.toLowerCase();
    final host = uri.host.toLowerCase();

    // Custom app scheme: medifind://rx/claim/<token>
    if (scheme == 'medifind') {
      if (host != 'rx') {
        return RxQrParseResult.invalid('INVALID_QR_DOMAIN');
      }
      if (uri.pathSegments.length >= 2 && uri.pathSegments[0] == 'claim') {
        final candidate = uri.pathSegments[1].trim();
        if (_tokenRegex.hasMatch(candidate)) {
          return RxQrParseResult.valid(candidate);
        }
      }
      return RxQrParseResult.invalid('INVALID_QR_FORMAT');
    }

    final configuredHost =
        (allowedDomain ?? AppConfig.appDomain).trim().toLowerCase();
    final isLocalHost = host == 'localhost' || host == '127.0.0.1';
    final isAllowedHttp =
        (scheme == 'https' && host == configuredHost) ||
            ((scheme == 'http' || scheme == 'https') && isLocalHost);

    if (!isAllowedHttp) {
      return RxQrParseResult.invalid('INVALID_QR_DOMAIN');
    }

    return _extractFromSegments(uri.pathSegments);
  }

  static RxQrParseResult _extractFromSegments(List<String> segments) {
    if (segments.length >= 3 &&
        segments[0] == 'rx' &&
        segments[1] == 'claim') {
      final candidate = segments[2].trim();
      if (_tokenRegex.hasMatch(candidate)) {
        return RxQrParseResult.valid(candidate);
      }
    }
    return RxQrParseResult.invalid('INVALID_QR_FORMAT');
  }
}
