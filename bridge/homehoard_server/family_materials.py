"""What the home holds for the rest of the family: objects, rooms, furniture, maintenance tasks, kits, loans, deliveries and
the house itself, each with a preview of its content and the formats it exports. The contract is the Hub's
``docs/commons/materials.md``; kinds and formats are declared in ``faustus-plugin.json`` (``x-family.materials``)."""
from __future__ import annotations

import asyncio
import csv
import hashlib
import io
import json
from typing import Any, Iterable, Optional
from urllib.parse import parse_qs, quote

from . import APP_ID
from . import maintenance as MT
from . import tools as T
from .collecting import family as CF
from .family_related import address
from .hoard_link import fam_materials as fm

PATHS = (fm.THINGS_PATH, fm.PREVIEW_PATH, fm.ASSET_PATH, fm.MATERIAL_PATH)
KIND_NAMES = {"room": "Habitación", "container": "Mueble o caja"}


def _digest(value: Any) -> str:
    return "r-" + hashlib.sha1(json.dumps(value, ensure_ascii=False, sort_keys=True, default=str).encode()).hexdigest()[:16]


def _number(value: Any) -> str:
    return f"{value:g}".replace(".", ",") if isinstance(value, (int, float)) else ""


def _amount(row: dict[str, Any]) -> str:
    quantity = row.get("quantity", 1)
    return " ".join(x for x in (_number(quantity), row.get("stock_unit") or "ud.") if x) if quantity != 1 or row.get("stock_unit") else ""


def _day(value: Any) -> str:
    day = MT.parse_day(value)
    return f"{day.day}/{day.month}/{day.year}" if day else ""


def _csv(columns: Iterable[str], rows: Iterable[Iterable[Any]]) -> str:
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(columns)
    writer.writerows([["" if v is None else v for v in row] for row in rows])
    return out.getvalue()


def _markdown(title: str, columns: list[str], rows: list[list[Any]]) -> str:
    cell = lambda v: str("" if v is None else v).replace("|", "\\|")  # noqa: E731
    lines = [columns, ["---"] * len(columns), *rows]
    return f"# {title}\n\n" + "\n".join("| " + " | ".join(cell(v) for v in row) + " |" for row in lines) + "\n"


