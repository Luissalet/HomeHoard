"""The day to day of a collection: put many things in at once, look one up, read a photo of several, know before buying."""
from __future__ import annotations

import base64
import re
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Optional

from .. import maintenance as MT
from .. import tools as T
from ..hoard_link import fam_docs, family, money
from ..hoard_link.fam_proposals import rehearsing
from ..intake import _local_file
from . import entry as E
from . import match as M
from . import service as S
from .store import GONE, IN_HAND, Album, Batch, Problem, new_id, number_key

guarded = S.guarded


def _picture(ctx: T.Ctx, value: str) -> str:
    """Store a picture given as a data address or as the path of a file and return its name."""
    store = S.book(ctx)
    if value.startswith("data:"):
        head, _, body = value.partition(",")
        if not re.fullmatch(r"data:image/(?:jpeg|png|webp);base64", head):
            raise T.ToolError("invalid", "La foto tiene que ser JPEG, PNG o WebP.")
        try:
            raw = base64.b64decode(body, validate=True)
        except ValueError as exc:
            raise T.ToolError("invalid", "La foto no llegó bien.") from exc
    else:
        raw = _local_file({"path": value}).read_bytes()
    return store.save_photo(new_id(), raw)


def _brief(album: Album, piece: dict[str, Any]) -> dict[str, Any]:
    out = {"id": piece["id"], "series": piece["series_id"], "series_name": album.series_by_id.get(piece["series_id"], {}).get("name"), "number": piece["number"], "name": piece["name"],
           "variant": piece["variant"], "have": album.have(piece["id"])}
    return {k: v for k, v in out.items() if v not in (None, "")}


# ====================================================================== many at once
def _explicit(album: Album, rows: list[Any]) -> list[dict[str, Any]]:
    out = []
    for row in rows:
        if not isinstance(row, dict):
            raise T.ToolError("invalid", "lines es una lista de {piece, quantity, grade, photo, code}.")
        quantity = row.get("quantity", 1)
        if isinstance(quantity, bool) or not isinstance(quantity, int) or not 1 <= quantity <= 999:
            raise T.ToolError("invalid", "La cantidad va de 1 a 999.")
        line = {"text": str(row.get("text") or row.get("number") or ""), "number": str(row.get("number") or ""), "quantity": quantity, "grade": str(row.get("grade") or "")[:40],
                "series_id": S.choose_series(album, str(row.get("series") or "")), "name": str(row.get("name") or "")[:300], "photo": str(row.get("photo") or ""), "code": E.barcode(row.get("code"))}
        piece = album.by_id.get(str(row.get("piece") or ""))
        if piece is None and row.get("piece"):
            raise T.ToolError("not_found", "Esa pieza ya no está en la colección.")
        if piece is None and line["number"] and line["series_id"]:
            piece = next(iter(album.keyed.get((line["series_id"], number_key(line["number"])), ())), None)
        out.append({**line, "status": "found", "piece_id": piece["id"]} if piece else {**line, "status": "unknown"})
    return out


def _resolve_lines(ctx: T.Ctx, album: Album, a: dict[str, Any]) -> list[dict[str, Any]]:
    series = S.choose_series(album, T._arg(a, "series", str, "") or "")
    lines = _explicit(album, T._arg(a, "lines", list, []) or [])
    if T._arg(a, "text", str, ""):
        lines += E.read(album, a["text"], series)
    if not lines:
        raise T.ToolError("empty", "Escribe qué piezas: por ejemplo, 12, 14, 20-27, dos del 31.")
    filled: set[Any] = set()
    count: dict[str, int] = {}
    for line in lines:                       # what each line would do, in order: the second of a number is already a repeat
        piece = album.by_id.get(line.get("piece_id") or "")
        if piece is None:
            continue
        have = count.get(piece["id"], album.have(piece["id"]))
        slot = piece["id"] if album.by_version else (piece["series_id"], piece["key"] or piece["id"])
        line["fills"] = bool(piece["wanted"]) and slot not in filled and not album.filled(piece)
        line["have"], line["repeated"] = have, max(0, have + line["quantity"] - 1) - max(0, have - 1)
        filled.add(slot)
        count[piece["id"]] = have + line["quantity"]
        line["piece"] = _brief(album, piece)
    for line in lines:
        for key in ("choices", "versions"):
            if key in line:
                line[key] = [_brief(album, album.by_id[i]) for i in line[key]]
    return lines


