import 'package:citro/services/winter_shake_service.dart';
import 'package:citro/state/app_state.dart';
import 'package:citro/theme/app_theme.dart';
import 'package:citro/theme/tokens.dart';
import 'package:citro/widgets/winter_atmosphere.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('ShakeDetector 摇晃识别', () {
    test('静止与慢速走动不触发，急促往返摇晃触发并遵守冷却', () {
      final d = ShakeDetector(peakDelta: 8.5, cooldownMs: 1400, windowMs: 460);
      var ts = 1000.0;
      // 静止带重力约 9.8，轻微噪声 < 2
      for (var i = 0; i < 30; i++) {
        ts += 20;
        expect(d.feed([0, 0, 9.8 + (i.isEven ? 0.5 : -0.5), ts]), isFalse);
      }
      // 行走小幅度 < 4
      for (var i = 0; i < 20; i++) {
        ts += 20;
        expect(d.feed([i.isEven ? 2.0 : -2.0, 0, 9.8, ts]), isFalse);
      }

      bool triggered = false;
      // 一次来回晃动：几个大差分峰值
      for (final dx in [35.0, -35.0, 35.0]) {
        ts += 35;
        if (d.feed([dx, 0, 9.8, ts])) triggered = true;
      }
      expect(triggered, isTrue);

      // 冷却期内再晃不连发
      var immediateAgain = false;
      for (final dx in [-35.0, 35.0, -35.0]) {
        ts += 35;
        if (d.feed([dx, 0, 9.8, ts])) immediateAgain = true;
      }
      expect(immediateAgain, isFalse);

      // 冷却结束后重新可以触发
      ts += 1500;
      d.feed([0, 0, 9.8, ts]);
      var afterCooldown = false;
      for (final dx in [35.0, -35.0]) {
        ts += 35;
        if (d.feed([dx, 0, 9.8, ts])) afterCooldown = true;
      }
      expect(afterCooldown, isTrue);
    });

    test('断流 / 非法数值安全忽略', () {
      final d = ShakeDetector();
      expect(d.feed([double.nan, 0, 0, 1]), isFalse);
      expect(d.feed([1]), isFalse);
      d.feed([0, 0, 9.8, 1000]);
      expect(d.feed([30, 0, 9.8, 30000]), isFalse); // 后台大间隔不算
    });
  });

  testWidgets('全局摇晃信号让所有雪帽抖落积雪并在之后重新累积', (tester) async {
    await tester.pumpWidget(
      AppScope(
        state: AppState.instance,
        child: MaterialApp(
          theme: buildCitroTheme(CitroColors.light),
          home: MediaQuery(
            data: const MediaQueryData(
              size: Size(390, 844),
              disableAnimations: false,
            ),
            child: const Center(
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  SizedBox(
                    width: 120,
                    child: WinterSnowCap(
                      radius: 18,
                      thickness: 10,
                      forceAnimation: true,
                    ),
                  ),
                  SizedBox(width: 16),
                  SizedBox(
                    width: 120,
                    child: WinterSnowCap(
                      radius: 18,
                      thickness: 10,
                      seed: 3,
                      forceAnimation: true,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(seconds: 6));
    final caps = find.byType(WinterSnowCap);
    final st1 = tester.state<WinterSnowCapState>(caps.at(0));
    final st2 = tester.state<WinterSnowCapState>(caps.at(1));
    final before1 = st1.growth;
    expect(before1, greaterThan(0.2));

    WinterShakeService.instance.trigger();
    await tester.pump(); // Ticker 首帧登记起始时刻
    await tester.pump(const Duration(milliseconds: 320)); // 碎裂抖落中
    expect(st1.growth, lessThan(before1 * 0.45));
    expect(st2.growth, lessThan(before1 * 0.45));
    expect(tester.takeException(), isNull);

    await tester.pump(const Duration(milliseconds: 700)); // 抖落完成，开始重新累积
    await tester.pump(const Duration(seconds: 4)); // 再积 4 秒
    final regrown = st1.growth;
    expect(regrown, greaterThan(0.12));
    expect(regrown, lessThan(0.6)); // 还没回到满雪，确实在一点点重积
    expect(tester.takeException(), isNull);
  });
}
