"""Paper labels: the layout of a sheet and the PDF, in millimetres and with the standard library.

:func:`layout` places labels on the stickers of a sheet, from the slot the person chooses (a half-used sheet goes back
in the printer), and says which code each one got. :func:`pdf` and :func:`page_svg` draw exactly that layout, so the
preview is the print. Codes are vector rectangles; the text is set in Helvetica, which every PDF reader has."""
from __future__ import annotations

import unicodedata
import zlib
from typing import Any, Iterable, Optional

from .hoard_link import codes

MM = 72 / 25.4
PAPER_MODULE_MM = 0.35          # smallest module a phone reads well from a home printer
MAX_MODULE_MM = 1.0             # beyond this a code only takes room from the text
PADDING_MM = 1.5

# name -> page, stickers across and down, sticker size and the distance between stickers; the block is centred on the page.
# ``code`` is the number the makers of that die-cut share, printed on the packet.
TEMPLATES: dict[str, dict[str, Any]] = {
    "a4-21": {"page": (210, 297), "cols": 3, "rows": 7, "w": 63.5, "h": 38.1, "gap_x": 2.54, "gap_y": 0, "code": "L7160"},
    "a4-24": {"page": (210, 297), "cols": 3, "rows": 8, "w": 63.5, "h": 33.9, "gap_x": 2.54, "gap_y": 0, "code": "L7159"},
    "a4-24-full": {"page": (210, 297), "cols": 3, "rows": 8, "w": 70, "h": 37, "gap_x": 0, "gap_y": 0, "code": "3474"},
    "a4-40": {"page": (210, 297), "cols": 4, "rows": 10, "w": 52.5, "h": 29.7, "gap_x": 0, "gap_y": 0, "code": "3651"},
    "a4-48": {"page": (210, 297), "cols": 4, "rows": 12, "w": 45.7, "h": 21.2, "gap_x": 2.54, "gap_y": 0, "code": "L4736"},
    "a4-65": {"page": (210, 297), "cols": 5, "rows": 13, "w": 38.1, "h": 21.2, "gap_x": 2.54, "gap_y": 0, "code": "L7651"},
    "a4-189": {"page": (210, 297), "cols": 7, "rows": 27, "w": 25.4, "h": 10, "gap_x": 2.54, "gap_y": 0, "code": "L4731"},
    "a4-14": {"page": (210, 297), "cols": 2, "rows": 7, "w": 99.1, "h": 38.1, "gap_x": 2.54, "gap_y": 0, "code": "L7163"},
    "a4-8": {"page": (210, 297), "cols": 2, "rows": 4, "w": 99.1, "h": 67.7, "gap_x": 2.54, "gap_y": 0, "code": "L7165"},
    "letter-30": {"page": (215.9, 279.4), "cols": 3, "rows": 10, "w": 66.675, "h": 25.4, "gap_x": 3.175, "gap_y": 0, "code": "5160"},
    "roll-62x29": {"page": (62, 29), "cols": 1, "rows": 1, "w": 62, "h": 29, "gap_x": 0, "gap_y": 0, "code": ""},
    "roll-57x32": {"page": (57, 32), "cols": 1, "rows": 1, "w": 57, "h": 32, "gap_x": 0, "gap_y": 0, "code": ""},
    "roll-50x30": {"page": (50, 30), "cols": 1, "rows": 1, "w": 50, "h": 30, "gap_x": 0, "gap_y": 0, "code": ""},
    "roll-40x30": {"page": (40, 30), "cols": 1, "rows": 1, "w": 40, "h": 30, "gap_x": 0, "gap_y": 0, "code": ""},
}
DEFAULT_TEMPLATE = "a4-21"

# Advance widths of Helvetica and Helvetica-Bold, characters 32 to 126, in thousandths of the size.
_REGULAR = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, *[556] * 10, 278, 278, 584, 584, 584, 556,
            1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
            667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556,
            333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584]
_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, *[556] * 10, 333, 333, 584, 584, 584, 611,
         975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
         667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611,
         389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584]


def printable(text: Any) -> str:
    """``text`` with only characters Helvetica has: accents stay, the rest loses its marks or becomes ``?``."""
    out = []
    for char in " ".join(str(text or "").replace("›", ",").split()):
        try:
            char.encode("cp1252")
            out.append(char)
        except UnicodeEncodeError:
            plain = unicodedata.normalize("NFKD", char).encode("ascii", "ignore").decode()
            out.append(plain or "?")
    return "".join(out)


def text_width(text: str, size: float, bold: bool = False) -> float:
    """Width in the unit of ``size``."""
    table, total = _BOLD if bold else _REGULAR, 0
    for char in text:
        base = unicodedata.normalize("NFD", char)[0]
        total += table[ord(base) - 32] if 32 <= ord(base) <= 126 else 556
    return total * size / 1000


