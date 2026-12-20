import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';
import '../config/app_config.dart';

class LocationResult {
  final double lat;
  final double lng;
  final bool isFallback;
  final bool permissionDenied;
  final String? notice;

  const LocationResult({
    required this.lat,
    required this.lng,
    this.isFallback = false,
    this.permissionDenied = false,
    this.notice,
  });
}

class LocationService {
  /// Resolves live device/browser HTTPS geolocation or falls back cleanly to all-India overview.
  static Future<LocationResult> getCurrentOrFallback({
    bool requestIfNeeded = true,
  }) async {
    try {
      if (!kIsWeb) {
        final serviceEnabled = await Geolocator.isLocationServiceEnabled()
            .timeout(const Duration(seconds: 4));
        if (!serviceEnabled) {
          return const LocationResult(
            lat: AppConfig.defaultLat,
            lng: AppConfig.defaultLng,
            isFallback: true,
            permissionDenied: false,
            notice: 'Location services off — showing pharmacies across India.',
          );
        }
      }

      var permission = await Geolocator.checkPermission()
          .timeout(const Duration(seconds: 4));
      if (permission == LocationPermission.denied && requestIfNeeded) {
        permission = await Geolocator.requestPermission()
            .timeout(const Duration(seconds: 6));
      }
      if (permission == LocationPermission.denied ||
          permission == LocationPermission.deniedForever) {
        return const LocationResult(
          lat: AppConfig.defaultLat,
          lng: AppConfig.defaultLng,
          isFallback: true,
          permissionDenied: true,
          notice: 'Location permission denied — showing pharmacies across India.',
        );
      }

      final pos = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.medium,
          timeLimit: Duration(seconds: 6),
        ),
      ).timeout(const Duration(seconds: 7));

      return LocationResult(
        lat: pos.latitude,
        lng: pos.longitude,
        isFallback: false,
        permissionDenied: false,
      );
    } catch (_) {
      return const LocationResult(
        lat: AppConfig.defaultLat,
        lng: AppConfig.defaultLng,
        isFallback: true,
        permissionDenied: false,
        notice: 'GPS unavailable — showing pharmacies across India.',
      );
    }
  }
}
