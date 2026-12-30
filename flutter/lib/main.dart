import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/scheduler.dart' show timeDilation;
import 'package:flutter/services.dart';
import 'package:cupertino_ui/cupertino_ui.dart';
// Material/Cupertino 的本地化 delegate 已随 widget 库迁到 material_ui / cupertino_ui，
// flutter_localizations 只保留 Widgets 层，避免同名符号冲突。
import 'package:flutter_localizations/flutter_localizations.dart'
    show GlobalWidgetsLocalizations;
import 'package:liquid_glass_renderer/liquid_glass_renderer.dart' as renderer;
import 'package:liquid_glass_widgets/liquid_glass_widgets.dart';
// 软体玻璃（滑块、tab 抬起镜片、按钮形变）走 liquid_glass_easy；
// 和 widgets / renderer 的同名符号用前缀隔开。
import 'package:liquid_glass_easy/liquid_glass_easy.dart' as easy;

import 'app_keys.dart';
import 'ledger/ledger_intake.dart';
import 'overlays/pomodoro_sheet.dart';
import 'overlays/profile_modal.dart';
import 'overlays/timer_overlay.dart';
import 'pages/login_page.dart';
import 'pages/root_shell.dart';
import 'perf_probe.dart';
import 'routes.dart';
import 'services/image_store.dart';
import 'services/orientation.dart';
import 'services/platform.dart' as platform;
import 'services/prefs.dart';
import 'services/refresh_rate.dart';
import 'services/web_route.dart';
import 'state/app_state.dart';
import 'theme/ambient_palette.dart';
import 'theme/app_theme.dart';
import 'theme/day_cycle.dart';
import 'theme/desktop_visual.dart';
import 'theme/breakpoints.dart';
import 'theme/glass.dart';
import 'theme/motion.dart';
import 'theme/scroll_behavior.dart';
import 'theme/tokens.dart';
import 'widgets/corner_guard.dart';
import 'widgets/desktop_shell.dart';
import 'widgets/home_background.dart';
import 'widgets/paper.dart';
import 'widgets/winter_atmosphere.dart';
import 'services/winter_shake_service.dart';
import 'widgets/tablet_shell.dart';

/// 仅调试版 Web：启动地址带 `?preview=1` 时跳过登录直接进主界面，用来在
/// 浏览器里截图检查界面。必须在 main() 一开始读：启动后路由会改写地址栏，
/// 查询参数就没了。release / profile 构建里 kDebugMode 恒为 false。
bool _debugPreview = false;

/// 预热液态玻璃着色器。放到 runApp 之后跑，避免磁盘读取/编译挡住首帧。
Future<void> _warmGlass() async {
  // Windows/Linux 桌面端没有 Flutter GPU，precache 会在原生层直接崩掉
  // （exit -1073741819 / 0xC0000005，双击打开就闪退）。只有原生光学可用的
  // 平台才预热 ShaderLibrary，桌面端走 widgets 包的 BackdropFilter 路径。
  if (CitroGlassEngine.supportsNativeOptics) {
    try {
      await LiquidGlassWidgets.initialize().timeout(const Duration(seconds: 3));
    } catch (_) {}
    try {
      await renderer.LiquidGlass.precache().timeout(const Duration(seconds: 3));
    } catch (_) {}
    // liquid_glass_easy 的镜片 / 软体形变着色器（滑块、tab 镜片）。
    try {
      await easy.LiquidGlassShaders.ensureLoaded().timeout(
        const Duration(seconds: 3),
      );
    } catch (_) {}
  } else {
    // 桌面 / Web 的按钮、卡片和分段控件走 widgets 包的 standard 轻量着色器。
    // 提前加载这份着色器，避免首屏第一块玻璃先画降级色再异步重绘；
    // 不碰原生 ShaderLibrary，也不会触发桌面端的 precache 崩溃。
    try {
      await LightweightLiquidGlass.preWarm().timeout(
        const Duration(seconds: 3),
      );
    } catch (_) {}
  }
  unawaited(_warmTingyuCover());
}

/// 听隅首帧的大头之一是把 2K 雨景封面解码/缩放成卡片宽度。放到启动稳定后
/// 预解码，首次打开听隅不再现解一张大图；2s 延迟避开启动高峰。
Future<void> _warmTingyuCover() async {
  await Future<void>.delayed(const Duration(seconds: 2));
  final context = citroNavigatorKey.currentContext;
  if (context == null || !context.mounted) return;
  try {
    await precacheImage(
      const ResizeImage(
        AssetImage('assets/tingyu/rain-nook.webp'),
        width: 1200,
      ),
      context,
    ).timeout(const Duration(seconds: 5));
  } catch (_) {}
}

