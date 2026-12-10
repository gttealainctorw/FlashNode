"""Job report exports: CSV (spreadsheet-safe) and plain-text console log."""

import csv
import os
from dataclasses import astuple, dataclass, fields
from typing import Iterable

_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


@dataclass(frozen=True)
class JobRecord:
    timestamp: str
    port: str
    chip: str
    mac: str
    firmware_name: str
    firmware_sha256: str
    offset_summary: str
    baud: int | str
    result: str
    error: str = ""


def csv_safe(value) -> str:
    """Neutralise spreadsheet formulas: cells starting with = + - @ tab or CR get a leading quote."""
    text = "" if value is None else str(value)
    return "'" + text if text.startswith(_FORMULA_PREFIXES) else text


def _atomic_write(path, writer, newline=None) -> None:
    tmp = f"{path}.tmp"
    try:
        with open(tmp, "w", encoding="utf-8", newline=newline) as fh:
            writer(fh)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise


def write_csv(records: Iterable[JobRecord], path) -> None:
    """Write the records as UTF-8 CSV (with BOM so Excel reads accents) atomically."""
    header = [f.name for f in fields(JobRecord)]

    def writer(fh):
        fh.write("\ufeff")
        out = csv.writer(fh)
        out.writerow(header)
        for record in records:
            out.writerow([csv_safe(v) for v in astuple(record)])

    _atomic_write(path, writer, newline="")


def write_log(lines: Iterable[str], path) -> None:
    """Write console lines as plain UTF-8 text atomically."""
    def writer(fh):
        for line in lines:
            fh.write(str(line).rstrip("\r\n") + "\n")

    _atomic_write(path, writer, newline="")
