"""The serial link to the boards, drawn like the TX/RX LEDs of a USB-serial adapter.

Replaces a generic "connected" dot (same idea as FlashNode Web):

* ``off``        no board: grey plug, both LEDs dark
* ``idle``       linked: RX lit in gold
* ``connecting`` TX blinks in orange
* ``busy``       TX and RX alternate quickly (data moving)
* ``err``        coral plug and outline

Blinking follows the system "animation effects" setting: with it off the
LEDs are lit steadily instead.
"""

from PySide6.QtCore import QRectF, QSize, Qt, QTimer
from PySide6.QtGui import QColor, QPainter, QPen
from PySide6.QtWidgets import QWidget

from app.ui.motion import reduced_motion
from app.ui.theme import Colors, mono_font

STATES = ("off", "idle", "connecting", "busy", "err")


class SerialLink(QWidget):
    WIDTH, HEIGHT = 74, 28

    def __init__(self, state: str = "off", parent=None):
        super().__init__(parent)
        self.setFixedSize(self.WIDTH, self.HEIGHT)
        self._state = "off"
        self._phase = 0
        self._timer = QTimer(self)
        self._timer.timeout.connect(self._tick)
        self.set_state(state)

    @property
    def state(self) -> str:
        return self._state

    def sizeHint(self) -> QSize:
        return QSize(self.WIDTH, self.HEIGHT)

    def set_state(self, state: str) -> None:
        if state not in STATES:
            state = "off"
        self._state = state
        self._phase = 0
        interval = {"connecting": 400, "busy": 120}.get(state)
        if interval and not reduced_motion():
            self._timer.start(interval)
        else:
            self._timer.stop()
        names = {"off": "No board linked", "idle": "Board linked", "connecting": "Connecting",
                 "busy": "Transferring data", "err": "Link error"}
        self.setAccessibleName(names[state])
        self.update()

    def _tick(self) -> None:
        self._phase ^= 1
        self.update()

    def _leds(self) -> tuple[QColor | None, QColor | None]:
        """(TX, RX) colors, None when dark."""
        orange, gold = QColor(Colors.ACCENT), QColor(Colors.SUCCESS)
        animated = self._timer.isActive()
        if self._state == "idle":
            return None, gold
        if self._state == "connecting":
            return (orange if not animated or self._phase == 0 else None), None
        if self._state == "busy":
            if not animated:
                return orange, gold
            return (orange, None) if self._phase == 0 else (None, gold)
        return None, None

    def paintEvent(self, event):
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing)
        err = self._state == "err"
        off = self._state == "off"
        ink = QColor(Colors.ERROR if err else Colors.TEXT_SECONDARY)
        # body
        frame = QRectF(0.5, 0.5, self.WIDTH - 1, self.HEIGHT - 1)
        if not off:
            p.setPen(QPen(QColor(Colors.ERROR_BORDER if err else Colors.BORDER_STRONG), 1))
            p.setBrush(QColor(Colors.WELL))
            p.drawRoundedRect(frame, 3, 3)
        # USB plug pictogram
        plug = QColor(ink)
        if off:
            plug.setAlphaF(0.6)
        p.setPen(QPen(plug, 1.3))
        p.setBrush(Qt.BrushStyle.NoBrush)
        cy = self.HEIGHT / 2
        p.drawRoundedRect(QRectF(8, cy - 4.5, 18, 9), 4, 4)
        p.setPen(Qt.PenStyle.NoPen)
        p.setBrush(plug)
        p.drawRoundedRect(QRectF(13, cy - 1, 8, 2), 1, 1)
        # divider
        p.setPen(QPen(QColor(Colors.BORDER), 1))
        p.drawLine(33, 6, 33, self.HEIGHT - 6)
        # TX / RX LEDs with their silkscreen legends
        tx, rx = self._leds()
        f = mono_font(9)
        p.setFont(f)
        for i, (name, color) in enumerate((("TX", tx), ("RX", rx))):
            y = 5 + i * 10
            led = QRectF(39, y + 2, 5, 5)
            if color is not None:
                glow = QColor(color)
                glow.setAlphaF(0.35)
                p.setPen(Qt.PenStyle.NoPen)
                p.setBrush(glow)
                p.drawRoundedRect(led.adjusted(-2, -2, 2, 2), 3, 3)
                p.setBrush(color)
            else:
                p.setPen(Qt.PenStyle.NoPen)
                p.setBrush(QColor(Colors.BORDER_STRONG))
            p.drawRoundedRect(led, 1, 1)
            p.setPen(QColor(Colors.TEXT_SECONDARY))
            p.drawText(QRectF(48, y, 22, 9), Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter, name)