Future<void> main() async {
  _debugPreview =
      kDebugMode && kIsWeb && Uri.base.queryParameters['preview'] == '1';
  // 同样只在调试版 Web 里：?slow=8 把所有动画放慢 8 倍，用来逐帧检查转场。
  final slow = double.tryParse(Uri.base.queryParameters['slow'] ?? '');
  if (_debugPreview && slow != null && slow >= 1) timeDilation = slow;
  PerfProbe.start();
  WidgetsFlutterBinding.ensureInitialized();
  // 全局请求屏幕最高刷新率：HyperOS 的 LTPO 屏在静态画面会降到 60Hz，
  // 常驻一个 lease，滚动/动画时系统才会升到 120Hz。游戏页的 acquire 会
  // 叠加在同一个计数器上，退出游戏后不会把全局请求释放掉。
  RefreshRate.acquire();
  await CitroDesktopShell.init();

  // 图片缓存是这类图文 App 最容易吃满内存的地方：限制总量，低内存时整块清掉。
  // 桌面端内存更宽裕，放宽缓存避免大图反复解码，帧时间更稳定。
  final desktopCache = !kIsWeb && platform.isDesktop;
  PaintingBinding.instance.imageCache
    ..maximumSize = kIsWeb ? 80 : (desktopCache ? 180 : 120)
    ..maximumSizeBytes = (kIsWeb ? 32 : (desktopCache ? 96 : 48)) << 20;
  ErrorWidget.builder = (details) => _FriendlyError(details: details);
  // 桌面 / Web 没有 Flutter GPU：liquid_glass_easy 的镜片统一走 lite 玻璃
  // （霜面 + 着色 + 亮边，无着色器、无背景抓取），不碰那条会让 Windows 崩掉的
  // 抓取路线；原生光学可用时保持真折射。必须在第一块镜片构建之前设好。
  if (!CitroGlassEngine.supportsNativeOptics) {
    easy.LiquidGlassEngine.liteGlassOnSkia = true;
  }
  // iPhone 默认锁竖屏，只有 Duo 内屏解锁横屏；iPad 交给 Info.plist。
  if (!kIsWeb && !platform.isIOS && !platform.isDesktop) {
    try {
      await SystemChrome.setPreferredOrientations([
        DeviceOrientation.portraitUp,
      ]);
    } catch (_) {}
  }
  const app = CitroApp();
  runApp(
    // 桌面端没有 Flutter GPU，wrap 会在启动阶段初始化 GPU 着色器并崩溃，
    // 因此只在原生光学可用的平台包 GlassTheme；桌面直接用 MaterialApp。
    CitroGlassEngine.supportsNativeOptics
        ? LiquidGlassWidgets.wrap(
            brightnessResolver: Theme.maybeBrightnessOf,
            theme: const GlassThemeData.ios27(),
            child: app,
          )
        : app,
  );
  // 玻璃着色器预热不再挡首帧：splash 至少停留 1s，这段时间足够异步完成；
  // 失败也不影响启动，只是第一块玻璃可能多编译一帧。
  unawaited(_warmGlass());
  // 系统分享 / iOS 快捷指令可能冷启动 App：首帧后注册原生通道并消费待处理截图。
  LedgerIntake.instance.attach();
  // 方向同步不再阻塞首帧；RootShell 布局时也会按实际窗口再同步一次。
  if (!kIsWeb && platform.isIOS) {
    final view = WidgetsBinding.instance.platformDispatcher.implicitView;
    if (view != null) {
      unawaited(
        CitroOrientation.sync(view.physicalSize / view.devicePixelRatio),
      );
    }
  }
}

final CitroRouteObserver _citroRouteObserver = CitroRouteObserver();

class CitroRouteObserver extends NavigatorObserver {
  int _popups = 0;
  final ValueNotifier<int> pageDepth = ValueNotifier<int>(0);
  final ValueNotifier<int> popupDepth = ValueNotifier<int>(0);
  final ValueNotifier<String?> pageName = ValueNotifier<String?>(null);

  void _sync() => AppState.instance.setPopupActive(_popups > 0);

  void _setPage(String? name) {
    pageName.value = name;
    citroActiveRoute.value = name;
  }

  void _setPopup(int value) {
    _popups = value < 0 ? 0 : value;
    popupDepth.value = _popups;
    _sync();
  }

  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) {
    if (route is PopupRoute) {
      _setPopup(_popups + 1);
    } else {
      pageDepth.value += 1;
      _setPage(route.settings.name);
    }
  }

  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) {
    if (route is PopupRoute) {
      _setPopup(_popups - 1);
    } else {
      if (pageDepth.value > 0) pageDepth.value -= 1;
      _setPage(previousRoute?.settings.name);
    }
  }

  @override
  void didRemove(Route<dynamic> route, Route<dynamic>? previousRoute) {
    if (route is PopupRoute) {
      _setPopup(_popups - 1);
    } else {
      if (pageDepth.value > 0) pageDepth.value -= 1;
      _setPage(previousRoute?.settings.name);
    }
  }

  @override
  void didReplace({Route<dynamic>? newRoute, Route<dynamic>? oldRoute}) {
    if (newRoute is PopupRoute && oldRoute is! PopupRoute) {
      _setPopup(_popups + 1);
    } else if (newRoute is! PopupRoute && oldRoute is PopupRoute) {
      _setPopup(_popups - 1);
    } else {
      _sync();
    }
    if (newRoute is! PopupRoute) {
      _setPage(newRoute?.settings.name);
    }
  }
}

class _MemoryGuard extends StatefulWidget {
  final Widget child;
  const _MemoryGuard({required this.child});

  @override
  State<_MemoryGuard> createState() => _MemoryGuardState();
}

class _MemoryGuardState extends State<_MemoryGuard>
    with WidgetsBindingObserver {
  static const _channel = MethodChannel('com.chimu.crew/memory');

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _channel.setMethodCallHandler((call) async {
      if (call.method == 'trim') _trim();
      return null;
    });
  }

  void _trim() {
    PaintingBinding.instance.imageCache
      ..clear()
      ..clearLiveImages();
    // HyperOS / MIUI 的 onTrimMemory 来得频繁，连同自建的内存图片缓存一起释放，
    // 否则 Flutter 画布缓存清了、原图字节还占着几十 MB。
    ImageStore.clearMemory();
    CitroBlendImage.clearMemory();
  }

  @override
  void dispose() {
    _channel.setMethodCallHandler(null);
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didHaveMemoryPressure() => _trim();

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // HyperOS / MIUI 的后台限制较严：退后台暂停轮询，回前台立即补一次。
    AppState.instance.setForeground(state == AppLifecycleState.resumed);
    // 退到后台时清掉不在屏幕上的解码图，避免系统回收进程后回来直接重启。
    if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.hidden) {
      PaintingBinding.instance.imageCache.clear();
    }
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

