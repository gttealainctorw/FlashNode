"""Top bar: application identity on the left, board readout and connection summary on the right."""

from PySide6.QtCore import Qt, Signal
from PySide6.QtWidgets import QFrame, QHBoxLayout, QLabel, QVBoxLayout

from app import chips
from app.ui import icons
from app.ui.board_art import BoardHero
from app.ui.components import Button, ElidedLabel, StatusDot, TechLabel
from app.ui.theme import Sizes, Spacing

NO_CHIP = "—"


class TopBar(QFrame):
    theme_toggle_requested = Signal()

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setFixedHeight(Sizes.TOPBAR)

        layout = QHBoxLayout(self)
        layout.setContentsMargins(Spacing.XXL, 0, Spacing.XXL, 0)
        layout.setSpacing(Spacing.MD)

        self.logo = QLabel()
        self.logo.setObjectName("appLogo")
        self.logo.setPixmap(icons.logo_pixmap(32))
        self.logo.setFixedSize(32, 32)

        titles = QVBoxLayout()
        titles.setContentsMargins(0, 0, 0, 0)
        titles.setSpacing(1)
        self.name = QLabel("FlashNode")
        self.name.setObjectName("appName")
        self.tagline = ElidedLabel("ESP32 firmware flashing · MicroPython or your own")
        self.tagline.setObjectName("appTagline")
        titles.addWidget(self.name)
        titles.addWidget(self.tagline)

        # Board readout: the illustration plus the detected chip, like the display of a bench instrument
        self.hero = BoardHero(width=96, bench=False, state="offline")
        readout = QFrame()
        readout.setObjectName("readout")
        readout_layout = QVBoxLayout(readout)
        readout_layout.setContentsMargins(Spacing.MD, Spacing.XS + 1, Spacing.MD, Spacing.XS + 1)
        readout_layout.setSpacing(0)
        self.chip_caption = TechLabel("Chip")
        self.chip_value = QLabel(NO_CHIP)
        self.chip_value.setObjectName("readoutValue")
        self.chip_value.setMinimumWidth(84)
        readout_layout.addWidget(self.chip_caption)
        readout_layout.addWidget(self.chip_value)
        self.readout = readout

        rule = QFrame()
        rule.setObjectName("vrule")
        rule.setFixedHeight(28)
        self.rule = rule

        self.dot = StatusDot("neutral")
        self.connection = QLabel("No devices connected")
        self.connection.setObjectName("secondary")

        self.theme_btn = Button("", icon="sun", variant="ghost", size="icon")
        self.theme_btn.clicked.connect(self.theme_toggle_requested)
        self.set_theme_mode("dark")

        layout.addWidget(self.logo)
        layout.addLayout(titles, 1)             # the tagline elides when the window is narrow
        layout.setAlignment(titles, Qt.AlignmentFlag.AlignVCenter)
        layout.addWidget(self.hero, 0, Qt.AlignmentFlag.AlignVCenter)
        layout.addWidget(self.readout, 0, Qt.AlignmentFlag.AlignVCenter)
        layout.addSpacing(Spacing.SM)
        layout.addWidget(self.rule, 0, Qt.AlignmentFlag.AlignVCenter)
        layout.addSpacing(Spacing.SM)
        layout.addWidget(self.dot)
        layout.addSpacing(Spacing.XS)
        layout.addWidget(self.connection)
        layout.addSpacing(Spacing.SM)
        layout.addWidget(self.theme_btn)

    def set_theme_mode(self, mode: str) -> None:
        """The toggle shows the mode you would switch to (sun in dark mode, moon in light mode)."""
        target = "light" if mode == "dark" else "dark"
        self.theme_btn.set_icon_name("sun" if mode == "dark" else "moon")
        text = f"Switch to {target} theme"
        self.theme_btn.setToolTip(text)
        self.theme_btn.setAccessibleName(text)

    def refresh_theme(self) -> None:
        self.logo.setPixmap(icons.logo_pixmap(32))

    def set_board(self, chip: str | None, state: str) -> None:
        """Show `chip` (a chip id like "esp32s3" or a label) on the illustration and the readout.

        `state` is one of board_art.STATES: offline, idle, flashing, done, error.
        """
        label = chips.chip_label(chip) if chip else ""
        self.hero.set_board(label or None, state)
        self.chip_value.setText(label or NO_CHIP)

    def set_connected_count(self, count: int) -> None:
        if count <= 0:
            self.dot.set_tone("neutral")
            self.connection.setText("No devices connected")
        else:
            self.dot.set_tone("success")
            noun = "device" if count == 1 else "devices"
            self.connection.setText(f"{count} {noun} connected")
