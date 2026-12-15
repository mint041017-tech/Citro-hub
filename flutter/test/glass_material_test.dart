import 'package:citro/services/prefs.dart';
import 'package:citro/theme/app_theme.dart';
import 'package:citro/theme/day_cycle.dart';
import 'package:citro/theme/glass.dart';
import 'package:citro/theme/tokens.dart';
import 'package:citro/widgets/home_background.dart';
import 'package:citro/widgets/paper.dart';
import 'package:citro/widgets/soft_glass.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:liquid_glass_renderer/liquid_glass_renderer.dart' as renderer;
import 'package:liquid_glass_widgets/liquid_glass_widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';

CitroGlassStyle _style(
  CitroGlassMaterial material, {
  required bool dark,
  CitroGlassVariant variant = CitroGlassVariant.tinted,
}) => CitroGlassStyle.of(material, dark: dark, variant: variant);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUpAll(() async {
    SharedPreferences.setMockInitialValues({});
    await Prefs.init();
  });

  group('upstream presets', () {
    test('regular light matches liquid_glass_widgets and renderer', () {
      final style = _style(CitroGlassMaterial.regular, dark: false);

      expect(style.variant, CitroGlassVariant.tinted);
      expect(style.widgetSettings, same(LiquidGlassSettings.ios27Light));
      expect(style.quality, GlassQuality.standard);
      expect(
        style.nativeSettings,
        renderer.LiquidGlassSettings.ios27Regular(brightness: Brightness.light),
      );
      expect(
        style.nativeAppearance,
        renderer.LiquidGlassAppearance.ios27Regular(
          brightness: Brightness.light,
        ),
      );
    });

    test('regular dark uses the upstream dark optics', () {
      final style = _style(CitroGlassMaterial.regular, dark: true);

      expect(style.quality, GlassQuality.standard);
      // 深色模式必须走上游暗色预设：浅色是 ios27Light，深色是 ios27Dark。
      // 之前写死 light 光学 + 手动叠一层深灰，深色模式用的是浅色玻璃。
      expect(style.widgetSettings, same(LiquidGlassSettings.ios27Dark));
      expect(
        style.nativeSettings,
        renderer.LiquidGlassSettings.ios27Regular(brightness: Brightness.dark),
      );
      expect(
        style.nativeAppearance,
        renderer.LiquidGlassAppearance.ios27Regular(
          brightness: Brightness.dark,
        ),
      );
    });

    test('transparent slightly dims glass, lowers refraction, adds blur', () {
      for (final dark in [false, true]) {
        final style = _style(
          CitroGlassMaterial.regular,
          dark: dark,
          variant: CitroGlassVariant.transparent,
        );

        expect(style.widgetSettings.blur, 6);
        expect(style.widgetSettings.thickness, 56);
        expect(style.widgetSettings.refractiveIndex, 1.40);
        expect(
          style.widgetSettings.glassColor,
          dark ? const Color(0x22000000) : const Color(0x14FFFFFF),
        );
        expect(style.widgetSettings.glassColor.a, lessThan(.14));
        expect(style.widgetSettings.frost, 0);
        expect(style.widgetSettings.bodyMode, GlassBodyMode.clear);
        expect(style.nativeSettings.frost, 6);
        expect(style.nativeSettings.refractionAmount, 70);
        expect(style.nativeSettings.refractionHeight, 28);
        expect(
          style.nativeAppearance,
          renderer.LiquidGlassAppearance.ios27Clear().copyWith(
            tint: dark ? const Color(0x22000000) : const Color(0x14FFFFFF),
          ),
        );
      }
    });

    test('clear matches both upstream clear presets', () {
      for (final dark in [false, true]) {
        final style = _style(CitroGlassMaterial.clear, dark: dark);

        expect(style.widgetSettings, same(LiquidGlassSettings.ios27Clear));
        expect(style.quality, GlassQuality.standard);
        expect(style.nativeSettings, renderer.LiquidGlassSettings.ios27Clear());
        expect(
          style.nativeAppearance,
          const renderer.LiquidGlassAppearance.ios27Clear(),
        );
      }
    });
  });

  testWidgets('mounted glass rebuilds immediately when variant switches', (
    tester,
  ) async {
    addTearDown(() => glassVariantNotifier.value = CitroGlassVariant.tinted);
    glassVariantNotifier.value = CitroGlassVariant.tinted;

    Future<List<Color>> colors() async {
      final container = tester
          .widgetList<Container>(find.byType(Container))
          .firstWhere(
            (box) =>
                (box.decoration as BoxDecoration?)?.gradient is LinearGradient,
          );
      final gradient =
          (container.decoration! as BoxDecoration).gradient! as LinearGradient;
      return gradient.colors;
    }

    await tester.pumpWidget(
      MaterialApp(
        theme: buildCitroTheme(CitroColors.light),
        home: const Center(
          child: CitroGlassSurface(
            // 玻璃只留给 tab 栏 / 标签栏 / 浮层；这条用例测的是玻璃本体，
            // 所以显式声明作用域（不声明的话默认是实心）。
            scope: CitroGlassScope.tabBar,
            child: SizedBox(),
          ),
        ),
      ),
    );
    // 桌面/测试宿主没有原生光学，玻璃是纯矢量平板玻璃：不能出现
    // BackdropFilter（Impeller 下会触发断言并导致原生崩溃）。
    expect(find.byType(GlassContainer), findsNothing);
    expect(find.byType(BackdropFilter), findsNothing);
    final tinted = await colors();

    glassVariantNotifier.value = CitroGlassVariant.transparent;
    await tester.pump();

    final transparent = await colors();
    expect(transparent, isNot(tinted));
    // 透明版本整体更通透：首层高光的 alpha 更低。
    expect(transparent.first.a, lessThan(tinted.first.a));
  });

  testWidgets('backdrop is random, switches on demand and flips ink', (
    tester,
  ) async {
    addTearDown(() {
      CitroDayCycle.customActive = false;
      CitroDayCycle.slot = 0;
      CitroDayCycle.sync();
    });
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    // 测试里把背景钉到第 1 张，基线不漂。
    CitroDayCycle.slot = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: buildCitroTheme(CitroColors.light),
        home: const CitroBackground(backdrop: true, child: SizedBox.expand()),
      ),
    );
    expect(find.byType(CitroAmbientBackground), findsOneWidget);
    // 明暗按「当前主题实际用的那张图」算：浅色模式看原图（偏亮）→ 文字走黑，
    // 深色模式看夜色版（偏暗）→ 文字翻白。不能再用全局开关，否则浅色模式
    // 会被后构造的深色主题覆盖，玻璃和墨色一起反色。
    expect(CitroDayCycle.backdropDarkFor(darkTheme: false), isFalse);
    expect(CitroDayCycle.backdropDarkFor(darkTheme: true), isTrue);
    final lightSkin = buildCitroTheme(CitroColors.light)
        .extension<CitroSkin>()!;
    expect(lightSkin.colors.ink, CitroColors.light.ink);

    // 双击换图：随机换一张，一定与当前不同。
    final before = CitroDayCycle.backdrop.light;
    expect(CitroDayCycle.nextRandom(), isNot(0));
    expect(CitroDayCycle.backdrop.light, isNot(before));
  });

  testWidgets('secondary pages and settings stay on a flat background', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: buildCitroTheme(CitroColors.light),
        home: const CitroBackground(child: SizedBox.expand()),
      ),
    );
    // 默认不铺背景图：只有壳层 / 首页显式传 backdrop 才有。
    expect(find.byType(CitroAmbientBackground), findsNothing);
  });

  testWidgets('ink flips on the backdrop but stays fixed on surfaces', (
    tester,
  ) async {
    // 模拟根主题在暗背景上把墨色翻成白色。
    final flipped = CitroColors.light.copyWith(
      ink: CitroDayCycle.inkOnDark,
      ink2: CitroDayCycle.ink2OnDark,
      inkSoft: CitroDayCycle.inkSoftOnDark,
      line: CitroDayCycle.lineOnDark,
      line2: CitroDayCycle.line2OnDark,
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: buildCitroTheme(flipped),
        home: const Column(
          children: [
            Text('背景上的字', style: TextStyle(color: Color(0xFFFFFFFF))),
            CitroSolidSurface(child: Text('卡片里的字')),
          ],
        ),
      ),
    );
    final ctx = tester.element(find.text('卡片里的字'));
    // 卡片是固定颜色：里面的墨色钉回主题默认，不跟着背景翻。
    expect(ctx.c.ink, CitroColors.light.ink);
  });

  testWidgets('glass only appears in declared scopes, never in popups', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: buildCitroTheme(CitroColors.light),
        home: const Column(
          children: [
            // 内容层：实心。
            CitroGlassSurface(child: SizedBox(width: 10, height: 10)),
            // 标签栏 / 控件：玻璃。
            CitroGlassSurface(
              scope: CitroGlassScope.tagBar,
              child: SizedBox(width: 10, height: 10),
            ),
            CitroGlassSurface(
              scope: CitroGlassScope.control,
              child: SizedBox(width: 10, height: 10),
            ),
            // 弹窗里即使声明了作用域也是实心。
            CitroPopupScope(
              child: CitroGlassSurface(
                scope: CitroGlassScope.control,
                child: SizedBox(width: 10, height: 10),
              ),
            ),
          ],
        ),
      ),
    );

    expect(find.byType(CitroSolidSurface), findsNWidgets(2));
    final gradients = tester
        .widgetList<Container>(find.byType(Container))
        .where(
          (box) =>
              (box.decoration as BoxDecoration?)?.gradient is LinearGradient,
        )
        .length;
    expect(gradients, greaterThanOrEqualTo(2));
  });

  testWidgets('readableText deepens light-mode secondary text', (tester) async {
    late CitroColors light;
    await tester.pumpWidget(
      MaterialApp(
        theme: buildCitroTheme(CitroColors.light),
        home: CitroGlassPanel(
          readableText: true,
          child: Builder(
            builder: (context) {
              light = context.c;
              return const SizedBox();
            },
          ),
        ),
      ),
    );
    expect(light.dark, isFalse);
    expect(light.inkSoft, light.ink);
  });

  testWidgets('glass group is a pass-through without native optics', (
    tester,
  ) async {
    // 测试宿主没有 Flutter GPU，CitroGlassEngine.supportsNativeOptics 恒为
    // false。桌面端必须跳过 LiquidGlassLayer：它在这条路径上会退化成
    // FakeGlass，并在 Impeller 下触发 SetInheritedOpacity 断言，3.7.0 的
    // Windows 版就是因此双击启动即闪退（0xC0000005）。
    expect(CitroGlassEngine.supportsNativeOptics, isFalse);
    await tester.pumpWidget(
      MaterialApp(
        theme: buildCitroTheme(CitroColors.light),
        home: const CitroGlassGroup(child: SizedBox.expand()),
      ),
    );
    expect(find.byType(renderer.LiquidGlassLayer), findsNothing);
    expect(find.byType(SizedBox), findsOneWidget);
  });

  testWidgets('soft glass reuses upstream settings and shape objects', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: buildCitroTheme(CitroColors.light),
        home: const Column(
          children: [
            CitroSoftGlass(child: SizedBox(width: 10, height: 10)),
            CitroSoftGlass(child: SizedBox(width: 10, height: 10)),
          ],
        ),
      ),
    );
    final glasses = tester
        .widgetList<AdaptiveGlass>(find.byType(AdaptiveGlass))
        .toList();
    expect(glasses.length, 2);
    expect(glasses[0].settings, same(glasses[1].settings));
    expect(glasses[0].shape, same(glasses[1].shape));
  });
}
