import 'license_doc_types.dart';
import 'license_doc_picker_stub.dart'
    if (dart.library.js_interop) 'license_doc_picker_web.dart';

export 'license_doc_types.dart';

class LicenseDocPicker {
  static Future<PickedLicenseDocument?> pickCertificate() =>
      pickLicenseDocumentImpl();

  static void openPdfInBrowserTab(List<int> bytes, String fileName) =>
      openPdfBytesInBrowserTabImpl(bytes, fileName);
}
