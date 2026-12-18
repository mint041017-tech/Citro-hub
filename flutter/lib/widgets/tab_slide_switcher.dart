import 'package:flutter/widgets.dart';

import '../theme/motion.dart';

/// 页面内容整宽横移切换：与首页底部导航栏（[RootShell]）的切页动画完全一致。
///
/// 和 [AnimatedSwitcher] 的关键区别：新旧两页共用同一段动画进度 `t`，
/// 旧页位移 `-dir * t`、新页位移 `dir * (1 - t)`，两页始终首尾相接；
/// 而 [AnimatedSwitcher] 会让退场页走反向曲线 `C(1 - t)`，和进场页的
/// `C(t)` 对不上，半程必然重叠。
///
/// 行为对齐首页切 Tab：
/// - 时长：桌面/Web 用 [CitroMotion.tabSlideDesktop]，其余用 [CitroMotion.tabSlide]；
/// - 曲线：[CitroMotion.tabSlideCurve]；
/// - 竖屏左右滑，横屏上下滑；
/// - 只做位移，不做透明度（淡入淡出容易叠字），减少动态时直接切换；
/// - 等新页完成首帧布局后再开始动画，避免「构建整页 + 动画」挤在同一帧。
class CitroTabSlideSwitcher extends StatefulWidget {
  const CitroTabSlideSwitcher({
    super.key,
    required this.child,
    required this.direction,
    this.fade = false,
  });

  /// 当前页。必须带稳定 key；key 变化视为切换页面。
  final Widget child;

  /// 新页进入方向：1 从右侧（横屏为下方）进入，-1 从左侧（横屏为上方）进入。
  final int direction;

  /// 共享元素飞行等场景只做淡入淡出（旧页淡出、新页淡入），不做整页位移。
  final bool fade;

  @override
  State<CitroTabSlideSwitcher> createState() => _CitroTabSlideSwitcherState();
}

class _CitroTabSlideSwitcherState extends State<CitroTabSlideSwitcher>
    with SingleTickerProviderStateMixin {
  late final AnimationController _anim;
  late Widget _current;
  Widget? _previous;
  double _dir = 1;
  bool _fade = false;
  int _token = 0;

  @override
  void initState() {
    super.initState();
    _current = widget.child;
    _anim = AnimationController(
      vsync: this,
      duration: CitroMotion.tabSlide,
      value: 1,
    );
  }

  @override
  void didUpdateWidget(covariant CitroTabSlideSwitcher oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.child.key == _current.key) {
      // 同一页内的普通刷新：只更新内容，不触发切换动画。
      _current = widget.child;
      return;
    }
    // 上一段还没走完就切到下一页：直接收尾，从新一段重新开始（与首页一致）。
    _anim.stop();
    _token++;
    _dir = widget.direction >= 0 ? 1 : -1;
    _fade = widget.fade;
    _previous = _current;
    _current = widget.child;
    if (CitroMotion.reduced(context)) {
      _previous = null;
      _anim.value = 1;
      return;
    }
    _anim.duration = CitroMotion.desktopLike
        ? CitroMotion.tabSlideDesktop
        : CitroMotion.tabSlide;
    // 先以 t=0 呈现新页首帧，等这一帧 build/layout 完成后再开始推进动画。
    _anim.value = 0;
    final token = _token;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || token != _token) return;
      _anim.forward(from: 0).then((_) {
        if (!mounted || token != _token) return;
        setState(() => _previous = null);
      });
    });
  }

  @override
  void dispose() {
    _anim.dispose();
    super.dispose();
  }

  Widget _layer(Widget child, {required bool active}) {
    return Positioned.fill(
      key: ValueKey<Object?>('tab-slide-layer-${child.key}'),
      child: IgnorePointer(
        ignoring: !active,
        child: RepaintBoundary(
          child: AnimatedBuilder(
            animation: _anim,
            // 不要在这里强制 TickerMode(true)：外层（RootShell）切走页面时
            // 会关掉 TickerMode，强行打开会让隐藏页的动效在后台继续耗帧。
            child: child,
            builder: (context, page) => _translate(page!, active: active),
          ),
        ),
      ),
    );
  }

  Widget _translate(Widget child, {required bool active}) {
    if (CitroMotion.reduced(context)) return child;
    final t = CitroMotion.tabSlideCurve.transform(_anim.value);
    if (_fade) {
      final opacity = active ? t : 1 - t;
      return Opacity(opacity: opacity.clamp(0.0, 1.0), child: child);
    }
    final size = MediaQuery.sizeOf(context);
    final vertical = size.width > size.height;
    final offset = active ? _dir * (1 - t) : -_dir * t;
    return FractionalTranslation(
      translation: vertical ? Offset(0, offset) : Offset(offset, 0),
      child: child,
    );
  }

  @override
  Widget build(BuildContext context) {
    return Stack(
      fit: StackFit.expand,
      clipBehavior: Clip.hardEdge,
      children: [
        if (_previous != null) _layer(_previous!, active: false),
        _layer(_current, active: true),
      ],
    );
  }
}
