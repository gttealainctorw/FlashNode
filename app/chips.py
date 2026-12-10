"""Known Espressif chips: identity, esptool naming and flash layout.

``esptool_name`` values are the ``CHIP_NAME`` constants esptool itself reports
(``esptool.targets.CHIP_DEFS``); detection matches them exactly. Chips without a
``firmware_offset`` are recognised but cannot be flashed by this application.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class Chip:
    id: str                 # internal id, also the esptool --chip argument
    esptool_name: str       # exact name printed/returned by esptool
    label: str              # what the UI shows
    firmware_offset: int | None = None   # MicroPython image offset, None = not flashable here
    image_chip_id: int | None = None     # chip_id in the ESP image extended header (None: ESP8266)
    bootloader_offset: int = 0x0         # where the ROM loads the 2nd-stage bootloader from

    @property
    def flashable(self) -> bool:
        return self.firmware_offset is not None


# image_chip_id / bootloader_offset mirror esptool 5.2 (IMAGE_CHIP_ID, BOOTLOADER_FLASH_OFFSET);
# tests/test_chips.py compares them with the installed esptool targets.
CHIPS: dict[str, Chip] = {
    c.id: c
    for c in (
        Chip("esp32", "ESP32", "ESP32", 0x1000, 0, 0x1000),
        # MicroPython's S2 image starts with the bootloader, which the S2 ROM loads from 0x1000.
        Chip("esp32s2", "ESP32-S2", "ESP32-S2", 0x1000, 2, 0x1000),
        Chip("esp32s3", "ESP32-S3", "ESP32-S3", 0x0, 9, 0x0),
        Chip("esp32c3", "ESP32-C3", "ESP32-C3", 0x0, 5, 0x0),
        Chip("esp32c2", "ESP32-C2", "ESP32-C2", None, 12, 0x0),
        Chip("esp32c5", "ESP32-C5", "ESP32-C5", None, 23, 0x2000),
        Chip("esp32c6", "ESP32-C6", "ESP32-C6", None, 13, 0x0),
        Chip("esp32c61", "ESP32-C61", "ESP32-C61", None, 20, 0x0),
        Chip("esp32h2", "ESP32-H2", "ESP32-H2", None, 16, 0x0),
        Chip("esp32h21", "ESP32-H21", "ESP32-H21", None, 25, 0x0),
        Chip("esp32h4", "ESP32-H4", "ESP32-H4", None, 28, 0x2000),
        Chip("esp32p4", "ESP32-P4", "ESP32-P4", None, 18, 0x2000),
        Chip("esp32s31", "ESP32-S31", "ESP32-S31", None, 32, 0x2000),
        Chip("esp32e22", "ESP32-E22", "ESP32-E22", None, 31, 0x0),
        Chip("esp8266", "ESP8266", "ESP8266"),
    )
}

BY_ESPTOOL_NAME: dict[str, Chip] = {c.esptool_name: c for c in CHIPS.values()}
BY_IMAGE_CHIP_ID: dict[int, Chip] = {c.image_chip_id: c for c in CHIPS.values() if c.image_chip_id is not None}


def chip_from_esptool_name(name: str) -> Chip | None:
    """Exact (case-sensitive) lookup of an esptool chip name; None when unknown."""
    return BY_ESPTOOL_NAME.get(name.strip())


def chip_label(chip_id: str | None) -> str:
    if not chip_id:
        return ""
    chip = CHIPS.get(chip_id)
    return chip.label if chip else chip_id.upper()


def chip_from_image_id(image_chip_id: int) -> Chip | None:
    """Chip for the ``chip_id`` field of an ESP image header; None when unknown."""
    return BY_IMAGE_CHIP_ID.get(image_chip_id)
