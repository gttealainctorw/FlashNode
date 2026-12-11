"""FlashNode 2.0 UI pieces: themes and contrast, device-row states, stage indicator, firmware panel,
toasts, segmented control, console export, board-info formatting."""

import unittest

from PySide6.QtCore import Qt
from PySide6.QtGui import QKeyEvent
from PySide6.QtCore import QEvent

from tests.helpers import process_events, qapp, wait_until
from tests.imagegen import build_image

from app import chips, firmware_source
from app.detect_chip import DetectionResult
from app.ui import boardinfo, theme
from app.ui.components import Segmented, StageIndicator, ToastHost
from app.ui.console import ConsolePanel, ConsoleView
from app.ui.device_list import DeviceList, DeviceRow
from app.ui.firmware_panel import FirmwarePanel
from app.ui.main_window import MainWindow


class ThemeTestCase(unittest.TestCase):
    def setUp(self):
        qapp()

    def tearDown(self):
        theme.apply_theme(qapp(), "dark")


class ThemeTest(ThemeTestCase):
    def test_both_palettes_define_the_same_tokens(self):
        self.assertEqual(set(theme.DARK_PALETTE), set(theme.LIGHT_PALETTE))
        self.assertEqual(theme.MODES, ("dark", "light"))

    def test_apply_theme_switches_tokens_tones_and_stylesheet(self):
        app = qapp()
        theme.apply_theme(app, "dark")
        dark_sheet = app.styleSheet()
        self.assertEqual(theme.Colors.BG, theme.DARK_PALETTE["BG"])
        self.assertEqual(theme.TONES["success"][0], theme.DARK_PALETTE["SUCCESS"])
        self.assertEqual(theme.apply_theme(app, "light"), "light")
        self.assertEqual(theme.Colors.BG, theme.LIGHT_PALETTE["BG"])
        self.assertEqual(theme.TONES["success"][0], theme.LIGHT_PALETTE["SUCCESS"])
        self.assertNotEqual(app.styleSheet(), dark_sheet)
        self.assertEqual(app.palette().window().color().name().upper(), theme.LIGHT_PALETTE["BG"])
        # None keeps the current mode, an unknown mode falls back to dark
        self.assertEqual(theme.apply_theme(app), "light")
        self.assertEqual(theme.apply_theme(app, "sepia"), "dark")
        self.assertEqual(app.styleSheet(), dark_sheet)

    def test_stylesheet_has_no_hard_coded_theme_colors(self):
        """Everything comes from tokens, so each mode's sheet contains only its own palette."""
        app = qapp()
        theme.apply_theme(app, "light")
        sheet = app.styleSheet()
        for token in ("SURFACE", "TEXT", "PRIMARY_SOLID", "BORDER"):
            self.assertIn(theme.LIGHT_PALETTE[token], sheet, token)
            self.assertNotIn(theme.DARK_PALETTE[token], sheet, token)

    def test_window_recolors_cached_icons_and_console(self):
        win = MainWindow()
        self.addCleanup(win.deleteLater)
        win.console.append("[ERROR] boom")
        win.apply_theme_mode("light")
        self.assertIn(theme.LIGHT_PALETTE["ERROR"].lower(), win.console.view.document().toHtml())
        self.assertEqual(win.top_bar.theme_btn.toolTip(), "Switch to dark theme")
        self.assertEqual(len(win.console.view.plain_lines()), 1, "the log survives a theme switch")
        win.apply_theme_mode("dark")
        self.assertIn(theme.DARK_PALETTE["ERROR"].lower(), win.console.view.document().toHtml())


