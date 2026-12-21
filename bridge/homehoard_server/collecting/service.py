"""What can be done with a collection. The page, the phone and the agents call these same functions (``collection_*`` tools)."""
from __future__ import annotations

import json
import re
import threading
from pathlib import Path
from typing import Any, Callable, Iterable, Optional

from .. import maintenance as MT
from .. import tools as T
from ..family_related import address
from ..hoard_link import fam_docs, family, money
from ..intake import _local_file
from . import entry as E
from . import lists as LI
from . import match as M
from .store import GOALS, GONE, IN_HAND, SHAPES, Album, Batch, Problem, natural, new_id, number_key

HERMES, MERCATOR = "hermes", "mercator"
GRADES = ["Nuevo", "Casi nuevo", "Bueno", "Usado", "Dañado"]
MAX_SLOTS = 5000
MAX_WATCH = 60
CARRY = ("grade", "language", "spot", "origin", "acquired_on", "note")


def guarded(fn: Callable[..., dict[str, Any]]) -> Callable[..., dict[str, Any]]:
    """A tool whose problems reach the caller the way the rest of the app tells them."""
    def run(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
        try:
            return fn(ctx, a)
        except Problem as exc:
            raise T.ToolError(exc.code, exc.message, exc.hint) from exc
    run.__doc__, run.__name__ = fn.__doc__, fn.__name__
    return run


# ====================================================================== small things
def book(ctx: T.Ctx) -> Any:
    if ctx.collecting is None:
        raise T.ToolError("unavailable", "Las colecciones no están disponibles en este servidor.")
    return ctx.collecting


def open_album(ctx: T.Ctx, a: dict[str, Any]) -> Album:
    store = book(ctx)
    return store.album(store.resolve(T._arg(a, "collection", str, "")))


def uri_of(collection_id: str) -> str:
    return address("album", collection_id)


def cents(value: Any, what: str) -> Optional[int]:
    if value is None or value == "":
        return None
    got = money.to_cents(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else money.parse_cents(value)
    if got is None or got < 0:
        raise T.ToolError("invalid", f"{what}: escribe un importe, por ejemplo 12,50.")
    return got


def day(a: dict[str, Any], name: str) -> str:
    value = T._arg(a, name, str, "") or ""
    if not value:
        return ""
    found = LI._date(value)
    if not found:
        raise T.ToolError("invalid", f"{name}: escribe una fecha, por ejemplo 2026-10-03.")
    return found


def place_ref(ctx: T.Ctx, text: str) -> str:
    """Where a copy is kept: a room or a piece of furniture of the house when the words name one, and the words themselves if not."""
    text = str(text or "").strip()[:200]
    if not text:
        return ""
    kind, _, rid = text.partition(":")
    if kind in ("room", "container") and ctx.store.get("rooms" if kind == "room" else "containers", rid):
        return text
    try:
        found = T._resolve_location(ctx, text)
    except T.ToolError:
        return text
    return f"{found['kind']}:{found['id']}"


class Places:
    """Names of the places copies are kept in, read once per answer."""

    def __init__(self, ctx: T.Ctx):
        self.paths = T._paths(ctx)
        self.names: dict[str, str] = {}

    def name(self, ref: str) -> str:
        if not ref:
            return ""
        if ref not in self.names:
            kind, _, rid = ref.partition(":")
            row = self.paths[{"room": "rooms", "container": "containers"}[kind]].get(rid) if kind in ("room", "container") and rid else None
            if row is None:
                self.names[ref] = "" if kind in ("room", "container") and re.fullmatch(r"[0-9a-fA-F-]{16,}", rid) else ref
            else:
                whole = T._room_path(self.paths, row) if kind == "room" else T._item_path(self.paths, {"room_id": row.get("room_id"), "container_id": rid})
                room = row if kind == "room" else self.paths["rooms"].get(row.get("room_id"))
                head = T._room_path(self.paths, room) if room else ""
                short = whole.replace(head, room["name"], 1) if room and whole.startswith(head) and len(self.paths["homes"]) < 2 else whole
                self.names[ref] = short.replace(" › ", ", ")
        return self.names[ref]


def choose_series(album: Album, ref: str, *, required: bool = False) -> str:
    ref = str(ref or "").strip()
    if not ref:
        if required and len(album.series) != 1:
            raise T.ToolError("which_series", "¿De qué serie?", "Series: " + ", ".join(s["name"] for s in album.series[:40]))
        return album.series[0]["id"] if required else ""
    folded = MT.fold(ref)
    near = ([s for s in album.series if s["id"] == ref] or [s for s in album.series if folded in (MT.fold(s["name"]), MT.fold(s["code"]))]
            or [s for s in album.series if folded in MT.fold(s["name"])])
    if len(near) == 1:
        return near[0]["id"]
    raise T.ToolError("ambiguous" if near else "not_found", f"No hay una serie «{ref}» en «{album.collection['name']}»." if not near else f"Varias series se parecen a «{ref}».",
                      "Series: " + ", ".join(s["name"] for s in (near or album.series)[:40]))


def choose_pieces(album: Album, a: dict[str, Any], *, field: str = "pieces") -> list[dict[str, Any]]:
    """The pieces a call names: ids, or text such as «NB2 12, 14»."""
    given = a.get(field)
    values = given if isinstance(given, list) else [given] if given else []
    out: dict[str, dict[str, Any]] = {}
    series = choose_series(album, T._arg(a, "series", str, ""))
    for value in values:
        value = str(value).strip()
        value = value.rsplit("/", 1)[1] if value.startswith("hoard://") else value
        if value in album.by_id:
            out[value] = album.by_id[value]
            continue
        lines = E.read(album, value, series)
        bad = next((ln for ln in lines if ln["status"] != "found"), None)
        if bad or not lines:
            raise T.ToolError("ambiguous" if bad and bad["status"] == "ambiguous" else "not_found", f"No sé qué pieza es «{(bad or {}).get('text') or value}».",
                              "Puede ser: " + "; ".join(f"{i} = {album.label(album.by_id[i])}" for i in (bad or {}).get("choices", [])[:8]) if bad and bad.get("choices") else "Di la serie y el número, o usa el id.")
        for line in lines:
            out[line["piece_id"]] = album.by_id[line["piece_id"]]
    return list(out.values())


# ====================================================================== how things look from outside
def price_out(row: Optional[dict[str, Any]]) -> Optional[dict[str, Any]]:
    return {k: row[k] for k in ("id", "cents", "currency", "on_date", "source", "url", "grade")} if row else None


def copy_out(album: Album, copy: dict[str, Any], places: Places) -> dict[str, Any]:
    value = album.value_of(copy)
    out = {"id": copy["id"], "status": copy["status"], "grade": copy["grade"], "language": copy["language"], "place": copy["place"], "place_name": places.name(copy["place"]),
           "spot": copy["spot"], "cost_cents": copy["cost_cents"], "currency": copy["currency"], "acquired_on": copy["acquired_on"], "origin": copy["origin"],
           "photo": copy["photo"], "note": copy["note"], "best": bool(copy["best"]), "sale_ref": copy["sale_ref"], "value": price_out(value),
           "gone_on": copy["gone_on"], "gone_cents": copy["gone_cents"], "gone_to": copy["gone_to"]}
    return {k: v for k, v in out.items() if v not in (None, "", False)}


def piece_out(album: Album, piece: dict[str, Any], places: Places) -> dict[str, Any]:
    pid = piece["id"]
    copies = [copy_out(album, c, places) for c in album.copies.get(pid, [])]
    watch = album.watches.get(pid)
    out = {"id": pid, "series": piece["series_id"], "number": piece["number"], "name": piece["name"], "variant": piece["variant"], "rarity": piece["rarity"],
           "max_cents": piece["max_cents"], "note": piece["note"], "copies": copies, "watch": watch_out(watch), "wanted": bool(piece["wanted"]),
           "other": not copies and album.filled(piece)}                      # another version of the same number fills the slot
    return {k: v for k, v in out.items() if k in ("copies", "wanted") or v not in (None, "", [], False)}


def watch_out(watch: Optional[dict[str, Any]]) -> Optional[dict[str, Any]]:
    if not watch:
        return None
    return {"state": watch["state"], "shops": bool(watch["shops"]), "max_cents": watch["max_cents"], "offer": json.loads(watch["offer"]) if watch["offer"] else None,
            "error": watch["error"] or None, "checked_at": watch["checked_at"], "watcher": f"hoard://{HERMES}/watcher/{watch['watcher_id']}" if watch["watcher_id"] else None}


def summary(ctx: T.Ctx, album: Album, *, worth: bool = True) -> dict[str, Any]:
    c = album.collection
    return {"id": c["id"], "name": c["name"], "kind": c["kind"], "shape": c["shape"], "goal": c["goal"], "currency": c["currency"], "grades": album.grades, "place": c["place"],
            "place_name": Places(ctx).name(c["place"]), "note": c["note"], "rev": c["rev"], "updated_at": c["updated_at"], "uri": uri_of(c["id"]), "progress": album.progress(),
            "url": f"{ctx.app_url.rstrip('/')}/colecciones/{c['id']}", **({"worth": album.worth()} if worth else {})}


def series_out(album: Album) -> list[dict[str, Any]]:
    return [{"id": s["id"], "name": s["name"], "code": s["code"], "total": s["total"], "year": s["year"], "note": s["note"], "progress": album.progress(s["id"])} for s in album.series]


def whole(ctx: T.Ctx, album: Album) -> dict[str, Any]:
    """Everything the page needs of one collection, in one answer."""
    places = Places(ctx)
    codes: dict[str, list[str]] = {}
    for code, pid in album.codes.items():
        codes.setdefault(pid, []).append(code)
    pieces = [piece_out(album, p, places) for p in album.pieces]
    for row in pieces:
        if row["id"] in codes:
            row["codes"] = codes[row["id"]]
        if gone := album.gone.get(row["id"]):
            row["gone"] = [copy_out(album, c, places) for c in gone]
        shared = [p for p in album.prices.get(row["id"], []) if not p["copy_id"]]
        if shared:
            row["value"] = price_out(shared[0])
    return {**summary(ctx, album), "series": series_out(album), "pieces": pieces, "lots": [album.lot_view(lot) for lot in album.lots], "changes": book(ctx).journal(album.id, 12)}


# ====================================================================== collections and series
@guarded
def t_collections(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    store = book(ctx)
    show = T._arg(a, "show", str, "summary")
    if not a.get("collection") and show == "summary":
        rows = [store.album(c) for c in store.collections()]
        return {"collections": [summary(ctx, album) for album in rows]}
    album = open_album(ctx, a)
    out: dict[str, Any] = {"collection": summary(ctx, album), "series": series_out(album)}
    if show == "summary":
        return {**out, "lots": [album.lot_view(lot) for lot in album.lots]}
    if show == "changes":
        return {**out, "changes": store.journal(album.id, 50)}
    series, words = choose_series(album, T._arg(a, "series", str, "")), MT.fold(T._arg(a, "text", str, "") or "").split()
    places = Places(ctx)
    if show == "repeated":
        rows = [(p, c) for p, c in album.repeats() if not series or p["series_id"] == series]
    else:
        pieces = album.missing(series) if show == "missing" else [p for p in album.pieces if (not series or p["series_id"] == series) and (show != "watched" or p["id"] in album.watches)]
        rows = [(p, None) for p in pieces]
    rows = [r for r in rows if all(w in MT.fold(album.label(r[0]) + " " + r[0]["rarity"]) for w in words)]
    offset, limit = max(0, T._arg(a, "offset", int, 0)), min(max(1, T._arg(a, "limit", int, 100)), 500)
    page = rows[offset:offset + limit]
    out["pieces"] = [{**piece_out(album, p, places), "series": album.series_by_id[p["series_id"]]["name"], **({"repeated": c["id"]} if c else {})} for p, c in page]
    out.update({"total": len(rows), "next_offset": offset + limit if offset + limit < len(rows) else None, "show": show})
    if show in ("missing", "repeated"):
        out["text"] = swap_text(album, [p for p, _ in rows])
    return out


def swap_text(album: Album, pieces: Iterable[dict[str, Any]]) -> str:
    """The pieces the way people write them to each other: a line per series, runs folded, ``×2`` when there are several."""
    counts: dict[str, int] = {}
    for piece in pieces:
        counts[piece["id"]] = counts.get(piece["id"], 0) + 1
    lines = []
    for series in album.series:
        mine = [p for p in album.pieces if p["series_id"] == series["id"] and p["id"] in counts]
        if not mine:
            continue
        plain = [p["key"] for p in mine if counts[p["id"]] == 1 and p["key"] and not p["variant"]]
        rest = [" ".join(x for x in (p["key"] or p["name"], p["variant"], f"×{counts[p['id']]}" if counts[p["id"]] > 1 else "") if x)
                for p in mine if counts[p["id"]] > 1 or not p["key"] or p["variant"]]
        lines.append(f"{series['name']}{' (' + series['code'] + ')' if series['code'] else ''}: " + ", ".join(x for x in (E.compact(plain), *rest) if x))
    return "\n".join(lines)


def add_series(batch: Batch, album_id: str, row: dict[str, Any], position: float) -> dict[str, Any]:
    name = str(row.get("name") or row.get("code") or "").strip()[:160]
    if not name:
        raise Problem("invalid", "La serie necesita un nombre.")
    return batch.put("series", {"id": new_id(), "collection_id": album_id, "name": name, "code": str(row.get("code") or "").strip()[:12], "position": position,
                                "total": row.get("total"), "year": str(row.get("year") or "")[:20], "note": str(row.get("note") or "")[:2000]})


def add_piece(batch: Batch, album_id: str, series_id: str, position: float, **fields: Any) -> dict[str, Any]:
    text = lambda k, n: str(fields.get(k) or "").strip()[:n]  # noqa: E731
    return batch.put("pieces", {"id": new_id(), "collection_id": album_id, "series_id": series_id, "number": text("number", 40), "key": number_key(fields.get("number")),
                                "position": position, "name": text("name", 300), "variant": text("variant", 80), "rarity": text("rarity", 80),
                                "wanted": int(fields.get("wanted") is not False), "max_cents": fields.get("max_cents"), "note": text("note", 4000)})


def _total(value: Any) -> Optional[int]:
    if value in (None, ""):
        return None
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= MAX_SLOTS:
        raise T.ToolError("invalid", f"El total de una serie va de 0 a {MAX_SLOTS}.")
    return value


@guarded
def t_save(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    store = book(ctx)
    if a.get("delete"):
        album = open_album(ctx, a)
        if not a.get("confirm"):
            p = album.progress()
            raise T.ToolError("confirm", f"Se quitará «{album.collection['name']}» con sus {len(album.pieces)} piezas y {p['copies']} ejemplares.", "Repite con confirm=true. Se puede deshacer.")
        with store.change(album.id, "delete_collection", name=album.collection["name"]) as batch:
            for table in ("lot_pieces", "lots", "prices", "watches", "barcodes", "copies", "pieces", "series"):
                for row in store.rows(table, "collection_id=?", (album.id,)):
                    batch.drop(table, row["id"])
            batch.drop("collections", album.id)
        return {"status": "deleted", "id": album.id, "name": album.collection["name"], "change": store.journal(album.id, 1)[0]["id"]}
    shape, goal = T._arg(a, "shape", str, ""), T._arg(a, "goal", str, "")
    if shape and shape not in SHAPES or goal and goal not in GOALS:
        raise T.ToolError("invalid", "shape: " + ", ".join(SHAPES) + ". goal: " + ", ".join(GOALS))
    fields: dict[str, Any] = {k: v for k, v in (("name", T._arg(a, "name", str, "")), ("shape", shape), ("goal", goal), ("currency", (T._arg(a, "currency", str, "") or "").upper()[:3])) if v}
    for key in ("kind", "note"):
        if a.get(key) is not None:
            fields[key] = T._arg(a, key, str, "")[:2000]
    if a.get("place") is not None:
        fields["place"] = place_ref(ctx, T._arg(a, "place", str, ""))
    if a.get("grades") is not None:
        fields["grades"] = json.dumps([str(g).strip()[:40] for g in T._arg(a, "grades", list) if str(g).strip()][:20], ensure_ascii=False)
    if a.get("collection"):
        album = open_album(ctx, a)
    else:
        if not fields.get("name"):
            raise T.ToolError("invalid", "La colección necesita un nombre.")
        if any(MT.fold(c["name"]) == MT.fold(fields["name"]) for c in store.collections()):
            raise T.ToolError("exists", f"Ya hay una colección «{fields['name']}».", "Para cambiarla, pasa collection.")
        album = None
    cid = album.id if album else new_id()
    with store.change(cid, "edit_collection" if album else "new_collection", name=fields.get("name") or album.collection["name"]) as batch:
        batch.put("collections", {"id": cid, **fields} if album else {"id": cid, "grades": json.dumps(GRADES, ensure_ascii=False), **fields})
        last = max((s["position"] for s in album.series), default=0) if album else 0
        for row in T._arg(a, "series", list, []) or []:
            if not isinstance(row, dict):
                raise T.ToolError("invalid", "series es una lista de {name, code, total, year}.")
            _save_series(batch, album, cid, row, last := last + 1)
    return {"status": "saved" if album else "created", "collection": summary(ctx, fresh := store.album(store.resolve(cid))), "series": series_out(fresh), "change": store.journal(cid, 1)[0]["id"] if batch.rows else None}


def _save_series(batch: Batch, album: Optional[Album], cid: str, row: dict[str, Any], position: float) -> None:
    total = _total(row.get("total"))
    known = choose_series(album, str(row.get("id") or "")) if album and row.get("id") else ""
    if known and row.get("remove"):
        for piece in [p for p in album.pieces if p["series_id"] == known]:
            _drop_piece(batch, album, piece)
        batch.drop("series", known)
        return
    if known:
        changes = {k: str(row[k] or "").strip()[:160] for k in ("name", "code", "year", "note") if row.get(k) is not None}
        changes.update({"position": float(row["position"])} if isinstance(row.get("position"), (int, float)) else {})
        saved = batch.put("series", {"id": known, **{k: v for k, v in changes.items() if k != "name" or v}, **({"total": total} if "total" in row else {})})
        pieces = [p for p in album.pieces if p["series_id"] == known]
    else:
        saved, pieces = add_series(batch, cid, {**row, "total": total}, position), []
    if total:                                                      # the slots that are not in the list yet, so that what is missing can be seen
        have, last = {p["key"] for p in pieces}, max((p["position"] for p in pieces), default=0)
        for n in range(1, total + 1):
            if str(n) not in have:
                add_piece(batch, cid, saved["id"], n if not pieces else last + n, number=str(n))


def _drop_piece(batch: Batch, album: Album, piece: dict[str, Any]) -> None:
    for table, column in (("copies", "piece_id"), ("prices", "piece_id"), ("lot_pieces", "piece_id"), ("barcodes", "piece_id"), ("watches", "id")):
        for row in album.store.rows(table, f"{column}=?", (piece["id"],)):
            batch.drop(table, row["id"])
    batch.drop("pieces", piece["id"])


# ====================================================================== lists from outside
@guarded
def t_import(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    store = book(ctx)
    path = T._arg(a, "path", str, "")
    found = LI.table(T._arg(a, "text", str, "") or "", path or "")
    columns = {**LI.guess(found), **{k: v for k, v in (T._arg(a, "columns", dict, {}) or {}).items() if k in LI.FIELDS}}
    columns = {k: v for k, v in columns.items() if isinstance(v, int) and not isinstance(v, bool) and v >= 0}
    found, owned = LI.heading(found, columns), T._arg(a, "owned", str, "listed")
    if owned not in ("listed", "all"):
        raise T.ToolError("invalid", "owned: listed (lo que diga la lista) o all (las tengo todas).")
    rows, problems = LI.records(found, columns, series=T._arg(a, "series", str, "") or "", value_source=T._arg(a, "value_source", str, "") or "", value_date=day(a, "value_date"))
    if not rows:
        raise T.ToolError("empty", "La lista no tiene ninguna pieza.")
    if len(rows) > MAX_SLOTS * 4:
        raise T.ToolError("too_long", "La lista es demasiado larga. Impórtala por partes.")
    target = store.resolve(a["collection"]) if a.get("collection") else None
    name = (T._arg(a, "name", str, "") or (Path(path).stem.replace("_", " ") if path else "")).strip()
    if target is None and name:
        target = next((c for c in store.collections() if MT.fold(c["name"]) == MT.fold(name)), None)
    album = store.album(target) if target else None
    plan = _plan(album, rows, owned)
    out = {"kind": found["kind"], "columns": found["columns"], "mapping": columns, "sample": found["rows"][:8], "rows": len(rows), "problems": problems[:200], "problem_count": len(problems),
           "says_owned": any(r["quantity"] is not None for r in rows), "collection": {"id": target["id"], "name": target["name"]} if target else None, "name": name,
           "new_series": plan["new_series"], "new_pieces": plan["new_pieces"], "known_pieces": plan["known_pieces"], "new_copies": plan["new_copies"], "values": plan["values"]}
    if a.get("preview"):
        return {"status": "preview", **out}
    if target is None and not name:
        raise T.ToolError("invalid", "Falta el nombre de la colección.")
    cid = target["id"] if target else new_id()
    place = place_ref(ctx, T._arg(a, "place", str, "") or "")
    cache: dict[str, str] = {}
    with store.change(cid, "import", name=target["name"] if target else name, rows=len(rows), copies=plan["new_copies"], pieces=plan["new_pieces"]) as batch:
        if target is None:
            grades = list(dict.fromkeys(r["grade"] for r in rows if r["grade"]))[:20]
            batch.put("collections", {"id": cid, "name": name[:160], "kind": T._arg(a, "kind", str, "") or "", "shape": T._arg(a, "shape", str, "") or "card",
                                      "goal": T._arg(a, "goal", str, "") or "numbers", "grades": json.dumps(grades or GRADES, ensure_ascii=False)})
        _store_rows(ctx, batch, cid, album, rows, owned, place, cache, day(a, "acquired_on"), T._arg(a, "origin", str, "") or "")
    fresh = store.album(store.resolve(cid))
    return {"status": "imported", **out, "collection": summary(ctx, fresh), "series": series_out(fresh), "change": store.journal(cid, 1)[0]["id"] if batch.rows else None}


def _series_key(row: dict[str, Any]) -> str:
    return MT.fold(row["series"] or row["code"] or "").strip()


def _known_series(album: Optional[Album]) -> dict[str, str]:
    out: dict[str, str] = {}
    for series in album.series if album else ():
        for text in (series["name"], series["code"]):
            if text:
                out.setdefault(MT.fold(text).strip(), series["id"])
    return out


def _same_piece(album: Optional[Album], sid: str, row: dict[str, Any]) -> Optional[dict[str, Any]]:
    if not album or not sid:
        return None
    if row["number"]:
        rows = [p for p in album.keyed.get((sid, number_key(row["number"])), ()) if MT.fold(p["variant"]) == MT.fold(row["variant"])]
    else:
        rows = [p for p in album.pieces if p["series_id"] == sid and row["name"] and MT.fold(p["name"]) == MT.fold(row["name"]) and MT.fold(p["variant"]) == MT.fold(row["variant"])]
    if not rows and row["barcode"] and row["barcode"] in album.codes:
        return album.by_id[album.codes[row["barcode"]]]
    return rows[0] if rows else None


def _wanted_copies(row: dict[str, Any], owned: str) -> int:
    if row["quantity"] is not None:
        return row["quantity"]
    return 1 if owned == "all" or row["cost"] is not None or row["acquired_on"] or row["grade"] or row["place"] or row["spot"] else 0


def _plan(album: Optional[Album], rows: list[dict[str, Any]], owned: str) -> dict[str, Any]:
    """What an import would do, without doing it."""
    series, new_series, seen = _known_series(album), {}, {}
    out = {"new_pieces": 0, "known_pieces": 0, "new_copies": 0, "values": sum(1 for r in rows if r["value"] is not None)}
    for row in rows:
        key = _series_key(row)
        sid = series.get(key) or series.get(MT.fold(row["code"]).strip() or "\0") or (album.series[0]["id"] if album and not key and len(album.series) == 1 else "")
        if not sid:
            new_series.setdefault(key, row["series"] or row["code"] or "Serie 1")
        piece = _same_piece(album, sid, row)
        slot = piece["id"] if piece else (sid or key, number_key(row["number"]) or MT.fold(row["name"]), MT.fold(row["variant"]))
        out["known_pieces" if piece or slot in seen else "new_pieces"] += 1
        have = seen.get(slot, album.have(piece["id"]) if piece else 0)
        want = _wanted_copies(row, owned)
        out["new_copies"] += max(0, want - have)
        seen[slot] = max(have, want)
    return {**out, "new_series": list(new_series.values())}


def _store_rows(ctx: T.Ctx, batch: Batch, cid: str, album: Optional[Album], rows: list[dict[str, Any]], owned: str, place: str, cache: dict[str, str], bought: str, origin: str) -> None:
    """The second time the same list arrives nothing is repeated: blanks are filled and only the copies that are missing are added."""
    known, made, have, order = _known_series(album), {}, {}, {}
    last = max((s["position"] for s in album.series), default=0) if album else 0
    if album:
        for piece in album.pieces:
            order[piece["series_id"]] = max(order.get(piece["series_id"], 0), piece["position"])
    touched: set[str] = set()
    for row in rows:
        key = _series_key(row)
        sid = known.get(key) or known.get(MT.fold(row["code"]).strip() or "\0") or (album.series[0]["id"] if album and not key and len(album.series) == 1 else "")
        if not sid:
            last += 1
            sid = add_series(batch, cid, {"name": row["series"] or row["code"] or "Serie 1", "code": row["code"]}, last)["id"]
            known[key] = sid
            if row["code"]:
                known.setdefault(MT.fold(row["code"]).strip(), sid)
        slot = (sid, number_key(row["number"]) or MT.fold(row["name"]), MT.fold(row["variant"]))
        piece = made.get(slot) or _same_piece(album, sid, row)
        if piece is None:
            order[sid] = order.get(sid, 0) + 1
            piece = add_piece(batch, cid, sid, order[sid], **{k: row[k] for k in ("number", "name", "variant", "rarity", "note", "wanted")})
            touched.add(sid)
        else:
            blanks = {k: row[k] for k in ("name", "rarity", "note") if row[k] and not piece[k]}
            if row["wanted"] is not None:
                blanks["wanted"] = int(row["wanted"])
            if blanks:
                piece = batch.put("pieces", {"id": piece["id"], **blanks})
        made[slot] = piece
        pid = piece["id"]
        now = have.setdefault(pid, album.have(pid) if album else 0)
        for _ in range(max(0, _wanted_copies(row, owned) - now)):
            where = place
            if row["place"]:
                where = cache.setdefault(row["place"], place_ref(ctx, row["place"]))
            add_copy(batch, cid, pid, {**{k: row[k] for k in CARRY if k != "note"}, "place": where, "cost_cents": row["cost"], "acquired_on": row["acquired_on"] or bought, "origin": row["origin"] or origin})
            have[pid] += 1
        if row["value"] is not None:
            add_price(batch, cid, pid, row["value"], row["value_date"], row["value_source"], url=row["value_url"], grade=row["grade"], album=album)
        if row["barcode"]:
            learn_code(batch, cid, pid, row["barcode"])
    for sid in touched:
        _reorder(batch, cid, sid)


def _reorder(batch: Batch, cid: str, sid: str) -> None:
    """New slots go to the place of their number; pieces without one stay where the list put them."""
    rows = batch.store.rows("pieces", "series_id=?", (sid,), "position, id")
    if all(p["key"] for p in rows):
        ranked = sorted(rows, key=lambda p: (natural(p["key"]), p["variant"] != "", p["position"]))
        for at, piece in enumerate(ranked, 1):
            if piece["position"] != at:
                batch.put("pieces", {"id": piece["id"], "position": at})


def add_copy(batch: Batch, cid: str, pid: str, fields: dict[str, Any]) -> dict[str, Any]:
    currency = fields.get("currency") or (batch.store.row("collections", cid) or {}).get("currency") or "EUR"
    text = {k: str(fields.get(k) or "")[:2000] for k in (*CARRY, "place", "photo")}
    return batch.put("copies", {"id": new_id(), "piece_id": pid, "collection_id": cid, "status": fields.get("status") or "kept", **text, "cost_cents": fields.get("cost_cents"), "currency": currency})


def add_price(batch: Batch, cid: str, pid: str, amount: int, on_date: str, source: str, *, copy_id: str = "", url: str = "", grade: str = "", currency: str = "", album: Optional[Album] = None) -> dict[str, Any]:
    """A value always says when and where it comes from."""
    source = str(source or "").strip()[:200]
    if not source or not on_date:
        raise Problem("value_without_source", "Un valor necesita su fecha y de dónde sale.")
    currency = currency or (batch.store.row("collections", cid) or {}).get("currency") or "EUR"
    row = {"cents": amount, "currency": currency, "on_date": on_date, "source": source, "url": str(url or "")[:1000], "grade": grade or "", "copy_id": copy_id}
    for old in album.prices.get(pid, ()) if album else ():
        if all(old[k] == v for k, v in row.items()):
            return old
    return batch.put("prices", {"id": new_id(), "collection_id": cid, "piece_id": pid, **row})


def learn_code(batch: Batch, cid: str, pid: str, code: str) -> None:
    """The next time this barcode is read it is this piece."""
    old = batch.store.db.one("SELECT id, piece_id FROM barcodes WHERE collection_id=? AND code=?", (cid, code))
    if not old or old["piece_id"] != pid:
        batch.put("barcodes", {"id": old["id"] if old else new_id(), "collection_id": cid, "code": code, "piece_id": pid})
