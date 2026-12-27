"""uiautomator2 fulfillment flow driven by worker/selectors.json.

The flow automates the Discord Android app on MEmu Play to buy a collectible
gift through Google Play billing and extract a discord.com/gifts/<code> link.
Any unexpected UI state raises HoldError, which the main loop reports with a
screenshot so an operator can review the order and tune selectors.

Google Play flow:
  1. Discord product page -> Buy/Gift -> optional gift option.
  2. If Discord shows a confirm button it is tapped (in live mode) to open the
     Google Play purchase sheet.
  3. The Play "Buy" button is tapped. If Play asks for the account
     password/PIN it is entered from GOOGLE_PLAY_PASSWORD; biometric prompts
     hold the order for manual approval.
  4. On Play success ("Purchase complete" / Done) the flow returns to Discord
     and reads the gift link from the success screen, or taps "Copy Link"
     and reads the clipboard.

A `guard` callback is invoked before UI actions and during waits. The worker
uses it to pause clicks while the RDP host is overloaded or MEmu is restarting.

When `DRY_RUN=true` or the worker is run with `--dry-run`, the flow navigates
through Discord to the final Buy/confirm button (or the Google Play Buy
button), verifies it is present, then raises a hold *before tapping it*. The
worker screenshots the screen, calls `/api/admin/worker/hold` (order stays
`pending_fulfillment`) and exits without making a purchase.
"""

from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import Any, Callable

GIFT_LINK_RE = re.compile(
    r"(?:https?://)?(?:www\.)?discord(?:app)?\.(?:com/gifts|gift)/"
    r"([A-Za-z0-9_-]{4,64})",
    re.IGNORECASE,
)
GIFT_URL_PREFIX = "https://discord.com/gifts/"

