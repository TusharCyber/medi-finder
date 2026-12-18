import 'dart:async';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

class _LifecycleBridge with WidgetsBindingObserver {
  final ValueChanged<AppLifecycleState> onStateChanged;

  _LifecycleBridge(this.onStateChanged);

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    onStateChanged(state);
  }
}

/// Lifecycle-aware 12-second background polling mixin.
/// Pauses automatically when the app leaves foreground and cancels cleanly on dispose.
mixin LivePollingMixin<T extends ConsumerStatefulWidget> on ConsumerState<T> {
  Timer? _livePollTimer;
  _LifecycleBridge? _lifecycleBridge;
  bool _isForeground = true;

  Duration get livePollInterval => const Duration(seconds: 12);

  Future<void> onLivePoll();

  void startLivePolling() {
    if (_lifecycleBridge == null) {
      _lifecycleBridge = _LifecycleBridge(_handleLifecycleState);
      WidgetsBinding.instance.addObserver(_lifecycleBridge!);
    }
    _restartPollTimer();
  }

  void stopLivePolling() {
    _livePollTimer?.cancel();
    _livePollTimer = null;
    if (_lifecycleBridge != null) {
      WidgetsBinding.instance.removeObserver(_lifecycleBridge!);
      _lifecycleBridge = null;
    }
  }

  void _restartPollTimer() {
    _livePollTimer?.cancel();
    if (!_isForeground || !mounted) return;
    _livePollTimer = Timer.periodic(livePollInterval, (_) {
      if (mounted && _isForeground) {
        onLivePoll();
      }
    });
  }

  void _handleLifecycleState(AppLifecycleState state) {
    final active = state == AppLifecycleState.resumed;
    if (active == _isForeground) return;
    _isForeground = active;
    if (active && mounted) {
      onLivePoll();
      _restartPollTimer();
    } else {
      _livePollTimer?.cancel();
      _livePollTimer = null;
    }
  }
}
