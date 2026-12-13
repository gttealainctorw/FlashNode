"""Design tokens and the application stylesheet.

Everything visual (colors, spacing, radii, typography) is defined once here.
The QSS is generated from these tokens so there is a single source of truth:
change a token, and every component picks it up.
"""

from PySide6.QtGui import QColor, QFont, QPalette
from PySide6.QtWidgets import QApplication


# --------------------------------------------------------------------------- #
# Tokens
# --------------------------------------------------------------------------- #

class Colors:
    """Color tokens of the *active* theme.

    FlashNode 3.2 identity, shared with FlashNode Web: dark "máscara" (the
    solder mask of a PCB, default) and a light "technical datasheet" theme.
    Three signal colors with one job each: orange to act, gold (ENIG pads) for
    correct/verified, coral for errors. No traffic-light green.

    The attributes are class-level so every module can keep reading
    ``Colors.TEXT`` at paint/build time; :func:`set_mode` rewrites them from
    :data:`PALETTES`. Anything that caches a color (pixmaps, HTML) must be
    refreshed after a theme switch (see ``MainWindow.apply_theme_mode``).
    """

    # Backgrounds (deepest -> highest)
    WELL = "#15191D"            # console / deep wells
    BG = "#1D2227"              # application background
    BG_ELEVATED = "#232930"     # top bar, status bar
    SURFACE = "#272D34"         # cards, rows, inputs
    SURFACE_HOVER = "#313841"
    SURFACE_ACTIVE = "#3A424C"

    # Borders (hairlines)
    BORDER = "#3F4750"
    BORDER_STRONG = "#56606B"
    SILK = "#8A949E"            # silkscreen outlines and designators

    # Text
    TEXT = "#F3F5F6"
    TEXT_SECONDARY = "#C1C9D0"
    TEXT_MUTED = "#AAB3BC"
    TEXT_DISABLED = "#66707A"
    TEXT_ON_PRIMARY = "#1B0B02"

    # Accent. ACCENT is the exact brand color (logo, LEDs, focus ring, rails);
    # PRIMARY is the accent as *text/icon/border* color; PRIMARY_SOLID* are fills
    # that carry TEXT_ON_PRIMARY (buttons, checked boxes).
    ACCENT = "#FF6A2A"
    BRAND = ACCENT
    PRIMARY = "#FF9466"
    PRIMARY_HOVER = "#FFAA85"
    PRIMARY_ACTIVE = "#FF8D5C"
    PRIMARY_SOLID = "#FF6A2A"
    PRIMARY_SOLID_HOVER = "#FF8D5C"
    PRIMARY_SOLID_ACTIVE = "#F05A1A"
    PRIMARY_SOFT = "rgba(255, 106, 42, 0.10)"
    PRIMARY_BORDER = "rgba(255, 106, 42, 0.55)"

    # Semantic: gold for "correct", not green
    SUCCESS = "#DCBB72"
    SUCCESS_SOFT = "rgba(220, 187, 114, 0.10)"
    SUCCESS_BORDER = "rgba(220, 187, 114, 0.55)"
    WARNING = "#F5A65B"
    WARNING_SOFT = "rgba(245, 166, 91, 0.10)"
    WARNING_BORDER = "rgba(245, 166, 91, 0.50)"
    ERROR = "#FF8A82"
    ERROR_SOFT = "rgba(255, 123, 114, 0.10)"
    ERROR_BORDER = "rgba(255, 123, 114, 0.60)"
    INFO = "#9CC4EC"
    INFO_SOFT = "rgba(156, 196, 236, 0.10)"
    INFO_BORDER = "rgba(156, 196, 236, 0.50)"
    NEUTRAL_SOFT = "rgba(170, 179, 188, 0.10)"

    # Physical board illustration (identical idea in both themes: a dark PCB on the bench)
    BENCH_TOP = "#171B1F"
    BENCH_SIDE = "#101316"
    BENCH_EDGE = "#3F4750"


def _snapshot() -> dict[str, str]:
    return {k: v for k, v in vars(Colors).items() if k.isupper()}


DARK_PALETTE = _snapshot()

