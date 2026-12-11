import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';

import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import '../utils/navigation.dart';
import '../widgets/global_search.dart';
import '../widgets/paper.dart';

class SearchPage extends StatelessWidget {
  const SearchPage({super.key});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Scaffold(
      body: CitroBackground(
        child: SafeArea(
          // 顶部对齐：Center 会把不足一屏的内容整体往中间推，页头飘在半空。
          child: Align(
            alignment: Alignment.topCenter,
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 760),
              child: SingleChildScrollView(
                padding: EdgeInsets.fromLTRB(
                  16,
                  AppSpacing.pageTop(MediaQuery.sizeOf(context).width),
                  16,
                  32,
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        Pressable(
                          onTap: () => popOrHome(context),
                          child: CitroGlassPanel(
                            height: 40,
                            padding: const EdgeInsets.symmetric(horizontal: 14),
                            borderRadius: BorderRadius.circular(
                              CitroColors.radii.chip,
                            ),
                            child: Row(
                              children: [
                                AppIcon(
                                  strokeSvg(AppIcons.arrowLeft, width: 2.2),
                                  size: 16,
                                  color: c.ink2,
                                ),
                                const SizedBox(width: 6),
                                Text(
                                  '返回',
                                  style: context.body(
                                    size: CitroType.label,
                                    weight: CitroType.medium,
                                    color: c.ink,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                        const SizedBox(width: AppSpacing.x2),
                        Text(
                          '全站搜索',
                          // 页面大标题：34pt 粗体，和其它二级页面同一档。
                          style: context.display(
                            size: 34,
                            color: c.ink,
                            letterSpacing: -0.8,
                            height: 1.15,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: AppSpacing.x2),
                    CitroCard(
                      padding: const EdgeInsets.all(20),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(
                            '按名称或关键词找页面、游戏、Mod、工具和驱动',
                            style: context.body(
                              size: CitroType.meta,
                              color: c.inkSoft,
                              height: 1.5,
                            ),
                          ),
                          const SizedBox(height: AppSpacing.x2),
                          const GlobalSearch(hint: '页面 / 游戏 / Mod / 工具'),
                          if (kIsWeb ||
                              defaultTargetPlatform == TargetPlatform.windows ||
                              defaultTargetPlatform ==
                                  TargetPlatform.macOS) ...[
                            const SizedBox(height: AppSpacing.x2),
                            Text(
                              '支持上下键选择，回车直接打开；没有本地结果时回退到必应。',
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
                    const SizedBox(height: AppSpacing.x2),
                    CitroCard(
                      padding: const EdgeInsets.all(20),
                      child: Wrap(
                        spacing: AppSpacing.x1,
                        runSpacing: AppSpacing.x1,
                        children: [
                          for (final item in const [
                            ('小游戏', '15 款原生小游戏'),
                            ('资源库', 'Mod / 工具 / 外设驱动'),
                            ('食谱日记', '菜谱 / 冰箱 / 购物清单'),
                            ('Citro 社区', '动态 / 评论 / 消息'),
                            ('效率工具', '番茄钟 / 天气 / 打卡'),
                          ])
                            _SearchHint(label: item.$1, desc: item.$2),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _SearchHint extends StatelessWidget {
  final String label;
  final String desc;

  const _SearchHint({required this.label, required this.desc});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: c.surface2,
        borderRadius: BorderRadius.circular(CitroColors.radii.chip),
        border: Border.all(color: c.line),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            label,
            style: context.body(
              size: CitroType.caption,
              weight: CitroType.medium,
              color: c.ink,
            ),
          ),
          const SizedBox(width: 6),
          Text(
            desc,
            style: context.body(size: CitroType.small, color: c.inkSoft),
          ),
        ],
      ),
    );
  }
}
