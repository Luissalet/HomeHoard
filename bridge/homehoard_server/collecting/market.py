"""What a collection asks of the world: watch what is missing, swap or sell what is repeated, and what it is worth.

The watching is done by Hermes and the listings by Mercator, both through the hub. Without them nothing is lost: what was asked
for waits here and is asked again later, less and less often while nobody answers."""
from __future__ import annotations

import json
import logging
import threading
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Optional

from .. import maintenance as MT
from .. import tools as T
from ..family_related import address
from ..hoard_link import family, money
from . import desk as D
from . import entry as E
from . import service as S
from .store import Album, new_id

log = logging.getLogger("homehoard.collecting")
guarded = S.guarded
EVERY_S = 20 * 60
SLOWEST_S = 6 * 3600


def _call(ctx: T.Ctx, app: str, tool: str, args: dict[str, Any], timeout: float = 25) -> dict[str, Any]:
    return (ctx.family_call or family.call)(app, tool, args, timeout=timeout)


def _refused(raw: dict[str, Any]) -> str:
    """The app answered and said no; empty when it was the hub or the app that did not answer."""
    return str(raw.get("error") or "No se pudo.")[:300] if raw.get("status") in (400, 404, 409, 422) else ""


# ====================================================================== watching what is missing
def _title(album: Album, piece: dict[str, Any]) -> str:
    series = album.series_by_id[piece["series_id"]]
    parts = [album.collection["kind"], piece["name"], piece["variant"], series["name"], piece["number"] or ""]
    return " ".join(x for x in parts if x)[:200]


def _start(ctx: T.Ctx, album: Album, piece: dict[str, Any], shops: bool, max_cents: Optional[int], watcher: str = "") -> dict[str, Any]:
    """Ask Hermes to look for one piece; the same piece always gives back the same watcher."""
    price = float(money.from_cents(max_cents)) if max_cents is not None else None
    ref, title = address("piece", piece["id"]), _title(album, piece)
    if watcher:
        raw = _call(ctx, S.HERMES, "watcher_update", {"watcher_id": watcher, "enabled": True, "config_patch": {"policies": {"price_threshold": price}} if shops else {"settings": {"price_ceiling": price}}})
    elif shops:
        raw = _call(ctx, S.HERMES, "watcher_add", {"title": title, "source_ref": ref, **({"max_price": price} if price is not None else {})})
    else:
        words = [w for w in (piece["name"], piece["number"].split("/")[0].strip()) if w]
        raw = _call(ctx, S.HERMES, "watcher_create", {"name": title[:120], "mode": "secondhand", "interval_min": 180, "notes": ref,
                                                     "config": {"pack": "generic", "queries": [title[:120], " ".join([*words, album.series_by_id[piece["series_id"]]["name"]])[:120]], "source_ref": ref,
                                                                "settings": {"include_all": words[:1], **({"price_ceiling": price} if price is not None else {})}}})
    if not raw.get("ok"):
        said = _refused(raw)
        return {"state": "failed" if said else "waiting", "error": said or "Hermes no responde. Se pedirá otra vez."}
    result = raw.get("result") or {}
    return {"state": "watching", "error": "", "watcher_id": str(result.get("watcher_id") or result.get("id") or watcher)}


