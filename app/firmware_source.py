"""What gets written to a board: a :class:`FirmwarePlan` of flash parts.

Plans come from the catalog (:func:`catalog_plan`), from a single ``.bin``
(:func:`load_single_bin`) or from an ESP-IDF / PlatformIO build folder
(:func:`load_build_dir`). :func:`validate_plan` is the safety gate: the flasher
refuses to touch a board when it returns any message.
"""

import hashlib
import json
import os
import re
from dataclasses import dataclass
from pathlib import Path

from app import chips, firmware
from app.firmware_image import (
    STRICT_LABELS,
    ImageError,
    ImageInfo,
    flash_size_bytes as label_to_bytes,
    suggest_offset,
    validate_part_bytes,
)

MAX_FILE_BYTES = 16 * 1024 * 1024
MAX_TOTAL_BYTES = 16 * 1024 * 1024
MAX_PARTS = 16
ALIGNMENT = 0x1000

SOURCE_CATALOG = "catalog"
SOURCE_CUSTOM = "custom"
VERIFY_PINNED = "pinned-sha256"
VERIFY_TOFU = "tofu-sha256"
VERIFY_HEADER = "header-checked"

_HEX_RE = re.compile(r"^0[xX][0-9a-fA-F]{1,8}$")
_SECTION_LABELS = {"bootloader": "bootloader", "partition-table": "partition-table", "app": "app"}


class PlanError(ImageError):
    """A firmware source cannot be turned into a plan; the message is user-facing."""


@dataclass(frozen=True)
class FlashPart:
    offset: int
    path: str
    size: int
    sha256: str
    label: str          # "image", "bootloader", "partition-table", "app", "data"


@dataclass(frozen=True)
class FirmwarePlan:
    source: str                         # "catalog" | "custom"
    name: str                           # "MicroPython v1.24.0" or file/folder name
    parts: tuple[FlashPart, ...]
    target_chip: str | None             # chip id the image declares (None if unknown)
    verification: str                   # "pinned-sha256" | "tofu-sha256" | "header-checked"
    header_flash_size: str | None = None    # flash size the image header declares ("4MB")

    @property
    def total_size(self) -> int:
        return sum(p.size for p in self.parts)

    @property
    def sha256(self) -> str:
        """SHA-256 of the file for a single part, else of the list of ``offset:hash`` lines."""
        if len(self.parts) == 1:
            return self.parts[0].sha256
        listing = "".join(f"{p.offset:#x}:{p.sha256}\n" for p in self.parts)
        return hashlib.sha256(listing.encode("ascii")).hexdigest()

    def offset_summary(self) -> str:
        return ", ".join(f"{p.offset:#x}" for p in self.parts)


def _file_part(path: Path, offset: int, label: str) -> FlashPart:
    try:
        size = path.stat().st_size
    except OSError as exc:
        raise PlanError(f"Cannot read {path.name}: {exc.strerror or exc}") from exc
    if size == 0:
        raise PlanError(f"{path.name} is empty.")
    if size > MAX_FILE_BYTES:
        raise PlanError(f"{path.name} is larger than 16 MiB.")
    if not 0 <= offset <= 0xFFFFFFFF:
        raise PlanError(f"Invalid flash offset {offset}.")
    return FlashPart(offset, str(path), size, firmware.sha256_file(path), label)


def _check(path: Path, label: str) -> ImageInfo | None:
    try:
        return validate_part_bytes(path, label)
    except PlanError:
        raise
    except ImageError as exc:
        raise PlanError(f"{path.name}: {exc}") from exc


def _chip_id(name: object) -> str | None:
    """Normalise a chip name from flasher_args.json ("esp32s3", "ESP32-S3") to our id."""
    if not isinstance(name, str):
        return None
    key = name.strip().lower().replace("-", "")
    return key if key in chips.CHIPS else None


def load_single_bin(path, offset: int | None = None, chip: str | None = None,
                    label: str | None = None) -> FirmwarePlan:
    """Plan for one ``.bin``. ``offset`` defaults to :func:`suggest_offset`; ``chip`` is the board's chip id.

    The file is checked as an ESP image unless ``label="data"`` (then ``offset`` is required).
    """
    file = Path(path)
    if label == "data":
        if offset is None:
            raise PlanError("A flash offset is required for a data file.")
        info = _check(file, "data")
    else:
        info = _check(file, "image")
        if offset is None:
            offset = suggest_offset(info, chip)
    part_label = label or ("app" if info is not None and info.is_app else "image")
    part = _file_part(file, offset, part_label)
    return FirmwarePlan(
        source=SOURCE_CUSTOM,
        name=file.name,
        parts=(part,),
        target_chip=info.chip_id_from_header if info else None,
        verification=VERIFY_HEADER,
        header_flash_size=info.flash_size_from_header if info else None,
    )


