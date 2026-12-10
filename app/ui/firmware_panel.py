"""Firmware panel: choose what gets written (official MicroPython or your own image) and how.

The panel is a card above the device list. It owns no business logic: it shows
what the controller gives it (`set_catalog`, `set_custom_plan`, ...) and emits
signals for every user decision. Dialogs for picking files are opened here, the
chosen path goes to the controller, which loads and validates the image.

Layout (collapsible so the device list keeps its room in small windows)::

    Firmware  [MicroPython (official) | Custom firmware]  <summary when collapsed>   [v]
    ---- catalog page ----------------------------------------------------------------
    MicroPython v1.24.0 · official generic build for the detected chip
    [SHA-256 pinned] [ESP32] [ESP32-C3]    [SHA-256 trust-on-first-use] [ESP32-S2] ...
    ---- custom page -----------------------------------------------------------------
    [Choose .bin…] [Choose build folder…]                                Offset [0x10000]
    name · size · target chip · Header checked                           [Copy SHA-256]
    offset | part | size | SHA-256 table, then warnings (amber) and errors (red)
    ----------------------------------------------------------------------------------
    Write speed [460800 v]  [x] Erase flash first  [ ] Back up current flash first  [ ] Workshop mode
"""

from PySide6.QtCore import QRegularExpression, Qt, Signal
from PySide6.QtGui import QRegularExpressionValidator
from PySide6.QtWidgets import (
    QApplication, QFileDialog, QFrame, QGridLayout, QHBoxLayout, QLabel, QLineEdit,
    QScrollArea, QVBoxLayout, QWidget,
)

from app import chips
from app.ui.boardinfo import format_bytes, format_flash_size
from app.ui.components import (
    Badge, Button, ElidedLabel, FlowLayout, OptionCheck, Segmented, Select, set_style_property,
)
from app.ui import icons
from app.ui.theme import Colors, Spacing, mono_font

SOURCE_CATALOG = "catalog"
SOURCE_CUSTOM = "custom"
BAUD_CHOICES = (115200, 460800, 921600)
SHORT_HASH_CHARS = 12
MAX_TABLE_HEIGHT = 92

_OFFSET_RE = QRegularExpression(r"^0[xX][0-9a-fA-F]{0,8}$")

_VERIFICATION_TEXT = {
    "pinned-sha256": ("SHA-256 pinned", "success",
                      "The image must match a SHA-256 published in this release; anything else is rejected."),
    "tofu-sha256": ("SHA-256 trust-on-first-use", "warning",
                    "No hash is pinned for these chips yet: the first download is trusted and its "
                    "SHA-256 is enforced from then on."),
}