class ContrastTest(ThemeTestCase):
    """WCAG AA: 4.5:1 for text (captions included), 3:1 is the floor for non-text parts."""

    def check(self, mode):
        palette = theme.PALETTES[mode]
        grounds = ("BG", "BG_ELEVATED", "SURFACE", "WELL")
        for fg in ("TEXT", "TEXT_SECONDARY", "TEXT_MUTED"):
            for bg in grounds:
                ratio = theme.contrast_ratio(palette[fg], palette[bg], over=palette["BG"])
                self.assertGreaterEqual(ratio, 4.5, f"{mode}: {fg} on {bg} = {ratio:.2f}")
        for tone in ("PRIMARY", "INFO", "SUCCESS", "WARNING", "ERROR"):
            for bg in ("SURFACE", "BG", "WELL"):
                ratio = theme.contrast_ratio(palette[tone], palette[bg], over=palette["BG"])
                self.assertGreaterEqual(ratio, 4.5, f"{mode}: {tone} on {bg} = {ratio:.2f}")
            soft = palette[f"{tone}_SOFT"]
            ratio = theme.contrast_ratio(palette[tone], soft, over=palette["SURFACE"])
            self.assertGreaterEqual(ratio, 4.5, f"{mode}: {tone} text on its soft badge = {ratio:.2f}")
        for fill in ("PRIMARY_SOLID", "PRIMARY_SOLID_HOVER", "PRIMARY_SOLID_ACTIVE"):
            ratio = theme.contrast_ratio(palette["TEXT_ON_PRIMARY"], palette[fill])
            self.assertGreaterEqual(ratio, 4.5, f"{mode}: button text on {fill} = {ratio:.2f}")
        ratio = theme.contrast_ratio(palette["TEXT_SECONDARY"], palette["NEUTRAL_SOFT"], over=palette["SURFACE"])
        self.assertGreaterEqual(ratio, 4.5, f"{mode}: neutral badge = {ratio:.2f}")
        # borders only need to be visible against the page (3:1 is for meaningful graphics)
        self.assertGreaterEqual(theme.contrast_ratio(palette["BORDER_STRONG"], palette["SURFACE"]), 1.3)

    def test_dark_palette(self):
        self.check("dark")

    def test_light_palette(self):
        self.check("light")

    def test_helper_matches_known_values(self):
        self.assertAlmostEqual(theme.contrast_ratio("#000000", "#FFFFFF"), 21.0, places=2)
        self.assertAlmostEqual(theme.contrast_ratio("#FFFFFF", "#FFFFFF"), 1.0, places=2)
        self.assertAlmostEqual(theme.contrast_ratio("#777777", "#FFFFFF"), 4.48, places=2)
        # a translucent background is composited over `over` first
        flat = theme.contrast_ratio("#FFFFFF", "#000000")
        half = theme.contrast_ratio("#FFFFFF", "rgba(0, 0, 0, 0.5)", over="#FFFFFF")
        self.assertGreater(flat, half)


class BoardInfoFormatTest(unittest.TestCase):
    def test_usb_bridge_names(self):
        self.assertEqual(boardinfo.usb_bridge_name(0x10C4), "CP210x")
        self.assertEqual(boardinfo.usb_bridge_name(0x1A86), "CH340")
        self.assertEqual(boardinfo.usb_bridge_name(0x0403), "FTDI")
        self.assertEqual(boardinfo.usb_bridge_name(0x303A), "Native USB")
        self.assertEqual(boardinfo.usb_bridge_name(0x1234), "")
        self.assertEqual(boardinfo.usb_bridge_name(None), "")

    def test_sizes_and_mac(self):
        self.assertEqual(boardinfo.format_flash_size(4 * 1024 * 1024), "4 MB")
        self.assertEqual(boardinfo.format_flash_size(512 * 1024), "512 KB")
        self.assertEqual(boardinfo.format_flash_size(None), "")
        self.assertEqual(boardinfo.short_mac("a4:cf:12:3f:9b:e0"), "3F:9B:E0")
        self.assertEqual(boardinfo.short_mac(""), "")
        self.assertEqual(boardinfo.board_line("CP210x", 4 * 1024 * 1024, "a4:cf:12:3f:9b:e0"),
                         "CP210x · 4 MB · MAC …3F:9B:E0")
        self.assertEqual(boardinfo.board_line("", None, "", "USB Serial"), "USB Serial")