class Things:
    """The three functions of the contract over one server's home."""

    def __init__(self, app: Any):
        self.app = app
        self.provider = fm.Provider(APP_ID, self.things, self.preview, self.material, None)

    # ------------------------------------------------------------------ reading
    def _inside(self, p: dict[str, Any], kind: str, rid: str) -> list[dict[str, Any]]:
        """Everything in a room or in a piece of furniture, what is in its boxes included."""
        if kind == "room":
            return [i for i in p["items"].values() if i.get("room_id") == rid]
        boxes, grown = {rid}, True
        while grown:
            more = {c["id"] for c in p["containers"].values() if c.get("parent_container_id") in boxes} - boxes
            boxes |= more
            grown = bool(more)
        return [i for i in p["items"].values() if i.get("container_id") in boxes]

    def _contents(self, p: dict[str, Any], kind: str, rid: str) -> tuple[list[str], list[list[Any]]]:
        rows = [[i.get("name"), i.get("quantity", 1), i.get("stock_unit"), T._item_path(p, i), ", ".join(T._item_tags(p, i["id"]))] for i in self._inside(p, kind, rid)]
        return ["Objeto", "Cantidad", "Unidad", "Dónde", "Etiquetas"], sorted(rows, key=lambda row: MT.fold(row[0] or ""))

    def _kit_rows(self, p: dict[str, Any], kit: dict[str, Any]) -> tuple[list[str], list[list[Any]]]:
        rows = []
        for need in kit["requests"]:
            item = p["items"].get(need["item_id"])
            rows.append([item["name"] if item else "Ya no está en casa", need["quantity"], item.get("quantity", 1) if item else 0, T._item_path(p, item) if item else ""])
        return ["Objeto", "Hacen falta", "Hay", "Dónde"], rows

    def _home_name(self, home: dict[str, Any]) -> str:
        return f"Plano de {home['name']}" if home.get("name") else "Plano de la casa"

    # ------------------------------------------------------------------ things
    def things(self, q: Any) -> list[dict[str, Any]]:
        ctx, p = self.app.ctx, T._paths(self.app.ctx)
        rows: list[dict[str, Any]] = []
        words = MT.fold(q.text or "").split()
        wanted = lambda kind, rid: q.wants(kind) and (not q.id or q.id == rid)  # noqa: E731
        cards = {c["id"]: c for c in ctx.store.alive("item_details")}
        for item in p["items"].values():
            if not wanted("item", item["id"]):
                continue
            card = cards.get(item["id"]) or {}
            where = T._item_path(p, item)
            made = " ".join(x for x in (card.get("brand"), card.get("model")) if x)
            haystack = MT.fold(" ".join([item["name"], where, made, item.get("description") or "", *T._item_tags(p, item["id"])]))
            rows.append(fm.thing("item", item["id"], item["name"], updated=max(item.get("updated_at") or 0, card.get("updated_at") or 0), created=item.get("created_at"),
                                 revision=_digest([item, card]), summary=" · ".join(x for x in (where, _amount(item), made) if x),
                                 matched=bool(words) and all(w in haystack for w in words)))
        for kind, table in (("room", "rooms"), ("container", "containers")):
            for place in p[table].values():
                if not wanted(kind, place["id"]):
                    continue
                inside = self._inside(p, kind, place["id"])
                if not inside and not q.id:
                    continue
                where = T._room_path(p, place) if kind == "room" else T._item_path(p, {"room_id": place.get("room_id"), "container_id": place.get("parent_container_id")})
                rows.append(fm.thing(kind, place["id"], place["name"], updated=max([place.get("updated_at") or 0, *[i.get("updated_at") or 0 for i in inside]]), created=place.get("created_at"),
                                     revision=_digest([place, sorted([i["id"], i.get("name"), i.get("quantity"), i.get("container_id")] for i in inside)]),
                                     summary=f"{where} · {len(inside)} {'objeto' if len(inside) == 1 else 'objetos'}"))
        for task in ctx.store.alive("maintenance_tasks") if q.wants("task") else ():
            if not wanted("task", task["id"]):
                continue
            out = T._task_out(ctx, task, p)
            when = "en pausa" if task.get("paused") else f"toca el {_day(task.get('next_due'))}" if task.get("next_due") else ""
            rows.append(fm.thing("task", task["id"], task.get("title") or "Mantenimiento", updated=task.get("updated_at"), created=task.get("created_at"), revision=_digest(task),
                                 summary=" · ".join(x for x in (out["target"].get("name"), when, out["interval"]) if x)))
        for kit in ctx.store.alive("packing_kits") if q.wants("kit") else ():
            if wanted("kit", kit["id"]):
                names = [p["items"][n["item_id"]]["name"].lower() for n in kit["requests"] if n["item_id"] in p["items"]]
                rows.append(fm.thing("kit", kit["id"], kit["name"], updated=kit.get("updated_at"), created=kit.get("created_at"), revision=_digest(kit), summary=", ".join(names)))
        for loan in ctx.store.alive("item_loans") if q.wants("loan") else ():
            if wanted("loan", loan["id"]) and (loan.get("remaining") or q.id):
                rows.append(fm.thing("loan", loan["id"], f"{loan['item_name']}, prestado a {loan['borrower']}", updated=loan.get("updated_at"), created=loan.get("created_at"), revision=_digest(loan),
                                     summary=" · ".join(x for x in (f"quedan {loan['remaining']} por devolver", f"vuelve el {_day(loan['due'])}" if loan.get("due") else "") if x)))
        if q.wants("delivery"):
            for row in T.t_deliveries(ctx, {"receipt": q.id} if q.id else {"limit": q.limit})["deliveries"]:
                names = list(row["item_names"].values())
                rows.append(fm.thing("delivery", row["id"], row["display_label"] or "Entrega", updated=row["received_at"], created=row["received_at"],
                                     revision=_digest([row["response"], row["adjustments"]]), summary=f"{row['place_name']} · {', '.join(names)}"))
        for home in p["homes"].values():
            if wanted("home", home["id"]):
                floors = [f["id"] for f in p["floors"].values() if f.get("home_id") == home["id"]]
                rooms = [r for r in p["rooms"].values() if r.get("floor_id") in floors]
                boxes = [c for c in p["containers"].values() if c.get("room_id") in {r["id"] for r in rooms}]
                if rooms or q.id:
                    rows.append(fm.thing("home", home["id"], self._home_name(home), updated=max([home.get("updated_at") or 0, *[r.get("updated_at") or 0 for r in rooms + boxes]]),
                                         revision=_digest([home, rooms, boxes]), summary=", ".join(r["name"] for r in rooms)))
        return rows + CF.things(ctx, q)

    # ------------------------------------------------------------------ preview
    def preview(self, ref: Any) -> Optional[list[dict[str, Any]]]:
        ctx = self.app.ctx
        if ref.kind in CF.KINDS:
            return CF.preview(ctx, ref)
        p = T._paths(ctx)
        if ref.kind == "item":
            item = p["items"].get(ref.id)
            if not item:
                return None
            photo = ctx.store.photo_file(ref.id)
            card = T.details_of(ctx, ref.id)
            warranty = T.warranty_of(ctx, card)
            tasks = [t for t in ctx.store.alive("maintenance_tasks") if t.get("target_kind") == "item" and t.get("target_id") == ref.id and not t.get("paused") and t.get("next_due")]
            due = min(tasks, key=lambda t: t["next_due"], default=None)
            loan = next((x for x in ctx.store.alive("item_loans") if x.get("item_id") == ref.id and x.get("remaining")), None)
            blocks = [fm.image(photo, alt=item["name"])] if photo else []
            blocks.append(fm.facts([(("Dónde", "Where"), T._item_path(p, item)), (("Cantidad", "Quantity"), _amount(item)),
                                    (("Modelo", "Model"), " ".join(x for x in (card.get("brand"), card.get("model")) if x)), (("Número de serie", "Serial number"), card.get("serial")),
                                    (("Comprado", "Bought"), " · ".join(x for x in (_day(card.get("purchase_date")), card.get("store"), f"{card['price']:.2f} €".replace(".", ",") if card.get("price") else "") if x)),
                                    (("Garantía", "Warranty"), f"{'hasta el' if warranty['active'] else 'terminó el'} {_day(warranty['until'])}" if warranty else ""),
                                    (("Mantenimiento", "Maintenance"), f"{due['title']}, {_day(due['next_due'])}" if due else ""),
                                    (("Prestado a", "Lent to"), loan["borrower"] if loan else ""), (("Etiquetas", "Tags"), ", ".join(T._item_tags(p, ref.id)))]))
            if item.get("description"):
                blocks.append(fm.text(item["description"]))
            return blocks
        if ref.kind in ("room", "container"):
            place = p["rooms" if ref.kind == "room" else "containers"].get(ref.id)
            if not place:
                return None
            photos = [(ctx.store.photo_file(i["id"]), i["name"]) for i in self._inside(p, ref.kind, ref.id)]
            photos = [fm.image(path, alt=name) for path, name in photos if path]
            return ([fm.gallery(photos, total=len(photos))] if photos else []) + [fm.table(*self._contents(p, ref.kind, ref.id))]
        if ref.kind == "task":
            task = ctx.store.get("maintenance_tasks", ref.id)
            if not task or task.get("deleted_at") is not None:
                return None
            out = T._task_out(ctx, task, p)
            return [fm.facts([(("Qué", "What"), out["target"].get("name")), (("Dónde", "Where"), out["target"].get("path")), (("Toca", "Due"), "En pausa" if out["paused"] else _day(out["next_due"])),
                              (("Cada", "Every"), out["interval"]), (("Última vez", "Last done"), _day(out["last_done"])), (("Base", "Basis"), out["legal_ref"] or out["basis_label"])]),
                    *([fm.text(task["notes"])] if task.get("notes") else [])]
        if ref.kind == "kit":
            kit = ctx.store.get("packing_kits", ref.id)
            return [fm.table(*self._kit_rows(p, kit))] if kit and kit.get("deleted_at") is None else None
        if ref.kind == "loan":
            loan = ctx.store.get("item_loans", ref.id)
            if not loan or loan.get("deleted_at") is not None:
                return None
            return [fm.facts([(("Objeto", "Object"), loan["item_name"]), (("Lo tiene", "Lent to"), loan["borrower"]), (("Quedan", "Left"), loan["remaining"]),
                              (("Vuelve", "Due back"), _day(loan.get("due"))), (("Se guarda en", "Kept in"), loan.get("return_location"))])]
        if ref.kind == "delivery":
            found = T.t_deliveries(ctx, {"receipt": ref.id})["deliveries"]
            return [fm.table(*self._delivery_rows(found[0])), fm.facts([(("Recibido", "Received"), fm.iso(found[0]["received_at"])[:10]), (("Dónde", "Where"), found[0]["place_name"])])] if found else None
        if ref.kind == "home" and ref.id in p["homes"]:
            path = self._model(ref.id, "glb")
            rooms = [r for r in p["rooms"].values() if (p["floors"].get(r.get("floor_id")) or {}).get("home_id") == ref.id]
            table = fm.table(["Habitación", "Objetos"], [[r["name"], len(self._inside(p, "room", r["id"]))] for r in rooms])
            return ([fm.mesh(path)] if path else []) + [table]
        return None

    def _delivery_rows(self, row: dict[str, Any]) -> tuple[list[str], list[list[Any]]]:
        lines = row["response"]["details"]["applied"]
        return ["Objeto", "Cantidad", "Unidad"], [[row["item_names"].get(T._home_ref_id(line["item"], "item") or "", ""), line.get("quantity"), line.get("unit")] for line in lines]

    def _model(self, home: str, fmt: str) -> Any:
        try:
            return T._write_export(self.app.ctx, T.export_bytes(self.app.ctx, fmt, home=home))
        except T.ToolError:
            return None

    # ------------------------------------------------------------------ exports
    def material(self, ref: Any, type_: str) -> Optional[dict[str, Any]]:
        ctx = self.app.ctx
        if ref.kind in CF.KINDS:
            return CF.material(ctx, ref, type_)
        p = T._paths(ctx)
        if ref.kind == "item":
            item = p["items"].get(ref.id)
            if not item:
                return None
            card = {k: v for k, v in T.details_of(ctx, ref.id).items() if v not in (None, "", []) and k not in ("exists", "item_id", "updated_at")}
            out = T._item_out(ctx, item, p)
            if type_ == "item/json":
                return fm.data({**{k: out[k] for k in ("id", "name", "quantity", "location", "tags", "note")}, "unit": out["stock_unit"], "uri": ref.uri, **card,
                                "papers": [T._paper_uri(d) for d in card.pop("kafka_doc_ids", [])]})
            facts = [("Dónde", out["location"]), ("Cantidad", _number(out["quantity"])), ("Marca", card.get("brand")), ("Modelo", card.get("model")), ("Número de serie", card.get("serial")),
                     ("Comprado", _day(card.get("purchase_date"))), ("Tienda", card.get("store")), ("Garantía hasta", _day(card.get("warranty_until"))), ("Manual", card.get("manual_url"))]
            parts = [f"# {out['name']}", "\n".join(f"- {k}: {v}" for k, v in facts if v), out["note"], card.get("notes")]
            return fm.content("\n\n".join(x for x in parts if x) + "\n")
        if ref.kind in ("room", "container"):
            place = p["rooms" if ref.kind == "room" else "containers"].get(ref.id)
            if not place:
                return None
            columns, rows = self._contents(p, ref.kind, ref.id)
            return fm.content(_csv(columns, rows) if type_ == "table/csv" else _markdown(place["name"], columns, rows))
        if ref.kind == "task":
            task = ctx.store.get("maintenance_tasks", ref.id)
            if not task or task.get("deleted_at") is not None:
                return None
            out = T._task_out(ctx, task, p)
            if type_ == "deadline/ics":
                from .hoard_link import ics
                return fm.content(ics.build_ics([{"uid": f"{ref.id}@homehoard", "summary": out["title"], "start": out["next_due"], "all_day": True, "description": out["interval"], "url": ref.uri}])) if out["next_due"] else None
            return fm.data({"title": out["title"], "due": out["next_due"], "about": out["target"], "every": out["interval"], "basis": out["basis"], "legal_ref": out["legal_ref"], "notes": out["notes"], "uri": ref.uri})
        if ref.kind == "kit":
            kit = ctx.store.get("packing_kits", ref.id)
            if not kit or kit.get("deleted_at") is not None:
                return None
            columns, rows = self._kit_rows(p, kit)
            return fm.content(_csv(columns, rows) if type_ == "table/csv" else f"# {kit['name']}\n\n" + "\n".join(f"- [ ] {r[0]} · {r[1]}" + (f" ({r[3]})" if r[3] else "") for r in rows) + "\n")
        if ref.kind == "loan":
            loan = ctx.store.get("item_loans", ref.id)
            return fm.data({"title": f"Devolución de {loan['item_name']}", "due": loan.get("due"), "person": loan["borrower"], "contact": loan.get("contact"), "quantity": loan["remaining"],
                            "about": address("item", loan["item_id"]), "uri": ref.uri}) if loan and loan.get("deleted_at") is None else None
        if ref.kind == "delivery":
            found = T.t_deliveries(ctx, {"receipt": ref.id})["deliveries"]
            if not found:
                return None
            columns, rows = self._delivery_rows(found[0])
            if type_ == "table/csv":
                return fm.content(_csv(columns, rows))
            return fm.data({"label": found[0]["display_label"], "received_at": fm.iso(found[0]["received_at"]), "place": found[0]["place_name"],
                            "lines": [dict(zip(("name", "quantity", "unit"), row)) for row in rows], "uri": ref.uri})
        if ref.kind == "home" and ref.id in p["homes"]:
            path = self._model(ref.id, type_.split("/")[1])
            return fm.file(path) if path else None
        return None

    # ------------------------------------------------------------------ the routes
    def handle(self, handler: Any, path: str, raw_query: str) -> bool:
        """Answer one of the four GET routes of the contract on the standard-library server; False when it is not one."""
        if path not in PATHS:
            return False
        q = {k: v[0] for k, v in parse_qs(raw_query).items() if v}
        try:
            if path == fm.THINGS_PATH:
                handler._json(*asyncio.run(self.provider.things(q)))
            elif path == fm.PREVIEW_PATH:
                handler._json(*asyncio.run(self.provider.preview(q.get("uri", ""))))
            elif path == fm.ASSET_PATH:
                status, body = asyncio.run(self.provider.asset(q.get("uri", ""), q.get("n", "0")))
                if "file" not in body:
                    handler._json(status, body)
                else:
                    with open(body["file"], "rb") as source:
                        handler._send(200, source.read(), fm.mime_of(fm.type_of_file(body["file"])), {"Cache-Control": "private, max-age=60"})
            else:
                raw = q.get("raw") in ("1", "true")
                status, body = asyncio.run(self.provider.material(q.get("uri", ""), q.get("type", ""), raw))
                if not raw or not body.get("ok"):
                    handler._json(status, body)
                else:
                    if body.get("path"):
                        with open(body["path"], "rb") as source:
                            data = source.read()
                    else:
                        data = fm.raw_bytes(body)
                    handler._send(200, data, fm.mime_of(body["type"]), {"Cache-Control": "no-store", "X-Material-Type": body["type"], "X-Material-Revision": quote(str(body.get("revision") or ""), safe=":-._"),
                                                                     "Content-Disposition": f"attachment; filename*=UTF-8''{quote(body['name'])}"})
        except OSError:
            handler._json(404, {"ok": False, "reason": "not_found"})
        return True
