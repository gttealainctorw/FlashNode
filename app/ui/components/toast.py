"""Toasts: small non-modal notifications stacked in the bottom-right corner.

A toast is a child widget of the window (never a separate window, so it cannot
steal the focus), it has no focusable controls, announces itself to assistive
technology and dismisses itself after a few seconds. Hovering pauses the timer.
"""

from PySide6.QtCore import QEvent, QObject, Qt, QTimer, Signal
from PySide6.QtGui import QAccessible, QAccessibleEvent, QColor
from PySide6.QtWidgets import QFrame, QGraphicsDropShadowEffect, QHBoxLayout, QLabel, QVBoxLayout, QWidget

from app.ui import icons
from app.ui import theme
from app.ui.theme import Colors, Sizes, Spacing

from .button import Button

TOAST_TIMEOUT_MS = 4000
TOAST_WIDTH = 340
MAX_TOASTS = 4

_TONE_ICON = {"success": "check", "error": "error", "warning": "alert", "info": "info", "neutral": "info"}
_TONE_COLOR = {"success": "SUCCESS", "error": "ERROR", "warning": "WARNING", "info": "INFO", "neutral": "TEXT_SECONDARY"}


class Toast(QFrame):
    """One notification. `tone`: info | success | warning | error."""

    dismissed = Signal(object)

    def __init__(self, text: str, tone: str = "info", title: str = "",
                 timeout_ms: int = TOAST_TIMEOUT_MS, parent=None):
        super().__init__(parent)
        self.text = text
        self.title = title
        self.tone = tone
        self._closed = False
        self.setProperty("tone", tone)
        self.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.setAttribute(Qt.WidgetAttribute.WA_ShowWithoutActivating)
        self.setAccessibleName(f"{title}: {text}" if title else text)
        self.setAccessibleDescription("Notification")

        row = QHBoxLayout(self)
        row.setContentsMargins(Spacing.MD, Spacing.MD, Spacing.SM, Spacing.MD)
        row.setSpacing(Spacing.MD)

        self.icon_label = QLabel()
        self.icon_label.setFixedSize(20, 20)
        self.icon_label.setAlignment(Qt.AlignmentFlag.AlignTop)
        row.addWidget(self.icon_label, 0, Qt.AlignmentFlag.AlignTop)

        body = QVBoxLayout()
        body.setContentsMargins(0, 0, 0, 0)
        body.setSpacing(2)
        if title:
            self.title_label = QLabel(title)
            self.title_label.setObjectName("toastTitle")
            self.title_label.setWordWrap(True)
            body.addWidget(self.title_label)
        self.text_label = QLabel(text)
        self.text_label.setObjectName("toastText")
        self.text_label.setWordWrap(True)
        self.text_label.setTextInteractionFlags(Qt.TextInteractionFlag.NoTextInteraction)
        body.addWidget(self.text_label)
        row.addLayout(body, 1)

        self.close_btn = Button("", icon="close", variant="ghost", size="icon-sm")
        self.close_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.close_btn.setToolTip("Dismiss")
        self.close_btn.setAccessibleName("Dismiss notification")
        self.close_btn.clicked.connect(self.dismiss)
        row.addWidget(self.close_btn, 0, Qt.AlignmentFlag.AlignTop)

        # one of the few places with real elevation: a floating notification casts a soft shadow
        self._shadow = QGraphicsDropShadowEffect(self)
        self._shadow.setBlurRadius(22)
        self._shadow.setOffset(0, 6)
        self.setGraphicsEffect(self._shadow)

        self._timer = QTimer(self)
        self._timer.setSingleShot(True)
        self._timer.setInterval(max(1, timeout_ms))
        self._timer.timeout.connect(self.dismiss)
        self.refresh_theme()

    def refresh_theme(self) -> None:
        color = getattr(Colors, _TONE_COLOR.get(self.tone, "PRIMARY"))
        self.icon_label.setPixmap(icons.pixmap(_TONE_ICON.get(self.tone, "info"), color, 18))
        self._shadow.setColor(QColor(0, 0, 0, 150 if theme.current_mode() == "dark" else 60))

    def start(self) -> None:
        self._timer.start()
        if QAccessible.isActive():
            QAccessible.updateAccessibility(QAccessibleEvent(self, QAccessible.Event.Alert))

    def enterEvent(self, event):
        self._timer.stop()
        super().enterEvent(event)

    def leaveEvent(self, event):
        if not self._closed:
            self._timer.start()
        super().leaveEvent(event)

    def dismiss(self) -> None:
        if self._closed:
            return
        self._closed = True
        self._timer.stop()
        self.hide()
        self.dismissed.emit(self)
        self.deleteLater()


class ToastHost(QObject):
    """Creates toasts over `anchor` and keeps them stacked above its bottom-right corner."""

    def __init__(self, anchor: QWidget):
        super().__init__(anchor)
        self.anchor = anchor
        self.toasts: list[Toast] = []
        anchor.installEventFilter(self)

    def show_toast(self, text: str, tone: str = "info", title: str = "",
                   timeout_ms: int = TOAST_TIMEOUT_MS) -> Toast:
        while len(self.toasts) >= MAX_TOASTS:
            self.toasts[0].dismiss()
        toast = Toast(text, tone, title, timeout_ms, self.anchor)
        toast.dismissed.connect(self._on_dismissed)
        self.toasts.append(toast)
        self.relayout()
        toast.show()
        toast.raise_()
        toast.start()
        return toast

    def _on_dismissed(self, toast) -> None:
        if toast in self.toasts:
            self.toasts.remove(toast)
        self.relayout()

    def relayout(self) -> None:
        width = max(220, min(TOAST_WIDTH, self.anchor.width() - 2 * Spacing.XXL))
        x = self.anchor.width() - width - Spacing.XXL
        y = self.anchor.height() - Sizes.STATUSBAR - Spacing.MD
        for toast in reversed(self.toasts):
            toast.setFixedWidth(width)
            height = toast.layout().totalHeightForWidth(width)
            toast.setFixedHeight(height)
            y -= height
            toast.move(max(x, 0), max(y, 0))
            y -= Spacing.SM
            toast.raise_()

    def eventFilter(self, obj, event):
        # While the window is being torn down this Python object can already be half collected
        anchor = self.__dict__.get("anchor")
        if anchor is not None and obj is anchor and event.type() == QEvent.Type.Resize and self.toasts:
            self.relayout()
        return False
