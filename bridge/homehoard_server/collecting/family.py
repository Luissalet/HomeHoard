"""The collections for the rest of the family: each album and each piece as a thing, with its preview and its exports, and the
album as a document an agent can propose changes to (``pieces`` and ``copies`` are its two tables)."""
from __future__ import annotations

import contextlib
import hashlib
import json
from html import escape
from typing import Any, Iterator, Optional
from urllib.parse import unquote

from .. import maintenance as MT
from .. import tools as T
from ..family_related import address
from ..hoard_link import fam_materials as fm
from ..hoard_link import money
from ..hoard_link.agentkit import AppError
from ..hoard_link.fam_proposals import MISSING
from . import entry as E
from . import service as S
from .market import listing
from .store import IN_HAND, Album, Batch, Problem, new_id, number_key

KINDS = ("album", "piece")
#: Tools an agent may rehearse on the real data and leave as a proposal.
REHEARSE = {"collection_add", "collection_piece", "collection_import", "collection_trade", "collection_lots", "collection_value", "collection_save", "collections", "collection_check"}
READING = {"collection_piece": lambda a: a.get("action", "get") == "get", "collection_lots": lambda a: a.get("action", "list") == "list", "collection_value": lambda a: a.get("action", "report") == "report",
           "collection_trade": lambda a: a.get("action", "lists") != "do", "collection_watch": lambda a: a.get("action", "list") == "list", "collection_add": lambda a: bool(a.get("preview")),
           "collection_import": lambda a: bool(a.get("preview")), "collection_photo": lambda a: not a.get("add")}
PIECE = {"serie": "series_id", "numero": "number", "nombre": "name", "version": "variant", "rareza": "rarity", "buscada": "wanted", "maximo": "max_cents", "nota": "note"}
COPY = {"estado": "grade", "idioma": "language", "sitio": "place", "hoja": "spot", "coste": "cost_cents", "conseguida": "acquired_on", "de_donde": "origin", "nota": "note", "status": "status"}
LABELS = {"name": "Nombre", "kind": "Qué es", "goal": "Cuándo está completa", "note": "Nota", "serie": "Serie", "numero": "Número", "nombre": "Nombre", "version": "Versión", "rareza": "Rareza", "buscada": "Cuenta para completar",
          "maximo": "Precio máximo", "nota": "Nota", "estado": "Estado", "idioma": "Idioma", "sitio": "Sitio", "hoja": "Hoja o funda", "coste": "Coste", "conseguida": "Conseguida", "de_donde": "De dónde", "status": "Situación"}


# ====================================================================== things
def _album(ctx: T.Ctx, cid: str) -> Optional[Album]:
    row = ctx.collecting.row("collections", cid) if ctx.collecting is not None and not ctx.collecting.empty else None
    return ctx.collecting.album(row) if row else None


def _piece(ctx: T.Ctx, pid: str) -> Optional[tuple[Album, dict[str, Any]]]:
    row = ctx.collecting.row("pieces", pid) if ctx.collecting is not None and not ctx.collecting.empty else None
    album = _album(ctx, row["collection_id"]) if row else None
    return (album, album.by_id[pid]) if album and pid in album.by_id else None


def _photo(album: Album, piece: dict[str, Any]) -> Any:
    return next((path for c in album.copies.get(piece["id"], []) if (path := album.store.photo_path(c["photo"]))), None)


def _digest(value: Any) -> str:
    return "r-" + hashlib.sha1(json.dumps(value, ensure_ascii=False, sort_keys=True, default=str).encode()).hexdigest()[:16]


