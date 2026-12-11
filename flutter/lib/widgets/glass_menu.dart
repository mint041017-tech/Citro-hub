/// 全站统一的下拉选择框：iOS 27 液态玻璃菜单。
///
/// 与社区动态卡「举报」入口是同一套实现（liquid_glass_widgets 的 [GlassMenu]）：
/// 按下触发器，菜单从触发器里液态展开，选项是玻璃行，菜单本体是一块磨砂玻璃。
/// 所有下拉 / 更多菜单一律走这里，不再用 Material 的 `PopupMenuButton`。
library;

import 'package:liquid_glass_widgets/liquid_glass_widgets.dart' as glassui;
import 'package:material_ui/material_ui.dart';

import '../theme/app_theme.dart';
import '../theme/tokens.dart';

/// 液态玻璃下拉菜单。
///
/// [triggerBuilder] 拿到的 `toggle` 就是「打开 / 收起」的回调：触发器自己接上
/// （触发器是玻璃按钮、图标按钮都行）。
class CitroGlassMenu extends StatelessWidget {
  const CitroGlassMenu({
    super.key,
    required this.triggerBuilder,
    required this.items,
    this.menuWidth = 224,
    this.alignment,
    this.semanticLabel,
  });

  final Widget Function(BuildContext context, VoidCallback toggle)
  triggerBuilder;
  final List<Widget> items;
  final double menuWidth;
  final glassui.GlassMenuAlignment? alignment;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    return glassui.GlassMenu(
      semanticLabel: semanticLabel,
      menuSemanticLabel: semanticLabel,
      triggerBuilder: triggerBuilder,
      items: items,
      menuWidth: menuWidth,
      menuBorderRadius: CitroColors.radii.card,
      itemBorderRadius: CitroColors.radii.inner,
      menuAlignment: alignment,
      autoAdjustToScreen: true,
      menuPadding: const EdgeInsets.all(12),
    );
  }
}

/// 下拉菜单的一行：玻璃行 + 本产品的字号与配色。
class CitroGlassMenuItem extends StatelessWidget {
  const CitroGlassMenuItem({
    super.key,
    required this.title,
    required this.onTap,
    this.icon,
    this.destructive = false,
    this.selected = false,
    this.colors,
    this.titleStyle,
  });

  final String title;
  final VoidCallback onTap;
  final Widget? icon;
  final bool destructive;
  final bool selected;

  /// 直接给颜色，绕开 `context.c`（听隅这类没有 CitroSkin 扩展的子树用）。
  final CitroColors? colors;

  /// 直接给标题样式；不传时用本产品的正文样式。
  final TextStyle? titleStyle;

  @override
  Widget build(BuildContext context) {
    final c = colors ?? context.c;
    final color = destructive ? c.danger : c.ink;
    return glassui.GlassMenuItem(
      title: title,
      onTap: onTap,
      icon: icon,
      isDestructive: destructive,
      isSelected: selected,
      titleStyle:
          titleStyle ??
          context.body(
            size: CitroType.body,
            weight: CitroType.strong,
            color: color,
          ),
    );
  }
}
