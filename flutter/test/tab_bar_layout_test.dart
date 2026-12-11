import 'package:citro/state/app_state.dart';
import 'package:citro/theme/ambient_palette.dart';
import 'package:citro/theme/app_theme.dart';
import 'package:citro/widgets/tab_bar.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:liquid_glass_easy/liquid_glass_easy.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  for (final width in [320.0, 360.0, 375.0, 390.0, 525.0]) {
    testWidgets('tab bar fits ${width.toInt()}dp viewport', (tester) async {
      tester.view.physicalSize = Size(width, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      await tester.pumpWidget(
        AppScope(
          state: AppState.instance,
          child: MaterialApp(
            theme: buildCitroTheme(AmbientPalette.light),
            home: const Scaffold(
              body: Stack(
                children: [
                  CitroTabBar(index: 0, onChanged: _noop, onCiciTap: _noopTap),
                ],
              ),
            ),
          ),
        ),
      );
      await tester.pump();

      expect(tester.takeException(), isNull);
      expect(find.byType(CiciAvatarButton), findsOneWidget);
      // 抬起镜片式的导航条（liquid_glass_easy）+ 独立的浮动入口。
      expect(find.byType(LiquidGlassTabBar), findsOneWidget);
      expect(find.byType(LiquidGlassTabBarAction), findsOneWidget);
    });
  }

  testWidgets('导航浮层不挡页面上的按钮', (tester) async {
    tester.view.physicalSize = const Size(390, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    var tapped = 0;
    await tester.pumpWidget(
      AppScope(
        state: AppState.instance,
        child: MaterialApp(
          theme: buildCitroTheme(AmbientPalette.light),
          home: Scaffold(
            body: Stack(
              children: [
                Center(
                  child: TextButton(
                    onPressed: () => tapped++,
                    child: const Text('页面按钮'),
                  ),
                ),
                const CitroTabBar(
                  index: 0,
                  onChanged: _noop,
                  onCiciTap: _noopTap,
                ),
              ],
            ),
          ),
        ),
      ),
    );
    await tester.pump();

    await tester.tap(find.text('页面按钮'));
    await tester.pump();
    expect(tapped, 1, reason: '导航浮层铺满整屏，但不该吞掉页面上的点击');
  });
}

void _noop(int index) {}

void _noopTap() {}
