"""Console panel: a timestamped, color-coded log of backend messages."""

import html
import re
from collections import deque
from datetime import datetime

from PySide6.QtCore import Qt, Signal
from PySide6.QtGui import QTextOption
from PySide6.QtWidgets import QPlainTextEdit, QVBoxLayout, QWidget

from app.config import CONSOLE_MAX_LINES
from app.ui.components import Button, SectionHeader
from app.ui.theme import Colors, Spacing, mono_font

# Level tag (as emitted by the backend in square brackets) -> (display label, color token name).
# Token names are resolved when a line is rendered so a theme switch recolors the console.
_LEVELS = {
    "OK": ("OK", "SUCCESS"),
    "✓": ("OK", "SUCCESS"),
    "ERROR": ("ERROR", "ERROR"),
    "FATAL ERROR": ("FATAL", "ERROR"),
    "WARN": ("WARN", "WARNING"),
    "WARNING": ("WARN", "WARNING"),
    "INFO": ("INFO", "TEXT_SECONDARY"),
    "START": ("START", "PRIMARY"),
    "UPDATE": ("UPDATE", "PRIMARY"),
    "DEBUG": ("DEBUG", "TEXT_MUTED"),
    "DL": ("DL", "TEXT_MUTED"),
    "LOG": ("", "TEXT_MUTED"),
}

_TAG_RE = re.compile(r"^\[([^\]]+)\]\s*")
_RAW_ERROR_RE = re.compile(r"\b(error|fatal|failed|exception|timed out)\b", re.IGNORECASE)


def parse_line(text: str) -> tuple[str | None, str, str, str]:
    """Split a backend line into (source, level label, color, message).

    Handles `[INFO] msg`, `[COM3] [ERROR] msg`, and raw tool output.
    """
    source = None
    level = None
    rest = text.strip()

    while True:
        match = _TAG_RE.match(rest)
        if not match:
            break
        tag = match.group(1).strip()
        key = tag.upper()
        if key in _LEVELS and level is None:
            level = key
        elif key not in _LEVELS and source is None:
            source = tag
        rest = rest[match.end():]

    if level is None:
        level = "ERROR" if _RAW_ERROR_RE.search(rest) else "LOG"

    label, token = _LEVELS[level]
    return source, label, getattr(Colors, token), rest


class ConsoleView(QPlainTextEdit):
    """Read-only monospace log. `append(text)` is the only entry point.

    The buffer is bounded (CONSOLE_MAX_LINES). The view follows new output only
    while the user is already at the bottom, so reading history is not disturbed.
    Entries are also kept as data so the log can be exported as plain text and
    redrawn in the colors of another theme.
    """

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setReadOnly(True)
        self.setFont(mono_font())
        self.setMaximumBlockCount(CONSOLE_MAX_LINES)
        self.setPlaceholderText("Activity will appear here.")
        self.setLineWrapMode(QPlainTextEdit.LineWrapMode.WidgetWidth)
        self.setWordWrapMode(QTextOption.WrapMode.WrapAtWordBoundaryOrAnywhere)
        self.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAsNeeded)
        self.setMinimumHeight(60)
        self.setAccessibleName("Console")
        # (timestamp, source, level label, message), bounded like the document
        self._entries: deque[tuple[str, str | None, str, str]] = deque(maxlen=CONSOLE_MAX_LINES)

    @staticmethod
    def _html(stamp: str, source: str | None, label: str, color: str, message: str) -> str:
        parts = [f'<span style="color:{Colors.TEXT_MUTED}">{stamp}</span>']
        if label:
            parts.append(f'<span style="color:{color}; font-weight:600">{html.escape(label):<6}</span>'
                         .replace(" ", "&nbsp;"))
        else:
            parts.append("&nbsp;" * 6)
        source_cell = html.escape(source or "").ljust(6).replace(" ", "&nbsp;")
        parts.append(f'<span style="color:{Colors.TEXT_SECONDARY}">{source_cell}</span>')
        text_color = color if label in ("ERROR", "FATAL", "OK") else Colors.TEXT
        parts.append(f'<span style="color:{text_color}">{html.escape(message)}</span>')
        return "&nbsp;&nbsp;".join(parts)

    def append(self, text: str) -> None:
        if not text or not text.strip():
            return
        source, label, color, message = parse_line(text)
        stamp = datetime.now().strftime("%H:%M:%S")
        self._entries.append((stamp, source, label, message))

        scrollbar = self.verticalScrollBar()
        follow = scrollbar.value() >= scrollbar.maximum() - 4
        self.appendHtml(self._html(stamp, source, label, color, message))
        if follow:
            scrollbar.setValue(scrollbar.maximum())

    def clear(self) -> None:
        self._entries.clear()
        super().clear()

    def plain_lines(self) -> list[str]:
        """The log as plain text lines: ``HH:MM:SS  LEVEL  source  message``."""
        lines = []
        for stamp, source, label, message in self._entries:
            cells = [stamp, label.ljust(6), (source or "").ljust(6), message]
            lines.append("  ".join(cells).rstrip())
        return lines

    def has_entries(self) -> bool:
        return bool(self._entries)

    def refresh_theme(self) -> None:
        """Redraw every line with the colors of the active theme."""
        entries = list(self._entries)
        scrollbar = self.verticalScrollBar()
        at_bottom = scrollbar.value() >= scrollbar.maximum() - 4
        super().clear()
        self.setUpdatesEnabled(False)
        try:
            for stamp, source, label, message in entries:
                token = next((tok for lbl, tok in _LEVELS.values() if lbl == label), "TEXT_MUTED")
                self.appendHtml(self._html(stamp, source, label, getattr(Colors, token), message))
        finally:
            self.setUpdatesEnabled(True)
        if at_bottom:
            scrollbar.setValue(scrollbar.maximum())


class ConsolePanel(QWidget):
    """Console with a header: export the job report, export the log, clear."""

    export_report_requested = Signal()
    export_log_requested = Signal()

    def __init__(self, parent=None):
        super().__init__(parent)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(Spacing.SM)

        self.header = SectionHeader("Console")
        self.report_btn = Button("Export report", icon="download", variant="ghost", size="sm")
        self.report_btn.setToolTip("Save a CSV with one line per flashed board (port, chip, MAC, firmware, "
                                   "SHA-256, result). Available after the first job.")
        self.report_btn.setEnabled(False)
        self.report_btn.clicked.connect(self.export_report_requested)
        self.export_btn = Button("Export log", icon="file", variant="ghost", size="sm")
        self.export_btn.setToolTip("Save the console contents as a text file")
        self.export_btn.setEnabled(False)
        self.export_btn.clicked.connect(self.export_log_requested)
        self.clear_btn = Button("Clear", icon="trash", variant="ghost", size="sm")
        self.clear_btn.setToolTip("Clear the console")
        self.header.add_action(self.report_btn)
        self.header.add_action(self.export_btn)
        self.header.add_action(self.clear_btn)

        self.view = ConsoleView()
        self.clear_btn.clicked.connect(self._on_clear)

        layout.addWidget(self.header)
        layout.addWidget(self.view, 1)

    def _on_clear(self) -> None:
        self.view.clear()
        self.export_btn.setEnabled(False)

    # Convenience passthroughs used by the controller
    def append(self, text: str) -> None:
        self.view.append(text)
        if not self.export_btn.isEnabled() and self.view.has_entries():
            self.export_btn.setEnabled(True)

    def clear(self) -> None:
        self._on_clear()

    def set_report_available(self, available: bool) -> None:
        self.report_btn.setEnabled(available)
