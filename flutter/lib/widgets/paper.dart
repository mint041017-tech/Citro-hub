import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:liquid_glass_easy/liquid_glass_easy.dart';
import 'package:liquid_glass_widgets/liquid_glass_widgets.dart'
    show GlassQuality;

import '../services/platform.dart' as platform;
import '../theme/app_theme.dart';
import '../theme/day_cycle.dart';
import '../theme/glass.dart';
import '../theme/motion.dart';
import '../theme/native.dart';
import '../theme/tokens.dart';
import '../theme/glass_optics.dart';
import 'home_background.dart';
import 'press_marker.dart';
import 'sheen.dart';
import 'soft_glass.dart';
import 'winter_atmosphere.dart';
import 'tilt.dart';

/// 页面背景。纯色或极轻的垂直渐变，没有网格纸。
///
/// 默认是纯白 / 纯黑（主题底色）：二级页面、设置页都不套背景图。
/// 只有壳层与首页这类一级页面传 [backdrop]，才铺 12 张轮换背景图。
class CitroBackground extends StatelessWidget {
  final Widget child;
  final Color? color;
  final CitroTint? tint;
  final bool gradient;

  /// 是否铺背景图（12 张轮换 / 用户自定义图）。
  final bool backdrop;

  const CitroBackground({
    super.key,
    required this.child,
    this.color,
    this.tint,
    this.gradient = false,
    this.backdrop = false,
  });

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    // 不再在这里套 BackdropGroup：共享捕获只覆盖页面视口，过度滚动时
    // 玻璃会采到捕获范围外的黑色。每块玻璃各自捕获当前背景更稳。
    final plain = color == null && tint == null && !gradient;
    if (plain && backdrop) {
      // 一级页面：整页内容浮在背景图上；文字色由根主题按背景明暗实时取黑 / 白。
      return Stack(
        fit: StackFit.expand,
        children: [
          // RepaintBoundary + 登记到 CitroGlassOptics：桌面端玻璃捕获这一层
          // 当折射底图（见 theme/glass_optics.dart）。
          const CitroBackdropRegion(child: CitroAmbientBackground()),
          child,
        ],
      );
    }
    if (plain) {
      // 二级页面与设置页：纯白 / 纯黑，不套背景图。
      return ColoredBox(color: c.bg, child: child);
    }
    return _buildContent(context, c);
  }

  Widget _buildContent(BuildContext context, CitroColors c) {
    final base = color ?? (tint != null ? c.tint(tint!) : c.bg);
    if (!gradient) {
      return ColoredBox(color: base, child: child);
    }
    return DecoratedBox(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [base, Color.lerp(base, c.surface, .6)!],
        ),
      ),
      child: child,
    );
  }
}

/// 底部导航的底座：直接使用上游 iOS 27 regular 玻璃预设。
class CitroDock extends StatelessWidget {
  final double height;
  final double? width;
  final Widget child;

  const CitroDock({
    super.key,
    required this.height,
    this.width,
    required this.child,
  });

  @override
  Widget build(BuildContext context) {
    return CitroGlass(
      width: width,
      height: height,
      borderRadius: BorderRadius.circular(height / 2),
      scope: CitroGlassScope.tabBar,
      child: child,
    );
  }
}

/// 色场作用域：子树里的 `context.c` 换成以该色块为底的配色（见
/// [CitroFieldX.onField]）。卡片仍使用玻璃预设，色场只决定文字与强调色。
///
/// 用法：首页 / 计划给每个模块包一层不同的 [FieldTone]，模块自身代码不用改。
class CitroFieldScope extends StatelessWidget {
  final FieldTone tone;
  final Widget child;

  const CitroFieldScope({super.key, required this.tone, required this.child});

  /// 当前所在的色场（不在色场里为 null）。
  static FieldTone? toneOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<_FieldMarker>()?.tone;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final inner = context.c.onField(tone);
    return _FieldMarker(
      tone: tone,
      child: Theme(
        data: theme.copyWith(
          extensions: [
            for (final e in theme.extensions.values)
              if (e is! CitroSkin) e,
            CitroSkin(inner),
          ],
          iconTheme: theme.iconTheme.copyWith(color: inner.ink2),
          textSelectionTheme: theme.textSelectionTheme.copyWith(
            cursorColor: inner.accent,
          ),
        ),
        child: IconTheme.merge(
          data: IconThemeData(color: inner.ink2),
          child: DefaultTextStyle.merge(
            style: TextStyle(color: inner.ink),
            child: child,
          ),
        ),
      ),
    );
  }
}

class _FieldMarker extends InheritedWidget {
  final FieldTone tone;

  const _FieldMarker({required this.tone, required super.child});

  @override
  bool updateShouldNotify(_FieldMarker old) => old.tone != tone;
}

/// 卡片：大圆角 + 可选整卡按压。
///
/// 全站卡片是**同一块玻璃**：可点的、不可点的、社区动态卡、首页卡完全同一套
/// （之前只有可点卡片被当成「按钮」变成全透明玻璃，社区动态卡却还是实心面板）。
/// 卡片是看得久的表面：玻璃本体上压一层高不透明度的表面色，文字对比度不变，
/// 同时保留玻璃的亮边、折射和一点透感。处在弹窗里时退化成同色实心片。
class CitroCard extends StatelessWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;
  final EdgeInsetsGeometry? margin;
  final double radius;
  final VoidCallback? onTap;
  final VoidCallback? onLongPress;
  final Clip clip;

  /// 冬日氛围：是否在卡片上沿挂一层薄积雪（默认开启）。
  final bool snowCap;

  /// 是否带按压倾斜。信息流这类「一屏十几张卡」的列表可以关掉。
  final bool tilt;

  const CitroCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(16),
    this.margin,
    this.radius = 0,
    this.onTap,
    this.onLongPress,
    this.clip = Clip.none,
    this.tilt = true,
    this.snowCap = true,
  });

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final inField = CitroFieldScope.toneOf(context) != null;
    final r = radius == 0 ? (inField ? 26.0 : CitroColors.radii.card) : radius;
    final br = BorderRadius.circular(r);

    // 玻璃本体 + 一层高不透明度的表面色（c.sheet 本身不透明，再压到 .86 / .90）：
    // 卡片读起来是玻璃，但内容不会一眼看穿，文字对比度与实心卡片一致。
    Widget box = CitroSoftGlass(
      borderRadius: br,
      padding: padding,
      tint: c.sheet.withValues(alpha: c.dark ? .86 : .90),
      keepTint: true,
      // 不可点的卡片不能一碰就缩：按压反馈交给外层的 Pressable / 倾斜。
      selfPress: false,
      child: CitroFixedInk(
        child: clip == Clip.none
            ? child
            : ClipRRect(borderRadius: br, child: child),
      ),
    );
    // 卡片浮在背景上：投影画在玻璃后面（玻璃略透，影子正好垫在下面）。
    box = DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: br,
        boxShadow: CitroColors.shadows.card(c),
      ),
      child: box,
    );
    if (snowCap) {
      box = _withWinterSnow(box, r, padding);
    }
    if (onTap != null || onLongPress != null) {
      box = Pressable(
        onTap: onTap,
        onLongPress: onLongPress,
        scale: .98,
        borderRadius: br,
        child: box,
      );
    }
    // 卡片一律带按压倾斜：按下朝按压点倾倒，松手弹回。
    if (tilt) box = CitroTilt(child: box);
    if (margin != null) return Padding(padding: margin!, child: box);
    return box;
  }
}

