"""Reading what a person types in a hurry: «12, 14, 20-27, dos del 31», «todas menos 3 y 40-44», «NB2: 5 brillante», a barcode.

:func:`read` turns the text into lines, each with the piece it means or why it could not be told. It writes nothing."""
from __future__ import annotations

import re
from typing import Any, Iterable, Optional

from .. import maintenance as MT
from .store import Album, number_key

WORDS = {"un": 1, "una": 1, "uno": 1, "otra": 1, "otro": 1, "dos": 2, "tres": 3, "cuatro": 4, "cinco": 5, "seis": 6, "siete": 7, "ocho": 8, "nueve": 9, "diez": 10,
         "one": 1, "a": 1, "another": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10}
NUM = r"[^\W\d_]{0,5}[-.]?\d{1,5}[^\W\d_]{0,2}(?:\s?/\s?[^\W_]{0,3}\d{1,5})?"
QTY = r"\d{1,3}|" + "|".join(sorted(WORDS, key=len, reverse=True))
NO = r"(?:n[.º°]*\s?º?|num\.?|numero|no\.|#)?\s*"
ALL = re.compile(r"^(?:tod[ao]s?|la serie|all|everything|complet[ao]|entera|the (?:whole )?(?:series|set))(?:\s+(?:los numeros|las piezas|la serie|completa|of them|the numbers))*$")
EXCEPT = re.compile(r"\b(?:menos|salvo|excepto|quitando|except|but not|without|minus)\b")
RANGE = re.compile(rf"^(?:del?\s+(?:la\s+)?|from\s+)?{NO}({NUM})\s*(?:-|–|—|\.\.+|\bal?\b(?:\s+la\b)?|\bhasta\b(?:\s+(?:el|la)\b)?|\bto\b|\bthrough\b)\s*{NO}({NUM})(?=$|[\s(x×*])(.*)$")
OF = re.compile(rf"^({QTY})\s+(?:copias?\s+|copies\s+)?(?:del?|de la|de el|of|of the)\s+(?:la\s+|the\s+)?{NO}({NUM})(?=$|\W)(.*)$")
TIMES = re.compile(rf"^{NO}({NUM})\s*(?:[x×*]\s*(\d{{1,3}})|\(\s*[x×]?\s*(\d{{1,3}})\s*\))(?=$|\W)(.*)$")
TIMES_FIRST = re.compile(rf"^(\d{{1,3}})\s*[x×*]\s+{NO}({NUM})(?=$|\W)(.*)$")
ONE = re.compile(rf"^(?:(?:el|la|the)\s+)?{NO}({NUM})(?=$|[\s,(:.–-])(.*)$")
CODE = re.compile(r"^\d(?:[\s-]?\d){7,13}$")
MAX_LINES = 3000


def barcode(text: Any) -> str:
    """The digits of a barcode of 8, 12, 13 or 14; a 12-digit one is the 13-digit one without its leading zero."""
    digits = re.sub(r"[\s-]", "", str(text or ""))
    if not digits.isdigit() or len(digits) not in (8, 12, 13, 14):
        return digits.upper() if re.fullmatch(r"97[89]\d{9}[\dXx]", digits) else ""
    return "0" + digits if len(digits) == 12 else digits


def _parts(number: str) -> Optional[tuple[str, int, str]]:
    found = re.fullmatch(r"([^\W\d_]*)(\d+)([^\W\d_]*)", number_key(number))
    return (found.group(1), int(found.group(2)), found.group(3)) if found else None