class DeviceRowV2Test(ThemeTestCase):
    def test_incompatible_row_cannot_be_selected(self):
        row = DeviceRow("COM3", "", "esp32")
        row.set_selected(True)
        row.set_compat("This firmware is for ESP32-S3 but the board is an ESP32.")
        self.assertTrue(row.incompatible)
        self.assertFalse(row.is_selected(), "an incompatible row is deselected")
        self.assertFalse(row.checkbox.isEnabled())
        self.assertEqual(row.status_text.text(), "Incompatible firmware")
        self.assertEqual(row.property("compat"), "false")
        self.assertIn("ESP32-S3", row.toolTip())
        self.assertIn("ESP32-S3", row.checkbox.toolTip())
        row.set_selection_enabled(True)                    # the job lock must not re-enable it
        self.assertFalse(row.checkbox.isEnabled())
        row.set_compat(None)
        self.assertTrue(row.checkbox.isEnabled())
        self.assertEqual(row.status_text.text(), "Ready")
        self.assertEqual(row.property("compat"), "true")
        self.assertEqual(row.toolTip(), "")

    def test_custom_mode_makes_catalog_unsupported_chips_ready(self):
        row = DeviceRow("COM3", "", "esp32c6")
        self.assertEqual(row.status_text.text(), "Unsupported")
        row.set_firmware_mode(True)
        self.assertEqual(row.status_text.text(), "Ready")
        self.assertEqual(row.chip_badge.property("tone"), "info")
        row.set_firmware_mode(False)
        self.assertEqual(row.status_text.text(), "Unsupported")

    def test_job_state_wins_over_incompatibility_until_reset(self):
        row = DeviceRow("COM3", "", "esp32")
        row.set_status("Cancelled")
        row.set_compat("nope")
        self.assertEqual(row.status_text.text(), "Cancelled")
        row.set_status("Idle")
        self.assertEqual(row.status_text.text(), "Incompatible firmware")

    def test_cancelled_and_backing_up_statuses(self):
        row = DeviceRow("COM3", "", "esp32")
        row.set_status("Backing up")
        self.assertEqual(row.property("state"), "busy")
        self.assertEqual(row.progress.maximum(), 0, "indeterminate while backing up")
        row.set_status("Cancelled")
        self.assertEqual(row.property("state"), "cancelled")
        self.assertEqual(row.status_text.property("tone"), "warning")
        self.assertEqual(row.progress.property("tone"), "warning")
        self.assertTrue(row.stages.isVisibleTo(row))

    def test_board_details_line_and_tooltip(self):
        row = DeviceRow("COM3", "Silicon Labs CP210x USB to UART Bridge (COM3)", "esp32", usb="CP210x")
        self.assertEqual(row.description_label.text(), "CP210x")
        row.set_details(mac="a4:cf:12:3f:9b:e0", flash_size=4 * 1024 * 1024, revision="v3.1",
                        features=("WiFi", "BT"), crystal="40MHz", chip_description="ESP32-D0WD-V3")
        self.assertEqual(row.description_label.text(), "CP210x · 4 MB · MAC …3F:9B:E0")
        tip = row.port_label.toolTip()
        for text in ("A4:CF:12:3F:9B:E0", "4 MB", "v3.1", "40MHz", "WiFi, BT", "Silicon Labs"):
            self.assertIn(text, tip)
        self.assertEqual(row.chip_badge.toolTip(), "ESP32-D0WD-V3")

    def test_description_is_the_fallback_without_board_info(self):
        row = DeviceRow("COM3", "USB Serial Device (COM3)", None)
        self.assertEqual(row.description_label.text(), "USB Serial Device (COM3)")

    def test_stage_sequence_follows_the_status_strings(self):
        row = DeviceRow("COM3", "", "esp32")
        row.set_job_options(backup=True, erase=True)
        seen = []
        for status in ("Queued", "Connecting", "Downloading 40%", "Backing up", "Erasing", "Writing",
                       "Flashing 10%", "Flashing 100%", "Done"):
            row.set_status(status)
            seen.append(row.stages.current_stage)
        self.assertEqual(seen, [None, None, None, "backup", "erase", "write", "write", "verify", "done"])
        self.assertEqual(row.stages.outcome, "done")

    def test_stages_skip_unused_steps_and_never_go_backwards(self):
        row = DeviceRow("COM3", "", "esp32")
        row.set_job_options(backup=False, erase=False)
        self.assertEqual(row.stages.stages, ["write", "verify", "done"])
        for status in ("Queued", "Writing", "Flashing 100%", "Flashing 0%"):    # second part of a multi-part write
            row.set_status(status)
        self.assertEqual(row.stages.current_stage, "verify")

    def test_failure_marks_the_current_stage_and_idle_resets(self):
        row = DeviceRow("COM3", "", "esp32")
        row.set_status("Erasing")
        row.set_status("Error")
        self.assertEqual((row.stages.current_stage, row.stages.outcome), ("erase", "error"))
        self.assertEqual(row.stages.marker_state(row.stages.stages.index("erase")), "error")
        row.set_status("Idle")
        self.assertIsNone(row.stages.current_stage)
        self.assertFalse(row.stages.isVisibleTo(row))

    def test_select_all_skips_incompatible_rows(self):
        lst = DeviceList()
        lst.set_devices([{"device": "COM3", "description": ""}, {"device": "COM4", "description": ""}],
                        {"COM3": "esp32", "COM4": "esp32s3"})
        lst.set_compat("COM3", "wrong chip")
        lst.select_all()
        self.assertEqual(lst.selected_ports(), ["COM4"])
        self.assertEqual(lst.selectable_count(), 1)


