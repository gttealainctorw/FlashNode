"""Dot-matrix readouts (chip name, percentages): the 5x7 face of the FlashNode logo.

A QLabel whose ``text()`` stays the plain string (for tests and screen readers)
while the paint is a grid of round dots, like the display of a bench instrument.
Unknown characters render as blanks.
"""

from PySide6.QtCore import QRectF, QSize, Qt
from PySide6.QtGui import QColor, QPainter
from PySide6.QtWidgets import QLabel

from app.ui.theme import Colors

GLYPHS = {
    '0': "01110100011001110101110011000101110",
    '1': "00100011000010000100001000010001110",
    '2': "01110100010000100010001000100011111",
    '3': "11111000100010000010000011000101110",
    '4': "00010001100101010010111110001000010",
    '5': "11111100001111000001000011000101110",
    '6': "00110010001000011110100011000101110",
    '7': "11111000010001000100010000100001000",
    '8': "01110100011000101110100011000101110",
    '9': "01110100011000101111000010001001100",
    '%': "11000110010001000100010001001100011",
    '.': "00000000000000000000000000110001100",
    ':': "00000011000110000000011000110000000",
    '-': "00000000000000011111000000000000000",
    ' ': "00000000000000000000000000000000000",
    '+': "00000001000010011111001000010000000",
    'G': "01110100011000010111100011000101110",
    'W': "10001100011000110101101011101110001",
    'Z': "11111000010001000100010001000011111",
    'J': "00111000100001000010000101001001100",
    'A': "01110100011000111111100011000110001",
    'B': "11110100011000111110100011000111110",
    'C': "01110100011000010000100001000101110",
    'D': "11110100011000110001100011000111110",
    'E': "11111100001000011110100001000011111",
    'F': "11111100001000011110100001000010000",
    'H': "10001100011000111111100011000110001",
    'I': "01110001000010000100001000010001110",
    'K': "10001100101010011000101001001010001",
    'L': "10000100001000010000100001000011111",
    'M': "10001110111010110101100011000110001",
    'N': "10001100011100110101100111000110001",
    'O': "01110100011000110001100011000101110",
    'P': "11110100011000111110100001000010000",
    'R': "11110100011000111110101001001010001",
    'S': "01111100001000001110000010000111110",
    'T': "11111001000010000100001000010000100",
    'U': "10001100011000110001100011000101110",
    'V': "10001100011000110001100010101000100",
    'Y': "10001100010101000100001000010000100",
    'X': "10001100010101000100010101000110001",
    '\u2713': "00000000010001110110111000100000000",
}
GLYPHS["\u2014"] = GLYPHS["-"]     # em dash ("no chip") reads as a dash

_TONES = {"text": "TEXT", "accent": "ACCENT", "success": "SUCCESS", "error": "ERROR", "muted": "TEXT_MUTED"}


class DotMatrixLabel(QLabel):
    def __init__(self, text: str = "", height: int = 14, tone: str = "text", unlit: bool = True, parent=None):
        super().__init__(parent)
        self._height = height
        self._tone = tone
        self._unlit = unlit
        self.setText(text)

    def setText(self, text: str) -> None:  # noqa: N802 (Qt naming)
        super().setText(text)
        self.setAccessibleName(text)
        self.updateGeometry()
        self.update()

    def set_tone(self, tone: str) -> None:
        self._tone = tone
        self.update()

    def _pitch(self) -> float:
        return self._height / 7.0

    def sizeHint(self) -> QSize:
        cols = max(1, len(self.text()) * 6 - 1)
        return QSize(int(cols * self._pitch() + 1), self._height + 1)

    def minimumSizeHint(self) -> QSize:
        return self.sizeHint()

    def paintEvent(self, event):
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing)
        pitch = self._pitch()
        r = pitch * 0.4
        lit = QColor(getattr(Colors, _TONES.get(self._tone, "TEXT")))
        dim = QColor(Colors.TEXT_MUTED)
        dim.setAlphaF(0.12)
        y0 = (self.height() - self._height) / 2
        p.setPen(Qt.PenStyle.NoPen)
        for i, ch in enumerate(self.text().upper()):
            glyph = GLYPHS.get(ch, GLYPHS[" "])
            for k in range(35):
                on = glyph[k] == "1"
                if not on and not self._unlit:
                    continue
                cx = (i * 6 + k % 5 + 0.5) * pitch
                cy = y0 + (k // 5 + 0.5) * pitch
                p.setBrush(lit if on else dim)
                p.drawEllipse(QRectF(cx - r, cy - r, 2 * r, 2 * r))
