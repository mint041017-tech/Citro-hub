import 'package:citro/state/app_state.dart';
import 'package:citro/theme/app_theme.dart';
import 'package:citro/theme/tokens.dart';
import 'package:citro/widgets/paper.dart';
import 'package:citro/widgets/tab_bar.dart';
import 'package:citro/widgets/winter_atmosphere.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

Widget _wrap(Widget child, {bool disableAnimations = false}) => AppScope(
  state: AppState.instance,
  child: MaterialApp(
    theme: buildCitroTheme(CitroColors.light),
    home: MediaQuery(
      data: MediaQueryData(
        size: const Size(390, 844),
        disableAnimations: disableAnimations,
      ),
      child: Scaffold(
        backgroundColor: Colors.white,
        body: Center(child: child),
      ),
    ),
  ),
);

void main() {
  setUpAll(() async {
    SharedPreferences.setMockInitialValues(<String, Object>{});
  });

  testWidgets('雪帽裁剪在圆角内、不溢出且不拦截点击与语义', (tester) async {
    var taps = 0;
    for (final size in [
      const Size(90, 40),
      const Size(240, 120),
      const Size(500, 80),
    ]) {
      tester.view.physicalSize = const Size(700, 400);
      tester.view.devicePixelRatio = 1;
      await tester.pumpWidget(
        _wrap(
          SizedBox(
            width: size.width,
            height: size.height,
            child: CitroCard(
              radius: 18,
              onTap: () => taps++,
              child: const SizedBox.expand(),
            ),
          ),
        ),
      );
      await tester.pump();
      expect(tester.takeException(), isNull, reason: '尺寸 $size 不应溢出');

      final caps = find.descendant(
        of: find.byType(CitroCard),
        matching: find.byType(WinterSnowCap),
      );
      expect(caps, findsOneWidget);
      final capSize = tester.getSize(caps);
      expect(capSize.width, greaterThanOrEqualTo(size.width));
      expect(
        find.descendant(of: caps, matching: find.byType(IgnorePointer)),
        findsOneWidget,
      );
      expect(
        find.descendant(of: caps, matching: find.byType(ExcludeSemantics)),
        findsOneWidget,
      );
    }
    tester.view.reset();

    await tester.tap(find.byType(CitroCard));
    expect(taps, 1);
  });

  testWidgets('CitroCard / CitroSolidCard 默认有雪帽并支持关闭', (tester) async {
    await tester.pumpWidget(
      _wrap(
        const Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            SizedBox(width: 200, child: CitroCard(child: Text('卡片'))),
            SizedBox(width: 200, child: CitroSolidCard(child: Text('实心卡'))),
          ],
        ),
      ),
    );
    expect(find.byType(WinterSnowCap), findsNWidgets(2));
    // 积雪只留薄薄一层：卡片雪冠厚度锁在默认薄雪规格，避免以后又被调厚。
    for (final cap in tester.widgetList<WinterSnowCap>(
      find.byType(WinterSnowCap),
    )) {
      expect(cap.thickness, kWinterSnowCapThickness);
    }
    expect(kWinterSnowCapThickness, lessThanOrEqualTo(6));

    await tester.pumpWidget(
      _wrap(
        const Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            SizedBox(
              width: 200,
              child: CitroCard(snowCap: false, child: Text('无雪卡')),
            ),
            SizedBox(
              width: 200,
              child: CitroSolidCard(snowCap: false, child: Text('无雪实心卡')),
            ),
          ],
        ),
      ),
    );
    expect(find.byType(WinterSnowCap), findsNothing);
  });

  testWidgets('底部 Tab 胶囊与 CICI 圆钮不积雪，收起动画不报错', (tester) async {
    await tester.pumpWidget(
      _wrap(
        SizedBox(
          width: 390,
          height: 90,
          child: CitroLiftedNav(
            index: 0,
            onChanged: (_) {},
            barWidth: 250,
            colors: CitroColors.light,
            activeColor: CitroColors.light.accentInk,
            inactiveColor: CitroColors.light.ink2,
            items: [
              CitroNavItem(
                label: '首页',
                icon: (context, color, size, underGlass) =>
                    Icon(Icons.home, size: size, color: color),
              ),
              CitroNavItem(
                label: '计划',
                icon: (context, color, size, underGlass) =>
                    Icon(Icons.calendar_today, size: size, color: color),
              ),
            ],
            action: const SizedBox(width: 54, height: 54),
            actionSize: 54,
          ),
        ),
      ),
    );
    await tester.pump();
    expect(find.byType(WinterSnowCap), findsNothing);

    citroNavVisible.value = false;
    await tester.pump(const Duration(milliseconds: 300));
    expect(tester.takeException(), isNull);
    citroNavVisible.value = true;
  });

  testWidgets('全局飘雪自动飘落、尊重减少动态设置且全程不挡点击', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    var buttonTaps = 0;
    await tester.pumpWidget(
      _wrap(
        Stack(
          children: [
            Positioned.fill(
              child: ElevatedButton(
                onPressed: () => buttonTaps++,
                child: const Text('底栏按钮'),
              ),
            ),
            const Positioned.fill(child: WinterSnowfallOverlay()),
          ],
        ),
      ),
    );
    await tester.pump();
    final overlayCustomPaint = find.descendant(
      of: find.byType(WinterSnowfallOverlay),
      matching: find.byType(CustomPaint),
    );
    final controller =
        (tester.widget<CustomPaint>(overlayCustomPaint).painter as dynamic)
                .progress
            as AnimationController;
    final v0 = controller.value;
    await tester.pump(const Duration(seconds: 2));
    expect(controller.value, isNot(v0));
    await tester.tap(find.text('底栏按钮'));
    expect(buttonTaps, 1);

    await tester.pumpWidget(
      _wrap(const WinterSnowfallOverlay(), disableAnimations: true),
    );
    await tester.pump();
    expect(controller.isAnimating, isFalse);
    final frozen = controller.value;
    await tester.pump(const Duration(seconds: 1));
    expect(controller.value, frozen);
    expect(tester.takeException(), isNull);
  });

  testWidgets('积雪随时间一点点线性增厚到满雪后停住，减少动态直接满雪', (tester) async {
    await tester.pumpWidget(
      _wrap(
        const SizedBox(
          width: 220,
          height: 80,
          child: WinterSnowCap(
            radius: 18,
            thickness: 10,
            duration: Duration(seconds: 20),
            forceAnimation: true,
          ),
        ),
      ),
    );
    await tester.pump();
    final st = tester.state<WinterSnowCapState>(find.byType(WinterSnowCap));
    final g0 = st.growth;
    expect(g0, closeTo(WinterSnowCapState.initialGrowth, 0.03));

    await tester.pump(const Duration(seconds: 10));
    final gMid = st.growth;
    expect(gMid, greaterThan(g0 + 0.35));
    expect(gMid, lessThan(0.7));

    await tester.pump(const Duration(seconds: 11));
    expect(st.growth, closeTo(1.0, 0.001));

    await tester.pump(const Duration(seconds: 15));
    expect(st.growth, closeTo(1.0, 0.001));

    await tester.pumpWidget(
      _wrap(
        const WinterSnowCap(radius: 18, thickness: 10),
        disableAnimations: true,
      ),
    );
    await tester.pump();
    expect(
      tester.state<WinterSnowCapState>(find.byType(WinterSnowCap)).growth,
      1.0,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('飘雪与雪帽只在四个主 Tab 路由展示，二级页面自动隐藏且不飘雪', (tester) async {
    addTearDown(() {
      WinterAtmosphereGate.setShellActive(true);
      WinterAtmosphereGate.updateForRoute('/home');
    });
    WinterAtmosphereGate.setShellActive(true);
    WinterAtmosphereGate.updateForRoute('/home');

    await tester.pumpWidget(
      _wrap(
        Column(
          children: [
            const SizedBox(
              width: 240,
              height: 90,
              child: CitroCard(child: SizedBox.expand()),
            ),
            const SizedBox(
              width: 400,
              height: 400,
              child: WinterSnowfallOverlay(),
            ),
          ],
        ),
      ),
    );
    await tester.pump();
    expect(find.byType(WinterSnowCap), findsOneWidget);
    expect(
      find.descendant(
        of: find.byType(WinterSnowfallOverlay),
        matching: find.byType(CustomPaint),
      ),
      findsOneWidget,
    );

    for (final route in [
      '/activity',
      '/activity?x=1',
      '/cook',
      '/me',
      '/gwinter',
    ]) {
      WinterAtmosphereGate.updateForRoute(route);
      await tester.pump();
      expect(find.byType(WinterSnowCap), findsNothing, reason: route);
      expect(
        find.descendant(
          of: find.byType(WinterSnowfallOverlay),
          matching: find.byType(CustomPaint),
        ),
        findsNothing,
        reason: route,
      );
    }

    for (final route in ['/home', '/plan', '/games', '/trash']) {
      WinterAtmosphereGate.updateForRoute(route);
      await tester.pump();
      expect(find.byType(WinterSnowCap), findsOneWidget, reason: route);
      expect(
        find.descendant(
          of: find.byType(WinterSnowfallOverlay),
          matching: find.byType(CustomPaint),
        ),
        findsOneWidget,
        reason: route,
      );
    }
    // 登录页 / 启动页不在 RootShell 内，即使路由名为 /home 也不挂雪冠。
    WinterAtmosphereGate.updateForRoute('/home');
    WinterAtmosphereGate.setShellActive(false);
    await tester.pump();
    expect(find.byType(WinterSnowCap), findsNothing);
    expect(
      find.descendant(
        of: find.byType(WinterSnowfallOverlay),
        matching: find.byType(CustomPaint),
      ),
      findsNothing,
    );
    WinterAtmosphereGate.setShellActive(true);
    await tester.pump();
    expect(find.byType(WinterSnowCap), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });
}