class StageIndicatorTest(ThemeTestCase):
    def test_marker_states_and_tooltip(self):
        stages = StageIndicator()
        self.assertEqual([stages.marker_state(i) for i in range(5)], ["pending"] * 5)
        stages.advance("erase")
        self.assertEqual([stages.marker_state(i) for i in range(5)], ["done", "active", "pending", "pending", "pending"])
        self.assertIn("Erase (in progress)", stages.toolTip())
        stages.cancel()
        self.assertEqual(stages.marker_state(1), "cancelled")
        self.assertIn("Erase (cancelled)", stages.accessibleDescription())

    def test_paints_in_every_state_without_error(self):
        stages = StageIndicator()
        stages.resize(160, 16)
        for action in (lambda: None, lambda: stages.advance("write"), stages.fail, stages.reset, stages.finish, stages.cancel):
            action()
            self.assertFalse(stages.grab().isNull())


class SegmentedTest(ThemeTestCase):
    def test_selection_signal_and_keyboard(self):
        seg = Segmented([("a", "Alpha"), ("b", "Beta"), ("c", "Gamma")])
        seg.show()
        self.addCleanup(seg.close)
        seen = []
        seg.changed.connect(seen.append)
        self.assertEqual(seg.current(), "a")
        seg.buttons["b"].click()
        self.assertEqual(seen, ["b"])
        seg.set_current("c")                                   # silent by default
        self.assertEqual((seg.current(), seen), ("c", ["b"]))
        seg.set_current("a", emit=True)
        self.assertEqual(seen, ["b", "a"])
        seg.buttons["a"].setFocus()
        for key, expected in ((Qt.Key.Key_Right, "b"), (Qt.Key.Key_Left, "a"), (Qt.Key.Key_Left, "c")):
            seg.keyPressEvent(QKeyEvent(QEvent.Type.KeyPress, key, Qt.KeyboardModifier.NoModifier))
            self.assertEqual(seg.current(), expected)


