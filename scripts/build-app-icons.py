#!/usr/bin/env python3
"""Build the desktop app icon suite from the raw logo."""

from __future__ import annotations

import argparse
import io
import struct
import sys
from pathlib import Path

try:
    import numpy as np
    from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter, ImageFont
except ImportError as error:
    print(
        f"error: missing icon dependencies: {error}. "
        "Run `python -m pip install -r scripts/requirements-icons.txt`.",
        file=sys.stderr,
    )
    raise SystemExit(2)


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SVG_SOURCE = ROOT / "apps/desktop/build/source/logo_master.svg"
DEFAULT_SMALL_SVG_SOURCE = ROOT / "apps/desktop/build/source/logo_master_small.svg"
DEFAULT_DARK_SVG_SOURCE = ROOT / "apps/desktop/build/source/logo_master_dark.svg"
DEFAULT_DARK_SMALL_SVG_SOURCE = ROOT / "apps/desktop/build/source/logo_master_dark_small.svg"
DEFAULT_SOURCE = ROOT / "apps/desktop/build/source/logo_raw.png"
DEFAULT_OUT = ROOT / "apps/desktop/build"
DEFAULT_PREVIEW = ROOT / "preview.png"
RENDERER_LOGO = ROOT / "apps/desktop/src/renderer/assets/app-logo.svg"

MASTER_SIZE = 1024
BODY_LONG_EDGE = 820
TASKBAR_FILL_RATIO = 0.94
MIN_SAFE_MARGIN = 90
BACKGROUND_THRESHOLD = 20
SMALL_ICO_SIZES = (16, 24, 32)
ICO_SIZES = (16, 24, 32, 48, 64, 128, 256)
GOLD = (185, 130, 51)

ICNS_TREE = (
    ("icp4", 16),
    ("icp5", 32),
    ("icp6", 48),
    ("ic07", 128),
    ("ic08", 256),
    ("ic09", 512),
    ("ic10", 1024),
    ("ic11", 32),
    ("ic12", 64),
    ("ic13", 256),
    ("ic14", 512),
)


def fail(message: str) -> None:
    print(f"error: {message}", file=sys.stderr)
    raise SystemExit(1)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Generate the desktop app icon suite.")
    parser.add_argument("--source", type=Path, default=None, help="Raw logo image (PNG/JPEG).")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="Output build resource directory.")
    parser.add_argument("--preview", type=Path, default=DEFAULT_PREVIEW, help="Preview PNG path.")
    return parser.parse_args()


def require_vector_dependencies():
    try:
        import resvg_py
        import vtracer
    except ImportError as error:
        fail(
            "missing icon dependencies: "
            f"{error}. Run `python -m pip install -r scripts/requirements-icons.txt`."
        )
    return vtracer, resvg_py


def save_source_copy(source: Path) -> Path:
    if source.suffix.lower() == ".svg":
        DEFAULT_SVG_SOURCE.parent.mkdir(parents=True, exist_ok=True)
        if source.resolve() == DEFAULT_SVG_SOURCE.resolve():
            return source
        DEFAULT_SVG_SOURCE.write_text(source.read_text(encoding="utf-8"), encoding="utf-8")
        print(f"source  {source} -> {DEFAULT_SVG_SOURCE.relative_to(ROOT)}")
        return DEFAULT_SVG_SOURCE

    DEFAULT_SOURCE.parent.mkdir(parents=True, exist_ok=True)
    if source.resolve() == DEFAULT_SOURCE.resolve():
        return source

    with Image.open(source) as image:
        if image.mode in ("RGBA", "LA"):
            image.convert("RGBA").save(DEFAULT_SOURCE, optimize=True)
        else:
            image.convert("RGB").save(DEFAULT_SOURCE, optimize=True)
    print(f"source  {source} -> {DEFAULT_SOURCE.relative_to(ROOT)}")
    return DEFAULT_SOURCE


def resolve_source(explicit: Path | None) -> Path:
    if explicit is not None:
        source = explicit if explicit.is_absolute() else (ROOT / explicit)
        if not source.exists():
            fail(f"source image not found: {source}")
        return save_source_copy(source)

    if DEFAULT_SVG_SOURCE.exists():
        return DEFAULT_SVG_SOURCE

    if DEFAULT_SOURCE.exists():
        return DEFAULT_SOURCE

    for candidate in (ROOT / "logo.jpg", ROOT / "logo.png"):
        if candidate.exists():
            return save_source_copy(candidate)

    fail(
        "no source image found. Pass --source, or place logo_master.svg / logo.jpg / logo.png."
    )


