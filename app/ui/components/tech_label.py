"""Small uppercase, letter-spaced technical labels (PORT, CHIP, FLASH, MAC)."""

from PySide6.QtWidgets import QLabel

from app.ui.theme import label_font

from ._style import set_style_property


class TechLabel(QLabel):
    """Caption in the instrument-panel style. The text is shown in upper case; `text()` keeps what was given."""

    def __init__(self, text: str = "", accent: bool = False, parent=None):
        super().__init__(parent)
        self.setObjectName("techLabel")
        self.setFont(label_font())
        self._raw = ""
        if accent:
            self.setProperty("accent", True)
        self.setText(text)

    def setText(self, text: str) -> None:  # noqa: N802 (Qt naming)
        self._raw = text
        super().setText(text.upper())
        self.setAccessibleName(text)

    def text(self) -> str:
        return self._raw

    def set_accent(self, accent: bool) -> None:
        set_style_property(self, "accent", accent)
