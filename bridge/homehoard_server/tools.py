"""The agent tools. One catalogue serves ``/api/agent/*`` (Bearer token), ``/api/ui/call`` (the local app) and the stdio
MCP bridge. Writes go through the same merge as the app and return the new state."""
from __future__ import annotations

import hashlib
import json
import math
import re
import threading
import uuid
from urllib.parse import quote, unquote, urlsplit
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any, Callable, Optional

import inventory

from . import APP_ID, VERSION
from . import house3d as H3
from . import house3d_export as HX
from . import maintenance as MT
from .bundle import link_id
from .family_related import address
from .hoard_link import fam_know, fam_refs, family
from .hoard_link.atomic import write_bytes_atomic
from .kafka import KafkaLink, KafkaMirror

INSTRUCTIONS = """HomeHoard keeps the user's home on this computer: homes, floors, rooms, furniture (containers nested inside each other), objects with tags, an appliance card per object (brand, model, serial, purchase, warranty, spare parts, linked papers in Kafka's Hoard) and maintenance tasks with their legal basis or advice.
To answer «¿dónde está…?» use home_find_item; «¿qué hay en…?» home_list_location. Quote locations only from tool results; if an object is not found, say so. Write tools (home_add_item, home_update_item, home_move_item, home_item_details with set, maintenance_*) only when the user asks; deletes need confirm=true.
To prepare a packing list or kit, find the objects first, then home_check_list with their IDs and requested quantities. Repeated IDs are added together; this checks current stock and locations, without reserving or moving anything. Missing IDs and unknown stock leave totals incomplete.
Reusable kits: home_kits saves a named definition (full list of IDs and quantities), lists/reads it, or deletes it on request. home_check_list(kit=ID_or_name) checks one saved definition; kits=[ID_or_name,...] combines up to 50 saved kits against the same stock, summing shared objects and counting each resolved kit only once. Saving a kit never changes stock; identical repeated saves are unchanged.
Use home_warranties for a dated overview of warranties approaching expiry, already expired, or unknown. It reads recorded local card dates, not current Kafka documents or inferred legal periods.
Purchases: item_add_from_purchase files a bought thing (name, price, shop, date, warranty paper, where it came from) in a room or furniture, or in the «Por colocar» room when the place is not known. It is idempotent by source_ref and name.
The house in 3D is built from the 2D plan, never drawn again: home_3d_scene describes it (rooms, walls, doors, windows, furniture, where each object sits, what is overdue), home_3d_locate answers «¿dónde está…?» with the spot in the house and a link that opens the 3D view looking at the object, home_3d_export writes it as GLB (or OBJ, and files it in Vulcan's Hoard with send_to_vulcan). home_plan_openings lists, adds or removes the doors and windows of a room's wall and sets the wall height; without real doors, two rooms that touch get a supposed one.
Maintenance: maintenance_list (overdue, this month, upcoming), maintenance_done, maintenance_add (from maintenance_templates or custom). Legal tasks carry their norm (RITE, RD 919/2006); the rest are advice and must be presented as such. Papers, warranties and manuals live in Kafka's Hoard: home_item_papers and home_manual_search reach it through the hub and say when it is not available."""
INSTRUCTIONS += """
Home Assistant is the gateway to the house's devices when the person has one: ha_list_entities and ha_get_state read what the instance reports, ha_call_service acts (light/turn_on, climate/set_temperature, script/…), and ha_watch keeps the rules «when X changes to Y, notify or call Z» that run on the instance's event bus. Quote states only from tool results; when the instance is not configured or does not answer, say so instead of guessing. A rule's notification goes through the family's notifications, so the person is told the way the hub decides."""


INSTRUCTIONS += """
Labels: every thing, piece of furniture and room can carry a printed code. home_label_read says what a label is; home_label_sheet makes the paper PDF and home_label_print3d the 3D ones (Vulcan). home_scan_move puts things in place from labels read in order. When something breaks: home_faults action=open, then home_item_parts to print the part again or home_faults action=order to put it on the shopping list, and action=fix at the end. home_phone_access says how a phone gets in; open or close it only when the user asks.
Filament for 3D printing: home_filament keeps the spools with what is left; the app that prints takes off what it uses."""


class ToolError(Exception):
    def __init__(self, code: str, message: str, hint: str = ""):
        super().__init__(message)
        self.code, self.message, self.hint = code, message, hint

    def to_dict(self) -> dict[str, Any]:
        return {"error": self.message, "code": self.code, **({"hint": self.hint} if self.hint else {})}


@dataclass
class Ctx:
    store: Any
    kafka: KafkaLink
    mirror: Optional[KafkaMirror]
    clock: Callable[[], float]
    emit: Callable[..., Any]
    app_url: str = ""
    refs: Optional[Callable[..., Any]] = None                           # tell the hub two records are the same thing (default: the family library)
    background: Optional[Callable[[Callable[[], Any]], None]] = None    # run a fire-and-forget hint (default: a daemon thread)
    announced: Optional[Callable[[str, str], None]] = None              # note that an object's creation was announced (the sync does not repeat it)
    settings: Optional[Callable[[], dict[str, Any]]] = None             # the server settings (wall height, supposed doors)
    save_settings: Optional[Callable[[dict[str, Any]], dict[str, Any]]] = None
    exports_dir: Optional[Path] = None                                  # where exported files are written (<data>/exports)
    family_call: Optional[Callable[..., dict[str, Any]]] = None         # call a tool of another Hoard through the hub (default: the family library)
    ha: Any = None                                                      # the Home Assistant gateway (entities, services, rules)
    phone: Any = None                                                   # the way in for phones and the address printed on labels
    collecting: Any = None                                              # the collections (data/collections.db)
    looks: Any = None                                                   # the photos of places being read (data/photo-looks)
    ocr: Optional[Callable[..., dict[str, Any]]] = None                 # reads the text of a photo (default: Kafka through the hub)

    def spawn(self, fn: Callable[[], Any]) -> None:
        def safe() -> None:
            try:
                fn()
            except Exception:  # noqa: BLE001 - hints to the hub; the home is the truth
                pass
        if self.background is not None:
            self.background(safe)
        else:
            threading.Thread(target=safe, name="homehoard-hint", daemon=True).start()

    def item_url(self, item_id: str) -> str:
        return f"{self.app_url.rstrip('/')}/item/{item_id}"

    def today(self) -> date:
        return datetime.fromtimestamp(self.clock()).date()

    def now_ms(self) -> int:
        return int(self.clock() * 1000)


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    schema: dict[str, Any]
    read_only: bool
    run: Callable[[Ctx, dict[str, Any]], dict[str, Any]]
    destructive: bool = False


def _d(first: str, detail: str = "", synonyms: str = "") -> str:
    assert len(first) <= 110, first
    return "\n".join(x for x in (first, detail, ("Sinónimos: " + synonyms) if synonyms else "") if x)


def _obj(props: dict[str, Any], required: tuple[str, ...] = ()) -> dict[str, Any]:
    return {"type": "object", "properties": props, "required": list(required), "additionalProperties": False}


S = lambda desc, **kw: {"type": "string", "description": desc, **kw}  # noqa: E731
I = lambda desc, **kw: {"type": "integer", "description": desc, **kw}  # noqa: E731
N = lambda desc, **kw: {"type": ["number", "null"], "description": desc, **kw}  # noqa: E731
B = lambda desc: {"type": "boolean", "description": desc}  # noqa: E731
DATE = "YYYY-MM-DD"
HREF = _obj({"uri": S("Stable family address"), "locator": S("Native locator"), "revision": S("Opaque revision")},
            ("uri", "revision"))
HQUANTITY = {"type": "number", "exclusiveMinimum": 0}


def _handoff_schema(payload: dict) -> dict:
    scope = _obj({"sphere": S("Sphere"), "project": S("Project ID"), "world": S("World ID")}, ("sphere",))
    return _obj({"v": I("Contract version", const=1), "request_id": S("Stable request ID"),
                 "flow_id": S("Family flow ID"), "origin": HREF, "scope": scope, "project": HREF, "payload": payload},
                ("v", "request_id", "flow_id", "origin", "scope", "project", "payload"))


DELIVERY_LINE = _obj({"line_id": S("Source line ID"), "item": HREF, "quantity": HQUANTITY,
                      "unit": S("Original unit"), "label": S("Display name")}, ("line_id", "item", "quantity", "unit"))
RESERVATION_PART = _obj({"line_id": S("Plan line ID"), "part_ref": HREF, "quantity": HQUANTITY,
                         "unit": S("Original unit")}, ("line_id", "part_ref", "quantity", "unit"))
PURCHASE_LINE = _obj({"line_id": S("Purchase line ID"), "item": HREF, "received": HQUANTITY, "unit": S("Original unit"),
                      "paid_minor": I("Paid amount in minor currency units", minimum=1)},
                     ("line_id", "item", "received", "unit", "paid_minor"))


# ====================================================================== helpers
def _arg(args: dict[str, Any], name: str, kind: type | tuple, default: Any = None, *, required: bool = False) -> Any:
    value = args.get(name, default)
    if value is None:
        if required:
            raise ToolError("invalid", f"Falta {name}.")
        return default
    if kind is int and isinstance(value, bool):
        raise ToolError("invalid", f"{name} debe ser un número entero.")
    if kind is float and isinstance(value, int) and not isinstance(value, bool):
        value = float(value)
    if not isinstance(value, kind):
        raise ToolError("invalid", f"{name} tiene un tipo no válido.")
    if isinstance(value, str):
        value = value.strip()
        if required and not value:
            raise ToolError("invalid", f"Falta {name}.")
    return value


def _day_arg(args: dict[str, Any], name: str) -> Optional[str]:
    value = args.get(name)
    if value in (None, ""):
        return None
    day = MT.parse_day(value)
    if day is None or len(str(value).strip()) != 10:
        raise ToolError("invalid", f"{name} debe ser una fecha {DATE}.")
    return day.isoformat()


def _paths(ctx: Ctx) -> dict[str, Any]:
    t = ctx.store.tables()
    alive = lambda name: {r["id"]: r for r in t[name] if r.get("deleted_at") is None}  # noqa: E731
    return {"homes": alive("homes"), "floors": alive("floors"), "rooms": alive("rooms"), "containers": alive("containers"),
            "items": alive("items"), "tags": alive("tags"), "links": [r for r in t["itemTags"] if r.get("deleted_at") is None], "all": t}


def _room_path(p: dict[str, Any], room: Optional[dict[str, Any]]) -> str:
    if not room:
        return ""
    floor = p["floors"].get(room.get("floor_id"))
    home = p["homes"].get(floor.get("home_id")) if floor else None
    return " › ".join(r["name"] for r in (home, floor, room) if r)


def _item_path(p: dict[str, Any], item: dict[str, Any]) -> str:
    parts = [_room_path(p, p["rooms"].get(item.get("room_id")))]
    chain, cid, seen = [], item.get("container_id"), set()
    while cid and cid not in seen:
        seen.add(cid)
        c = p["containers"].get(cid)
        if not c:
            break
        chain.insert(0, c["name"])
        cid = c.get("parent_container_id")
    return " › ".join(x for x in parts + chain if x)


def _item_tags(p: dict[str, Any], item_id: str) -> list[str]:
    return sorted(p["tags"][l["tag_id"]]["name"] for l in p["links"] if l["item_id"] == item_id and l["tag_id"] in p["tags"])


