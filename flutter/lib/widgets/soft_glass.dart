/// 按钮玻璃：liquid_glass_widgets 的 iOS 27 玻璃本体 + 按压形变。
///
/// 全站「只要有交互就算按钮」的控件（按钮、圆形图标按钮、胶囊、搜索框、输入栏）
/// 都走 [CitroSoftGlass]，玻璃本体与社区动态卡上那个「举报」入口完全同一套：
/// `AdaptiveGlass`（[GlassQuality.standard] 的轻量着色器）+ 按下陷进去、松手弹回。
///
/// 分工：
/// - 面板、标签栏这类「看得久」的表面继续走 [CitroGlass]（上游 iOS 27 预设）；
/// - 按钮这类「要按」的控件走这里。
///
/// 弹窗里（[CitroPopupScope]）玻璃不出现在浮层上：按钮退化成「着色 + 发丝边」
/// 的实心片（不读背景），圆角与尺寸完全一致。
library;

import 'package:liquid_glass_easy/liquid_glass_easy.dart';
import 'package:liquid_glass_widgets/liquid_glass_widgets.dart' as glassui;
import 'package:material_ui/material_ui.dart';

import '../theme/app_theme.dart';
import '../theme/glass.dart';
import '../theme/motion.dart';
import '../theme/tokens.dart';
import 'press_marker.dart';

/// 会随手指形变的玻璃表面（全站按钮的统一玻璃底）。
class CitroSoftGlass extends StatelessWidget {
  const CitroSoftGlass({
    super.key,
    required this.child,
    this.borderRadius = const BorderRadius.all(Radius.circular(28)),
    this.padding,
    this.width,
    this.height,
    this.tint,
    this.keepTint = false,
    this.scope = CitroGlassScope.control,
    this.refraction = false,
    this.frost = 0,
    this.selfPress = true,
    this.colors,
  });

  final Widget child;
  final BorderRadius borderRadius;
  final EdgeInsetsGeometry? padding;
  final double? width;
  final double? height;

  /// 状态色（激活 / 选中 / 危险）。
  ///
  /// 按钮一律**不灌色**：玻璃本体保持透明，状态只走一圈同色描边；只有
  /// [keepTint] 的表面才真的把颜色灌进玻璃。
  final Color? tint;

  /// 保留 [tint] 的灌色（卡片、面板、图片上的遮罩按钮这类「需要底色」的表面）。
  final bool keepTint;

  /// 玻璃作用域；`null` = 内容层（实心）。
  final CitroGlassScope? scope;

  /// 是否要真折射（上游 premium 着色器）。默认 `false`：按钮一律 standard。
  final bool refraction;

  /// 玻璃的模糊半径（高斯 sigma）。`0` = 用上游默认（5）。
  final double frost;

  /// 是否自带按压形变。
  ///
  /// 卡片这类「按下由外层 [Pressable] / 倾斜负责」的表面关掉：不可点的卡片
  /// （社区动态卡）一旦自带形变，在列表里手指一碰就缩，滚动时整页跟着抽。
  final bool selfPress;

  /// 直接给颜色，绕开 `context.c`（听隅这类没有 CitroSkin 扩展的子树用）。
  final CitroColors? colors;

  /// 默认按钮（透明、blur 5、圆角 28）占全站绝大多数。`LiquidGlassSettings`
  /// 与 shape 做了值相等比较，缓存同值实例避免每次 rebuild 都构造新对象、
  /// 让 LightweightLiquidGlass 的 render object 误判配置变化而重绘。
  static final Map<(int, double), glassui.LiquidGlassSettings> _settingsCache =
      {};
  static final Map<double, glassui.LiquidRoundedSuperellipse> _shapeCache = {};

  static glassui.LiquidGlassSettings _settingsFor(Color color, double blur) {
    final key = (color.toARGB32(), blur);
    final cached = _settingsCache[key];
    if (cached != null) return cached;
    if (_settingsCache.length >= 128) _settingsCache.clear();
    final settings = glassui.LiquidGlassSettings(
      glassColor: color,
      bodyMode: glassui.GlassBodyMode.clear,
      blur: blur,
    );
    _settingsCache[key] = settings;
    return settings;
  }

  static glassui.LiquidRoundedSuperellipse _shapeFor(double radius) {
    final cached = _shapeCache[radius];
    if (cached != null) return cached;
    if (_shapeCache.length >= 128) _shapeCache.clear();
    final shape = glassui.LiquidRoundedSuperellipse(borderRadius: radius);
    _shapeCache[radius] = shape;
    return shape;
  }

