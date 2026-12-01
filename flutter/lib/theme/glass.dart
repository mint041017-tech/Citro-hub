/// Citro 的液态玻璃材质系统。
///
/// 光学参数直接来自两个上游包，不在应用层二次调参：
/// - `liquid_glass_widgets`：跨平台 GlassContainer 渲染路径。
/// - `liquid_glass_renderer`：原生 Impeller + Flutter GPU 真折射路径。
///
/// 两个引擎共用同一套上游 iOS 27 预设，换平台只换渲染实现。
library;

import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:liquid_glass_renderer/liquid_glass_renderer.dart' as renderer;
import 'package:liquid_glass_widgets/liquid_glass_widgets.dart';

import 'app_theme.dart';

/// 全站玻璃外观版本。
enum CitroGlassVariant {
  /// 色调：保留当前玻璃着色与深色降亮处理。
  tinted,

  /// 透明：高度通透的无色玻璃，只保留折射与边缘高光。
  transparent,
}

/// 玻璃版本变更通知，独立于页面状态，确保所有已挂载玻璃表面即时刷新。
final ValueNotifier<CitroGlassVariant> glassVariantNotifier = ValueNotifier(
  CitroGlassVariant.tinted,
);

/// 上游 Liquid Glass 材质。
enum CitroGlassMaterial {
  /// `Glass.clear`：完全透明，只保留边缘折射与高光。
  clear,

  /// `Glass.regular`：工具栏、标签栏、浮层与玻璃卡片的上游标准材质。
  regular,
}

/// 两个上游包的预设参数。默认直接透传，只有透明模式补一点点模糊。
@immutable
class CitroGlassStyle {
  final CitroGlassMaterial material;
  final CitroGlassVariant variant;
  final bool dark;
  final LiquidGlassSettings widgetSettings;
  final GlassQuality quality;
  final renderer.LiquidGlassSettings nativeSettings;
  final renderer.LiquidGlassAppearance nativeAppearance;

  const CitroGlassStyle({
    required this.material,
    required this.variant,
    required this.dark,
    required this.widgetSettings,
    required this.quality,
    required this.nativeSettings,
    required this.nativeAppearance,
  });

  /// 主题切换/每帧 build 都会调用；参数组合只有 2×2×2 种，缓存后不再
  /// 反复构造 LiquidGlassSettings 与 Appearance（全站 115 个玻璃面板）。
  static final Map<int, CitroGlassStyle> _cache = <int, CitroGlassStyle>{};

  factory CitroGlassStyle.of(
    CitroGlassMaterial material, {
    required bool dark,
    CitroGlassVariant variant = CitroGlassVariant.tinted,
  }) {
    final key = material.index * 4 + variant.index * 2 + (dark ? 1 : 0);
    return _cache.putIfAbsent(
      key,
      () => _create(material, dark: dark, variant: variant),
    );
  }

  static CitroGlassStyle _create(
    CitroGlassMaterial material, {
    required bool dark,
    required CitroGlassVariant variant,
  }) {
    switch (material) {
      case CitroGlassMaterial.clear:
        return CitroGlassStyle(
          material: material,
          variant: variant,
          dark: dark,
          widgetSettings: LiquidGlassSettings.ios27Clear,
          quality: GlassQuality.standard,
          nativeSettings: renderer.LiquidGlassSettings.ios27Clear(),
          nativeAppearance: const renderer.LiquidGlassAppearance.ios27Clear(),
        );
      case CitroGlassMaterial.regular:
        final clear = variant == CitroGlassVariant.transparent;
        if (clear) {
          return CitroGlassStyle(
            material: material,
            variant: variant,
            dark: dark,
            widgetSettings: _transparent(dark),
            quality: GlassQuality.standard,
            nativeSettings: renderer.LiquidGlassSettings.ios27Clear().copyWith(
              frost: 6,
              refractionAmount: 70,
              refractionHeight: 28,
              highlight: .8,
              dispersion: .03,
            ),
            nativeAppearance: renderer.LiquidGlassAppearance.ios27Clear()
                .copyWith(tint: _transparentTint(dark)),
          );
        }
        return CitroGlassStyle(
          material: material,
          variant: variant,
          dark: dark,
          widgetSettings: _regular(dark),
          quality: GlassQuality.standard,
          nativeSettings: renderer.LiquidGlassSettings.ios27Regular(
            brightness: Brightness.light,
          ),
          nativeAppearance: _regularAppearance(dark),
        );
    }
  }