def _item_out(ctx: Ctx, item: dict[str, Any], p: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    p = p or _paths(ctx)
    return {"id": item["id"], "name": item.get("name"), "quantity": item.get("quantity", 1), "location": _item_path(p, item),
            "room_id": item.get("room_id"), "container_id": item.get("container_id"), "stock_unit": item.get("stock_unit"), "tags": _item_tags(p, item["id"]),
            "favorite": bool(item.get("favorite")), "note": item.get("description") or None, "updated_at": item.get("updated_at")}


def _resolve_item(ctx: Ctx, ref: str) -> dict[str, Any]:
    ref = (ref or "").strip()
    if not ref:
        raise ToolError("invalid", "Indica el objeto (nombre o id).")
    item = ctx.store.get("items", ref)
    if item and item.get("deleted_at") is None:
        return item
    found = inventory.find(ref, 10)
    matches = found.get("matches") or []
    exact = [m for m in matches if MT.fold(m["name"]) == MT.fold(ref)]
    pick = exact if len(exact) == 1 else matches if len(matches) == 1 else []
    if len(pick) == 1:
        return ctx.store.get("items", pick[0]["id"])
    if not matches:
        # a whole question («¿está en garantía la lavadora?»): the object whose name matches most of its words
        votes: dict[str, int] = {}
        names: dict[str, dict[str, Any]] = {}
        for word in inventory.terms(ref):
            if len(word) < 3:
                continue
            for m in inventory.find(word, 20).get("matches") or []:
                if word in MT.fold(m["name"]):
                    votes[m["id"]] = votes.get(m["id"], 0) + 1
                    names[m["id"]] = m
        if votes:
            top = max(votes.values())
            best = [i for i, v in votes.items() if v == top]
            if len(best) == 1:
                return ctx.store.get("items", best[0])
            matches = [names[i] for i in best]
    if not matches:
        raise ToolError("not_found", f"No hay ningún objeto «{ref}» en HomeHoard.", "Busca con home_find_item o comprueba el nombre.")
    raise ToolError("ambiguous", f"Hay varios objetos que encajan con «{ref}».",
                    "Repite con el id: " + "; ".join(f"{m['id']} = {m['name']} ({m['location']})" for m in matches[:8]))


def _resolve_location(ctx: Ctx, ref: str) -> dict[str, Any]:
    ref = (ref or "").strip()
    if not ref:
        raise ToolError("invalid", "Indica la ubicación (habitación, mueble o caja; nombre, ruta o id).")
    result = inventory.list_location(ref, 0, 1)
    if result["status"] == "found":
        return result["location"]
    if result["status"] == "ambiguous":
        raise ToolError("ambiguous", f"Hay varias ubicaciones llamadas «{ref}».",
                        "Repite con la ruta o el id: " + "; ".join(f"{l['id']} = {l['path']}" for l in result["locations"][:8]))
    raise ToolError("not_found", f"No hay ninguna habitación, mueble o caja «{ref}».", "Mira la estructura con home_list_location.")


def _resolve_target(ctx: Ctx, kind: str, ref: str) -> tuple[str, dict[str, Any]]:
    if kind == "item":
        return "item", _resolve_item(ctx, ref)
    if kind == "home":
        homes = ctx.store.alive("homes")
        row = next((h for h in homes if h["id"] == ref or MT.fold(h["name"]) == MT.fold(ref)), None) if ref else (homes[0] if len(homes) == 1 else None)
        if not row:
            raise ToolError("not_found", "No encuentro esa vivienda.", "Viviendas: " + ", ".join(h["name"] for h in homes))
        return "home", row
    loc = _resolve_location(ctx, ref)
    if kind == "room" and loc["kind"] != "room":
        raise ToolError("invalid", f"«{loc['path']}» es un mueble, no una habitación.")
    table = "rooms" if loc["kind"] == "room" else "containers"
    return loc["kind"], ctx.store.get(table, loc["id"])


def _household(ctx: Ctx) -> str:
    rows = sorted(ctx.store.alive("households"), key=lambda r: r.get("created_at") or 0)
    if rows:
        return rows[0]["id"]
    return ctx.store.put("households", {"id": str(uuid.uuid4()), "name": "Mi casa", "created_at": ctx.now_ms()})["id"]


def _set_tags(ctx: Ctx, item_id: str, names: list[str]) -> None:
    p = _paths(ctx)
    by_name = {MT.fold(t["name"]): t for t in p["tags"].values()}
    wanted: set[str] = set()
    for name in names:
        name = str(name).strip()[:60]
        if not name:
            continue
        tag = by_name.get(MT.fold(name))
        if tag is None:
            tag = ctx.store.put("tags", {"id": str(uuid.uuid4()), "household_id": _household(ctx), "name": name, "color": None})
            by_name[MT.fold(name)] = tag
        wanted.add(tag["id"])
    existing = {l["tag_id"]: l for l in ctx.store.tables()["itemTags"] if l["item_id"] == item_id}
    for tag_id in wanted:
        link = existing.get(tag_id)
        if link is None or link.get("deleted_at") is not None:
            ctx.store.put("itemTags", {"id": link_id(item_id, tag_id), "item_id": item_id, "tag_id": tag_id, "deleted_at": None})
    for tag_id, link in existing.items():
        if tag_id not in wanted and link.get("deleted_at") is None:
            ctx.store.put("itemTags", {**link, "deleted_at": ctx.now_ms()})


def _place(loc: dict[str, Any]) -> dict[str, Any]:
    return {"room_id": loc["room_id"], "container_id": loc["id"] if loc["kind"] == "container" else None}


def _handoff_failure(args: dict, code: str, *, retryable: bool = False) -> dict:
    return {"status": "failed", "request_id": args.get("request_id", ""), "code": code, "retryable": retryable}


def _handoff_ref(value: Any) -> dict:
    if not isinstance(value, dict) or not all(isinstance(value.get(key), str) and value[key] for key in ("uri", "revision")):
        raise ToolError("invalid", "Hace falta una dirección con revisión.")
    return value


def _handoff_start(ctx: Ctx, operation: str, args: dict) -> tuple[str, Optional[dict]]:
    origin = _handoff_ref(args.get("origin"))
    request_id = _arg(args, "request_id", str, required=True)
    _arg(args, "flow_id", str, required=True)
    _arg(_arg(args, "scope", dict, required=True), "sphere", str, required=True)
    _handoff_ref(args.get("project"))
    if args.get("v") != 1:
        raise ToolError("invalid", "La entrega necesita la versión 1 del contrato.")
    key = hashlib.sha256(json.dumps([operation, origin["uri"], request_id]).encode()).hexdigest()
    saved = ctx.store.get("family_deliveries", key)
    if saved:
        return key, saved["response"] if saved["arguments"] == args else _handoff_failure(args, "request_mismatch")
    return key, None


def _handoff_record(ctx: Ctx, key: str, operation: str, args: dict, response: dict, **display: Any) -> dict:
    return {"id": key, "operation": operation, "arguments": args, "response": response,
            "updated_at": ctx.now_ms(), **display}


def _stock_ref(kind: str, row: dict, **extra: str) -> dict:
    return {"uri": address(kind, row["id"]), "revision": str(row["updated_at"]), **extra}


def _home_ref_id(ref: dict, kind: str) -> Optional[str]:
    uri = urlsplit(ref["uri"])
    parts = uri.path.split("/")
    if uri.scheme != "hoard" or uri.netloc != "homehoard":
        return None
    if len(parts) == 3 and parts[1] == kind:
        return unquote(parts[2])
    if kind in ("room", "container") and len(parts) == 3 and parts[1] == "location":
        alias = unquote(parts[2])
        if alias.startswith(kind + "-"):
            return alias[len(kind) + 1:]
    return None


def _location_ref(ctx: Ctx, place: dict) -> dict:
    kind = place["kind"]
    row = ctx.store.get("rooms" if kind == "room" else "containers", place["id"])
    return _stock_ref(kind, row)


def t_publish_delivery_location(ctx: Ctx, args: dict) -> dict:
    scope = _arg(args, "scope", dict, {"sphere": "personal"})
    with ctx.store.lock:
        place = _resolve_location(ctx, _arg(args, "location", str, required=True))
        native = _location_ref(ctx, place)
    public = {**native, "uri": address("location", f"{place['kind']}-{place['id']}")}
    entry = {"uri": public["uri"], "kind": "location", "title": place["name"],
             "text": place["path"], "source": public, "scope": scope, "by_app": "homehoard"}
    key = hashlib.sha256(json.dumps(entry, sort_keys=True).encode()).hexdigest()
    answer = fam_know.remember(entry, idempotency_key=f"delivery-location:{key}")
    return {"ok": bool(answer.get("ok")), "queued": bool(answer.get("queued")),
            "ref": public, "name": place["name"], "path": place["path"]}


def _handoff_place(ctx: Ctx, ref: dict) -> dict:
    for kind, table in (("room", "rooms"), ("container", "containers")):
        rid = _home_ref_id(ref, kind)
        row = ctx.store.get(table, rid) if rid else None
        if row and row.get("deleted_at") is None:
            return _resolve_location(ctx, rid)
    raise ToolError("not_found", "La ubicación de destino ya no existe.")


def _amount(value: Any) -> bool:
    return type(value) is int or (type(value) is float and math.isfinite(value))


def _positive_quantity(value: Any) -> Decimal:
    if not _amount(value) or value <= 0:
        raise ToolError("invalid", "Indica una cantidad recibida o solicitada mayor que cero.")
    return Decimal(str(value))


def _stock_number(value: Decimal) -> int | float:
    return int(value) if value == value.to_integral_value() else float(value)


def _stock_unit(unit: str) -> str:
    folded = unit.strip().casefold()
    return "unit" if folded in ("u", "ud", "uds", "unit", "units", "unidad", "unidades", "ea", "pcs", "pc") else unit.strip()


def _stock_identity(item: dict) -> str:
    return item.get("stock_source") or address("item", item["id"])


def _stocked_item(items: dict, label: str, unit: str) -> Optional[dict]:
    """The item a delivered line adds to when its address belongs to another app: the one material with that name and unit."""
    name = MT.fold(label)
    found = [item for item in items.values() if name and MT.fold(item["name"]) == name
             and _stock_unit(item.get("stock_unit") or "unit") == _stock_unit(unit)]
    return found[0] if len({_stock_identity(item) for item in found}) == 1 else None


def _delivery_line_ref(item: dict, receipt: str, index: int) -> dict:
    return {**item, "locator": f"delivery:{receipt}:line:{index}"}


def t_receive_delivery(ctx: Ctx, args: dict) -> dict:
    operation = "receive_delivery_lines"
    try:
        with ctx.store.lock:
            key, saved = _handoff_start(ctx, operation, args)
            if saved is not None:
                return saved
            payload = _arg(args, "payload", dict, required=True)
            shipment = _handoff_ref(payload.get("shipment"))
            place = _handoff_ref(payload.get("place"))
            location = _handoff_place(ctx, place)
            received_at = _arg(payload, "received_at", str, required=True)
            lines = _arg(payload, "lines", list, required=True)
            if not lines:
                raise ToolError("invalid", "Añade alguna línea al bulto.")
            items = {item["id"]: item for item in ctx.store.alive("items")}
            destination = _place(location)
            slots = {(_stock_identity(item), _stock_unit(item.get("stock_unit") or "unit")): item
                     for item in items.values() if all(item.get(field) == value for field, value in destination.items())
                     and _amount(item.get("quantity", 1))}
            writes, changes, names = {}, [], {}
            for line in lines:
                source = _handoff_ref(line.get("item") if isinstance(line, dict) else None)
                line_id = _arg(line, "line_id", str, required=True)
                quantity = _positive_quantity(line.get("quantity"))
                unit = _arg(line, "unit", str, required=True)
                label = line.get("label") or line.get("title") or ""
                existing = items.get(_home_ref_id(source, "item")) or _stocked_item(items, label, unit)
                # The lines of one order can share its address; the locator tells them apart.
                identity = _stock_identity(existing) if existing else source["uri"] + (f"#{source['locator']}" if source.get("locator") else "")
                slot = (identity, _stock_unit(unit))
                item = slots.get(slot)
                if item is None:
                    name = (existing or {}).get("name") or label or unquote(urlsplit(source["uri"]).path.rsplit("/", 1)[-1]) or source["uri"]
                    item = {"id": str(uuid.uuid4()), "household_id": (existing or {}).get("household_id")
                            or _household(ctx),
                            "name": name, "description": None, "quantity": 0, "photo_uri": None,
                            "favorite": 0, "created_at": ctx.now_ms(), **destination}
                total = Decimal(str(item.get("quantity", 1))) + quantity
                updated = {**item, "quantity": _stock_number(total), "stock_unit": item.get("stock_unit") or unit,
                           "stock_source": identity, "updated_at": max(ctx.now_ms(), (item.get("updated_at") or 0) + 1)}
                slots[slot] = writes[item["id"]] = updated
                changes.append((line_id, updated["id"], line["quantity"], unit))
                names[updated["id"]] = item["name"]
            outputs = {iid: _stock_ref("item", record, locator=f"delivery:{key}") for iid, record in writes.items()}
            applied = [{"line_id": lid, "item": _delivery_line_ref(outputs[iid], key, index), "quantity": quantity, "unit": unit}
                       for index, (lid, iid, quantity, unit) in enumerate(changes)]
            response = {"status": "done", "request_id": args["request_id"], "result": next(iter(outputs.values())),
                        "outputs": list(outputs.values()), "details": {"applied": applied}}
            record = _handoff_record(ctx, key, operation, args, response, shipment=shipment, place=_location_ref(ctx, location),
                                     place_name=location["path"], received_at=received_at, item_names=names,
                                     label=payload.get("label") or unquote(urlsplit(shipment["uri"]).path.rsplit("/", 1)[-1]))
            ctx.store.merge({"items": list(writes.values()), "family_deliveries": [record]}, origin="tool")
    except ToolError as exc:
        return _handoff_failure(args, exc.code)
    return response


def _reserved_stock(ctx: Ctx, *, exclude: Optional[str] = None) -> dict[str, Decimal]:
    reserved: dict[str, Decimal] = {}
    for collection in ctx.store.alive("packing_progress"):
        if collection["id"] == exclude:
            continue
        for item, amount in collection.get("reservations", {}).items():
            reserved[item] = reserved.get(item, Decimal(0)) + Decimal(str(amount))
    return reserved


def _stock_key(row: dict) -> tuple[str, str]:
    return _stock_identity(row), _stock_unit(row.get("stock_unit") or "unit")


def _movable_stock(row: dict, loaned: dict, reserved: dict) -> Optional[Decimal]:
    quantity = row.get("quantity", 1)
    if not _amount(quantity):
        return None
    key = row["id"]
    return max(Decimal(0), Decimal(str(quantity)) - loaned.get(key, 0) - reserved.get(key, Decimal(0)))


def _stock_map(ctx: Ctx, item_id: str, stocks: list[dict]) -> dict:
    """Project the stock snapshot onto the open 3D home without inventing measured positions."""
    scene = scene_of(ctx)
    points = {i["id"]: i for i in scene["items"]}
    rooms = {r["id"]: r for floor in scene["floors"] for r in floor["rooms"]}
    furniture = {f["id"]: f for floor in scene["floors"] for f in floor["furniture"]}
    url = scene["url"] + "?material=" + quote(item_id, safe="")
    located = 0
    for row in stocks:
        point = points.get(row["id"])
        row["point"] = None
        if not point:
            continue
        room = rooms[point["room_id"]]
        cabinet = furniture.get(point["furniture_id"])
        automatic = not room["placed"] or bool(row["container_id"] and not (cabinet and cabinet["placed"]))
        row["point"] = {
            "floor_id": point["floor_id"], "position": point["position"], "automatic": automatic,
            "url": url + "&objeto=" + quote(row["id"], safe=""),
        }
        located += 1
    totals = {}
    for key in ("quantity", "movable", "loaned", "reserved"):
        amounts = [row[key] for row in stocks]
        totals[key] = (_stock_number(sum(Decimal(str(value)) for value in amounts))
                       if all(_amount(value) for value in amounts) else None)
    return {"url": url, "located": located, "outside": len(stocks) - located, "totals": totals}


def t_stock_locations(ctx: Ctx, args: dict) -> dict:
    with ctx.store.lock:
        item = _resolve_item(ctx, _arg(args, "item", str, required=True))
        paths = _paths(ctx)
        loaned = _loaned_quantities(ctx)
        reserved = _reserved_stock(ctx)
        stocks = []
        for row in paths["items"].values():
            if _stock_key(item) != _stock_key(row):
                continue
            movable = _movable_stock(row, loaned, reserved)
            stocks.append({**_item_out(ctx, row, paths), "ref": _stock_ref("item", row),
                           "loaned": loaned.get(row["id"], 0), "reserved": _stock_number(reserved.get(row["id"], Decimal(0))),
                           "movable": _stock_number(movable) if movable is not None else None})
        stocks.sort(key=lambda row: (row["id"] != item["id"], MT.fold(row["location"]), row["id"]))
        result = {"item_id": item["id"], "name": item["name"], "unit": item.get("stock_unit"), "locations": stocks}
        if _arg(args, "map3d", bool, False):
            result["map3d"] = _stock_map(ctx, item["id"], stocks)
        return result


def t_transfer_stock(ctx: Ctx, args: dict) -> dict:
    operation = "home_transfer_stock"
    item_id = _arg(args, "item", str, required=True)
    request_id = _arg(args, "request_id", str, required=True)
    amount = _positive_quantity(args.get("quantity"))
    key = hashlib.sha256(json.dumps([operation, item_id, request_id]).encode()).hexdigest()
    with ctx.store.lock:
        saved = ctx.store.get("family_deliveries", key)
        if saved:
            return saved["response"] if saved["arguments"] == args else _handoff_failure(args, "request_mismatch")
        item = _resolve_item(ctx, item_id)
        location = _resolve_location(ctx, _arg(args, "location", str, required=True))
        place = _place(location)
        if all(item.get(field) == value for field, value in place.items()):
            return {"status": "same_location"}
        movable = _movable_stock(item, _loaned_quantities(ctx), _reserved_stock(ctx))
        if movable is None or amount > movable:
            return {"status": "insufficient", "movable": _stock_number(movable) if movable is not None else None}
        matches = [row for row in ctx.store.alive("items") if _stock_key(row) == _stock_key(item)
                   and all(row.get(field) == value for field, value in place.items()) and _amount(row.get("quantity", 1))]
        tags = []
        now = ctx.now_ms()
        if matches:
            destination = min(matches, key=lambda row: row["id"])
        else:
            destination = {"id": str(uuid.uuid4()), "household_id": item["household_id"], "name": item["name"],
                           "description": item.get("description"), "quantity": 0, "photo_uri": None, "favorite": 0,
                           "stock_unit": item.get("stock_unit"), "stock_source": _stock_identity(item), "created_at": now, **place}
            tags = [{**tag, "id": link_id(destination["id"], tag["tag_id"]), "item_id": destination["id"], "updated_at": now}
                    for tag in ctx.store.alive("itemTags") if tag["item_id"] == item["id"]]
        source_left = Decimal(str(item.get("quantity", 1))) - amount
        destination_total = Decimal(str(destination.get("quantity", 1))) + amount
        source = {**item, "quantity": _stock_number(source_left), "updated_at": max(now, item["updated_at"] + 1)}
        target = {**destination, "quantity": _stock_number(destination_total), "updated_at": max(now, destination.get("updated_at", 0) + 1)}
        response = {"status": "done", "request_id": request_id, "quantity": _stock_number(amount), "unit": item.get("stock_unit"),
                    "source": _stock_ref("item", source), "destination": _stock_ref("item", target), "location": location["path"]}
        ctx.store.merge({"items": [source, target], "itemTags": tags,
                         "family_deliveries": [_handoff_record(ctx, key, operation, args, response)]}, origin="tool")
        return response


def _reservation_rows(ctx: Ctx, location: dict, whole_home: bool) -> list:
    base = inventory.list_location(location["id"], limit=None)["items"]
    if not whole_home:
        return base
    paths = _paths(ctx)
    source = paths["rooms"].get(location["room_id"]) or {}
    floor = paths["floors"].get(source.get("floor_id")) or {}
    home = floor.get("home_id")
    if home not in paths["homes"]:
        raise ToolError("not_found", "No se encuentra la vivienda de la ubicación de la reserva.")
    floors = {row["id"] for row in paths["floors"].values() if row["home_id"] == home}
    rooms = [row for row in paths["rooms"].values() if row.get("floor_id") in floors and row["id"] != location["id"]]
    known = {row["id"]: row for row in base}
    for room in sorted(rooms, key=lambda row: (row["id"] != source["id"], MT.fold(_room_path(paths, row)))):
        for row in inventory.list_location(room["id"], limit=None)["items"]:
            known.setdefault(row["id"], row)
    return list(known.values())


def _reserve_parts(ctx: Ctx, parts: list, location: dict, *, exclude: Optional[str] = None,
                   picks: Optional[dict] = None, whole_home: bool = False) -> tuple[list, dict, list]:
    rows = _reservation_rows(ctx, location, whole_home)
    paths = {row["id"]: row["location"] for row in rows}
    prior = _reserved_stock(ctx, exclude=exclude)
    loaned = _loaned_quantities(ctx)
    stock, remaining = {}, {}
    for row in rows:
        item = ctx.store.get("items", row["id"])
        iid = item["id"]
        remaining[iid] = _movable_stock(item, loaned, prior) or Decimal(0)
        identities = {_stock_identity(item), address("item", iid)}
        card_origin = (ctx.store.get("item_details", iid) or {}).get("source_ref")
        if card_origin:
            identities.add(card_origin)
        for identity in identities:
            stock.setdefault((identity, _stock_unit(item.get("stock_unit") or "unit")), []).append(item)
    display, booked, outputs = [], {}, {}
    for index, part in enumerate(parts):
        source = _handoff_ref(part.get("part_ref") if isinstance(part, dict) else None)
        line_id = _arg(part, "line_id", str, required=True)
        unit = _arg(part, "unit", str, required=True)
        quantity = missing = _positive_quantity(part.get("quantity"))
        exact = _home_ref_id(source, "item")
        native = ctx.store.get("items", exact) if exact else None
        identity = _stock_identity(native) if native else source["uri"]
        candidates = stock.get((identity, _stock_unit(unit)), [])
        allocations = {}
        for iid, picked in (picks or {}).get(str(index), {}).items():
            if iid in paths and not whole_home:
                continue
            take = min(missing, Decimal(str(picked["quantity"])))
            if not take:
                continue
            # Already collected material contributes before looking for more stock.
            allocations[iid] = {**picked, "quantity": _stock_number(take)}
            outputs[iid] = picked["item"]
            missing -= take
            if iid in remaining:
                held = min(take, remaining[iid])
                remaining[iid] -= held
                booked[iid] = booked.get(iid, Decimal(0)) + held
            else:
                item = ctx.store.get("items", iid)
                if item and item.get("deleted_at") is None:
                    available = _movable_stock(item, loaned, prior) or Decimal(0)
                    booked[iid] = min(available, booked.get(iid, Decimal(0)) + take)
        for item in sorted(candidates, key=lambda row: row["id"] != exact):
            iid = item["id"]
            take = min(remaining[iid], missing)
            if not take:
                continue
            remaining[iid] -= take
            missing -= take
            booked[iid] = booked.get(iid, Decimal(0)) + take
            outputs[iid] = ref = _stock_ref("item", item)
            total = take + Decimal(str(allocations.get(iid, {}).get("quantity", 0)))
            allocations[iid] = {"item": ref, "name": item["name"], "quantity": _stock_number(total), "location": paths[iid]}
            if not missing:
                break
        label = (native or (candidates[0] if candidates else {})).get("name") or unquote(urlsplit(source["uri"]).path.rsplit("/", 1)[-1])
        display.append({"line_id": line_id, "unit": unit, "reserved": _stock_number(quantity - missing), "missing": _stock_number(missing),
                        "name": label or line_id, "allocations": list(allocations.values())})
    return display, {iid: _stock_number(amount) for iid, amount in booked.items() if amount}, list(outputs.values())


def t_reserve_inventory(ctx: Ctx, args: dict) -> dict:
    operation = "reserve_inventory"
    try:
        with ctx.store.lock:
            key, saved = _handoff_start(ctx, operation, args)
            if saved is not None:
                return saved
            payload = _arg(args, "payload", dict, required=True)
            plan = _handoff_ref(payload.get("plan"))
            location = _handoff_place(ctx, _handoff_ref(payload.get("location")))
            lines, booked, outputs = _reserve_parts(ctx, _arg(payload, "parts", list, required=True), location)
            collection = {"id": key, "name": payload.get("label") or unquote(urlsplit(plan["uri"]).path.rsplit("/", 1)[-1]),
                          "created_at": ctx.now_ms(), "updated_at": ctx.now_ms(),
                          "reservation": {"plan": plan, "place": _location_ref(ctx, location), "place_name": location["path"], "lines": lines},
                          "reservations": booked}
            response = {"status": "done", "request_id": args["request_id"], "result": _stock_ref("collection", collection),
                        "outputs": outputs, "details": {"lines": [{k: line[k] for k in ("line_id", "reserved", "missing", "unit")}
                                                                  for line in lines]}}
            receipt = _handoff_record(ctx, key, operation, args, response)
            ctx.store.merge({"packing_progress": [collection], "family_deliveries": [receipt]}, origin="tool")
    except ToolError as exc:
        return _handoff_failure(args, exc.code)
    return response


def _open_reservation(ctx: Ctx, collection_id: str) -> dict:
    progress = ctx.store.get("packing_progress", collection_id)
    if not progress or progress.get("deleted_at") is not None or not progress.get("reservation"):
        raise ToolError("not_found", "La reserva ya no está disponible.")
    return progress


def t_reservation_status(ctx: Ctx, args: dict) -> dict:
    collection = _arg(args, "collection", str, "")
    if collection:
        collection_id = _home_ref_id({"uri": collection}, "collection") or collection
        progress = ctx.store.get("packing_progress", collection_id)
        if not progress or not progress.get("reservation"):
            return {"status": "missing", "progress": None}
        finished = progress.get("deleted_at")
        return {"status": "finished" if finished is not None else "active", "progress": progress,
                "finished_at": finished, "result": _stock_ref("collection", progress)}
    rows = (row for row in ctx.store.records("packing_progress") if row.get("reservation") and row.get("deleted_at") is not None)
    limit = max(1, _arg(args, "limit", int, 20))
    finished = sorted(rows, key=lambda row: (row["deleted_at"], row["id"]), reverse=True)
    return {"history": [{"id": row["id"], "name": row["name"], "finished_at": row["deleted_at"],
                         "result": _stock_ref("collection", row)} for row in finished[:limit]], "has_more": len(finished) > limit}


def t_reservation_alternatives(ctx: Ctx, args: dict) -> dict:
    collection = _arg(args, "collection", str, required=True)
    collection = _home_ref_id({"uri": collection}, "collection") or collection
    with ctx.store.lock:
        progress = _open_reservation(ctx, collection)
        receipt = ctx.store.get("family_deliveries", collection)
        if not receipt or receipt["operation"] != "reserve_inventory":
            raise ToolError("not_found", "No se encuentra el plan original de la reserva.")
        reservation = progress["reservation"]
        parts = receipt["arguments"]["payload"]["parts"]
        current = _handoff_place(ctx, reservation["place"])
        options = {"exclude": collection, "picks": reservation.get("picks")}
        baseline, _, _ = _reserve_parts(ctx, parts, current, whole_home=reservation.get("whole_home", False), **options)
        if not any(line["missing"] for line in baseline):
            return {"alternatives": []}

        paths = _paths(ctx)
        candidate_rooms = {item.get("room_id") for item in paths["items"].values()}
        alternatives = []
        for rid, room in paths["rooms"].items():
            if rid == current["id"] or rid not in candidate_rooms:
                continue
            lines, _, _ = _reserve_parts(ctx, parts, {"id": rid}, **options)
            if any(line["missing"] > previous["missing"] for previous, line in zip(baseline, lines)):
                continue
            improved = [{"line_id": line["line_id"], "name": line["name"], "unit": line["unit"],
                         "missing": line["missing"], "previous_missing": previous["missing"]}
                        for previous, line in zip(baseline, lines) if line["missing"] < previous["missing"]]
            if improved:
                alternatives.append({"place": _stock_ref("room", room), "label": _room_path(paths, room), "improved": improved,
                                     "missing_lines": sum(line["missing"] > 0 for line in lines)})
        alternatives.sort(key=lambda row: (row["missing_lines"], -len(row["improved"]), MT.fold(row["label"])))
    return {"alternatives": alternatives}


def t_pick_reservation(ctx: Ctx, args: dict) -> dict:
    collection_id = _arg(args, "collection", str, required=True)
    index = _arg(args, "line_index", int, required=True)
    item = _arg(args, "item", str, required=True)
    quantity = args.get("quantity")
    if not _amount(quantity) or quantity < 0:
        raise ToolError("invalid", "Indica una cantidad recogida de cero o más.")
    with ctx.store.lock:
        progress = _open_reservation(ctx, collection_id)
        reservation = progress["reservation"]
        if not 0 <= index < len(reservation["lines"]):
            raise ToolError("not_found", "La línea de la reserva ya no está disponible.")
        picks = reservation.get("picks", {})
        picked = picks.get(str(index), {})
        allocation = next((entry for entry in reservation["lines"][index]["allocations"]
                           if _home_ref_id(entry["item"], "item") == item), None)
        previous = picked.get(item)
        source = allocation or previous
        if source is None or quantity > max((allocation or {}).get("quantity", 0), (previous or {}).get("quantity", 0)):
            raise ToolError("invalid", "La cantidad supera lo asignado en esa ficha.")
        if quantity == (previous or {}).get("quantity", 0):
            return {"progress": progress, "result": _stock_ref("collection", progress)}
        picked = dict(picked)
        if quantity:
            picked[item] = {**source, "quantity": quantity}
        else:
            picked.pop(item, None)
        progress = ctx.store.put("packing_progress", {**progress, "reservation": {**reservation, "picks": {**picks, str(index): picked}}})
        return {"progress": progress, "result": _stock_ref("collection", progress)}


def t_reservation_rooms(ctx: Ctx, args: dict) -> dict:
    collection = _arg(args, "collection", str, required=True)
    collection_id = _home_ref_id({"uri": collection}, "collection") or collection
    with ctx.store.lock:
        reservation = _open_reservation(ctx, collection_id)["reservation"]
        paths = _paths(ctx)
        rooms = {}
        for index, line in enumerate(reservation["lines"]):
            picks = reservation.get("picks", {}).get(str(index), {})
            for allocation in line["allocations"]:
                item_id = _home_ref_id(allocation["item"], "item")
                item = paths["items"].get(item_id) or {}
                room = paths["rooms"].get(item.get("room_id"))
                pending = Decimal(str(allocation["quantity"])) - Decimal(str(picks.get(item_id, {}).get("quantity", 0)))
                if not room or pending <= 0:
                    continue
                section = rooms.setdefault(room["id"], {"room": _stock_ref("room", room), "label": _room_path(paths, room), "pending": []})
                section["pending"].append({"line_index": index, "item": allocation["item"], "name": allocation["name"],
                                           "unit": line["unit"], "quantity": _stock_number(pending)})
    return {"rooms": sorted(rooms.values(), key=lambda row: MT.fold(row["label"]))}


def t_pick_reserved_stock(ctx: Ctx, args: dict) -> dict:
    collection = _arg(args, "collection", str, required=True)
    collection_id = _home_ref_id({"uri": collection}, "collection") or collection
    room = _arg(args, "room", str, "")
    room_id = _home_ref_id({"uri": room}, "room") or room
    with ctx.store.lock:
        progress = _open_reservation(ctx, collection_id)
        reservation = progress["reservation"]
        previous = reservation.get("picks", {})
        picks = {**previous}
        for index, line in enumerate(reservation["lines"]):
            line_key = str(index)
            picked = {**previous.get(line_key, {})}
            for allocation in line["allocations"]:
                item_id = _home_ref_id(allocation["item"], "item")
                if room_id:
                    item = ctx.store.get("items", item_id) or {}
                    if item.get("deleted_at") is not None or item.get("room_id") != room_id:
                        continue
                if allocation["quantity"] > picked.get(item_id, {}).get("quantity", 0):
                    picked[item_id] = allocation
            if picked:
                picks[line_key] = picked
        if picks != previous:
            progress = ctx.store.put("packing_progress", {**progress, "reservation": {**reservation, "picks": picks}})
        return {"progress": progress, "result": _stock_ref("collection", progress)}


def t_consume_reservation(ctx: Ctx, args: dict) -> dict:
    operation = "consume_reservation"
    collection = _arg(args, "collection", str, required=True)
    collection_id = _home_ref_id({"uri": collection}, "collection") or collection
    request_id = _arg(args, "request_id", str, required=True)
    key = hashlib.sha256(json.dumps([operation, collection_id, request_id]).encode()).hexdigest()
    with ctx.store.lock:
        saved = ctx.store.get("family_deliveries", key)
        if saved:
            return saved["response"]
        progress = _open_reservation(ctx, collection_id)
        reservation = progress["reservation"]
        quantities, labels = {}, {}
        picks = reservation.get("picks", {})
        for index, line in enumerate(reservation["lines"]):
            for item_id, picked in picks.get(str(index), {}).items():
                quantities[item_id] = quantities.get(item_id, Decimal(0)) + Decimal(str(picked["quantity"]))
                labels[item_id] = {"name": picked["name"], "unit": line["unit"]}
        if not quantities:
            return _handoff_failure(args, "nothing_picked")

        loaned = _loaned_quantities(ctx)
        prior = _reserved_stock(ctx, exclude=collection_id)
        now = max(ctx.now_ms(), progress["updated_at"] + 1)
        used, writes, issues = [], [], []
        for item_id, quantity in quantities.items():
            item = ctx.store.get("items", item_id)
            available = _movable_stock(item, loaned, prior) if item and item.get("deleted_at") is None else None
            if available is None or available < quantity:
                issues.append({**labels[item_id], "required": _stock_number(quantity),
                               "available": _stock_number(available) if available is not None else None})
                continue
            updated = {**item, "quantity": _stock_number(Decimal(str(item.get("quantity", 1))) - quantity),
                       "updated_at": max(now, item["updated_at"] + 1)}
            used.append({**labels[item_id], "item": _stock_ref("item", updated), "quantity": _stock_number(quantity)})
            writes.append(updated)
        if issues:
            return {**_handoff_failure(args, "insufficient_stock"), "issues": issues}

        entry = {"used_at": now, "lines": used}
        history = [*reservation.get("consumptions", []), entry]
        archived = {**progress, "updated_at": now, "deleted_at": now,
                    "reservation": {**reservation, "consumptions": history, "consumed_on_close": True}}
        response = {"status": "done", "request_id": request_id, "result": _stock_ref("collection", archived),
                    "progress": archived, "details": entry}
        receipt = _handoff_record(ctx, key, operation, args, response)
        ctx.store.merge({"items": writes, "packing_progress": [archived], "family_deliveries": [receipt]}, origin="tool")
        return response


def t_refresh_reservation(ctx: Ctx, args: dict, *, reopen: bool = False) -> dict:
    collection_id = _arg(args, "collection", str, required=True)
    collection_id = _home_ref_id({"uri": collection_id}, "collection") or collection_id
    with ctx.store.lock:
        if reopen:
            progress = ctx.store.get("packing_progress", collection_id)
            if not progress or not progress.get("reservation"):
                raise ToolError("not_found", "La reserva ya no está disponible.")
            if progress.get("deleted_at") is None:
                return {"progress": progress, "result": _stock_ref("collection", progress)}
        else:
            progress = _open_reservation(ctx, collection_id)
        receipt = ctx.store.get("family_deliveries", collection_id)
        if not receipt or receipt["operation"] != "reserve_inventory":
            raise ToolError("not_found", "No se encuentra el plan original de la reserva.")
        original = receipt["arguments"]["payload"]
        destination = args.get("place", progress["reservation"]["place"])
        location = _handoff_place(ctx, _handoff_ref(destination))
        previous = {**progress["reservation"]}
        if reopen and previous.pop("consumed_on_close", False):
            previous["picks"] = {}
        whole_home = _arg(args, "whole_home", bool, previous.get("whole_home", False) if "place" not in args else False)
        lines, booked, _ = _reserve_parts(ctx, original["parts"], location, exclude=collection_id,
                                           picks=previous.get("picks"), whole_home=whole_home)
        reservation = {**previous, "place": _location_ref(ctx, location), "place_name": location["path"], "lines": lines}
        if whole_home:
            reservation["whole_home"] = True
        else:
            reservation.pop("whole_home", None)
        if reopen or reservation != progress["reservation"] or booked != progress["reservations"]:
            progress = ctx.store.put("packing_progress", {**progress, "reservation": reservation, "reservations": booked,
                                                          "deleted_at": None})
        return {"progress": progress, "result": _stock_ref("collection", progress)}


def _purchase_call(ctx: Ctx, app: str, tool: str, args: dict) -> dict:
    result = (ctx.family_call or family.call)(app, tool, args, timeout=15)
    return result.get("result") if result.get("ok") and isinstance(result.get("result"), dict) else {}


def t_purchase_choices(ctx: Ctx, args: dict) -> dict:
    kind = _arg(args, "kind", str, required=True)
    query = _arg(args, "query", str, "")
    if kind == "project":
        data = _purchase_call(ctx, "atlas", "atlas_projects", {"state": "active", "query": query})
        if "projects" not in data:
            raise ToolError("unavailable", "No se han podido consultar los proyectos.")
        return {"choices": [{"ref": {"uri": f"hoard://atlas/project/{quote(row['id'], safe='')}",
                                    "revision": str(row.get("revision") or row["created"])},
                              "title": row["name"], "sphere": row["sphere"]} for row in data["projects"][:10]]}
    data = _purchase_call(ctx, "ledger", "list_entries", {"text": query, "limit": 30})
    accounts = _purchase_call(ctx, "ledger", "list_accounts", {"include_archived": True})
    if "items" not in data or "accounts" not in accounts:
        raise ToolError("unavailable", "No se han podido consultar los movimientos.")
    currencies = {account["id"]: account["currency"] for account in accounts["accounts"]}
    choices = [{"ref": {"uri": f"hoard://ledger/tx/{quote(row['id'], safe='')}", "revision": str(row["updated_at"])},
                "title": row.get("counterparty") or row["date"], "date": row["date"], "account": row.get("account_name"),
                "currency": currencies[row["account_id"]], "total_cents": abs(row["amount_cents"])} for row in data["items"]
               if row["amount_cents"] < 0 and not row.get("transfer_id") and row.get("account_id") in currencies]
    return {"choices": choices[:10]}


def t_purchase_balance(ctx: Ctx, args: dict) -> dict:
    movement = _arg(args, "movement", str, required=True)
    tx_id = _reference_id({"uri": movement}) if movement.startswith("hoard://ledger/tx/") else movement
    data = _purchase_call(ctx, "ledger", "purchase_reconciliations", {"tx_id": tx_id})
    if not isinstance(data.get("currency"), str) or not all(_amount(data.get(field)) for field in ("matched_minor", "remaining_minor")):
        raise ToolError("unavailable", "No se ha podido consultar el saldo del movimiento.")
    return {field: data[field] for field in ("currency", "matched_minor", "remaining_minor")}


def _is_document_address(uri: str) -> bool:
    address = urlsplit(uri)
    return address.scheme == "hoard" and bool(address.netloc) and address.path.startswith("/document/") and len(address.path) > 10


def t_purchase_documents(ctx: Ctx, args: dict) -> dict:
    action = _arg(args, "action", str, "search")
    scope = _arg(args, "scope", dict, {"sphere": "personal"})
    if action == "search":
        query = _arg(args, "query", str, required=True)
        answer = fam_know.recall(query, scope=scope, kinds=["document"], granularity="document", limit=12, timeout_s=10)
        if not answer.get("ok"):
            raise ToolError("unavailable", "No se han podido consultar los documentos de la familia.")
        documents = {}
        for hit in (answer.get("result") or {}).get("hits", []):
            uri = hit.get("uri") or ""
            if _is_document_address(uri):
                documents.setdefault(uri, {"uri": uri, "title": hit.get("title") or uri})
        return {"documents": list(documents.values())}
    if action != "resolve":
        raise ToolError("invalid", "Acción desconocida para los justificantes.")
    uri = _arg(args, "uri", str, required=True)
    if not _is_document_address(uri):
        raise ToolError("invalid", "Indica la dirección de un documento de la familia.")
    answer = fam_know.get(uri, scope=scope, timeout_s=10)
    if not answer.get("ok"):
        raise ToolError("unavailable", "No se ha podido consultar el documento.")
    for item in (answer.get("result") or {}).get("items", []):
        if item.get("uri") == uri and item.get("revision") is not None and str(item["revision"]):
            ref = {"uri": uri, "revision": str(item["revision"])}
            if item.get("locator"):
                ref["locator"] = item["locator"]
            return {"document": {"ref": ref, "title": item.get("title") or uri}}
    raise ToolError("not_found", "El documento todavía no tiene una revisión disponible.")


def t_reconcile_purchase(ctx: Ctx, args: dict) -> dict:
    operation = "reconcile_purchase"
    try:
        with ctx.store.lock:
            key, saved = _handoff_start(ctx, operation, args)
            if saved is not None:
                return saved
            item_id = _home_ref_id(args["origin"], "item")
            delivery_id = _home_ref_id(args["origin"], "delivery")
            item = ctx.store.get("items", item_id) if item_id else None
            delivery = ctx.store.get("family_deliveries", delivery_id) if delivery_id else None
            if not ((item and item.get("deleted_at") is None) or (delivery and delivery["operation"] == "receive_delivery_lines")):
                raise ToolError("not_found", "La ficha de inventario o el justificante ya no está disponible.")
            payload = _arg(args, "payload", dict, required=True)
            _handoff_ref(payload.get("movement"))
            currency = _arg(payload, "currency", str, required=True)
        raw = (ctx.family_call or family.call)("ledger", operation, args, timeout=25)
        response = raw.get("result") if raw.get("ok") else None
        if not isinstance(response, dict):
            unavailable = raw.get("status") in (404, 501) or raw.get("code") == "unknown_tool"
            return _handoff_failure(args, "destination_has_no_operation" if unavailable else "destination_unavailable", retryable=True)
        if response.get("request_id") != args["request_id"] or response.get("status") not in ("done", "failed", "pending"):
            return _handoff_failure(args, "invalid_destination_receipt", retryable=True)
        if response["status"] != "done":
            return response
        _handoff_ref(response.get("result"))
        details = response.get("details")
        if not isinstance(details, dict) or any(type(details.get(field)) is not int for field in ("matched_minor", "remaining_minor")):
            return _handoff_failure(args, "invalid_destination_receipt", retryable=True)
        with ctx.store.lock:
            key, saved = _handoff_start(ctx, operation, args)
            if saved is not None:
                return saved
            row = _handoff_record(ctx, key, operation, args, response, currency=currency)
            ctx.store.put("family_deliveries", row)
    except ToolError as exc:
        return _handoff_failure(args, exc.code)
    return response


def t_purchase_reconciliations(ctx: Ctx, args: dict) -> dict:
    item = _arg(args, "item", str, "")
    receipt = _arg(args, "receipt", str, "")
    rows = []
    for row in ctx.store.alive("family_deliveries"):
        if row["operation"] != "reconcile_purchase":
            continue
        outgoing = row["arguments"]
        origin = outgoing["origin"]
        if receipt and origin["uri"] != address("delivery", receipt) and origin.get("locator") != f"delivery:{receipt}":
            continue
        if item and origin["uri"] != address("item", item) and not any(
                line.get("item", {}).get("uri") == address("item", item) for line in outgoing["payload"].get("lines", [])):
            continue
        rows.append(row)
    entries = []
    for row in sorted(rows, key=lambda row: row["updated_at"], reverse=True):
        lines = row["arguments"]["payload"].get("lines", [])
        payments = [{"item": line["item"], "paid_minor": line["paid_minor"]} for line in lines
                    if not item or line.get("item", {}).get("uri") == address("item", item)]
        entries.append({"currency": row["currency"], "response": row["response"], "payments": payments,
                        "applied_minor": sum(line["paid_minor"] for line in payments)})
    return {"reconciliations": entries}


def t_family_delivery_get(ctx: Ctx, args: dict) -> dict:
    request_id = _arg(args, "request_id", str, required=True)
    rows = ctx.store.alive("family_deliveries")
    return next((row["response"] for row in rows if row["response"]["request_id"] == request_id),
                {"status": "missing", "request_id": request_id})


def t_correct_delivery_quantity(ctx: Ctx, args: dict) -> dict:
    operation = "home_correct_delivery_quantity"
    receipt_id = _arg(args, "receipt", str, required=True)
    index = _arg(args, "line_index", int, required=True)
    request_id = _arg(args, "request_id", str, required=True)
    value = args.get("quantity")
    if not _amount(value) or value < 0:
        raise ToolError("invalid", "Indica una cantidad recibida de cero o más.")
    quantity = Decimal(str(value))
    key = hashlib.sha256(json.dumps([operation, receipt_id, request_id]).encode()).hexdigest()
    with ctx.store.lock:
        saved = ctx.store.get("family_deliveries", key)
        if saved:
            return saved["response"] if saved["arguments"] == args else _handoff_failure(args, "request_mismatch")
        receipt = ctx.store.get("family_deliveries", receipt_id)
        if not receipt or receipt["operation"] != "receive_delivery_lines":
            raise ToolError("not_found", "El justificante de recepción ya no está disponible.")
        lines = receipt["response"]["details"]["applied"]
        if not 0 <= index < len(lines):
            raise ToolError("not_found", "La línea de recepción ya no está disponible.")
        line = lines[index]
        adjustments = receipt.get("adjustments", {})
        previous = Decimal(str(adjustments.get(str(index), line["quantity"])))
        delta = quantity - previous
        iid = _home_ref_id(line["item"], "item")
        item = ctx.store.get("items", iid) if iid else None
        if not item or item.get("deleted_at") is not None:
            return {"status": "item_missing"}
        balance = item.get("quantity", 1)
        if not _amount(balance):
            return {"status": "unknown_stock"}
        if delta < 0:
            movable = _movable_stock(item, _loaned_quantities(ctx), _reserved_stock(ctx))
            if -delta > movable:
                return {"status": "insufficient", "movable": _stock_number(movable)}
        now = ctx.now_ms()
        updated = {**item, "quantity": _stock_number(Decimal(str(balance)) + delta),
                   "updated_at": max(now, item["updated_at"] + 1)} if delta else item
        target = _stock_ref("item", updated, locator=f"delivery:{receipt_id}")
        response = {"status": "done", "request_id": request_id, "result": target, "outputs": [target],
                    "details": {"line_index": index, "previous": _stock_number(previous), "quantity": value,
                                "delta": _stock_number(delta), "unit": line["unit"]}}
        record = _handoff_record(ctx, key, operation, args, response)
        if delta:
            receipt = {**receipt, "adjustments": {**adjustments, str(index): value},
                       "updated_at": max(now, receipt["updated_at"] + 1)}
            ctx.store.merge({"items": [updated], "family_deliveries": [receipt, record]}, origin="tool")
        else:
            ctx.store.put("family_deliveries", record)
        return response


def _restock_order_link(ctx: Ctx, order: dict) -> dict:
    link = {"id": order["id"], "label": order["label"], "ref": order["outgoing"]["origin"]}
    collection = order.get("collection")
    progress = ctx.store.get("packing_progress", collection) if collection else None
    if progress and progress.get("reservation"):
        reservation = progress["reservation"]
        summary = {"id": collection, "label": progress["name"], "ref": _stock_ref("collection", progress)}
        place = reservation["place"]
        container_id = _home_ref_id(place, "container")
        room_id = _home_ref_id(place, "room")
        if container_id:
            container = ctx.store.get("containers", container_id)
            if container and container.get("deleted_at") is None:
                room_id = container["room_id"]
        room = ctx.store.get("rooms", room_id) if room_id else None
        if room and room.get("deleted_at") is None:
            summary["destination"] = {"room_id": room_id, "container_id": container_id, "label": reservation["place_name"]}
        link["reservation"] = summary
    return link


def _delivery_label(receipt: dict, order: Optional[dict]) -> str:
    label = receipt["label"]
    if order and (not label or label == _reference_id(receipt["shipment"])):
        return order["label"]
    return label


def _delivery_purchase_context(row: dict) -> Optional[dict]:
    envelope = row["arguments"]
    project = envelope.get("project", {})
    scope = envelope.get("scope", {})
    if project.get("uri", "").startswith("hoard://atlas/project/") and scope.get("sphere"):
        return {"project": project, "scope": scope, "flow_id": envelope["flow_id"]}
    return None


def t_deliveries(ctx: Ctx, args: dict) -> dict:
    receipt = _arg(args, "receipt", str, "")
    item = _arg(args, "item", str, "")
    location = _arg(args, "location", str, "")
    words = MT.fold(_arg(args, "q", str, "")).split()
    offset = max(0, _arg(args, "offset", int, 0))
    limit = _arg(args, "limit", int)
    records = ctx.store.alive("family_deliveries")
    orders = {row["response"]["result"]["uri"]: row for row in records
              if row["operation"] == "track_purchase_lines" and row["response"]["status"] == "done"}
    rows = []
    for row in records:
        if row["operation"] != "receive_delivery_lines" or (receipt and row["id"] != receipt):
            continue
        if (item and item not in row["item_names"]) or (location and location not in (
                _home_ref_id(row["place"], "room"), _home_ref_id(row["place"], "container"))):
            continue
        if words:
            order = orders.get(row["shipment"]["uri"])
            order_label = order["label"] if order else ""
            index = MT.fold(" ".join([row["label"], order_label, row["place_name"], *row["item_names"].values()]))
            if not all(word in index for word in words):
                continue
        rows.append(row)
    rows.sort(key=lambda row: (row["received_at"], row["id"]), reverse=True)
    page = rows[offset:offset + max(1, limit)] if limit is not None else rows[offset:]
    fields = ("id", "shipment", "place", "place_name", "received_at", "item_names", "label", "response")
    values = []
    for row in page:
        lines = row["response"]["details"]["applied"]
        links = [_delivery_line_ref(line["item"], row["id"], index) for index, line in enumerate(lines)]
        order = orders.get(row["shipment"]["uri"])
        values.append({**{field: row[field] for field in fields}, "adjustments": row.get("adjustments", {}),
                       "ref": _stock_ref("delivery", row), "line_refs": links, "display_label": _delivery_label(row, order),
                       "purchase_context": _delivery_purchase_context(row),
                       "restock_order": _restock_order_link(ctx, order) if order else None})
    return {"deliveries": values, "total": len(rows), "has_more": offset + len(page) < len(rows)}


# ====================================================================== inventory
def t_find(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    limit = _arg(a, "limit", int, 5)
    result = inventory.find(_arg(a, "query", str, required=True), max(1, min(limit, 20)))
    loaned = _loaned_quantities(ctx)
    for row in result["matches"]:
        item = ctx.store.get("items", row["id"]) or {}
        row.update(uri=address("item", row["id"]), stock_unit=item.get("stock_unit"), updated_at=item.get("updated_at"))
        row["loaned"] = loaned.get(row["id"], 0)
        row["available"] = _available(row.get("quantity"), row["loaned"])
    if ctx.collecting is not None and (kept := _collecting_kept(ctx, a["query"], max(1, min(limit, 20)))):
        result["collected"] = kept
    return result


def t_status(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    s = inventory.status()
    tasks = [t for t in ctx.store.alive("maintenance_tasks")]
    today = ctx.today()
    groups = [MT.group_of(t.get("next_due"), today) for t in tasks]
    return {**s, "maintenance": {"tasks": len(tasks), "overdue": groups.count("overdue"), "this_month": groups.count("month")},
            "kafka_mirror": ctx.mirror.status() if ctx.mirror else None}


def t_list_location(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    try:
        with ctx.store.lock:
            result = inventory.list_location(_arg(a, "location", str, ""), _arg(a, "offset", int, 0), _arg(a, "limit", int, 50))
            for row in [*result.get("locations", []), result.get("location")]:
                if row:
                    row.update(_location_ref(ctx, row))
            for row in result["items"]:
                row["uri"] = address("item", row["id"])
            place = result.get("location")
            if place and ctx.collecting is not None and (kept := _collecting_inside(ctx, place["kind"], place["id"])):
                result["collections"] = kept
            return result
    except ValueError as exc:
        raise ToolError("invalid", str(exc)) from exc


def t_stocktake(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    ref = _arg(a, "location", str, required=True)
    counts = _arg(a, "counts", dict, {})
    if any(not _amount(units) or units < 0 for units in counts.values()):
        raise ToolError("invalid", "Indica una cantidad contada de cero o más.")
    with ctx.store.lock:
        listed = inventory.list_location(ref, limit=None)
        if listed["status"] != "found":
            _resolve_location(ctx, ref)
        place = listed["location"]
        loaned = _loaned_quantities(ctx)
        rows = {row["id"]: row for row in listed["items"]}
        changes = []
        for rid, available in counts.items():
            if rid not in rows:
                continue
            row = rows[rid]
            total = available + loaned.get(rid, 0)
            if total == row["quantity"]:
                continue
            record = ctx.store.get("items", rid)
            changes.append({**record, "quantity": total,
                            "updated_at": max(ctx.now_ms(), (record.get("updated_at") or 0) + 1)})
            row["quantity"] = total
        if changes:
            ctx.store.merge({"items": changes}, origin="tool")
        for rid, row in rows.items():
            row["loaned"] = loaned.get(rid, 0)
            row["stock_unit"] = (ctx.store.get("items", rid) or {}).get("stock_unit")
            row["available"] = _available(row["quantity"], row["loaned"])
            row["uri"] = address("item", rid)
        return {"location": {**place, "uri": address(place["kind"], place["id"])}, "items": list(rows.values()),
                "updated": [row["id"] for row in changes], "missing": [rid for rid in counts if rid not in rows]}


def t_saved_searches(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    action = _arg(a, "action", str, "list")
    with ctx.store.lock:
        if action == "list":
            rows = sorted(ctx.store.alive("saved_searches"), key=lambda row: (-row["updated_at"], row["id"]))
            return {"searches": [{**row, "uri": address("search", row["id"])} for row in rows]}

        rid = _arg(a, "search", str, "")
        if action == "save":
            tags = _arg(a, "tags", list, [])
            if any(not isinstance(tag, str) for tag in tags):
                raise ToolError("invalid", "Indica los identificadores de las etiquetas.")
            scope = _arg(a, "scope", str, "")
            place = _resolve_location(ctx, scope) if scope else None
            row = ctx.store.put("saved_searches", {"id": rid or str(uuid.uuid4()),
                "name": _arg(a, "name", str, required=True), "query": _arg(a, "query", str, ""),
                "tags": list(dict.fromkeys(tags)), "scope": place["id"] if place else None,
                "kind": place["kind"] if place else None, "deleted_at": None})
            return {"search": {**row, "uri": address("search", row["id"])}}

        current = ctx.store.get("saved_searches", rid)
        current = current if current and current.get("deleted_at") is None else None
        if action == "get":
            return {"search": {**current, "uri": address("search", rid)} if current else None}
        if action == "remove":
            if current:
                ctx.store.put("saved_searches", {**current, "deleted_at": ctx.now_ms()})
            return {"removed": bool(current)}
    raise ToolError("invalid", "Acción de búsqueda guardada desconocida.")


def _loaned_quantities(ctx: Ctx) -> dict[str, int]:
    totals: dict[str, int] = {}
    for loan in ctx.store.alive("item_loans"):
        item_id, remaining = loan.get("item_id"), loan.get("remaining")
        if item_id and type(remaining) is int and remaining > 0:
            totals[item_id] = totals.get(item_id, 0) + remaining
    return totals


def _available(quantity: Any, loaned: int) -> Optional[int | float]:
    return max(0, quantity - loaned) if _amount(quantity) and quantity >= 0 else None


def t_loans(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    action = _arg(a, "action", str, "list")
    with ctx.store.lock:
        item_ref = _arg(a, "item", str, "")
        item = _resolve_item(ctx, item_ref) if item_ref else None
        loaned = _loaned_quantities(ctx)
        if action == "availability":
            return {"loaned": loaned}
        if action == "list":
            loan_id = _arg(a, "loan", str, "")
            history = _arg(a, "history", bool, False)
            rows = [
                loan for loan in ctx.store.alive("item_loans")
                if (not item or loan.get("item_id") == item["id"])
                and (not loan_id or loan_id == loan["id"])
                and (history or loan.get("remaining") or loan.get("commitment_id") and not loan.get("commitment_closed"))
            ]
            rows.sort(key=lambda loan: (not bool(loan.get("remaining")), loan.get("due") or "9999", loan["id"]))
            available = _available(item.get("quantity", 1), loaned.get(item["id"], 0)) if item else None
            return {"loans": [{**row, "uri": address("loan", row["id"])} for row in rows], "available": available, "loaned": loaned}
        if action == "lend":
            if not item:
                raise ToolError("invalid", "Indica el objeto que vas a prestar.")
            rid = _arg(a, "loan", str, "") or str(uuid.uuid4())
            previous = ctx.store.get("item_loans", rid)
            if previous:
                if previous.get("item_id") != item["id"]:
                    raise ToolError("invalid", "Ese préstamo corresponde a otro objeto.")
                return {"loan": previous}
            quantity = _arg(a, "quantity", int, 1)
            available = _available(item.get("quantity", 1), loaned.get(item["id"], 0))
            if available is None or not 1 <= quantity <= available:
                raise ToolError("invalid", "La cantidad prestada debe estar entre una unidad y las existencias disponibles.")
            saved = ctx.store.put("item_loans", {
                "id": rid, "item_id": item["id"], "item_name": item["name"],
                "borrower": _arg(a, "borrower", str, required=True), "quantity": quantity, "remaining": quantity,
                "due": _day_arg(a, "due"), "contact": _arg(a, "contact", str, "") or None, "return_location": _item_path(_paths(ctx), item), "returns": [],
            })
            return {"loan": saved}
        if action in ("return", "reschedule"):
            rid = _arg(a, "loan", str, required=True)
            loan = ctx.store.get("item_loans", rid)
            if not loan or loan.get("deleted_at") is not None:
                raise ToolError("not_found", "No se encuentra el préstamo.")
            if action == "reschedule":
                due = _day_arg(a, "due")
                if due != loan.get("due"):
                    loan = ctx.store.put("item_loans", {**loan, "due": due})
                return {"loan": loan}
            returns = list(loan.get("returns") or [])
            operation = _arg(a, "operation", str, "") or str(uuid.uuid4())
            if any(row["id"] == operation for row in returns):
                return {"loan": loan}
            quantity = _arg(a, "quantity", int, loan["remaining"])
            if not 1 <= quantity <= loan["remaining"]:
                raise ToolError("invalid", "Indica una cantidad que siga prestada.")
            returns.append({"id": operation, "quantity": quantity, "at": ctx.now_ms()})
            return {"loan": ctx.store.put("item_loans", {**loan, "remaining": loan["remaining"] - quantity, "returns": returns})}
    raise ToolError("invalid", "Acción de préstamo desconocida.")


def _restock_coverage(ctx: Ctx) -> dict[tuple[str, str], Decimal]:
    totals = {}
    for order in t_restock_orders(ctx, {})["orders"]:
        if order["response"]["status"] != "done":
            continue
        for line in order["lines"]:
            item = _home_ref_id(line["item"], "item")
            if item:
                key = item, _stock_unit(line["unit"])
                totals[key] = totals.get(key, Decimal(0)) + Decimal(str(line["pending_quantity"]))
    return totals


def t_restock(ctx: Ctx, a: dict[str, Any], *, with_coverage: bool = True) -> dict[str, Any]:
    action = _arg(a, "action", str, "list")
    with ctx.store.lock:
        item_ref = _arg(a, "item", str, "")
        item = _resolve_item(ctx, item_ref) if item_ref else None
        if action == "set":
            if not item:
                raise ToolError("invalid", "Indica el objeto que quieres reponer.")
            minimum = _arg(a, "minimum", int, required=True)
            if minimum < 0:
                raise ToolError("invalid", "El mínimo debe ser cero o un número positivo.")
            ctx.store.put("reorder_levels", {"id": item["id"], "minimum": minimum})
        elif action != "list":
            raise ToolError("invalid", "Acción de reposición desconocida.")
        paths = _paths(ctx)
        levels = {row["id"]: row["minimum"] for row in ctx.store.alive("reorder_levels")}
        coverage = _restock_coverage(ctx) if with_coverage and (item or levels) else {}
        loaned = _loaned_quantities(ctx)
        # The minimum covers the whole home: a delivery stored in another room counts too.
        stock: dict[tuple[str, str], list] = {}
        for row in paths["items"].values():
            units = _available(row.get("quantity", 1), loaned.get(row["id"], 0))
            if units is not None:
                stock.setdefault(_stock_key(row), []).append(Decimal(str(units)))
        rows = []
        for rid in ([item["id"]] if item else levels):
            row = paths["items"].get(rid)
            if row:
                available = _available(row.get("quantity", 1), loaned.get(rid, 0))
                places = stock.get(_stock_key(row), [])
                if available is not None:
                    available = _stock_number(sum(places, Decimal(0)))
                minimum = levels.get(rid, 0)
                missing = _stock_number(max(Decimal(0), Decimal(minimum) - Decimal(str(available)))) if available is not None else None
                if item or missing:
                    unit = row.get("stock_unit")
                    on_order = coverage.get((rid, _stock_unit(unit or "unit")), Decimal(0))
                    uncovered = max(Decimal(0), Decimal(str(missing)) - on_order) if missing is not None else None
                    rows.append({"id": rid, "uri": address("item", rid), "ref": _stock_ref("item", row),
                                 "name": row["name"], "minimum": minimum, "unit": unit,
                                 "available": available, "places": len([units for units in places if units > 0]),
                                 "missing": missing, "on_order": _stock_number(on_order),
                                 "to_order": _stock_number(uncovered) if uncovered is not None else None, "location": _item_path(paths, row)})
        rows.sort(key=lambda row: (-(row["missing"] or 0), MT.fold(row["name"])))
        return {"items": rows}


def _reservation_purchase(ctx: Ctx, collection: str) -> tuple[dict, list, list]:
    progress = ctx.store.get("packing_progress", collection)
    receipt = ctx.store.get("family_deliveries", collection)
    if not progress or not progress.get("reservation") or not receipt or receipt["operation"] != "reserve_inventory":
        raise ToolError("not_found", "No se encuentra el plan original de la reserva.")
    source = receipt["arguments"]
    orders = t_restock_orders(ctx, {"collection": collection})["orders"]
    if progress.get("deleted_at") is not None:
        return source, [], orders

    confirmed, awaiting = {}, {}
    for order in orders:
        response = order["response"]
        if response["status"] in ("done", "pending") or response.get("retryable"):
            counts = confirmed if response["status"] == "done" else awaiting
            for line in order["lines"]:
                key = line["line_id"]
                counts[key] = counts.get(key, Decimal(0)) + Decimal(str(line["pending_quantity"]))
    payload = source["payload"]
    parts = payload["parts"]
    place = _handoff_place(ctx, progress["reservation"]["place"])
    lines, _, _ = _reserve_parts(ctx, parts, place, exclude=collection, picks=progress["reservation"].get("picks"),
                                whole_home=progress["reservation"].get("whole_home", False))
    items = []
    for index, (part, line) in enumerate(zip(parts, lines)):
        ident = str(index)
        incoming = confirmed.get(ident, Decimal(0))
        unconfirmed = awaiting.get(ident, Decimal(0))
        missing = Decimal(str(line["missing"]))
        if missing or incoming or unconfirmed:
            items.append({"id": ident, "ref": part["part_ref"], "name": line["name"], "unit": line["unit"],
                          "missing": line["missing"], "on_order": _stock_number(incoming), "unconfirmed": _stock_number(unconfirmed),
                          "to_order": _stock_number(max(Decimal(0), missing - incoming - unconfirmed))})
    return source, items, orders


def t_reservation_restock(ctx: Ctx, args: dict) -> dict:
    collection = _arg(args, "collection", str, required=True)
    collection = _home_ref_id({"uri": collection}, "collection") or collection
    with ctx.store.lock:
        _, items, orders = _reservation_purchase(ctx, collection)
    return {"items": items, "orders": orders}


def t_track_restock(ctx: Ctx, args: dict) -> dict:
    operation = "track_purchase_lines"
    request_id = _arg(args, "request_id", str, required=True)
    key = hashlib.sha256(json.dumps([operation, request_id]).encode()).hexdigest()
    with ctx.store.lock:
        record = ctx.store.get("family_deliveries", key)
        if record:
            if set(args) != {"request_id"} and args != record["arguments"]:
                return _handoff_failure(args, "request_mismatch")
            if record["response"]["status"] == "done":
                return record["response"]
        else:
            currency = _arg(args, "currency", str, required=True).upper()
            label = _arg(args, "order_ref", str, required=True)
            items = _arg(args, "items", list, required=True)
            requested = {rid for rid in items if isinstance(rid, str)}
            collection = _arg(args, "collection", str, "")
            collection = _home_ref_id({"uri": collection}, "collection") or collection
            amount_key = "to_order" if _arg(args, "uncovered_only", bool, bool(collection)) else "missing"
            flow_id = request_id
            if collection:
                source, candidates, _ = _reservation_purchase(ctx, collection)
                project, scope, flow_id = source["project"], source["scope"], source["flow_id"]
            else:
                project = _handoff_ref(args.get("project"))
                scope = _arg(args, "scope", dict, required=True)
                _arg(scope, "sphere", str, required=True)
                candidates = t_restock(ctx, {}, with_coverage=amount_key == "to_order")["items"]
            restock = [row for row in candidates if row["id"] in requested and row[amount_key]]
            if not restock:
                return _handoff_failure(args, "no_shortages")
            origin = {"uri": address("restock", key), "revision": str(ctx.now_ms())}
            rows = [{"line_id": row["id"], "title": row["name"], "item": row["ref"], "quantity": row[amount_key], "unit": row["unit"] or "unit"}
                    for row in restock]
            payload = {"lines": rows, "currency": currency, "order_ref": label}
            outgoing = {"v": 1, "request_id": request_id, "flow_id": flow_id, "origin": origin,
                        "scope": scope, "project": project, "payload": payload}
            record = _handoff_record(ctx, key, operation, args, {"status": "pending", "request_id": request_id},
                                     outgoing=outgoing, label=label, collection=collection, item_names={row["id"]: row["name"] for row in restock})
            ctx.store.put("family_deliveries", record)
    raw = (ctx.family_call or family.call)("hermes", operation, record["outgoing"], timeout=25)
    response = raw.get("result") if raw.get("ok") else None
    if not isinstance(response, dict):
        response = _handoff_failure(args, "destination_unavailable", retryable=True)
    elif response.get("request_id") != request_id or response.get("status") not in ("done", "failed", "pending"):
        response = _handoff_failure(args, "invalid_destination_receipt", retryable=True)
    elif response["status"] == "done":
        try:
            _handoff_ref(response.get("result"))
        except ToolError:
            response = _handoff_failure(args, "invalid_destination_receipt", retryable=True)
    with ctx.store.lock:
        current = ctx.store.get("family_deliveries", key)
        if current["response"]["status"] == "done":
            return current["response"]
        ctx.store.put("family_deliveries", {**current, "response": response})
    return response


def t_restock_to_shopping(ctx: Ctx, args: dict) -> dict:
    """Send selected shortages to the kitchen shopping list; each line comes back with its own address."""
    requested = {rid for rid in _arg(args, "items", list, []) if isinstance(rid, str)}
    with ctx.store.lock:
        rows = [row for row in t_restock(ctx, {}, with_coverage=False)["items"]
                if row["missing"] and (not requested or row["id"] in requested)]
    if not rows:
        return {"status": "failed", "code": "no_shortages", "lines": []}
    items = [{"name": row["name"], "qty": float(row["missing"]), "unit": row["unit"] or "unit",
              "source": {"uri": row["uri"], "title": row["name"]}} for row in rows]
    raw = (ctx.family_call or family.call)("cookhoard", "shopping_add_lines", {"items": items}, timeout=25)
    result = raw.get("result") if raw.get("ok") else None
    if not isinstance(result, dict) or not isinstance(result.get("lines"), list):
        return {"status": "failed", "code": "destination_unavailable", "retryable": True, "lines": []}
    lines = []
    for row, line in zip(rows, result["lines"]):
        lines.append({"item": row["id"], "name": row["name"], "missing": row["missing"], "unit": row["unit"] or "unit",
                      "status": line.get("status"), "ref": line.get("ref")})
    return {"status": "done", "list": result.get("list"), "lines": lines}


def _tracked_order(ctx: Ctx, order_id: str) -> Optional[dict]:
    row = ctx.store.get("family_deliveries", order_id)
    if row and row["operation"] == "track_purchase_lines" and row["response"]["status"] == "done":
        return row
    return None


def _reference_id(ref: dict) -> str:
    return unquote(urlsplit(ref["uri"]).path.rsplit("/", 1)[-1])


def _receipt_transport(receipt: dict) -> Optional[dict]:
    package = receipt.get("package")
    if not package or not package.get("uri"):
        return None
    return {"uri": package["uri"], "title": package.get("title") or package["uri"],
            "tracking_number": package.get("tracking_number")}


def t_delivery_transport(ctx: Ctx, args: dict) -> dict:
    receipt_id = _arg(args, "receipt", str, required=True)
    receipt = ctx.store.get("family_deliveries", receipt_id)
    if not receipt or receipt["operation"] != "receive_delivery_lines":
        raise ToolError("not_found", "El justificante de recepción ya no está disponible.")
    origin = receipt["shipment"]
    locator = origin.get("locator") or ""
    if urlsplit(origin["uri"]).netloc not in ("hermes", "phileas") or not locator.startswith("receipt:"):
        return {"transport": None}
    source = _purchase_call(ctx, "hermes", "shipment_purchase_lines", {"shipment": _reference_id(origin)})
    if "order" not in source:
        raise ToolError("unavailable", "No se ha podido consultar el transporte del bulto.")
    ident = locator.removeprefix("receipt:")
    match = next((entry for entry in (source["order"] or {}).get("receipts", []) if entry["id"] == ident), {})
    return {"transport": _receipt_transport(match)}


def t_restock_source_receipts(ctx: Ctx, args: dict) -> dict:
    order = _tracked_order(ctx, _arg(args, "order", str, required=True))
    if order is None:
        raise ToolError("not_found", "No se encuentra el seguimiento de compra.")
    shipment = order["response"]["result"]
    source = _purchase_call(ctx, "hermes", "shipment_purchase_lines", {"shipment": _reference_id(shipment)})
    if "order" not in source:
        raise ToolError("unavailable", "No se han podido consultar los bultos del seguimiento.")
    transferred = {row["shipment"].get("locator") for row in ctx.store.alive("family_deliveries")
                   if row["operation"] == "receive_delivery_lines" and row["shipment"]["uri"] == shipment["uri"]}
    receipts = []
    for receipt in reversed((source["order"] or {}).get("receipts", [])):
        if "receipt:" + receipt["id"] in transferred or any(
            sent["status"] == "done" and sent["operation"] == "receive_delivery_lines"
            for sent in receipt.get("handoffs", {}).values()
        ):
            continue
        lines = [{"line_id": line["line_id"], "quantity": line["quantity"], "unit": line["unit"],
                  "name": order["item_names"].get(line["line_id"]) or line.get("label") or _reference_id(line["item"])}
                 for line in receipt["lines"] if line["quantity"] > 0]
        if lines:
            receipts.append({"id": receipt["id"], "received_at": receipt["received_at"], "lines": lines,
                             "transport": _receipt_transport(receipt)})
    return {"receipts": receipts}


def t_receive_restock_order(ctx: Ctx, args: dict) -> dict:
    operation = "receive_restock_order"
    request_id = _arg(args, "request_id", str, required=True)
    key = hashlib.sha256(json.dumps([operation, request_id]).encode()).hexdigest()
    with ctx.store.lock:
        record = ctx.store.get("family_deliveries", key)
        if record:
            if set(args) != {"request_id"} and args != record["arguments"]:
                return _handoff_failure(args, "request_mismatch")
            response = record["response"]
            if response["status"] == "done" or (response["status"] == "failed" and not response.get("retryable")):
                return response
        else:
            order_id = _arg(args, "order", str, required=True)
            order = _tracked_order(ctx, order_id)
            if order is None:
                return _handoff_failure(args, "missing_tracked_order")
            if not _arg(args, "receipt", str, ""):
                lines = _arg(args, "lines", list, required=True)
                if not lines:
                    return _handoff_failure(args, "missing_received_quantities")
                for line in lines:
                    if not isinstance(line, dict):
                        raise ToolError("invalid", "Indica las cantidades recibidas por línea.")
                    _arg(line, "line_id", str, required=True)
                    _positive_quantity(line.get("quantity"))
            place = _handoff_place(ctx, _handoff_ref(args.get("place")))
            shipment = _reference_id(order["response"]["result"])
            record = _handoff_record(ctx, key, operation, args, {"status": "pending", "request_id": request_id},
                                     order=order_id, shipment=shipment, place=_location_ref(ctx, place), place_name=place["path"])
            ctx.store.put("family_deliveries", record)

    # The second call sends the receipt back to Home over the normal inventory intake.
    # Both remote operations have stable identities, so a failed reply can be retried.
    family_call = ctx.family_call or family.call
    receipt = _arg(record["arguments"], "receipt", str, "")
    registered = None
    if not receipt:
        receipt = "home-" + key
        raw = family_call("hermes", "shipment_receive_lines", {"shipment": record["shipment"],
                          "request_id": receipt, "lines": record["arguments"]["lines"]}, timeout=20)
        registered = raw.get("result") if raw.get("ok") else None
    if record["arguments"].get("receipt") or (
        isinstance(registered, dict) and registered.get("request_id") == receipt and registered.get("status") == "done"
    ):
        raw = family_call("hermes", "shipment_send_delivery_lines", {"shipment": record["shipment"],
                          "receipt": receipt, "place": record["place"]}, timeout=30)
        delivered = raw.get("result") if raw.get("ok") else None
        result = delivered.get("result") if isinstance(delivered, dict) else None
        locator = result.get("locator") if isinstance(result, dict) else None
        if delivered and delivered.get("status") == "done" and isinstance(locator, str) and locator.startswith("delivery:"):
            response = {**delivered, "request_id": request_id}
        else:
            response = _handoff_failure(args, "inventory_receipt_unconfirmed", retryable=True)
    elif isinstance(registered, dict) and registered.get("status") == "failed":
        response = _handoff_failure(args, registered.get("code") or "purchase_receipt_failed",
                                    retryable=bool(registered.get("retryable")))
    else:
        response = _handoff_failure(args, "purchase_receipt_unconfirmed", retryable=True)
    with ctx.store.lock:
        current = ctx.store.get("family_deliveries", key)
        if current["response"]["status"] == "done":
            return current["response"]
        ctx.store.put("family_deliveries", {**current, "response": response})
    return response


def t_receive_restock_batch(ctx: Ctx, args: dict) -> dict:
    order = _tracked_order(ctx, _arg(args, "order", str, required=True))
    if order is None:
        raise ToolError("not_found", "No se encuentra el seguimiento de compra.")
    place = _handoff_place(ctx, _handoff_ref(args.get("place")))
    shipment = _reference_id(order["response"]["result"])
    # The shipment tracker replays its original transfer for each receipt at this destination.
    raw = (ctx.family_call or family.call)("hermes", "shipment_send_receipts_inventory",
                                          {"shipment": shipment, "place": _location_ref(ctx, place)}, timeout=50)
    response = raw.get("result") if raw.get("ok") else None
    if not isinstance(response, dict) or not isinstance(response.get("items"), list) or not isinstance(response.get("counts"), dict):
        raise ToolError("unavailable", "No se han podido confirmar las recepciones del pedido.")
    return response


def _purchase_line_key(line: dict) -> tuple[str, str, str]:
    return line["line_id"], line["item"]["uri"], _stock_unit(line["unit"])


def _restock_receipts(deliveries: list) -> dict:
    shipments = {}
    for row in deliveries:
        lines = shipments.setdefault(row["shipment"]["uri"], {})
        originals = row["arguments"]["payload"]["lines"]
        applied = row["response"]["details"]["applied"]
        for index, (original, received) in enumerate(zip(originals, applied)):
            effective = row.get("adjustments", {}).get(str(index), received["quantity"])
            if not effective:
                continue
            by_receipt = lines.setdefault(_purchase_line_key(original), {})
            by_receipt.setdefault(row["id"], {})[index] = Decimal(str(effective))
    return shipments


def t_restock_orders(ctx: Ctx, args: dict) -> dict:
    order = _arg(args, "order", str, "")
    collection = _arg(args, "collection", str, "")
    collection = _home_ref_id({"uri": collection}, "collection") or collection
    rows = ctx.store.alive("family_deliveries")
    orders = [row for row in rows if row["operation"] == "track_purchase_lines" and (not order or row["id"] == order)
              and (not collection or row.get("collection") == collection)]
    tracked = {row["response"]["result"]["uri"] for row in orders if row["response"]["status"] == "done"}
    deliveries = {row["id"]: row for row in rows if row["operation"] == "receive_delivery_lines"
                  and row["shipment"]["uri"] in tracked}
    received = _restock_receipts(list(deliveries.values()))
    unfinished = {}
    for row in rows:
        if row["operation"] == "receive_restock_order":
            response = row["response"]
            if response["status"] != "done" and (response["status"] == "pending" or response.get("retryable")):
                unfinished.setdefault(row["order"], []).append({
                    "request_id": response["request_id"], "place": row["place_name"], "lines": row["arguments"].get("lines", []),
                    "receipt": row["arguments"].get("receipt"), "status": response["status"], "code": response.get("code"),
                })
    values = []
    for row in sorted(orders, key=lambda entry: entry["updated_at"], reverse=True):
        response = row["response"]
        shipment = response["result"]["uri"] if response["status"] == "done" else None
        lines = []
        for line in row["outgoing"]["payload"]["lines"]:
            receipts = received.get(shipment, {}).get(_purchase_line_key(line), {})
            quantity = Decimal(0)
            history = []
            for rid, contributions in receipts.items():
                total = sum(contributions.values(), Decimal(0))
                quantity += total
                delivery = deliveries[rid]
                history.append({"id": rid, "label": delivery["label"], "display_label": _delivery_label(delivery, row),
                                "received_at": delivery["received_at"], "quantity": _stock_number(total),
                                "lines": [{"index": index, "quantity": _stock_number(amount)}
                                          for index, amount in contributions.items()]})
            pending = max(Decimal(0), Decimal(str(line["quantity"])) - quantity)
            lines.append({**line, "name": row["item_names"][line["line_id"]], "received_quantity": _stock_number(quantity),
                          "pending_quantity": _stock_number(pending), "receipts": history})
        attempts = unfinished.get(row["id"], [])
        if response["status"] != "done":
            state = "unconfirmed"
        elif attempts or any(line["pending_quantity"] for line in lines):
            state = "outstanding"
        else:
            state = "received"
        values.append({**_restock_order_link(ctx, row), "response": response,
                       "lines": lines, "unfinished_receipts": attempts, "state": state})
    return {"orders": values}


def t_stock_overview(ctx: Ctx, args: dict) -> dict:
    with ctx.store.lock:
        count = len(t_restock(ctx, {}, with_coverage=False)["items"])
        deliveries, pending = [], []
        for row in ctx.store.alive("family_deliveries"):
            if row["operation"] == "receive_delivery_lines":
                deliveries.append(row)
            elif row["operation"] == "track_purchase_lines":
                state = row["response"]
                if state["status"] == "pending" or state.get("retryable"):
                    pending.append(row)
        latest = max(deliveries, key=lambda row: (row["received_at"], row["id"]), default=None)
        waiting = min(pending, key=lambda row: (int(row["outgoing"]["origin"]["revision"]), row["id"]), default=None)
        return {"restock_count": count, "pending_count": len(pending),
                "pending_order": {"id": waiting["id"], "label": waiting["label"]} if waiting else None,
                "latest_delivery": {"id": latest["id"], "label": latest["label"]} if latest else None}


def _paper_uri(doc_id: str) -> str:
    return f"hoard://kafka/document/{quote(doc_id, safe='')}"


def t_publish_appliance(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    item = _resolve_item(ctx, _arg(a, "item", str, required=True))
    card = details_of(ctx, item["id"])
    uri = address("item", item["id"])
    metadata = {key: card[key] for key in ("brand", "model") if card.get(key)}
    published = fam_know.remember({"uri": uri, "kind": "appliance", "title": item["name"],
                                  "meta": metadata, "by_app": "homehoard", "scope": {"sphere": "personal"}})
    if not published.get("ok"):
        return {"ok": False, "reason": published.get("kind"), "uri": uri}
    targets = {_paper_uri(doc) for doc in card["kafka_doc_ids"]}
    if card.get("warranty_ref"):
        targets.add(card["warranty_ref"])
    failed = []
    for target in sorted(targets):
        linked = fam_know.relate(uri, target, "related", idempotency_key=f"{uri}:related:{target}")
        if not linked.get("ok"):
            failed.append(target)
    return {"ok": True, "uri": uri, "unlinked": failed}


def t_memory_documents(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    action = _arg(a, "action", str, "search")
    item = _resolve_item(ctx, _arg(a, "item", str, required=True))
    if action == "search":
        query = _arg(a, "query", str, "") or item["name"]
        answer = fam_know.recall(query, scope={"sphere": "personal"}, kinds=["document"], source_app="kafka",
                                 match="all", limit=12, timeout_s=10)
        if not answer.get("ok"):
            return {"ok": False, "reason": answer.get("kind"), "documents": []}
        documents = {}
        for hit in (answer.get("result") or {}).get("hits", []):
            uri = hit.get("uri") or ""
            if KAFKA_DOC_REF.fullmatch(uri) and uri not in documents:
                documents[uri] = {"uri": uri, "title": hit.get("title") or uri}
        return {"ok": True, "documents": list(documents.values())}
    if action == "attach":
        uri = _arg(a, "uri", str, required=True)
        doc = KAFKA_DOC_REF.fullmatch(uri)
        if not doc:
            raise ToolError("invalid", "Indica la dirección de un documento de la familia.")
        with ctx.store.lock:
            current = details_of(ctx, item["id"])
            ids = list(dict.fromkeys([*current["kafka_doc_ids"], doc[1]]))
            changes: dict[str, Any] = {"kafka_doc_ids": ids}
            if _arg(a, "warranty", bool, False):
                changes["warranty_ref"] = uri
            save_details(ctx, item["id"], changes)
        return {"ok": True, "item_uri": address("item", item["id"]), "document_uri": uri}
    raise ToolError("invalid", "Acción desconocida para los documentos de la memoria.")


def t_loan_contact(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    action = _arg(a, "action", str, "search")
    if action == "search":
        query = _arg(a, "query", str, required=True)
        result = family.call("people", "find_people", {"query": query, "limit": 8}, timeout=10)
        contacts = []
        for candidate in (result.get("result") or {}).get("candidates", []):
            rid, name = candidate.get("id"), candidate.get("name") or candidate.get("display_name")
            if rid and name:
                contacts.append({"id": rid, "name": name, "uri": f"hoard://people/person/{quote(rid, safe='')}"})
        return {"ok": bool(result.get("ok")), "contacts": contacts}
    rid = _arg(a, "loan", str, required=True)
    loan = ctx.store.get("item_loans", rid)
    if not loan:
        raise ToolError("not_found", "No se encuentra el préstamo.")
    if action == "publish":
        args = {"person": loan.get("contact") or loan["borrower"], "direction": "owed_to_me",
                "text": f"Devolver {loan['item_name']}", "source_kind": "manual", "source_ref": address("loan", rid)}
        if loan.get("due"):
            args["due"] = loan["due"]
        result = family.call("people", "commitment_add", args, timeout=15)
    elif action == "close" and loan.get("commitment_id") and not loan["remaining"]:
        result = family.call("people", "commitment_done", {"id": loan["commitment_id"]}, timeout=15)
    else:
        raise ToolError("invalid", "El préstamo debe estar devuelto y tener un compromiso vinculado.")
    commitment = (result.get("result") or {}).get("commitment") or {}
    commitment_id = commitment.get("id")
    if not result.get("ok") or not commitment_id:
        return {"ok": False}
    with ctx.store.lock:
        current = ctx.store.get("item_loans", rid) or loan
        ctx.store.put("item_loans", {**current, "commitment_id": commitment_id, "commitment_closed": action == "close"})
    return {"ok": True, "uri": f"hoard://people/commitment/{quote(commitment_id, safe='')}"}


def _kit_requirements(requests: list[Any], *, combined: bool = False) -> dict[str, int]:
    if not requests or (not combined and len(requests) > 100):
        raise ToolError("invalid", "requests debe contener entre 1 y 100 objetos {item_id, quantity}.")
    required: dict[str, int] = {}
    for request in requests:
        if not isinstance(request, dict) or set(request) != {"item_id", "quantity"}:
            raise ToolError("invalid", "Cada petición debe contener solo item_id y quantity.")
        item_id = _arg(request, "item_id", str, required=True)
        quantity = _arg(request, "quantity", int, required=True)
        if quantity <= 0:
            raise ToolError("invalid", "quantity debe ser un entero positivo; quita de la lista lo que ya no necesites.")
        required[item_id] = required.get(item_id, 0) + quantity
    return required


def _kit(ctx: Ctx, ref: str, *, deleted: bool = False, exact: bool = False) -> dict[str, Any]:
    row = ctx.store.get("packing_kits", ref)
    if row and (deleted or row.get("deleted_at") is None):
        return row
    found = [] if exact else [r for r in ctx.store.alive("packing_kits") if MT.fold(r.get("name", "")) == MT.fold(ref)]
    if len(found) == 1:
        return found[0]
    if len(found) > 1:
        raise ToolError("ambiguous", "Hay varios kits con ese nombre; indica su id.")
    raise ToolError("not_found", f"No existe el kit «{ref}».")


def t_packing_progress(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    action = _arg(a, "action", str, "get")
    collection = _arg(a, "collection", str, "") or "active"
    with ctx.store.lock:
        if action == "list":
            rows = sorted(ctx.store.alive("packing_progress"), key=lambda row: (-row["updated_at"], row["id"]))
            return {"collections": [{"id": row["id"], "name": row["name"], "uri": address("collection", row["id"])}
                                    for row in rows]}
        current = ctx.store.get("packing_progress", collection)
        if action == "get":
            if not current or current.get("deleted_at") is not None:
                return {"progress": None, "check": None}
            if current.get("reservation"):
                return {"progress": current, "check": None}
            return {"progress": current, "check": t_check_list(ctx, {"requests": current["requests"]}, combined_snapshot=True)}
        if action == "clear":
            if current and current.get("deleted_at") is None:
                ctx.store.put("packing_progress", {**current, "deleted_at": ctx.now_ms()})
            return {"progress": None, "check": None}
        if action == "save":
            requests = _arg(a, "requests", list, required=True)
            required = _kit_requirements(requests, combined=True)
            collected = _arg(a, "collected", dict, {})
            if any(type(units) is not int or not 0 <= units <= required.get(rid, 0) for rid, units in collected.items()):
                raise ToolError("invalid", "Indica las unidades recogidas de cada objeto de la lista.")
            check = t_check_list(ctx, {"requests": requests}, combined_snapshot=True)
            record = ctx.store.put("packing_progress", {"id": collection, "name": _arg(a, "name", str, ""),
                "requests": requests, "collected": collected, "availability": {row["item_id"]: row["available"] for row in check["items"]},
                "deleted_at": None})
            return {"progress": record, "check": check}
    raise ToolError("invalid", "Acción de recogida desconocida.")


def t_kits(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    action = _arg(a, "action", str, "list")
    with ctx.store.lock:
        if action == "list":
            query = _arg(a, "q", str, "")
            offset, limit = _arg(a, "offset", int, 0), _arg(a, "limit", int, 50)
            if len(query) > 200 or offset < 0 or not 1 <= limit <= 50:
                raise ToolError("invalid", "q admite hasta 200 caracteres; offset debe ser positivo o cero y limit entre 1 y 50.")
            all_kits = ctx.store.alive("packing_kits")
            words = MT.fold(query).split()
            kits = sorted((r for r in all_kits if all(word in MT.fold(f"{r.get('name', '')} {r.get('notes') or ''}") for word in words)),
                          key=lambda r: (MT.fold(r.get("name", "")), r["id"]))
            return {"kits": [{"id": r["id"], "uri": address("kit", r["id"]), "name": r["name"], "items": len(r["requests"]),
                              "updated_at": r["updated_at"]} for r in kits[offset:offset + limit]],
                    "total": len(kits), "all_total": len(all_kits), "q": query, "offset": offset, "limit": limit,
                    "has_more": offset + limit < len(kits)}
        if action == "get":
            row = _kit(ctx, _arg(a, "kit", str, required=True), exact=_arg(a, "exact", bool, False))
            return {"kit": row, "uri": address("kit", row["id"])}
        if action == "delete":
            if _arg(a, "confirm", bool, False) is not True:
                raise ToolError("confirm_required", "Confirma el borrado del kit con confirm=true.")
            row = _kit(ctx, _arg(a, "kit", str, required=True))
            saved = ctx.store.put("packing_kits", {**row, "deleted_at": ctx.now_ms()})
            return {"status": "deleted", "kit_id": saved["id"], "inventory_version": ctx.store.info()["version"]}
        if action != "save":
            raise ToolError("invalid", "action debe ser list, get, save o delete.")
        name = _arg(a, "name", str, required=True)
        if len(name) > 160:
            raise ToolError("invalid", "El nombre del kit debe tener como máximo 160 caracteres.")
        requests = _arg(a, "requests", list, required=True)
        required = _kit_requirements(requests)
        if any(v > 9007199254740991 for v in required.values()):
            raise ToolError("invalid", "Las cantidades del kit superan la precisión de las copias portables.")
        ref = _arg(a, "kit", str, "")
        old = _kit(ctx, ref, deleted=True) if ref else None
        matches = [r for r in ctx.store.alive("packing_kits") if MT.fold(r.get("name", "")) == MT.fold(name)]
        if len(matches) > 1 or (old and any(r["id"] != old["id"] for r in matches)):
            raise ToolError("ambiguous", "El nombre pertenece a otro kit; usa otro nombre o su id.")
        old = old or (matches[0] if matches else None)
        household = (old or {}).get("household_id") or _household(ctx)
        rid = (old or {}).get("id") or str(uuid.uuid5(uuid.NAMESPACE_URL, f"homehoard:kit:{household}:{MT.fold(name)}"))
        old = old or ctx.store.get("packing_kits", rid)
        rec = {"id": rid, "household_id": household, "name": name,
               "requests": [{"item_id": k, "quantity": v} for k, v in required.items()],
               "notes": _arg(a, "notes", str, (old or {}).get("notes")) or None,
               "created_at": (old or {}).get("created_at", ctx.now_ms()), "deleted_at": None}
        if old and all(old.get(k) == v for k, v in rec.items()):
            return {"status": "unchanged", "kit": old, "uri": address("kit", old["id"]), "inventory_version": ctx.store.info()["version"]}
        saved = ctx.store.put("packing_kits", rec)
        return {"status": "updated" if old else "created", "kit": saved, "uri": address("kit", saved["id"]), "inventory_version": ctx.store.info()["version"]}


def t_check_list(ctx: Ctx, a: dict[str, Any], *, combined_snapshot: bool = False) -> dict[str, Any]:
    if sum(a.get(key) is not None for key in ("kit", "kits", "requests")) != 1:
        raise ToolError("invalid", "Indica requests, kit o kits, exactamente uno de los tres.")
    kit = None
    kits = []
    contributions: dict[str, list[dict[str, Any]]] = {}
    # Definition, stock and version all refer to one consistent snapshot.
    with ctx.store.lock:
        if a.get("kits") is not None:
            refs = _arg(a, "kits", list, required=True)
            if not 1 <= len(refs) <= 50:
                raise ToolError("invalid", "kits debe contener entre 1 y 50 ids o nombres de kit.")
            required: dict[str, int] = {}
            seen = set()
            for ref in refs:
                saved = _kit(ctx, _arg({"kit": ref}, "kit", str, required=True))
                if saved["id"] in seen:
                    continue
                seen.add(saved["id"])
                kits.append({key: saved[key] for key in ("id", "name", "updated_at")})
                for item_id, quantity in _kit_requirements(saved["requests"]).items():
                    required[item_id] = required.get(item_id, 0) + quantity
                    contributions.setdefault(item_id, []).append({"id": saved["id"], "name": saved["name"], "quantity": quantity})
        else:
            if a.get("kit") is not None:
                kit = _kit(ctx, _arg(a, "kit", str, required=True))
                requests = kit["requests"]
            else:
                requests = _arg(a, "requests", list, required=True)
            required = _kit_requirements(requests, combined=combined_snapshot)
        paths = _paths(ctx)
        version = ctx.store.info()["version"]
        loaned = _loaned_quantities(ctx)
        reserved = _reserved_stock(ctx)
    rows = []
    for item_id, quantity in required.items():
        item = paths["items"].get(item_id)
        available = _available(item.get("quantity", 1), loaned.get(item_id, 0)) if item else None
        known = available is not None
        if known:
            available = int(max(Decimal(0), Decimal(str(available)) - reserved.get(item_id, Decimal(0))))
        to_pack = min(quantity, available) if known else None
        missing = max(0, quantity - available) if known else None
        rows.append({"item_id": item_id, "name": item.get("name") if item else None,
                     "requested": quantity, "available": available if known else None,
                     "to_pack": to_pack, "missing": missing,
                     "location": _item_path(paths, item) if item else None,
                     **({"kits": contributions[item_id]} if kits else {}),
                     "status": ("not_found" if item is None else "unknown_quantity" if not known
                                else "shortage" if missing else "available")})
    complete = all(r["available"] is not None for r in rows)
    return {**({"kit": {"id": kit["id"], "name": kit["name"], "updated_at": kit["updated_at"]}} if kit else {}),
            **({"kits": kits} if kits else {}),
            "inventory_version": version, "ready": complete and all(r["missing"] == 0 for r in rows),
            "totals_complete": complete, "requested_total": sum(required.values()),
            "to_pack_total": sum(r["to_pack"] for r in rows) if complete else None,
            "missing_total": sum(r["missing"] for r in rows) if complete else None,
            "items": rows}


def t_add_item(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    name = _arg(a, "name", str, required=True)[:160]
    loc = _resolve_location(ctx, _arg(a, "location", str, required=True))
    qty = _arg(a, "quantity", int, 1)
    if qty < 0:
        raise ToolError("invalid", "La cantidad no puede ser negativa.")
    rec = {"id": str(uuid.uuid4()), "household_id": _household(ctx), "name": name, "description": _arg(a, "note", str, None) or None,
           "quantity": qty, **_place(loc), "photo_uri": None, "favorite": 1 if _arg(a, "favorite", bool, False) else 0, "created_at": ctx.now_ms()}
    item = ctx.store.put("items", rec)
    if a.get("tags"):
        _set_tags(ctx, item["id"], list(_arg(a, "tags", list, [])))
    ctx.emit("homehoard.item.added", {"id": item["id"], "title": name})
    ctx.emit("homehoard.item.created", {"item_id": item["id"], "source_ref": ""})
    return {"status": "added", "item": _item_out(ctx, ctx.store.get("items", item["id"]))}


def t_update_item(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    item = _resolve_item(ctx, _arg(a, "item", str, required=True))
    patch: dict[str, Any] = {}
    if a.get("name") is not None:
        patch["name"] = _arg(a, "name", str, required=True)[:160]
    if a.get("quantity") is not None:
        qty = _arg(a, "quantity", int)
        if qty < 0:
            raise ToolError("invalid", "La cantidad no puede ser negativa.")
        patch["quantity"] = qty
    if "note" in a:
        patch["description"] = (_arg(a, "note", str, "") or None)
    if a.get("favorite") is not None:
        patch["favorite"] = 1 if _arg(a, "favorite", bool) else 0
    if a.get("location"):
        patch.update(_place(_resolve_location(ctx, _arg(a, "location", str))))
    if patch:
        ctx.store.put("items", {**item, **patch})
    if a.get("tags") is not None:
        _set_tags(ctx, item["id"], list(_arg(a, "tags", list, [])))
    if not patch and a.get("tags") is None:
        raise ToolError("invalid", "No hay nada que cambiar.", "Pasa name, quantity, note, location, tags o favorite.")
    return {"status": "updated", "item": _item_out(ctx, ctx.store.get("items", item["id"]))}


def t_move_item(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    item = _resolve_item(ctx, _arg(a, "item", str, required=True))
    before = _item_out(ctx, item)["location"]
    loc = _resolve_location(ctx, _arg(a, "location", str, required=True))
    ctx.store.put("items", {**item, **_place(loc)})
    out = _item_out(ctx, ctx.store.get("items", item["id"]))
    return {"status": "moved", "from": before, "item": out}


def t_move_items(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    ids = _arg(a, "items", list, required=True)
    if any(not isinstance(item, str) or not item for item in ids):
        raise ToolError("invalid", "Indica los identificadores de los objetos.")
    with ctx.store.lock:
        loc = _resolve_location(ctx, _arg(a, "location", str, required=True))
        place = _place(loc)
        moved, failed, changes = [], [], []
        for rid in dict.fromkeys(ids):
            row = ctx.store.get("items", rid)
            if not row or row.get("deleted_at") is not None:
                failed.append(rid)
                continue
            moved.append(rid)
            if any(row.get(key) != value for key, value in place.items()):
                changes.append({**row, **place, "updated_at": max(ctx.now_ms(), (row.get("updated_at") or 0) + 1)})
        if changes:
            ctx.store.merge({"items": changes}, origin="tool")
        return {"moved": moved, "failed": failed, "destination": {
            **loc, "uri": address(loc["kind"], loc["id"]),
        }}


# ====================================================================== appliance card
DETAIL_TEXT = ("brand", "model", "serial", "store", "manual_url", "notes", "source_ref", "warranty_ref")
DETAIL_FIELDS = DETAIL_TEXT + ("purchase_date", "price", "warranty_until", "warranty_source", "kafka_doc_ids", "consumables")


def details_of(ctx: Ctx, item_id: str) -> dict[str, Any]:
    row = ctx.store.get("item_details", item_id)
    if not row or row.get("deleted_at") is not None:
        return {"item_id": item_id, "exists": False, "kafka_doc_ids": [], "consumables": []}
    return {**{k: row.get(k) for k in DETAIL_FIELDS}, "item_id": item_id, "exists": True, "updated_at": row.get("updated_at"),
            "kafka_doc_ids": list(row.get("kafka_doc_ids") or []), "consumables": list(row.get("consumables") or [])}


def warranty_of(ctx: Ctx, details: dict[str, Any]) -> Optional[dict[str, Any]]:
    day = MT.parse_day(details.get("warranty_until"))
    if day is None:
        return None
    left = (day - ctx.today()).days
    return {"until": day.isoformat(), "active": left >= 0, "days_left": left, "source": details.get("warranty_source") or "manual"}


def t_warranties(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    """A dated overview of recorded cards; no remote warranty inference."""
    days = _arg(a, 'days', int, 90)
    status = _arg(a, 'status', str, 'expiring')
    offset = _arg(a, 'offset', int, 0)
    limit = _arg(a, 'limit', int, 30)
    if not 0 <= days <= 3650 or offset < 0 or not 1 <= limit <= 100:
        raise ToolError('invalid', 'days debe estar entre 0 y 3650; offset ≥ 0 y limit entre 1 y 100.')
    if status not in ('expiring', 'expired', 'active', 'unknown', 'all'):
        raise ToolError('invalid', 'status es expiring, expired, active, unknown o all.')
    as_of = _day_arg(a, 'as_of')
    today = date.fromisoformat(as_of) if as_of else ctx.today()
    try:
        window_end = today + timedelta(days=days)
    except OverflowError:
        raise ToolError('invalid', 'El intervalo supera el calendario válido.') from None
    with ctx.store.lock:
        location = _resolve_location(ctx, _arg(a, 'location', str, '')) if a.get('location') else None
        paths = _paths(ctx)
        version = ctx.store.info()['version']
    details = {r['item_id']: r for r in paths['all']['item_details'] if r.get('deleted_at') is None}
    rows = []
    for item in paths['items'].values():
        if location:
            if location['kind'] == 'room' and item.get('room_id') != location['id']:
                continue
            if location['kind'] == 'container':
                cid, seen = item.get('container_id'), set()
                while cid and cid != location['id'] and cid not in seen:
                    seen.add(cid); cid = (paths['containers'].get(cid) or {}).get('parent_container_id')
                if cid != location['id']:
                    continue
        card = details.get(item['id'], {})
        until = MT.parse_day(card.get('warranty_until'))
        left = (until - today).days if until else None
        state = 'unknown' if until is None else 'expired' if left < 0 else 'active'
        rows.append({'item_id': item['id'], 'name': item['name'], 'location': _item_path(paths, item),
                     'warranty_until': until.isoformat() if until else None, 'days_left': left,
                     'status': state, 'source': (card.get('warranty_source') or 'manual') if until else None,
                     'warranty_ref': card.get('warranty_ref'), 'brand': card.get('brand'), 'model': card.get('model')})
    unknown = sum(r['status'] == 'unknown' for r in rows)
    def selected(row: dict[str, Any]) -> bool:
        if status == 'all': return True
        if status == 'expiring': return row['days_left'] is not None and 0 <= row['days_left'] <= days
        return row['status'] == status
    matched = sorted((r for r in rows if selected(r)), key=lambda r: (r['warranty_until'] or '9999-12-31', MT.fold(r['name']), r['item_id']))
    return {'as_of': today.isoformat(), 'window_end': window_end.isoformat(),
            'days': days, 'status': status, 'inventory_version': version, 'checked_items': len(rows),
            'unknown_dates': unknown, 'matched': len(matched), 'items': matched[offset:offset + limit],
            'next_offset': offset + limit if offset + limit < len(matched) else None,
            'basis': 'recorded_home_cards', 'kafka_queried': False}


def _clean_consumables(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        raise ToolError("invalid", "consumables debe ser una lista.")
    out = []
    for c in value[:50]:
        if not isinstance(c, dict) or not str(c.get("name") or "").strip():
            raise ToolError("invalid", "Cada consumible necesita name.")
        qty = c.get("qty")
        out.append({"name": str(c["name"]).strip()[:120], "spec": str(c.get("spec") or "").strip()[:160] or None,
                    "qty": int(qty) if isinstance(qty, (int, float)) and not isinstance(qty, bool) else None,
                    "last_bought": MT.parse_day(c.get("last_bought")).isoformat() if MT.parse_day(c.get("last_bought")) else None})
    return out


REF = re.compile(r"^hoard://[a-z0-9._-]{1,40}/[a-z0-9._-]{1,40}/[A-Za-z0-9._:~-]{1,160}$")
KAFKA_DOC_REF = re.compile(r"^hoard://kafka/document/([A-Za-z0-9._:~-]{1,160})$")
INBOX_ROOM = "Por colocar"


def _ref_value(key: str, value: Any) -> Optional[str]:
    """A ``hoard://<app>/<kind>/<id>`` reference, or None to clear it."""
    if value in (None, ""):
        return None
    text = str(value).strip()
    if not REF.match(text):
        raise ToolError("invalid", f"{key} debe ser una referencia hoard://app/tipo/id.", "Ejemplo: hoard://hub/purchase/12")
    return text


def save_details(ctx: Ctx, item_id: str, values: dict[str, Any]) -> dict[str, Any]:
    current = ctx.store.get("item_details", item_id) or {"id": item_id, "item_id": item_id, "created_at": ctx.now_ms()}
    rec = {**current, "deleted_at": None}
    for key, value in values.items():
        if key not in DETAIL_FIELDS:
            raise ToolError("invalid", f"Campo desconocido en la ficha: {key}.", "Campos: " + ", ".join(DETAIL_FIELDS))
        if key in ("source_ref", "warranty_ref"):
            rec[key] = _ref_value(key, value)
        elif key in DETAIL_TEXT:
            rec[key] = (str(value).strip()[:500] if value not in (None, "") else None)
        elif key in ("purchase_date", "warranty_until"):
            rec[key] = _day_arg({key: value}, key)
        elif key == "price":
            if value in (None, ""):
                rec[key] = None
            elif isinstance(value, (int, float)) and not isinstance(value, bool) and value >= 0:
                rec[key] = float(value)
            else:
                raise ToolError("invalid", "price debe ser un número positivo.")
        elif key == "warranty_source":
            if value not in (None, "manual", "kafka"):
                raise ToolError("invalid", "warranty_source es manual o kafka.")
            rec[key] = value
        elif key == "kafka_doc_ids":
            if not isinstance(value, list):
                raise ToolError("invalid", "kafka_doc_ids debe ser una lista de ids d_….")
            rec[key] = list(dict.fromkeys(str(v).strip() for v in value if str(v).strip()))[:50]
        elif key == "consumables":
            rec[key] = _clean_consumables(value)
    if "warranty_until" in values and "warranty_source" not in values:
        rec["warranty_source"] = "manual" if rec.get("warranty_until") else None
    ctx.store.put("item_details", rec)
    return details_of(ctx, item_id)


def t_item_details(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    item = _resolve_item(ctx, _arg(a, "item", str, required=True))
    values = a.get("set")
    if values is not None:
        if not isinstance(values, dict) or not values:
            raise ToolError("invalid", "set debe ser un objeto con los campos de la ficha.")
        details = save_details(ctx, item["id"], values)
        status = "saved"
    else:
        details, status = details_of(ctx, item["id"]), "found"
    return {"status": status, "item": _item_out(ctx, item), "details": details, "warranty": warranty_of(ctx, details)}


# ====================================================================== papers and manuals (Kafka)
def papers_of(ctx: Ctx, item: dict[str, Any]) -> dict[str, Any]:
    details = details_of(ctx, item["id"])
    ids = details["kafka_doc_ids"]
    out: dict[str, Any] = {"item": _item_out(ctx, item), "doc_ids": ids, "documents": [], "warranty": warranty_of(ctx, details),
                           "kafka": {"ok": True}}
    if ids:
        r = ctx.kafka.call("docs_list", {"doc_ids": ids, "limit": 100})
        if r["ok"]:
            docs = r["result"].get("documents") or []
            out["documents"] = [{**{k: d.get(k) for k in ("id", "title", "kind", "kind_label", "issuer", "issue_date", "item", "state", "next_deadline")},
                                 "uri": _paper_uri(d["id"]) if d.get("id") else None} for d in docs]
            out["missing"] = r["result"].get("missing") or []
        else:
            out["kafka"] = {"ok": False, "reason": r["reason"], "message": r["message"]}
    # Kafka's warranty deadlines: by brand and model, by model, then by the object's name; linked papers first
    needles = list(dict.fromkeys(x.strip()[:120] for x in (" ".join(y for y in (details.get("brand"), details.get("model")) if y),
                                                           details.get("model") or "", item.get("name") or "") if x and x.strip()))
    rows: list[dict[str, Any]] = []
    for needle in needles if out["kafka"]["ok"] else []:
        w = ctx.kafka.call("warranty_check", {"text": needle, "include_expired": True})
        if not w["ok"]:
            out["kafka"] = {"ok": False, "reason": w["reason"], "message": w["message"]}
            break
        rows = w["result"].get("warranties") or []
        if rows:
            break
    if rows:
        linked = [x for x in rows if (x.get("document") or {}).get("id") in ids]
        b = (linked or rows)[0]
        out["kafka_warranty"] = {"until": b.get("ends"), "active": b.get("active"), "days_left": b.get("days_left"),
                                 "basis": b.get("basis"), "cite": b.get("cite"), "document": b.get("document"), "linked": bool(linked)}
    if out["warranty"] is None and out.get("kafka_warranty") and out["kafka_warranty"].get("until"):
        kw = out["kafka_warranty"]
        out["warranty"] = {"until": kw["until"], "active": kw["active"], "days_left": kw["days_left"], "source": "kafka"}
    return out


def t_item_papers(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    return papers_of(ctx, _resolve_item(ctx, _arg(a, "item", str, required=True)))


def t_manual_search(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    item = _resolve_item(ctx, _arg(a, "item", str, required=True))
    query = _arg(a, "query", str, required=True)
    if len(query) < 2:
        raise ToolError("invalid", "La búsqueda necesita al menos 2 letras.")
    ids = details_of(ctx, item["id"])["kafka_doc_ids"]
    if not ids:
        return {"status": "no_papers", "item": _item_out(ctx, item), "results": [],
                "message": "Este objeto no tiene papeles vinculados en Kafka. Vincula o sube su manual desde la ficha."}
    listed = ctx.kafka.call("docs_list", {"doc_ids": ids, "limit": 100})
    if not listed["ok"]:
        return {"status": "kafka_unavailable", "reason": listed["reason"], "message": listed["message"], "results": []}
    manuals = [d["id"] for d in listed["result"].get("documents") or [] if d.get("kind") == "manual"]
    scope = manuals or ids
    r = ctx.kafka.call("doc_search", {"query": query[:200], "doc_ids": scope, "limit": _arg(a, "limit", int, 8)})
    if not r["ok"]:
        return {"status": "kafka_unavailable", "reason": r["reason"], "message": r["message"], "results": []}
    results = []
    for hit in r["result"].get("results") or []:
        page = str(hit.get("page") or "")
        locator = f"page:{page}" if page.isdigit() and int(page) > 0 else None
        results.append({**hit, "uri": _paper_uri(hit["doc_id"]) if hit.get("doc_id") else None, "locator": locator})
    return {"status": "found" if results else "not_found", "item": _item_out(ctx, item), "searched": "manuals" if manuals else "all_papers",
            "documents": len(scope), "results": results,
            "message": None if results else "Los papeles vinculados no mencionan eso." if manuals else
            "No hay ningún manual vinculado; se ha buscado en el resto de papeles y no aparece."}


# ====================================================================== maintenance
def _task_out(ctx: Ctx, task: dict[str, Any], p: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    p = p or _paths(ctx)
    kind = task.get("target_kind")
    table = {"item": "items", "container": "containers", "room": "rooms", "home": "homes"}.get(kind or "", "")
    target = p.get(table, {}).get(task.get("target_id")) if table else None
    if target and kind == "item":
        where = _item_path(p, target)
    elif target and kind == "container":
        where = _item_path(p, {"room_id": target.get("room_id"), "container_id": target["id"]})
    elif target and kind == "room":
        where = _room_path(p, target)
    else:
        where = (target or {}).get("name")
    tpl = MT.template(task.get("template_id") or "")
    mirror = (ctx.mirror.status()["tasks"].get(task["id"]) if ctx.mirror else None) or {}
    return {"id": task["id"], "uri": address("task", task["id"]), "title": task.get("title"), "target": {"kind": kind, "id": task.get("target_id"), "name": (target or {}).get("name"),
                                                                       "path": where, "exists": target is not None},
            "interval": MT.interval_text(task), "every_days": task.get("every_days"), "every_months": task.get("every_months"),
            "anchor_month": task.get("anchor_month"), "next_due": task.get("next_due"), "next_due_manual": bool(task.get("next_due_manual")),
            "group": MT.group_of(task.get("next_due"), ctx.today()), "last_done_at": task.get("last_done_at"),
            "last_done": MT.day_of(task.get("last_done_at")).isoformat() if task.get("last_done_at") else None,
            "basis": task.get("basis") or "advice", "basis_label": MT.BASIS_LABEL.get(task.get("basis") or "advice"),
            "legal_ref": task.get("legal_ref") or (tpl or {}).get("legal_ref"), "notes": task.get("notes"), "template_id": task.get("template_id"),
            "paused": bool(task.get("paused")),
            "kafka": {"deadline_id": mirror.get("deadline_id") or task.get("kafka_deadline_id"), "ok": mirror.get("ok"), "error": mirror.get("error") or None}}


def _resolve_task(ctx: Ctx, ref: str) -> dict[str, Any]:
    ref = (ref or "").strip()
    if not ref:
        raise ToolError("invalid", "Indica la tarea (id o título).")
    task = ctx.store.get("maintenance_tasks", ref)
    if task and task.get("deleted_at") is None:
        return task
    tasks = ctx.store.alive("maintenance_tasks")
    p = _paths(ctx)
    words = [w for w in MT.fold(ref).split() if len(w) > 2]
    def hay(t: dict[str, Any]) -> str:
        out = _task_out(ctx, t, p)
        return MT.fold(f"{t.get('title')} {out['target']['name'] or ''} {out['target']['path'] or ''}")
    hits = [t for t in tasks if words and all(w in hay(t) for w in words)]
    if len(hits) == 1:
        return hits[0]
    if not hits:
        raise ToolError("not_found", f"No hay ninguna tarea de mantenimiento «{ref}».", "Lista las tareas con maintenance_list.")
    raise ToolError("ambiguous", f"Varias tareas encajan con «{ref}».", "Repite con el id: " + "; ".join(f"{t['id']} = {t.get('title')}" for t in hits[:8]))


def t_maint_list(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    which = _arg(a, "filter", str, "all")
    if which not in ("all", "overdue", "month", "due", "upcoming"):
        raise ToolError("invalid", "filter: all, overdue, month, due o upcoming.")
    days = _arg(a, "days", int, 30)
    target = _arg(a, "target", str, "")
    p = _paths(ctx)
    tasks = [_task_out(ctx, t, p) for t in ctx.store.alive("maintenance_tasks")]
    if target:
        needle = MT.fold(target)
        tasks = [t for t in tasks if t["target"]["id"] == target or needle in MT.fold(f"{t['target']['name'] or ''} {t['target']['path'] or ''} {t['title']}")]
    today = ctx.today()
    if which == "overdue":
        tasks = [t for t in tasks if t["group"] == "overdue"]
    elif which == "month":
        tasks = [t for t in tasks if t["group"] in ("overdue", "month")]
    elif which == "due":
        tasks = [t for t in tasks if t["next_due"] and (MT.parse_day(t["next_due"]) - today).days <= days]
    elif which == "upcoming":
        tasks = [t for t in tasks if t["group"] in ("month", "upcoming")]
    tasks.sort(key=lambda t: (t["next_due"] or "9999", t["title"] or ""))
    counts = {g: sum(1 for t in tasks if t["group"] == g) for g in ("overdue", "month", "upcoming")}
    return {"today": today.isoformat(), "filter": which, "count": len(tasks), "groups": counts, "tasks": tasks,
            "note": "Las tareas con basis law citan su norma; las demás son recomendaciones, no obligaciones."}


def _interval(a: dict[str, Any], base: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    if a.get("every_days") is not None:
        d = _arg(a, "every_days", int)
        if not 1 <= d <= 3650:
            raise ToolError("invalid", "every_days entre 1 y 3650.")
        out.update(every_days=d, every_months=None)
    if a.get("every_months") is not None:
        m = _arg(a, "every_months", int)
        if not 1 <= m <= 240:
            raise ToolError("invalid", "every_months entre 1 y 240.")
        out.update(every_months=m, every_days=None)
    if "anchor_month" in a:
        m = a.get("anchor_month")
        if m is not None and (isinstance(m, bool) or not isinstance(m, int) or not 1 <= m <= 12):
            raise ToolError("invalid", "anchor_month es un mes de 1 a 12.")
        out["anchor_month"] = m
    if not (out.get("every_days") or out.get("every_months") or base.get("every_days") or base.get("every_months")):
        raise ToolError("invalid", "Indica cada cuánto: every_days o every_months.")
    return out


def _ms_of_day(day: Optional[str]) -> Optional[int]:
    if not day:
        return None
    d = MT.parse_day(day)
    return int(datetime(d.year, d.month, d.day, 12, 0).timestamp() * 1000)


def t_maint_add(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    tpl_id = _arg(a, "template_id", str, "")
    tpl = MT.template(tpl_id) if tpl_id else None
    if tpl_id and tpl is None:
        raise ToolError("not_found", f"No hay ninguna plantilla {tpl_id}.", "Mira maintenance_templates.")
    kind = _arg(a, "target_kind", str, "") or ("item" if tpl is None else tpl["target_kinds"][0])
    if kind not in MT.TARGET_KINDS:
        raise ToolError("invalid", "target_kind: item, container, room o home.")
    kind, target = _resolve_target(ctx, kind, _arg(a, "target", str, ""))
    base = {k: tpl.get(k) for k in ("every_days", "every_months", "anchor_month")} if tpl else {}
    task = {"id": str(uuid.uuid4()), "target_kind": kind, "target_id": target["id"],
            "title": _arg(a, "title", str, "") or (tpl or {}).get("title") or "", "every_days": base.get("every_days"),
            "every_months": base.get("every_months"), "anchor_month": base.get("anchor_month"), "notes": _arg(a, "notes", str, "") or (tpl or {}).get("note"),
            "basis": _arg(a, "basis", str, "") or (tpl or {}).get("basis") or "advice", "legal_ref": _arg(a, "legal_ref", str, "") or (tpl or {}).get("legal_ref"),
            "template_id": tpl_id or None, "last_done_at": _ms_of_day(_day_arg(a, "last_done")), "next_due_manual": 0, "paused": 0,
            "kafka_deadline_id": None, "created_at": ctx.now_ms()}
    task.update(_interval(a, base))
    if not task["title"]:
        raise ToolError("invalid", "Falta el título de la tarea.")
    if task["basis"] not in MT.BASIS:
        raise ToolError("invalid", "basis: law, maker o advice.")
    if task["basis"] == "law" and not task["legal_ref"]:
        raise ToolError("invalid", "Una tarea legal necesita legal_ref con su norma.")
    manual = _day_arg(a, "next_due")
    if manual:
        task.update(next_due=manual, next_due_manual=1)
    task["next_due"] = MT.compute_next_due(task)
    saved = ctx.store.put("maintenance_tasks", task)
    if ctx.mirror:
        ctx.mirror.wake()
    return {"status": "added", "task": _task_out(ctx, saved)}


def t_maint_done(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    task = _resolve_task(ctx, _arg(a, "task", str, required=True))
    day = _day_arg(a, "done_at")
    done_ms = _ms_of_day(day) if day else ctx.now_ms()
    cost = a.get("cost")
    if cost is not None and (isinstance(cost, bool) or not isinstance(cost, (int, float)) or cost < 0):
        raise ToolError("invalid", "cost debe ser un número positivo.")
    log = ctx.store.put("maintenance_log", {"id": str(uuid.uuid4()), "task_id": task["id"], "done_at": done_ms, "note": _arg(a, "note", str, "") or None,
                                            "cost": float(cost) if cost is not None else None, "who": _arg(a, "who", str, "") or None, "created_at": ctx.now_ms(),
                                            "before": {k: task.get(k) for k in ("last_done_at", "next_due", "next_due_manual")}})
    upd = {**task, "last_done_at": max(done_ms, int(task.get("last_done_at") or 0)), "next_due_manual": 0}
    upd["next_due"] = MT.compute_next_due(upd)
    saved = ctx.store.put("maintenance_tasks", upd)
    if ctx.mirror:
        ctx.mirror.wake()
    return {"status": "done", "task": _task_out(ctx, saved), "log": log}


def t_maint_undo(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    """Take back the last «done» of a task: its entry goes and the dates return to what they were."""
    task = _resolve_task(ctx, _arg(a, "task", str, required=True))
    logs = sorted((r for r in ctx.store.alive("maintenance_log") if r.get("task_id") == task["id"]), key=lambda r: (r.get("created_at") or 0, r.get("done_at") or 0))
    if not logs or not isinstance(logs[-1].get("before"), dict):
        raise ToolError("not_found", "No hay ningún «hecho» que deshacer en esa tarea.")
    ctx.store.put("maintenance_log", {**logs[-1], "deleted_at": ctx.now_ms()})
    saved = ctx.store.put("maintenance_tasks", {**task, **logs[-1]["before"]})
    if ctx.mirror:
        ctx.mirror.wake()
    return {"status": "undone", "task": _task_out(ctx, saved)}


def t_maint_update(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    task = _resolve_task(ctx, _arg(a, "task", str, required=True))
    upd = dict(task)
    if a.get("title"):
        upd["title"] = _arg(a, "title", str)[:160]
    for key in ("notes", "legal_ref"):
        if key in a:
            upd[key] = _arg(a, key, str, "") or None
    if a.get("basis"):
        if a["basis"] not in MT.BASIS:
            raise ToolError("invalid", "basis: law, maker o advice.")
        upd["basis"] = a["basis"]
    if upd.get("basis") == "law" and not upd.get("legal_ref"):
        raise ToolError("invalid", "Una tarea legal necesita legal_ref con su norma.")
    if a.get("paused") is not None:
        upd["paused"] = 1 if _arg(a, "paused", bool) else 0
    if any(k in a for k in ("every_days", "every_months", "anchor_month")):
        upd.update(_interval(a, task))
    if a.get("last_done"):
        upd["last_done_at"] = _ms_of_day(_day_arg(a, "last_done"))
    if "next_due" in a:
        manual = _day_arg(a, "next_due")
        upd.update(next_due=manual, next_due_manual=1 if manual else 0)
    upd["next_due"] = MT.compute_next_due(upd)
    saved = ctx.store.put("maintenance_tasks", upd)
    if ctx.mirror:
        ctx.mirror.wake()
    return {"status": "updated", "task": _task_out(ctx, saved)}


def t_maint_delete(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    task = _resolve_task(ctx, _arg(a, "task", str, required=True))
    if not _arg(a, "confirm", bool, False):
        raise ToolError("confirm_required", f"Borrar «{task.get('title')}» es definitivo.", "Repite con confirm=true si el usuario lo ha pedido.")
    ctx.store.put("maintenance_tasks", {**task, "deleted_at": ctx.now_ms()})
    if ctx.mirror:
        ctx.mirror.wake()
    return {"status": "deleted", "deleted": task["id"], "title": task.get("title")}


def t_maint_templates(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    rows = MT.templates()
    suggested: list[str] = []
    if a.get("item"):
        item = _resolve_item(ctx, _arg(a, "item", str))
        suggested = [t["id"] for t in MT.suggest(item.get("name") or "", target_kind="item")]
    elif a.get("text"):
        suggested = [t["id"] for kind in ("item", "room", "home") for t in MT.suggest(_arg(a, "text", str), target_kind=kind)]
    out = [{"id": t["id"], "title": t["title"], "basis": t["basis"], "basis_label": MT.BASIS_LABEL[t["basis"]], "interval": MT.interval_text(t),
            "every_months": t.get("every_months"), "anchor_month": t.get("anchor_month"), "target_kinds": t["target_kinds"],
            "source": MT.template_source(t), "rule": t.get("rule"), "note": t.get("note") or t.get("maker_note")} for t in rows]
    if suggested:
        order = {tid: i for i, tid in enumerate(dict.fromkeys(suggested))}
        out.sort(key=lambda t: order.get(t["id"], 99))
    return {"verified": MT.catalogue().get("verified"), "templates": out, "suggested": list(dict.fromkeys(suggested)),
            "note": "Solo las plantillas con basis law son obligaciones legales; el resto son recomendaciones."}


# ====================================================================== purchases
def _find_purchase_inbox(ctx: Ctx) -> Optional[dict[str, Any]]:
    rooms = ctx.store.alive("rooms")
    return next((room for room in rooms if room.get("purchase_inbox")), None) or next(
        (room for room in rooms if MT.fold(room.get("name")) == MT.fold(INBOX_ROOM)), None
    )


def t_purchase_inbox(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    with ctx.store.lock:
        room = _find_purchase_inbox(ctx)
        if room is None:
            return {"room": None, "count": 0, "items": []}
        items = [{"id": item["id"], "name": item["name"], "uri": address("item", item["id"])}
                 for item in ctx.store.alive("items") if item.get("room_id") == room["id"]]
        items.sort(key=lambda item: (MT.fold(item["name"]), item["id"]))
        return {"room": {"id": room["id"], "name": room["name"], "uri": address("room", room["id"])},
                "count": len(items), "items": items}


def _inbox_room(ctx: Ctx) -> str:
    """The «Por colocar» room: where a bought thing waits until the user decides its place. Made on first use, to the right of the
    other rooms of the first floor of the first home."""
    found = _find_purchase_inbox(ctx)
    if found:
        if not found.get("purchase_inbox"):
            ctx.store.put("rooms", {**found, "purchase_inbox": True})
        return found["id"]
    rooms = ctx.store.alive("rooms")
    homes = sorted(ctx.store.alive("homes"), key=lambda r: r.get("created_at") or 0)
    floors = [f for f in ctx.store.alive("floors") if homes and f.get("home_id") == homes[0]["id"]]
    if not floors:
        raise ToolError("no_home", "HomeHoard no tiene todavía ninguna vivienda con planta.",
                        "Crea la vivienda en la app, o indica room con el nombre de una habitación existente.")
    floor = sorted(floors, key=lambda f: (f.get("level_index") or 0, f.get("created_at") or 0))[0]
    right = max([int((r.get("x_cm") or 0) + (r.get("width_cm") or 0)) for r in rooms if r.get("floor_id") == floor["id"]] or [-50])
    room = ctx.store.put("rooms", {"id": str(uuid.uuid4()), "floor_id": floor["id"], "name": INBOX_ROOM, "kind": None, "color": None, "shape": "rect",
                                   "x_cm": right + 50, "y_cm": 0, "width_cm": 200, "height_cm": 150, "rotation": 0, "points_json": None, "purchase_inbox": True,
                                   "created_at": ctx.now_ms()})
    return room["id"]


def _purchase_place(ctx: Ctx, room: str, place: str) -> tuple[dict[str, Any], str, str]:
    """``({room_id, container_id}, how, warning)``: the place asked for, or the «Por colocar» room when none was given or it does not
    resolve (a purchase is never lost because a room name did not match)."""
    ref = f"{room} › {place}" if room and place else (place or room)
    warning = ""
    if ref:
        try:
            return _place(_resolve_location(ctx, ref)), "given", ""
        except ToolError as exc:
            if exc.code not in ("not_found", "ambiguous"):
                raise
            warning = f"{exc.message} {exc.hint}".strip()
    with ctx.store.lock:
        return {"room_id": _inbox_room(ctx), "container_id": None}, "inbox", warning


def _purchase_existing(ctx: Ctx, source_ref: str, name: str) -> Optional[dict[str, Any]]:
    """The object already filed for this purchase and name (the same event may arrive twice)."""
    folded = MT.fold(name)
    items = {i["id"]: i for i in ctx.store.alive("items")}
    for d in ctx.store.alive("item_details"):
        item = items.get(d.get("item_id") or d.get("id"))
        if item and d.get("source_ref") == source_ref and MT.fold(item.get("name")) == folded:
            return item
    return None


def t_item_add_from_purchase(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    name = _arg(a, "name", str, required=True)[:160]
    source_ref = _ref_value("source_ref", a.get("source_ref"))
    warranty_ref = _ref_value("warranty_ref", a.get("warranty_ref"))
    merchant = _arg(a, "merchant", str, "")[:120]
    price = a.get("price")
    if price in (None, ""):
        price = None
    else:
        try:
            price = float(str(price).replace(",", ".")) if not isinstance(price, (int, float)) or isinstance(price, bool) else float(price)
        except ValueError as exc:
            raise ToolError("invalid", "price debe ser un número.") from exc
        if price < 0:
            raise ToolError("invalid", "price no puede ser negativo.")
    when = _day_arg({"date": str(a["date"]).strip()[:10]}, "date") if a.get("date") not in (None, "") else None
    if source_ref:
        found = _purchase_existing(ctx, source_ref, name)
        if found:
            return {"ok": True, "status": "existing", "item_id": found["id"], "uri": address("item", found["id"]), "url": ctx.item_url(found["id"]), "item": _item_out(ctx, found)}
    place, how, warning = _purchase_place(ctx, _arg(a, "room", str, ""), _arg(a, "place", str, ""))
    item = ctx.store.put("items", {"id": str(uuid.uuid4()), "household_id": _household(ctx), "name": name, "description": None, "quantity": 1, **place,
                                   "photo_uri": None, "favorite": 0, "created_at": ctx.now_ms()})
    card: dict[str, Any] = {"store": merchant or None, "price": price, "purchase_date": when, "source_ref": source_ref, "warranty_ref": warranty_ref}
    doc = KAFKA_DOC_REF.match(warranty_ref or "")
    if doc:
        card["kafka_doc_ids"] = [doc.group(1)]
    if any(v is not None for v in card.values()):
        save_details(ctx, item["id"], {k: v for k, v in card.items() if v is not None})
    ctx.emit("homehoard.item.created", {"item_id": item["id"], "source_ref": source_ref or ""})
    if source_ref:
        if ctx.announced:
            ctx.announced(item["id"], source_ref)
        link = ctx.refs or fam_refs.link
        ctx.spawn(lambda: link(f"hoard://homehoard/item/{item['id']}", source_ref, "from_purchase", from_label=name))
    out = {"ok": True, "status": "created", "item_id": item["id"], "uri": address("item", item["id"]), "url": ctx.item_url(item["id"]),
           "item": _item_out(ctx, ctx.store.get("items", item["id"])), "placed": how}
    if warning:
        out["warning"] = warning
    return out


# ====================================================================== the house in 3D
VULCAN_REASON = {
    "hub_down": "El Hoard Hub no responde: ábrelo para enviar la casa a Vulcan.",
    "app_down": "Vulcan's Hoard no está abierto: ábrelo desde el Hub y repite.",
    "app_unknown": "El Hub no conoce Vulcan's Hoard.",
    "tool_missing": "Esta versión de Vulcan's Hoard no sabe importar un archivo suelto: actualízala.",
    "auth": "El Hub no acepta el token de HomeHoard.",
    "error": "Vulcan devolvió un error.",
}


def scene_of(ctx: Ctx, home: str = "") -> dict[str, Any]:
    return H3.build_scene(ctx.store.tables(), today=ctx.today(), settings=ctx.settings() if ctx.settings else None, home=home, app_url=ctx.app_url)


def t_3d_scene(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    scene = scene_of(ctx, _arg(a, "home", str, ""))
    return scene if _arg(a, "detail", bool, False) else H3.summary(scene)


def t_3d_locate(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    query = _arg(a, "query", str, required=True)
    limit = max(1, min(_arg(a, "limit", int, 5), 20))
    scene = scene_of(ctx)
    if any(i["id"] == query for i in scene["items"]):
        ids = [query]
    else:
        found = inventory.find(query, limit)
        if found["status"] in ("no_snapshot", "empty_query"):
            return {"status": found["status"], "query": query, "matches": [], "message": found["message"]}
        ids = [m["id"] for m in found["matches"]]
    matches = [m for m in (H3.locate(scene, i) for i in ids) if m]
    if not matches:
        return {"status": "not_found", "query": query, "matches": [],
                "message": "Ese objeto está en el inventario, pero su habitación no está en el plano de esta vivienda." if ids
                else "Objeto no encontrado en el inventario de HomeHoard."}
    return {"status": "found", "query": query, "count": len(matches), "best": matches[0], "matches": matches, "url": matches[0]["url"]}


def export_bytes(ctx: Ctx, fmt: str, *, home: str = "", include_items: Optional[bool] = None, scale: float = 100.0) -> dict[str, Any]:
    """The house as one file in memory: ``{scene, name, data, extra}`` (``extra`` holds the OBJ's material file)."""
    if fmt not in ("glb", "obj"):
        raise ToolError("invalid", "format es glb u obj.")
    if not 1 <= float(scale) <= 1000:
        raise ToolError("invalid", "scale va de 1 (tamaño real) a 1000.")
    scene = scene_of(ctx, home)
    if scene["empty"]:
        raise ToolError("not_found", scene.get("message") or "No hay plano que levantar.", "Añade habitaciones en la pestaña Plano.")
    name = HX.slug((scene["home"] or {}).get("name") or "", "casa")
    if fmt == "glb":
        return {"scene": scene, "name": name + ".glb", "data": HX.build_glb(scene, include_items=True if include_items is None else include_items), "extra": {}}
    obj, mtl = HX.build_obj(scene, include_items=bool(include_items), scale=float(scale), mtl_name=name + ".mtl")
    return {"scene": scene, "name": name + ".obj", "data": obj.encode("utf-8"), "extra": {name + ".mtl": mtl.encode("utf-8")}}


def _write_export(ctx: Ctx, built: dict[str, Any]) -> Path:
    if ctx.exports_dir is None:
        raise ToolError("invalid", "Este servidor no tiene carpeta de exportaciones.")
    folder = Path(ctx.exports_dir) / "casa-3d"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / built["name"]
    write_bytes_atomic(path, built["data"])
    for extra_name, data in built["extra"].items():
        write_bytes_atomic(folder / extra_name, data)
    return path


def vulcan_status(ctx: Ctx) -> dict[str, Any]:
    """Whether Vulcan's Hoard answers through the hub right now (the 3D view shows «Enviar a Vulcan» only then)."""
    from .kafka import classify
    try:
        r = (ctx.family_call or family.call)("vulcan", "models_stats", {}, timeout=6)
    except Exception as exc:  # noqa: BLE001 - a missing hub never breaks the view
        r = {"ok": False, "status": None, "error": f"{type(exc).__name__}: {exc}"}
    reason = classify(r if isinstance(r, dict) else {"ok": False, "error": "bad answer"})
    return {"available": reason == "ok", **({} if reason == "ok" else {"reason": reason, "message": VULCAN_REASON.get(reason, VULCAN_REASON["error"])})}


def _send_to_vulcan(ctx: Ctx, path: Path, scene: dict[str, Any]) -> dict[str, Any]:
    from .kafka import classify
    args = {"path": str(path.resolve()), "source_ref": f"hoard://homehoard/home/{scene['home']['id']}"}
    try:
        r = (ctx.family_call or family.call)("vulcan", "model_import_file", args, timeout=180)
    except Exception as exc:  # noqa: BLE001
        r = {"ok": False, "status": None, "error": f"{type(exc).__name__}: {exc}"}
    reason = classify(r if isinstance(r, dict) else {"ok": False, "error": "bad answer"})
    if reason != "ok":
        return {"ok": False, "reason": reason, "message": VULCAN_REASON.get(reason, VULCAN_REASON["error"]), "detail": str(r.get("error") or "")[:300]}
    result = r.get("result") if isinstance(r.get("result"), dict) else {"result": r.get("result")}
    model = result.get("model") if isinstance(result.get("model"), dict) else result
    return {"ok": True, "path": args["path"], "model_id": model.get("id") or result.get("id") or result.get("model_id"),
            "created": result.get("created"), "result": {k: v for k, v in result.items() if isinstance(v, (str, int, float, bool, type(None)))}}


def t_3d_export(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    fmt = (_arg(a, "format", str, "glb") or "glb").lower()
    send = _arg(a, "send_to_vulcan", bool, False)
    scale = _arg(a, "scale", (int, float), 100)
    home = _arg(a, "home", str, "")
    built = export_bytes(ctx, fmt, home=home, include_items=a.get("include_items") if isinstance(a.get("include_items"), bool) else None, scale=scale)
    path = _write_export(ctx, built)
    scene = built["scene"]
    out: dict[str, Any] = {"ok": True, "format": fmt, "path": str(path.resolve()), "file": built["name"], **HX.receipt(built["data"]),
                           "home": scene["home"], "stats": scene["stats"],
                           "units": "metros, Y arriba" if fmt == "glb" else f"milímetros a escala 1:{scale:g}, Z arriba",
                           "download_url": f"{ctx.app_url.rstrip('/')}/api/house3d/export.{fmt}"}
    if send:
        # Vulcan's library reads STL, 3MF and OBJ: the house goes there as an OBJ at print scale, whatever was asked for here
        obj = built if fmt == "obj" else export_bytes(ctx, "obj", home=home, include_items=False, scale=scale)
        obj_path = path if fmt == "obj" else _write_export(ctx, obj)
        out["vulcan"] = {**_send_to_vulcan(ctx, obj_path, scene), "file": obj["name"], "scale": f"1:{scale:g}"}
    return out


def _resolve_room(ctx: Ctx, ref: str) -> dict[str, Any]:
    room = ctx.store.get("rooms", (ref or "").strip())
    if room and room.get("deleted_at") is None:
        return room
    loc = _resolve_location(ctx, ref)
    if loc["kind"] != "room":
        raise ToolError("invalid", f"«{loc['path']}» es un mueble, no una habitación.")
    return ctx.store.get("rooms", loc["id"])


def _openings_out(ctx: Ctx, room: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    scene = scene_of(ctx)
    rows = [{**{k: v for k, v in o.items() if k not in ("center", "axis")}, "floor": f["name"], "side_label": H3.SIDE_LABEL[o["side"]]}
            for f in scene["floors"] for o in f["openings"] if room is None or room["id"] in (o["room_id"], o.get("other_room_id"))]
    return {"settings": scene["settings"], "count": len(rows), "openings": rows,
            "note": "Las puertas con inferred=true son supuestas: aparecen entre dos habitaciones que se tocan mientras esa pared no tenga un hueco real."}


def t_plan_openings(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    action = _arg(a, "action", str, "list") or "list"
    if action == "list":
        return _openings_out(ctx, _resolve_room(ctx, a["room"]) if _arg(a, "room", str, "") else None)
    if action == "settings":
        values = {k: a[k] for k in ("wall_height_cm", "infer_doors") if a.get(k) is not None}
        if not values:
            raise ToolError("invalid", "Indica wall_height_cm o infer_doors.")
        if ctx.save_settings is None:
            raise ToolError("invalid", "Este servidor no guarda ajustes.")
        ctx.save_settings(values)
        return {"ok": True, **_openings_out(ctx)}
    numbers = {k: _arg(a, k, (int, float)) for k in ("offset_cm", "width_cm", "sill_cm", "height_cm")}
    with ctx.store.lock:
        if action == "add":
            room = _resolve_room(ctx, _arg(a, "room", str, required=True))
            side = H3.parse_side(_arg(a, "side", str, required=True))
            if side is None:
                raise ToolError("invalid", "side es n, e, s u o (norte, este, sur, oeste).")
            kind, opening_id = _arg(a, "kind", str, "door") or "door", None
        elif action in ("update", "remove"):
            opening_id = _arg(a, "opening", str, required=True)
            if opening_id.startswith("auto:"):
                raise ToolError("invalid", "Es una puerta supuesta, no está guardada en el plano.",
                                "Añade una puerta o ventana real en esa pared con action=add, o quita todas las supuestas con action=settings, infer_doors=false.")
            room = next((r for r in ctx.store.alive("rooms") if any(o["id"] == opening_id for o in H3.room_openings(r))), None)
            if room is None:
                raise ToolError("not_found", f"No hay ninguna puerta o ventana «{opening_id}».", "Lista las que hay con action=list.")
            current = next(o for o in H3.room_openings(room) if o["id"] == opening_id)
            side = H3.parse_side(a["side"]) if a.get("side") else current["side"]
            kind = _arg(a, "kind", str, "") or current["kind"]
            for key in numbers:
                if numbers[key] is None:
                    numbers[key] = current[key]
        else:
            raise ToolError("invalid", "action: list, add, update, remove o settings.")
        if action == "remove":
            openings = [o for o in H3.room_openings(room) if o["id"] != opening_id]
        else:
            try:
                openings = H3.new_opening(room, kind=kind, side=side, replace_id=opening_id, **numbers)
            except ValueError as exc:
                raise ToolError("invalid", str(exc)) from exc
        saved = ctx.store.put("rooms", {**room, "openings_json": json.dumps(openings, ensure_ascii=False, separators=(",", ":"))})
    changed = None if action == "remove" else next(o for o in openings if o["id"] == (opening_id or openings[-1]["id"]))
    return {"ok": True, "action": action, "room": {"id": saved["id"], "name": saved.get("name")},
            **({"opening": {**changed, "side_label": H3.SIDE_LABEL[changed["side"]]}} if changed else {"removed": opening_id}),
            **_openings_out(ctx, saved)}


# ====================================================================== catalogue
ITEM = S("Object: its id or its name (a unique match).")
LOCATION = S("Room, piece of furniture or box: id, name or full path (e.g. «Dormitorio › Armario › Cajón rojo»).")
TASK = S("Maintenance task: its id, or words of its title and target (a unique match).")
DETAILS_SET = {"type": "object", "description": "Fields to save (only these change): brand, model, serial, purchase_date (YYYY-MM-DD), store, "
               "price, warranty_until (YYYY-MM-DD), warranty_source (manual|kafka), kafka_doc_ids (list, replaces), manual_url, notes, "
               "source_ref and warranty_ref (hoard://app/kind/id references), "
               "consumables (list of {name, spec, qty, last_bought}; replaces).", "additionalProperties": True}

# ====================================================================== Home Assistant
def _ha(ctx: Ctx) -> Any:
    """The gateway, or a clear error when the instance is not configured yet."""
    if ctx.ha is None:
        raise ToolError("not_configured", "Home Assistant no está disponible en este servidor.")
    return ctx.ha


def _ha_call(fn: Callable[[], Any]) -> Any:
    """Run one gateway call and turn its refusal into the tool layer's error."""
    from .homeassistant import HaError
    try:
        return fn()
    except HaError as exc:
        raise ToolError(exc.code, exc.message, exc.hint) from exc


def t_ha_entities(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    domain = _arg(a, "domain", str, "")
    q = _arg(a, "q", str, "")
    limit = _arg(a, "limit", int, 200)
    offset = _arg(a, "offset", int, 0)
    if not 1 <= limit <= 500:
        raise ToolError("invalid", "limit va de 1 a 500.")
    if offset < 0:
        raise ToolError("invalid", "offset no puede ser negativo.")
    return _ha_call(lambda: _ha(ctx).entities(domain=domain, q=q, limit=limit, offset=offset, force=bool(a.get("refresh"))))


def t_ha_state(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    return _ha_call(lambda: _ha(ctx).state(_arg(a, "entity_id", str, required=True)))


def t_ha_call_service(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    data = a.get("data")
    if data is not None and not isinstance(data, dict):
        raise ToolError("invalid", "data es un objeto JSON con los campos del servicio.")
    return _ha_call(lambda: _ha(ctx).call_service(_arg(a, "domain", str, required=True),
                                                  _arg(a, "service", str, required=True), data or {}))


def t_ha_watch(ctx: Ctx, a: dict[str, Any]) -> dict[str, Any]:
    """The rules: list, save, delete, run one now, or read the recent events of the bus."""
    action = _arg(a, "action", str, "list")
    gateway = _ha(ctx)
    if action == "list":
        rules = gateway.list_rules()
        return {"rules": rules, "count": len(rules), "status": gateway.status()}
    if action == "events":
        limit = _arg(a, "limit", int, 20)
        if not 1 <= limit <= 100:
            raise ToolError("invalid", "limit va de 1 a 100.")
        return {"events": gateway.events(limit), "connected": gateway.connected, "last_error": gateway.last_error}
    if action == "save":
        values = {k: a[k] for k in ("name", "entity_id", "from_state", "to_state", "notify_title", "notify_body", "priority",
                                    "service_domain", "service_name", "service_data", "enabled", "cooldown_s") if k in a}
        return {"rule": _ha_call(lambda: gateway.save_rule(values, _arg(a, "rule", str, "")))}
    if action == "delete":
        return _ha_call(lambda: gateway.delete_rule(_arg(a, "rule", str, required=True), bool(a.get("confirm"))))
    if action == "run":
        rule = next((r for r in gateway.list_rules() if r.get("id") == _arg(a, "rule", str, required=True)), None)
        if rule is None:
            raise ToolError("not_found", "Esa regla no existe.")
        return {"ok": True, "ran": gateway.fire(rule, old=str(rule.get("from_state") or ""), new=str(rule.get("to_state") or ""))}
    raise ToolError("invalid", "action es list, save, delete, run o events.")


LINK_HEALTH = "homehoard_link_health"


TOOLS: list[Tool] = [
    Tool("receive_delivery_lines", _d("Receive effective quantities into a room or container.",
         "Returns exact stock references and a repeatable receipt.", "recibir bulto, entrega parcial"),
         _handoff_schema(_obj({"shipment": HREF, "lines": {"type": "array", "items": DELIVERY_LINE},
             "received_at": S("Reception time in ISO 8601"), "place": HREF, "label": S("Package name")},
             ("shipment", "lines", "received_at", "place"))), False, t_receive_delivery),
    Tool("home_reopen_reservation", _d("Reopen a finished reservation with its picked quantities and the stock currently available.",
         synonyms="reabrir reserva, continuar recogida"), _obj({"collection": S("Reservation ID or family address")}, ("collection",)),
         False, lambda ctx, args: t_refresh_reservation(ctx, args, reopen=True)),
    Tool("home_reservation_status", _d("Read the current reservation or list recently finished reservations.",
         "Finished reservations keep their picked quantities, closure date and collection address.",
         "estado y fecha de reserva, reservas terminadas"), _obj({"collection": S("Collection ID or family URI"),
              "limit": I("Number of finished reservations to list")}), True, t_reservation_status),
    Tool("home_reservation_alternatives", _d("Find rooms that improve stock coverage for an active reservation.",
         "Uses the same allocation rules as updating the reservation and does not change it.",
         "buscar material en otras ubicaciones, alternativas para una reserva"),
         _obj({"collection": S("Reservation ID or family address")}, ("collection",)), True, t_reservation_alternatives),
    Tool("home_pick_reservation", _d("Record the quantity picked from one stock allocation in a reservation.",
         "Sets the picked total for the stock item and reservation line.", "anotar material recogido, recoger reserva"),
         _obj({"collection": S("Open reservation collection ID"), "line_index": I("Zero-based line index", minimum=0),
               "item": S("Allocated stock item ID"), "quantity": {"type": "number", "minimum": 0}},
              ("collection", "line_index", "item", "quantity")), False, t_pick_reservation),
    Tool("home_reservation_rooms", _d("List the reserved items still to pick in each room.",
         synonyms="recoger por habitación, material pendiente por lugar"),
         _obj({"collection": S("Reservation ID or family address")}, ("collection",)), True, t_reservation_rooms),
    Tool("home_pick_reserved_stock", _d("Mark current stock allocations in a reservation as picked.",
         "Optionally restrict the action to one room. Keeps earlier picks and leaves the reservation open.",
         "marcar lo reservado como recogido"),
         _obj({"collection": S("Reservation ID or family address"), "room": S("Room ID or family address")}, ("collection",)),
         False, t_pick_reserved_stock),
    Tool("home_consume_reservation", _d("Close a reservation and deduct the material already picked.",
         "Records the exact quantities deducted. Repeat the request ID to recover the result.",
         "descontar material consumido, cerrar recogida y descontar"),
         _obj({"collection": S("Reservation ID or family address"), "request_id": S("Stable request ID")},
              ("collection", "request_id")), False, t_consume_reservation),
    Tool("home_refresh_reservation", _d("Recheck an open reservation and optionally change where it draws stock.",
         "Pass a location reference as place to reassign it, or whole_home to include all rooms in the current home.",
         "actualizar reserva, cambiar ubicación de la reserva, reservar en toda la vivienda"),
         _obj({"collection": S("Reservation ID or family address"), "place": HREF,
               "whole_home": B("Use all rooms in the selected location's home")}, ("collection",)), False, t_refresh_reservation),
    Tool("reserve_inventory", _d("Reserve available stock for a plan and report shortages by line.",
         "Opens as a saved packing list, and releases booked stock when finished.", "reservar material, faltantes"),
         _handoff_schema(_obj({"plan": HREF, "parts": {"type": "array", "items": RESERVATION_PART},
             "location": HREF, "label": S("Packing list name")}, ("plan", "parts", "location"))), False, t_reserve_inventory),
    Tool("home_purchase_choices", _d("Find a ledger movement or shared project for purchase reconciliation.",
         synonyms="buscar movimiento, elegir proyecto"), _obj({"kind": S("Choice type", enum=["movement", "project"]),
         "query": S("Search text")}, ("kind",)), True, t_purchase_choices),
    Tool("home_purchase_balance", _d("Read a transaction's already matched and remaining amounts from the ledger.",
         synonyms="saldo pendiente de conciliar, importe disponible del movimiento"),
         _obj({"movement": S("Ledger transaction ID or family address")}, ("movement",)), True, t_purchase_balance),
    Tool("home_purchase_documents", _d("Find supporting documents in central memory or resolve the selected document's revision.",
         "Search by title or keywords, then resolve one address before attaching it to a purchase reconciliation.",
         "buscar justificante, adjuntar factura, resolver documento"),
         _obj({"action": S("Operation", enum=["search", "resolve"]), "query": S("Document title or keywords"),
               "uri": S("Document family address"), "scope": {"type": "object"}}), True, t_purchase_documents),
    Tool("home_reconcile_purchase", _d("Send a purchase from a stock item or a delivery and save the ledger receipt.",
         synonyms="conciliar compra, asociar pago"), _handoff_schema(_obj({
             "lines": {"type": "array", "items": PURCHASE_LINE}, "document": HREF, "movement": HREF,
             "currency": S("ISO 4217 currency")}, ("lines", "movement", "currency"))), False, t_reconcile_purchase),
    Tool("home_purchase_reconciliations", _d("Read reconciliation receipts and movement links for a stock item or delivery.",
         synonyms="compras conciliadas, abrir movimiento"), _obj({"item": S("Home item ID"), "receipt": S("Delivery receipt ID")}),
         True, t_purchase_reconciliations),
    Tool("family_delivery_get", _d("Look up the committed receipt for a family request.",
         synonyms="justificante, entrega anterior"), _obj({"request_id": S("Family request ID")}, ("request_id",)),
         True, t_family_delivery_get),
    Tool("home_stock_locations", _d("Find each stock record of the same material and unit, optionally on the 3D plan.",
         "With map3d, totals include off-plan records. Each point has a camera link. A null point means outside the "
         "open home. Automatic placements are approximate. Null totals mean incomplete quantities.",
         synonyms="existencias por ubicación, sitios del mismo material, mapa de existencias en 3D"),
         _obj({"item": S("Item ID or name"), "map3d": B("Include stock totals and positions on the open house plan.")}, ("item",)),
         True, t_stock_locations),
    Tool("home_transfer_stock", _d("Move part of the stock to another room or container.",
         "Keep the source record. A repeat with the same request ID returns the same committed references.",
         "trasladar una cantidad, repartir existencias"), _obj({"item": S("Source item ID"), "location": S("Destination location ID or name"),
             "quantity": HQUANTITY, "request_id": S("Stable operation ID")}, ("item", "location", "quantity", "request_id")),
         False, t_transfer_stock),
    Tool("home_publish_delivery_location", _d("Publish a named room or container as a family delivery destination.",
         synonyms="publicar ubicación para entregas, compartir destino"), _obj({"location": S("Room or container ID or name"),
             "scope": _obj({"sphere": S("Sphere"), "project": S("Project ID"), "world": S("World ID")}, ("sphere",))}, ("location",)),
         False, t_publish_delivery_location),
    Tool("home_correct_delivery_quantity", _d("Correct a receipt line and apply the difference to its stock record.",
         "Keep the original family receipt. Retry with the same request ID to get the same adjustment result.",
         "corregir recepción, corregir cantidad recibida"), _obj({"receipt": S("Receipt ID"),
             "line_index": I("Zero-based line index from home_deliveries", minimum=0),
             "quantity": {"type": "number", "minimum": 0}, "request_id": S("Stable operation ID")},
             ("receipt", "line_index", "quantity", "request_id")), False, t_correct_delivery_quantity),
    Tool("home_delivery_transport", _d("Find the carrier package associated with the original shipment receipt.",
         synonyms="transporte del bulto, abrir paquete"), _obj({"receipt": S("Home inventory receipt ID")}, ("receipt",)),
         True, t_delivery_transport),
    Tool("home_deliveries", _d("List received packages and the stock items created or updated by each line.",
         synonyms="bultos recibidos, recepciones"), _obj({"receipt": S("Receipt ID"), "item": S("Home item ID"),
             "location": S("Original destination room or container ID"), "q": S("Words in the package, destination or item names"),
             "offset": I("Matching rows to skip"), "limit": I("Maximum matching rows to return")}),
         True, t_deliveries),
    Tool(LINK_HEALTH, _d("Check the HTTP tool connection. Comprobar la conexión HTTP de herramientas.",
                         synonyms="sonda HTTP, salud del enlace"),
         _obj({}), True, lambda ctx, args: {"ok": True, "app": APP_ID, "version": VERSION}),
    Tool("home_find_item", _d("Find household objects by name, tag or location and give the full path. ¿Dónde está…? Buscar objeto.",
                              "Accepts Spanish questions and small spelling errors. If there is no match, say so; never invent a location. "
                              "exported_at is the time of the last change to the home on this computer.",
                              "¿dónde está…?, ¿dónde guardé…?, ¿dónde tengo…?, busca, encuentra, material eléctrico"),
         _obj({"query": S("What to look for, e.g. «linterna Philips»."), "limit": I("1–20", minimum=1, maximum=20)}, ("query",)), True, t_find),
    Tool("home_inventory_status", _d("Whether this computer holds the home, item count, last change, maintenance due. Estado del inventario.",
                                     synonyms="cuántos objetos tengo, está al día, estado de HomeHoard"), _obj({}), True, t_status),
    Tool("home_list_location", _d("List everything in a room, piece of furniture or box, nested included. ¿Qué hay en…? Contenido.",
                                  "Use a name, full path or id. If names are ambiguous, ask which one. Paginate with offset and limit; total_items is the full count.",
                                  "¿qué hay en la caja roja?, contenido del trastero, lista lo que hay en"),
         _obj({"location": LOCATION, "offset": I("Start at", minimum=0), "limit": I("1–100", minimum=1, maximum=100)}, ("location",)), True, t_list_location),
    Tool("home_check_list", _d("Check a packing list against current stock, with shortages and locations. Preparar equipo o un kit.",
                               "Pass one saved kit ID/name with kit, 1–50 saved kit IDs/names with kits, or 1–100 {item_id, quantity} entries with requests using IDs from home_find_item or home_list_location. Use exactly one source. "
                               "kits sums requirements before checking the shared stock and returns contributing kits per object; a resolved kit is counted once even if referenced by ID and name. "
                               "Repeated IDs are summed in first-seen order. Returns requested/available/to_pack/missing per object and inventory_version. "
                               "Unknown or deleted IDs and invalid stored stock have null quantities, totals_complete=false and ready=false; never infer zero stock. "
                               "Read only: nothing is reserved, moved or deducted. A repeated call checks the current inventory again.",
                               "packing list, preparar mochila, qué me falta, lista de equipo, preparar kit, comprobar cantidades"),
         _obj({"kit": S("Saved kit ID or exact unique name; use instead of requests or kits."),
               "kits": {"type": "array", "minItems": 1, "maxItems": 50, "items": S("Saved kit ID or exact unique name.")},
               "requests": {"type": "array", "minItems": 1, "maxItems": 100,
                             "items": _obj({"item_id": S("Exact object ID from inventory search."),
                                            "quantity": I("Requested units, a positive integer.", minimum=1)}, ("item_id", "quantity"))}},
              ()), True, t_check_list),
    Tool("home_kits", _d("Save and reuse packing kits; list, read, update or delete their definitions. Guardar listas de equipo.",
                         "action=list (default, optional q/offset/limit), get(kit), save(name,requests,kit optional,notes optional), delete(kit,confirm=true). "
                         "list searches every saved kit by all words in name/notes, ignoring case and accents; default limit50, maximum50, offset0. "
                         "Returns total matches, all_total saved kits and has_more; follow pages to reach kits beyond the first50. "
                         "save replaces the full list. Repeated saves of the same name reuse its ID; identical saves change nothing. "
                         "Duplicate item IDs are summed. Stock and item locations are unchanged. Check a saved kit with home_check_list(kit). "
                         "Definitions are backed up and synced; this is not a reservation or saved packing progress.",
                         "saved kits, reusable checklist, packing template, guardar kit, listas reutilizables, mochila, equipo de viaje"),
         _obj({"action": S("Operation", enum=["list", "get", "save", "delete"]), "exact": B("Resolve kit by its id only when reading a saved address"), "kit": S("Kit ID or unique name"),
               "name": S("Kit name, up to 160 characters"), "notes": S("Optional notes"), "confirm": B("Confirm delete"),
               "q": S("List: all search words in name/notes, accent-insensitive, up to 200 characters", maxLength=200),
               "offset": I("List: number of matches to skip", minimum=0), "limit": I("List: page size, default50", minimum=1, maximum=50),
               "requests": {"type": "array", "minItems": 1, "maxItems": 100,
                            "items": _obj({"item_id": S("Inventory object ID"), "quantity": I("Required units", minimum=1)}, ("item_id", "quantity"))}}),
         False, t_kits),
    Tool("home_packing_progress", _d("Save, list and resume independent packing checklists.",
                                      "Each collection keeps its requested and collected quantities and checks current stock on resume. Omitting collection uses the original active checklist.",
                                      "reanudar recogida, packing progress, checklist"),
         _obj({"action": S("Operation", enum=["list", "get", "save", "clear"]), "collection": S("Collection ID"), "name": S("Checklist name"),
               "requests": {"type": "array", "items": _obj({"item_id": S("Item ID"), "quantity": I("Requested units")}, ("item_id", "quantity"))},
               "collected": {"type": "object", "additionalProperties": I("Collected units")}}), False, t_packing_progress),
    Tool("home_add_item", _d("Add an object to a room or furniture (path, name or id), with quantity and tags. Guardar objeto nuevo.",
                             "Returns the new object with its full path. If the place is ambiguous nothing is written.",
                             "apunta que tengo, guarda en, añade al inventario, he metido en"),
         _obj({"name": S("Object name."), "location": LOCATION, "quantity": I("Units (default 1).", minimum=0), "note": S("Free text."),
               "tags": {"type": "array", "items": {"type": "string"}, "description": "Tag names; new ones are created."}, "favorite": B("Mark as favorite.")},
              ("name", "location")), False, t_add_item),
    Tool("home_purchase_inbox", _d("List items waiting to be put away after purchase.",
                                    "Returns the intake room and item addresses. Move items by ID with home_move_items.",
                                    "compras por colocar, objetos pendientes de guardar, purchase inbox"),
         _obj({}), True, t_purchase_inbox),
    Tool("item_add_from_purchase", _d("File something that was bought: name, price, shop, date, warranty paper, origin. Registrar una compra.",
                                      "Called by the other Hoards when a purchase arrives. Without room/place it goes to the «Por colocar» room; a place that "
                                      "does not resolve does too (see warning). Idempotent by source_ref and name. Returns the object id and its link.",
                                      "he comprado, guarda lo que compré, alta desde la compra, añade a casa lo que llegó"),
         _obj({"name": S("What was bought."), "source_ref": S("Where it comes from: hoard://app/kind/id (e.g. hoard://hub/purchase/12)."),
               "price": N("Price paid.", minimum=0), "merchant": S("Shop."), "date": S("Purchase date " + DATE + "."),
               "room": S("Room (id, name or path)."), "place": S("Furniture or box in that room (name or path)."),
               "warranty_ref": S("The warranty paper: hoard://kafka/document/<id>.")}, ("name",)), False, t_item_add_from_purchase),
    Tool("home_loans", _d("Record loans and partial returns, or list open or returned inventory loans.",
                           "Use lend with an item and borrower, return or reschedule with a loan ID, or list with an optional item. Open loans with a due date appear in the family agenda.",
                           "préstamo, devolución, unidades prestadas, borrowed items"),
         _obj({"action": S("Operation", enum=["list", "lend", "return", "availability", "reschedule"]), "item": ITEM,
               "loan": S("Loan ID for a return or optional idempotency ID for a new loan"),
               "borrower": S("Borrower"), "contact": S("Optional linked contact ID"), "quantity": I("Units", minimum=1), "due": S("Optional due date, YYYY-MM-DD"),
               "history": B("Include closed loans"), "operation": S("Optional ID for a retried return")}), False, t_loans),
    Tool("home_reservation_restock", _d("Read a reservation's shortages, expected quantities and linked purchase orders.",
         synonyms="pedir material de una reserva, faltantes en camino"), _obj({"collection": S("Reservation ID or family address")}, ("collection",)),
         True, t_reservation_restock),
    Tool("home_track_restock", _d("Send selected inventory shortages to a family purchase tracker.",
         "Start with a project and item IDs or with a reservation and its shortage line IDs. Pass a currency and label for either. Retry with only the original request ID.",
         "seguir compra, enviar faltantes, pedido de reposición"), _obj({"request_id": S("Stable request ID"),
             "items": {"type": "array", "items": S("Inventory item ID or a line ID from home_reservation_restock")}, "project": HREF,
             "collection": S("Reservation ID or family address"),
             "scope": {"type": "object"}, "currency": S("ISO 4217 currency"), "order_ref": S("Order label"),
             "uncovered_only": B("Send only shortages without confirmed order coverage")}, ("request_id",)),
         False, t_track_restock),
    Tool("home_restock_to_shopping", _d("Send inventory shortages to the kitchen shopping list.",
         "Pass item IDs to send only those shortages; without items every current shortage is sent. Each result line returns the shopping-line address. Repeating it never duplicates lines.",
         "enviar faltantes a la lista de la compra, apuntar para comprar"),
         _obj({"items": {"type": "array", "items": S("Inventory item ID")}}), False, t_restock_to_shopping),
    Tool("home_restock_source_receipts", _d("Find purchase receipts already recorded by the shipment tracker and still to be added to inventory.",
         synonyms="bultos registrados, traer recepción"), _obj({"order": S("Home replenishment order ID")}, ("order",)),
         True, t_restock_source_receipts),
    Tool("home_receive_restock_batch", _d("Receive all previously recorded packages for a tracked purchase into one location.",
         "Returns an outcome and receipt reference for each package. Reuse the same destination to retry the transfers.",
         "recibir todos los bultos registrados, incorporar recepción conjunta"),
         _obj({"order": S("Home replenishment order ID"), "place": HREF}, ("order", "place")), False, t_receive_restock_batch),
    Tool("home_receive_restock_order", _d("Record shipment quantities against a tracked purchase and add them to a Home location.",
         "Start with an order ID and destination. Pass the original shipment receipt ID or quantities for a new receipt. Retry with only the original request ID.",
         "recibir pedido, recepción parcial, guardar paquete"), _obj({"request_id": S("Stable request ID"),
             "order": S("Home replenishment order ID"), "receipt": S("Existing receipt ID from home_restock_source_receipts"),
             "place": HREF, "lines": {"type": "array", "items": _obj({
                 "line_id": S("Original purchase line ID"), "quantity": {"type": "number"}}, ("line_id", "quantity"))}}, ("request_id",)),
         False, t_receive_restock_order),
    Tool("home_restock_orders", _d("List purchase tracking results and local receipt totals for each replenishment line.",
         synonyms="pedidos de reposición, seguimiento de compra"), _obj({"order": S("Home replenishment order ID"),
             "collection": S("Filter by reservation ID or family address")}),
         True, t_restock_orders),
    Tool("home_stock_overview", _d("Read current stock shortages, the latest receipt and waiting purchase transfers.",
         synonyms="resumen de existencias, faltantes y recepciones"), _obj({}), True, t_stock_overview),
    Tool("home_restock", _d("Find inventory shortages and set minimum available stock.",
                             "Use list for the household shortages, or set a minimum for an item. Zero turns off its reminder.",
                             "reponer, existencias mínimas, restock, reorder level"),
         _obj({"action": S("Operation", enum=["list", "set"]), "item": ITEM, "minimum": I("Minimum units", minimum=0)}), False, t_restock),
    Tool("home_publish_appliance", _d("Publish an appliance and links to its papers in central memory.",
                                      "Uses the current name, brand and model plus the linked documents. Can be run again after an edit.",
                                      "publicar aparato, memoria central, appliance memory"),
         _obj({"item": ITEM}, ("item",)), False, t_publish_appliance),
    Tool("home_memory_documents", _d("Find papers in central memory and attach them to an inventory item.",
                                       "Search by item name or your own query. Attach a result by URI, optionally as the warranty paper.",
                                       "vincular manual, documento, memoria central, warranty paper"),
         _obj({"action": S("Operation", enum=["search", "attach"]), "item": ITEM, "query": S("Search text"),
               "uri": S("Document URI"), "warranty": B("Use as the warranty paper")}, ("item",)), False, t_memory_documents),
    Tool("home_loan_contact", _d("Find a contact and send a loan return commitment to their record.",
                                 "Search contacts; publish for a loan ID; close the linked commitment after recording the full return.",
                                 "contacto de préstamo, compromiso de devolución, loan commitment"),
         _obj({"action": S("Operation", enum=["search", "publish", "close"]), "query": S("Contact name"), "loan": S("Loan ID")}), False, t_loan_contact),
    Tool("home_stocktake", _d("Review and reconcile available stock in a room or nested container.",
                              "Lists all items with available and lent units. Pass counts keyed by item ID to set physically counted units.",
                              "recuento de existencias, revisar inventario, count stock"),
         _obj({"location": LOCATION, "counts": {"type": "object", "additionalProperties": {"type": "number", "description": "Physically counted quantity", "minimum": 0}}},
              ("location",)), False, t_stocktake),
    Tool("home_saved_searches", _d("Keep reusable inventory searches and their direct addresses.",
                                   "Save a search by name with its text, tag IDs and optional location. List, get or remove saved searches by ID.",
                                   "búsquedas guardadas, filtros, saved inventory searches"),
         _obj({"action": S("Operation", enum=["list", "get", "save", "remove"]), "search": S("Saved search ID"),
               "name": S("Search name"), "query": S("Search text"), "scope": LOCATION,
               "tags": {"type": "array", "items": S("Tag ID")}}), False, t_saved_searches),
    Tool("home_update_item", _d("Change an object: name, quantity, note, place, tags, favorite. Editar un objeto del inventario.",
                                "Only the fields given change; tags replace the object's tags. Returns the new state.",
                                "cambia el nombre, ahora tengo 3, quita la etiqueta, marca como favorito"),
         _obj({"item": ITEM, "name": S("New name."), "quantity": I("Units.", minimum=0), "note": S("Free text (empty clears it)."), "location": LOCATION,
               "tags": {"type": "array", "items": {"type": "string"}}, "favorite": B("Favorite or not.")}, ("item",)), False, t_update_item),
    Tool("home_move_item", _d("Move an object to another room, piece of furniture or box. Mover o guardar un objeto en otro sitio.",
                              "Returns where it was and where it is now.",
                              "guarda la linterna en el cajón rojo, mueve, pon en, cambia de sitio, lo he llevado a"),
         _obj({"item": ITEM, "location": LOCATION}, ("item", "location")), False, t_move_item),
    Tool("home_move_items", _d("Move multiple inventory objects to one destination.",
                                "Accepts exact item IDs. Saves the changes together and returns any missing item IDs.",
                                "mover varios objetos, batch inventory move"),
         _obj({"items": {"type": "array", "items": S("Item ID")}, "location": LOCATION}, ("items", "location")), False, t_move_items),
    Tool("home_warranties", _d("List recorded warranties by expiry date and location. Garantías que caducan o ya vencidas.",
           "Uses local appliance-card dates only; does not query Kafka or infer a legal warranty period. expiring includes today through days ahead. Unknown dates are counted separately; pagination uses next_offset.",
           "garantías, caducan, vencen, aparatos, warranty expiry, warranty overview"),
         _obj({"days": I("Days ahead, inclusive (0–3650).", minimum=0, maximum=3650),
               "status": S("expiring (default), expired, active, unknown or all.", enum=["expiring","expired","active","unknown","all"]),
               "as_of": S("Reference date YYYY-MM-DD; omit for today."),
               "location": S("Optional room or furniture ID/name/path; includes nested contents."),
               "offset": I("Pagination offset.", minimum=0), "limit": I("Page size (1–100).", minimum=1, maximum=100)}), True, t_warranties),
    Tool("home_item_details", _d("Get or fill an appliance's card: brand, model, serial, purchase, warranty, parts. Ficha del aparato.",
                                 "Without set it reads the card; with set it saves those fields and returns the card. Warranty dates come from the "
                                 "user or from Kafka (warranty_source).",
                                 "modelo de la lavadora, número de serie, cuándo la compré, qué filtro lleva, pilas del mando, ficha"),
         _obj({"item": ITEM, "set": DETAILS_SET}, ("item",)), False, t_item_details),
    Tool("home_item_papers", _d("Papers linked to an object in Kafka (invoice, warranty, manual) and warranty status. ¿Está en garantía?",
                                "Reads Kafka's Hoard through the hub; says why when it is not available. The warranty comes from the card or from "
                                "Kafka's warranty deadlines, with their basis and citation.",
                                "¿está en garantía la lavadora?, factura del frigorífico, papeles de, hasta cuándo dura la garantía"),
         _obj({"item": ITEM}, ("item",)), True, t_item_papers),
    Tool("home_manual_search", _d("Search inside the manuals linked to an appliance, with page citations. Buscar en el manual.",
                                  "Searches only the object's linked manuals in Kafka (all its papers when none is a manual). Quote only the snippets "
                                  "and cite them as [d_id · p. N].",
                                  "qué significa el error E21, cómo se limpia el filtro, dice el manual, instrucciones de"),
         _obj({"item": ITEM, "query": S("What to look for in the manual."), "limit": I("1–20", minimum=1, maximum=20)}, ("item", "query")), True, t_manual_search),
    Tool("maintenance_list", _d("Maintenance tasks: overdue, due this month, upcoming, per item or room. ¿Cuándo toca…? Mantenimiento.",
                                "filter: all, overdue, month (overdue + rest of this month), due (within days), upcoming. Each task says its basis: "
                                "law (with its norm), maker or advice.",
                                "¿cuándo toca revisar la caldera?, qué mantenimiento tengo pendiente, tareas de la casa, revisiones"),
         _obj({"filter": S("all | overdue | month | due | upcoming"), "days": I("For due: how many days ahead.", minimum=1, maximum=3650),
               "target": S("Only tasks of this object, room or home (name or id).")}), True, t_maint_list),
    Tool("maintenance_add", _d("Add a maintenance task from a template or custom (interval, legal basis). Añadir mantenimiento.",
                               "target_kind item|container|room|home and target (name, path or id). From a template the interval, basis and norm "
                               "come from it. last_done (YYYY-MM-DD) sets the last time; next_due fixes the date by hand.",
                               "recuérdame revisar la caldera, añade mantenimiento, cada 3 meses limpiar, purgar radiadores"),
         _obj({"template_id": S("Template id from maintenance_templates."), "target_kind": S("item | container | room | home"),
               "target": S("Object, furniture, room or home: id, name or path."), "title": S("Title (default: the template's)."),
               "every_days": I("Interval in days.", minimum=1), "every_months": I("Interval in months.", minimum=1),
               "anchor_month": I("Month 1–12 it should fall in (e.g. 10 for October).", minimum=1, maximum=12),
               "last_done": S(DATE), "next_due": S(DATE + " fixed by hand."), "basis": S("law | maker | advice"),
               "legal_ref": S("The norm for a legal task."), "notes": S("Notes.")}), False, t_maint_add),
    Tool("maintenance_done", _d("Mark a maintenance task done (note, cost, who); computes the next date. Marcar mantenimiento hecho.",
                                "Adds a log entry and moves the next date; the Kafka reminder moves with it.",
                                "ya he revisado la caldera, hecho, he limpiado el filtro, apunta que se hizo"),
         _obj({"task": TASK, "done_at": S(DATE + " (default today)."), "note": S("Note."), "cost": N("Cost in euros.", minimum=0),
               "who": S("Who did it (company or person).")}, ("task",)), False, t_maint_done),
    Tool("maintenance_update", _d("Change a maintenance task: title, interval, month, next date, notes, basis, pause. Editar mantenimiento.",
                                  "next_due fixes the date by hand (empty string returns to the computed date).",
                                  "cambia la frecuencia, aplaza, pausa, cada 6 meses, la próxima es el"),
         _obj({"task": TASK, "title": S("Title."), "every_days": I("Days.", minimum=1), "every_months": I("Months.", minimum=1),
               "anchor_month": {"type": ["integer", "null"], "minimum": 1, "maximum": 12, "description": "Month 1–12 or null."},
               "next_due": S(DATE + " or empty."), "last_done": S(DATE), "notes": S("Notes."), "basis": S("law | maker | advice"),
               "legal_ref": S("Norm."), "paused": B("Pause (no reminders).")}, ("task",)), False, t_maint_update),
    Tool("maintenance_delete", _d("Delete a maintenance task (confirm=true); its Kafka reminder is closed. Borrar mantenimiento.",
                                  synonyms="quita la tarea, ya no tengo, elimina el recordatorio"),
         _obj({"task": TASK, "confirm": B("Required.")}, ("task",)), False, t_maint_delete, destructive=True),
    Tool("maintenance_templates", _d("Maintenance templates with legal basis or advice; suggestions for an object. Plantillas de mantenimiento.",
                                     "Legal ones state their norm (RITE IT 3.3, RD 919/2006 ITC-ICG 07); the rest are advice. item or text sorts the "
                                     "suggestions first.",
                                     "qué mantenimiento necesita, cada cuánto se revisa, es obligatorio revisar"),
         _obj({"item": ITEM, "text": S("Words such as «caldera» or «baño».")}), True, t_maint_templates),
    Tool("home_3d_scene", _d("The house in 3D built from the 2D plan: rooms, walls, doors, furniture, objects. Casa en 3D.",
                             "Nothing is drawn again: room rectangles become floors and walls with height, the furniture of the plan becomes boxes, "
                             "each object gets a spot in its room or on its furniture, and overdue maintenance is flagged. Returns a summary (sizes in "
                             "metres, counts, openings, what is due, warnings, url of the 3D view); detail=true adds the full geometry.",
                             "generar el 3D, levantar el plano, vista 3D, maqueta de la casa, casa en tres dimensiones, muros"),
         _obj({"detail": B("Include the full geometry (walls as boxes, positions)."), "home": S("Home id or name when there are several.")}), True, t_3d_scene),
    Tool("home_3d_locate", _d("Where an object is inside the 3D house, with the camera to look at it and a link. Localizar en 3D.",
                              "Same search as home_find_item (Spanish questions, small spelling errors) or an object id. Each match says its room, "
                              "furniture and floor, its position in metres, an orbit camera and a first-person spot, and url opens the 3D view "
                              "flying to it. If it is not found, say so.",
                              "¿dónde está el taladro?, llévame hasta, enséñame dónde está, localizar en la casa, ver en 3D"),
         _obj({"query": S("What to look for, e.g. «taladro», or an object id."), "limit": I("1–20", minimum=1, maximum=20)}, ("query",)), True, t_3d_locate),
    Tool("home_3d_export", _d("Export the 3D house as GLB or OBJ and optionally file it in Vulcan's Hoard. Exportar la casa GLB.",
                              "format glb (default: metres, Y up, nodes named after rooms, furniture and objects with their ids in extras) or obj "
                              "(millimetres at 1:scale, Z up). Written to data/exports/casa-3d, overwriting the previous export; returns path, size "
                              "and SHA-256. send_to_vulcan=true also files an OBJ at 1:scale in Vulcan's 3D library through the hub and says why "
                              "when Vulcan is not open.",
                              "exportar la casa, GLB, glTF, OBJ, maqueta imprimible, enviar a Vulcan, descargar el modelo 3D"),
         _obj({"format": S("glb | obj", enum=["glb", "obj"]), "include_items": B("Object markers (default: yes in GLB, no in OBJ)."),
               "scale": {"type": "number", "minimum": 1, "maximum": 1000, "description": "OBJ and Vulcan: 1:scale (default 100)."},
               "send_to_vulcan": B("Also file it in Vulcan's Hoard."), "home": S("Home id or name when there are several.")}), False, t_3d_export),
    Tool("home_plan_openings", _d("Doors and windows of the plan and the wall height: list, add, update, remove. Puertas y ventanas.",
                                  "action=list (default; room optional), add(room, side n|e|s|o, kind door|window, offset_cm from the west or north "
                                  "end of that wall, default centred, width_cm, sill_cm, height_cm), update(opening, fields), remove(opening), "
                                  "settings(wall_height_cm 200–400, infer_doors). Openings are stored on the room; plans saved earlier keep working. "
                                  "A door between two rooms is stored once. inferred=true marks supposed doors, which are not stored.",
                                  "añadir puerta, poner ventana, quitar puerta, altura de los muros, huecos del plano, techo"),
         _obj({"action": S("Operation", enum=["list", "add", "update", "remove", "settings"]), "room": S("Room: id, name or path."),
               "side": S("Wall of the room: n, e, s, o (norte, este, sur, oeste)."), "kind": S("door | window", enum=["door", "window"]),
               "opening": S("Opening id (update, remove)."),
               "offset_cm": {"type": "number", "minimum": 0, "description": "From the west end (n, s walls) or the north end (e, o walls)."},
               "width_cm": {"type": "number", "minimum": 30}, "sill_cm": {"type": "number", "minimum": 0}, "height_cm": {"type": "number", "minimum": 30},
               "wall_height_cm": I("Wall height, 200–400.", minimum=200, maximum=400), "infer_doors": B("Supposed doors between rooms that touch.")}),
         False, t_plan_openings),
    Tool("ha_list_entities", _d("List the entities of Home Assistant with their state. Listar dispositivos y estados de Home Assistant.",
                                "Filters by domain (light, switch, sensor, climate, binary_sensor…) and by text in the id or the name, accent-insensitive. "
                                "Paginate with offset and limit; total is the full count. States come from the instance's REST API.",
                                "qué luces hay, estado de los sensores, entidades de casa, dispositivos conectados, temperatura del salón"),
         _obj({"domain": S("Only this domain, e.g. light."), "q": S("Text in the entity id or its name."),
               "limit": I("Page size, 1–500 (default 200).", minimum=1, maximum=500), "offset": I("Entities to skip.", minimum=0),
               "refresh": B("Read the instance again instead of the few-seconds cache.")}), True, t_ha_entities),
    Tool("ha_get_state", _d("Read one entity of Home Assistant: state, unit and attributes. Estado de un dispositivo.",
                            "Needs the exact entity_id (light.salon). Says plainly when the instance is not configured or does not answer.",
                            "cómo está la caldera, qué marca el termómetro, está encendida la luz, estado de"),
         _obj({"entity_id": S("Exact entity id, e.g. sensor.salon_temperature.")}, ("entity_id",)), True, t_ha_state),
    Tool("ha_call_service", _d("Call a Home Assistant service: turn a light on, set the climate, run a script. Encender, apagar, actuar.",
                               "domain and service as Home Assistant names them (light/turn_on, climate/set_temperature, script/…); data carries the "
                               "service fields (entity_id, brightness, temperature…). Returns the entities the instance reports as changed.",
                               "enciende la luz del salón, apaga el aire, pon la calefacción a 21, ejecuta una escena, abre la persiana"),
         _obj({"domain": S("Service domain, e.g. light."), "service": S("Service name, e.g. turn_on."),
               "data": {"type": "object", "description": "Service fields: entity_id, brightness, temperature…", "additionalProperties": True}},
              ("domain", "service")), False, t_ha_call_service),
    Tool("ha_watch", _d("Rules «when X changes to Y, notify or call Z» on Home Assistant's event bus. Avisar cuando algo cambie.",
                        "action=list (default) shows the rules and the bus status; save creates or updates one (rule=id to update); delete needs confirm=true; "
                        "run fires one now; events shows the last state changes the bus delivered. entity_id accepts a wildcard suffix (light.*). "
                        "A rule notifies through the family's notifications (notify_title/notify_body/priority) and/or calls a service "
                        "(service_domain/service_name/service_data). cooldown_s avoids repeats. The bus is read over WebSocket while the server runs.",
                        "avísame si se abre la puerta, cuando la temperatura pase de 25, reglas de casa, automatizar, escuchar cambios"),
         _obj({"action": S("Operation", enum=["list", "save", "delete", "run", "events"]), "rule": S("Rule id (update, delete, run)."),
               "name": S("Rule name."), "entity_id": S("Entity watched; light.* watches the whole domain."),
               "from_state": S("Only when it comes from this state."), "to_state": S("Only when it changes to this state."),
               "notify_title": S("Notification title; empty means no notification."), "notify_body": S("Notification body."),
               "priority": S("low | normal | high | urgent", enum=["low", "normal", "high", "urgent"]),
               "service_domain": S("Service to call, e.g. light."), "service_name": S("Service name, e.g. turn_on."),
               "service_data": {"type": "object", "description": "Fields for that service.", "additionalProperties": True},
               "enabled": B("Rule on or off."), "cooldown_s": I("Minimum seconds between two firings.", minimum=0),
               "confirm": B("Confirm delete."), "limit": I("Events to show, 1–100.", minimum=1, maximum=100)}),
         False, t_ha_watch),
    Tool("maintenance_undo", _d("Take back the last time a maintenance task was marked as done. Deshacer un «hecho».",
                                "Removes that entry of its history and puts the dates back as they were.", "me he equivocado, no estaba hecho, desmarcar"),
         _obj({"task": TASK}, ("task",)), False, t_maint_undo),
]
from .intake import INTAKE_TOOLS  # noqa: E402 - built on the functions above

TOOLS += INTAKE_TOOLS
from .labels import LABEL_TOOLS  # noqa: E402 - labels, phone page, faults and printable parts build on everything above

TOOLS += LABEL_TOOLS
from .filament import FILAMENT_TOOLS  # noqa: E402 - spools, counted in grams

TOOLS += FILAMENT_TOOLS
from .photo_look import PHOTO_TOOLS  # noqa: E402 - what a place holds, from photos of it

TOOLS += PHOTO_TOOLS
from .collecting import catalog as _collecting  # noqa: E402 - the collections
from .collecting.desk import inside as _collecting_inside, kept as _collecting_kept  # noqa: E402

TOOLS += _collecting.TOOLS
INSTRUCTIONS += _collecting.INSTRUCTIONS
TOOLS_BY_NAME = {t.name: t for t in TOOLS}
assert len(TOOLS_BY_NAME) == len(TOOLS)


def catalog() -> list[dict[str, Any]]:
    return [{"name": t.name, "description": t.description, "inputSchema": t.schema,
             "annotations": {"readOnlyHint": t.read_only, "destructiveHint": t.destructive, "idempotentHint": t.read_only, "openWorldHint": False}}
            for t in TOOLS]


def call(ctx: Ctx, name: str, arguments: Optional[dict[str, Any]]) -> dict[str, Any]:
    tool = TOOLS_BY_NAME.get(name)
    if tool is None:
        raise ToolError("unknown_tool", f"Unknown tool: {name}", "List them with GET /api/agent/tools.")
    if arguments is not None and not isinstance(arguments, dict):
        raise ToolError("invalid", "arguments must be an object.")
    args = dict(arguments or {})
    allowed = set(tool.schema.get("properties", {}))
    extra = sorted(set(args) - allowed)
    if extra:
        raise ToolError("invalid", f"Unknown arguments: {', '.join(extra)}.", "Allowed: " + ", ".join(sorted(allowed)))
    if name in ("home_update_item", "home_move_item"):
        with ctx.store.lock:
            return tool.run(ctx, args)
    return tool.run(ctx, args)
