import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart'
    show kIsWeb, defaultTargetPlatform, TargetPlatform, ValueListenable;
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:liquid_glass_widgets/liquid_glass_widgets.dart'
    show GlassQuality;

import '../overlays/pomodoro_sheet.dart';
import '../services/chime.dart';
import '../services/haptics.dart';
import '../services/pomodoro.dart';
import '../theme/app_theme.dart';
import '../theme/motion.dart';
import '../theme/tokens.dart';
import '../widgets/active_listenable.dart';
import '../widgets/desktop_shell.dart';
import '../widgets/glass_menu.dart';
import '../widgets/glass_tab_bar.dart';
import '../widgets/home_background.dart';
import '../widgets/modal.dart';
import '../widgets/module_rail.dart';
import '../widgets/paper.dart';
import '../widgets/soft_glass.dart';
import 'tingyu_controller.dart';
import 'tingyu_models.dart';
import '../theme/glass.dart';

void _closeTingyu(BuildContext context) {
  final nav = Navigator.of(context);
  if (nav.canPop()) {
    nav.pop();
  } else {
    nav.pushReplacementNamed('/home');
  }
}

/// Citro 内的听隅页面：统一顶栏（返回 + 标题 + 时间），内容沿用原听隅布局。
class TingyuPage extends StatefulWidget {
  const TingyuPage({super.key});

  @override
  State<TingyuPage> createState() => _TingyuPageState();
}

class _TingyuPageState extends State<TingyuPage> {
  late final NookController _c = NookController.instance;
  final GlobalKey<_NookHomeState> _homeKey = GlobalKey<_NookHomeState>();

