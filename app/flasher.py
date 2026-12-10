"""Serial port enumeration and the flashing sequence
(detect → firmware → backup → erase → write).

All esptool work goes through the bundled helper (``app.toolchain``); progress
reaches the caller as ``[PROGRESS] <pct>`` lines. Status lines the UI maps:
``[INFO] Backing up flash``, ``[INFO] Erasing flash`` and ``[INFO] Writing firmware``.
"""

import os
import re
import threading
from typing import Callable

from app import chips, firmware_source, ports, toolchain
from app.detect_chip import detect_chip
from app.esptool_helper import MARKER_CHIP, MARKER_ERROR, MARKER_PROGRESS
from app.firmware import download_fw
from app.firmware_source import FirmwarePlan

SAFE_BAUD = 115200
_CONNECTION_ERRORS = ("NO_RESPONSE", "SERIAL")
_WRITING_AT_RE = re.compile(r"^Writing at (0x[0-9a-fA-F]+)")


def detect_ports():
    """Serial ports as dicts (device, description, hwid, vid, pid, serial_number, manufacturer)."""
    return ports.list_ports()


def _forward(log_cb):
    """Translate helper marker lines into the log protocol; pass everything else through."""
    def handler(line: str) -> None:
        if line.startswith(MARKER_PROGRESS + " "):
            log_cb(f"[PROGRESS] {line.split(' ', 1)[1].strip()}")
        elif line.startswith(MARKER_ERROR + " "):
            kind, _, message = line[len(MARKER_ERROR):].strip().partition(" ")
            log_cb(f"[ERROR] {message.strip() or kind}")
        elif line.startswith(MARKER_CHIP + " "):
            return
        else:
            log_cb(line)
    return handler


def _run(args: list[str], log_cb, cancel: threading.Event | None = None) -> toolchain.HelperResult:
    extra = {"cancel": cancel} if cancel is not None else {}
    return toolchain.run_helper(["run", *args], _forward(log_cb), **extra)


def _esptool_args(chip: str, port: str, baud: int | None, command: list[str]) -> list[str]:
    baud_args = ["--baud", str(baud)] if baud else []
    return ["--chip", chip, "--port", port, *baud_args, *command]


def _run_with_fallback(chip, port, baud, command, log_cb, cancel):
    """Run one esptool command; after a connection failure at a fast baud rate retry once at 115200.

    Returns ``(result, baud_used)``.
    """
    result = _run(_esptool_args(chip, port, baud, command), log_cb, cancel)
    if (not result.ok and baud and baud > SAFE_BAUD and result.error_kind in _CONNECTION_ERRORS
            and not (cancel is not None and cancel.is_set())):
        log_cb(f"[WARN] Connection failed at {baud} baud; retrying at {SAFE_BAUD}.")
        baud = SAFE_BAUD
        result = _run(_esptool_args(chip, port, baud, command), log_cb, cancel)
    return result, baud


def _backup(chip, port, baud, backup_path, log_cb, cancel) -> tuple[bool, int | None]:
    """Read the whole flash into ``backup_path`` (via a .part file). Returns (ok, baud_used)."""
    log_cb(f"[INFO] Backing up flash on {port} to {backup_path}...")
    folder = os.path.dirname(os.path.abspath(backup_path))
    if not os.path.isdir(folder):
        log_cb(f"[ERROR] Backup folder does not exist: {folder}")
        return False, baud
    part = backup_path + ".part"
    result, baud = _run_with_fallback(chip, port, baud, ["read-flash", "0", "all", part], log_cb, cancel)
    try:
        if result.ok and os.path.getsize(part) > 0:
            os.replace(part, backup_path)
            log_cb(f"[OK] Backup saved: {backup_path}")
            return True, baud
    except OSError:
        pass
    try:
        os.remove(part)
    except OSError:
        pass
    if result.error_kind != "CANCELLED":
        reason = result.error_message or "no data was read"
        log_cb(f"[ERROR] Backup failed: {reason}. The board was not modified.")
    return False, baud