def _resolve_inside(base: Path, relative: object) -> Path:
    """Resolve ``relative`` under ``base``; reject absolute paths, ``..`` escapes and non-files."""
    if not isinstance(relative, str) or not relative.strip():
        raise PlanError("flasher_args.json contains an empty file name.")
    if (os.path.isabs(relative) or relative.startswith(("/", "\\")) or re.match(r"^[A-Za-z]:", relative)):
        raise PlanError(f"Absolute path not allowed in flasher_args.json: {relative}")
    resolved = (base / relative).resolve()
    if not resolved.is_relative_to(base):
        raise PlanError(f"File outside the build folder: {relative}")
    if not resolved.is_file():
        raise PlanError(f"Missing file listed in flasher_args.json: {relative}")
    return resolved


def _section_labels(args: dict) -> dict[str, str]:
    """Map file path (as written in flash_files) -> label, from the bootloader/app/partition-table sections."""
    labels = {}
    for section, label in _SECTION_LABELS.items():
        entry = args.get(section)
        if isinstance(entry, dict) and isinstance(entry.get("file"), str):
            labels[entry["file"]] = label
    return labels


def _guess_label(relative: str, path: Path, known: dict[str, str]) -> str:
    if relative in known:
        return known[relative]
    name = path.name.lower()
    if "bootloader" in name:
        return "bootloader"
    if "partition" in name:
        return "partition-table"
    try:
        with open(path, "rb") as fh:
            return "app" if fh.read(1) == b"\xE9" else "data"
    except OSError:
        return "data"