/// 卡片上沿积雪：覆盖在圆角裁剪的顶端内侧，不占布局高度、不遮卡片内文。
Widget _withWinterSnow(
  Widget box,
  double radius,
  EdgeInsetsGeometry padding, [
  int salt = 0,
]) {
  // 注意不能用 hashCode 当随机种子：Dart hashCode 每次进程带随机盐，会导致测试/重绘间雪纹跳动。
  final p = padding.resolve(TextDirection.ltr);
  final numeric =
      radius * 13 + p.top * 7 + p.left * 3 + p.right * 5 + p.bottom * 11 + salt;
  return withWinterSnowCap(
    box,
    radius: radius,
    thickness: kWinterSnowCapThickness,
    seed: numeric.round().abs() % 89,
  );
}

/// 给一块圆角表面附着玻璃高光（顶部亮边 + 斜向薄亮）。
Widget _withSheen(Widget box, BorderRadius radius) => Stack(
  fit: StackFit.passthrough,
  children: [
    box,
    Positioned.fill(
      child: IgnorePointer(
        child: ExcludeSemantics(child: CitroSurfaceSheen(radius: radius)),
      ),
    ),
  ],
);

/// 实心卡片：用于明确不需要玻璃的页面（例如打卡长卷与首页打卡入口）。
class CitroSolidCard extends StatelessWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;
  final EdgeInsetsGeometry? margin;
  final double radius;
  final VoidCallback? onTap;
  final VoidCallback? onLongPress;
  final List<BoxShadow>? shadow;
  final Border? border;
  final Clip clip;
  final bool snowCap;

  const CitroSolidCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(16),
    this.margin,
    this.radius = 0,
    this.onTap,
    this.onLongPress,
    this.shadow,
    this.border,
    this.clip = Clip.none,
    this.snowCap = true,
  });

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final r = radius == 0 ? CitroColors.radii.card : radius;
    final br = BorderRadius.circular(r);
    Widget box = Container(
      padding: padding,
      decoration: BoxDecoration(
        color: c.surface,
        borderRadius: br,
        border: border ?? Border.all(color: c.line),
        boxShadow: shadow ?? CitroColors.shadows.card(c),
      ),
      // 卡片是固定颜色：背景变暗时上面的字不能跟着翻成白色。
      child: CitroFixedInk(
        child: clip == Clip.none
            ? child
            : ClipRRect(borderRadius: br, child: child),
      ),
    );
    box = _withSheen(box, br);
    if (snowCap) {
      box = _withWinterSnow(box, r, padding, 7);
    }
    if (onTap != null || onLongPress != null) {
      box = Pressable(
        onTap: onTap,
        onLongPress: onLongPress,
        scale: .98,
        borderRadius: br,
        child: box,
      );
    }
    box = CitroTilt(child: box);
    if (margin != null) return Padding(padding: margin!, child: box);
    return box;
  }
}

/// 玻璃面板：游戏结果、对话面板等独立表面。
///
/// 直接复用 [CitroGlass]，不叠加应用层 tint、描边或投影。
///
/// 玻璃只允许出现在 tab 栏 / 标签栏 / 控件：内容层和弹窗不传 [scope]，
/// 面板渲染成实心表面。
class CitroGlassPanel extends StatelessWidget {
  final Widget child;
  final BorderRadius borderRadius;
  final CitroGlassMaterial material;
  final EdgeInsetsGeometry? padding;
  final EdgeInsetsGeometry? margin;
  final double? width;
  final double? height;
  final GlassQuality? quality;
  final Color? tint;
  final double? blurSigma;

  /// 玻璃的作用域；`null` = 内容层（实心）。
  final CitroGlassScope? scope;

  /// 浅色模式把面板内的次级灰字压深一档；透明模式下再铺一层很薄的底色。
  /// 深色模式保持原样。
  final bool readableText;

  /// 透明模式浅色下再铺一层薄白底，给收件箱、CiCi 对话这类长文面板用。
  final bool whiteVeil;

  const CitroGlassPanel({
    super.key,
    required this.child,
    this.borderRadius = const BorderRadius.all(Radius.circular(24)),
    this.material = CitroGlassMaterial.regular,
    this.padding,
    this.margin,
    this.width,
    this.height,
    this.quality,
    this.tint,
    this.blurSigma,
    this.scope,
    this.readableText = false,
    this.whiteVeil = false,
  });

  @override
  Widget build(BuildContext context) {
    Widget content = child;
    if (readableText) {
      content = _ReadableTextScope(child: content);
    }
    if (whiteVeil) {
      content = CitroWhiteVeil(child: content);
    }
    // 只要有交互就算按钮：声明了控件作用域、或者被 [Pressable] 包着的玻璃，
    // 一律换成全站按钮那套**无着色透明玻璃**（与社区「举报」入口同一套）+
    // 软体按压。状态色不灌色，只走描边。
    final asButton =
        (scope == CitroGlassScope.control ||
            CitroPressScope.of(context) != null) &&
        !readableText &&
        !whiteVeil;
    if (asButton) {
      final button = CitroSoftGlass(
        borderRadius: borderRadius,
        padding: padding,
        width: width,
        height: height,
        tint: tint,
        scope: CitroGlassScope.control,
        child: content,
      );
      if (margin != null) return Padding(padding: margin!, child: button);
      return button;
    }
    Widget panel = CitroGlass(
      borderRadius: borderRadius,
      material: material,
      padding: padding,
      width: width,
      height: height,
      quality: quality,
      tint: tint,
      blurSigma: blurSigma,
      scope: scope,
      child: content,
    );
    if (margin != null) {
      return Padding(padding: margin!, child: panel);
    }
    return panel;
  }
}

