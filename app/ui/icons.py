"""Inline SVG icon set.

One family of stroke icons (24 px grid, 1.5 px stroke, round caps and joins, 2 px
optical padding), the same drawing language as the FlashNode web app. They are
rendered on demand with QtSvg in whatever color the component needs: no image
files, crisp at any DPI.
"""

from PySide6.QtCore import QByteArray, QRectF, QSize, Qt
from PySide6.QtGui import QColor, QIcon, QPainter, QPainterPath, QPen, QPixmap
from PySide6.QtSvg import QSvgRenderer
from PySide6.QtWidgets import QApplication

from app.ui.theme import Colors

STROKE = 1.5

# Paths only; the wrapper <svg> element (with stroke/fill) is added at render time.
_PATHS = {
    "bolt": '<path d="M13 2.75 5.5 13.25H11.5L10.5 21.25 18.5 10.75H12.5L13 2.75z"/>',
    "refresh": ('<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/>'
                '<path d="M19.5 4.5v4.25h-4.25"/>'),
    "trash": ('<path d="M4.5 7h15"/>'
              '<path d="M9.5 7V4.5h5V7"/>'
              '<path d="M6.5 7l.9 12.5h9.2L17.5 7"/>'
              '<path d="M10.25 10.75v5.5M13.75 10.75v5.5"/>'),
    "cpu": ('<rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/>'
            '<rect x="9.75" y="9.75" width="4.5" height="4.5" rx="0.5"/>'
            '<path d="M9.5 3v3.5M14.5 3v3.5M9.5 17.5V21M14.5 17.5V21M3 9.5h3.5M3 14.5h3.5M17.5 9.5H21M17.5 14.5H21"/>'),
    "check": '<path d="M5 12.5 9.5 17 19 7.5"/>',
    "alert": ('<path d="M12 4 2.75 19.75h18.5L12 4z"/>'
              '<path d="M12 10v4.25"/>'
              '<path d="M12 17.1v.05"/>'),
    "error": ('<circle cx="12" cy="12" r="8.75"/>'
              '<path d="M9.25 9.25l5.5 5.5M14.75 9.25l-5.5 5.5"/>'),
    "terminal": ('<rect x="3.5" y="5" width="17" height="14" rx="1.5"/>'
                 '<path d="M7.25 9.75 10 12l-2.75 2.25M12.5 14.5h4"/>'),
    "sun": ('<circle cx="12" cy="12" r="3.75"/>'
            '<path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>'),
    "moon": '<path d="M19.75 14.25A7.75 7.75 0 0 1 9.75 4.25a7.75 7.75 0 1 0 10 10z"/>',
    "stop": '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/>',
    "chevron-down": '<path d="M6.5 9.5 12 15l5.5-5.5"/>',
    "chevron-up": '<path d="M6.5 14.5 12 9l5.5 5.5"/>',
    "file": ('<path d="M6.5 3.5h7.25L18.5 8.25V20.5h-12z"/>'
             '<path d="M13.5 3.5v5h5"/>'),
    "folder": '<path d="M3.5 6.5a1 1 0 0 1 1-1h4.25l2 2.5h8.75a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"/>',
    "download": ('<path d="M12 4v11"/>'
                 '<path d="M7.5 10.75 12 15.25l4.5-4.5"/>'
                 '<path d="M5 19.5h14"/>'),
    "upload": ('<path d="M12 15.5v-11"/>'
               '<path d="M7.5 9.25 12 4.75l4.5 4.5"/>'
               '<path d="M5 19.5h14"/>'),
    "shield": ('<path d="M12 3 5 6v5.5c0 4.4 2.9 7.6 7 9.5 4.1-1.9 7-5.1 7-9.5V6z"/>'
               '<path d="M8.75 12.1l2.25 2.25 4.25-4.5"/>'),
    "copy": ('<rect x="8.5" y="8.5" width="11" height="11" rx="1.5"/>'
             '<path d="M5.5 15.5V5.5a1 1 0 0 1 1-1h9"/>'),
    "close": '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    "info": ('<circle cx="12" cy="12" r="8.75"/>'
             '<path d="M12 11v5.25"/>'
             '<path d="M12 7.9v.05"/>'),
    "ban": ('<circle cx="12" cy="12" r="8.75"/>'
            '<path d="M5.8 5.8l12.4 12.4"/>'),
    "disc": ('<circle cx="12" cy="12" r="8.75"/>'
             '<circle cx="12" cy="12" r="2.75"/>'),
    "plug": ('<path d="M9 3v5M15 3v5"/>'
             '<path d="M6.5 8h11v3.25a5.5 5.5 0 0 1-11 0z"/>'
             '<path d="M12 16.75V21"/>'),
}

