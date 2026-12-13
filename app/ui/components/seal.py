"""The "verified" seal: a gold check in a circle, like the ENIG pads of a board.

It is a :class:`Badge` (same text and tone API, found by ``findChildren(Badge)``)
painted without a box: the check is drawn in the left padding.
"""

from PySide6.QtCore import QPointF, QRectF, Qt
from PySide6.QtGui import QColor, QPainter, QPainterPath, QPen

from app.ui.theme import Colors

from .badge import Badge


class Seal(Badge):
    def __init__(self, text: str = "", tone: str = "success", parent=None):
        super().__init__(text, tone, parent)
        self.setProperty("seal", True)
        self.setAlignment(Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter)

    def paintEvent(self, event):
        super().paintEvent(event)
        tone = self.property("tone") or "success"
        color = QColor(Colors.SUCCESS if tone == "success" else Colors.WARNING if tone == "warning" else Colors.TEXT_MUTED)
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing)
        d = 13.0
        y = (self.height() - d) / 2
        ring = QRectF(1, y, d, d)
        p.setPen(QPen(color, 1.3))
        fill = QColor(color)
        fill.setAlphaF(0.14)
        p.setBrush(fill)
        p.drawEllipse(ring)
        if tone == "success":
            check = QPainterPath(QPointF(ring.left() + 3.6, ring.center().y() + 0.2))
            check.lineTo(ring.left() + 5.8, ring.center().y() + 2.4)
            check.lineTo(ring.left() + 9.6, ring.center().y() - 2.2)
            pen = QPen(color, 1.5)
            pen.setCapStyle(Qt.PenCapStyle.RoundCap)
            pen.setJoinStyle(Qt.PenJoinStyle.RoundJoin)
            p.setPen(pen)
            p.setBrush(Qt.BrushStyle.NoBrush)
            p.drawPath(check)
        else:                                   # trust-on-first-use: a dot, not a check
            p.setPen(Qt.PenStyle.NoPen)
            p.setBrush(color)
            p.drawEllipse(ring.center(), 1.8, 1.8)
