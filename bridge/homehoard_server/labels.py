"""Labels for physical things: a short code per thing or place, what a phone sees when it reads one, and what it can do there.

A label is a row ``labels[code] = {kind, target_id}``. The code never changes and the page of a code is ``/t/<code>``, so a
sticker keeps working when the thing is renamed or moved. A code without a target is a blank label: it is stuck first and
the phone says what it is later.

Everything here works on the store; papers come from Kafka and printable parts from Vulcan, both through the hub, in calls
of their own so that the page is on screen before they answer."""
from __future__ import annotations

import base64
import hashlib
import re
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Optional
from urllib.parse import quote

from . import label_sheet as LS
from . import maintenance as MT
from . import tools as T
from .family_related import address
from .hoard_link import codes, family, fam_refs
from .hoard_link.atomic import write_bytes_atomic

TABLE = {"item": "items", "container": "containers", "room": "rooms"}
LEGACY = re.compile(r"^homehoard:/{2,3}(item|container)/([0-9A-Za-z_.:-]{1,200})$")
MODEL_REF = re.compile(r"^hoard://vulcan/model/(\d{1,12})$")
MAX_BLANK = 300
VULCAN = "vulcan"
FAULT_STATES = ("open", "waiting", "fixed")


# ====================================================================== codes and targets
def _alive(ctx: T.Ctx, kind: str, rid: str) -> Optional[dict[str, Any]]:
    row = ctx.store.get(TABLE[kind], rid) if kind in TABLE and rid else None
    return row if row and row.get("deleted_at") is None else None


def label_for(ctx: T.Ctx, kind: str, rid: str) -> dict[str, Any]:
    """The label of a thing or place, made the first time it is asked for."""
    with ctx.store.lock:
        mine = [r for r in ctx.store.alive("labels") if r.get("kind") == kind and r.get("target_id") == rid]
        if mine:
            return min(mine, key=lambda r: (r.get("created_at") or 0, r["id"]))
        code = codes.mint(lambda c: ctx.store.get("labels", c) is not None)
        return ctx.store.put("labels", {"id": code, "kind": kind, "target_id": rid})


def find_label(ctx: T.Ctx, text: str) -> dict[str, Any]:
    """The label behind what a reader or a person gives: a link, the bare code, or a QR printed by earlier versions."""
    old = LEGACY.match((text or "").strip())
    if old:
        kind, rid = old.groups()
        row = _alive(ctx, kind, rid) or _alive(ctx, kind, rid.lower())
        if row is None:
            raise T.ToolError("gone", "Esa etiqueta es de algo que ya no está en el inventario.")
        return label_for(ctx, kind, row["id"])
    code = codes.code_of(text)
    row = ctx.store.get("labels", code) if code else None
    if not row or row.get("deleted_at") is not None:
        raise T.ToolError("unknown_label", "Esa etiqueta no es de esta casa." if code else "Eso no es una etiqueta de HomeHoard.")
    return row


def _place_name(p: dict[str, Any], kind: str, row: dict[str, Any]) -> str:
    if kind == "room":
        return T._room_path(p, row)
    return T._item_path(p, {"room_id": row.get("room_id"), "container_id": row["id"] if kind == "container" else row.get("container_id")})


def _near(p: dict[str, Any], kind: str, row: dict[str, Any]) -> str:
    """The path without the home and the floor when there is only one of each: on a phone they say nothing."""
    path = _place_name(p, kind, row)
    room = p["rooms"].get(row["id"] if kind == "room" else row.get("room_id"))
    whole = T._room_path(p, room)
    return path.replace(whole, room["name"], 1) if room and len(p["floors"]) == 1 and path.startswith(whole) else path


def _short_place(p: dict[str, Any], kind: str, row: dict[str, Any]) -> str:
    """Where it goes, short enough for a sticker: the room and the last piece of furniture."""
    if kind == "room":
        floor = p["floors"].get(row.get("floor_id"))
        return (floor or {}).get("name") or ""
    room = (p["rooms"].get(row.get("room_id")) or {}).get("name") or ""
    inside = p["containers"].get(row.get("container_id") if kind == "item" else row.get("parent_container_id"))
    return ", ".join(x for x in (room, (inside or {}).get("name")) if x)


def resolve_targets(ctx: T.Ctx, a: dict[str, Any]) -> list[tuple[str, dict[str, Any]]]:
    """The things and places a request names: ``targets`` (names, ids, codes, ``container:<id>``), ``inside`` (all that a place
    holds, places included) and ``places`` (every room and piece of furniture)."""
    out: dict[tuple[str, str], tuple[str, dict[str, Any]]] = {}
    add = lambda kind, row: out.setdefault((kind, row["id"]), (kind, row))  # noqa: E731
    p = T._paths(ctx)
    for ref in T._arg(a, "targets", list, []) or []:
        if not isinstance(ref, str) or not ref.strip():
            raise T.ToolError("invalid", "targets es una lista de nombres, ids o códigos.")
        kind, _, rid = ref.partition(":")
        if kind in TABLE and rid:
            row = _alive(ctx, kind, rid.strip())
            if row is None:
                raise T.ToolError("not_found", f"No encuentro {ref}.")
            add(kind, row)
            continue
        exact = next(((k, r) for k in TABLE if (r := _alive(ctx, k, ref.strip()))), None)
        if exact is None and codes.clean_code(ref):
            label = ctx.store.get("labels", codes.clean_code(ref))
            if label and label.get("target_id") and _alive(ctx, label["kind"], label["target_id"]):
                exact = (label["kind"], _alive(ctx, label["kind"], label["target_id"]))
        if exact is None:
            try:
                exact = ("item", T._resolve_item(ctx, ref))
            except T.ToolError as missing:
                try:
                    loc = T._resolve_location(ctx, ref)
                except T.ToolError as exc:
                    raise (missing if missing.code == "ambiguous" else exc) from None
                exact = (loc["kind"], ctx.store.get(TABLE[loc["kind"]], loc["id"]))
        add(*exact)
    inside = T._arg(a, "inside", str, "")
    if inside:
        loc = T._resolve_location(ctx, inside)
        below = {loc["id"]} if loc["kind"] == "container" else {c["id"] for c in p["containers"].values() if c.get("room_id") == loc["id"]}
        grew = True
        while grew:
            more = {c["id"] for c in p["containers"].values() if c.get("parent_container_id") in below} - below
            below |= more
            grew = bool(more)
        for cid in sorted(below, key=lambda c: MT.fold(p["containers"][c]["name"])):
            add("container", p["containers"][cid])
        for item in sorted(p["items"].values(), key=lambda i: MT.fold(i["name"])):
            if item.get("container_id") in below or (loc["kind"] == "room" and item.get("room_id") == loc["id"]):
                add("item", item)
    if T._arg(a, "places", bool, False):
        for kind in ("room", "container"):
            for row in sorted(p[TABLE[kind]].values(), key=lambda r: MT.fold(_place_name(p, kind, r))):
                add(kind, row)
    return list(out.values())


def link_base(ctx: T.Ctx) -> str:
    return ctx.phone.base() if ctx.phone is not None else ""


def drawable(ctx: T.Ctx, targets: list[tuple[str, dict[str, Any]]], blanks: list[str] = ()) -> list[dict[str, Any]]:
    """What a label says, for paper and for plastic: ``{code, link, title, lines, ref, kind, id}``."""
    base, p = link_base(ctx), T._paths(ctx)
    link = lambda code: codes.label_link(base, code) if base else ""  # noqa: E731
    out = []
    for kind, row in targets:
        code = label_for(ctx, kind, row["id"])["id"]
        out.append({"code": code, "link": link(code), "title": row.get("name") or "", "lines": [x for x in (_short_place(p, kind, row),) if x],
                    "ref": address(kind, row["id"]), "kind": kind, "id": row["id"]})
    return out + [{"code": code, "link": link(code), "title": "", "lines": [], "ref": "", "kind": "blank", "id": ""} for code in blanks]


