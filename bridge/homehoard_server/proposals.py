"""An agent's changes to the home, kept apart until the person keeps or discards each one (``hoard_link/fam_proposals.py``), and the
record of what it wrote at once, place by place, so that any of it can be taken back (``hoard_link/fam_undo.py``).

The home is a JSON file, so a tool is rehearsed on a copy of the tables that is thrown away (:meth:`HomeStore.rehearsal`).
Documents leave out ids and dates that change on their own; a place is written as its path, which is what the person reads."""
from __future__ import annotations

import json
import logging
import re
import threading
import time
from typing import Any, Optional
from urllib.parse import parse_qs, unquote

from . import APP_ID
from . import maintenance as MT
from . import tools as T
from .collecting import family as CF
from .hoard_link import agent_journal, fam_undo
from .hoard_link.agentkit import AppError
from .hoard_link.fam_proposals import MISSING, PATH, SCRIPT_PATH, Proposals

log = logging.getLogger("homehoard.proposals")
UNDO_PATH = "/api/agent/changes"
#: which thing the rows of each table belong to, and the field that names it
ROWS = {"items": ("item", "id"), "item_details": ("item", "item_id"), "itemTags": ("item", "item_id"), "maintenance_tasks": ("task", "id"),
        "packing_kits": ("kit", "id"), "rooms": ("room", "id"), "containers": ("container", "id")}
TASK_FIELDS = ("title", "next_due", "every_days", "every_months", "anchor_month", "notes", "basis", "legal_ref", "paused")
TASK_ROW = ("target_kind", "target_id", "template_id")
LABELS = {"name": "Nombre", "place": "Sitio", "quantity": "Cantidad", "unit": "Unidad", "note": "Nota", "favorite": "Favorito", "tags": "Etiquetas", "requests": "Contenido",
          "title": "Título", "next_due": "Próxima vez", "every_days": "Cada (días)", "every_months": "Cada (meses)", "anchor_month": "Mes", "notes": "Notas", "basis": "Base",
          "legal_ref": "Norma", "paused": "En pausa", "brand": "Marca", "model": "Modelo", "serial": "Número de serie", "store": "Tienda", "manual_url": "Manual",
          "source_ref": "Origen", "warranty_ref": "Garantía (papel)", "purchase_date": "Fecha de compra", "price": "Precio", "warranty_until": "Garantía hasta",
          "warranty_source": "Origen de la garantía", "kafka_doc_ids": "Papeles", "consumables": "Recambios"}
REHEARSE = {"home_update_item", "home_move_item", "home_move_items", "home_add_item", "home_item_details", "maintenance_add", "maintenance_update", "maintenance_delete", "home_kits",
            "home_find_item", "home_list_location", "home_check_list", "home_inventory_status", "maintenance_list", "home_warranties"}


def _live(ctx: T.Ctx, table: str, rid: str) -> Optional[dict[str, Any]]:
    row = ctx.store.get(table, rid)
    return row if row and row.get("deleted_at") is None else None


def _places(p: dict[str, Any]) -> dict[str, str]:
    """Each room and piece of furniture by its path. Two boxes called the same in a room are told apart by a number, so that what
    is kept goes to the one that was proposed."""
    rows = [(room, T._room_path(p, room)) for room in p["rooms"].values()]
    rows += [(box, T._item_path(p, {"room_id": box.get("room_id"), "container_id": box["id"]})) for box in p["containers"].values()]
    out, used = {"": ""}, {path for _, path in rows}
    given: set[str] = set()
    for row, path in sorted(rows, key=lambda x: (x[0].get("created_at") or 0, str(x[0]["id"]))):
        name, n = path, 1
        while name in given or (n > 1 and name in used):
            n += 1
            name = f"{path} ({n})"
        given.add(name)
        out[row["id"]] = name
    return out


