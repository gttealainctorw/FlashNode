"""Device list: one selectable row per serial port with chip, board details, stage and progress.

Row state machine (``state`` property, styled in theme.py)::

    idle       discovered; status tells whether it can be flashed
               ("Identifying…", "Ready", "Unsupported", "Unavailable", "Incompatible firmware")
    queued     part of a job, waiting for a flash slot
    busy       connecting / downloading firmware / backing up / erasing (indeterminate bar)
    flashing   writing, with a percentage
    done       job finished successfully
    error      job failed (row keeps the last progress)
    cancelled  job stopped by the user before this board finished

Selection is allowed in idle/done/error/cancelled and disabled for every row
while a job runs, because the job is global. A row whose chip cannot take the
selected custom firmware is flagged ``compat="false"`` and cannot be selected.
"""

from PySide6.QtCore import QRectF, Qt, Signal
from PySide6.QtGui import QColor, QPainter
from PySide6.QtWidgets import (
    QFrame, QHBoxLayout, QLabel, QScrollArea, QVBoxLayout, QWidget,
)

from app import chips
from app.ui.boardinfo import board_line, board_tooltip, usb_bridge_name
from app.ui.components import (
    Badge, Button, Checkbox, ElidedLabel, EmptyState, ProgressBar, StatusDot,
    TechLabel, set_style_property,
)
from app.ui.components.stage_indicator import StageIndicator
from app.ui import theme
from app.ui.theme import Colors, Sizes, Spacing

DETECTING = "detecting..."   # sentinel used by the controller before the chip is known
INCOMPATIBLE = "Incompatible firmware"

# Status text -> (tone, state)
_FIXED_STATUS = {
    "queued": ("warning", "queued"),
    "connecting": ("primary", "busy"),
    "backing up": ("primary", "busy"),
    "erasing": ("primary", "busy"),
    "writing": ("primary", "busy"),
    "done": ("success", "done"),
    "error": ("error", "error"),
    "cancelled": ("warning", "cancelled"),
}


def status_style(text: str) -> tuple[str, str]:
    """Map a controller status string to (tone, row state)."""
    t = text.strip().lower()
    if t in _FIXED_STATUS:
        return _FIXED_STATUS[t]
    if t.startswith("downloading"):
        return "primary", "busy"
    if t.startswith("flashing"):
        return "primary", "flashing"
    return "neutral", "idle"


# Row state -> color token of the LED rail on the left edge of a row
_RAIL = {"busy": "ACCENT", "flashing": "ACCENT", "done": "SUCCESS", "error": "ERROR",
         "queued": "BORDER_STRONG", "cancelled": "WARNING"}
TRACK_WIDTH = 164
STATUS_TEXT_WIDTH = 136


def _percent(text: str) -> int | None:
    """``"Flashing 73%"`` -> 73."""
    digits = "".join(ch for ch in text if ch.isdigit())
    return int(digits) if digits else None


