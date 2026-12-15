import 'dart:math' as math;

import 'package:liquid_glass_easy/liquid_glass_easy.dart';
import 'package:material_ui/material_ui.dart';

import '../state/app_state.dart';
import '../theme/app_theme.dart';
import '../theme/motion.dart';
import '../theme/tokens.dart';
import 'motion_widgets.dart';
import 'paper.dart';

/// 底部导航的显隐：页面向下滚收起，向上滚放出来。
///
/// 全局只有一个：底部导航只有一条，页面栈里任何一层滚动都驱动它。
final ValueNotifier<bool> citroNavVisible = ValueNotifier(true);

/// 挂在页面栈外面：监听里面所有滚动视图的方向，驱动 [citroNavVisible]。
class CitroNavScrollHost extends StatelessWidget {
  const CitroNavScrollHost({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return NotificationListener<ScrollNotification>(
      onNotification: _onNavScroll,
      child: child,
    );
  }
}

double _navScrollAcc = 0;

bool _onNavScroll(ScrollNotification n) {
  if (n is! ScrollUpdateNotification) return false;
  // 只认纵向滚动：横向的胶囊行、轮播也会发通知，不能让它们收起导航。
  if (n.metrics.axis != Axis.vertical) return false;
  final delta = n.scrollDelta ?? 0;
  if (delta == 0) return false;
  // 滚到顶：一定放出来。
  if (n.metrics.pixels <= 4) {
    if (!citroNavVisible.value) citroNavVisible.value = true;
    _navScrollAcc = 0;
    return false;
  }
  // 向下滚（像素增加）累计 28px 才收起，向上滚 10px 就放出来；方向一变就
  // 重新累计 —— 手指在原地抖一下不会让导航条来回闪。
  if (delta > 0) {
    _navScrollAcc = _navScrollAcc < 0 ? delta : _navScrollAcc + delta;
    if (_navScrollAcc > 28) {
      if (citroNavVisible.value) citroNavVisible.value = false;
      _navScrollAcc = 0;
    }
  } else {
    _navScrollAcc = _navScrollAcc > 0 ? delta : _navScrollAcc + delta;
    if (_navScrollAcc < -10) {
      if (!citroNavVisible.value) citroNavVisible.value = true;
      _navScrollAcc = 0;
    }
  }
  return false;
}

/// 导航的一格：标签 + 按图层给色 / 给尺寸的图标。
///
/// 图标是 builder 而不是成品 widget：抬起镜片盖在某一格上时，镜片里那一层
/// 会用更大的尺寸重画同一枚图标（`size` 变大），成品 widget 就没法跟着变。
///
/// [underGlass] 说明这一层是不是「镜片里」的那一层：同一个格子会被画两遍
/// （镜片内 / 镜片外），需要挂 key 定位的调用方只给镜片外那一层挂，避免
/// `find.byKey` 命中两个。
class CitroNavItem {
  final String label;
  final Widget Function(
    BuildContext context,
    Color color,
    double size,
    bool underGlass,
  )
  icon;

  const CitroNavItem({required this.label, required this.icon});
}

/// 抬起镜片式导航条：liquid_glass_easy 的 [LiquidGlassTabBar]。
///
/// 和旧的「纯色滑动胶囊」相比，差别都在按下之后：
/// - 手指按到哪一格，镜片立刻从当前格**抬起**（变宽变高、变成真折射的玻璃），
///   直接朝手指那一格飞过去；
/// - 飞行途中镜片会被速度拉长、压扁，落位时弹一下；
/// - 镜片盖着的图标 / 文字会放大一档，读起来是「镜片在放大」而不是「换了个色」；
/// - 整条胶囊在镜片抬起期间会轻微外扩（swell）；
/// - 手指不离开直接在格子间滑动，镜片会跟着手指走（scrub）。
///
/// 平台：原生光学可用（Android / iOS）时是真正的玻璃折射镜片；Skia / 桌面
/// 没有实时背景可读，自动退回单镜片胶囊 + 滑动高亮，形变与放大不生效。
/// 右侧的浮动入口（[action]）走 [LiquidGlassTabBarAction]，自带软体形变。
class CitroLiftedNav extends StatelessWidget {
  final int index;
  final ValueChanged<int> onChanged;
  final List<CitroNavItem> items;
  final double barWidth;
  final double barHeight;
  final Color activeColor;
  final Color inactiveColor;
  final CitroColors colors;

