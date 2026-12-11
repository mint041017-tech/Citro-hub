/// Citro 的「原生规范层」：间距、字体与触感对齐各端原生表达。
/// 玻璃材质统一走 [CitroGlassStyle] 的上游 iOS 27 预设：
/// - 原生：liquid_glass_renderer 的 Impeller + Flutter GPU 真折射；
/// - Web / Windows：liquid_glass_widgets 的 premium / standard 降级路径。
library;

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:liquid_glass_widgets/liquid_glass_widgets.dart'
    show GlassQuality;

import 'app_theme.dart';
import 'glass.dart';
import 'tokens.dart';

/// 平台能力与原生行为判定。
class CitroNative {
  const CitroNative._();

  static bool get isApple =>
      !kIsWeb &&
      (defaultTargetPlatform == TargetPlatform.iOS ||
          defaultTargetPlatform == TargetPlatform.macOS);

  /// 是否启用真实背景模糊。
  ///
  /// 只在 iOS / iPadOS 打开：这是系统原生材质；Windows / Web 的
  /// BackdropFilter 会在滚动与弹层动画期间整块重绘，Android 的原生
  /// 语言则是 tonal surface 而不是玻璃。
  static bool get supportsBackdropBlur => isApple;

  /// 1 物理像素的发丝边（0.5pt @2x / 0.33pt @3x）。
  static double hairline(BuildContext context) {
    final ratio = MediaQuery.maybeOf(context)?.devicePixelRatio ?? 1.0;
    if (ratio <= 1) return 1;
    return (1 / ratio).clamp(0.25, 0.5);
  }

  /// Apple 的字距规范：大标题收紧，小字保持 0，避免正文挤在一起。
  static double trackingFor(double size) => size >= 20 ? -0.02 * size : 0;
}

/// 给 UI 文本用的系统无衬线样式（导航、按钮、标签、表单）。
///
/// 内容正文继续走 `context.body()`（内置 NotoSC），
/// 这里只负责"界面骨架"的文字，让四端看起来像系统自己的控件。
extension CitroNativeType on BuildContext {
  TextStyle ui({
    double size = 14,
    FontWeight weight = FontWeight.w400,
    Color? color,
    double? height,
    double? letterSpacing,
    FontStyle? fontStyle,
  }) {
    final colors = c;
    return TextStyle(
      fontFamily: AppFonts.rounded,
      fontFamilyFallback: AppFonts.fallback,
      fontSize: size,
      fontWeight: weight,
      color: color ?? colors.ink,
      height: height,
      letterSpacing: letterSpacing ?? CitroNative.trackingFor(size),
      fontStyle: fontStyle,
    );
  }
}

/// 玻璃周边 UI 的分隔线配色；玻璃本体颜色由上游 shader 预设决定。
extension CitroMaterialColors on CitroColors {
  Color get glassBorder =>
      dark ? const Color(0x29FFFFFF) : const Color(0x8CFFFFFF);
}

/// 平台自适应的液态玻璃表面。
///
/// 直接使用 [CitroGlassStyle] 的上游 iOS 27 预设；边缘、折射、雾层与高光
/// 全部由上游 shader 绘制，不再叠加应用层描边。
///
/// 只有 tab 栏 / 标签栏 / 浮层可以传 [scope]；内容层不传，渲染成实心表面。
class CitroGlass extends StatelessWidget {
  final Widget child;
  final BorderRadius borderRadius;
  final CitroGlassMaterial material;
  final EdgeInsetsGeometry? padding;
  final double? height;
  final double? width;
  final double? blurSigma;
  final GlassQuality? quality;
  final Color? tint;

  /// 玻璃的作用域；`null` = 内容层（实心）。
  final CitroGlassScope? scope;

  /// 平板玻璃填充不透明度系数（`1` = 默认观感）。
  final double fillOpacity;

  const CitroGlass({
    super.key,
    required this.child,
    this.borderRadius = const BorderRadius.all(Radius.circular(28)),
    this.material = CitroGlassMaterial.regular,
    this.padding,
    this.height,
    this.width,
    this.blurSigma,
    this.quality,
    this.tint,
    this.scope,
    this.fillOpacity = 1,
  });

  @override
  Widget build(BuildContext context) {
    return CitroGlassSurface(
      borderRadius: borderRadius,
      material: material,
      padding: padding,
      height: height,
      width: width,
      blurSigma: blurSigma,
      quality: quality,
      tint: tint,
      scope: scope,
      fillOpacity: fillOpacity,
      child: child,
    );
  }
}

/// 悬浮玻璃面板：玻璃本体之外再补一层落地阴影，用在桌面侧栏、「我的」
/// 抽屉这类「浮在内容之上」的大块面板，让圆角与投影一起读成悬浮卡片。
class CitroFloatingGlass extends StatelessWidget {
  final Widget child;
  final BorderRadius borderRadius;
  final CitroGlassMaterial material;
  final EdgeInsetsGeometry? padding;

  /// 玻璃的作用域；`null` = 内容层（实心）。
  final CitroGlassScope? scope;

  /// 面板填充的不透明度。悬浮面板要透出同一张背景，默认比普通卡片更薄。
  final double fillOpacity;

  const CitroFloatingGlass({
    super.key,
    required this.child,
    this.borderRadius = const BorderRadius.all(Radius.circular(40)),
    this.material = CitroGlassMaterial.regular,
    this.padding,
    this.scope,
    this.fillOpacity = .72,
  });

  @override
  Widget build(BuildContext context) {
    final dark = context.c.dark;
    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: borderRadius,
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: dark ? .34 : .10),
            blurRadius: 36,
            spreadRadius: 2,
            offset: const Offset(0, 16),
          ),
        ],
      ),
      child: CitroGlass(
        borderRadius: borderRadius,
        material: material,
        padding: padding,
        scope: scope,
        fillOpacity: fillOpacity,
        child: child,
      ),
    );
  }
}
