"""FlashNode 2.0 controller behaviour: cancel, board info, custom firmware, backup, reports,
workshop mode and persisted settings. Uses the deterministic FakeBackend of test_controller."""

import csv
import os
import re
import threading
import unittest
from pathlib import Path
from unittest import mock

from PySide6.QtWidgets import QFileDialog, QLabel, QMessageBox

from tests.helpers import process_events, qapp, wait_until
from tests.imagegen import build_image
from tests.test_controller import ControllerTestCase

from app import controller as controller_mod
from app import firmware_source
from app import settings as settings_mod
from app.detect_chip import DetectionResult
from app.ui import theme
from app.ui.main_window import MainWindow

MB = 1024 * 1024


class SecondController:
    """A second window + controller on the same settings file (simulates a restart)."""

    def __init__(self, case: ControllerTestCase):
        self.win = MainWindow()
        self.ctl = controller_mod.AppController(self.win, settings_path=case.settings_file)
        case.addCleanup(self.close)

    def close(self):
        self.ctl.shutdown()
        process_events(100)
        self.win.close()
        self.win.deleteLater()


class CancelFlowTest(ControllerTestCase):
    def start_blocked_job(self, ports):
        self.backend.block_until_cancel = True
        for port in ports:
            self.backend.add(port)
        self.ctl.start()
        self.wait_idle()
        for port in ports:
            self.rows()[port].set_selected(True)
        self.ctl.flash_selected()
        self.assertTrue(wait_until(lambda: len(self.backend.flash_calls) == min(len(ports), 3)))

    def test_stop_cancels_running_boards_and_counts_them(self):
        self.start_blocked_job(["COM3", "COM4"])
        btn = self.win.toolbar.flash_btn
        self.assertEqual((btn.text(), btn.property("variant")), ("Stop", "danger"))
        btn.click()
        self.assertEqual(btn.text(), "Stopping…")
        self.assertFalse(btn.isEnabled(), "a second click while stopping does nothing")
        self.assertTrue(wait_until(lambda: not self.ctl.is_flashing, 10000))
        self.wait_idle()
        self.assertEqual(self.status_of("COM3"), "Cancelled")
        self.assertEqual(self.status_of("COM4"), "Cancelled")
        self.assertEqual(self.rows()["COM3"].property("state"), "cancelled")
        self.assertEqual(self.rows()["COM3"].stages.outcome, "cancelled")
        self.assertIn("Job finished: 0 succeeded, 0 failed, 2 cancelled", self.win.console.view.toPlainText())
        self.assertEqual(self.win.status_bar.activity.text(), "Stopped · 0 succeeded, 0 failed, 2 cancelled")
        self.assertEqual(btn.text(), "Flash 2 devices")
        self.assertEqual(btn.property("variant"), "primary")
        self.assertTrue(self.ctl.timer.isActive())

    def test_one_event_is_shared_by_every_flash_call(self):
        self.start_blocked_job(["COM3", "COM4", "COM5"])
        events = {id(kw["cancel"]) for kw in self.backend.flash_kwargs.values()}
        self.assertEqual(len(events), 1)
        self.assertIsInstance(next(iter(self.backend.flash_kwargs.values()))["cancel"], threading.Event)
        self.ctl.stop_job()
        self.assertTrue(wait_until(lambda: not self.ctl.is_flashing, 10000))
        self.wait_idle()

    def test_boards_still_queued_are_cancelled_without_starting(self):
        ports = ["COM3", "COM4", "COM5", "COM6", "COM7"]       # FLASH_MAX_PARALLEL is 3
        self.start_blocked_job(ports)
        self.ctl.stop_job()
        self.assertTrue(wait_until(lambda: not self.ctl.is_flashing, 10000))
        self.wait_idle()
        self.assertEqual(len(self.backend.flash_calls), 3, "queued boards never reached flash()")
        self.assertEqual([self.status_of(p) for p in ports], ["Cancelled"] * 5)
        self.assertIn("5 cancelled", self.win.console.view.toPlainText())

    def test_cancelled_boards_can_be_flashed_again(self):
        self.start_blocked_job(["COM3"])
        self.ctl.stop_job()
        self.assertTrue(wait_until(lambda: not self.ctl.is_flashing, 10000))
        self.wait_idle()
        self.assertTrue(self.rows()["COM3"].checkbox.isEnabled())
        self.backend.block_until_cancel = False
        self.ctl.flash_selected()
        self.assertTrue(wait_until(lambda: not self.ctl.is_flashing, 10000))
        self.wait_idle()
        self.assertEqual(self.status_of("COM3"), "Done")

    def test_closing_during_a_job_cancels_it_after_confirmation(self):
        self.start_blocked_job(["COM3"])
        cancel = self.backend.flash_kwargs["COM3"]["cancel"]
        with mock.patch.object(QMessageBox, "question", return_value=QMessageBox.StandardButton.Yes) as ask:
            self.assertTrue(self.ctl.request_close())
        ask.assert_called_once()
        self.assertTrue(cancel.is_set())