def load_build_dir(path) -> FirmwarePlan:
    """Plan from an ESP-IDF / PlatformIO build folder (reads ``flasher_args.json``)."""
    base = Path(path).resolve()
    args_file = base / "flasher_args.json"
    if not args_file.is_file() and (base / "build" / "flasher_args.json").is_file():
        base = base / "build"
        args_file = base / "flasher_args.json"
    if not args_file.is_file():
        raise PlanError("flasher_args.json not found in that folder.")
    try:
        args = json.loads(args_file.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise PlanError(f"flasher_args.json is not valid JSON: {exc}") from exc
    flash_files = args.get("flash_files") if isinstance(args, dict) else None
    if not isinstance(flash_files, dict) or not flash_files:
        raise PlanError("flasher_args.json has no flash_files.")
    if len(flash_files) > MAX_PARTS:
        raise PlanError(f"Too many parts ({len(flash_files)}, maximum {MAX_PARTS}).")

    known = _section_labels(args)
    parts: list[FlashPart] = []
    seen_chips: set[str] = set()
    flash_sizes: list[str] = []
    for offset_text, relative in flash_files.items():
        if not isinstance(offset_text, str) or not _HEX_RE.match(offset_text.strip()):
            raise PlanError(f"Invalid flash offset in flasher_args.json: {offset_text!r}")
        file = _resolve_inside(base, relative)
        label = _guess_label(relative, file, known)
        info = _check(file, label)
        if info is not None:
            if info.chip_id_from_header:
                seen_chips.add(info.chip_id_from_header)
            if info.flash_size_from_header:
                flash_sizes.append(info.flash_size_from_header)
        parts.append(_file_part(file, int(offset_text.strip(), 16), label))

    declared = _chip_id((args.get("extra_esptool_args") or {}).get("chip"))
    if declared:
        seen_chips.add(declared)
    if len(seen_chips) > 1:
        raise PlanError("The build targets more than one chip: " + ", ".join(sorted(seen_chips)))

    parts.sort(key=lambda p: p.offset)
    return FirmwarePlan(
        source=SOURCE_CUSTOM,
        name=base.parent.name if base.name == "build" else base.name,
        parts=tuple(parts),
        target_chip=next(iter(seen_chips), None),
        verification=VERIFY_HEADER,
        header_flash_size=flash_sizes[0] if flash_sizes else None,
    )


def catalog_plan(chip_id: str, log_cb=None) -> FirmwarePlan | None:
    """Download (or reuse) the official MicroPython image for ``chip_id``; None on failure."""
    image = firmware.catalog_image(chip_id)
    entry = chips.CHIPS.get(chip_id)
    if image is None or entry is None or entry.firmware_offset is None:
        return None
    path = firmware.download_fw(chip_id, log_cb)
    if not path:
        return None
    part = _file_part(Path(path), entry.firmware_offset, "image")
    if image.sha256 and part.sha256 != image.sha256:
        # The file changed between download_fw's check and this read: never flash it.
        if log_cb:
            log_cb("[ERROR] Cached firmware changed after verification; discarded.")
        return None
    return FirmwarePlan(
        source=SOURCE_CATALOG,
        name=f"MicroPython {image.version}",
        parts=(part,),
        target_chip=chip_id,
        verification=firmware.fw_verification(chip_id),
    )


def verify_plan_files(plan: FirmwarePlan) -> list[str]:
    """Re-check on disk that every part still has the size and SHA-256 recorded in the plan."""
    errors = []
    for part in plan.parts:
        name = os.path.basename(part.path)
        try:
            if os.path.getsize(part.path) != part.size or firmware.sha256_file(part.path) != part.sha256:
                errors.append(f"{name} changed after it was selected; select it again.")
        except OSError:
            errors.append(f"{name} can no longer be read.")
    return errors


def validate_plan(plan: FirmwarePlan, chip: str, flash_size_bytes: int | None) -> list[str]:
    """Blocking problems for flashing ``plan`` on a board of type ``chip`` (empty list = OK)."""
    errors: list[str] = []
    if not plan.parts:
        return ["Nothing to flash: the firmware has no parts."]
    if len(plan.parts) > MAX_PARTS:
        errors.append(f"Too many parts ({len(plan.parts)}, maximum {MAX_PARTS}).")

    strict = any(p.label in STRICT_LABELS for p in plan.parts)
    if plan.target_chip and plan.target_chip != chip:
        errors.append(f"This firmware is for {chips.chip_label(plan.target_chip)} "
                      f"but the board is an {chips.chip_label(chip)}.")
    elif plan.target_chip is None and strict:
        errors.append("Cannot tell which chip this firmware is for (unknown chip id in the image header).")

    total = 0
    for part in plan.parts:
        name = os.path.basename(part.path)
        total += part.size
        if part.size <= 0:
            errors.append(f"{name} is empty.")
        if part.size > MAX_FILE_BYTES:
            errors.append(f"{name} is larger than 16 MiB.")
        if part.offset < 0 or part.offset % ALIGNMENT:
            errors.append(f"{name}: offset {part.offset:#x} is not aligned to 4 KiB.")
        if flash_size_bytes and part.offset + part.size > flash_size_bytes:
            errors.append(f"{name} ends at {part.offset + part.size:#x}, beyond the board's "
                          f"{flash_size_bytes // (1024 * 1024)} MB of flash.")
    if total > MAX_TOTAL_BYTES:
        errors.append("The firmware is larger than 16 MiB in total.")

    ordered = sorted(plan.parts, key=lambda p: p.offset)
    for prev, nxt in zip(ordered, ordered[1:]):
        if prev.offset + prev.size > nxt.offset:
            errors.append(f"{os.path.basename(prev.path)} overlaps {os.path.basename(nxt.path)}.")
    return errors


def plan_warnings(plan: FirmwarePlan, chip: str, flash_size_bytes: int | None, erase: bool = True) -> list[str]:
    """Non-blocking remarks about a plan that already passed :func:`validate_plan`."""
    warnings: list[str] = []
    board_label = None
    if flash_size_bytes and flash_size_bytes % (1024 * 1024) == 0:
        board_label = f"{flash_size_bytes // (1024 * 1024)}MB"
    if plan.header_flash_size and board_label and plan.header_flash_size != board_label:
        warnings.append(f"The image header declares {plan.header_flash_size} flash but the board has {board_label}.")

    entry = chips.CHIPS.get(chip)
    if entry:
        for part in plan.parts:
            if part.label == "bootloader" and part.offset != entry.bootloader_offset:
                warnings.append(f"Bootloader at {part.offset:#x}; {entry.label} normally boots from "
                                f"{entry.bootloader_offset:#x}.")
        boot = entry.bootloader_offset
        has_boot = any(p.label in ("bootloader", "image") and p.offset <= boot < p.offset + p.size
                       for p in plan.parts)
        if erase and not has_boot:
            warnings.append("This firmware has no bootloader; after erasing, the board will not boot "
                            "unless the firmware includes it.")
    return warnings
