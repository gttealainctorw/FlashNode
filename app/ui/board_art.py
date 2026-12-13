"""Isometric illustration of an ESP32 dev board (SVG generated from a template).

The picture is built in code, not drawn as a static file, so it can show the
detected chip on the metal RF shield and react to what the app is doing:

    offline   no board connected: every LED dark
    idle      board connected: power LED on
    flashing  amber user LED, amber pulses on the traces from USB to the module
    done      green user LED
    error     red user LED

Geometry is a true isometric projection (axes at 30 degrees) of simple boxes,
drawn back to front with depth shading: bevelled PCB floating above a bench plate,
steel shield with the chip name engraved on it, USB-C connector, tactile buttons,
gold header pins and SMD LEDs. Only the bench plate follows the UI theme; the board
is a physical object and looks the same in both themes.

Every user-controlled string (the chip name) is XML-escaped; see :func:`board_svg`.
"""

import math
import re
from xml.sax.saxutils import escape

from PySide6.QtCore import QByteArray, QRectF, QSize, Qt
from PySide6.QtGui import QColor, QPainter, QPixmap
from PySide6.QtSvg import QSvgRenderer
from PySide6.QtWidgets import QSizePolicy, QWidget

from app.ui import theme

STATES = ("offline", "idle", "flashing", "done", "error")
MAX_LABEL_CHARS = 14
FALLBACK_LABEL = "ESP32"

_COS30 = math.sqrt(3) / 2
_S = 5.0                       # px per mm in the SVG user space

# Board dimensions in millimetres (x = long axis, y = short axis, z = up)
_L, _W = 52.0, 28.0
_Z0, _T = 3.0, 2.0             # PCB floats 3 mm over the bench and is 2 mm thick (exaggerated)
_ZT = _Z0 + _T                 # top face of the PCB

# Same signal colors as the rest of the interface: orange = working, gold = done, coral = error.
_LED_COLORS = {
    "off": "#2A3038",
    "power": "#9CC4EC",
    "flashing": "#FF6A2A",
    "done": "#DCBB72",
    "error": "#FF7B72",
}
_ENIG = "#A8884A"          # gold-plated pads and rings (ENIG finish)


def clean_label(chip: str | None) -> str:
    """Text engraved on the shield: printable, trimmed, at most ``MAX_LABEL_CHARS`` characters."""
    text = re.sub(r"[^\x20-\x7E -￿]", "", chip or "").strip()
    return text[:MAX_LABEL_CHARS] if text else FALLBACK_LABEL


def _fmt(value: float) -> str:
    return f"{value:.2f}".rstrip("0").rstrip(".")