class BoardInfoTest(ControllerTestCase):
    def test_rows_show_mac_flash_size_and_usb_bridge(self):
        info = DetectionResult("esp32", mac="a4:cf:12:3f:9b:e0", flash_size=4 * MB, revision="v3.1",
                               features=("WiFi", "BT"), crystal="40MHz", description="ESP32-D0WD-V3 (revision v3.1)")
        self.backend.add("COM3", chip=info, vid=0x10C4, pid=0xEA60, serial_number="0001")
        self.backend.add("COM4", chip="esp32c3", vid=0x1A86)
        self.ctl.start()
        self.assertTrue(wait_until(lambda: len(self.ctl.chip_cache) == 2))
        self.wait_idle()
        self.assertIs(self.ctl.board_info["COM3"], info)
        row = self.rows()["COM3"]
        self.assertEqual(row.description_label.text(), "CP210x · 4 MB · MAC …3F:9B:E0")
        self.assertIn("A4:CF:12:3F:9B:E0", row.port_label.toolTip())
        self.assertIn("v3.1", row.port_label.toolTip())
        self.assertEqual(self.rows()["COM4"].description_label.text(), "CH340")
        self.assertIn("A4:CF:12:3F:9B:E0", self.win.console.view.toPlainText())

    def test_board_connected_toast(self):
        self.backend.add("COM3", chip=DetectionResult("esp32", mac="a4:cf:12:3f:9b:e0", flash_size=4 * MB))
        self.ctl.start()
        self.assertTrue(wait_until(lambda: "COM3" in self.ctl.chip_cache))
        self.wait_idle()
        toasts = self.win.toasts.toasts
        self.assertEqual(len(toasts), 1)
        self.assertEqual(toasts[0].title, "Board connected")
        self.assertIn("ESP32", toasts[0].text)
        self.assertIn("4 MB", toasts[0].text)