def _write_progress(parts: list[tuple[str, str]], log_cb):
    """Turn esptool's per-file write percentages into one job percentage.

    esptool restarts ``[PROGRESS]`` at 0 for every file it writes. Its progress lines
    ("Writing at 0x00011000 ...") tell which file is being written, so each percentage is
    mapped onto that part's share of the total size. Single-part writes pass through.
    """
    if len(parts) < 2:
        return log_cb
    ordered = sorted(((int(offset, 16), path) for offset, path in parts), key=lambda item: item[0])
    offsets = [offset for offset, _ in ordered]
    sizes = []
    for _, path in ordered:
        try:
            sizes.append(max(1, os.path.getsize(path)))
        except OSError:
            sizes.append(1)
    total = sum(sizes)
    current = {"index": 0, "reported": -1}

    def handler(line: str) -> None:
        match = _WRITING_AT_RE.match(line)
        if match:
            address = int(match.group(1), 16)
            current["index"] = max((i for i, off in enumerate(offsets) if off <= address), default=0)
        elif line.startswith("[PROGRESS] "):
            try:
                pct = int(line.split(" ", 1)[1])
            except ValueError:
                pct = None
            if pct is not None:
                i = current["index"]
                overall = int((sum(sizes[:i]) + sizes[i] * min(max(pct, 0), 100) / 100) * 100 // total)
                if overall == current["reported"]:
                    return
                current["reported"] = overall
                line = f"[PROGRESS] {overall}"
        log_cb(line)
    return handler


def _catalog_parts(chip: str, info: chips.Chip, log_cb) -> list[tuple[str, str]] | None:
    """Default flow: the official MicroPython image as ``[(offset, path)]``."""
    fw = download_fw(chip, log_cb)
    if not fw:
        log_cb(f"[ERROR] Firmware unavailable for {chip}.")
        return None
    return [(f"{info.firmware_offset:#x}", str(fw))]


def _plan_parts(plan: FirmwarePlan | None, chip: str, flash_size: int | None, erase: bool,
                log_cb) -> list[tuple[str, str]] | None:
    """Validate a plan against the detected board; None (after logging why) when it must not be flashed."""
    if plan is None:
        log_cb(f"[ERROR] Firmware unavailable for {chip}.")
        return None
    problems = firmware_source.validate_plan(plan, chip, flash_size)
    problems += firmware_source.verify_plan_files(plan)
    if problems:
        for problem in problems:
            log_cb(f"[ERROR] {problem}")
        log_cb("[ERROR] Firmware rejected; the board was not touched.")
        return None
    for warning in firmware_source.plan_warnings(plan, chip, flash_size, erase):
        log_cb(f"[WARN] {warning}")
    log_cb(f"[INFO] Firmware: {plan.name} ({plan.total_size} bytes, SHA-256 {plan.sha256[:16]}..., "
           f"{plan.verification})")
    return [(f"{p.offset:#x}", p.path) for p in plan.parts]


def flash(port, log_cb, *, plan_provider: Callable | None = None, baud: int | None = None,
          erase: bool = True, backup_path: str | None = None,
          cancel: threading.Event | None = None) -> bool:
    """Flash one board; returns True on success. Never raises.

    Without options this flashes the official MicroPython image. ``plan_provider(chip_id, log_cb)``
    returns a :class:`FirmwarePlan` (catalog or custom); it is validated against the detected chip and
    flash size before anything is written. ``baud`` selects the write speed (falls back to 115200 when
    the fast connection fails), ``backup_path`` saves the whole flash first and aborts if that fails,
    and ``cancel`` stops the job between (and during) steps.
    """
    def cancelled() -> bool:
        if cancel is not None and cancel.is_set():
            log_cb("[ERROR] Cancelled by user")
            return True
        return False

    def failed(result, what: str) -> bool:
        """Log a failed helper step; False so callers can ``return failed(...)``."""
        if result.error_kind == "CANCELLED":
            log_cb("[ERROR] Cancelled by user")
            log_cb("[WARN] The board may be left half-written; flash it again.")
        else:
            log_cb(f"[ERROR] {what} failed: {result.error_message}".rstrip(": "))
        return False

    try:
        if not ports.is_valid_port(port):
            log_cb(f"[ERROR] {ports.invalid_port_message(port)}")
            return False
        log_cb(f"[START] Flashing {port}...")
        if cancelled():
            return False

        # STEP 1: Detect chip
        log_cb(f"[INFO] Detecting chip on {port}...")
        detection = detect_chip(port, cancel=cancel) if cancel is not None else detect_chip(port)
        if not detection.ok:
            if detection.error == "CANCELLED":
                log_cb("[ERROR] Cancelled by user")
            else:
                log_cb(f"[ERROR] Could not detect chip on {port}: {detection.error_label}. {detection.detail}".rstrip())
            return False

        chip = detection.chip
        info = chips.CHIPS[chip]
        log_cb(f"[OK] Chip detected: {chip}")

        # STEP 2: Firmware
        if plan_provider is None:
            if not info.flashable:
                log_cb(f"[ERROR] {info.label} is not supported by FlashNode (no MicroPython image configured).")
                return False
            parts = _catalog_parts(chip, info, log_cb)
        else:
            parts = _plan_parts(plan_provider(chip, log_cb), chip,
                                getattr(detection, "flash_size", None), erase, log_cb)
        if not parts or cancelled():
            return False

        # STEP 3: Backup (optional; a failed backup stops the job before anything is erased)
        if backup_path:
            ok, baud = _backup(chip, port, baud, backup_path, log_cb, cancel)
            if not ok:
                return False
            if cancelled():
                return False

        # STEP 4: Erase flash
        if erase:
            log_cb(f"[INFO] Erasing flash on {port}...")
            result, baud = _run_with_fallback(chip, port, baud, ["erase-flash"], log_cb, cancel)
            if not result.ok:
                return failed(result, "Erase")
            log_cb("[OK] Flash erased.")
            if cancelled():
                return False
        else:
            log_cb("[INFO] Keeping existing flash contents (no erase).")

        # STEP 5: Write firmware
        pairs = [item for pair in parts for item in pair]
        log_cb("[INFO] Writing firmware...")
        log_cb(f"[DEBUG] esptool write-flash --chip {chip} --port {port} -z {' '.join(pairs)}")
        result, baud = _run_with_fallback(chip, port, baud, ["write-flash", "-z", *pairs],
                                          _write_progress(parts, log_cb), cancel)
        if not result.ok:
            return failed(result, "Flash write")

        log_cb(f"[✓] {port} flashed successfully ({chip})")
        return True

    except Exception as e:
        log_cb(f"[FATAL ERROR] {str(e)}")
        return False
