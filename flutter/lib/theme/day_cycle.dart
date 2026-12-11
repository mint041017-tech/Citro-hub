import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import 'app_theme.dart';
import 'backdrop_data.dart';
import 'tokens.dart';

/// 背景图随机轮换与明暗（2026-12-10）。
///
/// 背景是 `material/backdrop` 里的 12 张图：启动时随机取一张，首页双击再随机
/// 换一张（[nextRandom]）。深色模式用每张图配套的「夜色版」。
/// 用户在设置页换的自定义图优先（见 [customActive]）。
class CitroDayCycle {
  CitroDayCycle._();

  /// 判定「背景偏暗」的亮度阈值：低于它就直接压白字。
  static const double darkLuma = .30;

  /// 是否跑在 flutter_test 下（绑定类型里带 Test）。
  static bool get inTest {
    try {
      return WidgetsBinding.instance.runtimeType.toString().contains('Test');
    } catch (_) {
      // 没有绑定（纯 dart 测试）：按生产行为走。
      return false;
    }
  }

  static int _index = -1;

  /// 当前背景图序号：首次读取时随机取一张；测试里固定第 1 张，基线不漂。
  static int get slot {
    if (_index < 0) {
      _index = inTest ? 0 : math.Random().nextInt(kCitroBackdrops.length);
    }
    return _index;
  }

  /// 测试 / 预览：把背景钉到指定序号。
  static set slot(int value) =>
      _index = value.clamp(0, kCitroBackdrops.length - 1);

  /// 双击：随机换一张，一定换到与当前不同的图。
  static int nextRandom() {
    final count = kCitroBackdrops.length;
    final current = slot;
    var next = current;
    if (count > 1) {
      while (next == current) {
        next = math.Random().nextInt(count);
      }
    }
    _index = next;
    revision.value++;
    return next;
  }

  /// 当前背景图信息（资源名、亮度、主色）。
  static CitroBackdropInfo get backdrop => kCitroBackdrops[slot];

  /// 当前是否是用户自定义背景（铺了自适应罩面，墨色不翻）。
  static bool customActive = false;

  /// 当前背景是否偏暗（决定文字走黑还是白）。
  ///
  /// 明暗必须按「当前主题实际用的那张图」算：深色模式看夜色版，浅色模式看
  /// 原图。不能用全局开关 —— 根主题一次 build 里 light / dark 两份都会构造，
  /// 全局变量会被后构造的那份覆盖，浅色模式就永远按暗算了。
  static bool backdropDarkFor({required bool darkTheme}) {
    // 自定义背景：一律按主题默认墨色读（罩面已经把背景压进可读区间）。
    if (customActive) return false;
    return (darkTheme ? backdrop.darkLuma : backdrop.luma) < darkLuma;
  }

  /// 每次换图 / 换主题 / 换自定义背景 +1：背景层与根主题都跟着重建。
  static final ValueNotifier<int> revision = ValueNotifier(0);

  /// 背景偏暗时为 true（按浅色主题口径），旧调用点与测试读取用。
  static final ValueNotifier<bool> onBackdropDark = ValueNotifier(false);

  /// 启动时调用一次（随机轮换不再需要分钟级定时器）。
  static void start() => sync();

  /// 换图 / 换主题 / 换自定义背景后调用：重算一次明暗，并通知外层重建主题。
  static void sync({bool darkTheme = false}) {
    onBackdropDark.value = backdropDarkFor(darkTheme: darkTheme);
    revision.value++;
  }

  /// 根主题用：背景偏暗时，把直接压在背景上的墨色与发丝线翻成白色。
  /// 表面（卡片、面板、弹窗）里的文字由 [CitroFixedInk] 钉回固定墨色。
  static CitroColors inkFor(CitroColors base) {
    if (!backdropDarkFor(darkTheme: base.dark)) return base;
    return base.copyWith(
      ink: inkOnDark,
      ink2: ink2OnDark,
      inkSoft: inkSoftOnDark,
      line: lineOnDark,
      line2: line2OnDark,
    );
  }

  /// 根主题把墨色翻成「背景上的黑 / 白」时用的那一组值。
  /// 表面（卡片、面板、弹窗、控件）用 [CitroFixedInk] 认这组值把自己钉回去。
  static const Color inkOnDark = Color(0xFFFFFFFF);
  static const Color ink2OnDark = Color(0xE6FFFFFF);
  static const Color inkSoftOnDark = Color(0xB3FFFFFF);
  static const Color lineOnDark = Color(0x33FFFFFF);
  static const Color line2OnDark = Color(0x4DFFFFFF);
}

/// 把文字色钉回「表面上的固定墨色」。
///
/// 背景变暗时根主题会把墨色翻成白色，但卡片 / 面板 / 弹窗 / 控件是固定颜色，
/// 它们上面的字不能跟着翻。包一层 [CitroFixedInk]：如果当前墨色正好是根主题
/// 翻过的那一组，就换回主题默认墨色；色场（[CitroFieldScope]）等自己改过
/// 墨色的子树原样保留。
class CitroFixedInk extends StatelessWidget {
  final Widget child;

  const CitroFixedInk({super.key, required this.child});

  static bool _isFlipped(CitroColors c) =>
      c.ink == CitroDayCycle.inkOnDark &&
      c.ink2 == CitroDayCycle.ink2OnDark &&
      c.inkSoft == CitroDayCycle.inkSoftOnDark;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final skin = theme.extension<CitroSkin>();
    if (skin == null || !_isFlipped(skin.colors)) return child;
    final c = skin.colors;
    final base = c.dark ? CitroColors.darkColors : CitroColors.light;
    final pinned = c.copyWith(
      ink: base.ink,
      ink2: base.ink2,
      inkSoft: base.inkSoft,
      line: base.line,
      line2: base.line2,
    );
    return Theme(
      data: theme.copyWith(
        extensions: [
          for (final e in theme.extensions.values)
            if (e is! CitroSkin) e,
          CitroSkin(pinned),
        ],
      ),
      child: child,
    );
  }
}
