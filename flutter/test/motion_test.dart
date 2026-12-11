import 'package:citro/services/prefs.dart';
import 'package:citro/state/app_state.dart';
import 'package:citro/theme/app_theme.dart';
import 'package:citro/theme/motion.dart';
import 'package:citro/theme/tokens.dart';
import 'package:citro/widgets/motion_widgets.dart';
import 'package:citro/widgets/glass_tab_bar.dart';
import 'package:citro/widgets/tab_bar.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUpAll(() async {
    SharedPreferences.setMockInitialValues({});
    await Prefs.init();
    AppState.instance
      ..gid = 'motion-test'
      ..guestName = '动效测试';
  });

  Widget host(Widget child, {bool reduce = false}) => AppScope(
    state: AppState.instance,
    child: MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: buildCitroTheme(CitroColors.light),
      builder: (context, inner) => MediaQuery(
        data: MediaQuery.of(context).copyWith(disableAnimations: reduce),
        child: inner ?? const SizedBox.shrink(),
      ),
      home: Scaffold(body: SizedBox(width: 390, height: 844, child: child)),
    ),
  );

  testWidgets('stagger settles to the final state without leftover opacity', (
    tester,
  ) async {
    await tester.pumpWidget(
      host(const CitroStagger(children: [Text('一'), Text('二'), Text('三')])),
    );
    await tester.pump();
    expect(find.text('一'), findsOneWidget);
    expect(find.text('三'), findsOneWidget);

    await tester.pump(const Duration(milliseconds: 400));
    // 动画结束后不再包 Opacity，列表项回到普通渲染路径。
    expect(find.byType(Opacity), findsNothing);
  });

  testWidgets('reduced motion shows content immediately', (tester) async {
    await tester.pumpWidget(
      host(const CitroStagger(children: [Text('一'), Text('二')]), reduce: true),
    );
    await tester.pump();
    expect(find.byType(Opacity), findsNothing);
  });

  testWidgets('tab bar exposes four tabs and the CICI entry', (tester) async {
    var index = 0;
    await tester.pumpWidget(
      host(
        StatefulBuilder(
          builder: (context, setter) {
            return Stack(
              children: [
                CitroTabBar(
                  index: index,
                  onChanged: (i) => setter(() => index = i),
                  onCiciTap: () {},
                ),
              ],
            );
          },
        ),
      ),
    );
    await tester.pump();

    // 四格目的地 + CICI 头像按钮，全部通过 Semantics 暴露。
    // 抬起镜片式的导航条把每一格画两遍（镜片内 / 镜片外），标签会命中两个。
    for (final label in ['首页', '计划', '游戏', '社区', 'CICI 智能助手']) {
      expect(
        find.bySemanticsLabel(label),
        findsAtLeastNWidgets(1),
        reason: label,
      );
    }

    await tester.tap(find.bySemanticsLabel('计划').first);
    await tester.pump();
    expect(index, 1);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });

  testWidgets('sheet motion is shared and honours reduced motion', (
    tester,
  ) async {
    late AnimationStyle style;
    late AnimationStyle reducedStyle;
    await tester.pumpWidget(
      host(
        Builder(
          builder: (context) {
            style = CitroMotion.sheetStyle(context);
            return const SizedBox.shrink();
          },
        ),
      ),
    );
    expect(style.curve, CitroMotion.drawer);
    expect(style.duration, CitroMotion.sheet);
    expect(style.reverseCurve, CitroMotion.exit);
    expect(style.reverseDuration, CitroMotion.sheetReverse);

    await tester.pumpWidget(
      host(
        Builder(
          builder: (context) {
            reducedStyle = CitroMotion.sheetStyle(context);
            return const SizedBox.shrink();
          },
        ),
        reduce: true,
      ),
    );
    expect(reducedStyle.duration, Duration.zero);
    expect(reducedStyle.reverseDuration, Duration.zero);
  });

  testWidgets('tab switching duration is shorter on desktop-like targets', (
    tester,
  ) async {
    expect(CitroMotion.tab.inMilliseconds, lessThanOrEqualTo(300));
    expect(
      CitroMotion.tabDesktop.inMilliseconds,
      lessThan(CitroMotion.tab.inMilliseconds),
    );
    expect(
      CitroMotion.modalReverse.inMilliseconds,
      lessThan(CitroMotion.modal.inMilliseconds),
    );
    expect(
      CitroMotion.pageTouchReverse.inMilliseconds,
      lessThan(CitroMotion.pageTouch.inMilliseconds),
    );
  });

  testWidgets('玻璃 Tab 栏未读角标是正圆', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        theme: buildCitroTheme(CitroColors.light),
        home: Scaffold(
          // GlassTabBar 内部用了 Positioned，得挂在 Stack 里。
          body: Stack(
            children: [
              GlassTabBar(
                tabs: const [
                  GlassTab(label: '首页', badge: 5),
                  GlassTab(label: '社区', badge: 12),
                  GlassTab(label: '消息', badge: 999),
                ],
                index: 0,
                onChanged: (_) {},
              ),
            ],
          ),
        ),
      ),
    );
    await tester.pump();

    for (final n in const [5, 12, 999]) {
      final label = n > 99 ? '99+' : '$n';
      final text = find.text(label);
      // 镜片内 / 镜片外两层各画一遍角标。
      expect(text, findsAtLeastNWidgets(1), reason: '角标文字 $label 应存在');
      Container? box;
      text.evaluate().first.visitAncestorElements((e) {
        final w = e.widget;
        if (w is Container && w.decoration is BoxDecoration) {
          box = w;
          return false;
        }
        return true;
      });
      expect(box, isNotNull, reason: '$label 应包在 Container 里');
      final d = box!.decoration as BoxDecoration;
      expect(d.shape, BoxShape.circle, reason: '$label 的角标应是正圆');
      expect(
        box!.constraints?.maxWidth,
        box!.constraints?.maxHeight,
        reason: '$label 的角标宽高应相等（正圆的前提）',
      );
    }
  });
}
