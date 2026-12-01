import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';

import '../widgets/desktop_shell.dart';

import 'package:flutter/services.dart';
import 'package:liquid_glass_widgets/liquid_glass_widgets.dart'
    show GlassQuality;

import '../overlays/auth_modal.dart';
import '../overlays/cook_editor.dart';
import '../overlays/ingredient_library.dart';
import '../overlays/timer_sheet.dart';
import '../services/api.dart';
import '../services/cook_timer.dart';
import '../services/models.dart';
import '../services/prefs.dart';
import '../state/app_state.dart';
import '../theme/app_theme.dart';
import '../theme/breakpoints.dart';
import '../theme/motion.dart';
import '../theme/tokens.dart';
import '../utils/navigation.dart';
import '../widgets/app_image.dart';
import '../widgets/cover_flight.dart';
import '../widgets/glass_tab_bar.dart';
import '../widgets/image_viewer.dart';
import '../widgets/modal.dart';
import '../widgets/module_rail.dart';
import '../widgets/paper.dart';
import '../widgets/feedback.dart';
import '../widgets/tablet_shell.dart';

class CookPage extends StatefulWidget {
  const CookPage({super.key});
  @override
  State<CookPage> createState() => _CookPageState();
}

class _CookPageState extends State<CookPage> {
  List<Recipe> mine = [];
  List<Recipe> square = [];
  List<ShoppingItem> shopping = [];
  List<FridgeItem> fridge = [];
  String tab = 'recipes';
  static const _cookTabOrder = [
    'recipes',
    'square',
    'food',
    'find',
    'shopping',
  ];
  static const _navItems = <(String, String, String)>[
    ('recipes', '食谱库', AppIcons.book),
    ('square', '食谱广场', AppIcons.globe),
    ('food', '吃什么', AppIcons.fork),
    ('find', '找菜', AppIcons.search),
    ('shopping', '购物清单', AppIcons.cart),
  ];
  static const _desktopNavItems = <(String, String, String)>[
    ('recipes', '食谱库', AppIcons.book),
    ('square', '食谱广场', AppIcons.globe),
    ('find', '找菜', AppIcons.search),
    ('shopping', '购物清单', AppIcons.cart),
    ('food', '吃什么', AppIcons.fork),
  ];
  // 内部视图切换的方向：底 Tab 按左右顺序、进详情向前、返回向后。
  String _lastBodyKey = '';
  String _prevTab = 'recipes';
  String? _prevDetailId;
  String _prevFindView = 'fridge';
  int _bodyDir = 1;
  bool foodActive = false;
  String cat = '';
  String search = '';
  bool loading = false;
  bool loaded = false;
  String? error;
  Recipe? detail;
  String detailSource = 'mine';
  bool detailLoading = false;
  AppState? _app;
  String? _lastUser;
  final shoppingInput = TextEditingController();
  final findInput = TextEditingController();
  final searchCtrl = TextEditingController();
  String findView = 'fridge';
  final List<String> dishSel = [];

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final app = context.app;
    if (_app != app) {
      _app?.removeListener(_onApp);
      _app = app;
      app.addListener(_onApp);
      _lastUser = app.user?.name;
      if (app.loggedIn) _load();
    }
  }

  void _onApp() {
    final name = _app?.user?.name;
    if (name != _lastUser) {
      _lastUser = name;
      if (name != null) {
        _load();
      } else {
        setState(() {
          mine = [];
          square = [];
          shopping = [];
          fridge = [];
          loaded = false;
          detail = null;
        });
      }
    }
  }

  @override
  void dispose() {
    _app?.removeListener(_onApp);
    shoppingInput.dispose();
    findInput.dispose();
    searchCtrl.dispose();
    _detailCoverHidden.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    if (!context.app.loggedIn) return;
    setState(() {
      loading = true;
      error = null;
    });
    try {
      final j = await Api.cookData();
      if (!mounted) return;
      final recipes = ((j['recipes'] as List?) ?? [])
          .whereType<Map>()
          .map((e) => Recipe.fromJson(Map<String, dynamic>.from(e)))
          .toList();
      for (final r in recipes) {
        r.mine = true;
        // 收藏副本保留原作者；旧后端不返回 owner 时才回退成自己
        if ((r.owner ?? '').trim().isEmpty) r.owner = _app?.user?.name;
      }
      final shop = ((j['shopping'] as List?) ?? [])
          .whereType<Map>()
          .map((e) => ShoppingItem.fromJson(Map<String, dynamic>.from(e)))
          .toList();
      final fr = ((j['fridge'] as List?) ?? [])
          .whereType<Map>()
          .map((e) => FridgeItem.fromJson(Map<String, dynamic>.from(e)))
          .toList();
      if (!mounted) return;
      setState(() {
        mine = recipes;
        shopping = shop;
        fridge = fr;
        loaded = true;
      });
      _precacheCovers(recipes);
      _ensureSquare();
    } on Exception catch (e) {
      if (mounted) {
        setState(() {
          error = e.toString().replaceFirst('ApiException: ', '');
          loaded = true;
        });
      }
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> _ensureSquare() async {
    if (!context.app.loggedIn) return;
    try {
      final list = await Api.cookSquare();
      if (mounted) {
        setState(() => square = list);
        _precacheCovers(list);
      }
    } catch (_) {}
  }

  void _precacheCovers(List<Recipe> list) {
    final urls = list
        .take(20)
        .where((r) => r.cover.isNotEmpty)
        .map((r) => Api.imageUrl(r.cover));
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      AppImage.precache(context, urls);
    });
  }

  void _openAuth() {
    showAuthModal(context, onDone: _load);
  }

  Future<void> _newRecipe() async {
    if (!context.app.loggedIn) {
      _openAuth();
      return;
    }
    final saved = await showCookEditor(context, null);
    if (saved != null && mounted) {
      saved.mine = true;
      saved.owner = context.app.user?.name;
      setState(() {
        mine.removeWhere((r) => r.id == saved.id);
        mine.insert(0, saved);
      });
      _ensureSquare();
    }
  }

  // —— 食谱封面共享元素：列表卡封面 ⇄ 详情封面 ——
  // Hero 只在 PageRoute 之间飞行，列表 → 详情是本页内的状态切换，
  // 所以用同一份封面内容 + Overlay 替身飞出"从卡里来、回卡里去"的连贯感。
  final GlobalKey _detailCoverKey = GlobalKey();

  /// 每张列表卡封面上一次布局的矩形，打开/返回时当作飞行的起点或终点。
  final Map<String, Rect> _coverRects = <String, Rect>{};

  /// 同一食谱可能同时出现在"我的食谱"和"广场"，落点必须按来源分开记。
  String _coverKeyOf(String id, bool square) => '$id|${square ? 1 : 0}';

  /// 详情封面是否被替身接管：用 Notifier 而不是 setState，
  /// 正在淡出的旧详情页也能立刻隐藏封面，不留残影。
  final ValueNotifier<bool> _detailCoverHidden = ValueNotifier<bool>(false);

  /// 回程飞行期间被藏起来的列表卡封面（新列表页第一帧就生效）。
  String? _hiddenRecipeId;

  /// 飞行期间页面内容只淡入、不位移，避免"卡片在飞、页面也在滑"的双重运动。
  bool _coverFlighting = false;

  Rect? _rectOfContext(BuildContext ctx) {
    final box = ctx.findRenderObject();
    if (box is! RenderBox || !box.hasSize) return null;
    final rect = box.localToGlobal(Offset.zero) & box.size;
    return rect.isEmpty ? null : rect;
  }

  Rect? _rectOfKey(GlobalKey key) {
    final ctx = key.currentContext;
    return ctx == null ? null : _rectOfContext(ctx);
  }

  /// 卡片封面的几何：卡片内缩 8，封面宽 = 卡宽 - 16，高 = 卡宽 - 8。
  Rect? _coverRectOf(BuildContext cardCtx) {
    final card = _rectOfContext(cardCtx);
    if (card == null) return null;
    final w = card.width - 16;
    final h = card.width - 8;
    if (w <= 0 || h <= 0) return null;
    return Rect.fromLTWH(card.left + 8, card.top + 8, w, h);
  }

  void _registerCover(String id, bool square, BuildContext cardCtx) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final rect = _coverRectOf(cardCtx);
      if (rect != null) _coverRects[_coverKeyOf(id, square)] = rect;
    });
  }

  /// 列表封面、详情封面和飞行替身共用这一份画法，接缝才看不出来。
  ///
  /// 封面槽不吃底色：它要么被照片盖住，要么直接透出外层的玻璃卡片，
  /// 再叠一层实心灰只会把卡面糊住。
  Widget _coverArt(Recipe r, {double radius = 12}) {
    return Container(
      decoration: BoxDecoration(borderRadius: BorderRadius.circular(radius)),
      clipBehavior: Clip.antiAlias,
      child: Stack(
        fit: StackFit.expand,
        children: [
          if (r.cover.isEmpty)
            Center(
              child: Text(
                r.emoji.isEmpty ? '🍳' : r.emoji,
                style: const TextStyle(fontSize: 48),
              ),
            )
          else
            AppImage(
              Api.imageUrl(r.cover),
              fit: BoxFit.cover,
              cacheWidth: 720,
              errorBuilder: (_, _, _) => const SizedBox.shrink(),
            ),
        ],
      ),
    );
  }

  Future<void> _openDetail(Recipe r, String source, {Rect? from}) async {
    Recipe target = r;
    if (source == 'square' && r.mine) {
      final hit = mine.where((e) => e.id == r.id);
      if (hit.isNotEmpty) target = hit.first;
    }
    // 新开一页详情：封面必须可见，先清掉上一次飞行可能残留的隐藏状态。
    _detailCoverHidden.value = false;
    // 只有从列表卡上点进来才飞行；搜索结果、食物抽屉等入口保持原生淡入。
    final start = from;
    // 打开时这里是实测位置：列表可能刚滚过、缓存里的矩形已经过期，
    // 用它覆盖缓存，退出时的落点才是这张卡现在的位置。
    if (start != null) {
      _coverRects[_coverKeyOf(target.id, source == 'square')] = start;
    }
    if (start == null || CitroMotion.reduced(context)) {
      setState(() {
        detail = target;
        detailSource = source;
        detailLoading = false;
      });
      return;
    }
    setState(() {
      detail = target;
      detailSource = source;
      detailLoading = false;
      _coverFlighting = true;
      // 详情页第一帧就藏起封面，替身落地时再接上，中间不出现"闪现又消失"。
      _detailCoverHidden.value = true;
    });
    await WidgetsBinding.instance.endOfFrame;
    if (!mounted || detail == null) return;
    final to = _rectOfKey(_detailCoverKey);
    if (to == null) {
      setState(() {
        _detailCoverHidden.value = false;
        _coverFlighting = false;
      });
      return;
    }
    if (!context.mounted) return;
    await CitroCoverFlight.fly(
      context,
      from: start,
      to: to,
      child: _coverArt(target),
      duration: CitroMotion.cardOpen,
    );
    if (!mounted) return;
    setState(() {
      _detailCoverHidden.value = false;
      _coverFlighting = false;
      _hiddenRecipeId = null;
    });
  }

  /// 关闭详情：封面按相反方向飞回列表里那张卡。
  Future<void> _closeDetail() async {
    final d = detail;
    if (d == null) return;
    final coverKey = _coverKeyOf(d.id, detailSource == 'square');
    final to = _coverRects[coverKey];
    final raw = _rectOfKey(_detailCoverKey);
    final view = Offset.zero & MediaQuery.sizeOf(context);
    // 详情页可能已经滚走了：封面不在视口内就从最近的屏幕边缘接管，
    // 仍然沿"详情页 → 卡片"的方向飞回，而不是直接瞬切。
    Rect? from = (raw != null && raw.width >= 8) ? raw : null;
    if (from != null && !view.overlaps(from)) {
      final edge = from.center.dy < view.center.dy
          ? view.top + 2
          : view.bottom - 16;
      from = Rect.fromLTWH(from.left, edge, from.width, 14);
    }
    if (to == null || from == null || CitroMotion.reduced(context)) {
      _detailCoverHidden.value = false;
      setState(() {
        detail = null;
        _coverFlighting = false;
      });
      return;
    }
    // 先让详情页收起封面，再切页：淡出中的旧页不会留下封面残影。
    _detailCoverHidden.value = true;
    // 新列表页第一帧就把这张卡的封面藏起来，替身正好盖在原处。
    setState(() {
      detail = null;
      _hiddenRecipeId = d.id;
      _coverFlighting = true;
    });
    // 关键：不等下一帧。替身必须和列表页在同一帧就位，
    // 否则列表先画出来、封面空一格，再飞回来就会闪一下。
    if (!context.mounted) return;
    await CitroCoverFlight.fly(
      context,
      from: from,
      to: to,
      child: _coverArt(d),
      duration: CitroMotion.cardClose,
      curve: Curves.easeInOutCubic,
      // 列表页刚重建（顺序、滚动都可能变了）：起飞前用它的实时矩形定落点。
      resolveTo: () => _coverRects[coverKey],
    );
    if (!mounted) return;
    setState(() {
      _hiddenRecipeId = null;
      _detailCoverHidden.value = false;
      _coverFlighting = false;
    });
  }

  void _switchTab(String t) {
    if (t == 'food') {
      _openFoodDraw();
      return;
    }
    setState(() {
      tab = t;
      detail = null;
      cat = '';
      search = '';
      searchCtrl.clear();
      _hiddenRecipeId = null;
      _detailCoverHidden.value = false;
      _coverFlighting = false;
    });
    if (t == 'square') _ensureSquare();
  }

  Future<void> _openFoodDraw() async {
    setState(() => foodActive = true);
    try {
      final picked = await showFoodSheet(context, mine);
      if (picked != null && mounted) {
        await _openDetail(picked, 'mine');
      }
    } finally {
      if (mounted) setState(() => foodActive = false);
    }
  }

  Future<bool> _saveShopping() async {
    try {
      final list = await Api.saveShopping(shopping);
      if (mounted) setState(() => shopping = list);
      return true;
    } catch (e) {
      if (mounted) AppToast.show(context, '清单保存失败');
      return false;
    }
  }

  Future<void> _addIngredientsToShopping(Recipe r) async {
    final seen = {for (final it in shopping) it.text.trim()};
    final additions = <ShoppingItem>[];
    for (final it in r.ingredients) {
      final name = it.name.trim();
      if (name.isEmpty) continue;
      final amount = it.amount.trim();
      final text = amount.isEmpty ? name : '$name $amount';
      if (!seen.add(text)) continue;
      additions.add(ShoppingItem(text: text));
    }
    if (additions.isEmpty) {
      if (mounted) AppToast.show(context, '食材已经在购物清单里了');
      return;
    }
    // 先把新清单交给服务端，成功后再落到本地，避免保存失败时出现幻影项。
    try {
      final list = await Api.saveShopping([...shopping, ...additions]);
      if (!mounted) return;
      setState(() => shopping = list);
      AppToast.show(context, '已加入 ${additions.length} 项到购物清单');
    } catch (e) {
      if (mounted) AppToast.show(context, '清单保存失败');
    }
  }

  Future<void> _saveFridge() async {
    try {
      final list = await Api.saveFridge(fridge);
      if (mounted) setState(() => fridge = list);
    } catch (e) {
      if (mounted) AppToast.show(context, '冰箱保存失败');
    }
  }

  Future<void> _customTimer() async {
    final minutes = await showTimerMinutesSheet(context, initial: 10);
    if (minutes != null) CookTimer.instance.start('自定义计时', minutes);
  }

  // —— 轻玻璃小件 ——
  // 独立浮在页面背景上的控件走真正的玻璃（standard 档，别用 premium 的重折射）；
  // 已经嵌在玻璃卡片里的次级控件只换成半透明材质，玻璃套玻璃既不好看也贵。
  Widget _glassChip({
    required Widget child,
    double? width,
    double? height,
    EdgeInsetsGeometry? padding,
    BorderRadius? borderRadius,
    Color? tint,
  }) {
    return CitroGlassPanel(
      width: width,
      height: height,
      padding: padding,
      borderRadius:
          borderRadius ?? BorderRadius.circular(CitroColors.radii.chip),
      quality: GlassQuality.standard,
      tint: tint,
      child: child,
    );
  }

  /// 可点玻璃件：保留按压反馈与 44 逻辑像素命中区，尺寸由调用处决定。
  Widget _glassButton({
    required Widget child,
    required VoidCallback onTap,
    String? label,
    double? width,
    double? height,
    EdgeInsetsGeometry? padding,
    BorderRadius? borderRadius,
    Color? tint,
  }) {
    final br = borderRadius ?? BorderRadius.circular(CitroColors.radii.chip);
    final body = Pressable(
      onTap: onTap,
      scale: .96,
      hoverLift: 0,
      hoverShadow: false,
      borderRadius: br,
      child: _glassChip(
        width: width,
        height: height,
        padding: padding,
        borderRadius: br,
        tint: tint,
        child: child,
      ),
    );
    if (label == null) return body;
    return Semantics(button: true, label: label, child: body);
  }

  @override
  Widget build(BuildContext context) {
    final app = context.app;
    final bodyKey = '$tab-${detail?.id ?? 'list'}-$findView';
    if (bodyKey != _lastBodyKey) {
      if ((detail?.id ?? '') != (_prevDetailId ?? '')) {
        _bodyDir = _prevDetailId == null ? 1 : -1;
      } else if (tab != _prevTab) {
        final a = _cookTabOrder.indexOf(_prevTab);
        final b = _cookTabOrder.indexOf(tab);
        _bodyDir = b >= a ? 1 : -1;
      } else {
        _bodyDir = _prevFindView == 'fridge' ? 1 : -1;
      }
      _prevTab = tab;
      _prevDetailId = detail?.id;
      _prevFindView = findView;
      _lastBodyKey = bodyKey;
    }
    final media = MediaQuery.of(context);
    final duo = CitroForm.duoDevice(media.size);
    final tablet =
        media.size.width >= 900 ||
        (CitroLayoutScope.maybeOf(context)?.tabletNav ?? false);
    final main = Column(
      children: [
        _topBar(context, app),
        if (app.loggedIn &&
            detail == null &&
            (tab == 'recipes' || tab == 'square'))
          _searchAndCats(context),
        Expanded(
          child: AnimatedSwitcher(
            duration: CitroMotion.tabContent,
            switchInCurve: Curves.easeOut,
            switchOutCurve: Curves.easeIn,
            transitionBuilder: (child, anim) {
              // Android 上整页 FadeTransition 会强制 saveLayer，食谱页图片多，
              // 切 Tab / 详情时最容易掉帧；直接换页，内容自身仍有入场动效。
              if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
                return child;
              }
              // 共享元素飞行时页面只淡入，位移交给封面替身。
              if (_coverFlighting) {
                return FadeTransition(opacity: anim, child: child);
              }
              final isNew = child.key == ValueKey(bodyKey);
              final d = isNew ? _bodyDir : -_bodyDir;
              return FadeTransition(
                opacity: anim,
                child: SlideTransition(
                  position: Tween<Offset>(
                    begin: Offset(d * 0.05, 0),
                    end: Offset.zero,
                  ).animate(anim.drive(CurveTween(curve: Curves.easeOutCubic))),
                  child: child,
                ),
              );
            },
            layoutBuilder: (current, previous) => Stack(
              alignment: Alignment.center,
              children: [
                // 旧页照常淡出：封面已由替身接管，不会出现残影。
                ...previous,
                ?current,
              ],
            ),
            child: KeyedSubtree(
              key: ValueKey(bodyKey),
              child: !app.loggedIn
                  ? _loginGate(context)
                  : (!loaded && loading
                        ? LayoutBuilder(
                            builder: (context, box) {
                              final w = box.maxWidth - 20;
                              final cols = w >= 1000
                                  ? 5
                                  : w >= 760
                                  ? 4
                                  : w >= 560
                                  ? 3
                                  : 2;
                              return SingleChildScrollView(
                                physics: const NeverScrollableScrollPhysics(),
                                child: CitroSkeleton.grid(
                                  count: cols * 2,
                                  columns: cols,
                                  aspect: .82,
                                ),
                              );
                            },
                          )
                        : (error != null && mine.isEmpty)
                        ? _errorView(context)
                        : detail != null
                        ? _detailView(context)
                        : _body(context)),
            ),
          ),
        ),
      ],
    );
    if (duo) {
      final railWidth = media.padding.right > 84 ? media.padding.right : 84.0;
      final contentMedia = media.copyWith(
        padding: media.padding.copyWith(right: 0),
        viewPadding: media.viewPadding.copyWith(right: 0),
      );
      return PopScope(
        canPop: detail == null,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop && detail != null) _closeDetail();
        },
        child: Scaffold(
          body: CitroBackground(
            child: SafeArea(
              left: false,
              right: false,
              bottom: true,
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Expanded(
                    child: MediaQuery(
                      data: contentMedia,
                      child: Center(
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 900),
                          child: main,
                        ),
                      ),
                    ),
                  ),
                  SizedBox(
                    width: railWidth,
                    child: CitroDuoCookRail(
                      items: _navItems,
                      activeKey: tab,
                      foodActive: foodActive,
                      onSelect: _switchTab,
                      onBack: () {
                        if (detail != null) {
                          _closeDetail();
                        } else {
                          popOrHome(context);
                        }
                      },
                      topInset: CitroForm.duoRailTopInset(media.size),
                    ),
                  ),
                ],
              ),
            ),
          ),
          bottomNavigationBar: null,
        ),
      );
    }
    return PopScope(
      canPop: detail == null,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && detail != null) _closeDetail();
      },
      child: Scaffold(
        body: CitroBackground(
          child: SafeArea(
            bottom: tablet,
            child: Stack(
              children: [
                if (tablet)
                  Positioned.fill(
                    child: Row(
                      children: [
                        SizedBox(
                          width: kIsWeb ? 248 : 220,
                          child: _sideNav(context),
                        ),
                        Expanded(
                          child: Center(
                            child: ConstrainedBox(
                              constraints: const BoxConstraints(maxWidth: 1040),
                              child: main,
                            ),
                          ),
                        ),
                      ],
                    ),
                  )
                else
                  Positioned.fill(
                    child: Center(
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 900),
                        child: main,
                      ),
                    ),
                  ),
                // 输入法弹起时藏掉底部 tab，别让键盘把它顶起来。
                if (!tablet && MediaQuery.viewInsetsOf(context).bottom == 0)
                  _bottomNav(context),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _sideNav(BuildContext context) {
    final c = context.c;
    return CitroFloatingRailFrame(
      child: CitroGlassPanel(
        borderRadius: BorderRadius.circular(CitroColors.radii.card),
        padding: const EdgeInsets.fromLTRB(12, 24, 12, 16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(6, 0, 6, 18),
              child: Row(
                children: [
                  CitroGlassIconButton(
                    icon: AppIcon(
                      strokeSvg(AppIcons.arrowLeft, width: 2.2),
                      size: 16,
                      color: c.ink2,
                    ),
                    label: '返回',
                    onTap: () {
                      if (detail != null) {
                        _closeDetail();
                      } else {
                        popOrHome(context);
                      }
                    },
                    size: 34,
                  ),
                  const SizedBox(width: 8),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(
                      CitroColors.radii.inner,
                    ),
                    child: Image.asset(
                      'assets/images/logo.webp',
                      width: 38,
                      height: 38,
                      cacheWidth: 114,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '食谱日记',
                          style: context.heading(
                            size: CitroType.title,
                            color: c.ink,
                          ),
                        ),
                        Text(
                          'NOMBOOK',
                          style: context.body(
                            size: CitroType.micro,
                            weight: CitroType.strong,
                            color: c.inkSoft,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            CitroDivider(),
            const SizedBox(height: 12),
            for (final item in _desktopNavItems)
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: _sideTab(
                  context,
                  key: item.$1,
                  label: item.$2,
                  icon: item.$3,
                ),
              ),
            const Spacer(),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 8),
              child: Text(
                '把喜欢的味道，一页页收好。',
                style: context.body(size: CitroType.caption, color: c.inkSoft),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _sideTab(
    BuildContext context, {
    required String key,
    required String label,
    required String icon,
  }) {
    final c = context.c;
    final active = key == 'food' ? foodActive : tab == key;
    return Pressable(
      onTap: () => _switchTab(key),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 150),
        height: 48,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        decoration: BoxDecoration(
          // 侧栏本身是玻璃面板：选中态用一层 ink 薄着色，不再压一块实心黑。
          color: active ? c.ink.withValues(alpha: .12) : Colors.transparent,
          borderRadius: BorderRadius.circular(CitroColors.radii.inner),
        ),
        child: Row(
          children: [
            AppIcon(
              strokeSvg(icon, width: 2),
              size: 18,
              color: active ? c.ink : c.inkSoft,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                label,
                style: context.body(
                  size: CitroType.label,
                  weight: CitroType.strong,
                  color: active ? c.ink : c.ink2,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _topBar(BuildContext context, AppState app) {
    final c = context.c;
    final media = MediaQuery.sizeOf(context);
    final duo = CitroForm.duoDevice(media);
    final tablet = media.width >= 900;
    final isDetail = detail != null;
    final logged = app.loggedIn;
    final title = isDetail
        ? detail!.name
        : (!logged
              ? '食谱日记'
              : switch (tab) {
                  'square' => '食谱广场',
                  'find' => '找菜',
                  'shopping' => '购物清单',
                  _ => '食谱库',
                });
    final sub = isDetail
        ? (detailSource == 'square' ? '来自食谱广场' : 'NOMBOOK · RECIPE DIARY')
        : !logged
        ? '登录后开始'
        : switch (tab) {
            'square' => '大家公开的拿手菜',
            'find' => '看看冰箱里能做什么',
            'shopping' => '顺手记下要买的',
            _ => 'NOMBOOK · RECIPE DIARY',
          };
    return Padding(
      padding: EdgeInsets.fromLTRB(
        10,
        AppSpacing.pageTop(media.width),
        12 + CitroDesktopShell.windowControlsInset,
        2,
      ),
      child: Row(
        children: [
          if (!duo && !tablet) ...[
            CitroGlassIconButton(
              icon: AppIcon(
                strokeSvg(AppIcons.arrowLeft, width: 2.2),
                size: 16,
                color: c.ink2,
              ),
              label: '返回',
              onTap: () {
                if (isDetail) {
                  _closeDetail();
                } else {
                  popOrHome(context);
                }
              },
              size: 36,
            ),
            const SizedBox(width: 10),
          ],
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: context.heading(size: CitroType.titleLg, color: c.ink),
                ),
                Text(
                  sub,
                  style: context.body(
                    size: CitroType.micro,
                    color: c.accentInk,
                  ),
                ),
              ],
            ),
          ),
          if (logged && !isDetail && (tab == 'recipes' || tab == 'square'))
            _glassButton(
              onTap: _newRecipe,
              height: 38,
              padding: const EdgeInsets.symmetric(horizontal: 16),
              tint: c.ink.withValues(alpha: .18),
              child: Center(
                child: Text(
                  '＋ 新食谱',
                  style: context.body(
                    size: CitroType.caption,
                    weight: CitroType.strong,
                    color: c.ink,
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _searchAndCats(BuildContext context) {
    final c = context.c;
    final src = tab == 'square' ? square : mine;
    final catMap = <String, int>{};
    for (final r in src) {
      for (final t in r.tags) {
        catMap[t] = (catMap[t] ?? 0) + 1;
      }
    }
    final cats = catMap.entries.toList()
      ..sort((a, b) => b.value.compareTo(a.value));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (tab == 'recipes' || tab == 'square')
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
            child: CitroGlassPanel(
              height: 44,
              padding: const EdgeInsets.symmetric(horizontal: 12),
              borderRadius: BorderRadius.circular(CitroColors.radii.chip),
              child: Row(
                children: [
                  AppIcon(
                    strokeSvg(AppIcons.search, width: 2),
                    size: 16,
                    color: c.inkSoft,
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: TextField(
                      controller: searchCtrl,
                      onChanged: (v) => setState(() => search = v),
                      style: context.body(size: CitroType.meta),
                      decoration: InputDecoration(
                        border: InputBorder.none,
                        isDense: true,
                        hintText: '搜食谱 / 标签 / 食材',
                        hintStyle: context.body(
                          size: CitroType.caption,
                          color: c.inkSoft,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        if (cats.isNotEmpty)
          SizedBox(
            height: 48,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
              children: [
                _catChip(context, '', '全部', src.length),
                for (final e in cats.take(10))
                  _catChip(context, e.key, e.key, e.value),
              ],
            ),
          ),
      ],
    );
  }

  Widget _catChip(BuildContext context, String value, String label, int count) {
    final c = context.c;
    final on = cat == value;
    return Padding(
      padding: const EdgeInsets.only(right: 6),
      child: _glassButton(
        onTap: () => setState(() => cat = value),
        padding: const EdgeInsets.symmetric(horizontal: 12),
        tint: on ? c.ink.withValues(alpha: .16) : null,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              label,
              style: context.body(
                size: CitroType.small,
                weight: CitroType.strong,
                color: on ? c.ink : c.inkSoft,
              ),
            ),
            const SizedBox(width: 4),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 4),
              decoration: BoxDecoration(
                color: on
                    ? c.ink.withValues(alpha: .10)
                    : c.ink.withValues(alpha: .05),
                borderRadius: BorderRadius.circular(CitroColors.radii.chip),
              ),
              child: Text(
                '$count',
                style: context.body(
                  size: CitroType.micro,
                  color: on ? c.ink : c.inkSoft,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _loginGate(BuildContext context) {
    final c = context.c;
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(20, 50, 20, 20),
      child: Column(
        children: [
          _glassChip(
            width: 96,
            height: 96,
            padding: const EdgeInsets.all(12),
            borderRadius: BorderRadius.circular(CitroColors.radii.inner),
            // logo 是深色图形：玻璃底按 App 图标那样染成近白，两个主题都能看清。
            tint: Colors.white.withValues(alpha: c.dark ? .90 : .86),
            child: Image.asset('assets/images/logo.webp', cacheWidth: 240),
          ),
          const SizedBox(height: 18),
          Text(
            '登录后开始收藏菜谱、记录下厨',
            textAlign: TextAlign.center,
            style: context.body(
              size: CitroType.bodyLg,
              color: c.ink,
              height: 1.6,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            '收藏菜谱、记每次下厨的心得，购物清单随账号同步，换设备也不丢。',
            textAlign: TextAlign.center,
            style: context.body(
              size: CitroType.caption,
              color: c.inkSoft,
              height: 1.7,
            ),
          ),
          const SizedBox(height: 22),
          ConstrainedBox(
            constraints: BoxConstraints(
              maxWidth: MediaQuery.sizeOf(context).width >= 900
                  ? 300
                  : double.infinity,
            ),
            child: CitroButton(
              label: '登录 / 注册',
              style: CitroButtonStyle.primary,
              expanded: true,
              onPressed: _openAuth,
            ),
          ),
        ],
      ),
    );
  }

  Widget _errorView(BuildContext context) {
    final c = context.c;
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          _glassChip(
            width: 64,
            height: 64,
            borderRadius: BorderRadius.circular(CitroColors.radii.avatar),
            tint: c.danger.withValues(alpha: .16),
            child: Center(
              child: AppIcon(
                strokeSvg(AppIcons.info, width: 1.8),
                size: 28,
                color: c.danger,
              ),
            ),
          ),
          const SizedBox(height: 14),
          Text(
            error ?? '加载失败',
            textAlign: TextAlign.center,
            style: context.body(size: CitroType.caption, color: c.inkSoft),
          ),
          const SizedBox(height: 16),
          AccentButton(text: '重试', width: 130, height: 42, onTap: _load),
        ],
      ),
    );
  }

  Widget _body(BuildContext context) {
    if (tab == 'find') return _findView(context);
    if (tab == 'shopping') return _shoppingView(context);
    final src = tab == 'square' ? square : mine;
    final q = search.trim().toLowerCase();
    var list = src.where((r) {
      if (cat.isNotEmpty && !r.tags.contains(cat)) return false;
      if (q.isEmpty) return true;
      return r.name.toLowerCase().contains(q) ||
          '${r.cuisine} ${r.dishType}'.toLowerCase().contains(q) ||
          r.tags.join(' ').toLowerCase().contains(q) ||
          r.ingredients.map((e) => e.name.toLowerCase()).join(' ').contains(q);
    }).toList();
    if (tab == 'recipes') {
      list = _sortWithPins(list);
    }
    return RefreshIndicator(
      color: context.c.accent,
      onRefresh: tab == 'square' ? _ensureSquare : _load,
      child: list.isEmpty
          ? ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.only(bottom: 96),
              children: [
                const SizedBox(height: AppSpacing.x4),
                CitroEmptyState(
                  icon: AppIcon(
                    strokeSvg(AppIcons.fork, width: 1.8),
                    size: 26,
                    color: context.c.accentInk,
                  ),
                  title: tab == 'square'
                      ? '广场上还没有公开食谱'
                      : (mine.isEmpty ? '还没有食谱' : '没有匹配的食谱'),
                  hint: tab == 'recipes' && mine.isEmpty
                      ? '从第一道拿手菜开始记吧'
                      : (tab == 'recipes' ? '换个关键词或筛选试试' : null),
                  action: tab == 'recipes' && mine.isEmpty ? '＋ 新建第一个食谱' : null,
                  onAction: tab == 'recipes' && mine.isEmpty
                      ? _newRecipe
                      : null,
                ),
              ],
            )
          : LayoutBuilder(
              builder: (context, constraints) {
                final usable = math.max(0.0, constraints.maxWidth - 20);
                final columns = usable >= 1000
                    ? 5
                    : usable >= 760
                    ? 4
                    : usable >= 560
                    ? 3
                    : 2;
                final cardWidth = (usable - (columns - 1) * 10) / columns;
                return GridView.builder(
                  physics: const AlwaysScrollableScrollPhysics(),
                  padding: const EdgeInsets.fromLTRB(10, 8, 10, 96),
                  gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: columns,
                    crossAxisSpacing: 10,
                    mainAxisSpacing: 10,
                    // 卡片封面是正方（AspectRatio 1，高度=cardWidth），下方文字区
                    // 需要容纳 标题(20)+间距(3)+菜系·类型(≈15)+热量(≈15)+上下内边距(18)
                    // ≈71px。原来只留 70px，恰好差 1px，导致 RenderFlex 底部溢出
                    // （debug 下可见黄色斜纹）。多留 6px 余量避免各机型字体舍入。
                    mainAxisExtent: cardWidth + 76,
                  ),
                  itemCount: list.length,
                  itemBuilder: (_, i) => _recipeCard(
                    context,
                    list[i],
                    tab == 'square',
                    cardWidth: cardWidth,
                  ),
                );
              },
            ),
    );
  }

  List<Recipe> _sortWithPins(List<Recipe> list) {
    final pinned = _pinned();
    return [...list]..sort((a, b) {
      final pa = pinned.contains(a.id) ? 0 : 1;
      final pb = pinned.contains(b.id) ? 0 : 1;
      if (pa != pb) return pa - pb;
      final byTime = b.updatedAt.compareTo(a.updatedAt);
      if (byTime != 0) return byTime;
      // updatedAt 可能缺失/相等，用 id 做稳定次键，避免两次加载顺序抖动。
      return a.id.compareTo(b.id);
    });
  }

  List<String> _pinned() => PrefsCook.pinned;

  Widget _recipeCard(
    BuildContext context,
    Recipe r,
    bool square, {
    double cardWidth = 0,
  }) {
    final c = context.c;
    final pinned = _pinned().contains(r.id);
    final authorMaxWidth = cardWidth > 0
        ? math.max(56.0, math.min(96.0, cardWidth - 70))
        : 96.0;
    return Builder(
      builder: (cardCtx) {
        _registerCover(r.id, square, cardCtx);
        return Pressable(
          onTap: () => _openDetail(
            r,
            square ? 'square' : 'mine',
            from: _coverRectOf(cardCtx),
          ),
          onLongPress: !square && r.mine
              ? () {
                  HapticFeedback.mediumImpact();
                  _deleteRecipe(r);
                }
              : null,
          child: CitroCard(
            padding: EdgeInsets.zero,
            clip: Clip.antiAlias,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Opacity(
                  // 回程时替身独占画面，卡片封面落地后再显形。
                  opacity: _hiddenRecipeId == r.id ? 0 : 1,
                  child: AspectRatio(
                    aspectRatio: 1,
                    child: Container(
                      margin: const EdgeInsets.fromLTRB(8, 8, 8, 0),
                      clipBehavior: Clip.antiAlias,
                      decoration: BoxDecoration(
                        // 封面槽透明：照片铺满，无图时 emoji 直接坐在卡片玻璃上。
                        borderRadius: BorderRadius.circular(
                          CitroColors.radii.small,
                        ),
                      ),
                      child: Stack(
                        children: [
                          if (r.cover.isEmpty)
                            Center(
                              child: Text(
                                r.emoji.isEmpty ? '🍳' : r.emoji,
                                style: const TextStyle(fontSize: 48),
                              ),
                            ),
                          if (r.cover.isNotEmpty)
                            Positioned.fill(
                              child: AppImage(
                                Api.imageUrl(r.cover),
                                fit: BoxFit.cover,
                                cacheWidth: 540,
                                errorBuilder: (_, _, _) =>
                                    const SizedBox.shrink(),
                              ),
                            ),
                          if (!square && r.fromOwner.isNotEmpty)
                            Positioned(
                              left: 6,
                              top: 6,
                              child: _ownerPill(
                                context,
                                r,
                                maxWidth: authorMaxWidth,
                              ),
                            ),
                          Positioned(
                            right: 6,
                            top: 6,
                            child: square
                                ? _ownerPill(context, r)
                                : _glassChip(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 8,
                                      vertical: 3,
                                    ),
                                    tint: r.visibility == 'public'
                                        ? c.accent.withValues(alpha: .22)
                                        : null,
                                    child: Text(
                                      r.visibility == 'public' ? '公开' : '私密',
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: context.body(
                                        size: CitroType.micro,
                                        color: r.visibility == 'public'
                                            ? c.accentInk
                                            : c.inkSoft,
                                      ),
                                    ),
                                  ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(10, 8, 10, 10),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${pinned ? '置顶 · ' : ''}${r.name}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: context.heading(
                          size: CitroType.bodyLg,
                          color: c.ink,
                        ),
                      ),
                      const SizedBox(height: 3),
                      if (r.cuisine.isNotEmpty || r.dishType.isNotEmpty)
                        Text(
                          [
                            r.cuisine,
                            r.dishType,
                          ].where((e) => e.isNotEmpty).join(' · '),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: context.body(
                            size: CitroType.micro,
                            color: c.inkSoft,
                          ),
                        ),
                      if (r.calories > 0)
                        Text(
                          '${r.calories} 千卡/100g',
                          style: context.body(
                            size: CitroType.micro,
                            weight: CitroType.strong,
                            color: c.accentInk,
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _ownerPill(BuildContext context, Recipe r, {double maxWidth = 126}) {
    final c = context.c;
    final name = (r.owner != null && r.owner!.trim().isNotEmpty)
        ? r.owner!.trim()
        : (_app?.user?.name ?? '匿名');
    final av = r.ownerAv ?? '';
    Widget fallback() => Container(
      // 头像缺图时留透明，字母坐在玻璃胶囊上，不再垫一块灰。
      alignment: Alignment.center,
      child: Text(
        name.isEmpty ? '?' : name.characters.first,
        style: context.body(
          size: CitroType.micro,
          weight: CitroType.strong,
          color: c.ink2,
        ),
      ),
    );
    return ConstrainedBox(
      constraints: BoxConstraints(maxWidth: maxWidth),
      child: CitroGlassPanel(
        padding: const EdgeInsets.fromLTRB(3, 2, 8, 2),
        borderRadius: BorderRadius.circular(CitroColors.radii.chip),
        quality: GlassQuality.standard,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            ClipOval(
              child: SizedBox(
                width: 17,
                height: 17,
                child: av.isNotEmpty
                    ? AppImage(
                        Api.imageUrl(av),
                        fit: BoxFit.cover,
                        cacheWidth: 54,
                        errorBuilder: (_, _, _) => fallback(),
                      )
                    : fallback(),
              ),
            ),
            const SizedBox(width: 4),
            Flexible(
              child: Text(
                name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: context.body(size: CitroType.micro, color: c.ink2),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _deleteRecipe(Recipe r) async {
    final ok = await showCitroDialog<bool>(
      context,
      builder: (ctx) => PaperDialog(
        showClose: false,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text('删除《${r.name}》？', style: context.heading(size: 20)),
            const SizedBox(height: 6),
            Text(
              '删除后无法恢复',
              style: context.body(size: 12, color: ctx.c.inkSoft),
            ),
            const SizedBox(height: 16),
            Row(
              children: [
                Expanded(
                  child: AccentButton(
                    text: '取消',
                    outlined: true,
                    onTap: () => Navigator.pop(ctx, false),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: AccentButton(
                    text: '删除',
                    danger: true,
                    onTap: () => Navigator.pop(ctx, true),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
    if (ok != true) return;
    try {
      await Api.deleteRecipe(r.id);
      PrefsCook.forget(r.id);
      if (mounted) {
        setState(() {
          mine.removeWhere((e) => e.id == r.id);
          square.removeWhere((e) => e.id == r.id);
          if (detail?.id == r.id) detail = null;
        });
      }
    } catch (e) {
      if (mounted) AppToast.show(context, e.toString());
    }
  }

  Widget _detailView(BuildContext context) {
    final r = detail!;
    final c = context.c;
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 90),
      child: CitroCard(
        padding: const EdgeInsets.fromLTRB(18, 16, 18, 18),
        child: LayoutBuilder(
          builder: (context, constraints) {
            // 横屏/宽屏：封面在左、内容在右并排，避免窄栏里一长条。
            final wide = constraints.maxWidth >= 620;
            final cover = Align(
              alignment: Alignment.centerLeft,
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 200),
                child: ValueListenableBuilder<bool>(
                  valueListenable: _detailCoverHidden,
                  builder: (_, hidden, _) => Opacity(
                    opacity: hidden ? 0 : 1,
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(
                        CitroColors.radii.small,
                      ),
                      child: AspectRatio(
                        // 共享元素的落点：列表卡封面从那张卡的位置长到这里。
                        key: _detailCoverKey,
                        aspectRatio: 1,
                        child: _coverArt(r, radius: 16),
                      ),
                    ),
                  ),
                ),
              ),
            );
            final header = <Widget>[
              Text(
                r.name,
                style: context.heading(size: CitroType.titleLg, color: c.ink),
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  if (r.cuisine.isNotEmpty) _pill(context, r.cuisine),
                  if (r.dishType.isNotEmpty) _pill(context, r.dishType),
                  if (r.calories > 0)
                    _pill(
                      context,
                      '${r.calories} 千卡/100g',
                      color: c.tintYellow,
                    ),
                  if (r.prepMin + r.cookMin > 0)
                    _pill(
                      context,
                      '⏱ ${r.prepMin + r.cookMin} 分钟',
                      color: c.tintYellow,
                    ),
                  if (r.servings > 0) _pill(context, '份量 ${r.servings} 人'),
                  for (final t in r.tags)
                    if (t != r.cuisine && t != r.dishType) _pill(context, t),
                  _pill(context, '做过 ${r.diary.length} 次'),
                ],
              ),
              if (r.source.isNotEmpty) ...[
                const SizedBox(height: 6),
                Text(
                  '来源：${r.source}',
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: context.body(
                    size: CitroType.micro,
                    color: c.accentInk,
                  ),
                ),
              ],
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'by ${r.owner ?? _app?.user?.name ?? ''}',
                          style: context.body(
                            size: CitroType.small,
                            color: c.accentInk,
                          ),
                        ),
                        Text(
                          _date(r.updatedAt),
                          style: context.body(
                            size: CitroType.micro,
                            color: c.inkSoft,
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (r.mine) ...[
                    _detailAction(
                      context,
                      '编辑',
                      onTap: () async {
                        final saved = await showCookEditor(context, r);
                        if (saved != null && mounted) {
                          saved.mine = true;
                          saved.owner = r.owner;
                          saved.fromOwner = r.fromOwner;
                          setState(() {
                            mine.removeWhere((e) => e.id == saved.id);
                            mine.insert(0, saved);
                            detail = saved;
                          });
                        }
                      },
                    ),
                    const SizedBox(width: 6),
                    _detailAction(
                      context,
                      '删除',
                      danger: true,
                      onTap: () => _deleteRecipe(r),
                    ),
                  ],
                ],
              ),
            ];
            // 以下（食材、步骤、小记、日记、底部按钮）保持纵向原样。
            final body = <Widget>[
              const SizedBox(height: 16),
              CitroDivider(),
              const SizedBox(height: 12),
              Row(
                children: [
                  _sectionTitle(context, '食材'),
                  const Spacer(),
                  _glassButton(
                    onTap: () => _addIngredientsToShopping(r),
                    height: 32,
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    tint: c.ink.withValues(alpha: .18),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        AppIcon(
                          strokeSvg(AppIcons.cart, width: 2),
                          size: 13,
                          color: c.ink,
                        ),
                        const SizedBox(width: 4),
                        Text(
                          '加入购物清单',
                          style: context.body(
                            size: CitroType.small,
                            weight: CitroType.strong,
                            color: c.ink,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              _ingredients(context, r),
              const SizedBox(height: 14),
              Row(
                children: [
                  _sectionTitle(context, '步骤'),
                  const Spacer(),
                  GestureDetector(
                    onTap: _customTimer,
                    child: CitroGlassPanel(
                      height: 32,
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                      borderRadius: BorderRadius.circular(
                        CitroColors.radii.chip,
                      ),
                      quality: GlassQuality.standard,
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          AppIcon(
                            strokeSvg(
                              '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
                              width: 2,
                            ),
                            size: 13,
                            color: c.ink2,
                          ),
                          const SizedBox(width: 4),
                          Text(
                            '自定义计时',
                            style: context.body(
                              size: CitroType.small,
                              weight: CitroType.strong,
                              color: c.ink2,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              if (r.steps.isEmpty)
                Text(
                  '还没有写步骤',
                  style: context.body(
                    size: CitroType.caption,
                    color: c.inkSoft,
                  ),
                )
              else
                for (var i = 0; i < r.steps.length; i++) _step(context, r, i),
              if (r.note.isNotEmpty) ...[
                const SizedBox(height: 14),
                _sectionTitle(context, '小记'),
                const SizedBox(height: 5),
                Text(
                  r.note,
                  style: context.body(
                    size: CitroType.body,
                    color: c.ink2,
                    height: 1.75,
                  ),
                ),
              ],
              const SizedBox(height: 14),
              Row(
                children: [
                  _sectionTitle(context, '下厨日记'),
                  const SizedBox(width: 6),
                  Text(
                    '${r.diary.length} 次',
                    style: context.body(
                      size: CitroType.micro,
                      color: c.inkSoft,
                    ),
                  ),
                  const Spacer(),
                  if (r.mine)
                    _glassButton(
                      onTap: () async {
                        final updated = await showDiaryDialog(context, r);
                        if (updated != null && mounted) {
                          updated.mine = true;
                          updated.owner = r.owner;
                          updated.fromOwner = r.fromOwner;
                          setState(() {
                            final idx = mine.indexWhere(
                              (e) => e.id == updated.id,
                            );
                            if (idx >= 0) mine[idx] = updated;
                            detail = updated;
                          });
                        }
                      },
                      height: 32,
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                      tint: c.ink.withValues(alpha: .18),
                      child: Center(
                        child: Text(
                          '＋ 记一笔',
                          style: context.body(
                            size: CitroType.caption,
                            weight: CitroType.strong,
                            color: c.ink,
                          ),
                        ),
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 6),
              if (r.diary.isEmpty)
                Text(
                  '还没有下厨记录，做一次就记一笔吧',
                  style: context.body(
                    size: CitroType.caption,
                    color: c.inkSoft,
                  ),
                )
              else
                for (final d in r.diary.reversed.take(5))
                  _diaryTile(context, d),
              const SizedBox(height: 14),
              if (detailSource == 'square' && !r.mine)
                Row(
                  children: [
                    Expanded(
                      child: AccentButton(
                        text: '＋ 收藏到我的食谱库',
                        height: 42,
                        onTap: () => _collect(r),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: AccentButton(
                        text: '复制文本',
                        height: 42,
                        outlined: true,
                        onTap: () => _copyRecipe(r),
                      ),
                    ),
                  ],
                )
              else if (r.mine)
                Row(
                  children: [
                    Expanded(
                      child: AccentButton(
                        text: '复制文本',
                        height: 42,
                        outlined: true,
                        onTap: () => _copyRecipe(r),
                      ),
                    ),
                  ],
                ),
            ];
            final info = Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: header,
            );
            if (wide) {
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      cover,
                      const SizedBox(width: 20),
                      Expanded(child: info),
                    ],
                  ),
                  ...body,
                ],
              );
            }
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [cover, const SizedBox(height: 12), info, ...body],
            );
          },
        ),
      ),
    );
  }

  Widget _detailAction(
    BuildContext context,
    String label, {
    required VoidCallback onTap,
    bool danger = false,
  }) {
    final c = context.c;
    // 详情页操作：删除给一层 danger 着色，编辑保持无色玻璃。
    return _glassButton(
      onTap: onTap,
      height: 36,
      padding: const EdgeInsets.symmetric(horizontal: 14),
      tint: danger ? c.danger.withValues(alpha: .16) : null,
      child: Center(
        child: Text(
          label,
          style: context.body(
            size: CitroType.caption,
            weight: CitroType.strong,
            color: danger ? c.danger : c.ink2,
          ),
        ),
      ),
    );
  }

  Future<void> _collect(Recipe r) async {
    final fromOwner = (r.owner ?? '').trim();
    final me = context.app.user?.name;
    final copy = Recipe(
      name: r.name,
      emoji: r.emoji,
      tags: List<String>.from(r.tags),
      cuisine: r.cuisine,
      dishType: r.dishType,
      cover: r.cover,
      prepMin: r.prepMin,
      cookMin: r.cookMin,
      calories: r.calories,
      source: r.source,
      servings: r.servings,
      ingredients: r.ingredients
          .map(
            (e) =>
                CookIngredient(name: e.name, amount: e.amount, group: e.group),
          )
          .toList(),
      steps: r.steps
          .map((e) => CookStep(text: e.text, img: e.img, timer: e.timer))
          .toList(),
      note: r.note,
      fromOwner: fromOwner,
      visibility: 'private',
    );
    try {
      final saved = await Api.saveRecipe(copy);
      saved.mine = true;
      if (saved.fromOwner.isEmpty) saved.fromOwner = fromOwner;
      if ((saved.owner ?? '').trim().isEmpty) {
        saved.owner = saved.fromOwner.isNotEmpty ? saved.fromOwner : me;
      }
      if (!mounted) return;
      setState(() {
        mine.insert(0, saved);
        detail = saved;
        detailSource = 'mine';
      });
      AppToast.show(context, '已收藏《${r.name}》到你的食谱库');
    } catch (e) {
      if (mounted) AppToast.show(context, '$e');
    }
  }

  void _copyRecipe(Recipe r) {
    final b = StringBuffer();
    b.writeln('${r.emoji} ${r.name}');
    final meta = <String>[
      if (r.cuisine.isNotEmpty) '菜系：${r.cuisine}',
      if (r.dishType.isNotEmpty) '类型：${r.dishType}',
      if (r.servings > 0) '分量：${r.servings} 人份',
      if (r.prepMin + r.cookMin > 0) '用时：${r.prepMin + r.cookMin} 分钟',
      if (r.calories > 0) '热量：${r.calories} 千卡/100g',
    ];
    if (meta.isNotEmpty) b.writeln(meta.join(' ｜ '));
    if (r.tags.isNotEmpty) b.writeln('标签：${r.tags.join('、')}');
    if (r.ingredients.isNotEmpty) {
      b.writeln();
      b.writeln('【食材】');
      for (final it in r.ingredients) {
        b.writeln('· ${it.name}${it.amount.isEmpty ? '' : ' ${it.amount}'}');
      }
    }
    if (r.steps.isNotEmpty) {
      b.writeln();
      b.writeln('【步骤】');
      for (var i = 0; i < r.steps.length; i++) {
        final t = r.steps[i].text.split(String.fromCharCode(10)).join(' ');
        b.writeln(
          '${i + 1}. $t${r.steps[i].timer > 0 ? '（约 ${r.steps[i].timer} 分钟）' : ''}',
        );
      }
    }
    if (r.note.isNotEmpty) {
      b.writeln();
      b.writeln('【私房笔记】${r.note}');
    }
    if (r.source.isNotEmpty) {
      b.writeln();
      b.writeln('来源：${r.source}');
    }
    copyText(b.toString(), context: context, tip: '食谱已复制，去分享吧');
  }

  Widget _sectionTitle(BuildContext context, String text) {
    final c = context.c;
    return Row(
      children: [
        Container(
          width: 4,
          height: 14,
          decoration: BoxDecoration(
            color: c.accent,
            borderRadius: BorderRadius.circular(2),
          ),
        ),
        const SizedBox(width: 8),
        Text(
          text,
          style: context.heading(size: CitroType.bodyLg, color: c.ink),
        ),
      ],
    );
  }

  Widget _pill(BuildContext context, String text, {Color? color}) {
    final c = context.c;
    // 卡内信息小标签：无底色，只靠细边勾轮廓；带语义色的保持原色薄着色。
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(CitroColors.radii.chip),
        border: Border.all(color: color == null ? c.line2 : c.line),
      ),
      child: Text(
        text,
        style: context.body(size: CitroType.small, color: c.ink2),
      ),
    );
  }

  Widget _ingredients(BuildContext context, Recipe r) {
    final c = context.c;
    if (r.ingredients.isEmpty) {
      return Text(
        '还没有食材',
        style: context.body(size: CitroType.caption, color: c.inkSoft),
      );
    }
    final groups = <String, List<CookIngredient>>{};
    for (final it in r.ingredients) {
      final group = it.group == 'season' ? 'season' : 'main';
      groups.putIfAbsent(group, () => []).add(it);
    }
    const names = {'main': '食材', 'season': '调料'};
    return Container(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(CitroColors.radii.inner),
        border: Border.all(color: c.line),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        children: [
          for (final e in groups.entries) ...[
            CitroGlassPanel(
              width: double.infinity,
              padding: const EdgeInsets.fromLTRB(12, 6, 12, 6),
              borderRadius: BorderRadius.circular(CitroColors.radii.small),
              quality: GlassQuality.standard,
              child: Text(
                names[e.key] ?? '主料',
                style: context.body(
                  size: CitroType.micro,
                  weight: CitroType.strong,
                  color: c.ink2,
                ),
              ),
            ),
            for (final it in e.value)
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 8,
                ),
                decoration: BoxDecoration(
                  border: Border(top: BorderSide(color: c.line)),
                ),
                child: Row(
                  children: [
                    _IngredientCheck(name: it.name),
                    const Spacer(),
                    Text(
                      it.amount,
                      style: context.hand(
                        size: CitroType.small,
                        color: c.inkSoft,
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ],
      ),
    );
  }

  Widget _step(BuildContext context, Recipe r, int i) {
    final c = context.c;
    final step = r.steps[i];
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 24,
            height: 24,
            decoration: BoxDecoration(
              // 序号圆：卡内小件，用 ink 薄着色代替实心黑点。
              color: c.ink.withValues(alpha: .12),
              shape: BoxShape.circle,
            ),
            child: Center(
              child: Text(
                '${i + 1}',
                style: context.body(
                  size: CitroType.micro,
                  weight: CitroType.strong,
                  color: c.ink,
                ),
              ),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (step.text.isNotEmpty)
                  Text(
                    step.text,
                    style: context.body(
                      size: CitroType.body,
                      color: c.ink2,
                      height: 1.75,
                    ),
                  ),
                if (step.img.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: GestureDetector(
                      onTap: () =>
                          Navigator.of(context, rootNavigator: true).push<void>(
                            PageRouteBuilder<void>(
                              opaque: false,
                              barrierColor: c.scrim,
                              barrierDismissible: true,
                              transitionDuration: CitroMotion.modal,
                              reverseTransitionDuration:
                                  CitroMotion.modalReverse,
                              pageBuilder: (ctx, animation, secondary) =>
                                  CitroImageViewer(
                                    urls: [Api.imageUrl(step.img)],
                                    initialIndex: 0,
                                    tagOf: (_) => 'cook-step-${r.id}-$i',
                                    cacheWidth: 720,
                                  ),
                              transitionsBuilder:
                                  (ctx, animation, secondary, child) {
                                    final curved = animation.drive(
                                      CurveTween(curve: CitroMotion.easeOut),
                                    );
                                    return FadeTransition(
                                      opacity: curved,
                                      child: child,
                                    );
                                  },
                            ),
                          ),
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(
                          CitroColors.radii.small,
                        ),
                        child: SizedBox(
                          width: 96,
                          height: 96,
                          child: AppImage(
                            Api.imageUrl(step.img),
                            fit: BoxFit.cover,
                            cacheWidth: 280,
                            errorBuilder: (_, _, _) => Center(
                              child: AppIcon(
                                strokeSvg(AppIcons.image, width: 1.8),
                                size: 22,
                                color: c.inkSoft,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
                if (step.timer > 0) ...[
                  const SizedBox(height: 6),
                  GestureDetector(
                    onTap: () => CookTimer.instance.start(
                      '${r.name} · 第 ${i + 1} 步',
                      step.timer,
                    ),
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 5,
                      ),
                      decoration: BoxDecoration(
                        color: c.tintYellow,
                        borderRadius: BorderRadius.circular(
                          CitroColors.radii.chip,
                        ),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          AppIcon(
                            strokeSvg(
                              '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
                              width: 2,
                            ),
                            size: 11,
                            color: c.ink2,
                          ),
                          const SizedBox(width: 3),
                          Text(
                            '计时 ${step.timer} 分钟',
                            style: context.body(
                              size: CitroType.micro,
                              color: c.ink2,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _diaryTile(BuildContext context, CookDiary d) {
    final c = context.c;
    final rating = d.rating.clamp(0, 5);
    return CitroCard(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Text(
                d.date,
                style: context.hand(size: CitroType.caption, color: c.ink2),
              ),
              const SizedBox(width: 8),
              Text(
                '${'★' * rating}${'☆' * (5 - rating)}',
                style: context.body(size: CitroType.small, color: c.accentInk),
              ),
            ],
          ),
          if (d.tweaks.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: Text(
                '改动：${d.tweaks}',
                style: context.body(size: CitroType.small, color: c.inkSoft),
              ),
            ),
          if (d.result.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: Text(
                d.result,
                style: context.body(
                  size: CitroType.body,
                  color: c.ink2,
                  height: 1.6,
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _findView(BuildContext context) {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
          child: CitroGlassPanel(
            padding: const EdgeInsets.all(3),
            borderRadius: BorderRadius.circular(CitroColors.radii.chip),
            quality: GlassQuality.standard,
            child: Row(
              children: [
                _seg(context, '我的冰箱 ${fridge.length}', 'fridge'),
                _seg(
                  context,
                  '做什么菜${dishSel.isNotEmpty ? ' ${dishSel.length}' : ''}',
                  'dish',
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 8),
        Expanded(
          child: findView == 'fridge'
              ? _fridgeView(context)
              : _dishView(context),
        ),
      ],
    );
  }

  Widget _seg(BuildContext context, String label, String value) {
    final c = context.c;
    final on = findView == value;
    return Expanded(
      child: GestureDetector(
        onTap: () => setState(() => findView = value),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 160),
          height: 36,
          decoration: BoxDecoration(
            // 分段控件坐在玻璃胶囊里：选中态用 ink 薄着色，不压实心块。
            color: on ? c.ink.withValues(alpha: .14) : Colors.transparent,
            borderRadius: BorderRadius.circular(CitroColors.radii.chip),
          ),
          child: Center(
            child: Text(
              label,
              style: context.body(
                size: CitroType.caption,
                weight: CitroType.strong,
                color: on ? c.ink : c.inkSoft,
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _dishView(BuildContext context) {
    final c = context.c;
    final matches = _matchDishRecipes();
    return ListView(
      padding: const EdgeInsets.fromLTRB(12, 0, 12, 90),
      children: [
        Text(
          '告诉我手头有什么，我来找能做的菜。冰箱里有的可以直接点选。',
          style: context.body(
            size: CitroType.caption,
            color: c.inkSoft,
            height: 1.6,
          ),
        ),
        const SizedBox(height: 10),
        Row(
          children: [
            _sectionTitle(context, '已选食材'),
            const SizedBox(width: 6),
            Text(
              '${dishSel.length}',
              style: context.body(size: CitroType.micro, color: c.inkSoft),
            ),
            const Spacer(),
            if (dishSel.isNotEmpty)
              GestureDetector(
                onTap: () => setState(dishSel.clear),
                child: Text(
                  '清空',
                  style: context.body(size: CitroType.small, color: c.inkSoft),
                ),
              ),
          ],
        ),
        const SizedBox(height: 6),
        if (dishSel.isEmpty)
          CitroGlassPanel(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
            borderRadius: BorderRadius.circular(CitroColors.radii.inner),
            quality: GlassQuality.standard,
            child: Text(
              '还没选食材 —— 从冰箱挑，或在下面直接手打',
              style: context.body(size: CitroType.small, color: c.inkSoft),
            ),
          )
        else
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final name in dishSel)
                _glassChip(
                  padding: const EdgeInsets.fromLTRB(10, 5, 5, 5),
                  tint: c.ink.withValues(alpha: .16),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        name,
                        style: context.body(
                          size: CitroType.small,
                          color: c.ink,
                        ),
                      ),
                      const SizedBox(width: 3),
                      GestureDetector(
                        onTap: () => setState(() => dishSel.remove(name)),
                        child: Padding(
                          padding: const EdgeInsets.all(2),
                          child: AppIcon(
                            strokeSvg(AppIcons.close, width: 2.2),
                            size: 11,
                            color: c.ink,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),
        const SizedBox(height: 12),
        Row(
          children: [
            GestureDetector(
              onTap: _pickDishFromLibrary,
              child: CitroGlassPanel(
                height: 38,
                padding: const EdgeInsets.symmetric(horizontal: 14),
                borderRadius: BorderRadius.circular(CitroColors.radii.chip),
                quality: GlassQuality.standard,
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppIcon(
                      strokeSvg(AppIcons.book, width: 1.8),
                      size: 14,
                      color: c.ink2,
                    ),
                    const SizedBox(width: 5),
                    Text(
                      '食材库',
                      style: context.body(
                        size: CitroType.caption,
                        weight: CitroType.strong,
                        color: c.ink2,
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(width: 8),
            Text(
              '可多选，选完直接匹配',
              style: context.body(size: CitroType.micro, color: c.inkSoft),
            ),
          ],
        ),
        const SizedBox(height: 14),
        _sectionTitle(context, '从冰箱选'),
        const SizedBox(height: 6),
        if (fridge.isEmpty)
          Text(
            '冰箱还是空的，先去「我的冰箱」加几样食材',
            style: context.body(size: CitroType.small, color: c.inkSoft),
          )
        else
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final it in fridge)
                _glassButton(
                  onTap: () => setState(() {
                    if (dishSel.contains(it.name)) {
                      dishSel.remove(it.name);
                    } else {
                      dishSel.add(it.name);
                    }
                  }),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 10,
                    vertical: 6,
                  ),
                  tint: dishSel.contains(it.name)
                      ? c.ink.withValues(alpha: .16)
                      : null,
                  child: Text(
                    it.name,
                    style: context.body(
                      size: CitroType.small,
                      weight: CitroType.strong,
                      color: dishSel.contains(it.name) ? c.ink : c.ink2,
                    ),
                  ),
                ),
            ],
          ),
        const SizedBox(height: 10),
        Row(
          children: [
            Expanded(
              child: CitroGlassPanel(
                height: 40,
                padding: const EdgeInsets.symmetric(horizontal: 12),
                borderRadius: BorderRadius.circular(CitroColors.radii.chip),
                quality: GlassQuality.standard,
                child: TextField(
                  controller: findInput,
                  onSubmitted: (_) => _addDishInput(),
                  style: context.body(size: CitroType.caption),
                  decoration: InputDecoration(
                    border: InputBorder.none,
                    isDense: true,
                    hintText: '直接手打，如：剩米饭',
                    hintStyle: context.body(
                      size: CitroType.caption,
                      color: c.inkSoft,
                    ),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 6),
            _glassButton(
              onTap: _addDishInput,
              height: 40,
              padding: const EdgeInsets.symmetric(horizontal: 18),
              tint: c.ink.withValues(alpha: .18),
              child: Center(
                child: Text(
                  '加入',
                  style: context.body(
                    size: CitroType.caption,
                    weight: CitroType.strong,
                    color: c.ink,
                  ),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 16),
        if (dishSel.isNotEmpty) ...[
          Row(
            children: [
              _sectionTitle(context, '可以做的菜'),
              const Spacer(),
              Text(
                '按匹配度排序',
                style: context.body(size: CitroType.micro, color: c.inkSoft),
              ),
            ],
          ),
          const SizedBox(height: 8),
          if (matches.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 24),
              child: Text(
                '没找到匹配的食谱——食谱里的食材写详细点，或者换几样试试',
                textAlign: TextAlign.center,
                style: context.body(size: CitroType.caption, color: c.inkSoft),
              ),
            )
          else
            for (final m in matches.take(30)) _dishResult(context, m),
        ],
      ],
    );
  }

  void _addDishInput() {
    final name = findInput.text.trim();
    if (name.isEmpty) return;
    if (dishSel.any((e) => e == name)) {
      AppToast.show(context, '已经在列表里了');
      return;
    }
    setState(() => dishSel.add(name));
    findInput.clear();
  }

  Future<void> _pickDishFromLibrary() async {
    FocusScope.of(context).unfocus();
    final picked = await showIngredientLibrary(
      context,
      title: '从食材库选',
      selected: dishSel,
    );
    if (picked == null || !mounted) return;
    var added = 0;
    setState(() {
      for (final name in picked) {
        if (dishSel.any((e) => _sameIng(e, name))) continue;
        dishSel.add(name);
        added++;
      }
    });
    if (added == 0) AppToast.show(context, '这些食材已经选过了');
  }

  String _normIng(String name) =>
      name.replaceAll(RegExp(r'\s+'), '').replaceAll(RegExp(r'[（）()]'), '');

  bool _sameIng(String a, String b) {
    final x = _normIng(a);
    final y = _normIng(b);
    if (x.isEmpty || y.isEmpty) return false;
    if (x == y) return true;
    if (x.length >= 2 && y.length >= 2 && (x.contains(y) || y.contains(x))) {
      return true;
    }
    return false;
  }

  List<_DishMatch> _matchDishRecipes() {
    if (dishSel.isEmpty) return [];
    final all = <({Recipe r, bool mine})>[];
    for (final r in mine) {
      all.add((r: r, mine: true));
    }
    for (final r in square) {
      if (!mine.any((m) => m.id == r.id)) all.add((r: r, mine: false));
    }
    final out = <_DishMatch>[];
    for (final item in all) {
      final groups = <String, List<CookIngredient>>{};
      for (final ing in item.r.ingredients) {
        final group = switch (ing.group) {
          'aux' => 'aux',
          'season' => 'season',
          _ => 'main',
        };
        groups.putIfAbsent(group, () => []).add(ing);
      }
      int? hitOf(String group, List<String> miss) {
        final list = groups[group];
        if (list == null || list.isEmpty) return null;
        var hit = 0;
        for (final ing in list) {
          if (dishSel.any((n) => _sameIng(n, ing.name))) {
            hit++;
          } else {
            miss.add(ing.name);
          }
        }
        return hit;
      }

      final mainMiss = <String>[];
      final auxMiss = <String>[];
      final seasonMiss = <String>[];
      final mainHit = hitOf('main', mainMiss) ?? 0;
      final auxHit = hitOf('aux', auxMiss) ?? 0;
      final seasonHit = hitOf('season', seasonMiss) ?? 0;
      final mainTotal = groups['main']?.length ?? 0;
      final auxTotal = groups['aux']?.length ?? 0;
      final seasonTotal = groups['season']?.length ?? 0;
      if (mainHit + auxHit + seasonHit == 0) continue;
      var weight = 0.0;
      var score = 0.0;
      if (mainTotal > 0) {
        score += .70 * mainHit / mainTotal;
        weight += .70;
      }
      if (auxTotal > 0) {
        score += .18 * auxHit / auxTotal;
        weight += .18;
      }
      if (seasonTotal > 0) {
        score += .12 * seasonHit / seasonTotal;
        weight += .12;
      }
      final fullMain = mainTotal > 0 && mainHit == mainTotal;
      out.add(
        _DishMatch(
          recipe: item.r,
          mine: item.mine,
          mainHit: mainHit,
          mainTotal: mainTotal,
          score: weight > 0 ? score / weight : 0,
          missing: [...mainMiss, ...auxMiss, ...seasonMiss],
          fullMain: fullMain,
        ),
      );
    }
    out.sort((a, b) {
      if (a.fullMain != b.fullMain) return a.fullMain ? -1 : 1;
      final am = a.mainTotal - a.mainHit;
      final bm = b.mainTotal - b.mainHit;
      if (am != bm) return am.compareTo(bm);
      final s = b.score.compareTo(a.score);
      if (s != 0) return s;
      return b.recipe.updatedAt.compareTo(a.recipe.updatedAt);
    });
    return out;
  }

  Widget _dishResult(BuildContext context, _DishMatch m) {
    final c = context.c;
    final r = m.recipe;
    return GestureDetector(
      onTap: () => _openDetail(r, m.mine ? 'mine' : 'square'),
      child: CitroCard(
        margin: const EdgeInsets.only(bottom: 8),
        padding: const EdgeInsets.all(10),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(CitroColors.radii.small),
              child: SizedBox(
                width: 56,
                height: 56,
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    Container(
                      // 缩略图占位透明：无图时 emoji 直接坐在玻璃卡上。
                      color: Colors.transparent,
                      child: Center(
                        child: Text(
                          r.emoji.isEmpty ? '🍳' : r.emoji,
                          style: const TextStyle(fontSize: 24),
                        ),
                      ),
                    ),
                    if (r.cover.isNotEmpty)
                      AppImage(
                        Api.imageUrl(r.cover),
                        fit: BoxFit.cover,
                        cacheWidth: 180,
                        errorBuilder: (_, _, _) => const SizedBox.shrink(),
                      ),
                  ],
                ),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Flexible(
                        child: Text(
                          r.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: context.heading(
                            size: CitroType.bodyLg,
                            color: c.ink,
                          ),
                        ),
                      ),
                      if (m.fullMain) ...[
                        const SizedBox(width: 5),
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 6,
                            vertical: 2,
                          ),
                          decoration: BoxDecoration(
                            color: c.mintSoft,
                            borderRadius: BorderRadius.circular(
                              CitroColors.radii.chip,
                            ),
                            border: Border.all(color: c.mintLine),
                          ),
                          child: Text(
                            '食材齐了',
                            style: context.body(
                              size: CitroType.micro,
                              weight: CitroType.strong,
                              color: c.mintInk,
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                  const SizedBox(height: 2),
                  Text(
                    '${m.mine ? '我的食谱' : r.owner ?? '广场'} · 食材 ${m.mainHit}/${m.mainTotal}',
                    style: context.hand(
                      size: CitroType.micro,
                      color: c.inkSoft,
                    ),
                  ),
                  if (m.missing.isNotEmpty)
                    Text(
                      '还缺 ${m.missing.length} 样：${m.missing.take(5).join('、')}${m.missing.length > 5 ? '…' : ''}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: context.body(
                        size: CitroType.micro,
                        color: c.danger,
                      ),
                    ),
                  const SizedBox(height: 5),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(CitroColors.radii.chip),
                    child: LinearProgressIndicator(
                      value: m.score.clamp(0.0, 1.0),
                      minHeight: 4,
                      backgroundColor: c.line,
                      valueColor: AlwaysStoppedAnimation(c.accent),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _fridgeView(BuildContext context) {
    final c = context.c;
    return Stack(
      children: [
        ListView(
          padding: const EdgeInsets.fromLTRB(12, 0, 12, 100),
          children: [
            if (fridge.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 50),
                child: Column(
                  children: [
                    CitroGlassPanel(
                      width: 72,
                      height: 72,
                      borderRadius: BorderRadius.circular(999),
                      child: Center(
                        child: AppIcon(
                          strokeSvg(AppIcons.cart, width: 1.8),
                          size: 30,
                          color: c.accent,
                        ),
                      ),
                    ),
                    const SizedBox(height: 14),
                    Text(
                      '冰箱还是空的，先加几样食材吧',
                      style: context.body(
                        size: CitroType.caption,
                        color: c.inkSoft,
                      ),
                    ),
                  ],
                ),
              )
            else
              for (final it in fridge)
                CitroCard(
                  margin: const EdgeInsets.only(bottom: 8),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 10,
                  ),
                  child: Row(
                    children: [
                      const Text('🥬', style: TextStyle(fontSize: 18)),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              it.name,
                              style: context.body(
                                size: CitroType.bodyLg,
                                weight: CitroType.strong,
                                color: c.ink,
                              ),
                            ),
                            Text(
                              '${it.qty} ${it.unit}${it.expDate.isNotEmpty ? ' · 到期 ${it.expDate}' : ''}',
                              style: context.hand(
                                size: CitroType.micro,
                                color:
                                    it.expDate.isNotEmpty &&
                                        it.expDate.compareTo(_today()) < 0
                                    ? c.danger
                                    : c.inkSoft,
                              ),
                            ),
                          ],
                        ),
                      ),
                      GestureDetector(
                        onTap: () async {
                          final edited = await showFridgeDialog(context, it);
                          if (edited != null && mounted) {
                            setState(() {
                              if (it.id.isEmpty) {
                                fridge.add(edited);
                              } else {
                                final idx = fridge.indexWhere(
                                  (e) => e.id == it.id,
                                );
                                if (idx >= 0) fridge[idx] = edited;
                              }
                            });
                            _saveFridge();
                          }
                        },
                        child: Text(
                          '编辑',
                          style: context.body(
                            size: CitroType.micro,
                            color: c.accentInk,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      GestureDetector(
                        onTap: () {
                          setState(() => fridge.remove(it));
                          _saveFridge();
                        },
                        child: Text(
                          '删除',
                          style: context.body(
                            size: CitroType.micro,
                            color: c.danger,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
          ],
        ),
        Positioned(
          right: 16,
          bottom: 78,
          child: _glassButton(
            label: '添加食材',
            onTap: () async {
              final item = await showFridgeDialog(context, null);
              if (item != null && mounted) {
                setState(() => fridge.add(item));
                _saveFridge();
              }
            },
            width: 54,
            height: 54,
            borderRadius: BorderRadius.circular(CitroColors.radii.avatar),
            tint: c.accent.withValues(alpha: .24),
            child: Center(
              child: AppIcon(
                strokeSvg(AppIcons.plus, width: 2.4),
                size: 22,
                color: c.accentInk,
              ),
            ),
          ),
        ),
      ],
    );
  }

  Widget _shoppingView(BuildContext context) {
    final c = context.c;
    // 底部输入条要让开浮在上面的玻璃 Tab 栏（56 高 + 8 边距 + 安全区），
    // 否则「添加」按钮正好被 Tab 栏盖住。
    // 底部输入条与悬浮 Tab 栏同宽（左右各 8），并留出一段呼吸间距，
    // 不再贴着胶囊顶边。
    final clearBottom = MediaQuery.paddingOf(context).bottom + 86;
    return Padding(
      padding: EdgeInsets.only(bottom: clearBottom),
      child: Column(
        children: [
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
              children: [
                for (final it in shopping)
                  CitroCard(
                    margin: const EdgeInsets.only(bottom: 8),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 6,
                    ),
                    child: Row(
                      children: [
                        GestureDetector(
                          onTap: () {
                            setState(() => it.done = !it.done);
                            _saveShopping();
                          },
                          child: Container(
                            width: 22,
                            height: 22,
                            decoration: BoxDecoration(
                              // 勾选框本体：勾上时只加一层 ink 薄着色，保留细边。
                              color: it.done
                                  ? c.ink.withValues(alpha: .16)
                                  : Colors.transparent,
                              borderRadius: BorderRadius.circular(
                                CitroColors.radii.small,
                              ),
                              border: Border.all(
                                color: it.done ? c.ink : c.line2,
                              ),
                            ),
                            child: it.done
                                ? Icon(Icons.check, size: 15, color: c.ink)
                                : null,
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            it.text,
                            style: context
                                .body(
                                  size: CitroType.body,
                                  color: it.done ? c.inkSoft : c.ink,
                                  height: 1.5,
                                )
                                .copyWith(
                                  decoration: it.done
                                      ? TextDecoration.lineThrough
                                      : null,
                                ),
                          ),
                        ),
                        GestureDetector(
                          onTap: () {
                            setState(() => shopping.remove(it));
                            _saveShopping();
                          },
                          child: Container(
                            width: 34,
                            height: 34,
                            decoration: BoxDecoration(
                              color: c.danger.withValues(alpha: .10),
                              shape: BoxShape.circle,
                              border: Border.all(
                                color: c.danger.withValues(alpha: .55),
                              ),
                            ),
                            child: Center(
                              child: AppIcon(
                                strokeSvg(AppIcons.close, width: 2.2),
                                size: 15,
                                color: c.danger,
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                if (shopping.isEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 50),
                    child: Column(
                      children: [
                        _glassChip(
                          width: 72,
                          height: 72,
                          borderRadius: BorderRadius.circular(
                            CitroColors.radii.avatar,
                          ),
                          tint: c.accent.withValues(alpha: .12),
                          child: Center(
                            child: AppIcon(
                              strokeSvg(AppIcons.cart, width: 1.8),
                              size: 30,
                              color: c.accent,
                            ),
                          ),
                        ),
                        const SizedBox(height: 14),
                        Text(
                          '清单是空的，加一点要买的',
                          style: context.body(
                            size: CitroType.caption,
                            color: c.inkSoft,
                          ),
                        ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
          CitroGlassPanel(
            margin: const EdgeInsets.fromLTRB(8, 8, 8, 8),
            borderRadius: BorderRadius.circular(24),
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 10),
            child: Row(
              children: [
                Expanded(
                  child: Container(
                    height: 44,
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    decoration: BoxDecoration(
                      // 嵌在底部玻璃条里的输入井：本身透明，只用细边勾形。
                      color: Colors.transparent,
                      borderRadius: BorderRadius.circular(
                        CitroColors.radii.chip,
                      ),
                      border: Border.all(color: c.line2),
                    ),
                    child: TextField(
                      controller: shoppingInput,
                      onSubmitted: (_) => _addShopping(),
                      style: context.body(size: CitroType.meta),
                      decoration: InputDecoration(
                        border: InputBorder.none,
                        isDense: true,
                        enabledBorder: InputBorder.none,
                        focusedBorder: InputBorder.none,
                        filled: false,
                        // 文字在 44 高的胶囊里垂直居中，不偏上 / 偏下。
                        contentPadding: const EdgeInsets.symmetric(
                          vertical: 12,
                        ),
                        hintText: '添加要买的东西…',
                        hintStyle: context.body(
                          size: CitroType.caption,
                          color: c.inkSoft,
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Semantics(
                  button: true,
                  label: '加入购物清单',
                  child: Pressable(
                    onTap: _addShopping,
                    scale: .94,
                    hoverLift: 0,
                    hoverShadow: false,
                    borderRadius: BorderRadius.circular(
                      CitroColors.radii.avatar,
                    ),
                    child: Container(
                      width: 44,
                      height: 44,
                      decoration: BoxDecoration(
                        color: c.ink.withValues(alpha: .16),
                        shape: BoxShape.circle,
                      ),
                      child: Center(
                        child: AppIcon(
                          strokeSvg(AppIcons.plus, width: 2.2),
                          size: 20,
                          color: c.ink,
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
    );
  }

  void _addShopping() {
    final t = shoppingInput.text.trim();
    if (t.isEmpty) return;
    setState(() {
      shopping.add(ShoppingItem(text: t));
      shoppingInput.clear();
    });
    _saveShopping();
  }

  Widget _bottomNav(BuildContext context) {
    // 「吃什么」不切 tab，只开抽签抽屉；抽屉打开期间这一格保持选中态。
    final active = foodActive
        ? _navItems.indexWhere((it) => it.$1 == 'food')
        : _navItems.indexWhere((it) => it.$1 == tab);
    return GlassTabBar(
      tabs: const [
        GlassTab(label: '食谱库', svg: AppIcons.book),
        GlassTab(label: '食谱广场', svg: AppIcons.globe),
        GlassTab(label: '吃什么', svg: AppIcons.fork),
        GlassTab(label: '找菜', svg: AppIcons.search),
        GlassTab(label: '购物清单', svg: AppIcons.cart),
      ],
      index: active < 0 ? 0 : active,
      onChanged: (index) => _switchTab(_navItems[index].$1),
    );
  }

  String _today() {
    final d = DateTime.now();
    return '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
  }

  String _date(int ts) {
    if (ts <= 0) return '';
    final d = DateTime.fromMillisecondsSinceEpoch(ts);
    return '${d.year}.${d.month.toString().padLeft(2, '0')}.${d.day.toString().padLeft(2, '0')}';
  }
}

class _DishMatch {
  final Recipe recipe;
  final bool mine;
  final int mainHit;
  final int mainTotal;
  final double score;
  final List<String> missing;
  final bool fullMain;
  const _DishMatch({
    required this.recipe,
    required this.mine,
    required this.mainHit,
    required this.mainTotal,
    required this.score,
    required this.missing,
    required this.fullMain,
  });
}

class _IngredientCheck extends StatefulWidget {
  final String name;
  const _IngredientCheck({required this.name});
  @override
  State<_IngredientCheck> createState() => _IngredientCheckState();
}

class _IngredientCheckState extends State<_IngredientCheck> {
  bool checked = false;
  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return GestureDetector(
      onTap: () => setState(() => checked = !checked),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 18,
            height: 18,
            decoration: BoxDecoration(
              // 勾选框本体不做玻璃：只用 ink 薄着色标出已勾。
              color: checked
                  ? c.ink.withValues(alpha: .16)
                  : Colors.transparent,
              borderRadius: BorderRadius.circular(CitroColors.radii.xs),
              border: Border.all(color: checked ? c.ink : c.line2),
            ),
            child: checked ? Icon(Icons.check, size: 12, color: c.ink) : null,
          ),
          const SizedBox(width: 8),
          Text(
            widget.name,
            style: context.body(
              size: CitroType.body,
              color: checked ? c.inkSoft : c.ink2,
            ),
          ),
        ],
      ),
    );
  }
}

class PrefsCook {
  static List<String> get pinned {
    final raw = Prefs.getString('citro_cook_pinned');
    return raw == null
        ? []
        : raw.split(',').where((e) => e.isNotEmpty).toList();
  }

  static void forget(String id) {
    final list = pinned..remove(id);
    Prefs.setString('citro_cook_pinned', list.join(','));
  }
}
