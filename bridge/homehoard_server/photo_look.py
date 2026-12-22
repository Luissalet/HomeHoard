"""Inventory from photos: what a drawer, a shelf or a room holds, read from one or several photos of it.

The photos are kept in ``<data>/photo-looks/<id>`` while they wait, so a phone that goes to sleep or a model that is off
loses nothing. The local vision model lists what it sees; what is new, what has more units than were written down and
what was written down somewhere else become one proposal over the place, to keep or discard thing by thing. What should be
there and is not seen is only told: a photo does not prove that something is gone."""
from __future__ import annotations

import base64
import binascii
import difflib
import json
import re
import shutil
import threading
import uuid
from pathlib import Path
from typing import Any, Callable, Iterable, Optional

from . import APP_ID
from . import maintenance as MT
from . import tools as T
from .hoard_link import family
from .hoard_link.agentkit import AppError
from .hoard_link.atomic import write_bytes_atomic, write_text_atomic

PATH = "/api/photo-looks"
MAX_PHOTOS = 8
MAX_PHOTO = 25 * 1024 * 1024
KNOWN = 150                     # things of the place told to the model
RETRY_MS = 3 * 60_000           # a look that found no model tries again when somebody opens the place
KEEP_MS = 14 * 86_400_000
WAITING = {"no_model", "hub_down", "timeout", "gpu_busy"}
DATA = re.compile(r"^data:image/(jpeg|png|webp);base64,(.+)$", re.S)
KINDS = {b"\xff\xd8\xff": "jpg", b"\x89PNG": "png", b"RIFF": "webp"}
MIME = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}

SCHEMA = {"type": "object", "additionalProperties": False, "required": ["things"], "properties": {"things": {"type": "array", "maxItems": 120, "items": {
    "type": "object", "additionalProperties": False, "required": ["name", "known", "count", "photo", "box", "detail", "tags"], "properties": {
        "name": {"type": "string"}, "known": {"type": "string"}, "count": {"type": "integer"}, "photo": {"type": "integer"},
        "box": {"type": "array", "items": {"type": "integer"}, "minItems": 4, "maxItems": 4}, "detail": {"type": "string"},
        "tags": {"type": "array", "items": {"type": "string"}}}}}}}

ASK = {
    "es": """Haces el inventario de una casa. Las fotos, numeradas desde 1 en su orden, son de este sitio: {place}.
Lista las cosas sueltas que se ven y que alguien querrá encontrar otro día. Una entrada por cosa:
- name: su nombre corto en español de España, como se dice en casa («Taladro», «Pilas AA», «Cinta aislante»).
- known: si es una de las cosas ya apuntadas, su clave (k1, k2…); si no, "".
- count: cuántas se ven. La misma cosa en dos fotos se cuenta una vez.
- photo: el número de la foto en que mejor se ve. box: su recuadro [izquierda, arriba, derecha, abajo], de 0 a 1000.
- detail: marca, modelo, color o medida si se leen o se ven; si no, "".
- tags: solo de estas, las que le vayan: {tags}. Si ninguna, [].
No pongas paredes, suelo, personas, sombras ni el propio mueble. No inventes lo que hay dentro de algo cerrado: pon la caja.
Si no distingues qué es, no lo pongas.
Ya apuntadas aquí:
{known}{note}""",
    "en": """You take the inventory of a home. The photos, numbered from 1 in their order, show this place: {place}.
List the loose things you can see that somebody will want to find another day. One entry per thing:
- name: its short everyday name in English ("Drill", "AA batteries", "Electrical tape").
- known: if it is one of the things already written down, its key (k1, k2…); otherwise "".
- count: how many are seen. The same thing in two photos counts once.
- photo: the number of the photo that shows it best. box: its rectangle [left, top, right, bottom], from 0 to 1000.
- detail: brand, model, colour or size if they can be read or seen; otherwise "".
- tags: only from these, the ones that suit it: {tags}. If none, [].
Leave out walls, floor, people, shadows and the furniture itself. Do not make up what is inside something closed: put the box.
If you cannot tell what it is, leave it out.
Already written down here:
{known}{note}"""}

