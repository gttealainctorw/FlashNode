"""Badges and status indicators."""

from PySide6.QtCore import QRectF, QSize, Qt
from PySide6.QtGui import QColor, QPainter, QRadialGradient
from PySide6.QtWidgets import QLabel

from app.ui.theme import Colors

from ._style import set_style_property


class Badge(QLabel):
    """Small tag with a semantic tone (neutral, primary, success, warning, error, info)."""

    def __init__(self, text: str = "", tone: str = "neutral", parent=None):
        super().__init__(text, parent)
        self.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.setProperty("tone", tone)

    def set_tone(self, tone: str) -> None:
        set_style_property(self, "tone", tone)

    def set_content(self, text: str, tone: str | None = None) -> None:
        self.setText(text)
        if tone is not None:
            self.set_tone(tone)


_TONE_COLOR = {
    "neutral": "TEXT_MUTED",
    "primary": "ACCENT",
    "success": "SUCCESS",
    "warning": "WARNING",
    "error": "ERROR",
    "info": "INFO",
}


class StatusDot(QLabel):
    """A status LED: 6px lens with a soft halo when lit (every tone but neutral)."""

    SIZE = 12

    def __init__(self, tone: str = "neutral", parent=None):
        super().__init__(parent)
        self.setProperty("tone", tone)
        self.setFixedSize(self.SIZE, self.SIZE)

    def sizeHint(self) -> QSize:
        return QSize(self.SIZE, self.SIZE)

    def set_tone(self, tone: str) -> None:
        set_style_property(self, "tone", tone)

    def paintEvent(self, event):
        tone = self.property("tone") or "neutral"
        color = QColor(getattr(Colors, _TONE_COLOR.get(tone, "TEXT_MUTED")))
        lit = tone != "neutral"
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)
        c = self.SIZE / 2.0
        if lit:
            halo = QRadialGradient(c, c, c)
            glow = QColor(color)
            glow.setAlphaF(0.42)
            clear = QColor(color)
            clear.setAlphaF(0.0)
            halo.setColorAt(0.35, glow)
            halo.setColorAt(1.0, clear)
            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(halo)
            painter.drawEllipse(QRectF(0, 0, self.SIZE, self.SIZE))
        painter.setPen(Qt.PenStyle.NoPen)
        painter.setBrush(color)
        painter.drawEllipse(QRectF(c - 3, c - 3, 6, 6))
        if lit:                                   # specular highlight on the lens
            spot = QColor(255, 255, 255, 120)
            painter.setBrush(spot)
            painter.drawEllipse(QRectF(c - 1.6, c - 2.0, 1.7, 1.5))