def _place_of(ctx: T.Ctx, path: str) -> dict[str, Any]:
    p = T._paths(ctx)
    found = next((rid for rid, place in _places(p).items() if place == path), None)
    if found is not None:
        box = p["containers"].get(found)
        return {"room_id": box.get("room_id"), "container_id": found} if box else {"room_id": found or None, "container_id": None}
    raise AppError("not_found", f"Ya no existe el sitio «{path}».")


def load_item(ctx: T.Ctx, rid: str) -> Optional[dict[str, Any]]:
    item = _live(ctx, "items", rid)
    if not item:
        return None
    p, card = T._paths(ctx), T.details_of(ctx, rid)
    place = _places(p).get(item.get("container_id") or item.get("room_id") or "") or T._item_path(p, item)
    return {"name": item.get("name"), "place": place, "quantity": item.get("quantity", 1), "unit": item.get("stock_unit"), "note": item.get("description") or None,
            "tags": T._item_tags(p, rid), "favorite": bool(item.get("favorite")), "card": {k: card.get(k) for k in T.DETAIL_FIELDS}}


def apply_item(ctx: T.Ctx, ref: Any, value: Any) -> None:
    if not ref.parts:                                    # the object itself: created with the id it was proposed with, or taken out
        if value is MISSING:
            item = _live(ctx, "items", ref.id)
            if item:
                ctx.store.put("items", {**item, "deleted_at": ctx.now_ms()})
            return
        old = ctx.store.get("items", ref.id) or {"household_id": T._household(ctx), "photo_uri": None, "created_at": ctx.now_ms()}
        ctx.store.put("items", {**old, "id": ref.id, "deleted_at": None, "name": value["name"], "quantity": value["quantity"], "stock_unit": value.get("unit"),
                                "description": value.get("note"), "favorite": int(bool(value.get("favorite"))), **_place_of(ctx, value["place"])})
        if ctx.looks and not ctx.store.rehearsing and not old.get("photo_uri") and (photo := ctx.looks.data_url(ref.id)):   # seen in a photo: its piece
            ctx.store.put("items", {**ctx.store.get("items", ref.id), "photo_uri": photo})
        T._set_tags(ctx, ref.id, value.get("tags") or [])
        card = {k: v for k, v in (value.get("card") or {}).items() if v not in (None, "", [])}
        if card:
            T.save_details(ctx, ref.id, card)
        return
    item, key = _live(ctx, "items", ref.id), ref.parts[0]
    if not item:
        raise AppError("not_found", "Ese objeto ya no está en el inventario.")
    value = None if value is MISSING else value
    if key == "card":
        T.save_details(ctx, ref.id, {ref.parts[1]: value} if len(ref.parts) == 2 else dict(value or {}))
    elif key == "tags":
        T._set_tags(ctx, ref.id, list(value or []))
    elif key == "place":
        ctx.store.put("items", {**item, **_place_of(ctx, str(value))})
    else:
        field = {"note": "description", "unit": "stock_unit"}.get(key, key)
        ctx.store.put("items", {**item, field: int(bool(value)) if key == "favorite" else value})


def load_task(ctx: T.Ctx, rid: str) -> Optional[dict[str, Any]]:
    task = _live(ctx, "maintenance_tasks", rid)
    return {**{k: task.get(k) for k in TASK_FIELDS}, "paused": bool(task.get("paused")), **{k: task.get(k) for k in TASK_ROW}} if task else None


def apply_task(ctx: T.Ctx, ref: Any, value: Any) -> None:
    row = _live(ctx, "maintenance_tasks", ref.id)
    if not ref.parts:
        if value is MISSING:
            if row:
                ctx.store.put("maintenance_tasks", {**row, "deleted_at": ctx.now_ms()})
        else:
            old = ctx.store.get("maintenance_tasks", ref.id) or {"created_at": ctx.now_ms(), "last_done_at": None}
            ctx.store.put("maintenance_tasks", {**old, "id": ref.id, "deleted_at": None, **value, "paused": int(bool(value.get("paused"))), "next_due_manual": 1})
    elif row:
        value, key = None if value is MISSING else value, ref.parts[0]
        ctx.store.put("maintenance_tasks", {**row, key: int(bool(value)) if key == "paused" else value, **({"next_due_manual": 1} if key == "next_due" else {})})
    else:
        raise AppError("not_found", "Esa tarea ya no existe.")
    if ctx.mirror:
        ctx.mirror.wake()


