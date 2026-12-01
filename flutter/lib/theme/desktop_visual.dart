import 'dart:ui' show Size;

import 'package:flutter/foundation.dart';

/// 本次「电脑端新视觉」的作用域开关。
///
/// 只有 Windows / Linux 桌面，以及 Web 的电脑宽屏（宽 ≥ 900 且短边 ≥ 600）
/// 才启用悬浮侧栏、统一背景、32 圆角、磨砂「我的」抽屉这套新观感；
/// iPad / Android / iOS / Web 手机尺寸停留在 3.7.0 的样子，不受影响。
class CitroDesktopVisual {
  CitroDesktopVisual._();

  static Size? _size;

  /// 由 [CitroApp] 在每次 build 时写入当前窗口尺寸（Web 用它判断是否电脑端）。
  static void update(Size size) => _size = size;

  /// 是否启用电脑端新视觉。
  /// 调试用：`--dart-define=CITRO_FORCE_LEGACY_SHELL=1` 可以强制走 3.7.0 的旧视觉，
  /// 用来在 Windows 上肉眼核对 iPad / 手机端的长相。
  static const bool _forceLegacy = bool.fromEnvironment(
    'CITRO_FORCE_LEGACY_SHELL',
  );

  static bool get active {
    if (_forceLegacy) return false;
    // 所有平台都要求「电脑宽屏」尺寸：窄窗口（手机、平板竖屏、Windows 窄窗）
    // 一律回到 3.7.0 的旧视觉，和 CitroForm.tabletNav 的断点保持一致。
    final size = _size;
    if (size == null || size.width < 900 || size.shortestSide < 600) {
      return false;
    }
    if (kIsWeb) return true;
    return defaultTargetPlatform == TargetPlatform.windows ||
        defaultTargetPlatform == TargetPlatform.linux ||
        defaultTargetPlatform == TargetPlatform.fuchsia;
  }
}