LIGHT_PALETTE = {
    "WELL": "#EFEEEA",
    "BG": "#E8E7E3",
    "BG_ELEVATED": "#F5F4F0",
    "SURFACE": "#FCFBF8",
    "SURFACE_HOVER": "#F1F0EC",
    "SURFACE_ACTIVE": "#E6E5E0",
    "BORDER": "#D0CEC7",
    "BORDER_STRONG": "#B3B1A9",
    "SILK": "#85837B",
    "TEXT": "#141414",
    "TEXT_SECONDARY": "#45443F",
    "TEXT_MUTED": "#55544D",
    "TEXT_DISABLED": "#A9A79F",
    "TEXT_ON_PRIMARY": "#140A05",
    "ACCENT": "#E24600",
    "BRAND": "#E24600",
    "PRIMARY": "#A63300",
    "PRIMARY_HOVER": "#8A2A00",
    "PRIMARY_ACTIVE": "#702200",
    "PRIMARY_SOLID": "#FF5A1F",
    "PRIMARY_SOLID_HOVER": "#FF7A45",
    "PRIMARY_SOLID_ACTIVE": "#F04A0C",
    "PRIMARY_SOFT": "rgba(226, 70, 0, 0.08)",
    "PRIMARY_BORDER": "rgba(226, 70, 0, 0.55)",
    "SUCCESS": "#7A590F",
    "SUCCESS_SOFT": "rgba(160, 124, 44, 0.10)",
    "SUCCESS_BORDER": "rgba(122, 89, 15, 0.55)",
    "WARNING": "#874600",
    "WARNING_SOFT": "rgba(135, 70, 0, 0.08)",
    "WARNING_BORDER": "rgba(135, 70, 0, 0.50)",
    "ERROR": "#B0211A",
    "ERROR_SOFT": "rgba(184, 35, 26, 0.08)",
    "ERROR_BORDER": "rgba(184, 35, 26, 0.55)",
    "INFO": "#18579B",
    "INFO_SOFT": "rgba(24, 87, 155, 0.08)",
    "INFO_BORDER": "rgba(24, 87, 155, 0.50)",
    "NEUTRAL_SOFT": "rgba(85, 84, 77, 0.08)",
    "BENCH_TOP": "#E1E0DB",
    "BENCH_SIDE": "#C9C7C0",
    "BENCH_EDGE": "#B3B1A9",
}

PALETTES = {"dark": DARK_PALETTE, "light": LIGHT_PALETTE}
MODES = tuple(PALETTES)
_mode = "dark"


class Spacing:
    """4 px grid."""
    XS = 4
    SM = 8
    MD = 12
    LG = 16
    XL = 20
    XXL = 24
    XXXL = 32


class Radius:
    SM = 4      # controls: buttons, inputs, badges (small, like a machined part)
    MD = 4      # rows, cards, console


class Sizes:
    CONTROL = 32        # default control height
    CONTROL_LG = 36     # primary call-to-action
    ROW = 68            # device row height
    TOPBAR = 68
    STATUSBAR = 28
    ICON = 16


class Typography:
    # Bundled Instrument Sans / Geist Mono first (see app/ui/fonts.py); the rest is the
    # fallback chain used when the files cannot be loaded.
    FAMILIES = ["Instrument Sans", "Segoe UI Variable Text", "Segoe UI", "Inter", "Helvetica Neue", "Arial"]
    MONO_FAMILIES = ["Geist Mono", "Cascadia Mono", "Consolas", "JetBrains Mono", "Menlo", "monospace"]

    TITLE = 17          # window / page titles
    HEADING = 14        # section headings
    BODY = 13
    SECONDARY = 12
    CAPTION = 11
    MONO = 12
    LABEL = 10          # small uppercase technical labels (PORT, CHIP, FLASH)
    LABEL_SPACING = 0.8  # px of extra letter spacing for those labels (mono, regular weight)


def _css_families(families: list[str]) -> str:
    return ", ".join(f'"{f}"' if " " in f else f for f in families)


# Semantic tone -> (foreground, soft background). Used by Badge, StatusDot, ProgressBar.
# Rebuilt in place by set_mode() so importers keep a valid reference.
TONES: dict[str, tuple[str, str]] = {}


def _rebuild_tones() -> None:
    TONES.clear()
    TONES.update({
        "neutral": (Colors.TEXT_SECONDARY, Colors.NEUTRAL_SOFT),
        "primary": (Colors.PRIMARY, Colors.PRIMARY_SOFT),
        "success": (Colors.SUCCESS, Colors.SUCCESS_SOFT),
        "warning": (Colors.WARNING, Colors.WARNING_SOFT),
        "error": (Colors.ERROR, Colors.ERROR_SOFT),
        "info": (Colors.INFO, Colors.INFO_SOFT),
    })


def set_mode(mode: str) -> str:
    """Make `mode` ("dark" | "light") the active palette; returns the mode in effect."""
    global _mode
    if mode not in PALETTES:
        mode = "dark"
    for name, value in PALETTES[mode].items():
        setattr(Colors, name, value)
    _mode = mode
    _rebuild_tones()
    return mode


def current_mode() -> str:
    return _mode


# --------------------------------------------------------------------------- #
# Contrast (WCAG 2.x) - used by the tests to keep both palettes accessible
# --------------------------------------------------------------------------- #

