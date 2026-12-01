import 'package:citro/state/app_state.dart';
import 'package:citro/theme/ambient_palette.dart';
import 'package:citro/theme/app_theme.dart';
import 'package:citro/widgets/tab_bar.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:liquid_glass_widgets/liquid_glass_widgets.dart';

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
      // tab 栏现在只保留纯色滑动胶囊，不再绘制玻璃镜片。
      expect(find.byType(AnimatedGlassIndicator), findsNothing);
    });
  }
}

void _noop(int index) {}

void _noopTap() {}
