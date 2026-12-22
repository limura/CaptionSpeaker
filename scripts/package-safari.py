#!/usr/bin/env python3
"""Chrome の配布物を元に、Safari 専用の拡張資材と Xcode プロジェクトを生成する。"""

import argparse
import copy
import json
import re
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "CaptionSpeaker"
BUNDLE_IDENTIFIER = "jp.limura.CaptionSpeakerSafariDev"


def safari_manifest(chrome):
    manifest = copy.deepcopy(chrome)
    # iOS ではバックグラウンドページを非永続にする。
    manifest["background"] = {"page": "chibiSafariBackground.html", "persistent": False}
    manifest["options_ui"].pop("open_in_tab", None)
    # Safariは実機確認済みの取得権限を維持する。Chrome資材には追加しない。
    hosts = manifest.setdefault("host_permissions", [])
    if "https://limura.github.io/*" not in hosts:
        hosts.append("https://limura.github.io/*")

    manifest["action"]["default_popup"] = "safariPopup.html"
    manifest["action"]["default_title"] = "__MSG_SafariPopupTitle__"
    manifest["permissions"] = [item for item in manifest["permissions"] if item != "offscreen"]
    for rule in manifest["content_scripts"]:
        if "contentScript.js" in rule["js"]:
            rule["js"].insert(rule["js"].index("contentScript.js"), "chibiSafariPlayback.js")
    return manifest


def set_display_name(project_folder):
    """Keep development IDs/schemes stable while exposing CaptionSpeaker to users."""
    project = project_folder / "CaptionSpeakerSafari.xcodeproj"
    # Xcode 27 uses project.xcproj (JSON); older packagers write OpenStep.
    for file in (project / "project.xcproj", project / "project.pbxproj"):
        if file.is_file():
            source = file.read_text(encoding="utf-8")
            source = re.sub(r'("?(?:INFOPLIST_KEY_CFBundleDisplayName)"?\s*[:=]\s*)"?CaptionSpeakerSafari(?: Extension)?"?', r'\1"CaptionSpeaker"', source)
            file.write_text(source, encoding="utf-8")
    resources = project_folder / "Shared (App)" / "Resources"
    for file in (resources / "Base.lproj" / "Main.html", resources / "Script.js"):
        if file.is_file():
            file.write_text(file.read_text(encoding="utf-8").replace("CaptionSpeakerSafari", "CaptionSpeaker"), encoding="utf-8")


def package(output, resources_only):
    # Chrome パッケージと同じモデル、辞書、ライセンスを使う。Chrome 側の manifest は変更しない。
    required = (
        "chibiSafariBackground.html", "chibiSafariBackground.mjs",
        "chibiSafariPlayback.js", "chibiSafariManagementTransport.mjs",
        "safariPopup.html", "safariPopup.js",
    )
    for name in required:
        if not (SOURCE / name).is_file():
            raise FileNotFoundError(f"Safari 用の資材がありません: {name}")
    if output.exists():
        raise FileExistsError(f"既存の作業物を守るため、別の出力先を指定してください: {output}")
    with TemporaryDirectory(prefix="caption-speaker-chrome-") as tmp:
        subprocess.run(["sh", str(ROOT / "makeZip.sh"), "--output", tmp], check=True)
        archive, = Path(tmp).glob("CaptionSpeaker-*.zip")
        output.mkdir(parents=True)
        resources = output / "WebExtension"
        with ZipFile(archive) as package_zip:
            package_zip.extractall(resources)
    for path in SOURCE.glob("chibiSafari*"):
        if path.is_file():
            shutil.copyfile(path, resources / path.name)
    for name in ("safariPopup.html", "safariPopup.js"):
        shutil.copyfile(SOURCE / name, resources / name)
    # Safari の試聴は設定ページ内で再生し、Chrome の offscreen を呼ばない。
    for relative, target in (
        ("chibiManagementTransport.mjs", "./chibiSafariManagementTransport.mjs"),
        ("chibi/transport.mjs", "../chibiSafariManagementTransport.mjs"),
    ):
        (resources / relative).write_text(f"export {{ send }} from '{target}';\n", encoding="utf-8")
    manifest_file = resources / "manifest.json"
    manifest = safari_manifest(json.loads(manifest_file.read_text(encoding="utf-8")))
    manifest_file.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(resources, flush=True)
    if resources_only:
        return
    subprocess.run([
        "xcrun", "safari-web-extension-packager", str(resources),
        "--project-location", str(output), "--app-name", "CaptionSpeakerSafari",
        "--bundle-identifier", BUNDLE_IDENTIFIER, "--swift", "--copy-resources",
        "--no-open", "--no-prompt",
    ], check=True)
    set_display_name(output / "CaptionSpeakerSafari")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / ".safari-build", help="未作成の出力フォルダ")
    parser.add_argument("--resources-only", action="store_true", help="拡張資材のみ生成し、Xcode を使わない")
    args = parser.parse_args()
    package(args.output.resolve(), args.resources_only)
