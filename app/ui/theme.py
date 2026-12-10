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

    The attributes are class-level so every module can keep reading
    ``Colors.TEXT`` at paint/build time; :func:`set_mode` rewrites them from
    :data:`PALETTES`. Anything that caches a color (pixmaps, HTML) must be
    refreshed after a theme switch (see ``MainWindow.apply_theme_mode``).
    """

    # Backgrounds (deepest -> highest)
    WELL = "#0B0D11"            # console / deep wells
    BG = "#0F1115"              # application background
    BG_ELEVATED = "#13161C"     # top bar, status bar, toolbars
    SURFACE = "#171A21"         # cards, rows, inputs
    SURFACE_HOVER = "#1C2029"
    SURFACE_ACTIVE = "#20252F"

    # Borders
    BORDER = "#262B35"
    BORDER_STRONG = "#343A47"

    # Text
    TEXT = "#E6E8EC"
    TEXT_SECONDARY = "#9AA3B2"
    TEXT_MUTED = "#7C8493"
    TEXT_DISABLED = "#4A515E"
    TEXT_ON_PRIMARY = "#FFFFFF"

    # Brand / primary. PRIMARY is the accent used for text, borders and icons;
    # PRIMARY_SOLID* are fills that carry TEXT_ON_PRIMARY (buttons, checked boxes).
    BRAND = "#4F8CFF"           # logo tile (identical in every theme)
    PRIMARY = "#5B93FF"
    PRIMARY_HOVER = "#6AA0FF"
    PRIMARY_ACTIVE = "#3B78EA"
    PRIMARY_SOLID = "#2F6BDB"
    PRIMARY_SOLID_HOVER = "#3470E3"
    PRIMARY_SOLID_ACTIVE = "#2A5FC4"
    PRIMARY_SOFT = "rgba(91, 147, 255, 0.14)"
    PRIMARY_BORDER = "rgba(91, 147, 255, 0.55)"

    # Semantic
    SUCCESS = "#3DD68C"
    SUCCESS_SOFT = "rgba(61, 214, 140, 0.14)"
    SUCCESS_BORDER = "rgba(61, 214, 140, 0.55)"
    WARNING = "#F5B94A"
    WARNING_SOFT = "rgba(245, 185, 74, 0.14)"
    WARNING_BORDER = "rgba(245, 185, 74, 0.55)"
    ERROR = "#F26B69"
    ERROR_SOFT = "rgba(242, 107, 105, 0.14)"
    ERROR_BORDER = "rgba(242, 107, 105, 0.6)"
    INFO = PRIMARY
    INFO_SOFT = PRIMARY_SOFT
    NEUTRAL_SOFT = "rgba(154, 163, 178, 0.12)"


def _snapshot() -> dict[str, str]:
    return {k: v for k, v in vars(Colors).items() if k.isupper()}


DARK_PALETTE = _snapshot()

LIGHT_PALETTE = {
    "WELL": "#EEF1F6",
    "BG": "#F4F6FA",
    "BG_ELEVATED": "#FFFFFF",
    "SURFACE": "#FFFFFF",
    "SURFACE_HOVER": "#F1F4F9",
    "SURFACE_ACTIVE": "#E6EBF3",
    "BORDER": "#DDE2EB",
    "BORDER_STRONG": "#C3CAD6",
    "TEXT": "#161B26",
    "TEXT_SECONDARY": "#4A5365",
    "TEXT_MUTED": "#5F6878",
    "TEXT_DISABLED": "#9AA2B1",
    "TEXT_ON_PRIMARY": "#FFFFFF",
    "BRAND": "#4F8CFF",
    "PRIMARY": "#1D4ED8",
    "PRIMARY_HOVER": "#1E40AF",
    "PRIMARY_ACTIVE": "#1E3A8A",
    "PRIMARY_SOLID": "#2563EB",
    "PRIMARY_SOLID_HOVER": "#1D4FD8",
    "PRIMARY_SOLID_ACTIVE": "#1E40AF",
    "PRIMARY_SOFT": "rgba(29, 78, 216, 0.10)",
    "PRIMARY_BORDER": "rgba(29, 78, 216, 0.55)",
    "SUCCESS": "#166534",
    "SUCCESS_SOFT": "rgba(22, 101, 52, 0.10)",
    "SUCCESS_BORDER": "rgba(22, 101, 52, 0.55)",
    "WARNING": "#92400E",
    "WARNING_SOFT": "rgba(146, 64, 14, 0.10)",
    "WARNING_BORDER": "rgba(146, 64, 14, 0.5)",
    "ERROR": "#B91C1C",
    "ERROR_SOFT": "rgba(185, 28, 28, 0.09)",
    "ERROR_BORDER": "rgba(185, 28, 28, 0.55)",
    "INFO": "#1D4ED8",
    "INFO_SOFT": "rgba(29, 78, 216, 0.10)",
    "NEUTRAL_SOFT": "rgba(74, 83, 101, 0.10)",
}

PALETTES = {"dark": DARK_PALETTE, "light": LIGHT_PALETTE}
MODES = tuple(PALETTES)
_mode = "dark"


class Spacing:
    XS = 4
    SM = 8
    MD = 12
    LG = 16
    XL = 20
    XXL = 24
    XXXL = 32


class Radius:
    SM = 6      # controls: buttons, inputs, badges
    MD = 8      # rows, console


class Sizes:
    CONTROL = 32        # default control height
    CONTROL_LG = 36     # primary call-to-action
    ROW = 66            # device row height
    TOPBAR = 56
    STATUSBAR = 30
    ICON = 16


class Typography:
    FAMILIES = ["Segoe UI Variable Text", "Segoe UI", "Inter", "Helvetica Neue", "Arial"]
    MONO_FAMILIES = ["Cascadia Mono", "Consolas", "JetBrains Mono", "Menlo", "monospace"]

    TITLE = 17          # window / page titles
    HEADING = 14        # section headings
    BODY = 13
    SECONDARY = 12
    CAPTION = 11
    MONO = 12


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


def mono_font(size: int = Typography.MONO) -> QFont:
    return font(size, families=Typography.MONO_FAMILIES)


# --------------------------------------------------------------------------- #
# Stylesheet
# --------------------------------------------------------------------------- #

def _tone_rules(selector: str, prop: str) -> str:
    """Generate `[tone="x"]` rules (text on soft background) from the TONES table."""
    rules = []
    for name, (fg, soft) in TONES.items():
        rules.append(f'{selector}[{prop}="{name}"] {{ color: {fg}; background-color: {soft}; }}')
    return "\n".join(rules)


def build_stylesheet() -> str:
    c, s, r, z, t = Colors, Spacing, Radius, Sizes, Typography

    return f"""
