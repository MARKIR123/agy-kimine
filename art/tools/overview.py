#!/usr/bin/env python3
"""Generate art/source/poses-overview.png from extracted reference video frames.

Each pose gets one cell cropped around the character, with its pose ID, Chinese label,
source BV + timestamp, and a clear '补画' badge for poses that need to be drawn in Task A4.

Usage:
    python art/tools/overview.py
"""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

FRAMES_ROOT = Path("art/source/frames")
OUT_PATH = Path("art/source/poses-overview.png")

# (group, anim_id, zh_name, needs_draw, bv, timestamp_stem, crop_box, note)
BIG_POSES = [
    ("big", "idle", "B1 待机·冷脸", False, "BV1241GzGEru", "001.4", (160, 500, 530, 1080), "BV1241 01.4s"),
    ("big", "doze", "B2 打盹", True, "BV1jdyyzUEsb", "061.6", (370, 175, 740, 610), "底图 BV1jd 61.6s"),
    ("big", "pet_enjoy", "B3 被撸·享受", True, "BV1jdyyzUEsb", "026.0", (110, 180, 460, 690), "底图 BV1jd 26.0s"),
    ("big", "pet_annoyed", "B4 不耐烦", True, "BV1JUyyzWEXB", "012.6", (170, 300, 530, 720), "头/抖耳 BV1JU 12.6s"),
    ("big", "hiss", "B5 哈气", True, "BV1jdyyzUEsb", "021.2", (100, 180, 480, 690), "底图 BV1jd 21.2s"),
    ("big", "sulk", "B6 小性子背对", False, "BV1jdyyzUEsb", "005.8", (260, 180, 620, 710), "BV1jd 05.8s"),
    ("big", "wave_oh", "B7 惊呼招手", False, "BV1241GzGEru", "002.6", (140, 480, 560, 1100), "BV1241 02.6s (近景02.0s)"),
    ("big", "cheer", "B8 开心夸夸", False, "BV1241GzGEru", "006.0", (40, 465, 620, 1245), "BV1241 06.0s (鼓掌03.2/08.0s)"),
    ("big", "shocked", "B9 惊呆", False, "BV1jdyyzUEsb", "029.0", (100, 160, 480, 690), "BV1jd 29.0s (+BV1241 10.5s)"),
    ("big", "cry", "B10 哭哭", False, "BV1241GzGEru", "011.4", (20, 280, 700, 1260), "BV1241 11.4s (全身12.2s)"),
    ("big", "listen", "B11 听你说话", True, "BV1jdyyzUEsb", "052.8", (355, 190, 685, 550), "神态 BV1jd 52.8s +站姿底图"),
    ("big", "think", "B12 思考/转达", True, "BV1jdyyzUEsb", "013.0", (120, 200, 450, 700), "底图 BV1jd 13.0s"),
    ("big", "dragged", "B13 被拖拽", False, "BV1jdyyzUEsb", "017.5", (110, 180, 480, 660), "BV1jd 17.5s (17.4–17.6s)"),
]

MINI_POSES = [
    ("mini", "walk", "走路", True, "BV1241GzGEru", "013.6", (0, 880, 240, 1210), "底图 BV1241 13.6s (+02.6s)"),
    ("mini", "work", "干活·记事板", False, "BV1241GzGEru", "001.6", (495, 835, 710, 1115), "BV1241 01.6s"),
    ("mini", "think", "思考「?」", True, "BV1241GzGEru", "001.6", (495, 835, 710, 1115), "底图 BV1241 01.6s (+02.6s)"),
    ("mini", "wait", "等你·举手跳", True, "BV1241GzGEru", "007.8", (475, 815, 715, 1135), "动作底图 07.8s (换睁眼)"),
    ("mini", "shocked", "震惊心虚·出错", False, "BV1241GzGEru", "019.6", (200, 720, 680, 1210), "BV1241 19.6s (19.2–19.8s)"),
    ("mini", "run_report", "举卡片跑汇报", True, "BV1241GzGEru", "001.4", (495, 835, 710, 1115), "底图 01.4s +跑腿 13.6s"),
    ("mini", "leave", "挥手退场", True, "BV1241GzGEru", "003.2", (485, 835, 705, 1115), "底图 BV1241 03.2s"),
    ("mini", "idle", "待机", False, "BV1241GzGEru", "002.6", (485, 835, 705, 1115), "BV1241 02.6s"),
]


def load_font(size: int, bold: bool = False):
    candidates = [
        "C:/Windows/Fonts/msyhbd.ttc" if bold else "C:/Windows/Fonts/msyh.ttc",
        "C:/Windows/Fonts/simhei.ttf",
        "C:/Windows/Fonts/consola.ttf",
    ]
    for path in candidates:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size)
            except Exception:
                pass
    return ImageFont.load_default()


