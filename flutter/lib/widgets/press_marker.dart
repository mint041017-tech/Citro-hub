import 'package:material_ui/material_ui.dart';

/// 标记「这层玻璃在按钮里」。
///
/// [Pressable] 把它包在子节点上（带上外层自己的按压缩放）：
/// - [CitroGlassPanel] 读到它就把「面板玻璃」换成全站按钮那套**无着色透明
///   玻璃**（与社区「举报」入口同一套）；
/// - [CitroSoftGlass] 读到它就不再叠自己的按压形变（外层已经在缩放）。
class CitroPressScope extends InheritedWidget {
  const CitroPressScope({
    super.key,
    required super.child,
    required this.outerScale,
  });

  /// 外层 [Pressable] 自己的按压缩放；`1` = 外层不做形变。
  final double outerScale;

  static CitroPressScope? of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<CitroPressScope>();

  @override
  bool updateShouldNotify(CitroPressScope oldWidget) =>
      oldWidget.outerScale != outerScale;
}

/// 标记「已经在软体玻璃里面了」。
///
/// 一块玻璃套在另一块玻璃里（卡片里的按钮）时，内层保留自己的按压反馈，
/// 不被外层的按压缩放吃掉。
class CitroPressInner extends InheritedWidget {
  const CitroPressInner({super.key, required super.child});

  static bool of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<CitroPressInner>() != null;

  @override
  bool updateShouldNotify(CitroPressInner oldWidget) => false;
}
