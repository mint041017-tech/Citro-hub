import 'package:material_ui/material_ui.dart';

/// 全局关闭滚动条，并让所有页面（含二级页）都使用与首页一致的
/// iOS 风格边界回弹：到顶/到底继续拖拽会有弹性位移。
class CitroScrollBehavior extends MaterialScrollBehavior {
  const CitroScrollBehavior();

  @override
  Widget buildScrollbar(
    BuildContext context,
    Widget child,
    ScrollableDetails details,
  ) => child;

  @override
  ScrollPhysics getScrollPhysics(BuildContext context) =>
      const BouncingScrollPhysics(parent: AlwaysScrollableScrollPhysics());
}