class CustomFirmwareTest(ControllerTestCase):
    def setUp(self):
        super().setUp()
        self.backend.add("COM3", chip=DetectionResult("esp32", mac="a4:cf:12:00:00:01", flash_size=4 * MB))
        self.backend.add("COM4", chip=DetectionResult("esp32s3", mac="34:85:18:00:00:02", flash_size=8 * MB))
        self.s3_app = self.write_bin("s3app.bin", build_image(9, app=True))
        self.panel = self.win.firmware_panel

    def start_and_choose_custom(self, path=None):
        self.ctl.start()
        self.assertTrue(wait_until(lambda: len(self.ctl.chip_cache) == len(self.backend.ports)))
        self.wait_idle()
        self.panel.segmented.buttons["custom"].click()
        if path:
            self.panel.bin_chosen.emit(path)

    def panel_text(self):
        return " ".join(label.text() for label in self.panel.custom_page.findChildren(QLabel))

    def test_single_bin_is_loaded_with_suggested_offset_and_saved(self):
        self.start_and_choose_custom(self.s3_app)
        plan = self.ctl.plan
        self.assertEqual(plan.name, "s3app.bin")
        self.assertEqual(plan.parts[0].offset, 0x10000)
        self.assertEqual(self.panel.offset_edit.text(), "0x10000")
        self.assertTrue(self.panel.offset_edit.isEnabled())
        saved = self.saved_settings()
        self.assertEqual((saved.firmware_source, saved.custom_path, saved.custom_offset),
                         ("custom", self.s3_app, 0x10000))
        self.assertEqual(self.panel.custom_name.text(), "s3app.bin")

    def test_build_folder_is_loaded_and_offset_is_not_editable(self):
        build = Path(self.tmp.name) / "build"
        build.mkdir()
        (build / "bootloader.bin").write_bytes(build_image(9))
        (build / "partition-table.bin").write_bytes(b"\xAA\x50" + bytes(30))
        (build / "app.bin").write_bytes(build_image(9, app=True))
        (build / "flasher_args.json").write_text(
            '{"flash_files": {"0x0": "bootloader.bin", "0x8000": "partition-table.bin", "0x10000": "app.bin"},'
            ' "extra_esptool_args": {"chip": "esp32s3"}}', encoding="utf-8")
        self.start_and_choose_custom()
        self.panel.folder_chosen.emit(str(build))
        self.assertEqual(len(self.ctl.plan.parts), 3)
        self.assertFalse(self.panel.offset_edit.isEnabled())
        cells = self.panel.table_host.findChildren(QLabel, "partCell")
        self.assertEqual(len(cells), 12, "four columns for each of the three parts")
        saved = self.saved_settings()
        self.assertEqual((saved.custom_path, saved.custom_offset), (str(build), None))

    def test_unreadable_image_is_an_inline_error_not_a_crash(self):
        junk = self.write_bin("junk.bin", b"hello world" * 20)
        self.start_and_choose_custom(junk)
        self.assertIsNone(self.ctl.plan)
        self.assertIn("junk.bin", self.panel_text())
        self.assertTrue(self.win.toolbar.hint.text() or not self.win.toolbar.flash_btn.isEnabled())
        self.assertFalse(self.win.toolbar.flash_btn.isEnabled())
        self.rows()["COM3"].set_selected(True)
        with mock.patch.object(QMessageBox, "warning") as warn:
            self.ctl.flash_selected()
        warn.assert_called_once()
        self.assertEqual(self.backend.flash_calls, [])
        self.assertFalse(self.ctl.is_flashing)

    def test_offset_edit_reloads_the_plan_only_when_finished(self):
        self.start_and_choose_custom(self.s3_app)
        self.panel.offset_edit.setText("0x2")                      # keystrokes: nothing applied, nothing saved
        self.panel.offset_edit.setText("0x20000")
        self.assertEqual(self.ctl.plan.parts[0].offset, 0x10000)
        self.assertEqual(self.saved_settings().custom_offset, 0x10000)
        self.panel.offset_edit.editingFinished.emit()
        self.assertEqual(self.ctl.plan.parts[0].offset, 0x20000)
        self.assertEqual(self.saved_settings().custom_offset, 0x20000)

    def test_rows_are_marked_incompatible_and_cannot_be_selected(self):
        self.start_and_choose_custom(self.s3_app)
        com3, com4 = self.rows()["COM3"], self.rows()["COM4"]
        self.assertTrue(com3.incompatible)
        self.assertEqual(self.status_of("COM3"), "Incompatible firmware")
        self.assertFalse(com3.checkbox.isEnabled())
        self.assertIn("ESP32-S3", com3.toolTip())
        self.assertFalse(com4.incompatible)
        self.assertEqual(self.status_of("COM4"), "Ready")
        self.win.toolbar.select_all.click()
        self.assertEqual(self.win.selected_ports(), ["COM4"])
        self.assertFalse(self.win.toolbar.select_all.isEnabled(), "everything selectable is selected")
        # Back to the official image: the marker disappears
        self.panel.segmented.buttons["catalog"].click()
        self.assertFalse(com3.incompatible)
        self.assertTrue(com3.checkbox.isEnabled())
        self.assertEqual(self.status_of("COM3"), "Ready")

    def test_precheck_blocks_a_mismatched_chip_before_any_process_starts(self):
        self.start_and_choose_custom(self.s3_app)
        self.rows()["COM3"].set_selected(True)       # stale selection that bypasses the UI marker
        with mock.patch.object(QMessageBox, "warning") as warn:
            self.ctl.flash_selected()
        warn.assert_called_once()
        text = warn.call_args.args[2]
        self.assertIn("COM3", text)
        self.assertIn("ESP32-S3", text)
        self.assertIn("Nothing was written", text)
        self.assertFalse(self.ctl.is_flashing)
        self.assertEqual(self.backend.flash_calls, [])
        self.assertEqual(self.ctl._threads, [])
        self.assertRegex(self.win.console.view.toPlainText(), r"ERROR\s+COM3\s+This firmware is for ESP32-S3")

    def test_precheck_lists_problems_for_every_port(self):
        self.backend.add("COM5", chip=DetectionResult("esp32s3", mac="34:85:18:00:00:09", flash_size=1 * MB))
        big = self.write_bin("big.bin", build_image(9, app=True, payload=2 * MB))
        self.start_and_choose_custom(big)
        self.rows()["COM3"].set_selected(True)
        self.rows()["COM5"].set_selected(True)
        with mock.patch.object(QMessageBox, "warning") as warn:
            self.ctl.flash_selected()
        text = warn.call_args.args[2]
        self.assertIn("COM3:", text)
        self.assertIn("COM5:", text)
        self.assertIn("beyond the board's 1 MB", text)
        self.assertEqual(self.backend.flash_calls, [])

    def test_compatible_custom_job_passes_the_plan_and_options(self):
        self.start_and_choose_custom(self.s3_app)
        self.panel.baud_select.setCurrentIndex(self.panel.baud_select.findData(921600))
        self.panel.erase_check.checkbox.click()                    # erase off
        self.rows()["COM4"].set_selected(True)
        self.ctl.flash_selected()
        self.assertTrue(wait_until(lambda: not self.ctl.is_flashing, 15000))
        self.wait_idle()
        self.assertEqual(self.status_of("COM4"), "Done")
        kwargs = self.backend.flash_kwargs["COM4"]
        self.assertEqual((kwargs["baud"], kwargs["erase"]), (921600, False))
        self.assertIs(kwargs["plan_provider"]("esp32s3", print), self.ctl.plan)
        self.assertIn("s3app.bin", self.win.console.view.toPlainText())

    def test_previous_firmware_is_reloaded_and_revalidated_on_start(self):
        settings_mod.save(settings_mod.Settings(firmware_source="custom", custom_path=self.s3_app,
                                                custom_offset=0x20000), self.settings_file)
        second = SecondController(self)
        self.assertEqual(second.win.firmware_panel.source(), "custom")
        self.assertEqual(second.ctl.plan.parts[0].offset, 0x20000)
        self.assertEqual(second.win.firmware_panel.offset_edit.text(), "0x20000")

    def test_missing_previous_file_shows_a_hint(self):
        gone = os.path.join(self.tmp.name, "gone.bin")
        settings_mod.save(settings_mod.Settings(firmware_source="custom", custom_path=gone), self.settings_file)
        second = SecondController(self)
        self.assertIsNone(second.ctl.plan)
        self.assertIn("gone.bin", second.win.firmware_panel.custom_meta.text())

    def test_a_file_changed_after_selection_is_refused(self):
        self.start_and_choose_custom(self.s3_app)
        Path(self.s3_app).write_bytes(build_image(9, app=True, payload=999))
        self.assertTrue(firmware_source.verify_plan_files(self.ctl.plan))
        self.rows()["COM4"].set_selected(True)
        with mock.patch.object(QMessageBox, "warning") as warn:
            self.ctl.flash_selected()
        self.assertIn("changed after it was selected", warn.call_args.args[2])
        self.assertEqual(self.backend.flash_calls, [])