SAYS = {
    "es": {"request": "Inventario con fotos", "new": "Se ve en la foto {n}", "more": "En las fotos se ven {seen} y había {had} apuntadas", "moved": "Se ve aquí, en la foto {n}, y estaba apuntado en {where}",
           "nothing": "Todo lo que se ve ya estaba apuntado.", "empty": "No se distingue ninguna cosa en las fotos."},
    "en": {"request": "Inventory from photos", "new": "Seen in photo {n}", "more": "The photos show {seen} and {had} were written down", "moved": "Seen here, in photo {n}, and written down in {where}",
           "nothing": "Everything in the photos was already written down.", "empty": "Nothing can be made out in the photos."}}


def _n(value: Any) -> Any:
    """A quantity as it is said: 3 and not 3.0."""
    return int(value) if isinstance(value, float) and value.is_integer() else value


def _summary(look: dict[str, Any]) -> str:
    es = look["lang"] == "es"
    new, moved, more = len(look["added"]), len(look["moved"]), len(look["more"])
    parts = [n and t for n, t in (
        (new, (f"{new} nueva" if new == 1 else f"{new} nuevas") if es else f"{new} new"),
        (moved, (f"{moved} de otro sitio" if es else f"{moved} from another place")),
        (more, (f"{more} con más unidades" if es else f"{more} with more units")))]
    said = ", ".join(p for p in parts if p)
    return said[:1].upper() + said[1:] if said else SAYS[look["lang"]]["empty" if not look["same"] else "nothing"]


def _photo(value: Any) -> tuple[bytes, str]:
    """The bytes of a photo sent by a page (data URL) or named by its path on this computer."""
    if isinstance(value, str) and (found := DATA.match(value)):
        try:
            raw = base64.b64decode(found[2], validate=True)
        except (binascii.Error, ValueError) as exc:
            raise T.ToolError("invalid", "Una de las fotos no se puede leer.") from exc
    elif isinstance(value, str) and value.strip():
        path = Path(value.strip().strip('"')).expanduser()
        if not path.is_file():
            raise T.ToolError("not_found", f"No existe la foto {value}.")
        if path.stat().st_size > MAX_PHOTO:
            raise T.ToolError("too_large", "Cada foto puede pesar hasta 25 MB.")
        raw = path.read_bytes()
    else:
        raise T.ToolError("invalid", "Cada foto es una imagen o la ruta de una en este ordenador.")
    ext = next((e for head, e in KINDS.items() if raw.startswith(head)), None)
    if ext is None or (ext == "webp" and raw[8:12] != b"WEBP"):
        raise T.ToolError("invalid", "Las fotos van en JPEG, PNG o WebP.", "Las del iPhone en HEIC se convierten al elegirlas en la página.")
    return raw, ext


def _crop(raw: bytes, box: list[int]) -> Optional[bytes]:
    """The piece of a photo, when this Python has Pillow. Without it the page cuts them."""
    try:
        import io

        from PIL import Image, ImageOps
        with Image.open(io.BytesIO(raw)) as image:
            image = ImageOps.exif_transpose(image).convert("RGB")
            left, top, right, bottom = _margins(box)
            piece = image.crop((int(left * image.width), int(top * image.height), int(right * image.width), int(bottom * image.height)))
            piece.thumbnail((900, 900))
            out = io.BytesIO()
            piece.save(out, "JPEG", quality=86)
            return out.getvalue()
    except Exception:  # noqa: BLE001 - no Pillow, or a photo it cannot open
        return None


def _margins(box: list[int]) -> tuple[float, float, float, float]:
    """The rectangle as fractions of the photo with some air around it."""
    left, top, right, bottom = (v / 1000 for v in box)
    air = 0.08 * max(right - left, bottom - top)
    return max(0.0, left - air), max(0.0, top - air), min(1.0, right + air), min(1.0, bottom + air)