  @override
  Widget build(BuildContext context) {
    final c = colors ?? context.c;
    // 弹窗 / 内容层：玻璃不出现在浮层上，按钮退化成不读背景的实心片。
    final allowed = citroGlassAllowed(context, scope);
    // 全站按钮一律**无着色透明玻璃**（与社区「举报」入口同一套）：玻璃本体
    // 只读背后的实时画面，靠亮边与折射读出体积，不往里灌任何颜色。
    // 状态色（激活、危险）不灌色，改成同色描边，状态照样读得出来。
    final raw = tint;
    final tintColor = (raw != null && keepTint) ? raw : Colors.transparent;
    final ring = (raw != null && !keepTint && raw.a > 0)
        ? raw.withValues(alpha: (raw.a * 2.4).clamp(0.0, .85).toDouble())
        : null;

    Widget content = padding == null
        ? child
        : Padding(padding: padding!, child: child);
    if (width != null || height != null) {
      content = SizedBox(width: width, height: height, child: content);
    }

    if (!allowed) {
      // 浮层里玻璃不出现：透明玻璃退化成一层中性表面色（不然按钮在弹窗里
      // 就完全没有底了），保留灌色的照旧用原色。
      final solid = tintColor.a > 0 ? tintColor : c.surface2;
      return DecoratedBox(
        decoration: ShapeDecoration(
          color: solid,
          shape: RoundedRectangleBorder(
            borderRadius: borderRadius,
            side: BorderSide(color: ring ?? c.line),
          ),
        ),
        child: content,
      );
    }

    // 玻璃本体与上游 GlassButton / GlassPullDownButton（社区「举报」入口）
    // 同一套：显式 settings + GlassBodyMode.clear 灌色。
    Widget glass = glassui.AdaptiveGlass(
      shape: _shapeFor(borderRadius.topLeft.x),
      settings: _settingsFor(tintColor, frost > 0 ? frost : 5),
      quality: refraction
          ? glassui.GlassQuality.premium
          : glassui.GlassQuality.standard,
      // 不给每块按钮单开一层合成层：信息流里一条动态有四五块玻璃，滚动时
      // 多一层就是多一次整屏合成。
      useOwnLayer: false,
      isInteractive: true,
      clipExpansion: const EdgeInsets.all(12),
      child: content,
    );

    // 玻璃在任何底上都要读得出轮廓：纯透明玻璃压在磨砂面板 / 纯色底上时，
    // 只靠模糊是看不出来的（CiCi 输入栏就是这样「消失」的）。这里统一给一圈
    // 发丝描边 + 一道内圈亮边；状态色仍然走它自己那圈描边。
    final edge = c.dark
        ? Colors.white.withValues(alpha: .18)
        : Colors.white.withValues(alpha: .6);
    glass = Stack(
      fit: StackFit.passthrough,
      children: [
        glass,
        Positioned.fill(
          child: IgnorePointer(
            child: DecoratedBox(
              decoration: ShapeDecoration(
                shape: RoundedRectangleBorder(
                  borderRadius: borderRadius,
                  side: BorderSide(
                    color: ring ?? c.line,
                    width: ring != null ? 1.2 : 1,
                  ),
                ),
              ),
            ),
          ),
        ),
        Positioned.fill(
          child: IgnorePointer(
            child: Padding(
              padding: const EdgeInsets.all(1),
              child: DecoratedBox(
                decoration: ShapeDecoration(
                  shape: RoundedRectangleBorder(
                    borderRadius: borderRadius,
                    side: BorderSide(color: edge),
                  ),
                ),
              ),
            ),
          ),
        ),
      ],
    );

    // 更深层的玻璃保留自己的按压反馈（卡片里的按钮不被外层吃掉）。
    glass = CitroPressInner(child: glass);

    // 系统开了「减弱动态效果」：按压形变整套关掉，只留玻璃本体。
    if (CitroMotion.reduced(context)) return glass;
    // 卡片这类表面：按压由外层 Pressable / 倾斜负责，这里不自带形变。
    if (!selfPress) return glass;
    // 外层 Pressable 自己已经在缩放了：不再叠一层，避免按下去缩得太狠。
    final outer = CitroPressScope.of(context);
    if (outer != null &&
        outer.outerScale != 1 &&
        !CitroPressInner.of(context)) {
      return glass;
    }
    return _PressScale(scale: .97, child: glass);
  }
}