def things(ctx: T.Ctx, q: Any) -> list[dict[str, Any]]:
    """The albums. Pieces only when they are asked for or searched: a list of a thousand would bury everything else."""
    if ctx.collecting is None or ctx.collecting.empty or not (q.wants("album") or q.wants("piece")):
        return []
    rows, words = [], MT.fold(q.text or "").split()
    asked = q.kinds is not None and "piece" in q.kinds
    if q.id and q.wants("piece") and (one := _piece(ctx, q.id)):
        return [_piece_thing(*one)]
    for collection in ctx.collecting.collections():
        if q.wants("album") and (not q.id or q.id == collection["id"]):
            album = ctx.collecting.album(collection)
            p = album.progress()
            rows.append(fm.thing("album", collection["id"], collection["name"], updated=collection["updated_at"], created=collection["created_at"], revision=f"r-{collection['rev']}",
                                 summary=f"{p['have']} de {p['total']}, faltan {p['missing']}" + (f", {p['repeated']} repetidas" if p["repeated"] else "")))
        if q.wants("piece") and not q.id and (words or asked):
            album = ctx.collecting.album(collection)
            hits = [p for p in album.pieces if all(w in MT.fold(f"{album.label(p)} {collection['name']}") for w in words)] if words else sorted(album.pieces, key=lambda p: -p["updated_at"])
            rows += [_piece_thing(album, p) for p in hits[:q.limit]]
    return rows


def _piece_thing(album: Album, piece: dict[str, Any]) -> dict[str, Any]:
    copies, series = album.copies.get(piece["id"], []), album.series_by_id[piece["series_id"]]
    photo = _photo(album, piece)
    formats = ["item/json", "product/json", "text/markdown", *([f"image/{fm.type_of_file(photo).split('/')[1]}"] if photo else [])]
    return fm.thing("piece", piece["id"], piece["name"] or f"{series['name']} {piece['number']}", updated=max([piece["updated_at"], *(c["updated_at"] for c in copies)]), created=piece["created_at"],
                    revision=_digest([piece, copies]), matched=True, formats=formats,
                    summary=", ".join(x for x in (album.collection["name"], f"{series['name']} {piece['number']}".strip(), f"tienes {len(copies)}" if copies else "te falta") if x))


def preview(ctx: T.Ctx, ref: Any) -> Optional[list[dict[str, Any]]]:
    if ref.kind == "album":
        album = _album(ctx, ref.id)
        if not album:
            return None
        p, worth = album.progress(), album.worth()
        shots = [(path, album.label(piece)) for piece in album.pieces if (path := _photo(album, piece))]
        blocks = [fm.gallery([fm.image(path, alt=alt) for path, alt in shots[:24]], total=len(shots))] if shots else []
        table = fm.table(["Serie", "Tengo", "Son", "Faltan"], [[s["name"], x["have"], x["total"], E.compact(m["key"] or m["name"] for m in album.missing(s["id"]))[:200]] for s in album.series if (x := album.progress(s["id"]))])
        facts = fm.facts([(("Completa", "Complete"), f"{p['have']} de {p['total']}"), (("Repetidas", "Repeated"), p["repeated"] or ""), (("Pagado", "Paid"), money.format_cents(worth["cost_cents"], worth["currency"]) if worth["costed"] else ""),
                          (("Valor con fuente", "Sourced value"), f"{money.format_cents(worth['cents'], worth['currency'])} ({worth['valued']} de {worth['copies']})" if worth["valued"] else "")])
        return [*blocks, table, facts]
    found = _piece(ctx, ref.id)
    if not found:
        return None
    album, piece = found
    copies, places, value, photo = album.copies.get(piece["id"], []), S.Places(ctx), next(iter(album.prices.get(piece["id"], [])), None), _photo(album, piece)
    offer = (S.watch_out(album.watches.get(piece["id"])) or {}).get("offer")
    facts = [(("Tengo", "Have"), len(copies) or ("Otra versión" if album.filled(piece) else "Te falta")), (("Serie", "Series"), f"{album.series_by_id[piece['series_id']]['name']} {piece['number']}".strip()), (("Versión", "Version"), piece["variant"]),
             (("Rareza", "Rarity"), piece["rarity"]), (("Estado", "Condition"), ", ".join(dict.fromkeys(c["grade"] for c in copies if c["grade"]))), (("Dónde", "Where"), "; ".join(dict.fromkeys(", ".join(x for x in (places.name(c["place"]), c["spot"]) if x) for c in copies))),
             (("Valor", "Value"), f"{money.format_cents(value['cents'], value['currency'])}, {value['source']}, {value['on_date']}" if value else ""), (("Oferta", "Offer"), f"{money.format_cents(offer['cents'], offer['currency'])} {offer['shop']}".strip() if offer else "")]
    return [*([fm.image(photo, alt=album.label(piece))] if photo else []), fm.facts(facts), *([fm.text(piece["note"])] if piece["note"] else [])]


