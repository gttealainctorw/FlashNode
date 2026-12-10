"""Application controller: connects the UI to the backend.

Owns the runtime state (known chips and board details, scan timer, flashing
flag, the selected firmware, workshop mode) and the worker threads. Ports are
scanned every SCAN_INTERVAL_MS, unknown chips are identified in the background,
and flashing pauses the scanner until the job completes. Preferences are loaded
at start-up and saved whenever the user changes one.
"""

import os
import re
import threading
import time
from datetime import datetime

from PySide6.QtCore import QObject, QStandardPaths, QThread, QTimer
from PySide6.QtWidgets import QFileDialog, QMessageBox

from app import firmware, firmware_source, report, toolchain
from app import settings as settings_mod
from app.chips import CHIPS, chip_label
from app.config import RESCAN_AFTER_FLASH_MS, SCAN_INTERVAL_MS, UNKNOWN_CHIP_RETRY_S
from app.detect_chip import ERROR_LABELS
from app.firmware import FIRMWARE_URLS
from app.firmware_image import ImageError
from app.flasher import detect_ports
from app.ui.boardinfo import format_flash_size
from app.updater import check_update, get_local_version, update_check_enabled
from app.workers import (
    STATUS_CANCELLED, STATUS_DONE, STATUS_ERROR, STATUS_QUEUED, DetectWorker, FlashWorker,
)

SHUTDOWN_WAIT_MS = 3000
_ERROR_LINE_RE = re.compile(r"^\[(?P<port>[^\]]+)\]\s*\[(?:ERROR|FATAL ERROR)\]\s*(?P<message>.*)$")
_GENERIC_ERRORS = {"Flash failed"}          # the worker's own summary line says nothing useful


def port_sort_key(info: dict) -> tuple:
    """Natural order for port names: COM3 < COM5 < COM11, /dev/ttyUSB0 < /dev/ttyUSB1."""
    return tuple(int(part) if part.isdigit() else part.lower()
                 for part in re.split(r"(\d+)", info["device"]))


def firmware_label() -> str:
    """Human-readable firmware description derived from the configured URLs."""
    url = FIRMWARE_URLS.get("esp32", "")
    match = re.search(r"-v(\d+\.\d+\.\d+)\.bin$", url)
    return f"MicroPython v{match.group(1)}" if match else "MicroPython"


def backup_file_name(port: str, chip: str | None, mac: str, stamp: str) -> str:
    """``<port>_<chip>_<mac>_<timestamp>.bin`` with every character outside ``A-Za-z0-9._-`` replaced."""
    raw = f"{port}_{chip or 'unknown'}_{mac.replace(':', '') or 'nomac'}_{stamp}.bin"
    return re.sub(r"[^A-Za-z0-9._-]+", "_", raw).lstrip("._") or "backup.bin"