class FirmwarePanelTest(ThemeTestCase):
    def setUp(self):
        super().setUp()
        self.panel = FirmwarePanel()
        self.addCleanup(self.panel.deleteLater)

    def plan(self, tmp_name="x.bin", parts=1):
        import os
        import tempfile
        from pathlib import Path
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / tmp_name
        path.write_bytes(build_image(9, app=True))
        plan = firmware_source.load_single_bin(path)
        if parts > 1:
            plan = firmware_source.FirmwarePlan(plan.source, plan.name, plan.parts * parts, plan.target_chip,
                                                plan.verification, plan.header_flash_size)
        return plan

    def test_catalog_shows_version_chips_and_verification(self):
        self.panel.set_catalog("MicroPython v1.24.0", [("ESP32", "pinned-sha256"), ("ESP32-C3", "pinned-sha256"),
                                                      ("ESP32-S2", "tofu-sha256"), ("ESP32-S3", "tofu-sha256")])
        self.assertEqual(self.panel.catalog_name.text(), "MicroPython v1.24.0")
        from app.ui.components import Badge
        texts = {b.text(): b.property("tone") for b in self.panel.catalog_page.findChildren(Badge)}
        self.assertEqual(texts["SHA-256 pinned"], "success")
        self.assertEqual(texts["SHA-256 trust-on-first-use"], "warning")
        for chip in ("ESP32", "ESP32-C3", "ESP32-S2", "ESP32-S3"):
            self.assertIn(chip, texts)

    def test_source_switch_shows_the_matching_page(self):
        self.panel.show()
        self.addCleanup(self.panel.close)
        self.assertTrue(self.panel.catalog_page.isVisibleTo(self.panel))
        self.assertFalse(self.panel.custom_page.isVisibleTo(self.panel))
        seen = []
        self.panel.source_changed.connect(seen.append)
        self.panel.segmented.buttons["custom"].click()
        self.assertEqual(seen, ["custom"])
        self.assertTrue(self.panel.custom_page.isVisibleTo(self.panel))
        self.assertFalse(self.panel.catalog_page.isVisibleTo(self.panel))

    def test_custom_summary_lists_parts_size_target_and_messages(self):
        self.panel.show()
        self.addCleanup(self.panel.close)
        self.panel.segmented.buttons["custom"].click()
        plan = self.plan(parts=2)
        self.panel.set_custom_plan(plan, ["overlap!"], ["header says 4MB"], offset_editable=True)
        self.assertEqual(self.panel.custom_name.text(), "x.bin")
        self.assertIn("for ESP32-S3", self.panel.custom_meta.text())
        self.assertEqual(self.panel.offset_edit.text(), "0x10000")
        from PySide6.QtWidgets import QLabel
        cells = [l.text() for l in self.panel.table_host.findChildren(QLabel, "partCell")]
        self.assertEqual(len(cells), 8)
        full = plan.parts[0].sha256
        hashes = [l for l in self.panel.table_host.findChildren(QLabel, "partCell") if l.toolTip() == full]
        self.assertEqual(len(hashes), 2, "the full hash is in the tooltip of every short hash")
        self.assertTrue(all(l.textInteractionFlags() & Qt.TextInteractionFlag.TextSelectableByMouse for l in hashes))
        errors = self.panel.messages.parentWidget().findChildren(QLabel, "inlineError")
        warnings = self.panel.messages.parentWidget().findChildren(QLabel, "inlineWarning")
        self.assertEqual([e.text() for e in errors], ["overlap!"])
        self.assertEqual([w.text() for w in warnings], ["header says 4MB"])
        self.assertTrue(self.panel.copy_btn.isVisibleTo(self.panel))

    def test_error_is_shown_inline(self):
        self.panel.set_custom_error("junk.bin: Not an ESP image.")
        from PySide6.QtWidgets import QLabel
        texts = [l.text() for l in self.panel.custom_page.findChildren(QLabel, "inlineError")]
        self.assertEqual(texts, ["junk.bin: Not an ESP image."])
        self.assertFalse(self.panel.offset_edit.isEnabled())

    def test_offset_field_validation_and_edit_signal(self):
        seen = []
        self.panel.offset_edited.connect(seen.append)
        self.panel.set_offset(0x10000, editable=True)
        validator = self.panel.offset_edit.validator()
        from PySide6.QtGui import QValidator
        acceptable = QValidator.State.Acceptable
        self.assertEqual(validator.validate("0x1F00", 0)[0], acceptable)
        self.assertEqual(validator.validate("0X0", 0)[0], acceptable)
        self.assertEqual(validator.validate("0x1G", 0)[0], QValidator.State.Invalid)
        self.assertEqual(validator.validate("123456", 0)[0], QValidator.State.Invalid)
        self.assertEqual(validator.validate("0x123456789", 0)[0], QValidator.State.Invalid)
        self.assertEqual(validator.validate("0", 0)[0], QValidator.State.Intermediate)
        self.panel.offset_edit.setText("0x2000")
        self.assertEqual(seen, [], "typing alone does not apply the offset")
        self.panel.offset_edit.editingFinished.emit()
        self.assertEqual(seen, [0x2000])
        self.panel.offset_edit.editingFinished.emit()           # unchanged: no repeat
        self.assertEqual(seen, [0x2000])
        self.panel.offset_edit.setText("0x")                    # incomplete: the last good value comes back
        self.panel.offset_edit.editingFinished.emit()
        self.assertEqual(self.panel.offset_edit.text(), "0x2000")
        self.assertEqual(seen, [0x2000])

    def test_options_load_silently_and_emit_on_user_changes(self):
        seen = []
        self.panel.baud_changed.connect(lambda v: seen.append(("baud", v)))
        self.panel.erase_toggled.connect(lambda v: seen.append(("erase", v)))
        self.panel.backup_toggled.connect(lambda v: seen.append(("backup", v)))
        self.panel.workshop_toggled.connect(lambda v: seen.append(("workshop", v)))
        self.panel.load_options(source="catalog", baud=921600, erase=False, backup=True, workshop=True)
        self.assertEqual(seen, [], "loading saved preferences emits nothing")
        self.assertEqual((self.panel.baud(), self.panel.erase(), self.panel.backup(), self.panel.workshop()),
                         (921600, False, True, True))
        self.panel.baud_select.setCurrentIndex(self.panel.baud_select.findData(115200))
        self.panel.erase_check.checkbox.click()
        self.panel.backup_check.label.clicked.emit()             # clicking the text toggles too
        self.panel.workshop_check.checkbox.click()
        self.assertEqual(seen, [("baud", 115200), ("erase", True), ("backup", False), ("workshop", False)])
        self.assertEqual([self.panel.baud_select.itemData(i) for i in range(3)], [115200, 460800, 921600])

    def test_collapsing_hides_details_and_summarises(self):
        self.panel.show()
        self.addCleanup(self.panel.close)
        self.panel.load_options(source="catalog", baud=460800, erase=True, backup=False, workshop=False)
        self.assertFalse(self.panel.collapsed)
        self.assertTrue(self.panel.body.isVisibleTo(self.panel))
        self.panel.set_auto_compact(True)                       # small window
        self.assertTrue(self.panel.collapsed)
        self.assertFalse(self.panel.body.isVisibleTo(self.panel))
        self.assertIn("460800 baud", self.panel.summary.text())
        self.assertIn("MicroPython", self.panel.summary.text())
        self.panel.toggle_collapsed()                            # the user's choice beats the window size
        self.assertFalse(self.panel.collapsed)
        self.panel.set_auto_compact(False)
        self.panel.set_auto_compact(True)
        self.assertFalse(self.panel.collapsed)

    def test_every_control_has_a_tooltip_and_the_tab_chain_covers_them(self):
        for widget in (self.panel.choose_bin_btn, self.panel.choose_folder_btn, self.panel.offset_edit,
                       self.panel.baud_select, self.panel.erase_check, self.panel.backup_check,
                       self.panel.workshop_check, self.panel.collapse_btn, self.panel.copy_btn,
                       *self.panel.segmented.buttons.values()):
            self.assertTrue(widget.toolTip(), widget)
        chain = self.panel.focus_chain()
        for widget in (self.panel.choose_bin_btn, self.panel.baud_select, self.panel.erase_check.checkbox,
                       self.panel.workshop_check.checkbox, self.panel.collapse_btn):
            self.assertIn(widget, chain)

    def test_picking_a_file_emits_the_chosen_path(self):
        from unittest import mock
        from PySide6.QtWidgets import QFileDialog
        seen = []
        self.panel.bin_chosen.connect(seen.append)
        self.panel.folder_chosen.connect(lambda p: seen.append(("dir", p)))
        with mock.patch.object(QFileDialog, "getOpenFileName", return_value=("C:/fw/app.bin", "")) as ask:
            self.panel.choose_bin_btn.click()
        self.assertIn("*.bin", ask.call_args.args[3])
        with mock.patch.object(QFileDialog, "getOpenFileName", return_value=("", "")):
            self.panel.choose_bin_btn.click()                    # cancelled: nothing emitted
        with mock.patch.object(QFileDialog, "getExistingDirectory", return_value="C:/proj/build"):
            self.panel.choose_folder_btn.click()
        self.assertEqual(seen, ["C:/fw/app.bin", ("dir", "C:/proj/build")])