def remove_white_background(image: Image.Image) -> tuple[Image.Image, Image.Image]:
    rgb = image.convert("RGB")
    work = rgb.copy()
    sentinel = (255, 0, 255)
    seeds = (
        (0, 0),
        (work.width - 1, 0),
        (0, work.height - 1),
        (work.width - 1, work.height - 1),
    )
    for seed in seeds:
        if work.getpixel(seed) != sentinel:
            ImageDraw.floodfill(work, seed, sentinel, thresh=BACKGROUND_THRESHOLD)

    pixels = np.asarray(work)
    background = np.all(pixels == sentinel, axis=2)
    foreground = ~background
    coverage = float(foreground.mean())
    if coverage < 0.01 or coverage > 0.95:
        fail(f"background removal produced an implausible foreground coverage: {coverage:.1%}")

    alpha = Image.fromarray(np.where(foreground, 255, 0).astype("uint8"), "L")
    alpha = alpha.filter(ImageFilter.MinFilter(3))
    alpha = alpha.filter(ImageFilter.GaussianBlur(0.65))
    return rgb, alpha


def bleed_edge_colors(rgb: Image.Image, alpha: Image.Image) -> Image.Image:
    colors = np.asarray(rgb).astype(np.float32)
    coverage = np.asarray(alpha).astype(np.float32) / 255.0
    core = coverage > 0.90
    premultiplied = colors * core[:, :, None]
    core_alpha = Image.fromarray((core * 255).astype("uint8"), "L")

    blurred_colors = np.asarray(
        Image.fromarray(np.clip(premultiplied, 0, 255).astype("uint8"), "RGB").filter(
            ImageFilter.GaussianBlur(4)
        )
    ).astype(np.float32)
    blurred_alpha = np.asarray(core_alpha.filter(ImageFilter.GaussianBlur(4))).astype(np.float32) / 255.0
    bleed = blurred_colors / np.maximum(blurred_alpha[:, :, None], 1e-6)
    edge_weight = np.clip((0.90 - coverage) / 0.60, 0.0, 1.0)[:, :, None]
    output = colors * (1.0 - edge_weight) + bleed * edge_weight

    result = Image.fromarray(np.clip(output, 0, 255).astype("uint8"), "RGB").convert("RGBA")
    result.putalpha(alpha)
    return result