/// 浅色玻璃面板内的文字可读性：把 `inkSoft` 换成更深的 `ink2`；
/// 透明模式再补一层很薄的页面底色，深色模式不变。
class _ReadableTextScope extends StatelessWidget {
  final Widget child;

  const _ReadableTextScope({required this.child});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final skin = theme.extension<CitroSkin>();
    if (skin == null || skin.colors.dark) return child;
    final colors = skin.colors.copyWith(inkSoft: skin.colors.ink);
    final readable = Theme(
      data: theme.copyWith(extensions: [CitroSkin(colors)]),
      child: child,
    );
    return ValueListenableBuilder<CitroGlassVariant>(
      valueListenable: glassVariantNotifier,
      builder: (context, variant, _) {
        if (variant != CitroGlassVariant.transparent) return readable;
        // 浅色透明模式只铺一层很薄的页面底色，压住背景图的碎细节。
        return ColoredBox(
          color: colors.bg.withValues(alpha: .42),
          child: readable,
        );
      },
    );
  }
}

/// 透明模式浅色下的薄白底。只提亮面板，不改文字色。
class CitroWhiteVeil extends StatelessWidget {
  final Widget child;

  const CitroWhiteVeil({super.key, required this.child});

  @override
  Widget build(BuildContext context) {
    final skin = Theme.of(context).extension<CitroSkin>();
    if (skin == null || skin.colors.dark) return child;
    return ValueListenableBuilder<CitroGlassVariant>(
      valueListenable: glassVariantNotifier,
      builder: (context, variant, _) {
        if (variant != CitroGlassVariant.transparent) return child;
        return ColoredBox(
          color: Colors.white.withValues(alpha: .22),
          child: child,
        );
      },
    );
  }
}

/// 玻璃圆形图标按钮：返回、关闭、扫码等浮动操作的统一基元。
///
/// 内容层渲染成实心圆钮（底色 + 发丝描边）；浮层里或显式传 [scope] 时才是玻璃。
class CitroGlassIconButton extends StatelessWidget {
  final Widget icon;
  final String label;
  final VoidCallback onTap;
  final double size;
  final GlassQuality? quality;
  final Color? tint;

  /// 保留 [tint] 的灌色：只给压在图片上的遮罩按钮用（透明玻璃 + 白图标在
  /// 亮图上读不出来）。其余按钮一律无着色透明玻璃。
  final bool keepTint;

  /// 不可用：整体半透明且不吃点击。
  final bool enabled;

  /// 玻璃的作用域；默认按控件处理（玻璃），传 `null` 强制实心。
  final CitroGlassScope? scope;

  const CitroGlassIconButton({
    super.key,
    required this.icon,
    required this.label,
    required this.onTap,
    this.size = AppSpacing.touch,
    this.quality,
    this.tint,
    this.keepTint = false,
    this.enabled = true,
    this.scope = CitroGlassScope.control,
  });

  @override
  Widget build(BuildContext context) {
    Widget btn = Semantics(
      button: true,
      enabled: enabled,
      label: label,
      child: Pressable(
        onTap: enabled ? onTap : null,
        // 按压反馈交给软体玻璃（按下陷进去、松手弹回），这里不再叠一层缩放。
        scale: 1,
        hoverLift: 0,
        hoverShadow: false,
        borderRadius: BorderRadius.circular(size / 2),
        child: CitroSoftGlass(
          width: size,
          height: size,
          borderRadius: BorderRadius.circular(size / 2),
          tint: tint,
          keepTint: keepTint,
          scope: scope,
          child: Center(child: icon),
        ),
      ),
    );
    if (!enabled) {
      btn = Opacity(opacity: .4, child: IgnorePointer(child: btn));
    }
    return Tooltip(message: label, child: btn);
  }
}

/// 胶囊按钮。主按钮是近黑（深色主题近白），品牌橙只做强调变体。
class CitroButton extends StatelessWidget {
  final String label;
  final Widget? icon;
  final Widget? trailing;
  final VoidCallback? onPressed;
  final CitroButtonStyle style;
  final double height;
  final double? width;
  final bool expanded;
  final bool busy;

  const CitroButton({
    super.key,
    required this.label,
    this.icon,
    this.trailing,
    required this.onPressed,
    this.style = CitroButtonStyle.primary,
    this.height = 48,
    this.width,
    this.expanded = false,
    this.busy = false,
  });

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    // 文字 / 图标色：着色玻璃是「一层薄薄的强调色」，字要用该色的深墨版，
    // 不能再用「实心色块上的反色」（那样在透明玻璃上读不清）。
    final Color fg = switch (style) {
      CitroButtonStyle.primary => c.accentInk,
      CitroButtonStyle.accent => c.accentInk,
      CitroButtonStyle.mint => c.mintInk,
      CitroButtonStyle.danger => c.danger,
      CitroButtonStyle.outline => c.ink,
      CitroButtonStyle.ghost => c.ink2,
      CitroButtonStyle.surface => c.ink,
    };
    final enabled = onPressed != null && !busy;
    final content = Row(
      mainAxisSize: MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        if (busy)
          SizedBox(
            width: 16,
            height: 16,
            child: CircularProgressIndicator(strokeWidth: 2, color: fg),
          )
        else if (icon != null)
          IconTheme(
            data: IconThemeData(color: fg, size: 18),
            child: icon!,
          ),
        if (busy || icon != null) const SizedBox(width: 8),
        Flexible(
          child: Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: context.body(
              size: CitroType.body,
              weight: CitroType.strong,
              color: fg,
            ),
          ),
        ),
        if (trailing != null) ...[const SizedBox(width: 8), trailing!],
      ],
    );
    final pill = BorderRadius.circular(CitroColors.radii.button);
    // 全站按钮一律**无着色透明玻璃**（与社区「举报」入口同一套）：七种样式
    // 不再靠灌色区分，主次只靠文字 / 图标的颜色读出来。
    Widget btn = Semantics(
      button: true,
      enabled: enabled,
      child: Pressable(
        onTap: enabled ? onPressed : null,
        // 按压反馈交给玻璃自己（按下陷进去、松手弹回），这里不再叠缩放。
        scale: 1,
        hoverLift: 1,
        borderRadius: pill,
        hoverShadow: false,
        child: CitroSoftGlass(
          height: height,
          width: width,
          padding: const EdgeInsets.symmetric(horizontal: 20),
          borderRadius: pill,
          scope: CitroGlassScope.control,
          child: Center(child: content),
        ),
      ),
    );
    if (expanded) btn = SizedBox(width: double.infinity, child: btn);
    if (!enabled) {
      btn = Opacity(
        opacity: .45,
        child: IgnorePointer(ignoring: true, child: btn),
      );
    }
    return btn;
  }
}

