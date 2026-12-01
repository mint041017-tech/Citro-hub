import 'dart:ui';

import 'package:citro/theme/breakpoints.dart';
import 'package:citro/theme/desktop_visual.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';

/// iPad 需要和电脑端同一套新视觉（悬浮侧栏、统一背景、大圆角），但它的
/// 尺寸断点比电脑端低一档：11" 竖屏只有 820pt 宽。这组用例把「哪些尺寸
/// 算 iPad、哪些尺寸仍旧视觉」钉死，免得以后改断点时静默退化。
void main() {
  tearDown(() {
    debugDefaultTargetPlatformOverride = null;
    // 尺寸置零：任何平台都不会再判成 active。
    CitroDesktopVisual.update(Size.zero);
  });

  bool activeOn(TargetPlatform platform, Size size) {
    debugDefaultTargetPlatformOverride = platform;
    CitroDesktopVisual.update(size);
    return CitroDesktopVisual.active;
  }

  group('CitroForm.padNav', () {
    test('iPad 竖屏 / 横屏都算', () {
      expect(CitroForm.padNav(const Size(820, 1180)), isTrue); // iPad 11 竖
      expect(CitroForm.padNav(const Size(1180, 820)), isTrue); // iPad 11 横
      expect(CitroForm.padNav(const Size(1024, 1366)), isTrue); // iPad 13 竖
      expect(CitroForm.padNav(const Size(1366, 1024)), isTrue); // iPad 13 横
    });

    test('分屏与 iPad mini 竖屏不算', () {
      expect(CitroForm.padNav(const Size(678, 1024)), isFalse); // 1/2 分屏
      expect(CitroForm.padNav(const Size(478, 1024)), isFalse); // 1/3 分屏
      expect(CitroForm.padNav(const Size(744, 1133)), isFalse); // iPad mini
      expect(CitroForm.padNav(const Size(956, 440)), isFalse); // 短边不足
    });
  });

  group('CitroDesktopVisual.active', () {
    test('iPad 用 padNav 断点，比电脑端更宽松', () {
      expect(activeOn(TargetPlatform.iOS, const Size(820, 1180)), isTrue);
      expect(activeOn(TargetPlatform.iOS, const Size(1180, 820)), isTrue);
      expect(activeOn(TargetPlatform.iOS, const Size(1024, 1366)), isTrue);
      expect(activeOn(TargetPlatform.iOS, const Size(1366, 1024)), isTrue);
    });

    test('iPhone / iPad 分屏 / Duo 保持旧视觉', () {
      expect(activeOn(TargetPlatform.iOS, const Size(390, 844)), isFalse);
      expect(activeOn(TargetPlatform.iOS, const Size(678, 1024)), isFalse);
      expect(activeOn(TargetPlatform.iOS, const Size(466, 678)), isFalse);
      // Duo 内屏宽度过线，但按折叠屏处理，不能混进 iPad 视觉。
      expect(activeOn(TargetPlatform.iOS, const Size(669, 951)), isFalse);
      expect(activeOn(TargetPlatform.iOS, const Size(951, 669)), isFalse);
    });

    test('电脑端断点不变', () {
      expect(activeOn(TargetPlatform.windows, const Size(1024, 768)), isTrue);
      expect(activeOn(TargetPlatform.windows, const Size(890, 626)), isFalse);
      expect(activeOn(TargetPlatform.windows, const Size(800, 600)), isFalse);
    });

    test('Android 平板不动', () {
      expect(activeOn(TargetPlatform.android, const Size(1024, 1366)), isFalse);
      expect(activeOn(TargetPlatform.android, const Size(820, 1180)), isFalse);
    });
  });
}
