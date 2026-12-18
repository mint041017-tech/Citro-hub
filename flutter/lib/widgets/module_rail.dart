import 'package:material_ui/material_ui.dart';

import '../overlays/ai_chat.dart';
import '../services/platform.dart' as platform;
import '../theme/app_theme.dart';
import '../theme/glass.dart';
import '../theme/motion.dart';
import '../theme/tokens.dart';
import 'paper.dart';

/// 侧栏条目：(路由 key, 文案, 图标)。
typedef RailItem = (String, String, String);

/// 侧栏文本样式：(字号, 字重, 前景色) -> TextStyle。
typedef RailTextStyle = TextStyle Function(double, FontWeight, Color);

/// 模块页侧栏的悬浮外框：和首页 tab 栏同一套外观 —— 离边 12、圆角
/// [CitroColors.radii] 的卡片圆角、带一层落地阴影，读起来是一张浮在场景
/// 上的卡，而不是一条贴在左边、直角的板。
class CitroFloatingRailFrame extends StatelessWidget {
  final Widget child;

  const CitroFloatingRailFrame({super.key, required this.child});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final radius = BorderRadius.circular(CitroColors.radii.card);
    return Padding(
      padding: const EdgeInsets.fromLTRB(
        AppSpacing.x1 + 4,
        AppSpacing.x1 + 4,
        0,
        AppSpacing.x1 + 4,
      ),
      child: DecoratedBox(
        decoration: BoxDecoration(
          borderRadius: radius,
          boxShadow: [
            BoxShadow(
              color: Colors.black.withValues(alpha: c.dark ? .30 : .08),
              blurRadius: 28,
              spreadRadius: 1,
              offset: const Offset(0, 12),
            ),
          ],
        ),
        child: ClipRRect(borderRadius: radius, child: child),
      ),
    );
  }
}

/// 左侧导航的共享实现：记账、待办、专注共用同一套纸页侧栏。
///
/// 两个模块只在标题、条目、选中前景色和字号档位上不同；排版、返回键、
/// Windows 下的 CiCi 入口与页脚由这里统一维护。
class ModuleRail extends StatelessWidget {
  final String title;
  final List<RailItem> items;
  final String active;
  final ValueChanged<String> onSelect;
  final VoidCallback onBack;
  final String footer;
  final Color selectedFg;
  final RailTextStyle textStyle;
  final Widget? extra;

  const ModuleRail({
    super.key,
    required this.title,
    required this.items,
    required this.active,
    required this.onSelect,
    required this.onBack,
    required this.footer,
    required this.selectedFg,
    required this.textStyle,
    this.extra,
  });

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final reduce = CitroMotion.reduced(context);
    return CitroFloatingRailFrame(
      child: CitroGlassPanel(
        width: 194,
        borderRadius: BorderRadius.circular(CitroColors.radii.card),
        padding: const EdgeInsets.fromLTRB(18, 26, 14, 20),
        scope: CitroGlassScope.tabBar,
        child: SafeArea(
          right: false,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              CitroGlassIconButton(
                icon: AppIcon(
                  strokeSvg(AppIcons.arrowLeft, width: 2.2),
                  size: 17,
                  color: c.ink2,
                ),
                label: '返回',
                onTap: onBack,
                size: 34,
              ),
              const SizedBox(height: 18),
              Text(
                title,
                style: textStyle(CitroType.heading, CitroType.strong, c.ink),
              ),
              const SizedBox(height: 4),
              Text(
                _dateLine(DateTime.now()),
                style: textStyle(
                  CitroType.caption,
                  CitroType.regular,
                  c.inkSoft,
                ),
              ),
              const SizedBox(height: 20),
              for (final item in items)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: Pressable(
                    onTap: () => onSelect(item.$1),
                    borderRadius: BorderRadius.circular(
                      CitroColors.radii.small,
                    ),
                    child: AnimatedContainer(
                      duration: reduce ? Duration.zero : CitroMotion.hover,
                      curve: CitroMotion.easeColor,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 16,
                        vertical: 14,
                      ),
                      decoration: BoxDecoration(
                        color: active == item.$1
                            ? c.accent.withAlpha(30)
                            : Colors.transparent,
                        borderRadius: BorderRadius.circular(
                          CitroColors.radii.small,
                        ),
                      ),
                      child: Row(
                        children: [
                          AppIcon(
                            strokeSvg(item.$3, width: 1.9),
                            size: 20,
                            color: active == item.$1 ? selectedFg : c.inkSoft,
                          ),
                          const SizedBox(width: 14),
                          Text(
                            item.$2,
                            style: textStyle(
                              CitroType.title,
                              active == item.$1
                                  ? CitroType.strong
                                  : CitroType.regular,
                              active == item.$1 ? selectedFg : c.ink2,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              if (extra != null) ...[const SizedBox(height: 6), extra!],
              // Windows 宽屏没有底部 tab 栏（CiCi 入口在那里），补一个在侧栏。
              if (platform.isWindows) ...[
                const SizedBox(height: 6),
                Pressable(
                  onTap: () => showAiChat(context),
                  borderRadius: BorderRadius.circular(CitroColors.radii.small),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 12,
                    ),
                    child: Row(
                      children: [
                        AppIcon(
                          strokeSvg(AppIcons.sparkle, width: 1.9),
                          size: 20,
                          color: c.accentInk,
                        ),
                        const SizedBox(width: 14),
                        Text(
                          'CiCi',
                          style: textStyle(
                            CitroType.title,
                            CitroType.strong,
                            c.accentInk,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
              const Spacer(),
              Text(
                footer,
                style: textStyle(
                  CitroType.caption,
                  CitroType.regular,
                  c.inkSoft,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  static String _dateLine(DateTime d) {
    const week = ['一', '二', '三', '四', '五', '六', '日'];
    return '${d.month} 月 ${d.day} 日 · 周${week[d.weekday - 1]}';
  }
}
