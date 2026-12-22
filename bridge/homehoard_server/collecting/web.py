"""The page of the collections (``/colecciones``) and what it asks for (``/api/collecting``), on the standard-library server."""
from __future__ import annotations

import base64
import json
import re
from html import escape
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote

from .. import maintenance as MT
from .. import tools as T
from ..hoard_link import money
from ..labels import codes
from . import catalog
from . import desk as D
from . import lists as LI
from . import service as S
from .store import Problem, new_id

STATIC = Path(__file__).resolve().parent.parent / "static" / "colecciones"
PAGE = re.compile(r"^/colecciones(?:/(?P<id>[0-9A-Za-z_-]{1,64}))?(?:/(?P<what>informe))?/?$")
ONE = re.compile(r"^/colecciones/(pieza|ejemplar)/([0-9A-Za-z_-]{1,64})$")
TYPES = {".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8", ".svg": "image/svg+xml"}
IMAGES = {".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}
API = "/api/collecting"
NAMES = frozenset(t.name for t in catalog.TOOLS)
MAX_BODY = 60_000_000


def serves(path: str) -> bool:
    return path == "/colecciones" or path.startswith(("/colecciones/", API))


def get(app: Any, handler: Any, path: str, raw_query: str, *, phone: bool = False) -> bool:
    if not serves(path):
        return False
    ctx = app.ctx
    try:
        if path.startswith("/colecciones/_/"):
            _static(handler, path[len("/colecciones/_/"):])
        elif found := ONE.match(path):                    # hoard://homehoard/piece/<id> and /copy/<id>: the album, at that slot
            row = ctx.collecting.row("copies", found.group(2)) if found.group(1) == "ejemplar" else None
            piece = ctx.collecting.row("pieces", row["piece_id"] if row else found.group(2))
            if not piece:
                raise T.ToolError("not_found", "Esa pieza ya no está en la colección.")
            handler.send_response(302)
            handler.send_header("Location", f"/colecciones/{piece['collection_id']}?pieza={piece['id']}")
            handler.send_header("Content-Length", "0")
            handler.end_headers()
        elif found := PAGE.match(path):
            if found.group("what"):
                handler._page(report(ctx, found.group("id"), parse_qs(raw_query)).encode("utf-8"))
            else:
                handler._page((STATIC / "index.html").read_bytes())
        elif path == API:
            rows = T.call(ctx, "collections", {})["collections"]
            handler._json(200, {"collections": rows, "places": _places(ctx), "phone": _phone(ctx), "full": not phone})
        elif path == API + "/backup" and not phone:
            handler._json(200, {"tables": ctx.collecting.backup()})
        elif path.startswith(API + "/photo/"):
            file = ctx.collecting.photo_path(unquote(path.rsplit("/", 1)[1]))
            if file is None:
                handler._json(404, {"error": "Foto no encontrada"})
            else:
                handler._send(200, file.read_bytes(), IMAGES[file.suffix], {"Cache-Control": "public, max-age=31536000, immutable"})
        elif path == API + "/qr.svg":
            text = (parse_qs(raw_query).get("text") or [""])[0][:300]
            try:
                handler._send(200, codes.svg(codes.qr_matrix(text), title="QR").encode("utf-8"), "image/svg+xml", {"Cache-Control": "no-store"})
            except ValueError as exc:
                raise T.ToolError("invalid", "Ese texto no cabe en un QR.") from exc
        elif path.startswith(API + "/"):
            store = ctx.collecting
            handler._json(200, S.whole(ctx, store.album(store.resolve(unquote(path[len(API) + 1:])))))
        else:
            handler._json(404, {"error": "No encontrado"})
    except Problem as exc:
        raise T.ToolError(exc.code, exc.message, exc.hint) from exc
    return True


def post(app: Any, handler: Any, path: str, *, phone: bool = False) -> bool:
    if not path.startswith(API + "/"):
        return False
    body = handler._body(MAX_BODY)
    if not isinstance(body, dict):
        raise T.ToolError("invalid", "Se espera un objeto JSON.")
    if path == API + "/call":
        name = str(body.get("tool") or "")
        if name not in (catalog.PHONE if phone else NAMES):
            raise T.ToolError("invalid", "Eso no se hace desde aquí.")
        handler._json(200, T.call(app.ctx, name, body.get("arguments")))
    elif path == API + "/photo":
        handler._json(200, _read(app.ctx, body))
    elif path == API + "/table":
        handler._json(200, {"text": _sheet_text(body)})
    else:
        handler._json(404, {"error": "No encontrado"})
    return True


def _static(handler: Any, rel: str) -> None:
    root = STATIC.resolve()
    target = (root / rel).resolve()
    if not target.is_relative_to(root) or not target.is_file():
        handler._json(404, {"error": "No encontrado"})
        return
    handler._send(200, target.read_bytes(), TYPES.get(target.suffix.lower(), "application/octet-stream"), {"Cache-Control": "no-cache"})


def _places(ctx: T.Ctx) -> list[dict[str, str]]:
    places = S.Places(ctx)
    rows = [{"ref": f"{kind}:{rid}", "name": places.name(f"{kind}:{rid}")} for kind, table in (("room", "rooms"), ("container", "containers")) for rid in places.paths[table]]
    return sorted((r for r in rows if r["name"]), key=lambda r: MT.fold(r["name"]))


def _phone(ctx: T.Ctx) -> str:
    return ctx.phone.base() if ctx.phone is not None else ""


def _read(ctx: T.Ctx, body: dict[str, Any]) -> dict[str, Any]:
    """A photo taken in the page: kept only while it is read."""
    album = S.open_album(ctx, body)
    head, _, data = str(body.get("image") or "").partition(",")
    if not re.fullmatch(r"data:image/(?:jpeg|png|webp);base64", head):
        raise T.ToolError("invalid", "La foto tiene que ser JPEG, PNG o WebP.")
    try:
        raw = base64.b64decode(data, validate=True)
    except ValueError as exc:
        raise T.ToolError("invalid", "La foto no llegó bien.") from exc
    path = ctx.collecting.photos / f"lectura-{new_id()}.{'jpg' if 'jpeg' in head else head.split('/')[1].split(';')[0]}"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(raw)
    try:
        return D.read_photo(ctx, album, path.resolve(), body.get("boxes"), body.get("codes"), str(body.get("lang") or "es")[:5], S.choose_series(album, str(body.get("series") or "")))
    finally:
        path.unlink(missing_ok=True)


def _sheet_text(body: dict[str, Any]) -> str:
    """A spreadsheet dropped on the page, as text the import can show and read."""
    try:
        rows = LI._sheet(str(body.get("name") or "")[:200], base64.b64decode(str(body.get("data") or "").rsplit(",", 1)[-1], validate=True))
    except ValueError as exc:
        raise T.ToolError("invalid", "El archivo no llegó bien.") from exc
    except Problem as exc:
        raise T.ToolError(exc.code, exc.message, exc.hint) from exc
    width = max((len(r) for r in rows), default=0)
    return "\n".join("\t".join(re.sub(r"\s+", " ", c) for c in [*row, *[""] * (width - len(row))]) for row in rows)


# ====================================================================== the printable report
WORDS = {
    "es": {"title": "Relación de piezas", "made": "Hecha el", "copies": "ejemplares", "paid": "Pagado", "value": "Valor", "of": "de", "no_value": "Sin valor con fuente", "piece": "Pieza", "series": "Serie", "number": "Nº",
           "state": "Estado", "where": "Dónde", "bought": "Comprado", "cost": "Coste", "date": "A fecha", "source": "De dónde sale", "sources": "De dónde salen los valores", "print": "Imprimir", "photo": "Foto", "all": "Todas",
           "min": "Desde", "none": "Ninguna pieza en casa."},
    "en": {"title": "List of pieces", "made": "Made on", "copies": "copies", "paid": "Paid", "value": "Value", "of": "of", "no_value": "Without a sourced value", "piece": "Piece", "series": "Series", "number": "No.",
           "state": "Condition", "where": "Where", "bought": "Bought", "cost": "Cost", "date": "As of", "source": "Source", "sources": "Where the values come from", "print": "Print", "photo": "Photo", "all": "All",
           "min": "From", "none": "No pieces at home."},
}


def report(ctx: T.Ctx, collection: str, query: dict[str, list[str]]) -> str:
    """One row per copy with its photo, its condition, what was paid and its value with date and source. What has no source says so."""
    store = ctx.collecting
    album = store.album(store.resolve(collection))
    lang = "en" if (query.get("lang") or ["es"])[0] == "en" else "es"
    w, cur, places = WORDS[lang], album.collection["currency"], S.Places(ctx)
    cash = lambda cents, currency=cur: escape(money.format_cents(cents, currency, lang, nbsp=True)) if cents is not None else ""  # noqa: E731
    when = lambda iso: escape(f"{iso[8:10]}/{iso[5:7]}/{iso[:4]}" if len(iso or "") == 10 else iso or "")  # noqa: E731
    least = money.parse_cents((query.get("desde") or [""])[0]) or 0
    rows, worth = [], album.worth()
    copies = [(p, c, album.value_of(c)) for p in album.pieces for c in album.copies.get(p["id"], [])]
    shown = [r for r in copies if not least or max(r[1]["cost_cents"] or 0, (r[2] or {}).get("cents") or 0) >= least]
    for piece, copy, value in shown:
        photo = f'<img loading="lazy" src="{API}/photo/{escape(copy["photo"])}" alt="">' if copy["photo"] else ""
        source = escape(value["source"]) if value else ""
        if value and value["url"].startswith(("http://", "https://")):
            source = f'<a href="{escape(value["url"])}" rel="noreferrer">{source}</a>'
        name = " ".join(x for x in (piece["name"], f"({piece['variant']})" if piece["variant"] else "") if x)
        rows.append(f"<tr><td>{photo}</td><td>{escape(album.series_by_id[piece['series_id']]['name'])}</td><td>{escape(piece['number'])}</td><td>{escape(name)}</td><td>{escape(copy['grade'])}</td>"
                    f"<td>{escape(', '.join(x for x in (places.name(copy['place']), copy['spot']) if x))}</td><td>{when(copy['acquired_on'])}</td><td class=n>{cash(copy['cost_cents'], copy['currency'])}</td>"
                    f"<td class=n>{cash(value['cents'], value['currency']) if value else ''}</td><td>{when(value['on_date']) if value else ''}</td><td>{source}</td></tr>")
    head = "".join(f"<th{' class=n' if k in ('cost', 'value') else ''}>{w[k]}</th>" for k in ("photo", "series", "number", "piece", "state", "where", "bought", "cost", "value", "date", "source"))
    sources = "".join(f"<tr><td>{escape(s['source'])}</td><td class=n>{s['copies']}</td><td>{when(s['from'])}{' – ' + when(s['to']) if s['to'] != s['from'] else ''}</td><td class=n>{cash(s['cents'])}</td></tr>" for s in worth["sources"])
    count = lambda some: f"{some} {w['of']} {worth['copies']}"  # noqa: E731
    title = escape(album.collection["name"])
    return f"""<!doctype html><html lang="{lang}" data-hoard-app="homehoard"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{title}, {w['title'].lower()}</title>
<link rel="icon" type="image/png" href="/icon.png"><link rel="stylesheet" href="/colecciones/_/informe.css"></head><body>
<header><h1>{title}</h1><p>{w['title']}. {w['made']} {when(store.today())}</p><button type="button" id="print">{w['print']}</button></header>
<dl><div><dt>{w['copies'].capitalize()}</dt><dd>{worth['copies']}</dd></div><div><dt>{w['paid']}</dt><dd>{cash(worth['cost_cents'])}<small>{count(worth['costed'])}</small></dd></div>
<div><dt>{w['value']}</dt><dd>{cash(worth['cents'])}<small>{count(worth['valued'])}</small></dd></div><div><dt>{w['no_value']}</dt><dd>{worth['unvalued']}</dd></div></dl>
{f'<h2>{w["sources"]}</h2><table class="s"><tbody>{sources}</tbody></table>' if sources else ''}
{f'<table><thead><tr>{head}</tr></thead><tbody>{"".join(rows)}</tbody></table>' if rows else f'<p>{w["none"]}</p>'}
<script>document.getElementById('print').onclick = () => print()</script></body></html>"""