class _Scene:
    """Collects drawables with a depth key and tracks the bounding box of everything projected."""

    def __init__(self) -> None:
        self.items: list[tuple[float, int, str]] = []                 # flat layers (bench, PCB, decals)
        self.solids: list[tuple[tuple[float, ...], str]] = []         # boxes standing on the PCB
        self.min_x = self.min_y = 1e9
        self.max_x = self.max_y = -1e9
        self._seq = 0

    @staticmethod
    def project(x: float, y: float, z: float) -> tuple[float, float]:
        return ((x - y) * _COS30 * _S, (x + y) * 0.5 * _S - z * _S)

    def pt(self, x: float, y: float, z: float) -> str:
        px, py = self.project(x, y, z)
        self.min_x, self.max_x = min(self.min_x, px), max(self.max_x, px)
        self.min_y, self.max_y = min(self.min_y, py), max(self.max_y, py)
        return f"{_fmt(px)},{_fmt(py)}"

    def add(self, depth: float, markup: str) -> None:
        """A flat layer, drawn in order of `depth` before every solid."""
        self._seq += 1
        self.items.append((depth, self._seq, markup))

    def add_solid(self, bbox: tuple[float, float, float, float, float, float], markup: str) -> None:
        """A box-shaped part with bounds (x0, x1, y0, y1, z0, z1) in mm; drawn back to front."""
        self.solids.append((bbox, markup))

    def poly(self, pts: list[tuple[float, float, float]], fill: str, stroke: str = "none",
             sw: float = 0.0, opacity: float | None = None, join: str = "round") -> str:
        coords = " ".join(self.pt(*p) for p in pts)
        extra = "" if opacity is None else f' fill-opacity="{_fmt(opacity)}"'
        stroke_attr = "" if stroke == "none" else f' stroke="{stroke}" stroke-width="{_fmt(sw)}" stroke-linejoin="{join}"'
        return f'<polygon points="{coords}" fill="{fill}"{extra}{stroke_attr}/>'

    def line(self, pts: list[tuple[float, float, float]], stroke: str, sw: float, opacity: float = 1.0,
             dash: str = "") -> str:
        coords = " ".join(self.pt(*p) for p in pts)
        dash_attr = f' stroke-dasharray="{dash}"' if dash else ""
        return (f'<polyline points="{coords}" fill="none" stroke="{stroke}" stroke-width="{_fmt(sw)}" '
                f'stroke-opacity="{_fmt(opacity)}" stroke-linecap="round" stroke-linejoin="round"{dash_attr}/>')

    def ellipse(self, x: float, y: float, z: float, r: float, fill: str, opacity: float = 1.0,
                stroke: str = "none", sw: float = 0.0) -> str:
        """A circle lying on a horizontal plane (an ellipse in isometric view)."""
        px, py = self.project(x, y, z)
        rx, ry = r * _S * math.sqrt(1.5), r * _S * math.sqrt(0.5)
        self.min_x, self.max_x = min(self.min_x, px - rx), max(self.max_x, px + rx)
        self.min_y, self.max_y = min(self.min_y, py - ry), max(self.max_y, py + ry)
        stroke_attr = "" if stroke == "none" else f' stroke="{stroke}" stroke-width="{_fmt(sw)}"'
        return (f'<ellipse cx="{_fmt(px)}" cy="{_fmt(py)}" rx="{_fmt(rx)}" ry="{_fmt(ry)}" '
                f'fill="{fill}" fill-opacity="{_fmt(opacity)}"{stroke_attr}/>')

    def box(self, x0: float, y0: float, z0: float, x1: float, y1: float, z1: float,
            top: str, left: str, right: str, edge: str = "none", sw: float = 0.5) -> str:
        """Three visible faces of a box: top, the y-max face (lit, lower left) and the x-max face (shaded)."""
        parts = [
            self.poly([(x0, y1, z0), (x1, y1, z0), (x1, y1, z1), (x0, y1, z1)], left, edge, sw),
            self.poly([(x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)], right, edge, sw),
            self.poly([(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)], top, edge, sw),
        ]
        return "".join(parts)

    def text_on_plane(self, x: float, y: float, z: float, text: str, size_mm: float, fill: str,
                      weight: int = 600, anchor: str = "middle", opacity: float = 1.0,
                      spacing_mm: float = 0.0) -> str:
        """Text lying on a horizontal plane, reading along the board's long axis."""
        ox, oy = self.project(x, y, z)
        # Qt's rasteriser crashes on sub-2px glyph sizes with some fonts, so the text is declared
        # at 10x size inside a transform scaled by 0.1 (same result, sane font size)
        k = 0.1
        a, b = _COS30 * _S * k, 0.5 * _S * k
        spacing = f' letter-spacing="{_fmt(spacing_mm * 10)}"' if spacing_mm else ""
        # keep the bounding box honest for the (small) area the text can cover
        half = size_mm * 0.62 * len(text) / 2 + 1
        for dx, dy in ((-half, -size_mm), (half, size_mm)):
            px, py = self.project(x + dx, y + dy, z)
            self.min_x, self.max_x = min(self.min_x, px), max(self.max_x, px)
            self.min_y, self.max_y = min(self.min_y, py), max(self.max_y, py)
        return (f'<text transform="matrix({a:.4f} {b:.4f} {-a:.4f} {b:.4f} {_fmt(ox)} {_fmt(oy)})" '
                f'font-family="IBM Plex Mono, Cascadia Mono, Consolas, monospace" font-size="{_fmt(size_mm * 10)}" '
                f'font-weight="{weight}" text-anchor="{anchor}" fill="{fill}" fill-opacity="{_fmt(opacity)}"{spacing}>'
                f'{escape(text)}</text>')

    def _ordered_solids(self) -> list[str]:
        """Painter's algorithm for axis-aligned boxes seen from +x +y +z.

        A is behind B when it ends before B starts on any axis; pairs that are separated in
        conflicting ways sit side by side on screen and need no order. A topological sort of
        those relations replaces a fragile sort by centre point.
        """
        eps = 1e-6
        n = len(self.solids)

        def behind(a: tuple[float, ...], b: tuple[float, ...]) -> bool:
            return a[1] <= b[0] + eps or a[3] <= b[2] + eps or a[5] <= b[4] + eps

        after: list[set[int]] = [set() for _ in range(n)]     # after[i]: items that must be drawn before i
        for i in range(n):
            for j in range(n):
                if i != j and behind(self.solids[j][0], self.solids[i][0]) and not behind(self.solids[i][0], self.solids[j][0]):
                    after[i].add(j)
        done: list[int] = []
        remaining = set(range(n))
        while remaining:
            ready = [i for i in remaining if not (after[i] & remaining)]
            if not ready:                                       # a cycle: fall back to the centre-point order
                ready = [min(remaining, key=lambda i: sum(self.solids[i][0][0:4]))]
            ready.sort(key=lambda i: (self.solids[i][0][0] + self.solids[i][0][1] + self.solids[i][0][2] + self.solids[i][0][3], i))
            pick = ready[0]
            done.append(pick)
            remaining.discard(pick)
        return [self.solids[i][1] for i in done]

    def render_items(self) -> str:
        flat = "".join(m for _, _, m in sorted(self.items))
        return flat + "".join(self._ordered_solids())


