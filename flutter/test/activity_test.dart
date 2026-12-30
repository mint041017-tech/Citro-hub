import 'dart:convert';

import 'package:citro/activity/activity_card.dart';
import 'package:citro/activity/activity_model.dart';
import 'package:citro/activity/activity_page.dart';
import 'package:citro/activity/activity_service.dart';
import 'package:citro/services/prefs.dart';
import 'package:citro/theme/app_theme.dart';
import 'package:citro/theme/tokens.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

Map<String, Object?> _sampleJson({
  String version = 'v2',
  String title = '元宵灯会季',
  String mode = 'native',
  String url = '',
}) => {
  'version': version,
  'tag': '元宵限定',
  'title': title,
  'subtitle': '猜灯谜、逛灯会，领限定灯笼卡面',
  'startAt': '2026-12-20T00:00:00',
  'endAt': '2026-12-31T00:00:00',
  'mode': mode,
  'url': url,
  'route': '/gwinter',
  'ctaText': '立即逛灯会',
  'accentHex': '#B8432A',
  'softHex': '#FCE9E3',
  'emoji': '🏮',
  'highlights': [
    {'title': '每日灯谜', 'desc': '答对三题得抽奖机会', 'badge': '福利'},
  ],
  'rules': ['每人每日限参与一次', '奖品自动发到账号'],
};