  /// 透明模式只留一点磨砂：clear 预设本身 blur 仅 0.75，弹层会显得完全锐利。
  /// 这里刻意压暗玻璃本体、降低模糊、加厚折射，让背景是“被透镜弯折”，
  /// 而不是蒙一层白雾。
  static LiquidGlassSettings _transparent(bool dark) =>
      LiquidGlassSettings.ios27Clear.copyWith(
        blur: 6,
        glassColor: _transparentTint(dark),
        saturation: 1.12,
        thickness: 56,
        refractiveIndex: 1.40,
        bodyMode: GlassBodyMode.clear,
        frostOpacity: .08,
        rimLight: 1.0,
        rimShade: .28,
        rimShadeEnds: .36,
        whitenStrength: 0,
      );

  /// 浅色用淡白纱；深色用一层低透明黑，把玻璃本体压暗一点，
  /// 避免深色背景上整块玻璃发灰、发亮。
  static Color _transparentTint(bool dark) =>
      dark ? const Color(0x22000000) : const Color(0x14FFFFFF);

  static LiquidGlassSettings _regular(bool dark) {
    final base = LiquidGlassSettings.ios27Light;
    if (!dark) return base;
    return base.copyWith(
      // 直接叠一层低透明深灰，避免 53% 白底在深色背景上过亮。
      glassColor: const Color(0x40343A40),
      bodyMode: GlassBodyMode.clear,
      frostOpacity: 0.42,
      bodyShade: 0.04,
      whitenStrength: 0,
    );
  }

  static renderer.LiquidGlassAppearance _regularAppearance(bool dark) {
    return renderer.LiquidGlassAppearance.ios27Regular(
      brightness: Brightness.light,
      tint: dark ? const Color(0x40343A40) : const Color(0x00007AFF),
    );
  }
}

/// 原生真折射引擎的可用性。
///
/// Android / iOS / macOS 由 Flutter GPU 开关决定；Windows 的 Flutter GPU
/// 只能靠启动参数，因此 Windows 使用 widgets 包的 standard 路径。
class CitroGlassEngine {
  const CitroGlassEngine._();

  /// 原生光学（Flutter GPU）画质最好。多个表面通过 [BackdropGroup] 共享
  /// 一次背景捕获，既保留折射/高光，又避免每块玻璃各自回读整屏。
  static const bool useNativeOptics = true;

  static bool get supportsNativeOptics =>
      useNativeOptics &&
      !kIsWeb &&
      ui.ImageFilter.isShaderFilterSupported &&
      (defaultTargetPlatform == TargetPlatform.android ||
          defaultTargetPlatform == TargetPlatform.iOS ||
          defaultTargetPlatform == TargetPlatform.macOS);
}