def _clean(answer: Any, photos: int, tags: Iterable[str]) -> list[dict[str, Any]]:
    """What the model said, checked field by field: a wrong one is dropped, not trusted."""
    rows = answer.get("things") if isinstance(answer, dict) else None
    known_tags = {MT.fold(t): t for t in tags}
    out = []
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        name = re.sub(r"\s+", " ", row["name"]).strip(" .")[:80] if isinstance(row.get("name"), str) else ""
        if not name:
            continue
        count, photo, box = row.get("count"), row.get("photo"), row.get("box")
        count = min(count, 999) if isinstance(count, int) and not isinstance(count, bool) and count > 0 else 1
        photo = photo if isinstance(photo, int) and 1 <= photo <= photos else 1
        good = isinstance(box, list) and len(box) == 4 and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in box)
        box = [int(max(0, min(1000, v))) for v in box] if good else None
        if box and (box[2] - box[0] < 12 or box[3] - box[1] < 12):
            box = None
        given = row.get("tags") if isinstance(row.get("tags"), list) else []
        out.append({"name": name[:1].upper() + name[1:], "known": str(row.get("known") or "").strip().lower(), "count": count, "photo": photo, "box": box,
                    "detail": re.sub(r"\s+", " ", str(row.get("detail") or "")).strip()[:200],
                    "tags": list(dict.fromkeys(known_tags[MT.fold(str(t))] for t in given if MT.fold(str(t)) in known_tags))[:4]})
    return out


def _alike(name: str, items: Iterable[dict[str, Any]]) -> Optional[dict[str, Any]]:
    """The thing of the place with that name, one letter or a plural apart."""
    want = MT.fold(name)
    scored = [(difflib.SequenceMatcher(None, want, MT.fold(i.get("name") or "")).ratio(), i) for i in items]
    best = max(scored, key=lambda s: s[0], default=(0, None))
    return best[1] if best[0] >= 0.88 else None