COLUMNS = ("Serie", "Código de serie", "Número", "Nombre", "Versión", "Rareza", "Tengo", "Estado", "Dónde", "Coste", "Valor", "Fecha del valor", "Fuente del valor", "Código de barras")


def rows_of(ctx: T.Ctx, album: Album) -> list[list[Any]]:
    """The album as a table that :mod:`lists` reads back without losing anything it has a column for."""
    places, codes, out = S.Places(ctx), {pid: code for code, pid in album.codes.items()}, []
    amount = lambda cents: f"{cents / 100:.2f}".replace(".", ",") if cents is not None else ""  # noqa: E731
    for piece in album.pieces:
        series, copies = album.series_by_id[piece["series_id"]], album.copies.get(piece["id"], [])
        first = copies[0] if copies else {}
        value = album.value_of(first) if first else next(iter(album.prices.get(piece["id"], [])), None)
        out.append([series["name"], series["code"], piece["number"], piece["name"], piece["variant"], piece["rarity"], len(copies), first.get("grade", ""), places.name(first.get("place", "")), amount(first.get("cost_cents")),
                    amount(value["cents"]) if value else "", value["on_date"] if value else "", value["source"] if value else "", codes.get(piece["id"], "")])
    return out


def material(ctx: T.Ctx, ref: Any, type_: str) -> Optional[dict[str, Any]]:
    from ..family_materials import _csv
    from .web import report
    if ref.kind == "album":
        album = _album(ctx, ref.id)
        if not album:
            return None
        if type_ == "document/html":
            return fm.content(report(ctx, ref.id, {}))
        if type_ == "table/csv":
            return fm.content(_csv(COLUMNS, rows_of(ctx, album)))
        p, spare = album.progress(), [piece for piece, _ in album.repeats()]
        return fm.content("\n\n".join(x for x in (f"# {album.collection['name']}", f"{p['have']} de {p['total']}.", "## Me faltan\n\n" + _lines(S.swap_text(album, album.missing())) if p["missing"] else "Completa.",
                                                 "## Repetidas\n\n" + _lines(S.swap_text(album, spare)) if spare else "") if x) + "\n")
    found = _piece(ctx, ref.id)
    if not found:
        return None
    album, piece = found
    copies = album.copies.get(piece["id"], [])
    if type_.startswith("image/"):
        photo = _photo(album, piece)
        return fm.file(photo) if photo else None
    if type_ == "product/json":                                  # a repeat when there is one: the copy that would be sold
        blank = {"id": piece["id"], "photo": "", "grade": "", "language": "", "note": "", "piece_id": piece["id"]}
        card = listing(album, piece, copies[-1] if copies else blank)
        return fm.data({**{k: v for k, v in card.items() if k != "value"}, "uri": ref.uri, "ean": next((c for c, pid in album.codes.items() if pid == piece["id"]), None)})
    card = {"collection": album.collection["name"], **S.piece_out(album, piece, S.Places(ctx)), "series": album.series_by_id[piece["series_id"]]["name"], "missing": not album.filled(piece), "uri": ref.uri}
    if type_ == "item/json":
        return fm.data({"name": piece["name"] or album.label(piece), "quantity": len(copies), **card})
    lines = [f"- {k}: {v}" for k, v in (("Serie", f"{card['series']} {piece['number']}".strip()), ("Versión", piece["variant"]), ("Rareza", piece["rarity"]), ("Tengo", len(copies)), ("Estado", ", ".join(c["grade"] for c in copies if c["grade"]))) if v or k == "Tengo"]
    return fm.content(f"# {piece['name'] or album.label(piece)}\n\n" + "\n".join(lines) + (f"\n\n{piece['note']}" if piece["note"] else "") + "\n")


