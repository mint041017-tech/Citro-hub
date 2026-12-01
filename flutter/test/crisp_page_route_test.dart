import 'package:citro/theme/app_theme.dart';
import 'package:citro/theme/crisp_page_route.dart';
import 'package:citro/theme/tokens.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('iOS 上保留左缘滑动返回手势', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(
      MaterialApp(
        theme: buildCitroTheme(
          CitroColors.light,
        ).copyWith(platform: TargetPlatform.iOS),
        home: Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: TextButton(
                key: const ValueKey<String>('open'),
                onPressed: () => Navigator.of(context).push(
                  CitroCrispPageRoute<void>(
                    builder: (_) => const Scaffold(
                      body: Center(
                        child: SizedBox(
                          key: ValueKey<String>('target'),
                          width: 160,
                          height: 160,
                        ),
                      ),
                    ),
                  ),
                ),
                child: const Text('打开'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.byKey(const ValueKey<String>('open')));
    await tester.pumpAndSettle();

    final target = find.byKey(const ValueKey<String>('target'));
    final before = tester.getTopLeft(target).dx;

    // 从屏幕左缘往右拖：Cupertino 路由会跟手右移，自定义转场则会吞掉手势。
    final gesture = await tester.startGesture(const Offset(1, 420));
    await gesture.moveBy(const Offset(120, 0));
    await tester.pump();
    final after = tester.getTopLeft(target).dx;
    expect(after - before, greaterThan(40));

    await gesture.up();
    await tester.pumpAndSettle();
  });

  testWidgets('进场未完成时返回，透明度不会一帧闪灭', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    late BuildContext pushedContext;
    await tester.pumpWidget(
      MaterialApp(
        theme: buildCitroTheme(CitroColors.light),
        home: Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: TextButton(
                key: const ValueKey<String>('open'),
                onPressed: () => Navigator.of(context).push(
                  CitroCrispPageRoute<void>(
                    builder: (ctx) {
                      pushedContext = ctx;
                      return const Scaffold(
                        body: Center(
                          child: SizedBox(
                            key: ValueKey<String>('target'),
                            width: 160,
                            height: 160,
                          ),
                        ),
                      );
                    },
                  ),
                ),
                child: const Text('打开'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.byKey(const ValueKey<String>('open')));
    await tester.pump();
    // 进场 280ms 只走 120ms。
    await tester.pump(const Duration(milliseconds: 120));

    double pageOffset() {
      final translations = tester.widgetList<FractionalTranslation>(
        find.ancestor(
          of: find.byKey(const ValueKey<String>('target')),
          matching: find.byType(FractionalTranslation),
        ),
      );
      return translations.map((widget) => widget.translation.dx).first;
    }

    final before = pageOffset();
    expect(before, greaterThan(0));

    Navigator.of(pushedContext).pop();
    await tester.pump();
    // 返回时仍在同一条位移曲线上，不应闪成整页透明度跳变。
    expect(find.byKey(const ValueKey<String>('target')), findsOneWidget);
    expect(pageOffset(), isNot(0));
    expect(tester.takeException(), isNull);

    await tester.pumpAndSettle();
  });
}
