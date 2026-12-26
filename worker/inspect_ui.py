"""Dump the current MEmu/Discord UI hierarchy + screenshot to tune selectors.json."""

from __future__ import annotations

import argparse
import time
from datetime import datetime
from pathlib import Path

import uiautomator2 as u2
from dotenv import load_dotenv

import os

WORKER_DIR = Path(__file__).resolve().parent


def main() -> int:
    load_dotenv(WORKER_DIR / ".env")
    parser = argparse.ArgumentParser()
    parser.add_argument("--serial", default=os.getenv("MEMU_ADDR", "127.0.0.1:21503"))
    parser.add_argument("--out-dir", default=str(WORKER_DIR / "logs"))
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    device = u2.connect(args.serial)
    hierarchy = device.dump_hierarchy()
    xml_path = out_dir / f"ui-{stamp}.xml"
    png_path = out_dir / f"ui-{stamp}.png"
    xml_path.write_text(hierarchy, encoding="utf-8")
    device.screenshot(str(png_path))
    print(f"Saved hierarchy: {xml_path}")
    print(f"Saved screenshot: {png_path}")
    time.sleep(0.2)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