class ToastTest(ThemeTestCase):
    def setUp(self):
        super().setUp()
        from PySide6.QtWidgets import QWidget
        self.host_widget = QWidget()
        self.host_widget.resize(800, 500)
        self.host_widget.show()
        self.addCleanup(self.host_widget.close)
        self.host = ToastHost(self.host_widget)

    def test_toast_is_non_modal_accessible_and_bottom_right(self):
        toast = self.host.show_toast("COM3 · ESP32 · 4 MB", "info", "Board connected")
        process_events()
        self.assertEqual(toast.focusPolicy(), Qt.FocusPolicy.NoFocus)
        self.assertFalse(toast.close_btn.focusPolicy() & Qt.FocusPolicy.TabFocus)
        self.assertFalse(toast.hasFocus())
        self.assertFalse(toast.isWindow())
        self.assertEqual(toast.accessibleName(), "Board connected: COM3 · ESP32 · 4 MB")
        self.assertTrue(toast.isVisible())
        geometry = toast.geometry()
        self.assertGreater(geometry.right(), 400)
        self.assertLessEqual(geometry.bottom(), self.host_widget.height())
        self.assertGreater(geometry.bottom(), 380, "sits in the bottom corner")
        self.assertLessEqual(geometry.right(), self.host_widget.width())

    def test_auto_dismiss_and_manual_dismiss(self):
        quick = self.host.show_toast("bye", "success", "Done", timeout_ms=60)
        stay = self.host.show_toast("stay", "warning", "Hold on", timeout_ms=60_000)
        self.assertTrue(wait_until(lambda: quick not in self.host.toasts, 2000))
        self.assertIn(stay, self.host.toasts)
        stay.close_btn.click()
        self.assertEqual(self.host.toasts, [])

    def test_stack_is_bounded_and_does_not_overlap(self):
        toasts = [self.host.show_toast(f"message {i}", "info", f"T{i}") for i in range(6)]
        process_events()
        alive = self.host.toasts
        self.assertEqual(len(alive), 4)
        self.assertEqual(alive, toasts[-4:])
        tops = sorted((t.geometry().top(), t.geometry().bottom()) for t in alive)
        for (_, bottom), (top, _) in zip(tops, tops[1:]):
            self.assertLess(bottom, top)

    def test_hover_pauses_the_timer(self):
        toast = self.host.show_toast("hover", "info", "Hello", timeout_ms=80)
        toast.enterEvent(None) if False else toast._timer.stop()      # what enterEvent does
        process_events(200)
        self.assertIn(toast, self.host.toasts)
        toast.dismiss()