class AppController(QObject):
    def __init__(self, win, parent=None, settings_path=None):
        super().__init__(parent)
        self.win = win
        self.settings_path = settings_path       # None = the default per-user file
        self.settings = settings_mod.load(settings_path)

        self.chip_cache: dict[str, str] = {}
        self.board_info: dict[str, object] = {}       # port -> DetectionResult
        self.port_meta: dict[str, dict] = {}          # port -> dict from detect_ports()
        self.failed_ports: dict[str, float] = {}      # port -> time of the last failed identification
        self.detecting = False
        self.last_ports: set[str] | None = None       # None forces the first rebuild
        self.is_flashing = False
        self._closing = False
        self._threads: list[tuple[QThread, QObject]] = []

        # Selected custom firmware (None until one is loaded successfully)
        self.plan: firmware_source.FirmwarePlan | None = None
        self.plan_errors: list[str] = []
        self._custom_is_dir = False

        # Per-job bookkeeping for the overall progress, the summary and the report
        self._cancel = threading.Event()
        self._job_ports: list[str] = []
        self._job_progress: dict[str, int] = {}
        self._job_results: dict[str, str] = {}
        self._job_plans: dict[str, firmware_source.FirmwarePlan] = {}
        self._job_errors: dict[str, str] = {}
        self._job_baud: int = 0
        self._job_started = ""
        self._records: list[report.JobRecord] = []
        self._backup_dir = ""
        self._export_dir = ""

        # Workshop mode
        self.workshop_on = False
        self._workshop_baseline_ports: set[str] = set()
        self._workshop_baseline_pending = False       # enabled before the first scan finished
        self._workshop_done: set[str] = set()         # board keys never flashed again this session
        self._workshop_queue: list[str] = []

        self.timer = QTimer(self)
        self.timer.timeout.connect(self.auto_detect)

        win.flash_requested.connect(self.flash_selected)
        win.stop_requested.connect(self.stop_job)
        win.rescan_requested.connect(self.rescan)
        win.theme_toggle_requested.connect(self.toggle_theme)
        win.export_report_requested.connect(self.export_report)
        win.export_log_requested.connect(self.export_log)
        panel = win.firmware_panel
        panel.source_changed.connect(self._on_source_changed)
        panel.bin_chosen.connect(self._on_bin_chosen)
        panel.folder_chosen.connect(self._on_folder_chosen)
        panel.offset_edited.connect(self._on_offset_edited)
        panel.baud_changed.connect(self._on_baud_changed)
        panel.erase_toggled.connect(self._on_erase_toggled)
        panel.backup_toggled.connect(self._on_backup_toggled)
        panel.workshop_toggled.connect(self._on_workshop_toggled)
        panel.hash_copied.connect(self._on_hash_copied)
        win.workshop_banner.off_requested.connect(self._on_workshop_banner_off)

        self._apply_settings()

    # -- preferences --------------------------------------------------------

    def _apply_settings(self) -> None:
        """Show the saved preferences in the window (nothing is written back)."""
        s = self.settings
        self.win.apply_theme_mode(s.theme)
        panel = self.win.firmware_panel
        panel.set_catalog(firmware_label(), self._catalog_entries())
        # Workshop mode erases boards without a click, so it never survives a restart:
        # it has to be switched on again, on purpose, in every session.
        if s.workshop_mode:
            s.workshop_mode = False
            self._save_settings()
        panel.load_options(source=s.firmware_source, baud=s.baud, erase=s.erase_before_write,
                           backup=s.backup_before_flash, workshop=False)
        self._restore_custom()
        self.win.set_firmware_mode(s.firmware_source == "custom")
        self._update_blocker()

    def _save_settings(self) -> None:
        settings_mod.save(self.settings, self.settings_path)

    @staticmethod
    def _catalog_entries() -> list[tuple[str, str]]:
        order = sorted(firmware.CATALOG, key=lambda chip: chip_label(chip))
        return [(chip_label(chip), firmware.fw_verification(chip)) for chip in order]

    @property
    def custom_selected(self) -> bool:
        return self.settings.firmware_source == "custom"

    def toggle_theme(self) -> None:
        mode = "light" if self.settings.theme == "dark" else "dark"
        self.settings.theme = self.win.apply_theme_mode(mode)
        self._save_settings()

    def _on_baud_changed(self, baud: int) -> None:
        self.settings.baud = baud
        self._save_settings()

    def _on_erase_toggled(self, on: bool) -> None:
        self.settings.erase_before_write = on
        self._save_settings()
        self._show_plan()           # the "no bootloader" warning depends on erasing

    def _on_backup_toggled(self, on: bool) -> None:
        self.settings.backup_before_flash = on
        self._save_settings()

    def _on_source_changed(self, source: str) -> None:
        self.settings.firmware_source = source
        self._save_settings()
        self._firmware_selection_changed()
        if source == "custom" and self.plan is None:
            self.win.set_activity("Choose the custom firmware to flash", "neutral")

    # -- lifecycle --------------------------------------------------------

    def start(self) -> None:
        self.win.status_bar.set_versions(get_local_version(), firmware_label())
        self.win.set_activity("Scanning for devices…")
        self.auto_detect()
        self.timer.start(SCAN_INTERVAL_MS)
        if update_check_enabled():
            threading.Thread(target=self._check_updates_bg, daemon=True).start()

    def _check_updates_bg(self) -> None:
        has_update, version = check_update()     # never raises
        if has_update:
            QTimer.singleShot(0, lambda: self._announce_update(version))

    def _announce_update(self, version: str) -> None:
        self.win.console.append(f"[UPDATE] Version {version} is available")
        self.win.status_bar.set_update_available(version)

    def request_close(self) -> bool:
        """Called from the window's closeEvent. Returns True when closing may proceed."""
        if self.is_flashing:
            answer = QMessageBox.question(
                self.win, "Flashing in progress",
                "A flash job is still running. Closing now will interrupt it and the "
                "affected devices will need to be flashed again.\n\nClose anyway?",
                QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
                QMessageBox.StandardButton.No,
            )
            if answer != QMessageBox.StandardButton.Yes:
                return False
        self.shutdown()
        return True

    def shutdown(self) -> None:
        """Stop scanning, cancel the running job, kill helper processes and wait for worker threads."""
        self._closing = True
        self._cancel.set()
        self.timer.stop()
        toolchain.terminate_all()
        for thread, _worker in list(self._threads):
            thread.quit()
            thread.wait(SHUTDOWN_WAIT_MS)
        self._threads.clear()

    # -- threads ----------------------------------------------------------

    def _run_in_thread(self, worker: QObject) -> None:
        """Move `worker` to a fresh QThread, run it, and release both when done."""
        thread = QThread(self)
        worker.moveToThread(thread)
        entry = (thread, worker)
        self._threads.append(entry)

        def release():
            worker.deleteLater()
            if entry in self._threads:
                self._threads.remove(entry)

        worker.finished.connect(thread.quit)
        thread.finished.connect(release)
        thread.started.connect(worker.run)
        thread.start()

    # -- device discovery -------------------------------------------------

    def _rebuild_ui(self, ports: list[dict]) -> None:
        self.win.set_devices(ports, self.chip_cache, self.board_info)
        self._refresh_compat()
        self._update_idle_activity(len(ports))

    def _update_idle_activity(self, count: int | None = None) -> None:
        """Status-bar text while no job runs: how many devices can be flashed."""
        if self.is_flashing:
            return
        present = self.last_ports or set()
        if count is None:
            count = len(present)
        if count == 0:
            self.win.set_activity("Waiting for devices", "neutral")
            return
        ready = sum(1 for port in present if self._is_ready(port))
        noun = "device" if count == 1 else "devices"
        if ready == count:
            self.win.set_activity(f"{count} {noun} ready to flash", "success")
        else:
            self.win.set_activity(f"{ready} of {count} {noun} ready to flash",
                                  "success" if ready else "neutral")

    def auto_detect(self) -> None:
        if self.is_flashing or self._closing:
            return

        try:
            ports = sorted(detect_ports(), key=port_sort_key)
        except Exception as exc:   # enumeration failure must not stop the scanner
            self.win.console.append(f"[WARN] Could not enumerate serial ports: {exc}")
            return
        current_ports = {p["device"] for p in ports}
        self.port_meta = {p["device"]: p for p in ports}

        if self._workshop_baseline_pending:
            # Workshop mode was already on at start-up: boards plugged in now are not "new".
            self._workshop_baseline_pending = False
            self._workshop_baseline_ports = set(current_ports)

        if current_ports != self.last_ports:
            self.last_ports = current_ports

            for cached in list(self.chip_cache.keys()):
                if cached not in current_ports:
                    del self.chip_cache[cached]
            for gone in [p for p in self.board_info if p not in current_ports]:
                del self.board_info[gone]
            for failed in list(self.failed_ports.keys()):
                if failed not in current_ports:
                    del self.failed_ports[failed]
            self._workshop_baseline_ports &= current_ports      # a replugged port is a new board
            self._workshop_queue = [p for p in self._workshop_queue if p in current_ports]

            self._rebuild_ui(ports)

        now = time.monotonic()
        unknown_ports = [
            p["device"] for p in ports
            if p["device"] not in self.chip_cache
            and now - self.failed_ports.get(p["device"], -1e9) >= UNKNOWN_CHIP_RETRY_S
        ]

        if unknown_ports and not self.detecting:
            self.detecting = True

            worker = DetectWorker(unknown_ports)
            worker.identified.connect(self._on_chip_identified)
            worker.failed.connect(self._on_chip_failed)
            worker.finished.connect(self._on_detect_finished)
            self._run_in_thread(worker)

    def _on_chip_identified(self, port: str, result) -> None:
        chip = result.chip
        self.chip_cache[port] = chip
        self.board_info[port] = result
        self.failed_ports.pop(port, None)
        self.win.set_device_chip(port, chip)
        self.win.set_device_info(port, result)
        size = format_flash_size(result.flash_size)
        details = [part for part in (result.mac.upper(), size) if part]
        line = f"[{port}] [INFO] Identified as {chip_label(chip)}"
        if details:
            line += " (" + ", ".join(details) + ")"
        self.win.console.append(line)
        self.win.show_toast(" · ".join(part for part in (port, chip_label(chip), size) if part),
                            "info", "Board connected")
        self._refresh_compat(port)
        self._update_idle_activity()
        self._workshop_consider(port)

    def _on_chip_failed(self, port: str, kind: str, detail: str) -> None:
        self.failed_ports[port] = time.monotonic()
        label = ERROR_LABELS.get(kind, "Failed")
        self.win.set_device_chip_error(port, label, detail)
        message = f"[{port}] [WARN] {label}"
        if detail:
            message += f" — {detail}"
        self.win.console.append(message)
        self._update_idle_activity()

    def _on_detect_finished(self) -> None:
        self.detecting = False

    def rescan(self) -> None:
        """Manual rescan: forget known chips and failures so everything is identified again."""
        if self.is_flashing:
            return
        self.chip_cache.clear()
        self.board_info.clear()
        self.failed_ports.clear()
        self.last_ports = None
        self.win.reset_job_states()
        self.win.console.append("[INFO] Rescanning devices…")
        self.auto_detect()

    # -- custom firmware ----------------------------------------------------

    def _restore_custom(self) -> None:
        """Reload the firmware used last time, if it is still there (and validate it again)."""
        path = self.settings.custom_path
        if not path:
            self.win.firmware_panel.clear_custom()
            return
        if not os.path.exists(path):
            self.win.firmware_panel.clear_custom(f"Previous firmware not found: {os.path.basename(path)}")
            return
        self._load_custom(path, offset=self.settings.custom_offset, persist=False)

    def _on_bin_chosen(self, path: str) -> None:
        self._load_custom(path, offset=None)

    def _on_folder_chosen(self, path: str) -> None:
        self._load_custom(path, offset=None)

    def _on_offset_edited(self, offset: int) -> None:
        if self.plan is not None and not self._custom_is_dir and self.settings.custom_path:
            self._load_custom(self.settings.custom_path, offset=offset)

    def _load_custom(self, path: str, offset: int | None, persist: bool = True) -> None:
        """Read and validate `path` (a .bin or a build folder); the outcome is shown inline."""
        panel = self.win.firmware_panel
        is_dir = os.path.isdir(path)
        try:
            plan = (firmware_source.load_build_dir(path) if is_dir
                    else firmware_source.load_single_bin(path, offset=offset))
        except (ImageError, OSError) as exc:
            self.plan = None
            self.plan_errors = []
            self._custom_is_dir = is_dir
            panel.set_custom_error(str(exc))
            self.win.console.append(f"[ERROR] Custom firmware rejected: {exc}")
            self.win.show_toast(str(exc), "error", "Cannot use this firmware")
        else:
            self.plan = plan
            self._custom_is_dir = is_dir
            self.win.console.append(
                f"[INFO] Custom firmware loaded: {plan.name} ({plan.total_size} bytes, "
                f"SHA-256 {plan.sha256[:16]}…, offsets {plan.offset_summary()})")
            self._show_plan()
        if persist:
            self.settings.custom_path = path
            self.settings.custom_offset = (None if is_dir or self.plan is None
                                           else self.plan.parts[0].offset)
            self._save_settings()
        self._firmware_selection_changed()

    def _show_plan(self) -> None:
        """Refresh the summary card for the loaded plan (also after the erase option changes)."""
        plan = self.plan
        if plan is None:
            return
        errors = firmware_source.validate_plan(plan, plan.target_chip or "", None)
        warnings = (firmware_source.plan_warnings(plan, plan.target_chip, None,
                                                  self.settings.erase_before_write)
                    if plan.target_chip else [])
        self.plan_errors = errors
        self.win.firmware_panel.set_custom_plan(plan, errors, warnings,
                                                offset_editable=not self._custom_is_dir)

    def _firmware_selection_changed(self) -> None:
        """The firmware or its mode changed: update rows, the Flash button and workshop candidates."""
        self.win.set_firmware_mode(self.custom_selected)
        self._refresh_compat()
        self._update_blocker()
        self._update_idle_activity()
        for port in sorted(self.last_ports or ()):
            self._workshop_consider(port)

    def _compat_reason(self, port: str) -> str | None:
        """Why the loaded custom firmware cannot go on this board; None when it fits (or is not applicable)."""
        if not self.custom_selected or self.plan is None:
            return None
        chip = self.chip_cache.get(port)
        if not chip:
            return None
        info = self.board_info.get(port)
        problems = firmware_source.validate_plan(self.plan, chip, getattr(info, "flash_size", None))
        return problems[0] if problems else None

    def _refresh_compat(self, port: str | None = None) -> None:
        ports = [port] if port else list(self.win.device_list.rows)
        for name in ports:
            self.win.set_device_compat(name, self._compat_reason(name))

    def _update_blocker(self) -> None:
        reason = ""
        if self.custom_selected:
            if self.plan is None:
                reason = "Choose a firmware file or build folder"
            elif self.plan_errors:
                reason = "Fix the firmware problems shown above"
        self.win.set_flash_blocker(reason)

    def _is_ready(self, port: str) -> bool:
        """Identified and able to take the selected firmware."""
        chip = self.chip_cache.get(port)
        if not chip:
            return False
        if self.custom_selected:
            return (self.plan is not None and not self.plan_errors
                    and self._compat_reason(port) is None)
        entry = CHIPS.get(chip)
        return bool(entry and entry.flashable)

    def _precheck(self, ports: list[str]) -> dict[str, list[str]]:
        """Problems per port for the custom firmware, from the cached detection (before any process starts)."""
        problems: dict[str, list[str]] = {}
        file_problems = firmware_source.verify_plan_files(self.plan)
        for port in ports:
            chip = self.chip_cache.get(port)
            if not chip:
                problems[port] = ["The chip has not been identified yet."]
                continue
            info = self.board_info.get(port)
            found = firmware_source.validate_plan(self.plan, chip, getattr(info, "flash_size", None))
            found += file_problems
            if found:
                problems[port] = found
        return problems

    def _on_hash_copied(self) -> None:
        self.win.show_toast("The firmware SHA-256 is on the clipboard.", "success", "Copied")

    # -- flashing ---------------------------------------------------------

    def flash_selected(self) -> None:
        if self.is_flashing:
            return
        selected = self.win.selected_ports()

        if not selected:
            QMessageBox.warning(self.win, "No selection", "Select at least one device to flash.")
            return
        self._start_job(selected, auto=False)

    def _start_job(self, ports: list[str], auto: bool) -> bool:
        """Validate and launch a flash job for `ports`. Returns False when it was not started."""
        s = self.settings
        if self.custom_selected:
            if self.plan is None:
                self._refuse("Choose a custom firmware (a .bin file or a build folder) before flashing.", auto)
                return False
            problems = self._precheck(ports)
            if problems:
                self._refuse(self._precheck_text(problems), auto, problems)
                return False
            custom_plan = self.plan
            provider = lambda chip, log_cb: custom_plan     # noqa: E731 (the flasher re-validates it)
        else:
            provider = firmware_source.catalog_plan

        backup_paths = self._ask_backup_paths(ports, auto) if s.backup_before_flash else {}
        if backup_paths is None:
            return False                                   # no folder chosen: nothing started

        self.is_flashing = True
        self.timer.stop()
        self._cancel = threading.Event()

        self._job_ports = list(ports)
        self._job_progress = {port: 0 for port in ports}
        self._job_results = {}
        self._job_plans = {}
        self._job_errors = {}
        self._job_baud = s.baud
        self._job_started = datetime.now().replace(microsecond=0).isoformat(sep=" ")

        self.win.set_job_options(ports, bool(backup_paths), s.erase_before_write)
        for port in ports:
            self.win.set_device_progress(port, 0)
            self.win.set_device_status(port, STATUS_QUEUED)

        self.win.set_flashing(True)
        self.win.set_overall_progress(0)
        self._update_job_activity()
        noun = "device" if len(ports) == 1 else "devices"
        what = self.plan.name if self.custom_selected and self.plan else firmware_label()
        self.win.console.append(
            f"[START] Flashing {len(ports)} {noun}: {', '.join(ports)}"
            f" · {what} · {s.baud} baud{'' if s.erase_before_write else ' · keeping existing flash'}"
            f"{' · automatic (workshop mode)' if auto else ''}")

        worker = FlashWorker(ports, plan_provider=provider, baud=s.baud, erase=s.erase_before_write,
                             backup_paths=backup_paths, cancel=self._cancel)
        worker.progress_device.connect(self._on_device_progress)
        worker.status_device.connect(self._on_device_status)
        worker.progress.connect(self.win.set_overall_progress)
        worker.log.connect(self._on_job_log)
        worker.plan_resolved.connect(self._on_plan_resolved)
        worker.finished.connect(self._on_flash_finished)
        self._run_in_thread(worker)
        return True

    @staticmethod
    def _precheck_text(problems: dict[str, list[str]]) -> str:
        lines = ["This firmware cannot be flashed to the selected devices:", ""]
        for port, found in problems.items():
            lines.append(f"{port}:")
            lines += [f"  • {problem}" for problem in found]
        lines += ["", "Nothing was written."]
        return "\n".join(lines)

    def _refuse(self, text: str, auto: bool, problems: dict[str, list[str]] | None = None) -> None:
        """A job that must not start: explain it (dialog for a manual job; console + toast when automatic)."""
        for port, found in (problems or {}).items():
            for problem in found:
                self.win.console.append(f"[{port}] [ERROR] {problem}")
        if not problems:
            self.win.console.append(f"[ERROR] {text}")
        self.win.show_toast("Nothing was written to the boards.", "error", "Flash not started")
        if not auto:
            QMessageBox.warning(self.win, "Custom firmware not flashed", text)

    def _ask_backup_paths(self, ports: list[str], auto: bool) -> dict[str, str] | None:
        """One backup file per port in a folder the user picks (once per job; workshop reuses it)."""
        folder = self._backup_dir if (auto and self._backup_dir and os.path.isdir(self._backup_dir)) else ""
        if not folder:
            folder = QFileDialog.getExistingDirectory(
                self.win, "Choose a folder for the flash backups", self._backup_dir or self._default_dir())
            if not folder:
                self.win.show_toast("The job was not started because no backup folder was chosen.",
                                    "warning", "Backup cancelled")
                return None
        self._backup_dir = folder
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        paths = {}
        for port in ports:
            info = self.board_info.get(port)
            name = backup_file_name(port, self.chip_cache.get(port), getattr(info, "mac", ""), stamp)
            paths[port] = os.path.join(folder, name)
        return paths

    def stop_job(self) -> None:
        """Cancel the running job: helpers are stopped and unfinished boards end as Cancelled."""
        if not self.is_flashing or self._cancel.is_set():
            return
        self._cancel.set()
        self._workshop_queue.clear()
        self.win.set_stopping()
        self.win.set_activity("Stopping…", "warning")
        self.win.console.append("[WARN] Stop requested: cancelling the job…")

    def _overall_progress(self) -> int:
        """Mean progress over the job; finished devices (ok or failed) count as complete."""
        if not self._job_ports:
            return 0
        total = 0
        for port in self._job_ports:
            if port in self._job_results:
                total += 100
            else:
                total += self._job_progress.get(port, 0)
        return min(100, total // len(self._job_ports))

    def _job_counts(self) -> tuple[int, int, int]:
        """(succeeded, failed, cancelled) among the finished boards of the job."""
        results = list(self._job_results.values())
        return (results.count(STATUS_DONE), results.count(STATUS_ERROR), results.count(STATUS_CANCELLED))

    def _update_job_activity(self) -> None:
        done, failed, cancelled = self._job_counts()
        total = len(self._job_ports)
        parts = [f"Flashing {total} device{'s' if total != 1 else ''}…"]
        if done or failed or cancelled:
            parts.append(f"{done + failed + cancelled}/{total} finished")
        if failed:
            parts.append(f"{failed} failed")
        if cancelled:
            parts.append(f"{cancelled} cancelled")
        self.win.set_activity(" · ".join(parts), "error" if failed else "primary")

    def _on_device_progress(self, port: str, value: int) -> None:
        self.win.set_device_progress(port, value)
        if port in self._job_progress:
            self._job_progress[port] = max(self._job_progress[port], value)
            self.win.set_overall_progress(self._overall_progress())

    def _on_device_status(self, port: str, text: str) -> None:
        self.win.set_device_status(port, text)
        if text in (STATUS_DONE, STATUS_ERROR, STATUS_CANCELLED) and port in self._job_progress:
            self._job_results[port] = text
            self.win.set_overall_progress(self._overall_progress())
            self._update_job_activity()

    def _on_job_log(self, text: str) -> None:
        """Console line from a worker; remembers each board's last meaningful error for the report."""
        self.win.console.append(text)
        match = _ERROR_LINE_RE.match(text)
        if match and match.group("message") not in _GENERIC_ERRORS:
            self._job_errors[match.group("port")] = match.group("message")

    def _on_plan_resolved(self, port: str, plan) -> None:
        self._job_plans[port] = plan

    def _on_flash_finished(self) -> None:
        self.is_flashing = False
        was_stopped = self._cancel.is_set() and not self._closing

        if was_stopped:       # safety net: rows that never reported a final status
            for port in self._job_ports:
                if port not in self._job_results:
                    self._job_results[port] = STATUS_CANCELLED
                    self.win.set_device_status(port, STATUS_CANCELLED)

        ok, failed, cancelled = self._job_counts()
        failed = len(self._job_ports) - ok - cancelled       # silent leftovers count as failed
        summary = f"{ok} succeeded, {failed} failed" + (f", {cancelled} cancelled" if cancelled else "")
        if cancelled:
            self.win.set_activity(f"Stopped · {summary}", "error" if failed else "neutral")
        elif failed == 0:
            self.win.set_activity(f"Completed · {ok} flashed successfully", "success")
        else:
            self.win.set_activity(f"Completed · {summary}", "error")
        self.win.console.append(f"[INFO] Job finished: {summary}")

        self._append_records()
        if not self._closing:
            tone = "error" if failed else ("warning" if cancelled else "success")
            self.win.show_toast(summary[0].upper() + summary[1:] + ".", tone, "Job finished")

        self.win.set_overall_progress(None)
        self.win.set_flashing(False)

        if not self._closing:
            QTimer.singleShot(RESCAN_AFTER_FLASH_MS, self.auto_detect)
            self.timer.start(SCAN_INTERVAL_MS)
            QTimer.singleShot(0, self._workshop_pump)

    # -- reports ----------------------------------------------------------

    def _append_records(self) -> None:
        """Add one record per board of the job that just ended (the report spans the whole session)."""
        for port in self._job_ports:
            result = self._job_results.get(port, STATUS_ERROR)
            info = self.board_info.get(port)
            plan = self._job_plans.get(port) or (self.plan if self.custom_selected else None)
            chip = self.chip_cache.get(port)
            self._records.append(report.JobRecord(
                timestamp=self._job_started,
                port=port,
                chip=chip_label(chip) if chip else "",
                mac=getattr(info, "mac", "") or "",
                firmware_name=plan.name if plan else firmware_label(),
                firmware_sha256=plan.sha256 if plan else "",
                offset_summary=plan.offset_summary() if plan else "",
                baud=self._job_baud,
                result={STATUS_DONE: "Success", STATUS_CANCELLED: "Cancelled"}.get(result, "Failed"),
                error=self._job_errors.get(port, "") if result != STATUS_DONE else "",
            ))
        self.win.set_report_available(bool(self._records))

    def _default_dir(self) -> str:
        return (self._export_dir or QStandardPaths.writableLocation(QStandardPaths.StandardLocation.DocumentsLocation)
                or os.path.expanduser("~"))

    def _ask_save_path(self, title: str, name: str, name_filter: str, suffix: str) -> str:
        start = os.path.join(self._default_dir(), name)
        path, _ = QFileDialog.getSaveFileName(self.win, title, start, name_filter)
        if not path:
            return ""
        if not os.path.splitext(path)[1]:
            path += suffix
        self._export_dir = os.path.dirname(path)
        return path

    def export_report(self) -> None:
        """Save the CSV job report (one row per board flashed in this session)."""
        if not self._records:
            self.win.show_toast("Flash something first; the report lists every board of this session.",
                                "info", "Nothing to export")
            return
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        path = self._ask_save_path("Export job report", f"flashnode_report_{stamp}.csv",
                                   "CSV files (*.csv);;All files (*)", ".csv")
        if not path:
            return
        try:
            report.write_csv(self._records, path)
        except OSError as exc:
            self.win.show_toast(f"Could not save the report: {exc.strerror or exc}", "error", "Export failed")
            return
        self.win.console.append(f"[INFO] Report saved: {path}")
        self.win.show_toast(os.path.basename(path), "success", "Report exported")

    def export_log(self) -> None:
        """Save the console contents as a text file."""
        lines = self.win.console.view.plain_lines()
        if not lines:
            self.win.show_toast("The console is empty.", "info", "Nothing to export")
            return
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        path = self._ask_save_path("Export log", f"flashnode_log_{stamp}.txt",
                                   "Text files (*.txt);;All files (*)", ".txt")
        if not path:
            return
        try:
            report.write_log(lines, path)
        except OSError as exc:
            self.win.show_toast(f"Could not save the log: {exc.strerror or exc}", "error", "Export failed")
            return
        self.win.show_toast(os.path.basename(path), "success", "Log exported")

    # -- workshop mode ------------------------------------------------------

    def _board_key(self, port: str) -> str:
        """Identity of a physical board: its MAC when known, else port + USB serial number."""
        info = self.board_info.get(port)
        mac = getattr(info, "mac", "")
        if mac:
            return f"mac:{mac}"
        return f"port:{port}|{self.port_meta.get(port, {}).get('serial_number') or ''}"

    def _on_workshop_toggled(self, on: bool) -> None:
        self._set_workshop(on)

    def _on_workshop_banner_off(self) -> None:
        self._set_workshop(False)

    def _set_workshop(self, on: bool, persist: bool = True) -> None:
        if on == self.workshop_on:
            return
        self.workshop_on = on
        self._workshop_queue.clear()
        self._workshop_baseline_ports = set()
        if on:
            if self.last_ports is None:
                self._workshop_baseline_pending = True       # the first scan decides what was already there
            else:
                self._workshop_baseline_ports = set(self.last_ports)
                for port in self.last_ports:                 # boards already identified are never "new"
                    if port in self.board_info:
                        self._workshop_done.add(self._board_key(port))
            self.win.show_toast("Boards you plug in from now on are flashed automatically, once each.",
                                "info", "Workshop mode on")
            self.win.console.append("[INFO] Workshop mode on: new compatible boards are flashed automatically")
        else:
            self._workshop_baseline_pending = False
            self.win.console.append("[INFO] Workshop mode off")
        self.win.firmware_panel.set_workshop_checked(on)
        self.win.set_workshop_banner(on)
        if persist and self.settings.workshop_mode:
            # Never stored as on (see _apply_settings); only clear a value left by an older version.
            self.settings.workshop_mode = False
            self._save_settings()

    def _workshop_consider(self, port: str) -> None:
        """Queue `port` for automatic flashing when it is a new, ready board."""
        if not self.workshop_on or self._closing or port not in self.chip_cache:
            return
        if port in self._workshop_baseline_ports:
            self._workshop_done.add(self._board_key(port))   # was already connected: leave it alone
            return
        if self._board_key(port) in self._workshop_done or port in self._workshop_queue:
            return
        if not self._is_ready(port):
            return
        self._workshop_queue.append(port)
        self._workshop_pump()

    def _workshop_pump(self) -> None:
        """Start a job for the queued boards unless one is running (then they wait for it to finish)."""
        if not self.workshop_on or self.is_flashing or self._closing or not self._workshop_queue:
            return
        present = self.last_ports or set()
        ports = [p for p in self._workshop_queue
                 if p in present and self._is_ready(p) and self._board_key(p) not in self._workshop_done]
        self._workshop_queue.clear()
        if not ports:
            return
        for port in ports:
            self._workshop_done.add(self._board_key(port))
        self._start_job(ports, auto=True)
