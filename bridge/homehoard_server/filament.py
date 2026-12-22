"""Spools of filament. A spool is a thing of the house like any other, counted in grams: it has its place, its label, its card
and its history. What only a printer cares about (plastic, colour, empty weight) is a row ``spools[<item id>]``.

The app that prints reads the spools, says what each print used and asks for what it lacks. Every use has an id, so the same
print told twice is taken off once."""
from __future__ import annotations

import colorsys
import math
import re
import uuid
from typing import Any, Optional

from . import maintenance as MT
from . import tools as T
from .family_related import address
from .hoard_link import family

PLASTICS = ("PLA", "PETG", "ABS", "ASA", "TPU", "PA", "PC", "PVA", "HIPS", "PP", "PLA-CF", "PETG-CF", "PA-CF", "PCTG", "PVB")
LOW = 100.0                                        # grams of a plastic and colour under which it goes on the shopping list
HEX = re.compile(r"^#?([0-9a-fA-F]{6})(?:[0-9a-fA-F]{2})?$")
FACTS = ("finish", "nozzle_c", "bed_c", "tare_g", "total_g", "min_g", "opened", "dried")


def _colour(value: Any) -> Optional[str]:
    if value in (None, ""):
        return None
    found = HEX.match(str(value).strip())
    if not found:
        raise T.ToolError("invalid", "El color va en hexadecimal: #c62828.")
    return "#" + found[1].lower()


def colour_name(value: Optional[str]) -> str:
    """The colour as it is said when asking for a spool."""
    if not value:
        return ""
    r, g, b = (int(value[i:i + 2], 16) / 255 for i in (1, 3, 5))
    hue, light, vivid = colorsys.rgb_to_hls(r, g, b)
    hue, spread = hue * 360, max(r, g, b) - min(r, g, b)
    if light > 0.93:
        return "blanco"
    if light < 0.12:
        return "negro"
    if spread < 0.09:
        return "gris claro" if light > 0.68 else "gris oscuro" if light < 0.36 else "gris"
    if 12 <= hue < 48 and light < 0.36:
        return "marrón"
    if 20 <= hue < 60 and light > 0.72 and vivid < 0.75:
        return "beis"
    for top, name in ((14, "rojo"), (42, "naranja"), (68, "amarillo"), (165, "verde"), (195, "turquesa"), (255, "azul"), (292, "morado"), (342, "rosa"), (361, "rojo")):
        if hue < top:
            return name if light > 0.25 or name in ("rojo", "naranja", "amarillo") else name + " oscuro"
    return ""


def _grams(value: Any, what: str, top: float = 30_000) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= top or value != value:
        raise T.ToolError("invalid", f"{what} son gramos: un número entre 0 y {top:.0f}.")
    return round(float(value), 1)


def _amount(value: float) -> int | float:
    return int(value) if float(value).is_integer() else round(value, 1)


def _spool_item(ctx: T.Ctx, ident: Any) -> dict[str, Any]:
    item = T._resolve_item(ctx, str(ident or ""))
    if ctx.store.get("spools", item["id"]) is None:
        raise T.ToolError("not_a_spool", f"«{item['name']}» no es un rollo de filamento.")
    return item


def _out(ctx: T.Ctx, row: dict[str, Any], p: dict[str, Any], codes: dict[str, str]) -> Optional[dict[str, Any]]:
    item = p["items"].get(row["id"])
    if item is None:
        return None
    card = ctx.store.get("item_details", item["id"]) or {}
    out = {"id": item["id"], "uri": address("item", item["id"]), "name": item["name"], "material": row["material"], "colour": row.get("colour"), "colour_name": colour_name(row.get("colour")),
           "left_g": float(item.get("quantity") or 0), "location": T._item_path(p, item), "brand": card.get("brand"), "price": card.get("price"), "code": codes.get(item["id"])}
    return {**out, **{k: row.get(k) for k in FACTS}}


def spools(ctx: T.Ctx) -> list[dict[str, Any]]:
    p = T._paths(ctx)
    codes = {r["target_id"]: r["id"] for r in ctx.store.alive("labels") if r.get("kind") == "item" and r.get("target_id")}
    rows = [out for row in ctx.store.alive("spools") if (out := _out(ctx, row, p, codes))]
    return sorted(rows, key=lambda s: (s["material"], s["colour_name"], s["left_g"], s["id"]))