def wrap(text: str, width: float, size: float, bold: bool, max_lines: int) -> list[str]:
    """``text`` in at most ``max_lines`` lines; what does not fit ends in an ellipsis."""
    fits = lambda s: text_width(s, size, bold) <= width + 1e-6  # noqa: E731
    lines: list[str] = []
    line = ""
    for word in text.split():
        while not fits(word) and len(word) > 1:            # a word wider than the label breaks where it has to
            cut = len(word)
            head = line + " " if line else ""
            while cut > 1 and not fits(head + word[:cut]):
                cut -= 1
            if cut <= 2 and line:
                lines.append(line)
                line = ""
                continue
            lines.append(head + word[:cut])
            line, word = "", word[cut:]
        trial = f"{line} {word}".strip()
        if fits(trial):
            line = trial
        else:
            lines.append(line)
            line = word
    if line:
        lines.append(line)
    if len(lines) > max_lines:
        lines = lines[:max_lines]
        last = lines[-1] + "…"
        while len(last) > 1 and not fits(last):
            last = last[:-2].rstrip(" ·,") + "…"
        lines[-1] = last
    return lines


def template(name: str, custom: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    """The geometry of a sheet. ``custom`` gives ``page_w, page_h, cols, rows, w, h, gap_x, gap_y`` and, when the block of
    stickers is not centred, ``left`` and ``top``."""
    if custom:
        try:
            t = {"page": (float(custom.get("page_w") or 210), float(custom.get("page_h") or 297)), "cols": int(custom["cols"]), "rows": int(custom["rows"]),
                 "w": float(custom["w"]), "h": float(custom["h"]), "gap_x": float(custom.get("gap_x") or 0), "gap_y": float(custom.get("gap_y") or 0)}
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError("La hoja necesita cols, rows, w y h en milímetros.") from exc
        for key in ("left", "top"):
            if custom.get(key) is not None:
                t[key] = float(custom[key])
        if not (1 <= t["cols"] <= 30 and 1 <= t["rows"] <= 60 and t["w"] >= 6 and t["h"] >= 6 and t["gap_x"] >= 0 and t["gap_y"] >= 0):
            raise ValueError("Cada etiqueta mide al menos 6 mm de lado.")
    elif name in TEMPLATES:
        t = dict(TEMPLATES[name])
    else:
        raise ValueError(f"No hay ninguna hoja «{name}».")
    page_w, page_h = t["page"]
    block_w = t["cols"] * t["w"] + (t["cols"] - 1) * t["gap_x"]
    block_h = t["rows"] * t["h"] + (t["rows"] - 1) * t["gap_y"]
    t.setdefault("left", (page_w - block_w) / 2)
    t.setdefault("top", (page_h - block_h) / 2)
    if t["left"] < -0.3 or t["top"] < -0.3 or t["left"] + block_w > page_w + 0.3 or t["top"] + block_h > page_h + 0.3:
        raise ValueError("Las etiquetas no caben en la hoja.")
    return t


def design(label: dict[str, Any], w: float, h: float, *, prefer: str = "auto", module_mm: float = PAPER_MODULE_MM) -> dict[str, Any]:
    """One sticker: ``{code, x, y, texts}`` relative to its corner. ``label`` is ``{link, code, title, lines}``.

    The code goes beside the text, or above it on a tall sticker; on a sticker with no room for both, the text gives way."""
    pad = min(PADDING_MM, w * 0.06, h * 0.08)
    inner_w, inner_h = w - 2 * pad, h - 2 * pad
    tall = h > w * 1.25
    biggest = min(inner_w, inner_h * 0.62) if tall else min(inner_h, inner_w * 0.5)
    code = None
    for share in (biggest, min(inner_w, inner_h)):
        try:
            code = codes.fit_code(label.get("link") or "", label["code"], share, share, module_mm, prefer=prefer, max_module_mm=MAX_MODULE_MM)
        except codes.CodeError:
            continue
        if code["link"] or not label.get("link") or prefer != "auto":
            break
        # only the bare code fits beside the text: a link is worth more than the text only when it leaves some room for it
        try:
            bigger = codes.fit_code(label["link"], "", min(inner_w * 0.68, inner_h), min(inner_w * 0.68, inner_h), module_mm, max_module_mm=MAX_MODULE_MM)
            code = bigger
        except codes.CodeError:
            pass
        break
    if code is None:
        code = codes.fit_code(label.get("link") or "", label["code"], inner_w, inner_h, module_mm, prefer=prefer, max_module_mm=MAX_MODULE_MM)
    # the quiet zone may use the padding, and it is the gap between the code and the text
    cw, ch = code["width_mm"], code["height_mm"]
    if tall:
        cx, cy = (w - cw) / 2, pad
        box = (pad, pad + ch, inner_w, inner_h - ch)
    else:
        cx, cy = pad, (h - ch) / 2
        box = (pad + cw, pad, inner_w - cw, inner_h)
    texts: list[dict[str, Any]] = []
    bx, by, bw, bh = box
    if bw >= 5 and bh >= 2:
        title = printable(label.get("title"))
        extra = [printable(t) for t in label.get("lines") or [] if printable(t)]
        best: Optional[list[tuple[str, float, bool]]] = None
        for size in (5.2, 4.6, 4.0, 3.5, 3.1, 2.7, 2.3, 2.0, 1.8):          # millimetres; 1.8 mm is 5 pt
            small = max(1.7, min(size * 0.72, 2.8))
            rows = [(label["code"], small, False)]
            room = bh - small * 1.25
            keep: list[tuple[str, float, bool]] = []
            for line in extra[:2]:
                if room - small * 1.25 >= size * 1.15:
                    keep += [(piece, small, False) for piece in wrap(line, bw, small, False, 1)]
                    room -= small * 1.25
            lines_max = int(room / (size * 1.15))
            if title and lines_max < 1:
                continue
            wrapped = wrap(title, bw, size, True, lines_max) if title else []
            best = [(piece, size, True) for piece in wrapped] + keep + rows
            whole = not any(piece.endswith("…") for piece in wrapped) and not _broken(title, wrapped)
            if whole and (size <= 2.7 or len(keep) == len(extra[:2])):
                break
        if best is None and bh >= 1.7:
            best = [(label["code"], min(2.4, bh * 0.8), False)]
        best = [row for row in best or [] if text_width(row[0], row[1], row[2]) <= bw + 0.01]
        total = sum(size * (1.15 if bold else 1.25) for _, size, bold in best)
        y = by + max(0.0, (bh - total) / 2)
        for piece, size, bold in best:
            step = size * (1.15 if bold else 1.25)
            x = bx + (bw - text_width(piece, size, bold)) / 2 if tall else bx
            texts.append({"x": x, "y": y + size * 0.86, "size": size, "bold": bold, "text": piece, "muted": not bold})
            y += step
    return {"code": code, "x": cx, "y": cy, "texts": texts}


def _broken(title: str, lines: list[str]) -> bool:
    return " ".join(lines) != " ".join(title.split())


def layout(labels: list[dict[str, Any]], *, name: str = DEFAULT_TEMPLATE, custom: Optional[dict[str, Any]] = None, start: int = 1,
           copies: int = 1, prefer: str = "auto", offset_x: float = 0.0, offset_y: float = 0.0, module_mm: float = PAPER_MODULE_MM) -> dict[str, Any]:
    """``labels`` on as many pages as needed, from slot ``start`` (1 is top left, then across). ``offset_*`` corrects a
    printer that draws a little to one side."""
    sheet = template(name, custom)
    slots = sheet["cols"] * sheet["rows"]
    if not 1 <= start <= slots:
        raise ValueError(f"El primer hueco va de 1 a {slots}.")
    pages: list[list[dict[str, Any]]] = []
    at = start - 1
    for label in [label for label in labels for _ in range(copies)]:
        page, slot = divmod(at, slots)
        while len(pages) <= page:
            pages.append([])
        row, col = divmod(slot, sheet["cols"])
        placed = design(label, sheet["w"], sheet["h"], prefer=prefer, module_mm=module_mm)
        pages[page].append({**placed, "label": label, "slot": slot + 1,
                            "left": sheet["left"] + col * (sheet["w"] + sheet["gap_x"]) + offset_x,
                            "top": sheet["top"] + row * (sheet["h"] + sheet["gap_y"]) + offset_y})
        at += 1
    return {"sheet": sheet, "slots": slots, "pages": pages, "next_slot": at % slots + 1, "used": sum(map(len, pages))}


def pdf(plan: dict[str, Any], *, outline: bool = False, title: str = "") -> bytes:
    page_w, page_h = plan["sheet"]["page"]
    objects: list[bytes] = [b"", b"", b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>",
                            b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold/Encoding/WinAnsiEncoding>>"]
    kids = []
    num = lambda v: f"{v:.3f}".rstrip("0").rstrip(".") or "0"  # noqa: E731
    for page in plan["pages"]:
        out = [f"{num(MM)} 0 0 {num(-MM)} 0 {num(page_h * MM)} cm"]            # millimetres from the top left
        if outline:
            out.append("0.1 w 0.7 G")
            out += [f"{num(s['left'])} {num(s['top'])} {num(plan['sheet']['w'])} {num(plan['sheet']['h'])} re S" for s in page]
        out.append("0 g")
        for s in page:
            code, m = s["code"], s["code"]["module_mm"]
            x0, y0 = s["left"] + s["x"] + code["quiet"] * m, s["top"] + s["y"] + code["quiet"] * m
            # one path per code: a printer driver cannot leave hairlines between its rectangles
            out += [f"{num(x0 + x * m)} {num(y0 + y * m)} {num(a * m)} {num(b * m)} re" for x, y, a, b in codes.runs(code["matrix"])]
            out.append("f")
        out.append("BT")
        for s in page:
            for t in s["texts"]:
                raw = t["text"].encode("cp1252", "replace").replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)")
                out.append(f"{'0.25' if t['muted'] else '0'} g /F{2 if t['bold'] else 1} {num(t['size'])} Tf "
                           f"1 0 0 -1 {num(s['left'] + t['x'])} {num(s['top'] + t['y'])} Tm ({raw.decode('latin-1')}) Tj")
        out.append("ET")
        stream = zlib.compress("\n".join(out).encode("latin-1"))
        objects.append(b"<</Length %d/Filter/FlateDecode>>stream\n" % len(stream) + stream + b"\nendstream")
        objects.append(b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 %s %s]/Resources<</Font<</F1 3 0 R/F2 4 0 R>>>>/Contents %d 0 R>>"
                       % (num(page_w * MM).encode(), num(page_h * MM).encode(), len(objects)))
        kids.append(b"%d 0 R" % len(objects))
    # the print dialog opens at 100 %: scaling moves the labels off the stickers
    objects[0] = b"<</Type/Catalog/Pages 2 0 R/ViewerPreferences<</PrintScaling/None>>>>"
    objects[1] = b"<</Type/Pages/Count %d/Kids[%s]>>" % (len(kids), b" ".join(kids))
    objects.append(b"<</Title<feff%s>>>" % title.encode("utf-16-be").hex().encode())
    body, offsets = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"), []
    for i, data in enumerate(objects, 1):
        offsets.append(len(body))
        body += b"%d 0 obj\n" % i + data + b"\nendobj\n"
    xref = len(body)
    body += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offsets)
    body += b"trailer\n<</Size %d/Root 1 0 R/Info %d 0 R>>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, len(objects), xref)
    return bytes(body)


