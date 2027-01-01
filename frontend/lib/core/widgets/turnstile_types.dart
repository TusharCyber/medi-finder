import 'package:flutter/foundation.dart';

class TurnstileController extends ChangeNotifier {
  String? _token;
  String? _errorMessage;
  int _resetSequence = 0;

  String? get token => _token;
  String? get errorMessage => _errorMessage;
  int get resetSequence => _resetSequence;

  void updateToken(String? value) {
    final trimmed = value?.trim();
    _token = (trimmed == null || trimmed.isEmpty) ? null : trimmed;
    if (_token != null) {
      _errorMessage = null;
    }
    notifyListeners();
  }

  void setError(String? message) {
    _token = null;
    _errorMessage = message;
    notifyListeners();
  }

  void reset() {
    _token = null;
    _errorMessage = null;
    _resetSequence += 1;
    notifyListeners();
  }
}