@guarded
def t_add(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    store, album = S.book(ctx), S.open_album(ctx, a)
    lines = _resolve_lines(ctx, album, a)
    good = [ln for ln in lines if ln["status"] == "found"]
    open_ = [ln for ln in lines if ln["status"] != "found"]
    makeable = [ln for ln in open_ if ln["status"] in ("unknown", "new_code") and (ln["number"] or ln.get("name")) and (ln["series_id"] or len(album.series) == 1)]
    totals = {"copies": sum(ln["quantity"] for ln in good), "fills": sum(1 for ln in good if ln["fills"]), "repeated": sum(ln["repeated"] for ln in good), "unresolved": len(open_)}
    if a.get("preview"):
        return {"status": "preview", "lines": lines, "totals": totals, "can_create": len(makeable)}
    if a.get("create"):
        good, open_ = good + makeable, [ln for ln in open_ if ln not in makeable]
    if not good:
        raise T.ToolError("unresolved", "No reconozco ninguna pieza en eso.", "; ".join(ln["text"] for ln in open_[:10]))
    if open_ and not a.get("skip_unknown", True):
        raise T.ToolError("unresolved", "Hay líneas sin resolver.", "; ".join(ln["text"] for ln in open_[:10]))
    count = sum(ln["quantity"] for ln in good)
    each, whole = S.cents(a.get("cost"), "Coste"), S.cents(a.get("cost_total"), "Coste total")
    costs = _split(whole, count) if whole is not None else [each] * count
    base = {"language": T._arg(a, "language", str, "") or "", "spot": T._arg(a, "spot", str, "") or "", "origin": T._arg(a, "origin", str, "") or "",
            "acquired_on": S.day(a, "acquired_on"), "place": S.place_ref(ctx, a["place"]) if T._arg(a, "place", str, "") else album.collection["place"]}
    grade, made, photos = T._arg(a, "grade", str, "") or "", [], {i: _picture(ctx, ln["photo"]) for i, ln in enumerate(good) if ln.get("photo")}
    with store.change(album.id, "add", text=(T._arg(a, "text", str, "") or "")[:200], copies=count, fills=totals["fills"]) as batch:
        for i, line in enumerate(good):
            pid = line.get("piece_id") or _new_piece(batch, album, line)
            for n in range(line["quantity"]):
                copy = S.add_copy(batch, album.id, pid, {**base, "grade": line["grade"] or grade, "cost_cents": costs[len(made)], "photo": photos.get(i, "") if n == 0 else ""})
                made.append((pid, copy["id"]))
            if line.get("code"):
                S.learn_code(batch, album.id, pid, line["code"])
        if a.get("_lot"):
            batch.put("lots", {"id": a["_lot"], "bought_on": base["acquired_on"] or store.today()})
        stopped = _stop_watching(batch, album, {pid for pid, _ in made})
    _tell_bought(ctx, album, stopped)
    fresh = store.album(store.resolve(album.id))
    return {"status": "added", "added": len(made), "fills": totals["fills"] + (fresh.progress()["have"] - album.progress()["have"] - totals["fills"] if a.get("create") else 0),
            "repeated": totals["repeated"], "unresolved": [ln["text"] or ln.get("code") for ln in open_], "copies": [c for _, c in made], "pieces": list(dict.fromkeys(p for p, _ in made)),
            "stopped_watching": len(stopped), "change": store.journal(album.id, 1)[0]["id"], "progress": fresh.progress(), "uri": S.uri_of(album.id)}


def _split(total: int, parts: int) -> list[Optional[int]]:
    """What was paid for all of it shared out, cent by cent."""
    low, rest = divmod(total, max(1, parts))
    return [low + (1 if i < rest else 0) for i in range(parts)]


def _new_piece(batch: Batch, album: Album, line: dict[str, Any]) -> str:
    sid = line["series_id"] or album.series[0]["id"]
    last = max((p["position"] for p in batch.store.rows("pieces", "series_id=?", (sid,))), default=0)
    piece = S.add_piece(batch, album.id, sid, last + 1, number=line["number"], name=line.get("name") or "")
    S._reorder(batch, album.id, sid)
    return piece["id"]


def _stop_watching(batch: Batch, album: Album, pieces: set[str]) -> list[dict[str, Any]]:
    """A slot that has just been filled is not looked for any more."""
    out = []
    for pid in pieces:
        for piece in album.siblings(album.by_id[pid]) if pid in album.by_id and not album.by_version else [{"id": pid}]:
            watch = album.watches.get(piece["id"])
            if watch:
                batch.drop("watches", watch["id"])
                out.append(watch)
    return out


def _tell_bought(ctx: T.Ctx, album: Album, watches: list[dict[str, Any]]) -> None:
    if rehearsing():
        return
    for watch in watches:
        if watch["watcher_id"]:
            args = {"watcher_id": watch["watcher_id"], "purchase_ref": S.address("piece", watch["id"])}
            ctx.spawn(lambda args=args: (ctx.family_call or family.call)(S.HERMES, "watcher_mark_bought", args, timeout=20))


# ====================================================================== one piece
def find_piece(ctx: T.Ctx, a: dict[str, Any]) -> tuple[Album, dict[str, Any]]:
    store = S.book(ctx)
    ref = T._arg(a, "piece", str, required=True)
    rid = ref.rsplit("/", 1)[1] if ref.startswith("hoard://") else ref
    row = store.row("pieces", rid)
    copy = None if row else store.row("copies", rid)
    if copy:
        row = store.row("pieces", copy["piece_id"])
    if row:
        album = store.album(store.resolve(row["collection_id"]))
        return album, album.by_id[row["id"]]
    album = S.open_album(ctx, a)
    found = S.choose_pieces(album, {**a, "pieces": [ref]})
    if len(found) != 1:
        raise T.ToolError("ambiguous", "Eso son varias piezas. Di una.")
    return album, found[0]


def card(ctx: T.Ctx, album: Album, piece: dict[str, Any]) -> dict[str, Any]:
    places = S.Places(ctx)
    pid = piece["id"]
    out = {**S.piece_out(album, piece, places), "collection": {"id": album.id, "name": album.collection["name"]}, "series_name": album.series_by_id[piece["series_id"]]["name"],
           "filled": album.filled(piece), "uri": S.address("piece", pid), "url": f"{ctx.app_url.rstrip('/')}/colecciones/{album.id}?pieza={pid}",
           "values": [{**S.price_out(p), **({"copy": p["copy_id"]} if p["copy_id"] else {})} for p in album.prices.get(pid, [])],
           "versions": [_brief(album, p) for p in album.siblings(piece) if p["id"] != pid], "codes": [c for c, i in album.codes.items() if i == pid],
           "lots": [album.lot_view(lot) for lot in album.lots if pid in album.lot_pieces.get(lot["id"], {})],
           "gone": [S.copy_out(album, c, places) for c in album.gone.get(pid, [])]}
    return out


@guarded
def t_piece(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    store, action = S.book(ctx), T._arg(a, "action", str, "get")
    if action == "create":
        album = S.open_album(ctx, a)
        sid = S.choose_series(album, T._arg(a, "series", str, "") or "", required=True)
        number, variant = T._arg(a, "number", str, "") or "", T._arg(a, "variant", str, "") or ""
        if not number and not a.get("name"):
            raise T.ToolError("invalid", "Una pieza necesita un número o un nombre.")
        if any(MT.fold(p["variant"]) == MT.fold(variant) for p in album.keyed.get((sid, number_key(number)), ())) and number:
            raise T.ToolError("exists", f"El {number} ya está en la serie.")
        with store.change(album.id, "new_piece", name=" ".join(x for x in (number, T._arg(a, "name", str, "")) if x)) as batch:
            piece = S.add_piece(batch, album.id, sid, max((p["position"] for p in album.pieces if p["series_id"] == sid), default=0) + 1,
                                **{k: a.get(k) for k in ("number", "name", "variant", "rarity", "note")}, max_cents=S.cents(a.get("max_price"), "Precio máximo"), wanted=a.get("wanted"))
            S._reorder(batch, album.id, sid)
            if E.barcode(a.get("barcode")):
                S.learn_code(batch, album.id, piece["id"], E.barcode(a["barcode"]))
        return _again(ctx, album, piece["id"], "created")
    album, piece = find_piece(ctx, a)
    pid = piece["id"]
    if action == "get":
        return {"piece": card(ctx, album, piece)}
    if action == "delete":
        if album.copies.get(pid) and not a.get("confirm"):
            raise T.ToolError("confirm", "Esa pieza tiene ejemplares en casa.", "Repite con confirm=true. Se puede deshacer.")
        with store.change(album.id, "delete_piece", name=album.label(piece)) as batch:
            S._drop_piece(batch, album, piece)
        return {"status": "deleted", "piece": pid, "change": store.journal(album.id, 1)[0]["id"]}
    if action == "update":
        fields = {k: T._arg(a, k, str, "")[:4000] for k in ("number", "name", "variant", "rarity", "note") if a.get(k) is not None}
        if "number" in fields:
            fields["key"] = number_key(fields["number"])
        if a.get("wanted") is not None:
            fields["wanted"] = int(bool(a["wanted"]))
        if "max_price" in a:
            fields["max_cents"] = S.cents(a["max_price"], "Precio máximo")
        if a.get("series"):
            fields["series_id"] = S.choose_series(album, a["series"])
        with store.change(album.id, "edit_piece", name=album.label(piece)) as batch:
            saved = batch.put("pieces", {"id": pid, **fields})
            if fields.keys() & {"key", "series_id"}:
                S._reorder(batch, album.id, saved["series_id"])
            if a.get("barcode"):
                code = E.barcode(a["barcode"])
                if not code:
                    raise T.ToolError("invalid", "Eso no es un código de barras.")
                S.learn_code(batch, album.id, pid, code)
        return _again(ctx, album, pid, "saved")
    if action == "copy" and not a.get("copy") and set(a) <= {"action", "piece", "collection", "photo", "best"} and album.copies.get(pid):
        a = {**a, "copy": album.copies[pid][0]["id"]}                  # a picture for the piece is for the copy in the album
    copy = _copy(album, piece, T._arg(a, "copy", str, "") or "", gone=action == "back")
    if action == "copy":
        fields = {k: T._arg(a, k, str, "")[:2000] for k in ("grade", "language", "spot", "origin") if a.get(k) is not None}
        fields.update({"note": T._arg(a, "note", str, "")[:2000]} if a.get("note") is not None else {})
        fields.update({"place": S.place_ref(ctx, a["place"])} if a.get("place") is not None else {})
        fields.update({"cost_cents": S.cents(a["cost"], "Coste")} if "cost" in a else {})
        fields.update({"acquired_on": S.day(a, "acquired_on")} if a.get("acquired_on") is not None else {})
        if a.get("status"):
            if a["status"] not in IN_HAND:
                raise T.ToolError("invalid", "status: " + ", ".join(IN_HAND))
            fields["status"] = a["status"]
        if a.get("photo") is not None:
            fields["photo"] = _picture(ctx, a["photo"]) if a["photo"] else ""
        with store.change(album.id, "edit_copy", name=album.label(piece)) as batch:
            if a.get("best"):
                for other in album.copies.get(pid, []):
                    batch.put("copies", {"id": other["id"], "best": int(other["id"] == copy["id"]), **({"status": "kept"} if other["id"] == copy["id"] else {})})
            batch.put("copies", {"id": copy["id"], **fields})
        return _again(ctx, album, pid, "saved")
    if action == "gone":
        how = T._arg(a, "how", str, "")
        if how not in GONE:
            raise T.ToolError("invalid", "how: " + ", ".join(GONE))
        with store.change(album.id, "gone", name=album.label(piece), how=how) as batch:
            batch.put("copies", {"id": copy["id"], "status": how, "best": 0, "gone_on": S.day(a, "on") or store.today(), "gone_cents": S.cents(a.get("price"), "Precio"), "gone_to": T._arg(a, "to", str, "") or ""})
        return _again(ctx, album, pid, "saved")
    if action == "back":
        with store.change(album.id, "back", name=album.label(piece)) as batch:
            batch.put("copies", {"id": copy["id"], "status": "kept", "gone_on": "", "gone_cents": None, "gone_to": ""})
        return _again(ctx, album, pid, "saved")
    if action == "remove":
        with store.change(album.id, "remove_copy", name=album.label(piece)) as batch:
            for price in store.rows("prices", "copy_id=?", (copy["id"],)):
                batch.drop("prices", price["id"])
            batch.drop("copies", copy["id"])
        return _again(ctx, album, pid, "saved")
    raise T.ToolError("invalid", "action: get, create, update, delete, copy, gone, back, remove")


def _copy(album: Album, piece: dict[str, Any], ref: str, *, gone: bool = False) -> dict[str, Any]:
    rows = (album.gone if gone else album.copies).get(piece["id"], [])
    ref = ref.rsplit("/", 1)[-1]
    found = [c for c in rows if c["id"] == ref] if ref else rows
    if len(found) == 1:
        return found[0]
    raise T.ToolError("not_found" if not found else "ambiguous", "No tienes ningún ejemplar de esa pieza." if not rows else "¿Qué ejemplar?", "; ".join(f"{c['id']} = {c['grade'] or 'sin estado'}" for c in rows[:10]))


def _again(ctx: T.Ctx, album: Album, pid: str, status: str) -> dict[str, Any]:
    store = album.store
    fresh = store.album(store.resolve(album.id))
    last = next(iter(store.journal(album.id, 1)), None)
    return {"status": status, "piece": card(ctx, fresh, fresh.by_id[pid]), "progress": fresh.progress(), "change": last["id"] if last else None}


# ====================================================================== where things are
def inside(ctx: T.Ctx, kind: str, rid: str) -> list[dict[str, Any]]:
    """What a room or a piece of furniture keeps of each collection."""
    store = S.book(ctx)
    if store.empty:
        return []
    rows = store.db.query("SELECT collection_id, count(*) n FROM copies WHERE place=? AND status IN ('kept','swap','sale') GROUP BY collection_id", (f"{kind}:{rid}",))
    names = {c["id"]: c["name"] for c in store.collections()}
    return [{"id": r["collection_id"], "name": names[r["collection_id"]], "count": r["n"], "uri": S.uri_of(r["collection_id"])} for r in rows if r["collection_id"] in names]


def kept(ctx: T.Ctx, query: str, limit: int = 5) -> list[dict[str, Any]]:
    """Pieces of the collections that answer «where is…», with the place of each copy."""
    store, places, out = S.book(ctx), S.Places(ctx), []
    for collection in store.collections():
        album = store.album(collection)
        matcher = M.Matcher(album)
        found = matcher.find(query)
        if matcher.verdict(found) == "no":
            continue
        for row in found[:limit]:
            piece = album.by_id[row["piece_id"]]
            if row["score"] >= max(M.MAYBE, found[0]["score"] - 0.15) and (copies := album.copies.get(piece["id"])):
                out.append({"id": piece["id"], "name": album.label(piece), "collection": collection["name"], "quantity": len(copies), "score": row["score"], "uri": S.address("piece", piece["id"]),
                            "location": "; ".join(dict.fromkeys(", ".join(x for x in (places.name(c["place"]), c["spot"]) if x) or "sin sitio apuntado" for c in copies))})
    return sorted(out, key=lambda r: -r["score"])[:limit]


# ====================================================================== a photo of several
def _ocr(ctx: T.Ctx, path: Path, lang: str) -> dict[str, Any]:
    if ctx.ocr is not None:
        return ctx.ocr(str(path), lang=lang)
    return fam_docs.ocr_image(str(path), lang=lang, blocks=True, timeout_s=150)


def read_photo(ctx: T.Ctx, album: Album, path: Path, boxes: Optional[list[Any]] = None, codes: Optional[list[Any]] = None, lang: str = "es", series: str = "") -> dict[str, Any]:
    """Which piece is in each part of a photo. ``boxes`` are ``[x, y, w, h]`` in its pixels; without them the text says where things are."""
    got = _ocr(ctx, path, lang)
    lines = [ln for ln in got.get("blocks") or got.get("lines") or [] if isinstance(ln, dict) and str(ln.get("text") or "").strip()] if got.get("ok", True) else []
    clean = [[float(v) for v in b[:4]] for b in boxes or [] if isinstance(b, (list, tuple)) and len(b) >= 4 and all(isinstance(v, (int, float)) for v in b[:4])]
    matcher, slots = M.Matcher(album), []
    if clean:
        parts = []
        for i, (box, inside_) in enumerate(zip(clean, M.group(lines, clean))):
            mine = [E.barcode(c) for c in (codes[i] if codes and i < len(codes) and isinstance(codes[i], list) else []) if E.barcode(c)]
            text = "\n".join(str(ln["text"]) for ln in inside_)
            found = matcher.find(text, codes=mine, series_id=series)
            parts.append({"box": box, "text": text, "codes": mine, "found": found, "status": "sure" if found and found[0]["why"] == "code" else matcher.verdict(found)})
    else:
        parts = M.from_text(matcher, lines, series)
    for part in parts:
        found, status = part["found"], part["status"]
        slots.append({"box": [round(v, 1) for v in part["box"]], "text": part["text"][:600], "codes": part.get("codes", []), "status": status, "score": found[0]["score"] if found else 0,
                      "piece": _brief(album, album.by_id[found[0]["piece_id"]]) if found and status != "no" else None,
                      "choices": [_brief(album, album.by_id[r["piece_id"]]) for r in found]})
    read = bool(got.get("ok", True))
    return {"slots": slots, "read": read, **({} if read else {"reason": got.get("kind") or "unavailable", "message": "No hay quien lea la foto: abre Kafka y repite, o escribe los números en orden."}),
            "sure": sum(1 for s in slots if s["status"] == "sure"), "engine": got.get("backend")}


@guarded
def t_photo(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    album = S.open_album(ctx, a)
    path = _local_file(a)
    out = read_photo(ctx, album, path, T._arg(a, "boxes", list, []), T._arg(a, "codes", list, []), T._arg(a, "lang", str, "es") or "es", S.choose_series(album, T._arg(a, "series", str, "") or ""))
    if not a.get("add"):
        return {"status": "read", "collection": {"id": album.id, "name": album.collection["name"]}, **out}
    lines = [{"piece": s["piece"]["id"], "quantity": 1, **({"code": s["codes"][0]} if s["codes"] else {})} for s in out["slots"] if s["status"] == "sure"]
    if not lines:
        return {"status": "read", **out}
    added = t_add(ctx, {"collection": album.id, "lines": lines, **{k: a[k] for k in ("grade", "place", "origin", "acquired_on") if a.get(k)}})
    return {**out, **added, "unresolved": [s for s in out["slots"] if s["status"] != "sure"]}


# ====================================================================== before buying
LIST = re.compile(r"(?:\d{1,4}[a-z]?\s*(?:,|;|\by\b|\band\b|&|\be\b|-|–|\bal?\b|\bto\b)\s*)+\d{1,4}[a-z]?", re.IGNORECASE)


@guarded
def t_check(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    store = S.book(ctx)
    text, code = T._arg(a, "text", str, "") or "", E.barcode(a.get("code")) or E.barcode(a.get("text"))
    if not text and not code:
        raise T.ToolError("invalid", "Di qué vas a comprar: el título del anuncio, el número o el código de barras.")
    price = S.cents(a.get("price"), "Precio")
    if price is None and (hit := next(iter(money.find_prices(text)), None)):
        price = money.to_cents(hit.amount)
    bare = re.sub(r"\d[\d.,]*\s*(?:€|eur\b|euros?\b|\$|£)|[€$£]\s*\d[\d.,]*", " ", text, flags=re.IGNORECASE)
    collections = [store.resolve(a["collection"])] if a.get("collection") else store.collections()
    if not collections:
        store.resolve("")
    answers = [r for c in collections if (r := _check_one(store.album(c), bare, code, price))]
    answers.sort(key=lambda r: -r["score"])
    if not answers:
        return {"verdict": "unknown", "says": "No se parece a nada de tus colecciones.", "price_cents": price}
    best = answers[0]
    return {**best, "price_cents": price, "others": [{"collection": r["collection"], "verdict": r["verdict"], "piece": r.get("piece")} for r in answers[1:4] if r["score"] >= M.MAYBE]}


def _check_one(album: Album, text: str, code: str, price: Optional[int]) -> Optional[dict[str, Any]]:
    head = {"collection": {"id": album.id, "name": album.collection["name"], "currency": album.collection["currency"]}}
    listed = LIST.search(text)
    if listed and not code:                                                 # «lote 12, 14, 20-27 de Norte Boreal»
        folded = MT.fold(text)
        spoken = [s["id"] for s in album.series if any(n and re.search(rf"(?<!\w){re.escape(MT.fold(n))}(?!\w)", folded) for n in (s["name"], s["code"]))]
        lines = E.read(album, listed.group(), spoken[0] if len(spoken) == 1 else "")
        known = [ln for ln in lines if ln["status"] == "found"]
        if len(known) >= 2 and (spoken or len(known) >= len(lines) * 0.8):
            taken, new = set(), []
            for line in known:
                piece = album.by_id[line["piece_id"]]
                slot = piece["id"] if album.by_version else (piece["series_id"], piece["key"])
                if piece["wanted"] and slot not in taken and not album.filled(piece):
                    taken.add(slot)
                    new.append(piece)
            total = sum(ln["quantity"] for ln in known)
            each = round(price / len(new)) if price is not None and new else None
            says = f"Son {total}: te faltan {len(new)} y {total - len(new)} ya las tienes." + (f" Cada una nueva sale a {money.format_cents(each, album.collection['currency'])}." if each is not None else "")
            return {**head, "verdict": "lot", "score": 0.9 if spoken else 0.7, "total": total, "new": [_brief(album, p) for p in new], "repeated": total - len(new), "cents_per_new": each, "says": says}
    matcher = M.Matcher(album)
    found = matcher.find(text, codes=[code] if code else [])
    if not found and code:
        return None
    if not found or found[0]["score"] < M.MAYBE:
        return None
    piece = album.by_id[found[0]["piece_id"]]
    copies = album.copies.get(piece["id"], [])
    versions = [p for p in album.siblings(piece) if p["id"] != piece["id"] and album.have(p["id"])]
    verdict = "have" if copies else "version" if versions and not album.by_version else "not_wanted" if not piece["wanted"] else "fills"
    lots = [v for lot in album.lots if not lot["bought_on"] and piece["id"] in album.lot_pieces.get(lot["id"], {}) and (v := album.lot_view(lot))["new"]]
    value = next(iter(p for p in album.prices.get(piece["id"], []) if not p["copy_id"]), None)
    name = album.label(piece)
    says = {"have": f"Ya la tienes: {name}" + (f", {len(copies)} ejemplares." if len(copies) > 1 else f" ({copies[0]['grade'].lower()})." if copies and copies[0]["grade"] else "."),
            "version": f"Tienes otra versión de {name}: {', '.join(p['variant'] or 'normal' for p in versions)}.", "not_wanted": f"{name} está en la lista, pero marcada como que no la buscas.",
            "fills": f"Te falta: {name}."}[verdict]
    half = [v for v in lots if v["have"]]
    if verdict == "fills" and half:
        says += f" Viene en «{half[0]['name']}», del que ya tienes {half[0]['have']} de {half[0]['total']}."
    over = price is not None and piece["max_cents"] is not None and price > piece["max_cents"]
    if over:
        says += f" Pasa de tu máximo, {money.format_cents(piece['max_cents'], album.collection['currency'])}."
    return {**head, "verdict": verdict, "score": found[0]["score"], "sure": matcher.verdict(found) == "sure" or found[0]["why"] == "code", "piece": _brief(album, piece), "copies": len(copies),
            "grades": [c["grade"] for c in copies if c["grade"]], "lots": lots, "value": S.price_out(value), "max_cents": piece["max_cents"], "over_max": over,
            "choices": [_brief(album, album.by_id[r["piece_id"]]) for r in found[1:4]], "says": says}


# ====================================================================== lots: things sold together
@guarded
def t_lots(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    store, album, action = S.book(ctx), S.open_album(ctx, a), T._arg(a, "action", str, "list")
    if action == "list":
        return {"lots": [album.lot_view(lot) for lot in album.lots]}
    ref = T._arg(a, "lot", str, "") or ""
    lot = next((x for x in album.lots if x["id"] == ref or MT.fold(x["name"]) == MT.fold(ref)), None) if ref else None
    if action != "save" and lot is None or ref and lot is None:
        raise T.ToolError("not_found", "No encuentro ese lote.", "Lotes: " + ", ".join(x["name"] for x in album.lots))
    if action == "save":
        fields = {k: T._arg(a, k, str, "")[:1000] for k in ("name", "url", "note") if a.get(k) is not None}
        if "price" in a:
            fields["price_cents"] = S.cents(a["price"], "Precio")
        lines = None
        if a.get("pieces"):
            lines = E.read(album, a["pieces"], S.choose_series(album, T._arg(a, "series", str, "") or "")) if isinstance(a["pieces"], str) else _explicit(album, [{"piece": i} for i in a["pieces"]])
            bad = [ln["text"] for ln in lines if ln["status"] != "found"]
            if bad or not lines:
                raise T.ToolError("unresolved", "Hay piezas del lote que no reconozco.", "; ".join(bad[:10]))
        if lot is None and not (fields.get("name") and lines):
            raise T.ToolError("invalid", "Un lote necesita un nombre y sus piezas.")
        lid = lot["id"] if lot else new_id()
        with store.change(album.id, "lot", name=fields.get("name") or lot["name"]) as batch:
            batch.put("lots", {"id": lid, "collection_id": album.id, **fields})
            if lines is not None:
                old = {r["piece_id"]: r for r in store.rows("lot_pieces", "lot_id=?", (lid,))}
                new: dict[str, int] = {}
                for line in lines:
                    new[line["piece_id"]] = new.get(line["piece_id"], 0) + line["quantity"]
                for pid, row in old.items():
                    if pid not in new:
                        batch.drop("lot_pieces", row["id"])
                for pid, quantity in new.items():
                    batch.put("lot_pieces", {"id": old[pid]["id"] if pid in old else new_id(), "collection_id": album.id, "lot_id": lid, "piece_id": pid, "quantity": quantity})
        fresh = store.album(store.resolve(album.id))
        return {"status": "saved", "lot": fresh.lot_view(next(x for x in fresh.lots if x["id"] == lid))}
    if action == "delete":
        with store.change(album.id, "delete_lot", name=lot["name"]) as batch:
            for row in store.rows("lot_pieces", "lot_id=?", (lot["id"],)):
                batch.drop("lot_pieces", row["id"])
            batch.drop("lots", lot["id"])
        return {"status": "deleted", "lot": lot["id"], "change": store.journal(album.id, 1)[0]["id"]}
    if action == "buy":
        inside = album.lot_pieces.get(lot["id"], {})
        paid = a.get("cost") if a.get("cost") is not None else money.from_cents(lot["price_cents"]) if lot["price_cents"] is not None else None
        return t_add(ctx, {"collection": album.id, "lines": [{"piece": pid, "quantity": n} for pid, n in inside.items()], "origin": T._arg(a, "origin", str, "") or lot["name"], "_lot": lot["id"],
                           **({"cost_total": str(paid)} if paid is not None else {}), **{k: a[k] for k in ("grade", "place", "acquired_on") if a.get(k)}})
    raise T.ToolError("invalid", "action: list, save, buy, delete")


@guarded
def t_undo(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    store = S.book(ctx)
    change = T._arg(a, "change", int, None)
    if change:
        row = store.db.one("SELECT collection_id FROM journal WHERE id=?", (change,))
        if not row:
            raise T.ToolError("not_found", "No encuentro ese cambio.")
        done = store.undo(row["collection_id"], change)
        cid = row["collection_id"]
    else:
        cid = store.resolve(T._arg(a, "collection", str, "") or "")["id"]
        done = store.undo(cid)
    left = store.row("collections", cid)
    return {"status": "undone", **done, "collection": S.summary(ctx, store.album(left), worth=False) if left else None}