/// 把一屏里大量小玻璃合并到同一个 [LiquidGlassLayer]：
/// 多个形状共用一次背景采样和一次几何 pass，但每个形状仍各自折射/高光。
/// 只用于同一明暗主题下的静态面板组，不要把动画中的元素放进来。
class CitroGlassGroup extends StatelessWidget {
  const CitroGlassGroup({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    // Windows/Linux/Web 没有 Flutter GPU，LiquidGlassLayer 会退化成 FakeGlass
    // 并在 Impeller 下触发 SetInheritedOpacity 断言（点开“我的”直接卡死）。
    // 桌面端不建共享层，让每块玻璃走 widgets 包的 BackdropFilter 路径。
    if (!CitroGlassEngine.supportsNativeOptics) return child;
    final brightness = Theme.of(context).brightness;
    return ValueListenableBuilder<CitroGlassVariant>(
      valueListenable: glassVariantNotifier,
      builder: (context, variant, _) {
        final style = CitroGlassStyle.of(
          CitroGlassMaterial.regular,
          dark: brightness == Brightness.dark,
          variant: variant,
        );
        return _GlassGroupMarker(
          child: renderer.LiquidGlassLayer(
            settings: style.nativeSettings,
            defaultAppearance: style.nativeAppearance,
            // 共享 BackdropGroup 在页面过度滚动时会把窗外区域采成黑色；
            // 这里仍共用同一层几何，但每块玻璃各自捕获当前背景。
            useBackdropGroup: false,
            child: child,
          ),
        );
      },
    );
  }
}

/// 标记当前子树已有 [LiquidGlassLayer] 祖先，让 [CitroGlassSurface] 自动改走
/// `LiquidGlass.auto`，避免每块小玻璃都自建一个整屏 layer。
class _GlassGroupMarker extends InheritedWidget {
  const _GlassGroupMarker({required super.child});

  static bool of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<_GlassGroupMarker>() != null;

  @override
  bool updateShouldNotify(_GlassGroupMarker oldWidget) => false;
}

/// 一块玻璃表面。参数完全来自上游预设。
class CitroGlassSurface extends StatelessWidget {
  final Widget child;
  final BorderRadius borderRadius;
  final CitroGlassMaterial material;
  final EdgeInsetsGeometry? padding;
  final double? width;
  final double? height;

  /// 覆盖材质模糊半径（逻辑像素 sigma，`null` = 用上游预设）。
  final double? blurSigma;

  /// 覆盖渲染质量；小控件用 standard，大面板默认 standard。
  final GlassQuality? quality;

  /// 是否使用原生 Flutter GPU 光学。默认 true；全屏玻璃面板在部分
  /// Android GPU 上单帧成本过高时，可退回 widgets 包的折射 shader。
  final bool nativeOptics;

  /// 玻璃着色（`null` = 用材质自己的颜色）。
  final Color? tint;

  /// 是否渲染到父级 [CitroGlassGroup] 的共享 layer。
  final bool grouped;

  /// 平板玻璃的填充不透明度系数（`1` = 默认观感）。
  ///
  /// 悬浮大面板（侧栏、「我的」抽屉）调低它，让背景一路连续地透上来，
  /// 面板读成同一张背景上的一层薄雾，而不是一块独立的白板。
  final double fillOpacity;

  const CitroGlassSurface({
    super.key,
    required this.child,
    this.borderRadius = const BorderRadius.all(Radius.circular(28)),
    this.material = CitroGlassMaterial.regular,
    this.padding,
    this.width,
    this.height,
    this.blurSigma,
    this.quality,
    this.tint,
    this.nativeOptics = true,
    this.grouped = false,
    this.fillOpacity = 1,
  });

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<CitroGlassVariant>(
      valueListenable: glassVariantNotifier,
      builder: (context, variant, _) => _buildSurface(context, variant),
    );
  }