  /// 右侧独立的浮动入口（CICI）；`null` = 整条占满。
  final Widget? action;

  /// [action] 的边长：整组（胶囊 + 入口）居中时要用它算左边距。
  final double actionSize;

  /// 胶囊与入口之间的间距。
  final double actionGap;

  /// 键盘弹起等场景下收起整条。
  final bool visible;

  /// 右侧浮动入口是否显示（滚动收起导航时跟着一起收）。
  final bool actionVisible;

  const CitroLiftedNav({
    super.key,
    required this.index,
    required this.onChanged,
    required this.items,
    required this.barWidth,
    required this.colors,
    this.barHeight = 62,
    required this.activeColor,
    required this.inactiveColor,
    this.action,
    this.actionSize = 62,
    this.actionGap = 10,
    this.visible = true,
    this.actionVisible = true,
  });

  @override
  Widget build(BuildContext context) {
    final c = colors;
    final reduce = CitroMotion.reduced(context);
    final dark = c.dark;

    // 整组居中：胶囊和右侧入口作为一块往中间靠，不再一边贴左、一边贴右。
    return LayoutBuilder(
      builder: (context, constraints) {
        final avail = constraints.maxWidth;
        final hasAction = action != null;
        final total = barWidth + (hasAction ? actionGap + actionSize : 0.0);
        final left = math.max(AppSpacing.x1, (avail - total) / 2);
        final bottomInset = MediaQuery.paddingOf(context).bottom;

        final bar = LiquidGlassTabBar(
          items: [
            for (final item in items)
              LiquidGlassTabBarItem(
                label: item.label,
                iconBuilder: (context, glyph) => item.icon(
                  context,
                  glyph.color,
                  glyph.size,
                  glyph.underGlass,
                ),
              ),
          ],
          selectedIndex: index.clamp(0, items.length - 1),
          onChanged: onChanged,
          // 悬浮入口（CiciAvatarButton）和胶囊彼此不重叠，交给同一个
          // LiquidGlassBatch 共用一次背景读取；上游会自动把移动镜片和
          // 放大镜留在 batch 之外，它们仍各自折射胶囊。
          joinBatch: true,
          width: barWidth,
          height: barHeight,
          alignment: Alignment.bottomLeft,
          margin: EdgeInsets.only(left: left, bottom: AppSpacing.x1),
          itemStyle: LiquidGlassTabItemStyle(
            selectedColor: activeColor,
            unselectedColor: inactiveColor,
            iconSize: 22,
            // 镜片盖住时放大一档：这就是「抬起镜片」的可读部分。
            underGlassIconSize: 25,
            labelFontSize: 10.5,
            underGlassLabelFontSize: 11.5,
            iconLabelGap: 3,
            selectedFontWeight: CitroType.strong,
            unselectedFontWeight: CitroType.medium,
          ),
          pillStyle: LiquidGlassTabPillStyle(
            // 静止时的落位胶囊：和主题同一族强调色。
            color: c.accent.withValues(alpha: dark ? .30 : .17),
            // 「减弱动态效果」：不做抬起与飞行，选中直接到位（不滑动）。
            animated: !reduce,
            // 「减弱动态效果」：不做抬起与飞行，选中直接到位。
            mode: reduce ? LiquidGlassPillMode.none : LiquidGlassPillMode.both,
            growHeight: 7,
            growWidth: 12,
          ),
          style: LiquidGlassStyle(
            shape: LiquidGlassShape(
              cornerStyle: LiquidGlassCornerStyle.continuousRoundedRectangle,
              cornerRadius: barHeight / 2,
            ),
            specular: LiquidGlassLight.specular(),
            // 玻璃更通透：浅色 55% / 深色 40% 的薄雾，剩下的全交给背景。
            color: dark ? const Color(0x661C1C1F) : const Color(0x8CFFFFFF),
            saturation: dark ? 1.2 : 2,
            blur: 2.5,
            refractionIndex: 1.2,
            refractionWidth: 16,
            shadow: const LiquidGlassShadow(blur: 24, opacity: .12),
          ),
        );

        // 「减弱动态效果」下上游走的是「纯胶囊」分支：那条分支只返回一个
        // width×height 的盒子，不吃 alignment / margin / 安全区 —— 整条会被
        // 甩到左上角。这里按上游 Skia 兜底分支的摆法自己定位一次。
        final placed = reduce
            ? Stack(
                fit: StackFit.expand,
                children: [
                  Positioned(
                    left: 0,
                    right: 0,
                    bottom: bottomInset + AppSpacing.x1,
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: Padding(
                        padding: EdgeInsets.only(left: left),
                        child: bar,
                      ),
                    ),
                  ),
                ],
              )
            : bar;

        // 整条是一层铺满父级的浮层：玻璃镜片要读父级背后的实时背景，
        // 所以不能用 Positioned 把范围缩到胶囊本身。
        //
        // 收起整条（滚动向下 / 键盘弹起）由下面这层自己做：上游的 `visibility`
        // 只在「纯胶囊」分支生效，真机走的玻璃镜片分支完全不吃它 —— 之前只有
        // 右侧入口被收起、胶囊本体还杵在原地。这里用平移（不新建合成层，
        // 玻璃读背景不受影响）把整条滑出屏幕。
        final slid = AnimatedSlide(
          offset: visible ? Offset.zero : const Offset(0, .25),
          duration: const Duration(milliseconds: 260),
          curve: Curves.easeOutCubic,
          child: placed,
        );
        return LiquidGlassBatch(
          child: SizedBox.expand(
            child: Stack(
              children: [
                slid,
                if (hasAction)
                  Positioned(
                    left: left + barWidth + actionGap,
                    bottom: bottomInset + AppSpacing.x1,
                    child: AnimatedSlide(
                      offset: actionVisible
                          ? Offset.zero
                          : const Offset(0, 1.8),
                      duration: const Duration(milliseconds: 260),
                      curve: Curves.easeOutCubic,
                      child: AnimatedOpacity(
                        opacity: actionVisible ? 1 : 0,
                        duration: const Duration(milliseconds: 200),
                        child: action!,
                      ),
                    ),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }
}

/// 底部导航：左边四格成一体（首页 / 计划 / 游戏 / 社区），
/// 右边单独一颗 CICI 圆形头像按钮——全 App 唯一的 AI 入口。
class CitroTabBar extends StatelessWidget {
  final int index;
  final ValueChanged<int> onChanged;
  final VoidCallback onCiciTap;

  const CitroTabBar({
    super.key,
    required this.index,
    required this.onChanged,
    required this.onCiciTap,
  });

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final unread = context.app.unread;
    const double barHeight = 62;
    const double gap = 10;

    final specs = <_TabSpec>[
      const _TabSpec('首页', AppIcons.home),
      const _TabSpec('计划', AppIcons.calendar),
      const _TabSpec('游戏', AppIcons.games),
      _TabSpec('社区', AppIcons.community, badge: unread),
    ];

    return LayoutBuilder(
      builder: (context, constraints) {
        final avail = constraints.maxWidth - AppSpacing.x1 * 2;
        final ciciSize = avail < 340 ? 54.0 : 62.0;
        // 四格胶囊的宽度：每格 52~64 之间，窄屏自动收窄。
        // 上限刻意小于可用宽度：胶囊和 CICI 合成一组往中间靠，两侧留出呼吸，
        // 而不是一条撑满屏幕、两头分别贴边。
        final barWidth = (avail - gap - ciciSize).clamp(218.0, 256.0);
        return ValueListenableBuilder<bool>(
          valueListenable: citroNavVisible,
          builder: (context, navVisible, _) => CitroLiftedNav(
            index: index,
            onChanged: onChanged,
            barWidth: barWidth,
            barHeight: barHeight,
            colors: c,
            activeColor: c.accentInk,
            inactiveColor: c.ink.withValues(alpha: c.dark ? .78 : .84),
            items: [
              for (final spec in specs)
                CitroNavItem(
                  label: spec.label,
                  icon: (context, color, size, _) => _TabIcon(
                    icon: spec.icon,
                    badge: spec.badge,
                    color: color,
                    size: size,
                  ),
                ),
            ],
            action: CiciAvatarButton(size: ciciSize, onTap: onCiciTap),
            actionSize: ciciSize,
            // 页面向下滚：胶囊和 CICI 入口一起收起；向上滚再放出来。
            visible: navVisible,
            actionVisible: navVisible,
          ),
        );
      },
    );
  }
}

class _TabSpec {
  final String label;
  final String icon;
  final int badge;

  const _TabSpec(this.label, this.icon, {this.badge = 0});
}

/// 标签栏的一格图标：角标保持自己的语义色，不跟着镜片变色。
class _TabIcon extends StatelessWidget {
  final String icon;
  final int badge;
  final Color color;
  final double size;

  const _TabIcon({
    required this.icon,
    required this.badge,
    required this.color,
    required this.size,
  });

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Stack(
      clipBehavior: Clip.none,
      children: [
        AppIcon(strokeSvg(icon, width: 2.2), size: size, color: color),
        if (badge > 0)
          Positioned(
            right: -2,
            top: -2,
            child: CitroPop(
              child: ExcludeSemantics(
                child: Container(
                  width: _badgeSide(badge),
                  height: _badgeSide(badge),
                  decoration: BoxDecoration(
                    color: c.danger,
                    shape: BoxShape.circle,
                  ),
                  alignment: Alignment.center,
                  child: Text(
                    badge > 99 ? '99+' : '$badge',
                    style: context.body(
                      size: 8,
                      weight: CitroType.strong,
                      color: c.bg,
                      height: 1,
                    ),
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }
}

/// CICI 的圆形玻璃入口：整个 App 唯一的 AI 入口。
///
/// 走 liquid_glass_easy 的 [LiquidGlassTabBarAction]：按下陷进去、拖动被拉长、
/// 松手弹回，和左边的抬起镜片是同一套软体手感。
class CiciAvatarButton extends StatelessWidget {
  final double size;
  final VoidCallback onTap;

  const CiciAvatarButton({super.key, required this.size, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final dark = c.dark;
    return Semantics(
      button: true,
      label: 'CICI 智能助手',
      child: LiquidGlassTabBarAction(
        size: size,
        onTap: onTap,
        foregroundColor: c.accentInk,
        style: LiquidGlassTabBarAction.defaultStyle.copyWith(
          // 和左边胶囊同一套通透度。
          color: dark ? const Color(0x661C1C1F) : const Color(0x8CFFFFFF),
          saturation: dark ? 1.2 : 2,
          blur: 2.5,
          shadow: const LiquidGlassShadow(blur: 24, opacity: .12),
        ),
        child: AppIcon(
          strokeSvg(AppIcons.sparkle, width: 2.2),
          size: size * .38,
          color: c.accentInk,
        ),
      ),
    );
  }
}

/// 角标直径：1 位数 15，2 位数 21，3 位（99+）27 —— 保证正圆。
double _badgeSide(int badge) => badge > 99 ? 27 : (badge > 9 ? 21.0 : 15.0);
