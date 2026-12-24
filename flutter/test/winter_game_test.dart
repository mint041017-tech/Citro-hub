import 'dart:async';
import 'dart:io';

import 'package:citro/games/game_identity.dart';
import 'package:citro/games/game_registry.dart';
import 'package:citro/games/game_ui.dart';
import 'package:citro/games/winter_web.dart';
import 'package:citro/games/winter_web_shell.dart';
import 'package:citro/pages/games_page.dart';
import 'package:citro/routes.dart';
import 'package:citro/services/prefs.dart';
import 'package:citro/state/app_state.dart';
import 'package:citro/theme/app_theme.dart';
import 'package:citro/theme/tokens.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

Widget _host(Widget child) => AppScope(
  state: AppState.instance,
  child: MaterialApp(
    debugShowCheckedModeBanner: false,
    theme: buildCitroTheme(CitroColors.light),
    home: child,
  ),
);

double _contrast(Color a, Color b) {
  final la = a.computeLuminance();
  final lb = b.computeLuminance();
  final light = la > lb ? la : lb;
  final dark = la > lb ? lb : la;
  return (light + 0.05) / (dark + 0.05);
}

void main() {
  setUpAll(() async {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    await Prefs.init();
    GameScaffold.liveEnabled = false;
  });

  tearDownAll(() {
    GameScaffold.liveEnabled = true;
  });

  test('极夜拾光身份色与封面注册完整，对比度达标', () {
    final id = identityOf('gwinter');
    expect(id.title, '极夜拾光');
    expect(id.tag, '冬夜');
    expect(_contrast(id.onPrimary, id.primary), greaterThanOrEqualTo(4.5));
    expect(_contrast(id.deep, id.soft), greaterThanOrEqualTo(4.5));
    expect(kGameCards.where((c) => c.key == 'gwinter'), hasLength(1));
  });

  test('棋盘尺寸折算平滑且边界合法，分榜 key 与服务端一致', () {
    expect(WinterBoardMetrics.rankKeyForMode('story'), 'winter:story');
    expect(WinterBoardMetrics.rankKeyForMode('endless'), 'winter:endless');
    final phone = WinterBoardMetrics.boardSizeFor(
      maxWidth: 358,
      maxHeight: WinterBoardMetrics.stageHeightBudget(const Size(390, 844)),
      fillHeight: false,
    );
    final desktop = WinterBoardMetrics.boardSizeFor(
      maxWidth: 1200,
      maxHeight: WinterBoardMetrics.stageHeightBudget(const Size(1920, 935)),
      fillHeight: true,
    );
    expect(phone.width, 358);
    expect(desktop.width, greaterThan(phone.width));
    expect(desktop.height, greaterThan(phone.height));
    expect(phone.height, greaterThanOrEqualTo(500));
    for (final w in [0.0, 280.0, 450.0, 540.0, 560.0, 760.0, 1200.0]) {
      final s = WinterBoardMetrics.boardSizeFor(maxWidth: w);
      expect(s.width, inInclusiveRange(0, WinterBoardMetrics.maxBoardWidth));
      expect(s.height, inInclusiveRange(0, WinterBoardMetrics.maxBoardHeight));
      expect(s.isFinite, isTrue);
    }
    final capped = WinterBoardMetrics.boardSizeFor(
      maxWidth: 800,
      maxHeight: 400,
    );
    expect(capped.height, lessThanOrEqualTo(400));
  });

  test('pubspec 资产可用，原生内联 HTML 完整替换全部脚本与样式', () async {
    final fromBundle = await rootBundle.loadString('assets/gwinter/index.html');
    expect(fromBundle, contains('极夜拾光'));
    expect(fromBundle, contains('js/enemy-models.js'));

    final index = await File('assets/gwinter/index.html').readAsString();
    final css = await File('assets/gwinter/styles.css').readAsString();
    var loaded = 0;
    final html = await assembleWinterInlineHtml(
      indexHtml: index,
      css: css,
      loadScript: (path) async {
        loaded++;
        return File(path).readAsString();
      },
    );
    expect(loaded, 9);
    expect(RegExp(r'<script\b').allMatches(html).length, 11);
    expect(RegExp(r'<script[^>]+\bsrc=').hasMatch(html), isFalse);
    expect(html, contains('window.__citroWinterCommand'));
    expect(html, contains('citroLiveState'));
    expect(html, contains('id="endCloudNote"'));
    expect(html.contains('href="styles.css'), isFalse);
  });

  testWidgets('GameWinterPage 使用标准 GameScaffold 外壳并支持分模式切换', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(_host(const GameWinterPage()));
    await tester.pump();
    expect(tester.takeException(), isNull);

    final scaffold = tester.widget<GameScaffold>(find.byType(GameScaffold));
    expect(scaffold.gameKey, 'gwinter');
    expect(scaffold.rankGame, 'winter');
    expect(scaffold.rankInitial, 'story');
    expect(scaffold.rankDifficulties.map((e) => e.$1), ['story', 'endless']);
    expect(scaffold.showLive, isTrue);
    expect(find.text('极夜拾光'), findsWidgets);
    expect(find.text('分数'), findsWidgets);

    await tester.tap(find.text('无尽雪原').first);
    await tester.pump();
    final switched = tester.widget<GameScaffold>(find.byType(GameScaffold));
    expect(switched.rankInitial, 'endless');
    expect(tester.takeException(), isNull);
  });

  testWidgets('桌面横屏外壳带侧栏榜单且无溢出', (tester) async {
    tester.view.physicalSize = const Size(1440, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(_host(const GameWinterPage()));
    await tester.pump();
    expect(tester.takeException(), isNull);
    expect(find.byType(GameScaffold), findsOneWidget);
  });

  testWidgets('成绩提交去重、模式分榜与本地最高分持久化', (tester) async {
    await tester.pumpWidget(_host(const GameWinterPage()));
    await tester.pump();
    final dynamic shell = tester.state(find.byType(GameWinterPage));

    final calls = <String>[];
    final gate = Completer<void>();
    final future1 = shell.submitWinterScore(
      {'mode': 'endless', 'score': 4321},
      scoreSubmitter: (game, score) async {
        calls.add('$game:$score');
        await gate.future;
        return {'ok': true, 'best': score, 'rank': 2, 'improved': true};
      },
    ) as Future<Map<String, Object?>>;
    await tester.pump();
    final second = await (shell.submitWinterScore(
      {'mode': 'endless', 'score': 1000},
      scoreSubmitter: (game, score) async => {'ok': true},
    ) as Future<Map<String, Object?>>);
    expect(second['busy'], isTrue);

    gate.complete();
    final first = await future1;
    expect(first['ok'], isTrue);
    expect(first['rank'], 2);
    expect(calls, ['winter:endless:4321']);
    expect(shell.winterBest, 4321);

    final empty = await (shell.submitWinterScore(
      {'mode': 'story', 'score': 0},
      scoreSubmitter: (game, score) async {
        calls.add('should-not-run');
        return {'ok': true};
      },
    ) as Future<Map<String, Object?>>);
    expect(empty['empty'], isTrue);

    // 真实 submitScore 在离线测试环境失败也不丢本地最高分
    final offline = await AppState.instance.submitScore('winter:story', 3210);
    expect(offline['ok'], isFalse);
    expect(AppState.instance.localBest('winter:story'), 3210);
  });

  test('gwinter 路由规范化与页面对应正确', () {
    expect(CitroRoutes.normalize('/gwinter'), '/gwinter');
    expect(CitroRoutes.normalize('#/gwinter'), '/gwinter');
    expect(CitroRoutes.pageFor('/gwinter'), isNotNull);
  });

  testWidgets('游戏中心休闲分组出现极夜拾光卡片', (tester) async {
    tester.view.physicalSize = const Size(430, 932);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(_host(const GamesPage()));
    await tester.pump(const Duration(milliseconds: 450));
    expect(tester.takeException(), isNull);
    expect(find.text('极夜拾光'), findsOneWidget);
  });
}