class DeviceRow(QFrame):
    """A single device. Click anywhere on the row to toggle selection."""

    toggled = Signal(str, bool)   # port, selected

    def __init__(self, port: str, description: str, chip: str | None, usb: str = "", parent=None):
        super().__init__(parent)
        self.port = port
        self.chip: str | None = None
        self.description = description or ""
        self.usb = usb
        self.details: dict = {}
        self._idle_status: tuple[str, str] = ("Identifying…", "neutral")
        self._unavailable: tuple[str, str] | None = None     # chip_error label/detail
        self._custom_mode = False
        self._incompat_reason: str | None = None
        self._selection_allowed = True
        self.setFixedHeight(Sizes.ROW)
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        self.setProperty("selected", False)
        self.setProperty("state", "idle")
        self.setProperty("compat", "true")

        layout = QHBoxLayout(self)
        layout.setContentsMargins(Spacing.LG, 0, Spacing.LG, 0)
        layout.setSpacing(Spacing.LG)

        self.checkbox = Checkbox()
        self.checkbox.setToolTip("Include this device in the next flash job")
        self.checkbox.setAccessibleName(f"Select {port}")
        self.checkbox.toggled.connect(self._on_checkbox_toggled)

        identity = QVBoxLayout()
        identity.setContentsMargins(0, 0, 0, 0)
        identity.setSpacing(3)
        first = QHBoxLayout()
        first.setContentsMargins(0, 0, 0, 0)
        first.setSpacing(Spacing.SM)
        self.port_label = QLabel(port)
        self.port_label.setObjectName("port")
        self.port_label.setMinimumWidth(52)
        self.chip_badge = Badge("", "neutral")
        first.addWidget(self.port_label)
        first.addWidget(self.chip_badge)
        first.addStretch(1)
        self.description_label = ElidedLabel("")
        self.description_label.setObjectName("description")
        identity.addStretch(1)
        identity.addLayout(first)
        identity.addWidget(self.description_label)
        identity.addStretch(1)

        # Stage markers above the progress bar; both keep their space while hidden
        # so idle and active rows line up.
        self.stages = StageIndicator()
        self.progress = ProgressBar("primary")
        for widget in (self.stages, self.progress):
            widget.setVisible(False)
            policy = widget.sizePolicy()
            policy.setRetainSizeWhenHidden(True)
            widget.setSizePolicy(policy)
        track = QVBoxLayout()
        track.setContentsMargins(0, 0, 0, 0)
        track.setSpacing(Spacing.SM)
        track.addStretch(1)
        track.addWidget(self.stages)
        track.addWidget(self.progress)
        track.addStretch(1)
        track_host = QWidget()
        track_host.setLayout(track)
        track_host.setFixedWidth(TRACK_WIDTH)
        self._track_host = track_host

        status = QHBoxLayout()
        status.setContentsMargins(0, 0, 0, 0)
        status.setSpacing(Spacing.SM)
        self.status_dot = StatusDot("neutral")
        self.status_text = QLabel("")
        self.status_text.setObjectName("statusText")
        self.status_text.setProperty("tone", "neutral")
        self.status_text.setFixedWidth(STATUS_TEXT_WIDTH)
        status.addWidget(self.status_dot)
        status.addWidget(self.status_text)

        layout.addWidget(self.checkbox)
        layout.addLayout(identity, 1)
        layout.addWidget(track_host)
        layout.addLayout(status)

        self.set_chip(chip)
        self._render_details()

    # -- painting ---------------------------------------------------------

    def paintEvent(self, event):
        super().paintEvent(event)               # QSS: background, hairline border, radius
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)
        # light from above: a faint 1 px highlight just inside the top edge
        light = QColor(255, 255, 255, 14 if theme.current_mode() == "dark" else 150)
        painter.setPen(light)
        painter.drawLine(8, 1, self.width() - 9, 1)
        # LED rail: shows the job state (or the selection) without reading any text
        state = self.property("state")
        token = _RAIL.get(state)
        if token is None and self.property("selected"):
            token = "ACCENT"
        if self.property("compat") == "false":
            token = "WARNING"
        if token is not None:
            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(QColor(getattr(Colors, token)))
            painter.drawRoundedRect(QRectF(0.5, 12, 3, self.height() - 24), 1.5, 1.5)

    # -- selection --------------------------------------------------------

    def is_selected(self) -> bool:
        return self.checkbox.isChecked()

    def set_selected(self, selected: bool) -> None:
        self.checkbox.setChecked(selected)

    def set_selection_enabled(self, enabled: bool) -> None:
        """Job lock: False while a job runs. Incompatible rows stay disabled either way."""
        self._selection_allowed = enabled
        self._sync_selection_state()

    def _sync_selection_state(self) -> None:
        usable = self._selection_allowed and self._incompat_reason is None
        self.checkbox.setEnabled(usable)
        self.setCursor(Qt.CursorShape.PointingHandCursor if usable else Qt.CursorShape.ArrowCursor)

    def mousePressEvent(self, event):
        if event.button() == Qt.MouseButton.LeftButton and self.checkbox.isEnabled():
            self.checkbox.toggle()
            event.accept()
            return
        super().mousePressEvent(event)

    def _on_checkbox_toggled(self, checked: bool) -> None:
        set_style_property(self, "selected", checked)
        self.toggled.emit(self.port, checked)

    # -- device identity --------------------------------------------------

    def set_description(self, description: str) -> None:
        self.description = description or ""
        self._render_details()

    def set_usb(self, usb: str) -> None:
        if usb != self.usb:
            self.usb = usb
            self._render_details()

    def set_details(self, *, mac: str = "", flash_size: int | None = None, revision: str = "",
                    features: tuple[str, ...] = (), crystal: str = "", chip_description: str = "") -> None:
        """Board information reported by chip identification (all optional)."""
        self.details = {"mac": mac, "flash_size": flash_size, "revision": revision,
                        "features": tuple(features), "crystal": crystal,
                        "chip_description": chip_description}
        self._render_details()
        self._refresh_identity()

    def _render_details(self) -> None:
        d = self.details
        self.description_label.setText(
            board_line(self.usb, d.get("flash_size"), d.get("mac", ""), self.description or "Serial device"))
        tip = board_tooltip(self.port, self.description, d.get("mac", ""), d.get("flash_size"),
                            d.get("revision", ""), d.get("features", ()), d.get("crystal", ""), self.usb)
        self.port_label.setToolTip(tip)
        self.description_label.setToolTip(tip)

    def set_chip(self, chip: str | None) -> None:
        """Chip identified (or DETECTING/None while unknown)."""
        self.chip = chip if chip and chip != DETECTING else None
        self._unavailable = None
        self._refresh_identity()

    def set_chip_error(self, label: str, detail: str = "") -> None:
        """Identification failed (port busy, no response, unknown chip…)."""
        self.chip = None
        self._unavailable = (label, detail)
        self._refresh_identity()

    def set_firmware_mode(self, custom: bool) -> None:
        """Custom firmware changes what "ready" means: any identified chip can be a target."""
        if custom != self._custom_mode:
            self._custom_mode = custom
            self._refresh_identity()

    def set_compat(self, reason: str | None) -> None:
        """Mark the row as unable to take the selected firmware (`reason` explains why) or clear it."""
        if reason == self._incompat_reason:
            return
        self._incompat_reason = reason
        set_style_property(self, "compat", "true" if reason is None else "false")
        tip = ("" if reason is None else f"{INCOMPATIBLE}: {reason}")
        self.setToolTip(tip)
        self.checkbox.setToolTip(tip or "Include this device in the next flash job")
        if reason is not None and self.checkbox.isChecked():
            self.checkbox.setChecked(False)
        self._sync_selection_state()
        self._refresh_identity()

    @property
    def incompatible(self) -> bool:
        return self._incompat_reason is not None

    @property
    def incompat_reason(self) -> str | None:
        return self._incompat_reason

    def _refresh_identity(self) -> None:
        """Badge and idle status derived from chip / error / firmware compatibility."""
        if self._unavailable is not None:
            label, detail = self._unavailable
            self.chip_badge.set_content(label, "warning")
            self.chip_badge.setToolTip(detail or label)
            self._set_idle_status("Unavailable", "warning")
            return
        if self.chip is None:
            self.chip_badge.set_content("Detecting…", "neutral")
            self.chip_badge.setToolTip("Identifying the chip with esptool")
            self._set_idle_status("Identifying…", "neutral")
            return

        info = chips.CHIPS.get(self.chip)
        label = chips.chip_label(self.chip)
        chip_tip = self.details.get("chip_description", "")
        catalog_ok = info is not None and info.flashable
        if self._incompat_reason is not None:
            self.chip_badge.set_content(label, "info")
            self.chip_badge.setToolTip(chip_tip)
            self._set_idle_status(INCOMPATIBLE, "warning")
        elif catalog_ok or self._custom_mode:
            self.chip_badge.set_content(label, "info")
            self.chip_badge.setToolTip(chip_tip)
            self._set_idle_status("Ready", "neutral")
        else:
            self.chip_badge.set_content(label, "warning")
            self.chip_badge.setToolTip("No MicroPython image is configured for this chip")
            self._set_idle_status("Unsupported", "warning")

    def _set_idle_status(self, text: str, tone: str) -> None:
        """Remember the idle status; show it now unless a job state is active."""
        self._idle_status = (text, tone)
        if self.property("state") == "idle":
            self._apply_status(text, tone, "idle")

    # -- job state --------------------------------------------------------

    def set_job_options(self, backup: bool, erase: bool) -> None:
        """Which optional stages the upcoming job runs (shown by the stage markers)."""
        self.stages.set_options(backup, erase)

    def set_status(self, text: str) -> None:
        tone, state = status_style(text)
        if state == "idle":
            text, tone = self._idle_status
        self._apply_status(text, tone, state)

    def _apply_status(self, text: str, tone: str, state: str) -> None:
        self.status_text.setText(text)
        set_style_property(self.status_text, "tone", tone)
        self.status_dot.set_tone(tone)
        set_style_property(self, "state", state)
        self._update_stages(text, state)

        bar = self.progress
        bar.setVisible(state != "idle")
        self.stages.setVisible(state != "idle")
        if state == "idle":
            bar.set_determinate()
            bar.reset_value()
        elif state == "queued":
            bar.set_tone("neutral")
            bar.set_determinate()
            bar.reset_value()
        elif state == "busy":
            bar.set_tone("primary")
            bar.set_indeterminate()
        elif state == "flashing":
            bar.set_tone("primary")
            bar.set_determinate()
        elif state == "done":
            bar.set_tone("success")
            bar.set_determinate()
            bar.animate_to(100)
        elif state == "error":
            bar.set_tone("error")
            bar.set_determinate()
        elif state == "cancelled":
            bar.set_tone("warning")
            bar.set_determinate()

    def _update_stages(self, text: str, state: str) -> None:
        """Drive the stage markers from the status strings."""
        t = text.strip().lower()
        if state in ("idle", "queued"):
            self.stages.reset()
        elif state == "busy":
            if t == "backing up":
                self.stages.advance("backup")
            elif t == "erasing":
                self.stages.advance("erase")
            elif t == "writing":
                self.stages.advance("write")
        elif state == "flashing":
            pct = _percent(t)
            self.stages.advance("verify" if pct is not None and pct >= 100 else "write")
        elif state == "done":
            self.stages.finish()
        elif state == "error":
            self.stages.fail()
        elif state == "cancelled":
            self.stages.cancel()

    def set_progress(self, value: int) -> None:
        self.progress.set_determinate()
        self.progress.animate_to(value)


