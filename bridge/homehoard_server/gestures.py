"""The family's gestures, theme and fonts for this server, which is the standard library's: the same routes that
``hoard_link.fam_gestures`` adds to the other apps, and the script in every page."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from .hoard_link import fam_faults
from .hoard_link import fam_gestures as G

CHUNK = 256 * 1024


class Gestures:
    def __init__(self, app_id: str, name: str):
        self.info = G.describe(G.find_manifest(Path(__file__).parent), app_id, name, things=True)
        self.faults = fam_faults.site_of(app_id, Path(__file__).parent)

    @staticmethod
    def page(body: bytes) -> bytes:
        return G.inject_script(body)

    def get(self, handler: Any, path: str, query: str) -> bool:
        if (found := G.serve_file(path)) is not None:
            body, kind, cache = found
            handler._send(200, body, kind, {"Cache-Control": cache})
            return True
        if path == G.INFO_PATH:
            handler._json(200, self.info)
            return True
        if told := fam_faults.serve(self.faults, "GET", path, query):
            handler._json(*told)
            return True
        return self._hub(handler, "GET", path, query)

    def post(self, handler: Any, path: str, query: str) -> bool:
        if path.startswith(fam_faults.ROUTE + "/"):
            size = int(handler.headers.get("Content-Length") or 0)
            if size > fam_faults.MAX_REPORT:
                handler._json(413, {"ok": False, "code": "too_large"})
                return True
            told = fam_faults.serve(self.faults, "POST", path, raw=handler.rfile.read(size))
            handler._json(*(told or (404, {"ok": False, "code": "not_found"})))
            return True
        return self._hub(handler, "POST", path, query)

    @staticmethod
    def _hub(handler: Any, method: str, path: str, query: str) -> bool:
        """The few routes of the Hub that the gestures ask for, with this app's token, which never reaches the page."""
        if not path.startswith(G.HUB_PATH + "/"):
            return False
        target = path[len(G.HUB_PATH):]
        if ".." in target or not (G.POST_ALLOWED if method == "POST" else G.GET_ALLOWED).fullmatch(target):
            handler._json(404, {"ok": False, "error": "No encontrado", "code": "not_found"})
            return True
        headers = {k: v for k in ("Range", "If-None-Match", "Accept-Language") if (v := handler.headers.get(k))}
        body = None
        if method == "POST":
            size = int(handler.headers.get("Content-Length") or 0)
            if size > G.MAX_BODY:
                handler._json(413, {"ok": False, "code": "too_large"})
                return True
            body = handler.rfile.read(size)
            headers["Content-Type"] = handler.headers.get("Content-Type") or "application/json"
        slow = target.endswith("/open") or target == "/api/search"
        status, got, answer = G.ask_hub(method, target + (f"?{query}" if query else ""), body=body, headers=headers, timeout=90.0 if slow else 30.0)
        if answer is None:
            handler._json(503 if G.FILES.search(target) else 200, {"ok": False, "reason": "hub_unavailable"})
            return True
        with answer:
            data = answer.read()
        kind = got.pop("content-type", "application/octet-stream")
        handler._send(status, data, kind, {k.title(): v for k, v in got.items() if k in G._PASS and k != "content-length"})
        return True
