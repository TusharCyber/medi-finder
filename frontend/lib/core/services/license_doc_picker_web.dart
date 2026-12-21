import 'dart:async';
import 'dart:js_interop';
import 'dart:typed_data';
import 'package:web/web.dart' as web;
import 'license_doc_types.dart';

Future<PickedLicenseDocument?> pickLicenseDocumentImpl() {
  final completer = Completer<PickedLicenseDocument?>();
  final input = web.document.createElement('input') as web.HTMLInputElement;
  input.type = 'file';
  input.accept = '.jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf';

  var resolved = false;

  void finish(PickedLicenseDocument? result, [Object? err]) {
    if (resolved) return;
    resolved = true;
    input.remove();
    if (err != null) {
      completer.completeError(err);
    } else {
      completer.complete(result);
    }
  }

  input.addEventListener(
    'change',
    (web.Event _) {
      final files = input.files;
      if (files == null || files.length == 0) {
        finish(null);
        return;
      }
      final file = files.item(0);
      if (file == null) {
        finish(null);
        return;
      }

      final reader = web.FileReader();
      reader.addEventListener(
        'loadend',
        (web.Event _) {
          try {
            final res = reader.result;
            if (res == null) {
              finish(null);
              return;
            }
            final byteBuffer = (res as JSArrayBuffer).toDart;
            final bytes = Uint8List.view(byteBuffer);
            final doc = validateLicenseDocumentBytes(file.name, bytes);
            finish(doc);
          } catch (e) {
            finish(null, e);
          }
        }.toJS,
      );
      reader.addEventListener(
        'error',
        (web.Event _) {
          finish(
            null,
            const LicenseDocumentValidationException(
              'Failed to read selected certificate file.',
            ),
          );
        }.toJS,
      );
      reader.readAsArrayBuffer(file);
    }.toJS,
  );

  // Cancel fallback when browser file picker closes without selection
  input.addEventListener(
    'cancel',
    (web.Event _) {
      finish(null);
    }.toJS,
  );

  input.click();
  return completer.future;
}

void openPdfBytesInBrowserTabImpl(List<int> bytes, String fileName) {
  final uint8 = Uint8List.fromList(bytes);
  final blob = web.Blob(
    [uint8.toJS].toJS,
    web.BlobPropertyBag(type: 'application/pdf'),
  );
  final url = web.URL.createObjectURL(blob);
  web.window.open(url, '_blank', 'noopener,noreferrer');
  Future<void>.delayed(
    const Duration(seconds: 30),
    () => web.URL.revokeObjectURL(url),
  );
}