enum CitroButtonStyle { primary, accent, mint, danger, outline, ghost, surface }

/// 胶囊标签。中性为主，语义色只作小面积点缀。
class CitroChip extends StatelessWidget {
  final String text;
  final Widget? icon;
  final Color? color;
  final Color? background;
  final Color? borderColor;
  final EdgeInsets padding;
  final double size;
  final FontWeight weight;

  const CitroChip(
    this.text, {
    super.key,
    this.icon,
    this.color,
    this.background,
    this.borderColor,
    this.padding = const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
    this.size = CitroType.caption,
    this.weight = CitroType.medium,
  });

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Container(
      padding: padding,
      decoration: BoxDecoration(
        color: background ?? c.surface2,
        borderRadius: BorderRadius.circular(CitroColors.radii.chip),
        border: Border.all(color: borderColor ?? c.line),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null)
            IconTheme(
              data: IconThemeData(color: color ?? c.ink2, size: size + 3),
              child: icon!,
            ),
          if (icon != null) const SizedBox(width: 4),
          Text(
            text,
            style: context.body(
              size: size,
              weight: weight,
              color: color ?? c.ink2,
              height: 1.1,
            ),
          ),
        ],
      ),
    );
  }
}

/// 页面大标题：计划 / 游戏 / 社区共用，字号与首页打招呼一致。
class CitroPageTitle extends StatelessWidget {
  final String title;
  final String subtitle;

  const CitroPageTitle(this.title, this.subtitle, {super.key});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // iOS 大标题：34pt 粗体、字距收紧；副标题放在上方做「眉标」，
        // 像系统 App 的日期行，标题本身成为整页唯一的视觉重心。
        if (subtitle.isNotEmpty) ...[
          Text(
            subtitle,
            style: context.body(
              size: CitroType.meta,
              weight: CitroType.strong,
              color: c.inkSoft,
            ),
          ),
          const SizedBox(height: 2),
        ],
        Text(
          title,
          style: context.display(
            size: 34,
            color: c.ink,
            height: 1.15,
            letterSpacing: -0.8,
          ),
        ),
      ],
    );
  }
}

/// 分区标题：纯文字 + 可选右侧操作，没有荧光笔底纹和斜置短横。
class CitroSectionHeader extends StatelessWidget {
  final String title;
  final String? subtitle;
  final Widget? action;
  final EdgeInsetsGeometry padding;
  final double size;

  const CitroSectionHeader(
    this.title, {
    super.key,
    this.subtitle,
    this.action,
    this.padding = const EdgeInsets.symmetric(horizontal: 4),
    this.size = CitroType.title,
  });

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Padding(
      padding: padding,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: context.heading(
                    size: size + 2,
                    color: c.ink,
                    letterSpacing: -0.3,
                  ),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
                if (subtitle != null)
                  Text(
                    subtitle!,
                    style: context.body(size: CitroType.meta, color: c.inkSoft),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
              ],
            ),
          ),
          if (action != null) ...[const SizedBox(width: 8), action!],
        ],
      ),
    );
  }
}

/// 输入框：大圆角、无下划线、聚焦时品牌橙描边。
class CitroTextField extends StatelessWidget {
  final TextEditingController? controller;
  final String? hint;
  final Widget? prefix;
  final Widget? suffix;
  final int maxLines;
  final int? minLines;
  final bool obscure;
  final ValueChanged<String>? onChanged;
  final ValueChanged<String>? onSubmitted;
  final TextInputAction? textInputAction;
  final FocusNode? focusNode;
  final TextInputType? keyboardType;
  final TextStyle? style;
  final Color? fillColor;
  final List<TextInputFormatter>? inputFormatters;

  const CitroTextField({
    super.key,
    this.controller,
    this.hint,
    this.prefix,
    this.suffix,
    this.maxLines = 1,
    this.minLines,
    this.obscure = false,
    this.onChanged,
    this.onSubmitted,
    this.textInputAction,
    this.focusNode,
    this.keyboardType,
    this.style,
    this.fillColor,
    this.inputFormatters,
  });

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final border = OutlineInputBorder(
      borderRadius: BorderRadius.circular(CitroColors.radii.field),
      borderSide: BorderSide(color: c.line),
      gapPadding: 8,
    );
    return TextField(
      controller: controller,
      maxLines: maxLines,
      minLines: minLines,
      obscureText: obscure,
      onChanged: onChanged,
      onSubmitted: onSubmitted,
      textInputAction: textInputAction,
      focusNode: focusNode,
      keyboardType: keyboardType,
      inputFormatters: inputFormatters,
      style: style ?? context.body(size: CitroType.body, color: c.ink),
      decoration: InputDecoration(
        hintText: hint,
        hintStyle: context.body(size: CitroType.body, color: c.inkSoft),
        prefixIcon: prefix,
        suffixIcon: suffix,
        filled: true,
        fillColor: fillColor ?? c.surface2,
        contentPadding: const EdgeInsets.symmetric(
          horizontal: 16,
          vertical: 12,
        ),
        enabledBorder: border,
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(CitroColors.radii.field),
          borderSide: BorderSide(color: c.accent, width: 1.5),
          gapPadding: 8,
        ),
        border: border,
      ),
    );
  }
}

/// 指标块：小标签 + 大数字（等宽），用于营养/统计栅格。
class CitroStat extends StatelessWidget {
  final String label;
  final String value;
  final String? unit;
  final Color? color;
  final bool center;
  final double? labelSize;
  final double? valueSize;

  const CitroStat(
    this.label,
    this.value, {
    super.key,
    this.unit,
    this.color,
    this.center = true,
    this.labelSize,
    this.valueSize,
  });

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final valueColor = color ?? c.ink;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: center
          ? CrossAxisAlignment.center
          : CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: context.body(
            size: labelSize ?? CitroType.small,
            color: c.inkSoft,
            height: 1.1,
          ),
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
        const SizedBox(height: 2),
        Row(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.baseline,
          textBaseline: TextBaseline.alphabetic,
          children: [
            Text(
              value,
              style: context.hand(
                size: valueSize ?? CitroType.bodyLg,
                color: valueColor,
              ),
            ),
            if (unit != null) ...[
              const SizedBox(width: 1),
              Text(
                unit!,
                style: context.body(size: CitroType.small, color: c.inkSoft),
              ),
            ],
          ],
        ),
      ],
    );
  }
}

