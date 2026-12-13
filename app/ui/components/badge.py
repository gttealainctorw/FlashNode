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
    """A status LED: a 6px SMD LED with a soft glow when lit (every tone but neutral)."""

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
        """A 5px SMD LED (square with soft corners), lit with a glow, like the TX/RX LEDs of the link."""
        tone = self.property("tone") or "neutral"
        lit = tone != "neutral"
        color = QColor(getattr(Colors, _TONE_COLOR.get(tone, "TEXT_MUTED")) if lit else Colors.BORDER_STRONG)
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)
        c = self.SIZE / 2.0
        painter.setPen(Qt.PenStyle.NoPen)
        if lit:
            halo = QRadialGradient(c, c, c)
            glow = QColor(color)
            glow.setAlphaF(0.40)
            clear = QColor(color)
            clear.setAlphaF(0.0)
            halo.setColorAt(0.3, glow)
            halo.setColorAt(1.0, clear)
            painter.setBrush(halo)
            painter.drawEllipse(QRectF(0, 0, self.SIZE, self.SIZE))
        painter.setBrush(color)
        painter.drawRoundedRect(QRectF(c - 3, c - 3, 6, 6), 1.2, 1.2)