def load_kit(ctx: T.Ctx, rid: str) -> Optional[dict[str, Any]]:
    kit = _live(ctx, "packing_kits", rid)
    if not kit:
        return None
    names = {i["id"]: i.get("name") for i in ctx.store.alive("items")}
    return {"name": kit["name"], "note": kit.get("notes"), "requests": [{"id": r["item_id"], "name": names.get(r["item_id"], ""), "quantity": r["quantity"]} for r in kit["requests"]]}


def apply_kit(ctx: T.Ctx, ref: Any, value: Any) -> None:
    kit = _live(ctx, "packing_kits", ref.id)
    if not ref.parts:
        if value is MISSING:
            if kit:
                ctx.store.put("packing_kits", {**kit, "deleted_at": ctx.now_ms()})
            return
        old = ctx.store.get("packing_kits", ref.id) or {"created_at": ctx.now_ms()}
        ctx.store.put("packing_kits", {**old, "id": ref.id, "deleted_at": None, "name": value["name"], "notes": value.get("note"),
                                       "requests": [{"item_id": r["id"], "quantity": r["quantity"]} for r in value["requests"]]})
        return
    if not kit:
        raise AppError("not_found", "Ese kit ya no existe.")
    rows = list(kit["requests"])
    if ref.parts[0] == "requests" and len(ref.parts) > 1:
        at = next((i for i, r in enumerate(rows) if r["item_id"] == ref.parts[1]), None)
        if len(ref.parts) == 3 and at is not None and ref.parts[2] == "quantity":
            rows[at] = {**rows[at], "quantity": value}
        elif len(ref.parts) == 3 and at is not None:      # the order of the list: right after another object
            row = rows.pop(at)
            rows.insert(next((i + 1 for i, r in enumerate(rows) if r["item_id"] == value), 0), row)
        elif value is MISSING:
            rows = [r for r in rows if r["item_id"] != ref.parts[1]]
        else:
            rows.insert(next((i + 1 for i, r in enumerate(rows) if r["item_id"] == ref.after), 0), {"item_id": value["id"], "quantity": value["quantity"]})
        ctx.store.put("packing_kits", {**kit, "requests": rows})
    else:
        ctx.store.put("packing_kits", {**kit, {"note": "notes"}.get(ref.parts[0], ref.parts[0]): None if value is MISSING else value})


def _place_doc(table: str) -> Any:
    return lambda ctx, rid: {"name": row.get("name")} if (row := _live(ctx, table, rid)) else None


def _place_apply(table: str) -> Any:
    def apply(ctx: T.Ctx, ref: Any, value: Any) -> None:
        row = _live(ctx, table, ref.id)
        if not row or ref.parts != ("name",) or not str(value or "").strip():
            raise AppError("invalid_arguments", "De un sitio solo se propone el nombre.")
        ctx.store.put(table, {**row, "name": str(value).strip()[:160]})
    return apply


def _label(doc: Any, path: str) -> str:
    parts = [unquote(x) for x in path.split("/") if x]
    name = (doc or {}).get("name") or (doc or {}).get("title") or ""
    if not parts:
        return name
    if parts[0] == "requests" and len(parts) > 1:
        row = next((r for r in (doc or {}).get("requests") or [] if r["id"] == parts[1]), {})
        return row.get("name") or "Objeto del kit"
    field = LABELS.get(parts[1] if parts[0] == "card" and len(parts) > 1 else parts[0], parts[-1])
    return ", ".join(x for x in (name, field) if x)


