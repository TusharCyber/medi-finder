import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../core/config/app_config.dart';
import '../../core/network/api_client.dart';
import '../../core/services/license_doc_picker.dart';
import '../../core/services/location_service.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/legal_dialogs.dart';
import '../../core/widgets/turnstile_widget.dart';

class RegisterPharmacyScreen extends ConsumerStatefulWidget {
  final VoidCallback onRegistered;
  final Map<String, dynamic>? initialPharmacy;

  const RegisterPharmacyScreen({
    super.key,
    required this.onRegistered,
    this.initialPharmacy,
  });

  @override
  ConsumerState<RegisterPharmacyScreen> createState() =>
      _RegisterPharmacyScreenState();
}

class _RegisterPharmacyScreenState
    extends ConsumerState<RegisterPharmacyScreen> {
  static const List<MapEntry<String, String>> _licenseTypes = [
    MapEntry('RETAIL_20_21', 'Retail Drug License (Form 20 / 21)'),
    MapEntry('WHOLESALE_20B_21B', 'Wholesale Drug License (Form 20B / 21B)'),
    MapEntry('BOTH', 'Both Retail & Wholesale (20/21 + 20B/21B)'),
    MapEntry('OTHER', 'Other / Institutional Pharmacy'),
  ];

  final _formKey = GlobalKey<FormState>();
  final _nameCtrl = TextEditingController();
  final _licenseCtrl = TextEditingController();
  final _addressCtrl = TextEditingController();
  final _stateCtrl = TextEditingController();
  final _pincodeCtrl = TextEditingController();
  final _phoneCtrl = TextEditingController();

  String? _licenseType;
  DateTime? _expiryDate;
  PickedLicenseDocument? _pickedDoc;
  bool _hasExistingDoc = false;
  String? _existingDocName;

  LatLng _pickedLocation =
      const LatLng(AppConfig.defaultLat, AppConfig.defaultLng);
  bool _submitting = false;
  bool _pickingDoc = false;
  final _captchaCtrl = TurnstileController();
  String? _captchaToken;

  bool get _isEditing => widget.initialPharmacy != null;

  @override
  void initState() {
    super.initState();
    final initial = widget.initialPharmacy;
    if (initial != null) {
      _nameCtrl.text = (initial['pharmacy_name'] ?? '').toString();
      _licenseCtrl.text = (initial['license_number'] ?? '').toString();
      _addressCtrl.text = (initial['address'] ?? '').toString();
      _stateCtrl.text = (initial['state'] ?? '').toString();
      _pincodeCtrl.text = (initial['pincode'] ?? '').toString();
      _phoneCtrl.text = (initial['phone'] ?? '').toString();

      final initialType = (initial['license_type'] ?? '').toString();
      if (_licenseTypes.any((e) => e.key == initialType)) {
        _licenseType = initialType;
      }

      final expiryStr = (initial['license_expiry_date'] ?? '').toString();
      if (expiryStr.length >= 10) {
        _expiryDate = DateTime.tryParse(expiryStr.substring(0, 10));
      }

      _hasExistingDoc = initial['has_license_document'] == true;
      _existingDocName = initial['license_doc_file_name']?.toString();

      final lat = double.tryParse('${initial['latitude'] ?? ''}');
      final lng = double.tryParse('${initial['longitude'] ?? ''}');
      if (lat != null && lng != null) {
        _pickedLocation = LatLng(lat, lng);
      }
    } else {
      _centerOnDevice();
    }
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _licenseCtrl.dispose();
    _addressCtrl.dispose();
    _stateCtrl.dispose();
    _pincodeCtrl.dispose();
    _phoneCtrl.dispose();
    _captchaCtrl.dispose();
    super.dispose();
  }

  Future<void> _centerOnDevice() async {
    final loc = await LocationService.getCurrentOrFallback();
    if (mounted) {
      setState(() => _pickedLocation = LatLng(loc.lat, loc.lng));
    }
  }

  String _formatDateYmd(DateTime d) {
    final y = d.year.toString().padLeft(4, '0');
    final m = d.month.toString().padLeft(2, '0');
    final day = d.day.toString().padLeft(2, '0');
    return '$y-$m-$day';
  }

  Future<void> _pickExpiryDate() async {
    final now = DateTime.now();
    final initial = _expiryDate ?? DateTime(now.year + 1, now.month, now.day);
    final picked = await showDatePicker(
      context: context,
      initialDate: initial.isBefore(DateTime(2000)) ? now : initial,
      firstDate: DateTime(2000),
      lastDate: DateTime(now.year + 25),
    );
    if (picked != null && mounted) {
      setState(() => _expiryDate = picked);
    }
  }

  Future<void> _pickDocument() async {
    setState(() => _pickingDoc = true);
    try {
      final doc = await LicenseDocPicker.pickCertificate();
      if (doc != null && mounted) {
        setState(() => _pickedDoc = doc);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString())),
        );
      }
    } finally {
      if (mounted) setState(() => _pickingDoc = false);
    }
  }

  String? _validateLicenseNumber(String? value) {
    final trimmed = (value ?? '').trim().toUpperCase();
    if (trimmed.length < 6) {
      return 'Enter full Drug License number (e.g., TN/CHE/20/123456)';
    }
    final key = trimmed.replaceAll(RegExp(r'[^A-Z0-9]'), '');
    if (key.length < 6 || !RegExp(r'[A-Z]').hasMatch(key)) {
      return 'Include state/form prefix letters and license digits';
    }
    final digitCount = RegExp(r'\d').allMatches(key).length;
    if (digitCount < 3) {
      return 'Include at least 3 numeric digits from your certificate';
    }
    return null;
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    if (!_isEditing &&
        AppConfig.isTurnstileEnabled &&
        (_captchaToken == null || _captchaToken!.trim().isEmpty)) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            _captchaCtrl.errorMessage ??
                'Please complete the human verification check and retry.',
          ),
        ),
      );
      return;
    }

    final token = _captchaToken;
    setState(() => _submitting = true);
    try {
      final payload = <String, dynamic>{
        'pharmacy_name': _nameCtrl.text.trim(),
        'license_number': _licenseCtrl.text.trim().toUpperCase(),
        'license_type': _licenseType,
        'license_expiry_date':
            _expiryDate != null ? _formatDateYmd(_expiryDate!) : null,
        'address': _addressCtrl.text.trim(),
        'state':
            _stateCtrl.text.trim().isEmpty ? null : _stateCtrl.text.trim(),
        'pincode':
            _pincodeCtrl.text.trim().isEmpty ? null : _pincodeCtrl.text.trim(),
        'phone':
            _phoneCtrl.text.trim().isEmpty ? null : _phoneCtrl.text.trim(),
        'latitude': _pickedLocation.latitude,
        'longitude': _pickedLocation.longitude,
        if (_pickedDoc != null)
          'license_document': _pickedDoc!.toUploadPayload(),
        if (_isEditing) 'resubmit': true,
      };

      final dio = ref.read(apiClientProvider).dio;
      if (_isEditing) {
        await dio.put('/pharmacies/mine', data: payload);
      } else {
        await dio.post(
          '/pharmacies',
          data: payload,
          options: ApiClient.captchaOptions(token),
        );
      }

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              _isEditing
                  ? 'License details updated and resubmitted for Admin review.'
                  : 'Pharmacy registered! Status is PENDING Admin license verification.',
            ),
          ),
        );
        widget.onRegistered();
      }
    } catch (e) {
      final err = ref.read(apiClientProvider).normalizeError(e);
      if (mounted) {
        setState(() => _submitting = false);
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(err.message)));
      }
    } finally {
      if (!_isEditing && mounted) {
        _captchaCtrl.reset();
        setState(() => _captchaToken = null);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = ClinicalPalette.of(context);

    return SingleChildScrollView(
      padding: const EdgeInsets.all(16),
      child: Form(
        key: _formKey,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              _isEditing
                  ? 'Edit & Resubmit License Details'
                  : 'Register Your Pharmacy',
              style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                    fontWeight: FontWeight.bold,
                  ),
            ),
            const SizedBox(height: 6),
            Text(
              'Your pharmacy remains PENDING until an administrator verifies your drug license number and certificate.',
              style: TextStyle(color: palette.textSecondary),
            ),
            const SizedBox(height: 16),
            TextFormField(
              controller: _nameCtrl,
              decoration: const InputDecoration(
                labelText: 'Pharmacy Name',
                border: OutlineInputBorder(),
              ),
              validator: (v) =>
                  (v == null || v.trim().length < 2) ? 'Required' : null,
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<String?>(
              key: ValueKey<String?>(_licenseType),
              initialValue: _licenseType,
              decoration: const InputDecoration(
                labelText: 'Drug License Type (optional)',
                border: OutlineInputBorder(),
              ),
              items: [
                const DropdownMenuItem<String?>(
                  value: null,
                  child: Text('Not specified'),
                ),
                ..._licenseTypes.map(
                  (e) => DropdownMenuItem<String?>(
                    value: e.key,
                    child: Text(e.value),
                  ),
                ),
              ],
              onChanged: (v) => setState(() => _licenseType = v),
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _licenseCtrl,
              textCapitalization: TextCapitalization.characters,
              decoration: const InputDecoration(
                labelText: 'Drug License Number',
                hintText: 'e.g., DL-KA-2025-1001 or TN/CHE/20/123456',
                border: OutlineInputBorder(),
              ),
              validator: _validateLicenseNumber,
            ),
            const SizedBox(height: 12),
            InkWell(
              onTap: _pickExpiryDate,
              borderRadius: BorderRadius.circular(12),
              child: InputDecorator(
                decoration: const InputDecoration(
                  labelText: 'License Expiry Date (recommended)',
                  border: OutlineInputBorder(),
                  suffixIcon: Icon(Icons.calendar_today_outlined),
                ),
                child: Text(
                  _expiryDate != null
                      ? _formatDateYmd(_expiryDate!)
                      : 'Tap to select expiry date',
                  style: TextStyle(
                    color: _expiryDate != null
                        ? palette.textPrimary
                        : palette.textSecondary,
                  ),
                ),
              ),
            ),
            const SizedBox(height: 12),
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: palette.inputFill,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: palette.cardBorder),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Icon(Icons.upload_file_rounded, color: palette.primary),
                      const SizedBox(width: 8),
                      const Expanded(
                        child: Text(
                          'License Certificate (JPG, PNG, or PDF • max 2 MB)',
                          style: TextStyle(fontWeight: FontWeight.w700),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  if (_pickedDoc != null)
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            'Selected: ${_pickedDoc!.fileName} (${(_pickedDoc!.bytes.length / 1024).toStringAsFixed(1)} KB)',
                            style: TextStyle(
                              fontSize: 12.5,
                              color: palette.primary,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                        IconButton(
                          tooltip: 'Remove file',
                          icon: const Icon(Icons.close, size: 18),
                          onPressed: () => setState(() => _pickedDoc = null),
                        ),
                      ],
                    )
                  else if (_hasExistingDoc)
                    Text(
                      'On file: ${_existingDocName ?? 'license_certificate'} (upload a new file to replace)',
                      style: TextStyle(
                          fontSize: 12.5, color: palette.textSecondary),
                    )
                  else
                    Text(
                      'Attach a clear scan/photo of your Form 20/21/20B certificate to speed up Admin review.',
                      style: TextStyle(
                          fontSize: 12, color: palette.textSecondary),
                    ),
                  const SizedBox(height: 8),
                  OutlinedButton.icon(
                    onPressed: _pickingDoc ? null : _pickDocument,
                    icon: _pickingDoc
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.attach_file_rounded, size: 18),
                    label: Text(
                      _pickedDoc != null
                          ? 'Replace Certificate File'
                          : 'Choose Certificate (JPG/PNG/PDF)',
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _addressCtrl,
              decoration: const InputDecoration(
                labelText: 'Full Address',
                border: OutlineInputBorder(),
              ),
              validator: (v) =>
                  (v == null || v.trim().length < 4) ? 'Required' : null,
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: TextFormField(
                    controller: _stateCtrl,
                    decoration: const InputDecoration(
                      labelText: 'State / UT (optional)',
                      border: OutlineInputBorder(),
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: TextFormField(
                    controller: _pincodeCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Pincode (optional)',
                      border: OutlineInputBorder(),
                    ),
                    keyboardType: TextInputType.number,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _phoneCtrl,
              decoration: const InputDecoration(
                labelText: 'Pharmacy Phone (optional)',
                border: OutlineInputBorder(),
              ),
              keyboardType: TextInputType.phone,
            ),
            const SizedBox(height: 16),
            Text(
              'Tap the OpenStreetMap below to pin your pharmacy location (${_pickedLocation.latitude.toStringAsFixed(4)}, ${_pickedLocation.longitude.toStringAsFixed(4)}):',
              style: const TextStyle(fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 8),
            SizedBox(
              height: 220,
              child: ClipRRect(
                borderRadius: BorderRadius.circular(12),
                child: FlutterMap(
                  options: MapOptions(
                    initialCenter: _pickedLocation,
                    initialZoom: 14,
                    onTap: (_, latLng) =>
                        setState(() => _pickedLocation = latLng),
                  ),
                  children: [
                    TileLayer(
                      urlTemplate:
                          'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                      userAgentPackageName: AppConfig.osmUserAgentPackage,
                    ),
                    MarkerLayer(
                      markers: [
                        Marker(
                          point: _pickedLocation,
                          width: 40,
                          height: 40,
                          child: const Icon(
                            Icons.location_on,
                            color: Colors.red,
                            size: 36,
                          ),
                        ),
                      ],
                    ),
                    RichAttributionWidget(
                      alignment: AttributionAlignment.bottomLeft,
                      attributions: [
                        TextSourceAttribution(
                          'OpenStreetMap contributors',
                          onTap: () => launchUrl(
                            Uri.parse(
                              'https://www.openstreetmap.org/copyright',
                            ),
                            mode: LaunchMode.externalApplication,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
            if (!_isEditing) ...[
              const SizedBox(height: 16),
              TurnstileWidget(
                action: 'register_pharmacy',
                controller: _captchaCtrl,
                onTokenChanged: (token) =>
                    setState(() => _captchaToken = token),
              ),
            ],
            const SizedBox(height: 20),
            FilledButton(
              onPressed: _submitting ? null : _submit,
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 14),
                child: _submitting
                    ? const SizedBox(
                        height: 20,
                        width: 20,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : Text(
                        _isEditing
                            ? 'Resubmit License for Approval'
                            : 'Submit Pharmacy for Approval',
                      ),
              ),
            ),
            const SizedBox(height: 18),
            const LegalFooter(),
          ],
        ),
      ),
    );
  }
}
