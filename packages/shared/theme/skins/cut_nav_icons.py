#!/usr/bin/env python3
"""Cut a 2x2 chibi sticker sprite sheet on solid white background into 4 transparent WebP nav icons.

Usage:
  python3 packages/shared/theme/skins/cut_nav_icons.py <skin_id> <source_image_path> [--preview <preview_png>]

Outputs 128x128 RGBA WebP icons (`discover`, `charts`, `songlists`, `favorites`) into:
  - packages/shared/theme/skins/assets/nav/<skin_id>/
  - packages/mobile/assets/skins/nav/<skin_id>/
"""

from __future__ import annotations

import argparse
from collections import deque
from pathlib import Path
import sys
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[4]
WEB_OUT_BASE = REPO_ROOT / "packages/shared/theme/skins/assets/nav"
MOBILE_OUT_BASE = REPO_ROOT / "packages/mobile/assets/skins/nav"

QUADRANT_NAMES = ("discover", "charts", "songlists", "favorites")
TARGET_SIZE = 128


def remove_outer_white_background(img: Image.Image) -> Image.Image:
    """Flood-fill exterior near-white pixels to transparent, preserving interior whites (eyes/teeth)."""
    rgba = img.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()

    def is_bg_seed(r: int, g: int, b: int) -> bool:
        # Pure/near white exterior pixels with low chroma
        hi = max(r, g, b)
        lo = min(r, g, b)
        return lo >= 232 and (hi - lo) <= 18

    visited = bytearray(w * h)
    q: deque[tuple[int, int]] = deque()

    # Seed from all 4 outer edges of the quadrant
    for x in range(w):
        for y in (0, h - 1):
            r, g, b, _ = px[x, y]
            if is_bg_seed(r, g, b):
                idx = y * w + x
                if not visited[idx]:
                    visited[idx] = 1
                    q.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            r, g, b, _ = px[x, y]
            if is_bg_seed(r, g, b):
                idx = y * w + x
                if not visited[idx]:
                    visited[idx] = 1
                    q.append((x, y))

    # BFS flood fill across connected exterior white background
    while q:
        cx, cy = q.popleft()
        px[cx, cy] = (0, 0, 0, 0)
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                idx = ny * w + nx
                if not visited[idx]:
                    r, g, b, _ = px[nx, ny]
                    if is_bg_seed(r, g, b):
                        visited[idx] = 1
                        q.append((nx, ny))

    # Soften 1-2px outer anti-aliased fringe pixels touching transparent background
    # (2 passes un-premultiply white matte so icons look crisp on BOTH dark and light nav bars)
    for _pass in range(2):
        fringe_updates: list[tuple[int, int, tuple[int, int, int, int]]] = []
        for y in range(1, h - 1):
            for x in range(1, w - 1):
                r, g, b, a = px[x, y]
                if a == 0:
                    continue
                touches_bg = (
                    px[x - 1, y][3] == 0
                    or px[x + 1, y][3] == 0
                    or px[x, y - 1][3] == 0
                    or px[x, y + 1][3] == 0
                )
                if not touches_bg:
                    continue
                lum = (r + g + b) / 3.0
                sat = max(r, g, b) - min(r, g, b)
                if lum >= 195 and sat <= 34:
                    alpha = max(0, min(255, int((244 - lum) * 5.2)))
                    if alpha <= 28:
                        fringe_updates.append((x, y, (0, 0, 0, 0)))
                    else:
                        factor = alpha / 255.0
                        nr = max(0, min(255, int((r - 255 * (1 - factor)) / factor)))
                        ng = max(0, min(255, int((g - 255 * (1 - factor)) / factor)))
                        nb = max(0, min(255, int((b - 255 * (1 - factor)) / factor)))
                        fringe_updates.append((x, y, (nr, ng, nb, alpha)))

        for x, y, val in fringe_updates:
            px[x, y] = val

    return rgba