def _look(ctx: T.Ctx, watch: dict[str, Any], currency: str) -> Optional[dict[str, Any]]:
    """What Hermes has seen for one watcher; None when it did not answer."""
    if watch["shops"]:
        raw = _call(ctx, S.HERMES, "watcher_get", {"watcher_id": watch["watcher_id"]})
        if not raw.get("ok"):
            return {"state": "failed", "error": _refused(raw)} if _refused(raw) else None
        seen = raw.get("result") or {}
        best = next((b for b in seen.get("best_prices") or [] if b.get("currency") == currency), None) or next(iter(seen.get("best_prices") or []), None)
        target = next((t for t in seen.get("targets") or [] if best and t.get("id") == best.get("target_id")), {})
        offer = {"cents": money.to_cents(best["price"]), "currency": best.get("currency") or currency, "title": str(best.get("label") or "")[:300], "shop": str(best.get("retailer") or "")[:120],
                 "url": str(target.get("url") or ""), "seen": best.get("checked_at")} if best else None
    else:
        raw = _call(ctx, S.HERMES, "listings_list", {"watcher_id": watch["watcher_id"], "statuses": ["new", "seen", "saved"], "order": "score", "limit": 10})
        if not raw.get("ok"):
            return {"state": "failed", "error": _refused(raw)} if _refused(raw) else None
        rows = [r for r in (raw.get("result") or {}).get("listings") or [] if r.get("price") is not None and (watch["max_cents"] is None or money.to_cents(r["price"]) <= watch["max_cents"])]
        best = min(rows, key=lambda r: r["price"], default=None)
        offer = {"cents": money.to_cents(best["price"]), "currency": best.get("currency") or currency, "title": str(best.get("title") or "")[:300], "shop": str(best.get("location_text") or "")[:120],
                 "url": str(best.get("url") or ""), "seen": best.get("last_seen_ts") or best.get("first_seen_ts")} if best else None
    if offer and not offer["url"].startswith(("http://", "https://")):
        offer["url"] = ""
    fits = offer is not None and (watch["max_cents"] is None or offer["currency"] != currency or offer["cents"] <= watch["max_cents"])
    return {"state": "found" if fits else "watching", "error": "", "offer": json.dumps(offer, ensure_ascii=False, sort_keys=True) if offer else ""}


def refresh(ctx: T.Ctx, album: Album, only: Optional[set[str]] = None) -> dict[str, int]:
    """Ask again for what is waiting and read what has been seen. Stops at the first silence: asking sixty times does not wake anyone."""
    store, out = album.store, {"asked": 0, "found": 0, "watching": 0, "silent": 0}
    rows = [w for w in album.watches.values() if (only is None or w["id"] in only) and w["id"] in album.by_id]
    for i, watch in enumerate(rows):
        piece = album.by_id[watch["id"]]
        got = _start(ctx, album, piece, bool(watch["shops"]), watch["max_cents"], watch["watcher_id"]) if watch["state"] == "waiting" or not watch["watcher_id"] else _look(ctx, watch, album.collection["currency"])
        if got is None or got["state"] == "waiting":
            out["silent"] = len(rows) - i
            break
        out["asked"] += 1
        fresh = got["state"] == "found" and (watch["state"] != "found" or got.get("offer") != watch["offer"])
        store.note("watches", watch["id"], checked_at=store.now(), **got)
        out[got["state"]] = out.get(got["state"], 0) + 1
        if fresh:
            offer = json.loads(got["offer"])
            ctx.emit("homehoard.collection.found", {"piece": address("piece", piece["id"]), "title": album.label(piece), "collection": album.collection["name"], "price": offer["cents"] / 100,
                                                    "currency": offer["currency"], "url": offer["url"], "shop": offer["shop"]})
    return out