class CatalogAndBackupTest(ControllerTestCase):
    def run_job(self, ports):
        for port in ports:
            self.rows()[port].set_selected(True)
        self.ctl.flash_selected()
        self.assertTrue(wait_until(lambda: not self.ctl.is_flashing, 15000))
        self.wait_idle()

    def test_catalog_job_passes_catalog_plan_and_saved_baud(self):
        self.backend.add("COM3", chip=DetectionResult("esp32", mac="a4:cf:12:00:00:01"))
        self.ctl.start()
        self.wait_idle()
        fake_plan = object()
        with mock.patch.object(controller_mod.firmware_source, "catalog_plan", return_value=fake_plan) as cp:
            self.run_job(["COM3"])
            kwargs = self.backend.flash_kwargs["COM3"]
            self.assertIs(kwargs["plan_provider"]("esp32", print), fake_plan)
        cp.assert_called_once_with("esp32", print)
        self.assertEqual(kwargs["baud"], 115200)
        self.assertNotIn("backup_path", kwargs)

    def test_backup_asks_for_a_folder_and_names_files_safely(self):
        self.backend.add("COM3", chip=DetectionResult("esp32", mac="a4:cf:12:00:00:01"))
        self.backend.add("COM4", chip="esp32c3")
        self.ctl.start()
        self.wait_idle()
        self.win.firmware_panel.backup_check.checkbox.click()
        self.assertTrue(self.saved_settings().backup_before_flash)
        folder = self.tmp.name
        with mock.patch.object(QFileDialog, "getExistingDirectory", return_value=folder) as ask:
            self.run_job(["COM3", "COM4"])
        ask.assert_called_once()
        path3 = self.backend.flash_kwargs["COM3"]["backup_path"]
        path4 = self.backend.flash_kwargs["COM4"]["backup_path"]
        self.assertEqual(os.path.dirname(path3), folder)
        self.assertRegex(os.path.basename(path3), r"^COM3_esp32_a4cf12000001_\d{8}-\d{6}\.bin$")
        self.assertRegex(os.path.basename(path4), r"^COM4_esp32c3_nomac_\d{8}-\d{6}\.bin$")
        self.assertEqual(self.rows()["COM3"].stages.stages, ["backup", "erase", "write", "verify", "done"])

    def test_backup_folder_dialog_cancelled_starts_nothing(self):
        self.backend.add("COM3")
        self.ctl.start()
        self.wait_idle()
        self.win.firmware_panel.backup_check.checkbox.click()
        self.rows()["COM3"].set_selected(True)
        with mock.patch.object(QFileDialog, "getExistingDirectory", return_value=""):
            self.ctl.flash_selected()
        self.assertFalse(self.ctl.is_flashing)
        self.assertEqual(self.backend.flash_calls, [])
        self.assertEqual(self.win.toasts.toasts[-1].title, "Backup cancelled")

    def test_backup_file_name_is_sanitised(self):
        name = controller_mod.backup_file_name("/dev/ttyUSB0", "esp32", "aa:bb:cc:dd:ee:ff", "20260101-101010")
        self.assertEqual(name, "dev_ttyUSB0_esp32_aabbccddeeff_20260101-101010.bin")
        self.assertEqual(controller_mod.backup_file_name("COM3", None, "", "t"), "COM3_unknown_nomac_t.bin")
        weird = controller_mod.backup_file_name("COM3", "es p/32", "", "t")
        self.assertNotIn("/", weird)
        self.assertNotIn(" ", weird)


