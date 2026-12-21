"""Lists that come from outside: a CSV, a spreadsheet, pasted text or the table of another app, turned into rows of an album.

:func:`table` finds the rows and the columns, :func:`guess` says what each column is and :func:`records` gives the rows ready to
store, with what is wrong with each. Nothing is written here and nothing is invented: a value without a source is reported."""
from __future__ import annotations

import csv
import io
import re
from datetime import date
from pathlib import Path
from typing import Any, Optional

from .. import maintenance as MT
from ..hoard_link import dates, money
from .entry import NUM, WORDS, barcode
from .store import Problem

FIELDS = ("series", "code", "number", "name", "variant", "rarity", "quantity", "grade", "language", "place", "spot", "cost", "acquired_on", "origin",
          "value", "value_date", "value_source", "value_url", "barcode", "wanted", "note")
HEADERS: dict[str, tuple[str, ...]] = {
    "series": ("serie", "coleccion", "set", "series", "collection", "edicion", "expansion", "tomo de", "linea", "saga", "album"),
    "code": ("codigo de serie", "cod serie", "set code", "series code", "sigla", "siglas", "abreviatura"),
    "number": ("numero", "num", "n", "no", "nº", "n°", "#", "number", "numero de carta", "card number", "volumen", "tomo", "vol", "issue"),
    "name": ("nombre", "titulo", "name", "title", "pieza", "carta", "card", "descripcion", "figura", "libro", "juego", "modelo", "articulo", "item"),
    "variant": ("version", "variante", "acabado", "variant", "finish", "foil", "holo", "tipo"),
    "rarity": ("rareza", "rarity"),
    "quantity": ("cantidad", "tengo", "cant", "uds", "unidades", "copias", "quantity", "qty", "count", "have", "owned", "copies", "la tengo"),
    "grade": ("estado", "conservacion", "condition", "grade", "state"),
    "language": ("idioma", "language", "lengua"),
    "place": ("donde", "sitio", "ubicacion", "lugar", "guardado en", "guardada en", "caja", "where", "place", "location", "binder"),
    "spot": ("hoja", "funda", "posicion", "hueco", "page", "slot", "pocket"),
    "cost": ("coste", "costo", "pagado", "precio de compra", "me costo", "precio pagado", "cost", "paid", "purchase price", "compra", "pvp", "precio"),
    "acquired_on": ("fecha de compra", "comprado", "comprada", "fecha", "adquirido", "conseguida", "date", "bought", "acquired", "purchase date"),
    "origin": ("de donde", "procedencia", "comprado en", "comprada en", "origen", "tienda", "vendedor", "origin", "bought from", "from", "seller"),
    "value": ("valor", "valoracion", "tasacion", "value", "worth", "market price", "precio de mercado"),
    "value_date": ("fecha del valor", "fecha valor", "valor a", "value date", "valued on"),
    "value_source": ("fuente", "fuente del valor", "fuente valor", "de donde sale", "source", "value source"),
    "value_url": ("enlace", "url", "link", "value url"),
    "barcode": ("codigo de barras", "ean", "isbn", "upc", "barcode", "gtin", "codigo"),
    "wanted": ("la quiero", "buscar", "wanted", "want", "busco"),
    "note": ("nota", "notas", "comentario", "observaciones", "note", "notes", "comment"),
}
YES = {"si", "s", "x", "yes", "y", "true", "verdadero", "✓", "✔", "☑", "v", "ok", "tengo"}
NOPE = {"no", "false", "falso", "falta", "☐", "✗", "✘", "-", "–", "—", ""}
BOX = re.compile(r"^\s*(?:[-*•]\s*)?(\[[ xX✓✔]?\]|[☐☑✓✔✗✘])\s*")
LINE = re.compile(rf"^(?:{'n[.º°]*|#'})?\s*(?P<number>{NUM})(?:\s*[.):–—-]\s*|\s+|\t+)(?P<name>.*\S)\s*$", re.IGNORECASE)
TIMES = re.compile(r"\s*(?:[x×*]\s*(\d{1,3})|\((?:x\s*)?(\d{1,3})\))\s*$", re.IGNORECASE)
MAX_ROWS = 20_000


def _fold(text: Any) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[_.:]+", " ", MT.fold(str(text or "")))).strip()


# ---------------------------------------------------------------------- rows and columns
def _delimiter(lines: list[str]) -> str:
    """The separator that cuts most lines into the same number of cells; '' when none does."""
    best, score = "", 0.0
    for mark in ("\t", ";", ",", "|"):
        counts = [len(row) for row in csv.reader(lines[:60], delimiter=mark)]
        usual = max(set(counts), key=counts.count) if counts else 0
        fits = counts.count(usual) / len(counts) if counts else 0
        if usual > 1 and fits >= 0.6 and fits * min(usual, 6) > score + (0.5 if mark == "," else 0):
            best, score = mark, fits * min(usual, 6)
    return best