/// 贴纸相框：白色圆角/圆形底 + 虚线描边，nosh 的「sticker」符号。
///
/// 只用在照片/插画上（菜谱图、头像、相册），不做大面积容器。
class StickerFrame extends StatelessWidget {
  final Widget child;
  final double size;
  final double radius;
  final bool circle;
  final Color? color;
  final Color? dashColor;
  final double dashWidth;

  const StickerFrame({
    super.key,
    required this.child,
    this.size = 96,
    this.radius = 24,
    this.circle = false,
    this.color,
    this.dashColor,
    this.dashWidth = 1.6,
  });

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final br = circle
        ? BorderRadius.circular(size / 2)
        : BorderRadius.circular(radius);
    return Container(
      width: size,
      height: size,
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: color ?? c.surface,
        borderRadius: br,
        boxShadow: CitroColors.shadows.sm(c),
      ),
      child: CustomPaint(
        foregroundPainter: _DashPainter(
          color: dashColor ?? c.inkSoft.withAlpha(150),
          radius: br,
          width: dashWidth,
        ),
        child: ClipRRect(borderRadius: br, child: child),
      ),
    );
  }
}

class _DashPainter extends CustomPainter {
  final Color color;
  final BorderRadius radius;
  final double width;
  _DashPainter({
    required this.color,
    required this.radius,
    required this.width,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final rrect = radius.toRRect(Offset.zero & size);
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = width
      ..strokeCap = StrokeCap.round;
    final path = Path()..addRRect(rrect.deflate(width / 2));
    final metrics = path.computeMetrics();
    for (final m in metrics) {
      double d = 0;
      const dash = 5.0;
      const gap = 4.0;
      while (d < m.length) {
        canvas.drawPath(m.extractPath(d, math.min(d + dash, m.length)), paint);
        d += dash + gap;
      }
    }
  }

  @override
  bool shouldRepaint(covariant _DashPainter old) =>
      old.color != color || old.radius != radius || old.width != width;
}

/// 圆形头像 / 图标块。
class CitroAvatar extends StatelessWidget {
  final String? text;
  final Widget? child;
  final double size;
  final Color? color;

  const CitroAvatar({
    super.key,
    this.text,
    this.child,
    this.size = 40,
    this.color,
  });

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: color ?? c.surface2,
        shape: BoxShape.circle,
      ),
      child:
          child ??
          (text == null
              ? null
              : Text(
                  text!,
                  style: context.body(
                    size: size * .38,
                    weight: CitroType.strong,
                    color: c.ink2,
                  ),
                )),
    );
  }
}

/// 胶囊进度条。
class CitroProgressBar extends StatelessWidget {
  final double value;
  final double height;
  final Color? color;
  final Color? track;