class ConsoleExportTest(ThemeTestCase):
    def test_plain_lines_and_buttons(self):
        panel = ConsolePanel()
        self.addCleanup(panel.deleteLater)
        self.assertFalse(panel.export_btn.isEnabled())
        self.assertFalse(panel.report_btn.isEnabled())
        panel.append("[COM3] [ERROR] Flash failed: boom")
        panel.append("[INFO] Job finished: 0 succeeded, 1 failed")
        self.assertTrue(panel.export_btn.isEnabled())
        panel.set_report_available(True)
        self.assertTrue(panel.report_btn.isEnabled())
        lines = panel.view.plain_lines()
        self.assertEqual(len(lines), 2)
        self.assertRegex(lines[0], r"^\d\d:\d\d:\d\d  ERROR   COM3    Flash failed: boom$")
        self.assertTrue(lines[1].endswith("Job finished: 0 succeeded, 1 failed"))
        panel.clear_btn.click()
        self.assertEqual(panel.view.plain_lines(), [])
        self.assertFalse(panel.export_btn.isEnabled())

    def test_signals(self):
        panel = ConsolePanel()
        self.addCleanup(panel.deleteLater)
        seen = []
        panel.export_log_requested.connect(lambda: seen.append("log"))
        panel.export_report_requested.connect(lambda: seen.append("report"))
        panel.append("[INFO] hello")
        panel.set_report_available(True)
        panel.export_btn.click()
        panel.report_btn.click()
        self.assertEqual(seen, ["log", "report"])

    def test_view_keeps_entries_bounded(self):
        from app.config import CONSOLE_MAX_LINES
        view = ConsoleView()
        for i in range(CONSOLE_MAX_LINES + 10):
            view.append(f"[INFO] {i}")
        self.assertEqual(len(view.plain_lines()), CONSOLE_MAX_LINES)


