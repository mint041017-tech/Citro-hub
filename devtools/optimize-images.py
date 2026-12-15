# -*- coding: utf-8 -*-
"""图片体积优化：压缩站点实际引用的图片，原图先备份再覆盖。

原图是设计资产（体积大，不入库），所以源目录不写死：优先 --src，
其次 CITRO_IMAGE_DIR，默认用仓库根下的 material/。

用法：
  python devtools/optimize-images.py --src <原图目录>
  python devtools/optimize-images.py --src <原图目录> --backup-dir <备份目录>

原脚本指向已删除的旧品牌工作副本（C:/迟暮/迟暮Crew），在本仓库里必然报错。
"""
import argparse
import glob
import os
import shutil
import sys

from PIL import Image

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def kb(path):
    return round(os.path.getsize(path) / 1024)


def save_jpg(im, path, quality):
    im.save(path, "JPEG", quality=quality, optimize=True, progressive=True)


def resize_keep(im, max_w):
    if im.width <= max_w:
        return im
    h = round(im.height * max_w / im.width)
    return im.resize((max_w, h), Image.LANCZOS)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument(
        "--src",
        default=os.environ.get("CITRO_IMAGE_DIR") or os.path.join(REPO, "material"),
        help="原图目录；默认 material/",
    )
    ap.add_argument(
        "--backup-dir",
        default=None,
        help="原图备份目录；默认 <src>/_原图备份/",
    )
    args = ap.parse_args()

    src = os.path.abspath(args.src)
    if not os.path.isdir(src):
        ap.error("原图目录不存在：%s" % src)
    backup_dir = args.backup_dir or os.path.join(src, "_原图备份")
    os.makedirs(backup_dir, exist_ok=True)

    def backup(path):
        dst = os.path.join(backup_dir, os.path.basename(path))
        if not os.path.exists(dst):
            shutil.copy2(path, dst)
            return True
        return False

    def need(*rel):
        path = os.path.join(src, *rel)
        if not os.path.isfile(path):
            print("跳过（不存在）：%s" % path)
            return None
        return path

    report = []

    # 1) 壁纸：全屏 cover 背景，1920 宽足够
    f = need("迟暮壁纸.jpeg")
    if f:
        backup(f)
        before = kb(f)
        im = resize_keep(Image.open(f).convert("RGB"), 1920)
        save_jpg(im, f, 76)
        report.append(("迟暮壁纸.jpeg", before, kb(f), im.size))

    # 2) logo：最大显示 72px，256 宽足够（覆盖 3x 屏）
    f = need("logo.png")
    if f:
        backup(f)
        before = kb(f)
        im = resize_keep(Image.open(f), 256)
        im.save(f, "PNG", optimize=True)
        report.append(("logo.png", before, kb(f), im.size))

    # 3) MOD 缩略图：卡片显示约 300px，720 宽足够
    for f in sorted(glob.glob(os.path.join(src, "MOD图片", "*.jpg"))):
        backup(f)
        before = kb(f)
        im = resize_keep(Image.open(f).convert("RGB"), 720)
        save_jpg(im, f, 78)
        report.append((os.path.basename(f), before, kb(f), im.size))

    # 4) 赞赏码：503px 展示，保持原尺寸仅重压缩
    f = need("赞赏码.png")
    if f:
        backup(f)
        before = kb(f)
        im = Image.open(f)
        im.save(f, "PNG", optimize=True)
        report.append(("赞赏码.png", before, kb(f), im.size))

    if not report:
        print("没有找到可优化的图片（源目录：%s）" % src)
        return 1

    print("%-20s%10s%10s%16s" % ("文件", "优化前", "优化后", "尺寸"))
    tot_b = tot_a = 0
    for name, b, a, size in report:
        tot_b += b
        tot_a += a
        print("%-20s%10s%10s%16s" % (name, str(b) + "KB", str(a) + "KB", str(size)))
    print("-" * 56)
    pct = round((1 - tot_a / tot_b) * 100) if tot_b else 0
    print("%-20s%10s%10s  压缩 %d%%" % ("合计", str(tot_b) + "KB", str(tot_a) + "KB", pct))
    return 0


if __name__ == "__main__":
    sys.exit(main())