class _Reader:
    def __init__(self, album: Album, series_id: str):
        self.album, self.series_id, self.default = album, series_id, series_id
        self.lines: list[dict[str, Any]] = []
        self.names: list[tuple[str, str]] = []           # every way of naming a series, the longest first
        for at, row in enumerate(album.series, 1):
            for name in (row["name"], row["code"]):
                if name:
                    self.names.append((MT.fold(name).strip(), row["id"]))
        self.names.sort(key=lambda n: -len(n[0]))
        self.ordinals = {f"serie {i}": s["id"] for i, s in enumerate(album.series, 1)}
        self.variants = sorted({MT.fold(p["variant"]) for p in album.pieces if p["variant"]}, key=len, reverse=True)
        self.grades = sorted(((MT.fold(g), g) for g in album.grades), key=lambda g: -len(g[0]))

    # ------------------------------------------------------------------ finding
    def series_at_start(self, text: str) -> tuple[str, str]:
        """``(series, rest)`` when the text opens with the name or code of a series; the series is '' when it does not."""
        for name, sid in [*self.names, *self.ordinals.items()]:
            if text == name:
                return sid, ""
            if text.startswith(name) and re.match(r"\s*[:,.–-]\s*|\s+", text[len(name):]):
                rest = re.sub(r"^\s*[:,.–-]?\s*", "", text[len(name):])
                if not rest or re.match(rf"(?:{QTY}|{NUM}|tod|all|del?\s|from\s|n|#|complet)", rest):
                    return sid, rest
        return "", text

    def by_number(self, number: str) -> tuple[list[dict[str, Any]], bool]:
        """The versions of a number, and whether more than one series could be meant."""
        key = number_key(number)
        if self.series_id:
            here = self.album.keyed.get((self.series_id, key), [])
            if here:
                return here, False
        groups = [self.album.keyed[(s["id"], key)] for s in self.album.series if (s["id"], key) in self.album.keyed]
        if self.series_id and self.default == "":        # a series was named: the number is missing from it
            return [], False
        if len(groups) == 1:
            return groups[0], False
        return ([p for g in groups for p in g[:1]], True) if groups and not self.series_id else ([], False)

    def tail(self, text: str) -> dict[str, Any]:
        """What follows a number: version, condition, and whatever is not understood."""
        rest, out = " " + re.sub(r"[()]", " ", text).strip(" .:–-") + " ", {}
        for name in self.variants:
            if f" {name} " in rest:
                out["variant"], rest = name, rest.replace(f" {name} ", " ", 1)
                break
        for name, grade in self.grades:
            if f" {name} " in rest:
                out["grade"], rest = grade, rest.replace(f" {name} ", " ", 1)
                break
        rest = re.sub(r"\b(?:repetid[ao]s?|veces|vez|times|copias?|copies|ud|uds|en|de|la|el|y|and)\b", " ", rest).strip()
        return {**out, "extra": re.sub(r"\s+", " ", rest)}

    # ------------------------------------------------------------------ writing lines
    def add(self, text: str, number: str, quantity: int, tail: dict[str, Any]) -> None:
        rows, doubt = self.by_number(number)
        line = {"text": text, "number": number.strip(), "quantity": max(1, min(quantity, 999)), "grade": tail.get("grade", ""), "series_id": self.series_id}
        if doubt:
            self.lines.append({**line, "status": "ambiguous", "choices": [p["id"] for p in rows]})
            return
        if not rows:
            self.lines.append({**line, "status": "unknown"})
            return
        wanted = tail.get("variant")
        named = [p for p in rows if wanted and MT.fold(p["variant"]) == wanted]
        piece = (named or rows)[0]
        extra = tail.get("extra") or ""
        if extra and not (set(extra.split()) & set(re.findall(r"\w+", MT.fold(" ".join([piece["name"], piece["variant"], piece["rarity"]]))))):
            line["ignored"] = extra
        if wanted and not named:
            line["ignored"] = " ".join(x for x in (wanted, line.get("ignored")) if x)
        self.lines.append({**line, "status": "found", "piece_id": piece["id"], **({"versions": [p["id"] for p in rows]} if len(rows) > 1 else {})})

    def span(self, first: str, last: str) -> Optional[list[str]]:
        a, b = _parts(first), _parts(last)
        if not a or not b or (b[0] and b[0] != a[0]) or a[2] or b[2] or not 0 <= b[1] - a[1] < MAX_LINES:
            return None
        return [f"{a[0]}{n}" for n in range(a[1], b[1] + 1)]

    def one(self, chunk: str, text: str) -> None:
        sid, rest = self.series_at_start(chunk)
        if sid:
            self.series_id = sid
            if not rest:
                return
            chunk = rest
        if CODE.match(chunk) and barcode(chunk):
            code = barcode(chunk)
            piece = self.album.by_id.get(self.album.codes.get(code, ""))
            self.lines.append({"text": text, "code": code, "quantity": 1, "grade": "", "series_id": piece["series_id"] if piece else self.series_id,
                               **({"status": "found", "piece_id": piece["id"], "number": piece["number"]} if piece else {"status": "new_code", "number": ""})})
            return
        if ALL.match(chunk):
            for piece in self.album.slots(self.series_id):
                self.lines.append({"text": text, "number": piece["number"], "quantity": 1, "grade": "", "series_id": piece["series_id"], "status": "found", "piece_id": piece["id"]})
            return
        if found := RANGE.match(chunk):
            numbers = self.span(found.group(1), found.group(2))
            if numbers:
                tail = self.tail(found.group(3))
                times = re.search(r"[x×*]\s*(\d{1,3})", found.group(3))
                for number in numbers:
                    self.add(text, number, int(times.group(1)) if times else 1, {**tail, "extra": "" if times else tail["extra"]})
                return
        if found := OF.match(chunk):
            quantity = found.group(1)
            self.add(text, found.group(2), WORDS.get(quantity) or int(quantity), self.tail(found.group(3)))
            return
        if found := TIMES_FIRST.match(chunk):            # «2x 31»: with a space after the cross, the quantity comes first
            self.add(text, found.group(2), int(found.group(1)), self.tail(found.group(3)))
            return
        if found := TIMES.match(chunk):
            number, quantity = found.group(1), int(found.group(2) or found.group(3))
            if found.group(2) and number.isdigit() and int(number) < quantity and self.by_number(str(quantity))[0]:      # «2x31»: the small one is how many
                number, quantity = str(quantity), int(number)
            self.add(text, number, quantity, self.tail(found.group(4)))
            return
        if found := ONE.match(chunk):
            self.add(text, found.group(1), 1, self.tail(found.group(2)))
            return
        self.by_name(chunk, text)

    def by_name(self, chunk: str, text: str) -> None:
        words = re.findall(r"\w+", chunk)
        hits = [p for p in self.album.pieces if words and all(w in MT.fold(f"{p['name']} {p['variant']}") for w in words) and (not self.series_id or p["series_id"] == self.series_id)]
        hits = hits or [p for p in self.album.pieces if words and all(w in MT.fold(f"{p['name']} {p['variant']}") for w in words)]
        exact = [p for p in hits if MT.fold(p["name"]) == chunk]
        line = {"text": text, "number": "", "quantity": 1, "grade": "", "series_id": self.series_id}
        if len(exact) == 1 or len(hits) == 1:
            piece = (exact if len(exact) == 1 else hits)[0]
            self.lines.append({**line, "status": "found", "piece_id": piece["id"], "number": piece["number"], "series_id": piece["series_id"]})
        else:
            self.lines.append({**line, "status": "ambiguous", "choices": [p["id"] for p in (exact or hits)[:12]]} if hits else {**line, "status": "unknown"})

    def row(self, raw: str) -> None:
        shown = re.sub(r"^\s*(?:[-*•+]\s+|\[[ xX]?\]\s*)", "", raw).strip(" .;,")
        text = MT.fold(shown).strip()
        if not text:
            return
        head, colon, rest = text.partition(":")
        if colon and re.search(r"[^\W\d_]", head):
            sid, left = self.series_at_start(head.strip())
            if sid and not left:
                self.series_id, text = sid, rest.strip()
            elif not re.search(r"\d", head) or not re.match(rf"^\s*{NUM}\s*$", head):
                if self.album.series and not sid:
                    self.lines.append({"text": shown[: len(head)], "number": "", "quantity": 1, "grade": "", "series_id": "", "status": "no_series"})
                    return
        body, *left_out = EXCEPT.split(text, maxsplit=1)
        start = len(self.lines)
        for chunk in _chunks(body):
            self.one(chunk, chunk)
            if len(self.lines) > MAX_LINES:
                return
        if left_out:
            mine, self.lines = self.lines[start:], self.lines[:start]
            before = self.series_id
            for chunk in _chunks(left_out[0]):
                self.one(chunk, chunk)
            out = {(ln.get("piece_id") or number_key(ln["number"])) for ln in self.lines[start:]}
            self.lines, self.series_id = self.lines[:start], before
            self.lines += [ln for ln in mine if (ln.get("piece_id") or number_key(ln["number"])) not in out]