class FirmwarePanel(QFrame):
    source_changed = Signal(str)        # "catalog" | "custom"
    bin_chosen = Signal(str)            # path of a .bin
    folder_chosen = Signal(str)         # path of a build folder
    offset_edited = Signal(int)         # new offset for the single .bin
    baud_changed = Signal(int)
    erase_toggled = Signal(bool)
    backup_toggled = Signal(bool)
    workshop_toggled = Signal(bool)
    hash_copied = Signal()
    collapsed_changed = Signal(bool)

    def __init__(self, parent=None):
        super().__init__(parent)
        self._catalog_title = "MicroPython"
        self._plan_name = ""
        self._plan_sha = ""
        self._offset_shown = ""
        self._manual_collapsed: bool | None = None
        self._auto_compact = False
        self._last_dir = ""

        root = QVBoxLayout(self)
        root.setContentsMargins(Spacing.LG, Spacing.MD, Spacing.LG, Spacing.MD)
        root.setSpacing(Spacing.MD)

        # -- header -------------------------------------------------------
        header = QHBoxLayout()
        header.setContentsMargins(0, 0, 0, 0)
        header.setSpacing(Spacing.MD)
        self.title = QLabel("Firmware")
        self.title.setObjectName("sectionTitle")
        self.segmented = Segmented([(SOURCE_CATALOG, "MicroPython (official)"),
                                    (SOURCE_CUSTOM, "Custom firmware")])
        self.segmented.setAccessibleName("Firmware source")
        self.segmented.buttons[SOURCE_CATALOG].setToolTip(
            "Write the official MicroPython image for each detected chip")
        self.segmented.buttons[SOURCE_CUSTOM].setToolTip(
            "Write your own .bin image or an ESP-IDF / PlatformIO build folder")
        self.segmented.changed.connect(self._on_source_changed)
        self.summary = ElidedLabel("")
        self.summary.setObjectName("summary")
        self.collapse_btn = Button("", icon="chevron-up", variant="ghost", size="icon")
        self.collapse_btn.clicked.connect(self.toggle_collapsed)
        header.addWidget(self.title)
        header.addWidget(self.segmented)
        header.addWidget(self.summary, 100)      # visible (and elided) only while collapsed
        header.addStretch(1)
        header.addWidget(self.collapse_btn)
        root.addLayout(header)

        # -- body ---------------------------------------------------------
        self.body = QWidget()
        body = QVBoxLayout(self.body)
        body.setContentsMargins(0, 0, 0, 0)
        body.setSpacing(Spacing.SM)

        self.catalog_page = self._build_catalog_page()
        self.custom_page = self._build_custom_page()
        body.addWidget(self.catalog_page)
        body.addWidget(self.custom_page)

        divider = QFrame()
        divider.setObjectName("divider")
        divider.setFrameShape(QFrame.Shape.NoFrame)
        body.addWidget(divider)
        body.addWidget(self._build_options())
        root.addWidget(self.body)

        self._apply_source(SOURCE_CATALOG)
        self.clear_custom()
        self._apply_collapsed()

    # -- construction -----------------------------------------------------

    def _build_catalog_page(self) -> QWidget:
        page = QWidget()
        self._catalog_layout = QVBoxLayout(page)
        self._catalog_layout.setContentsMargins(0, 0, 0, 0)
        self._catalog_layout.setSpacing(Spacing.SM)

        line = QHBoxLayout()
        line.setContentsMargins(0, 0, 0, 0)
        line.setSpacing(Spacing.SM)
        self.catalog_name = QLabel("MicroPython")
        self.catalog_name.setObjectName("fwName")
        self.catalog_text = QLabel("· official generic build for the detected chip")
        self.catalog_text.setObjectName("summary")
        line.addWidget(self.catalog_name)
        line.addWidget(self.catalog_text)
        line.addStretch(1)
        self._catalog_layout.addLayout(line)

        self._catalog_groups = QVBoxLayout()
        self._catalog_groups.setContentsMargins(0, 0, 0, 0)
        self._catalog_groups.setSpacing(Spacing.SM)
        self._catalog_layout.addLayout(self._catalog_groups)
        return page

    def _build_custom_page(self) -> QWidget:
        page = QWidget()
        layout = QVBoxLayout(page)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(Spacing.SM)

        pick = QHBoxLayout()
        pick.setContentsMargins(0, 0, 0, 0)
        pick.setSpacing(Spacing.SM)
        self.choose_bin_btn = Button("Choose .bin…", icon="file", variant="secondary")
        self.choose_bin_btn.setToolTip("Pick a single firmware image (.bin) to write at the offset on the right")
        self.choose_bin_btn.clicked.connect(self._pick_bin)
        self.choose_folder_btn = Button("Choose build folder…", icon="folder", variant="secondary")
        self.choose_folder_btn.setToolTip(
            "Pick an ESP-IDF or PlatformIO build folder; flasher_args.json lists the parts and offsets")
        self.choose_folder_btn.clicked.connect(self._pick_folder)
        self.offset_label = QLabel("Offset")
        self.offset_label.setObjectName("fieldLabel")
        self.offset_edit = QLineEdit()
        self.offset_edit.setFont(mono_font())
        self.offset_edit.setFixedWidth(116)
        self.offset_edit.setPlaceholderText("0x10000")
        self.offset_edit.setValidator(QRegularExpressionValidator(_OFFSET_RE, self.offset_edit))
        self.offset_edit.setToolTip(
            "Flash address where the .bin is written, in hex (for example 0x0 for a merged image, "
            "0x10000 for an application). Suggested from the image header.")
        self.offset_edit.setAccessibleName("Flash offset (hex)")
        self.offset_edit.textChanged.connect(self._on_offset_text_changed)
        self.offset_edit.editingFinished.connect(self._on_offset_finished)
        self.offset_label.setBuddy(self.offset_edit)
        pick.addWidget(self.choose_bin_btn)
        pick.addWidget(self.choose_folder_btn)
        pick.addStretch(1)
        pick.addWidget(self.offset_label)
        pick.addWidget(self.offset_edit)
        layout.addLayout(pick)

        # Summary line
        info = QHBoxLayout()
        info.setContentsMargins(0, 0, 0, 0)
        info.setSpacing(Spacing.SM)
        self.custom_name = ElidedLabel("")
        self.custom_name.setObjectName("fwName")
        self.custom_meta = QLabel("")
        self.custom_meta.setObjectName("summary")
        self.header_badge = Badge("Header checked", "neutral")
        self.header_badge.setToolTip(
            "The image header, layout and chip were validated. Custom firmware cannot be authenticated: "
            "make sure you trust where it came from.")
        self.copy_btn = Button("Copy SHA-256", icon="copy", variant="ghost", size="sm")
        self.copy_btn.setToolTip("Copy the SHA-256 of this firmware to the clipboard")
        self.copy_btn.clicked.connect(self._copy_hash)
        info.addWidget(self.custom_name, 1)
        info.addWidget(self.custom_meta)
        info.addWidget(self.header_badge)
        info.addWidget(self.copy_btn)
        self.info_row = QWidget()
        self.info_row.setLayout(info)
        layout.addWidget(self.info_row)

        # Parts table (scrolls when a build has many parts)
        self.table_scroll = QScrollArea()
        self.table_scroll.setWidgetResizable(True)
        self.table_scroll.setFrameShape(QFrame.Shape.NoFrame)
        self.table_scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.table_scroll.setMaximumHeight(MAX_TABLE_HEIGHT)
        self.table_scroll.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.table_host = QWidget()
        self.table = QGridLayout(self.table_host)
        self.table.setContentsMargins(0, 0, 0, 0)
        self.table.setHorizontalSpacing(Spacing.XL)
        self.table.setVerticalSpacing(2)
        self.table.setColumnStretch(4, 1)
        self.table.setAlignment(Qt.AlignmentFlag.AlignTop)
        self.table_scroll.setWidget(self.table_host)
        layout.addWidget(self.table_scroll)

        self.messages = QVBoxLayout()
        self.messages.setContentsMargins(0, 0, 0, 0)
        self.messages.setSpacing(2)
        layout.addLayout(self.messages)
        return page

    def _build_options(self) -> QWidget:
        host = QWidget()
        flow = FlowLayout(host, h_spacing=Spacing.XL, v_spacing=Spacing.SM)

        speed = QWidget()
        row = QHBoxLayout(speed)
        row.setContentsMargins(0, 0, 0, 0)
        row.setSpacing(Spacing.SM)
        self.baud_label = QLabel("Write speed")
        self.baud_label.setObjectName("fieldLabel")
        self.baud_select = Select()
        for rate in BAUD_CHOICES:
            self.baud_select.addItem(f"{rate} baud", rate)
        self.baud_select.setFixedWidth(136)
        self.baud_select.setToolTip(
            "Serial speed for erasing and writing. Faster is quicker; if the board does not connect at a "
            "high speed FlashNode retries at 115200.")
        self.baud_select.setAccessibleName("Write speed")
        self.baud_label.setBuddy(self.baud_select)
        self.baud_select.currentIndexChanged.connect(self._on_baud_index)
        row.addWidget(self.baud_label)
        row.addWidget(self.baud_select)

        self.erase_check = OptionCheck(
            "Erase flash first",
            "Erase the whole flash before writing. Turn off to keep the files already on the board.")
        self.backup_check = OptionCheck(
            "Back up current flash first",
            "Read the board's flash into a file before touching it (you pick the folder when the job starts). "
            "If the backup fails nothing is erased.")
        self.workshop_check = OptionCheck(
            "Workshop mode",
            "Automatically flash every new compatible board you plug in, once per board, with these settings.")
        self.erase_check.toggled.connect(self.erase_toggled)
        self.backup_check.toggled.connect(self.backup_toggled)
        self.workshop_check.toggled.connect(self.workshop_toggled)
        for widget in (speed, self.erase_check, self.backup_check, self.workshop_check):
            flow.addWidget(widget)
        for check in (self.erase_check, self.backup_check, self.workshop_check):
            check.toggled.connect(self._refresh_summary)
        return host

    # -- public: settings ---------------------------------------------------

    def load_options(self, *, source: str, baud: int, erase: bool, backup: bool, workshop: bool) -> None:
        """Show saved preferences without emitting signals."""
        self.segmented.set_current(source if source in (SOURCE_CATALOG, SOURCE_CUSTOM) else SOURCE_CATALOG)
        self._apply_source(self.source())
        index = self.baud_select.findData(baud)
        if index < 0:
            self.baud_select.addItem(f"{baud} baud", baud)
            index = self.baud_select.count() - 1
        blocked = self.baud_select.blockSignals(True)
        self.baud_select.setCurrentIndex(index)
        self.baud_select.blockSignals(blocked)
        self.erase_check.set_checked_silently(erase)
        self.backup_check.set_checked_silently(backup)
        self.workshop_check.set_checked_silently(workshop)
        self._refresh_summary()

    def source(self) -> str:
        return self.segmented.current() or SOURCE_CATALOG

    def baud(self) -> int:
        data = self.baud_select.currentData()
        return int(data) if data else BAUD_CHOICES[0]

    def erase(self) -> bool:
        return self.erase_check.isChecked()

    def backup(self) -> bool:
        return self.backup_check.isChecked()

    def workshop(self) -> bool:
        return self.workshop_check.isChecked()

    def set_workshop_checked(self, checked: bool) -> None:
        self.workshop_check.set_checked_silently(checked)
        self._refresh_summary()

    # -- public: catalog ----------------------------------------------------

    def set_catalog(self, title: str, entries: list[tuple[str, str]]) -> None:
        """`title` like "MicroPython v1.24.0"; `entries` are (chip label, verification kind)."""
        self._catalog_title = title
        self.catalog_name.setText(title)
        while self._catalog_groups.count():
            item = self._catalog_groups.takeAt(0)
            if item.layout():
                self._clear_layout(item.layout())
            if item.widget():
                item.widget().deleteLater()
        groups: dict[str, list[str]] = {}
        for label, kind in entries:
            groups.setdefault(kind, []).append(label)
        for kind in ("pinned-sha256", "tofu-sha256"):
            if kind not in groups:
                continue
            text, tone, tip = _VERIFICATION_TEXT[kind]
            line = QHBoxLayout()
            line.setContentsMargins(0, 0, 0, 0)
            line.setSpacing(Spacing.SM)
            badge = Badge(text, tone)
            badge.setToolTip(tip)
            badge.setAccessibleName(f"{text}: {', '.join(groups[kind])}")
            line.addWidget(badge)
            for label in groups[kind]:
                chip = Badge(label, "neutral")
                chip.setToolTip(f"{label}: {text}")
                line.addWidget(chip)
            line.addStretch(1)
            self._catalog_groups.addLayout(line)
        self._refresh_summary()

    @staticmethod
    def _clear_layout(layout) -> None:
        while layout.count():
            item = layout.takeAt(0)
            if item.widget():
                item.widget().deleteLater()

    # -- public: custom firmware --------------------------------------------

    def clear_custom(self, hint: str = "") -> None:
        """No firmware loaded. `hint` (muted) explains why, e.g. a missing previous file."""
        self._plan_name = ""
        self._plan_sha = ""
        self.custom_name.setText("No firmware chosen")
        self.custom_meta.setText(hint or "Choose a .bin image or a build folder. Everything is checked before it is written.")
        self.header_badge.setVisible(False)
        self.copy_btn.setVisible(False)
        self._set_table([])
        self._set_messages([], [])
        self.set_offset(None, editable=False)
        self._refresh_summary()

    def set_custom_error(self, message: str) -> None:
        """Loading failed: show the problem inline (never a crash or a dialog)."""
        self._plan_name = ""
        self._plan_sha = ""
        self.custom_name.setText("Could not use this firmware")
        self.custom_meta.setText("")
        self.header_badge.setVisible(False)
        self.copy_btn.setVisible(False)
        self._set_table([])
        self._set_messages([message], [])
        self.set_offset(None, editable=False)
        self._refresh_summary()

    def set_custom_plan(self, plan, errors: list[str], warnings: list[str], offset_editable: bool) -> None:
        """Summarise a loaded plan: name, size, target chip, parts, warnings and errors."""
        self._plan_name = plan.name
        self._plan_sha = plan.sha256
        self.custom_name.setText(plan.name)
        target = chips.chip_label(plan.target_chip) if plan.target_chip else "unknown chip"
        meta = [format_bytes(plan.total_size), f"for {target}"]
        if plan.header_flash_size:
            meta.append(f"{plan.header_flash_size} flash")
        self.custom_meta.setText("· " + " · ".join(meta))
        self.header_badge.setVisible(True)
        self.copy_btn.setVisible(True)
        self._set_table(list(plan.parts))
        self._set_messages(errors, warnings)
        first = plan.parts[0].offset if plan.parts else None
        self.set_offset(first if offset_editable else None, editable=offset_editable,
                        placeholder="per file" if not offset_editable else "")
        self._refresh_summary()

    def set_offset(self, value: int | None, editable: bool, placeholder: str = "") -> None:
        blocked = self.offset_edit.blockSignals(True)
        self.offset_edit.setText("" if value is None else f"{value:#x}")
        self.offset_edit.blockSignals(blocked)
        self._offset_shown = self.offset_edit.text()
        self.offset_edit.setEnabled(editable)
        self.offset_edit.setPlaceholderText(placeholder or "0x10000")
        self.offset_label.setEnabled(editable)
        set_style_property(self.offset_edit, "invalid", False)

    def _set_table(self, parts: list) -> None:
        while self.table.count():
            item = self.table.takeAt(0)
            if item.widget():
                item.widget().deleteLater()
        self.table_scroll.setVisible(bool(parts))
        if not parts:
            return
        with_header = len(parts) > 1          # a single part needs no column titles
        if with_header:
            for column, text in enumerate(("OFFSET", "PART", "SIZE", "SHA-256")):
                head = QLabel(text)
                head.setObjectName("partHead")
                self.table.addWidget(head, 0, column)
        for row, part in enumerate(parts, start=1 if with_header else 0):
            cells = [
                (f"{part.offset:#x}", True, ""),
                (part.label, False, part.path),
                (format_bytes(part.size), False, f"{part.size} bytes"),
                (part.sha256[:SHORT_HASH_CHARS] + "…", True, part.sha256),
            ]
            for column, (text, mono, tip) in enumerate(cells):
                label = QLabel(text)
                label.setObjectName("partCell")
                if mono:
                    label.setFont(mono_font(11))
                label.setToolTip(tip)
                label.setTextInteractionFlags(Qt.TextInteractionFlag.TextSelectableByMouse)
                self.table.addWidget(label, row, column)
        # Exactly as tall as the table (header + rows) up to the cap, then it scrolls
        self.table_scroll.setFixedHeight(min(MAX_TABLE_HEIGHT, (18 if with_header else 0) + len(parts) * 19))

    def _set_messages(self, errors: list[str], warnings: list[str]) -> None:
        self._clear_layout(self.messages)
        for kind, texts in (("error", errors), ("warning", warnings)):
            for text in texts:
                self.messages.addWidget(self._message(kind, text))

    def _message(self, kind: str, text: str) -> QWidget:
        """One inline problem: an icon (not just a color) and the wrapped text."""
        host = QWidget()
        row = QHBoxLayout(host)
        row.setContentsMargins(0, 0, 0, 0)
        row.setSpacing(Spacing.SM)
        icon = QLabel()
        color = Colors.ERROR if kind == "error" else Colors.WARNING
        icon.setPixmap(icons.pixmap("alert", color, 14))
        icon.setProperty("kind", kind)
        icon.setFixedSize(14, 16)
        label = QLabel(text)
        label.setObjectName("inlineError" if kind == "error" else "inlineWarning")
        label.setWordWrap(True)
        host.setAccessibleName(("Error: " if kind == "error" else "Warning: ") + text)
        row.addWidget(icon, 0, Qt.AlignmentFlag.AlignTop)
        row.addWidget(label, 1)
        return host

    # -- source & collapse --------------------------------------------------

    def _on_source_changed(self, source: str) -> None:
        self._apply_source(source)
        if source == SOURCE_CUSTOM and self.collapsed and not self._plan_name:
            self._manual_collapsed = False         # show the file buttons the user needs next
            self._apply_collapsed()
        self.source_changed.emit(source)

    def _apply_source(self, source: str) -> None:
        self.catalog_page.setVisible(source == SOURCE_CATALOG)
        self.custom_page.setVisible(source == SOURCE_CUSTOM)
        self._refresh_summary()

    @property
    def collapsed(self) -> bool:
        return self._auto_compact if self._manual_collapsed is None else self._manual_collapsed

    def set_auto_compact(self, compact: bool) -> None:
        """Small windows start with the panel collapsed unless the user chose otherwise."""
        if compact != self._auto_compact:
            self._auto_compact = compact
            if self._manual_collapsed is None:
                self._apply_collapsed()

    def expanded_extra_height(self) -> int:
        """Height the body adds when shown (used to decide whether the window has room for it)."""
        return self.body.sizeHint().height() + self.layout().spacing()

    def toggle_collapsed(self) -> None:
        self._manual_collapsed = not self.collapsed
        self._apply_collapsed()

    def set_collapsed(self, collapsed: bool) -> None:
        self._manual_collapsed = collapsed
        self._apply_collapsed()

    def _apply_collapsed(self) -> None:
        collapsed = self.collapsed
        self.body.setVisible(not collapsed)
        self.summary.setVisible(collapsed)
        self.collapse_btn.set_icon_name("chevron-down" if collapsed else "chevron-up")
        tip = "Show firmware details and options" if collapsed else "Hide firmware details and options"
        self.collapse_btn.setToolTip(tip)
        self.collapse_btn.setAccessibleName(tip)
        self.collapsed_changed.emit(collapsed)

    def _refresh_summary(self) -> None:
        if self.source() == SOURCE_CATALOG:
            head = self._catalog_title
        else:
            head = f"Custom: {self._plan_name}" if self._plan_name else "Custom: no firmware chosen"
        parts = [head, f"{self.baud()} baud"]
        parts.append("erase first" if self.erase() else "keep flash")
        if self.backup():
            parts.append("backup")
        if self.workshop():
            parts.append("workshop")
        self.summary.setText(" · ".join(parts))

    # -- user actions -------------------------------------------------------

    def _pick_bin(self) -> None:
        path, _ = QFileDialog.getOpenFileName(
            self.window(), "Choose firmware image", self._last_dir, "Firmware images (*.bin);;All files (*)")
        if path:
            self._remember_dir(path)
            self.bin_chosen.emit(path)

    def _pick_folder(self) -> None:
        path = QFileDialog.getExistingDirectory(self.window(), "Choose build folder", self._last_dir)
        if path:
            self._remember_dir(path)
            self.folder_chosen.emit(path)

    def _remember_dir(self, path: str) -> None:
        import os
        self._last_dir = path if os.path.isdir(path) else os.path.dirname(path)

    def set_start_dir(self, path: str) -> None:
        self._last_dir = path

    def _copy_hash(self) -> None:
        if self._plan_sha:
            QApplication.clipboard().setText(self._plan_sha)
            self.hash_copied.emit()

    def _on_offset_text_changed(self, _text: str) -> None:
        set_style_property(self.offset_edit, "invalid", not self.offset_edit.hasAcceptableInput())

    def _on_offset_finished(self) -> None:
        text = self.offset_edit.text().strip()
        try:
            value = int(text, 16)
            valid = len(text) > 2
        except ValueError:
            valid = False
        if not valid:                       # "0x" alone or garbage: put the last good value back
            blocked = self.offset_edit.blockSignals(True)
            self.offset_edit.setText(self._offset_shown)
            self.offset_edit.blockSignals(blocked)
            set_style_property(self.offset_edit, "invalid", False)
            return
        if text != self._offset_shown:
            self._offset_shown = text
            self.offset_edited.emit(value)

    def _on_baud_index(self, _index: int) -> None:
        self.baud_changed.emit(self.baud())
        self._refresh_summary()

    # -- keyboard order -----------------------------------------------------

    def focus_chain(self) -> list[QWidget]:
        """Widgets in tab order (hidden ones are skipped by Qt)."""
        return [*self.segmented.buttons.values(), self.collapse_btn,
                self.choose_bin_btn, self.choose_folder_btn, self.offset_edit, self.copy_btn,
                self.baud_select, self.erase_check.checkbox, self.backup_check.checkbox,
                self.workshop_check.checkbox]

    def refresh_theme(self) -> None:
        self.baud_select.update()
        self._apply_collapsed_icon()

    def _apply_collapsed_icon(self) -> None:
        self.collapse_btn.set_icon_name("chevron-down" if self.collapsed else "chevron-up")
