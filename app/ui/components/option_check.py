"""A checkbox with a clickable text label."""

from PySide6.QtCore import Qt, Signal
from PySide6.QtWidgets import QHBoxLayout, QLabel, QWidget

from app.ui.theme import Spacing

from .checkbox import Checkbox


class _ClickLabel(QLabel):
    clicked = Signal()

    def mousePressEvent(self, event):
        if event.button() == Qt.MouseButton.LeftButton:
            self.clicked.emit()
            event.accept()
            return
        super().mousePressEvent(event)


class OptionCheck(QWidget):
    """Checkbox + label. Emits `toggled(bool)`; clicking the text toggles it."""

    toggled = Signal(bool)

    def __init__(self, text: str, tooltip: str = "", parent=None):
        super().__init__(parent)
        layout = QHBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(Spacing.SM)
        self.checkbox = Checkbox()
        self.label = _ClickLabel(text)
        self.label.setCursor(Qt.CursorShape.PointingHandCursor)
        self.label.clicked.connect(self._toggle_from_label)
        self.checkbox.toggled.connect(self.toggled)
        layout.addWidget(self.checkbox)
        layout.addWidget(self.label)
        self.checkbox.setAccessibleName(text)
        if tooltip:
            self.setToolTip(tooltip)
            self.checkbox.setAccessibleDescription(tooltip)

    def _toggle_from_label(self) -> None:
        if self.checkbox.isEnabled():
            self.checkbox.toggle()

    def isChecked(self) -> bool:  # noqa: N802 (Qt naming)
        return self.checkbox.isChecked()

    def setChecked(self, checked: bool) -> None:  # noqa: N802
        self.checkbox.setChecked(checked)

    def set_checked_silently(self, checked: bool) -> None:
        """Change the state without emitting `toggled` (used when loading saved settings)."""
        blocked = self.checkbox.blockSignals(True)
        self.checkbox.setChecked(checked)
        self.checkbox.blockSignals(blocked)
        self.checkbox.update()
