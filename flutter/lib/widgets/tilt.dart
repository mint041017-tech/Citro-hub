/// 按压倾斜：卡片被按下时朝按压点方向倾倒，松手弹回。
///
/// 为什么用 [Listener] 而不是手势：倾斜只是「被按住了」的视觉反馈，不能抢走
/// 卡片自己或卡片里按钮的手势。[Listener] 不进手势竞技场，按压照常穿透；
/// 手指一旦移动超过 [slop]（多半是要滚动），立刻松手回正，滚动时不会满屏乱晃。
library;

import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../theme/motion.dart';

/// 卡片按压倾斜。包在卡片最外层即可，不改变卡片自己的点击 / 长按逻辑。
class CitroTilt extends StatefulWidget {
  const CitroTilt({
    super.key,
    required this.child,
    this.maxAngle = 4.5,
    this.scale = .99,
    this.perspective = .0018,
    this.slop = 9,
    this.enabled = true,
  });

  final Widget child;

  /// 最大倾角（度）。按在正中时不倾斜，越靠边倾得越多。
  final double maxAngle;

  /// 按下时的整体缩放。
  final double scale;

  /// 透视强度：越大越「贴脸」，太小就没有立体感。
  final double perspective;

  /// 手指移动超过这么多像素就当成滚动，立刻回正。
  final double slop;

  final bool enabled;

  @override
  State<CitroTilt> createState() => _CitroTiltState();
}

class _CitroTiltState extends State<CitroTilt>
    with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 130),
    reverseDuration: const Duration(milliseconds: 280),
  );

  /// 按压点相对卡片中心的归一化位置（-1..1）。
  Offset _tilt = Offset.zero;
  Offset? _downAt;
  bool _active = false;

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  void _onDown(PointerDownEvent event) {
    if (!widget.enabled || CitroMotion.reduced(context)) return;
    // 尺寸只在按下的瞬间取一次：比原来每张卡挂一个 LayoutBuilder 便宜得多
    //（LayoutBuilder 是重排边界，列表滚动时每张卡都要在布局阶段重建一次）。
    final box = context.findRenderObject();
    final size = box is RenderBox ? box.size : Size.zero;
    if (size.isEmpty) return;
    _downAt = event.localPosition;
    _tilt = Offset(
      ((event.localPosition.dx / size.width) * 2 - 1).clamp(-1.0, 1.0),
      ((event.localPosition.dy / size.height) * 2 - 1).clamp(-1.0, 1.0),
    );
    _active = true;
    _c.forward();
  }

  void _release() {
    if (!_active) return;
    _active = false;
    _downAt = null;
    if (mounted) _c.reverse();
  }

  void _onMove(PointerMoveEvent event) {
    final from = _downAt;
    if (!_active || from == null) return;
    if ((event.localPosition - from).distance > widget.slop) _release();
  }

  @override
  Widget build(BuildContext context) {
    if (!widget.enabled) return widget.child;
    return Listener(
      behavior: HitTestBehavior.translucent,
      onPointerDown: _onDown,
      onPointerMove: _onMove,
      onPointerUp: (_) => _release(),
      onPointerCancel: (_) => _release(),
      child: AnimatedBuilder(
        animation: _c,
        builder: (context, child) {
          final t = Curves.easeOutCubic.transform(_c.value);
          final max = widget.maxAngle * math.pi / 180 * t;
          final s = 1 - (1 - widget.scale) * t;
          // 方向：按在哪边，哪边就往屏幕里沉（远离视线），对面翘起来。
          // 正的 rotateX 让上边靠近视线、正的 rotateY 让右边靠近视线，
          // 所以这里两个符号都取反。
          // 透视项跟着按压进度走：静止时必须是严格的单位矩阵。只要矩阵里带着
          // 透视分量（哪怕按在正中、看不出倾斜），每张卡的文字和阴影都会走
          // 引擎的「带透视绘制」慢路径，长列表一滚整页都跟着变卡。
          final m = Matrix4.identity()
            ..setEntry(3, 2, widget.perspective * t)
            ..rotateX(_tilt.dy * max)
            ..rotateY(-_tilt.dx * max)
            ..multiply(Matrix4.diagonal3Values(s, s, 1));
          // 始终包一层 Transform：静止时是单位矩阵，不占合成层；按下的瞬间
          // 如果从「直接返回 child」切成「Transform(child)」，整棵子树会被
          // 卸载重建，卡片自己的点击手势跟着一起没了 —— 表现成要按两下才进。
          return Transform(
            transform: m,
            alignment: Alignment.center,
            child: child,
          );
        },
        child: widget.child,
      ),
    );
  }
}