  const CitroProgressBar({
    super.key,
    required this.value,
    this.height = 6,
    this.color,
    this.track,
  });

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final v = value.clamp(0.0, 1.0);
    final fill = color ?? c.accent;
    // 进度变化时平滑推进；填充做同色系渐变（尾部略深），比纯色条更有体积。
    return ClipRRect(
      borderRadius: BorderRadius.circular(height / 2),
      child: Stack(
        children: [
          Container(height: height, color: track ?? c.surface2),
          TweenAnimationBuilder<double>(
            tween: Tween(end: v),
            duration: CitroMotion.guard(context, CitroMotion.size),
            curve: CitroMotion.easeOut,
            builder: (context, t, _) => FractionallySizedBox(
              widthFactor: t,
              child: Container(
                height: height,
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(height / 2),
                  color: fill,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// 玻璃滑块（iOS 27 样式）：轨道是实心细条，滑钮静止时是一枚实心胶囊，
/// 手指按上去会**抬起**成一枚清透的玻璃镜片，拖着走时跟着加速度形变。
///
/// 用法与 Material `Slider` 一致，直接替换即可。组件自带轨道背景，不依赖
/// 外部玻璃作用域；桌面 / Web 上没有实时背景可折射，镜片退化成霜面。
class CitroGlassSlider extends StatelessWidget {
  final double value;
  final double min;
  final double max;
  final ValueChanged<double>? onChanged;
  final ValueChanged<double>? onChangeEnd;
  final int? divisions;
  final String? label;
  final Color? activeColor;
  final Color? inactiveColor;
  final double height;

  /// 直接给颜色，绕开 `context.c`（听隅这类没有 CitroSkin 扩展的子树用）。
  final CitroColors? colors;

  const CitroGlassSlider({
    super.key,
    required this.value,
    this.min = 0,
    this.max = 1,
    required this.onChanged,
    this.onChangeEnd,
    this.divisions,
    this.label,
    this.activeColor,
    this.inactiveColor,
    this.height = 34,
    this.colors,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final skin = theme.extension<CitroSkin>();
    final c =
        colors ??
        skin?.colors ??
        (theme.brightness == Brightness.dark
            ? CitroColors.darkColors
            : CitroColors.light);
    final slider = _slider(context, c);
    // 没有 CitroSkin 的子树（比如听隅自己的 Theme）补一层，否则玻璃读不到配色。
    if (skin != null) return slider;
    return Theme(
      data: theme.copyWith(extensions: [CitroSkin(c)]),
      child: slider,
    );
  }

  Widget _slider(BuildContext context, CitroColors c) {
    final active = activeColor ?? c.accent;
    final inactive =
        inactiveColor ?? c.line2.withValues(alpha: c.dark ? .55 : .45);
    final thumb = c.dark ? const Color(0xFFEFF1F5) : const Color(0xFFFFFFFF);
    // 上游的 iOS 27 滑块：静止时滑钮是一枚实心胶囊，手指按上去立刻**抬起**
    // 变成清透的玻璃镜片，拖着走时会跟着加速度被拉长压扁，松手回弹。
    // 组件自带轨道背景，宽度必须给死，所以用 LayoutBuilder 取可用宽度。
    return LayoutBuilder(
      builder: (context, constraints) {
        final width = constraints.hasBoundedWidth
            ? constraints.maxWidth
            : 320.0;
        return LiquidGlassSlider(
          value: value.clamp(min, max),
          onChanged: onChanged ?? (_) {},
          onChangeEnd: onChangeEnd,
          minimumValue: min,
          maximumValue: max,
          isContinuous: divisions == null,
          activeColor: active,
          inactiveColor: inactive,
          thumbColor: thumb,
          width: width,
          height: height,
        );
      },
    );
  }
}

/// 玻璃开关（iOS 27 样式）：滑钮静止时是一枚实心小胶囊，手指按上去立刻**抬起**
/// 成一枚更大的清透玻璃镜片并跟着手指 1:1 走；拖到边缘提前翻转，松手弹回。
///
/// 用法与 Material `Switch` / `CupertinoSwitch` 一致，直接替换即可。
class CitroSwitch extends StatelessWidget {
  final bool value;
  final ValueChanged<bool>? onChanged;
  final Color? activeColor;
  final double width;
  final double height;

  /// 直接给颜色，绕开 `context.c`（听隅这类没有 CitroSkin 扩展的子树用）。
  final CitroColors? colors;

  const CitroSwitch({
    super.key,
    required this.value,
    required this.onChanged,
    this.activeColor,
    this.width = 63,
    this.height = 28,
    this.colors,
  });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final skin = theme.extension<CitroSkin>();
    final c =
        colors ??
        skin?.colors ??
        (theme.brightness == Brightness.dark
            ? CitroColors.darkColors
            : CitroColors.light);
    final enabled = onChanged != null;
    final sw = LiquidGlassSwitch(
      value: value,
      onChanged: onChanged ?? (_) {},
      activeColor: activeColor ?? c.accent,
      inactiveColor: c.dark ? const Color(0x4C787880) : const Color(0x33787880),
      thumbColor: const Color(0xFFFFFFFF),
      width: width,
      height: height,
    );
    final out = enabled
        ? sw
        : Opacity(opacity: .45, child: IgnorePointer(child: sw));
    // 没有 CitroSkin 的子树补一层，否则玻璃读不到配色。
    if (skin != null || colors != null) return out;
    return Theme(
      data: theme.copyWith(extensions: [CitroSkin(c)]),
      child: out,
    );
  }
}

/// 发丝分隔线。
class CitroDivider extends StatelessWidget {
  final double height;
  final Color? color;
  final EdgeInsetsGeometry? margin;

  const CitroDivider({super.key, this.height = 1, this.color, this.margin});

  @override
  Widget build(BuildContext context) {
    return Container(
      height: height,
      margin: margin,
      color: color ?? context.c.line,
    );
  }
}

/// 通用图标：内联 SVG（1:1 复刻站点图标）。
class AppIcon extends StatelessWidget {
  final String svg;
  final double size;
  final Color? color;

  const AppIcon(this.svg, {super.key, this.size = 20, this.color});

  @override
  Widget build(BuildContext context) {
    // AppIcons.* 常量是裸 SVG 片段（多个 <path> 并列），不是完整文档。
    // 直接交给 SvgPicture.string 会因缺 <svg> 根节点解析失败、渲染成空白；
    // 全站多数调用点用 strokeSvg(...) 包好了，但漏包一处就静默丢一个图标
    // （屏幕共享整页、登录方式切换、勾选标记都踩过）。这里统一兜底：
    // 不是完整文档就按描边图标包一层，调用方不必记着 strokeSvg。
    final trimmed = svg.trimLeft();
    final source = trimmed.startsWith('<svg') ? svg : strokeSvg(trimmed);
    final iconColor = color ?? IconTheme.of(context).color ?? context.c.ink2;
    return SvgPicture.string(
      source,
      width: size,
      height: size,
      colorFilter: ColorFilter.mode(iconColor, BlendMode.srcIn),
    );
  }
}

String strokeSvg(String body, {double width = 2, String color = '#000000'}) =>
    '<svg viewBox="0 0 24 24" fill="none" stroke="$color" stroke-width="$width" '
    'stroke-linecap="round" stroke-linejoin="round">$body</svg>';

/// 实心图标（点赞后的小红心等），颜色由 [AppIcon] 的 color 统一着色。
String fillSvg(String body, {String color = '#000000'}) =>
    '<svg viewBox="0 0 24 24" fill="$color" stroke="none">$body</svg>';

/// 常用路径（来源 index.html）。
class AppIcons {
  static const home =
      '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 10v10h14V10"/>';
  static const games =
      '<path d="M6 12h4M8 10v4"/><circle cx="15.5" cy="10.5" r="1"/><circle cx="17.5" cy="13.5" r="1"/><rect x="2" y="6" width="20" height="12" rx="4"/>';
  static const users =
      '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>';
  static const user =
      '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>';
  static const phone =
      '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.2-1.2a2 2 0 0 1 2.1-.5c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2z"/>';
  static const mail =
      '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>';
  static const info =
      '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/>';
  static const arrowLeft = '<path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/>';
  static const arrowRight = '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>';
  static const arrowUpRight = '<path d="M7 17 17 7"/><path d="M8 7h9v9"/>';
  static const clock = '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>';
  static const calendar =
      '<path d="M8 3v3M16 3v3M3.5 9.5h17"/><rect x="3.5" y="5" width="17" height="16" rx="3.4"/><path d="M8.6 14.2l2.4 2.4 4.6-4.8"/>';
  static const search =
      '<circle cx="11" cy="11" r="8"/><path d="M21 21l-4.3-4.3"/>';
  static const plus = '<path d="M12 5v14M5 12h14"/>';
  static const minus = '<path d="M5 12h14"/>';
  static const close = '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>';
  static const maximize = '<rect x="5" y="5" width="14" height="14" rx="2.4"/>';
  static const restore =
      '<rect x="8" y="3.5" width="12.5" height="12.5" rx="2.2"/><path d="M3.5 8.5v9a2 2 0 0 0 2 2h9"/>';
  static const library =
      '<rect x="3" y="3" width="7.2" height="7.2" rx="1.8"/><rect x="13.8" y="3" width="7.2" height="7.2" rx="1.8"/><rect x="3" y="13.8" width="7.2" height="7.2" rx="1.8"/><rect x="13.8" y="13.8" width="7.2" height="7.2" rx="1.8"/>';
  static const download =
      '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>';
  static const edit =
      '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>';
  static const note =
      '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="13" y2="17"/>';
  static const logout =
      '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>';
  static const monitor =
      '<rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 21h8"/><path d="M12 18v3"/>';
  static const sun =
      '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>';
  static const moon =
      '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>';
  static const star =
      '<circle cx="12" cy="12" r="9"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/><circle cx="12" cy="12" r="2.2"/>';
  static const trophy =
      '<path d="M8 21h8"/><path d="M12 17v4"/><path d="M6 3h12v6a6 6 0 0 1-12 0z"/><path d="M18 5h2a2 2 0 0 1 0 6h-2"/><path d="M6 5H4a2 2 0 0 0 0 6h2"/>';
  static const refresh =
      '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>';
  static const location =
      '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>';
  static const bell =
      '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>';
  static const sparkle =
      '<path d="M12 3l1.9 5.8a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-1.9a2 2 0 0 0 1.3-1.3L12 3z"/>';
  static const wave =
      '<path d="M3 12h2M19 12h2"/><path d="M7 8v8M11 5v14M15 8v8"/>';

  static const trash =
      '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>';
  static const image =
      '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-7 7"/>';
  static const camera =
      '<path d="M4 7h3l2-2h6l2 2h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="4"/>';
  static const mic =
      '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><line x1="12" y1="18" x2="12" y2="21"/><line x1="9" y1="21" x2="15" y2="21"/>';

  static const heart =
      '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8z"/>';
  static const heartFilled =
      '<path d="M12 21.1 4.2 13.6a5.6 5.6 0 0 1 0-7.9 5.6 5.6 0 0 1 7.8 0 5.6 5.6 0 0 1 7.8 0 5.6 5.6 0 0 1 0 7.9z"/>';

  /// 社区：带一颗小爱心的对话框，比并排小人更贴合「社区」语义。
  static const community =
      '<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9.9 9.9 0 0 1-4.1-.9L3 20l1-4.3A8.4 8.4 0 0 1 3 11.5a8.4 8.4 0 0 1 9-8.4 8.4 8.4 0 0 1 9 8.4z"/><path d="M12 14.2s-2.8-1.6-2.8-3.3a1.7 1.7 0 0 1 2.8-1.4 1.7 1.7 0 0 1 2.8 1.4c0 1.7-2.8 3.3-2.8 3.3z"/>';
  static const comment =
      '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>';
  static const book =
      '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><path d="M9 7h7"/><path d="M9 11h5"/>';
  static const globe =
      '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18z"/>';
  static const cart =
      '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>';
  static const fork =
      '<path d="M3 2v7c0 1.1.9 2 2 2h0a2 2 0 0 0 2-2V2"/><path d="M5 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3zm0 0v7"/>';
  static const menu =
      '<path d="M4 5h16"/><path d="M4 12h16"/><path d="M4 19h9"/>';
  static const inbox =
      '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>';
  static const send =
      '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/>';
  static const eye =
      '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>';
  static const lock =
      '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>';
  static const chevronDown = '<path d="m6 9 6 6 6-6"/>';
  static const chevronLeft = '<path d="m15 18-6-6 6-6"/>';
  static const chevronRight = '<path d="m9 18 6-6-6-6"/>';
  static const qr =
      '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3z"/><path d="M21 14v.01M14 21v.01M21 21v.01"/>';
  static const scan =
      '<path d="M3 8V5a2 2 0 0 1 2-2h3"/><path d="M16 3h3a2 2 0 0 1 2 2v3"/><path d="M21 16v3a2 2 0 0 1-2 2h-3"/><path d="M8 21H5a2 2 0 0 1-2-2v-3"/><circle cx="12" cy="12" r="3"/>';
  static const wallet =
      '<path d="M3 7a2 2 0 0 1 2-2h13a1 1 0 0 1 1 1v2"/><path d="M3 7v11a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a1 1 0 0 0-1-1H5"/><path d="M17 13h.01"/>';
  static const trendUp =
      '<path d="M3 17 9.5 10.5l4 4L21 7"/><path d="M15 7h6v6"/>';
  static const flash = '<path d="M13 2 3 14h7l-1 8 10-12h-7l1-8z"/>';
  static const check = '<path d="M20 6 9 17l-5-5"/>';
  static const list =
      '<path d="M9 6h12M9 12h12M9 18h12"/><circle cx="4" cy="6" r="1.3"/><circle cx="4" cy="12" r="1.3"/><circle cx="4" cy="18" r="1.3"/>';
  static const board =
      '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16M15 4v16"/>';
  static const smile =
      '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>';
  static const flag = '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>';
  static const repeat =
      '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>';
  static const target =
      '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1"/>';
}

/// 点击缩放包装。
class Pressable extends StatefulWidget {
  final Widget child;
  final VoidCallback? onTap;
  final VoidCallback? onLongPress;
  final double scale;
  final BorderRadius? borderRadius;
  final Color? hoverColor;
  final Color? hoverOverlayColor;
  final double hoverLift;
  final bool? hoverShadow;

  const Pressable({
    super.key,
    required this.child,
    this.onTap,
    this.onLongPress,
    this.scale = .96,
    this.borderRadius,
    this.hoverColor,
    this.hoverOverlayColor,
    this.hoverLift = 2,
    this.hoverShadow,
  });

  @override
  State<Pressable> createState() => _PressableState();
}

class _PressableState extends State<Pressable> {
  bool _down = false;
  bool _hover = false;
  bool _focused = false;

  void _activate() => widget.onTap?.call();

  @override
  Widget build(BuildContext context) {
    final enabled = widget.onTap != null || widget.onLongPress != null;
    final c = context.c;
    final reduce = CitroMotion.reduced(context);
    // 告诉里面的玻璃「你在按钮里」：面板玻璃据此换成全站按钮那套无着色透明
    // 玻璃，软体玻璃据此不再叠自己的按压形变（这里已经在缩放了）。
    final marked = CitroPressScope(
      outerScale: widget.scale,
      child: widget.child,
    );
    // Windows 上鼠标悬停会连续触发大半径阴影重绘，是掉帧的主要来源之一。
    // 悬停阴影是一层「固定半径」的影子，只对它做透明度淡入淡出：
    // 模糊核不随帧变化，引擎可以缓存光栅；Windows 上再缩小半径。
    final cheapHover = !kIsWeb && platform.isWindows;
    final hoverShadow = widget.hoverShadow ?? true;
    final showShadow = _hover && !_down && !reduce;
    final lift = _hover && !_down && !reduce ? -widget.hoverLift : 0.0;
    final scale = _down && !reduce
        ? widget.scale
        : (_hover && !reduce ? 1.02 : (_focused && !reduce ? 1.02 : 1.0));
    return MouseRegion(
      cursor: enabled ? SystemMouseCursors.click : MouseCursor.defer,
      onEnter: (_) {
        if (enabled && !_hover) setState(() => _hover = true);
      },
      onExit: (_) {
        if (_hover) setState(() => _hover = false);
      },
      child: FocusableActionDetector(
        enabled: enabled,
        onShowFocusHighlight: (value) {
          if (_focused != value) setState(() => _focused = value);
        },
        shortcuts: const <ShortcutActivator, Intent>{
          SingleActivator(LogicalKeyboardKey.enter): ActivateIntent(),
          SingleActivator(LogicalKeyboardKey.space): ActivateIntent(),
        },
        actions: <Type, Action<Intent>>{
          ActivateIntent: CallbackAction<ActivateIntent>(
            onInvoke: (_) {
              _activate();
              return null;
            },
          ),
        },
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: widget.onTap,
          onLongPress: widget.onLongPress,
          onTapDown: (_) => setState(() => _down = true),
          onTapCancel: () => setState(() => _down = false),
          onTapUp: (_) => setState(() => _down = false),
          child: TweenAnimationBuilder<double>(
            // 悬停上浮：只重建一层 Transform（child 原样传入），不重绘卡片内容。
            tween: Tween(end: lift),
            duration: reduce ? Duration.zero : CitroMotion.press,
            curve: CitroMotion.easeOut,
            builder: (context, y, child) =>
                Transform.translate(offset: Offset(0, y), child: child),
            // passthrough：外层给的尺寸约束原样传给卡片——默认的 loose 会让
            // 卡片按内容收缩，栅格里的卡片就对不齐了。
            child: Stack(
              clipBehavior: Clip.none,
              fit: StackFit.passthrough,
              children: [
                if (_focused && enabled && widget.borderRadius != null)
                  Positioned.fill(
                    child: IgnorePointer(
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          borderRadius: widget.borderRadius,
                          border: Border.all(color: c.accent, width: 2),
                        ),
                      ),
                    ),
                  ),
                if (hoverShadow && widget.borderRadius != null)
                  Positioned.fill(
                    child: IgnorePointer(
                      child: AnimatedOpacity(
                        opacity: showShadow ? 1 : 0,
                        duration: reduce ? Duration.zero : CitroMotion.hover,
                        curve: CitroMotion.easeColor,
                        child: DecoratedBox(
                          decoration: BoxDecoration(
                            borderRadius: widget.borderRadius,
                            boxShadow: [
                              BoxShadow(
                                color: AppShadows.tone(c)
                                    .withAlpha(c.dark ? 0x66 : 0x2E),
                                blurRadius: cheapHover ? 12 : 22,
                                spreadRadius: -12,
                                offset: const Offset(0, 9),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                AnimatedScale(
                  scale: scale,
                  duration: reduce ? Duration.zero : CitroMotion.press,
                  curve: CitroMotion.easeOut,
                  child:
                      widget.hoverColor == null &&
                          widget.hoverOverlayColor == null
                      ? marked
                      : Stack(
                          fit: StackFit.passthrough,
                          children: [
                            if (widget.hoverColor != null)
                              Positioned.fill(
                                child: IgnorePointer(
                                  child: AnimatedOpacity(
                                    opacity: _hover ? 1 : 0,
                                    duration: CitroMotion.hover,
                                    curve: CitroMotion.easeColor,
                                    child: DecoratedBox(
                                      decoration: BoxDecoration(
                                        color: widget.hoverColor,
                                        borderRadius:
                                            widget.borderRadius ??
                                            BorderRadius.circular(16),
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            marked,
                            if (widget.hoverOverlayColor != null)
                              Positioned.fill(
                                child: IgnorePointer(
                                  child: AnimatedOpacity(
                                    opacity: _hover ? 1 : 0,
                                    duration: CitroMotion.hover,
                                    curve: CitroMotion.easeColor,
                                    child: DecoratedBox(
                                      decoration: BoxDecoration(
                                        color: widget.hoverOverlayColor,
                                        borderRadius:
                                            widget.borderRadius ??
                                            BorderRadius.circular(16),
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                          ],
                        ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class AppToast {
  static OverlayEntry? _entry;

  static void show(
    BuildContext context,
    String message, {
    Duration duration = const Duration(milliseconds: 1800),
  }) {
    final overlay = Overlay.of(context, rootOverlay: true);
    _entry?.remove();
    late final OverlayEntry entry;
    entry = OverlayEntry(
      builder: (ctx) => _ToastBubble(
        message: message,
        hold: duration,
        onDismissed: () {
          if (identical(_entry, entry)) _entry = null;
          if (entry.mounted) entry.remove();
        },
      ),
    );
    _entry = entry;
    overlay.insert(entry);
  }
}

class _ToastBubble extends StatefulWidget {
  const _ToastBubble({
    required this.message,
    required this.hold,
    required this.onDismissed,
  });

  final String message;
  final Duration hold;
  final VoidCallback onDismissed;

  @override
  State<_ToastBubble> createState() => _ToastBubbleState();
}

class _ToastBubbleState extends State<_ToastBubble>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: CitroMotion.toast,
    reverseDuration: CitroMotion.toastReverse,
  );
  late final Animation<double> _opacity = CurvedAnimation(
    parent: _controller,
    curve: CitroMotion.easeOut,
  );
  late final Animation<Offset> _offset = Tween<Offset>(
    begin: const Offset(0, -.18),
    end: Offset.zero,
  ).animate(_opacity);
  Timer? _holdTimer;

  @override
  void initState() {
    super.initState();
    _controller.forward();
    _holdTimer = Timer(widget.hold, _dismiss);
  }

  Future<void> _dismiss() async {
    if (!mounted) return;
    await _controller.reverse();
    if (mounted) widget.onDismissed();
  }

  @override
  void dispose() {
    _holdTimer?.cancel();
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final reduce = CitroMotion.reduced(context);
    // 全局轻提示统一显示在屏幕上方（键盘弹出时不会被遮）。
    return Positioned(
      left: 24,
      right: 24,
      top: MediaQuery.paddingOf(context).top + 88,
      child: Center(
        child: FadeTransition(
          opacity: _opacity,
          child: SlideTransition(
            position: reduce
                ? const AlwaysStoppedAnimation(Offset.zero)
                : _offset,
            child: Material(
              color: Colors.transparent,
              child: Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 10,
                ),
                decoration: BoxDecoration(
                  color: c.ink.withAlpha(240),
                  borderRadius: BorderRadius.circular(999),
                  boxShadow: CitroColors.shadows.card(c),
                ),
                child: Text(
                  widget.message,
                  style: context.body(size: CitroType.meta, color: c.bg),
                  textAlign: TextAlign.center,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

Future<void> copyText(
  String text, {
  BuildContext? context,
  String tip = '已复制',
}) async {
  await Clipboard.setData(ClipboardData(text: text));
  if (context != null && context.mounted) AppToast.show(context, tip);
}