def _lines(text: str) -> str:
    return "\n".join(f"- {line}" for line in text.split("\n") if line)


# ====================================================================== proposals
def load(ctx: T.Ctx, cid: str) -> Optional[dict[str, Any]]:
    album = _album(ctx, cid)
    if not album:
        return None
    c, places = album.collection, S.Places(ctx)
    cash = lambda cents: cents / 100 if cents is not None else None  # noqa: E731
    return {"name": c["name"], "kind": c["kind"], "goal": c["goal"], "note": c["note"],
            "pieces": [{"id": p["id"], "serie": album.series_by_id[p["series_id"]]["name"], "numero": p["number"], "nombre": p["name"], "version": p["variant"], "rareza": p["rarity"], "buscada": bool(p["wanted"]),
                        "maximo": cash(p["max_cents"]), "nota": p["note"]} for p in album.pieces],
            "copies": [{"id": x["id"], "pieza_id": p["id"], "estado": x["grade"], "idioma": x["language"], "sitio": places.name(x["place"]), "hoja": x["spot"], "coste": cash(x["cost_cents"]), "conseguida": x["acquired_on"],
                        "de_donde": x["origin"], "nota": x["note"], "status": x["status"]} for p in album.pieces for x in sorted([*album.copies.get(p["id"], []), *album.gone.get(p["id"], [])], key=lambda r: (r["created_at"], r["id"]))]}