class CitroApp extends StatefulWidget {
  const CitroApp({super.key});

  @override
  State<CitroApp> createState() => _CitroAppState();
}

class _CitroAppState extends State<CitroApp> {
  final AppState _state = AppState.instance;
  late ThemeMode _themeMode = _state.themeMode;
  late bool _reduceMotion = _state.reduceMotion;
  // 背景明暗（随机轮换 / 自定义图）决定压在背景上的文字走黑还是白。
  late bool _backdropDark = CitroDayCycle.onBackdropDark.value;
  // 背景换图（双击随机 / 设置页自定义）后主题要重建：记一个版本号。
  int _backdropEpoch = CitroDayCycle.revision.value;
  // 主题色随背景取色，记录已应用到界面的版本号。
  int _paletteEpoch = AmbientPalette.revision.value;

  @override
  void initState() {
    super.initState();
    // AppState 还会为未读 / 弹层状态等发通知。只关心主题，
    // 避免每次 notifyListeners 都重建整个 MaterialApp（弹层开合时尤其明显）。
    _state.addListener(_syncTheme);
    // 背景换图 / 时段渐变取色 → 全局主题色跟着换。
    AmbientPalette.revision.addListener(_syncTheme);
    // 背景随时段逐级变化：分钟级刷新 + 明暗翻转时重建主题。
    CitroDayCycle.start();
    CitroDayCycle.onBackdropDark.addListener(_syncTheme);
    CitroDayCycle.revision.addListener(_syncTheme);
    WinterAtmosphereGate.setShellActive(false);
    WinterAtmosphereGate.initFromListenable(_citroRouteObserver.pageName);
    final initialRoute = currentWebRoute();
    if (initialRoute != null && initialRoute.trim().isNotEmpty) {
      WinterAtmosphereGate.updateForRoute(initialRoute);
    }
  }

  void _syncTheme() {
    final mode = _state.themeMode;
    final reduce = _state.reduceMotion;
    final dark = CitroDayCycle.onBackdropDark.value;
    final epoch = AmbientPalette.revision.value;
    final backdropEpoch = CitroDayCycle.revision.value;
    if (mode != _themeMode ||
        reduce != _reduceMotion ||
        dark != _backdropDark ||
        epoch != _paletteEpoch ||
        backdropEpoch != _backdropEpoch) {
      setState(() {
        _themeMode = mode;
        _reduceMotion = reduce;
        _backdropDark = dark;
        _paletteEpoch = epoch;
        _backdropEpoch = backdropEpoch;
      });
    }
  }

  @override
  void dispose() {
    _state.removeListener(_syncTheme);
    AmbientPalette.revision.removeListener(_syncTheme);
    CitroDayCycle.onBackdropDark.removeListener(_syncTheme);
    CitroDayCycle.revision.removeListener(_syncTheme);
    super.dispose();
  }