  Widget _buildSurface(BuildContext context, CitroGlassVariant variant) {
    final style = CitroGlassStyle.of(
      material,
      dark: context.c.dark,
      variant: variant,
    );
    var settings = style.widgetSettings;
    if (variant == CitroGlassVariant.tinted && tint != null) {
      settings = settings.copyWith(glassColor: tint);
    }
    if (blurSigma != null) {
      settings = settings.copyWith(blur: blurSigma);
    }
    final top = math.max(borderRadius.topLeft.x, borderRadius.topRight.x);
    final bottom = math.max(
      borderRadius.bottomLeft.x,
      borderRadius.bottomRight.x,
    );
    final uniform =
        (top - bottom).abs() < .01 &&
        (borderRadius.topLeft.y - borderRadius.bottomLeft.y).abs() < .01;

    // 深色模式 + 滚动列表里，原生 Impeller 玻璃在滚动出视口边界后
    // 会拿不到 backdrop，整块变成不透明黑。退回 widgets 包的标准
    // shader（仍是实时折射/模糊），保证滚动时颜色稳定。
    final inScrollable = Scrollable.maybeOf(context) != null;
    if (inScrollable && context.c.dark) {
      // 深色滚动列表里给标准 shader 一点可见的雾面，避免整块玻璃
      // 完全透明、看起来像“没有卡片”。
      settings = settings.copyWith(
        glassColor: const Color(0x1FFFFFFF),
        blur: 8,
      );
    }
    final useNative =
        nativeOptics &&
        !(inScrollable && context.c.dark) &&
        CitroGlassEngine.supportsNativeOptics;

    // 桌面/Web：没有 Flutter GPU，上游包的 standard/minimal 路径内部仍然是
    // BackdropFilter（每帧回读整块背景），在 Windows 的 Impeller(OpenGL ES)
    // 上既慢，又会在 `SetInheritedOpacity` 上触发引擎断言后原生崩溃。
    // 这里直接改走纯矢量「平板玻璃」，不再采样背景。
    if (!CitroGlassEngine.supportsNativeOptics) {
      return _CitroFlatGlass(
        borderRadius: borderRadius,
        material: material,
        variant: variant,
        dark: context.c.dark,
        padding: padding,
        width: width,
        height: height,
        tint: tint,
        fillOpacity: fillOpacity,
        child: child,
      );
    }

    if (useNative) {
      final native = blurSigma != null
          ? style.nativeSettings.copyWith(frost: blurSigma)
          : style.nativeSettings;
      final appearance = variant == CitroGlassVariant.tinted && tint != null
          ? style.nativeAppearance.copyWith(tint: tint)
          : style.nativeAppearance;
      final content = SizedBox(
        width: width,
        height: height,
        child: Padding(padding: padding ?? EdgeInsets.zero, child: child),
      );
      final shape = renderer.LiquidRoundedSuperellipse(
        borderRadius: uniform ? top : math.max(top, bottom),
      );
      if (grouped || _GlassGroupMarker.of(context)) {
        return renderer.LiquidGlass.auto(
          settings: native,
          appearance: appearance,
          useBackdropGroup: false,
          clipBehavior: Clip.antiAlias,
          shadows: const [],
          shape: shape,
          child: content,
        );
      }
      return renderer.LiquidGlass.withOwnLayer(
        settings: native,
        appearance: appearance,
        // 未分组页面没有 CitroBackground 提供的 BackdropGroup，必须让
        // 每块玻璃自己抓背景，否则会退化成一块不透明的 tint。
        useBackdropGroup: false,
        clipBehavior: Clip.antiAlias,
        // 上游预设不带外投影；内高光与轮廓由 shader 自己绘制。
        shadows: const [],
        // 原生引擎只有单一圆角，非对称圆角按上圆角近似。
        shape: shape,
        child: content,
      );
    }

    return GlassContainer(
      width: width,
      height: height,
      padding: padding,
      clipBehavior: Clip.antiAlias,
      quality: quality ?? style.quality,
      useOwnLayer: true,
      settings: settings,
      shape: uniform
          ? LiquidRoundedSuperellipse(borderRadius: top)
          : LiquidVerticalRoundedSuperellipse(
              topRadius: top,
              bottomRadius: bottom,
            ),
      child: child,
    );
  }
}

/// 桌面/Web 的「平板玻璃」：纯矢量绘制，不采样背景、不跑 fragment shader。
///
/// 视觉上仍是磨砂玻璃（半透明底色 + 斜向高光渐变 + 细描边 + 柔和外阴影），
/// 只是去掉了实时背景模糊——那一步在 Windows 的 Impeller(OpenGL ES) 上
/// 每帧回读整块背景，是卡顿与原生崩溃的来源。
class _CitroFlatGlass extends StatelessWidget {
  const _CitroFlatGlass({
    required this.child,
    required this.borderRadius,
    required this.material,
    required this.variant,
    required this.dark,
    this.padding,
    this.width,
    this.height,
    this.tint,
    this.fillOpacity = 1,
  });

