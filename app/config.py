"""Values that are reasonable to tune without touching the code that uses them."""

import os

# Device scanning
SCAN_INTERVAL_MS = 2000            # how often serial ports are enumerated
RESCAN_AFTER_FLASH_MS = 1500       # delay before the first scan after a flash job
CHIP_DETECT_TIMEOUT_S = 20         # max time for one chip identification attempt
UNKNOWN_CHIP_RETRY_S = 20          # re-try identifying a port that failed, after this long

# Flashing
FLASH_MAX_PARALLEL = 3             # devices flashed concurrently

# Console
CONSOLE_MAX_LINES = 5000           # bounded log buffer (oldest lines are dropped)

# Updates. The app reads a JSON document like {"version": "1.2.0"} (version.json on the
# main branch) and, when it names a newer version, offers a link to the latest release.
# Nothing is downloaded or installed automatically. Set the FLASHNODE_UPDATE_URL
# environment variable to another https:// URL, or to an empty value to turn the
# check off. Only https:// URLs are accepted.
GITHUB_REPO = "gttealainctorw/FlashNode"
DEFAULT_UPDATE_MANIFEST_URL = f"https://raw.githubusercontent.com/{GITHUB_REPO}/main/version.json"
RELEASES_URL = f"https://github.com/{GITHUB_REPO}/releases/latest"
UPDATE_MANIFEST_URL = os.environ.get("FLASHNODE_UPDATE_URL", DEFAULT_UPDATE_MANIFEST_URL)
UPDATE_TIMEOUT_S = 5