  /// 主题配色：强调色一族跟背景取色（[AmbientPalette]）；
  /// 直接压在背景上的墨色由 [buildCitroTheme] 按背景明暗实时取黑或白。
  @override
  Widget build(BuildContext context) {
    return _MemoryGuard(
      child: AppScope(
        state: _state,
        child: MaterialApp(
          title: 'Citro',
          navigatorKey: citroNavigatorKey,
          navigatorObservers: [_citroRouteObserver],
          debugShowCheckedModeBanner: false,
          themeMode: _themeMode,
          theme: buildCitroTheme(AmbientPalette.light),
          darkTheme: buildCitroTheme(AmbientPalette.dark),
          themeAnimationCurve: CitroMotion.easeOut,
          // 主题过渡期间依赖 Theme 的整棵树每帧重建：时长压到 themeShift，
          // Web 端直接切换（CanvasKit 下整树重绘最贵）。
          themeAnimationDuration: _reduceMotion || CitroMotion.liteByPlatform
              ? Duration.zero
              : CitroMotion.themeShift,

          scrollBehavior: const CitroScrollBehavior(),
          locale: const Locale('zh', 'CN'),
          supportedLocales: const [Locale('zh', 'CN'), Locale('en', 'US')],
          localizationsDelegates: const [
            GlobalMaterialLocalizations.delegate,
            GlobalWidgetsLocalizations.delegate,
            GlobalCupertinoLocalizations.delegate,
          ],
          initialRoute: CitroRoutes.normalize(currentWebRoute()),
          onGenerateRoute: CitroRoutes.onGenerateRoute,
          onGenerateInitialRoutes: (initialRoute) {
            final route = CitroRoutes.normalize(
              currentWebRoute() ?? initialRoute,
            );
            return [
              MaterialPageRoute<dynamic>(
                settings: RouteSettings(name: route),
                builder: (_) => SplashGate(initialRoute: route),
              ),
            ];
          },
          builder: (context, child) {
            // 电脑端新视觉的作用域开关：每帧把当前窗口尺寸喂给
            // CitroDesktopVisual（Web 用它判断是不是电脑宽屏）。
            CitroDesktopVisual.update(MediaQuery.sizeOf(context));
            final theme = Theme.of(context);
            final isDark = theme.brightness == Brightness.dark;
            final duo =
                !kIsWeb && CitroForm.duoDevice(MediaQuery.sizeOf(context));
            final sheetTheme = duo
                ? theme.bottomSheetTheme.copyWith(
                    constraints: const BoxConstraints(
                      maxWidth: double.infinity,
                    ),
                  )
                : theme.bottomSheetTheme;
            final content = Theme(
              data: theme.copyWith(
                bottomSheetTheme: sheetTheme,
                pageTransitionsTheme: _reduceMotion
                    ? const PageTransitionsTheme(
                        builders: {
                          TargetPlatform.android: _NoPageTransitions(),
                          TargetPlatform.iOS: _NoPageTransitions(),
                          TargetPlatform.windows: _NoPageTransitions(),
                          TargetPlatform.macOS: _NoPageTransitions(),
                          TargetPlatform.linux: _NoPageTransitions(),
                          TargetPlatform.fuchsia: _NoPageTransitions(),
                        },
                      )
                    : theme.pageTransitionsTheme,
              ),
              child: AnnotatedRegion<SystemUiOverlayStyle>(
                value: SystemUiOverlayStyle(
                  statusBarColor: Colors.transparent,
                  statusBarIconBrightness: isDark
                      ? Brightness.light
                      : Brightness.dark,
                  statusBarBrightness: isDark
                      ? Brightness.dark
                      : Brightness.light,
                  // 系统不再给状态栏/导航栏加对比蒙层，纸感背景能一直铺到屏幕边缘。
                  systemStatusBarContrastEnforced: false,
                  systemNavigationBarColor: Colors.transparent,
                  systemNavigationBarIconBrightness: isDark
                      ? Brightness.light
                      : Brightness.dark,
                  systemNavigationBarDividerColor: Colors.transparent,
                  systemNavigationBarContrastEnforced: false,
                ),
                // 注意：必须用壳层内部的 context 重新读 MediaQuery。
                // 这里原先直接 `MediaQuery.of(context)`（builder 的 context 在
                // CitroDesktopShell.wrap 的 MediaQuery 之外），会把 Windows 壳
                // 注入的顶部标题栏留白（padding.top = 36）又覆盖回平台的 0，
                // 页面 SafeArea 形同虚设：顶栏/返回/关闭按钮落进 36pt 的拖拽带
                // 与悬浮窗控区里，和标题栏重叠、点不到。
                child: Builder(
                  builder: (context) {
                    final mq = MediaQuery.of(context);
                    return MediaQuery(
                      data: mq.copyWith(
                        disableAnimations:
                            mq.disableAnimations || _reduceMotion,
                      ),
                      child: MediaQuery.withClampedTextScaling(
                        minScaleFactor: 0.9,
                        maxScaleFactor: 1.15,
                        child: Listener(
                          behavior: HitTestBehavior.translucent,
                          onPointerUp: (_) {
                            unawaited(
                              WinterShakeService.instance
                                  .maybeRequestWebPermission(),
                            );
                          },
                          child: Stack(
                            children: [
                              child ?? const SizedBox.shrink(),
                              const Positioned.fill(
                                child: WinterSnowfallOverlay(),
                              ),
                              const TimerCapsuleOverlay(),
                              const PomodoroDoneWatcher(),
                            ],
                          ),
                        ),
                      ),
                    );
                  },
                ),
              ),
            );
            if (!duo) {
              return CitroDesktopShell.wrap(context, content);
            }
            return CitroDesktopShell.wrap(
              context,
              CitroDuoBackRailOverlay(
                pageDepth: _citroRouteObserver.pageDepth,
                popupDepth: _citroRouteObserver.popupDepth,
                pageName: _citroRouteObserver.pageName,
                onBack: () => citroNavigatorKey.currentState?.maybePop(),
                child: CitroDuoCornerGuard(child: content),
              ),
            );
          },
        ),
      ),
    );
  }
}

class _NoPageTransitions extends PageTransitionsBuilder {
  const _NoPageTransitions();

  @override
  Widget buildTransitions<T>(
    PageRoute<T> route,
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) => child;
}

class SplashGate extends StatefulWidget {
  final String initialRoute;
  const SplashGate({super.key, this.initialRoute = CitroRoutes.home});

  @override
  State<SplashGate> createState() => _SplashGateState();
}

class _SplashGateState extends State<SplashGate> {
  bool _ready = false;
  bool _booted = false;
  bool _enterMain = false;
  bool _pendingProfilePrompt = false;
  String? _error;
  String _openingName = '';
  Future<void>? _enterFuture;
  bool _wasLoggedIn = false;
  Completer<void>? _sessionSignal;

  @override
  void initState() {
    super.initState();
    _wasLoggedIn = AppState.instance.loggedIn;
    AppState.instance.addListener(_onAuthChanged);
    unawaited(_boot());
  }

  @override
  void dispose() {
    AppState.instance.removeListener(_onAuthChanged);
    super.dispose();
  }

