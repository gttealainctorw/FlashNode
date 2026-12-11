"""Empty state placeholder: illustration or icon, title, description and an optional action."""

from PySide6.QtCore import Qt
from PySide6.QtWidgets import QHBoxLayout, QLabel, QVBoxLayout, QWidget

from app.ui import icons
from app.ui.board_art import BoardHero
from app.ui.theme import Colors, Spacing

from .badge import StatusDot
from .tech_label import TechLabel


class EmptyState(QWidget):
    """Centered placeholder.

    With ``hero=True`` the isometric board illustration (``self.hero``) replaces the icon and the
    layout becomes illustration on the left, text on the right; the caption
    (``kicker``) reads like an instrument status line.
    """

    def __init__(self, icon: str, title: str, description: str = "",
                 action: QWidget | None = None, hero: bool = False, kicker: str = "", parent=None):
        super().__init__(parent)
        self._icon_name = icon
        self.hero: BoardHero | None = None
        self.icon: QLabel | None = None

        self.title = QLabel(title)
        self.title.setObjectName("sectionTitle")

        self.description = QLabel(description)
        self.description.setObjectName("secondary")
        self.description.setWordWrap(True)
        self.description.setVisible(bool(description))

        if hero:
            self._build_hero_layout(title, action, kicker)
        else:
            self._build_icon_layout(action)

    # -- layouts ----------------------------------------------------------

    def _build_icon_layout(self, action: QWidget | None) -> None:
        layout = QVBoxLayout(self)
        layout.setContentsMargins(Spacing.XXL, Spacing.XXXL, Spacing.XXL, Spacing.XXXL)
        layout.setSpacing(Spacing.SM)
        layout.setAlignment(Qt.AlignmentFlag.AlignCenter)

        self.icon = QLabel()
        self.icon.setPixmap(icons.pixmap(self._icon_name, Colors.TEXT_MUTED, 36, stroke_width=1.25))
        self.icon.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.title.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.description.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.description.setFixedWidth(400)

        layout.addWidget(self.icon, 0, Qt.AlignmentFlag.AlignHCenter)
        layout.addSpacing(Spacing.XS)
        layout.addWidget(self.title, 0, Qt.AlignmentFlag.AlignHCenter)
        layout.addWidget(self.description, 0, Qt.AlignmentFlag.AlignHCenter)
        if action is not None:
            layout.addSpacing(Spacing.SM)
            layout.addWidget(action, 0, Qt.AlignmentFlag.AlignHCenter)

    def _build_hero_layout(self, title: str, action: QWidget | None, kicker: str) -> None:
        outer = QHBoxLayout(self)
        outer.setContentsMargins(Spacing.XXL, Spacing.LG, Spacing.XXL, Spacing.LG)
        outer.setSpacing(Spacing.XXL)
        outer.addStretch(1)

        self.hero = BoardHero(width=232, bench=True, state="offline")
        outer.addWidget(self.hero, 0, Qt.AlignmentFlag.AlignVCenter)

        text = QVBoxLayout()
        text.setContentsMargins(0, 0, 0, 0)
        text.setSpacing(Spacing.SM)
        text.addStretch(1)
        if kicker:
            line = QHBoxLayout()
            line.setContentsMargins(0, 0, 0, 0)
            line.setSpacing(Spacing.SM)
            self.kicker_dot = StatusDot("warning")
            self.kicker = TechLabel(kicker, accent=True)
            line.addWidget(self.kicker_dot)
            line.addWidget(self.kicker)
            line.addStretch(1)
            text.addLayout(line)
        text.addWidget(self.title)
        self.description.setFixedWidth(360)
        text.addWidget(self.description)
        if action is not None:
            text.addSpacing(Spacing.XS)
            text.addWidget(action, 0, Qt.AlignmentFlag.AlignLeft)
        text.addStretch(1)
        outer.addLayout(text)
        outer.addStretch(1)

    # -- API --------------------------------------------------------------

    def refresh_theme(self) -> None:
        if self.icon is not None:
            self.icon.setPixmap(icons.pixmap(self._icon_name, Colors.TEXT_MUTED, 36, stroke_width=1.25))
        if self.hero is not None:
            self.hero.refresh_theme()

    def set_text(self, title: str, description: str = "") -> None:
        self.title.setText(title)
        self.description.setText(description)
        self.description.setVisible(bool(description))