  final Widget child;
  final BorderRadius borderRadius;
  final CitroGlassMaterial material;
  final CitroGlassVariant variant;
  final bool dark;
  final EdgeInsetsGeometry? padding;
  final double? width;
  final double? height;
  final Color? tint;
  final double fillOpacity;

  @override
  Widget build(BuildContext context) {
    final transparent = variant == CitroGlassVariant.transparent;
    final clear = material == CitroGlassMaterial.clear;
    final Color topBase;
    final Color bottomBase;
    if (dark) {
      topBase = clear
          ? const Color(0x802A3038)
          : transparent
          ? const Color(0xB3363D46)
          : const Color(0xF23A424C);
      bottomBase = clear
          ? const Color(0x661B2027)
          : transparent
          ? const Color(0x8C20262E)
          : const Color(0xE0222830);
    } else {
      // 浅色平板玻璃带一点冷灰本体。纯白填充+纯白描边在白色页面上会整块
      // 消失（横屏纯白底时就是这个现象），所以本体压一点点灰度、描边改用
      // 深色发丝线，玻璃在近白底色上也能读出边缘与体积。
      topBase = clear
          ? const Color(0x9AEDF1F7)
          : transparent
          ? const Color(0xC4EDF0F6)
          : const Color(0xF4F0F3F8);
      bottomBase = clear
          ? const Color(0x6AE3E8F0)
          : transparent
          ? const Color(0x8CE4E9F1)
          : const Color(0xE2E9EDF3);
    }
    // 上游 `tint` 只在「色调」模式下用来给玻璃着色。
    final Color top = tint == null
        ? topBase
        : Color.alphaBlend(tint!.withValues(alpha: .34), topBase);
    final Color bottom = tint == null
        ? bottomBase
        : Color.alphaBlend(tint!.withValues(alpha: .22), bottomBase);
    final double fade = fillOpacity.clamp(0.0, 1.0);
    final Color topFill = fade >= 1 ? top : top.withValues(alpha: top.a * fade);
    final Color bottomFill = fade >= 1
        ? bottom
        : bottom.withValues(alpha: bottom.a * fade);
    final Color border = dark
        ? const Color(0x2EFFFFFF)
        : const Color(0x1A1B2430);
    return Container(
      width: width,
      height: height,
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        borderRadius: borderRadius,
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [topFill, bottomFill],
        ),
        border: Border.all(color: border, width: 1),
        boxShadow: [
          BoxShadow(
            color: dark ? const Color(0x40000000) : const Color(0x1C0F172A),
            blurRadius: 24,
            offset: const Offset(0, 10),
          ),
        ],
      ),
      child: padding == null ? child : Padding(padding: padding!, child: child),
    );
  }
}

/// 分段控件的一段。[label] 与 [icon] 至少给一个；[selectedIcon] 用于切换
/// 图标着色（桌面端由控件自己按选中态挑选，原生端交给上游控件）。
@immutable
class CitroSegment {
  const CitroSegment({
    this.label,
    this.icon,
    this.selectedIcon,
    this.semanticLabel,
    this.tooltip,
  });

  final String? label;
  final Widget? icon;
  final Widget? selectedIcon;
  final String? semanticLabel;
  final String? tooltip;
}

/// 分段控件：有原生光学时用上游 iOS 27 玻璃分段控件，
/// 桌面/Web 用平板玻璃版本（同样的胶囊指示条，只是不采样背景）。
class CitroSegmentedControl extends StatelessWidget {
  const CitroSegmentedControl({
    super.key,
    required this.segments,
    required this.selectedIndex,
    required this.onSelected,
    required this.indicatorColor,
    this.height = 44,
    this.padding = const EdgeInsets.all(3),
    this.selectedTextStyle,
    this.unselectedTextStyle,
    this.indicatorSettings,
    this.settings,
    this.indicatorJelly,
    this.indicatorPinchStrength = .4,
    this.indicatorExpansion = const EdgeInsets.symmetric(
      horizontal: 12,
      vertical: 8,
    ),
    this.quality = GlassQuality.premium,
    this.width,
  });