  Future<void> _boot() async {
    final startedAt = DateTime.now();
    if (mounted) {
      setState(() {
        _ready = false;
        _error = null;
      });
    }
    try {
      await AppState.instance.init().timeout(const Duration(seconds: 10));
      _booted = true;
      _openingName = AppState.instance.loggedIn
          ? AppState.instance.user?.name ?? ''
          : '';
    } catch (e) {
      _booted = false;
      _error = '$e';
    }
    // 背景预载：登录页和主界面共用这一张，越早开始越好。
    unawaited(CitroAmbientBackground.prepare());
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(CitroAmbientBackground.prepare(context: context));
    });
    // 会话恢复（有本地 token / Web 的 httpOnly Cookie）与最长启动展示
    // 并行等：不让登录页闪一帧，也不把启动时间无意义地拉长。
    final needSessionWait =
        _booted &&
        ((Prefs.getString(PrefKeys.token) ?? '').isNotEmpty || kIsWeb);
    final waitSession = needSessionWait
        ? _waitForSession(const Duration(milliseconds: 500))
        : Future<void>.value();
    // 启动插画只做短暂遮罩。Windows 有一段「好久不见」开场：品牌出现、问候
    // 浮现再交给主界面，留足 1.6s 才好看；Android 保持原样，450ms 盖住底色。
    final minSplash = kIsWeb
        ? Duration.zero
        : platform.isWindows
        ? const Duration(milliseconds: 1600)
        : platform.isAndroid
        ? const Duration(milliseconds: 450)
        : Duration.zero;
    final splashRemaining = minSplash - DateTime.now().difference(startedAt);
    try {
      await Future.wait<void>([
        waitSession,
        if (splashRemaining > Duration.zero)
          Future<void>.delayed(splashRemaining),
      ]);
    } catch (_) {}
    if (!mounted) return;
    _wasLoggedIn = AppState.instance.loggedIn;
    setState(() => _ready = true);
    if (_wasLoggedIn) unawaited(_enterMainFlow());
  }

  /// 会话恢复是异步的：有 token 但还没拿到用户时，短暂等一下，
  /// 免得登录页闪一帧。超时也没关系，恢复完成后会走 late-restore 分支。
  Future<void> _waitForSession(Duration limit) {
    if (AppState.instance.user != null) return Future<void>.value();
    final signal = Completer<void>();
    _sessionSignal = signal;
    return signal.future.timeout(limit, onTimeout: () {});
  }

  void _onAuthChanged() {
    final signal = _sessionSignal;
    if (signal != null && !signal.isCompleted) signal.complete();
    if (!mounted) return;
    final loggedIn = AppState.instance.loggedIn;
    if (!_ready) {
      // 启动期间可能收到会话恢复通知；只记状态，等 boot 收尾统一放行。
      _wasLoggedIn = loggedIn;
      return;
    }
    if (loggedIn && !_wasLoggedIn) {
      // 登录页完成后才挂载壳：登录那一刻壳还没在，标记一次云端对齐。
      RootShellState.syncOnNextMount = true;
      unawaited(_enterMainFlow());
    } else if (!loggedIn && _wasLoggedIn) {
      // 登出 / 会话失效：回到登录页，必须重新登录才能进主界面。
      // SplashGate 只是根路由的内容，个人页、设置、弹层都压在它上面，
      // 不把它们弹掉的话，底下换成登录页也看不见。
      _enterFuture = null;
      _pendingProfilePrompt = false;
      // 放到下一帧再弹：登出可能发生在路由转场中，Navigator 此时是
      // locked 的，直接 popUntil 会触发断言。
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) {
          citroNavigatorKey.currentState?.popUntil((route) => route.isFirst);
        }
      });
      setState(() => _enterMain = false);
    }
    _wasLoggedIn = loggedIn;
  }

  /// 登录页在背景预载完成后回调：带上「这次登录是否要补资料」的信号。
  void _handleAuthenticated(bool needProfilePrompt) {
    _pendingProfilePrompt = needProfilePrompt;
    if (_enterMain) {
      _maybePromptProfile();
    } else {
      unawaited(_enterMainFlow());
    }
  }

  Future<void> _enterMainFlow() {
    final existing = _enterFuture;
    if (existing != null) return existing;
    final future = _doEnterMain();
    _enterFuture = future;
    return future;
  }

  /// 进入主界面前一定等背景就绪；超时也放行，不能把人卡在外面。
  Future<void> _doEnterMain() async {
    try {
      await CitroAmbientBackground.prepare(context: context)
          .timeout(const Duration(seconds: 2), onTimeout: () {});
    } catch (_) {}
    // 背景预载最长要 5 秒，期间可能已经登出：不能再把壳拉起来。
    if (!mounted || !AppState.instance.loggedIn) return;
    setState(() => _enterMain = true);
    _maybePromptProfile();
  }

  /// 新注册 / 新登录且资料没填完时，沿用原来的资料完善弹层。
  void _maybePromptProfile() {
    if (!_pendingProfilePrompt) return;
    _pendingProfilePrompt = false;
    final user = AppState.instance.user;
    if (user == null || user.profileDone) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(showProfileModal(context));
    });
  }

  @override
  Widget build(BuildContext context) {
    final Widget child;
    final debugPreview = _debugPreview;
    if (!_ready) {
      child = platform.isWindows
          ? _WindowsOpeningScreen(
              key: const ValueKey('splash'),
              name: _openingName,
            )
          : const SplashScreen(key: ValueKey('splash'));
    } else if (!_booted) {
      child = _BootError(
        error: _error,
        onRetry: _boot,
        key: const ValueKey('boot-error'),
      );
    } else if (!_enterMain && !AppState.instance.loggedIn && !debugPreview) {
      child = CitroLoginPage(
        key: const ValueKey('login'),
        onAuthenticated: _handleAuthenticated,
      );
    } else if (_enterMain || debugPreview) {
      child = KeyedSubtree(
        key: const ValueKey('shell'),
        child: CitroRoutes.pageFor(widget.initialRoute),
      );
    } else {
      child = const _EnteringHome(key: ValueKey('entering'));
    }
    return AnimatedSwitcher(
      duration: kIsWeb ? CitroMotion.popover : CitroMotion.boot,
      switchInCurve: CitroMotion.easeOut,
      switchOutCurve: CitroMotion.exit,
      // 两个 child 都铺满全屏，避免过渡期间 Stack 按内容收缩。
      layoutBuilder: (current, previous) =>
          Stack(fit: StackFit.expand, children: [...previous, ?current]),
      transitionBuilder: _switchTransition,
      child: child,
    );
  }

  /// 启动页 → 主界面的过渡：启动页淡出并轻轻放大，主界面从下方上浮淡入。
  ///
  /// Web 端保持「无动画」约定；系统开启「减少动态」时只保留 child。
  Widget _switchTransition(Widget child, Animation<double> animation) {
    if (kIsWeb || CitroMotion.reduced(context)) return child;
    final leavingSplash = child.key == const ValueKey('splash');
    // animation 已由 AnimatedSwitcher 套上 switchIn/OutCurve，这里直接用。
    final visual = leavingSplash
        // 启动页退场：淡出 + 略微放大，像把封面推开。
        ? FadeTransition(
            opacity: animation,
            child: ScaleTransition(
              // 退场时 animation 反向：从 1 放大到 1.08。
              scale: Tween<double>(begin: 1.08, end: 1).animate(animation),
              child: child,
            ),
          )
        // 主界面进场：淡入 + 从下方上浮 + 轻微缩放。
        : FadeTransition(
            opacity: animation,
            child: SlideTransition(
              position: Tween<Offset>(
                begin: const Offset(0, .025),
                end: Offset.zero,
              ).animate(animation),
              child: ScaleTransition(
                scale: Tween<double>(begin: .985, end: 1).animate(animation),
                child: child,
              ),
            ),
          );
    // 正在退场的旧页面（启动页 / 过渡页）不再接收指针，
    // 免得「刚进主界面」时手势被上面残留的一层挡住。
    return AnimatedBuilder(
      animation: animation,
      child: visual,
      builder: (context, visual) => IgnorePointer(
        ignoring:
            animation.status == AnimationStatus.reverse ||
            animation.status == AnimationStatus.dismissed,
        child: visual!,
      ),
    );
  }
}