class ReportExportTest(ControllerTestCase):
    def run_two_boards(self):
        self.backend.add("COM3", chip=DetectionResult("esp32", mac="a4:cf:12:00:00:01", flash_size=4 * MB))
        self.backend.add("COM4", chip=DetectionResult("esp32c3", mac="60:55:f9:00:00:02"))
        self.backend.outcomes["COM4"] = False
        self.ctl.start()
        self.assertTrue(wait_until(lambda: len(self.ctl.chip_cache) == 2))
        self.wait_idle()
        self.win.toolbar.select_all.click()
        self.ctl.flash_selected()
        self.assertTrue(wait_until(lambda: not self.ctl.is_flashing, 15000))
        self.wait_idle()

    def test_report_and_summary_after_a_job(self):
        self.assertFalse(self.win.console.report_btn.isEnabled())
        self.run_two_boards()
        self.assertTrue(self.win.console.report_btn.isEnabled())
        summary = self.win.toasts.toasts[-1]
        self.assertEqual(summary.title, "Job finished")
        self.assertIn("1 succeeded, 1 failed", summary.text)
        self.assertEqual(summary.tone, "error")

        target = os.path.join(self.tmp.name, "report.csv")
        with mock.patch.object(QFileDialog, "getSaveFileName", return_value=(target, "")) as ask:
            self.win.console.report_btn.click()
        self.assertRegex(os.path.basename(ask.call_args.args[2]), r"^flashnode_report_\d{8}_\d{6}\.csv$")
        with open(target, encoding="utf-8-sig", newline="") as fh:
            rows = list(csv.DictReader(fh))
        self.assertEqual([r["port"] for r in rows], ["COM3", "COM4"])
        by_port = {r["port"]: r for r in rows}
        self.assertEqual(by_port["COM3"]["result"], "Success")
        self.assertEqual(by_port["COM3"]["chip"], "ESP32")
        self.assertEqual(by_port["COM3"]["mac"], "a4:cf:12:00:00:01")
        self.assertEqual(by_port["COM3"]["baud"], "115200")
        self.assertEqual(by_port["COM4"]["result"], "Failed")
        self.assertIn("Flash write failed", by_port["COM4"]["error"])
        self.assertTrue(by_port["COM3"]["timestamp"])
        self.assertEqual(self.win.toasts.toasts[-1].title, "Report exported")

    def test_report_records_the_plan_used(self):
        self.backend.add("COM4", chip=DetectionResult("esp32s3", mac="34:85:18:00:00:02", flash_size=8 * MB))
        self.ctl.start()
        self.wait_idle()
        path = self.write_bin("s3.bin", build_image(9, app=True))
        self.win.firmware_panel.segmented.buttons["custom"].click()
        self.win.firmware_panel.bin_chosen.emit(path)
        self.rows()["COM4"].set_selected(True)
        self.ctl.flash_selected()
        self.assertTrue(wait_until(lambda: not self.ctl.is_flashing, 15000))
        self.wait_idle()
        record = self.ctl._records[0]
        self.assertEqual((record.firmware_name, record.offset_summary, record.result),
                         ("s3.bin", "0x10000", "Success"))
        self.assertEqual(record.firmware_sha256, self.ctl.plan.sha256)

    def test_log_export_writes_the_console_as_plain_text(self):
        self.run_two_boards()
        target = os.path.join(self.tmp.name, "console.txt")
        with mock.patch.object(QFileDialog, "getSaveFileName", return_value=(target, "")) as ask:
            self.win.console.export_btn.click()
        self.assertRegex(os.path.basename(ask.call_args.args[2]), r"^flashnode_log_\d{8}_\d{6}\.txt$")
        text = Path(target).read_text(encoding="utf-8")
        self.assertIn("Job finished: 1 succeeded, 1 failed", text)
        self.assertIn("COM4", text)
        self.assertNotIn("\xa0", text)

    def test_cancelled_save_dialog_writes_nothing(self):
        self.run_two_boards()
        with mock.patch.object(QFileDialog, "getSaveFileName", return_value=("", "")):
            self.ctl.export_report()
            self.ctl.export_log()
        self.assertEqual([p for p in os.listdir(self.tmp.name) if p.endswith((".csv", ".txt"))], [])

    def test_unwritable_target_is_reported_in_a_toast(self):
        self.run_two_boards()
        bad = os.path.join(self.tmp.name, "no-such-folder", "r.csv")
        with mock.patch.object(QFileDialog, "getSaveFileName", return_value=(bad, "")):
            self.ctl.export_report()
        self.assertEqual(self.win.toasts.toasts[-1].title, "Export failed")


