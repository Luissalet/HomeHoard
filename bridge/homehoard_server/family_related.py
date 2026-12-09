"""«Related across the family» on an object's card and «family links», for a server without a web framework.

The shared package asks the central memory (``hoard_link.fam_related``), resolves and opens family URIs
(``hoard_link.fam_open``) and holds the two browser scripts. This module answers their routes from the plain HTTP
handler and adds the rules of this app:

* **The question is built here, from the stored object**: its name, and nothing else. The description, the quantity,
  the place it is kept, the photo, the card (brand, model, serial number, shop, price, dates, notes, references) and
  the tags never travel. :func:`scrub` also cuts e-mail and web addresses and long numbers out of the name. The
  ``title``, ``text`` and ``scope`` the page may send are ignored.
* **The scope is imposed** (the personal sphere) and this app is left out of the answer.
* **Anything else is refused** (``reason: "declined"``, the memory is not asked): a URI that is not an object of this
  home, an object that does not exist or was deleted, a name with nothing left to ask.

URIs: ``hoard://homehoard/item/<id>`` is the one this app already writes in the family's references. Rooms and
containers have an address too (``hoard://homehoard/room/<id>``, ``hoard://homehoard/container/<id>``) so that they can
be opened, but they are never asked about."""

from __future__ import annotations

import json
import re
from typing import Any, Callable, Optional
from urllib.parse import parse_qs, quote, unquote

from .hoard_link import fam_open, fam_related
from .hoard_link.related_element import RELATED_JS
from .hoard_link.uri_links_element import URI_LINKS_JS

APP = "homehoard"
SCOPE = {"sphere": "personal"}
ITEM_PREFIX = "hoard://homehoard/item/"
TITLE_CHARS = 120
MAX_OPEN_BODY = 8192

RELATED_PATH = fam_related.RELATED_PATH
RELATED_OPEN_PATH = fam_related.RELATED_PATH + fam_related.OPEN_SUFFIX
OPEN_PATH = fam_open.OPEN_PATH
DESCRIBE_PATH = fam_open.OPEN_PATH + fam_open.DESCRIBE_SUFFIX
GET_PATHS = (RELATED_PATH, RELATED_OPEN_PATH, fam_related.SCRIPT_PATH, OPEN_PATH, DESCRIBE_PATH, fam_open.SCRIPT_PATH)

_EMAIL = re.compile(r"\S*@\S*")
_URL = re.compile(r"(?:https?://|www\.)\S+", re.IGNORECASE)
_LONG_NUMBER = re.compile(r"(?<![\w])\d(?:[ .\-/]?\d){5,}(?![\w])")
_EDGES = " ·|,;:#/-–—.()[]"


def item_uri(item_id: Any) -> str:
    return ITEM_PREFIX + quote(str(item_id), safe="")


def item_id_of(uri: Any) -> Optional[str]:
    text = str(uri or "").strip()
    if not text.startswith(ITEM_PREFIX):
        return None
    rest = text[len(ITEM_PREFIX):].split("#", 1)[0]
    if not rest or "/" in rest or any(c.isspace() for c in rest):
        return None
    return unquote(rest).strip() or None


def scrub(value: Any) -> str:
    """``value`` without e-mail or web addresses or long numbers (a serial or a phone typed into a name)."""
    text = " ".join(str(value or "").split())
    text = _URL.sub(" ", text)
    text = _EMAIL.sub(" ", text)
    text = _LONG_NUMBER.sub(" ", text)
    return " ".join(text.split()).strip(_EDGES)[:TITLE_CHARS].rstrip()


def question_for(store: Any, uri: Any) -> Optional[dict[str, Any]]:
    """``{"uri", "title", "text": None}`` for a live object of this home; None for anything else."""
    item_id = item_id_of(uri)
    item = store.get("items", item_id) if item_id else None
    if not item or item.get("deleted_at"):
        return None
    title = scrub(item.get("name"))
    if not title:
        return None
    return {"uri": item_uri(item["id"]), "title": title, "text": None}


def related_answer(store: Any, query: dict[str, list[str]], *, ask: Optional[Callable[..., dict[str, Any]]] = None) -> dict[str, Any]:
    """The body of ``GET /api/family/related``. ``ask`` stands in for :func:`fam_related.related` in tests."""
    one = lambda key: (query.get(key) or [""])[0]  # noqa: E731
    asked = question_for(store, one("uri"))
    if asked is None:
        return fam_related.declined("not_an_item")
    try:
        limit = int(one("limit") or fam_related.DEFAULT_LIMIT)
    except ValueError:
        limit = fam_related.DEFAULT_LIMIT
    return (ask or fam_related.related)(uri=asked["uri"], title=asked["title"], text=None, scope=dict(SCOPE), exclude_app=APP, limit=limit)


def handle_get(app: Any, path: str, raw_query: str) -> Optional[tuple[int, bytes, str, dict[str, str]]]:
    """``(status, body, content type, headers)`` for the family routes; None when ``path`` is not one of them."""
    if path not in GET_PATHS:
        return None
    if path == fam_related.SCRIPT_PATH:
        return 200, RELATED_JS.encode("utf-8"), "application/javascript; charset=utf-8", {"Cache-Control": "no-cache"}
    if path == fam_open.SCRIPT_PATH:
        return 200, URI_LINKS_JS.encode("utf-8"), "application/javascript; charset=utf-8", {"Cache-Control": "no-cache"}
    query = parse_qs(raw_query)
    one = lambda key: (query.get(key) or [""])[0]  # noqa: E731
    status = 200
    if path == RELATED_PATH:
        body = related_answer(app.store, query, ask=getattr(app, "related_ask", None))
    elif path == RELATED_OPEN_PATH:
        body = fam_related.open_target(one("uri"), one("locator") or None)
    elif fam_open.parse(one("uri")) is None:
        status, body = 400, {"ok": False, "reason": "bad_uri"}
    elif path == OPEN_PATH:
        body = fam_open.open_target(one("uri"), one("locator") or None, full=True)
        status = 400 if body.get("reason") == "bad_uri" else 200
    else:
        body = fam_open.describe(one("uri"))
    return status, json.dumps(body, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", {"Cache-Control": "no-store"}


def handle_post(path: str, payload: Any) -> Optional[tuple[int, dict[str, Any]]]:
    """``POST /api/family/open {uri, locator?, start?, mode?}``: the hub opens it in the owning app's window."""
    if path != OPEN_PATH:
        return None
    if not isinstance(payload, dict):
        return 400, {"ok": False, "reason": "bad_request"}
    start = payload.get("start") is True
    body = fam_open.open_in_app(payload.get("uri"), payload.get("locator"), start=start,
                                mode="browser" if payload.get("mode") == "browser" else "window",
                                timeout_s=fam_open.START_TIMEOUT_S if start else 3.0)
    return int(body.get("status") or 200), body