class Looks:
    """The looks of one server. ``ask`` is the family's chat (tests put their own)."""

    def __init__(self, app: Any, ask: Optional[Callable[..., dict[str, Any]]] = None):
        self.app, self.dir = app, app.paths.data / "photo-looks"
        self.ask = ask or family.chat
        self.lock, self.running = threading.RLock(), set()

    # ------------------------------------------------------------------ on disk
    def _folder(self, look: str) -> Path:
        if not re.fullmatch(r"[0-9a-f]{32}", look or ""):
            raise T.ToolError("not_found", "Esas fotos ya no están.")
        return self.dir / look

    def read(self, look: str) -> dict[str, Any]:
        try:
            return json.loads((self._folder(look) / "look.json").read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise T.ToolError("not_found", "Esas fotos ya no están.") from exc

    def _write(self, look: dict[str, Any]) -> dict[str, Any]:
        with self.lock:
            folder = self._folder(look["id"])
            folder.mkdir(parents=True, exist_ok=True)
            write_text_atomic(folder / "look.json", json.dumps(look, ensure_ascii=False))
        return look

    def photo(self, look: str, n: int) -> Optional[Path]:
        return next((p for e in MIME if (p := self._folder(look) / f"{n}.{e}").is_file()), None)

    def crop_file(self, item: str) -> Path:
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", item or ""):
            raise T.ToolError("not_found", "Esa foto no está.")
        return self.dir / "crops" / f"{item}.jpg"

    def all(self) -> list[dict[str, Any]]:
        out = []
        for file in self.dir.glob("*/look.json"):
            try:
                out.append(json.loads(file.read_text(encoding="utf-8")))
            except (OSError, ValueError):
                continue
        return sorted(out, key=lambda x: -x["at"])

    def forget(self, look: str) -> dict[str, Any]:
        shutil.rmtree(self._folder(look), ignore_errors=True)
        return {"ok": True}

    def tidy(self) -> None:
        """Old looks and the pieces of photos of things that were never kept go."""
        now = self.app.ctx.now_ms()
        for look in self.all():
            if now - look["at"] > KEEP_MS:
                self.forget(look["id"])
        for file in (self.dir / "crops").glob("*.jpg"):
            if now - file.stat().st_mtime * 1000 > KEEP_MS:
                file.unlink(missing_ok=True)

    # ------------------------------------------------------------------ looking
    def start(self, place: str, photos: Any, *, note: str = "", lang: str = "es", wait: bool = False) -> dict[str, Any]:
        loc = T._resolve_location(self.app.ctx, place)
        if not isinstance(photos, list) or not photos:
            raise T.ToolError("invalid", "Hace falta al menos una foto.")
        if len(photos) > MAX_PHOTOS:
            raise T.ToolError("invalid", f"Caben {MAX_PHOTOS} fotos cada vez.", "Haz el resto en otra tanda.")
        ready = [_photo(p) for p in photos]
        self.tidy()
        look = {"id": uuid.uuid4().hex, "place": {"kind": loc["kind"], "id": loc["id"], "name": loc["name"], "path": loc["path"]}, "photos": len(ready), "note": str(note or "").strip()[:400],
                "lang": "en" if str(lang).lower().startswith("en") else "es", "status": "looking", "at": self.app.ctx.now_ms(), "tried_at": 0, "error": "", "proposal": "", "summary": "",
                "added": [], "moved": [], "more": [], "same": [], "missing": []}
        folder = self._folder(look["id"])
        folder.mkdir(parents=True)
        for n, (raw, ext) in enumerate(ready, 1):
            write_bytes_atomic(folder / f"{n}.{ext}", raw)
        self._write(look)
        return self.again(look["id"], wait=wait)

    def again(self, look_id: str, *, wait: bool = False) -> dict[str, Any]:
        look = self.read(look_id)
        with self.lock:
            if look_id in self.running or look["status"] == "done":
                return look
            self.running.add(look_id)
            self._write({**look, "status": "looking", "error": "", "tried_at": self.app.ctx.now_ms()})
        if wait:
            self._run(look_id)
        else:
            threading.Thread(target=self._run, args=(look_id,), name="photo-look", daemon=True).start()
        return self.read(look_id)

    def _run(self, look_id: str) -> None:
        try:
            look = self.read(look_id)
            try:
                look = self._look(look)
            except (T.ToolError, AppError) as exc:
                look = {**look, "status": "failed", "error": exc.message}
            except Exception as exc:  # noqa: BLE001 - told on the page; the photos stay
                look = {**look, "status": "failed", "error": f"{type(exc).__name__}: {exc}"[:300]}
            if self._folder(look_id).is_dir():                      # not forgotten meanwhile
                self._write(look)
                if look["status"] == "done":                       # it takes the place of the earlier ones; what they proposed stays
                    for old in self.all():
                        if old["id"] != look_id and old["status"] == "done" and old["place"]["id"] == look["place"]["id"] and old["at"] <= look["at"]:
                            self.forget(old["id"])
                self.app.emit("homehoard.photos.looked", {"id": look_id, "place": look["place"]["id"], "status": look["status"], "title": look["place"]["name"]})
        finally:
            with self.lock:
                self.running.discard(look_id)

    def _look(self, look: dict[str, Any]) -> dict[str, Any]:
        ctx, words = self.app.ctx, SAYS[look["lang"]]
        with ctx.store.lock:
            p = T._paths(ctx)
            kind, rid = look["place"]["kind"], look["place"]["id"]
            here = self.app.things._inside(p, kind, rid)
            tags = sorted({t["name"] for t in p["tags"].values()})
        keys = {f"k{n}": i for n, i in enumerate(sorted(here, key=lambda i: MT.fold(i.get("name") or ""))[:KNOWN], 1)}
        known = "\n".join(f"{k}: {i['name']}" + (f" ×{_n(i['quantity'])}" if i.get("quantity", 1) != 1 else "") for k, i in keys.items()) or ("(nada)" if look["lang"] == "es" else "(nothing)")
        note = (("\nDice la persona: " if look["lang"] == "es" else "\nThe person says: ") + look["note"]) if look["note"] else ""
        images = [path.read_bytes() for n in range(1, look["photos"] + 1) if (path := self.photo(look["id"], n))]
        answer = self.ask([{"role": "user", "content": ASK[look["lang"]].format(place=look["place"]["path"], tags=", ".join(tags[:60]) or "-", known=known, note=note)}],
                          capability="vision", images=images, json=SCHEMA, temperature=0.1, effort="off", max_tokens=6000, timeout=280.0)
        if not answer.get("ok"):
            why = answer.get("code") if answer.get("code") in WAITING else answer.get("error")
            return {**look, "status": "waiting" if why in WAITING else "failed", "error": str(why or "failed") if why in WAITING else str(answer.get("detail") or why)[:300]}
        if not isinstance(answer.get("json"), dict):
            return {**look, "status": "failed", "error": "bad_answer"}
        return self._propose(look, _clean(answer["json"], look["photos"], tags), here, keys, words)

    def _propose(self, look: dict[str, Any], seen: list[dict[str, Any]], here: list[dict[str, Any]], keys: dict[str, dict[str, Any]], words: dict[str, str]) -> dict[str, Any]:
        ctx = self.app.ctx
        p, rid = T._paths(ctx), look["place"]["id"]
        loaned = T._loaned_quantities(ctx)
        furniture = {MT.fold(c.get("name") or "") for c in p["containers"].values()} | {MT.fold(look["place"]["name"])}
        matched: dict[str, dict[str, Any]] = {}
        fresh: dict[str, dict[str, Any]] = {}
        for row in seen:
            item = _alike(row["name"], here) or keys.get(row["known"])     # the name wins over a key the model mixed up
            if item:
                old = matched.setdefault(item["id"], {**row, "record": item})
                old["count"] = max(old["count"], row["count"])
            elif MT.fold(row["name"]) not in furniture:
                old = fresh.setdefault(MT.fold(row["name"]), row)
                old["count"] = max(old["count"], row["count"])
        coming, asked = self._already_proposed(look["place"]["path"])
        by_name: dict[str, list[dict[str, Any]]] = {}
        for item in p["items"].values():
            by_name.setdefault(MT.fold(item.get("name") or ""), []).append(item)
        calls, added, moved, more, same = [], [], [], [], []
        for key, row in fresh.items():
            if key in coming:                                           # it already waits in another proposal: the same thing, not a second one
                item, pid = coming[key]
                added.append({"name": row["name"], "quantity": row["count"], "photo": row["photo"], "box": row["box"], "item": item, "proposal": pid})
                continue
            twins = by_name.get(key, [])
            if len(twins) == 1 and not loaned.get(twins[0]["id"]) and T._item_path(p, twins[0]):
                where = T._item_path(p, twins[0])
                if pid := asked.get((twins[0]["id"], "place", look["place"]["path"])):
                    moved.append({"item": twins[0]["id"], "name": twins[0]["name"], "from": where, "proposal": pid})
                    continue
                calls.append(("home_move_item", {"item": twins[0]["id"], "location": rid}, words["moved"].format(n=row["photo"], where=" › ".join(where.split(" › ")[2:]) or where)))
                moved.append({"item": twins[0]["id"], "name": twins[0]["name"], "from": where})
                continue
            args = {"name": row["name"], "location": rid, "quantity": row["count"], **({"note": row["detail"]} if row["detail"] else {}), **({"tags": row["tags"]} if row["tags"] else {})}
            calls.append(("home_add_item", args, words["new"].format(n=row["photo"])))
            added.append({"name": row["name"], "quantity": row["count"], "photo": row["photo"], "box": row["box"]})
        for iid, row in matched.items():
            had = row["record"].get("quantity", 1)
            if row["count"] != had and (pid := asked.get((iid, "quantity", row["count"]))):
                more.append({"item": iid, "name": row["record"]["name"], "seen": row["count"], "had": _n(had), "proposal": pid})
                continue
            if not row["record"].get("stock_unit") and isinstance(had, int) and row["count"] > had:
                calls.append(("home_update_item", {"item": iid, "quantity": row["count"]}, words["more"].format(seen=row["count"], had=had)))
                more.append({"item": iid, "name": row["record"]["name"], "seen": row["count"], "had": had})
            else:
                same.append({"item": iid, "name": row["record"]["name"], "seen": row["count"], "had": _n(had)})
        open_here = [i for i in here if (i.get("container_id") == rid if look["place"]["kind"] == "container" else not i.get("container_id"))]
        missing = [{"item": i["id"], "name": i["name"], "had": _n(i.get("quantity", 1))} for i in open_here
                   if i["id"] not in matched and float(i.get("quantity", 1) or 0) > float(loaned.get(i["id"], 0))]
        look = {**look, "status": "done", "error": "", "added": added, "moved": moved, "more": more, "same": same, "missing": sorted(missing, key=lambda m: MT.fold(m["name"]))}
        look["summary"] = _summary(look)
        if calls:
            core = self.app.proposals.core
            pid = core.open(f"hoard://{APP_ID}/{look['place']['kind']}/{rid}", words["request"], agent="Home", bind=False)["id"]
            new = iter([row for row in added if "item" not in row])
            for name, args, reason in calls:
                done = self.app.proposals.call(name, args, {"X-Hoard-Proposal": pid}, {"reason": reason})
                if name == "home_add_item":
                    row = next(new)
                    row["item"] = done["item"]["id"]
            core.ready(pid, look["summary"])
            look["proposal"] = pid
        for row in added:
            if self.crop_file(row["item"]).is_file():
                row["cut"] = True
            elif row["box"] and (path := self.photo(look["id"], row["photo"])) and (piece := _crop(path.read_bytes(), row["box"])):
                self.keep_crop(row["item"], piece)
                row["cut"] = True
        return look

    def _already_proposed(self, path: str) -> tuple[dict[str, tuple[str, str]], dict[tuple[str, str, Any], str]]:
        """What other proposals already ask for: the new things for this place by name, and the changes to those it has, each with its proposal."""
        core, coming, asked = self.app.proposals.core, {}, {}
        for row in core.list(status="ready,open", limit=100)["proposals"]:
            for c in core.get(row["id"], check=False)["changes"]:
                if c["status"] != "pending" or not c["uri"].startswith(f"hoard://{APP_ID}/item/"):
                    continue
                if c["op"] == "insert" and not c["path"] and isinstance(c["after"], dict) and c["after"].get("place") == path:
                    coming[MT.fold(c["after"].get("name") or "")] = (c["uri"].rsplit("/", 1)[1], row["id"])
                elif c["path"] in ("place", "quantity") and isinstance(c["after"], (str, int)):
                    asked[(c["uri"].rsplit("/", 1)[1], c["path"], c["after"])] = row["id"]
        return coming, asked

    # ------------------------------------------------------------------ the photo of each new thing
    def keep_crop(self, item: str, raw: bytes) -> None:
        path = self.crop_file(item)
        path.parent.mkdir(parents=True, exist_ok=True)
        write_bytes_atomic(path, raw)

    def crops(self, look_id: str, pieces: Any) -> dict[str, Any]:
        """The pieces cut by the page, by thing."""
        look, kept = self.read(look_id), 0
        mine = {row.get("item"): row for row in look["added"] if row.get("item")}
        for item, value in (pieces if isinstance(pieces, dict) else {}).items():
            if item in mine:
                raw, _ = _photo(value)
                self.keep_crop(item, raw)
                mine[item]["cut"], kept = True, kept + 1
                live = _live(self.app.ctx, item)
                if live and not live.get("photo_uri"):              # kept before its photo arrived
                    self.app.ctx.store.put("items", {**live, "photo_uri": self.data_url(item)})
        self._write(look)
        return {"ok": True, "kept": kept}

    def data_url(self, item: str) -> Optional[str]:
        """The photo that a thing gets when it is kept."""
        try:
            path = self.crop_file(item)
        except T.ToolError:
            return None
        if not path.is_file():
            return None
        raw = path.read_bytes()
        kind = next((MIME[e] for head, e in KINDS.items() if raw.startswith(head)), "image/jpeg")
        return f"data:{kind};base64," + base64.b64encode(raw).decode("ascii")

    # ------------------------------------------------------------------ what the pages see
    def listing(self, place: str) -> dict[str, Any]:
        """The looks at a place that still say something: under way, waiting for the model, or with things to decide or to know."""
        kind, _, rid = place.partition(":")
        rows = [x for x in self.all() if x["place"]["id"] == rid and x["place"]["kind"] == kind]
        now = self.app.ctx.now_ms()
        for row in rows:
            stuck = row["status"] == "looking" and row["id"] not in self.running           # the server stopped half way
            if stuck or (row["status"] == "waiting" and now - row["tried_at"] > RETRY_MS):
                self.again(row["id"])
        shown = [self.public(self.read(x["id"])) for x in rows]
        last = next((x["id"] for x in shown if x["status"] == "done"), "")          # of those already read, only the last one speaks
        return {"ok": True, "looks": [x for x in shown if x["status"] != "done" or x["id"] == last]}

    def public(self, look: dict[str, Any]) -> dict[str, Any]:
        """A look with what is still to decide of each thing."""
        pending = {iid for pid in self._proposals(look) for _, iid in self._undecided(look, pid)}
        mark = lambda rows: [{**r, "pending": r.get("item") in pending} for r in rows]  # noqa: E731
        return {**look, "added": mark(look["added"]), "moved": mark(look["moved"]), "more": mark(look["more"]), "pending": len(pending)}

    @staticmethod
    def _proposals(look: dict[str, Any]) -> list[str]:
        """Its own proposal and the earlier ones that already asked for something seen in it."""
        return list(dict.fromkeys(pid for pid in (look["proposal"], *(r.get("proposal") for k in ("added", "moved", "more") for r in look[k])) if pid))

    def _undecided(self, look: dict[str, Any], pid: str) -> list[tuple[str, str]]:
        """The changes of a proposal that are still to decide and are about this look, with their thing."""
        mine = {r.get("item") for k in ("added", "moved", "more") for r in look[k]}
        try:
            changes = self.app.proposals.core.get(pid, check=False)["changes"]
        except AppError:
            return []
        return [(c["id"], iid) for c in changes if c["status"] == "pending" and (iid := c["uri"].rsplit("/", 1)[1]) in mine]

    def decide(self, look_id: str, keep: Any, discard: Any) -> dict[str, Any]:
        """Keep or discard by thing (their ids, or ``all``), for the page of the phone."""
        look = self.read(look_id)
        if not (pids := self._proposals(look)):
            raise T.ToolError("invalid", "No hay nada que decidir en estas fotos.")
        for pid in pids:
            waiting = self._undecided(look, pid)
            pick = lambda want: [cid for cid, iid in waiting if want == "all" or iid in set(want if isinstance(want, list) else [])]  # noqa: E731, B023
            if (kept := pick(keep)) + (gone := pick(discard)):
                self.app.proposals.core.decide(pid, keep=kept, discard=gone)
        return self.public(look)

    # ------------------------------------------------------------------ routes
    def get(self, handler: Any, path: str, query: dict[str, list[str]], base: str = PATH) -> bool:
        if path == base:
            handler._json(200, self.listing((query.get("place") or [""])[0]))
        elif found := re.fullmatch(re.escape(base) + r"/crop/([A-Za-z0-9_-]{1,80})", path):
            file = self.crop_file(found[1])
            if file.is_file():
                raw = file.read_bytes()
                handler._send(200, raw, next((MIME[e] for head, e in KINDS.items() if raw.startswith(head)), "image/jpeg"), {"Cache-Control": "private, max-age=600"})
            else:
                handler._json(404, {"error": "No encontrado"})
        elif found := re.fullmatch(re.escape(base) + r"/([0-9a-f]{32})", path):
            handler._json(200, {"ok": True, "look": self.public(self.read(found[1]))})
        elif found := re.fullmatch(re.escape(base) + r"/([0-9a-f]{32})/photo/(\d)", path):
            file = self.photo(found[1], int(found[2]))
            if file:
                handler._send(200, file.read_bytes(), MIME[file.suffix[1:]], {"Cache-Control": "private, max-age=600"})
            else:
                handler._json(404, {"error": "No encontrado"})
        else:
            return False
        return True

    def post(self, handler: Any, path: str, limit: int, base: str = PATH) -> bool:
        if path != base and not path.startswith(base + "/"):
            return False
        body = handler._body(limit)
        body = body if isinstance(body, dict) else {}
        if path == base:
            handler._json(200, {"ok": True, "look": self.public(self.start(str(body.get("place") or "").partition(":")[2] or str(body.get("place") or ""), body.get("photos"), note=body.get("note") or "", lang=body.get("lang") or "es"))})
            return True
        look, _, verb = path[len(base) + 1:].partition("/")
        work = {"again": lambda: {"ok": True, "look": self.public(self.again(look))}, "forget": lambda: self.forget(look), "crops": lambda: self.crops(look, body.get("crops")),
                "decide": lambda: {"ok": True, "look": self.decide(look, body.get("keep"), body.get("discard"))}}.get(verb)
        if work is None:
            handler._json(404, {"error": "No encontrado"})
            return True
        try:
            handler._json(200, work())
        except AppError as exc:
            raise T.ToolError(exc.code, exc.message) from exc
        return True


def _live(ctx: T.Ctx, item: str) -> Optional[dict[str, Any]]:
    row = ctx.store.get("items", item)
    return row if row and row.get("deleted_at") is None else None


def t_photo_inventory(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    if ctx.looks is None:
        raise T.ToolError("unavailable", "El inventario con fotos necesita el servidor de Home.")
    if a.get("look"):
        look = ctx.looks.again(T._arg(a, "look", str), wait=True)
    else:
        look = ctx.looks.start(T._arg(a, "location", str, required=True), a.get("photos"), note=T._arg(a, "note", str, "") or "", lang=T._arg(a, "lang", str, "es"), wait=True)
    seen = ctx.looks.public(look)
    out = {k: seen[k] for k in ("status", "summary", "place", "added", "moved", "more", "same", "missing", "error")}
    out["added"] = [{k: v for k, v in row.items() if k in ("item", "name", "quantity", "photo")} for row in out["added"]]
    if look["status"] == "waiting":
        out["hint"] = "The photos are kept. Call again with this look when the vision model is on."
    return {**out, "look": look["id"], "proposal": look["proposal"] or None, "url": f"{ctx.app_url.rstrip('/')}/{look['place']['kind']}/{look['place']['id']}"}


PHOTO_TOOLS = [
    T.Tool("home_photo_inventory", T._d("Read photos of a room, a shelf or a drawer and propose what is in them. Hacer inventario con fotos.",
                                        "The local vision model lists what it sees. New things, things written down elsewhere and larger quantities become one proposal over the place, to keep or discard one by one; "
                                        "nothing is written before. It also returns what was already written down (same) and what should be there and is not seen (missing). With the model off the photos wait: status waiting.",
                                        "qué hay en este cajón, apunta lo que se ve en la foto, inventariar la estantería, falta algo aquí"),
           T._obj({"location": T.LOCATION, "photos": {"type": "array", "minItems": 1, "maxItems": MAX_PHOTOS, "items": {"type": "string"}, "description": "Paths of the photos on this computer, or data URLs."},
                   "note": T.S("Anything that helps to recognise what is there."), "lang": T.S("Language of the names.", enum=["es", "en"]), "look": T.S("Look again at photos that were waiting.")}), False, t_photo_inventory),
]
