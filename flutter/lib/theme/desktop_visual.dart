import 'dart:ui' show Size;

import 'package:flutter/foundation.dart';

import 'breakpoints.dart';

/// 本次「电脑端新视觉」的作用域开关。
///
/// 启用悬浮侧栏、统一背景、32 圆角、磨砂「我的」抽屉这套新观感：
/// - Windows / Linux 桌面，以及 Web 的电脑宽屏（宽 ≥ 900 且短边 ≥ 600）；
/// - iPad（短边 ≥ 600 且宽 ≥ 760，见 [CitroForm.padNav]）—— 11" 竖屏 820pt
///   也要和 13" 一致，所以比电脑端断点低一档。
///
/// iPhone / Android 手机 / Duo 折叠屏（短边 < 600 或 Duo 内屏）继续停留在
/// 3.7.0 的样子，不受影响。
class CitroDesktopVisual {
  CitroDesktopVisual._();

  static Size? _size;

  /// 由 [CitroApp] 在每次 build 时写入当前窗口尺寸（Web 用它判断是否电脑端）。
  static void update(Size size) => _size = size;

  /// 电脑端尺寸门槛：宽 ≥ 900 且短边 ≥ 600。
  static bool _computerWide(Size size) =>
      size.width >= 900 && size.shortestSide >= 600;

  /// 是否启用电脑端新视觉。
  /// 调试用：`--dart-define=CITRO_FORCE_LEGACY_SHELL=1` 可以强制走 3.7.0 的旧视觉，
  /// 用来对照 iPad / 手机端的长相。
  static const bool _forceLegacy = bool.fromEnvironment(
    'CITRO_FORCE_LEGACY_SHELL',
  );

  static bool get active {
    if (_forceLegacy) return false;
    final size = _size;
    if (size == null) return false;
    if (kIsWeb) return _computerWide(size);
    switch (defaultTargetPlatform) {
      case TargetPlatform.windows:
      case TargetPlatform.linux:
      case TargetPlatform.fuchsia:
        // 窄窗口（Windows 拉到 900 以下）一律回到 3.7.0 的旧视觉，和
        // CitroForm.tabletNav 的断点保持一致。
        return _computerWide(size);
      case TargetPlatform.iOS:
        // iPad：宽度门槛比电脑端低（760），短边门槛不变，所以 iPhone、Duo
        // 内屏（669×951）都进不来；Duo 单独再判一次，别让它混进来。
        return CitroForm.padNav(size) && !CitroForm.duoInner(size);
      default:
        // Android 平板 / 手机保持 3.7.0 观感。
        return false;
    }
  }
}
