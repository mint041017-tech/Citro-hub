import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import '../widgets/paper.dart';
import 'activity_service.dart';

/// 首页唯一活动入口卡：标题/角标/倒计时来自远程热更新清单，点击进入活动大厅。
class ActivityCard extends StatefulWidget {
  final ActivityService? service;

  const ActivityCard({super.key, this.service});

  @override
  State<ActivityCard> createState() => _ActivityCardState();
}

class _ActivityCardState extends State<ActivityCard> {
  ActivityService get _service => widget.service ?? ActivityService.instance;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(_service.refresh());
    });
  }

  void _open() {
    unawaited(_service.refresh(force: true));
    Navigator.of(context).pushNamed('/activity');
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return ListenableBuilder(
      listenable: _service,
      builder: (context, _) {
        final m = _service.manifest;
        final now = DateTime.now();
        final accent = m.accentColor;
        final soft = m.softColor;
        return CitroCard(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
          onTap: _open,
          child: LayoutBuilder(
            builder: (context, cons) {
              if (cons.maxHeight < 72) {
                return Row(
                  children: [
                    _IconTile(
                      emoji: m.emoji,
                      size: 34,
                      soft: soft,
                      accent: accent,
                    ),
                    const SizedBox(width: AppSpacing.x1),
                    Expanded(
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            m.title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: context.heading(size: 14, color: c.ink),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            m.countdownAt(now),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: context.body(size: 11, color: c.inkSoft),
                          ),
                        ],
                      ),
                    ),
                  ],
                );
              }
              return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Flexible(
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 4,
                          ),
                          decoration: BoxDecoration(
                            color: soft,
                            borderRadius: BorderRadius.circular(99),
                          ),
                          child: Text(
                            m.tag,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: context.body(
                              size: 10.5,
                              weight: CitroType.strong,
                              color: accent,
                              height: 1,
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 6),
                      Container(
                        width: 24,
                        height: 24,
                        decoration: BoxDecoration(
                          color: soft,
                          shape: BoxShape.circle,
                        ),
                        child: Center(
                          child: Icon(
                            Icons.arrow_outward_rounded,
                            size: 13,
                            color: accent,
                          ),
                        ),
                      ),
                    ],
                  ),
                  const Spacer(),
                  Text(
                    m.title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: context.heading(
                      size: 15.5,
                      color: c.ink,
                      letterSpacing: -.2,
                    ),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    m.countdownAt(now),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: context.body(
                      size: 11,
                      color: c.inkSoft,
                      height: 1.2,
                    ),
                  ),
                ],
              );
            },
          ),
        );
      },
    );
  }
}

class _IconTile extends StatelessWidget {
  final String emoji;
  final double size;
  final Color soft;
  final Color accent;

  const _IconTile({
    required this.emoji,
    required this.size,
    required this.soft,
    required this.accent,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: soft,
        borderRadius: BorderRadius.circular(size * .3),
      ),
      child: Center(
        child: Text(emoji, style: TextStyle(fontSize: size * .52, height: 1)),
      ),
    );
  }
}
