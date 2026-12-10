"""Banner shown while workshop mode is on."""

from PySide6.QtCore import Signal
from PySide6.QtWidgets import QFrame, QHBoxLayout, QLabel

from app.ui import icons
from app.ui.components import Button
from app.ui.theme import Colors, Spacing


class WorkshopBanner(QFrame):
    """"Workshop mode — new boards are flashed automatically" with a button to switch it off."""

    off_requested = Signal()
    TEXT = "Workshop mode — new boards are flashed automatically"

    def __init__(self, parent=None):
        super().__init__(parent)
        layout = QHBoxLayout(self)
        layout.setContentsMargins(Spacing.MD, Spacing.XS, Spacing.XS, Spacing.XS)
        layout.setSpacing(Spacing.SM)
        self.icon_label = QLabel()
        self.label = QLabel(self.TEXT)
        self.label.setAccessibleName(self.TEXT)
        self.off_btn = Button("Turn off", variant="secondary", size="sm")
        self.off_btn.setToolTip("Stop flashing new boards automatically")
        self.off_btn.setAccessibleName("Turn off workshop mode")
        self.off_btn.clicked.connect(self.off_requested)
        layout.addWidget(self.icon_label)
        layout.addWidget(self.label, 1)
        layout.addWidget(self.off_btn)
        self.setVisible(False)
        self.refresh_theme()

    def refresh_theme(self) -> None:
        self.icon_label.setPixmap(icons.pixmap("bolt", Colors.PRIMARY, 16))