def render_section(draw_items, cols=5, cell_w=260, cell_h=270):
    pad = 12
    label_h = 54
    rows = (len(draw_items) + cols - 1) // cols
    total_w = cols * (cell_w + pad) + pad
    total_h = rows * (cell_h + label_h + pad) + pad
    section = Image.new("RGB", (total_w, total_h), (22, 20, 32))
    draw = ImageDraw.Draw(section)

    f_id = load_font(15, bold=True)
    f_sub = load_font(12, bold=False)
    f_badge = load_font(15, bold=True)

    for i, item in enumerate(draw_items):
        group, anim_id, zh_name, needs_draw, bv, stem, box, note = item
        r, c = divmod(i, cols)
        x = pad + c * (cell_w + pad)
        y = pad + r * (cell_h + label_h + pad)

        frame_path = FRAMES_ROOT / bv / f"{stem}.png"
        if not frame_path.exists():
            raise FileNotFoundError(f"Missing extracted frame: {frame_path}")

        im = Image.open(frame_path).convert("RGB").crop(box)
        scale = min((cell_w - 8) / im.width, (cell_h - 8) / im.height)
        nw, nh = max(1, int(round(im.width * scale))), max(1, int(round(im.height * scale)))
        im_r = im.resize((nw, nh), Image.NEAREST)

        # Card background & border
        border_col = (224, 118, 72) if needs_draw else (112, 96, 178)
        draw.rectangle([x - 2, y - 2, x + cell_w + 1, y + cell_h + label_h + 1], outline=border_col, width=2)
        draw.rectangle([x, y, x + cell_w, y + cell_h], fill=(32, 29, 46))
        section.paste(im_r, (x + (cell_w - nw) // 2, y + (cell_h - nh) // 2))

        # Badge top-right
        if needs_draw:
            bx0, by0, bx1, by1 = x + cell_w - 64, y + 6, x + cell_w - 6, y + 30
            draw.rectangle([bx0, by0, bx1, by1], fill=(214, 78, 52), outline=(255, 224, 200), width=1)
            draw.text((bx0 + 13, by0 + 2), "补画", fill=(255, 255, 255), font=f_badge)
        else:
            bx0, by0, bx1, by1 = x + cell_w - 64, y + 6, x + cell_w - 6, y + 30
            draw.rectangle([bx0, by0, bx1, by1], fill=(54, 146, 98), outline=(204, 255, 224), width=1)
            draw.text((bx0 + 13, by0 + 2), "原帧", fill=(255, 255, 255), font=f_badge)

        # Label footer
        footer_bg = (58, 36, 36) if needs_draw else (38, 34, 58)
        draw.rectangle([x, y + cell_h, x + cell_w, y + cell_h + label_h], fill=footer_bg)
        title = f"{anim_id} · {zh_name}"
        if needs_draw:
            title += " [补画]"
        draw.text((x + 8, y + cell_h + 6), title, fill=(250, 245, 255), font=f_id)
        draw.text((x + 8, y + cell_h + 31), note, fill=(195, 188, 224), font=f_sub)

    return section


def main():
    cols = 5
    big_orig = sum(1 for p in BIG_POSES if not p[3])
    big_draw = sum(1 for p in BIG_POSES if p[3])
    mini_orig = sum(1 for p in MINI_POSES if not p[3])
    mini_draw = sum(1 for p in MINI_POSES if p[3])
    total = len(BIG_POSES) + len(MINI_POSES)

    big_img = render_section(BIG_POSES, cols=cols)
    mini_img = render_section(MINI_POSES, cols=cols)

    title_h = 56
    sec_h = 44
    total_w = max(big_img.width, mini_img.width)
    total_h = title_h + sec_h + big_img.height + sec_h + mini_img.height + 12

    canvas = Image.new("RGB", (total_w, total_h), (16, 14, 24))
    draw = ImageDraw.Draw(canvas)
    f_title = load_font(24, bold=True)
    f_sec = load_font(19, bold=True)
    f_meta = load_font(14, bold=False)

    draw.text(
        (16, 12),
        f"agy-mascot 氖猫动作参考总览（{total} 个动作：原帧 {big_orig + mini_orig} / 补画 {big_draw + mini_draw}）",
        fill=(248, 242, 255),
        font=f_title,
    )
    draw.text(
        (total_w - 500, 20),
        "大氖猫原生 77×122 px · 小氖猫实测 46×61 px · 橙框=补画底图",
        fill=(210, 198, 245),
        font=f_meta,
    )

    y = title_h
    draw.rectangle([0, y, total_w, y + sec_h], fill=(34, 28, 54))
    draw.text(
        (16, y + 9),
        f"一、大氖猫（{len(BIG_POSES)} 个动作：原帧 {big_orig} / 补画 {big_draw}）",
        fill=(238, 224, 255),
        font=f_sec,
    )
    y += sec_h
    canvas.paste(big_img, (0, y))
    y += big_img.height

    draw.rectangle([0, y, total_w, y + sec_h], fill=(34, 28, 54))
    draw.text(
        (16, y + 9),
        f"二、小氖猫（{len(MINI_POSES)} 个动作：原帧 {mini_orig} / 补画 {mini_draw}，实测原生尺寸 46×61 艺术像素）",
        fill=(238, 224, 255),
        font=f_sec,
    )
    y += sec_h
    canvas.paste(mini_img, (0, y))

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(OUT_PATH)
    print(f"Saved {OUT_PATH} ({canvas.width}x{canvas.height})")


if __name__ == "__main__":
    main()
