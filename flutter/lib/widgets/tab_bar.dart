import 'package:material_ui/material_ui.dart';
import 'package:flutter/physics.dart';
import 'package:flutter/scheduler.dart';

import '../state/app_state.dart';
import '../theme/app_theme.dart';
import '../theme/motion.dart';
import '../theme/native.dart';
import '../theme/tokens.dart';
import 'motion_widgets.dart';
import 'paper.dart';

/// 底部导航：左边四格成一体（首页 / 计划 / 游戏 / 社区），
/// 右边单独一颗 CICI 圆形头像按钮——全 App 唯一的 AI 入口。
/// 底部导航的玻璃底座。
///
/// 玻璃座和标签列是 [Stack] 里的兄弟节点，避免标签列被玻璃圆角裁切。
class CitroTabDock extends StatelessWidget {
  final double height;
  final double itemWidth;
  final int itemCount;
  final Widget child;

  const CitroTabDock({
    super.key,
    required this.height,
    required this.itemWidth,
    required this.itemCount,
    required this.child,
  });

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: itemWidth * itemCount + 10,
      height: height,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Positioned.fill(
            child: CitroGlass(
              borderRadius: BorderRadius.circular(height / 2),
              child: const SizedBox.expand(),
            ),
          ),
          Positioned(left: 5, top: 0, bottom: 0, child: child),
        ],
      ),
    );
  }
}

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
    final unread = context.app.unread;
    const double barHeight = 62;

    final specs = <_TabSpec>[
      const _TabSpec('首页', AppIcons.home),
      const _TabSpec('计划', AppIcons.calendar),
      const _TabSpec('游戏', AppIcons.games),
      _TabSpec('社区', AppIcons.community, badge: unread),
    ];

    return Positioned(
      left: AppSpacing.x1,
      right: AppSpacing.x1,
      bottom: MediaQuery.paddingOf(context).bottom + AppSpacing.x1,
      child: RepaintBoundary(
        child: LayoutBuilder(
          builder: (context, constraints) {
            const gap = 10.0;
            final ciciSize = constraints.maxWidth < 340 ? 54.0 : 62.0;
            final itemWidth = ((constraints.maxWidth - gap - 10 - ciciSize) / 4)
                .clamp(52.0, 70.0)
                .toDouble();
            return Row(
              mainAxisSize: MainAxisSize.min,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                CitroTabDock(
                  height: barHeight,
                  itemWidth: itemWidth,
                  itemCount: specs.length,
                  child: CitroTabStrip(
                    index: index,
                    itemWidth: itemWidth,
                    height: barHeight,
                    onChanged: onChanged,
                    items: [
                      for (final spec in specs)
                        CitroTabItem(
                          label: spec.label,
                          icon: _TabIcon(icon: spec.icon, badge: spec.badge),
                        ),
                    ],
                  ),
                ),
                const SizedBox(width: gap),
                CiciAvatarButton(size: ciciSize, onTap: onCiciTap),
              ],
            );
          },
        ),
      ),
    );
  }
}

class _TabSpec {
  final String label;
  final String icon;
  final int badge;

  const _TabSpec(this.label, this.icon, {this.badge = 0});
}

/// 标签栏的一格：图标由当前选中态着色，角标保持自己的语义色。
class CitroTabItem {
  final String label;
  final Widget icon;
  final String? semanticLabel;

  const CitroTabItem({
    required this.label,
    required this.icon,
    this.semanticLabel,
  });
}

/// 原外观标签栏 + 纯色滑动胶囊。
///
/// 排版、图标、文字、角标和玻璃座都保持原样；指示器只用主题色胶囊，
/// 不再绘制玻璃镜片，减少切页时的着色器开销。
class CitroTabStrip extends StatefulWidget {
  final int index;
  final double itemWidth;
  final double height;
  final List<CitroTabItem> items;
  final ValueChanged<int> onChanged;
  final Color? activeColor;
  final Color? inactiveColor;

  const CitroTabStrip({
    super.key,
    required this.index,
    required this.itemWidth,
    required this.height,
    required this.items,
    required this.onChanged,
    this.activeColor,
    this.inactiveColor,
  });

  @override
  State<CitroTabStrip> createState() => _CitroTabStripState();
}