def _note_printed(ctx: T.Ctx, rows: list[dict[str, Any]], medium: str) -> None:
    now = ctx.now_ms()
    for row in rows:
        label = ctx.store.get("labels", row["code"])
        if label:
            ctx.store.put("labels", {**label, "printed_at": now, "medium": medium})
    if ctx.phone is not None and any(row["link"] for row in rows):
        ctx.phone.printed()


# ====================================================================== what a phone sees
def _photo(row: dict[str, Any]) -> Optional[str]:
    uri = row.get("photo_uri")
    return "/photos/" + uri.split("/photos/", 1)[1] if isinstance(uri, str) and "/photos/" in uri else None


def _day(ms: Any) -> Optional[str]:
    return datetime.fromtimestamp(ms / 1000).date().isoformat() if ms else None


def _task_card(ctx: T.Ctx, task: dict[str, Any], p: dict[str, Any]) -> dict[str, Any]:
    out = T._task_out(ctx, task, p)
    due = MT.parse_day(out["next_due"])
    return {**{k: out[k] for k in ("id", "title", "interval", "next_due", "group", "last_done", "basis", "legal_ref", "notes", "paused")},
            "days": (due - ctx.today()).days if due else None}


def _tasks(ctx: T.Ctx, p: dict[str, Any], kind: str, rid: str) -> list[dict[str, Any]]:
    rows = [_task_card(ctx, t, p) for t in ctx.store.alive("maintenance_tasks") if t.get("target_kind") == kind and t.get("target_id") == rid]
    return sorted((t for t in rows if not t["paused"]), key=lambda t: t["next_due"] or "9999")


def _fault_out(fault: dict[str, Any]) -> dict[str, Any]:
    return {**{k: fault.get(k) for k in ("id", "item_id", "title", "note", "state", "part_ref", "part_name", "resolution")},
            "steps": fault.get("steps") or [], "opened": _day(fault.get("created_at")), "closed": _day(fault.get("closed_at")),
            "uri": address("fault", fault["id"])}


def _history(ctx: T.Ctx, item: dict[str, Any], card: dict[str, Any], limit: int = 40) -> list[dict[str, Any]]:
    """What has happened to the thing, latest first: ``{day, what, text, detail}``; ``what`` names the kind of entry."""
    rid, rows = item["id"], []
    add = lambda at, what, text, detail="": rows.append({"at": at, "day": _day(at), "what": what, "text": text or "", "detail": detail or ""}) if at else None  # noqa: E731
    tasks = {t["id"]: t for t in ctx.store.records("maintenance_tasks") if t.get("target_kind") == "item" and t.get("target_id") == rid}
    for log in ctx.store.alive("maintenance_log"):
        if log.get("task_id") in tasks:
            cost = f"{log['cost']:.2f} €".replace(".", ",") if log.get("cost") else ""
            add(log.get("done_at"), "done", tasks[log["task_id"]].get("title"), ", ".join(x for x in (log.get("note"), log.get("who"), cost) if x))
    for fault in ctx.store.alive("faults"):
        if fault.get("item_id") == rid:
            add(fault.get("created_at"), "fault", fault.get("title"), fault.get("note"))
            if fault.get("state") == "fixed":
                add(fault.get("closed_at"), "fixed", fault.get("title"), fault.get("resolution"))
    for event in ctx.store.alive("item_events"):
        if event.get("item_id") == rid:
            add(event.get("at"), event.get("what"), event.get("text"), event.get("detail"))
    for loan in ctx.store.alive("item_loans"):
        if loan.get("item_id") == rid:
            add(loan.get("created_at"), "lent", loan.get("borrower"), f"× {loan['quantity']}" if (loan.get("quantity") or 1) != 1 else "")
            for back in loan.get("returns") or []:
                add(back.get("at"), "returned", loan.get("borrower"))
    bought = T._ms_of_day(card.get("purchase_date"))
    if bought:
        price = f"{card['price']:.2f} €".replace(".", ",") if card.get("price") is not None else ""
        add(bought, "bought", card.get("store") or "", price)
    add(item.get("created_at"), "added", "")
    rows.sort(key=lambda r: -r["at"])
    return rows[:limit]


def view(ctx: T.Ctx, text: str) -> dict[str, Any]:
    """All the page of a label needs from this computer. ``kind`` is item, container, room or blank."""
    label = find_label(ctx, text)
    kind, p = label.get("kind"), T._paths(ctx)
    out: dict[str, Any] = {"code": label["id"], "kind": kind or "blank", "today": ctx.today().isoformat()}
    row = _alive(ctx, kind, label.get("target_id") or "") if kind else None
    if row is None:
        was = ctx.store.get(TABLE[kind], label["target_id"]) if kind and label.get("target_id") else None
        return {**out, "kind": "blank", **({"was": was.get("name")} if was else {})}
    labels = {(r.get("kind"), r.get("target_id")): r["id"] for r in ctx.store.alive("labels")}
    out.update(id=row["id"], name=row.get("name"), uri=address(kind, row["id"]), tasks=_tasks(ctx, p, kind, row["id"]))
    steps = [("room", p["rooms"].get(row["id"] if kind == "room" else row.get("room_id")))]
    chain, cid = [], row["id"] if kind == "container" else row.get("container_id")
    while cid and cid in p["containers"] and cid not in {c["id"] for _, c in chain}:
        chain.insert(0, ("container", p["containers"][cid]))
        cid = p["containers"][cid].get("parent_container_id")
    out["place"] = [{"kind": k, "id": r["id"], "name": r.get("name"), "code": labels.get((k, r["id"]))} for k, r in steps + chain if r and r["id"] != row["id"]]
    if kind == "item":
        card = T.details_of(ctx, row["id"])
        loaned = T._loaned_quantities(ctx).get(row["id"], 0)
        out.update(quantity=row.get("quantity", 1), unit=row.get("stock_unit"), loaned=loaned, note=row.get("description"), photo=_photo(row),
                   tags=T._item_tags(p, row["id"]), warranty=T.warranty_of(ctx, card),
                   card={k: card.get(k) for k in ("brand", "model", "serial", "purchase_date", "store", "price", "manual_url", "notes")},
                   consumables=card["consumables"], has_papers=bool(card["kafka_doc_ids"]),
                   pages=[_mark_out(m) for m in _marks(ctx, row["id"])],
                   faults=[_fault_out(f) for f in _faults(ctx, row["id"])], parts=[_part_out(r) for r in _parts(ctx, row["id"])],
                   history=_history(ctx, row, card))
        return out
    here = {"room_id": row["id"], "container_id": None} if kind == "room" else {"container_id": row["id"]}
    cards = {r["item_id"]: r for r in p["all"]["item_details"] if r.get("deleted_at") is None}
    broken = {f["item_id"] for f in ctx.store.alive("faults") if f.get("state") != "fixed"}
    due = {t["target_id"] for t in ctx.store.alive("maintenance_tasks") if t.get("target_kind") == "item" and not t.get("paused")
           and MT.group_of(t.get("next_due"), ctx.today()) == "overdue"}
    things = [i for i in p["items"].values() if all(i.get(k) == v for k, v in here.items())]
    out["items"] = [{"id": i["id"], "name": i.get("name"), "quantity": i.get("quantity", 1), "unit": i.get("stock_unit"), "photo": _photo(i),
                     "code": labels.get(("item", i["id"])), "broken": i["id"] in broken, "due": i["id"] in due,
                     "brand": (cards.get(i["id"]) or {}).get("brand")} for i in sorted(things, key=lambda i: MT.fold(i["name"]))]
    inner = [c for c in p["containers"].values() if (c.get("parent_container_id") == row["id"] if kind == "container"
                                                     else c.get("room_id") == row["id"] and not c.get("parent_container_id"))]
    count: dict[str, int] = {}
    for item in p["items"].values():
        cid, seen = item.get("container_id"), set()
        while cid and cid not in seen:
            seen.add(cid)
            count[cid] = count.get(cid, 0) + 1
            cid = (p["containers"].get(cid) or {}).get("parent_container_id")
    out["containers"] = [{"id": c["id"], "name": c.get("name"), "count": count.get(c["id"], 0), "code": labels.get(("container", c["id"]))}
                         for c in sorted(inner, key=lambda c: MT.fold(c["name"]))]
    if ctx.collecting is not None:
        from .collecting.desk import inside
        out["collections"] = inside(ctx, kind, row["id"])
    return out


