import 'dart:ui' as ui;

import 'package:material_ui/material_ui.dart';

import '../theme/app_theme.dart';
import '../theme/glass.dart';
import '../theme/motion.dart';
import '../theme/tokens.dart';

/// 卡片 → 详情 的容器形变（Container Transform）。
///
/// Flutter 的 Hero 需要目标页面里存在一个对应的视觉元素，而很多卡片打开的是
/// 整页/面板，没有可复用的元素。这里用"卡片纸面长成整页"的方式实现同一种体感：
/// 卡片自身的圆角纸面从它的屏幕矩形扩展到目标矩形，内容随后淡入。
///
/// - 只在 PageRoute 上使用（Dialog/Sheet 路由不会参与 Navigator 的 Hero/转场联动）；
/// - 减少动态时直接返回普通页面，不做形变。
class CitroCardMorph {
  CitroCardMorph._();

  /// 卡片被点击时的全局矩形；由卡片在 onTap 里记录。
  static Rect? pendingRect;

  static void capture(BuildContext context) {
    final box = context.findRenderObject();
    if (box is RenderBox && box.hasSize) {
      pendingRect = box.localToGlobal(Offset.zero) & box.size;
    }
  }

  static Rect? take() {
    final rect = pendingRect;
    pendingRect = null;
    return rect;
  }

  /// 打开一个"卡片长出来"的整页 —— 全 App 唯一的卡片打开入口。
  ///
  /// 卡片快照从它的屏幕矩形抬起淡出，纸页同时下沉淡入；退场是同一场运动的
  /// 倒带（[CitroMotion.cardOpen] 进 / [CitroMotion.cardClose] 出），
  /// 所以「回」和「去」是同一条轨迹，视线能回到出发点。
  ///
  /// 所有卡片入口（游戏中心、首页卡片、待办 / 记账卡、听隅、菜谱）都走这里，
  /// 不要再自绘一套转场：方向、时长、曲线必须一致，才知道东西从哪来。
  static Future<T?> openCardPage<T>(
    BuildContext context, {
    required Rect source,
    required WidgetBuilder builder,
    RouteSettings? settings,
    Future<ui.Image?>? snapshot,
  }) async {
    final reduce = CitroMotion.reduced(context);
    final image = reduce || snapshot == null
        ? null
        : await snapshot.timeout(
            const Duration(milliseconds: 24),
            onTimeout: () => null,
          );
    if (!context.mounted) {
      image?.dispose();
      return null;
    }
    final result = await Navigator.of(context, rootNavigator: true).push<T>(
      PageRouteBuilder<T>(
        settings: settings,
        opaque: false,
        barrierColor: Colors.transparent,
        barrierDismissible: false,
        transitionDuration: reduce ? Duration.zero : CitroMotion.cardOpen,
        reverseTransitionDuration: reduce
            ? Duration.zero
            : CitroMotion.cardClose,
        // 不能在页面外面再套 CitroGlassGroup：那会把 LiquidGlassLayer 放在
        // 页面自绘的沉浸背景（CitroBackground 的猫图）之上一层，玻璃采样
        // backdrop 时拿不到背景 → 整页玻璃透明、看起来“消失”。让每块玻璃
        // 各自 withOwnLayer 抓当前背景，与 CitroBackground 里“每块玻璃各自
        // 捕获更稳”的约定一致。
        pageBuilder: (ctx, animation, secondary) => builder(ctx),
        transitionsBuilder: (ctx, animation, secondary, child) {
          if (reduce) return child;
          return _SoftPageTransition(
            source: source,
            animation: animation,
            snapshot: image,
            child: child,
          );
        },
      ),
    );
    // 退场的最后一帧仍在用这张快照，立刻释放会让 RenderImage 在下一帧
    // clone 到已 dispose 的图片（Bad state: Cannot clone a disposed image）。
    if (image != null) {
      Future<void>.delayed(const Duration(milliseconds: 800), image.dispose);
    }
    return result;
  }

  static Future<void> showPreview(
    BuildContext context, {
    required Rect source,
    required WidgetBuilder builder,
    Color? barrier,
  }) {
    final reduce = CitroMotion.reduced(context);
    final media = MediaQuery.sizeOf(context);
    final target = Rect.fromCenter(
      center: media.center(Offset.zero),
      width: media.width * .88,
      height: media.height * .72,
    );
    return Navigator.of(context, rootNavigator: true).push<void>(
      PageRouteBuilder<void>(
        opaque: false,
        barrierColor: barrier,
        barrierDismissible: true,
        transitionDuration: reduce ? Duration.zero : CitroMotion.modal,
        reverseTransitionDuration: reduce
            ? Duration.zero
            : CitroMotion.modalReverse,
        pageBuilder: (ctx, animation, secondary) => GestureDetector(
          onTap: () => Navigator.pop(ctx),
          child: Center(
            child: SizedBox(
              width: target.width,
              height: target.height,
              // 居中预览是浮层：里面的面板保留玻璃。
              child: CitroPopupScope(child: builder(ctx)),
            ),
          ),
        ),
        transitionsBuilder: (ctx, animation, secondary, child) {
          if (reduce) return child;
          return _CardMorphTransition(
            source: source,
            animation: animation,
            target: target,
            child: child,
          );
        },
      ),
    );
  }
}

class _CardMorphTransition extends StatefulWidget {
  const _CardMorphTransition({
    required this.source,
    required this.animation,
    required this.child,
    this.target,
  });

  final Rect source;
  final Animation<double> animation;
  final Widget child;
  final Rect? target;

  @override
  State<_CardMorphTransition> createState() => _CardMorphTransitionState();
}