def compose_master(raw: Image.Image, master_path: Path) -> Image.Image:
    if raw.mode in ("RGBA", "LA") and raw.getchannel("A").getextrema()[0] < 250:
        rgba = raw.convert("RGBA")
        alpha = rgba.getchannel("A")
    else:
        rgb, alpha = remove_white_background(raw)
        rgba = bleed_edge_colors(rgb, alpha)

    opaque = alpha.point(lambda value: 255 if value > 8 else 0)
    bbox = opaque.getbbox()
    if bbox is None:
        fail("the source image has no visible foreground")

    cropped = rgba.crop(bbox)
    scale = BODY_LONG_EDGE / max(cropped.size)
    resized = cropped.resize(
        (max(1, round(cropped.width * scale)), max(1, round(cropped.height * scale))),
        Image.Resampling.LANCZOS,
    )

    master = Image.new("RGBA", (MASTER_SIZE, MASTER_SIZE), (0, 0, 0, 0))
    master.alpha_composite(
        resized,
        ((MASTER_SIZE - resized.width) // 2, (MASTER_SIZE - resized.height) // 2),
    )
    master.save(master_path, optimize=True)
    return master


def vectorize(master_path: Path, svg_path: Path, vtracer) -> None:
    vtracer.convert_image_to_svg_py(
        str(master_path),
        str(svg_path),
        colormode="color",
        hierarchical="stacked",
        mode="spline",
        filter_speckle=4,
        color_precision=6,
        layer_difference=24,
        corner_threshold=60,
        length_threshold=4.0,
        max_iterations=10,
        splice_threshold=45,
        path_precision=2,
    )

    svg = svg_path.read_text(encoding="utf-8")
    if "<image" in svg.lower():
        fail("vectorizer embedded a raster image in icon.svg")
    if "viewBox=" not in svg:
        svg = svg.replace(
            "<svg ",
            f'<svg viewBox="0 0 {MASTER_SIZE} {MASTER_SIZE}" ',
            1,
        )
    if "<title>" not in svg.lower():
        insert_at = svg.find(">", svg.find("<svg")) + 1
        svg = svg[:insert_at] + "\n<title>Music note app icon</title>" + svg[insert_at:]
    svg_path.write_text(svg, encoding="utf-8")


def render_svg(svg_path: Path, size: int, resvg_py) -> Image.Image:
    payload = resvg_py.svg_to_bytes(
        svg_path=str(svg_path),
        width=size,
        height=size,
    )
    image = Image.open(io.BytesIO(bytes(payload))).convert("RGBA")
    if image.size != (size, size):
        fail(f"SVG render returned {image.size} for {size}x{size}")
    return image


def _rgb_hsv_arrays(image: Image.Image):
    colors = np.asarray(image.convert("RGBA")).astype(np.float32)
    rgb = colors[:, :, :3]
    alpha = colors[:, :, 3]
    maximum = rgb.max(axis=2)
    minimum = rgb.min(axis=2)
    delta = maximum - minimum
    saturation = np.where(maximum > 0, delta / np.maximum(maximum, 1e-6), 0)

    hue = np.zeros_like(maximum)
    nonzero = delta > 1e-6
    red = rgb[:, :, 0]
    green = rgb[:, :, 1]
    blue = rgb[:, :, 2]
    red_mask = (maximum == red) & nonzero
    green_mask = (maximum == green) & nonzero
    blue_mask = (maximum == blue) & nonzero
    hue[red_mask] = ((green[red_mask] - blue[red_mask]) / delta[red_mask]) % 6
    hue[green_mask] = ((blue[green_mask] - red[green_mask]) / delta[green_mask]) + 2
    hue[blue_mask] = ((red[blue_mask] - green[blue_mask]) / delta[blue_mask]) + 4
    hue /= 6
    return rgb, alpha, hue, saturation, maximum


def plaid_mask(image: Image.Image) -> np.ndarray:
    rgb, alpha, hue, saturation, maximum = _rgb_hsv_arrays(image)
    gold = (
        (hue > 0.055)
        & (hue < 0.20)
        & (saturation > 0.18)
        & (maximum > 75)
        & (alpha > 20)
    )
    white = (saturation < 0.09) & (maximum > 225) & (alpha > 20)

    gold_image = Image.fromarray((gold * 255).astype("uint8"), "L")
    near_gold = np.asarray(gold_image.filter(ImageFilter.MaxFilter(7))) > 0
    white_keyline = white & near_gold

    gray_values = rgb.mean(axis=2).astype(np.float32)
    windows = np.lib.stride_tricks.sliding_window_view(gray_values, (5, 5))
    local_mean = windows.mean(axis=(-2, -1))
    local_mean_square = (windows * windows).mean(axis=(-2, -1))
    mean = np.pad(local_mean, ((2, 2), (2, 2)), mode="edge")
    mean_square = np.pad(local_mean_square, ((2, 2), (2, 2)), mode="edge")
    variance = np.maximum(0.0, mean_square - mean * mean)
    high_frequency = (
        np.asarray(
            Image.fromarray(((variance > 16) * 255).astype("uint8"), "L").filter(
                ImageFilter.MaxFilter(9)
            )
        )
        > 0
    )
    return high_frequency & (alpha > 10) & (~gold) & (~white_keyline)


def optimize_small_size(image: Image.Image, size: int) -> Image.Image:
    high_scale = 8
    high_size = size * high_scale
    high = image.resize((high_size, high_size), Image.Resampling.LANCZOS)
    fill_mask = plaid_mask(high)

    colors = np.asarray(high).astype(np.float32)
    alpha = colors[:, :, 3:4] / 255.0
    pink = np.array([250, 170, 195], dtype=np.float32)
    filled = colors[:, :, :3] * alpha + pink * (1.0 - alpha)
    blurred = np.asarray(
        Image.fromarray(np.clip(filled, 0, 255).astype("uint8"), "RGB").filter(
            ImageFilter.GaussianBlur(max(2.0, size * 0.25))
        )
    ).astype(np.float32)
    smoothed = np.where(fill_mask[:, :, None], blurred, colors[:, :, :3])

    core = Image.fromarray(np.clip(smoothed, 0, 255).astype("uint8"), "RGB").convert("RGBA")
    core.putalpha(high.getchannel("A"))

    rim_radius = max(1, round(0.25 * high_scale))
    widened = core.getchannel("A").filter(ImageFilter.MaxFilter(rim_radius * 2 + 1))
    rim_mask = ImageChops.subtract(widened, core.getchannel("A"))
    rim = Image.new("RGBA", core.size, GOLD + (255,))
    rim.putalpha(rim_mask)

    composed = Image.new("RGBA", core.size, (0, 0, 0, 0))
    composed.alpha_composite(rim)
    composed.alpha_composite(core)
    output = composed.resize((size, size), Image.Resampling.BOX)

    red, green, blue, alpha_channel = output.split()
    rgb = ImageEnhance.Contrast(Image.merge("RGB", (red, green, blue))).enhance(1.16)
    rgb = ImageEnhance.Color(rgb).enhance(1.18)
    red, green, blue = rgb.split()
    return Image.merge("RGBA", (red, green, blue, alpha_channel))


def write_ico(path: Path, images: dict[int, Image.Image]) -> None:
    entries: list[tuple[int, bytes]] = []
    for size in ICO_SIZES:
        image = images[size].convert("RGBA")
        if size == 256:
            buffer = io.BytesIO()
            image.save(buffer, format="PNG", optimize=True)
            payload = buffer.getvalue()
        else:
            pixels = np.asarray(image)
            bgra = pixels[:, :, [2, 1, 0, 3]][::-1].tobytes()
            and_row_bytes = ((size + 31) // 32) * 4
            and_mask = b"\x00" * (and_row_bytes * size)
            header = struct.pack(
                "<IiiHHIIiiII",
                40,
                size,
                size * 2,
                1,
                32,
                0,
                len(bgra) + len(and_mask),
                0,
                0,
                0,
                0,
            )
            payload = header + bgra + and_mask
        entries.append((size, payload))

    offset = 6 + 16 * len(entries)
    directory = bytearray()
    body = bytearray()
    for size, payload in entries:
        dimension = 0 if size == 256 else size
        directory.extend(
            struct.pack("<BBBBHHII", dimension, dimension, 0, 0, 1, 32, len(payload), offset)
        )
        body.extend(payload)
        offset += len(payload)

    path.write_bytes(struct.pack("<HHH", 0, 1, len(entries)) + directory + body)


def write_icns(path: Path, images: dict[int, Image.Image]) -> None:
    typed_payloads: list[tuple[str, bytes]] = []
    for icon_type, size in ICNS_TREE:
        buffer = io.BytesIO()
        images[size].convert("RGBA").save(buffer, format="PNG", optimize=True)
        typed_payloads.append((icon_type, buffer.getvalue()))

    toc_payload = bytearray()
    body = bytearray()
    for icon_type, payload in typed_payloads:
        entry_length = 8 + len(payload)
        toc_payload.extend(icon_type.encode("ascii"))
        toc_payload.extend(struct.pack(">I", entry_length))
        body.extend(icon_type.encode("ascii"))
        body.extend(struct.pack(">I", entry_length))
        body.extend(payload)

    toc = b"TOC " + struct.pack(">I", 8 + len(toc_payload)) + bytes(toc_payload)
    total = 8 + len(toc) + len(body)
    path.write_bytes(b"icns" + struct.pack(">I", total) + toc + bytes(body))


def load_font(size: int, bold: bool = False):
    names = (
        "C:/Windows/Fonts/segoeuib.ttf" if bold else "C:/Windows/Fonts/segoeui.ttf",
        "C:/Windows/Fonts/arialbd.ttf" if bold else "C:/Windows/Fonts/arial.ttf",
    )
    for name in names:
        if Path(name).exists():
            return ImageFont.truetype(name, size)
    return ImageFont.load_default()


def checkerboard(width: int, height: int, tile: int = 32) -> Image.Image:
    board = Image.new("RGBA", (width, height), (255, 255, 255, 255))
    draw = ImageDraw.Draw(board)
    for y in range(0, height, tile):
        for x in range(0, width, tile):
            if (x // tile + y // tile) % 2:
                draw.rectangle([x, y, x + tile - 1, y + tile - 1], fill=(218, 218, 218, 255))
    return board


def make_preview(master: Image.Image, icons: dict[int, Image.Image], preview_path: Path) -> None:
    width, height = 1600, 1180
    canvas = checkerboard(width, height)
    draw = ImageDraw.Draw(canvas, "RGBA")
    title_font = load_font(34, bold=True)
    heading_font = load_font(22, bold=True)
    body_font = load_font(18)
    small_font = load_font(15)

    draw.text((56, 38), "Desktop app icon suite", font=title_font, fill=(24, 24, 28, 255))
    draw.text(
        (56, 84),
        "Transparent master + vector source + Windows ICO + macOS ICNS",
        font=body_font,
        fill=(72, 72, 80, 255),
    )

    draw.rounded_rectangle(
        [48, 130, 692, 820],
        radius=24,
        fill=(255, 255, 255, 224),
        outline=(190, 190, 196, 255),
        width=1,
    )
    draw.text((78, 154), "1024 master / 820px safe area", font=heading_font, fill=(24, 24, 28, 255))
    master_view = master.resize((512, 512), Image.Resampling.LANCZOS)
    canvas.alpha_composite(master_view, (114, 216))
    safe_left = 114 + round((512 - 410) / 2)
    safe_top = 216 + round((512 - 410) / 2)
    draw.rectangle(
        [safe_left, safe_top, safe_left + 410, safe_top + 410],
        outline=(237, 45, 122, 160),
        width=2,
    )
    draw.text((78, 752), "RGBA · transparent · defringed", font=body_font, fill=(72, 72, 80, 255))
    draw.text((78, 780), "4× preview · 820px body long edge", font=small_font, fill=(108, 108, 116, 255))

    draw.rounded_rectangle(
        [724, 130, 1552, 820],
        radius=24,
        fill=(255, 255, 255, 224),
        outline=(190, 190, 196, 255),
        width=1,
    )
    draw.text((754, 154), "Native sizes", font=heading_font, fill=(24, 24, 28, 255))

    positions = {
        256: (820, 218),
        128: (1190, 218),
        64: (1430, 218),
        48: (1430, 410),
    }
    for size, (x, y) in positions.items():
        image = icons[size]
        canvas.alpha_composite(image, (x, y))
        draw.text((x, y + size + 10), f"{size}×{size}", font=small_font, fill=(88, 88, 96, 255))

    small_positions = {
        32: (820, 470),
        24: (1080, 470),
        16: (1260, 470),
    }
    for size, (x, y) in small_positions.items():
        image = icons[size]
        zoom = image.resize((size * 8, size * 8), Image.Resampling.NEAREST)
        canvas.alpha_composite(zoom, (x, y))
        draw.text(
            (x, y + size * 8 + 10),
            f"{size}×{size} at 8× zoom",
            font=small_font,
            fill=(88, 88, 96, 255),
        )

    draw.rounded_rectangle(
        [48, 854, 1552, 1128],
        radius=24,
        fill=(17, 17, 19, 255),
        outline=(58, 58, 64, 255),
        width=1,
    )
    draw.text((78, 880), "Dark taskbar / white-halo check", font=heading_font, fill=(248, 248, 250, 255))
    dark_y = 930
    x = 90
    for size in (128, 64, 48, 32, 24, 16):
        image = icons[size]
        canvas.alpha_composite(image, (x, dark_y + (128 - size) // 2))
        draw.text((x, 1010), f"{size}", font=small_font, fill=(184, 184, 192, 255))
        x += 210 if size >= 64 else 140

    draw.text(
        (78, 1090),
        "Source: logo_master.svg · icon.svg is a native vector master · 16–256 use 94% taskbar framing",
        font=small_font,
        fill=(160, 160, 168, 255),
    )
    canvas.convert("RGB").save(preview_path, optimize=True)


def png_dimensions(data: bytes) -> tuple[int, int]:
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        fail("expected PNG bytes")
    return struct.unpack(">II", data[16:24])


def parse_ico(path: Path) -> list[tuple[int, int, int]]:
    data = path.read_bytes()
    reserved, image_type, count = struct.unpack_from("<HHH", data, 0)
    if reserved != 0 or image_type != 1:
        fail(f"invalid ICO header: {path}")
    result: list[tuple[int, int, int]] = []
    for index in range(count):
        width, height, _, _, planes, bits, length, offset = struct.unpack_from(
            "<BBBBHHII", data, 6 + index * 16
        )
        width = 256 if width == 0 else width
        height = 256 if height == 0 else height
        payload = data[offset : offset + length]
        if payload[:8] == b"\x89PNG\r\n\x1a\n":
            png_width, png_height = png_dimensions(payload)
            if (png_width, png_height) != (width, height):
                fail(f"ICO PNG entry dimensions do not match its directory: {width}x{height}")
        else:
            header_width, header_height, header_planes, header_bits = struct.unpack_from(
                "<iiHH", payload, 4
            )
            if (header_width, header_height // 2, header_planes, header_bits) != (
                width,
                height,
                planes,
                bits,
            ):
                fail(f"ICO BMP entry header mismatch: {width}x{height}")
        result.append((width, height, bits))
    return result


def parse_icns(path: Path) -> list[tuple[str, bytes]]:
    data = path.read_bytes()
    if data[:4] != b"icns":
        fail(f"invalid ICNS magic: {path}")
    total = struct.unpack_from(">I", data, 4)[0]
    if total != len(data):
        fail(f"ICNS length mismatch: header={total}, actual={len(data)}")
    entries: list[tuple[str, bytes]] = []
    offset = 8
    while offset < len(data):
        icon_type = data[offset : offset + 4].decode("ascii")
        length = struct.unpack_from(">I", data, offset + 4)[0]
        if length < 8 or offset + length > len(data):
            fail(f"invalid ICNS entry {icon_type!r}")
        payload = data[offset + 8 : offset + length]
        if icon_type != "TOC ":
            entries.append((icon_type, payload))
        offset += length
    return entries


def edge_white_fraction(image: Image.Image) -> float:
    rgba = np.asarray(image.convert("RGBA")).astype(np.uint8)
    alpha = image.convert("RGBA").getchannel("A")
    eroded = alpha.filter(ImageFilter.MinFilter(3))
    ring = (np.asarray(alpha) > 0) & (np.asarray(eroded) == 0)
    if not ring.any():
        return 1.0
    rgb = rgba[:, :, :3].astype(np.int16)
    near_white = (rgb.min(axis=2) > 230) & ((rgb.max(axis=2) - rgb.min(axis=2)) < 24)
    return float((ring & near_white).sum() / ring.sum())


def validate_outputs(master_path: Path, svg_path: Path, icons: dict[int, Image.Image], out_dir: Path) -> None:
    with Image.open(master_path) as master:
        if master.size != (MASTER_SIZE, MASTER_SIZE) or master.mode != "RGBA":
            fail("master must be 1024x1024 RGBA")
        alpha = master.getchannel("A")
        bbox = alpha.point(lambda value: 255 if value > 8 else 0).getbbox()
        if bbox is None:
            fail("master has no opaque pixels")
        left, top, right, bottom = bbox
        if max(right - left, bottom - top) != BODY_LONG_EDGE:
            fail(f"master body long edge is {max(right - left, bottom - top)}, expected {BODY_LONG_EDGE}")
        margins = (left, top, MASTER_SIZE - right, MASTER_SIZE - bottom)
        if min(margins) < MIN_SAFE_MARGIN:
            fail(f"master safe margin too small: {margins}")
        if any(alpha.getpixel(point) != 0 for point in [(0, 0), (1023, 0), (0, 1023), (1023, 1023)]):
            fail("master corners must be transparent")
        if edge_white_fraction(master) > 0.12:
            fail(f"master outer edge still has a white matte ({edge_white_fraction(master):.1%})")

    svg = svg_path.read_text(encoding="utf-8").lower()
    if "<image" in svg or "viewbox=" not in svg:
        fail("icon.svg must be a true vector with a viewBox")

    ico_entries = parse_ico(out_dir / "icon.ico")
    if [size for size, _, _ in ico_entries] != list(ICO_SIZES):
        fail(f"ICO sizes mismatch: {ico_entries}")
    if any(bits != 32 for _, _, bits in ico_entries):
        fail("all ICO entries must be 32-bit")

    icns_entries = parse_icns(out_dir / "icon.icns")
    types = [icon_type for icon_type, _ in icns_entries]
    expected_types = [icon_type for icon_type, _ in ICNS_TREE]
    if types != expected_types:
        fail(f"ICNS tree mismatch: {types}")
    for icon_type, payload in icns_entries:
        png_width, png_height = png_dimensions(payload)
        expected = dict(ICNS_TREE)[icon_type]
        if (png_width, png_height) != (expected, expected):
            fail(f"ICNS {icon_type} is {png_width}x{png_height}, expected {expected}")

    reference = {
        16: icons[16],
        24: icons[24],
        32: icons[32],
        48: icons[48],
        64: icons[64],
        128: icons[128],
        256: icons[256],
    }
    for size, image in reference.items():
        path = out_dir / "icons" / f"icon_{size}.png"
        with Image.open(path) as saved:
            if saved.size != (size, size) or saved.mode != "RGBA":
                fail(f"generated icon_{size}.png has wrong format")
            white_fraction = edge_white_fraction(saved)
            if white_fraction > 0.16:
                fail(f"icon_{size}.png outer edge still has a white matte ({white_fraction:.1%})")

    if not RENDERER_LOGO.exists():
        fail(f"renderer app-logo.svg not found: {RENDERER_LOGO}")
    renderer_svg = RENDERER_LOGO.read_text(encoding="utf-8").lower()
    if "<image" in renderer_svg or 'viewbox="0 0 1024 1024"' not in renderer_svg:
        fail("renderer app-logo.svg must be a true 1024x1024 vector without embedded raster")

    if DEFAULT_DARK_SVG_SOURCE.exists():
        dark_ico_entries = parse_ico(out_dir / "icon-dark.ico")
        if [size for size, _, _ in dark_ico_entries] != list(ICO_SIZES):
            fail(f"dark ICO sizes mismatch: {dark_ico_entries}")
        if any(bits != 32 for _, _, bits in dark_ico_entries):
            fail("all dark ICO entries must be 32-bit")
        with Image.open(out_dir / "icon-dark.png") as dark_png:
            if dark_png.size != (512, 512) or dark_png.mode != "RGBA":
                fail("icon-dark.png must be 512x512 RGBA")


def print_report(master_path: Path, svg_path: Path, out_dir: Path, preview_path: Path, icons: dict[int, Image.Image]) -> None:
    master = Image.open(master_path)
    alpha = master.getchannel("A")
    bbox = alpha.point(lambda value: 255 if value > 8 else 0).getbbox()
    rows = [
        ("icon.svg", svg_path, "native vector master"),
        ("icon_master_1024.png", master_path, f"RGBA bbox={bbox[2]-bbox[0]}x{bbox[3]-bbox[1]}"),
        ("icon.ico", out_dir / "icon.ico", "16/24/32/48/64/128/256"),
        ("icon.icns", out_dir / "icon.icns", "16 -> 1024 full tree"),
        ("icon.png", out_dir / "icon.png", "512 Linux fallback"),
        *(
            [
                ("icon-dark.ico", out_dir / "icon-dark.ico", "dark-mode runtime 16..256"),
                ("icon-dark.png", out_dir / "icon-dark.png", "dark-mode runtime 512"),
            ]
            if DEFAULT_DARK_SVG_SOURCE.exists()
            else []
        ),
        ("app-logo.svg", RENDERER_LOGO, "sidebar transparent vector"),
        ("preview.png", preview_path, "checkerboard QA"),
    ]
    for label, path, detail in rows:
        try:
            display_path = path.relative_to(ROOT)
        except ValueError:
            display_path = path
        print(f"PASS  {label:<24} {display_path}  {detail}")
    for size in ICO_SIZES:
        tier = "optimized" if size in SMALL_ICO_SIZES else "vector"
        print(f"PASS  {size:>3}x{size:<3} icon               {tier}")


def compose_svg_master(source_svg: Path, dest_svg: Path, master_path: Path, resvg_py) -> Image.Image:
    svg_text = source_svg.read_text(encoding="utf-8")
    if "<image" in svg_text.lower():
        fail("source SVG must not embed a raster image")
    if f'viewBox="0 0 {MASTER_SIZE} {MASTER_SIZE}"' not in svg_text:
        fail(f"source SVG must have viewBox=\"0 0 {MASTER_SIZE} {MASTER_SIZE}\"")
    dest_svg.write_text(svg_text, encoding="utf-8")

    rendered = render_svg(dest_svg, MASTER_SIZE, resvg_py)
    bbox = rendered.getchannel("A").point(lambda value: 255 if value > 8 else 0).getbbox()
    if bbox is None:
        fail("the source SVG has no visible foreground")

    cropped = rendered.crop(bbox)
    scale = BODY_LONG_EDGE / max(cropped.size)
    resized = cropped.resize(
        (max(1, round(cropped.width * scale)), max(1, round(cropped.height * scale))),
        Image.Resampling.LANCZOS,
    )
    master = Image.new("RGBA", (MASTER_SIZE, MASTER_SIZE), (0, 0, 0, 0))
    master.alpha_composite(
        resized,
        ((MASTER_SIZE - resized.width) // 2, (MASTER_SIZE - resized.height) // 2),
    )
    master.save(master_path, optimize=True)
    return master


def render_svg_taskbar_tier(svg_path: Path, size: int, resvg_py) -> Image.Image:
    """Render SVG supersampled and gently cropped to ~94% fill for crisp taskbar presence."""
    high_size = max(size * 8, 256)
    high = render_svg(svg_path, high_size, resvg_py)
    bbox = high.getchannel("A").point(lambda value: 255 if value > 8 else 0).getbbox()
    if bbox is None:
        fail("rendered SVG has no visible foreground")

    cropped = high.crop(bbox)
    target_long = max(1, round(size * TASKBAR_FILL_RATIO))
    scale = target_long / max(cropped.size)
    resized = cropped.resize(
        (max(1, round(cropped.width * scale)), max(1, round(cropped.height * scale))),
        Image.Resampling.LANCZOS,
    )
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    canvas.alpha_composite(
        resized,
        ((size - resized.width) // 2, (size - resized.height) // 2),
    )
    if size in SMALL_ICO_SIZES:
        red, green, blue, alpha_channel = canvas.split()
        rgb = ImageEnhance.Contrast(Image.merge("RGB", (red, green, blue))).enhance(1.06)
        rgb = ImageEnhance.Color(rgb).enhance(1.08)
        red, green, blue = rgb.split()
        return Image.merge("RGBA", (red, green, blue, alpha_channel))
    return canvas


def main() -> None:
    args = parse_args()
    source = resolve_source(args.source)
    out_dir = args.out if args.out.is_absolute() else ROOT / args.out
    preview_path = args.preview if args.preview.is_absolute() else ROOT / args.preview
    out_dir.mkdir(parents=True, exist_ok=True)
    icons_dir = out_dir / "icons"
    icons_dir.mkdir(parents=True, exist_ok=True)

    vtracer, resvg_py = require_vector_dependencies()
    is_svg_source = source.suffix.lower() == ".svg"
    if is_svg_source:
        master = compose_svg_master(
            source, out_dir / "icon.svg", out_dir / "icon_master_1024.png", resvg_py
        )
    else:
        with Image.open(source) as raw:
            master = compose_master(raw, out_dir / "icon_master_1024.png")
        vectorize(out_dir / "icon_master_1024.png", out_dir / "icon.svg", vtracer)

    small_svg_source = DEFAULT_SMALL_SVG_SOURCE if DEFAULT_SMALL_SVG_SOURCE.exists() else None
    icons: dict[int, Image.Image] = {}
    for size in ICO_SIZES:
        if is_svg_source:
            tier_svg = (
                small_svg_source
                if size in SMALL_ICO_SIZES and small_svg_source is not None
                else (out_dir / "icon.svg")
            )
            icon = render_svg_taskbar_tier(tier_svg, size, resvg_py)
        else:
            source_image = render_svg(
                out_dir / "icon.svg", size * 8 if size in SMALL_ICO_SIZES else size, resvg_py
            )
            icon = optimize_small_size(source_image, size) if size in SMALL_ICO_SIZES else source_image
        icons[size] = icon
        icon.save(icons_dir / f"icon_{size}.png", optimize=True)

    icons[512] = master.resize((512, 512), Image.Resampling.LANCZOS)
    icons[1024] = master
    icons[512].save(icons_dir / "icon_512.png", optimize=True)
    icons[1024].save(icons_dir / "icon_1024.png", optimize=True)
    icons[512].save(out_dir / "icon.png", optimize=True)

    write_ico(out_dir / "icon.ico", icons)
    write_icns(out_dir / "icon.icns", icons)

    if is_svg_source and DEFAULT_DARK_SVG_SOURCE.exists():
        dark_small = DEFAULT_DARK_SMALL_SVG_SOURCE if DEFAULT_DARK_SMALL_SVG_SOURCE.exists() else DEFAULT_DARK_SVG_SOURCE
        dark_icons: dict[int, Image.Image] = {}
        for size in ICO_SIZES:
            dark_svg = dark_small if size in SMALL_ICO_SIZES else DEFAULT_DARK_SVG_SOURCE
            dark_icons[size] = render_svg_taskbar_tier(dark_svg, size, resvg_py)
        dark_rendered = render_svg(DEFAULT_DARK_SVG_SOURCE, MASTER_SIZE, resvg_py)
        dark_bbox = dark_rendered.getchannel("A").point(lambda v: 255 if v > 8 else 0).getbbox()
        if dark_bbox is None:
            fail("dark source SVG has no visible foreground")
        dark_cropped = dark_rendered.crop(dark_bbox)
        dark_scale = BODY_LONG_EDGE / max(dark_cropped.size)
        dark_resized = dark_cropped.resize(
            (max(1, round(dark_cropped.width * dark_scale)), max(1, round(dark_cropped.height * dark_scale))),
            Image.Resampling.LANCZOS,
        )
        dark_master = Image.new("RGBA", (MASTER_SIZE, MASTER_SIZE), (0, 0, 0, 0))
        dark_master.alpha_composite(
            dark_resized,
            ((MASTER_SIZE - dark_resized.width) // 2, (MASTER_SIZE - dark_resized.height) // 2),
        )
        dark_master.resize((512, 512), Image.Resampling.LANCZOS).save(out_dir / "icon-dark.png", optimize=True)
        write_ico(out_dir / "icon-dark.ico", dark_icons)

    make_preview(master, icons, preview_path)
    validate_outputs(out_dir / "icon_master_1024.png", out_dir / "icon.svg", icons, out_dir)
    print_report(
        out_dir / "icon_master_1024.png",
        out_dir / "icon.svg",
        out_dir,
        preview_path,
        icons,
    )


if __name__ == "__main__":
    main()