def _bench(sc: _Scene, mode_colors: dict[str, str]) -> None:
    top, side, edge = mode_colors["BENCH_TOP"], mode_colors["BENCH_SIDE"], mode_colors["BENCH_EDGE"]
    x0, y0, x1, y1, zb = -7.0, -7.0, 59.0, 35.0, -3.0
    sc.add(-100, sc.box(x0, y0, zb, x1, y1, 0.0, top, side, side, edge, 0.6))
    # subtle measuring grid on the plate
    grid = []
    for gx in range(int(x0) + 5, int(x1), 8):
        grid.append(sc.line([(gx, y0 + 1.5, 0), (gx, y1 - 1.5, 0)], edge, 0.5, 0.35))
    for gy in range(int(y0) + 5, int(y1), 8):
        grid.append(sc.line([(x0 + 1.5, gy, 0), (x1 - 1.5, gy, 0)], edge, 0.5, 0.35))
    sc.add(-99, "".join(grid))
    # registration corners
    n = 4.0
    corners = []
    for cx, cy, dx, dy in ((x0 + 2, y0 + 2, 1, 1), (x1 - 2, y0 + 2, -1, 1),
                           (x0 + 2, y1 - 2, 1, -1), (x1 - 2, y1 - 2, -1, -1)):
        corners.append(sc.line([(cx + dx * n, cy, 0), (cx, cy, 0), (cx, cy + dy * n, 0)], mode_colors["TEXT_MUTED"], 1.1, 0.7))
    sc.add(-98, "".join(corners))
    # shadow of the floating board (offset away from the light, three soft layers)
    shadow = []
    for grow, alpha in ((3.2, 0.10), (1.8, 0.14), (0.4, 0.20)):
        sx0, sy0, sx1, sy1 = -grow + 3, -grow + 3, _L + grow + 3, _W + grow + 3
        shadow.append(sc.poly([(sx0, sy0, 0), (sx1, sy0, 0), (sx1, sy1, 0), (sx0, sy1, 0)], "#000000", opacity=alpha))
    sc.add(-97, "".join(shadow))