# Names used by the web app for the same drawings
_ALIASES = {"chip": "cpu", "warn": "alert"}


def _svg(name: str, color: str, stroke_width: float = STROKE) -> QByteArray:
    body = _PATHS[_ALIASES.get(name, name)]
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" '
        f'fill="none" stroke="{color}" stroke-width="{stroke_width}" '
        f'stroke-linecap="round" stroke-linejoin="round">{body}</svg>'
    )
    return QByteArray(svg.encode("utf-8"))


def _device_pixel_ratio() -> float:
    app = QApplication.instance()
    if app is None:
        return 1.0
    screen = app.primaryScreen()
    return screen.devicePixelRatio() if screen else 1.0


def pixmap(name: str, color: str | None = None, size: int = 16,
           stroke_width: float = STROKE) -> QPixmap:
    """Render an icon to a pixmap sized for the current screen DPI (default color: secondary text)."""
    color = color or Colors.TEXT_SECONDARY
    dpr = _device_pixel_ratio()
    px = int(round(size * dpr))
    pm = QPixmap(QSize(px, px))
    pm.fill(QColor(0, 0, 0, 0))
    renderer = QSvgRenderer(_svg(name, color, stroke_width))
    painter = QPainter(pm)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)
    renderer.render(painter, QRectF(0, 0, px, px))
    painter.end()
    pm.setDevicePixelRatio(dpr)
    return pm


def icon(name: str, color: str | None = None, size: int = 16,
         disabled_color: str | None = None) -> QIcon:
    """Build a QIcon with normal and disabled renderings."""
    color = color or Colors.TEXT_SECONDARY
    disabled_color = disabled_color or Colors.TEXT_DISABLED
    ic = QIcon()
    ic.addPixmap(pixmap(name, color, size), QIcon.Mode.Normal)
    ic.addPixmap(pixmap(name, disabled_color, size), QIcon.Mode.Disabled)
    return ic


def logo_pixmap(size: int = 28) -> QPixmap:
    """The FlashNode mark: a microcontroller package (amber outline, pins) with a bolt."""
    dpr = _device_pixel_ratio()
    px = int(round(size * dpr))
    pm = QPixmap(QSize(px, px))
    pm.fill(QColor(0, 0, 0, 0))

    painter = QPainter(pm)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)
    k = px / 32.0                      # drawn on a 32 unit grid
    accent = QColor(Colors.ACCENT)

    # package body: graphite in every theme, so the mark is the same on paper and on graphite
    painter.setPen(QPen(accent, max(1.2, 1.8 * k)))
    painter.setBrush(QColor("#12161B"))
    painter.drawRoundedRect(QRectF(7 * k, 7 * k, 18 * k, 18 * k), 3.5 * k, 3.5 * k)

    pin_pen = QPen(accent, max(1.0, 1.6 * k))
    pin_pen.setCapStyle(Qt.PenCapStyle.RoundCap)
    painter.setPen(pin_pen)
    for t in (12, 16, 20):
        painter.drawLine(int(round(t * k)), int(round(3.2 * k)), int(round(t * k)), int(round(7 * k)))
        painter.drawLine(int(round(t * k)), int(round(25 * k)), int(round(t * k)), int(round(28.8 * k)))
        painter.drawLine(int(round(3.2 * k)), int(round(t * k)), int(round(7 * k)), int(round(t * k)))
        painter.drawLine(int(round(25 * k)), int(round(t * k)), int(round(28.8 * k)), int(round(t * k)))

    bolt = QPainterPath()
    pts = [(17.6, 10.2), (12.2, 17.3), (15.5, 17.3), (14.5, 21.8), (19.9, 14.7), (16.6, 14.7)]
    bolt.moveTo(pts[0][0] * k, pts[0][1] * k)
    for x, y in pts[1:]:
        bolt.lineTo(x * k, y * k)
    bolt.closeSubpath()
    painter.setPen(Qt.PenStyle.NoPen)
    painter.setBrush(accent)
    painter.drawPath(bolt)
    painter.end()

    pm.setDevicePixelRatio(dpr)
    return pm


def app_icon() -> QIcon:
    ic = QIcon()
    for size in (16, 24, 32, 48, 64, 128, 256):
        ic.addPixmap(logo_pixmap(size))
    return ic