def _header_field(cell: Any) -> str:
    text = _fold(cell)
    if not text:
        return ""
    for field, names in HEADERS.items():
        if text in names:
            return field
    for field in sorted(HEADERS, key=lambda f: -max(len(n) for n in HEADERS[f])):
        if any(len(n) > 3 and re.search(rf"\b{re.escape(n)}\b", text) for n in HEADERS[field]):
            return field
    return ""


def table(text: str = "", path: str = "") -> dict[str, Any]:
    """``{kind, columns, rows, header}``: ``kind`` is ``table`` or ``lines`` (one piece per line, series as headings)."""
    if path:
        text = _file_text(Path(path))
        if isinstance(text, list):
            return _with_header(text)
    text = str(text or "").replace("\r\n", "\n").replace("\r", "\n").lstrip("\ufeff")
    lines = [ln for ln in text.split("\n") if ln.strip()]
    if not lines:
        raise Problem("empty", "La lista está vacía.")
    if len(lines) > MAX_ROWS:
        raise Problem("too_long", f"La lista pasa de {MAX_ROWS} líneas. Impórtala por partes.")
    if sum(1 for ln in lines if ln.strip().startswith("|")) >= max(2, len(lines) * 0.6):             # a Markdown table
        rows = [[c.strip().replace("\\|", "|") for c in re.split(r"(?<!\\)\|", ln.strip().strip("|"))] for ln in lines if ln.strip().startswith("|") and not re.fullmatch(r"[\s|:-]+", ln)]
        return _with_header(rows)
    mark = _delimiter(lines)
    if mark:
        rows = [[c.strip() for c in row] for row in csv.reader(io.StringIO(text), delimiter=mark) if any(c.strip() for c in row)]
        known = sum(1 for c in rows[0] if _header_field(c))
        if known >= 2 or mark in "\t;" or not _reads_as_lines(lines):
            return _with_header(rows)
    return _lines(lines)


