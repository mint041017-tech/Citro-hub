import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'winter_motion_stream.dart';

/// 纯 Dart 摇晃识别：基于相邻加速度向量差超过阈值形成的有效峰值计数与冷却。
/// 平台无关，可直接用假时间戳喂样本做确定性测试。
class ShakeDetector {
  ShakeDetector({
    this.peakDelta = 8.5,
    this.windowMs = 460,
    this.cooldownMs = 1400,
    this.minPeaks = 2,
  });

  final double peakDelta;
  final int windowMs;
  final int cooldownMs;
  final int minPeaks;

  double? _lx;
  double? _ly;
  double? _lz;
  double _lastTs = 0;
  final List<double> _peakTimes = <double>[];
  double _lastTriggerTs = -100000;

  bool feed(List<double> sample) {
    if (sample.length < 4) return false;
    final x = sample[0], y = sample[1], z = sample[2], ts = sample[3];
    if (!x.isFinite || !y.isFinite || !z.isFinite || !ts.isFinite) return false;
    final lastX = _lx, lastY = _ly, lastZ = _lz;
    _lx = x;
    _ly = y;
    _lz = z;
    final lastT = _lastTs;
    _lastTs = ts;
    if (lastX == null || lastY == null || lastZ == null) return false;

    final dt = ts - lastT;
    if (dt <= 0 || dt > 250) {
      // 后台挂起或刚恢复时的断流，不计入抖动能量。
      _peakTimes.clear();
      return false;
    }
    final dx = x - lastX, dy = y - lastY, dz = z - lastZ;
    final delta = math.sqrt(dx * dx + dy * dy + dz * dz);

    // 只保留滚动时间窗内的峰值
    while (_peakTimes.isNotEmpty && ts - _peakTimes.first > windowMs) {
      _peakTimes.removeAt(0);
    }
    if (delta >= peakDelta) {
      final prevPeak = _peakTimes.isEmpty ? -1000.0 : _peakTimes.last;
      if (ts - prevPeak >= 22) _peakTimes.add(ts); // 同一惯性波只记一次
    }

    if (_peakTimes.length >= minPeaks && ts - _lastTriggerTs >= cooldownMs) {
      _peakTimes.clear();
      _lastTriggerTs = ts;
      return true;
    }
    return false;
  }

  void reset() {
    _lx = _ly = _lz = null;
    _peakTimes.clear();
    _lastTs = 0;
  }
}

/// 摇晃抖雪总线：订阅原生 / Web 加速度流（前后台自动挂起恢复，引用计数管理传感器生命周期）。
class WinterShakeService with WidgetsBindingObserver {
  WinterShakeService._();

  static final WinterShakeService instance = WinterShakeService._();

  final ValueNotifier<int> shakes = ValueNotifier<int>(0);
  final ShakeDetector detector = ShakeDetector();

  StreamSubscription<List<double>>? _sub;
  int _clients = 0;
  bool _bound = false;

  bool get isListening => _sub != null;

  void retain() {
    _clients++;
    _ensureBinding();
    if (_clients == 1) _attach();
  }

  void release() {
    if (_clients > 0) _clients--;
    if (_clients == 0) _detach();
  }

  void _ensureBinding() {
    if (_bound) return;
    _bound = true;
    WidgetsBinding.instance.addObserver(this);
    HardwareKeyboard.instance.addHandler(_onKey);
  }

  bool _onKey(KeyEvent event) {
    if (event is KeyDownEvent &&
        event.logicalKey == LogicalKeyboardKey.keyS &&
        (HardwareKeyboard.instance.isControlPressed ||
            HardwareKeyboard.instance.isMetaPressed) &&
        HardwareKeyboard.instance.isShiftPressed) {
      trigger();
    }
    return false;
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.inactive) {
      _detach();
    } else if (state == AppLifecycleState.resumed && _clients > 0) {
      _attach();
    }
  }

  void _attach() {
    if (_sub != null) return;
    detector.reset();
    _sub = rawAccelerationStream().listen((sample) {
      if (detector.feed(sample)) trigger();
    }, onError: (_) {});
  }

  void _detach() {
    final sub = _sub;
    _sub = null;
    if (sub != null) unawaited(sub.cancel());
  }

  bool _webPermissionRequested = false;

  /// 在真实用户手势（pointerup / click）里调用：iOS Safari 首次需要用户授权运动传感器。
  Future<bool> maybeRequestWebPermission() async {
    if (_webPermissionRequested) return true;
    _webPermissionRequested = true;
    try {
      return await requestMotionPermissionIfNeeded();
    } catch (_) {
      return false;
    }
  }

  void trigger() {
    shakes.value = shakes.value + 1;
    try {
      unawaited(HapticFeedback.mediumImpact().catchError((_) {}));
    } catch (_) {}
  }

  @visibleForTesting
  void disposeForTest() {
    _detach();
    _clients = 0;
    if (_bound) {
      WidgetsBinding.instance.removeObserver(this);
      HardwareKeyboard.instance.removeHandler(_onKey);
      _bound = false;
    }
  }
}
