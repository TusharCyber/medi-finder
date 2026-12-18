import 'package:flutter/foundation.dart';
import 'package:geolocator/geolocator.dart';
import '../config/app_config.dart';

class LocationResult {
  final double lat;
  final double lng;
  final bool isFallback;
  final String? notice;

  const LocationResult({
    required this.lat,
    required this.lng,
    this.isFallback = false,
    this.notice,
  });
}

class LocationService {
  static Future<LocationResult> getCurrentOrFallback() async {
    if (kIsWeb) {
      return const LocationResult(
        lat: AppConfig.defaultLat,
        lng: AppConfig.defaultLng,
        isFallback: true,
        notice: 'Using default University Town area coordinates on Web.',
      );
    }

    try {
      final serviceEnabled = await Geolocator.isLocationServiceEnabled()
          .timeout(const Duration(seconds: 4));
      if (!serviceEnabled) {
        return const LocationResult(
          lat: AppConfig.defaultLat,
          lng: AppConfig.defaultLng,
          isFallback: true,
          notice: 'Location services disabled; using default coordinates.',
        );
      }

      var permission = await Geolocator.checkPermission()
          .timeout(const Duration(seconds: 4));
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission()
            .timeout(const Duration(seconds: 6));
      }
      if (permission == LocationPermission.denied ||
          permission == LocationPermission.deniedForever) {
        return const LocationResult(
          lat: AppConfig.defaultLat,
          lng: AppConfig.defaultLng,
          isFallback: true,
          notice: 'Location permission denied; using default coordinates.',
        );
      }

      final pos = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.medium,
          timeLimit: Duration(seconds: 6),
        ),
      ).timeout(const Duration(seconds: 8));

      return LocationResult(
        lat: pos.latitude,
        lng: pos.longitude,
        isFallback: false,
      );
    } catch (_) {
      return const LocationResult(
        lat: AppConfig.defaultLat,
        lng: AppConfig.defaultLng,
        isFallback: true,
        notice: 'Unable to fetch GPS location; using default coordinates.',
      );
    }
  }
}
