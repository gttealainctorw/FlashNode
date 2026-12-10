/**
 * Espressif chip table: the names esptool-js reports (`ROM.CHIP_NAME`), the chip id stored in the
 * extended header of ESP images (IMAGE_CHIP_ID) and the flash offset of the second-stage bootloader.
 * Values mirror esptool 5.x and esptool-js 0.7 target files.
 */
export interface ChipInfo {
  readonly name: string;
  /** Chip id in the extended image header (absent for ESP8266, which has none). */
  readonly imageChipId?: number;
  readonly bootloaderOffset: number;
}

export const CHIPS: readonly ChipInfo[] = [
  { name: 'ESP32', imageChipId: 0, bootloaderOffset: 0x1000 },
  { name: 'ESP32-S2', imageChipId: 2, bootloaderOffset: 0x1000 },
  { name: 'ESP32-C3', imageChipId: 5, bootloaderOffset: 0x0 },
  { name: 'ESP32-S3', imageChipId: 9, bootloaderOffset: 0x0 },
  { name: 'ESP32-C2', imageChipId: 12, bootloaderOffset: 0x0 },
  { name: 'ESP32-C6', imageChipId: 13, bootloaderOffset: 0x0 },
  { name: 'ESP32-H2', imageChipId: 16, bootloaderOffset: 0x0 },
  { name: 'ESP32-P4', imageChipId: 18, bootloaderOffset: 0x2000 },
  { name: 'ESP32-C61', imageChipId: 20, bootloaderOffset: 0x0 },
  { name: 'ESP32-C5', imageChipId: 23, bootloaderOffset: 0x2000 },
  { name: 'ESP32-H21', imageChipId: 25, bootloaderOffset: 0x0 },
  { name: 'ESP32-H4', imageChipId: 28, bootloaderOffset: 0x2000 },
  { name: 'ESP32-E22', imageChipId: 31, bootloaderOffset: 0x0 },
  { name: 'ESP32-S31', imageChipId: 32, bootloaderOffset: 0x2000 },
  { name: 'ESP8266', bootloaderOffset: 0x0 },
];

export function chipByName(name: string): ChipInfo | undefined {
  return CHIPS.find((c) => c.name === name);
}

export function chipNameById(imageChipId: number): string | undefined {
  return CHIPS.find((c) => c.imageChipId === imageChipId)?.name;
}

/** What the validator needs to know about the connected board. */
export interface ChipTarget {
  readonly name: string;
  readonly imageChipId?: number;
  readonly bootloaderOffset: number;
  /** Detected flash size in bytes, when known. */
  readonly flashBytes?: number;
}

export function targetFor(name: string, flashBytes?: number, fallback?: { imageChipId?: number; bootloaderOffset?: number }): ChipTarget {
  const known = chipByName(name);
  const base: ChipTarget = {
    name,
    bootloaderOffset: known?.bootloaderOffset ?? fallback?.bootloaderOffset ?? 0,
  };
  const imageChipId = known ? known.imageChipId : fallback?.imageChipId;
  return {
    ...base,
    ...(imageChipId !== undefined ? { imageChipId } : {}),
    ...(flashBytes !== undefined ? { flashBytes } : {}),
  };
}

/** Well-known USB-serial bridges, by USB vendor id. */
export const USB_VENDORS: Readonly<Record<number, string>> = {
  0x10c4: 'Silicon Labs CP210x',
  0x1a86: 'WCH CH340 / CH9102',
  0x0403: 'FTDI',
  0x303a: 'Espressif native USB',
};

export function usbBridgeName(vendorId: number | undefined): string | undefined {
  return vendorId === undefined ? undefined : USB_VENDORS[vendorId];
}