def _pcb(sc: _Scene, state: str) -> None:
    sc.add(-50, sc.box(0, 0, _Z0, _L, _W, _ZT, "url(#pcbTop)", "#0C0F12", "#07090B", "#0A0C0F", 0.5))
    # bevel: light catching the two front edges, a dark rim on the far ones, inner keyline
    bevel = [
        sc.line([(0, _W, _ZT), (_L, _W, _ZT), (_L, 0, _ZT)], "#4A525B", 0.9, 0.85),
        sc.line([(0, _W, _ZT), (0, 0, _ZT), (_L, 0, _ZT)], "#15191D", 0.9, 0.9),
        sc.poly([(1.1, 1.1, _ZT), (_L - 1.1, 1.1, _ZT), (_L - 1.1, _W - 1.1, _ZT), (1.1, _W - 1.1, _ZT)],
                "none", "#5B636B", 0.45),          # silkscreen keyline
    ]
    # mounting holes
    for hx, hy in ((2.4, 2.4), (_L - 2.4, 2.4), (2.4, _W - 2.4), (_L - 2.4, _W - 2.4)):
        bevel.append(sc.ellipse(hx, hy, _ZT, 0.85, "#05080B", 1.0, _ENIG, 0.7))
    # copper traces and vias
    trace = "#20262C"          # copper under a black mask
    for pts in (
        [(8.5, 4.0), (8.5, 9.0), (6.0, 11.5), (2.0, 11.5)],
        [(8.5, 24.0), (8.5, 19.0), (6.0, 16.5), (2.0, 16.5)],
        [(33, 8.0), (36.0, 8.0), (37.5, 9.5), (37.5, 12.0)],
        [(33, 20.0), (36.0, 20.0), (37.5, 18.5), (37.5, 16.0)],
        [(43.5, 14.0), (47.0, 14.0)],
        [(34.5, 4.5), (46, 4.5)],
        [(34.5, 23.5), (46, 23.5)],
    ):
        bevel.append(sc.line([(px, py, _ZT) for px, py in pts], trace, 1.0, 0.95))
    for vx, vy in ((8.5, 4.0), (8.5, 24.0), (37.5, 12.0), (37.5, 16.0), (46, 4.5), (46, 23.5), (33.5, 11.0), (33.5, 17.0)):
        bevel.append(sc.ellipse(vx, vy, _ZT, 0.38, _ENIG))
    # printed antenna (meander) at the far end
    ant = []
    x, y_lo, y_hi = 1.6, 6.5, 21.5
    ant.append((x, y_hi))
    while x < 7.6:
        ant.append((x, y_lo if len(ant) % 2 == 1 else y_hi))
        x += 1.5
        ant.append((x, y_lo if len(ant) % 2 == 0 else y_hi))
    bevel.append(sc.line([(a, b, _ZT) for a, b in ant], _ENIG, 0.9, 0.85))
    sc.add(-49, "".join(bevel))


def _traces_usb_to_module(sc: _Scene, state: str) -> None:
    paths = [
        [(48.0, 12.2), (38.5, 12.2), (35.8, 10.0), (32.0, 10.0)],
        [(48.0, 15.8), (38.5, 15.8), (35.8, 18.0), (32.0, 18.0)],
    ]
    if state == "flashing":
        for pts in paths:
            p = [(a, b, _ZT + 0.02) for a, b in pts]
            sc.add(-45, sc.line(p, _LED_COLORS["flashing"], 3.2, 0.16))
            sc.add(-44, sc.line(p, _LED_COLORS["flashing"], 1.5, 0.95, "4 5"))
    elif state == "done":
        for pts in paths:
            sc.add(-44, sc.line([(a, b, _ZT + 0.02) for a, b in pts], _LED_COLORS["done"], 1.3, 0.85))
    elif state == "error":
        for pts in paths:
            sc.add(-44, sc.line([(a, b, _ZT + 0.02) for a, b in pts], _LED_COLORS["error"], 1.3, 0.55, "2 4"))
    else:
        for pts in paths:
            sc.add(-44, sc.line([(a, b, _ZT + 0.02) for a, b in pts], "#262C33", 1.3, 0.9))


