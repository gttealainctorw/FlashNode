"""Background workers (run inside QThreads) that wrap the blocking backend calls.

Workers never touch widgets: every result crosses to the UI thread through
signals (queued connections), including those emitted from the flash pool
threads.

Connect these signals to methods of QObjects that live in the UI thread (the
controller, the window). PySide6 gives plain callables (lambdas, functions) the
*sender's* thread affinity, so signals emitted from the pool threads would be
queued to the busy worker thread and never delivered.
"""

import threading
from concurrent.futures import ThreadPoolExecutor

from PySide6.QtCore import QObject, Signal

from app.config import FLASH_MAX_PARALLEL
from app.detect_chip import detect_chip
from app.flasher import flash

# Status strings understood by the device row (see app/ui/device_list.py)
STATUS_QUEUED = "Queued"
STATUS_CONNECTING = "Connecting"
STATUS_BACKING_UP = "Backing up"
STATUS_ERASING = "Erasing"
STATUS_WRITING = "Writing"          # connected for the write, before the first percentage
STATUS_DONE = "Done"
STATUS_ERROR = "Error"
STATUS_CANCELLED = "Cancelled"


class DetectWorker(QObject):
    """Identify the chip on each port (one at a time)."""

    identified = Signal(str, object)       # port, DetectionResult (chip, MAC, flash size, ...)
    detected = Signal(str, str)            # port, chip id (kept for simple listeners)
    failed = Signal(str, str, str)         # port, error kind, detail
    finished = Signal()

    def __init__(self, ports):
        super().__init__()
        self.ports = ports

    def run(self):
        for port in self.ports:
            try:
                result = detect_chip(port)
            except Exception as exc:   # detect_chip() should never raise; report if it does
                self.failed.emit(port, "INTERNAL", str(exc))
                continue
            if result.ok:
                self.identified.emit(port, result)
                self.detected.emit(port, result.chip)
            else:
                self.failed.emit(port, result.error or "FATAL", result.detail)
        self.finished.emit()


class FlashWorker(QObject):
    """Flash the given ports, up to FLASH_MAX_PARALLEL at a time.

    Only the options that were given reach ``flash()`` (it has its own defaults):
    ``plan_provider`` (catalog or custom firmware), ``baud``, ``erase``,
    ``backup_paths`` (port -> file) and ``cancel`` (a shared threading.Event; once
    set, boards that have not finished end as "Cancelled").
    """

    progress_device = Signal(str, int)   # port, percent
    status_device = Signal(str, str)     # port, status text
    progress = Signal(int)
    log = Signal(str)
    plan_resolved = Signal(str, object)  # port, FirmwarePlan actually used (for the job report)
    finished = Signal()

    def __init__(self, ports, *, plan_provider=None, baud: int | None = None, erase: bool = True,
                 backup_paths: dict[str, str] | None = None, cancel: threading.Event | None = None):
        super().__init__()
        self.ports = ports
        self.plan_provider = plan_provider
        self.baud = baud
        self.erase = erase
        self.backup_paths = backup_paths or {}
        self.cancel = cancel

    def _is_cancelled(self) -> bool:
        return self.cancel is not None and self.cancel.is_set()

    def _flash_options(self, port: str) -> dict:
        options: dict = {}
        if self.plan_provider is not None:
            def provider(chip, log_cb):
                plan = self.plan_provider(chip, log_cb)
                if plan is not None:
                    self.plan_resolved.emit(port, plan)
                return plan
            options["plan_provider"] = provider
        if self.baud:
            options["baud"] = self.baud
        if self.erase is not True:
            options["erase"] = self.erase
        if self.backup_paths.get(port):
            options["backup_path"] = self.backup_paths[port]
        if self.cancel is not None:
            options["cancel"] = self.cancel
        return options

    def run(self):
        if not self.ports:
            self.finished.emit()
            return

        def flash_one(port):
            cancelled_seen = False

            def log_handler(text):
                nonlocal cancelled_seen
                if "[PROGRESS]" in text:
                    try:
                        pct = int(text.split("[PROGRESS]")[1].strip())
                    except ValueError:
                        return
                    self.progress_device.emit(port, pct)
                    self.status_device.emit(port, f"Flashing {pct}%")
                    return

                if text.startswith("[DL]"):
                    # Firmware download progress: reflect it in the device status only.
                    try:
                        pct = int(text.split("[DL]")[1].strip().split("%")[0])
                    except ValueError:
                        return
                    self.status_device.emit(port, f"Downloading {pct}%")
                    return

                if text.startswith("Writing at"):
                    return   # already represented by the progress bar

                if text.startswith("[INFO] Backing up flash"):
                    self.status_device.emit(port, STATUS_BACKING_UP)
                elif text.startswith("[INFO] Erasing flash"):
                    self.status_device.emit(port, STATUS_ERASING)
                elif text.startswith("[INFO] Writing firmware"):
                    self.status_device.emit(port, STATUS_WRITING)
                elif text.startswith("[ERROR] Cancelled by user"):
                    cancelled_seen = True

                # Everything else the backend says goes to the console, tagged by port.
                self.log.emit(f"[{port}] {text}")

            if self._is_cancelled():          # the job was stopped before this board's turn
                self.log.emit(f"[{port}] [WARN] Skipped: the job was cancelled")
                self.status_device.emit(port, STATUS_CANCELLED)
                return

            try:
                self.status_device.emit(port, STATUS_CONNECTING)
                success = flash(port, log_handler, **self._flash_options(port))
            except Exception as exc:   # flash() reports its own errors; this is a safety net
                self.log.emit(f"[{port}] [FATAL ERROR] {exc}")
                success = False

            if success:
                self.progress_device.emit(port, 100)
                self.status_device.emit(port, STATUS_DONE)
                self.log.emit(f"[{port}] [OK] Flash completed")
            elif cancelled_seen or self._is_cancelled():
                self.status_device.emit(port, STATUS_CANCELLED)
                self.log.emit(f"[{port}] [WARN] Flash cancelled; flash this board again before using it")
            else:
                self.status_device.emit(port, STATUS_ERROR)
                self.log.emit(f"[{port}] [ERROR] Flash failed")

        with ThreadPoolExecutor(max_workers=FLASH_MAX_PARALLEL) as executor:
            executor.map(flash_one, self.ports)

        self.finished.emit()
