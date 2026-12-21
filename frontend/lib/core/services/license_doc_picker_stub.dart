import 'package:image_picker/image_picker.dart';
import 'license_doc_types.dart';

Future<PickedLicenseDocument?> pickLicenseDocumentImpl() async {
  final picker = ImagePicker();
  final picked = await picker.pickImage(
    source: ImageSource.gallery,
    maxWidth: 1800,
    imageQuality: 85,
  );
  if (picked == null) return null;
  final bytes = await picked.readAsBytes();
  return validateLicenseDocumentBytes(picked.name, bytes);
}

void openPdfBytesInBrowserTabImpl(List<int> bytes, String fileName) {
  // No-op on non-web platforms; handled inline via metadata view.
}
