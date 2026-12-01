// 2048 合并动效：滑动 / 合并 / 幽灵块清理 / 无效滑动抖动。
//   flutter test test/preview/g2048_motion_test.dart
import 'package:citro/games/game_random.dart';
import 'package:citro/games/game_ui.dart';
import 'package:citro/games/g2048.dart';
import 'package:citro/services/prefs.dart';
import 'package:citro/state/app_state.dart';
import 'package:citro/theme/app_theme.dart';
import 'package:citro/theme/tokens.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

Future<void> _loadFonts() async {
  Future<void> load(String family, List<String> paths) async {
    final loader = FontLoader(family);
    for (final p in paths) {
      loader.addFont(rootBundle.load(p));
    }
    await loader.load();
  }

  await load('RoundedCN', [
    'assets/fonts/rounded-400-app.ttf',
    'assets/fonts/rounded-400-app.ttf',
    'assets/fonts/rounded-700-app.ttf',
  ]);
  await load('XiaolaiMono', ['assets/fonts/mono-app.ttf']);
}

Widget _host(Widget child) => AppScope(
  state: AppState.instance,
  child: MaterialApp(
    debugShowCheckedModeBanner: false,
    theme: buildCitroTheme(CitroColors.light),
    home: child,
  ),
);

/// 当前棋盘上「方块 id → 格子下标」，用来判断一次滑动有没有真的移动方块。
Map<int, int> _indices(WidgetTester tester) {
  final view = tester.widget<Game2048View>(find.byType(Game2048View));
  return {
    for (final e in (view.tiles ?? const {}).entries) e.key: e.value.index,
  };
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(() async {
    await _loadFonts();
    SharedPreferences.setMockInitialValues({});
    await Prefs.init();
    AppState.instance
      ..gid = 'g2048-motion'
      ..guestName = '动效';
    GameScaffold.liveEnabled = false;
  });

  testWidgets('连续滑动 + 合并后棋盘保持一致', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(_host(const Game2048Page()));
    await tester.pump();

    final board = find.byType(GameScaffold);
    for (final d in const [
      Offset(-220, 0),
      Offset(220, 0),
      Offset(0, -220),
      Offset(0, 220),
      Offset(-220, 0),
      Offset(0, 220),
    ]) {
      await tester.drag(board, d);
      // 幽灵块清理（200ms）与飘分（720ms）都要跑完。
      await tester.pump(const Duration(milliseconds: 260));
    }
    await tester.pump(const Duration(milliseconds: 900));
    expect(tester.takeException(), isNull, reason: '连续滑动后棋盘状态应保持一致');
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('棋盘内竖滑移动方块，而不是滚动页面', (tester) async {
    // 窗口压到棋盘比可视区高：页面本来可以滚，正好复现「竖滑跟滚动抢手势」。
    tester.view.physicalSize = const Size(390, 420);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    GameRandom.debugSeed = 2048;
    addTearDown(() => GameRandom.debugSeed = null);
    await tester.pumpWidget(_host(const Game2048Page()));
    await tester.pump();

    final board = find.byKey(const ValueKey('g2048-board'));
    expect(board, findsOneWidget);
    final scrollable = tester.state<ScrollableState>(
      find.ancestor(of: board, matching: find.byType(Scrollable)).first,
    );
    expect(
      scrollable.position.maxScrollExtent,
      greaterThan(0),
      reason: '测试前提：棋盘区可滚动，否则测不出手势竞争',
    );

    final before = _indices(tester);
    await tester.drag(board, const Offset(0, -160));
    await tester.pump(const Duration(milliseconds: 260));
    expect(
      scrollable.position.pixels,
      0,
      reason: '在棋盘内竖滑不应把页面滚走',
    );
    var after = _indices(tester);
    if (after == before) {
      // 向上正好是无效移动（方块都在顶行）时，换向下滑验证。
      await tester.drag(board, const Offset(0, 160));
      await tester.pump(const Duration(milliseconds: 260));
      expect(scrollable.position.pixels, 0, reason: '在棋盘内竖滑不应把页面滚走');
      after = _indices(tester);
    }
    expect(after, isNot(equals(before)), reason: '竖滑应该移动方块');

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });
}
