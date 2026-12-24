import 'dart:convert';

import 'package:citro/activity/activity_auth_payload.dart';
import 'package:citro/activity/activity_notice.dart';
import 'package:citro/services/prefs.dart';
import 'package:citro/theme/app_theme.dart';
import 'package:citro/theme/tokens.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

Map<String, Object?> _noticeJson({
  String version = '2026.12-test-1',
  bool enabled = true,
  String title = '冬日活动上新啦',
}) => {
  'version': version,
  'enabled': enabled,
  'emoji': '🎄',
  'title': title,
  'subtitle': '两个冬日新玩法已上线',
  'accentHex': '#B8432A',
  'softHex': '#FCEBE6',
  'points': [
    {'title': '共享圣诞树', 'desc': '一起挂照片装饰'},
    {'title': '圣诞贺卡', 'desc': '五款冬日纸雕封面'},
  ],
  'primaryText': '去看圣诞贺卡',
  'primaryRoute': '/activity',
  'primaryActivityKey': 'card',
  'secondaryText': '稍后再看',
};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('ActivityNoticeConfig 解析字段，缺 version 或 title 抛 FormatException', () {
    final cfg = ActivityNoticeConfig.fromJson(_noticeJson());
    expect(cfg.version, '2026.12-test-1');
    expect(cfg.title, '冬日活动上新啦');
    expect(cfg.points.length, 2);
    expect(cfg.primaryActivityKey, 'card');
    expect(cfg.accent, const Color(0xFFB8432A));
    expect(
      () => ActivityNoticeConfig.fromJson({'title': '缺版本'}),
      throwsFormatException,
    );
    expect(
      () => ActivityNoticeConfig.fromJson({'version': 'v1'}),
      throwsFormatException,
    );
  });

  test('ActivityNoticeService 拉取、节流、缓存与版本号去重', () async {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    await Prefs.init();
    var calls = 0;
    final client = MockClient((req) async {
      calls++;
      expect(req.url.queryParameters['_cb'], isNotNull);
      return http.Response.bytes(
        utf8.encode(jsonEncode(_noticeJson(version: 'guide-1'))),
        200,
      );
    });
    final svc = ActivityNoticeService(client: client, loadCache: false);
    final cfg = await svc.fetchLatest();
    expect(cfg?.version, 'guide-1');
    expect(svc.shouldShow(cfg), isTrue);

    svc.markSeen('guide-1');
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(svc.shouldShow(cfg), isFalse);

    final newer = ActivityNoticeConfig.fromJson(
      _noticeJson(version: 'guide-2'),
    );
    expect(svc.shouldShow(newer), isTrue);

    final disabled = ActivityNoticeConfig.fromJson(
      _noticeJson(version: 'guide-3', enabled: false),
    );
    expect(svc.shouldShow(disabled), isFalse);

    // 节流窗口内不再请求，force 才重拉
    await svc.fetchLatest();
    expect(calls, 1);
    await svc.fetchLatest(force: true);
    expect(calls, 2);

    // 断网时用缓存兜底
    final offline = ActivityNoticeService(
      client: MockClient((_) async => throw Exception('offline')),
      loadCache: true,
    );
    expect(offline.cached?.version, 'guide-1');
    svc.dispose();
    offline.dispose();
  });

  testWidgets('指引弹窗展示要点，点主按钮关闭并带 activityKey 跳转', (tester) async {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    await Prefs.init();
    final svc = ActivityNoticeService(
      client: MockClient((_) async => http.Response('{}', 500)),
      loadCache: false,
    );
    final cfg = ActivityNoticeConfig.fromJson(_noticeJson());
    String? pushedName;
    Object? pushedArgs;

    await tester.pumpWidget(
      MaterialApp(
        theme: buildCitroTheme(CitroColors.light),
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => svc.showNow(context, cfg),
              child: const Text('打开指引'),
            ),
          ),
        ),
        onGenerateRoute: (settings) => MaterialPageRoute<void>(
          settings: settings,
          builder: (_) {
            pushedName = settings.name;
            pushedArgs = settings.arguments;
            return const Text('目标活动页');
          },
        ),
      ),
    );

    await tester.tap(find.text('打开指引'));
    await tester.pumpAndSettle();
    expect(find.byType(ActivityNoticeDialog), findsOneWidget);
    expect(find.text('冬日活动上新啦'), findsOneWidget);
    expect(find.text('共享圣诞树'), findsOneWidget);
    expect(find.text('圣诞贺卡'), findsOneWidget);
    expect(find.text('稍后再看'), findsOneWidget);

    await tester.tap(find.widgetWithText(FilledButton, '去看圣诞贺卡'));
    await tester.pumpAndSettle();
    expect(find.byType(ActivityNoticeDialog), findsNothing);
    expect(pushedName, '/activity');
    expect(pushedArgs, isA<Map>().having((m) => m['key'], 'key', 'card'));

    await tester.pumpWidget(const SizedBox.shrink());
    svc.dispose();
  });

  test('buildActivityAuthScript 注入 JSON 安全的 token 与昵称消息', () {
    final js = buildActivityAuthScript(token: 'tok"123', name: '小橘\n雪');
    expect(js, contains('window.__CITRO_TOKEN__'));
    expect(js, contains('__citroAuth: 1'));
    expect(js, contains('"tok\\"123"'));
    expect(js, contains('"小橘\\n雪"'));
    expect(buildActivityAuthScript(token: '', name: 'x'), '');
  });
}
