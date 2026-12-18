// 首页快捷工具数据（原资源库已从各端移除，只保留首页卡片用到的入口）。
class ToolItem {
  final String name, desc, icon;
  final String? hash;
  final String? url;
  const ToolItem({
    required this.name,
    required this.desc,
    required this.icon,
    this.hash,
    this.url,
  });
}

const List<ToolItem> kTools = [
  ToolItem(
    name: "玩法抽签",
    desc: "无畏契约整活玩法抽签",
    icon: "<rect x=\"2\" y=\"2\" width=\"20\" height=\"20\" rx=\"5\"/><path d=\"M12 8v8M8 12h8\"/>",
    hash: "#/play",
  ),
  ToolItem(
    name: "视野live",
    desc: "实时视野 · 在线直播",
    icon: "<path d=\"M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>",
    url: "https://shijiao.xingpaste.com/",
  ),
];