_SELECTOR_KEYS = {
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
_SPLIT_PAIRS_RE = re.compile(r",(?=[A-Za-z]+=)")


class HoldError(RuntimeError):
    """A condition that needs a human operator before retrying."""


def normalize_gift_link(text: str | None) -> str | None:
    """Extracts a gift code from text and returns the canonical gift URL."""
    if not text:
        return None
    match = GIFT_LINK_RE.search(text)
    if not match:
        return None
    return f"{GIFT_URL_PREFIX}{match.group(1)}"


def _load_selectors(path: Path) -> dict[str, list[str]]:
    if not path.exists():
        raise HoldError(f"Selectors file not found: {path}")
    data = json.loads(path.read_text(encoding="utf-8"))
    return {k: v for k, v in data.items() if isinstance(v, list)}


def _selector_kwargs(expression: str) -> dict[str, str]:
    """Converts 'packageName=com.android.vending,text=Buy' into kwargs.

    Plain strings without '=' remain a textContains query for backwards
    compatibility. Unknown keys fall back to textContains so a bad selector
    never crashes the flow.
    """
    parts = [part.strip() for part in _SPLIT_PAIRS_RE.split(expression) if part.strip()]
    if not parts:
        return {"textContains": expression}
    result: dict[str, str] = {}
    for part in parts:
        if "=" not in part:
            return {"textContains": expression}
        key, value = part.split("=", 1)
        key = key.strip()
        if key not in _SELECTOR_KEYS:
            return {"textContains": expression}
        result[key] = value.strip()
    return result or {"textContains": expression}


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

    def _find_any(
        self, d: Any, name: str, query: str = "", timeout: float | None = None
    ) -> Any | None:
        candidates = self.selectors.get(name, [])
        if not candidates:
            raise HoldError(f"Selector group '{name}' is missing from selectors.json")
        deadline = time.time() + (
            timeout if timeout is not None else self.settings.ui_wait_seconds
        )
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

    def _wait_for_any_marker(
        self, d: Any, names: list[str], timeout: float | None = None
    ) -> str | None:
        deadline = time.time() + (
            timeout if timeout is not None else self.settings.ui_wait_seconds
        )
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

    @staticmethod
    def _element_text(element: Any | None) -> str:
        if element is None:
            return ""
        for attr in ("get_text",):
            try:
                text = getattr(element, attr)()
                if text:
                    return str(text).strip()
            except Exception:
                pass
        try:
            info = element.info
            if isinstance(info, dict):
                return str(info.get("text") or info.get("contentDescription") or "").strip()
        except Exception:
            pass
        return ""

    def _current_package(self, d: Any) -> str:
        try:
            info = d.app_current()
            if isinstance(info, dict):
                return str(info.get("package") or "")
        except Exception:
            pass
        return ""

    def _play_error_reason(self, d: Any) -> str | None:
        element = self._find_any(d, "play_error", timeout=0.4)
        if element is None:
            return None
        text = self._element_text(element)
        return text or "Google Play showed a payment error"

    def _find_link_in_ui(self, d: Any) -> str | None:
        try:
            link = normalize_gift_link(d.dump_hierarchy())
            if link:
                return link
        except Exception:
            pass
        for template in self.selectors.get("gift_link", []):
            try:
                element = d(**_selector_kwargs(template))
                if element.exists:
                    link = normalize_gift_link(self._element_text(element))
                    if link:
                        return link
            except Exception:
                continue
        return None

    @staticmethod
    def _read_clipboard(d: Any) -> str | None:
        for attr in ("clipboard", "get_clipboard"):
            try:
                value = getattr(d, attr)
                if callable(value):
                    value = value()
                if isinstance(value, str) and value:
                    return value
            except Exception:
                continue
        return None

    def _handle_play_password(self, d: Any) -> bool:
        """Fills a Google Play password/PIN prompt when present."""
        biometric = self._find_any(d, "play_biometric_prompt", timeout=0.3)
        if biometric is not None:
            raise HoldError(
                "Google Play asked for fingerprint/biometric confirmation; "
                "disable purchase confirmation for this account or approve manually"
            )
        field = self._find_any(d, "play_password_field", timeout=1.0)
        if field is None:
            return False
        password = getattr(self.settings, "google_play_password", "") or ""
        if not password:
            raise HoldError(
                "Google Play asked for the account password/PIN; set "
                "GOOGLE_PLAY_PASSWORD in worker/.env or approve manually"
            )
        self.guard()
        self.on_step("enter_google_play_password")
        field.set_text(password)
        try:
            d.press("enter")
        except Exception:
            pass
        self._guarded_sleep(1.0)
        submit = self._find_any(d, "play_password_submit", timeout=1.0)
        if submit is not None:
            self.guard()
            self.on_step("tap:play_password_submit")
            submit.click()
        self._guarded_sleep(1.5)
        return True

    def _wait_play_outcome(self, d: Any) -> None:
        """Waits for Google Play to finish the purchase (success or error)."""
        timeout = max(float(self.settings.ui_wait_seconds) * 2.0, 30.0)
        deadline = time.time() + timeout
        while time.time() < deadline:
            before = time.time()
            self.guard()
            deadline += time.time() - before

            error = self._play_error_reason(d)
            if error:
                raise HoldError(f"Google Play payment failed: {error}")
            if self._handle_play_password(d):
                continue
            if self._find_any(d, "play_success", timeout=0.4) is not None:
                done = self._find_any(d, "play_done_button", timeout=1.0)
                if done is not None:
                    self.guard()
                    self.on_step("tap:play_done_button")
                    done.click()
                    self._guarded_sleep(1.0)
                self.on_step("google_play_purchase_success")
                return
            # Some Play builds close the sheet automatically after success.
            package = self._current_package(d)
            if package and package != getattr(
                self.settings, "google_play_package", "com.android.vending"
            ):
                if (
                    self._find_any(d, "success_marker", timeout=0.3) is not None
                    or self._find_link_in_ui(d) is not None
                ):
                    self.on_step("google_play_sheet_closed")
                    return
            time.sleep(0.5)
        raise HoldError("Google Play purchase did not reach a success state")

    def _handle_play_purchase(self, d: Any, dry_run: bool) -> None:
        """Completes (or dry-run stops at) the Google Play purchase sheet."""
        self.on_step("google_play_sheet_detected")
        if self._handle_play_password(d):
            pass
        buy = self._find_any(d, "play_buy_button")
        if buy is None:
            error = self._play_error_reason(d)
            if error:
                raise HoldError(f"Google Play payment failed: {error}")
            raise HoldError("Google Play Buy button not found on purchase sheet")
        error = self._play_error_reason(d)
        if error:
            raise HoldError(f"Google Play payment failed: {error}")
        if dry_run:
            self.on_step("dry_run_stop_before_google_play_buy")
            raise HoldError(
                "Dry run: stopped before Google Play Buy tap; order left on hold"
            )
        self.guard()
        self.on_step("tap:google_play_buy")
        buy.click()
        self._guarded_sleep(1.0)
        self._handle_play_password(d)
        self._wait_play_outcome(d)

    def _extract_gift_link(self, d: Any, max_wait: float | None = None) -> str | None:
        deadline = time.time() + (
            max_wait if max_wait is not None else float(self.settings.ui_wait_seconds)
        )
        tapped_copy = False
        while time.time() < deadline:
            self.guard()
            link = self._find_link_in_ui(d)
            if link:
                return link
            if not tapped_copy:
                copy_button = self._find_any(d, "copy_link_button", timeout=0.5)
                if copy_button is not None:
                    self.guard()
                    self.on_step("tap:copy_link_button")
                    copy_button.click()
                    tapped_copy = True
                    self._guarded_sleep(0.8)
                    link = normalize_gift_link(self._read_clipboard(d))
                    if link:
                        return link
            else:
                link = normalize_gift_link(self._read_clipboard(d))
                if link:
                    return link
            time.sleep(1.0)
        return None

    def _purchase_and_extract(self, d: Any, dry_run: bool) -> str:
        """Drives Discord -> Google Play -> Discord and returns the gift URL."""
        first = self._wait_for_any_marker(
            d,
            ["play_error", "play_buy_button", "play_sheet", "confirm_button"],
        )
        if first == "play_error":
            reason = self._play_error_reason(d)
            raise HoldError(f"Google Play payment failed: {reason}")
        if first in ("play_buy_button", "play_sheet"):
            self._handle_play_purchase(d, dry_run)
        elif first == "confirm_button":
            if dry_run:
                self.on_step("dry_run_stop_before_final_buy")
                raise HoldError(
                    "Dry run: stopped before final Buy tap; order left on hold"
                )
            self._tap(d, "confirm_button")
            second = self._wait_for_any_marker(
                d,
                ["play_error", "play_buy_button", "play_sheet", "success_marker"],
                timeout=10,
            )
            if second == "play_error":
                reason = self._play_error_reason(d)
                raise HoldError(f"Google Play payment failed: {reason}")
            if second in ("play_buy_button", "play_sheet"):
                self._handle_play_purchase(d, dry_run)
            elif second == "success_marker":
                # Some direct flows complete without a Play sheet.
                link = self._extract_gift_link(d)
                if link:
                    return link
                raise HoldError(
                    "Purchase completed but no Discord gift link could be read from the screen"
                )
            else:
                raise HoldError(
                    "Google Play purchase sheet did not appear after tapping Buy"
                )
        else:
            # No explicit purchase UI appeared: maybe the success screen is
            # already showing (e.g. a free/claimed gift) or selectors need tuning.
            link = self._find_link_in_ui(d)
            if link:
                return link
            raise HoldError("Google Play purchase sheet / final Buy button not found")

        # Wait for Discord's success/gift screen if Play was in front.
        deadline = time.time() + float(self.settings.ui_wait_seconds)
        while time.time() < deadline:
            self.guard()
            link = self._find_link_in_ui(d)
            if link:
                return link
            marker = self._find_any(d, "success_marker", timeout=0.4)
            if marker is not None:
                break
            time.sleep(0.5)

        link = self._extract_gift_link(d)
        if not link:
            raise HoldError(
                "Purchase completed but no Discord gift link could be read from the screen"
            )
        return link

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

        return self._purchase_and_extract(d, bool(self.settings.dry_run))