class WorkshopTest(ControllerTestCase):
    def board(self, mac, chip="esp32"):
        return DetectionResult(chip, mac=mac, flash_size=4 * MB)

    def enable(self):
        self.win.firmware_panel.workshop_check.checkbox.click()
        self.assertTrue(self.ctl.workshop_on)

    def settle(self, ms=300):
        self.assertTrue(wait_until(lambda: not self.ctl.is_flashing and not self.ctl._threads, 15000))
        process_events(ms)

    def test_boards_present_when_enabled_are_not_flashed_but_new_ones_are(self):
        self.backend.add("COM3", chip=self.board("a4:00:00:00:00:01"))
        self.ctl.start()
        self.assertTrue(wait_until(lambda: "COM3" in self.ctl.chip_cache))
        self.wait_idle()
        self.enable()
        self.assertTrue(self.win.workshop_banner.isVisibleTo(self.win))
        process_events(300)
        self.assertEqual(self.backend.flash_calls, [], "the board that was already there is left alone")

        self.backend.add("COM4", chip=self.board("a4:00:00:00:00:02"))
        self.assertTrue(wait_until(lambda: self.backend.flash_calls == ["COM4"], 10000))
        self.settle()
        self.assertEqual(self.status_of("COM4"), "Done")
        self.assertIn("automatic (workshop mode)", self.win.console.view.toPlainText())
        self.assertEqual(self.backend.flash_calls, ["COM4"])

    def test_a_board_is_never_flashed_twice_in_a_session(self):
        self.ctl.start()
        self.wait_idle()
        self.enable()
        self.backend.add("COM4", chip=self.board("a4:00:00:00:00:02"))
        self.assertTrue(wait_until(lambda: self.backend.flash_calls == ["COM4"], 10000))
        self.settle()
        # the same board (same MAC) plugged in again, on the old port and on another one
        self.backend.remove("COM4")
        self.assertTrue(wait_until(lambda: "COM4" not in self.rows(), 10000))
        self.backend.add("COM4", chip=self.board("a4:00:00:00:00:02"))
        self.backend.add("COM8", chip=self.board("a4:00:00:00:00:02"))
        self.assertTrue(wait_until(lambda: {"COM4", "COM8"} <= set(self.ctl.chip_cache), 10000))
        self.wait_idle()
        process_events(400)
        self.assertEqual(self.backend.flash_calls, ["COM4"])
        # a different board on the same port is a new board
        self.backend.remove("COM8")
        self.backend.remove("COM4")
        self.assertTrue(wait_until(lambda: not self.rows(), 10000))
        self.backend.add("COM4", chip=self.board("a4:00:00:00:00:03"))
        self.assertTrue(wait_until(lambda: self.backend.flash_calls == ["COM4", "COM4"], 10000))
        self.settle()

    def test_boards_that_become_ready_during_a_job_wait_for_the_next_one(self):
        self.backend.add("COM3", chip=self.board("a4:00:00:00:00:01"))
        self.backend.release.clear()
        self.ctl.start()
        self.assertTrue(wait_until(lambda: "COM3" in self.ctl.chip_cache))
        self.wait_idle()
        self.enable()
        self.rows()["COM3"].set_selected(True)
        self.ctl.flash_selected()                                  # a manual job on the board that was there
        self.assertTrue(wait_until(lambda: self.backend.flash_calls == ["COM3"]))
        # while it runs, another board is identified (the scanner is paused, so feed the controller directly)
        self.backend.add("COM4", chip=self.board("a4:00:00:00:00:02"))
        self.ctl.last_ports = {"COM3", "COM4"}
        self.ctl._on_chip_identified("COM4", self.board("a4:00:00:00:00:02"))
        self.assertEqual(self.ctl._workshop_queue, ["COM4"])
        self.assertEqual(self.backend.flash_calls, ["COM3"], "no second job while one is running")
        self.backend.release.set()
        self.assertTrue(wait_until(lambda: self.backend.flash_calls == ["COM3", "COM4"], 15000))
        self.settle()
        self.assertEqual(self.ctl._workshop_queue, [])

    def test_only_boards_that_fit_the_custom_firmware_are_flashed(self):
        self.ctl.start()
        self.wait_idle()
        path = self.write_bin("s3.bin", build_image(9, app=True))
        self.win.firmware_panel.segmented.buttons["custom"].click()
        self.win.firmware_panel.bin_chosen.emit(path)
        self.enable()
        self.backend.add("COM5", chip=self.board("a4:00:00:00:00:05", "esp32"))
        self.backend.add("COM6", chip=self.board("a4:00:00:00:00:06", "esp32s3"))
        self.assertTrue(wait_until(lambda: self.backend.flash_calls == ["COM6"], 10000))
        self.settle()
        self.assertEqual(self.status_of("COM5"), "Incompatible firmware")

    def test_banner_turns_the_mode_off_and_it_is_saved(self):
        self.ctl.start()
        self.wait_idle()
        self.enable()
        self.assertFalse(self.saved_settings().workshop_mode)   # session-only, never persisted
        self.assertEqual(self.win.workshop_banner.label.text(),
                         "Workshop mode — new boards are flashed automatically")
        self.win.workshop_banner.off_btn.click()
        self.assertFalse(self.ctl.workshop_on)
        self.assertFalse(self.win.workshop_banner.isVisibleTo(self.win))
        self.assertFalse(self.win.firmware_panel.workshop())
        self.assertFalse(self.saved_settings().workshop_mode)
        self.backend.add("COM4", chip=self.board("a4:00:00:00:00:02"))
        self.assertTrue(wait_until(lambda: "COM4" in self.ctl.chip_cache, 10000))
        self.wait_idle()
        process_events(300)
        self.assertEqual(self.backend.flash_calls, [])

    def test_a_saved_mode_is_not_restored_at_start_up(self):
        # Erasing boards without a click must be a decision made in this session.
        settings_mod.save(settings_mod.Settings(workshop_mode=True), self.settings_file)
        self.backend.add("COM3", chip=self.board("a4:00:00:00:00:01"))
        second = SecondController(self)
        self.assertFalse(second.ctl.workshop_on)
        self.assertFalse(second.win.firmware_panel.workshop())
        self.assertFalse(self.saved_settings().workshop_mode)
        second.ctl.timer.setInterval(100)
        second.ctl.start()
        self.assertTrue(wait_until(lambda: "COM3" in second.ctl.chip_cache, 10000))
        self.backend.add("COM4", chip=self.board("a4:00:00:00:00:02"))
        self.assertTrue(wait_until(lambda: "COM4" in second.ctl.chip_cache, 10000))
        process_events(300)
        self.assertEqual(self.backend.flash_calls, [])


