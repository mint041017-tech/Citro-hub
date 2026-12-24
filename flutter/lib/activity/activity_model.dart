import 'package:flutter/painting.dart';

/// 活动所处阶段（按设备本地时间与 startAt / endAt 比较）。
enum ActivityPhase { upcoming, live, ended }

class ActivityHighlight {
  final String title;
  final String desc;
  final String badge;

  const ActivityHighlight({
    required this.title,
    this.desc = '',
    this.badge = '',
  });

  factory ActivityHighlight.fromJson(Object? raw) {
    if (raw is String) return ActivityHighlight(title: raw.trim());
    if (raw is Map) {
      final map = Map<String, dynamic>.from(raw);
      return ActivityHighlight(
        title: '${map['title'] ?? ''}'.trim(),
        desc: '${map['desc'] ?? ''}'.trim(),
        badge: '${map['badge'] ?? ''}'.trim(),
      );
    }
    return const ActivityHighlight(title: '');
  }

  Map<String, dynamic> toJson() => {
    'title': title,
    'desc': desc,
    'badge': badge,
  };
}

DateTime? _parseTime(Object? raw) {
  final s = '$raw'.trim();
  if (s.isEmpty || s == 'null') return null;
  return DateTime.tryParse(s.contains('T') ? s : s.replaceFirst(' ', 'T'));
}

String _str(Object? v, String fallback, int maxLen) {
  final s = (v is String ? v : '$v').trim();
  if (s.isEmpty || s == 'null') return fallback;
  return s.length <= maxLen ? s : s.substring(0, maxLen);
}

/// 首页活动卡片与全屏活动页共用的热更新清单。
///
/// 远程只需替换一个 JSON 文件即可改文案、配色、倒计时、按钮与规则；
/// 把 [mode] 设为 `web` 并填 [url]，全屏活动页就直接加载远程 H5 活动页。
class ActivityManifest {
  final String version;
  final bool enabled;
  final String tag;
  final String title;
  final String subtitle;
  final DateTime? startAt;
  final DateTime? endAt;

  /// `native` = 原生模板活动页；`web` = 内嵌 H5 活动页。
  final String mode;
  final String url;
  final String route;
  final String ctaText;
  final String secondaryText;
  final String secondaryUrl;
  final String secondaryRoute;
  final String accentHex;
  final String softHex;
  final String emoji;
  final List<ActivityHighlight> highlights;
  final List<String> rules;
  final String notice;

  /// 活动唯一标识（如 `card` / `tree`），用于多个独立入口卡分别指定活动。
  final String key;

  /// 清单内附带的其他活动（对应 JSON 里的 `activities` 列表），供按 key 寻址。
  final List<ActivityManifest> otherActivities;

  const ActivityManifest({
    required this.version,
    required this.title,
    this.key = '',
    this.enabled = true,
    this.tag = '限时活动',
    this.subtitle = '',
    this.startAt,
    this.endAt,
    this.mode = 'native',
    this.url = '',
    this.route = '',
    this.ctaText = '立即参与',
    this.secondaryText = '',
    this.secondaryUrl = '',
    this.secondaryRoute = '',
    this.accentHex = '#2E6F73',
    this.softHex = '#E4F2F0',
    this.emoji = '🏮',
    this.highlights = const [],
    this.rules = const [],
    this.notice = '',
    this.otherActivities = const [],
  });

  static final ActivityManifest fallback = ActivityManifest(
    version: 'builtin-xmas-card-1',
    key: 'card',
    tag: '圣诞限定',
    title: '圣诞手札',
    subtitle: '定制 3D 纸雕贺卡，写下祝福寄给 TA',
    emoji: '💌',
    accentHex: '#B8432A',
    softHex: '#FCEBE6',
    endAt: DateTime.parse('2027-01-03T23:59:59+08:00'),
    mode: 'web',
    url: 'https://citro.cn/activity/xmas-card/',
    ctaText: '定制圣诞手札',
    highlights: const [
      ActivityHighlight(
        title: '在线定制 3D 纸雕贺卡',
        desc: '称呼、祝福与落款三种手写字体与三色墨水随心搭配。',
        badge: '定制',
      ),
      ActivityHighlight(
        title: '链接寄给好友',
        desc: '保存云端生成专属链接，对方打开就是同一张 3D 贺卡。',
        badge: '分享',
      ),
    ],
    rules: const [
      '点击「做一张贺卡」编辑祝福内容，可先预览 3D 内页效果再保存。',
      '保存后复制分享链接发送给好友，好友无需登录即可打开。',
      '登录 Citro 账号后可在「我的贺卡」跨设备同步管理已寄出的贺卡。',
    ],
    notice: '请勿发送违规或侵权内容 · 活动由云端实时下发',
    otherActivities: [
      ActivityManifest(
        version: 'builtin-xmas-tree-1',
        key: 'tree',
        tag: '共挂装饰',
        title: '共享圣诞树',
        subtitle: '全站用户一起挂照片装饰同一棵圣诞树，云端实时同步',
        emoji: '🎄',
        accentHex: '#2E6F73',
        softHex: '#E4F2F0',
        mode: 'web',
        url: 'https://citro.cn/activity/xmas/',
        ctaText: '进入共享圣诞树',
      ),
    ],
  );

  factory ActivityManifest.fromJson(Map<String, dynamic> j) =>
      ActivityManifest._fromJson(j, parseChildren: true);

