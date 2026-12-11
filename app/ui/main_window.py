"""Main window: composes the top bar, device workspace, console and status bar.

The window owns no business logic. It exposes a small API (`set_devices`,
`set_device_status`, `selected_ports`, ...) and signals (`flash_requested`,
`stop_requested`, `rescan_requested`, `theme_toggle_requested`, export requests)
that the controller wires up. The firmware panel and the workshop banner expose
their own signals (`win.firmware_panel`, `win.workshop_banner`).
"""

from typing import Callable

from PySide6.QtCore import Qt, QTimer, Signal
from PySide6.QtWidgets import QApplication, QSplitter, QVBoxLayout, QWidget

from app.ui import theme
from app.ui.components import ToastHost
from app.ui.console import ConsolePanel
from app.ui.device_list import DeviceList
from app.ui.firmware_panel import FirmwarePanel
from app.ui.status_bar import StatusBar
from app.ui.theme import Spacing
from app.ui.toolbar import DeviceToolbar
from app.ui.top_bar import TopBar
from app.ui.workshop_banner import WorkshopBanner

MIN_WIDTH = 760
COMPACT_MARGIN = 24         # the firmware panel collapses when the window is this close to the height it needs


class MainWindow(QWidget):
    flash_requested = Signal()
    stop_requested = Signal()
    rescan_requested = Signal()
    theme_toggle_requested = Signal()
    export_report_requested = Signal()
    export_log_requested = Signal()

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setWindowTitle("FlashNode")
        # Width is fixed; the minimum height comes from the layout (about 520 px with the
        # firmware panel collapsed) and grows when the panel or the banner needs more room.
        self.setMinimumSize(MIN_WIDTH, 0)
        self.resize(1040, 720)

        root = QVBoxLayout(self)
        root.setContentsMargins(0, 0, 0, 0)
        root.setSpacing(0)

        self.top_bar = TopBar()
        self.firmware_panel = FirmwarePanel()
        self.workshop_banner = WorkshopBanner()
        self.toolbar = DeviceToolbar()
        self.device_list = DeviceList()
        self.console = ConsolePanel()
        self.status_bar = StatusBar()

        # Workspace: toolbar above a vertical splitter (devices / console)
        workspace = QWidget()
        workspace_layout = QVBoxLayout(workspace)
        workspace_layout.setContentsMargins(Spacing.XXL, Spacing.LG, Spacing.XXL, Spacing.MD)
        workspace_layout.setSpacing(Spacing.MD)

        self.splitter = QSplitter(Qt.Orientation.Vertical)
        self.splitter.setChildrenCollapsible(False)
        self.splitter.setHandleWidth(Spacing.SM)
        self.splitter.addWidget(self.device_list)
        self.splitter.addWidget(self.console)
        self.splitter.setStretchFactor(0, 3)
        self.splitter.setStretchFactor(1, 2)
        self.device_list.setMinimumHeight(120)
        self.console.setMinimumHeight(96)

        workspace_layout.addWidget(self.firmware_panel)
        workspace_layout.addWidget(self.toolbar)
        workspace_layout.addWidget(self.workshop_banner)
        workspace_layout.addWidget(self.splitter, 1)

        root.addWidget(self.top_bar)
        root.addWidget(workspace, 1)
        root.addWidget(self.status_bar)

        # Wiring between views (no business logic here)
        self.toolbar.flash_requested.connect(self.flash_requested)
        self.toolbar.stop_requested.connect(self.stop_requested)
        self.top_bar.theme_toggle_requested.connect(self.theme_toggle_requested)
        self.console.export_report_requested.connect(self.export_report_requested)
        self.console.export_log_requested.connect(self.export_log_requested)
        self.firmware_panel.collapsed_changed.connect(self._update_tab_order)
        self.toolbar.rescan_requested.connect(self.rescan_requested)
        self.device_list.rescan_requested.connect(self.rescan_requested)
        self.toolbar.select_all_requested.connect(self.device_list.select_all)
        self.toolbar.clear_selection_requested.connect(self.device_list.clear_selection)
        self.device_list.selection_changed.connect(self._sync_toolbar)
        self.device_list.rows_changed.connect(self._update_tab_order)

        # Backwards-compatible aliases used by the controller
        self.log = self.console.view
        self.flash_btn = self.toolbar.flash_btn

        # Keyboard focus starts on the workspace, not on the first button
        self.device_list.setFocusPolicy(Qt.FocusPolicy.StrongFocus)
        self.toasts = ToastHost(self)
        self._close_handler: Callable[[], bool] | None = None
        self._positioned = False
        self._update_tab_order()

    def _update_tab_order(self) -> None:
        """Tab: theme → firmware panel → toolbar actions → device rows (in order) → console."""
        chain = [self.top_bar.theme_btn, *self.firmware_panel.focus_chain(),
                 self.toolbar.select_all, self.toolbar.clear_selection,
                 self.toolbar.rescan_btn, self.toolbar.flash_btn, self.workshop_banner.off_btn,
                 self.device_list]
        chain += [row.checkbox for row in self.device_list.ordered_rows()]
        chain += [self.console.report_btn, self.console.export_btn, self.console.clear_btn, self.console.view]
        for first, second in zip(chain, chain[1:]):
            QWidget.setTabOrder(first, second)

    def showEvent(self, event):
        super().showEvent(event)
        if not self._positioned:
            self._positioned = True
            self._center_on_screen()
        self._update_panel_compact()
        QTimer.singleShot(0, self.device_list.setFocus)

    def resizeEvent(self, event):
        super().resizeEvent(event)
        self._update_panel_compact()

    def _update_panel_compact(self) -> None:
        """Collapse the firmware panel (unless the user chose otherwise) when the window is too short for it."""
        panel = self.firmware_panel
        needed = self.layout().minimumSize().height()
        if panel.collapsed:
            needed += panel.expanded_extra_height()
        panel.set_auto_compact(self.height() < needed + COMPACT_MARGIN)

    def _center_on_screen(self) -> None:
        """First show: fit inside the available screen area and center (the OS default
        cascade position can leave part of a 1040px window off-screen)."""
        screen = self.screen() or QApplication.primaryScreen()
        if screen is None:
            return
        area = screen.availableGeometry()
        width = min(self.width(), area.width())
        height = min(self.height(), area.height())
        self.resize(width, height)
        self.move(area.x() + (area.width() - width) // 2, area.y() + (area.height() - height) // 2)

    # -- closing ----------------------------------------------------------

    def set_close_handler(self, handler: Callable[[], bool]) -> None:
        """`handler()` runs on close and returns False to keep the window open."""
        self._close_handler = handler

    def closeEvent(self, event):
        if self._close_handler is not None and not self._close_handler():
            event.ignore()
            return
        super().closeEvent(event)

    # -- devices ----------------------------------------------------------

    def set_devices(self, ports: list[dict], chips: dict[str, str], infos: dict | None = None) -> None:
        self.device_list.set_devices(ports, chips, infos)
        self.top_bar.set_connected_count(len(ports))
        self.toolbar.set_device_count(len(ports))
        self._sync_toolbar()
        self._sync_board()

    def set_device_chip(self, port: str, chip: str) -> None:
        self.device_list.set_chip(port, chip)
        self._sync_board()

    def set_device_info(self, port: str, result) -> None:
        """Board details (MAC, flash size...) from a DetectionResult."""
        self.device_list.set_board_info(port, result)

    def set_device_compat(self, port: str, reason: str | None) -> None:
        self.device_list.set_compat(port, reason)

    def set_firmware_mode(self, custom: bool) -> None:
        self.device_list.set_firmware_mode(custom)

    def set_job_options(self, ports: list[str], backup: bool, erase: bool) -> None:
        self.device_list.set_job_options(ports, backup, erase)

    def set_device_chip_error(self, port: str, label: str, detail: str = "") -> None:
        self.device_list.set_chip_error(port, label, detail)

    def set_device_status(self, port: str, text: str) -> None:
        self.device_list.set_status(port, text)
        self._sync_board()

    def set_device_progress(self, port: str, value: int) -> None:
        self.device_list.set_progress(port, value)

    def selected_ports(self) -> list[str]:
        return self.device_list.selected_ports()

    def reset_job_states(self) -> None:
        self.device_list.reset_job_states()
        self._sync_board()

    # -- global state -----------------------------------------------------

    def set_flashing(self, active: bool) -> None:
        self.toolbar.set_flashing(active)
        self.device_list.set_selection_enabled(not active)
        if not active:
            self._sync_toolbar()

    def set_stopping(self) -> None:
        self.toolbar.set_stopping()

    def set_flash_blocker(self, reason: str) -> None:
        self.toolbar.set_blocker(reason)

    def set_workshop_banner(self, visible: bool) -> None:
        self.workshop_banner.setVisible(visible)

    def set_report_available(self, available: bool) -> None:
        self.console.set_report_available(available)

    def show_toast(self, text: str, tone: str = "info", title: str = ""):
        """Non-modal notification in the bottom-right corner (auto-dismisses)."""
        return self.toasts.show_toast(text, tone, title)

    # -- theme --------------------------------------------------------------

    def apply_theme_mode(self, mode: str) -> str:
        """Switch the application to `mode` and redraw everything that caches colors."""
        mode = theme.apply_theme(QApplication.instance(), mode)
        for widget in [self, *self.findChildren(QWidget)]:
            refresh = getattr(widget, "refresh_theme", None)
            if callable(refresh):
                refresh()
        self.top_bar.set_theme_mode(mode)
        return mode

    def set_overall_progress(self, value: int | None) -> None:
        self.status_bar.set_progress(value)

    def set_activity(self, text: str, tone: str = "neutral") -> None:
        self.status_bar.set_activity(text, tone)

    def _sync_board(self) -> None:
        """Drive the isometric board in the top bar: the detected chip and what the app is doing."""
        rows = self.device_list.ordered_rows()
        chip = next((row.chip for row in rows if row.chip), None)
        states = {row.property("state") for row in rows}
        if not rows:
            state = "offline"
        elif states & {"busy", "flashing", "queued"}:
            state = "flashing"
        elif "error" in states:
            state = "error"
        elif "done" in states:
            state = "done"
        else:
            state = "idle"
        self.top_bar.set_board(chip, state)

    def _sync_toolbar(self) -> None:
        self.toolbar.set_selectable_count(self.device_list.selectable_count())
        self.toolbar.set_selected_count(len(self.device_list.selected_ports()))
