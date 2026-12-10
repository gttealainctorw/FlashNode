"""Compact stage tracker for a flash job: Backup → Erase → Write → Verify → Done."""

from PySide6.QtCore import QPointF, QRectF, QSize, Qt
from PySide6.QtGui import QColor, QPainter, QPainterPath, QPen
from PySide6.QtWidgets import QSizePolicy, QWidget

from app.ui.theme import Colors

STAGE_LABELS = {
    "backup": "Backup",
    "erase": "Erase",
    "write": "Write",
    "verify": "Verify",
    "done": "Done",
}
ALL_STAGES = tuple(STAGE_LABELS)

# Position of a stage in the whole sequence, used to keep progress monotonic
_ORDER = {name: index for index, name in enumerate(ALL_STAGES)}


class StageIndicator(QWidget):
    """Row of small step markers. The state is driven by the device status strings.

    Stages the job does not use (no backup, no erase) are left out. The marker
    for the current stage is a ring with a dot, finished stages are filled with
    a check, a failed stage shows a cross and a cancelled one a dash.
    """

    DOT = 14

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setFixedHeight(self.DOT + 2)
        self.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Fixed)
        self._stages: list[str] = list(ALL_STAGES)
        self._current = -1            # index into _stages; -1 = nothing started
        self._outcome = "active"      # active | done | error | cancelled
        self.setAccessibleName("Flash stages")
        self._refresh_text()

    # -- state ------------------------------------------------------------

    def set_options(self, backup: bool, erase: bool) -> None:
        """Choose which optional stages take part in the job (resets the progress)."""
        self._stages = [s for s in ALL_STAGES if (s != "backup" or backup) and (s != "erase" or erase)]
        self.reset()

    def reset(self) -> None:
        self._current = -1
        self._outcome = "active"
        self._refresh_text()
        self.update()

    def advance(self, stage: str) -> None:
        """Make `stage` the current one; never moves backwards (multi-part writes restart at 0 %)."""
        if stage not in self._stages or self._outcome != "active":
            return
        index = self._stages.index(stage)
        if index > self._current:
            self._current = index
            self._refresh_text()
            self.update()

    def finish(self) -> None:
        self._current = len(self._stages) - 1
        self._outcome = "done"
        self._refresh_text()
        self.update()

    def fail(self) -> None:
        self._current = max(self._current, 0)      # a failure before any stage marks the first one
        self._outcome = "error"
        self._refresh_text()
        self.update()

    def cancel(self) -> None:
        self._current = max(self._current, 0)
        self._outcome = "cancelled"
        self._refresh_text()
        self.update()

    @property
    def stages(self) -> list[str]:
        return list(self._stages)

    @property
    def current_stage(self) -> str | None:
        return self._stages[self._current] if 0 <= self._current < len(self._stages) else None

    @property
    def outcome(self) -> str:
        return self._outcome

    def marker_state(self, index: int) -> str:
        """pending | active | done | error | cancelled for the marker at `index`."""
        if self._outcome == "done":
            return "done"
        if index < self._current:
            return "done"
        if index == self._current:
            return {"active": "active", "error": "error", "cancelled": "cancelled"}[self._outcome]
        return "pending"

    def _refresh_text(self) -> None:
        names = []
        for i, stage in enumerate(self._stages):
            state = self.marker_state(i)
            suffix = {"done": " ✓", "active": " (in progress)", "error": " (failed)",
                      "cancelled": " (cancelled)", "pending": ""}[state]
            names.append(STAGE_LABELS[stage] + suffix)
        text = " → ".join(names)
        self.setToolTip(text)
        self.setAccessibleDescription(text)

    # -- painting ---------------------------------------------------------

    def sizeHint(self) -> QSize:
        return QSize(160, self.DOT + 2)

    def paintEvent(self, event):
        count = len(self._stages)
        if count == 0:
            return
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)
        d = float(self.DOT)
        cy = self.height() / 2.0
        span = max(self.width() - d - 2, 1.0)
        step = span / (count - 1) if count > 1 else 0.0
        centers = [1 + d / 2 + i * step for i in range(count)]

        # connectors first so the markers paint over their ends
        for i in range(count - 1):
            done = self.marker_state(i) == "done"
            pen = QPen(QColor(Colors.SUCCESS if done else Colors.BORDER_STRONG), 1.5)
            painter.setPen(pen)
            painter.drawLine(QPointF(centers[i] + d / 2, cy), QPointF(centers[i + 1] - d / 2, cy))

        for i, cx in enumerate(centers):
            self._paint_marker(painter, QRectF(cx - d / 2, cy - d / 2, d, d), self.marker_state(i))

    def _paint_marker(self, painter: QPainter, rect: QRectF, state: str) -> None:
        bg = QColor(Colors.SURFACE)
        painter.setBrush(bg)
        if state == "done":
            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(QColor(Colors.SUCCESS))
            painter.drawEllipse(rect)
            self._glyph(painter, rect, [(0.28, 0.52), (0.44, 0.68), (0.74, 0.34)], QColor(Colors.SURFACE))
        elif state == "error":
            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(QColor(Colors.ERROR))
            painter.drawEllipse(rect)
            self._glyph(painter, rect, [(0.32, 0.32), (0.68, 0.68)], QColor(Colors.SURFACE))
            self._glyph(painter, rect, [(0.68, 0.32), (0.32, 0.68)], QColor(Colors.SURFACE))
        elif state == "cancelled":
            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(QColor(Colors.WARNING))
            painter.drawEllipse(rect)
            self._glyph(painter, rect, [(0.30, 0.5), (0.70, 0.5)], QColor(Colors.SURFACE))
        elif state == "active":
            painter.setPen(QPen(QColor(Colors.PRIMARY), 1.8))
            painter.drawEllipse(rect.adjusted(0.9, 0.9, -0.9, -0.9))
            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(QColor(Colors.PRIMARY))
            painter.drawEllipse(rect.center(), 2.4, 2.4)
        else:
            painter.setPen(QPen(QColor(Colors.BORDER_STRONG), 1.5))
            painter.drawEllipse(rect.adjusted(0.9, 0.9, -0.9, -0.9))

    @staticmethod
    def _glyph(painter: QPainter, rect: QRectF, points: list[tuple[float, float]], color: QColor) -> None:
        path = QPainterPath()
        for n, (px, py) in enumerate(points):
            point = QPointF(rect.left() + px * rect.width(), rect.top() + py * rect.height())
            path.moveTo(point) if n == 0 else path.lineTo(point)
        pen = QPen(color, 1.6)
        pen.setCapStyle(Qt.PenCapStyle.RoundCap)
        pen.setJoinStyle(Qt.PenJoinStyle.RoundJoin)
        painter.setPen(pen)
        painter.setBrush(Qt.BrushStyle.NoBrush)
        painter.drawPath(path)

    def refresh_theme(self) -> None:
        self.update()