def _module(sc: _Scene, label: str) -> None:
    x0, y0, x1, y1, z1 = 10.0, 5.0, 32.0, 23.0, _ZT + 3.0
    parts = [sc.box(x0, y0, _ZT, x1, y1, z1, "url(#metalTop)", "url(#metalLeft)", "url(#metalRight)", "#5D6975", 0.5)]
    # stamped rim and seam lines on the shield
    parts.append(sc.poly([(x0 + 0.9, y0 + 0.9, z1), (x1 - 0.9, y0 + 0.9, z1), (x1 - 0.9, y1 - 0.9, z1), (x0 + 0.9, y1 - 0.9, z1)],
                         "none", "#8693A0", 0.6))
    parts.append(sc.line([(x0 + 0.9, y0 + 4.4, z1), (x1 - 0.9, y0 + 4.4, z1)], "#8D99A6", 0.5, 0.7))
    parts.append(sc.line([(x0 + 0.9, y1 - 4.4, z1), (x1 - 0.9, y1 - 4.4, z1)], "#8D99A6", 0.5, 0.7))
    # pin-1 mark
    parts.append(sc.ellipse(x1 - 2.0, y0 + 2.0, z1, 0.55, "#4A5560"))
    # engraved chip name, auto-sized to the shield
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    size = min(3.3, 17.0 / (0.6 * max(len(label), 1)))
    parts.append(sc.text_on_plane(cx + 0.14, cy + size * 0.35 + 0.14, z1, label, size, "#EEF2F5", 700, opacity=0.75))
    parts.append(sc.text_on_plane(cx, cy + size * 0.35, z1, label, size, "#27303A", 700))
    sc.add_solid((x0, x1, y0, y1, _ZT, z1), "".join(parts))


def _usb_c(sc: _Scene) -> None:
    x0, x1, y0, y1, z1 = 47.0, 53.8, 9.4, 18.6, _ZT + 3.1
    parts = [sc.box(x0, y0, _ZT, x1, y1, z1, "url(#metalTop)", "url(#metalLeft)", "url(#metalRight)", "#5D6975", 0.5)]
    # port opening on the x-max face (a rounded slot) with its tongue
    oy0, oy1, oz0, oz1 = 10.9, 17.1, _ZT + 0.75, _ZT + 2.35
    parts.append(sc.poly([(x1, oy0, oz0), (x1, oy1, oz0), (x1, oy1, oz1), (x1, oy0, oz1)], "#07090B", "#07090B", 1.2))
    parts.append(sc.poly([(x1, 11.9, _ZT + 1.35), (x1, 16.1, _ZT + 1.35), (x1, 16.1, _ZT + 1.75), (x1, 11.9, _ZT + 1.75)],
                         "#39424C"))
    sc.add_solid((x0, x1, y0, y1, _ZT, z1), "".join(parts))


def _headers(sc: _Scene) -> None:
    pitch, count, start = 2.54, 18, 4.2
    for row_y in (1.45, _W - 1.45):
        x_a, x_b = start - 1.27, start + (count - 1) * pitch + 1.27
        zs = _ZT + 2.4
        strip = sc.box(x_a, row_y - 1.27, _ZT, x_b, row_y + 1.27, zs, "#22282F", "#161A1F", "#0E1114", "#0B0D10", 0.4)
        sc.add_solid((x_a, x_b, row_y - 1.27, row_y + 1.27, _ZT, zs), strip)
        for i in range(count):
            px = start + i * pitch
            pin = sc.box(px - 0.5, row_y - 0.5, zs, px + 0.5, row_y + 0.5, zs + 2.4,
                         "#F1D27A", "#C79A33", "#8F6A1B")
            sc.add_solid((px - 0.5, px + 0.5, row_y - 0.5, row_y + 0.5, zs, zs + 2.4), pin)