class SettingsPersistenceTest(ControllerTestCase):
    def test_every_change_is_saved(self):
        panel = self.win.firmware_panel
        panel.baud_select.setCurrentIndex(panel.baud_select.findData(460800))
        self.assertEqual(self.saved_settings().baud, 460800)
        panel.erase_check.checkbox.click()
        self.assertFalse(self.saved_settings().erase_before_write)
        panel.backup_check.checkbox.click()
        self.assertTrue(self.saved_settings().backup_before_flash)
        panel.segmented.buttons["custom"].click()
        self.assertEqual(self.saved_settings().firmware_source, "custom")
        self.win.top_bar.theme_btn.click()
        self.assertEqual(self.saved_settings().theme, "light")

    def test_settings_are_restored_by_a_new_controller(self):
        settings_mod.save(settings_mod.Settings(baud=921600, erase_before_write=False, backup_before_flash=True,
                                                firmware_source="custom", theme="light"), self.settings_file)
        second = SecondController(self)
        panel = second.win.firmware_panel
        self.assertEqual((panel.baud(), panel.erase(), panel.backup(), panel.source()),
                         (921600, False, True, "custom"))
        self.assertEqual(theme.current_mode(), "light")
        self.assertEqual(second.win.top_bar.theme_btn.toolTip(), "Switch to dark theme")

    def test_a_corrupt_settings_file_falls_back_to_defaults(self):
        Path(self.settings_file).write_text("{not json", encoding="utf-8")
        second = SecondController(self)
        self.assertEqual((second.win.firmware_panel.baud(), second.win.firmware_panel.source()),
                         (115200, "catalog"))

    def test_theme_toggle_regenerates_the_stylesheet(self):
        app = qapp()
        dark_sheet = app.styleSheet()
        self.assertIn(theme.DARK_PALETTE["BG"], dark_sheet)
        self.win.top_bar.theme_btn.click()
        light_sheet = app.styleSheet()
        self.assertNotEqual(light_sheet, dark_sheet)
        self.assertIn(theme.LIGHT_PALETTE["BG"], light_sheet)
        self.assertNotIn(theme.DARK_PALETTE["BG"], light_sheet)
        self.assertEqual(theme.current_mode(), "light")
        self.assertEqual(self.win.top_bar.theme_btn.toolTip(), "Switch to dark theme")
        self.win.top_bar.theme_btn.click()
        self.assertEqual(app.styleSheet(), dark_sheet)


if __name__ == "__main__":
    unittest.main()