def _things(name: str, args: dict[str, Any], result: Any) -> list[str]:
    """The addresses a call touches; names are resolved by the tool, so before it runs only ids are known."""
    if name.startswith("collection"):
        return CF.touched(name, args, result)
    out, uri = [], lambda kind, rid: f"hoard://{APP_ID}/{kind}/{rid}"
    if result is None:
        ids = args.get("items") if name == "home_move_items" else [args.get("item"), args.get("target") if args.get("target_kind") == "item" else None]
        out += [uri("item", i) for i in ids or [] if isinstance(i, str) and re.fullmatch(r"[A-Za-z0-9_.:-]{1,200}", i)]
        if isinstance(args.get("task"), str) and re.fullmatch(r"[A-Za-z0-9_.:-]{8,200}", args["task"]):
            out.append(uri("task", args["task"]))
    elif isinstance(result, dict):
        out += [uri(kind, result[kind]["id"]) for kind in ("item", "task", "kit") if isinstance(result.get(kind), dict) and result[kind].get("id")]
        out += [uri("item", i) for i in result.get("moved") or []]
    return out


def _known(ctx: T.Ctx, uri: str) -> bool:
    """Whether the address is of something that is there: «Lavadora» and an id look the same, and a name is found when the tool runs."""
    kind, rid = uri.rsplit("/", 2)[1:]
    load = {"item": load_item, "task": load_task, "album": CF.load}.get(kind)
    return load is None or load(ctx, unquote(rid)) is not None


def _goes(change: dict[str, Any]) -> Optional[str]:
    """Where a change leaves an object: the path of the place it is moved to or created in."""
    after = change.get("after")
    return after if change["path"] == "place" and isinstance(after, str) else after.get("place") if not change["path"] and isinstance(after, dict) else None


