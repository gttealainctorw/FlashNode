"""Chip identification through the bundled esptool helper.

The helper reports the chip with a ``@@CHIP <name>`` marker taken directly from
esptool's ``ESPLoader.CHIP_NAME``; the name is matched *exactly* against the
table in ``app.chips``. As a fallback, the two lines esptool itself prints
("Detecting chip type... X" / "Connected to X on PORT:") are parsed with
anchored patterns. Anything else yields an explicit failure instead of a guess.
"""

import re
from dataclasses import dataclass

from app import chips, toolchain
from app.config import CHIP_DETECT_TIMEOUT_S
from app.esptool_helper import (
    MARKER_CHIP,
    MARKER_CRYSTAL,
    MARKER_DESCRIPTION,
    MARKER_FEATURES,
    MARKER_FLASH_SIZE,
    MARKER_MAC,
    MARKER_REVISION,
)
from app.ports import invalid_port_message, is_valid_port

_ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")
_DETECTING_RE = re.compile(r"^Detecting chip type\.\.\.\s+(\S+)\s*$")
_CONNECTED_RE = re.compile(r"^Connected to (\S+) on \S+:?\s*$")
_MAC_RE = re.compile(r"^[0-9a-f]{2}(:[0-9a-f]{2}){5,7}$")
_SIZE_RE = re.compile(r"^(\d+)\s*(KB|MB)$", re.IGNORECASE)

# Error kinds reported to the UI and what they mean (kept short: shown in a badge/tooltip)
ERROR_LABELS = {
    "PORT_BUSY": "Port busy",
    "PORT": "Port not found",
    "NO_RESPONSE": "No response",
    "UNKNOWN_CHIP": "Unknown chip",
    "SERIAL": "Serial error",
    "TIMEOUT": "Timed out",
    "FATAL": "Failed",
    "INTERNAL": "Tool error",
    "LAUNCH": "Tool missing",
    "CANCELLED": "Cancelled",
    "INVALID_PORT": "Invalid port",
}


@dataclass(frozen=True)
class DetectionResult:
    chip: str | None            # internal chip id ("esp32c3") or None
    error: str | None = None    # one of ERROR_LABELS' keys when chip is None
    detail: str = ""            # diagnostic text for the console
    mac: str = ""               # "aa:bb:cc:dd:ee:ff" (lower case) or ""
    flash_size: int | None = None   # bytes
    revision: str = ""          # "v3.1"
    features: tuple[str, ...] = ()
    crystal: str = ""           # "40MHz"
    description: str = ""       # esptool's chip description, e.g. "ESP32-D0WD-V3 (revision v3.1)"

    @property
    def ok(self) -> bool:
        return self.chip is not None

    @property
    def error_label(self) -> str:
        return ERROR_LABELS.get(self.error or "", "Failed")


def clean_line(line: str) -> str:
    return _ANSI_RE.sub("", line).strip()


def parse_chip_name(output: str) -> str | None:
    """Return esptool's chip name from helper output, or None when absent."""
    lines = [clean_line(line) for line in output.splitlines()]
    for line in lines:
        if line.startswith(MARKER_CHIP + " "):
            return line[len(MARKER_CHIP):].strip()
    for line in lines:
        match = _DETECTING_RE.match(line) or _CONNECTED_RE.match(line)
        if match:
            return match.group(1)
    return None


def parse_flash_size(text: str) -> int | None:
    """``"4MB"``/``"512KB"`` or a plain byte count -> bytes; None when not understood."""
    text = text.strip()
    if text.isdigit():
        return int(text) or None
    match = _SIZE_RE.match(text)
    if not match:
        return None
    return int(match.group(1)) * (1024 * 1024 if match.group(2).upper() == "MB" else 1024)


def parse_board_info(output: str) -> dict:
    """Optional board details from helper output, as DetectionResult keyword arguments.

    Missing or malformed markers are simply left out.
    """
    values: dict[str, str] = {}
    for line in output.splitlines():
        line = clean_line(line)
        marker, _, payload = line.partition(" ")
        if marker.startswith("@@") and payload.strip():
            values[marker] = payload.strip()

    info: dict = {}
    mac = values.get(MARKER_MAC, "").lower()
    if _MAC_RE.match(mac):
        info["mac"] = mac
    size = parse_flash_size(values.get(MARKER_FLASH_SIZE, ""))
    if size:
        info["flash_size"] = size
    if MARKER_REVISION in values:
        info["revision"] = values[MARKER_REVISION]
    features = tuple(f.strip() for f in values.get(MARKER_FEATURES, "").split(",") if f.strip())
    if features:
        info["features"] = features
    if MARKER_CRYSTAL in values:
        info["crystal"] = values[MARKER_CRYSTAL]
    if MARKER_DESCRIPTION in values:
        info["description"] = values[MARKER_DESCRIPTION]
    return info


def classify(output: str, result: toolchain.HelperResult | None = None) -> DetectionResult:
    """Turn helper output (and its exit status) into a DetectionResult."""
    name = parse_chip_name(output)
    if name is not None:
        chip = chips.chip_from_esptool_name(name)
        if chip is not None:
            return DetectionResult(chip.id, **parse_board_info(output))
        return DetectionResult(None, "UNKNOWN_CHIP", f"esptool reported unrecognised chip '{name}'")

    if result is not None and result.error_kind:
        return DetectionResult(None, result.error_kind, result.error_message)
    if result is not None and result.returncode != 0:
        return DetectionResult(None, "FATAL", f"helper exited with code {result.returncode}")
    return DetectionResult(None, "UNKNOWN_CHIP", "no chip identification in output")


def detect_chip(port: str, timeout: float = CHIP_DETECT_TIMEOUT_S, cancel=None) -> DetectionResult:
    """Identify the chip on ``port``. Never raises."""
    if not is_valid_port(port):
        return DetectionResult(None, "INVALID_PORT", invalid_port_message(port))
    lines: list[str] = []
    try:
        extra = {"cancel": cancel} if cancel is not None else {}
        result = toolchain.run_helper(["chip-id", "--port", port], lines.append, timeout=timeout, **extra)
    except Exception as exc:  # defensive: a bug here must not kill the scan thread
        return DetectionResult(None, "INTERNAL", str(exc))
    return classify("\n".join(lines), result)