def _small_parts(sc: _Scene) -> None:
    # tactile buttons EN / BOOT near the USB end
    for by, name in ((5.2, "EN"), (19.2, "BOOT")):
        parts = [sc.box(40.0, by, _ZT, 43.8, by + 3.8, _ZT + 1.5, "#C9D1D9", "#8E99A5", "#5E6874", "#4A545F", 0.4),
                 sc.ellipse(41.9, by + 1.9, _ZT + 1.5, 1.05, "#171A1E", 1.0, "#3D4650", 0.5)]
        sc.add_solid((40.0, 43.8, by, by + 3.8, _ZT, _ZT + 1.5), "".join(parts))
        sc.add(-48, sc.text_on_plane(38.4 if name == "EN" else 38.4, by + 2.7, _ZT, name, 1.6, "#C9CED3", 400,
                                     anchor="end", opacity=0.7))
    # USB-UART bridge (QFN-style black package)
    qfn = [sc.box(35.0, 11.0, _ZT, 41.0, 17.0, _ZT + 0.8, "#101316", "#0B0D10", "#07090A", "#1E242A", 0.4),
           sc.ellipse(36.0, 12.0, _ZT + 0.8, 0.4, "#2B3239")]
    sc.add_solid((35.0, 41.0, 11.0, 17.0, _ZT, _ZT + 0.8), "".join(qfn))


def _leds(sc: _Scene, state: str) -> None:
    power_on = state != "offline"
    power = _LED_COLORS["power"] if power_on else _LED_COLORS["off"]
    user = {"flashing": _LED_COLORS["flashing"], "done": _LED_COLORS["done"],
            "error": _LED_COLORS["error"]}.get(state, _LED_COLORS["off"])
    for (lx, ly), color, lit in (((45.4, 5.6), power, power_on), ((45.4, 22.4), user, user != _LED_COLORS["off"])):
        parts = []
        if lit:
            parts.append(sc.ellipse(lx + 0.8, ly + 0.45, _ZT, 4.2, color, 0.10))
            parts.append(sc.ellipse(lx + 0.8, ly + 0.45, _ZT, 2.6, color, 0.18))
            parts.append(sc.ellipse(lx + 0.8, ly + 0.45, _ZT, 1.4, color, 0.30))
        parts.append(sc.box(lx, ly, _ZT, lx + 1.6, ly + 0.9, _ZT + 0.6, color, "#1A1E23", "#101316", "#0B0D10", 0.3))
        if lit:
            parts.append(sc.ellipse(lx + 0.8, ly + 0.45, _ZT + 0.6, 0.38, "#FFFFFF", 0.65))
        sc.add_solid((lx, lx + 1.6, ly, ly + 0.9, _ZT, _ZT + 0.6), "".join(parts))


def board_svg(chip: str | None = None, state: str = "idle", mode: str | None = None, bench: bool = True) -> str:
    """The illustration as an SVG document string.

    `chip` is the label engraved on the shield (escaped and truncated; None -> "ESP32").
    `state` is one of :data:`STATES` (unknown values are treated as "idle").
    `mode` picks the bench plate colors ("dark"/"light"; default: the active theme).
    `bench=False` drops the plate and its shadow (compact version for toolbars).
    """
    state = state if state in STATES else "idle"
    palette = theme.PALETTES.get(mode or theme.current_mode(), theme.DARK_PALETTE)
    label = clean_label(chip)

    sc = _Scene()
    if bench:
        _bench(sc, palette)
    else:
        sc.add(-97, "".join(
            sc.poly([(-g + 3, -g + 3, 0), (_L + g + 3, -g + 3, 0), (_L + g + 3, _W + g + 3, 0), (-g + 3, _W + g + 3, 0)],
                    "#000000", opacity=a) for g, a in ((3.0, 0.07), (1.6, 0.11), (0.3, 0.16))))
    _pcb(sc, state)
    _traces_usb_to_module(sc, state)
    _headers(sc)
    _small_parts(sc)
    _module(sc, label)
    _usb_c(sc)
    _leds(sc, state)

    pad = 8.0
    vx, vy = sc.min_x - pad, sc.min_y - pad
    vw, vh = sc.max_x - sc.min_x + 2 * pad, sc.max_y - sc.min_y + 2 * pad
    defs = (
        '<defs>'
        '<linearGradient id="pcbTop" x1="0" y1="0" x2="1" y2="1">'
        '<stop offset="0" stop-color="#1A1F24"/><stop offset="1" stop-color="#0E1114"/></linearGradient>'
        '<linearGradient id="metalTop" x1="0" y1="0" x2="1" y2="1">'
        '<stop offset="0" stop-color="#EEF2F5"/><stop offset="0.55" stop-color="#B7C1CB"/>'
        '<stop offset="1" stop-color="#8E9AA7"/></linearGradient>'
        '<linearGradient id="metalLeft" x1="0" y1="0" x2="0" y2="1">'
        '<stop offset="0" stop-color="#A5B0BC"/><stop offset="1" stop-color="#6F7B88"/></linearGradient>'
        '<linearGradient id="metalRight" x1="0" y1="0" x2="0" y2="1">'
        '<stop offset="0" stop-color="#6A7683"/><stop offset="1" stop-color="#46505B"/></linearGradient>'
        '</defs>'
    )
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{_fmt(vx)} {_fmt(vy)} {_fmt(vw)} {_fmt(vh)}" '
        f'role="img" aria-label="{escape(label, {chr(34): "&quot;"})} board, {state}">'
        f'{defs}{sc.render_items()}</svg>'
    )


