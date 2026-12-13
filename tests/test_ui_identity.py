"""FlashNode 3.2 visual identity (shared with FlashNode Web): palette tokens, bundled fonts and their fallback, the isometric
board illustration, icons and the pieces that drive them."""

import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

from PySide6.QtGui import QFontDatabase, QImage
from PySide6.QtWidgets import QLabel

from tests.helpers import qapp

from app.detect_chip import DetectionResult
from app.ui import board_art, fonts, icons, theme
from app.ui.components import Badge, DotMatrixLabel, Seal, SerialLink, StatusDot, TechLabel
from app.ui.main_window import MainWindow


class IdentityTestCase(unittest.TestCase):
    def setUp(self):
        qapp()

    def tearDown(self):
        theme.apply_theme(qapp(), "dark")


class PaletteSpecTest(IdentityTestCase):
    """The "máscara" tokens, the same values as web/src/design/tokens.css."""

    def test_dark_mascara(self):
        p = theme.DARK_PALETTE
        self.assertEqual(p["BG"], "#1D2227")
        self.assertEqual(p["SURFACE"], "#272D34")
        self.assertEqual(p["SURFACE_HOVER"], "#313841")
        self.assertEqual(p["BORDER"], "#3F4750")
        self.assertEqual(p["TEXT"], "#F3F5F6")
        self.assertEqual(p["ACCENT"], "#FF6A2A")
        self.assertEqual((p["SUCCESS"], p["INFO"]), ("#DCBB72", "#9CC4EC"))

    def test_light_datasheet(self):
        p = theme.LIGHT_PALETTE
        self.assertEqual((p["BG"], p["TEXT"], p["ACCENT"]), ("#E8E7E3", "#141414", "#E24600"))

    def test_shape_tokens(self):
        self.assertTrue(3 <= theme.Radius.SM <= theme.Radius.MD <= 4)
        for value in (theme.Spacing.XS, theme.Spacing.SM, theme.Spacing.MD, theme.Spacing.LG):
            self.assertEqual(value % 4, 0, "4 px grid")

    def test_no_purple_anywhere(self):
        """The identity forbids purple/violet: no token may sit in the 255-300 degree hue band."""
        import colorsys
        for mode, palette in theme.PALETTES.items():
            for name, value in palette.items():
                r, g, b, _ = theme._parse_color(value)
                h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
                if s > 0.25 and v > 0.2:
                    self.assertFalse(0.71 <= h <= 0.83, f"{mode}.{name} {value} is purple")

    def test_no_traffic_light_green(self):
        """"Correct" is gold, never green: no saturated token may sit in the 90-170 degree hue band."""
        import colorsys
        for mode, palette in theme.PALETTES.items():
            for name, value in palette.items():
                r, g, b, _ = theme._parse_color(value)
                h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
                if s > 0.25 and v > 0.2:
                    self.assertFalse(0.25 <= h <= 0.47, f"{mode}.{name} {value} is green")


class TokenContrastTest(IdentityTestCase):
    """WCAG AA on the new tokens, in both themes (the older ContrastTest covers the base tokens)."""

    def check(self, mode):
        p = theme.PALETTES[mode]
        grounds = ("BG", "BG_ELEVATED", "SURFACE", "SURFACE_HOVER", "WELL")
        # text roles on every ground
        for fg in ("TEXT", "TEXT_SECONDARY", "TEXT_MUTED", "PRIMARY", "INFO", "SUCCESS", "WARNING", "ERROR"):
            for bg in grounds:
                ratio = theme.contrast_ratio(p[fg], p[bg], over=p["BG"])
                self.assertGreaterEqual(ratio, 4.5, f"{mode}: {fg} on {bg} = {ratio:.2f}")
        # tone text on its tinted badge
        for tone in ("PRIMARY", "INFO", "SUCCESS", "WARNING", "ERROR"):
            soft = p["PRIMARY_SOFT" if tone == "PRIMARY" else f"{tone}_SOFT"]
            ratio = theme.contrast_ratio(p[tone], soft, over=p["SURFACE"])
            self.assertGreaterEqual(ratio, 4.5, f"{mode}: {tone} on its soft background = {ratio:.2f}")
        # filled primary controls and the selection colors carry their own text color
        for fill in ("PRIMARY_SOLID", "PRIMARY_SOLID_HOVER", "PRIMARY_SOLID_ACTIVE"):
            ratio = theme.contrast_ratio(p["TEXT_ON_PRIMARY"], p[fill])
            self.assertGreaterEqual(ratio, 4.5, f"{mode}: text on {fill} = {ratio:.2f}")
        # the exact brand accent is for non-text use (focus ring, LEDs, rails): 3:1 against the page
        for bg in ("BG", "SURFACE"):
            ratio = theme.contrast_ratio(p["ACCENT"], p[bg])
            self.assertGreaterEqual(ratio, 3.0, f"{mode}: focus ring ACCENT on {bg} = {ratio:.2f}")
        # disabled text only has to be distinguishable, not AA; hairlines must be visible
        self.assertGreaterEqual(theme.contrast_ratio(p["BORDER"], p["BG"]), 1.1)
        self.assertGreaterEqual(theme.contrast_ratio(p["BORDER_STRONG"], p["SURFACE"]), 1.3)

    def test_dark(self):
        self.check("dark")

    def test_light(self):
        self.check("light")

    def test_both_palettes_define_the_same_tokens(self):
        self.assertEqual(set(theme.DARK_PALETTE), set(theme.LIGHT_PALETTE))

    def test_stylesheet_uses_the_accent_for_focus(self):
        for mode in theme.MODES:
            theme.apply_theme(qapp(), mode)
            self.assertIn(theme.PALETTES[mode]["ACCENT"], qapp().styleSheet())