def _chunks(text: str) -> Iterable[str]:
    for part in re.split(r"[,;\n]+|\s\+\s", text):
        part = part.strip(" .")
        halves = [h.strip() for h in re.split(r"\s(?:y|e|and|&)\s", part)]
        number = rf"^(?:{QTY})?\s*(?:del?|de la|of)?\s*{NO}{NUM}"
        yield from ((h for h in halves if h) if len(halves) > 1 and all(re.match(number, h) for h in halves) else ([part] if part else []))


def read(album: Album, text: str, series_id: str = "") -> list[dict[str, Any]]:
    """The lines of a quick entry, equal ones added together, in the order they were written.

    ``status`` is ``found`` (with ``piece_id``), ``ambiguous`` (``choices``), ``unknown`` (no such number or name), ``new_code`` (a barcode
    not seen before) or ``no_series`` (a heading that names no series). ``versions`` lists the versions of a number that has several."""
    reader = _Reader(album, series_id)
    text = re.sub(r"(?<=\d)[ \t]*\n(?=\s*\d)", ",\n", str(text or ""))[:200_000]
    for raw in text.split("\n"):
        if len(reader.lines) > MAX_LINES:
            break
        reader.row(raw)
    out: list[dict[str, Any]] = []
    seen: dict[tuple[Any, ...], dict[str, Any]] = {}
    for line in reader.lines[:MAX_LINES]:
        key = (line["status"], line.get("piece_id") or line.get("code") or (line["series_id"], number_key(line["number"]) or line["text"]), line["grade"])
        if key in seen:
            seen[key]["quantity"] += line["quantity"]
        else:
            seen[key] = line
            out.append(line)
    return out


def compact(numbers: Iterable[str]) -> str:
    """``3, 7, 12-15``: numbers in order with runs folded, the way swap lists are written."""
    out: list[str] = []
    run: list[tuple[str, tuple[str, int, str]]] = []

    def close() -> None:
        if len(run) > 2:
            out.append(f"{run[0][0]}-{run[-1][0]}")
        else:
            out.extend(r[0] for r in run)
        run.clear()
    for number in numbers:
        parts = _parts(number)
        if run and (not parts or parts[2] or parts[0] != run[-1][1][0] or parts[1] != run[-1][1][1] + 1):
            close()
        if not parts or parts[2]:
            out.append(number)
        else:
            run.append((number, parts))
    close()
    return ", ".join(out)