/// 玻璃按钮的按压反馈：按下陷进去、松手弹回。
///
/// 用 `Listener`（原始指针）而不是手势识别器：它不参与手势竞技场，滚动列表、
/// 长按录音这类父级手势一个都不会被它抢走。
class _PressScale extends StatefulWidget {
  const _PressScale({required this.child, this.scale = .97});

  final Widget child;
  final double scale;

  @override
  State<_PressScale> createState() => _PressScaleState();
}

class _PressScaleState extends State<_PressScale> {
  bool _down = false;

  void _set(bool down) {
    if (_down == down || !mounted) return;
    setState(() => _down = down);
  }

  @override
  Widget build(BuildContext context) {
    return Listener(
      behavior: HitTestBehavior.deferToChild,
      onPointerDown: (_) => _set(true),
      onPointerUp: (_) => _set(false),
      onPointerCancel: (_) => _set(false),
      child: AnimatedScale(
        scale: _down ? widget.scale : 1,
        duration: const Duration(milliseconds: 150),
        curve: Curves.easeOutCubic,
        child: widget.child,
      ),
    );
  }
}

/// 底部导航条同款玻璃的样式：和 [CitroLiftedNav] 的 `LiquidGlassStyle` 完全
/// 一套（着色 / 饱和 / 模糊 / 折射 / 阴影 / 连续圆角）。
///
/// 给需要「和底部导航是同一块玻璃」的表面用。
LiquidGlassStyle citroNavGlassStyle({
  required bool dark,
  required double cornerRadius,
}) => LiquidGlassStyle(
  shape: LiquidGlassShape(
    cornerStyle: LiquidGlassCornerStyle.continuousRoundedRectangle,
    cornerRadius: cornerRadius,
  ),
  specular: LiquidGlassLight.specular(),
  color: dark ? const Color(0x8C1C1C1F) : const Color(0xADFFFFFF),
  saturation: dark ? 1.2 : 2,
  blur: 2.5,
  refractionIndex: 1.2,
  refractionWidth: 16,
  shadow: const LiquidGlassShadow(blur: 24, opacity: .12),
);

/// 导航条同款玻璃的表面（不形变）：给需要「和底部导航看起来是同一块玻璃」
/// 的表面用。
class CitroNavGlass extends StatelessWidget {
  const CitroNavGlass({
    super.key,
    required this.child,
    this.borderRadius = const BorderRadius.all(Radius.circular(28)),
    this.padding,
    this.width,
    this.height,
  });

  final Widget child;
  final BorderRadius borderRadius;
  final EdgeInsetsGeometry? padding;
  final double? width;
  final double? height;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    Widget lens = LiquidGlassLens(
      style: citroNavGlassStyle(
        dark: c.dark,
        cornerRadius: borderRadius.topLeft.x,
      ),
      child: padding == null ? child : Padding(padding: padding!, child: child),
    );
    if (width != null || height != null) {
      lens = SizedBox(width: width, height: height, child: lens);
    }
    return lens;
  }
}

/// Material 按钮的玻璃层：挂在 [ButtonStyle.backgroundBuilder] 上，给
/// TextButton / FilledButton / OutlinedButton / ElevatedButton 统一加上
/// 无着色透明玻璃底（亮边 + 折射 + 按压反馈）。
///
/// 走主题而不是逐个改调用点：全站几十处 Material 按钮一次到位，调用点自己传的
/// 背景色仍然生效 —— 玻璃层是透明的，盖在按钮自己的颜色上面。
Widget citroGlassButtonLayer(BuildContext context, Widget? child) {
  return Stack(
    fit: StackFit.passthrough,
    children: [
      // 玻璃层只是背景，不参与语义树：按钮自己的 Semantics 已经把「按钮 + 文案」
      // 报出去了，再让一层会在语义刷新时踩到「子节点还在排版」的框架断言。
      Positioned.fill(
        child: ExcludeSemantics(
          child: CitroSoftGlass(
            // 按钮是 StadiumBorder（胶囊），这里给一个超大圆角，形状会在绘制时被
            // 夹到短边的一半，正好是胶囊 —— 不用为了拿高度去包一层 LayoutBuilder
            // （它在语义刷新时会让子节点「还在排版」，直接触发框架断言）。
            borderRadius: BorderRadius.circular(999),
            scope: CitroGlassScope.control,
            child: const SizedBox.expand(),
          ),
        ),
      ),
      ?child,
    ],
  );
}