class _BootError extends StatelessWidget {
  final String? error;
  final VoidCallback onRetry;
  const _BootError({super.key, this.error, required this.onRetry});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: context.c.bg,
      body: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(28),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Text('🍊', style: TextStyle(fontSize: 40)),
                const SizedBox(height: 12),
                Text(
                  'Citro 启动失败',
                  style: context.heading(
                    size: CitroType.subtitle,
                    color: context.c.ink,
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  error ?? '未知错误',
                  textAlign: TextAlign.center,
                  maxLines: 6,
                  overflow: TextOverflow.ellipsis,
                  style: context.body(
                    size: CitroType.caption,
                    color: context.c.inkSoft,
                    height: 1.5,
                  ),
                ),
                const SizedBox(height: 20),
                CitroButton(
                  label: '重试',
                  style: CitroButtonStyle.surface,
                  height: 44,
                  onPressed: onRetry,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Windows 的打开动画：借鉴「瓦语通」的开场页。
///
/// 奶米底上浮着三团柔光，logo 先弹出来，随后「好久不见，某某！」逐字
/// 浮现，最后交给主界面。只在 Windows 用；其他平台的 SplashScreen 不动。
class _WindowsOpeningScreen extends StatefulWidget {
  final String name;
  const _WindowsOpeningScreen({super.key, this.name = ''});

  @override
  State<_WindowsOpeningScreen> createState() => _WindowsOpeningScreenState();
}

class _WindowsOpeningScreenState extends State<_WindowsOpeningScreen>
    with TickerProviderStateMixin {
  late final AnimationController _intro = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1150),
  );
  late final AnimationController _drift = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 3600),
  );
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    if (CitroMotion.reduced(context)) {
      _intro.value = 1;
      return;
    }
    unawaited(_intro.forward());
    unawaited(_drift.repeat(reverse: true));
  }

  @override
  void dispose() {
    _intro.dispose();
    _drift.dispose();
    super.dispose();
  }

  String get _greeting {
    final name = widget.name.trim();
    return name.isEmpty ? '你好，欢迎来到 Citro' : '好久不见，$name！';
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final size = MediaQuery.sizeOf(context);
    final compact = size.width < 720;
    return Scaffold(
      backgroundColor: c.bg,
      body: Stack(
        fit: StackFit.expand,
        children: [
          DecoratedBox(
            decoration: BoxDecoration(
              gradient: RadialGradient(
                center: const Alignment(0, -.15),
                radius: 1.2,
                colors: [
                  c.tintYellow.withValues(alpha: c.tintYellow.a * 150 / 255),
                  c.bg,
                ],
                stops: const [0, .82],
              ),
            ),
          ),
          AnimatedBuilder(
            animation: _drift,
            builder: (context, _) {
              final phase = Curves.easeInOut.transform(_drift.value);
              final shift = Offset(0, 18 * (phase * 2 - 1));
              return Stack(
                children: [
                  Positioned(
                    left: -120,
                    top: size.height * .10,
                    child: Transform.translate(
                      offset: shift,
                      child: _Blob(color: c.tintBlue, size: 520, alpha: 80),
                    ),
                  ),
                  Positioned(
                    right: -110,
                    top: size.height * .28,
                    child: Transform.translate(
                      offset: -shift,
                      child: _Blob(color: c.tintPink, size: 480, alpha: 75),
                    ),
                  ),
                  Positioned(
                    left: size.width * .26,
                    bottom: -150,
                    child: Transform.translate(
                      offset: shift,
                      child: _Blob(color: c.tintYellow, size: 520, alpha: 70),
                    ),
                  ),
                ],
              );
            },
          ),
          Center(
            child: AnimatedBuilder(
              animation: _intro,
              builder: (context, _) {
                final logo = const Interval(
                  0,
                  .55,
                  curve: CitroMotion.easeOut,
                ).transform(_intro.value);
                final greet = const Interval(
                  .30,
                  .82,
                  curve: CitroMotion.easeOut,
                ).transform(_intro.value);
                final sub = const Interval(
                  .48,
                  .92,
                  curve: CitroMotion.easeOut,
                ).transform(_intro.value);
                return Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Opacity(
                      opacity: logo,
                      child: Transform.translate(
                        offset: Offset(0, 20 * (1 - logo)),
                        child: Transform.scale(
                          scale: .86 + .14 * logo,
                          child: SizedBox(
                            width: 156,
                            height: 156,
                            child: Stack(
                              alignment: Alignment.center,
                              children: [
                                Container(
                                  width: 140,
                                  height: 140,
                                  decoration: BoxDecoration(
                                    shape: BoxShape.circle,
                                    gradient: RadialGradient(
                                      colors: [
                                        c.accentLt.withAlpha(85),
                                        c.accentLt.withAlpha(0),
                                      ],
                                    ),
                                  ),
                                ),
                                Image.asset(
                                  'assets/images/logo.webp',
                                  width: 116,
                                  height: 116,
                                  fit: BoxFit.contain,
                                  cacheWidth: 280,
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 18),
                    Opacity(
                      opacity: greet,
                      child: Transform.translate(
                        offset: Offset(0, 16 * (1 - greet)),
                        child: Text(
                          _greeting,
                          textAlign: TextAlign.center,
                          style: context.heading(
                            size: compact ? 30 : 40,
                            weight: CitroType.strong,
                            color: c.ink,
                            letterSpacing: .5,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 10),
                    Opacity(
                      opacity: sub,
                      child: Text(
                        '今天也要开心',
                        style: context.body(
                          size: CitroType.bodyLg,
                          color: c.inkSoft,
                          letterSpacing: 3,
                        ),
                      ),
                    ),
                  ],
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

class SplashScreen extends StatefulWidget {
  const SplashScreen({super.key});

  @override
  State<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends State<SplashScreen>
    with TickerProviderStateMixin {
  late final AnimationController _enter = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 560),
    value: 0,
  );
  late final AnimationController _breath = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 2400),
    value: .5,
  );
  late final AnimationController _dots = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1200),
  );

  /// 品牌字入场曲线只建一次；build 里每次新建 CurvedAnimation 会一直
  /// 往 _enter 上挂监听，呼吸动画每帧重建时监听器只增不减。
  late final Animation<double> _enterFade = CurvedAnimation(
    parent: _enter,
    curve: CitroMotion.easeOut,
  );
  late final Animation<Offset> _enterSlide = Tween<Offset>(
    begin: const Offset(0, .12),
    end: Offset.zero,
  ).animate(_enterFade);
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    if (CitroMotion.reduced(context)) {
      _enter.value = 1;
      return;
    }
    unawaited(
      _enter.forward().then((_) {
        // 入场完成后停掉呼吸光晕：启动页停留期间不再每帧重绘 logo。
        if (mounted) _breath.stop();
      }),
    );
    unawaited(_breath.repeat(reverse: true));
    unawaited(_dots.repeat());
  }

  @override
  void dispose() {
    (_enterFade as CurvedAnimation).dispose();
    _enter.dispose();
    _breath.dispose();
    _dots.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final size = MediaQuery.sizeOf(context);
    return Scaffold(
      backgroundColor: c.bg,
      body: Stack(
        children: [
          // 奶米底 + 青瓷柔光 + 两侧粉彩：手账感的干净版本。
          Positioned.fill(
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: RadialGradient(
                  center: const Alignment(0, -.35),
                  radius: 1.25,
                  colors: [
                    c.tintYellow.withValues(
                      alpha: c.tintYellow.a * (160) / 255,
                    ),
                    c.bg,
                  ],
                  stops: const [0, .78],
                ),
              ),
            ),
          ),
          Positioned(
            left: -72,
            top: size.height * .14,
            child: _Blob(color: c.tintBlue, size: 240, alpha: 50),
          ),
          Positioned(
            right: -64,
            top: size.height * .42,
            child: _Blob(color: c.tintPink, size: 200, alpha: 45),
          ),
          SafeArea(
            child: Center(
              child: SingleChildScrollView(
                padding: const EdgeInsets.symmetric(vertical: 24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    RepaintBoundary(
                      child: AnimatedBuilder(
                        animation: Listenable.merge([_enter, _breath]),
                        builder: (context, _) {
                          final t = CitroMotion.easeOut.transform(_enter.value);
                          final breath = Curves.easeInOut.transform(
                            _breath.value,
                          );
                          return Opacity(
                            opacity: t,
                            child: Transform.translate(
                              offset: Offset(0, 16 * (1 - t)),
                              child: SizedBox(
                                width: 176,
                                height: 176,
                                child: Stack(
                                  alignment: Alignment.center,
                                  children: [
                                    // 呼吸的墨色柔光：启动页的「仪式感」来源。
                                    Container(
                                      width: 148 + 24 * breath,
                                      height: 148 + 24 * breath,
                                      decoration: BoxDecoration(
                                        shape: BoxShape.circle,
                                        gradient: RadialGradient(
                                          colors: [
                                            c.accentLt.withAlpha(
                                              (70 + 55 * breath).round(),
                                            ),
                                            c.accentLt.withAlpha(0),
                                          ],
                                        ),
                                      ),
                                    ),
                                    Transform.scale(
                                      scale: .94 + .06 * t,
                                      // logo 直接上屏：不套圆角框/描边/底卡，
                                      // 原图是透明底的，直接压在青瓷柔光上。
                                      child: Image.asset(
                                        'assets/images/logo.webp',
                                        width: 148,
                                        height: 148,
                                        fit: BoxFit.contain,
                                        cacheWidth: 360,
                                      ),
                                    ),
                                    Positioned(
                                      top: 8,
                                      right: 12,
                                      child: Opacity(
                                        opacity: .35 + .45 * breath,
                                        child: AppIcon(
                                          strokeSvg(AppIcons.sparkle, width: 2),
                                          size: 18,
                                          color: c.accent,
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          );
                        },
                      ),
                    ),
                    const SizedBox(height: 28),
                    FadeTransition(
                      opacity: _enterFade,
                      child: SlideTransition(
                        position: _enterSlide,
                        child: Column(
                          children: [
                            Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(
                                  'Citro',
                                  style: context.heading(
                                    size: 34,
                                    weight: CitroType.strong,
                                    color: c.ink,
                                    letterSpacing: .5,
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Container(
                                  width: 7,
                                  height: 7,
                                  decoration: BoxDecoration(
                                    color: c.accent,
                                    shape: BoxShape.circle,
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 10),
                            Text(
                              '今天也要开心',
                              style: context.body(
                                size: CitroType.bodyLg,
                                color: c.inkSoft,
                                letterSpacing: 3,
                              ),
                            ),
                            const SizedBox(height: 18),
                            Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 14,
                                vertical: 8,
                              ),
                              decoration: BoxDecoration(
                                color: c.accentLt.withAlpha(c.dark ? 70 : 120),
                                borderRadius: BorderRadius.circular(
                                  CitroColors.radii.chip,
                                ),
                                border: Border.all(
                                  color: c.accent.withAlpha(60),
                                ),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Container(
                                    width: 5,
                                    height: 5,
                                    decoration: BoxDecoration(
                                      color: c.accent,
                                      shape: BoxShape.circle,
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  Text(
                                    '记录 · 收藏 · 陪伴',
                                    style: context.body(
                                      size: CitroType.small,
                                      weight: CitroType.medium,
                                      color: c.accentInk,
                                      letterSpacing: 1.2,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          Positioned(
            left: 0,
            right: 0,
            bottom: 34,
            child: Column(
              children: [
                _LoadingDots(controller: _dots, color: c.accent),
                const SizedBox(height: 12),
                Text(
                  '© 2026 chimu',
                  style: context.body(
                    size: CitroType.micro,
                    color: c.inkSoft,
                    letterSpacing: 1.2,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// 启动页两侧的柔光斑：给奶米底一点层次，不抢 logo。
class _Blob extends StatelessWidget {
  final Color color;
  final double size;
  final int alpha;
  const _Blob({required this.color, required this.size, required this.alpha});

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        gradient: RadialGradient(
          colors: [color.withAlpha(alpha), color.withAlpha(0)],
        ),
      ),
    );
  }
}

/// 底部三点依次呼吸的加载指示。
class _LoadingDots extends StatelessWidget {
  final Animation<double> controller;
  final Color color;
  const _LoadingDots({required this.controller, required this.color});

  @override
  Widget build(BuildContext context) {
    return RepaintBoundary(
      child: CustomPaint(
        size: const Size(45, 7),
        painter: _LoadingDotsPainter(controller, color),
      ),
    );
  }
}

class _LoadingDotsPainter extends CustomPainter {
  final Animation<double> controller;
  final Color color;

  _LoadingDotsPainter(this.controller, this.color) : super(repaint: controller);

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint();
    for (var i = 0; i < 3; i++) {
      final t = (controller.value - i * .18) % 1.0;
      final wave = math.sin(t * math.pi);
      paint.color = color.withAlpha((70 + 160 * wave).round());
      canvas.drawCircle(Offset(3.5 + i * 15, 3.5), 3.5, paint);
    }
  }

  @override
  bool shouldRepaint(_LoadingDotsPainter old) =>
      old.color != color || old.controller != controller;
}

/// 已登录但背景还在预载时的过渡页：避免直接闪出半加载的主界面。
class _EnteringHome extends StatelessWidget {
  const _EnteringHome({super.key});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Scaffold(
      backgroundColor: c.bg,
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            CitroGlassPanel(
              width: 64,
              height: 64,
              padding: const EdgeInsets.all(12),
              borderRadius: BorderRadius.circular(20),
              child: Image.asset('assets/images/logo.webp', cacheWidth: 140),
            ),
            const SizedBox(height: 20),
            SizedBox(
              width: 20,
              height: 20,
              child: CircularProgressIndicator(strokeWidth: 2, color: c.accent),
            ),
            const SizedBox(height: 14),
            Text(
              '正在进入…',
              style: context.body(size: CitroType.caption, color: c.inkSoft),
            ),
          ],
        ),
      ),
    );
  }
}

class _FriendlyError extends StatelessWidget {
  final FlutterErrorDetails details;
  const _FriendlyError({required this.details});

  @override
  Widget build(BuildContext context) {
    return Container(
      color: context.c.bg,
      padding: const EdgeInsets.all(20),
      alignment: Alignment.center,
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text('🍊', style: TextStyle(fontSize: 36)),
            const SizedBox(height: 8),
            Text(
              '页面加载出了点问题',
              style: context.heading(
                size: CitroType.titleLg,
                color: context.c.ink,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              details.exceptionAsString(),
              textAlign: TextAlign.center,
              maxLines: 8,
              overflow: TextOverflow.ellipsis,
              style: context.body(
                size: CitroType.small,
                color: context.c.inkSoft,
                height: 1.5,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