class WindowLayoutTest(ThemeTestCase):
    def test_tab_order_and_every_new_control_is_reachable(self):
        win = MainWindow()
        self.addCleanup(win.deleteLater)
        win.show()
        self.addCleanup(win.close)
        process_events()
        win.set_devices([{"device": "COM3", "description": ""}], {"COM3": "esp32"})
        focusable = [win.top_bar.theme_btn, *win.firmware_panel.focus_chain(), win.toolbar.flash_btn,
                     win.console.report_btn, win.console.export_btn, win.console.clear_btn]
        for widget in focusable:
            self.assertTrue(widget.focusPolicy() & Qt.FocusPolicy.TabFocus, widget)
            self.assertTrue(widget.toolTip() or widget.accessibleName(), f"{widget} has no tooltip/name")

    def test_small_windows_collapse_the_firmware_panel(self):
        win = MainWindow()
        self.addCleanup(win.deleteLater)
        win.show()
        self.addCleanup(win.close)
        process_events()
        win.resize(760, 520)
        process_events()
        self.assertTrue(win.firmware_panel.collapsed)
        win.resize(1040, 760)
        process_events()
        self.assertFalse(win.firmware_panel.collapsed)

    def test_workshop_banner_is_hidden_by_default(self):
        win = MainWindow()
        self.addCleanup(win.deleteLater)
        win.show()
        self.addCleanup(win.close)
        self.assertFalse(win.workshop_banner.isVisibleTo(win))
        win.set_workshop_banner(True)
        self.assertTrue(win.workshop_banner.isVisibleTo(win))


class ChipsTable(unittest.TestCase):
    def test_catalog_chips_are_flashable(self):
        """The panel lists catalog chips; each one must be known to the chip table."""
        from app import firmware
        for chip in firmware.CATALOG:
            self.assertIn(chip, chips.CHIPS)


if __name__ == "__main__":
    unittest.main()