def _fields(ctx: T.Ctx, album: Album, table: str, value: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key, column in (PIECE if table == "pieces" else COPY).items():
        if key not in value:
            continue
        given = value[key]
        if key == "serie":
            out[column] = S.choose_series(album, str(given or ""), required=True)
        elif column in ("max_cents", "cost_cents"):
            out[column] = S.cents(given, LABELS[key])
        elif key == "buscada":
            out[column] = int(bool(given))
        elif key == "sitio":
            out[column] = S.place_ref(ctx, str(given or ""))
        else:
            out[column] = str(given or "")
        if key == "numero":
            out["key"] = number_key(given)
    return out


def apply(ctx: T.Ctx, ref: Any, value: Any) -> None:
    album = _album(ctx, ref.id)
    if not album:
        raise AppError("not_found", "Esa colección ya no está.")
    parts, store = ref.parts, ctx.collecting
    try:
        with store.change(ref.id, "agent", path="/".join(parts)) as batch:
            if len(parts) == 1 and parts[0] in ("name", "kind", "goal", "note"):
                batch.put("collections", {"id": ref.id, parts[0]: "" if value is MISSING else str(value)})
            elif parts and parts[0] in ("pieces", "copies") and len(parts) == 2:
                _apply_row(ctx, batch, album, parts[0], parts[1], value, ref.after)
            elif parts and parts[0] in ("pieces", "copies") and len(parts) == 3 and store.row(parts[0], parts[1]):
                if parts[2] == "@after":
                    _move(batch, album, parts[1], value)
                else:
                    batch.put(parts[0], {"id": parts[1], **_fields(ctx, album, parts[0], {parts[2]: None if value is MISSING else value})})
            else:
                raise AppError("invalid_arguments", "Eso no se puede cambiar en una colección.")
    except (Problem, T.ToolError) as exc:
        raise AppError(exc.code, exc.message) from exc


def _apply_row(ctx: T.Ctx, batch: Batch, album: Album, table: str, rid: str, value: Any, after: Any) -> None:
    if value is MISSING:
        if table == "pieces" and rid in album.by_id:
            S._drop_piece(batch, album, album.by_id[rid])
        else:
            batch.drop(table, rid)
        return
    fields = _fields(ctx, album, table, value)
    if table == "copies":
        if value.get("pieza_id") not in album.by_id:
            raise AppError("dependency", "La pieza de ese ejemplar no está en la colección.")
        batch.put("copies", {"id": rid, "collection_id": album.id, "piece_id": value["pieza_id"], **{k: v for k, v in fields.items() if k != "status" or v in IN_HAND}})
        from .desk import _stop_watching
        _stop_watching(batch, album, {value["pieza_id"]})
    else:
        batch.put("pieces", {"id": rid, "collection_id": album.id, "position": 0, **fields})
        _move(batch, album, rid, after)
        if fields.get("key"):
            S._reorder(batch, album.id, fields["series_id"])


def _move(batch: Batch, album: Album, rid: str, after: Any) -> None:
    row = batch.store.row("pieces", rid)
    if not row:
        return
    mine = [p for p in batch.store.rows("pieces", "series_id=?", (row["series_id"],), "position, id") if p["id"] != rid]
    at = next((i + 1 for i, p in enumerate(mine) if p["id"] == after), 0)
    for i, piece in enumerate([*mine[:at], row, *mine[at:]], 1):
        if piece["position"] != i:
            batch.put("pieces", {"id": piece["id"], "position": i})


def label(doc: Any, path: str) -> str:
    parts = [unquote(x) for x in path.split("/") if x]
    if len(parts) < 2 or parts[0] not in ("pieces", "copies"):
        return LABELS.get(parts[0], parts[0]) if parts else (doc or {}).get("name", "")
    by_id = {p["id"]: p for p in (doc or {}).get("pieces") or []}
    row = by_id.get(parts[1]) if parts[0] == "pieces" else by_id.get(next((c["pieza_id"] for c in (doc or {}).get("copies") or [] if c["id"] == parts[1]), ""))
    name = " ".join(x for x in ((row or {}).get("numero"), (row or {}).get("nombre"), (row or {}).get("version")) if x) or ("Pieza" if parts[0] == "pieces" else "Ejemplar")
    return f"{name}: {LABELS.get(parts[2], parts[2]).lower()}" if len(parts) > 2 else name


@contextlib.contextmanager
def sandbox(ctx: T.Ctx) -> Iterator[Any]:
    """The home on a copy and the collections inside a transaction that is always undone."""
    if ctx.collecting is None:
        with ctx.store.rehearsal():
            yield None
        return
    with ctx.store.rehearsal(), ctx.collecting.db.tx():
        yield None


def adopt(core: Any) -> None:
    core.kind("album", load=load, apply=apply, title=lambda ctx, cid: ((ctx.collecting.row("collections", cid) if ctx.collecting is not None else None) or {}).get("name") or "", label=label,
              url=lambda cid, path: f"/colecciones/{cid}")


def named(ctx: T.Ctx, name: str, args: dict[str, Any]) -> list[str]:
    """The album a call names, by its id or by its name, before it runs."""
    if not name.startswith("collection") or ctx.collecting is None or ctx.collecting.empty:
        return []
    try:
        if args.get("piece") and not args.get("collection"):
            found = _piece(ctx, str(args["piece"]).rsplit("/", 1)[-1])
            return [address("album", found[0].id)] if found else []
        return [address("album", S.open_album(ctx, args).id)] if args.get("collection") else []
    except (T.ToolError, Problem):                           # a new one, or one that is not found: the tool will say
        return []


def touched(name: str, args: dict[str, Any], result: Any) -> list[str]:
    """The album a call is about."""
    if not name.startswith("collection"):
        return []
    if isinstance(result, dict):
        for value in (result.get("collection"), (result.get("piece") or {}).get("collection") if isinstance(result.get("piece"), dict) else None):
            if isinstance(value, dict) and value.get("id"):
                return [address("album", value["id"])]
        return [result["uri"]] if str(result.get("uri") or "").startswith("hoard://homehoard/album/") else []
    given = str(args.get("collection") or "")
    return [address("album", given.rsplit("/", 1)[-1])] if given and " " not in given else []
