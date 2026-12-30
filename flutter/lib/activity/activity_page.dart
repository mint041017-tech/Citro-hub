import 'dart:async';
import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../pages/in_app_web.dart';
import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import '../widgets/paper.dart';
import 'activity_model.dart';
import 'activity_service.dart';
import 'activity_web_embed.dart';

/// 全屏活动页：首页「活动卡片」点击进入活动大厅（多张活动卡片任选其一进入）。
///
/// - 无 [initialKey] 且清单内有多项活动时展示活动大厅；有大厅时进入单个活动后返回键先回大厅；
/// - 带 [initialKey]（如指引弹窗直达）直接展示对应活动，返回直接退出活动页；
/// - 活动页内不使用 tab 切换胶囊；内嵌 H5 在加载完成前展示过渡动画。
class ActivityPage extends StatefulWidget {
  final String? initialKey;
  final ActivityService? service;

  const ActivityPage({super.key, this.initialKey, this.service});

  @override
  State<ActivityPage> createState() => _ActivityPageState();
}

class _ActivityPageState extends State<ActivityPage> {
  ActivityService get _service => widget.service ?? ActivityService.instance;
  Timer? _ticker;
  int _reloadNonce = 0;
  int? _selectedIndex;
  bool _selectionInitialized = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(_service.refresh(force: true));
    });
    _ticker = Timer.periodic(const Duration(seconds: 30), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _ticker?.cancel();
    super.dispose();
  }

  bool get _hasInitialKey =>
      widget.initialKey != null && widget.initialKey!.trim().isNotEmpty;

  void _ensureInitialSelection(List<ActivityManifest> items) {
    if (_selectionInitialized) return;
    _selectionInitialized = true;
    if (!_hasInitialKey) return;
    final key = widget.initialKey!.trim();
    final idx = items.indexWhere((m) => m.key == key);
    _selectedIndex = idx >= 0 ? idx : 0;
  }

  void _handleBack(bool directSingle) {
    if (!directSingle && _selectedIndex != null && !_hasInitialKey) {
      setState(() {
        _selectedIndex = null;
        _reloadNonce++;
      });
      return;
    }
    final nav = Navigator.of(context);
    if (nav.canPop()) {
      nav.pop();
    } else {
      nav.pushReplacementNamed('/home');
    }
  }

  Future<void> _refreshAll() async {
    final ok = await _service.refresh(force: true);
    if (mounted) {
      setState(() => _reloadNonce++);
      AppToast.show(context, ok ? '活动配置已更新' : '网络不佳，已保留当前活动内容');
    }
  }

  void _runTarget(String route, String url, String fallbackTitle) {
    if (route.trim().isNotEmpty) {
      Navigator.of(context).pushNamed(route.trim());
      return;
    }
    if (url.startsWith('http://') || url.startsWith('https://')) {
      if (_service.manifest.mode == 'web' && url == _service.manifest.url) {
        final uri = Uri.parse(url);
        unawaited(launchUrl(uri, mode: LaunchMode.externalApplication));
      } else {
        unawaited(openCitroPage(context, url, title: fallbackTitle));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return ListenableBuilder(
      listenable: _service,
      builder: (context, _) {
        final root = _service.manifest;
        final items = <ActivityManifest>[root, ...root.otherActivities];
        _ensureInitialSelection(items);
        final directSingle = items.length <= 1;
        final showHub = !directSingle && _selectedIndex == null;
        final idx = directSingle
            ? 0
            : (_selectedIndex ?? 0).clamp(0, items.length - 1);
        final m = showHub ? root : items[idx];
        final webMode = !showHub && m.mode == 'web' && m.hasWebTarget;
        return PopScope(
          canPop: showHub || directSingle || _hasInitialKey,
          onPopInvokedWithResult: (didPop, _) {
            if (didPop) return;
            _handleBack(directSingle);
          },
          child: Scaffold(
            backgroundColor: c.bg,
            body: SafeArea(
              child: Column(
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
                    child: SizedBox(
                      height: 44,
                      child: Row(
                        children: [
                          _TopIconButton(
                            icon: Icons.arrow_back_rounded,
                            tooltip: '返回',
                            onTap: () => _handleBack(directSingle),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  showHub ? '活动大厅' : m.title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: context.heading(
                                    size: 16,
                                    color: c.ink,
                                  ),
                                ),
                                Text(
                                  showHub
                                      ? '云端实时更新'
                                      : webMode
                                      ? '全屏活动页'
                                      : '${m.statusLabelAt(DateTime.now())} · v${m.version}',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: context.body(
                                    size: 11,
                                    color: c.inkSoft,
                                    height: 1.1,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          if (!showHub && m.hasWebTarget)
                            _TopIconButton(
                              icon: Icons.open_in_new_rounded,
                              tooltip: '在浏览器打开',
                              onTap: () => unawaited(
                                launchUrl(
                                  Uri.parse(m.url),
                                  mode: LaunchMode.externalApplication,
                                ),
                              ),
                            ),
                          const SizedBox(width: 4),
                          _TopIconButton(
                            icon: Icons.refresh_rounded,
                            tooltip: '刷新活动',
                            spinning: _service.refreshing,
                            onTap: () => unawaited(_refreshAll()),
                          ),
                        ],
                      ),
                    ),
                  ),
                  Expanded(
                    child: showHub
                        ? _buildHubBody(items)
                        : webMode
                        ? _WebActivityLoader(
                            key: ValueKey('${m.url}|$_reloadNonce'),
                            url: m.url,
                            title: m.title,
                            emoji: m.emoji,
                            accent: m.accentColor,
                            soft: m.softColor,
                          )
                        : _buildNativeBody(m),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _buildHubBody(List<ActivityManifest> items) {
    final c = context.c;
    return RefreshIndicator(
      onRefresh: _refreshAll,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(
          parent: BouncingScrollPhysics(),
        ),
        padding: const EdgeInsets.fromLTRB(16, 10, 16, 32),
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(4, 4, 4, 6),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '挑一个活动开始玩吧',
                  style: context.heading(
                    size: 22,
                    color: c.ink,
                    letterSpacing: -.3,
                  ),
                ),
                const SizedBox(height: 5),
                Text(
                  '共 ${items.length} 个活动，点卡片进入；文案与玩法由云端实时更新',
                  style: context.body(size: 12.5, color: c.inkSoft),
                ),
              ],
            ),
          ),
          for (var i = 0; i < items.length; i++) ...[
            const SizedBox(height: 14),
            _HubActivityCard(
              manifest: items[i],
              onTap: () => setState(() {
                _selectedIndex = i;
                _reloadNonce++;
              }),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildNativeBody(ActivityManifest m) {
    final c = context.c;
    final now = DateTime.now();
    final accent = m.accentColor;
    final soft = m.softColor;
    final phase = m.enabled ? m.phaseAt(now) : ActivityPhase.ended;
    final range = formatActivityRange(m.startAt, m.endAt);
    final primaryEnabled = m.route.trim().isNotEmpty || m.hasWebTarget;

    return RefreshIndicator(
      onRefresh: _refreshAll,
      color: accent,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(
          parent: BouncingScrollPhysics(),
        ),
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
        children: [
          Container(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [
                  Color.lerp(accent, Colors.white, .08)!,
                  Color.lerp(accent, Colors.black, .22)!,
                ],
              ),
              borderRadius: BorderRadius.circular(26),
            ),
            padding: const EdgeInsets.all(22),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 5,
                      ),
                      decoration: BoxDecoration(
                        color: Colors.white.withValues(alpha: .20),
                        borderRadius: BorderRadius.circular(99),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Container(
                            width: 6,
                            height: 6,
                            decoration: BoxDecoration(
                              color: phase == ActivityPhase.live
                                  ? const Color(0xFF9CF5C8)
                                  : Colors.white70,
                              shape: BoxShape.circle,
                            ),
                          ),
                          const SizedBox(width: 6),
                          Text(
                            m.tag,
                            style: context.body(
                              size: 11.5,
                              weight: CitroType.strong,
                              color: Colors.white,
                              height: 1,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const Spacer(),
                    Text(
                      m.emoji,
                      style: const TextStyle(fontSize: 34, height: 1),
                    ),
                  ],
                ),
                const SizedBox(height: 18),
                Text(
                  m.title,
                  style: context.heading(
                    size: 26,
                    color: Colors.white,
                    height: 1.15,
                    letterSpacing: -.4,
                  ),
                ),
                if (m.subtitle.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  Text(
                    m.subtitle,
                    style: context.body(
                      size: 14,
                      color: Colors.white.withValues(alpha: .90),
                      height: 1.5,
                    ),
                  ),
                ],
                const SizedBox(height: 14),
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        range.isEmpty ? m.countdownAt(now) : range,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: context.body(
                          size: 12,
                          color: Colors.white.withValues(alpha: .80),
                          height: 1.4,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 5,
                      ),
                      decoration: BoxDecoration(
                        color: Colors.black.withValues(alpha: .16),
                        borderRadius: BorderRadius.circular(99),
                      ),
                      child: Text(
                        m.countdownAt(now),
                        style: context.body(
                          size: 11.5,
                          weight: CitroType.medium,
                          color: Colors.white,
                          height: 1,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 20),
                SizedBox(
                  width: double.infinity,
                  height: 50,
                  child: FilledButton(
                    onPressed:
                        !primaryEnabled ||
                            phase == ActivityPhase.ended &&
                                m.route.isEmpty &&
                                !m.hasWebTarget
                        ? null
                        : () => _runTarget(m.route, m.url, m.title),
                    style: FilledButton.styleFrom(
                      backgroundColor: Colors.white,
                      foregroundColor: accent,
                      disabledBackgroundColor: Colors.white.withValues(
                        alpha: .35,
                      ),
                      disabledForegroundColor: accent.withValues(alpha: .6),
                      elevation: 0,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(999),
                      ),
                    ),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Flexible(
                          child: Text(
                            m.ctaText,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: context.body(
                              size: 15,
                              weight: CitroType.strong,
                            ),
                          ),
                        ),
                        const SizedBox(width: 6),
                        const Icon(Icons.arrow_forward_rounded, size: 18),
                      ],
                    ),
                  ),
                ),
                if (m.secondaryText.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  SizedBox(
                    width: double.infinity,
                    height: 46,
                    child: OutlinedButton(
                      onPressed: () => _runTarget(
                        m.secondaryRoute,
                        m.secondaryUrl,
                        m.secondaryText,
                      ),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: Colors.white,
                        side: BorderSide(
                          color: Colors.white.withValues(alpha: .45),
                        ),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(999),
                        ),
                      ),
                      child: Text(
                        m.secondaryText,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: context.body(
                          size: 14,
                          weight: CitroType.medium,
                          color: Colors.white,
                        ),
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
          if (m.highlights.isNotEmpty) ...[
            const SizedBox(height: 22),
            _SectionHeader(title: '活动亮点', accent: accent),
            const SizedBox(height: 10),
            for (var i = 0; i < m.highlights.length; i++) ...[
              if (i > 0) const SizedBox(height: 10),
              CitroCard(
                snowCap: false,
                padding: const EdgeInsets.all(16),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (m.highlights[i].badge.isNotEmpty) ...[
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 9,
                          vertical: 5,
                        ),
                        decoration: BoxDecoration(
                          color: soft,
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Text(
                          m.highlights[i].badge,
                          style: context.body(
                            size: 11,
                            weight: CitroType.strong,
                            color: accent,
                            height: 1,
                          ),
                        ),
                      ),
                      const SizedBox(width: 12),
                    ],
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            m.highlights[i].title,
                            style: context.heading(
                              size: CitroType.subtitle,
                              color: c.ink,
                            ),
                          ),
                          if (m.highlights[i].desc.isNotEmpty) ...[
                            const SizedBox(height: 4),
                            Text(
                              m.highlights[i].desc,
                              style: context.body(
                                size: CitroType.small,
                                color: c.inkSoft,
                                height: 1.5,
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ],
          if (m.rules.isNotEmpty) ...[
            const SizedBox(height: 22),
            _SectionHeader(title: '活动规则', accent: accent),
            const SizedBox(height: 10),
            CitroCard(
              snowCap: false,
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (var i = 0; i < m.rules.length; i++) ...[
                    if (i > 0) const SizedBox(height: 10),
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Container(
                          width: 20,
                          height: 20,
                          decoration: BoxDecoration(
                            color: soft,
                            shape: BoxShape.circle,
                          ),
                          child: Center(
                            child: Text(
                              '${i + 1}',
                              style: context.body(
                                size: 11,
                                weight: CitroType.strong,
                                color: accent,
                                height: 1,
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            m.rules[i],
                            style: context.body(
                              size: CitroType.small,
                              color: c.ink2,
                              height: 1.5,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ],
                ],
              ),
            ),
          ],
          const SizedBox(height: 20),
          if (m.notice.isNotEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 8),
              child: Text(
                m.notice,
                textAlign: TextAlign.center,
                style: context.body(size: CitroType.caption, color: c.inkSoft),
              ),
            ),
          const SizedBox(height: 6),
          Center(
            child: TextButton(
              onPressed: () => unawaited(_refreshAll()),
              child: Text(
                _service.usingRemote
                    ? '云端活动配置 v${m.version} · 点击刷新'
                    : '本地内置活动 · 点击拉取云端配置',
                style: context.body(size: CitroType.caption, color: c.inkSoft),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _HubActivityCard extends StatelessWidget {
  final ActivityManifest manifest;
  final VoidCallback onTap;

  const _HubActivityCard({required this.manifest, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final m = manifest;
    final accent = m.accentColor;
    final soft = m.softColor;
    final cardBase = c.sheet;
    final gradientColors = c.dark
        ? [
            Color.lerp(cardBase, accent, .12)!,
            Color.lerp(cardBase, accent, .20)!,
          ]
        : [Color.lerp(soft, c.sheet, .38)!, soft];
    final tagColor = c.dark ? Color.lerp(accent, Colors.white, .40)! : accent;
    final now = DateTime.now();
    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(24),
        boxShadow: CitroColors.shadows.card(c),
      ),
      child: Material(
        color: Colors.transparent,
        child: Ink(
          decoration: BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: gradientColors,
            ),
            borderRadius: BorderRadius.circular(24),
            border: Border.all(
              color: accent.withValues(alpha: c.dark ? .32 : .18),
            ),
          ),
          child: InkWell(
            borderRadius: BorderRadius.circular(24),
            onTap: onTap,
            child: Padding(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Container(
                        width: 56,
                        height: 56,
                        decoration: BoxDecoration(
                          color: Colors.white.withValues(alpha: .85),
                          borderRadius: BorderRadius.circular(18),
                        ),
                        child: Center(
                          child: Text(
                            m.emoji,
                            style: const TextStyle(fontSize: 30, height: 1),
                          ),
                        ),
                      ),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              m.tag,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: context.body(
                                size: 11.5,
                                weight: CitroType.strong,
                                color: tagColor,
                                height: 1.1,
                              ),
                            ),
                            const SizedBox(height: 5),
                            Text(
                              m.title,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: context.heading(
                                size: 21,
                                color: c.ink,
                                letterSpacing: -.3,
                                height: 1.15,
                              ),
                            ),
                            if (m.subtitle.isNotEmpty) ...[
                              const SizedBox(height: 5),
                              Text(
                                m.subtitle,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: context.body(
                                  size: 12.5,
                                  color: c.inkSoft,
                                  height: 1.4,
                                ),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          m.countdownAt(now),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: context.body(size: 11.5, color: c.inkSoft),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 14,
                          vertical: 9,
                        ),
                        decoration: BoxDecoration(
                          color: accent,
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              m.ctaText,
                              style: context.body(
                                size: 12.5,
                                weight: CitroType.strong,
                                color: Colors.white,
                                height: 1,
                              ),
                            ),
                            const SizedBox(width: 5),
                            const Icon(
                              Icons.arrow_forward_rounded,
                              size: 14,
                              color: Colors.white,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _WebActivityLoader extends StatefulWidget {
  final String url;
  final String title;
  final String emoji;
  final Color accent;
  final Color soft;

  const _WebActivityLoader({
    super.key,
    required this.url,
    required this.title,
    required this.emoji,
    required this.accent,
    required this.soft,
  });

  @override
  State<_WebActivityLoader> createState() => _WebActivityLoaderState();
}

class _WebActivityLoaderState extends State<_WebActivityLoader> {
  Timer? _minTimer;
  Timer? _fallbackTimer;
  bool _ready = false;
  bool _minElapsed = false;
  bool _loaded = false;
  bool _overlayMounted = true;

  @override
  void initState() {
    super.initState();
    _minTimer = Timer(const Duration(milliseconds: 380), () {
      _minElapsed = true;
      _maybeFinish();
    });
    _fallbackTimer = Timer(const Duration(seconds: 15), _markLoaded);
  }

  void _markLoaded() {
    if (!mounted || _ready) return;
    _ready = true;
    _maybeFinish();
  }

  void _maybeFinish() {
    if (_ready && _minElapsed && !_loaded && mounted) {
      setState(() => _loaded = true);
    }
  }

  @override
  void dispose() {
    _minTimer?.cancel();
    _fallbackTimer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Stack(
      fit: StackFit.expand,
      children: [
        ActivityWebEmbed(url: widget.url, onLoaded: _markLoaded),
        if (_overlayMounted)
          Positioned.fill(
            child: IgnorePointer(
              ignoring: _loaded,
              child: AnimatedOpacity(
                opacity: _loaded ? 0 : 1,
                duration: const Duration(milliseconds: 360),
                curve: Curves.easeOut,
                onEnd: () {
                  if (_loaded && mounted) {
                    setState(() => _overlayMounted = false);
                  }
                },
                child: _ActivityLoadingView(
                  title: widget.title,
                  emoji: widget.emoji,
                  accent: widget.accent,
                  soft: widget.soft,
                ),
              ),
            ),
          ),
      ],
    );
  }
}

class _ActivityLoadingView extends StatefulWidget {
  final String title;
  final String emoji;
  final Color accent;
  final Color soft;

  const _ActivityLoadingView({
    required this.title,
    required this.emoji,
    required this.accent,
    required this.soft,
  });

  @override
  State<_ActivityLoadingView> createState() => _ActivityLoadingViewState();
}

class _ActivityLoadingViewState extends State<_ActivityLoadingView>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 2200),
    )..repeat();
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return ColoredBox(
      color: c.bg,
      child: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            AnimatedBuilder(
              animation: _ctrl,
              builder: (context, _) {
                final t = _ctrl.value * math.pi * 2;
                final breathe = 1 + math.sin(t) * 0.05;
                return SizedBox(
                  width: 124,
                  height: 124,
                  child: Stack(
                    alignment: Alignment.center,
                    children: [
                      for (var i = 0; i < 6; i++)
                        Transform.translate(
                          offset: Offset(
                            math.cos(t + i * math.pi / 3) * 50,
                            math.sin(t + i * math.pi / 3) * 50,
                          ),
                          child: Container(
                            width: i.isEven ? 8 : 5.5,
                            height: i.isEven ? 8 : 5.5,
                            decoration: BoxDecoration(
                              color: i.isEven
                                  ? widget.accent.withValues(alpha: .55)
                                  : widget.accent.withValues(alpha: .28),
                              shape: BoxShape.circle,
                            ),
                          ),
                        ),
                      Transform.scale(
                        scale: breathe,
                        child: Container(
                          width: 78,
                          height: 78,
                          decoration: BoxDecoration(
                            color: widget.soft,
                            borderRadius: BorderRadius.circular(24),
                            border: Border.all(
                              color: widget.accent.withValues(alpha: .16),
                            ),
                          ),
                          child: Center(
                            child: Text(
                              widget.emoji,
                              style: const TextStyle(fontSize: 38, height: 1),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                );
              },
            ),
            const SizedBox(height: 20),
            Text(
              '正在打开「${widget.title}」',
              style: context.heading(size: 15.5, color: c.ink),
            ),
            const SizedBox(height: 6),
            Text(
              '活动加载中，马上就好…',
              style: context.body(size: 12, color: c.inkSoft),
            ),
          ],
        ),
      ),
    );
  }
}

class _SectionHeader extends StatelessWidget {
  final String title;
  final Color accent;

  const _SectionHeader({required this.title, required this.accent});

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Container(
          width: 4,
          height: 16,
          decoration: BoxDecoration(
            color: accent,
            borderRadius: BorderRadius.circular(4),
          ),
        ),
        const SizedBox(width: 8),
        Text(title, style: context.heading(size: CitroType.subtitle)),
      ],
    );
  }
}

class _TopIconButton extends StatelessWidget {
  final IconData icon;
  final String tooltip;
  final VoidCallback onTap;
  final bool spinning;

  const _TopIconButton({
    required this.icon,
    required this.tooltip,
    required this.onTap,
    this.spinning = false,
  });

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Tooltip(
      message: tooltip,
      child: Material(
        color: c.surface2,
        shape: const CircleBorder(),
        child: InkWell(
          customBorder: const CircleBorder(),
          onTap: onTap,
          child: SizedBox(
            width: 38,
            height: 38,
            child: Icon(icon, size: 20, color: spinning ? c.accent : c.ink),
          ),
        ),
      ),
    );
  }
}