  factory ActivityManifest._fromJson(
    Map<String, dynamic> j, {
    required bool parseChildren,
  }) {
    final rawTitle = '${j['title'] ?? ''}'.trim();
    if (rawTitle.isEmpty) {
      throw const FormatException(
        'activity manifest requires a non-empty title',
      );
    }
    final rawHighlights = j['highlights'];
    final highlights = <ActivityHighlight>[];
    if (rawHighlights is List) {
      for (final item in rawHighlights.take(6)) {
        final h = ActivityHighlight.fromJson(item);
        if (h.title.isNotEmpty) highlights.add(h);
      }
    }
    final rawRules = j['rules'];
    final rules = <String>[];
    if (rawRules is List) {
      for (final item in rawRules.take(10)) {
        final s = '$item'.trim();
        if (s.isNotEmpty && s != 'null') rules.add(s);
      }
    }
    final rawMode = '${j['mode'] ?? 'native'}'.trim().toLowerCase();
    final otherActivities = <ActivityManifest>[];
    final rawActivities = j['activities'];
    if (parseChildren && rawActivities is List) {
      for (final item in rawActivities.take(8)) {
        if (item is Map) {
          try {
            otherActivities.add(
              ActivityManifest._fromJson(
                Map<String, dynamic>.from(item),
                parseChildren: false,
              ),
            );
          } catch (_) {}
        }
      }
    }
    return ActivityManifest(
      version: _str(j['version'], '1', 32),
      key: _str(j['key'], '', 24),
      enabled: j['enabled'] is bool ? j['enabled'] as bool : true,
      tag: _str(j['tag'], '限时活动', 16),
      title: rawTitle.length > 40 ? rawTitle.substring(0, 40) : rawTitle,
      subtitle: _str(j['subtitle'], '', 100),
      startAt: _parseTime(j['startAt']),
      endAt: _parseTime(j['endAt']),
      mode: rawMode == 'web' ? 'web' : 'native',
      url: _str(j['url'], '', 512),
      route: _str(j['route'], '', 120),
      ctaText: _str(j['ctaText'], '立即参与', 16),
      secondaryText: _str(j['secondaryText'], '', 16),
      secondaryUrl: _str(j['secondaryUrl'], '', 512),
      secondaryRoute: _str(j['secondaryRoute'], '', 120),
      accentHex: _str(j['accentHex'], '#2E6F73', 16),
      softHex: _str(j['softHex'], '#E4F2F0', 16),
      emoji: _str(j['emoji'], '🏮', 8),
      highlights: highlights,
      rules: rules,
      notice: _str(j['notice'], '', 120),
      otherActivities: otherActivities,
    );
  }

  ActivityManifest forKey(String? k) {
    final target = (k ?? '').trim();
    if (target.isEmpty || target == key) return this;
    for (final item in otherActivities) {
      if (item.key == target) return item;
    }
    return this;
  }

  ActivityPhase phaseAt(DateTime now) {
    final s = startAt;
    final e = endAt;
    if (s != null && now.isBefore(s)) return ActivityPhase.upcoming;
    if (e != null && !now.isBefore(e)) return ActivityPhase.ended;
    return ActivityPhase.live;
  }

  String statusLabelAt(DateTime now) {
    if (!enabled) return '暂未开放';
    return switch (phaseAt(now)) {
      ActivityPhase.upcoming => '即将开始',
      ActivityPhase.live => '进行中',
      ActivityPhase.ended => '已结束',
    };
  }

  String countdownAt(DateTime now) {
    if (!enabled) return '敬请期待';
    final phase = phaseAt(now);
    if (phase == ActivityPhase.ended) return '活动已结束';
    if (phase == ActivityPhase.upcoming) {
      final diff = startAt!.difference(now);
      if (diff.inDays >= 1) return '${diff.inDays} 天后开始';
      if (diff.inHours >= 1) return '${diff.inHours} 小时后开始';
      return '${(diff.inMinutes < 1 ? 1 : diff.inMinutes)} 分钟后开始';
    }
    final e = endAt;
    if (e == null) return '进行中 · 长期有效';
    final diff = e.difference(now);
    if (diff.inDays >= 1) return '进行中 · 剩 ${diff.inDays} 天';
    if (diff.inHours >= 1) return '进行中 · 剩 ${diff.inHours} 小时';
    return '进行中 · 今日截止';
  }

  bool get hasWebTarget =>
      url.startsWith('https://') || url.startsWith('http://');

  Color get accentColor =>
      parseActivityColor(accentHex, const Color(0xFF2E6F73));
  Color get softColor =>
      parseActivityColor(softHex, const Color(0xFFE4F2F0)).withValues(alpha: 1);
}

String formatActivityRange(DateTime? startAt, DateTime? endAt) {
  String fmt(DateTime d) {
    final l = d.toLocal();
    final mm = l.month.toString().padLeft(2, '0');
    final dd = l.day.toString().padLeft(2, '0');
    final hh = l.hour.toString().padLeft(2, '0');
    final mi = l.minute.toString().padLeft(2, '0');
    return '$mm.$dd $hh:$mi';
  }

  if (startAt != null && endAt != null) {
    return '${fmt(startAt)} — ${fmt(endAt)}';
  }
  if (startAt != null) return '${fmt(startAt)} 开始';
  if (endAt != null) return '截止 ${fmt(endAt)}';
  return '';
}

Color parseActivityColor(String hex, Color fallback) {
  var s = hex.trim().replaceAll('#', '');
  if (s.length == 6) s = 'FF$s';
  if (s.length != 8) return fallback;
  final v = int.tryParse(s, radix: 16);
  return v == null ? fallback : Color(v);
}
