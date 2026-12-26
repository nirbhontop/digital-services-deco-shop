"""uiautomator2 fulfillment flow driven by worker/selectors.json.

The flow automates the Discord Android app on MEmu Play to purchase/claim the
collectible gift and extract a discord.com/gifts/<code> link. Any unexpected UI
state raises HoldError, which the main loop reports with a screenshot so an
operator can review the order and tune selectors.

A `guard` callback is invoked before UI actions and during waits. The worker
uses it to pause clicks while the RDP host is overloaded or MEmu is restarting.

When `DRY_RUN=true` or the worker is run with `--dry-run`, the flow navigates
through Discord to the final Buy/confirm button, verifies it is present, then
raises a hold *before tapping it*. The worker screenshots the screen, calls
`/api/admin/worker/hold` (order stays `pending_fulfillment`) and exits without
making a purchase.
"""

from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import Any, Callable

GIFT_LINK_RE = re.compile(r"https?://(?:www\.)?discord(?:app)?\.com/gifts/[A-Za-z0-9_-]+")


class HoldError(RuntimeError):
    """A condition that needs a human operator before retrying."""


def _load_selectors(path: Path) -> dict[str, list[str]]:
    if not path.exists():
        raise HoldError(f"Selectors file not found: {path}")
    data = json.loads(path.read_text(encoding="utf-8"))
    return {k: v for k, v in data.items() if isinstance(v, list)}


def _selector_kwargs(expression: str) -> dict[str, str]:
    if "=" not in expression:
        return {"textContains": expression}
    key, value = expression.split("=", 1)
    allowed = {
        "text",
        "textContains",
        "textMatches",
        "description",
        "descriptionContains",
        "descriptionMatches",
        "resourceId",
        "className",
        "packageName",
    }
    if key not in allowed:
        return {"textContains": expression}
    return {key: value}


class DiscordGiftFlow:
    def __init__(
        self,
        settings: Any,
        on_step: Callable[[str], None] | None = None,
        guard: Callable[[], None] | None = None,
    ) -> None:
        self.settings = settings
        self.selectors = _load_selectors(settings.selectors_path)
        self.on_step = on_step or (lambda _step: None)
        self.guard = guard or (lambda: None)

    def _guarded_sleep(self, seconds: float) -> None:
        time.sleep(seconds)
        self.guard()

    def _find_any(self, d: Any, name: str, query: str = "", timeout: float | None = None) -> Any | None:
        candidates = self.selectors.get(name, [])
        if not candidates:
            raise HoldError(f"Selector group '{name}' is missing from selectors.json")
        deadline = time.time() + (timeout if timeout is not None else self.settings.ui_wait_seconds)
        while True:
            before = time.time()
            self.guard()
            deadline += time.time() - before
            if time.time() > deadline:
                return None
            for template in candidates:
                expression = template.replace("{query}", query)
                try:
                    element = d(**_selector_kwargs(expression))
                    if element.exists:
                        return element
                except Exception:
                    continue
            time.sleep(0.5)

    def _tap(self, d: Any, name: str, query: str = "") -> None:
        element = self._find_any(d, name, query)
        if element is None:
            raise HoldError(f"UI selector '{name}' not found")
        self.guard()
        self.on_step(f"tap:{name}")
        element.click()
        self._guarded_sleep(0.8)

    def _wait_for_any_marker(self, d: Any, names: list[str], timeout: float | None = None) -> str | None:
        deadline = time.time() + (timeout if timeout is not None else self.settings.ui_wait_seconds)
        while True:
            before = time.time()
            self.guard()
            deadline += time.time() - before
            if time.time() > deadline:
                return None
            for name in names:
                candidates = self.selectors.get(name, [])
                for template in candidates:
                    try:
                        if d(**_selector_kwargs(template)).exists:
                            return name
                    except Exception:
                        continue
            time.sleep(0.5)

    def _extract_gift_link(self, d: Any) -> str | None:
        for _ in range(3):
            self.guard()
            try:
                hierarchy = d.dump_hierarchy()
                match = GIFT_LINK_RE.search(hierarchy)
                if match:
                    return match.group(0).rstrip("/")
            except Exception:
                pass
            for template in self.selectors.get("gift_link", []):
                try:
                    element = d(**_selector_kwargs(template))
                    if element.exists:
                        text = element.get_text() or ""
                        match = GIFT_LINK_RE.search(text)
                        if match:
                            return match.group(0).rstrip("/")
                except Exception:
                    continue
            time.sleep(1.0)
        return None

    def run(self, device: Any, order: dict[str, Any]) -> str:
        """Drive Discord on the MEmu device and return the extracted gift URL."""
        d = device
        query = str(order.get("itemName") or "").strip()
        if not query:
            raise HoldError("Order has no item name to search for")

        self.guard()
        if self.settings.auto_launch_discord:
            self.on_step("launch_discord")
            try:
                d.app_start(self.settings.discord_package, stop=False)
            except Exception as exc:
                raise HoldError(f"Could not launch Discord: {exc}") from exc
            self._guarded_sleep(3.0)

        marker = self._wait_for_any_marker(d, ["login_required", "home_ready"], timeout=20)
        if marker == "login_required":
            raise HoldError("Discord is showing the login/register screen on MEmu")
        if marker != "home_ready":
            raise HoldError("Discord home screen did not become ready")

        self._tap(d, "search_entry")
        search_input = self._find_any(d, "search_input")
        if search_input is None:
            raise HoldError("Discord search input not found")
        self.guard()
        self.on_step("type_search")
        search_input.set_text(query)
        try:
            d.press("enter")
        except Exception:
            pass
        self._guarded_sleep(1.5)

        self._tap(d, "product_result", query)
        self._guarded_sleep(1.0)

        # Some builds go straight to buy; others offer a Gift option first.
        action = self._find_any(d, "action_button", timeout=8)
        if action is None:
            raise HoldError("Buy/Gift action button not found on product page")
        self.guard()
        self.on_step("tap:action_button")
        action.click()
        self._guarded_sleep(1.0)

        gift_option = self._find_any(d, "gift_option", timeout=5)
        if gift_option is not None:
            self.guard()
            self.on_step("tap:gift_option")
            gift_option.click()
            self._guarded_sleep(1.0)

        # Safety stop for end-to-end testing: reach the final purchase button,
        # verify it is on screen, then hold before tapping it. No purchase is
        # made in dry-run mode.
        final_button = self._find_any(d, "confirm_button")
        if final_button is None:
            raise HoldError("Final Buy/confirm button not found before purchase")
        if self.settings.dry_run:
            self.on_step("dry_run_stop_before_final_buy")
            raise HoldError(
                "Dry run: stopped before final Buy tap; order left on hold"
            )

        self.guard()
        self.on_step("tap:confirm_button")
        final_button.click()
        self._guarded_sleep(0.8)
        success = self._find_any(d, "success_marker", timeout=self.settings.ui_wait_seconds)
        if success is None:
            raise HoldError("Purchase confirmation did not reach a success state")

        link = self._extract_gift_link(d)
        if not link:
            raise HoldError("Purchase completed but no Discord gift link could be read from the screen")
        return link