def _save(ctx: T.Ctx, given: dict[str, Any], request_id: str) -> dict[str, Any]:
    if request_id and not given.get("id"):
        same = next((r for r in ctx.store.alive("spools") if r.get("request_id") == request_id), None)
        if same:
            given = {**given, "id": same["id"]}
    item = _spool_item(ctx, given["id"]) if given.get("id") else None
    row = dict(ctx.store.get("spools", item["id"])) if item else {}
    material = str(given.get("material") or row.get("material") or "").strip().upper()
    if not material:
        raise T.ToolError("invalid", "Falta el material del rollo, por ejemplo PLA.")
    if len(material) > 24:
        raise T.ToolError("invalid", "Ese material es demasiado largo.")
    row["material"] = material
    if "colour" in given:
        row["colour"] = _colour(given["colour"])
    for key in ("tare_g", "total_g", "min_g"):
        if given.get(key) is not None:
            row[key] = _grams(given[key], key)
    for key in ("nozzle_c", "bed_c"):
        if given.get(key) is not None:
            row[key] = _grams(given[key], key, 500)
    for key in ("finish", "opened", "dried"):
        if given.get(key) is not None:
            row[key] = str(given[key]).strip()[:80]
    if given.get("weighed_g") is not None:
        left = max(0.0, _grams(given["weighed_g"], "weighed_g") - float(row.get("tare_g") or 220))
    elif given.get("left_g") is not None:
        left = _grams(given["left_g"], "left_g")
    else:
        left = float(item.get("quantity") or 0) if item else float(row.get("total_g") or 1000)
    row.setdefault("total_g", max(1000.0, left))
    shown = " ".join(x for x in (material, colour_name(row.get("colour"))) if x)
    name = str(given.get("name") or "").strip()[:160] or (item["name"] if item else f"Filamento {shown}")
    changes: dict[str, Any] = {"name": name, "quantity": _amount(left), "stock_unit": "g"}
    warning = ""
    if given.get("location") and not (item and given["location"] == T._item_path(T._paths(ctx), item)):
        place, _, warning = T._purchase_place(ctx, "", str(given["location"]).strip()) if not item else (T._place(T._resolve_location(ctx, str(given["location"]))), "", "")
        changes.update(place)
    if item is None:
        if "room_id" not in changes:
            changes.update({"room_id": T._inbox_room(ctx), "container_id": None})
        item = ctx.store.put("items", {"id": str(uuid.uuid4()), "household_id": T._household(ctx), "description": None, "photo_uri": None, "favorite": 0, "created_at": ctx.now_ms(), **changes})
        T._set_tags(ctx, item["id"], ["Filamento"])
        ctx.emit("homehoard.item.created", {"item_id": item["id"], "source_ref": ""})
        if request_id:
            row["request_id"] = request_id
    else:
        item = ctx.store.put("items", {**item, **changes})
    if left > float(row.get("min_g") or LOW):
        row["ordered_at"] = None
    ctx.store.put("spools", {**row, "id": item["id"], "deleted_at": None})
    card = {k: given[k] for k in ("brand", "price", "purchase_date", "store") if given.get(k) not in (None, "")}
    if card:
        T.save_details(ctx, item["id"], card)
    out = next(s for s in spools(ctx) if s["id"] == item["id"])
    return {"ok": True, "spool": out, **({"warning": warning} if warning else {})}


def _order(ctx: T.Ctx, lines: list[dict[str, Any]]) -> Optional[list[dict[str, Any]]]:
    """Whole spools on the shopping list, or None when the list does not answer."""
    raw = (ctx.family_call or family.call)("cookhoard", "shopping_add_lines", {"items": lines}, timeout=25)
    found = (raw.get("result") or {}).get("lines") if isinstance(raw, dict) and raw.get("ok") and isinstance(raw.get("result"), dict) else None
    return [{"name": line["name"], "qty": line["qty"], "status": said.get("status"), "ref": said.get("ref")} for line, said in zip(lines, found)] if found else None


def _line(material: str, colour: Optional[str], count: int = 1, source: str = "") -> dict[str, Any]:
    name = " ".join(x for x in ("Filamento", material, colour_name(colour)) if x)
    return {"name": name, "qty": float(count), "unit": "unit", **({"source": {"uri": source, "title": name}} if source else {})}


def _running_out(ctx: T.Ctx, touched: list[str]) -> list[dict[str, Any]]:
    """What a print has left nearly empty and nothing else at home replaces goes on the shopping list, once."""
    rows, bought = spools(ctx), []
    for ident in touched:
        spool = next((s for s in rows if s["id"] == ident), None)
        row = ctx.store.get("spools", ident) or {}
        if spool is None or row.get("ordered_at"):
            continue
        same = sum(s["left_g"] for s in rows if s["material"] == spool["material"] and s["colour_name"] == spool["colour_name"])
        if same > float(row.get("min_g") or LOW):
            continue
        added = _order(ctx, [_line(spool["material"], spool["colour"], source=spool["uri"])])
        if added:
            ctx.store.put("spools", {**row, "ordered_at": ctx.now_ms()})
            bought += added
    return bought