class HomeProposals:
    """The proposals of one server and its routes on the standard-library HTTP handler."""

    def __init__(self, app: Any):
        self.app = app
        ctx = app.ctx
        self.core = core = Proposals(app.paths.data, app=APP_ID, ctx=lambda: ctx, sandbox=CF.sandbox, emit=app.emit, clock=app.clock)
        name_of = lambda table: lambda c, rid: str((c.store.get(table, rid) or {}).get("name") or "")  # noqa: E731
        core.kind("item", load=load_item, apply=apply_item, title=name_of("items"), label=_label, url=lambda rid, path: f"/item/{rid}", whole=True)
        core.kind("task", load=load_task, apply=apply_task, title=lambda c, rid: str((c.store.get("maintenance_tasks", rid) or {}).get("title") or ""), label=_label,
                  url=lambda rid, path: f"/maintenance?task={rid}", whole=True)
        core.kind("kit", load=load_kit, apply=apply_kit, title=name_of("packing_kits"), label=_label, url=lambda rid, path: f"/kits?kit={rid}", whole=True)
        core.kind("room", load=_place_doc("rooms"), apply=_place_apply("rooms"), title=name_of("rooms"), label=_label, url=lambda rid, path: f"/room/{rid}")
        core.kind("container", load=_place_doc("containers"), apply=_place_apply("containers"), title=name_of("containers"), label=_label, url=lambda rid, path: f"/container/{rid}")
        CF.adopt(core)
        core.tools(T.TOOLS_BY_NAME, call=T.call, rehearse=REHEARSE | CF.REHEARSE,
                   things=lambda name, args, result: [uri for uri in _things(name, args, result) if result is not None or _known(ctx, uri)])
        self._here = threading.local()                       # the rows that the call of this thread writes
        app.store.listeners.append(self._wrote)

    # ------------------------------------------------------------------ what an agent writes at once
    def _wrote(self, event: dict[str, Any]) -> None:
        rows = getattr(self._here, "rows", None)
        if rows is not None:
            rows += [(table, rid) for table, ids in event["changed"].items() for rid in ids]

    def _named(self, before: dict[str, Any], rows: list[tuple[str, str]]) -> list[str]:
        """The addresses of the things those rows belong to."""
        out, now = [], self.app.store
        for table, rid in rows:
            kind, field = ROWS.get(table, ("", ""))
            row = now.get(table, rid) or before.get(table, {}).get(rid) or {}
            owner = rid if field == "id" else row.get(field) or row.get("id")
            if kind and owner:
                out.append(f"hoard://{APP_ID}/{kind}/{owner}")
        return list(dict.fromkeys(out))

    def _recorded(self, name: str, arguments: dict[str, Any], *, agent: str, session: str, reason: str) -> dict[str, Any]:
        """Run a write and keep what it changed, place by place. The tool finds things by their name, so which ones it wrote is known
        when it has written them: the home as it was is looked at then."""
        store, changes, started = self.app.store, self.core.changes, time.monotonic()
        before, self._here.rows = store.freeze(), []
        watch = changes.begin(name, arguments, session=session or agent, uris=CF.named(self.app.ctx, name, arguments))
        result, error = None, None
        try:
            result = T.call(self.app.ctx, name, arguments)
            return result
        except Exception as problem:
            error = problem
            raise
        finally:
            rows, self._here.rows = self._here.rows, None
            try:
                with store.as_of(before):
                    for uri in self._named(before, rows) if watch is not None else ():
                        if uri not in watch.docs:
                            old = self.core.document(uri)
                            if old is not MISSING or self.core.kinds[uri.split("/")[3]].whole:
                                watch.docs[uri] = old        # a room made on the way is not a thing the agent was asked for
                changes.note(watch, name, arguments, result, agent=agent, session=session, reason=reason, ok=error is None, error=str(error or ""),
                             ms=int((time.monotonic() - started) * 1000))
            except Exception:  # noqa: BLE001 - the record never breaks a call
                changes.drop(watch)
                log.exception("the changes of %s could not be recorded", name)

    def undoing(self, handler: Any, verb: str, asked: dict[str, Any]) -> bool:
        """The routes of the record, for the Hub: what was changed, what an undo would do, and doing it."""
        if not handler._bearer_ok():
            handler._json(401, {"ok": False, "error": "Token no válido", "code": "unauthorized"})
            return True
        body, status = fam_undo.answer(self.core.changes, verb, asked)
        handler._json(status, body)
        return True

    def promises(self, tools: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """The catalogue with, on each write, whether it can be taken back: said before it is called."""
        return [t if t["annotations"]["readOnlyHint"] else {**t, "x-undo": self.core.changes.promise(t["name"], t["annotations"])} for t in tools]

    def listing(self, uri: str, status: str, limit: int) -> dict[str, Any]:
        """The proposals of a thing. A room or a piece of furniture also shows those that touch what is kept in it or bring something
        to it; the home (``hoard://homehoard/home/…``), every one."""
        if re.fullmatch(rf"hoard://{APP_ID}/home(/[^#]*)?", uri):
            return self.core.list(status=status, limit=limit, check=True)
        found = self.core.list(uri=uri, status=status, limit=limit, check=bool(uri))
        place = re.fullmatch(rf"hoard://{APP_ID}/(room|container)/([^/#]+)", uri)
        if not place:
            return found
        inside = {f"hoard://{APP_ID}/item/{i['id']}" for i in self.app.things._inside(T._paths(self.app.ctx), place.group(1), unquote(place.group(2)))}
        ctx, rid = self.app.ctx, unquote(place.group(2))
        here = _places(T._paths(ctx)).get(rid, MISSING)
        have = {p["id"] for p in found["proposals"]}
        more = [p for p in self.core.list(status=status, limit=limit)["proposals"]
                if p["id"] not in have and any(c["uri"] in inside or _goes(c) == here for c in self.core.get(p["id"], check=False)["changes"])]
        rows = [*found["proposals"], *more]
        return {**found, "proposals": rows, "counts": {"proposals": len(rows), "pending": sum(p["counts"]["pending"] for p in rows)}}

    def catalog(self) -> list[dict[str, Any]]:
        return self.core.catalog()

    def call(self, name: str, arguments: dict[str, Any], headers: Any, body: dict[str, Any]) -> dict[str, Any]:
        """A tool call from an agent: a common ``proposal_*`` tool, a write kept apart, or the tool as always."""
        clean = agent_journal.clean_identity
        agent, session = clean(headers.get("X-Agent-Id") or body.get("caller")), clean(headers.get("X-Agent-Session"))
        arguments = dict(arguments or {})
        try:
            if self.core.has_tool(name):
                return self.core.call_tool(name, arguments, agent=agent, session=session)
            tool = T.TOOLS_BY_NAME.get(name)
            if tool is None:
                return T.call(self.app.ctx, name, arguments)
            reading = tool.read_only or (name == "home_item_details" and not arguments.get("set")) or (name == "home_kits" and arguments.get("action", "list") in ("list", "get")) \
                or (name in CF.READING and CF.READING[name](arguments)) or name == "home_photo_inventory"     # it only opens a proposal of its own
            apart = self.core.plan(name, arguments, write=not reading, agent=agent, session=session, reason=str(body.get("reason") or ""),
                                   mode=str(headers.get("X-Hoard-Mode") or body.get("mode") or ""), proposal=str(headers.get("X-Hoard-Proposal") or body.get("proposal") or ""))
            if apart:
                return apart()
            if reading:
                self.core.changes.looked(name, arguments, session or agent)
                return T.call(self.app.ctx, name, arguments)
            return self._recorded(name, arguments, agent=agent, session=session, reason=str(body.get("reason") or ""))
        except AppError as error:
            raise T.ToolError(error.code, error.message, getattr(error, "hint", "") or "") from error

    # ------------------------------------------------------------------ routes
    def _answer(self, handler: Any, work: Any) -> bool:
        try:
            handler._json(200, work())
        except AppError as error:
            handler._json(error.status, {"ok": False, **error.to_dict()})
        return True

    def get(self, handler: Any, path: str, raw_query: str) -> bool:
        if path == SCRIPT_PATH:
            from .hoard_link.proposals_element import PROPOSALS_JS
            handler._send(200, PROPOSALS_JS.encode("utf-8"), "application/javascript; charset=utf-8", {"Cache-Control": "no-cache"})
            return True
        if path == UNDO_PATH:
            return self.undoing(handler, "list", {k: v[0] for k, v in parse_qs(raw_query).items()})
        if path != PATH and not path.startswith(PATH + "/"):
            return False
        if path == PATH:
            q = {k: v[0] for k, v in parse_qs(raw_query).items()}
            limit = q.get("limit", "50")
            return self._answer(handler, lambda: self.listing(q.get("uri", ""), q.get("status", ""), int(limit) if limit.isdigit() else 50))
        return self._answer(handler, lambda: self.core.get(unquote(path[len(PATH) + 1:])))

    def post(self, handler: Any, path: str) -> bool:
        undo = path in (UNDO_PATH + "/plan", UNDO_PATH + "/apply")
        if not undo and path != PATH and not path.startswith(PATH + "/"):
            return False
        length = int(handler.headers.get("Content-Length") or 0)
        try:
            body = json.loads(handler.rfile.read(min(length, 20_000_000)) or b"{}")
        except ValueError:
            body = {}
        body = body if isinstance(body, dict) else {}
        if undo:
            return self.undoing(handler, path.rsplit("/", 1)[1], body)
        text = lambda key: str(body.get(key) or "")  # noqa: E731
        if path == PATH:
            return self._answer(handler, lambda: self.core.open(text("uri"), text("request"), title=text("title"), agent=text("agent"), session=text("session"), changes=body.get("changes")))
        pid, _, verb = path[len(PATH) + 1:].partition("/")
        work = {"changes": lambda: self.core.add(pid, body.get("changes") or []), "ready": lambda: self.core.ready(pid, text("summary")),
                "decide": lambda: self.core.decide(pid, keep=body.get("keep"), discard=body.get("discard")), "undo": lambda: self.core.undo(pid, body.get("changes")),
                "withdraw": lambda: self.core.withdraw(pid)}.get(verb)
        if work is None:
            handler._json(404, {"ok": False, "error": "No encontrado", "code": "not_found"})
            return True
        return self._answer(handler, work)