def _parse_color(value: str) -> tuple[float, float, float, float]:
    """`#RRGGBB` or `rgba(r, g, b, a)` -> (r, g, b, alpha) with channels 0-255."""
    value = value.strip()
    if value.startswith("#"):
        return (int(value[1:3], 16), int(value[3:5], 16), int(value[5:7], 16), 1.0)
    inner = value[value.index("(") + 1:value.rindex(")")]
    r, g, b, a = [float(x) for x in inner.split(",")]
    return (r, g, b, a)


def blend(fg: str, bg: str) -> tuple[float, float, float]:
    """Composite `fg` (possibly translucent) over the opaque color `bg`."""
    fr, fgreen, fb, alpha = _parse_color(fg)
    br, bgreen, bb, _ = _parse_color(bg)
    return (fr * alpha + br * (1 - alpha), fgreen * alpha + bgreen * (1 - alpha), fb * alpha + bb * (1 - alpha))


def relative_luminance(rgb: tuple[float, float, float]) -> float:
    def channel(c: float) -> float:
        c /= 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = (channel(c) for c in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def _hex(rgb: tuple[float, float, float]) -> str:
    return "#%02X%02X%02X" % tuple(round(c) for c in rgb)


def contrast_ratio(fg: str, bg: str, over: str | None = None) -> float:
    """WCAG contrast ratio of `fg` text on `bg`.

    Translucent colors are composited first: `bg` over `over` (default: the
    SURFACE token), then `fg` over that result.
    """
    bg_rgb = blend(bg, over or Colors.SURFACE)
    lum_fg = relative_luminance(blend(fg, _hex(bg_rgb)))
    lum_bg = relative_luminance(bg_rgb)
    lighter, darker = max(lum_fg, lum_bg), min(lum_fg, lum_bg)
    return (lighter + 0.05) / (darker + 0.05)


# --------------------------------------------------------------------------- #
# Fonts
# --------------------------------------------------------------------------- #

def font(size: int = Typography.BODY, weight: int = QFont.Weight.Normal,
         families: list[str] | None = None) -> QFont:
    """Build a QFont from the typography tokens with family fallback."""
    f = QFont()
    f.setFamilies(families or Typography.FAMILIES)
    f.setPixelSize(size)
    f.setWeight(weight)
    return f


def mono_font(size: int = Typography.MONO, weight: int = QFont.Weight.Normal) -> QFont:
    return font(size, weight, families=Typography.MONO_FAMILIES)


def label_font(size: int = Typography.LABEL) -> QFont:
    """Small, letter-spaced mono face for uppercase technical labels, like silkscreen designators."""
    f = mono_font(size)
    f.setLetterSpacing(QFont.SpacingType.AbsoluteSpacing, Typography.LABEL_SPACING)
    return f


# --------------------------------------------------------------------------- #
# Stylesheet
# --------------------------------------------------------------------------- #

def _tone_rules(selector: str, prop: str) -> str:
    """Generate `[tone="x"]` rules (text on soft background) from the TONES table."""
    rules = []
    for name, (fg, soft) in TONES.items():
        rules.append(f'{selector}[{prop}="{name}"] {{ color: {fg}; background-color: {soft}; }}')
    return "\n".join(rules)


def _badge_outlines() -> str:
    """Badges are silkscreen designators: an outline in the tone (or the silk color), never a pill."""
    rules = []
    for name in TONES:
        border = Colors.SILK if name == "neutral" else getattr(Colors, f"{'PRIMARY' if name == 'primary' else name.upper()}_BORDER")
        rules.append(f'Badge[tone="{name}"] {{ border: 1px solid {border}; }}')
    return "\n".join(rules)


def build_stylesheet() -> str:
    c, s, r, z, t = Colors, Spacing, Radius, Sizes, Typography
    mono = _css_families(t.MONO_FAMILIES)

    return f"""
/* ============================================================ */
/* Base                                                          */
/* ============================================================ */
QWidget {{
    color: {c.TEXT};
    font-size: {t.BODY}px;
    selection-background-color: {c.PRIMARY_SOLID};
    selection-color: {c.TEXT_ON_PRIMARY};
}}
QWidget:disabled {{ color: {c.TEXT_DISABLED}; }}

MainWindow {{ background-color: {c.BG}; }}
QToolTip {{
    background-color: {c.SURFACE_ACTIVE};
    color: {c.TEXT};
    border: 1px solid {c.BORDER_STRONG};
    border-radius: {r.SM}px;
    padding: {s.XS}px {s.SM}px;
}}

/* ============================================================ */
/* Layout chrome                                                 */
/* ============================================================ */
TopBar {{
    background-color: {c.BG_ELEVATED};
    border-bottom: 1px solid {c.BORDER};
}}
StatusBar {{
    background-color: {c.BG_ELEVATED};
    border-top: 1px solid {c.BORDER};
}}
StatusBar QLabel {{ font-family: {mono}; font-size: {t.CAPTION}px; }}
QLabel#appName {{ font-size: {t.HEADING + 2}px; font-weight: 400; letter-spacing: -0.2px; }}
QLabel#appTagline {{ font-size: {t.CAPTION}px; color: {c.TEXT_MUTED}; }}
QLabel#appLogo {{ background: transparent; }}
QFrame#readout {{ background-color: {c.WELL}; border: 1px solid {c.BORDER_STRONG}; border-radius: 3px; }}
QFrame#readout QLabel#readoutValue {{ font-family: {mono}; font-size: {t.BODY}px; font-weight: 400; background: transparent; }}
QFrame#readout QLabel#readoutDetail {{ font-family: {mono}; font-size: {t.CAPTION}px; color: {c.TEXT_SECONDARY}; background: transparent; }}
QFrame#readout QLabel#techLabel {{ background: transparent; }}
QFrame#vrule {{ background-color: {c.BORDER}; border: none; min-width: 1px; max-width: 1px; }}

/* ============================================================ */
/* Typography helpers                                            */
/* ============================================================ */
QLabel#pageTitle {{ font-size: {t.TITLE}px; font-weight: 400; }}
QLabel#sectionTitle {{ font-size: {t.HEADING}px; font-weight: 400; }}
QLabel#secondary {{ color: {c.TEXT_SECONDARY}; font-size: {t.SECONDARY}px; }}
QLabel#muted {{ color: {c.TEXT_MUTED}; font-size: {t.SECONDARY}px; }}
QLabel#caption {{ color: {c.TEXT_MUTED}; font-size: {t.CAPTION}px; }}
QLabel#techLabel {{ color: {c.TEXT_MUTED}; font-family: {mono}; font-size: {t.LABEL}px; font-weight: 400; }}
QLabel#techLabel[accent="true"] {{ color: {c.PRIMARY}; }}
QLabel[mono="true"] {{ font-family: {mono}; }}

/* ============================================================ */
/* Buttons                                                       */
/* ============================================================ */
/* Keycaps: lit top edge, a 1px rim and a darker bottom lip. */
QPushButton {{
    background-color: qlineargradient(x1:0, y1:0, x2:0, y2:1, stop:0 {c.SURFACE_ACTIVE}, stop:0.6 {c.SURFACE_HOVER});
    color: {c.TEXT};
    border: 1px solid {c.SILK};
    border-bottom-color: {c.BORDER_STRONG};
    border-radius: 3px;
    padding: 0 {s.MD}px;
    min-height: {z.CONTROL}px;
    max-height: {z.CONTROL}px;
    font-weight: 400;
}}
QPushButton:hover {{ background-color: {c.SURFACE_ACTIVE}; border-color: {c.TEXT_MUTED}; }}
QPushButton:pressed {{ background-color: {c.SURFACE}; border-top-color: {c.BORDER_STRONG}; border-bottom-color: {c.SILK}; }}
QPushButton:focus {{ outline: none; border: 2px solid {c.ACCENT}; }}
QPushButton:disabled {{
    background-color: {c.SURFACE};
    color: {c.TEXT_DISABLED};
    border-color: {c.BORDER};
}}

Button[variant="primary"] {{
    background-color: qlineargradient(x1:0, y1:0, x2:0, y2:1, stop:0 {c.PRIMARY_SOLID_HOVER}, stop:0.55 {c.PRIMARY_SOLID});
    color: {c.TEXT_ON_PRIMARY};
    border: 1px solid {c.PRIMARY_SOLID_ACTIVE};
    border-bottom-color: {c.TEXT_ON_PRIMARY};
    font-weight: 700;
}}
Button[variant="primary"]:hover {{ background-color: {c.PRIMARY_SOLID_HOVER}; border-color: {c.PRIMARY_SOLID_HOVER}; }}
Button[variant="primary"]:pressed {{ background-color: {c.PRIMARY_SOLID_ACTIVE}; border-color: {c.PRIMARY_SOLID_ACTIVE}; }}
Button[variant="primary"]:focus {{ border: 2px solid {c.TEXT}; }}
Button[variant="primary"]:disabled {{
    background-color: {c.SURFACE_ACTIVE};
    color: {c.TEXT_DISABLED};
    border-color: {c.SURFACE_ACTIVE};
}}

Button[variant="ghost"] {{
    background-color: transparent;
    color: {c.TEXT_SECONDARY};
    border: 1px solid transparent;
}}
Button[variant="ghost"]:hover {{ background-color: {c.SURFACE_HOVER}; color: {c.TEXT}; border-color: {c.BORDER}; }}
Button[variant="ghost"]:pressed {{ background-color: {c.SURFACE_ACTIVE}; }}
Button[variant="ghost"]:disabled {{ background-color: transparent; color: {c.TEXT_DISABLED}; border-color: transparent; }}

Button[variant="danger"] {{
    background-color: transparent;
    color: {c.ERROR};
    border: 1px solid {c.ERROR_BORDER};
}}
Button[variant="danger"]:hover {{ background-color: {c.ERROR_SOFT}; border-color: {c.ERROR}; }}
Button[variant="danger"]:pressed {{ background-color: {c.ERROR_SOFT}; border-color: {c.ERROR}; }}
Button[variant="danger"]:focus {{ border: 2px solid {c.ERROR}; }}
Button[variant="danger"]:disabled {{ background-color: transparent; color: {c.TEXT_DISABLED}; border-color: {c.BORDER}; }}

Button[size="lg"] {{
    min-height: {z.CONTROL_LG}px;
    max-height: {z.CONTROL_LG}px;
    padding: 0 {s.LG}px;
}}
Button[size="icon"] {{
    min-width: {z.CONTROL}px;
    max-width: {z.CONTROL}px;
    padding: 0;
}}
Button[size="icon-sm"] {{
    min-width: 24px;
    max-width: 24px;
    min-height: 24px;
    max-height: 24px;
    padding: 0;
}}
Button[size="sm"] {{
    min-height: 26px;
    max-height: 26px;
    padding: 0 {s.SM}px;
    font-size: {t.SECONDARY}px;
}}

/* Text-only link buttons (e.g. "Select all") */
LinkButton {{
    background: transparent;
    border: none;
    color: {c.TEXT_SECONDARY};
    font-size: {t.SECONDARY}px;
    font-weight: 400;
    padding: 0 {s.XS}px;
    min-height: 22px;
    max-height: 22px;
}}
LinkButton:hover {{ background: transparent; border: none; color: {c.PRIMARY}; }}
LinkButton:pressed {{ background: transparent; border: none; color: {c.PRIMARY_ACTIVE}; }}
LinkButton:focus {{ background: transparent; border: none; color: {c.PRIMARY}; text-decoration: underline; }}
LinkButton:disabled {{ background: transparent; border: none; color: {c.TEXT_DISABLED}; }}
LinkButton#updateLink {{ color: {c.PRIMARY}; font-family: {mono}; font-size: {t.CAPTION}px; text-decoration: underline; }}
LinkButton#updateLink:hover {{ color: {c.PRIMARY_HOVER}; }}

/* ============================================================ */
/* Badges & status                                               */
/* ============================================================ */
Badge {{
    border-radius: 0;
    padding: 2px {s.SM}px;
    font-family: {mono};
    font-size: {t.CAPTION}px;
    font-weight: 400;
    min-height: 18px;
    max-height: 18px;
}}
{_tone_rules("Badge", "tone")}
{_badge_outlines()}
Badge[seal="true"], Badge[seal="true"][tone="success"], Badge[seal="true"][tone="warning"] {{
    background: transparent;
    border: none;
    padding: 2px 0 2px 20px;
}}

/* StatusDot is painted (LED with a halo); see components/badge.py */

/* ============================================================ */
/* Progress                                                      */
/* ============================================================ */
/* A level meter: Fusion draws the chunk as separate segments when it has a width and margin. */
ProgressBar {{
    background-color: {c.WELL};
    border: none;
    border-radius: 0;
    min-height: 8px;
    max-height: 8px;
}}
ProgressBar::chunk {{ background-color: {c.ACCENT}; width: 6px; margin-right: 3px; border-radius: 0; }}
ProgressBar[tone="primary"]::chunk {{ background-color: {c.ACCENT}; }}
ProgressBar[tone="success"]::chunk {{ background-color: {c.SUCCESS}; }}
ProgressBar[tone="warning"]::chunk {{ background-color: {c.WARNING}; }}
ProgressBar[tone="error"]::chunk {{ background-color: {c.ERROR}; }}
ProgressBar[tone="neutral"]::chunk {{ background-color: {c.BORDER_STRONG}; }}

/* ============================================================ */
/* Device rows                                                   */
/* ============================================================ */
DeviceHeader QLabel#techLabel {{ background: transparent; }}
DeviceRow {{
    background-color: {c.SURFACE};
    border: 1px solid {c.BORDER};
    border-radius: {r.MD}px;
}}
DeviceRow:hover {{ background-color: {c.SURFACE_HOVER}; border-color: {c.BORDER_STRONG}; }}
DeviceRow[selected="true"] {{
    background-color: {c.PRIMARY_SOFT};
    border-color: {c.PRIMARY_BORDER};
}}
DeviceRow[selected="true"]:hover {{ border-color: {c.PRIMARY}; }}
/* Job states override the selection tint (also on hover) so "selected" and
   "flashing/done/error" always read differently */
DeviceRow[state="busy"], DeviceRow[state="busy"]:hover,
DeviceRow[state="flashing"], DeviceRow[state="flashing"]:hover {{
    background-color: {c.SURFACE};
    border-color: {c.PRIMARY_BORDER};
}}
DeviceRow[state="queued"], DeviceRow[state="queued"]:hover {{
    background-color: {c.SURFACE};
    border-color: {c.BORDER_STRONG};
}}
DeviceRow[state="cancelled"], DeviceRow[state="cancelled"]:hover {{
    background-color: {c.SURFACE};
    border-color: {c.WARNING_BORDER};
}}
DeviceRow[compat="false"], DeviceRow[compat="false"]:hover {{
    background-color: {c.SURFACE};
    border: 1px dashed {c.WARNING_BORDER};
}}
DeviceRow[state="done"], DeviceRow[state="done"]:hover {{
    background-color: {c.SURFACE};
    border-color: {c.SUCCESS_BORDER};
}}
DeviceRow[state="error"], DeviceRow[state="error"]:hover {{
    background-color: {c.SURFACE};
    border-color: {c.ERROR_BORDER};
}}
DeviceRow QLabel#port {{ font-family: {mono}; font-size: {t.BODY}px; font-weight: 400; background: transparent; }}
DeviceRow QLabel#description {{ font-family: {mono}; font-size: {t.CAPTION}px; color: {c.TEXT_MUTED}; background: transparent; }}
DeviceRow QLabel#description:disabled {{ color: {c.TEXT_MUTED}; }}
DeviceRow[compat="false"] QLabel#port {{ color: {c.TEXT_SECONDARY}; }}
DeviceRow QLabel#statusText {{ font-size: {t.SECONDARY}px; font-weight: 400; color: {c.TEXT_SECONDARY}; background: transparent; }}
DeviceRow QLabel#statusText[tone="success"] {{ color: {c.SUCCESS}; }}
DeviceRow QLabel#statusText[tone="error"] {{ color: {c.ERROR}; }}
DeviceRow QLabel#statusText[tone="warning"] {{ color: {c.WARNING}; }}
DeviceRow QLabel#statusText[tone="primary"] {{ color: {c.PRIMARY}; }}
DeviceRow QLabel#statusText[tone="neutral"] {{ color: {c.TEXT_MUTED}; }}

/* ============================================================ */
/* Scroll areas & scrollbars                                     */
/* ============================================================ */
QScrollArea {{ background: transparent; border: none; }}
QScrollArea > QWidget > QWidget {{ background: transparent; }}
QAbstractScrollArea {{ background: transparent; }}

QScrollBar:vertical {{
    background: transparent;
    width: 10px;
    margin: 2px 2px 2px 0;
}}
QScrollBar::handle:vertical {{
    background: {c.BORDER_STRONG};
    border-radius: 2px;
    min-height: 24px;
}}
QScrollBar::handle:vertical:hover {{ background: {c.TEXT_DISABLED}; }}
QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical {{ height: 0; background: none; border: none; }}
QScrollBar::add-page:vertical, QScrollBar::sub-page:vertical {{ background: none; }}

QScrollBar:horizontal {{
    background: transparent;
    height: 10px;
    margin: 0 2px 2px 2px;
}}
QScrollBar::handle:horizontal {{
    background: {c.BORDER_STRONG};
    border-radius: 2px;
    min-width: 24px;
}}
QScrollBar::handle:horizontal:hover {{ background: {c.TEXT_DISABLED}; }}
QScrollBar::add-line:horizontal, QScrollBar::sub-line:horizontal {{ width: 0; background: none; border: none; }}
QScrollBar::add-page:horizontal, QScrollBar::sub-page:horizontal {{ background: none; }}

/* ============================================================ */
/* Console                                                       */
/* ============================================================ */
ConsoleView {{
    font-family: {mono};
    font-size: {t.MONO}px;
    background-color: {c.WELL};
    color: {c.TEXT_SECONDARY};
    border: 1px solid {c.BORDER};
    border-radius: {r.MD}px;
    padding: {s.SM}px {s.MD}px;
    selection-background-color: {c.PRIMARY_SOLID};
}}

/* ============================================================ */
/* Splitter                                                      */
/* ============================================================ */
QSplitter::handle {{ background: transparent; }}
QSplitter::handle:vertical {{ height: {s.SM}px; }}
QSplitter::handle:horizontal {{ width: {s.SM}px; }}
QSplitter::handle:hover {{ background: {c.PRIMARY_SOFT}; }}

/* ============================================================ */
/* Dialogs                                                       */
/* ============================================================ */
QMessageBox {{ background-color: {c.BG_ELEVATED}; }}
QMessageBox QLabel {{ color: {c.TEXT}; font-size: {t.BODY}px; }}
QMessageBox QPushButton {{ min-width: 80px; }}

/* ============================================================ */
/* Firmware panel                                                */
/* ============================================================ */
FirmwarePanel {{
    background-color: {c.SURFACE};
    border: 1px solid {c.BORDER};
    border-radius: {r.MD}px;
}}
FirmwarePanel QLabel {{ background: transparent; }}
FirmwarePanel QLabel#summary {{ color: {c.TEXT_SECONDARY}; font-size: {t.SECONDARY}px; }}
FirmwarePanel QLabel#fwName {{ font-size: {t.BODY}px; font-weight: 400; }}
FirmwarePanel QLabel#fieldLabel {{ color: {c.TEXT_MUTED}; font-family: {mono}; font-size: {t.LABEL}px; font-weight: 400; }}
FirmwarePanel QLabel#inlineError {{ color: {c.ERROR}; font-size: {t.SECONDARY}px; }}
FirmwarePanel QLabel#inlineWarning {{ color: {c.WARNING}; font-size: {t.SECONDARY}px; }}
FirmwarePanel QLabel#partCell {{ font-family: {mono}; color: {c.TEXT_SECONDARY}; font-size: {t.CAPTION}px; }}
FirmwarePanel QLabel#partHead {{ color: {c.TEXT_MUTED}; font-family: {mono}; font-size: {t.LABEL}px; font-weight: 400; }}
FirmwarePanel QFrame#divider {{ background-color: {c.BORDER}; border: none; max-height: 1px; min-height: 1px; }}
FirmwarePanel QScrollArea {{ background: transparent; }}

Segmented {{
    background-color: {c.WELL};
    border: 1px solid {c.SILK};
    border-radius: 3px;
}}
SegmentButton {{
    background-color: transparent;
    color: {c.TEXT_SECONDARY};
    border: 1px solid transparent;
    border-radius: 0;
    padding: 0 {s.MD}px;
    min-height: 26px;
    max-height: 26px;
    font-weight: 400;
}}
SegmentButton:hover {{ background-color: {c.SURFACE_HOVER}; color: {c.TEXT}; }}
SegmentButton:pressed {{ background-color: {c.SURFACE_ACTIVE}; }}
SegmentButton:checked {{
    background-color: {c.TEXT};
    color: {c.BG};
    border-color: {c.TEXT};
}}
SegmentButton:focus {{ border: 2px solid {c.ACCENT}; }}

QComboBox {{
    background-color: {c.SURFACE_HOVER};
    color: {c.TEXT};
    border: 1px solid {c.BORDER_STRONG};
    border-radius: {r.SM}px;
    padding: 0 0 0 {s.MD}px;
    min-height: {z.CONTROL}px;
    max-height: {z.CONTROL}px;
    font-family: {mono};
    font-size: {t.SECONDARY}px;
}}
QComboBox:hover {{ background-color: {c.SURFACE_ACTIVE}; }}
QComboBox:focus {{ border: 2px solid {c.ACCENT}; padding-left: {s.MD - 1}px; }}
QComboBox:disabled {{ color: {c.TEXT_DISABLED}; border-color: {c.BORDER}; }}
QComboBox::drop-down {{ border: none; width: 26px; subcontrol-origin: padding; subcontrol-position: center right; }}
QComboBox QAbstractItemView {{
    background-color: {c.SURFACE_HOVER};
    color: {c.TEXT};
    border: 1px solid {c.BORDER_STRONG};
    selection-background-color: {c.PRIMARY_SOFT};
    selection-color: {c.PRIMARY};
    outline: 0;
}}
QComboBox QAbstractItemView::item {{ min-height: 28px; padding-left: {s.SM}px; }}

QLineEdit {{
    background-color: {c.WELL};
    color: {c.TEXT};
    border: 1px solid {c.BORDER_STRONG};
    border-radius: {r.SM}px;
    padding: 0 {s.SM}px;
    min-height: {z.CONTROL - 2}px;
    max-height: {z.CONTROL - 2}px;
    font-family: {mono};
}}
QLineEdit:hover {{ border-color: {c.TEXT_MUTED}; }}
QLineEdit:focus {{ border: 2px solid {c.ACCENT}; padding: 0 {s.SM - 1}px; }}
QLineEdit:disabled, QLineEdit:read-only {{ color: {c.TEXT_MUTED}; background-color: {c.BG}; border-color: {c.BORDER}; }}
QLineEdit[invalid="true"] {{ border: 1px solid {c.ERROR}; }}
QLineEdit[invalid="true"]:focus {{ border: 2px solid {c.ERROR}; }}

OptionCheck QLabel {{ color: {c.TEXT}; font-size: {t.BODY}px; }}
OptionCheck QLabel:disabled {{ color: {c.TEXT_DISABLED}; }}

/* ============================================================ */
/* Workshop banner & toasts                                      */
/* ============================================================ */
WorkshopBanner {{
    background-color: {c.SURFACE};
    border: 1px solid {c.PRIMARY_BORDER};
    border-radius: 0;
}}
WorkshopBanner QLabel {{ color: {c.TEXT}; font-weight: 400; background: transparent; }}
WorkshopBanner QLabel#techLabel {{ color: {c.PRIMARY}; }}

Toast {{
    background-color: {c.SURFACE_HOVER};
    border: 1px solid {c.SILK};
    border-radius: 0;
}}
Toast[tone="success"] {{ border-color: {c.SUCCESS_BORDER}; }}
Toast[tone="warning"] {{ border-color: {c.WARNING_BORDER}; }}
Toast[tone="error"] {{ border-color: {c.ERROR_BORDER}; }}
Toast[tone="info"] {{ border-color: {c.INFO_BORDER}; }}
Toast QLabel#toastTitle {{ font-weight: 400; font-size: {t.BODY}px; background: transparent; }}
Toast[tone="success"] QLabel#toastTitle {{ color: {c.SUCCESS}; }}
Toast[tone="error"] QLabel#toastTitle {{ color: {c.ERROR}; }}
Toast QLabel#toastText {{ color: {c.TEXT_SECONDARY}; font-size: {t.SECONDARY}px; background: transparent; }}

/* Empty state */
EmptyState QLabel {{ background: transparent; }}
"""


# --------------------------------------------------------------------------- #
# Application-level setup
# --------------------------------------------------------------------------- #

def _palette() -> QPalette:
    """Palette of the active mode so anything not covered by the stylesheet still matches."""
    p = QPalette()
    roles = {
        QPalette.ColorRole.Window: Colors.BG,
        QPalette.ColorRole.WindowText: Colors.TEXT,
        QPalette.ColorRole.Base: Colors.SURFACE,
        QPalette.ColorRole.AlternateBase: Colors.SURFACE_HOVER,
        QPalette.ColorRole.Text: Colors.TEXT,
        QPalette.ColorRole.Button: Colors.SURFACE,
        QPalette.ColorRole.ButtonText: Colors.TEXT,
        QPalette.ColorRole.Highlight: Colors.PRIMARY_SOLID,
        QPalette.ColorRole.HighlightedText: Colors.TEXT_ON_PRIMARY,
        QPalette.ColorRole.ToolTipBase: Colors.SURFACE_ACTIVE,
        QPalette.ColorRole.ToolTipText: Colors.TEXT,
        QPalette.ColorRole.PlaceholderText: Colors.TEXT_MUTED,
        QPalette.ColorRole.Link: Colors.PRIMARY,
        QPalette.ColorRole.Mid: Colors.BORDER,
        QPalette.ColorRole.Dark: Colors.WELL,
        QPalette.ColorRole.Light: Colors.SURFACE_ACTIVE,
    }
    for role, color in roles.items():
        p.setColor(role, QColor(color))
    p.setColor(QPalette.ColorGroup.Disabled, QPalette.ColorRole.Text, QColor(Colors.TEXT_DISABLED))
    p.setColor(QPalette.ColorGroup.Disabled, QPalette.ColorRole.ButtonText, QColor(Colors.TEXT_DISABLED))
    p.setColor(QPalette.ColorGroup.Disabled, QPalette.ColorRole.WindowText, QColor(Colors.TEXT_DISABLED))
    return p


def apply_theme(app: QApplication, mode: str | None = None) -> str:
    """Install the design system on the application: style, palette, font, QSS.

    `mode` is "dark" or "light"; None keeps the current mode. Calling it again
    with another mode regenerates the stylesheet from that palette. Returns
    the mode in effect.
    """
    mode = set_mode(mode or current_mode())
    app.setStyle("Fusion")          # predictable rendering of stylesheets on every platform
    app.setPalette(_palette())
    app.setFont(font(Typography.BODY))
    app.setStyleSheet(build_stylesheet())
    return mode


set_mode("dark")
