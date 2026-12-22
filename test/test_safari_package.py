"""Safari 向け生成時に Chrome 用 manifest を書き換えないことを確認する。"""

import copy
import importlib.util
import json
from pathlib import Path
import unittest
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("package_safari", ROOT / "scripts/package-safari.py")
PACKAGER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PACKAGER)


class SafariManifestTests(unittest.TestCase):
    def test_offscreen_is_replaced_only_in_safari_manifest(self):
        chrome = json.loads((ROOT / "CaptionSpeaker/manifest.json").read_text())
        original = copy.deepcopy(chrome)
        safari = PACKAGER.safari_manifest(chrome)
        self.assertEqual(chrome, original)
        self.assertEqual(safari["background"], {"page": "chibiSafariBackground.html", "persistent": False})
        self.assertEqual(safari["permissions"], ["storage", "webRequest"])
        self.assertEqual(set(safari["host_permissions"]), set(chrome["host_permissions"]) | {"https://limura.github.io/*"})
        self.assertNotIn("https://limura.github.io/*", chrome["host_permissions"])
        self.assertNotIn("web_accessible_resources", safari)
        self.assertEqual(safari["options_ui"], {"page": "options.html"})
        self.assertEqual(safari["action"]["default_popup"], "safariPopup.html")
        self.assertNotIn("default_popup", chrome["action"])
        for loc in ("ja","en","zh_CN","zh_TW"):
            messages=json.loads((ROOT / "CaptionSpeaker/_locales" / loc / "messages.json").read_text())
            self.assertIn("SafariPopupTitle",messages)
        self.assertEqual(safari["content_scripts"][0]["js"], ["chibiSafariPlayback.js", "contentScript.js"])
        self.assertEqual(safari["content_scripts"][0]["matches"], chrome["content_scripts"][0]["matches"])
        self.assertTrue(safari["content_scripts"][0]["all_frames"])
        self.assertIn("wasm-unsafe-eval", safari["content_security_policy"]["extension_pages"])

    def test_display_name_preserves_product_name_and_bundle_identifier(self):
        with TemporaryDirectory() as tmp:
            folder=Path(tmp)
            project=folder/"CaptionSpeakerSafari.xcodeproj"
            project.mkdir()
            settings={"INFOPLIST_KEY_CFBundleDisplayName":"CaptionSpeakerSafari Extension", "PRODUCT_NAME":"CaptionSpeakerSafari Extension","PRODUCT_BUNDLE_IDENTIFIER":"jp.limura.CaptionSpeakerSafariDev.Extension"}
            file=project/"project.xcproj"
            file.write_text(json.dumps(settings))
            resource=folder/"Shared (App)"/"Resources"/"Base.lproj"
            resource.mkdir(parents=True)
            html=resource/"Main.html"
            html.write_text("CaptionSpeakerSafari’s Safari extension")
            PACKAGER.set_display_name(folder)
            self.assertEqual(json.loads(file.read_text()),{**settings,"INFOPLIST_KEY_CFBundleDisplayName":"CaptionSpeaker"})
            self.assertEqual(html.read_text(),"CaptionSpeaker’s Safari extension")


if __name__ == "__main__":
    unittest.main()