Widget _wrap(
  Widget child, {
  NavigatorObserver? observer,
  ActivityService? service,
}) => MaterialApp(
  theme: buildCitroTheme(CitroColors.light),
  home: Scaffold(body: Center(child: child)),
  navigatorObservers: observer == null ? const [] : [observer],
  onGenerateRoute: (settings) {
    if (settings.name == '/activity') {
      final args = settings.arguments;
      final key = args is Map && args['key'] is String
          ? args['key'] as String
          : null;
      return MaterialPageRoute<void>(
        settings: settings,
        builder: (_) => ActivityPage(initialKey: key, service: service),
      );
    }
    return MaterialPageRoute<void>(
      settings: settings,
      builder: (_) => const SizedBox.shrink(),
    );
  },
);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('ActivityManifest 热更新模型', () {
    test('解析远程 JSON 并计算阶段与倒计时', () {
      final m = ActivityManifest.fromJson(_sampleJson());
      expect(m.title, '元宵灯会季');
      expect(m.tag, '元宵限定');
      expect(m.ctaText, '立即逛灯会');
      expect(m.highlights.single.badge, '福利');
      expect(m.rules.length, 2);
      final mid = DateTime(2026, 12, 25, 12);
      expect(m.phaseAt(mid), ActivityPhase.live);
      expect(m.countdownAt(mid), '进行中 · 剩 5 天');
      expect(m.phaseAt(DateTime(2026, 12, 1)), ActivityPhase.upcoming);
      expect(m.phaseAt(DateTime(2027, 1, 1)), ActivityPhase.ended);
      expect(m.statusLabelAt(mid), '进行中');
      expect(m.accentColor, const Color(0xFFB8432A));
    });

    test('内置兜底清单含两个独立 key 的冬日活动，forKey 可寻址并回退主推', () {
      final m = ActivityManifest.fallback;
      expect(m.key, 'card');
      expect(m.title, '圣诞手札');
      expect(m.mode, 'web');
      expect(m.url, 'https://citro.cn/activity/xmas-card/');
      expect(m.otherActivities.single.key, 'tree');
      expect(m.otherActivities.single.title, '共享圣诞树');
      expect(m.otherActivities.single.url, 'https://citro.cn/activity/xmas/');
      expect(m.forKey('tree').title, '共享圣诞树');
      expect(m.forKey('tree').key, 'tree');
      expect(m.forKey('card').title, '圣诞手札');
      expect(m.forKey('unknown').title, '圣诞手札');
      expect(m.forKey(null).title, '圣诞手札');
    });

    test('activities 子活动数组解析并跳过缺标题的坏项', () {
      final m = ActivityManifest.fromJson({
        'title': '圣诞贺卡',
        'mode': 'web',
        'url': 'https://citro.cn/activity/xmas-card/',
        'activities': [
          {
            'title': '共享圣诞树',
            'mode': 'web',
            'url': 'https://citro.cn/activity/xmas/',
          },
          {'tag': '坏项无标题'},
          'not-a-map',
        ],
      });
      expect(m.otherActivities.length, 1);
      expect(m.otherActivities.first.title, '共享圣诞树');
      expect(m.otherActivities.first.mode, 'web');
    });

    testWidgets('活动大厅展示两张活动卡片，点击分别进入且无切换胶囊，返回先回大厅', (tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      SharedPreferences.setMockInitialValues(<String, Object>{});
      await Prefs.init();
      final base = ActivityManifest.fromJson(
        _sampleJson(title: '圣诞手札')
            .map((k, v) => MapEntry(k, k == 'mode' ? 'native' : v)),
      );
      final withItems = ActivityManifest(
        version: base.version,
        key: 'card',
        title: base.title,
        subtitle: base.subtitle,
        mode: 'native',
        highlights: base.highlights,
        otherActivities: [
          ActivityManifest(
            version: 'tab2',
            key: 'tree',
            title: '共享圣诞树',
            subtitle: '一起挂照片装饰圣诞树',
            mode: 'native',
            highlights: const [ActivityHighlight(title: 'B专属亮点')],
          ),
        ],
      );
      final service = ActivityService(
        loadCache: false,
        client: MockClient((_) async => http.Response('{}', 500)),
      )..applyForTest(withItems);

      await tester.pumpWidget(
        MaterialApp(
          theme: buildCitroTheme(CitroColors.light),
          home: ActivityPage(service: service),
        ),
      );
      await tester.pumpAndSettle();
      // 大厅：两张活动卡片都展示，不直接渲染活动亮点，也没有顶部切换胶囊
      expect(find.text('圣诞手札'), findsOneWidget);
      expect(find.text('共享圣诞树'), findsOneWidget);
      expect(find.text('每日灯谜'), findsNothing);
      expect(find.text('B专属亮点'), findsNothing);
      expect(find.textContaining('❄️ '), findsNothing);

      // 点圣诞树卡片进入树活动
      await tester.tap(find.text('共享圣诞树'));
      await tester.pumpAndSettle();
      expect(find.text('B专属亮点'), findsOneWidget);
      expect(find.text('每日灯谜'), findsNothing);

      // 返回键先回活动大厅
      await tester.tap(find.byIcon(Icons.arrow_back_rounded));
      await tester.pumpAndSettle();
      expect(find.text('每日灯谜'), findsNothing);
      expect(find.text('B专属亮点'), findsNothing);

      // 从大厅点圣诞手札卡片进入手札活动
      await tester.tap(find.text('圣诞手札'));
      await tester.pumpAndSettle();
      expect(find.text('每日灯谜'), findsOneWidget);
      expect(find.text('B专属亮点'), findsNothing);
      expect(tester.takeException(), isNull);

      await tester.pumpWidget(const SizedBox.shrink());
      service.dispose();
    });

    testWidgets('活动大厅深色模式卡片使用深色底且文字对比达标', (tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      SharedPreferences.setMockInitialValues(<String, Object>{});
      await Prefs.init();
      final base = ActivityManifest.fromJson(_sampleJson());
      final withItems = ActivityManifest(
        version: base.version,
        key: 'card',
        title: '2027 许愿空间',
        tag: '跨年许愿',
        subtitle: '折一颗星许下新年愿望',
        mode: 'web',
        url: 'https://citro.cn/activity/newyear/',
        accentHex: '#C8432A',
        softHex: '#FCEBE6',
        ctaText: '去许个愿',
        otherActivities: [
          const ActivityManifest(
            version: 'tab2',
            key: 'tree',
            tag: '共挂装饰',
            title: '共享圣诞树',
            subtitle: '一起挂照片装饰圣诞树',
            mode: 'native',
            accentHex: '#2E6F73',
            softHex: '#E4F2F0',
          ),
        ],
      );
      final service = ActivityService(
        loadCache: false,
        client: MockClient((_) async => http.Response('{}', 500)),
      )..applyForTest(withItems);

      await tester.pumpWidget(
        MaterialApp(
          theme: buildCitroTheme(CitroColors.darkColors),
          home: ActivityPage(service: service),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('活动大厅'), findsOneWidget);
      expect(find.text('冬日活动'), findsNothing);
      expect(find.textContaining('共 2 个活动'), findsOneWidget);
      expect(find.text('2027 许愿空间'), findsOneWidget);
      expect(find.text('共享圣诞树'), findsOneWidget);

      double contrast(Color fg, Color bg) {
        final l1 = fg.computeLuminance();
        final l2 = bg.computeLuminance();
        final hi = l1 > l2 ? l1 : l2;
        final lo = l1 > l2 ? l2 : l1;
        return (hi + .05) / (lo + .05);
      }

      final c = tester.element(find.text('2027 许愿空间')).c;
      expect(c.dark, isTrue);
      final inks = find.byWidgetPredicate((w) {
        return w is Ink &&
            w.decoration is BoxDecoration &&
            (w.decoration as BoxDecoration).gradient != null;
      });
      expect(inks, findsNWidgets(2));
      for (final e in inks.evaluate()) {
        final ink = e.widget as Ink;
        final gradient =
            (ink.decoration as BoxDecoration).gradient as LinearGradient;
        for (final bg in gradient.colors) {
          expect(bg.computeLuminance(), lessThan(.12));
          expect(contrast(c.ink, bg), greaterThanOrEqualTo(4.5));
          expect(contrast(c.inkSoft, bg), greaterThanOrEqualTo(4.5));
        }
      }
      for (final tag in ['跨年许愿', '共挂装饰']) {
        final tagColor =
            tester.widget<Text>(find.text(tag)).style?.color ?? c.ink;
        expect(tagColor.computeLuminance(), greaterThan(.25));
      }

      await tester.pumpWidget(const SizedBox.shrink());
      service.dispose();
    });

    testWidgets('带 initialKey 直达指定活动而不显示大厅', (tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      SharedPreferences.setMockInitialValues(<String, Object>{});
      await Prefs.init();
      final service =
          ActivityService(
            loadCache: false,
            client: MockClient((_) async => http.Response('{}', 500)),
          )..applyForTest(
            ActivityManifest(
              version: 'v1',
              key: 'card',
              title: '圣诞手札',
              mode: 'native',
              highlights: const [ActivityHighlight(title: '手札亮点')],
              otherActivities: const [
                ActivityManifest(
                  version: 'v2',
                  key: 'tree',
                  title: '共享圣诞树',
                  mode: 'native',
                  highlights: [ActivityHighlight(title: 'B专属亮点')],
                ),
              ],
            ),
          );

      await tester.pumpWidget(
        MaterialApp(
          theme: buildCitroTheme(CitroColors.light),
          home: ActivityPage(initialKey: 'tree', service: service),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('B专属亮点'), findsOneWidget);
      expect(find.text('手札亮点'), findsNothing);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
      service.dispose();
    });

    test('带时区的起止时间按设备本地时区格式化', () {
      final s = DateTime.parse('2026-12-20T00:00:00+08:00');
      final text = formatActivityRange(s, null);
      final local = s.toLocal();
      expect(text, contains('${local.hour.toString().padLeft(2, '0')}:00'));
    });

    test('缺少 title 或坏结构时抛 FormatException 拒绝覆盖当前活动', () async {
      expect(
        () => ActivityManifest.fromJson({'tag': '没有标题'}),
        throwsFormatException,
      );
      final badListService = ActivityService(
        loadCache: false,
        client: MockClient((_) async => http.Response('[]', 200)),
      );
      await expectLater(
        badListService.refresh(force: true),
        completion(isFalse),
      );
      badListService.dispose();
    });
  });

  group('ActivityService 云端拉取与缓存', () {
    test('拉取远程 JSON 更新清单、带防缓存参数并写入本机缓存', () async {
      SharedPreferences.setMockInitialValues(<String, Object>{});
      await Prefs.init();
      var calls = 0;
      Uri? lastUri;
      final client = MockClient((req) async {
        calls++;
        lastUri = req.url;
        expect(
          req.headers.keys.map((k) => k.toLowerCase()),
          isNot(contains('cache-control')),
          reason: '跨域拉静态 JSON 不能带自定义头触发预检',
        );
        return http.Response.bytes(
          utf8.encode(jsonEncode(_sampleJson(title: '圣诞星愿'))),
          200,
          headers: {'content-type': 'application/json'},
        );
      });
      final service = ActivityService(
        client: client,
        manifestUrl: 'https://obs.citro.cn/activity/current.json?env=prod',
        loadCache: false,
      );
      expect(service.manifest.title, isNot('圣诞星愿'));

      expect(await service.refresh(), isTrue);
      expect(calls, 1);
      expect(lastUri!.queryParameters['env'], 'prod');
      expect(lastUri!.queryParameters['_cb'], isNotNull);
      expect(service.manifest.title, '圣诞星愿');
      expect(service.usingRemote, isTrue);
      expect(Prefs.getString(PrefKeys.activityManifestCache), contains('圣诞星愿'));

      // 60 秒节流窗口内普通 refresh 不重复打网络；force 强制刷新。
      expect(await service.refresh(), isFalse);
      expect(calls, 1);
      expect(await service.refresh(force: true), isTrue);
      expect(calls, 2);

      // 新建实例能从缓存恢复最新活动，断网也有上次内容。
      final restored = ActivityService(
        client: MockClient((_) async => throw Exception('offline')),
        loadCache: true,
      );
      expect(restored.manifest.title, '圣诞星愿');
      service.dispose();
      restored.dispose();
    });

    test('远程 500 或非法 JSON 时保留原清单', () async {
      SharedPreferences.setMockInitialValues(<String, Object>{});
      await Prefs.init();
      final client = MockClient((_) async => http.Response('服务器开小差', 500));
      final service = ActivityService(client: client, loadCache: false);
      final before = service.manifest.title;
      expect(await service.refresh(force: true), isFalse);
      expect(service.manifest.title, before);

      final badClient = MockClient(
        (_) async => http.Response(jsonEncode({'title': '   '}), 200),
      );
      final badService = ActivityService(client: badClient, loadCache: false);
      expect(await badService.refresh(force: true), isFalse);
      expect(badService.manifest.title, before);
      service.dispose();
      badService.dispose();
    });
  });

  group('ActivityCard / ActivityPage 交互', () {
    testWidgets('活动卡片展示远程角标与标题，点击打开全屏活动页并强刷', (tester) async {
      SharedPreferences.setMockInitialValues(<String, Object>{});
      await Prefs.init();
      var calls = 0;
      final service = ActivityService(
        loadCache: false,
        client: MockClient((_) async {
          calls++;
          return http.Response.bytes(
            utf8.encode(jsonEncode(_sampleJson(title: '冬日热红酒节'))),
            200,
          );
        }),
      )..applyForTest(ActivityManifest.fromJson(_sampleJson(title: '冬日热红酒节')));

      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);

      await tester.pumpWidget(
        _wrap(
          SizedBox(
            width: 170,
            height: 114,
            child: ActivityCard(service: service),
          ),
          service: service,
        ),
      );
      await tester.pump();
      expect(find.text('冬日热红酒节'), findsOneWidget);
      expect(find.text('元宵限定'), findsOneWidget);

      await tester.tap(find.byType(ActivityCard));
      await tester.pumpAndSettle();
      expect(find.byType(ActivityPage), findsOneWidget);
      expect(find.text('猜灯谜、逛灯会，领限定灯笼卡面'), findsOneWidget);
      expect(find.text('活动亮点'), findsOneWidget);
      expect(find.text('活动规则'), findsOneWidget);
      expect(find.text('立即逛灯会'), findsOneWidget);
      expect(calls, greaterThanOrEqualTo(1));

      await tester.pumpWidget(const SizedBox.shrink());
      service.dispose();
    });

    testWidgets('首页单张活动卡点击进入活动大厅，大厅再分两个活动卡片', (tester) async {
      SharedPreferences.setMockInitialValues(<String, Object>{});
      await Prefs.init();
      final card = ActivityManifest.fromJson(
        _sampleJson(title: '圣诞手札')
            .map((k, v) => MapEntry(k, k == 'mode' ? 'native' : v)),
      );
      final service =
          ActivityService(
            loadCache: false,
            client: MockClient((_) async => http.Response('{}', 500)),
          )..applyForTest(
            ActivityManifest(
              version: card.version,
              key: 'card',
              title: card.title,
              subtitle: card.subtitle,
              mode: 'native',
              highlights: card.highlights,
              otherActivities: const [
                ActivityManifest(
                  version: 't1',
                  key: 'tree',
                  title: '共享圣诞树',
                  mode: 'native',
                  highlights: [ActivityHighlight(title: '树亮点')],
                ),
              ],
            ),
          );
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);

      await tester.pumpWidget(
        _wrap(
          const SizedBox(width: 170, height: 114, child: ActivityCard()),
          service: service,
        ),
      );
      await tester.pump();
      expect(find.byType(ActivityCard), findsOneWidget);

      await tester.tap(find.byType(ActivityCard));
      await tester.pumpAndSettle();
      expect(find.byType(ActivityPage), findsOneWidget);
      expect(find.text('共享圣诞树'), findsOneWidget);
      expect(find.text('每日灯谜'), findsNothing);

      await tester.tap(find.text('共享圣诞树'));
      await tester.pumpAndSettle();
      expect(find.text('树亮点'), findsOneWidget);
      expect(find.text('每日灯谜'), findsNothing);

      await tester.pumpWidget(const SizedBox.shrink());
      service.dispose();
    });

    testWidgets('native 模式活动页 CTA 跳转配置的内部路由', (tester) async {
      SharedPreferences.setMockInitialValues(<String, Object>{});
      await Prefs.init();
      final service = ActivityService(
        loadCache: false,
        client: MockClient((_) async => http.Response('{}', 500)),
      )..applyForTest(ActivityManifest.fromJson(_sampleJson()));
      String? pushed;
      final observer = _RouteObserver((name) => pushed = name);

      await tester.pumpWidget(
        MaterialApp(
          theme: buildCitroTheme(CitroColors.light),
          home: ActivityPage(service: service),
          navigatorObservers: [observer],
          onGenerateRoute: (settings) {
            if (settings.name == '/gwinter') {
              return MaterialPageRoute<void>(
                settings: settings,
                builder: (_) => const Text('雪原游戏页'),
              );
            }
            return MaterialPageRoute<void>(
              settings: settings,
              builder: (_) => const SizedBox.shrink(),
            );
          },
        ),
      );
      await tester.pumpAndSettle();
      expect(pushed, isNull);
      final btn = find.widgetWithText(FilledButton, '立即逛灯会');
      expect(btn, findsOneWidget);
      await tester.tap(btn);
      await tester.pumpAndSettle();
      expect(pushed, '/gwinter');
      expect(find.text('雪原游戏页'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
      service.dispose();
    });

    testWidgets('深链直达活动页时返回键兜底回到首页', (tester) async {
      SharedPreferences.setMockInitialValues(<String, Object>{});
      await Prefs.init();
      final service = ActivityService(
        loadCache: false,
        client: MockClient((_) async => http.Response('{}', 500)),
      )..applyForTest(ActivityManifest.fromJson(_sampleJson()));
      await tester.pumpWidget(
        MaterialApp(
          theme: buildCitroTheme(CitroColors.light),
          onGenerateRoute: (settings) {
            final isHome = settings.name == '/home';
            return MaterialPageRoute<void>(
              settings: settings,
              builder: (_) =>
                  isHome ? const Text('首页兜底页') : ActivityPage(service: service),
            );
          },
          onGenerateInitialRoutes: (_) => [
            MaterialPageRoute<void>(
              settings: const RouteSettings(name: '/activity'),
              builder: (_) => ActivityPage(service: service),
            ),
          ],
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('首页兜底页'), findsNothing);
      await tester.tap(find.byIcon(Icons.arrow_back_rounded));
      await tester.pumpAndSettle();
      expect(find.text('首页兜底页'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
      service.dispose();
    });
  });
}

class _RouteObserver extends NavigatorObserver {
  final ValueChanged<String?> onPush;
  _RouteObserver(this.onPush);

  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) {
    if (route.settings.name == '/gwinter') onPush(route.settings.name);
    super.didPush(route, previousRoute);
  }
}