def page_code(ctx: T.Ctx, kind: str, rid: str) -> str:
    """The code of a thing, so the page can go from one to another without a label printed yet."""
    if _alive(ctx, kind, rid) is None:
        raise T.ToolError("not_found", "Eso ya no está en el inventario.")
    return label_for(ctx, kind, rid)["id"]


def t_label_read(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    out = view(ctx, T._arg(a, "code", str, required=True))
    base = link_base(ctx)
    out["url"] = f"{base or ctx.app_url.rstrip('/')}/t/{out['code']}"
    if out["kind"] == "item" and T._arg(a, "papers", bool, True):
        out["papers"] = papers(ctx, out["id"])
    return out


# ====================================================================== papers and the useful page of the manual
def _marks(ctx: T.Ctx, item_id: str) -> list[dict[str, Any]]:
    return sorted((m for m in ctx.store.alive("manual_marks") if m.get("item_id") == item_id), key=lambda m: (m.get("created_at") or 0, m["id"]))


def _mark_out(mark: dict[str, Any]) -> dict[str, Any]:
    return {k: mark.get(k) for k in ("id", "doc_id", "page", "label")}


def papers(ctx: T.Ctx, item_id: str) -> dict[str, Any]:
    """Invoice, warranty and manual of a thing, as the page lists them. Says why when they cannot be read."""
    item = _alive(ctx, "item", item_id)
    if item is None:
        raise T.ToolError("not_found", "Eso ya no está en el inventario.")
    found = T.papers_of(ctx, item)
    order = {"invoice": 0, "receipt": 1, "warranty": 2, "manual": 3}
    docs = sorted(found["documents"], key=lambda d: order.get(d.get("kind") or "", 9))
    return {"ok": found["kafka"]["ok"], **({} if found["kafka"]["ok"] else {k: found["kafka"].get(k) for k in ("reason", "message")}),
            "documents": [{k: d.get(k) for k in ("id", "title", "kind", "kind_label", "issuer", "issue_date")} for d in docs],
            "warranty": found["warranty"], "warranty_basis": (found.get("kafka_warranty") or {}).get("basis")}


_SMALL_WORDS = frozenset("a al ante bajo con de del desde el ella en entre es esta este esto la las lo los no o para pero por que se si sin sobre su sus un una "
                         "uno unos unas y ya the of to and or in on at for from with without is it its an not does do has have be are".split())


def _looser(query: str) -> list[str]:
    """What to look for in a manual, from everything written to one word: a task says «Limpiar el filtro» and the manual, «Limpie el filtro»."""
    words = [w for w in re.findall(r"\w+", query) if len(w) > 2 and w.lower() not in _SMALL_WORDS]
    tries = [query, " ".join(words[1:]) if len(words) > 2 else "", *sorted(words[1:] or words, key=len, reverse=True)[:3], *words[:1]]
    return list(dict.fromkeys(t for t in tries if t))[:6]


def t_manual_pages(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    action = T._arg(a, "action", str, "") or ("find" if a.get("query") else "list")
    if action == "remove":
        mark = ctx.store.get("manual_marks", T._arg(a, "mark", str, required=True))
        if not mark or mark.get("deleted_at") is not None:
            raise T.ToolError("not_found", "Esa página ya no está marcada.")
        ctx.store.put("manual_marks", {**mark, "deleted_at": ctx.now_ms()})
        return {"ok": True, "pages": [_mark_out(m) for m in _marks(ctx, mark["item_id"])]}
    item = T._resolve_item(ctx, T._arg(a, "item", str, required=True))
    if action == "save":
        page = T._arg(a, "page", int, required=True)
        doc = T._arg(a, "doc", str, required=True)
        if page < 1:
            raise T.ToolError("invalid", "La página empieza en 1.")
        if doc not in T.details_of(ctx, item["id"])["kafka_doc_ids"]:
            raise T.ToolError("invalid", "Ese documento no está vinculado al objeto.", "Vincúlalo con home_item_details, kafka_doc_ids.")
        old = next((m for m in _marks(ctx, item["id"]) if m["doc_id"] == doc and m["page"] == page), None)
        ctx.store.put("manual_marks", {**(old or {"id": str(uuid.uuid4()), "item_id": item["id"], "doc_id": doc, "page": page}),
                                       "label": T._arg(a, "label", str, "")[:80] or (old or {}).get("label") or ""})
    elif action == "find":
        query = T._arg(a, "query", str, "")
        if not query:                      # what is broken, or due, is what somebody standing there wants to read about
            faults = _faults(ctx, item["id"])
            tasks = _tasks(ctx, T._paths(ctx), "item", item["id"])
            query = faults[0]["title"] if faults else tasks[0]["title"] if tasks else ""
        if len(query) < 2:
            return {"ok": True, "query": "", "results": []}
        for words in _looser(query):
            found = T.t_manual_search(ctx, {"item": item["id"], "query": words, "limit": 6})
            if found["results"] or found["status"] == "kafka_unavailable":
                break
        rows = [{"doc_id": r.get("doc_id"), "page": int(str(r.get("page"))) if str(r.get("page") or "").isdigit() else 1, "title": r.get("title"),
                 "snippet": re.sub(r"</?[a-z]+>|\*\*", "", str(r.get("snippet") or ""))[:240]} for r in found["results"]]
        return {"ok": found["status"] != "kafka_unavailable", "query": query, "results": rows,
                **({"reason": found.get("reason"), "message": found.get("message")} if found["status"] == "kafka_unavailable" else {})}
    elif action != "list":
        raise T.ToolError("invalid", "action: list, find, save o remove.")
    return {"ok": True, "item": {"id": item["id"], "name": item["name"]}, "pages": [_mark_out(m) for m in _marks(ctx, item["id"])]}


# ====================================================================== faults
def _faults(ctx: T.Ctx, item_id: str = "", *, closed: bool = False) -> list[dict[str, Any]]:
    rows = [f for f in ctx.store.alive("faults") if (not item_id or f.get("item_id") == item_id) and (closed or f.get("state") != "fixed")]
    return sorted(rows, key=lambda f: -(f.get("created_at") or 0))


def _fault(ctx: T.Ctx, ref: str) -> dict[str, Any]:
    fault = ctx.store.get("faults", ref)
    if not fault or fault.get("deleted_at") is not None:
        raise T.ToolError("not_found", "Esa avería no existe.")
    return fault


def _fault_step(ctx: T.Ctx, fault_id: str, what: str, text: str = "", *, ref: str = "", **fields: Any) -> dict[str, Any]:
    with ctx.store.lock:
        fault = _fault(ctx, fault_id)
        steps = [*(fault.get("steps") or []), {"at": ctx.now_ms(), "what": what, "text": text, **({"ref": ref} if ref else {})}]
        return ctx.store.put("faults", {**fault, "steps": steps[-40:], **fields})


def t_faults(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    action = T._arg(a, "action", str, "list") or "list"
    ref = T._arg(a, "item", str, "")
    if action == "list":
        item = T._resolve_item(ctx, ref) if ref else None
        rows = _faults(ctx, item["id"] if item else "", closed=T._arg(a, "closed", bool, False))
        names = {i["id"]: i.get("name") for i in ctx.store.alive("items")}
        return {"count": len(rows), "faults": [{**_fault_out(f), "item": names.get(f["item_id"])} for f in rows if f["item_id"] in names]}
    if action == "open":
        item = T._resolve_item(ctx, T._arg(a, "item", str, required=True))
        title = T._arg(a, "title", str, required=True)[:160]
        with ctx.store.lock:
            same = next((f for f in _faults(ctx, item["id"]) if MT.fold(f["title"]) == MT.fold(title)), None)
            fault = same or ctx.store.put("faults", {"id": str(uuid.uuid4()), "item_id": item["id"], "title": title, "state": "open", "steps": [],
                                                     "note": T._arg(a, "note", str, "")[:1000] or None})
        if same is None:
            ctx.emit("homehoard.fault.opened", {"fault_id": fault["id"], "item_id": item["id"], "item": item["name"], "title": title})
        return {"ok": True, "status": "existing" if same else "opened", "fault": _fault_out(fault)}
    fault = _fault(ctx, T._arg(a, "fault", str, required=True))
    if action == "update":
        changes = {k: T._arg(a, k, str, "")[:1000] or None for k in ("title", "note") if k in a}
        if "title" in changes and not changes["title"]:
            raise T.ToolError("invalid", "La avería necesita un título.")
        return {"ok": True, "fault": _fault_out(ctx.store.put("faults", {**fault, **changes}))}
    if action in ("fix", "reopen"):
        now = ctx.now_ms()
        done = action == "fix"
        text = T._arg(a, "resolution", str, "")[:500]
        fault = _fault_step(ctx, fault["id"], "fixed" if done else "reopened", text, state="fixed" if done else "open",
                            closed_at=now if done else None, resolution=text or None)
        if done:
            ctx.emit("homehoard.fault.fixed", {"fault_id": fault["id"], "item_id": fault["item_id"], "title": fault["title"]})
        return {"ok": True, "fault": _fault_out(fault)}
    if action == "order":
        item = _alive(ctx, "item", fault["item_id"])
        card = T.details_of(ctx, fault["item_id"])
        what = T._arg(a, "part", str, "") or fault["title"]
        maker = " ".join(x for x in (card.get("brand"), card.get("model")) if x) or (item or {}).get("name") or ""
        name = f"{what}, {maker}"[:160] if maker else what
        raw = (ctx.family_call or family.call)("cookhoard", "shopping_add_lines", {"items": [
            {"name": name, "qty": float(T._arg(a, "quantity", int, 1)), "unit": "unit", "source": {"uri": address("fault", fault["id"]), "title": name}}]}, timeout=25)
        lines = (raw.get("result") or {}).get("lines") if raw.get("ok") and isinstance(raw.get("result"), dict) else None
        if not lines:
            return {"ok": False, "reason": "destination_unavailable", "message": "La lista de la compra no contesta. Abre Cook Hoard desde el Hub y repite.",
                    "fault": _fault_out(fault)}
        fault = _fault_step(ctx, fault["id"], "ordered", name, ref=str(lines[0].get("ref") or ""), state="waiting")
        return {"ok": True, "line": {"name": name, "status": lines[0].get("status"), "ref": lines[0].get("ref")}, "fault": _fault_out(fault)}
    raise T.ToolError("invalid", "action: list, open, update, order, fix o reopen.")


# ====================================================================== printable parts
def _parts(ctx: T.Ctx, item_id: str) -> list[dict[str, Any]]:
    return sorted((r for r in ctx.store.alive("item_parts") if r.get("item_id") == item_id), key=lambda r: MT.fold(r.get("label") or ""))


def _part_out(row: dict[str, Any], live: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    out = {"id": row["id"], "ref": row.get("ref"), "label": row.get("label") or "", "note": row.get("note") or ""}
    if live:
        out.update({k: live.get(k) for k in ("name", "size_mm", "watertight", "thumb", "recipe", "recipe_text", "last_print", "available") if k in live})
    return out


def _vulcan(ctx: T.Ctx, tool: str, args: dict[str, Any], timeout: float = 25) -> dict[str, Any]:
    from .kafka import classify
    try:
        r = (ctx.family_call or family.call)(VULCAN, tool, args, timeout=timeout)
    except Exception as exc:  # noqa: BLE001 - another app never breaks this one
        r = {"ok": False, "status": None, "error": f"{type(exc).__name__}: {exc}"}
    r = r if isinstance(r, dict) else {"ok": False, "error": "bad answer"}
    reason = classify(r)
    if reason == "ok" and isinstance(r.get("result"), dict):
        return {"ok": True, **r["result"]}
    if reason == "ok":
        reason = "error"
    text = T.VULCAN_REASON.get(reason, T.VULCAN_REASON["error"])
    if reason == "tool_missing":
        text = "Esta versión de Vulcan's Hoard no tiene esa función: actualízala."
    detail = str(r.get("error") or "")
    if "module_disabled" in detail:
        reason, text = "library_off", "La biblioteca de Vulcan está apagada: enciéndela en Vulcan y repite."
    elif "No slicer" in detail:
        reason, text = "no_slicer", "Vulcan no encuentra ningún laminador: elige cuál usar en sus ajustes."
    return {"ok": False, "reason": reason, "message": text, "detail": detail[:300]}


def _link_part(ctx: T.Ctx, item: dict[str, Any], ref: str, label: str, note: str = "") -> dict[str, Any]:
    with ctx.store.lock:
        old = next((r for r in ctx.store.records("item_parts") if r.get("item_id") == item["id"] and r.get("ref") == ref), None)
        row = old or {"id": str(uuid.uuid4()), "item_id": item["id"], "ref": ref, "created_at": ctx.now_ms()}
        return ctx.store.put("item_parts", {**row, "deleted_at": None, "label": label or (old or {}).get("label") or "", "note": note or (old or {}).get("note") or ""})


def _picture(ctx: T.Ctx, given: str) -> Path:
    """The photo of a part, as a file another app of this computer can open: the one named, or the one the phone sends."""
    if not given.startswith("data:image/"):
        path = Path(given).expanduser()
        if not path.is_absolute() or not path.is_file():
            raise T.ToolError("invalid", "photo es la ruta completa de una foto de este ordenador.")
        return path
    head, _, body = given.partition(",")
    kind = {"data:image/jpeg;base64": "jpg", "data:image/png;base64": "png", "data:image/webp;base64": "webp"}.get(head)
    if kind is None:
        raise T.ToolError("invalid", "Foto no válida: solo JPEG, PNG o WebP.")
    folder = ctx.store.paths.photos.parent / "parts"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{uuid.uuid4().hex}.{kind}"
    write_bytes_atomic(path, base64.b64decode(body))
    return path


def _design(ctx: T.Ctx, item: dict[str, Any], a: dict[str, Any]) -> dict[str, Any]:
    """A part that does not exist yet: Vulcan draws it from what is said or from a photo, and it stays linked to the thing."""
    uri, fault_id = address("item", item["id"]), T._arg(a, "fault", str, "")
    text, photo, piece_id = T._arg(a, "text", str, "").strip(), T._arg(a, "photo", str, ""), T._arg(a, "piece", str, "")
    named = T._arg(a, "label", str, "")[:120] or (_fault(ctx, fault_id)["title"] if fault_id else "")
    thick, whole = T._arg(a, "thick", float, None), T._arg(a, "whole", float, None)
    source = {"origin": uri, "origin_title": item["name"]}
    if piece_id:                                                             # the answers to what it asked
        made = _vulcan(ctx, "heron_piece_set", {"id": piece_id, "params": T._arg(a, "params", dict, {})}, timeout=120)
    elif photo:
        made = _vulcan(ctx, "heron_piece_from_photo", {"path": str(_picture(ctx, photo)), "title": named or item["name"], "complete": "auto" if T._arg(a, "broken", bool, False) else "no",
                                                       "reference": T._arg(a, "reference", str, "auto") or "auto",
                                                       **({"thick": thick} if thick else {}), **({"whole_mm": whole} if whole else {}), **source}, timeout=150)
    elif text:
        made = _vulcan(ctx, "heron_piece_from_text", {"text": text, **source}, timeout=200)
    else:
        raise T.ToolError("invalid", "Di qué pieza hace falta (text) o da una foto suya junto a una moneda (photo).")
    if not made["ok"]:
        reason = "not_measured" if made["reason"] == "error" and photo else made["reason"]
        return {**{k: made[k] for k in ("ok", "message", "detail")}, "reason": reason}
    if not made.get("found", True):
        return {"ok": False, "reason": "no_recipe", "message": "Vulcan no sabe qué pieza es: dilo con otras palabras o hazle una foto."}
    piece = made["piece"]
    out = {"ok": True, "piece": {"id": piece["id"], "uri": piece["uri"], "title": piece["title"]}, "questions": made.get("questions") or piece.get("questions") or [],
           **({"reference": made["seen"].get("reference")} if isinstance(made.get("seen"), dict) and made["seen"].get("reference") else {})}
    kept = _vulcan(ctx, "heron_piece_finish", {"id": piece["id"], "library": True}, timeout=200)
    if not kept["ok"]:                                                       # drawn, but its library is off: it waits in Vulcan
        return {**out, "part": None, "reason": kept["reason"], "message": kept["message"]}
    model = kept["library"]
    ref = f"hoard://vulcan/model/{model['id']}"
    row = _link_part(ctx, item, ref, piece["title"])
    seen = _vulcan(ctx, "made_for_list", {"ref": uri, "models": [model["id"]], "thumbs": True})      # its picture: the phone cannot reach Vulcan
    live = next((m for m in seen.get("models") or [] if isinstance(m, dict) and m.get("ref") == ref), {}) if seen["ok"] else {}
    out["part"] = {**_part_out(row), "thumb": live.get("thumb"), **{k: model.get(k) for k in ("size_mm", "grams", "minutes")}}
    if fault_id and not piece_id:
        _fault_step(ctx, fault_id, "designed", piece["title"], ref=ref, part_ref=ref, part_name=piece["title"])
    return out


def t_item_parts(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    action = T._arg(a, "action", str, "list") or "list"
    item = T._resolve_item(ctx, T._arg(a, "item", str, required=True))
    uri = address("item", item["id"])
    if action == "list":
        rows = {r["ref"]: r for r in _parts(ctx, item["id"])}
        found = _vulcan(ctx, "made_for_list", {"ref": uri, "models": [int(MODEL_REF.match(r)[1]) for r in rows if MODEL_REF.match(r)],
                                               "thumbs": T._arg(a, "thumbs", bool, True)})
        live = {m["ref"]: m for m in found.get("models") or [] if isinstance(m, dict) and m.get("ref")} if found["ok"] else {}
        for ref, model in live.items():                # linked from Vulcan while this app was closed
            if ref not in rows and model.get("linked"):
                rows[ref] = _link_part(ctx, item, ref, model.get("label") or model.get("name") or "")
        return {"ok": found["ok"], **({} if found["ok"] else {k: found[k] for k in ("reason", "message")}), "item": {"id": item["id"], "name": item["name"]},
                "parts": [_part_out(r, live.get(r["ref"])) for r in rows.values()]}
    if action == "search":
        card = T.details_of(ctx, item["id"])
        query = T._arg(a, "query", str, "") or " ".join(x for x in (card.get("brand"), card.get("model")) if x) or item["name"]
        found = _vulcan(ctx, "models_search", {"q": query, "limit": T._arg(a, "limit", int, 12)})
        if not found["ok"]:
            return {**{k: found[k] for k in ("ok", "reason", "message")}, "query": query, "models": []}
        return {"ok": True, "query": query, "models": [{"ref": f"hoard://vulcan/model/{h['id']}", "name": h.get("name"), "size_mm": h.get("bbox"),
                                                       "format": h.get("format")} for h in found.get("hits") or [] if h.get("id")]}
    if action == "design":
        return _design(ctx, item, a)
    ref = T._arg(a, "part", str, required=True)
    if ref.isdigit():
        ref = f"hoard://vulcan/model/{ref}"
    if action in ("link", "unlink"):
        if not MODEL_REF.match(ref):
            raise T.ToolError("invalid", "part es una pieza de Vulcan: hoard://vulcan/model/<id>.")
        label = T._arg(a, "label", str, "")[:120]
        told: dict[str, Any] = {"ok": True}
        if action == "link":
            row = _link_part(ctx, item, ref, label, T._arg(a, "note", str, "")[:500])
        else:
            row = next((r for r in _parts(ctx, item["id"]) if r["ref"] == ref), None)
            if row is None:
                raise T.ToolError("not_found", "Esa pieza no está vinculada a este objeto.")
            ctx.store.put("item_parts", {**row, "deleted_at": ctx.now_ms()})
        if T._arg(a, "tell", bool, True):              # Vulcan keeps the same link and calls back with tell=false
            told = _vulcan(ctx, "made_for_link", {"id": int(MODEL_REF.match(ref)[1]), "ref": uri, "name": item["name"], "label": label,
                                                  "remove": action == "unlink", "tell": False})
            if action == "link":
                ctx.spawn(lambda: (ctx.refs or fam_refs.link)(ref, uri, "made_for", to_label=item["name"], from_label=label))
        return {"ok": True, "status": "linked" if action == "link" else "unlinked", "part": _part_out(row), "vulcan": {k: told[k] for k in ("ok", "reason", "message") if k in told}}
    if action == "print":
        fault_id = T._arg(a, "fault", str, "")
        row = next((r for r in _parts(ctx, item["id"]) if ref in (r["ref"], r["id"])), None)
        if row is None and not MODEL_REF.match(ref):
            raise T.ToolError("not_found", "Esa pieza no está vinculada a este objeto.")
        ref = row["ref"] if row else ref
        sent = _vulcan(ctx, "print_again", {"id": int(MODEL_REF.match(ref)[1]), "copies": T._arg(a, "copies", int, 1), "for_ref": uri,
                                            "dry_run": T._arg(a, "dry_run", bool, False)}, timeout=90)
        if not sent["ok"]:
            return {k: sent[k] for k in ("ok", "reason", "message", "detail")}
        name = (row or {}).get("label") or sent.get("name") or ""
        if not sent.get("dry_run"):
            ctx.store.put("item_events", {"id": str(uuid.uuid4()), "item_id": item["id"], "at": ctx.now_ms(), "what": "printed", "text": name,
                                          "detail": sent.get("recipe_text") or "", "ref": ref})
            if row is None:
                _link_part(ctx, item, ref, name)
            if fault_id:
                _fault_step(ctx, fault_id, "printed", name, ref=ref, state="waiting", part_ref=ref, part_name=name)
        return sent
    raise T.ToolError("invalid", "action: list, search, design, link, unlink o print.")


# ====================================================================== reading one after another
def t_scan_move(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    """Put things in a place, or take them out, from what was read, in the order it was read."""
    read = T._arg(a, "codes", list, required=True)
    if not read or any(not isinstance(c, str) for c in read) or len(read) > 500:
        raise T.ToolError("invalid", "codes es la lista de códigos leídos, en orden.")
    out_of = T._arg(a, "out", bool, False)
    into = T._arg(a, "into", str, "")
    place: Optional[dict[str, Any]] = None
    if into:
        try:
            label = find_label(ctx, into)
            if label.get("kind") in ("container", "room") and _alive(ctx, label["kind"], label["target_id"]):
                place = T._resolve_location(ctx, label["target_id"])
        except T.ToolError:
            pass
        place = place or T._resolve_location(ctx, into)
    moved, failed = [], []
    with ctx.store.lock:
        for text in read:
            try:
                label = find_label(ctx, text)
                kind = label.get("kind")
                row = _alive(ctx, kind, label.get("target_id") or "") if kind else None
                if row is None:
                    raise T.ToolError("blank", "Esa etiqueta todavía no es de nada.")
                if kind != "item":
                    if out_of:
                        raise T.ToolError("invalid", "Para sacar cosas, lee las cosas.")
                    place = T._resolve_location(ctx, row["id"])
                    continue
                if not out_of and place is None:
                    raise T.ToolError("no_place", "Lee primero el sitio.")
            except T.ToolError as exc:
                failed.append({"code": codes.code_of(text) or text[:40], "reason": exc.code, "message": exc.message})
                continue
            target = {"room_id": row["room_id"], "container_id": None} if out_of else T._place(place)
            before = row.get("container_id") or row["room_id"]
            same = all(row.get(k) == v for k, v in target.items())
            if not same:
                ctx.store.put("items", {**row, **target})
            moved.append({"id": row["id"], "code": label["id"], "name": row.get("name"), "from": before, "changed": not same,
                          "location": T._item_out(ctx, ctx.store.get("items", row["id"]))["location"]})
    return {"ok": bool(moved) or not failed, "out": out_of, "into": {"id": place["id"], "name": place["name"], "path": place["path"]} if place else None,
            "moved": moved, "failed": failed}


# ====================================================================== making labels
def t_labels(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    action = T._arg(a, "action", str, "list") or "list"
    base = link_base(ctx)
    p = T._paths(ctx)

    def out(label: dict[str, Any]) -> dict[str, Any]:
        kind = label.get("kind")
        row = p[TABLE[kind]].get(label.get("target_id")) if kind else None
        return {"code": label["id"], "kind": kind if row else "blank", "id": row["id"] if row else None, "name": row.get("name") if row else None,
                "place": _place_name(p, kind, row) if row else None, "printed": _day(label.get("printed_at")), "medium": label.get("medium"),
                "url": f"{base}/t/{label['id']}" if base else None}

    if action == "list":
        rows = [out(r) for r in ctx.store.alive("labels")]
        which = T._arg(a, "filter", str, "all") or "all"
        rows = [r for r in rows if which == "all" or (which == "blank") == (r["kind"] == "blank")]
        return {"count": len(rows), "labels": sorted(rows, key=lambda r: (r["kind"] == "blank", MT.fold(r["name"] or ""), r["code"]))}
    if action == "get":
        targets = resolve_targets(ctx, a)
        if not targets:
            raise T.ToolError("invalid", "Indica targets, inside o places.")
        return {"labels": [out(label_for(ctx, kind, row["id"])) for kind, row in targets]}
    if action == "blank":
        count = T._arg(a, "count", int, 1)
        if not 1 <= count <= MAX_BLANK:
            raise T.ToolError("invalid", f"count va de 1 a {MAX_BLANK}.")
        return {"labels": [out(r) for r in make_blanks(ctx, count)]}
    label = find_label(ctx, T._arg(a, "code", str, required=True))
    if action == "assign":
        targets = resolve_targets(ctx, a)
        if len(targets) != 1:
            raise T.ToolError("invalid", "Una etiqueta es de una sola cosa: pasa un elemento en targets.")
        kind, row = targets[0]
        now = _alive(ctx, label["kind"], label.get("target_id") or "") if label.get("kind") else None
        if now is not None and now["id"] != row["id"] and not T._arg(a, "confirm", bool, False):
            raise T.ToolError("confirm_required", f"Esa etiqueta es de «{now.get('name')}».", "Repite con confirm=true para pasarla a otra cosa.")
        return {"ok": True, "label": out(ctx.store.put("labels", {**label, "kind": kind, "target_id": row["id"]}))}
    if action == "release":
        return {"ok": True, "label": out(ctx.store.put("labels", {**label, "kind": None, "target_id": None}))}
    raise T.ToolError("invalid", "action: list, get, blank, assign o release.")


def make_blanks(ctx: T.Ctx, count: int) -> list[dict[str, Any]]:
    with ctx.store.lock:
        fresh: list[dict[str, Any]] = []
        now = ctx.now_ms()
        for _ in range(count):
            code = codes.mint(lambda c: ctx.store.get("labels", c) is not None or any(c == r["id"] for r in fresh))
            fresh.append({"id": code, "kind": None, "target_id": None, "created_at": now, "updated_at": now, "deleted_at": None})
        ctx.store.merge({"labels": fresh}, origin="tool")
        return fresh


def sheet_plan(ctx: T.Ctx, a: dict[str, Any], *, blanks: list[str] = ()) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    prefer = {"auto": "auto", "qr": "qr", "datamatrix": "datamatrix", "short": "short"}.get(T._arg(a, "symbol", str, "auto") or "auto")
    if prefer is None:
        raise T.ToolError("invalid", "symbol: auto, qr, datamatrix o short.")
    rows = drawable(ctx, resolve_targets(ctx, a), blanks)
    if not rows:
        raise T.ToolError("invalid", "No hay ninguna etiqueta que imprimir.", "Indica targets, inside, places o blank.")
    if prefer in ("qr", "auto") and not rows[0]["link"] and not T._arg(a, "without_link", bool, prefer == "short"):
        raise T.ToolError("no_phone_address", "Falta elegir cómo llega el móvil a esta casa.", "Actívalo en /etiquetas o con home_phone_access.")
    try:
        return LS.layout(rows, name=T._arg(a, "template", str, "") or LS.DEFAULT_TEMPLATE, custom=T._arg(a, "custom", dict), start=T._arg(a, "start", int, 1),
                         copies=max(1, min(T._arg(a, "copies", int, 1), 100)), prefer=prefer, offset_x=float(T._arg(a, "offset_x", (int, float), 0)),
                         offset_y=float(T._arg(a, "offset_y", (int, float), 0))), rows
    except codes.CodeError as exc:
        raise T.ToolError("too_small", "El código no cabe en una etiqueta tan pequeña.", str(exc)) from exc
    except ValueError as exc:
        raise T.ToolError("invalid", str(exc)) from exc


def t_label_sheet(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    if ctx.exports_dir is None:
        raise T.ToolError("invalid", "Este servidor no tiene carpeta de exportaciones.")
    blank = T._arg(a, "blank", int, 0)
    if not 0 <= blank <= MAX_BLANK:
        raise T.ToolError("invalid", f"blank va de 0 a {MAX_BLANK}.")
    sheet_plan(ctx, {**a, "targets": a.get("targets") or []}, blanks=["0000X"] * blank)     # a request that fails never leaves unused codes
    plan, rows = sheet_plan(ctx, a, blanks=[r["id"] for r in make_blanks(ctx, blank)] if blank else [])
    data = LS.pdf(plan, outline=T._arg(a, "outline", bool, False), title="Etiquetas de HomeHoard")
    name = f"etiquetas-{hashlib.sha256(data).hexdigest()[:10]}.pdf"
    folder = Path(ctx.exports_dir) / "etiquetas"
    folder.mkdir(parents=True, exist_ok=True)
    write_bytes_atomic(folder / name, data)
    _note_printed(ctx, rows, "paper")
    labels = LS.summary(plan)
    return {"ok": True, "path": str((folder / name).resolve()), "url": f"{ctx.app_url.rstrip('/')}/api/labels/pdf/{name}", "pages": len(plan["pages"]),
            "count": plan["used"], "next_slot": plan["next_slot"], "slots": plan["slots"], "labels": labels,
            "note": None if all(r["opens"] for r in labels) else "Las etiquetas sin enlace solo las abre el lector de HomeHoard, no la cámara del móvil."}


def t_label_print3d(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    blank = T._arg(a, "blank", int, 0)
    if not 0 <= blank <= MAX_BLANK:
        raise T.ToolError("invalid", f"blank va de 0 a {MAX_BLANK}.")
    check = T._arg(a, "preview", bool, False)
    targets = resolve_targets(ctx, a)
    if not targets and not blank:
        raise T.ToolError("invalid", "No hay ninguna etiqueta que imprimir.", "Indica targets, inside, places o blank.")
    rows = drawable(ctx, targets, ["0000X"] * blank if check else [r["id"] for r in make_blanks(ctx, blank)] if blank else [])
    if not rows[0]["link"] and T._arg(a, "symbol", str, "auto") not in ("short",):
        raise T.ToolError("no_phone_address", "Falta elegir cómo llega el móvil a esta casa.", "Actívalo en /etiquetas o con home_phone_access.")
    options = {k: a[k] for k in ("style", "width_mm", "height_mm", "thickness_mm", "raise_mm", "module_mm", "symbol", "mount", "hole_mm", "tape_width_mm",
                                 "colour_base", "colour_code", "copies", "bed_x_mm", "bed_y_mm", "text", "name") if a.get(k) is not None}
    made = _vulcan(ctx, "label3d_plan" if check else "label3d_make",
                   {**options, "labels": [{k: r[k] for k in ("code", "link", "title", "lines", "ref")} for r in rows]}, timeout=300)
    if not made["ok"]:
        return made
    if not check:
        _note_printed(ctx, rows, "3d")
    return made


def t_label_slice(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    return _vulcan(ctx, "model_open_in_slicer", {"ids": [T._arg(a, "model", int, required=True)]}, timeout=60)


# ====================================================================== the phone
def t_phone_access(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    if ctx.phone is None:
        raise T.ToolError("invalid", "Este servidor no abre el paso a los móviles.")
    changes = {k: a[k] for k in ("home", "private", "port", "address") if a.get(k) is not None}
    if changes:
        return ctx.phone.change(**changes)
    return ctx.phone.status(fresh=T._arg(a, "refresh", bool, False))


def phone_arguments(arguments: Any) -> Any:
    """What a phone asks for: it sends its photos, it does not name files of this computer."""
    if isinstance(arguments, dict) and arguments.get("photo") and not str(arguments["photo"]).startswith("data:image/"):
        raise T.ToolError("invalid", "Se espera la foto, no una ruta.")
    return arguments


PHONE_TOOLS = frozenset({"home_label_read", "home_labels", "home_scan_move", "home_faults", "home_item_parts", "home_manual_pages", "maintenance_done",
                         "maintenance_undo", "home_move_item", "home_add_item", "home_find_item", "home_list_location", "home_update_item"})


def new_thing(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    """A thing that did not exist, from the page of a blank label: name, place and, if there is one, its photo."""
    label = find_label(ctx, T._arg(a, "code", str, required=True))
    if label.get("kind") and _alive(ctx, label["kind"], label.get("target_id") or ""):
        raise T.ToolError("invalid", "Esa etiqueta ya es de algo.")
    made = T.t_add_item(ctx, {k: a[k] for k in ("name", "location") if a.get(k)})
    item = made["item"]
    if a.get("photo"):
        ctx.store.patch_item(item["id"], {"photo_uri": T._arg(a, "photo", str)})
    ctx.store.put("labels", {**label, "kind": "item", "target_id": item["id"]})
    return view(ctx, label["id"])


def find(ctx: T.Ctx, query: str) -> dict[str, Any]:
    """Things and places by name, for a phone in front of something without a label."""
    p, words = T._paths(ctx), MT.fold(query).split()
    if not words:
        return {"things": [], "places": []}
    things = [{"kind": "item", "id": m["id"], "name": m["name"], "where": _near(p, "item", p["items"][m["id"]]), "photo": _photo(p["items"][m["id"]])}
              for m in (T.t_find(ctx, {"query": query, "limit": 12}).get("matches") or []) if m["id"] in p["items"]]
    places = [{"kind": kind, "id": r["id"], "name": r["name"], "where": _near(p, kind, r)} for kind in ("container", "room")
              for r in p[TABLE[kind]].values() if all(w in MT.fold(_place_name(p, kind, r)) for w in words) and any(w in MT.fold(r["name"]) for w in words)]
    return {"things": things, "places": sorted(places, key=lambda r: (len(r["where"]), r["where"]))[:12]}


def choices(ctx: T.Ctx) -> dict[str, Any]:
    """What the page that makes labels offers: every place and thing, with the code it has and when it was last printed."""
    p = T._paths(ctx)
    labels = {(r.get("kind"), r.get("target_id")): r for r in ctx.store.alive("labels")}
    rows = []
    for kind in ("room", "container", "item"):
        for row in p[TABLE[kind]].values():
            label = labels.get((kind, row["id"])) or {}
            rows.append({"kind": kind, "id": row["id"], "name": row.get("name") or "", "where": _near(p, kind, row), "near": _short_place(p, kind, row), "room": row["id"] if kind == "room" else row.get("room_id"),
                         "code": label.get("id"), "printed": _day(label.get("printed_at")), "medium": label.get("medium")})
    rows.sort(key=lambda r: (MT.fold(r["where"]), {"room": 0, "container": 1, "item": 2}[r["kind"]], MT.fold(r["name"])))
    return {"things": rows, "rooms": [{"id": r["id"], "name": T._room_path(p, r)} for r in p["rooms"].values()],
            "templates": [{"id": name, "w": t["w"], "h": t["h"], "cols": t["cols"], "rows": t["rows"], "page": t["page"], "code": t["code"]}
                          for name, t in LS.TEMPLATES.items()],
            "blank": sum(1 for r in ctx.store.alive("labels") if not r.get("kind")), "phone": ctx.phone.status() if ctx.phone is not None else None}


def preview(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    """The sheet as it will be printed, one drawing per page (the first twelve)."""
    blank = T._arg(a, "blank", int, 0)
    if not 0 <= blank <= MAX_BLANK:
        raise T.ToolError("invalid", f"blank va de 0 a {MAX_BLANK}.")
    plan, _ = sheet_plan(ctx, a, blanks=["0000X"] * blank)
    return {"pages": [LS.page_svg(plan, i) for i in range(min(12, len(plan["pages"])))], "page_count": len(plan["pages"]), "count": plan["used"],
            "slots": plan["slots"], "next_slot": plan["next_slot"], "labels": LS.summary(plan)}


# ====================================================================== catalogue
_o, _S, _I, _B, _d = T._obj, T.S, T.I, T.B, T._d
_N = lambda desc, **kw: {"type": "number", "description": desc, **kw}  # noqa: E731
_WHICH = {"targets": {"type": "array", "items": {"type": "string"}, "description": "Things and places: names, ids, label codes, or item:<id>, container:<id>, room:<id>."},
          "inside": _S("Everything a room or piece of furniture holds, its drawers and boxes included."),
          "places": _B("Every room and piece of furniture."), "blank": _I("Also this many labels with no owner yet: stick them first, say what they are with the phone.", minimum=0, maximum=MAX_BLANK)}
_SYMBOL = _S("auto (a QR that any camera opens, and only the code when the label is too small), qr, datamatrix (link) or short (only the code).",
             enum=["auto", "qr", "datamatrix", "short"])

LABEL_TOOLS: list[T.Tool] = [
    T.Tool("home_label_read", _d("What the label on a thing, drawer or room says. Leer una etiqueta.",
                                 "Takes the text a reader returned, the short code or an old homehoard:// QR. A thing: where it is, warranty and days left, invoice and "
                                 "manual, marked manual pages, maintenance, open faults, printable parts and history. A drawer or room: what is inside.",
                                 "qué es esto, qué hay en este cajón, código de la etiqueta, escanear"),
           _o({"code": _S("What was read or typed."), "papers": _B("Also ask for invoice, warranty and manual (default true).")}, ("code",)), True, t_label_read),
    T.Tool("home_labels", _d("List, create, assign or release the label codes of things and places. Códigos de las etiquetas.",
                             "action=get returns the code and page of the given targets, creating it the first time; blank creates codes with no owner; assign gives a "
                             "label to one thing or place (confirm=true if it already has another); release leaves it blank. Codes never change.",
                             "código de etiqueta, etiqueta en blanco, asignar etiqueta, enlace de la etiqueta"),
           _o({"action": _S("Operation", enum=["list", "get", "blank", "assign", "release"]), "code": _S("Label code (assign, release)."),
               "count": _I("Blank labels to create.", minimum=1, maximum=MAX_BLANK), "filter": _S("List: all, assigned or blank.", enum=["all", "assigned", "blank"]),
               "confirm": _B("Take the label from what it is on now."), **{k: _WHICH[k] for k in ("targets", "inside", "places")}}), False, t_labels),
    T.Tool("home_label_sheet", _d("Printable PDF of paper labels for things, drawers and rooms. Hoja de etiquetas para imprimir.",
                                  "template is a sheet size (a4-21, a4-24, a4-24-full, a4-40, a4-48, a4-65, a4-189, a4-14, a4-8, letter-30, roll-62x29, roll-57x32, roll-50x30, "
                                  "roll-40x30) or custom gives the measures. start is the first free sticker of a half-used sheet and next_slot says where to go on. Print at "
                                  "100 %. Each label has the code, the name, the place and the code in letters.",
                                  "imprimir etiquetas, pegatinas, hoja de códigos QR, etiquetar los cajones"),
           _o({**_WHICH, "template": _S("Sheet size.", enum=list(LS.TEMPLATES)), "custom": {"type": "object", "description": "Millimetres: page_w, page_h, cols, rows, w, h, gap_x, gap_y, left, top."},
               "start": _I("First free sticker, from the top left.", minimum=1), "copies": _I("Copies of each label.", minimum=1, maximum=100), "symbol": _SYMBOL,
               "outline": _B("Draw the edges, to cut plain paper."), "offset_x": _N("Printer correction to the right, mm."), "offset_y": _N("Printer correction down, mm."),
               "without_link": _B("Accept labels only the HomeHoard reader opens.")}), False, t_label_sheet),
    T.Tool("home_label_print3d", _d("3D-printed labels made by Vulcan, several on a plate. Etiquetas impresas en 3D.",
                                    "style=relief (raised code in a second colour, changed by layer), inlay (two flat colours, needs a multicolour printer) or engraved. "
                                    "mount=none, hole or tape (recess for adhesive). Files stay in Vulcan's library as 3MF and STL. preview=true only measures and draws.",
                                    "etiqueta 3D, placa con código, etiqueta en relieve, imprimir etiquetas en la impresora 3D"),
           _o({**_WHICH, "style": _S("How the code stands out.", enum=["relief", "inlay", "engraved"]), "mount": _S("How it is fixed.", enum=["none", "hole", "tape"]),
               "width_mm": _N("Width; empty = what the content needs."), "height_mm": _N("Height; empty = what the content needs."), "thickness_mm": _N("Base thickness."),
               "raise_mm": _N("Height of the code over the base."), "module_mm": _N("Smallest square of the code (0.8 suits a 0.4 nozzle)."), "hole_mm": _N("Hole diameter."),
               "tape_width_mm": _N("Width of the adhesive strip."), "colour_base": _S("#RRGGBB"), "colour_code": _S("#RRGGBB"), "symbol": _SYMBOL, "text": _B("Raised name and code beside the symbol."),
               "copies": _I("Copies of each.", minimum=1, maximum=50), "bed_x_mm": _N("Bed width."), "bed_y_mm": _N("Bed depth."), "name": _S("Name for the plate."),
               "preview": _B("Measure and draw, make nothing.")}), False, t_label_print3d),
    T.Tool("home_label_slice", _d("Open a plate of 3D labels in the slicer on this computer. Abrir la placa en el laminador.",
                                  "model is the Vulcan model id home_label_print3d returned for the plate.", "imprimir la placa de etiquetas, mandar las etiquetas al laminador"),
           _o({"model": _I("Vulcan model id of the plate.", minimum=1)}, ("model",)), False, t_label_slice),
    T.Tool("home_scan_move", _d("Put things in a drawer, or take them out, from labels read in order. Guardar leyendo etiquetas.",
                                "codes in the order they were read: a place makes the things after it go there, until another place is read. into sets the first place. "
                                "out=true leaves the things loose in their room. Returns where each was, to undo with home_move_item.",
                                "meter en el cajón, sacar de la caja, ordenar escaneando, mover varias cosas"),
           _o({"codes": {"type": "array", "items": {"type": "string"}, "description": "What was read, in order."}, "into": _S("Place: name, id, path or label code."),
               "out": _B("Take them out instead.")}, ("codes",)), False, t_scan_move),
    T.Tool("home_faults", _d("Broken things: open a fault, order the part, close it. Averías.",
                             "open(item, title, note), order(fault, part, quantity: adds it to the shopping list), fix(fault, resolution), reopen, update, list(item, closed). "
                             "To print the part use home_item_parts action=print with the fault.",
                             "se ha roto, avería, pedir el repuesto, ya está arreglado, qué está estropeado"),
           _o({"action": _S("Operation", enum=["list", "open", "update", "order", "fix", "reopen"]), "item": T.ITEM, "fault": _S("Fault id."), "title": _S("What broke, in a few words."),
               "note": _S("Details."), "part": _S("Part to order; the title when empty."), "quantity": _I("How many to order.", minimum=1), "resolution": _S("How it was fixed."),
               "closed": _B("List also the fixed ones.")}), False, t_faults),
    T.Tool("home_item_parts", _d("Vulcan's printable parts of a thing: find, design, link, print again. Piezas imprimibles.",
                                 "list shows the parts made for the thing with their last print settings; search looks in Vulcan's library (the make and model by default); design draws a new one from text or from a photo next to a coin, "
                                 "links it and returns what is still to be asked (answer with piece and params); link "
                                 "and unlink keep both apps in step; print opens the part in the slicer with the settings of the last time.",
                                 "imprimir la pieza que se ha roto, repuesto en 3D, hacer la pieza que falta, vincular modelo, volver a imprimir"),
           _o({"action": _S("Operation", enum=["list", "search", "design", "link", "unlink", "print"]), "item": T.ITEM, "part": _S("hoard://vulcan/model/<id>, or its number."),
               "query": _S("Words to look for."), "text": _S("design: the part and its measures, e.g. «tapa de 62 x 48 mm con pestaña»."), "photo": _S("design: absolute path of a photo with a coin, a card or an A4 sheet beside the part."),
               "broken": {"type": "boolean", "description": "design: a side is missing; copy it from the good one."}, "whole": {"type": "number", "description": "design: what the part measured when whole, in mm, if an end broke off."}, "reference": _S("design: what lies next to the part in the photo; auto tells a euro coin from a card.", enum=["auto", "coin_2eur", "coin_1eur", "coin_50c", "coin_20c", "coin_10c", "coin_5c", "card", "a4"]),
               "thick": {"type": "number", "description": "design: thickness in mm, which a photo cannot tell."},
               "piece": _S("design: id of a part already drawn, to answer its questions."), "params": {"type": "object", "description": "design: answers by the names in questions."},
               "label": _S("What the part is, e.g. «pestillo del depósito»."), "note": _S("Note."), "copies": _I("Copies to print.", minimum=1, maximum=100),
               "fault": _S("Fault it is printed for."), "limit": _I("Search results.", minimum=1, maximum=50), "thumbs": _B("Include small pictures in list."),
               "dry_run": _B("Prepare the print without opening the slicer."), "tell": _B("Also tell Vulcan (default true).")}, ("item",)), False, t_item_parts),
    T.Tool("home_manual_pages", _d("The useful pages of a thing's manual: find, mark, list. Páginas útiles del manual.",
                                   "find searches the linked manual (what is broken or due when query is empty); save marks a page so its label opens there; remove unmarks it.",
                                   "página del manual, cómo se limpia, código de error, marcar página"),
           _o({"action": _S("Operation", enum=["list", "find", "save", "remove"]), "item": T.ITEM, "query": _S("What to look for."), "doc": _S("Linked document id (d_…)."),
               "page": _I("Page number.", minimum=1), "label": _S("What is on that page."), "mark": _S("Marked page id (remove).")}), False, t_manual_pages),
    T.Tool("home_phone_access", _d("How phones reach the pages of the labels: status and changes. Acceso desde el móvil.",
                                   "private opens HomeHoard to the person's own devices through their private network (HTTPS, also away from home); home opens only the label pages "
                                   "inside the home network. Neither goes through the internet. address fixes the start of the links that get printed.",
                                   "abrir en el móvil, enlace de las etiquetas, red de casa, red privada"),
           _o({"home": _B("Label pages inside the home network."), "private": _B("HomeHoard on the private network of devices."), "port": _I("Port for the home network.", minimum=1024, maximum=65535),
               "address": _S("Start of printed links; empty chooses the best one."), "refresh": _B("Look again now.")}), False, t_phone_access),
]
