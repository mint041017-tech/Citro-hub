import 'package:material_ui/material_ui.dart';

import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import '../widgets/modal.dart';

Future<void> showAppreciationSheet(BuildContext context) async {
  await showCitroDialog(context, builder: (_) => const _AppreciationDialog());
}

class _AppreciationDialog extends StatelessWidget {
  const _AppreciationDialog();

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return PaperDialog(
      maxWidth: 380,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            '给广告费',
            textAlign: TextAlign.center,
            style: context.heading(size: 24, color: c.ink),
          ),
          const SizedBox(height: 16),
          ClipRRect(
            borderRadius: BorderRadius.circular(CitroColors.radii.inner),
            child: ColoredBox(
              // 赞赏码是图片内容，需要纯白底保证扫码识别。
              color: Colors.white,
              child: AspectRatio(
                aspectRatio: 1,
                child: Image.asset(
                  'assets/images/appreciation.png',
                  fit: BoxFit.contain,
                  // 二维码按弹层实际宽度解码，避免整张原图进内存。
                  cacheWidth: 720,
                  filterQuality: FilterQuality.high,
                  errorBuilder: (context, _, _) => Center(
                    child: Padding(
                      padding: const EdgeInsets.all(24),
                      child: Text(
                        '赞赏码图片加载失败，请稍后再试',
                        textAlign: TextAlign.center,
                        style: context.body(size: 13, color: c.inkSoft),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