  @override
  void initState() {
    super.initState();
    // 走卡片转场时，TingyuPage 会在首页仍在构建的同一帧里挂载；
    // 初始化若立即 notifyListeners 会触发「setState during build」，
    // 因此推迟到当前帧结束再启动控制器。
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && !_c.ready) unawaited(_c.initialize());
    });
  }

  @override
  Widget build(BuildContext context) {
    // 播放计时 / Web 轮询会高频通知控制器。页面被其他路由或 Tab 遮挡时
    // 不需要跟帧；ActiveListenableBuilder 会跳过这些重建，回前台再补齐。
    return ActiveListenableBuilder(
      listenable: _c,
      builder: (context, _) {
        final theme = buildNookTheme(context.c);
        final size = MediaQuery.sizeOf(context);
        final portrait = size.height >= size.width;
        final media = MediaQuery.of(context);
        final topInset = CitroDesktopShell.enabled ? 14.0 : 0.0;
        return MediaQuery(
          data: media.copyWith(
            padding: media.padding.copyWith(top: media.padding.top + topInset),
          ),
          child: Theme(
            data: theme,
            child: _NookBackdrop(
              child: Scaffold(
                backgroundColor: Colors.transparent,
                appBar: !portrait
                    ? null
                    : AppBar(
                        backgroundColor: Colors.transparent,
                        surfaceTintColor: Colors.transparent,
                        elevation: 0,
                        scrolledUnderElevation: 0,
                        shadowColor: Colors.transparent,
                        centerTitle: false,
                        leadingWidth: 56,
                        leading: Center(
                          child: CitroGlassIconButton(
                            icon: Icon(
                              Icons.arrow_back_ios_new_rounded,
                              size: 15,
                              color: theme.colorScheme.onSurface,
                            ),
                            label: '返回',
                            onTap: () => _closeTingyu(context),
                            size: 34,
                          ),
                        ),
                        titleSpacing: 4,
                        title: Text(
                          '听隅',
                          style: TextStyle(
                            fontFamily: AppFonts.rounded,
                            fontSize: CitroType.title,
                            fontWeight: CitroType.strong,
                            color: theme.colorScheme.onSurface,
                          ),
                        ),
                        actions: [
                          TingyuPomoTicker(
                            compact: true,
                            onOpen: () => _homeKey.currentState?.openPage(1),
                          ),
                          CitroGlassIconButton(
                            label: '呼吸练习',
                            onTap: () => _homeKey.currentState?.openBreathe(),
                            size: 36,
                            icon: const Icon(
                              Icons.self_improvement_outlined,
                              size: 20,
                            ),
                          ),
                          Padding(
                            padding: EdgeInsets.only(
                              right: 8 + CitroDesktopShell.windowControlsInset,
                            ),
                            child: TingyuTopClock(compact: size.width < 380),
                          ),
                        ],
                      ),
                body: MediaQuery.removePadding(
                  context: context,
                  removeTop: portrait,
                  child: NookHome(
                    key: _homeKey,
                    controller: _c,
                    landscapeHeader: !portrait,
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

/// 听隅 / 专注弹层的配色：直接用全局令牌（强调色随首页背景图取色）。
CitroColors _tingyuPomodoroColors(BuildContext context) => context.c;

/// 只做按压缩放的视觉反馈，不接管点击，避免和外层 InkWell 重复触发。
class _NookPressScale extends StatefulWidget {
  const _NookPressScale({required this.child, this.scale = .96});

  final Widget child;
  final double scale;

  @override
  State<_NookPressScale> createState() => _NookPressScaleState();
}

class _NookPressScaleState extends State<_NookPressScale> {
  bool _down = false;

  void _set(bool value) {
    if (_down == value) return;
    setState(() => _down = value);
  }

  @override
  Widget build(BuildContext context) {
    final reduce = MediaQuery.disableAnimationsOf(context);
    return Listener(
      onPointerDown: (_) => _set(true),
      onPointerUp: (_) => _set(false),
      onPointerCancel: (_) => _set(false),
      child: AnimatedScale(
        scale: _down && !reduce ? widget.scale : 1,
        duration: const Duration(milliseconds: 130),
        curve: Curves.easeOutCubic,
        child: widget.child,
      ),
    );
  }
}

/// 顶栏的专注倒计时胶囊：只在计时进行/暂停后出现，点击回到「专注」页。
class TingyuPomoTicker extends StatelessWidget {
  const TingyuPomoTicker({
    super.key,
    required this.onOpen,
    this.compact = false,
  });

  final VoidCallback onOpen;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context);
    return ListenableBuilder(
      listenable: PomodoroState.instance,
      builder: (context, _) {
        final state = PomodoroState.instance;
        final active = state.active;
        return AnimatedSwitcher(
          duration: const Duration(milliseconds: 220),
          switchInCurve: Curves.easeOutCubic,
          transitionBuilder: (child, animation) => FadeTransition(
            opacity: animation,
            child: ScaleTransition(
              scale: Tween<double>(begin: .92, end: 1).animate(animation),
              child: child,
            ),
          ),
          child: !active
              ? const SizedBox.shrink(key: ValueKey('pomo-idle'))
              : Tooltip(
                  key: const ValueKey('pomo-ticker'),
                  message: '打开番茄钟',
                  child: CitroGlassPanel(
                    quality: GlassQuality.standard,
                    borderRadius: BorderRadius.circular(CitroColors.radii.chip),
                    child: InkWell(
                      borderRadius: BorderRadius.circular(
                        CitroColors.radii.chip,
                      ),
                      onTap: onOpen,
                      child: Padding(
                        padding: EdgeInsets.symmetric(
                          horizontal: compact ? 10 : 14,
                          vertical: 8,
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(
                              state.running
                                  ? Icons.timer_rounded
                                  : Icons.timer_outlined,
                              size: 15,
                              color: p.accent,
                            ),
                            const SizedBox(width: 6),
                            Text(
                              state.timeText,
                              style: TextStyle(
                                fontSize: CitroType.caption,
                                fontWeight: FontWeight.w700,
                                color: p.accent,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
        );
      },
    );
  }
}

class TingyuPomodoroButton extends StatefulWidget {
  const TingyuPomodoroButton({super.key});

  @override
  State<TingyuPomodoroButton> createState() => _TingyuPomodoroButtonState();
}

class _TingyuPomodoroButtonState extends State<TingyuPomodoroButton> {
  @override
  void initState() {
    super.initState();
    PomodoroState.instance.ensureInit();
  }

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context);
    return ListenableBuilder(
      listenable: PomodoroState.instance,
      builder: (context, _) {
        final state = PomodoroState.instance;
        final ticking = state.active;
        return Semantics(
          button: true,
          label: ticking ? '番茄钟，还剩 ${state.timeText}' : '番茄钟',
          child: Tooltip(
            message: ticking ? '番茄钟 · 还剩 ${state.timeText}' : '番茄钟',
            child: MouseRegion(
              cursor: SystemMouseCursors.click,
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => showPomodoroOverlay(
                  context,
                  colors: _tingyuPomodoroColors(context),
                  nook: true,
                ),
                child: AnimatedContainer(
                  duration: const Duration(milliseconds: 180),
                  curve: CitroMotion.easeOut,
                  width: 38,
                  height: 38,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: ticking ? p.accent : p.surface,
                    shape: BoxShape.circle,
                    border: Border.all(color: ticking ? p.accent : p.border),
                  ),
                  child: AnimatedSwitcher(
                    duration: CitroMotion.popover,
                    switchInCurve: CitroMotion.easeOut,
                    switchOutCurve: CitroMotion.exit,
                    transitionBuilder: (child, anim) =>
                        FadeTransition(opacity: anim, child: child),
                    child: ticking
                        ? Padding(
                            key: const ValueKey('pomodoro-count'),
                            padding: const EdgeInsets.symmetric(horizontal: 3),
                            child: FittedBox(
                              fit: BoxFit.scaleDown,
                              child: Text(
                                state.timeText,
                                style: TextStyle(
                                  fontSize: CitroType.small,
                                  fontWeight: FontWeight.w700,
                                  height: 1,
                                  fontFeatures: const [
                                    FontFeature.tabularFigures(),
                                  ],
                                  color: p.onAccent,
                                ),
                              ),
                            ),
                          )
                        : Icon(
                            Icons.timer_outlined,
                            key: const ValueKey('pomodoro-icon'),
                            size: 18,
                            color: p.text,
                          ),
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

/// 从首页移过来的时间：日期 + 星期 + 时分秒，随听隅顶栏显示。
class TingyuTopClock extends StatefulWidget {
  const TingyuTopClock({super.key, this.compact = false});

  /// 窄屏只保留时分秒，避免顶栏和倒计时药丸挤在一起。
  final bool compact;

  @override
  State<TingyuTopClock> createState() => _TingyuTopClockState();
}

class _TingyuTopClockState extends State<TingyuTopClock> {
  DateTime _now = DateTime.now();
  Timer? _timer;
  bool _hover = false;

  @override
  void initState() {
    super.initState();
    _schedule();
  }

  void _schedule() {
    _timer?.cancel();
    final now = DateTime.now();
    final delay = Duration(milliseconds: 1000 - now.millisecond);
    _timer = Timer(delay, () {
      if (!mounted) return;
      setState(() => _now = DateTime.now());
      _schedule();
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context);
    const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    String two(int value) => value.toString().padLeft(2, '0');
    final timeStyle = TextStyle(
      fontFamily: AppFonts.mono,
      fontSize: widget.compact ? CitroType.title : CitroType.titleLg,
      fontWeight: CitroType.strong,
      height: 1.1,
      color: p.text,
    );
    final dateStyle = TextStyle(fontSize: CitroType.caption, color: p.muted);
    final timeWidth = _measureText(context, timeStyle, '88:88:88');
    final dateWidth =
        _measureText(context, dateStyle, '88.88') +
        5 +
        _measureText(context, dateStyle, '周五');
    final width = widget.compact ? timeWidth : math.max(timeWidth, dateWidth);
    return MouseRegion(
      cursor: SystemMouseCursors.basic,
      onEnter: (_) => setState(() => _hover = true),
      onExit: (_) => setState(() => _hover = false),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        curve: CitroMotion.easeOut,
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
        decoration: BoxDecoration(
          color: _hover ? p.soft.withValues(alpha: .6) : Colors.transparent,
          borderRadius: BorderRadius.circular(CitroColors.radii.small),
        ),
        child: SizedBox(
          width: width + 2,
          height: 46,
          child: FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerRight,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              mainAxisSize: MainAxisSize.min,
              children: [
                if (!widget.compact) ...[
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text('${_now.month}.${two(_now.day)}', style: dateStyle),
                      const SizedBox(width: 5),
                      Text(
                        week[_now.weekday % 7],
                        style: dateStyle.copyWith(fontWeight: FontWeight.w700),
                      ),
                    ],
                  ),
                  const SizedBox(height: 1),
                ],
                Text(
                  '${two(_now.hour)}:${two(_now.minute)}:${two(_now.second)}',
                  style: timeStyle,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  double _measureText(BuildContext context, TextStyle style, String text) {
    final painter = TextPainter(
      text: TextSpan(text: text, style: style),
      textDirection: TextDirection.ltr,
      textScaler: MediaQuery.textScalerOf(context),
      maxLines: 1,
    )..layout();
    return painter.width.ceilToDouble();
  }
}

/// 听隅的模块强调色：跟随全局主题色（由首页背景图取色），不再固定鼠尾草绿。
///
/// 浅色下用深一档的强调墨（文字 / 图标），深色下用亮一档的强调色；
/// 强调底上的文字反之。
// 沉浸式重设计：听雨也用背景取色派生的鲜明强调色（与全站主按钮一致）。
Color tingyuAccent(CitroColors c) => c.dark ? c.accent : c.accent2;
Color tingyuOnAccent(CitroColors c) => c.onAccent;

/// 听雨的沉浸背景：场景图（窗边雨景）的柔化版铺满整页，像 iOS「正在播放」
/// 页那样整片界面都染上封面的颜色。柔化图预先算好（见
/// [CitroBlendImage.softFor]），没有逐帧滤镜，四端都稳帧。
class _NookBackdrop extends StatelessWidget {
  final Widget child;

  const _NookBackdrop({required this.child});

  @override
  Widget build(BuildContext context) => CitroBackground(child: child);
}

/// 听隅的内部调色板。
///
/// 表面 / 文字 / 描边 / 语义色全部继承全局 CitroColors，只保留模块自己的
/// 强调色——旧版在这里重写了 10 个表面字段，深色下是带绿的 #191F1C/#242D27，
/// 和全局 #0E0F11/#17181B 放在一起明显偏色。
class Palette {
  final CitroColors c;
  const Palette(this.c);

  /// 直接取全局主题（已随首页背景图取色），不再按明暗挑静态令牌。
  static Palette of(BuildContext context) => Palette(context.c);

  bool get dark => c.dark;

  Color get bg => c.bg;
  Color get surface => c.surface;
  Color get subtle => c.surface2;
  Color get text => c.ink;
  Color get muted => c.inkSoft;
  Color get accent => tingyuAccent(c);
  Color get onAccent => tingyuOnAccent(c);

  /// 选中 / 软强调底：用强调色的淡色版（原来是固定的薄荷绿，和随背景
  /// 变化的强调色放在一起会撞色）。
  Color get soft => accent.withValues(alpha: dark ? .22 : .14);
  Color get border => c.line;
  Color get warning => c.stamp;
  Color get error => c.danger;
}

/// 声音分类的固定标识色（浅 / 深各一档）。
///
/// 这是「数据值」而不是主题色：分类颜色只用来区分雨声、森林、水流等类别，
/// 不参与主题切换，也已经有深 / 浅两套值，因此有意保留固定色值。
Color categoryColor(String category, bool dark) => switch (category) {
  '雨声' => dark ? const Color(0xff9fb0bd) : const Color(0xff6d8090),
  '森林' => dark ? const Color(0xffa9bf9e) : const Color(0xff70896a),
  '水流' => dark ? const Color(0xffa3c0c3) : const Color(0xff78969a),
  '风铃' => dark ? const Color(0xffd8c58f) : const Color(0xffb39a5d),
  '水下' => dark ? const Color(0xff93a9b8) : const Color(0xff5c7180),
  '城市' => dark ? const Color(0xffc3b8a8) : const Color(0xff8e8579),
  '篝火' => dark ? const Color(0xffd9a582) : const Color(0xffb87a55),
  '噪声' => dark ? const Color(0xffb4bcae) : const Color(0xff7d857a),
  '本地' => dark ? const Color(0xffaac4a2) : const Color(0xff4f6957),
  _ => dark ? const Color(0xffaac4a2) : const Color(0xff4f6957),
};

IconData categoryIcon(String category) => switch (category) {
  '雨声' => Icons.water_drop_outlined,
  '森林' => Icons.forest_outlined,
  '水流' => Icons.waves_outlined,
  '风铃' => Icons.wind_power_outlined,
  '水下' => Icons.bubble_chart_outlined,
  '城市' => Icons.location_city_outlined,
  '篝火' => Icons.local_fire_department_outlined,
  '噪声' => Icons.graphic_eq_outlined,
  '本地' => Icons.audio_file_outlined,
  _ => Icons.graphic_eq_outlined,
};

/// 听隅子树的 ThemeData：全部颜色来自传入的全局令牌（已随首页背景图取色）。
ThemeData buildNookTheme(CitroColors colors) {
  final p = Palette(colors);
  final dark = colors.dark;
  final scheme =
      ColorScheme.fromSeed(
        seedColor: p.accent,
        brightness: dark ? Brightness.dark : Brightness.light,
      ).copyWith(
        primary: p.accent,
        onPrimary: p.onAccent,
        // Material 组件（菜单 / 对话框）要不透明的 surface。
        surface: colors.sheet,
        onSurface: p.text,
        outline: p.border,
      );
  return ThemeData(
    useMaterial3: true,
    fontFamily: AppFonts.rounded,
    colorScheme: scheme,
    // 子树里的 context.c 也要拿到同一套令牌，不能掉回静态默认值。
    extensions: [CitroSkin(colors)],
    // 沉浸式：页面底由外层 _NookBackdrop（场景图 + 罩面）提供。
    scaffoldBackgroundColor: Colors.transparent,
    textTheme: TextTheme(
      bodyMedium: TextStyle(
        color: p.text,
        fontSize: CitroType.bodyLg,
        height: 1.5,
      ),
      bodySmall: TextStyle(
        color: p.muted,
        fontSize: CitroType.label,
        height: 1.5,
      ),
    ),
    dividerColor: p.border,
    splashFactory: NoSplash.splashFactory,
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(48, 48),
        padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 16),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(CitroColors.radii.inner),
        ),
        textStyle: const TextStyle(
          fontFamily: AppFonts.rounded,
          fontSize: CitroType.bodyLg,
          fontWeight: FontWeight.w700,
        ),
      ),
    ),
    // iOS 的「灰色胶囊」次要按钮：浅填充、无描边。
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(48, 44),
        foregroundColor: p.text,
        backgroundColor: colors.surface2,
        side: BorderSide.none,
        shape: const StadiumBorder(),
        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 14),
        textStyle: const TextStyle(
          fontFamily: AppFonts.rounded,
          fontSize: CitroType.body,
          fontWeight: FontWeight.w400,
        ),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        minimumSize: const Size(48, 48),
        foregroundColor: p.accent,
        textStyle: const TextStyle(
          fontFamily: AppFonts.rounded,
          fontSize: CitroType.body,
          fontWeight: FontWeight.w400,
        ),
      ),
    ),
    iconButtonTheme: IconButtonThemeData(
      style: IconButton.styleFrom(
        minimumSize: const Size(48, 48),
        foregroundColor: p.muted,
      ),
    ),
    // iOS 音量条：粗一点的圆头轨道 + 白色浮起圆钮。
    sliderTheme: SliderThemeData(
      trackHeight: 5,
      activeTrackColor: p.accent,
      inactiveTrackColor: colors.surface2.withValues(
        alpha: colors.dark ? .9 : .7,
      ),
      thumbColor: const Color(0xFFFFFFFF),
      overlayColor: p.accent.withValues(alpha: .12),
      thumbShape: const RoundSliderThumbShape(
        enabledThumbRadius: 11,
        elevation: 3,
        pressedElevation: 5,
      ),
      overlayShape: const RoundSliderOverlayShape(overlayRadius: 18),
      trackShape: const RoundedRectSliderTrackShape(),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: colors.surface2,
      contentPadding: const EdgeInsets.symmetric(horizontal: 18, vertical: 18),
      hintStyle: TextStyle(color: p.muted, fontSize: CitroType.body),
      labelStyle: TextStyle(color: p.muted, fontSize: CitroType.label),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(CitroColors.radii.inner),
        borderSide: BorderSide(color: p.border),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(CitroColors.radii.inner),
        borderSide: BorderSide(color: p.border),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(CitroColors.radii.inner),
        borderSide: BorderSide(color: p.accent, width: 1.5),
      ),
    ),
    tooltipTheme: TooltipThemeData(
      decoration: BoxDecoration(
        color: p.text,
        borderRadius: BorderRadius.circular(CitroColors.radii.xs),
      ),
      textStyle: TextStyle(
        color: p.bg,
        fontFamily: AppFonts.rounded,
        fontSize: CitroType.caption,
      ),
    ),
    popupMenuTheme: PopupMenuThemeData(
      color: colors.sheet,
      surfaceTintColor: Colors.transparent,
      elevation: 6,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(CitroColors.radii.inner),
        side: BorderSide(color: p.border),
      ),
      textStyle: TextStyle(
        color: p.text,
        fontFamily: AppFonts.rounded,
        fontSize: CitroType.body,
      ),
    ),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: p.text,
      contentTextStyle: TextStyle(
        color: p.bg,
        fontFamily: AppFonts.rounded,
        fontSize: CitroType.label,
      ),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(CitroColors.radii.small),
      ),
    ),
  );
}

/// 首屏之外的玻璃区块：滚到附近前只占位，避免打开听隅时一次性构建
/// 全部场景卡；一旦展开就保持挂载，回滚时不会消失。
class _LazyBelowFold extends StatefulWidget {
  final ValueListenable<double> scroll;
  final double activateAt;
  final double reserveHeight;
  final WidgetBuilder builder;

  const _LazyBelowFold({
    required this.scroll,
    required this.activateAt,
    required this.reserveHeight,
    required this.builder,
  });

  @override
  State<_LazyBelowFold> createState() => _LazyBelowFoldState();
}

class _LazyBelowFoldState extends State<_LazyBelowFold> {
  bool _built = false;

  @override
  void initState() {
    super.initState();
    _built = widget.scroll.value >= widget.activateAt;
    widget.scroll.addListener(_onScroll);
  }

  @override
  void didUpdateWidget(covariant _LazyBelowFold oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.scroll != widget.scroll) {
      oldWidget.scroll.removeListener(_onScroll);
      widget.scroll.addListener(_onScroll);
    }
  }

  @override
  void dispose() {
    widget.scroll.removeListener(_onScroll);
    super.dispose();
  }

  void _onScroll() {
    if (_built || widget.scroll.value < widget.activateAt) return;
    setState(() => _built = true);
  }

  @override
  Widget build(BuildContext context) {
    if (_built) return widget.builder(context);
    return SizedBox(height: widget.reserveHeight);
  }
}

class NookHome extends StatefulWidget {
  final NookController controller;
  final bool landscapeHeader;
  const NookHome({
    super.key,
    required this.controller,
    this.landscapeHeader = false,
  });
  @override
  State<NookHome> createState() => _NookHomeState();
}

class _NookHomeState extends State<NookHome> {
  NookController get c => widget.controller;
  int page = 0;
  // 翻页动画的方向与上一次页码（见 build 里的更新）。
  double _pageDir = 1;
  int _lastPage = 0;
  String category = '全部';
  String query = '';
  final search = TextEditingController();
  final ValueNotifier<double> _scrollOffset = ValueNotifier(0);
  static const nav = ['此刻', '专注', '声音', '收藏', '设置'];
  static const navIcons = [
    Icons.grid_view_outlined,
    Icons.timer_outlined,
    Icons.graphic_eq_outlined,
    Icons.bookmark_border_rounded,
    Icons.tune_rounded,
  ];

  @override
  void initState() {
    super.initState();
    PomodoroState.instance.ensureInit();
    PomodoroState.instance.audioHook = (play) async {
      if (play) {
        if (!c.playing && c.tracks.isNotEmpty) await c.send('play');
      } else if (c.playing) {
        await c.send('pause');
      }
    };
  }

  void openPage(int index) {
    if (page == index) return;
    setState(() => page = index);
  }

  void openBreathe() => breathe();

  @override
  void dispose() {
    // 保留钩子：离开听隅后，待办页的专注仍能自动播放/暂停混音。
    search.dispose();
    _scrollOffset.dispose();
    super.dispose();
  }

  void toast(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).hideCurrentSnackBar();
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        behavior: SnackBarBehavior.floating,
        duration: const Duration(seconds: 3),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(CitroColors.radii.small),
        ),
      ),
    );
  }

  Future<bool> act(
    String action, [
    Map<String, dynamic> data = const {},
  ]) async {
    final ok = await c.send(action, data);
    if (!ok) {
      final message = c.error ?? '操作没有完成，请再试一次。';
      if (message.contains('最多同时播放') && mounted) {
        ScaffoldMessenger.of(context).hideCurrentSnackBar();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(message),
            action: SnackBarAction(
              label: '调整混音',
              onPressed: () => setState(() => page = 0),
            ),
          ),
        );
      } else {
        toast(message);
      }
    }
    return ok;
  }

  Future<bool> setTrackVolume(String id, int value) async {
    final ok = await act('volume', {'id': id, 'value': value});
    if (ok && c.playing) {
      final silent =
          c.master == 0 ||
          (c.tracks.isNotEmpty &&
              c.tracks.every((t) => ((t['volume'] as num?) ?? 0) <= 0));
      if (silent) {
        await act('pause');
        toast('当前已静音。调高音量后，再点击播放。');
      }
    }
    return ok;
  }

  Future<bool> setMasterVolume(int value) async {
    final ok = await act('master', {'value': value});
    if (ok && value == 0 && c.playing) {
      await act('pause');
      toast('当前已静音。调高音量后，再点击播放。');
    }
    return ok;
  }

  void openLibrary() => setState(() {
    page = 2;
    category = '全部';
  });

  Future<bool> confirm(
    String title,
    String body, {
    String accept = '确认',
  }) async =>
      await showCitroDialog<bool>(
        context,
        builder: (ctx) => AlertDialog(
          title: Text(
            title,
            style: const TextStyle(fontSize: CitroType.titleLg),
          ),
          content: Text(body, style: const TextStyle(height: 1.7)),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('取消'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(accept),
            ),
          ],
        ),
      ) ??
      false;

  Future<bool> guardSwitch() async {
    if (!c.dirty) return true;
    final choice = await showCitroDialog<String>(
      context,
      builder: (ctx) => AlertDialog(
        title: const Text(
          '保存这份声音配方？',
          style: TextStyle(fontSize: CitroType.titleLg),
        ),
        content: const Text('当前混音有未保存的调整。保存后，下次就能直接回来。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, 'cancel'),
            child: const Text('取消'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, 'discard'),
            child: const Text('不保存并切换'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, 'save'),
            child: const Text('保存后切换'),
          ),
        ],
      ),
    );
    if (choice == 'save') return await saveMix();
    return choice == 'discard';
  }

  Future<void> loadScene(SceneSpec scene) async {
    if (!await guardSwitch()) return;
    final tracks = scene.tracks.entries
        .where((e) => c.available.contains(e.key))
        .map((e) => {'id': e.key, 'volume': e.value})
        .toList();
    if (tracks.length != scene.tracks.length) {
      toast('这个场景还有声音未就绪，请先试听其他声音。');
      return;
    }
    final keepTimer = c.hasTimer;
    if (await act('load', {
      'tracks': tracks,
      'title': scene.title,
      'autoplay': true,
    })) {
      if (!keepTimer) {
        await act('timer', {
          'seconds': scene.minutes * 60,
          'fadeSeconds': scene.fadeSeconds,
        });
      }
      c.markLoaded();
      if (keepTimer) toast('已切换场景，保留当前定时。');
    }
  }

  Future<void> loadFavorite(
    Map<String, dynamic> favorite, {
    bool autoplay = true,
  }) async {
    if (!await guardSwitch()) return;
    final all = validTracks(favorite['tracks']);
    final available = c.library.map((s) => s.id).toSet();
    final tracks = all.where((t) => available.contains(t['id'])).toList();
    if (tracks.isEmpty) {
      toast('组合中的声音已不可用，请先重新导入。');
      return;
    }
    if (tracks.length != all.length &&
        !await confirm(
          '有声音暂时不可用',
          '这份配方有 ${all.length - tracks.length} 个本地声音缺失。仅${autoplay ? '播放' : '载入'}其余可用声音？',
          accept: autoplay ? '播放可用声音' : '载入可用声音',
        )) {
      return;
    }
    final keepTimer = c.hasTimer;
    if (await act('load', {
      'tracks': tracks,
      'title': favorite['name'],
      'autoplay': autoplay,
    })) {
      await act('master', {
        'value': (favorite['master'] as num? ?? 70).clamp(0, 100),
      });
      if (!keepTimer && favorite['seconds'] is num) {
        await act('timer', {
          'seconds': favorite['seconds'],
          'fadeSeconds': favorite['fade'] ?? 30,
        });
      }
      c.markLoaded(favorite['id'] as String);
      c.touchFavorite(favorite['id'] as String);
      if (!autoplay) {
        toast('已载入“${favorite['name']}”，点击播放开始。');
      }
    }
  }

  Future<bool> saveMix() async {
    unawaited(c.loadFullFont());
    if (c.tracks.isEmpty) {
      toast('先加入至少一种声音，再保存配方。');
      return false;
    }
    final name = TextEditingController(text: c.title);
    var withTimer = false;
    var update = c.favoriteId != null;
    String? validation;
    final result = await showCitroSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      constraints: const BoxConstraints(maxWidth: 520),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => sheet(ctx, '保存一份安静', [
          Text(
            '把喜欢的声音比例留下来，下次一键播放。',
            style: TextStyle(
              color: Palette.of(ctx).muted,
              fontSize: CitroType.label,
            ),
          ),
          const SizedBox(height: 24),
          glassField(
            ctx,
            TextField(
              controller: name,
              autofocus: true,
              maxLength: 24,
              style: const TextStyle(fontSize: CitroType.bodyLg),
              decoration: InputDecoration(
                labelText: '混音名称',
                errorText: validation,
              ),
            ),
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: c.tracks
                .map(
                  (t) => smallTag(
                    ctx,
                    '${c.sound(t['id']).name} ${t['volume']}%',
                    icon: c.sound(t['id']).icon,
                  ),
                )
                .toList(),
          ),
          const SizedBox(height: 16),
          if (c.hasTimer)
            switchRow(
              ctx,
              title: '保存建议计时',
              subtitle: '保存时长与淡出，不保存剩余时间',
              value: withTimer,
              onChanged: (v) => setLocal(() => withTimer = v),
            ),
          if (c.favoriteId != null)
            switchRow(
              ctx,
              title: '更新原组合',
              subtitle: '关闭后另存为新组合',
              value: update,
              onChanged: (v) => setLocal(() => update = v),
            ),
          const SizedBox(height: 18),
          SizedBox(
            width: double.infinity,
            child: glassButton(
              ctx,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  const Icon(Icons.bookmark_add_outlined, size: 20),
                  const SizedBox(width: 8),
                  Text(update ? '更新组合' : '保存组合'),
                ],
              ),
              onTap: () {
                if (name.text.trim().isEmpty) {
                  setLocal(() => validation = '给这份混音起个名字。');
                  return;
                }
                if (c.saveFavorite(
                  name.text,
                  withTimer: withTimer,
                  update: update,
                )) {
                  Navigator.pop(ctx, true);
                } else {
                  setLocal(() => validation = c.error);
                }
              },
            ),
          ),
        ]),
      ),
    );
    if (result == true) toast('已保存到收藏。');
    return result == true;
  }

  Widget sheet(BuildContext ctx, String title, List<Widget> children) {
    final p = Palette.of(ctx);
    return ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.sizeOf(ctx).height * .92,
      ),
      child: CitroGlassPanel(
        borderRadius: BorderRadius.vertical(
          top: Radius.circular(CitroColors.radii.card),
        ),
        child: Padding(
          padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(ctx).bottom),
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(26, 16, 26, 28),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Center(
                  child: Container(
                    width: 32,
                    height: 4,
                    decoration: BoxDecoration(
                      color: p.border,
                      borderRadius: BorderRadius.circular(CitroColors.radii.xs),
                    ),
                  ),
                ),
                const SizedBox(height: 16),
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        title,
                        style: const TextStyle(
                          fontSize: CitroType.heading,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                    CitroGlassIconButton(
                      label: '关闭面板',
                      size: 40,
                      onTap: () => Navigator.pop(ctx),
                      icon: const Icon(Icons.close_rounded, size: 20),
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                ...children,
              ],
            ),
          ),
        ),
      ),
    );
  }

  Future<void> timerSheet() async {
    final savedMinutes = c.hasTimer
        ? (c.remaining / 60).round().clamp(1, 720)
        : 30;
    var hours = savedMinutes ~/ 60;
    var minutes = savedMinutes % 60;
    var fade = c.hasTimer ? c.timerFade : c.defaultFade;
    final hourInput = TextEditingController(text: '$hours');
    final minuteInput = TextEditingController(text: '$minutes');
    String? validation;
    await showCitroSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      constraints: const BoxConstraints(maxWidth: 520),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) {
          final total =
              (int.tryParse(hourInput.text) ?? 0) * 60 +
              (int.tryParse(minuteInput.text) ?? 0);
          final safeFade = total < 1
              ? 0
              : math.min(fade, math.min(total * 30, 120));
          final adjusted = fade > safeFade;
          final end = total >= 1 ? endClockText(total * 60) : null;
          return sheet(ctx, '定时关闭', [
            Text(
              '让声音在合适的时候停下来。渐弱包含在总时长内，暂停后倒计时仍继续。',
              style: TextStyle(
                color: Palette.of(ctx).muted,
                fontSize: CitroType.label,
                height: 1.5,
              ),
            ),
            const SizedBox(height: 24),
            Wrap(
              spacing: 10,
              runSpacing: 10,
              children: [10, 30, 60]
                  .map(
                    (m) => selectButton(
                      ctx,
                      '$m 分钟',
                      hours * 60 + minutes == m,
                      () => setLocal(() {
                        hours = m ~/ 60;
                        minutes = m % 60;
                        hourInput.text = '$hours';
                        minuteInput.text = '$minutes';
                        validation = null;
                      }),
                    ),
                  )
                  .toList(),
            ),
            const SizedBox(height: 20),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: glassField(
                    ctx,
                    TextField(
                      controller: hourInput,
                      keyboardType: TextInputType.number,
                      inputFormatters: [
                        FilteringTextInputFormatter.digitsOnly,
                        LengthLimitingTextInputFormatter(2),
                      ],
                      style: const TextStyle(fontSize: CitroType.bodyLg),
                      decoration: const InputDecoration(labelText: '小时'),
                      onChanged: (v) => setLocal(() {
                        hours = int.tryParse(v) ?? 0;
                        validation = null;
                      }),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: glassField(
                    ctx,
                    TextField(
                      controller: minuteInput,
                      keyboardType: TextInputType.number,
                      inputFormatters: [
                        FilteringTextInputFormatter.digitsOnly,
                        LengthLimitingTextInputFormatter(2),
                      ],
                      style: const TextStyle(fontSize: CitroType.bodyLg),
                      decoration: const InputDecoration(labelText: '分钟'),
                      onChanged: (v) => setLocal(() {
                        minutes = int.tryParse(v) ?? 0;
                        validation = null;
                      }),
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 22),
            const Text(
              '结束前渐弱',
              style: TextStyle(
                fontSize: CitroType.bodyLg,
                fontWeight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [0, 15, 30, 60, 120]
                  .map(
                    (s) => selectButton(
                      ctx,
                      s == 0 ? '关闭' : '$s 秒',
                      fade == s,
                      () => setLocal(() {
                        fade = s;
                        validation = null;
                      }),
                    ),
                  )
                  .toList(),
            ),
            const SizedBox(height: 18),
            Text(
              total < 1
                  ? '请选择 1 到 720 分钟的时长。'
                  : safeFade > 0
                  ? '最后 $safeFade 秒逐渐变轻，$end 结束。'
                  : '到点后直接停止，$end 结束。',
              style: TextStyle(
                fontSize: CitroType.label,
                color: validation != null
                    ? Palette.of(ctx).error
                    : Palette.of(ctx).muted,
                height: 1.5,
              ),
            ),
            if (adjusted)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  '时长较短，渐弱已调整为 $safeFade 秒。',
                  style: TextStyle(
                    fontSize: CitroType.label,
                    color: Palette.of(ctx).warning,
                    height: 1.5,
                  ),
                ),
              ),
            if (validation != null)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  validation!,
                  style: TextStyle(
                    fontSize: CitroType.label,
                    color: Palette.of(ctx).error,
                  ),
                ),
              ),
            const SizedBox(height: 22),
            SizedBox(
              width: double.infinity,
              child: glassButton(
                ctx,
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 14,
                ),
                onTap: () async {
                  final h = int.tryParse(hourInput.text) ?? 0;
                  final m = int.tryParse(minuteInput.text) ?? 0;
                  final value = h * 60 + m;
                  if (h < 0 ||
                      h > 12 ||
                      m < 0 ||
                      m > 59 ||
                      value < 1 ||
                      value > 720) {
                    setLocal(
                      () => validation = m > 59
                          ? '分钟请在 0 到 59 之间。'
                          : '请输入 1 到 720 分钟的时长。',
                    );
                    return;
                  }
                  final fadeValue = math.min(fade, math.min(value * 30, 120));
                  Navigator.pop(ctx);
                  if (await act('timer', {
                    'seconds': value * 60,
                    'fadeSeconds': fadeValue,
                  })) {
                    toast(
                      c.playing
                          ? fadeValue > 0
                                ? '计时已开始，最后 $fadeValue 秒渐弱。'
                                : '计时已开始，到点后停止。'
                          : '计时已准备，播放后开始。',
                    );
                  }
                },
                child: Center(
                  child: Text(
                    c.hasTimer
                        ? '重新计时'
                        : c.playing
                        ? '开始计时'
                        : '播放后开始',
                  ),
                ),
              ),
            ),
            if (c.hasTimer)
              Center(
                child: TextButton(
                  onPressed: () {
                    Navigator.pop(ctx);
                    act('cancelTimer');
                    toast('已取消定时，声音不受影响。');
                  },
                  child: const Text('取消当前定时'),
                ),
              ),
          ]);
        },
      ),
    );
  }

  Widget selectButton(
    BuildContext ctx,
    String text,
    bool selected,
    VoidCallback onTap, {
    bool enabled = true,
    Color? selectedColor,
  }) {
    final p = Palette.of(ctx);
    final selectionColor = selectedColor ?? p.accent;
    return Semantics(
      selected: selected,
      child: glassButton(
        ctx,
        onTap: enabled ? onTap : null,
        tint: selected ? selectionColor.withValues(alpha: .10) : null,
        child: Text(
          text,
          style: TextStyle(
            fontSize: CitroType.body,
            color: selected ? selectionColor : p.text,
            fontWeight: selected ? FontWeight.w700 : FontWeight.w400,
          ),
        ),
      ),
    );
  }

  Future<void> breathe() {
    final p = Palette.of(context);
    return showCitroGeneralDialog<void>(
      context: context,
      barrierDismissible: true,
      barrierLabel: '关闭呼吸',
      barrierColor: p.bg.withValues(alpha: .92),
      // 时长走 showCitroGeneralDialog 的默认值（modal 进 / modalReverse 退），与全站弹层一致。
      pageBuilder: (dialogContext, _, _) => Padding(
        padding: const EdgeInsets.all(12),
        child: LayoutBuilder(
          builder: (context, box) => Center(
            child: SizedBox(
              width: math.min(600, box.maxWidth),
              height: math.min(680, box.maxHeight),
              child: CitroGlassPanel(
                material: CitroGlassMaterial.clear,
                borderRadius: BorderRadius.circular(CitroColors.radii.page),
                child: MediaQuery.removePadding(
                  context: dialogContext,
                  removeTop: true,
                  removeBottom: true,
                  child: const BreathingPage(
                    reducedMotion: false,
                    compact: true,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
      transitionBuilder: (context, animation, _, child) => FadeTransition(
        opacity: animation,
        child: ScaleTransition(
          scale: Tween<double>(
            begin: .96,
            end: 1,
          ).animate(animation.drive(CurveTween(curve: Curves.easeOutCubic))),
          child: child,
        ),
      ),
    );
  }

  Future<void> importAudio() async {
    unawaited(c.loadFullFont());
    final before = c.locals.length;
    final ok = await act('import');
    if (!mounted) return;
    if (ok && c.locals.length > before) {
      setState(() {
        page = 2;
        category = '本地';
      });
      toast(kIsWeb ? '声音已保存在此浏览器，可以加入混音了。' : '声音已保存在此设备，可以加入混音了。');
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context);
    // 翻页方向：往序号大的页走时新页从右边进来，反之从左边。只在 page 真的
    // 变了的那一帧更新，之后过渡期间重建也不会把方向翻过来。
    if (page != _lastPage) {
      _pageDir = page > _lastPage ? 1 : -1;
      _lastPage = page;
    }
    return LayoutBuilder(
      builder: (context, constraints) {
        final desktop = constraints.maxWidth >= 850;
        final wide = constraints.maxWidth >= 1200;
        // 迷你播放器：手机上「此刻」页不显示（内容里已有大播放钮），
        // 其余页常驻；桌面 850–1200 有左侧栏时也常驻。
        final showMini = (desktop && !wide) || (!desktop && page != 0);
        return Scaffold(
          backgroundColor: Colors.transparent,
          body: SafeArea(
            top: !desktop,
            // 底部安全区由这里统一吃掉：玻璃导航条和迷你播放器都贴在
            // 安全区之上，内容区不会被系统手势条挡住。
            bottom: true,
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (desktop) sidebar(context),
                Expanded(
                  child: Column(
                    children: [
                      if (widget.landscapeHeader)
                        _landscapeHeader(context, desktop),
                      Expanded(
                        child: Stack(
                          children: [
                            Positioned.fill(
                              child: AnimatedSwitcher(
                                // 和主页（壳层）切 Tab 同一套：新旧两页整宽并排
                                // 横移，首尾相接、不重叠、不做透明度。
                                duration: CitroMotion.reduced(context)
                                    ? Duration.zero
                                    : CitroMotion.tabSlide,
                                switchInCurve: CitroMotion.tabSlideCurve,
                                switchOutCurve: CitroMotion.tabSlideCurve,
                                layoutBuilder: (current, previous) => Stack(
                                  fit: StackFit.expand,
                                  children: [...previous, ?current],
                                ),
                                transitionBuilder: (child, animation) {
                                  final isNew =
                                      child.key ==
                                          ValueKey('nook-page-$page') ||
                                      child.key ==
                                          const ValueKey('nook-loading');
                                  final slide = Tween<Offset>(
                                    begin: Offset(
                                      isNew ? _pageDir : -_pageDir,
                                      0,
                                    ),
                                    end: Offset.zero,
                                  ).animate(animation);
                                  // 旧页与新页各自独立图层，过渡时只合成不重绘整页。
                                  // 只做位移：整页透明度会强制离屏合成，玻璃页每帧会
                                  // 多一次全屏 saveLayer，首开/切页都会明显掉帧。
                                  return RepaintBoundary(
                                    child: SlideTransition(
                                      position: slide,
                                      child: child,
                                    ),
                                  );
                                },
                                child: !c.ready
                                    ? KeyedSubtree(
                                        key: const ValueKey('nook-loading'),
                                        child: loadingView(context),
                                      )
                                    : KeyedSubtree(
                                        key: ValueKey('nook-page-$page'),
                                        child: page == 3
                                            ? favoritesTab(context, desktop)
                                            : NotificationListener<
                                                ScrollNotification
                                              >(
                                                onNotification: (n) {
                                                  _scrollOffset.value =
                                                      n.metrics.pixels;
                                                  return false;
                                                },
                                                child: SingleChildScrollView(
                                                  key: PageStorageKey(
                                                    'page-$page',
                                                  ),
                                                  padding: EdgeInsets.fromLTRB(
                                                    desktop ? 34 : 20,
                                                    desktop ? 32 : 14,
                                                    desktop ? 34 : 20,
                                                    // 手机上浮动玻璃条 + 迷你播放器都要让开。
                                                    desktop
                                                        ? 34
                                                        : (showMini ? 160 : 72),
                                                  ),
                                                  child: ConstrainedBox(
                                                    constraints:
                                                        const BoxConstraints(
                                                          maxWidth: 1050,
                                                        ),
                                                    child: switch (page) {
                                                      1 => pomodoroPage(
                                                        context,
                                                        wide,
                                                      ),
                                                      2 => libraryPage(context),
                                                      4 => settingsPage(
                                                        context,
                                                      ),
                                                      _ => homePage(
                                                        context,
                                                        wide,
                                                        _scrollOffset,
                                                      ),
                                                    },
                                                  ),
                                                ),
                                              ),
                                      ),
                              ),
                            ),
                            // 迷你播放器浮在玻璃条上方，跟着页面走。
                            if (showMini)
                              Positioned(
                                left: 16,
                                right: 16,
                                bottom: !desktop ? 72 : 8,
                                child: miniPlayer(context),
                              ),
                            if (!desktop)
                              GlassTabBar(
                                tabs: const [],
                                tabsBuilder: (context) {
                                  final pomo = PomodoroState.instance;
                                  final ticking = pomo.active;
                                  return [
                                    GlassTab(
                                      label: '此刻',
                                      icon: Icons.grid_view_outlined,
                                    ),
                                    GlassTab(
                                      label: ticking && pomo.running
                                          ? pomo.timeText
                                          : '专注',
                                      semanticsLabel: ticking
                                          ? '专注 ${pomo.timeText}'
                                          : '专注',
                                      icon: Icons.timer_outlined,
                                      dot: ticking,
                                      dotColor: pomo.running
                                          ? p.accent
                                          : p.muted,
                                    ),
                                    const GlassTab(
                                      label: '声音',
                                      icon: Icons.graphic_eq_outlined,
                                    ),
                                    const GlassTab(
                                      label: '收藏',
                                      icon: Icons.bookmark_border_rounded,
                                    ),
                                    const GlassTab(
                                      label: '设置',
                                      icon: Icons.tune_rounded,
                                    ),
                                  ];
                                },
                                index: page,
                                onChanged: (i) => setState(() => page = i),
                                activeColor: p.accent,
                                inactiveColor: p.muted,
                                colors: p.c,
                                listenable: PomodoroState.instance,
                              ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
                if (wide)
                  CitroGlassPanel(
                    width: 300,
                    child: SingleChildScrollView(
                      padding: const EdgeInsets.fromLTRB(24, 32, 24, 28),
                      child: mixContents(context),
                    ),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _landscapeHeader(BuildContext context, bool desktop) {
    final p = Palette.of(context);
    return Padding(
      padding: EdgeInsets.fromLTRB(desktop ? 34 : 20, 14, desktop ? 34 : 20, 0),
      child: Row(
        children: [
          if (!desktop) brand(context, compact: true),
          const Spacer(),
          TingyuPomoTicker(onOpen: () => openPage(1)),
          Tooltip(
            message: '呼吸练习',
            child: CitroGlassIconButton(
              label: '呼吸练习',
              onTap: breathe,
              size: 38,
              icon: Icon(
                Icons.self_improvement_outlined,
                size: 20,
                color: p.text,
              ),
            ),
          ),
          const SizedBox(width: 4),
          Padding(
            padding: EdgeInsets.only(
              right: CitroDesktopShell.windowControlsInset,
            ),
            child: TingyuTopClock(),
          ),
        ],
      ),
    );
  }

  Widget loadingView(BuildContext context) => Center(
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(Icons.spa_outlined, size: 36, color: Palette.of(context).accent),
        const SizedBox(height: 20),
        const Text('正在整理你的声音空间', style: TextStyle(fontSize: CitroType.bodyLg)),
        const SizedBox(height: 20),
        const SizedBox(
          width: 140,
          child: LinearProgressIndicator(minHeight: 2),
        ),
      ],
    ),
  );

  Widget brand(BuildContext context, {bool compact = false}) {
    final p = Palette.of(context);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Flexible(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                '听隅',
                maxLines: 1,
                softWrap: false,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontFamily: AppFonts.rounded,
                  fontSize: compact ? CitroType.subtitle : CitroType.heading,
                  fontWeight: CitroType.strong,
                  letterSpacing: 3,
                  color: p.text,
                ),
              ),
              if (!compact)
                Text(
                  'QUIET NOOK',
                  maxLines: 1,
                  softWrap: false,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: CitroType.small,
                    letterSpacing: 1.8,
                    color: p.muted,
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }

  Widget sidebar(BuildContext context) {
    final p = Palette.of(context);
    // 侧栏是浮在场景图上的一层薄磨砂；外面再套一层悬浮外框，圆角和阴影
    // 与首页 tab 栏一致。
    return CitroFloatingRailFrame(
      child: CitroGlassSurface(
        width: 194,
        borderRadius: BorderRadius.circular(CitroColors.radii.card),
        material: CitroGlassMaterial.regular,
        padding: const EdgeInsets.fromLTRB(22, 34, 18, 24),
        scope: CitroGlassScope.tabBar,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            CitroGlassIconButton(
              icon: Icon(
                Icons.arrow_back_ios_new_rounded,
                size: 15,
                color: p.text,
              ),
              label: '返回',
              onTap: () => _closeTingyu(context),
              size: 34,
            ),
            const SizedBox(height: 20),
            brand(context),
            const SizedBox(height: 54),
            for (var i = 0; i < nav.length; i++) ...[
              if (i == 4)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: sidebarBreathe(context),
                ),
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: _NookPressScale(
                  scale: .98,
                  child: Semantics(
                    selected: page == i,
                    child: Builder(
                      builder: (context) {
                        final item = InkWell(
                          borderRadius: BorderRadius.circular(
                            CitroColors.radii.small,
                          ),
                          onTap: () => setState(() => page = i),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 18,
                              vertical: 16,
                            ),
                            child: Row(
                              children: [
                                Icon(
                                  navIcons[i],
                                  color: page == i ? p.accent : p.muted,
                                  size: 20,
                                ),
                                const SizedBox(width: 16),
                                Expanded(
                                  child: Text(
                                    nav[i],
                                    style: TextStyle(
                                      fontSize: CitroType.bodyLg,
                                      fontWeight: page == i
                                          ? FontWeight.w700
                                          : FontWeight.w400,
                                      color: page == i ? p.accent : p.muted,
                                    ),
                                  ),
                                ),
                                if (i == 1)
                                  ListenableBuilder(
                                    listenable: PomodoroState.instance,
                                    builder: (context, _) {
                                      final pomo = PomodoroState.instance;
                                      if (!pomo.active) {
                                        return const SizedBox.shrink();
                                      }
                                      return Text(
                                        pomo.timeText,
                                        style: TextStyle(
                                          fontSize: CitroType.small,
                                          fontWeight: FontWeight.w700,
                                          color: p.accent,
                                          fontFeatures: const [
                                            FontFeature.tabularFigures(),
                                          ],
                                        ),
                                      );
                                    },
                                  ),
                              ],
                            ),
                          ),
                        );
                        return page == i
                            ? CitroGlassPanel(
                                quality: GlassQuality.standard,
                                borderRadius: BorderRadius.circular(
                                  CitroColors.radii.small,
                                ),

                                child: item,
                              )
                            : item;
                      },
                    ),
                  ),
                ),
              ),
            ],
            const Spacer(),
            pomoSideCard(context),
          ],
        ),
      ),
    );
  }

  Widget sidebarBreathe(BuildContext context) {
    final p = Palette.of(context);
    return Semantics(
      button: true,
      excludeSemantics: true,
      label: '呼吸练习，1 分钟',
      child: CitroGlassPanel(
        quality: GlassQuality.standard,
        borderRadius: BorderRadius.circular(CitroColors.radii.small),
        child: InkWell(
          borderRadius: BorderRadius.circular(CitroColors.radii.small),
          hoverColor: p.accent.withValues(alpha: .06),
          onTap: breathe,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
            child: Row(
              children: [
                Icon(Icons.self_improvement_outlined, color: p.muted, size: 20),
                const SizedBox(width: 16),
                Expanded(
                  child: Text(
                    '呼吸',
                    style: TextStyle(
                      fontSize: CitroType.bodyLg,
                      color: p.muted,
                    ),
                  ),
                ),
                CitroGlassPanel(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 4,
                  ),
                  borderRadius: BorderRadius.circular(CitroColors.radii.xs),

                  child: Text(
                    '1 分钟',
                    style: TextStyle(
                      fontSize: CitroType.small,
                      fontWeight: FontWeight.w700,
                      color: p.accent,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget pomoSideCard(BuildContext context) {
    final p = Palette.of(context);
    return ListenableBuilder(
      listenable: PomodoroState.instance,
      builder: (context, _) {
        final state = PomodoroState.instance;
        return AnimatedSwitcher(
          duration: const Duration(milliseconds: 220),
          switchInCurve: Curves.easeOutCubic,
          switchOutCurve: Curves.easeInCubic,
          transitionBuilder: (child, animation) => FadeTransition(
            opacity: animation,
            child: SizeTransition(
              sizeFactor: animation,
              alignment: Alignment.topCenter,
              child: child,
            ),
          ),
          child: !state.active
              ? const SizedBox.shrink(key: ValueKey('pomo-side-idle'))
              : Padding(
                  key: const ValueKey('pomo-side'),
                  padding: const EdgeInsets.only(bottom: 4),
                  child: CitroGlassPanel(
                    quality: GlassQuality.standard,
                    borderRadius: BorderRadius.circular(
                      CitroColors.radii.inner,
                    ),

                    child: InkWell(
                      borderRadius: BorderRadius.circular(
                        CitroColors.radii.inner,
                      ),
                      onTap: () => openPage(1),
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(14, 12, 12, 12),
                        child: Row(
                          children: [
                            Icon(
                              state.running
                                  ? Icons.timer_rounded
                                  : Icons.timer_outlined,
                              size: 20,
                              color: p.accent,
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    state.modeLabel,
                                    style: TextStyle(
                                      fontSize: CitroType.small,
                                      color: p.muted,
                                    ),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    state.timeText,
                                    style: TextStyle(
                                      fontSize: CitroType.title,
                                      fontWeight: FontWeight.w700,
                                      color: p.accent,
                                      fontFeatures: const [
                                        FontFeature.tabularFigures(),
                                      ],
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            Icon(
                              Icons.chevron_right_rounded,
                              size: 18,
                              color: p.accent,
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
        );
      },
    );
  }

  Widget pageHeading(
    BuildContext context,
    String title,
    String subtitle, {
    Widget? trailing,
  }) {
    final p = Palette.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 26),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // iOS 大标题。
                Text(
                  title,
                  style: const TextStyle(
                    fontFamily: AppFonts.rounded,
                    fontSize: 30,
                    height: 1.2,
                    fontWeight: CitroType.strong,
                    letterSpacing: -.6,
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  subtitle,
                  style: TextStyle(
                    color: p.muted,
                    fontSize: CitroType.label,
                    height: 1.45,
                  ),
                ),
              ],
            ),
          ),
          ?trailing,
        ],
      ),
    );
  }

  String get homeStatus {
    final parts = <String>['${c.tracks.length} 种声音'];
    final silent =
        c.tracks.isNotEmpty &&
        (c.master == 0 ||
            c.tracks.every((t) => ((t['volume'] as num?) ?? 0) <= 0));
    if (c.timerStatus == 'expired') {
      parts.add('声音已按计划停止');
    } else if (c.timerStatus == 'fading') {
      parts.add('正在渐弱 · ${clockText(c.remaining)}');
    } else if (silent) {
      parts.add('当前已静音');
    } else if (c.hasTimer) {
      parts.add(
        c.timerStatus == 'armed'
            ? '播放后开始计时'
            : c.playing
            ? '正在播放'
            : '计时中',
      );
    } else if (c.playing) {
      parts.add('正在播放');
    } else if (c.tracks.isNotEmpty) {
      parts.add('准备好了，就从这里开始');
    } else {
      parts.add('先选一份安静');
    }
    if (c.dirty) parts.add('有未保存修改');
    return parts.join(' · ');
  }

  String? get timerCaption {
    if (c.timerStatus == 'expired') {
      return '声音已按计划停止；再次播放不会自动重新计时。';
    }
    if (!c.hasTimer) return null;
    final end = endClockText(c.remaining);
    final fade = c.timerFade;
    final fadeText = fade > 0 ? '最后 $fade 秒渐弱' : '到点直接停止';
    if (c.timerStatus == 'armed') {
      return '播放后开始 · ${(c.timerDuration / 60).round()} 分钟 · $fadeText';
    }
    if (c.timerStatus == 'fading') {
      return '正在渐弱 · $end 结束';
    }
    return '剩余 ${clockText(c.remaining)} · $end 结束 · $fadeText';
  }

  Widget pomodoroPage(BuildContext context, bool wide) {
    final p = Palette.of(context);
    return ListenableBuilder(
      listenable: PomodoroState.instance,
      builder: (context, _) {
        final state = PomodoroState.instance;
        final timerCard = PomodoroCard(
          colors: _tingyuPomodoroColors(context),
          showHeader: false,
          showClose: false,
          showLongSlider: false,
          minHeight: 580,
        );
        final settingsCard = _pomoSettingsCard(context, state);
        final statsCard = _pomoStatsCard(context, state);
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            pageHeading(
              context,
              '专注',
              '把注意力放回此刻。',
              trailing: Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 8,
                ),
                decoration: BoxDecoration(
                  color: p.soft,
                  borderRadius: BorderRadius.circular(CitroColors.radii.chip),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(Icons.spa_outlined, size: 14, color: p.accent),
                    const SizedBox(width: 6),
                    Text(
                      '今日 ${state.todayMinutes} 分钟',
                      style: TextStyle(
                        fontSize: CitroType.caption,
                        fontWeight: FontWeight.w700,
                        color: p.accent,
                      ),
                    ),
                  ],
                ),
              ),
            ),
            LayoutBuilder(
              builder: (context, box) {
                if (box.maxWidth >= 680) {
                  return Column(
                    children: [
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(flex: 6, child: timerCard),
                          const SizedBox(width: 20),
                          Expanded(flex: 5, child: settingsCard),
                        ],
                      ),
                      statsCard,
                    ],
                  );
                }
                return Column(
                  children: [
                    timerCard,
                    const SizedBox(height: 18),
                    settingsCard,
                    statsCard,
                  ],
                );
              },
            ),
            const SizedBox(height: 8),
            Text(
              '提示：计时在切换到其他页面或后台后仍会继续；系统仍可能因省电策略暂停音频，请勿将计时用作系统闹钟。',
              style: TextStyle(
                fontSize: CitroType.caption,
                color: p.muted,
                height: 1.7,
              ),
            ),
          ],
        );
      },
    );
  }

  Widget _pomoSettingsCard(BuildContext context, PomodoroState state) {
    final p = Palette.of(context);
    final summary =
        '${state.focusMinutes} 分钟专注 · ${state.shortMinutes} 分钟短休 · 每 ${state.longEvery} 轮长休';
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 580),
      child: CitroCard(
        margin: const EdgeInsets.only(bottom: 20),
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        '节奏',
                        style: TextStyle(
                          fontSize: CitroType.title,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 6),
                      Text(
                        summary,
                        style: TextStyle(
                          fontSize: CitroType.caption,
                          color: p.muted,
                          height: 1.5,
                        ),
                      ),
                    ],
                  ),
                ),
                CitroGlassIconButton(
                  label: '调节时长与间隔',
                  size: 40,
                  onTap: () => _openDurationSettings(context),
                  icon: const Icon(Icons.tune_rounded, size: 20),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Divider(height: 28, color: p.border),
            _pomoSwitch(
              context,
              icon: Icons.autorenew_rounded,
              title: '自动开始下一阶段',
              subtitle: '专注和休息自动衔接，适合不想被打断的节奏。',
              value: state.autoStart,
              onChanged: state.setAutoStart,
            ),
            _pomoSwitch(
              context,
              icon: Icons.headphones_outlined,
              title: '专注时播放当前混音',
              subtitle: c.tracks.isEmpty
                  ? '当前还没有混音。'
                  : '${c.tracks.length} 种声音，开始专注时自动播放。',
              value: state.playWithFocus,
              onChanged: state.setPlayWithFocus,
            ),
            _pomoSwitch(
              context,
              icon: Icons.pause_circle_outline_rounded,
              title: '休息时暂停混音',
              subtitle: '让耳朵也一起休息。',
              value: state.pauseOnBreak,
              onChanged: state.setPauseOnBreak,
            ),
            Divider(height: 30, color: p.border),
            _pomoSwitch(
              context,
              icon: Icons.notifications_active_outlined,
              title: '结束提示音',
              subtitle: '一声轻轻的提示，不改变正在播放的声音。',
              value: state.chime,
              onChanged: state.setChime,
            ),
            if (state.chime) ...[
              const SizedBox(height: 4),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  selectButton(
                    context,
                    '清铃',
                    !state.chimeKindWood,
                    () => state.setChimeKind('bell'),
                  ),
                  selectButton(
                    context,
                    '木鱼',
                    state.chimeKindWood,
                    () => state.setChimeKind('wood'),
                  ),
                  CitroGlassIconButton(
                    label: '试听提示音',
                    size: 40,
                    onTap: state.chimePreview,
                    icon: const Icon(Icons.volume_up_outlined, size: 20),
                  ),
                ],
              ),
              const SizedBox(height: 4),
              Row(
                children: [
                  Icon(Icons.volume_down_outlined, size: 20, color: p.muted),
                  Expanded(
                    child: CitroGlassSlider(
                      value: state.chimeVolume.toDouble(),
                      max: 100,
                      divisions: 20,
                      label: '${state.chimeVolume}%',
                      activeColor: p.accent,
                      onChanged: (v) => state.setChimeVolume(v.round()),
                      onChangeEnd: (_) => state.chimePreview(),
                    ),
                  ),
                  SizedBox(
                    width: 38,
                    child: Text(
                      '${state.chimeVolume}%',
                      textAlign: TextAlign.end,
                      style: TextStyle(
                        fontSize: CitroType.caption,
                        color: p.muted,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ),
                ],
              ),
            ],
            _pomoSwitch(
              context,
              icon: Icons.notifications_outlined,
              title: '番茄钟通知',
              subtitle: _notificationHint(state),
              value: state.notify,
              onChanged: state.setNotify,
            ),
            if (state.notificationPermission == 'denied')
              Padding(
                padding: const EdgeInsets.only(left: 34, top: 2),
                child: Text(
                  '系统通知被拒绝；可在系统设置中重新允许。',
                  style: TextStyle(fontSize: CitroType.caption, color: p.muted),
                ),
              ),
          ],
        ),
      ),
    );
  }

  String _notificationHint(PomodoroState state) =>
      switch (state.notificationPermission) {
        'granted' => state.notify ? '番茄钟结束会发送系统通知。' : '番茄钟通知已关闭；结束时会显示页内提醒。',
        'denied' => '系统已拒绝通知；结束时会显示页内提醒。',
        _ => '开始番茄钟时会请求系统通知权限。',
      };

  /// 开关行：图标（可选）+ 标题 / 副标题 + iOS 27 玻璃开关。
  Widget switchRow(
    BuildContext context, {
    IconData? icon,
    required String title,
    String? subtitle,
    required bool value,
    required ValueChanged<bool> onChanged,
  }) {
    final p = Palette.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        children: [
          if (icon != null) ...[
            Icon(icon, size: 20, color: p.muted),
            const SizedBox(width: 12),
          ],
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: CitroType.body,
                    fontWeight: FontWeight.w400,
                  ),
                ),
                if (subtitle != null) ...[
                  const SizedBox(height: 2),
                  Text(
                    subtitle,
                    style: TextStyle(
                      fontSize: CitroType.meta,
                      color: p.muted,
                      height: 1.5,
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(width: 12),
          CitroSwitch(
            value: value,
            onChanged: onChanged,
            activeColor: p.accent,
            colors: p.c,
          ),
        ],
      ),
    );
  }

  Widget _pomoSwitch(
    BuildContext context, {
    required IconData icon,
    required String title,
    required String subtitle,
    required bool value,
    required ValueChanged<bool> onChanged,
  }) => switchRow(
    context,
    icon: icon,
    title: title,
    subtitle: subtitle,
    value: value,
    onChanged: onChanged,
  );

  Widget _pomoStatsCard(BuildContext context, PomodoroState state) {
    final p = Palette.of(context);
    final color = p.accent;
    return settingSection(context, '专注记录', [
      Row(
        children: [
          Expanded(child: _pomoStat(context, '${state.todayMinutes}', '今天分钟')),
          Container(width: 1, height: 38, color: p.border),
          Expanded(child: _pomoStat(context, '${state.todayCount}', '完成次数')),
          Container(width: 1, height: 38, color: p.border),
          Expanded(child: _pomoStat(context, '${state.streakDays}', '连续天数')),
        ],
      ),
      const SizedBox(height: 22),
      Row(
        children: [
          Text(
            '最近 7 天',
            style: TextStyle(
              fontSize: CitroType.meta,
              fontWeight: FontWeight.w700,
              color: p.muted,
            ),
          ),
          const Spacer(),
          Text(
            '本周 ${state.weekMinutes.fold<int>(0, (a, b) => a + b)} 分钟',
            style: TextStyle(fontSize: CitroType.caption, color: p.muted),
          ),
        ],
      ),
      const SizedBox(height: 12),
      _pomoWeekChart(context, color, state.weekMinutes),
      if (state.sessions.isEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 10),
          child: Text(
            '完成一次专注后，这里会留下记录。',
            style: TextStyle(fontSize: CitroType.caption, color: p.muted),
          ),
        ),
      const SizedBox(height: 8),
      Align(
        alignment: Alignment.centerRight,
        child: TextButton.icon(
          onPressed: state.sessions.isEmpty ? null : state.clearHistory,
          icon: const Icon(Icons.delete_sweep_outlined, size: 18),
          label: const Text('清空记录'),
          style: TextButton.styleFrom(foregroundColor: p.muted),
        ),
      ),
    ]);
  }

  Widget _pomoStat(BuildContext context, String value, String label) {
    final p = Palette.of(context);
    return Column(
      children: [
        Text(
          value,
          style: TextStyle(
            fontSize: CitroType.heading,
            fontWeight: FontWeight.w700,
            color: p.text,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
        const SizedBox(height: 3),
        Text(
          label,
          style: TextStyle(fontSize: CitroType.caption, color: p.muted),
        ),
      ],
    );
  }

  Widget _pomoWeekChart(BuildContext context, Color color, List<int> values) {
    final p = Palette.of(context);
    final max = math.max(1, values.fold<int>(0, (a, b) => a > b ? a : b));
    final now = DateTime.now();
    return Row(
      crossAxisAlignment: CrossAxisAlignment.end,
      children: List.generate(7, (i) {
        final day = DateTime(
          now.year,
          now.month,
          now.day,
        ).subtract(Duration(days: 6 - i));
        final minutes = values[i];
        final height = 6 + (minutes / max) * 54;
        return Expanded(
          child: Semantics(
            label: '${day.month} 月 ${day.day} 日，专注 $minutes 分钟',
            child: Column(
              children: [
                SizedBox(
                  height: 64,
                  child: Align(
                    alignment: Alignment.bottomCenter,
                    child: AnimatedContainer(
                      duration: const Duration(milliseconds: 300),
                      curve: CitroMotion.easeOut,
                      width: 15,
                      height: height,
                      decoration: BoxDecoration(
                        color: minutes == 0
                            ? p.border
                            : i == 6
                            ? color
                            : color.withValues(alpha: .45),
                        borderRadius: BorderRadius.circular(
                          CitroColors.radii.xs,
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  i == 6 ? '今' : '${day.day}',
                  style: TextStyle(
                    fontSize: CitroType.small,
                    color: i == 6 ? p.accent : p.muted,
                    fontWeight: i == 6 ? FontWeight.w700 : FontWeight.w400,
                  ),
                ),
              ],
            ),
          ),
        );
      }),
    );
  }

  Future<void> _openDurationSettings(BuildContext context) {
    final p = Palette.of(context);
    return showCitroGeneralDialog<void>(
      context: context,
      barrierDismissible: true,
      barrierLabel: '关闭时长设置',
      barrierColor: p.bg.withValues(alpha: .92),
      // 时长走 showCitroGeneralDialog 的默认值（modal 进 / modalReverse 退），与全站弹层一致。
      pageBuilder: (dialogContext, _, _) => Padding(
        padding: const EdgeInsets.all(20),
        child: LayoutBuilder(
          builder: (context, box) => Center(
            child: SizedBox(
              width: math.min(560, box.maxWidth),
              height: math.min(560, box.maxHeight),
              child: CitroGlassPanel(
                borderRadius: BorderRadius.circular(CitroColors.radii.page),
                child: DefaultTextStyle.merge(
                  style: const TextStyle(decoration: TextDecoration.none),
                  child: SafeArea(
                    child: ListenableBuilder(
                      listenable: PomodoroState.instance,
                      builder: (context, _) => Column(
                        children: [
                          Padding(
                            padding: const EdgeInsets.fromLTRB(20, 16, 12, 4),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        '时长与间隔',
                                        style: TextStyle(
                                          fontSize: CitroType.titleLg,
                                          fontWeight: FontWeight.w700,
                                          color: p.text,
                                        ),
                                      ),
                                      const SizedBox(height: 4),
                                      Text(
                                        '只调整专注、休息和长休节奏。',
                                        style: TextStyle(
                                          fontSize: CitroType.caption,
                                          color: p.muted,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                CitroGlassIconButton(
                                  label: '关闭',
                                  size: 40,
                                  onTap: () => Navigator.of(context).pop(),
                                  icon: const Icon(Icons.close_rounded),
                                ),
                              ],
                            ),
                          ),
                          Expanded(
                            child: SingleChildScrollView(
                              padding: const EdgeInsets.fromLTRB(
                                20,
                                12,
                                20,
                                24,
                              ),
                              child: _pomoDurationSettingsBody(context),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
      transitionBuilder: (context, animation, _, child) => FadeTransition(
        opacity: animation,
        child: ScaleTransition(
          scale: Tween<double>(
            begin: .96,
            end: 1,
          ).animate(animation.drive(CurveTween(curve: Curves.easeOutCubic))),
          child: child,
        ),
      ),
    );
  }

  Widget _pomoDurationSettingsBody(BuildContext context) {
    final p = Palette.of(context);
    final state = PomodoroState.instance;
    final locked = state.running;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _pomoDurationRow(
          context,
          '专注时长',
          'focus',
          const [15, 25, 45, 60],
          state.focusMinutes,
          locked,
        ),
        const SizedBox(height: 18),
        _pomoDurationRow(
          context,
          '短休息',
          'short',
          const [5, 10, 15],
          state.shortMinutes,
          locked,
        ),
        const SizedBox(height: 18),
        _pomoDurationRow(
          context,
          '长休息',
          'long',
          const [15, 20, 30],
          state.longMinutes,
          locked,
        ),
        if (locked)
          Padding(
            padding: const EdgeInsets.only(top: 10),
            child: Text(
              '暂停或结束后可以调整时长。',
              style: TextStyle(fontSize: CitroType.caption, color: p.muted),
            ),
          ),
        const SizedBox(height: 6),
        Divider(height: 30, color: p.border),
        Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '长休息间隔',
                    style: TextStyle(
                      fontSize: CitroType.body,
                      fontWeight: FontWeight.w700,
                      color: p.text,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '每完成 ${state.longEvery} 轮专注，进入一次长休息。',
                    style: TextStyle(
                      fontSize: CitroType.meta,
                      color: p.muted,
                      height: 1.5,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 12),
            CitroGlassPanel(
              borderRadius: BorderRadius.circular(CitroColors.radii.small),

              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  CitroGlassIconButton(
                    label: '减少轮数',
                    size: 38,
                    enabled: state.longEvery > 2,
                    onTap: () => state.setLongEvery(state.longEvery - 1),
                    icon: const Icon(Icons.remove_rounded, size: 18),
                  ),
                  Text(
                    '${state.longEvery}',
                    style: TextStyle(
                      fontSize: CitroType.body,
                      fontWeight: FontWeight.w700,
                      color: p.text,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                  CitroGlassIconButton(
                    label: '增加轮数',
                    size: 38,
                    enabled: state.longEvery < 8,
                    onTap: () => state.setLongEvery(state.longEvery + 1),
                    icon: const Icon(Icons.add_rounded, size: 18),
                  ),
                ],
              ),
            ),
          ],
        ),
      ],
    );
  }

  Widget _pomoDurationRow(
    BuildContext context,
    String label,
    String target,
    List<int> presets,
    int current,
    bool locked,
  ) {
    final p = Palette.of(context);
    final custom = !presets.contains(current);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: TextStyle(
            fontSize: CitroType.body,
            fontWeight: FontWeight.w700,
            color: p.text,
          ),
        ),
        const SizedBox(height: 10),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final minutes in presets)
              selectButton(
                context,
                '$minutes 分钟',
                current == minutes,
                () => PomodoroState.instance.setDuration(target, minutes),
                enabled: !locked,
                selectedColor: p.text,
              ),
            selectButton(
              context,
              custom ? '$current 分钟' : '自定义',
              custom,
              () => _editPomodoroDuration(context, target, current),
              enabled: !locked,
              selectedColor: p.text,
            ),
          ],
        ),
        if (custom)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text(
              '当前为自定义时长',
              style: TextStyle(
                fontSize: CitroType.caption,
                color: Palette.of(context).muted,
              ),
            ),
          ),
      ],
    );
  }

  Future<void> _editPomodoroDuration(
    BuildContext context,
    String target,
    int current,
  ) async {
    final controller = TextEditingController(text: '$current');
    final name = switch (target) {
      'short' => '短休息',
      'long' => '长休息',
      _ => '专注',
    };
    final result = await showCitroDialog<int>(
      context,
      builder: (ctx) => AlertDialog(
        title: Text('$name 时长'),
        content: glassField(
          ctx,
          TextField(
            controller: controller,
            autofocus: true,
            keyboardType: TextInputType.number,
            decoration: const InputDecoration(suffixText: '分钟'),
            onSubmitted: (v) {
              final value = int.tryParse(v.trim());
              if (value != null) Navigator.of(ctx).pop(value);
            },
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () =>
                Navigator.of(ctx).pop(int.tryParse(controller.text.trim())),
            child: const Text('确定'),
          ),
        ],
      ),
    );
    controller.dispose();
    if (result == null) return;
    final minutes = switch (target) {
      'short' => result.clamp(1, 60),
      'long' => result.clamp(5, 120),
      _ => result.clamp(5, 180),
    };
    PomodoroState.instance.setDuration(target, minutes);
  }

  Widget homePage(
    BuildContext context,
    bool wide,
    ValueListenable<double> scroll,
  ) {
    final p = Palette.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        pageHeading(context, '为现在，留一点安静。', '给自己，留一小片安静。'),
        // 「正在播放」卡：封面铺满上半张卡，混音名和状态压在封面底部的
        // 暗色渐变上（Apple Music 的排法）；下半张是磨砂底的播放控件。
        // 圆角和其他卡片统一。
        CitroGlassPanel(
          borderRadius: BorderRadius.circular(CitroColors.radii.card),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              ClipRRect(
                borderRadius: BorderRadius.vertical(
                  top: Radius.circular(CitroColors.radii.card),
                ),
                child: AspectRatio(
                  aspectRatio: MediaQuery.sizeOf(context).width < 600
                      ? 1.35
                      : 2.3,
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      Image.asset(
                        'assets/tingyu/rain-nook.webp',
                        fit: BoxFit.cover,
                        alignment: const Alignment(0, .25),
                        // 封面按卡片宽度解码：原图 2K 级别，整张解码在低端机会
                        // 占到数十 MB；1200 已覆盖平板/桌面宽屏的清晰度。
                        cacheWidth: 1200,
                        semanticLabel: '雨落在窗外，窗边放着书和一杯茶的水彩画',
                      ),
                      const DecoratedBox(
                        decoration: BoxDecoration(
                          gradient: LinearGradient(
                            begin: Alignment.topCenter,
                            end: Alignment.bottomCenter,
                            colors: [
                              Color(0x00000000),
                              Color(0x00000000),
                              Color(0x99000000),
                            ],
                            stops: [0, .45, 1],
                          ),
                        ),
                      ),
                      Positioned(
                        left: 20,
                        right: 20,
                        bottom: 16,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              c.playing ? '正在播放' : '此刻',
                              style: TextStyle(
                                color: Colors.white.withValues(alpha: .78),
                                fontSize: CitroType.caption,
                                fontWeight: FontWeight.w700,
                                letterSpacing: .4,
                              ),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              c.title,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontFamily: AppFonts.rounded,
                                color: Colors.white,
                                fontSize: 26,
                                fontWeight: CitroType.strong,
                                height: 1.2,
                                letterSpacing: -.4,
                                shadows: [
                                  Shadow(
                                    color: Color(0x66000000),
                                    blurRadius: 12,
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              homeStatus,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                color: Colors.white.withValues(alpha: .86),
                                fontSize: CitroType.label,
                                height: 1.4,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(18, 16, 18, 18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    heroActions(context),
                    if (timerCaption != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 12),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Icon(
                              Icons.timer_outlined,
                              size: 15,
                              color: p.muted,
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                timerCaption!,
                                style: TextStyle(
                                  fontSize: CitroType.caption,
                                  color: p.muted,
                                  height: 1.5,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
        if (!wide) ...[
          const SizedBox(height: 30),
          Row(
            children: [
              const Expanded(
                child: Text(
                  '当前声音',
                  style: TextStyle(
                    fontSize: CitroType.title,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              Text(
                '${c.tracks.length} / 6 种',
                style: TextStyle(fontSize: CitroType.caption, color: p.muted),
              ),
            ],
          ),
          const SizedBox(height: 14),
          CitroCard(
            padding: const EdgeInsets.fromLTRB(20, 18, 20, 18),
            child: mixContents(context, embedded: true, scroll: scroll),
          ),
        ],
        const SizedBox(height: 32),
        Row(
          children: [
            const Expanded(
              child: Text(
                '为此刻，选一套声音',
                style: TextStyle(
                  fontSize: CitroType.title,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
            TextButton(
              onPressed: openLibrary,
              child: const Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text('全部声音', style: TextStyle(fontSize: CitroType.label)),
                  SizedBox(width: 6),
                  Icon(Icons.arrow_forward_rounded, size: 15),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: 14),
        LayoutBuilder(
          builder: (ctx, box) {
            final scale = MediaQuery.textScalerOf(ctx).scale(16) / 16;
            final extent = 132.0 + math.max(0.0, scale - 1) * 80;
            final columns = box.maxWidth >= 590 ? 4 : 2;
            final rows = (scenes.length + columns - 1) ~/ columns;
            return _LazyBelowFold(
              scroll: scroll,
              activateAt: 420,
              // 占位高度与真实网格一致，展开时不会让下方内容跳一下。
              reserveHeight: rows * extent + (rows - 1) * 12,
              builder: (ctx) => GridView.builder(
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: columns,
                  crossAxisSpacing: 12,
                  mainAxisSpacing: 12,
                  mainAxisExtent: extent,
                ),
                itemCount: scenes.length,
                // 色场：场景卡按主 / 浅 / 暖 / 深轮流上色。
                itemBuilder: (ctx, i) => CitroFieldScope(
                  tone: const [
                    FieldTone.primary,
                    FieldTone.light,
                    FieldTone.warm,
                    FieldTone.deep,
                  ][i % 4],
                  child: Builder(
                    builder: (fieldCtx) => sceneCard(fieldCtx, scenes[i]),
                  ),
                ),
              ),
            );
          },
        ),
        const SizedBox(height: 24),
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(Icons.info_outline_rounded, size: 15, color: p.muted),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                kIsWeb
                    ? '网页版在锁屏或切换应用后可能暂停声音；请勿将计时用作闹钟。'
                    : '离开此页后声音仍会继续；锁屏与后台表现取决于系统省电策略，请勿将计时用作闹钟。',
                style: TextStyle(
                  fontSize: CitroType.caption,
                  color: p.muted,
                  height: 1.6,
                ),
              ),
            ),
          ],
        ),
      ],
    );
  }

  Widget heroActions(BuildContext context) {
    final timer = timerAction(context);
    final save = glassButton(
      context,
      onTap: saveMix,
      child: const Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(Icons.bookmark_border_rounded, size: 20),
          // 6 而不是 8：3.50 引擎下 CJK 字宽/字距微增，390×844 时
          // 「保存」按钮内容需要 60.5px 而可用只有 60px（亚像素溢出）。
          SizedBox(width: 6),
          Text('保存'),
        ],
      ),
    );
    final scale = MediaQuery.textScalerOf(context).scale(16) / 16;
    if (scale > 1.2) {
      return Column(
        children: [
          Row(
            children: [
              Expanded(
                child: Align(alignment: Alignment.centerLeft, child: timer),
              ),
              const SizedBox(width: 12),
              playButton(context, size: 58),
            ],
          ),
          const SizedBox(height: 12),
          SizedBox(width: double.infinity, child: save),
        ],
      );
    }
    return Row(
      children: [
        Expanded(
          child: Align(alignment: Alignment.centerLeft, child: timer),
        ),
        playButton(context, size: 58),
        Expanded(
          child: Align(alignment: Alignment.centerRight, child: save),
        ),
      ],
    );
  }

  Widget timerAction(BuildContext context) {
    final p = Palette.of(context);
    final active = c.hasTimer || c.timerStatus == 'expired';
    return glassButton(
      context,
      onTap: timerSheet,
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(
            Icons.timer_outlined,
            size: 20,
            color: active ? (p.dark ? p.c.accentInk : p.accent) : p.text,
          ),
          const SizedBox(width: 8),
          Text(
            c.hasTimer
                ? clockText(c.remaining)
                : c.timerStatus == 'expired'
                ? '已结束'
                : '定时',
            style: TextStyle(
              fontSize: active ? 17 : 15,
              fontWeight: active ? FontWeight.w700 : FontWeight.w400,
              color: active ? (p.dark ? p.c.accentInk : p.accent) : p.text,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }

  /// 可点玻璃件：按钮、搜索框这类控件默认玻璃；弹窗里由 [CitroPopupScope]
  /// 统一降级成实心。
  Widget glassButton(
    BuildContext context, {
    required Widget child,
    required VoidCallback? onTap,
    Color? tint,
    EdgeInsetsGeometry padding = const EdgeInsets.symmetric(
      horizontal: 16,
      vertical: 12,
    ),
    BorderRadius? borderRadius,
    CitroGlassScope? scope = CitroGlassScope.control,
  }) {
    borderRadius ??= BorderRadius.circular(CitroColors.radii.chip);
    return Semantics(
      button: true,
      child: Opacity(
        opacity: onTap == null ? .45 : 1,
        child: Pressable(
          onTap: onTap,
          scale: .96,
          hoverLift: 0,
          hoverShadow: false,
          borderRadius: borderRadius,
          child: CitroGlassPanel(
            borderRadius: borderRadius,
            padding: padding,
            tint: tint,
            quality: GlassQuality.standard,
            scope: scope,
            child: child,
          ),
        ),
      ),
    );
  }

  Widget glassField(BuildContext context, Widget child) {
    final theme = Theme.of(context);
    return CitroGlassPanel(
      borderRadius: BorderRadius.circular(CitroColors.radii.small),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
      quality: GlassQuality.standard,
      // 输入框归控件类：页面里走玻璃，落进弹窗会被 CitroPopupScope 压成实心。
      scope: CitroGlassScope.control,
      child: Theme(
        data: theme.copyWith(
          inputDecorationTheme: theme.inputDecorationTheme.copyWith(
            filled: false,
            fillColor: Colors.transparent,
          ),
        ),
        child: child,
      ),
    );
  }

  Widget glassChip(
    BuildContext context, {
    required Widget child,
    Color? tint,
    BorderRadius? borderRadius,
    CitroGlassScope? scope = CitroGlassScope.control,
  }) {
    borderRadius ??= BorderRadius.circular(CitroColors.radii.xs);
    return CitroGlassPanel(
      borderRadius: borderRadius,
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      quality: GlassQuality.standard,
      tint: tint,
      scope: scope,
      child: child,
    );
  }

  Widget sceneCard(BuildContext context, SceneSpec scene) {
    final p = Palette.of(context);
    // 场景卡：磨砂底上叠一层场景自己的色调（浅色）/ 强调色（深色），
    // 亮边勾出卡片轮廓。圆角和听隅里其他卡片统一，不再随色场变。
    return CitroGlassPanel(
      borderRadius: BorderRadius.circular(CitroColors.radii.card),
      child: InkWell(
        onTap: () => loadScene(scene),
        borderRadius: BorderRadius.circular(CitroColors.radii.card),
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Row(
                children: [
                  CitroGlassPanel(
                    width: 36,
                    height: 36,
                    quality: GlassQuality.standard,
                    borderRadius: BorderRadius.circular(10),

                    child: Center(
                      child: Icon(scene.icon, color: p.onAccent, size: 20),
                    ),
                  ),
                  const Spacer(),
                  Text(
                    '${scene.minutes} 分钟',
                    style: TextStyle(
                      color: p.muted,
                      fontSize: CitroType.caption,
                    ),
                  ),
                ],
              ),
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    scene.title,
                    style: const TextStyle(
                      fontSize: CitroType.bodyLg,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 5),
                  Text(
                    scene.subtitle,
                    style: TextStyle(
                      fontSize: CitroType.caption,
                      color: p.muted,
                    ),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget smallTag(BuildContext context, String text, {IconData? icon}) {
    final p = Palette.of(context);
    return glassChip(
      context,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: 14, color: p.muted),
            const SizedBox(width: 5),
          ],
          Text(
            text,
            style: TextStyle(fontSize: CitroType.caption, color: p.muted),
          ),
        ],
      ),
    );
  }

  Widget playButton(BuildContext context, {double size = 48}) {
    final p = Palette.of(context);
    final active = c.playing;
    final enabled = c.ready && !(c.busy && !active);
    final compact = size < 52;
    final width = compact ? 96.0 : 124.0;
    return Tooltip(
      message: active ? '暂停声音' : '播放声音',
      excludeFromSemantics: true,
      child: Semantics(
        button: true,
        label: active ? '暂停声音' : '播放声音',
        child: Opacity(
          opacity: enabled ? 1 : .45,
          child: Pressable(
            onTap: enabled ? () => act('toggle') : null,
            scale: .94,
            hoverLift: 0,
            hoverShadow: false,
            borderRadius: BorderRadius.circular(size / 2),
            child: CitroGlassPanel(
              width: width,
              height: size,
              quality: GlassQuality.standard,
              borderRadius: BorderRadius.circular(size / 2),
              tint: p.accent.withValues(alpha: .16),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 14),
                child: c.busy && !active
                    ? const Center(
                        child: SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        ),
                      )
                    : Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Icon(
                            active
                                ? Icons.pause_rounded
                                : Icons.play_arrow_rounded,
                            size: 20,
                            color: p.accent,
                          ),
                          const SizedBox(width: 6),
                          Flexible(
                            child: Text(
                              active ? '暂停' : '播放',
                              maxLines: 1,
                              style: TextStyle(
                                fontSize: CitroType.label,
                                fontWeight: FontWeight.w700,
                                color: p.accent,
                              ),
                            ),
                          ),
                        ],
                      ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget mixContents(
    BuildContext context, {
    bool embedded = false,
    ValueListenable<double>? scroll,
  }) {
    final p = Palette.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (!embedded) ...[
          Row(
            children: [
              const Expanded(
                child: Text(
                  '当前混音',
                  style: TextStyle(
                    fontSize: CitroType.title,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              playButton(context, size: 48),
              const SizedBox(width: 6),
              Icon(Icons.headphones_outlined, size: 22, color: p.muted),
            ],
          ),
          const SizedBox(height: 8),
        ],
        if (!embedded) ...[
          Row(
            children: [
              Text(
                '${c.tracks.length} / 6 种声音',
                style: TextStyle(color: p.muted, fontSize: CitroType.caption),
              ),
              const Spacer(),
              if (c.dirty)
                Text(
                  '有未保存修改',
                  style: TextStyle(
                    color: p.accent,
                    fontSize: CitroType.caption,
                    fontWeight: FontWeight.w400,
                  ),
                ),
            ],
          ),
          const SizedBox(height: 22),
        ],
        if (c.tracks.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 22),
            child: Text(
              '还没有声音。\n选几种，调成自己的环境。',
              style: TextStyle(
                color: p.muted,
                fontSize: CitroType.label,
                height: 1.7,
              ),
            ),
          ),
        // 前两行在首屏可见；其余行滚到附近再挂载。每行有三块玻璃，
        // 一次性构建 6 行会让首帧多出 12 块玻璃的 shape/fill 成本。
        ...c.tracks.take(2).map((t) => trackRow(context, t)),
        if (c.tracks.length > 2)
          if (scroll == null)
            ...c.tracks.skip(2).map((t) => trackRow(context, t))
          else
            _LazyBelowFold(
              scroll: scroll,
              activateAt: 120,
              reserveHeight:
                  (c.tracks.length - 2) *
                  106 *
                  MediaQuery.textScalerOf(context).scale(1),
              builder: (ctx) => Column(
                children: [for (final t in c.tracks.skip(2)) trackRow(ctx, t)],
              ),
            ),
        SizedBox(
          width: double.infinity,
          child: glassButton(
            context,
            onTap: openLibrary,
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
            child: const Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Icon(Icons.add_rounded, size: 20),
                SizedBox(width: 8),
                Text('添加声音'),
              ],
            ),
          ),
        ),
        const SizedBox(height: 24),
        Divider(color: p.border),
        const SizedBox(height: 12),
        Row(
          children: [
            Icon(Icons.volume_down_outlined, size: 20, color: p.muted),
            const SizedBox(width: 10),
            const Text('总音量', style: TextStyle(fontSize: CitroType.body)),
            const Spacer(),
            Text(
              '${c.master}%',
              style: TextStyle(
                fontSize: CitroType.label,
                color: p.muted,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ],
        ),
        Semantics(
          label: '总音量',
          child: CitroGlassSlider(
            value: c.master.toDouble(),
            min: 0,
            max: 100,
            label: '${c.master}%',
            activeColor: p.accent,
            onChanged: (v) => setMasterVolume(v.round()),
          ),
        ),
        if (!embedded) ...[
          const SizedBox(height: 16),
          Semantics(
            button: true,
            child: CitroGlassPanel(
              borderRadius: BorderRadius.circular(CitroColors.radii.small),

              child: InkWell(
                borderRadius: BorderRadius.circular(CitroColors.radii.small),
                onTap: timerSheet,
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 14,
                  ),
                  child: Row(
                    children: [
                      Icon(Icons.timer_outlined, size: 20, color: p.accent),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              c.hasTimer ? clockText(c.remaining) : '定时关闭',
                              style: TextStyle(
                                fontSize: CitroType.label,
                                fontWeight: FontWeight.w700,
                                color: p.accent,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                            ),
                            if (c.hasTimer)
                              Text(
                                '${endClockText(c.remaining)} 结束',
                                style: TextStyle(
                                  fontSize: CitroType.caption,
                                  color: p.accent,
                                ),
                              ),
                          ],
                        ),
                      ),
                      Icon(
                        Icons.chevron_right_rounded,
                        size: 18,
                        color: p.accent,
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(height: 14),
          SizedBox(
            width: double.infinity,
            child: glassButton(
              context,
              onTap: saveMix,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
              child: const Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(Icons.bookmark_border_rounded, size: 18),
                  SizedBox(width: 8),
                  Text('保存混音'),
                ],
              ),
            ),
          ),
          const SizedBox(height: 20),
          Center(
            child: Text(
              '不必很大声，刚刚好就好。',
              style: TextStyle(fontSize: CitroType.caption, color: p.muted),
            ),
          ),
        ],
        if (c.error != null)
          Padding(
            padding: const EdgeInsets.only(top: 14),
            child: Text(
              c.error!,
              style: TextStyle(
                fontSize: CitroType.label,
                color: Theme.of(context).colorScheme.error,
              ),
            ),
          ),
      ],
    );
  }

  Widget trackRow(BuildContext context, Map<String, dynamic> track) {
    final p = Palette.of(context);
    final sound = c.sound(track['id']);
    final value = (track['volume'] as num).toDouble();
    final tint = categoryColor(sound.category, p.dark);
    return Padding(
      padding: const EdgeInsets.only(bottom: 18),
      child: Column(
        children: [
          Row(
            children: [
              CitroGlassPanel(
                width: 40,
                height: 40,
                quality: GlassQuality.standard,
                borderRadius: BorderRadius.circular(CitroColors.radii.small),
                child: Center(child: Icon(sound.icon, size: 20, color: tint)),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  sound.name,
                  style: const TextStyle(
                    fontSize: CitroType.body,
                    fontWeight: FontWeight.w400,
                  ),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              // 百分比只是读数，不套玻璃：点一下打开精确调整。
              Semantics(
                button: true,
                child: Pressable(
                  onTap: () => trackVolumeSheet(sound, value),
                  scale: .96,
                  hoverLift: 0,
                  hoverShadow: false,
                  borderRadius: BorderRadius.circular(CitroColors.radii.xs),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 10,
                    ),
                    child: Text(
                      '${value.round()}%',
                      style: TextStyle(
                        fontSize: CitroType.label,
                        fontWeight: FontWeight.w400,
                        color: p.muted,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ),
                ),
              ),
              Tooltip(
                message: '移除${sound.name}',
                child: CitroGlassIconButton(
                  label: '移除${sound.name}',
                  onTap: () => act('remove', {'id': sound.id}),
                  size: 40,
                  icon: const Icon(Icons.close_rounded, size: 18),
                ),
              ),
            ],
          ),
          Row(
            children: [
              Expanded(
                child: Semantics(
                  label: '${sound.name}音量',
                  child: CitroGlassSlider(
                    value: value,
                    min: 0,
                    max: 100,
                    label: '${value.round()}%',
                    activeColor: p.accent,
                    onChanged: (v) => setTrackVolume(sound.id, v.round()),
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Future<void> trackVolumeSheet(SoundSpec sound, double initial) async {
    var current = initial.round().clamp(0, 100);
    final input = TextEditingController(text: '$current');
    await showCitroSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      constraints: const BoxConstraints(maxWidth: 520),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) {
          final p = Palette.of(ctx);
          Future<void> apply(int value) async {
            current = value.clamp(0, 100);
            input.text = '$current';
            setLocal(() {});
            await setTrackVolume(sound.id, current);
          }

          return sheet(ctx, sound.name, [
            Text(
              '精确调整这一轨的音量',
              style: TextStyle(color: p.muted, fontSize: CitroType.label),
            ),
            const SizedBox(height: 22),
            Center(
              child: Text(
                '$current%',
                style: TextStyle(
                  fontSize: CitroType.display,
                  fontWeight: FontWeight.w400,
                  color: p.accent,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ),
            CitroGlassSlider(
              value: current.toDouble(),
              min: 0,
              max: 100,
              divisions: 100,
              label: '$current%',
              activeColor: p.accent,
              onChanged: (v) => unawaited(apply(v.round())),
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                glassButton(
                  context,
                  onTap: () => unawaited(apply(current - 5)),
                  child: const Text('减 5'),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: glassField(
                    context,
                    TextField(
                      controller: input,
                      keyboardType: TextInputType.number,
                      textAlign: TextAlign.center,
                      inputFormatters: [
                        FilteringTextInputFormatter.digitsOnly,
                        LengthLimitingTextInputFormatter(3),
                      ],
                      decoration: const InputDecoration(suffixText: '%'),
                      onSubmitted: (v) =>
                          unawaited(apply(int.tryParse(v) ?? current)),
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                glassButton(
                  context,
                  onTap: () => unawaited(apply(current + 5)),
                  child: const Text('加 5'),
                ),
              ],
            ),
            const SizedBox(height: 18),
            SizedBox(
              width: double.infinity,
              child: glassButton(
                context,
                onTap: () {
                  final typed = int.tryParse(input.text);
                  if (typed != null) unawaited(apply(typed));
                  Navigator.pop(ctx);
                },
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 14,
                ),
                child: const Center(child: Text('完成')),
              ),
            ),
          ]);
        },
      ),
    );
  }

  Widget miniPlayer(BuildContext context) {
    final p = Palette.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(8, 8, 8, 8),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 64),
        child: CitroGlassPanel(
          borderRadius: BorderRadius.circular(32),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 8, 0),
            child: Row(
              children: [
                Expanded(
                  child: InkWell(
                    borderRadius: BorderRadius.circular(
                      CitroColors.radii.small,
                    ),
                    onTap: () => setState(() => page = 0),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 8),
                      child: Row(
                        children: [
                          Icon(Icons.spa_outlined, size: 24, color: p.accent),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  c.title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontSize: CitroType.label,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  '${c.tracks.length} 种声音${c.hasTimer
                                      ? c.timerStatus == 'armed'
                                            ? ' · 播放后计时'
                                            : ' · 定时中'
                                      : ''}',
                                  style: TextStyle(
                                    fontSize: CitroType.caption,
                                    color: p.muted,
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
                if (c.hasTimer)
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: Text(
                      clockText(c.remaining),
                      style: TextStyle(
                        fontSize: CitroType.label,
                        fontWeight: FontWeight.w700,
                        color: p.accent,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ),
                playButton(context, size: 48),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget libraryPage(BuildContext context) {
    final p = Palette.of(context);
    final barScale = MediaQuery.textScalerOf(context).scale(14) / 14;
    final barHeight = 48.0 + math.max(0.0, barScale - 1) * 18;
    final filtered = c.library
        .where(
          (s) =>
              (category == '全部' || s.category == category) &&
              ('${s.name}${s.category}${s.description}'.contains(query)),
        )
        .toList();
    final categories = [
      for (final name in categoryOrder)
        if (name == '全部' ||
            name == '本地' ||
            c.library.any((s) => s.category == name))
          name,
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        pageHeading(context, '声音', '选几种声音，调成自己的环境。'),
        glassField(
          context,
          TextField(
            controller: search,
            onTap: () => c.loadFullFont(),
            decoration: InputDecoration(
              prefixIcon: const Icon(Icons.search_rounded, size: 20),
              hintText: '搜索雨声、森林、风铃…',
              labelText: '搜索声音',
              suffixIcon: query.isNotEmpty
                  ? CitroGlassIconButton(
                      label: '清除搜索',
                      size: 36,
                      onTap: () => setState(() {
                        query = '';
                        search.clear();
                      }),
                      icon: const Icon(Icons.close_rounded, size: 18),
                    )
                  : null,
            ),
            onChanged: (v) => setState(() => query = v.trim()),
          ),
        ),
        const SizedBox(height: 20),
        SizedBox(
          height: barHeight,
          child: Stack(
            alignment: Alignment.centerRight,
            children: [
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: [
                    for (final v in categories)
                      Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: Semantics(
                          selected: category == v,
                          child: glassButton(
                            context,
                            onTap: () => setState(() => category = v),
                            // 分类胶囊行是标签栏：这一排保留玻璃。
                            scope: CitroGlassScope.tagBar,
                            child: Text(
                              v,
                              style: TextStyle(
                                fontSize: CitroType.label,
                                color: category == v ? p.accent : p.text,
                                fontWeight: category == v
                                    ? FontWeight.w700
                                    : FontWeight.w400,
                              ),
                            ),
                          ),
                        ),
                      ),
                    const SizedBox(width: 26),
                  ],
                ),
              ),
              // 沉浸背景上没有可渐隐到的纯色底，右缘渐隐去掉。
            ],
          ),
        ),
        const SizedBox(height: 18),
        if (category == '本地') ...[
          CitroGlassPanel(
            padding: const EdgeInsets.all(20),
            borderRadius: BorderRadius.circular(CitroColors.radii.inner),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  c.supportsImport ? '把自己的声音，收进来。' : '内置声音，随时可用。',
                  style: const TextStyle(
                    fontSize: CitroType.title,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 10),
                Text(
                  c.supportsImport
                      ? '音频只保存在${kIsWeb ? "此浏览器" : "此设备"}，不会上传。支持常见音频格式，单个文件不超过 50 MB，时长 5 秒到 10 分钟。'
                      : '当前客户端暂未开放本地导入；内置自然录音、合成噪声和场景预设都可以直接使用。',
                  style: TextStyle(
                    fontSize: CitroType.label,
                    color: p.muted,
                    height: 1.6,
                  ),
                ),
                if (c.supportsImport) ...[
                  const SizedBox(height: 16),
                  glassButton(
                    context,
                    onTap: c.busy ? null : importAudio,

                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.file_upload_outlined, size: 18),
                        const SizedBox(width: 8),
                        Text(c.busy ? '正在处理音频' : '导入本地音频'),
                      ],
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 20),
        ],
        if (filtered.isEmpty) ...[
          emptyState(
            context,
            query.isNotEmpty ? '没有找到这个声音' : '把喜欢的声音，收进这一页',
            query.isNotEmpty ? '试试搜索“雨”或“水流”，或者清除搜索。' : '导入一段喜欢的环境音，与内置声音一起播放。',
            Icons.search_rounded,
          ),
          if (query.isNotEmpty)
            Center(
              child: glassButton(
                context,
                onTap: () => setState(() {
                  query = '';
                  search.clear();
                }),
                child: const Text('清除搜索'),
              ),
            ),
        ],
        LayoutBuilder(
          builder: (ctx, box) {
            final scale = MediaQuery.textScalerOf(ctx).scale(14) / 14;
            final columns = scale > 1.35 && box.maxWidth < 600
                ? 1
                : box.maxWidth >= 850
                ? 4
                : box.maxWidth >= 550
                ? 3
                : 2;
            return GridView.builder(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: columns,
                crossAxisSpacing: 13,
                mainAxisSpacing: 13,
                mainAxisExtent: 258.0 + math.max(0.0, scale - 1) * 120,
              ),
              itemCount: filtered.length,
              itemBuilder: (ctx, i) => soundCard(ctx, filtered[i]),
            );
          },
        ),
        const SizedBox(height: 22),
        Text(
          '环境录音与合成音色已分别标注。试听会暂时暂停当前混音，8 秒后恢复。',
          style: TextStyle(
            fontSize: CitroType.caption,
            color: p.muted,
            height: 1.6,
          ),
        ),
      ],
    );
  }

  Widget soundCard(BuildContext context, SoundSpec sound) {
    final p = Palette.of(context);
    final selected = c.contains(sound.id);
    final previewing = c.previewId == sound.id;
    final synthetic = sound.synthesized || c.kinds[sound.id] == 'synth';
    final tint = categoryColor(sound.category, p.dark);
    final source = sound.category == '本地'
        ? '本地音频'
        : synthetic
        ? '合成音色'
        : '环境录音';
    return CitroGlassPanel(
      borderRadius: BorderRadius.circular(CitroColors.radii.inner),
      child: InkWell(
        borderRadius: BorderRadius.circular(CitroColors.radii.inner),
        onTap: () => soundDetailSheet(sound),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 12, 8),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  CitroGlassPanel(
                    width: 44,
                    height: 44,
                    quality: GlassQuality.standard,
                    borderRadius: BorderRadius.circular(
                      CitroColors.radii.small,
                    ),
                    child: Center(
                      child: Icon(sound.icon, size: 26, color: tint),
                    ),
                  ),
                  const Spacer(),
                  if (selected)
                    Icon(Icons.check_circle_rounded, size: 20, color: p.accent),
                ],
              ),
              const SizedBox(height: 14),
              Text(
                sound.name,
                style: const TextStyle(
                  fontSize: CitroType.bodyLg,
                  fontWeight: FontWeight.w700,
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              const SizedBox(height: 4),
              Text(
                sound.description,
                style: TextStyle(
                  fontSize: CitroType.label,
                  color: p.muted,
                  height: 1.4,
                ),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
              ),
              const SizedBox(height: 6),
              Text(
                '$source · ${sound.category}',
                style: TextStyle(fontSize: CitroType.caption, color: p.muted),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              const Spacer(),
              Row(
                children: [
                  Expanded(
                    child: TextButton.icon(
                      style: TextButton.styleFrom(
                        padding: const EdgeInsets.symmetric(horizontal: 2),
                        alignment: Alignment.centerLeft,
                      ),
                      onPressed: () => act(
                        previewing ? 'stopPreview' : 'preview',
                        {'id': sound.id},
                      ),
                      icon: Icon(
                        previewing
                            ? Icons.stop_rounded
                            : Icons.play_arrow_rounded,
                        size: 18,
                      ),
                      label: Text(
                        previewing
                            ? c.previewRemaining > 0
                                  ? '${c.previewRemaining.ceil()}s'
                                  : '停止'
                            : '试听',
                        maxLines: 1,
                        softWrap: false,
                        style: const TextStyle(fontSize: CitroType.label),
                      ),
                    ),
                  ),
                  TextButton.icon(
                    style: TextButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 4),
                    ),
                    onPressed: () {
                      if (selected) {
                        setState(() => page = 0);
                        return;
                      }
                      act('add', {'id': sound.id, 'volume': 45});
                    },
                    icon: selected
                        ? null
                        : const Icon(Icons.add_rounded, size: 18),
                    label: Text(
                      selected ? '已加入' : '加入',
                      maxLines: 1,
                      softWrap: false,
                      style: const TextStyle(fontSize: CitroType.label),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> soundDetailSheet(SoundSpec sound) => showCitroSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    constraints: const BoxConstraints(maxWidth: 520),
    builder: (ctx) => AnimatedBuilder(
      animation: c,
      builder: (ctx, _) {
        final p = Palette.of(ctx);
        final selected = c.contains(sound.id);
        final previewing = c.previewId == sound.id;
        final synthetic = sound.synthesized || c.kinds[sound.id] == 'synth';
        final tint = categoryColor(sound.category, p.dark);
        final source = sound.category == '本地'
            ? '本地音频'
            : synthetic
            ? '合成音色'
            : '环境录音';
        return sheet(ctx, '声音详情', [
          Row(
            children: [
              CitroGlassPanel(
                width: 72,
                height: 72,
                borderRadius: BorderRadius.circular(CitroColors.radii.card),
                child: Center(child: Icon(sound.icon, size: 40, color: tint)),
              ),
              const SizedBox(width: 18),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      sound.name,
                      style: const TextStyle(
                        fontSize: CitroType.heading,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      '${sound.category} · $source',
                      style: TextStyle(
                        fontSize: CitroType.label,
                        color: p.muted,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 20),
          Text(
            sound.description,
            style: const TextStyle(fontSize: CitroType.body, height: 1.6),
          ),
          const SizedBox(height: 10),
          Text(
            '喜欢它，就让它加入当前的混音。',
            style: TextStyle(fontSize: CitroType.label, color: p.muted),
          ),
          const SizedBox(height: 24),
          Row(
            children: [
              Expanded(
                child: glassButton(
                  context,
                  onTap: () => act(previewing ? 'stopPreview' : 'preview', {
                    'id': sound.id,
                  }),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Icon(
                        previewing
                            ? Icons.stop_rounded
                            : Icons.play_arrow_rounded,
                        size: 20,
                      ),
                      const SizedBox(width: 8),
                      Text(previewing ? '停止试听' : '单独试听'),
                    ],
                  ),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: glassButton(
                  context,

                  onTap: () {
                    if (selected) {
                      Navigator.pop(ctx);
                      setState(() => page = 0);
                      return;
                    }
                    act('add', {'id': sound.id, 'volume': 45});
                  },
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Icon(
                        selected ? Icons.check_rounded : Icons.add_rounded,
                        size: 20,
                      ),
                      const SizedBox(width: 8),
                      Text(selected ? '已加入' : '加入混音'),
                    ],
                  ),
                ),
              ),
            ],
          ),
          if (selected)
            Center(
              child: TextButton(
                onPressed: () {
                  Navigator.pop(ctx);
                  act('remove', {'id': sound.id});
                },
                child: const Text('从混音中移除'),
              ),
            ),
          const SizedBox(height: 6),
          Center(
            child: Text(
              '单独试听 8 秒，不会加入混音。',
              style: TextStyle(fontSize: CitroType.caption, color: p.muted),
            ),
          ),
        ]);
      },
    ),
  );

  Widget emptyState(
    BuildContext context,
    String title,
    String subtitle,
    IconData icon,
  ) {
    final p = Palette.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 50, horizontal: 20),
      child: Center(
        child: Column(
          children: [
            CitroGlassPanel(
              width: 80,
              height: 80,
              borderRadius: BorderRadius.circular(40),

              child: Center(child: Icon(icon, size: 36, color: p.accent)),
            ),
            const SizedBox(height: 24),
            Text(
              title,
              style: const TextStyle(
                fontSize: CitroType.titleLg,
                fontWeight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: 12),
            Text(
              subtitle,
              textAlign: TextAlign.center,
              style: TextStyle(
                color: p.muted,
                fontSize: CitroType.label,
                height: 1.6,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget sortButton(BuildContext context) {
    final p = Palette.of(context);
    const labels = {'recent': '最近使用', 'created': '最近创建', 'name': '名称排序'};
    return CitroGlassMenu(
      semanticLabel: '收藏排序',
      menuWidth: 200,
      triggerBuilder: (context, toggle) => CitroSoftGlass(
        colors: p.c,
        borderRadius: BorderRadius.circular(CitroColors.radii.chip),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
        child: Pressable(
          onTap: toggle,
          scale: .96,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.sort_rounded, size: 18, color: p.muted),
              const SizedBox(width: 6),
              Text(
                labels[c.favoriteSort] ?? '最近使用',
                style: TextStyle(fontSize: CitroType.label, color: p.muted),
              ),
            ],
          ),
        ),
      ),
      items: [
        for (final entry in labels.entries)
          CitroGlassMenuItem(
            title: entry.value,
            colors: p.c,
            selected: c.favoriteSort == entry.key,
            titleStyle: TextStyle(
              fontSize: CitroType.label,
              fontWeight: FontWeight.w600,
              color: p.text,
            ),
            onTap: () => c.setFavoriteSort(entry.key),
          ),
      ],
    );
  }

  Widget favoritesHeader(BuildContext context) =>
      pageHeading(context, '收藏', '你的声音配方，都在这里。', trailing: sortButton(context));

  /// 收藏页：标题与排序固定在顶部，只有配方列表滚动。
  Widget favoritesTab(BuildContext context, bool desktop) {
    final horizontal = desktop ? 34.0 : 20.0;
    final top = desktop ? 32.0 : 14.0;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: EdgeInsets.fromLTRB(horizontal, top, horizontal, 0),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 1050),
            child: favoritesHeader(context),
          ),
        ),
        Expanded(
          child: SingleChildScrollView(
            key: const PageStorageKey('page-2'),
            padding: EdgeInsets.fromLTRB(
              horizontal,
              0,
              horizontal,
              // 迷你播放器浮在玻璃条上方，收藏页也要给它让开。
              desktop ? 34 : 160,
            ),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 1050),
              child: favoritesPage(context),
            ),
          ),
        ),
      ],
    );
  }

  Widget favoritesPage(BuildContext context) {
    final p = Palette.of(context);
    final favorites = c.sortedFavorites;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (favorites.isEmpty) ...[
          emptyState(
            context,
            '还没有声音配方',
            '调好一份混音，再把它留下来。',
            Icons.bookmark_border_rounded,
          ),
          Center(
            child: glassButton(
              context,
              onTap: openLibrary,

              child: const Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(Icons.add_rounded, size: 18),
                  SizedBox(width: 8),
                  Text('去选声音'),
                ],
              ),
            ),
          ),
        ],
        ...favorites.map((f) {
          final tracks = validTracks(f['tracks']);
          final ids = c.library.map((s) => s.id).toSet();
          final missing = tracks.where((t) => !ids.contains(t['id'])).length;
          final current = c.favoriteId == f['id'];
          final unavailable = tracks.isEmpty;
          final categories = <String>[];
          for (final t in tracks) {
            final name = c.sound(t['id']).category;
            if (!categories.contains(name)) categories.add(name);
            if (categories.length == 3) break;
          }
          final status = missing > 0
              ? '$missing 个声音不可用'
              : current && c.dirty
              ? '有未保存修改'
              : current
              ? c.playing
                    ? '正在播放'
                    : '当前组合'
              : '${tracks.length} 种声音${f['seconds'] is num ? ' · 建议 ${(f['seconds'] as num) ~/ 60} 分钟' : ''}';
          return Padding(
            padding: const EdgeInsets.only(bottom: 16),
            child: CitroGlassPanel(
              borderRadius: BorderRadius.circular(CitroColors.radii.card),
              child: InkWell(
                borderRadius: BorderRadius.circular(CitroColors.radii.card),
                onTap: unavailable ? null : () => loadFavorite(f),
                child: Padding(
                  padding: const EdgeInsets.all(20),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          CitroGlassPanel(
                            width: 48,
                            height: 48,
                            quality: GlassQuality.standard,
                            borderRadius: BorderRadius.circular(
                              CitroColors.radii.inner,
                            ),

                            child: Center(
                              child: Icon(
                                tracks.isEmpty
                                    ? Icons.spa_outlined
                                    : c.sound(tracks.first['id']).icon,
                                color: tracks.isEmpty
                                    ? p.accent
                                    : categoryColor(
                                        c.sound(tracks.first['id']).category,
                                        p.dark,
                                      ),
                                size: 26,
                              ),
                            ),
                          ),
                          const SizedBox(width: 16),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  f['name'] as String,
                                  style: const TextStyle(
                                    fontSize: CitroType.title,
                                    fontWeight: FontWeight.w700,
                                  ),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                ),
                                const SizedBox(height: 5),
                                Text(
                                  status,
                                  style: TextStyle(
                                    fontSize: CitroType.label,
                                    color: missing > 0
                                        ? p.warning
                                        : current && c.dirty
                                        ? p.accent
                                        : p.muted,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          CitroGlassMenu(
                            semanticLabel: '更多操作',
                            menuWidth: 190,
                            triggerBuilder: (context, toggle) => CitroSoftGlass(
                              colors: p.c,
                              width: 40,
                              height: 40,
                              borderRadius: BorderRadius.circular(999),
                              child: Pressable(
                                onTap: toggle,
                                scale: .92,
                                child: Center(
                                  child: Icon(
                                    Icons.more_horiz_rounded,
                                    size: 22,
                                    color: p.muted,
                                  ),
                                ),
                              ),
                            ),
                            items: [
                              CitroGlassMenuItem(
                                title: '仅载入',
                                colors: p.c,
                                titleStyle: TextStyle(
                                  fontSize: CitroType.label,
                                  fontWeight: FontWeight.w600,
                                  color: p.text,
                                ),
                                onTap: () => loadFavorite(f, autoplay: false),
                              ),
                              CitroGlassMenuItem(
                                title: '重命名',
                                colors: p.c,
                                titleStyle: TextStyle(
                                  fontSize: CitroType.label,
                                  fontWeight: FontWeight.w600,
                                  color: p.text,
                                ),
                                onTap: () => renameFavorite(f),
                              ),
                              CitroGlassMenuItem(
                                title: '删除收藏',
                                colors: p.c,
                                destructive: true,
                                titleStyle: TextStyle(
                                  fontSize: CitroType.label,
                                  fontWeight: FontWeight.w600,
                                  color: p.error,
                                ),
                                onTap: () async {
                                  if (await confirm(
                                    '删除这份声音配方？',
                                    '“${f['name']}”会从收藏中移除，声音文件不会被删除。',
                                    accept: '删除收藏',
                                  )) {
                                    if (!c.deleteFavorite(f['id'])) {
                                      toast(c.error!);
                                    }
                                  }
                                },
                              ),
                            ],
                          ),
                        ],
                      ),
                      const SizedBox(height: 16),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          for (final category in categories)
                            glassChip(
                              context,
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(
                                    categoryIcon(category),
                                    size: 14,
                                    color: categoryColor(category, p.dark),
                                  ),
                                  const SizedBox(width: 5),
                                  Text(
                                    category,
                                    style: TextStyle(
                                      fontSize: CitroType.caption,
                                      color: p.muted,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                        ],
                      ),
                      const SizedBox(height: 16),
                      Align(
                        alignment: Alignment.centerRight,
                        child: glassButton(
                          context,
                          onTap: unavailable ? null : () => loadFavorite(f),

                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const Icon(Icons.play_arrow_rounded, size: 20),
                              const SizedBox(width: 8),
                              Text(unavailable ? '声音不可用' : '加载并播放'),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          );
        }),
      ],
    );
  }

  Future<void> renameFavorite(Map<String, dynamic> favorite) async {
    unawaited(c.loadFullFont());
    final input = TextEditingController(text: favorite['name'] as String);
    String? validation;
    final name = await showCitroDialog<String>(
      context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text(
            '重命名',
            style: TextStyle(fontSize: CitroType.titleLg),
          ),
          content: glassField(
            ctx,
            TextField(
              controller: input,
              autofocus: true,
              maxLength: 24,
              style: const TextStyle(fontSize: CitroType.bodyLg),
              decoration: InputDecoration(
                labelText: '混音名称',
                errorText: validation,
              ),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('取消'),
            ),
            FilledButton(
              onPressed: () {
                if (input.text.trim().isEmpty) {
                  setLocal(() => validation = '给这份混音起个名字。');
                  return;
                }
                Navigator.pop(ctx, input.text.trim());
              },
              child: const Text('保存'),
            ),
          ],
        ),
      ),
    );
    if (name != null && c.renameFavorite(favorite['id'] as String, name)) {
      toast('已重命名。');
    }
  }

  Widget settingsPage(BuildContext context) {
    final p = Palette.of(context);
    final size = c.locals.fold<num>(
      0,
      (sum, l) => sum + (l['size'] as num? ?? 0),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        pageHeading(context, '设置', '一些简单的设置，让这里更像你。'),
        settingSection(context, '播放', [
          const Text(
            '默认渐弱',
            style: TextStyle(
              fontSize: CitroType.body,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            '新建计时时默认使用，只影响新计时，不改变正在运行的计时。',
            style: TextStyle(
              fontSize: CitroType.label,
              color: p.muted,
              height: 1.5,
            ),
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [0, 15, 30, 60, 120]
                .map(
                  (s) => selectButton(
                    context,
                    s == 0 ? '关闭' : '$s 秒',
                    c.defaultFade == s,
                    () => c.setDefaultFade(s),
                  ),
                )
                .toList(),
          ),
          const SizedBox(height: 20),
          infoRow(
            context,
            Icons.restore_rounded,
            '恢复上次混音',
            '打开时恢复上次的声音与音量，但不会自动发声。',
          ),
          const SizedBox(height: 20),
          infoRow(
            context,
            Icons.headphones_outlined,
            '后台与锁屏',
            kIsWeb
                ? '网页版在锁屏或切换应用后可能暂停声音；系统媒体控件取决于浏览器支持，关闭页面会结束播放。'
                : '原生端离开页面后声音仍会继续；锁屏与后台播放取决于系统策略。',
          ),
        ]),
        settingSection(context, '存储', [
          Row(
            children: [
              Expanded(
                child: Text(
                  '${c.locals.length} 个本地文件，占用 ${sizeText(size)}',
                  style: const TextStyle(fontSize: CitroType.body),
                ),
              ),
              if (c.supportsImport)
                TextButton.icon(
                  onPressed: c.busy ? null : importAudio,
                  icon: const Icon(Icons.file_upload_outlined, size: 18),
                  label: const Text('导入'),
                ),
            ],
          ),
          if (c.locals.isEmpty)
            Text(
              c.supportsImport
                  ? '还没有导入声音。你可以把自己的环境音收进来。'
                  : '当前客户端使用内置声音；本地导入在 Web 端可用。',
              style: TextStyle(
                fontSize: CitroType.label,
                color: p.muted,
                height: 1.6,
              ),
            ),
          ...c.locals.map(
            (l) => ListTile(
              contentPadding: EdgeInsets.zero,
              leading: Icon(
                Icons.audio_file_outlined,
                color: categoryColor('本地', p.dark),
              ),
              title: Text(
                l['name'] as String? ?? '本地声音',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: CitroType.body),
              ),
              subtitle: Text(
                '${clockText(l['duration'] as num? ?? 0)} · ${sizeText(l['size'] as num? ?? 0)}',
                style: const TextStyle(fontSize: CitroType.label),
              ),
              trailing: CitroGlassIconButton(
                label: '删除本地声音${l['name']}',
                size: 40,
                icon: const Icon(Icons.delete_outline_rounded, size: 20),
                onTap: () async {
                  if (await confirm(
                    '删除本地声音？',
                    '删除“${l['name']}”的浏览器副本。正在播放的这一轨会被移除，关联收藏会标记缺失；原文件不会被改动。',
                    accept: '删除声音',
                  )) {
                    await act('deleteLocal', {'id': l['id']});
                  }
                },
              ),
            ),
          ),
          const SizedBox(height: 12),
          Text(
            '清除网站数据会删除收藏和导入副本。不同浏览器或不同端口的数据不互通。',
            style: TextStyle(
              fontSize: CitroType.caption,
              color: p.muted,
              height: 1.6,
            ),
          ),
        ]),
        settingSection(context, '关于听隅', [
          Row(
            children: [
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  color: p.accent,
                  borderRadius: BorderRadius.circular(CitroColors.radii.inner),
                ),
                child: Icon(Icons.spa_outlined, color: p.onAccent, size: 26),
              ),
              const SizedBox(width: 14),
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    '听隅',
                    style: TextStyle(
                      fontSize: CitroType.bodyLg,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    '版本 1.0.0 · Web',
                    style: TextStyle(fontSize: CitroType.label, color: p.muted),
                  ),
                ],
              ),
            ],
          ),
          const SizedBox(height: 20),
          infoRow(
            context,
            Icons.offline_bolt_outlined,
            '不需要账号，也没有广告',
            kIsWeb
                ? '内置录音按需加载，需要联网；导入的个人音频只存入此浏览器，不会上传。'
                : '内置录音按需联网加载；当前客户端不写入个人音频文件。',
          ),
          const SizedBox(height: 20),
          infoRow(
            context,
            Icons.water_drop_outlined,
            '录音与合成，分别标明',
            '自然录音做了循环处理；水下静域与三种噪声为合成音色，近水气泡是真实录音。本地导入自动处理接缝，仍建议试听，不保证所有文件都能无感循环。',
          ),
          const SizedBox(height: 20),
          infoRow(
            context,
            Icons.lock_outline_rounded,
            '数据留在这台设备',
            kIsWeb
                ? '收藏和设置都保存在此浏览器。清除网站数据会一并删除，不同浏览器或不同端口的数据不互通。'
                : '收藏和设置保存在本机；清除应用数据会一并删除。',
          ),
        ]),
        Center(
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 16),
            child: Text(
              '听隅   /   给自己，留一小片安静。',
              style: TextStyle(fontSize: CitroType.caption, color: p.muted),
            ),
          ),
        ),
      ],
    );
  }

  Widget settingSection(
    BuildContext context,
    String title,
    List<Widget> children,
  ) {
    return CitroCard(
      margin: const EdgeInsets.only(bottom: 20),
      padding: const EdgeInsets.all(20),
      // 听隅里的卡片圆角统一成一个值，不随色场变化。
      radius: CitroColors.radii.card,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: const TextStyle(
              fontSize: CitroType.title,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 18),
          ...children,
        ],
      ),
    );
  }

  Widget infoRow(
    BuildContext context,
    IconData icon,
    String title,
    String content,
  ) {
    final p = Palette.of(context);
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, size: 20, color: p.accent),
        const SizedBox(width: 14),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: const TextStyle(
                  fontSize: CitroType.body,
                  fontWeight: FontWeight.w700,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                content,
                style: TextStyle(
                  fontSize: CitroType.label,
                  color: p.muted,
                  height: 1.7,
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class BreathingPage extends StatefulWidget {
  final bool reducedMotion;
  final bool compact;
  const BreathingPage({
    super.key,
    required this.reducedMotion,
    this.compact = false,
  });
  @override
  State<BreathingPage> createState() => _BreathingPageState();
}

class _BreathingPageState extends State<BreathingPage>
    with SingleTickerProviderStateMixin, WidgetsBindingObserver {
  late final AnimationController animation;
  final stopwatch = Stopwatch();
  Timer? ticker;
  int minutes = 1;
  bool running = true;
  bool done = false;
  bool _lastInhaling = true;
  bool _suspended = false;

  void _startTicker() {
    ticker?.cancel();
    ticker = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted || _suspended) return;
      if (!done && stopwatch.elapsed.inSeconds >= totalSeconds) {
        stopwatch.stop();
        animation.stop();
        running = false;
        done = true;
        _stopTicker();
        unawaited(Chime.done());
        unawaited(Haptics.done());
      }
      setState(() {});
    });
  }

  void _stopTicker() {
    ticker?.cancel();
    ticker = null;
  }

  int get totalSeconds => minutes * 60;
  int get elapsedSeconds => stopwatch.elapsed.inSeconds.clamp(0, totalSeconds);
  double get sessionProgress =>
      totalSeconds == 0 ? 0 : (elapsedSeconds / totalSeconds).clamp(0.0, 1.0);
  bool get inhaling => animation.value < .4;
  double get phaseProgress => inhaling
      ? (animation.value / .4).clamp(0.0, 1.0)
      : ((animation.value - .4) / .6).clamp(0.0, 1.0);
  int get phaseSecondsLeft {
    final total = inhaling ? 4 : 6;
    return (total * (1 - phaseProgress)).ceil().clamp(1, total);
  }

  String get phaseTitle => done
      ? '这一轮结束了'
      : !running
      ? (elapsedSeconds == 0 ? '准备好了吗' : '已暂停')
      : inhaling
      ? '吸气'
      : '呼气';
  String get phaseHint => done
      ? '舒服就好，想再来一次随时开始。'
      : !running
      ? (elapsedSeconds == 0 ? '按下开始，跟着光球慢慢呼吸。' : '按自己的节奏，准备好了再继续。')
      : inhaling
      ? '慢慢吸气，让肩膀松下来。'
      : '轻轻呼气，不用刻意用力。';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    animation = AnimationController(
      vsync: this,
      duration: const Duration(seconds: 10),
    )..repeat();
    _lastInhaling = inhaling;
    animation.addListener(_onPhaseTick);
    stopwatch.start();
    _startTicker();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final visible = TickerMode.valuesOf(context).enabled;
    if (!visible && !_suspended) {
      _suspended = true;
      _stopTicker();
      if (running) {
        stopwatch.stop();
        animation.stop();
      }
    } else if (visible && _suspended) {
      _suspended = false;
      if (running) {
        stopwatch.start();
        animation.repeat();
        _startTicker();
      }
    }
  }

  void _onPhaseTick() {
    final nowInhaling = inhaling;
    if (nowInhaling == _lastInhaling) return;
    _lastInhaling = nowInhaling;
    if (!running || done) return;
    unawaited(Chime.breath(inhale: nowInhaling));
    unawaited(Haptics.breath());
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed && running) toggle();
  }

  void toggle() {
    setState(() {
      if (done) {
        done = false;
        _lastInhaling = true;
        stopwatch.reset();
        animation.value = 0;
      }
      running = !running;
      if (running) {
        _lastInhaling = inhaling;
        stopwatch.start();
        animation.repeat();
        _startTicker();
      } else {
        stopwatch.stop();
        animation.stop();
        _stopTicker();
      }
    });
  }

  void resetCycle() {
    setState(() {
      done = false;
      _lastInhaling = true;
      stopwatch.reset();
      animation.value = 0;
      if (running) {
        stopwatch.start();
        animation.repeat();
        _startTicker();
      } else {
        animation.stop();
        _stopTicker();
      }
    });
  }

  void chooseMinutes(int value) {
    setState(() {
      minutes = value;
      done = false;
      _lastInhaling = true;
      stopwatch
        ..stop()
        ..reset();
      animation
        ..stop()
        ..value = 0;
      running = true;
      stopwatch.start();
      animation.repeat();
      _startTicker();
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _stopTicker();
    stopwatch.stop();
    animation.removeListener(_onPhaseTick);
    animation.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context);
    final reduce =
        widget.reducedMotion || MediaQuery.disableAnimationsOf(context);
    final accent = p.accent;
    final compact = widget.compact;
    final orbSize = math
        .min(
          MediaQuery.sizeOf(context).width - (compact ? 56 : 64),
          MediaQuery.sizeOf(context).height * (compact ? .34 : .42),
        )
        .clamp(compact ? 230.0 : 230.0, compact ? 320.0 : 348.0)
        .toDouble();
    final remainText = clockText(math.max(0, totalSeconds - elapsedSeconds));

    return Scaffold(
      backgroundColor: p.bg,
      body: Stack(
        fit: StackFit.expand,
        children: [
          if (reduce)
            CustomPaint(
              painter: _BreathBackdropPainter(
                breath: .55,
                accent: accent,
                background: p.bg,
                soft: p.soft,
                dark: p.dark,
              ),
            )
          else
            AnimatedBuilder(
              animation: animation,
              builder: (context, _) {
                final breath = inhaling
                    ? Curves.easeInOutSine.transform(phaseProgress)
                    : 1 - Curves.easeInOutSine.transform(phaseProgress);
                return CustomPaint(
                  painter: _BreathBackdropPainter(
                    breath: breath,
                    accent: accent,
                    background: p.bg,
                    soft: p.soft,
                    dark: p.dark,
                  ),
                );
              },
            ),
          SafeArea(
            child: Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Center(
                child: SingleChildScrollView(
                  padding: EdgeInsets.fromLTRB(
                    22,
                    compact ? 8 : 10,
                    22,
                    compact ? 16 : 26,
                  ),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 620),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(
                          children: [
                            _BreathGlassButton(
                              icon: Icons.arrow_back_rounded,
                              tooltip: '返回',
                              color: p.text,
                              onTap: () => Navigator.pop(context),
                            ),
                            const SizedBox(width: 14),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    '呼吸',
                                    style: TextStyle(
                                      fontSize: CitroType.subtitle,
                                      fontWeight: FontWeight.w700,
                                      letterSpacing: 1,
                                      color: p.text,
                                    ),
                                  ),
                                  const SizedBox(height: 3),
                                  Text(
                                    '4 秒吸气 · 6 秒呼气 · 不必屏息',
                                    style: TextStyle(
                                      fontSize: CitroType.caption,
                                      color: p.muted,
                                      letterSpacing: .2,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 12,
                                vertical: 8,
                              ),
                              decoration: BoxDecoration(
                                color: p.surface.withValues(alpha: .72),
                                borderRadius: BorderRadius.circular(
                                  CitroColors.radii.chip,
                                ),
                                border: Border.all(color: p.border),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(
                                    Icons.timer_outlined,
                                    size: 14,
                                    color: p.accent,
                                  ),
                                  const SizedBox(width: 6),
                                  Text(
                                    '$minutes 分钟',
                                    style: TextStyle(
                                      fontSize: CitroType.caption,
                                      fontWeight: FontWeight.w700,
                                      color: p.accent,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                        SizedBox(height: compact ? 12 : 26),
                        Center(
                          child: AnimatedBuilder(
                            animation: animation,
                            builder: (context, _) {
                              final breath = inhaling
                                  ? Curves.easeInOutSine.transform(
                                      phaseProgress,
                                    )
                                  : 1 -
                                        Curves.easeInOutSine.transform(
                                          phaseProgress,
                                        );
                              final scale = reduce ? 1.0 : .78 + .22 * breath;
                              return SizedBox.square(
                                dimension: orbSize,
                                child: Stack(
                                  alignment: Alignment.center,
                                  children: [
                                    TweenAnimationBuilder<double>(
                                      tween: Tween<double>(
                                        begin: 0,
                                        end: sessionProgress,
                                      ),
                                      duration: const Duration(seconds: 1),
                                      curve: Curves.linear,
                                      builder: (context, progress, _) =>
                                          CustomPaint(
                                            size: Size.square(orbSize),
                                            painter: _BreathSessionRingPainter(
                                              progress: done ? 1 : progress,
                                              color: accent,
                                              track: p.border.withValues(
                                                alpha: .65,
                                              ),
                                              tick: p.muted.withValues(
                                                alpha: .28,
                                              ),
                                            ),
                                          ),
                                    ),
                                    CustomPaint(
                                      size: Size.square(orbSize),
                                      painter: _BreathAuraPainter(
                                        breath: reduce ? .55 : breath,
                                        color: accent,
                                      ),
                                    ),
                                    Transform.scale(
                                      scale: scale,
                                      child: SizedBox.square(
                                        dimension: orbSize * .72,
                                        child: CustomPaint(
                                          painter: _BreathCorePainter(
                                            breath: reduce ? .55 : breath,
                                            phase: phaseProgress,
                                            color: accent,
                                            surface: p.surface,
                                            soft: p.soft,
                                            border: p.border,
                                            dark: p.dark,
                                            active: running && !done,
                                          ),
                                          child: Center(
                                            child: Padding(
                                              padding: EdgeInsets.symmetric(
                                                horizontal: orbSize * .11,
                                              ),
                                              child: Column(
                                                mainAxisSize: MainAxisSize.min,
                                                children: [
                                                  AnimatedSwitcher(
                                                    duration: const Duration(
                                                      milliseconds: 420,
                                                    ),
                                                    switchInCurve:
                                                        Curves.easeOutCubic,
                                                    switchOutCurve:
                                                        Curves.easeInCubic,
                                                    transitionBuilder:
                                                        (
                                                          child,
                                                          anim,
                                                        ) => FadeTransition(
                                                          opacity: anim,
                                                          child: SlideTransition(
                                                            position:
                                                                Tween<Offset>(
                                                                  begin:
                                                                      const Offset(
                                                                        0,
                                                                        .12,
                                                                      ),
                                                                  end: Offset
                                                                      .zero,
                                                                ).animate(anim),
                                                            child: child,
                                                          ),
                                                        ),
                                                    child: Text(
                                                      phaseTitle,
                                                      key: ValueKey(phaseTitle),
                                                      textAlign:
                                                          TextAlign.center,
                                                      style: TextStyle(
                                                        fontSize:
                                                            CitroType.display,
                                                        fontWeight:
                                                            FontWeight.w400,
                                                        letterSpacing: 4,
                                                        color: accent,
                                                      ),
                                                    ),
                                                  ),
                                                  const SizedBox(height: 10),
                                                  Text(
                                                    done
                                                        ? '舒服就好'
                                                        : !running
                                                        ? remainText
                                                        : '$phaseSecondsLeft 秒',
                                                    style: TextStyle(
                                                      fontSize: CitroType.title,
                                                      color: p.muted,
                                                      letterSpacing: 1,
                                                      fontFeatures: const [
                                                        FontFeature.tabularFigures(),
                                                      ],
                                                    ),
                                                  ),
                                                  const SizedBox(height: 14),
                                                  Text(
                                                    phaseHint,
                                                    textAlign: TextAlign.center,
                                                    style: TextStyle(
                                                      fontSize:
                                                          CitroType.caption,
                                                      height: 1.65,
                                                      color: p.muted,
                                                    ),
                                                  ),
                                                ],
                                              ),
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                    if (!running && !done)
                                      Positioned(
                                        bottom: orbSize * .035,
                                        child: Container(
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 12,
                                            vertical: 6,
                                          ),
                                          decoration: BoxDecoration(
                                            color: p.surface.withValues(
                                              alpha: .8,
                                            ),
                                            borderRadius: BorderRadius.circular(
                                              999,
                                            ),
                                            border: Border.all(color: p.border),
                                          ),
                                          child: Row(
                                            mainAxisSize: MainAxisSize.min,
                                            children: [
                                              Icon(
                                                Icons.touch_app_outlined,
                                                size: 13,
                                                color: p.accent,
                                              ),
                                              const SizedBox(width: 5),
                                              Text(
                                                elapsedSeconds == 0
                                                    ? '准备好后，按下开始'
                                                    : '继续时从当前节奏开始',
                                                style: TextStyle(
                                                  fontSize: CitroType.small,
                                                  color: p.muted,
                                                ),
                                              ),
                                            ],
                                          ),
                                        ),
                                      ),
                                  ],
                                ),
                              );
                            },
                          ),
                        ),
                        SizedBox(height: compact ? 10 : 22),
                        Center(
                          child: Text(
                            done
                                ? '这一轮呼吸已完成'
                                : '本次 $minutes 分钟 · 还剩 $remainText',
                            style: TextStyle(
                              fontSize: CitroType.caption,
                              color: p.muted,
                              letterSpacing: .3,
                              fontFeatures: const [
                                FontFeature.tabularFigures(),
                              ],
                            ),
                          ),
                        ),
                        SizedBox(height: compact ? 10 : 22),
                        CitroGlassPanel(
                          material: CitroGlassMaterial.clear,
                          padding: EdgeInsets.fromLTRB(
                            compact ? 12 : 18,
                            compact ? 12 : 18,
                            compact ? 12 : 18,
                            compact ? 12 : 18,
                          ),
                          borderRadius: BorderRadius.circular(
                            CitroColors.radii.card,
                          ),
                          child: Column(
                            children: [
                              Row(
                                children: [
                                  Text(
                                    '留一点时间',
                                    style: TextStyle(
                                      fontSize: CitroType.meta,
                                      fontWeight: FontWeight.w700,
                                      color: p.text,
                                    ),
                                  ),
                                  const Spacer(),
                                  Text(
                                    '选择这一轮的长度',
                                    style: TextStyle(
                                      fontSize: CitroType.small,
                                      color: p.muted,
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 12),
                              Row(
                                children: [
                                  for (var i = 0; i < 3; i++) ...[
                                    if (i > 0) const SizedBox(width: 8),
                                    Expanded(
                                      child: _BreathDurationButton(
                                        label: '${[1, 3, 5][i]} 分钟',
                                        selected: minutes == [1, 3, 5][i],
                                        color: p.text,
                                        textColor: p.muted,
                                        onTap: () =>
                                            chooseMinutes([1, 3, 5][i]),
                                      ),
                                    ),
                                  ],
                                ],
                              ),
                              const SizedBox(height: 16),
                              Row(
                                children: [
                                  _BreathGlassButton(
                                    icon: Icons.replay_rounded,
                                    tooltip: '重新开始本轮',
                                    color: p.muted,
                                    onTap: resetCycle,
                                  ),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: SizedBox(
                                      height: compact ? 46 : 54,
                                      child: CitroGlassPanel(
                                        borderRadius: BorderRadius.circular(16),

                                        child: InkWell(
                                          borderRadius: BorderRadius.circular(
                                            16,
                                          ),
                                          onTap: toggle,
                                          child: Padding(
                                            padding: const EdgeInsets.symmetric(
                                              horizontal: 16,
                                            ),
                                            child: Row(
                                              mainAxisAlignment:
                                                  MainAxisAlignment.center,
                                              children: [
                                                Icon(
                                                  done
                                                      ? Icons.refresh_rounded
                                                      : running
                                                      ? Icons.pause_rounded
                                                      : Icons
                                                            .play_arrow_rounded,
                                                  size: 20,
                                                  color: p.text,
                                                ),
                                                const SizedBox(width: 8),
                                                Flexible(
                                                  child: Text(
                                                    done
                                                        ? '再呼吸一会儿'
                                                        : running
                                                        ? '暂停引导'
                                                        : elapsedSeconds == 0
                                                        ? '开始呼吸'
                                                        : '继续引导',
                                                    style: TextStyle(
                                                      fontSize:
                                                          CitroType.bodyLg,
                                                      fontWeight:
                                                          FontWeight.w700,
                                                      color: p.text,
                                                    ),
                                                  ),
                                                ),
                                              ],
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 14),
                              Text(
                                '引导结束不会关闭混音。感到不适时，请停止。',
                                textAlign: TextAlign.center,
                                style: TextStyle(
                                  fontSize: CitroType.small,
                                  height: 1.6,
                                  color: p.muted,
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
            ),
          ),
        ],
      ),
    );
  }
}

/// 只做按压缩放的视觉反馈，不接管点击，避免和外层 InkWell 重复触发。
class _BreathGlassButton extends StatelessWidget {
  final IconData icon;
  final String tooltip;
  final Color color;
  final VoidCallback onTap;

  const _BreathGlassButton({
    required this.icon,
    required this.tooltip,
    required this.color,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Tooltip(
      message: tooltip,
      child: Semantics(
        button: true,
        label: tooltip,
        child: Pressable(
          onTap: onTap,
          scale: .94,
          hoverLift: 0,
          hoverShadow: false,
          borderRadius: BorderRadius.circular(24),
          child: CitroGlassPanel(
            material: CitroGlassMaterial.clear,
            width: 48,
            height: 48,
            borderRadius: BorderRadius.circular(24),
            child: Center(child: Icon(icon, size: 20, color: color)),
          ),
        ),
      ),
    );
  }
}

class _BreathDurationButton extends StatelessWidget {
  final String label;
  final bool selected;
  final Color color;
  final Color textColor;
  final VoidCallback onTap;

  const _BreathDurationButton({
    required this.label,
    required this.selected,
    required this.color,
    required this.textColor,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return _NookPressScale(
      scale: .95,
      child: Semantics(
        selected: selected,
        child: CitroGlassPanel(
          material: CitroGlassMaterial.clear,
          borderRadius: BorderRadius.circular(CitroColors.radii.small),
          child: InkWell(
            borderRadius: BorderRadius.circular(CitroColors.radii.small),
            onTap: onTap,
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 12),
              child: Text(
                label,
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: CitroType.meta,
                  fontWeight: selected ? FontWeight.w700 : FontWeight.w400,
                  color: selected ? color : textColor,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _BreathBackdropPainter extends CustomPainter {
  final double breath;
  final Color accent;
  final Color background;
  final Color soft;
  final bool dark;

  const _BreathBackdropPainter({
    required this.breath,
    required this.accent,
    required this.background,
    required this.soft,
    required this.dark,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    canvas.drawRect(
      rect,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            background,
            Color.lerp(background, soft, dark ? .45 : .65)!,
            background,
          ],
          stops: const [0, .55, 1],
        ).createShader(rect),
    );
    final glow = Paint()
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 80)
      ..color = accent.withValues(alpha: dark ? .075 : .10);
    // Android 上每帧对两枚超大圆做 80 高斯模糊是听隅呼吸页的主要掉帧源；
    // 用径向渐变近似光晕，边缘一样柔，但每帧不再生成模糊遮罩。
    final cheap = !kIsWeb && defaultTargetPlatform == TargetPlatform.android;
    if (cheap) {
      void halo(Offset center, double radius, double alpha) {
        final r = Rect.fromCircle(center: center, radius: radius);
        canvas.drawCircle(
          center,
          radius,
          Paint()
            ..shader = RadialGradient(
              colors: [
                accent.withValues(alpha: alpha),
                accent.withValues(alpha: 0),
              ],
            ).createShader(r),
        );
      }

      halo(
        Offset(size.width * .24, size.height * (.25 - breath * .02)),
        size.width * .45,
        dark ? .10 : .14,
      );
      halo(
        Offset(size.width * .82, size.height * (.34 + breath * .03)),
        size.width * .34,
        dark ? .08 : .10,
      );
    } else {
      canvas.drawCircle(
        Offset(size.width * .24, size.height * (.25 - breath * .02)),
        size.width * .45,
        glow,
      );
      canvas.drawCircle(
        Offset(size.width * .82, size.height * (.34 + breath * .03)),
        size.width * .34,
        glow..color = accent.withValues(alpha: dark ? .055 : .075),
      );
    }
    final dot = Paint()..color = accent.withValues(alpha: dark ? .14 : .11);
    for (var i = 0; i < 30; i++) {
      final x =
          (i * 47.0) % size.width + math.sin(breath * math.pi * 2 + i) * 9;
      final y =
          (i * 83.0) % size.height +
          math.cos(breath * math.pi * 2 + i * .7) * 13;
      canvas.drawCircle(
        Offset(x, y),
        i % 7 == 0 ? 1.8 : 1.1,
        dot..color = accent.withValues(alpha: dark ? .14 : .09),
      );
    }
  }

  @override
  bool shouldRepaint(covariant _BreathBackdropPainter oldDelegate) =>
      oldDelegate.breath != breath ||
      oldDelegate.accent != accent ||
      oldDelegate.background != background ||
      oldDelegate.soft != soft ||
      oldDelegate.dark != dark;
}

class _BreathSessionRingPainter extends CustomPainter {
  final double progress;
  final Color color;
  final Color track;
  final Color tick;

  const _BreathSessionRingPainter({
    required this.progress,
    required this.color,
    required this.track,
    required this.tick,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final radius = size.width / 2 - 5;
    final rect = Rect.fromCircle(center: center, radius: radius);
    canvas.drawCircle(
      center,
      radius,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.2
        ..color = track,
    );
    for (var i = 0; i < 72; i++) {
      final angle = i * math.pi / 36 - math.pi / 2;
      final start = radius - 6;
      final end = start - (i % 6 == 0 ? 4 : 2);
      canvas.drawLine(
        center + Offset(math.cos(angle) * start, math.sin(angle) * start),
        center + Offset(math.cos(angle) * end, math.sin(angle) * end),
        Paint()
          ..strokeWidth = 1
          ..strokeCap = StrokeCap.round
          ..color = tick,
      );
    }
    if (progress <= .0005) return;
    final sweep = math.pi * 2 * progress.clamp(0.0, 1.0);
    final arc = Paint()
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeWidth = 2.4
      ..shader = SweepGradient(
        startAngle: -math.pi / 2,
        endAngle: math.pi * 3 / 2,
        colors: [color.withValues(alpha: .35), color],
      ).createShader(rect);
    canvas.drawArc(rect, -math.pi / 2, sweep, false, arc);
    final angle = -math.pi / 2 + sweep;
    canvas.drawCircle(
      center + Offset(math.cos(angle) * radius, math.sin(angle) * radius),
      3.2,
      Paint()..color = color,
    );
  }

  @override
  bool shouldRepaint(covariant _BreathSessionRingPainter oldDelegate) =>
      oldDelegate.progress != progress ||
      oldDelegate.color != color ||
      oldDelegate.track != track ||
      oldDelegate.tick != tick;
}

class _BreathAuraPainter extends CustomPainter {
  final double breath;
  final Color color;

  const _BreathAuraPainter({required this.breath, required this.color});

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final base = size.width * .355;
    for (var i = 0; i < 3; i++) {
      final radius = base * (1 + i * .105 + breath * .012);
      canvas.drawCircle(
        center,
        radius,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1
          ..color = color.withValues(alpha: .12 - i * .022),
      );
    }
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) return;
    canvas.drawCircle(
      center,
      base * .98,
      Paint()
        ..color = color.withValues(alpha: .055)
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 20),
    );
  }

  @override
  bool shouldRepaint(covariant _BreathAuraPainter oldDelegate) =>
      oldDelegate.breath != breath || oldDelegate.color != color;
}

class _BreathCorePainter extends CustomPainter {
  final double breath;
  final double phase;
  final Color color;
  final Color surface;
  final Color soft;
  final Color border;
  final bool dark;
  final bool active;

  const _BreathCorePainter({
    required this.breath,
    required this.phase,
    required this.color,
    required this.surface,
    required this.soft,
    required this.border,
    required this.dark,
    required this.active,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final radius = size.width / 2 - 2;
    // 径向渐变已经提供体积感；Android 不再叠加每帧高斯模糊。
    final cheapBlur =
        !kIsWeb && defaultTargetPlatform == TargetPlatform.android;
    if (!cheapBlur) {
      canvas.drawCircle(
        center,
        radius * .92,
        Paint()
          ..color = color.withValues(alpha: .10 + breath * .05)
          ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 26),
      );
    }
    final rect = Rect.fromCircle(center: center, radius: radius);
    canvas.drawCircle(
      center,
      radius,
      Paint()
        ..shader = RadialGradient(
          center: const Alignment(-.28, -.34),
          radius: 1.15,
          colors: [
            // 呼吸光球的画布插画：白色是球体高光，属于插画用色，
            // 不走语义 token（深色下只混 2%，避免球体发灰）。
            Color.lerp(surface, const Color(0xFFFFFFFF), dark ? .02 : .55)!,
            Color.lerp(soft, color, dark ? .18 : .10)!,
            Color.lerp(surface, color, dark ? .08 : .04)!,
          ],
          stops: const [0, .58, 1],
        ).createShader(rect),
    );
    canvas.drawCircle(
      center,
      radius,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.2
        ..color = border.withValues(alpha: .8),
    );
    for (var i = 1; i <= 2; i++) {
      canvas.drawCircle(
        center,
        radius * (1 - i * .11),
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = .8
          ..color = color.withValues(alpha: .08),
      );
    }
    if (active) {
      final sweep = math.pi * 2 * phase.clamp(0.0, 1.0);
      canvas.drawArc(
        Rect.fromCircle(center: center, radius: radius * .84),
        -math.pi / 2,
        sweep,
        false,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeCap = StrokeCap.round
          ..strokeWidth = 2
          ..color = color.withValues(alpha: .5),
      );
    }
    // 安静的叶子水印，呼应品牌标识。
    canvas.save();
    canvas.translate(center.dx, center.dy + radius * .34);
    canvas.scale(radius / 1024);
    canvas.translate(-512, -512);
    final leaf = Path()
      ..moveTo(512, 184)
      ..cubicTo(666, 280, 732, 424, 688, 574)
      ..cubicTo(658, 678, 576, 752, 512, 792)
      ..cubicTo(448, 752, 366, 678, 336, 574)
      ..cubicTo(292, 424, 358, 280, 512, 184)
      ..close();
    canvas.drawPath(
      leaf,
      Paint()..color = color.withValues(alpha: dark ? .045 : .035),
    );
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _BreathCorePainter oldDelegate) =>
      oldDelegate.breath != breath ||
      oldDelegate.phase != phase ||
      oldDelegate.color != color ||
      oldDelegate.active != active ||
      oldDelegate.dark != dark;
}