@guarded
def t_watch(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    store, album, action = S.book(ctx), S.open_album(ctx, a), T._arg(a, "action", str, "list")
    if action == "list":
        return _watch_list(ctx, album)
    if action == "refresh":
        got = refresh(ctx, album, {p["id"] for p in S.choose_pieces(album, a)} if a.get("pieces") else None)
        return {**_watch_list(ctx, store.album(store.resolve(album.id))), "refreshed": got, "reachable": got["silent"] == 0}
    pieces = S.choose_pieces(album, a) if a.get("pieces") else album.missing(S.choose_series(album, T._arg(a, "series", str, "") or "")) if a.get("missing") else []
    if not pieces:
        raise T.ToolError("invalid", "Di qué piezas: sus números, o missing=true para todas las que faltan.")
    if action == "stop":
        mine = [album.watches[p["id"]] for p in pieces if p["id"] in album.watches]
        with store.change(album.id, "unwatch", count=len(mine)) as batch:
            for watch in mine:
                batch.drop("watches", watch["id"])
        for watch in mine:
            if watch["watcher_id"]:
                ctx.spawn(lambda w=watch["watcher_id"]: _call(ctx, S.HERMES, "watcher_update", {"watcher_id": w, "enabled": False}))
        return {**_watch_list(ctx, store.album(store.resolve(album.id))), "status": "stopped", "count": len(mine)}
    if action != "start":
        raise T.ToolError("invalid", "action: list, start, stop, refresh")
    owned = [p for p in pieces if album.filled(p)]
    pieces = [p for p in pieces if not album.filled(p)] if a.get("missing") or owned and not a.get("even_if_owned") else pieces
    if not pieces:
        raise T.ToolError("owned", "Esas ya las tienes.", "Pasa even_if_owned=true si buscas otra igual.")
    if len(pieces) > S.MAX_WATCH:
        raise T.ToolError("too_many", f"Son {len(pieces)} piezas; Hermes vigila mejor hasta {S.MAX_WATCH} a la vez.", "Elige las que más te interesan o una serie.")
    ceiling, shops = S.cents(a.get("max_price"), "Precio máximo"), not a.get("second_hand")
    asked: dict[str, dict[str, Any]] = {}
    for piece in pieces:                                            # once Hermes is silent the rest are left waiting without asking
        limit = ceiling if ceiling is not None else piece["max_cents"]
        old = album.watches.get(piece["id"])
        keep = old["watcher_id"] if old and bool(old["shops"]) == shops else ""
        silent = any(r["state"] == "waiting" for r in asked.values())
        asked[piece["id"]] = {"state": "waiting", "error": "Hermes no responde. Se pedirá otra vez."} if silent else _start(ctx, album, piece, shops, limit, keep)
    with store.change(album.id, "watch", count=len(pieces)) as batch:
        for piece in pieces:
            limit = ceiling if ceiling is not None else piece["max_cents"]
            batch.put("watches", {"id": piece["id"], "collection_id": album.id, "shops": int(shops), "max_cents": limit, "watcher_id": "", "offer": "", "checked_at": None, **asked[piece["id"]]})
            if ceiling is not None and ceiling != piece["max_cents"]:
                batch.put("pieces", {"id": piece["id"], "max_cents": ceiling})
    states = [r["state"] for r in asked.values()]
    return {**_watch_list(ctx, store.album(store.resolve(album.id))), "status": "watching", "count": len(pieces), "skipped_owned": len(owned), "waiting": states.count("waiting"), "failed": states.count("failed")}


def _watch_list(ctx: T.Ctx, album: Album) -> dict[str, Any]:
    order = {"found": 0, "watching": 1, "waiting": 2, "failed": 3}
    rows = [{**D._brief(album, album.by_id[pid]), "uri": address("piece", pid), "watch": S.watch_out(w), "filled": album.filled(album.by_id[pid])} for pid, w in album.watches.items() if pid in album.by_id]
    rows.sort(key=lambda r: (order.get(r["watch"]["state"], 9), (r["watch"]["offer"] or {}).get("cents") or 0))
    return {"collection": {"id": album.id, "name": album.collection["name"]}, "watches": rows}


class Lookout:
    """Reads what Hermes has seen from time to time. While it does not answer, it waits twice as long each time."""

    def __init__(self, ctx: T.Ctx):
        self.ctx, self.wake, self.stopped, self.failures = ctx, threading.Event(), False, 0
        self.thread: Optional[threading.Thread] = None

    def start(self) -> None:
        self.thread = threading.Thread(target=self._run, name="homehoard-lookout", daemon=True)
        self.thread.start()

    def stop(self) -> None:
        self.stopped = True
        self.wake.set()

    def turn(self) -> float:
        """One round; the seconds to wait for the next."""
        store, asked, silent = self.ctx.collecting, 0, 0
        for collection in store.collections():
            if store.db.scalar("SELECT count(*) FROM watches WHERE collection_id=?", (collection["id"],), 0) and not silent:
                got = refresh(self.ctx, store.album(collection))
                asked, silent = asked + got["asked"], silent + got["silent"]
        self.failures = self.failures + 1 if silent and not asked else 0
        return min(SLOWEST_S, EVERY_S * 2 ** min(self.failures, 8))

    def _run(self) -> None:
        wait = 60.0
        while not self.wake.wait(wait) and not self.stopped:
            try:
                wait = self.turn()
            except Exception:  # noqa: BLE001 - the next round starts afresh
                log.exception("the round of the collections failed")
                wait = EVERY_S


# ====================================================================== what it is worth
@guarded
def t_value(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    store, action = S.book(ctx), T._arg(a, "action", str, "report")
    if action == "report":
        album = S.open_album(ctx, a)
        rows = [{**D._brief(album, p), "copy": c["id"], "grade": c["grade"], "cost_cents": c["cost_cents"], "value": S.price_out(album.value_of(c))} for p in album.pieces for c in album.copies.get(p["id"], [])]
        rows.sort(key=lambda r: -((r["value"] or {}).get("cents") or -1))
        limit = min(max(1, T._arg(a, "limit", int, 50)), 500)
        return {"collection": S.summary(ctx, album), "copies": rows[:limit], "total": len(rows), "report": f"{ctx.app_url.rstrip('/')}/colecciones/{album.id}/informe"}
    if action == "remove":
        row = store.row("prices", T._arg(a, "value", str, required=True))
        if not row:
            raise T.ToolError("not_found", "Ese valor ya no está.")
        with store.change(row["collection_id"], "remove_value") as batch:
            batch.drop("prices", row["id"])
        return {"status": "removed", "change": store.journal(row["collection_id"], 1)[0]["id"]}
    if action != "set":
        raise T.ToolError("invalid", "action: report, set, remove")
    copy = store.row("copies", a["copy"].rsplit("/", 1)[-1]) if isinstance(a.get("copy"), str) and a["copy"] else None
    if a.get("copy") and not copy:
        raise T.ToolError("not_found", "Ese ejemplar ya no está.")
    album = store.album(store.resolve(copy["collection_id"])) if copy else S.open_album(ctx, a)
    pieces = [album.by_id[copy["piece_id"]]] if copy else S.choose_pieces(album, a)
    if not pieces:
        raise T.ToolError("invalid", "Di de qué pieza o de qué ejemplar es el valor.")
    done = 0
    amount, grade = S.cents(a.get("amount"), "Valor"), T._arg(a, "grade", str, "") or ""
    with store.change(album.id, "value", count=len(pieces)) as batch:
        for piece in pieces:
            source, url, when, value, currency = T._arg(a, "source", str, "") or "", T._arg(a, "url", str, "") or "", S.day(a, "date"), amount, ""
            if a.get("from_offer"):                                 # the offer Hermes has seen, with its shop and its day
                watch = album.watches.get(piece["id"])
                offer = json.loads(watch["offer"]) if watch and watch["offer"] else None
                if not offer:
                    continue
                value, currency, url = offer["cents"], offer["currency"], offer["url"]
                source = f"Oferta vista en {offer['shop'] or 'internet'}"
                when = (MT.day_of(offer["seen"] * 1000).isoformat() if offer.get("seen") else None) or store.today()
            if value is None:
                raise T.ToolError("invalid", "Falta el importe.")
            if not source:
                raise T.ToolError("value_without_source", "¿De dónde sale ese valor?", "source: una tasación, una venta parecida, un catálogo… con su fecha.")
            S.add_price(batch, album.id, piece["id"], value, when or store.today(), source, copy_id=copy["id"] if copy else "", url=url if url.startswith(("http://", "https://", "hoard://")) else "", grade=grade, currency=currency, album=album)
            done += 1
    if not done:
        raise T.ToolError("no_offer", "Hermes no ha visto ninguna oferta de esa pieza.")
    fresh = store.album(store.resolve(album.id))
    return {"status": "saved", "count": done, "worth": fresh.worth(), "change": store.journal(album.id, 1)[0]["id"]}


# ====================================================================== swapping
def _their_list(album: Album, text: str) -> tuple[list[dict[str, Any]], list[str]]:
    lines = E.read(album, text)
    return [ln for ln in lines if ln["status"] == "found"], [ln["text"] for ln in lines if ln["status"] != "found"]


@guarded
def t_trade(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    store, album, action = S.book(ctx), S.open_album(ctx, a), T._arg(a, "action", str, "lists")
    spare = [(p, c) for p, c in album.repeats() if c["status"] != "sale"]
    if action == "lists":
        return {"missing": S.swap_text(album, album.missing()), "repeated": S.swap_text(album, [p for p, _ in spare]), "missing_count": len(album.missing()), "repeated_count": len(spare)}
    if action == "compare":
        offered, bad = _their_list(album, T._arg(a, "they_have", str, "") or "") if a.get("they_have") else ([], [])
        wanted, worse = _their_list(album, T._arg(a, "they_want", str, "") or "") if a.get("they_want") else ([], [])
        if not offered and not wanted:
            raise T.ToolError("unresolved", "No reconozco ninguna pieza en su lista.", "; ".join([*bad, *worse][:8]))
        taken: set[Any] = set()
        get = []
        for line in offered:
            piece = album.by_id[line["piece_id"]]
            slot = piece["id"] if album.by_version else (piece["series_id"], piece["key"] or piece["id"])
            if piece["wanted"] and not album.filled(piece) and slot not in taken:
                taken.add(slot)
                get.append(D._brief(album, piece))
        want = {ln["piece_id"] for ln in wanted}
        give, seen = [], set()
        for piece, copy in reversed(spare):                         # of several repeats, the one in the worst condition goes first
            if (piece["id"] in want or not wanted and not a.get("they_want")) and piece["id"] not in seen:
                seen.add(piece["id"])
                give.append({**D._brief(album, piece), "copy": copy["id"], "grade": copy["grade"], "value": S.price_out(album.value_of(copy))})
        give.reverse()
        return {"get": get, "give": give, "even": min(len(get), len(give)), "not_understood": [*bad, *worse][:40]}
    if action != "do":
        raise T.ToolError("invalid", "action: lists, compare, do")
    copies = {c["id"]: p for p, c in album.repeats()} | {c["id"]: album.by_id[pid] for pid, rows in album.copies.items() for c in rows if pid in album.by_id}
    give = [str(x).rsplit("/", 1)[-1] for x in T._arg(a, "give", list, []) or []]
    if any(c not in copies for c in give):
        raise T.ToolError("not_found", "Uno de los ejemplares que das ya no está.")
    take = S.choose_pieces(album, a, field="take") if a.get("take") else []
    if not give and not take:
        raise T.ToolError("invalid", "Di qué das (give) y qué recibes (take).")
    who, when = (T._arg(a, "with", str, "") or "")[:160], S.day(a, "on") or store.today()
    with store.change(album.id, "trade", give=len(give), take=len(take), who=who) as batch:
        for cid in give:
            batch.put("copies", {"id": cid, "status": "traded", "best": 0, "gone_on": when, "gone_to": who})
        for piece in take:
            S.add_copy(batch, album.id, piece["id"], {"origin": f"Cambio con {who}" if who else "Cambio", "acquired_on": when, "place": album.collection["place"], "grade": T._arg(a, "grade", str, "") or ""})
        stopped = D._stop_watching(batch, album, {p["id"] for p in take})
    D._tell_bought(ctx, album, stopped)
    fresh = store.album(store.resolve(album.id))
    return {"status": "traded", "given": len(give), "taken": len(take), "progress": fresh.progress(), "change": store.journal(album.id, 1)[0]["id"]}


# ====================================================================== selling
WORDS = {"series": "Serie", "number": "Número", "variant": "Versión", "rarity": "Rareza", "grade": "Estado", "language": "Idioma"}


def listing(album: Album, piece: dict[str, Any], copy: dict[str, Any]) -> dict[str, Any]:
    """The product card of one copy: only what is known about it."""
    series = album.series_by_id[piece["series_id"]]
    facts = {"series": series["name"], "number": piece["number"], "variant": piece["variant"], "rarity": piece["rarity"], "grade": copy["grade"], "language": copy["language"]}
    photo = album.store.photo_path(copy["photo"])
    title = " ".join(x for x in (piece["name"] or f"{series['name']} {piece['number']}", piece["variant"], f"{series['name']} {piece['number']}".strip() if piece["name"] else "") if x)
    price = album.value_of(copy)
    return {"name": title[:200], "description": "\n".join(f"{WORDS[k]}: {v}" for k, v in facts.items() if v) + (f"\n\n{copy['note']}" if copy["note"] else ""),
            "tags": [x for x in (album.collection["kind"], album.collection["name"], series["name"], piece["rarity"]) if x], "photos": [str(photo)] if photo else [],
            "currency": album.collection["currency"], "value": S.price_out(price), "uri": address("copy", copy["id"])}


@guarded
def t_sell(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    store, album, action = S.book(ctx), S.open_album(ctx, a), T._arg(a, "action", str, "prepare")
    where = {c["id"]: (album.by_id[pid], c) for pid, rows in album.copies.items() if pid in album.by_id for c in rows}
    ids = [str(x).rsplit("/", 1)[-1] for x in T._arg(a, "copies", list, []) or []]
    if not ids and a.get("pieces"):
        named = {p["id"] for p in S.choose_pieces(album, a)}
        ids = [c["id"] for p, c in album.repeats() if p["id"] in named]
        if not ids:
            raise T.ToolError("not_repeated", "De esas no tienes repetidas.", "Para vender la única que tienes, pasa su ejemplar en copies.")
    if not ids or any(i not in where for i in ids):
        raise T.ToolError("not_found" if ids else "invalid", "Ese ejemplar ya no está en casa." if ids else "Di qué ejemplares.")
    if action in ("keep", "swap"):
        with store.change(album.id, "mark", status=action, count=len(ids)) as batch:
            for cid in ids:
                batch.put("copies", {"id": cid, "status": "kept" if action == "keep" else "swap"})
        return {"status": "saved", "count": len(ids), "change": store.journal(album.id, 1)[0]["id"]}
    price = S.cents(a.get("price"), "Precio")
    if action == "sold":
        with store.change(album.id, "sold", count=len(ids), cents=price) as batch:
            for cid, part in zip(ids, D._split(price, len(ids)) if price is not None else [None] * len(ids)):
                batch.put("copies", {"id": cid, "status": "sold", "best": 0, "gone_on": S.day(a, "on") or store.today(), "gone_cents": part, "gone_to": T._arg(a, "to", str, "") or ""})
        return {"status": "sold", "count": len(ids), "progress": store.album(store.resolve(album.id)).progress(), "change": store.journal(album.id, 1)[0]["id"]}
    if action != "prepare":
        raise T.ToolError("invalid", "action: prepare, swap, keep, sold")
    if len(ids) > 40:
        raise T.ToolError("too_many", "Prepara hasta 40 anuncios de una vez.")
    each = {str(k).rsplit("/", 1)[-1]: S.cents(v, "Precio") for k, v in (T._arg(a, "prices", dict, {}) or {}).items()}

    def send(cid: str) -> dict[str, Any]:
        card = listing(album, *where[cid])
        asked = each.get(cid) if each.get(cid) is not None else price
        product = {**{k: card[k] for k in ("name", "description", "tags", "photos", "currency")}, **({"price": float(money.from_cents(asked))} if asked is not None else {})}
        raw = _call(ctx, S.MERCATOR, "launch_create", {"product": product, "title": card["name"], "source": card["uri"]}, timeout=40)
        result = raw.get("result") or {}
        return {"copy": cid, "title": card["name"], **({"ref": str(result.get("ref") or "")} if raw.get("ok") and result.get("ref") else {"error": _refused(raw) or "Mercator no responde."})}
    first = send(ids[0])
    if first.get("error") == "Mercator no responde.":
        raise T.ToolError("mercator_unavailable", "Mercator no responde: ábrelo y repite.")
    with ThreadPoolExecutor(4) as pool:
        sent = [first, *pool.map(send, ids[1:])]
    ready = [r for r in sent if r.get("ref")]
    if ready:
        with store.change(album.id, "for_sale", count=len(ready)) as batch:
            for row in ready:
                batch.put("copies", {"id": row["copy"], "status": "sale", "sale_ref": row["ref"]})
    return {"status": "prepared" if ready else "failed", "listings": sent, "count": len(ready), "change": store.journal(album.id, 1)[0]["id"] if ready else None}