class DeviceHeader(QWidget):
    """Column captions above the rows (PORT / STAGE / STATUS), aligned with the row layout."""

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setFixedHeight(20)
        self._layout = QHBoxLayout(self)
        self._base_right = Spacing.LG + 1 + Spacing.XS      # row padding + border + list margin
        self._layout.setContentsMargins(Spacing.LG + 1, 0, self._base_right, 0)
        self._layout.setSpacing(Spacing.LG)
        gap = QWidget()
        gap.setFixedWidth(Checkbox.SIZE)
        self.port = TechLabel("Port · Chip")
        self.stage = TechLabel("Stage")
        self.stage.setFixedWidth(TRACK_WIDTH)
        self.status = TechLabel("Status")
        self.status.setFixedWidth(StatusDot.SIZE + Spacing.SM + STATUS_TEXT_WIDTH)
        self._layout.addWidget(gap)
        self._layout.addWidget(self.port, 1)
        self._layout.addWidget(self.stage)
        self._layout.addWidget(self.status)

    def set_scrollbar_width(self, width: int) -> None:
        """Keep the columns aligned with the rows when the list shows a vertical scrollbar."""
        self._layout.setContentsMargins(Spacing.LG + 1, 0, self._base_right + width, 0)


class DeviceList(QWidget):
    """Scrollable list of DeviceRow widgets with an empty state."""

    selection_changed = Signal()
    rescan_requested = Signal()
    rows_changed = Signal()        # rows added/removed/reordered (tab order must be rebuilt)

    def __init__(self, parent=None):
        super().__init__(parent)
        self.rows: dict[str, DeviceRow] = {}
        self._selection_enabled = True
        self._custom_mode = False

        outer = QVBoxLayout(self)
        outer.setContentsMargins(0, 0, 0, 0)
        outer.setSpacing(0)

        self.header = DeviceHeader()
        self.header.setVisible(False)

        self.scroll = QScrollArea()
        self.scroll.setWidgetResizable(True)
        self.scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.scroll.setFrameShape(QFrame.Shape.NoFrame)
        self.scroll.setFocusPolicy(Qt.FocusPolicy.NoFocus)   # only the checkboxes take keyboard focus

        self.container = QWidget()
        self.container_layout = QVBoxLayout(self.container)
        self.container_layout.setContentsMargins(0, 0, Spacing.XS, 0)
        self.container_layout.setSpacing(Spacing.SM)
        self.container_layout.addStretch()
        self.scroll.setWidget(self.container)

        rescan = Button("Rescan now", icon="refresh", variant="secondary")
        rescan.clicked.connect(self.rescan_requested)
        self.empty = EmptyState(
            "cpu",
            "No devices detected",
            "Connect an ESP32 board over USB. FlashNode scans for new serial ports "
            "every two seconds. If a board is plugged in but missing, check the "
            "cable, install its USB driver, or close other programs using the port.",
            action=rescan,
            hero=True,
            kicker="Waiting for USB",
        )

        outer.addWidget(self.header)
        outer.addWidget(self.scroll)
        outer.addWidget(self.empty)
        self.scroll.verticalScrollBar().rangeChanged.connect(lambda *_: self._sync_header())
        self._update_empty_state()

    def resizeEvent(self, event):
        super().resizeEvent(event)
        self._sync_header()

    def _sync_header(self) -> None:
        bar = self.scroll.verticalScrollBar()
        self.header.set_scrollbar_width(max(0, self.scroll.width() - self.scroll.viewport().width()) if bar.maximum() > 0 else 0)

    # -- population -------------------------------------------------------

    def set_devices(self, ports: list[dict], chips_known: dict[str, str], infos: dict | None = None) -> None:
        """Sync rows with `ports` (list of {device, description, hwid, vid, ...}).

        Existing rows are kept (with their selection and job state); new ports
        get new rows; vanished ports are removed. `infos` maps port -> board
        details (a DetectionResult) for the secondary line.
        """
        infos = infos or {}
        wanted = [info["device"] for info in ports]
        for port in list(self.rows):
            if port not in wanted:
                row = self.rows.pop(port)
                self.container_layout.removeWidget(row)
                row.deleteLater()

        for index, info in enumerate(ports):
            port = info["device"]
            usb = usb_bridge_name(info.get("vid"))
            row = self.rows.get(port)
            if row is None:
                row = DeviceRow(port, info.get("description", ""), chips_known.get(port, DETECTING), usb)
                row.set_firmware_mode(self._custom_mode)
                row.set_selection_enabled(self._selection_enabled)
                row.toggled.connect(self._on_row_toggled)
                self.rows[port] = row
            else:
                row.set_usb(usb)
                row.set_description(info.get("description", ""))
                known = chips_known.get(port)
                if known != row.chip:
                    row.set_chip(known or DETECTING)
            if port in infos:
                self.set_board_info(port, infos[port])
            # (Re)insert in port order; cheap, keeps widgets alive
            self.container_layout.removeWidget(row)
            self.container_layout.insertWidget(index, row)

        self._update_empty_state()
        self.rows_changed.emit()
        self.selection_changed.emit()

    def ordered_rows(self) -> list[DeviceRow]:
        """Rows in display order."""
        rows = []
        for i in range(self.container_layout.count()):
            widget = self.container_layout.itemAt(i).widget()
            if isinstance(widget, DeviceRow):
                rows.append(widget)
        return rows

    def _update_empty_state(self) -> None:
        has_rows = bool(self.rows)
        self.scroll.setVisible(has_rows)
        self.header.setVisible(has_rows)
        self.empty.setVisible(not has_rows)

    # -- per-device updates ----------------------------------------------

    def set_chip(self, port: str, chip: str) -> None:
        if port in self.rows:
            self.rows[port].set_chip(chip)

    def set_chip_error(self, port: str, label: str, detail: str = "") -> None:
        if port in self.rows:
            self.rows[port].set_chip_error(label, detail)

    def set_board_info(self, port: str, result) -> None:
        """Show MAC / flash size / revision from a DetectionResult."""
        row = self.rows.get(port)
        if row is not None and result is not None:
            row.set_details(mac=result.mac, flash_size=result.flash_size, revision=result.revision,
                            features=result.features, crystal=result.crystal,
                            chip_description=result.description)

    def set_compat(self, port: str, reason: str | None) -> None:
        if port in self.rows:
            self.rows[port].set_compat(reason)
            self.selection_changed.emit()          # the selectable count / selection may have changed

    def selectable_count(self) -> int:
        return sum(1 for row in self.rows.values() if not row.incompatible)

    def set_firmware_mode(self, custom: bool) -> None:
        self._custom_mode = custom
        for row in self.rows.values():
            row.set_firmware_mode(custom)

    def set_job_options(self, ports: list[str], backup: bool, erase: bool) -> None:
        for port in ports:
            if port in self.rows:
                self.rows[port].set_job_options(backup, erase)

    def set_status(self, port: str, text: str) -> None:
        if port in self.rows:
            self.rows[port].set_status(text)

    def set_progress(self, port: str, value: int) -> None:
        if port in self.rows:
            self.rows[port].set_progress(value)

    def reset_job_states(self) -> None:
        """Return every row to its idle status (used by a manual rescan)."""
        for row in self.rows.values():
            row.set_status("Idle")

    # -- selection --------------------------------------------------------

    def selected_ports(self) -> list[str]:
        return [port for port, row in self.rows.items() if row.is_selected()]

    def select_all(self) -> None:
        """Select every row that can take part in a job (incompatible rows stay unchecked)."""
        for row in self.rows.values():
            if not row.incompatible:
                row.set_selected(True)

    def clear_selection(self) -> None:
        for row in self.rows.values():
            row.set_selected(False)

    def set_selection_enabled(self, enabled: bool) -> None:
        self._selection_enabled = enabled
        for row in self.rows.values():
            row.set_selection_enabled(enabled)

    def _on_row_toggled(self, _port: str, _selected: bool) -> None:
        self.selection_changed.emit()
