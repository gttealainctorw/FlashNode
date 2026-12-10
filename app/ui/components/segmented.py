"""Segmented control: a small exclusive group of toggle buttons."""

from PySide6.QtCore import Qt, Signal
from PySide6.QtGui import QKeyEvent
from PySide6.QtWidgets import QButtonGroup, QFrame, QHBoxLayout, QPushButton


class SegmentButton(QPushButton):
    """One option of a :class:`Segmented` control."""

    def __init__(self, key: str, text: str, parent=None):
        super().__init__(text, parent)
        self.key = key
        self.setCheckable(True)
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        self.setFocusPolicy(Qt.FocusPolicy.TabFocus)


class Segmented(QFrame):
    """Mutually exclusive options; emits `changed(key)` when the user (or code with emit=True) selects one.

    Left/Right (and Up/Down) move the selection while a segment has the focus.
    """

    changed = Signal(str)

    def __init__(self, options: list[tuple[str, str]], parent=None):
        super().__init__(parent)
        layout = QHBoxLayout(self)
        layout.setContentsMargins(2, 2, 2, 2)
        layout.setSpacing(2)
        self._group = QButtonGroup(self)
        self._group.setExclusive(True)
        self.buttons: dict[str, SegmentButton] = {}
        for key, text in options:
            button = SegmentButton(key, text)
            self._group.addButton(button)
            layout.addWidget(button)
            self.buttons[key] = button
            button.toggled.connect(self._on_toggled)
        self._silent = False
        if options:
            self.buttons[options[0][0]].setChecked(True)

    def current(self) -> str:
        for key, button in self.buttons.items():
            if button.isChecked():
                return key
        return ""

    def set_current(self, key: str, emit: bool = False) -> None:
        button = self.buttons.get(key)
        if button is None or button.isChecked():
            return
        self._silent = not emit
        try:
            button.setChecked(True)
        finally:
            self._silent = False

    def _on_toggled(self, checked: bool) -> None:
        if checked and not self._silent:
            self.changed.emit(self.sender().key)

    def keyPressEvent(self, event: QKeyEvent) -> None:
        step = {Qt.Key.Key_Right: 1, Qt.Key.Key_Down: 1, Qt.Key.Key_Left: -1, Qt.Key.Key_Up: -1}.get(event.key())
        if step is None:
            super().keyPressEvent(event)
            return
        keys = list(self.buttons)
        index = (keys.index(self.current()) + step) % len(keys)
        target = self.buttons[keys[index]]
        target.setChecked(True)
        target.setFocus(Qt.FocusReason.TabFocusReason)
        event.accept()