class FontLoadingTest(IdentityTestCase):
    def test_bundled_files_exist_with_their_license(self):
        folder = fonts.fonts_dir()
        for name in fonts.FONT_FILES:
            self.assertTrue((folder / name).is_file(), name)
        for license_name in fonts.LICENSE_FILES:
            text = (folder / license_name).read_text(encoding="utf-8")
            self.assertIn("SIL OPEN FONT LICENSE", text)

    def test_bundled_fonts_load_and_register(self):
        loaded = fonts.load_fonts()
        self.assertEqual(loaded, {fonts.SANS_FAMILY: True, fonts.MONO_FAMILY: True})
        families = QFontDatabase.families()
        self.assertIn("Instrument Sans", families)
        self.assertIn("Geist Mono", families)

    def test_missing_folder_falls_back_without_raising(self):
        with tempfile.TemporaryDirectory() as empty:
            self.assertEqual(fonts.load_fonts(Path(empty)), {fonts.SANS_FAMILY: False, fonts.MONO_FAMILY: False})
        self.assertEqual(fonts.load_fonts(Path(empty) / "nope"), {fonts.SANS_FAMILY: False, fonts.MONO_FAMILY: False})

    def test_corrupt_font_file_is_ignored(self):
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / fonts.FONT_FILES[0]).write_bytes(b"this is not a font")
            (Path(folder) / fonts.FONT_FILES[2]).write_bytes(b"")
            result = fonts.load_fonts(folder)
        self.assertEqual(result, {fonts.SANS_FAMILY: False, fonts.MONO_FAMILY: False})

    def test_font_helpers_keep_system_fallbacks(self):
        """If the bundled faces are unavailable the QFont still lists system faces after them."""
        sans = theme.font().families()
        mono = theme.mono_font().families()
        self.assertEqual(sans[0], "Instrument Sans")
        self.assertEqual(mono[0], "Geist Mono")
        self.assertIn("Segoe UI", sans)
        self.assertTrue({"Cascadia Mono", "Consolas"} <= set(mono))
        self.assertEqual(theme.Typography.FAMILIES[0], fonts.SANS_FAMILY)

    def test_stylesheet_names_geist_mono_for_data(self):
        theme.apply_theme(qapp(), "dark")
        sheet = qapp().styleSheet()
        self.assertIn('"Geist Mono"', sheet)
        self.assertIn("Consolas", sheet)