def t_filament(ctx: T.Ctx, a: dict[str, Any]) -> dict[str, Any]:
    action, request_id = T._arg(a, "action", str, "list"), T._arg(a, "request_id", str, "")[:200]
    if action == "list":
        rows = spools(ctx)
        return {"ok": True, "spools": rows, "total_g": round(sum(s["left_g"] for s in rows), 1)}
    if action == "save":
        with ctx.store.lock:
            return _save(ctx, T._arg(a, "spool", dict, required=True), request_id)
    if action == "finish":
        with ctx.store.lock:
            item = _spool_item(ctx, T._arg(a, "spool", dict, required=True).get("id"))
            now = ctx.now_ms()
            ctx.store.put("spools", {**ctx.store.get("spools", item["id"]), "finished_at": now, "deleted_at": now})
            ctx.store.put("items", {**item, "quantity": 0, "deleted_at": now})
        return {"ok": True, "status": "finished", "name": item["name"]}
    if action == "use":
        uses = T._arg(a, "uses", list, required=True)
        if not request_id:
            raise T.ToolError("invalid", "Falta request_id: así el mismo gasto no se descuenta dos veces.")
        with ctx.store.lock:
            if ctx.store.get("spool_uses", request_id):
                return {"ok": True, "repeated": True, "spools": [], "bought": []}
            wanted = [(_spool_item(ctx, u.get("spool")), _grams(u.get("grams"), "grams")) for u in uses if isinstance(u, dict)]
            if not wanted:
                raise T.ToolError("invalid", "uses es [{spool, grams}].")
            for item, grams in wanted:
                fresh = ctx.store.get("items", item["id"])
                ctx.store.put("items", {**fresh, "quantity": _amount(max(0.0, float(fresh.get("quantity") or 0) - grams))})
            ctx.store.put("spool_uses", {"id": request_id, "uses": [{"spool": item["id"], "grams": grams} for item, grams in wanted], "what": T._arg(a, "what", str, "")[:200],
                                         "ref": T._ref_value("ref", a.get("ref")), "at": a.get("at") if isinstance(a.get("at"), (int, float)) else ctx.clock()})
        touched = [item["id"] for item, _ in wanted]
        return {"ok": True, "spools": [s for s in spools(ctx) if s["id"] in touched], "bought": _running_out(ctx, touched)}
    if action == "order":
        lines = []
        for r in T._arg(a, "lines", list, required=True)[:20]:
            if not isinstance(r, dict) or not str(r.get("material") or "").strip():
                raise T.ToolError("invalid", "lines es [{material, colour, grams}].")
            lines.append(_line(str(r["material"]).strip().upper()[:24], _colour(r.get("colour")), max(1, math.ceil(_grams(r.get("grams") or 0, "grams", 100_000) / 1000)), source="hoard://homehoard/filament/order"))
        added = _order(ctx, lines)
        if not added:
            return {"ok": False, "error": "La lista de la compra no contesta. Abre Cook Hoard desde el Hub y repite.", "reason": "destination_unavailable"}
        return {"ok": True, "lines": added}
    if action == "uses":
        ident = _spool_item(ctx, T._arg(a, "spool", dict, required=True).get("id"))["id"]
        rows = [{"at": r.get("at"), "what": r.get("what"), "ref": r.get("ref"), "grams": sum(u["grams"] for u in r["uses"] if u["spool"] == ident)} for r in ctx.store.alive("spool_uses") if any(u["spool"] == ident for u in r.get("uses") or [])]
        return {"ok": True, "uses": sorted(rows, key=lambda r: -(r["at"] or 0))[:200]}
    raise T.ToolError("invalid", "action: list, save, use, uses, finish u order.")


SPOOL = {"type": "object", "additionalProperties": True, "description": "save: {id? (a known one), material, colour '#rrggbb', left_g or weighed_g (the spool on the scales), total_g?, tare_g? (empty, 220), min_g?, "
                                                                         "name?, brand?, price?, purchase_date?, location?, finish?, nozzle_c?, bed_c?}. finish, uses: {id}."}
FILAMENT_TOOLS = [
    T.Tool("home_filament", T._d("Spools of 3D printing filament: what is left, by plastic and colour, and where. Rollos de filamento.",
                                 "action=list (default); save writes one down or corrects it; use takes off what a print spent (request_id so it counts once) and puts on the shopping list what runs out; "
                                 "uses reads the prints of a spool; finish when it is empty; order asks for more. Each spool is a thing of the house counted in grams.",
                                 "cuánto PLA queda, filamento negro, he comprado un rollo, se ha acabado el rollo, comprar filamento"),
           T._obj({"action": T.S("Operation", enum=["list", "save", "use", "uses", "finish", "order"]), "spool": SPOOL,
                   "uses": {"type": "array", "maxItems": 40, "description": "use: [{spool, grams}]", "items": {"type": "object"}},
                   "lines": {"type": "array", "maxItems": 20, "description": "order: [{material, colour, grams}]", "items": {"type": "object"}},
                   "request_id": T.S("Stable id of the use, or of a new spool."), "what": T.S("use: what was printed."), "ref": T.S("use: address of the print."),
                   "at": {"type": "number", "description": "use: when, in seconds."}}), False, t_filament),
]