def aspect_ratio(bench: bool = True) -> float:
    """Width / height of the illustration (constant for a given `bench`)."""
    svg = board_svg(None, "idle", "dark", bench)
    nums = re.search(r'viewBox="([^"]+)"', svg).group(1).split()
    return float(nums[2]) / float(nums[3])


def render_board(width: int, chip: str | None = None, state: str = "idle", mode: str | None = None,
                 bench: bool = True, dpr: float = 1.0) -> QPixmap:
    """Render to a pixmap `width` logical px wide (the height follows the aspect ratio)."""
    svg = board_svg(chip, state, mode, bench)
    renderer = QSvgRenderer(QByteArray(svg.encode("utf-8")))
    view = renderer.viewBoxF()
    height = max(1, int(round(width * view.height() / view.width())))
    pm = QPixmap(QSize(int(round(width * dpr)), int(round(height * dpr))))
    pm.fill(QColor(0, 0, 0, 0))
    painter = QPainter(pm)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)
    painter.setRenderHint(QPainter.RenderHint.TextAntialiasing)
    painter.setRenderHint(QPainter.RenderHint.SmoothPixmapTransform)
    renderer.render(painter, QRectF(0, 0, pm.width(), pm.height()))
    painter.end()
    pm.setDevicePixelRatio(dpr)
    return pm


class BoardHero(QWidget):
    """Widget that paints the board illustration, crisp at any DPI, with chip label and state."""

    def __init__(self, width: int = 280, bench: bool = True, chip: str | None = None,
                 state: str = "offline", parent=None):
        super().__init__(parent)
        self._bench = bench
        self._chip = chip
        self._state = state if state in STATES else "idle"
        self._mode = theme.current_mode()
        self._cache: tuple[tuple, QPixmap] | None = None
        self._ratio = aspect_ratio(bench)
        self.setFixedSize(width, int(round(width / self._ratio)))
        self.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
        self.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents)
        self._describe()

    # -- state ------------------------------------------------------------

    @property
    def chip(self) -> str | None:
        return self._chip

    @property
    def state(self) -> str:
        return self._state

    def set_chip(self, chip: str | None) -> None:
        chip = chip or None
        if chip != self._chip:
            self._chip = chip
            self._describe()
            self.update()

    def set_state(self, state: str) -> None:
        state = state if state in STATES else "idle"
        if state != self._state:
            self._state = state
            self._describe()
            self.update()

    def set_board(self, chip: str | None, state: str) -> None:
        self.set_chip(chip)
        self.set_state(state)

    def refresh_theme(self) -> None:
        self._mode = theme.current_mode()
        self._cache = None
        self.update()

    def _describe(self) -> None:
        text = f"{clean_label(self._chip)} board, {self._state}"
        self.setAccessibleName(text)
        self.setToolTip("")

    # -- painting ---------------------------------------------------------

    def _pixmap(self) -> QPixmap:
        dpr = self.devicePixelRatioF()
        key = (self._chip, self._state, self._mode, self.width(), round(dpr, 2))
        if self._cache is None or self._cache[0] != key:
            self._cache = (key, render_board(self.width(), self._chip, self._state, self._mode, self._bench, dpr))
        return self._cache[1]

    def paintEvent(self, event):
        painter = QPainter(self)
        painter.drawPixmap(0, 0, self._pixmap())