class BoardSvgTest(IdentityTestCase):
    HOSTILE = ["<ESP32>", "ESP&32", 'A"B\'C', "</text><script>alert(1)</script>", "x" * 200, "ESP32-S3\x00\x07", "\n\t", "  "]

    def parse(self, svg: str) -> ET.Element:
        return ET.fromstring(svg)           # raises on malformed XML

    def test_well_formed_for_every_state_and_mode(self):
        for state in board_art.STATES:
            for mode in theme.MODES:
                for bench in (True, False):
                    root = self.parse(board_art.board_svg("ESP32-S3", state, mode, bench))
                    self.assertTrue(root.tag.endswith("svg"))

    def test_chip_names_are_escaped(self):
        for chip in self.HOSTILE:
            svg = board_art.board_svg(chip, "idle")
            root = self.parse(svg)           # hostile names cannot break the XML
            self.assertNotIn("<script", svg)
            self.assertFalse([e for e in root.iter() if e.tag.endswith("script")])
            engraved = [e.text for e in root.iter() if e.tag.endswith("text") and e.text not in ("EN", "BOOT")]
            self.assertEqual(set(engraved), {board_art.clean_label(chip)})    # the name is data, never markup

    def test_label_text_reaches_the_shield(self):
        svg = board_art.board_svg("<S3&>", "idle")
        self.assertIn("&lt;S3&amp;&gt;", svg)
        root = self.parse(svg)
        labels = {e.text for e in root.iter() if e.tag.endswith("text")}
        self.assertIn("<S3&>", labels)

    def test_label_cleaning(self):
        self.assertEqual(board_art.clean_label(None), "ESP32")
        self.assertEqual(board_art.clean_label("   "), "ESP32")
        self.assertEqual(board_art.clean_label("ESP32-C3\x00"), "ESP32-C3")
        self.assertEqual(len(board_art.clean_label("A" * 100)), board_art.MAX_LABEL_CHARS)

    def test_unknown_state_is_idle_and_states_differ(self):
        self.assertEqual(board_art.board_svg("ESP32", "bogus", "dark"), board_art.board_svg("ESP32", "idle", "dark"))
        svgs = {state: board_art.board_svg("ESP32", state, "dark") for state in board_art.STATES}
        self.assertEqual(len(set(svgs.values())), len(board_art.STATES))
        self.assertIn("#FF6A2A", svgs["flashing"])       # orange LED and pulses
        self.assertIn("#DCBB72", svgs["done"])           # gold LED
        self.assertIn("#FF7B72", svgs["error"])          # coral LED

    def test_bench_follows_the_theme_not_the_board(self):
        dark = board_art.board_svg("ESP32", "idle", "dark")
        light = board_art.board_svg("ESP32", "idle", "light")
        self.assertIn(theme.DARK_PALETTE["BENCH_TOP"], dark)
        self.assertIn(theme.LIGHT_PALETTE["BENCH_TOP"], light)
        self.assertNotEqual(dark, light)

    def render(self, **kw) -> QImage:
        return board_art.render_board(kw.pop("width", 320), **kw).toImage()

    def test_renders_every_state_to_a_non_blank_image(self):
        for mode in theme.MODES:
            for state in board_art.STATES:
                for bench in (True, False):
                    image = self.render(chip="ESP32-S3", state=state, mode=mode, bench=bench)
                    self.assertFalse(image.isNull(), f"{mode}/{state}")
                    opaque = sum(1 for x in range(0, image.width(), 8) for y in range(0, image.height(), 8)
                                 if image.pixelColor(x, y).alpha() > 0)
                    self.assertGreater(opaque, 100, f"{mode}/{state}/bench={bench} drew nothing")

    def test_hostile_names_render(self):
        for chip in self.HOSTILE:
            self.assertFalse(self.render(chip=chip, state="flashing", mode="light").isNull())

    def test_crisp_at_2x(self):
        pm = board_art.render_board(200, "ESP32", "idle", "dark", True, dpr=2.0)
        self.assertEqual(pm.devicePixelRatio(), 2.0)
        self.assertEqual(pm.width(), 400)
        self.assertAlmostEqual(pm.width() / pm.height(), board_art.aspect_ratio(True), delta=0.02)


class BoardHeroWidgetTest(IdentityTestCase):
    def test_updates_chip_and_state(self):
        hero = board_art.BoardHero(width=200, state="offline")
        self.addCleanup(hero.deleteLater)
        self.assertEqual(hero.state, "offline")
        hero.set_board("ESP32-C3", "flashing")
        self.assertEqual((hero.chip, hero.state), ("ESP32-C3", "flashing"))
        self.assertIn("ESP32-C3", hero.accessibleName())
        self.assertIn("flashing", hero.accessibleName())
        hero.set_state("nonsense")
        self.assertEqual(hero.state, "idle")
        self.assertFalse(hero.grab().isNull())
        hero.refresh_theme()

    def test_main_window_drives_the_header_board(self):
        win = MainWindow()
        self.addCleanup(win.deleteLater)
        win.show()
        self.addCleanup(win.close)
        top = win.top_bar
        self.assertEqual((top.hero.state, top.chip_value.text()), ("offline", "—"))
        ports = [{"device": "COM3", "description": "x"}, {"device": "COM4", "description": "y"}]
        win.set_devices(ports, {"COM3": "esp32s3", "COM4": "esp32"},
                        {"COM3": DetectionResult("esp32s3", mac="a0:76:4e:12:9c:f4", flash_size=8 << 20)})
        self.assertEqual((top.hero.state, top.hero.chip, top.chip_value.text()), ("idle", "ESP32-S3", "ESP32-S3"))
        win.set_device_status("COM3", "Flashing 40%")
        self.assertEqual(top.hero.state, "flashing")
        win.set_device_status("COM3", "Done")
        win.set_device_status("COM4", "Error")
        self.assertEqual(top.hero.state, "error")
        win.set_device_status("COM4", "Done")
        self.assertEqual(top.hero.state, "done")
        win.set_devices([], {})
        self.assertEqual(top.hero.state, "offline")

    def test_empty_state_has_the_hero_and_survives_theme_switch(self):
        win = MainWindow()
        self.addCleanup(win.deleteLater)
        win.show()
        self.addCleanup(win.close)
        empty = win.device_list.empty
        self.assertIsNotNone(empty.hero)
        self.assertEqual(empty.hero.state, "offline")
        win.apply_theme_mode("light")
        self.assertFalse(win.grab().isNull())
        win.apply_theme_mode("dark")


