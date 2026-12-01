import 'package:citro/services/prefs.dart';
import 'package:citro/theme/app_theme.dart';
import 'package:citro/theme/glass.dart';
import 'package:citro/theme/tokens.dart';
import 'package:citro/widgets/home_background.dart';
import 'package:citro/widgets/paper.dart';
import 'package:flutter/foundation.dart';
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

    test('regular dark keeps light optics but dims the body', () {
      final style = _style(CitroGlassMaterial.regular, dark: true);

      expect(style.quality, GlassQuality.standard);
      expect(style.widgetSettings.glassColor, const Color(0x40343A40));
      expect(style.widgetSettings.bodyMode, GlassBodyMode.clear);
      expect(style.widgetSettings.frostOpacity, 0.42);
      expect(
        style.nativeSettings,
        renderer.LiquidGlassSettings.ios27Regular(brightness: Brightness.light),
      );
      expect(
        style.nativeAppearance,
        renderer.LiquidGlassAppearance.ios27Regular(
          brightness: Brightness.light,
          tint: const Color(0x40343A40),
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
      final container = tester.widgetList<Container>(find.byType(Container)).firstWhere(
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
        home: const Center(child: CitroGlassSurface(child: SizedBox())),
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

  testWidgets('transparent no longer blurs page background', (tester) async {
    addTearDown(() => glassVariantNotifier.value = CitroGlassVariant.tinted);
    glassVariantNotifier.value = CitroGlassVariant.transparent;

    await tester.pumpWidget(
      MaterialApp(
        theme: buildCitroTheme(CitroColors.light),
        home: const CitroBackground(child: SizedBox.expand()),
      ),
    );

    final background = tester.widget<CitroAmbientBackground>(
      find.byType(CitroAmbientBackground),
    );
    expect(background.lowRes, isFalse);
    expect(background.blurred, isFalse);
    expect(background.blurSigma, 0);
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
}