class _CitroTabStripState extends State<CitroTabStrip>
    with SingleTickerProviderStateMixin {
  late final Ticker _ticker;

  /// 只驱动滑动胶囊重绘，标签列不参与每帧重建。
  final ValueNotifier<int> _anim = ValueNotifier<int>(0);
  SpringSimulation? _simulation;
  double _position = 0;

  /// 位置用 Liquid Morph 的 open spring；不再绘制玻璃镜片，
  /// 只保留一个纯色胶囊，避免切页时走玻璃 shader。
  static const _positionSpring = SpringDescription(
    mass: 1,
    stiffness: 289,
    damping: 25.8,
  );

  @override
  void initState() {
    super.initState();
    _position = widget.index.toDouble();
    _ticker = createTicker(_onTick);
  }

  void _notify() {
    _anim.value++;
  }

  @override
  void didUpdateWidget(CitroTabStrip oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.index != widget.index) _springTo(widget.index);
  }

  @override
  void dispose() {
    _ticker.dispose();
    _anim.dispose();
    super.dispose();
  }

  void _springTo(int target) {
    final reduce = CitroMotion.reduced(context);
    _ticker.stop();
    if (reduce) {
      _position = target.toDouble();
      _notify();
      return;
    }
    _simulation = SpringSimulation(
      _positionSpring,
      _position,
      target.toDouble(),
      0,
    );
    _ticker.start();
  }

  void _onTick(Duration elapsed) {
    final simulation = _simulation;
    if (simulation == null) return;
    final seconds = elapsed.inMicroseconds / Duration.microsecondsPerSecond;
    _position = simulation.x(seconds);
    if (simulation.isDone(seconds)) {
      _position = widget.index.toDouble();
      _ticker.stop();
    }
    _notify();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final reduce = CitroMotion.reduced(context);
    final active = widget.activeColor ?? c.accentInk;
    final inactive =
        widget.inactiveColor ?? c.ink.withValues(alpha: c.dark ? .78 : .84);
    final count = widget.items.length;

    return RepaintBoundary(
      child: SizedBox(
        width: widget.itemWidth * count,
        height: widget.height,
        child: Stack(
          children: [
            // 只有滑动胶囊参与每帧重绘，标签列保持独立。
            Positioned.fill(
              child: AnimatedBuilder(
                animation: _anim,
                builder: (context, _) => _animatedLayers(context, c),
              ),
            ),
            Row(
              children: [
                for (var i = 0; i < widget.items.length; i++)
                  SizedBox(
                    width: widget.itemWidth,
                    height: widget.height,
                    child: _item(
                      context,
                      widget.items[i],
                      i,
                      active,
                      inactive,
                      reduce,
                    ),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _animatedLayers(BuildContext context, CitroColors c) {
    return Stack(
      children: [
        Positioned(
          left: _position * widget.itemWidth + 2,
          top: 5,
          bottom: 5,
          width: widget.itemWidth - 4,
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: c.accent.withValues(alpha: c.dark ? .30 : .17),
              borderRadius: BorderRadius.circular(999),
            ),
          ),
        ),
      ],
    );
  }

  Widget _item(
    BuildContext context,
    CitroTabItem item,
    int slot,
    Color active,
    Color inactive,
    bool reduce,
  ) {
    final selected = widget.index == slot;
    final fg = selected ? active : inactive;
    return Semantics(
      button: true,
      selected: selected,
      label: item.semanticLabel ?? item.label,
      child: Pressable(
        onTap: () => widget.onChanged(slot),
        hoverLift: 0,
        hoverShadow: false,
        borderRadius: BorderRadius.circular(CitroColors.radii.chip),
        child: ExcludeSemantics(
          child: Center(
            child: AnimatedScale(
              scale: selected ? 1 : .94,
              duration: reduce ? Duration.zero : CitroMotion.press,
              curve: CitroMotion.easeOut,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  IconTheme(
                    data: IconThemeData(color: fg, size: 22),
                    child: item.icon,
                  ),
                  const SizedBox(height: 3),
                  Text(
                    item.label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: context.body(
                      size: 10.5,
                      weight: selected ? CitroType.strong : CitroType.medium,
                      color: fg,
                      height: 1,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _TabIcon extends StatelessWidget {
  final String icon;
  final int badge;

  const _TabIcon({required this.icon, required this.badge});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Stack(
      clipBehavior: Clip.none,
      children: [
        AppIcon(strokeSvg(icon, width: 2.2), size: 22),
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
class CiciAvatarButton extends StatelessWidget {
  final double size;
  final VoidCallback onTap;

  const CiciAvatarButton({super.key, required this.size, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Semantics(
      button: true,
      label: 'CICI 智能助手',
      child: Pressable(
        onTap: onTap,
        scale: .94,
        hoverLift: 0,
        hoverShadow: false,
        borderRadius: BorderRadius.circular(size / 2),
        child: CitroDock(
          height: size,
          width: size,
          child: Center(
            child: AppIcon(
              strokeSvg(AppIcons.sparkle, width: 2.2),
              size: size * .38,
              color: c.accentInk,
            ),
          ),
        ),
      ),
    );
  }
}

/// 角标直径：1 位数 15，2 位数 21，3 位（99+）27 —— 保证正圆。
double _badgeSide(int badge) => badge > 99 ? 27 : (badge > 9 ? 21.0 : 15.0);