def crop_and_center(rgba: Image.Image, target_size: int = TARGET_SIZE, padding_ratio: float = 0.06) -> Image.Image:
    bbox = rgba.getbbox()
    if bbox is None:
        raise ValueError("Quadrant became completely empty after background removal")
    cropped = rgba.crop(bbox)
    cw, ch = cropped.size
    inner_max = int(round(target_size * (1.0 - padding_ratio * 2)))
    scale = min(inner_max / cw, inner_max / ch)
    nw = max(1, int(round(cw * scale)))
    nh = max(1, int(round(ch * scale)))
    resized = cropped.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (target_size, target_size), (0, 0, 0, 0))
    ox = (target_size - nw) // 2
    oy = (target_size - nh) // 2
    canvas.paste(resized, (ox, oy), resized)
    return canvas


def main() -> int:
    parser = argparse.ArgumentParser(description="Cut 2x2 chibi icon sprite sheet into 4 transparent WebP icons.")
    parser.add_argument("skin_id", help="Skin ID (e.g. ip_spongebob) or 'multi' when using --targets")
    parser.add_argument("source", type=Path, help="Source 2x2 image path")
    parser.add_argument("--preview", type=Path, default=None, help="Optional preview PNG over light & dark strips")
    parser.add_argument(
        "--targets",
        type=str,
        default=None,
        help="Optional comma-separated 4 targets as skin_id:icon_key for TL,TR,BL,BR",
    )
    parser.add_argument("--web-only", action="store_true", help="Write only to shared Web/Desktop nav assets")
    args = parser.parse_args()

    src = Image.open(args.source).convert("RGBA")
    w, h = src.size
    hw, hh = w // 2, h // 2
    boxes = (
        (0, 0, hw, hh),      # TL
        (hw, 0, w, hh),      # TR
        (0, hh, hw, h),      # BL
        (hw, hh, w, h),      # BR
    )

    if args.targets:
        parsed_targets = [tuple(item.split(":", 1)) for item in args.targets.split(",")]
        if len(parsed_targets) != 4 or any(len(pair) != 2 for pair in parsed_targets):
            raise ValueError("--targets must contain exactly 4 skin_id:icon_key pairs")
    else:
        parsed_targets = [(args.skin_id, name) for name in QUADRANT_NAMES]

    results: list[tuple[str, Image.Image]] = []
    for (target_skin, icon_key), box in zip(parsed_targets, boxes):
        quad = src.crop(box)
        transparent = remove_outer_white_background(quad)
        icon = crop_and_center(transparent, TARGET_SIZE)
        results.append((f"{target_skin}/{icon_key}", icon))

        out_dirs = [WEB_OUT_BASE / target_skin]
        if not args.web_only and icon_key != "history":
            out_dirs.append(MOBILE_OUT_BASE / target_skin)
        for out_dir in out_dirs:
            out_dir.mkdir(parents=True, exist_ok=True)
            out_path = out_dir / f"{icon_key}.webp"
            icon.save(out_path, format="WEBP", quality=92, method=6, lossless=False)
        size_kb = (WEB_OUT_BASE / target_skin / f"{icon_key}.webp").stat().st_size / 1024
        print(f"wrote {target_skin}/{icon_key}.webp ({TARGET_SIZE}x{TARGET_SIZE}, {size_kb:.1f} KB)")

    if args.preview:
        # Render 4 icons on top light bar (#FAF5E4) and bottom dark bar (#181822)
        pw = TARGET_SIZE * 4 + 40 * 5
        ph = TARGET_SIZE * 2 + 40 * 3
        sheet = Image.new("RGBA", (pw, ph), (250, 245, 228, 255))
        dark_band = Image.new("RGBA", (pw, ph // 2), (24, 24, 34, 255))
        sheet.paste(dark_band, (0, ph // 2))
        for i, (_, icon) in enumerate(results):
            x = 40 + i * (TARGET_SIZE + 40)
            sheet.alpha_composite(icon, (x, 30))
            sheet.alpha_composite(icon, (x, ph // 2 + 30))
        args.preview.parent.mkdir(parents=True, exist_ok=True)
        sheet.save(args.preview)
        print(f"wrote preview {args.preview}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
