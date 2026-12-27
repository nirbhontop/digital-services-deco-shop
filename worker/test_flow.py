"""Offline tests for worker/flow.py using a fake uiautomator2 device.

Run from the repo root:  python -m unittest worker/test_flow.py
(also works with: python worker/test_flow.py)
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

WORKER_DIR = Path(__file__).resolve().parent
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

from flow import DiscordGiftFlow, HoldError, normalize_gift_link  # noqa: E402

GIFT_URL = "https://discord.com/gifts/FAKEGIFT123"


def make_settings(**overrides: object) -> SimpleNamespace:
    base = dict(
        selectors_path=WORKER_DIR / "selectors.json",
        ui_wait_seconds=0.4,
        auto_launch_discord=False,
        discord_package="com.discord",
        google_play_package="com.android.vending",
        google_play_password="play-secret-password",
        dry_run=False,
    )
    base.update(overrides)
    return SimpleNamespace(**base)


class FakeElement:
    def __init__(self, device: "FakeDevice", desc: dict[str, object]) -> None:
        self.device = device
        self.desc = desc

    @property
    def exists(self) -> bool:
        return self.desc in self.device.screen

    def click(self) -> None:
        action = self.desc.get("on_click")
        if callable(action):
            action(self.device)

    def set_text(self, text: str) -> None:
        self.device.typed.append(text)
        action = self.desc.get("on_text")
        if callable(action):
            action(self.device, text)

    def get_text(self) -> str:
        return str(self.desc.get("text", ""))

    @property
    def info(self) -> dict[str, object]:
        return {"text": self.desc.get("text", ""), "contentDescription": self.desc.get("description", "")}


class FakeDevice:
    def __init__(self, initial: str = "home") -> None:
        self.state = initial
        self.typed: list[str] = []
        self.clipboard = ""
        self.launched: list[str] = []
        self.pressed: list[str] = []
        self.screens = self._build_screens()
        self.screen = self.screens[self.state]

    def _build_screens(self) -> dict[str, list[dict[str, object]]]:
        def click_search(d: FakeDevice) -> None:
            d.state = "search"
            d.screen = d.screens[d.state]

        def type_search(d: FakeDevice, text: str) -> None:
            d.typed.append(text)

        def click_result(d: FakeDevice) -> None:
            d.state = "product"
            d.screen = d.screens[d.state]

        def click_buy(d: FakeDevice) -> None:
            d.state = "gift_option"
            d.screen = d.screens[d.state]

        def click_gift(d: FakeDevice) -> None:
            d.state = "confirm"
            d.screen = d.screens[d.state]

        def click_confirm(d: FakeDevice) -> None:
            d.state = "play_sheet"
            d.screen = d.screens[d.state]

        def click_play_buy(d: FakeDevice) -> None:
            d.state = "play_password"
            d.screen = d.screens[d.state]

        def submit_password(d: FakeDevice, text: str) -> None:
            if text == "play-secret-password":
                d.state = "play_success"
                d.screen = d.screens[d.state]

        def click_done(d: FakeDevice) -> None:
            d.state = "discord_success"
            d.screen = d.screens[d.state]

        def click_copy(d: FakeDevice) -> None:
            d.clipboard = GIFT_URL

        return {
            "home": [
                {"text": "Friends"},
                {"description": "Search", "on_click": click_search},
            ],
            "search": [
                {"className": "android.widget.EditText", "on_text": type_search},
            ],
            "results": [
                {"text": "Doctor Doom (Base)", "on_click": click_result},
            ],
            "product": [
                {"text": "Buy", "on_click": click_buy},
            ],
            "gift_option": [
                {"text": "Send as a gift", "on_click": click_gift},
            ],
            "confirm": [
                {"text": "Confirm", "on_click": click_confirm},
            ],
            "play_sheet": [
                {"packageName": "com.android.vending", "text": "Complete purchase"},
                {"packageName": "com.android.vending", "text": "Buy", "on_click": click_play_buy},
            ],
            "play_password": [
                {
                    "packageName": "com.android.vending",
                    "className": "android.widget.EditText",
                    "on_text": submit_password,
                },
                {"packageName": "com.android.vending", "text": "Confirm", "on_click": lambda d: None},
            ],
            "play_success": [
                {"packageName": "com.android.vending", "text": "Purchase complete"},
                {"packageName": "com.android.vending", "text": "Done", "on_click": click_done},
            ],
            "discord_success": [
                {"text": "Gift Sent"},
                {"text": "Copy Link", "on_click": click_copy},
            ],
        }

    @property
    def state(self) -> str:
        return self._state

    @state.setter
    def state(self, value: str) -> None:
        self._state = value

    def _matches(self, desc: dict[str, object], kwargs: dict[str, str]) -> bool:
        for key, expected in kwargs.items():
            if key == "text":
                if desc.get("text") != expected:
                    return False
            elif key == "textContains":
                if expected.lower() not in str(desc.get("text", "")).lower():
                    return False
            elif key == "descriptionContains":
                if expected.lower() not in str(desc.get("description", "")).lower():
                    return False
            elif key == "description":
                if desc.get("description") != expected:
                    return False
            elif key == "className":
                if desc.get("className") != expected:
                    return False
            elif key == "packageName":
                if self._package_of(desc) != expected:
                    return False
            else:
                return False
        return True

    def _package_of(self, desc: dict[str, object]) -> str:
        if "packageName" in desc:
            return str(desc["packageName"])
        return "com.android.vending" if self.state.startswith("play_") else "com.discord"

    def __call__(self, **kwargs: str) -> FakeElement:
        for desc in self.screen:
            if self._matches(desc, kwargs):
                return FakeElement(self, desc)
        return FakeElement(self, {"text": "__missing__", "missing": True})

    def app_start(self, package: str, stop: bool = False) -> None:
        self.launched.append(package)

    def press(self, key: str) -> None:
        self.pressed.append(key)
        if key == "enter" and self.state == "search":
            self.state = "results"
            self.screen = self.screens[self.state]

    def app_current(self) -> dict[str, str]:
        package = "com.android.vending" if self.state.startswith("play_") else "com.discord"
        return {"package": package}

    def dump_hierarchy(self) -> str:
        return ""


class FlowTests(unittest.TestCase):
    def setUp(self) -> None:
        patcher = mock.patch("flow.time.sleep", return_value=None)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_normalize_gift_link(self) -> None:
        self.assertEqual(
            normalize_gift_link("Claim at https://discord.com/gifts/AbC123 now"),
            "https://discord.com/gifts/AbC123",
        )
        self.assertEqual(
            normalize_gift_link("discord.gift/XY12"),
            "https://discord.com/gifts/XY12",
        )
        self.assertIsNone(normalize_gift_link("no link here"))

    def test_dry_run_stops_before_google_play_buy(self) -> None:
        device = FakeDevice()
        steps: list[str] = []
        flow = DiscordGiftFlow(
            make_settings(dry_run=True, auto_launch_discord=True),
            on_step=steps.append,
        )
        with self.assertRaises(HoldError) as ctx:
            flow.run(device, {"itemName": "Doctor Doom (Base)"})
        self.assertIn("Dry run", str(ctx.exception))
        self.assertEqual(device.state, "confirm")
        self.assertIn("dry_run_stop_before_final_buy", steps)
        self.assertNotIn("tap:google_play_buy", steps)
        self.assertEqual(device.pressed, ["enter"])
        self.assertEqual(device.launched, ["com.discord"])

    def test_full_flow_enters_password_and_copies_gift_link(self) -> None:
        device = FakeDevice()
        steps: list[str] = []
        flow = DiscordGiftFlow(make_settings(), on_step=steps.append)
        link = flow.run(device, {"itemName": "Doctor Doom (Base)"})
        self.assertEqual(link, GIFT_URL)
        self.assertEqual(device.state, "discord_success")
        self.assertIn("Doctor Doom (Base)", device.typed)
        self.assertIn("play-secret-password", device.typed)
        self.assertEqual(device.clipboard, GIFT_URL)
        self.assertIn("tap:google_play_buy", steps)
        self.assertIn("enter_google_play_password", steps)
        self.assertIn("tap:copy_link_button", steps)

    def test_missing_password_holds(self) -> None:
        device = FakeDevice()
        flow = DiscordGiftFlow(make_settings(google_play_password=""))
        with self.assertRaises(HoldError) as ctx:
            flow.run(device, {"itemName": "Doctor Doom (Base)"})
        self.assertIn("GOOGLE_PLAY_PASSWORD", str(ctx.exception))
        self.assertEqual(device.state, "play_password")


if __name__ == "__main__":
    unittest.main()