/* ============================================================ */
/* Base                                                          */
/* ============================================================ */
QWidget {{
    color: {c.TEXT};
    font-size: {t.BODY}px;
    selection-background-color: {c.PRIMARY};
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
QLabel#appName {{ font-size: {t.HEADING}px; font-weight: 600; }}
QLabel#appTagline {{ font-size: {t.SECONDARY}px; color: {c.TEXT_MUTED}; }}
QLabel#appLogo {{ background: transparent; }}

/* ============================================================ */
/* Typography helpers                                            */
/* ============================================================ */
QLabel#pageTitle {{ font-size: {t.TITLE}px; font-weight: 600; }}
QLabel#sectionTitle {{ font-size: {t.HEADING}px; font-weight: 600; }}
QLabel#secondary {{ color: {c.TEXT_SECONDARY}; font-size: {t.SECONDARY}px; }}
QLabel#muted {{ color: {c.TEXT_MUTED}; font-size: {t.SECONDARY}px; }}
QLabel#caption {{ color: {c.TEXT_MUTED}; font-size: {t.CAPTION}px; }}

/* ============================================================ */
/* Buttons                                                       */
/* ============================================================ */
QPushButton {{
    background-color: {c.SURFACE};
    color: {c.TEXT};
    border: 1px solid {c.BORDER_STRONG};
    border-radius: {r.SM}px;
    padding: 0 {s.MD}px;
    min-height: {z.CONTROL}px;
    max-height: {z.CONTROL}px;
    font-weight: 500;
}}
QPushButton:hover {{ background-color: {c.SURFACE_HOVER}; border-color: {c.BORDER_STRONG}; }}
QPushButton:pressed {{ background-color: {c.SURFACE_ACTIVE}; }}
QPushButton:focus {{ outline: none; border-color: {c.PRIMARY_BORDER}; }}
QPushButton:disabled {{
    background-color: {c.SURFACE};
    color: {c.TEXT_DISABLED};
    border-color: {c.BORDER};
}}

Button[variant="primary"] {{
    background-color: {c.PRIMARY_SOLID};
    color: {c.TEXT_ON_PRIMARY};
    border: 1px solid {c.PRIMARY_SOLID};
    font-weight: 600;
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
Button[variant="ghost"]:hover {{ background-color: {c.SURFACE_HOVER}; color: {c.TEXT}; }}
Button[variant="ghost"]:pressed {{ background-color: {c.SURFACE_ACTIVE}; }}
Button[variant="ghost"]:disabled {{ background-color: transparent; color: {c.TEXT_DISABLED}; }}

Button[variant="danger"] {{
    background-color: transparent;
    color: {c.ERROR};
    border: 1px solid {c.BORDER_STRONG};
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
    font-weight: 500;
    padding: 0 {s.XS}px;
    min-height: 22px;
    max-height: 22px;
}}
LinkButton:hover {{ background: transparent; border: none; color: {c.PRIMARY}; }}
LinkButton:pressed {{ background: transparent; border: none; color: {c.PRIMARY_ACTIVE}; }}
LinkButton:focus {{ background: transparent; border: none; text-decoration: underline; }}
LinkButton:disabled {{ background: transparent; border: none; color: {c.TEXT_DISABLED}; }}

/* ============================================================ */
/* Badges & status                                               */
/* ============================================================ */
Badge {{
    border-radius: {r.SM}px;
    padding: 2px {s.SM}px;
    font-size: {t.CAPTION}px;
    font-weight: 600;
    min-height: 18px;
    max-height: 18px;
}}
{_tone_rules("Badge", "tone")}

StatusDot {{ border-radius: 4px; min-width: 8px; max-width: 8px; min-height: 8px; max-height: 8px; }}
StatusDot[tone="neutral"] {{ background-color: {c.TEXT_MUTED}; }}
StatusDot[tone="primary"] {{ background-color: {c.PRIMARY}; }}
StatusDot[tone="success"] {{ background-color: {c.SUCCESS}; }}
StatusDot[tone="warning"] {{ background-color: {c.WARNING}; }}
StatusDot[tone="error"] {{ background-color: {c.ERROR}; }}
StatusDot[tone="info"] {{ background-color: {c.INFO}; }}

/* ============================================================ */
/* Progress                                                      */
/* ============================================================ */
ProgressBar {{
    background-color: {c.SURFACE_ACTIVE};
    border: none;
    border-radius: 3px;
    min-height: 6px;
    max-height: 6px;
}}
ProgressBar::chunk {{ background-color: {c.PRIMARY}; border-radius: 3px; }}
ProgressBar[tone="success"]::chunk {{ background-color: {c.SUCCESS}; }}
ProgressBar[tone="warning"]::chunk {{ background-color: {c.WARNING}; }}
ProgressBar[tone="error"]::chunk {{ background-color: {c.ERROR}; }}
ProgressBar[tone="neutral"]::chunk {{ background-color: {c.BORDER_STRONG}; }}

/* ============================================================ */
/* Device rows                                                   */
/* ============================================================ */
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
    border-color: {c.PRIMARY};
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
DeviceRow QLabel#port {{ font-size: {t.BODY}px; font-weight: 600; }}
DeviceRow QLabel#description {{ font-size: {t.CAPTION}px; color: {c.TEXT_MUTED}; }}
DeviceRow QLabel#description:disabled {{ color: {c.TEXT_MUTED}; }}
DeviceRow[compat="false"] QLabel#port {{ color: {c.TEXT_SECONDARY}; }}
DeviceRow QLabel#statusText {{ font-size: {t.SECONDARY}px; color: {c.TEXT_SECONDARY}; }}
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
    border-radius: 4px;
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
    border-radius: 4px;
    min-width: 24px;
}}
QScrollBar::handle:horizontal:hover {{ background: {c.TEXT_DISABLED}; }}
QScrollBar::add-line:horizontal, QScrollBar::sub-line:horizontal {{ width: 0; background: none; border: none; }}
QScrollBar::add-page:horizontal, QScrollBar::sub-page:horizontal {{ background: none; }}

/* ============================================================ */
/* Console                                                       */
/* ============================================================ */
ConsoleView {{
    background-color: {c.WELL};
    color: {c.TEXT_SECONDARY};
    border: 1px solid {c.BORDER};
    border-radius: {r.MD}px;
    padding: {s.SM}px {s.MD}px;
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
FirmwarePanel QLabel#summary {{ color: {c.TEXT_SECONDARY}; font-size: {t.SECONDARY}px; }}
FirmwarePanel QLabel#fwName {{ font-size: {t.BODY}px; font-weight: 600; }}
FirmwarePanel QLabel#fieldLabel {{ color: {c.TEXT_SECONDARY}; font-size: {t.SECONDARY}px; }}
FirmwarePanel QLabel#inlineError {{ color: {c.ERROR}; font-size: {t.SECONDARY}px; }}
FirmwarePanel QLabel#inlineWarning {{ color: {c.WARNING}; font-size: {t.SECONDARY}px; }}
FirmwarePanel QLabel#partCell {{ color: {c.TEXT_SECONDARY}; font-size: {t.SECONDARY}px; }}
FirmwarePanel QLabel#partHead {{ color: {c.TEXT_MUTED}; font-size: {t.CAPTION}px; font-weight: 600; }}
FirmwarePanel QFrame#divider {{ background-color: {c.BORDER}; border: none; max-height: 1px; min-height: 1px; }}
FirmwarePanel QScrollArea {{ background: transparent; }}

Segmented {{
    background-color: {c.BG};
    border: 1px solid {c.BORDER};
    border-radius: {r.SM}px;
}}
SegmentButton {{
    background-color: transparent;
    color: {c.TEXT_SECONDARY};
    border: 1px solid transparent;
    border-radius: 5px;
    padding: 0 {s.MD}px;
    min-height: 28px;
    max-height: 28px;
    font-weight: 500;
}}
SegmentButton:hover {{ background-color: {c.SURFACE_HOVER}; color: {c.TEXT}; }}
SegmentButton:pressed {{ background-color: {c.SURFACE_ACTIVE}; }}
SegmentButton:checked {{
    background-color: {c.PRIMARY_SOFT};
    color: {c.PRIMARY};
    border-color: {c.PRIMARY_BORDER};
}}
SegmentButton:focus {{ border: 2px solid {c.PRIMARY}; }}

QComboBox {{
    background-color: {c.SURFACE};
    color: {c.TEXT};
    border: 1px solid {c.BORDER_STRONG};
    border-radius: {r.SM}px;
    padding: 0 0 0 {s.MD}px;
    min-height: {z.CONTROL}px;
    max-height: {z.CONTROL}px;
}}
QComboBox:hover {{ background-color: {c.SURFACE_HOVER}; }}
QComboBox:focus {{ border: 2px solid {c.PRIMARY}; padding-left: {s.MD - 1}px; }}
QComboBox:disabled {{ color: {c.TEXT_DISABLED}; border-color: {c.BORDER}; }}
QComboBox::drop-down {{ border: none; width: 26px; subcontrol-origin: padding; subcontrol-position: center right; }}
QComboBox QAbstractItemView {{
    background-color: {c.SURFACE};
    color: {c.TEXT};
    border: 1px solid {c.BORDER_STRONG};
    selection-background-color: {c.PRIMARY_SOFT};
    selection-color: {c.TEXT};
    outline: 0;
}}
QComboBox QAbstractItemView::item {{ min-height: 28px; padding-left: {s.SM}px; }}

QLineEdit {{
    background-color: {c.SURFACE};
    color: {c.TEXT};
    border: 1px solid {c.BORDER_STRONG};
    border-radius: {r.SM}px;
    padding: 0 {s.SM}px;
    min-height: {z.CONTROL - 2}px;
    max-height: {z.CONTROL - 2}px;
}}
QLineEdit:hover {{ background-color: {c.SURFACE_HOVER}; }}
QLineEdit:focus {{ border: 2px solid {c.PRIMARY}; padding: 0 {s.SM - 1}px; }}
QLineEdit:disabled, QLineEdit:read-only {{ color: {c.TEXT_MUTED}; background-color: {c.BG}; border-color: {c.BORDER}; }}
QLineEdit[invalid="true"] {{ border: 1px solid {c.ERROR}; }}
QLineEdit[invalid="true"]:focus {{ border: 2px solid {c.ERROR}; }}

OptionCheck QLabel {{ color: {c.TEXT}; font-size: {t.BODY}px; }}
OptionCheck QLabel:disabled {{ color: {c.TEXT_DISABLED}; }}

/* ============================================================ */
/* Workshop banner & toasts                                      */
/* ============================================================ */
WorkshopBanner {{
    background-color: {c.PRIMARY_SOFT};
    border: 1px solid {c.PRIMARY_BORDER};
    border-radius: {r.MD}px;
}}
WorkshopBanner QLabel {{ color: {c.TEXT}; font-weight: 600; background: transparent; }}

Toast {{
    background-color: {c.BG_ELEVATED};
    border: 1px solid {c.BORDER_STRONG};
    border-radius: {r.MD}px;
}}
Toast[tone="success"] {{ border-color: {c.SUCCESS_BORDER}; }}
Toast[tone="warning"] {{ border-color: {c.WARNING_BORDER}; }}
Toast[tone="error"] {{ border-color: {c.ERROR_BORDER}; }}
Toast[tone="info"] {{ border-color: {c.PRIMARY_BORDER}; }}
Toast QLabel#toastTitle {{ font-weight: 600; font-size: {t.BODY}px; background: transparent; }}
Toast QLabel#toastText {{ color: {c.TEXT_SECONDARY}; font-size: {t.SECONDARY}px; background: transparent; }}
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
