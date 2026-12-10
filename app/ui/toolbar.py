"""Device toolbar: section title, selection helpers and the main actions."""

from PySide6.QtCore import Signal
from PySide6.QtWidgets import QHBoxLayout, QLabel, QWidget

from app.ui.components import Badge, Button, LinkButton
from app.ui.theme import Spacing


class DeviceToolbar(QWidget):
    flash_requested = Signal()
    stop_requested = Signal()
    rescan_requested = Signal()
    select_all_requested = Signal()
    clear_selection_requested = Signal()

    def __init__(self, parent=None):
        super().__init__(parent)
        layout = QHBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(Spacing.SM)

        self.title = QLabel("Devices")
        self.title.setObjectName("pageTitle")
        self.count = Badge("0", "neutral")

        self.select_all = LinkButton("Select all")
        self.clear_selection = LinkButton("Clear")
        self.select_all.clicked.connect(self.select_all_requested)
        self.clear_selection.clicked.connect(self.clear_selection_requested)

        self.hint = QLabel("")
        self.hint.setObjectName("muted")

        self.rescan_btn = Button("Rescan", icon="refresh", variant="secondary", size="lg")
        self.rescan_btn.setToolTip("Re-detect connected devices")
        self.rescan_btn.clicked.connect(self.rescan_requested)

        # One button, two roles: "Flash selected" while idle, "Stop" while a job runs.
        self.flash_btn = Button("Flash selected", icon="bolt", variant="primary", size="lg")
        self.flash_btn.setToolTip("Write the chosen firmware to every selected device")
        self.flash_btn.clicked.connect(self._on_primary_clicked)
        self.flash_btn.setEnabled(False)

        layout.addWidget(self.title)
        layout.addWidget(self.count)
        layout.addSpacing(Spacing.SM)
        layout.addWidget(self.select_all)
        layout.addWidget(self.clear_selection)
        layout.addStretch()
        layout.addWidget(self.hint)
        layout.addSpacing(Spacing.XS)
        layout.addWidget(self.rescan_btn)
        layout.addWidget(self.flash_btn)

        self._device_count = 0
        self._selectable: int | None = None      # rows that can be selected (None = all of them)
        self._selected = 0
        self._flashing = False
        self._stopping = False
        self._blocker = ""
        self._refresh()

    def _on_primary_clicked(self) -> None:
        if self._flashing:
            self.stop_requested.emit()
        else:
            self.flash_requested.emit()

    # -- state ------------------------------------------------------------

    def set_device_count(self, count: int) -> None:
        self._device_count = count
        self._refresh()

    def set_selectable_count(self, count: int | None) -> None:
        """Rows that may be selected (incompatible ones cannot); None means every device."""
        self._selectable = count
        self._refresh()

    def set_selected_count(self, count: int) -> None:
        self._selected = count
        self._refresh()

    def set_flashing(self, active: bool) -> None:
        self._flashing = active
        if not active:
            self._stopping = False
        self._refresh()

    def set_stopping(self) -> None:
        """A stop was requested: the button waits for the job to wind down."""
        self._stopping = True
        self._refresh()

    def set_blocker(self, reason: str) -> None:
        """Explain why flashing is not possible right now (e.g. no custom firmware chosen); "" clears it."""
        self._blocker = reason
        self._refresh()

    def _refresh(self) -> None:
        self.count.setText(str(self._device_count))
        self.count.set_tone("primary" if self._device_count else "neutral")

        has_devices = self._device_count > 0
        self.select_all.setVisible(has_devices)
        self.clear_selection.setVisible(has_devices)
        selectable = self._device_count if self._selectable is None else self._selectable
        self.select_all.setEnabled(not self._flashing and self._selected < selectable)
        self.clear_selection.setEnabled(not self._flashing and self._selected > 0)
        self.rescan_btn.setEnabled(not self._flashing)

        self.flash_btn.set_variant("danger" if self._flashing else "primary")
        self.flash_btn.set_icon_name("stop" if self._flashing else "bolt")
        if self._flashing:
            self.flash_btn.setText("Stopping…" if self._stopping else "Stop")
            self.flash_btn.setEnabled(not self._stopping)
            self.flash_btn.setToolTip("Cancel the job: running helpers are stopped and unfinished boards "
                                      "are marked Cancelled (they may need to be flashed again)")
            self.hint.setText("")
        elif self._selected > 0:
            noun = "device" if self._selected == 1 else "devices"
            self.flash_btn.setText(f"Flash {self._selected} {noun}")
            self.flash_btn.setEnabled(not self._blocker)
            self.flash_btn.setToolTip(self._blocker or "Write the chosen firmware to every selected device")
            self.hint.setText(self._blocker)
        else:
            self.flash_btn.setText("Flash selected")
            self.flash_btn.setEnabled(False)
            self.flash_btn.setToolTip("Write the chosen firmware to every selected device")
            self.hint.setText(self._blocker or ("Select devices to flash" if has_devices else ""))