def page_svg(plan: dict[str, Any], index: int = 0) -> str:
    """One page of the same layout for the screen, with the stickers drawn so the empty slots show."""
    sheet = plan["sheet"]
    page_w, page_h = sheet["page"]
    esc = lambda t: t.replace("&", "&amp;").replace("<", "&lt;")  # noqa: E731
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {page_w} {page_h}"><rect width="{page_w}" height="{page_h}" fill="#fff"/>']
    for slot in range(plan["slots"]):
        row, col = divmod(slot, sheet["cols"])
        x, y = sheet["left"] + col * (sheet["w"] + sheet["gap_x"]), sheet["top"] + row * (sheet["h"] + sheet["gap_y"])
        out.append(f'<rect class="slot" data-slot="{slot + 1}" x="{x:.2f}" y="{y:.2f}" width="{sheet["w"]}" height="{sheet["h"]}" rx="1" '
                   f'fill="#fff" stroke="#c9c9c9" stroke-width=".25"/>')
    out.append('<g pointer-events="none">')
    for s in plan["pages"][index] if index < len(plan["pages"]) else []:
        code, m = s["code"], s["code"]["module_mm"]
        x0, y0 = s["left"] + s["x"] + code["quiet"] * m, s["top"] + s["y"] + code["quiet"] * m
        out.append('<path fill="#000" d="' + "".join(f"M{x0 + x * m:.3f} {y0 + y * m:.3f}h{a * m:.3f}v{b * m:.3f}h-{a * m:.3f}z"
                                                    for x, y, a, b in codes.runs(code["matrix"])) + '"/>')
        for t in s["texts"]:
            weight, fill = (700, "#000") if t["bold"] else (400, "#444")
            out.append(f'<text x="{s["left"] + t["x"]:.2f}" y="{s["top"] + t["y"]:.2f}" font-size="{t["size"]}" font-family="Helvetica,Arial,sans-serif" '
                       f'font-weight="{weight}" fill="{fill}">{esc(t["text"])}</text>')
    return "".join(out) + "</g></svg>"


def summary(plan: dict[str, Any], codes_seen: Iterable[str] = ()) -> list[dict[str, Any]]:
    """What each label carries, once per code: which symbol, how large, and whether a phone camera opens it by itself."""
    seen, rows = set(codes_seen), []
    for page in plan["pages"]:
        for s in page:
            if s["label"]["code"] in seen:
                continue
            seen.add(s["label"]["code"])
            c = s["code"]
            rows.append({"code": s["label"]["code"], "title": s["label"].get("title"), "symbol": c["kind"], "opens": c["opens"],
                         "module_mm": round(c["module_mm"], 2), "size_mm": round(c["width_mm"], 1)})
    return rows