  final List<CitroSegment> segments;
  final int selectedIndex;
  final ValueChanged<int> onSelected;
  final Color indicatorColor;
  final double height;
  final EdgeInsetsGeometry padding;
  final TextStyle? selectedTextStyle;
  final TextStyle? unselectedTextStyle;
  final LiquidGlassSettings? indicatorSettings;
  final LiquidGlassSettings? settings;
  final IndicatorJellyPhysics? indicatorJelly;
  final double indicatorPinchStrength;
  final EdgeInsetsGeometry indicatorExpansion;
  final GlassQuality quality;
  final double? width;

  @override
  Widget build(BuildContext context) {
    if (CitroGlassEngine.supportsNativeOptics) {
      return GlassSegmentedControl(
        segments: [
          for (var i = 0; i < segments.length; i++)
            GlassSegment(
              label: segments[i].label,
              icon: i == selectedIndex
                  ? segments[i].selectedIcon ?? segments[i].icon
                  : segments[i].icon,
              semanticLabel: segments[i].semanticLabel ?? segments[i].label,
              tooltip: segments[i].tooltip,
            ),
        ],
        selectedIndex: selectedIndex,
        onSegmentSelected: onSelected,
        height: height,
        borderRadius: 999,
        indicatorBorderRadius: 999,
        padding: padding,
        indicatorColor: indicatorColor,
        selectedTextStyle: selectedTextStyle,
        unselectedTextStyle: unselectedTextStyle,
        indicatorJelly: indicatorJelly,
        indicatorPinchStrength: indicatorPinchStrength,
        indicatorExpansion: indicatorExpansion,
        indicatorSettings: indicatorSettings,
        settings: settings,
        useOwnLayer: true,
        quality: quality,
      );
    }

    final colors = context.c;
    final radius = BorderRadius.circular(999);
    return SizedBox(
      width: width,
      height: height,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: colors.dark
              ? const Color(0x3DFFFFFF)
              : const Color(0x16000000),
          borderRadius: radius,
          border: Border.all(
            color: colors.dark
                ? const Color(0x29FFFFFF)
                : const Color(0x8CFFFFFF),
            width: 1,
          ),
        ),
        child: Padding(
          padding: padding,
          child: LayoutBuilder(
            builder: (context, constraints) {
              final slot = constraints.maxWidth / segments.length;
              return Stack(
                clipBehavior: Clip.none,
                children: [
                  AnimatedPositioned(
                    duration: const Duration(milliseconds: 220),
                    curve: Curves.easeOutCubic,
                    left: slot * selectedIndex,
                    top: 0,
                    bottom: 0,
                    width: slot,
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        color: indicatorColor,
                        borderRadius: radius,
                        boxShadow: const [
                          BoxShadow(
                            color: Color(0x1F000000),
                            blurRadius: 10,
                            offset: Offset(0, 4),
                          ),
                        ],
                      ),
                    ),
                  ),
                  Row(
                    children: [
                      for (var i = 0; i < segments.length; i++)
                        Expanded(
                          child: Semantics(
                            button: true,
                            selected: i == selectedIndex,
                            label:
                                segments[i].semanticLabel ?? segments[i].label,
                            child: GestureDetector(
                              behavior: HitTestBehavior.opaque,
                              onTap: () => onSelected(i),
                              child: Center(child: _segmentChild(i)),
                            ),
                          ),
                        ),
                    ],
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }

  Widget _segmentChild(int index) {
    final segment = segments[index];
    final selected = index == selectedIndex;
    final icon = segment.icon;
    if (icon != null) {
      return selected ? segment.selectedIcon ?? icon : icon;
    }
    return Text(
      segment.label ?? '',
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: selected ? selectedTextStyle : unselectedTextStyle,
    );
  }
}