class _CardMorphTransitionState extends State<_CardMorphTransition> {
  late final CurvedAnimation _curved = CurvedAnimation(
    parent: widget.animation,
    curve: CitroMotion.easeInOut,
    reverseCurve: CitroMotion.exit,
  );
  late final CurvedAnimation _contentOpacity = CurvedAnimation(
    parent: widget.animation,
    curve: const Interval(.32, 1, curve: CitroMotion.easeOut),
    reverseCurve: CitroMotion.exit,
  );
  late final CurvedAnimation _contentScaleCurve = CurvedAnimation(
    parent: widget.animation,
    curve: const Interval(.32, 1, curve: CitroMotion.easeOut),
    reverseCurve: CitroMotion.exit,
  );

  @override
  void dispose() {
    _curved.dispose();
    _contentOpacity.dispose();
    _contentScaleCurve.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final media = MediaQuery.sizeOf(context);
    final end = widget.target ?? (Offset.zero & media);
    final rect = RectTween(begin: widget.source, end: end);
    final radius = Tween<double>(
      begin: CitroColors.radii.card,
      end: widget.target == null ? 0 : CitroColors.radii.modal,
    );
    // 内容在纸面长到 55% 后才淡入，避免布局在飞行中被压缩变形。
    final contentScale = Tween<double>(
      begin: .988,
      end: 1,
    ).animate(_contentScaleCurve);
    return Stack(
      children: [
        Positioned.fill(
          child: FadeTransition(
            opacity: _contentOpacity,
            child: ScaleTransition(scale: contentScale, child: widget.child),
          ),
        ),
        AnimatedBuilder(
          animation: _curved,
          builder: (context, _) {
            final r = rect.evaluate(_curved) ?? end;
            return Positioned.fromRect(
              rect: r,
              child: IgnorePointer(
                child: Opacity(
                  // 纸面在最后 22% 里淡出，把页面交还出来。
                  opacity: (1 - ((_curved.value - .78) / .22).clamp(0, 1)),
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: c.surface,
                      borderRadius: BorderRadius.circular(
                        radius.evaluate(_curved),
                      ),
                      boxShadow: [
                        BoxShadow(
                          color: c.dark
                              ? const Color(0x66000000)
                              : const Color(0x2E000000),
                          blurRadius: 24 * _curved.value,
                          offset: const Offset(0, 10),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            );
          },
        ),
      ],
    );
  }
}

class _SoftPageTransition extends StatefulWidget {
  final Rect source;
  final Animation<double> animation;
  final ui.Image? snapshot;
  final Widget child;

  const _SoftPageTransition({
    required this.source,
    required this.animation,
    required this.snapshot,
    required this.child,
  });

  @override
  State<_SoftPageTransition> createState() => _SoftPageTransitionState();
}

class _SoftPageTransitionState extends State<_SoftPageTransition> {
  late final CurvedAnimation _curved = CurvedAnimation(
    parent: widget.animation,
    curve: CitroMotion.emphasized,
    reverseCurve: CitroMotion.exit,
  );
  late final CurvedAnimation _pageFade = CurvedAnimation(
    parent: widget.animation,
    curve: const Interval(.12, 1, curve: CitroMotion.easeOut),
    reverseCurve: const Interval(0, .6, curve: Curves.easeIn),
  );
  late final CurvedAnimation _backgroundFade = CurvedAnimation(
    parent: widget.animation,
    curve: const Interval(0, .5, curve: CitroMotion.easeOut),
    reverseCurve: const Interval(0, .55, curve: Curves.easeIn),
  );
  late final CurvedAnimation _snapshotFade = CurvedAnimation(
    parent: widget.animation,
    curve: const Interval(0, .34, curve: CitroMotion.easeOut),
    reverseCurve: const Interval(.45, 1, curve: CitroMotion.easeOut),
  );

  @override
  void dispose() {
    _curved.dispose();
    _pageFade.dispose();
    _backgroundFade.dispose();
    _snapshotFade.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final source = widget.source;
    final snapshot = widget.snapshot;
    final child = widget.child;
    final pageSlide = Tween<Offset>(
      begin: const Offset(0, .045),
      end: Offset.zero,
    ).animate(_curved);
    final pageScale = Tween<double>(begin: .984, end: 1).animate(_curved);
    return Stack(
      clipBehavior: Clip.none,
      children: [
        Positioned.fill(
          child: FadeTransition(
            opacity: _backgroundFade,
            child: ColoredBox(color: c.surface),
          ),
        ),
        Positioned.fill(
          child: FadeTransition(
            opacity: _pageFade,
            child: SlideTransition(
              position: pageSlide,
              child: ScaleTransition(scale: pageScale, child: child),
            ),
          ),
        ),
        if (snapshot != null)
          AnimatedBuilder(
            animation: _snapshotFade,
            builder: (context, _) {
              final lift = 6 * _snapshotFade.value;
              return Positioned.fromRect(
                rect: source.inflate(lift),
                child: IgnorePointer(
                  child: Opacity(
                    opacity: (1 - _snapshotFade.value).clamp(0.0, 1.0),
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(
                          CitroColors.radii.card + lift * .3,
                        ),
                        boxShadow: [
                          BoxShadow(
                            color: c.dark
                                ? const Color(0x66000000)
                                : const Color(0x2E000000),
                            blurRadius: 18 + lift * 2,
                            offset: Offset(0, 6 + lift * .4),
                          ),
                        ],
                      ),
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(
                          CitroColors.radii.card + lift * .3,
                        ),
                        child: RawImage(
                          image: snapshot,
                          fit: BoxFit.cover,
                          filterQuality: FilterQuality.medium,
                        ),
                      ),
                    ),
                  ),
                ),
              );
            },
          ),
      ],
    );
  }
}