def _file_text(path: Path) -> Any:
    if not path.is_absolute() or not path.is_file():
        raise Problem("not_found", "No encuentro ese archivo.", "Pasa la ruta completa de un archivo de este ordenador.")
    if path.stat().st_size > 40_000_000:
        raise Problem("too_long", "Ese archivo es demasiado grande para una lista.")
    raw = path.read_bytes()
    if path.suffix.lower() in (".xlsx", ".xlsm", ".ods"):
        return _sheet(path.name, raw)
    for encoding in ("utf-8-sig", "utf-16" if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8", "cp1252"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("latin-1")


def _sheet(name: str, raw: bytes) -> list[list[str]]:
    """The first sheet of a workbook, read with the standard library: cell texts and numbers, no formulas."""
    import zipfile
    from xml.etree import ElementTree as ET
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as book:
            names = book.namelist()
            if "content.xml" in names:
                return _ods(ET.fromstring(book.read("content.xml")))
            plain = lambda node: "".join(t.text or "" for t in node.iter() if t.tag.endswith("}t"))  # noqa: E731
            shared = [plain(si) for si in ET.fromstring(book.read("xl/sharedStrings.xml"))] if "xl/sharedStrings.xml" in names else []
            sheet = min((n for n in names if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", n)), key=lambda n: int(re.findall(r"\d+", n)[-1]))
            rows = []
            for row in (e for e in ET.fromstring(book.read(sheet)).iter() if e.tag.endswith("}row")):
                cells: dict[int, str] = {}
                for cell in row:
                    column = re.match(r"[A-Z]+", cell.get("r") or "")
                    at = _column(column.group()) if column else len(cells)
                    value = next((c.text for c in cell if c.tag.endswith("}v")), None)
                    kind = cell.get("t")
                    cells[at] = shared[int(value)] if kind == "s" and value is not None else plain(cell) if kind == "inlineStr" else re.sub(r"\.0$", "", value or "")
                if any(cells.values()):
                    rows.append([cells.get(i, "").strip() for i in range(max(cells) + 1)])
            return rows
    except (KeyError, ValueError, IndexError, zipfile.BadZipFile, ET.ParseError) as exc:
        raise Problem("unreadable", f"No se puede leer «{name}». Guárdalo como CSV e impórtalo otra vez.") from exc


def _column(letters: str) -> int:
    at = 0
    for letter in letters:
        at = at * 26 + ord(letter) - 64
    return at - 1


def _ods(root: Any) -> list[list[str]]:
    first = next((e for e in root.iter() if e.tag.endswith("}table")), None)
    rows = []
    for row in (e for e in (first.iter() if first is not None else ()) if e.tag.endswith("}table-row")):
        cells: list[str] = []
        for cell in row:
            repeat = next((int(v) for k, v in cell.attrib.items() if k.endswith("number-columns-repeated")), 1)
            text = " ".join("".join(p.itertext()) for p in cell if p.tag.endswith("}p")).strip()
            cells += [text] * (repeat if text or repeat < 50 else 1)
        while cells and not cells[-1]:
            cells.pop()
        if cells:
            rows.append(cells)
    return rows


def _with_header(rows: list[list[str]]) -> dict[str, Any]:
    if not rows:
        raise Problem("empty", "La lista está vacía.")
    width = max(len(r) for r in rows)
    rows = [r + [""] * (width - len(r)) for r in rows]
    fields = [_header_field(c) for c in rows[0]]
    header = sum(1 for f in fields if f) >= max(1, min(2, width)) and not any(re.fullmatch(r"\d+([.,]\d+)?", c) for c in rows[0])
    return {"kind": "table", "header": header, "columns": rows[0] if header else [f"Columna {i}" for i in range(1, width + 1)], "rows": rows[1:] if header else rows}


def _reads_as_lines(lines: list[str]) -> bool:
    return sum(1 for ln in lines if LINE.match(BOX.sub("", ln.strip()))) >= len(lines) * 0.5


def _lines(lines: list[str]) -> dict[str, Any]:
    """One piece per line, «12 Nombre», «12. Nombre (brillante) x2», «[x] 12 Nombre»; a line without a number that names what follows is a series."""
    marked = any(BOX.match(ln) for ln in lines)
    numbered = sum(1 for ln in lines if LINE.match(BOX.sub("", ln.strip()))) >= max(1, len(lines) * 0.4)
    rows, places, series, code = [], [], "", ""
    for at, ln in enumerate(lines, 1):
        box = BOX.match(ln)
        text = BOX.sub("", ln).strip() if box else re.sub(r"^\s*[-*•]\s+", "", ln).strip()
        quantity = ("1" if re.search(r"[xX✓✔☑]", box.group(1)) else "0") if box else ""
        found = LINE.match(text)
        heading = re.match(r"^#{1,4}\s+(.*)$", ln.strip()) or (re.match(r"^(.+?):\s*$", text) if not box else None)
        if heading or (numbered and not found and not box):
            series, code = _series_name((heading.group(1) if heading else text).strip())
            continue
        if times := TIMES.search(text):
            quantity, text = times.group(1) or times.group(2), text[: times.start()]
            found = LINE.match(text)
        number, name = (found.group("number"), found.group("name")) if found else ("", text)
        variant = ""
        if extra := re.search(r"\s*[(\[]([^()\[\]]{2,40})[)\]]\s*$", name):
            variant, name = extra.group(1).strip(), name[: extra.start()].strip()
        rows.append([series, code, number, name, variant, quantity])
        places.append(at)
    return {"kind": "lines", "header": True, "at": places, "columns": ["Serie", "Código de serie", "Número", "Nombre", "Versión", "Tengo" if marked else "Cantidad"], "rows": rows}


def _series_name(text: str) -> tuple[str, str]:
    """``Norte Boreal (NB1)`` and ``NB1 - Norte Boreal`` give the name and the code; a trailing count is left out."""
    text = re.sub(r"\s*[(\[]\s*\d+\s*(?:piezas|cartas|numeros|números|pieces|cards)?\s*[)\]]\s*$", "", text)
    if m := re.match(r"^(.*?)\s*[(\[]([A-Za-z]{1,5}\d{0,3})[)\]]$", text):
        return m.group(1).strip(), m.group(2)
    if m := re.match(r"^([A-Z]{1,5}\d{1,3})\s*[-–—:]\s*(.+)$", text):
        return m.group(2).strip(), m.group(1)
    return text, ""


# ---------------------------------------------------------------------- what each column is
def guess(found: dict[str, Any]) -> dict[str, int]:
    """``{field: column}`` from the headings and, without them, from what the cells look like. Each column is used once."""
    out: dict[str, int] = {}
    if found["header"]:
        claims = [(i, _header_field(c), _fold(c)) for i, c in enumerate(found["columns"])]
        for i, field, text in sorted(claims, key=lambda c: (c[1] != "" and c[2] not in HEADERS.get(c[1], ()), c[0])):
            if field and field not in out:
                out[field] = i
        if "value" not in out and "value_source" in out and "cost" in out and _fold(found["columns"][out["cost"]]) == "precio":
            out["value"] = out.pop("cost")
        return out
    for i in range(len(found["columns"])):
        cells = [r[i] for r in found["rows"][:200] if r[i]]
        if not cells:
            continue
        share = lambda test: sum(1 for c in cells if test(c)) / len(cells)  # noqa: E731
        field = ("barcode" if share(lambda c: bool(barcode(c))) > .8 else "number" if share(lambda c: bool(re.fullmatch(NUM, c.strip()))) > .8 and len(set(cells)) > len(cells) * .3
                 else "name" if share(lambda c: bool(re.search(r"[^\W\d_]{3}", c))) > .7 and len(set(cells)) > len(cells) * .5
                 else "series" if share(lambda c: bool(re.search(r"[^\W\d_]{2}", c))) > .7 else "")
        if field and field not in out:
            out[field] = i
        elif field == "number" and "quantity" not in out:
            out["quantity"] = i
    return out


def heading(found: dict[str, Any], columns: dict[str, int]) -> dict[str, Any]:
    """A first row whose number is a word, when the rest have numbers, is a heading nobody recognised."""
    at, rows = columns.get("number", -1), found["rows"]
    if found["header"] or not 0 <= at < len(found["columns"]) or len(rows) < 2 or re.search(r"\d", rows[0][at]) or not rows[0][at]:
        return found
    return {**found, "header": True, "columns": rows[0], "rows": rows[1:]} if sum(1 for r in rows[1:] if re.search(r"\d", r[at])) > (len(rows) - 1) / 2 else found


# ---------------------------------------------------------------------- rows ready to store
def _quantity(text: str) -> Optional[int]:
    folded = _fold(text)
    if folded in YES:
        return 1
    if folded in NOPE:
        return 0
    if folded in WORDS:
        return WORDS[folded]
    number = re.search(r"\d+", folded)
    return min(int(number.group()), 999) if number else None


def _date(text: str) -> str:
    text = str(text or "").strip()
    if not text:
        return ""
    if re.fullmatch(r"\d{5}", text):                     # a spreadsheet's day number
        return date.fromordinal(date(1899, 12, 30).toordinal() + int(text)).isoformat()
    if day := MT.parse_day(text):
        return day.isoformat()
    try:
        found = dates.parse_date(text)
    except Exception:  # noqa: BLE001 - whatever is written there is not a date
        found = None
    return (found.isoformat() if hasattr(found, "isoformat") else str(found))[:10] if found else ""


def records(found: dict[str, Any], columns: dict[str, int], *, series: str = "", value_source: str = "", value_date: str = "") -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """``(rows, problems)``. A problem is ``{line, code, text}`` and never stops the rest of the list."""
    known = {f: i for f, i in columns.items() if f in FIELDS and isinstance(i, int) and 0 <= i < len(found["columns"])}
    if not known.keys() & {"number", "name", "barcode"}:
        raise Problem("no_columns", "Hace falta saber qué columna es el número o el nombre.", "Columnas: " + ", ".join(found["columns"]))
    amounts = [r[known[f]] for f in ("cost", "value") if f in known for r in found["rows"]]
    mark, rows, problems = money.detect_decimal(amounts), [], []
    for i, raw in enumerate(found["rows"]):
        at = found["at"][i] if "at" in found else i + (2 if found["header"] else 1)
        cell = lambda f: raw[known[f]].strip() if f in known else ""  # noqa: E731
        row: dict[str, Any] = {f: cell(f) for f in ("series", "code", "number", "name", "variant", "rarity", "grade", "language", "place", "spot", "origin", "note")}
        if not (row["number"] or row["name"] or cell("barcode")):
            continue
        row["line"], row["series"] = at, row["series"] or series
        row["variant"] = "" if _fold(row["variant"]) in ("normal", "no", "0", "false", "estandar", "standard", "regular") else row["variant"]
        row["barcode"] = barcode(cell("barcode"))
        if cell("barcode") and not row["barcode"]:
            problems.append({"line": at, "code": "bad_barcode", "text": cell("barcode")})
        said = "quantity" in known and (found["kind"] == "table" or cell("quantity") != "")
        quantity = _quantity(cell("quantity")) if said else None         # None: the list does not say whether it is owned
        if said and quantity is None:
            problems.append({"line": at, "code": "bad_quantity", "text": cell("quantity")})
        row["quantity"] = quantity
        row["wanted"] = None if "wanted" not in known or not cell("wanted") else _fold(cell("wanted")) not in NOPE
        for field in ("cost", "value"):
            row[field] = money.parse_cents(cell(field), decimal=mark) if cell(field) else None
            if cell(field) and row[field] is None:
                problems.append({"line": at, "code": "bad_amount", "text": cell(field)})
        for field in ("acquired_on", "value_date"):
            row[field] = _date(cell(field))
            if cell(field) and not row[field]:
                problems.append({"line": at, "code": "bad_date", "text": cell(field)})
        row["value_source"], row["value_url"] = cell("value_source") or value_source, cell("value_url")
        row["value_date"] = row["value_date"] or value_date
        if row["value"] is not None and not (row["value_source"] and row["value_date"]):
            problems.append({"line": at, "code": "value_without_source" if not row["value_source"] else "value_without_date", "text": cell("value")})
            row["value"] = None
        rows.append(row)
    return rows, problems