class IconSetTest(IdentityTestCase):
    def test_paths_are_valid_svg_and_use_a_1_5px_stroke(self):
        self.assertEqual(icons.STROKE, 1.5)
        for name in icons._PATHS:
            root = ET.fromstring(icons._svg(name, "#FFFFFF").data().decode("utf-8"))
            self.assertEqual(root.get("stroke-width"), "1.5", name)
            self.assertEqual(root.get("stroke-linecap"), "round", name)

    def test_every_icon_renders_visible_pixels(self):
        for name in list(icons._PATHS) + list(icons._ALIASES):
            image = icons.pixmap(name, "#FFFFFF", 24).toImage()
            self.assertTrue(any(image.pixelColor(x, y).alpha() > 0
                                for x in range(image.width()) for y in range(image.height())), name)

    def test_logo_and_app_icon(self):
        self.assertFalse(icons.logo_pixmap(32).isNull())
        self.assertFalse(icons.app_icon().isNull())


class SmallPiecesTest(IdentityTestCase):
    def test_tech_label_is_uppercase_but_keeps_its_text(self):
        label = TechLabel("Write speed")
        self.addCleanup(label.deleteLater)
        self.assertEqual(label.text(), "Write speed")
        self.assertEqual(QLabel.text(label), "WRITE SPEED")        # what is displayed
        self.assertGreater(label.font().letterSpacing(), 0)

    def test_status_dot_paints_every_tone(self):
        for tone in ("neutral", "primary", "success", "warning", "error", "info"):
            dot = StatusDot(tone)
            self.addCleanup(dot.deleteLater)
            self.assertFalse(dot.grab().isNull(), tone)
        dot.set_tone("error")
        self.assertEqual(dot.property("tone"), "error")

    def test_serial_link_paints_every_state(self):
        link = SerialLink()
        self.addCleanup(link.deleteLater)
        for state in ("off", "idle", "connecting", "busy", "err"):
            link.set_state(state)
            self.assertEqual(link.state, state)
            self.assertFalse(link.grab().isNull(), state)
        link.set_state("bogus")
        self.assertEqual(link.state, "off")

    def test_top_bar_link_follows_devices_and_job(self):
        from app.ui.top_bar import TopBar
        top = TopBar()
        self.addCleanup(top.deleteLater)
        self.assertEqual(top.link.state, "off")
        top.set_connected_count(1)
        self.assertEqual(top.link.state, "idle")
        top.set_board("esp32s3", "flashing")
        self.assertEqual(top.link.state, "busy")
        top.set_board("esp32s3", "error")
        self.assertEqual(top.link.state, "err")
        top.set_connected_count(0)
        self.assertEqual(top.link.state, "off")

    def test_seal_is_a_badge_that_keeps_its_text(self):
        seal = Seal("SHA-256 pinned")
        self.addCleanup(seal.deleteLater)
        self.assertIsInstance(seal, Badge)
        self.assertEqual((seal.text(), seal.property("tone")), ("SHA-256 pinned", "success"))
        self.assertFalse(seal.grab().isNull())

    def test_dot_matrix_label_keeps_text_and_sizes_to_it(self):
        label = DotMatrixLabel("ESP32-C3", height=14)
        self.addCleanup(label.deleteLater)
        self.assertEqual(label.text(), "ESP32-C3")
        self.assertEqual(label.accessibleName(), "ESP32-C3")
        self.assertEqual(label.sizeHint().height(), 15)
        self.assertGreater(label.sizeHint().width(), DotMatrixLabel("C3", height=14).sizeHint().width())
        self.assertFalse(label.grab().isNull())


if __name__ == "__main__":
    unittest.main()
