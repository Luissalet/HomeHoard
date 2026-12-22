"""Which piece a loose text is talking about: what a photo says, the title of an advert, the line of an order.

The words are compared with the names of the collection letting some letters be wrong, because they come from OCR or from someone
in a hurry; numbers such as ``012/088`` say the number and the size of the series at once."""
from __future__ import annotations

import re
from collections import defaultdict
from typing import Any, Iterable

from .. import maintenance as MT
from .entry import NUM, barcode
from .store import Album, number_key

OF_TOTAL = re.compile(r"(?<![\w/.,])([a-z]{0,4}\s?-?[0-9oilsb]{1,4})\s?[/|]\s?([a-z]{0,3}[0-9oilsb]{1,4})(?![\w/])")
LOOKS = str.maketrans("oilsb", "01158")
NAMED = re.compile(rf"(?:n[.º°]\s*º?|num\.?|numero|#|no\.|vol(?:umen)?\.?|tomo)\s*({NUM})")
LOOSE = re.compile(r"(?<![\w.,/€$-])([a-z]{0,4}-?\d{1,4}[a-z]?)(?![\w.,/]*[€$\d])")
SURE, MAYBE = 0.68, 0.34


def _grams(word: str) -> set[str]:
    padded = f" {word} "
    return {padded[i:i + 3] for i in range(len(padded) - 2)}


def _words(text: str) -> list[str]:
    return [w for w in re.findall(r"[^\W_]+", MT.fold(text)) if len(w) > 1 or w.isdigit()]


class Matcher:
    """The names of an album ready to be compared: built once, used for every text of a photo."""

    def __init__(self, album: Album):
        self.album = album
        self.words: dict[str, set[str]] = defaultdict(set)              # word -> pieces that carry it
        self.of: dict[str, list[str]] = {}
        for piece in album.pieces:
            words = [w for w in _words(piece["name"]) if not w.isdigit()]
            self.of[piece["id"]] = words
            for word in words:
                self.words[word].add(piece["id"])
        self.grams: dict[str, set[str]] = defaultdict(set)
        self.gramset = {word: _grams(word) for word in self.words}
        for word, grams in self.gramset.items():
            for gram in grams:
                self.grams[gram].add(word)
        many = max(1, len(album.pieces))
        self.weight = {word: 1 / (1 + 9 * len(ids) / many) * min(1.0, len(word) / 4) for word, ids in self.words.items()}       # a common word says little
        sizes = defaultdict(int)
        for piece in album.pieces:
            sizes[piece["series_id"]] += 1
        self.sizes = {s["id"]: {n for n in (s["total"], sizes[s["id"]], *self._printed(s["id"])) if n} for s in album.series}
        self.variants = sorted({MT.fold(p["variant"]) for p in album.pieces if p["variant"]}, key=len, reverse=True)

    def _printed(self, series_id: str) -> set[int]:
        """The totals written in the numbers themselves (``012/088``)."""
        out = set()
        for piece in self.album.pieces:
            if piece["series_id"] == series_id and "/" in piece["number"]:
                tail = re.findall(r"\d+", piece["number"].split("/")[1])
                out.add(int(tail[0]) if tail else 0)
        return out

    def _like(self, word: str) -> dict[str, float]:
        """Words of the collection written like this one, with how alike they are."""
        if word in self.words:
            return {word: 1.0}
        if len(word) < 4:
            return {}
        grams, seen = _grams(word), defaultdict(int)
        for gram in grams:
            for other in self.grams.get(gram, ()):
                seen[other] += 1
        out = {}
        for other, shared in seen.items():
            alike = 2 * shared / (len(grams) + len(self.gramset[other]))
            if alike >= 0.5 and abs(len(other) - len(word)) <= 3:
                out[other] = alike
        return out

    def _numbers(self, folded: str) -> tuple[list[tuple[str, int]], set[str], set[str]]:
        totals = []
        for a, b in OF_TOTAL.findall(folded):                      # «NC 010/110»: the letters may be the code of the series or part of the number
            letters, digits = re.fullmatch(r"((?:[a-z]{1,4}[\s-]+|[a-z]{2,4}(?=[0-9o]))?)[\s-]*(.*)", a).groups()
            total = int(re.sub(r"\D", "", b.translate(LOOKS)) or 0)
            totals += [(key, total) for key in dict.fromkeys((number_key(letters + digits.translate(LOOKS)), number_key(digits.translate(LOOKS)))) if re.search(r"\d", key)]
        rest = OF_TOTAL.sub(" ", folded)
        return totals, {number_key(n) for n in NAMED.findall(rest)}, {number_key(n) for n in LOOSE.findall(rest)}

    def find(self, text: str, *, codes: Iterable[str] = (), series_id: str = "", limit: int = 5) -> list[dict[str, Any]]:
        """``[{piece_id, score, why}]``, the best first. ``why``: code, number, name or both."""
        known = [self.album.codes[c] for c in (barcode(c) for c in codes) if c in self.album.codes]
        if known:
            return [{"piece_id": pid, "score": 1.0, "why": "code"} for pid in dict.fromkeys(known)][:limit]
        folded = MT.fold(text)
        totals, named, loose = self._numbers(folded)
        spoken = {s["id"] for s in self.album.series if any(n and re.search(rf"(?<!\w){re.escape(MT.fold(n))}(?!\w)", folded) for n in (s["name"], s["code"]))}
        heard: dict[str, float] = {}
        for word in set(_words(text)):
            for other, alike in self._like(word).items():
                heard[other] = max(alike, heard.get(other, 0))
        pool = {pid for word in heard for pid in self.words[word]}
        for number, total in totals:
            for series in self.album.series:
                pool |= {p["id"] for p in self.album.keyed.get((series["id"], number), ())}
        for number in named | (loose if spoken or series_id else set()):
            for sid in ({series_id} if series_id else spoken or self.album.series_by_id):
                pool |= {p["id"] for p in self.album.keyed.get((sid, number), ())}
        version = next((v for v in self.variants if re.search(rf"(?<!\w){re.escape(v)}(?!\w)", folded)), "")
        out = []
        for pid in pool:
            piece = self.album.by_id[pid]
            words = self.of[pid]
            whole = sum(self.weight[w] for w in words)
            name = sum(self.weight[w] * heard.get(w, 0) for w in words) / whole if whole else 0.0
            sizes = self.sizes.get(piece["series_id"], ())
            number = max([0.0, *(1.0 if total in sizes else 0.45 for key, total in totals if key == piece["key"])]) if totals else 0.0
            if not number and piece["key"]:
                number = 0.8 if piece["key"] in named else 0.5 if piece["key"] in loose else 0.0
            wrong = bool(totals) and not number
            place = 0.12 if piece["series_id"] in spoken else 0.06 if piece["series_id"] == series_id else -0.1 if spoken else 0.0
            score = 0.6 * name + 0.38 * number + place + (0.1 if number >= 0.8 and name < 0.2 and (piece["series_id"] in spoken or number == 1.0) and len(words) else 0.0)
            score += 0.03 if MT.fold(piece["variant"]) == version else -0.03
            score *= 0.8 if wrong else 1.0
            out.append({"piece_id": pid, "score": round(max(0.0, min(1.0, score)), 3), "why": "both" if number and name >= 0.5 else "number" if number else "name"})
        out.sort(key=lambda r: (-r["score"], self.album.by_id[r["piece_id"]]["position"]))
        return [r for r in out if r["score"] >= 0.15][:limit]

    def verdict(self, found: list[dict[str, Any]]) -> str:
        """``sure`` when the first answer stands well apart from the next, ``maybe`` when it is worth offering, ``no`` otherwise."""
        if not found or found[0]["score"] < MAYBE:
            return "no"
        first = self.album.by_id[found[0]["piece_id"]]
        rival = next((r["score"] for r in found[1:] if self.album.by_id[r["piece_id"]]["key"] != first["key"] or self.album.by_id[r["piece_id"]]["series_id"] != first["series_id"]), 0.0)
        lead = found[0]["score"] - rival
        return "sure" if found[0]["score"] >= SURE and lead >= 0.12 or found[0]["score"] >= 0.56 and lead >= 0.22 else "maybe"     # a whole name nobody else has is enough


def group(lines: list[dict[str, Any]], boxes: list[list[float]]) -> list[list[dict[str, Any]]]:
    """The lines of text that fall inside each box ``[x, y, w, h]``, in reading order; one that falls in none goes to the nearest."""
    out: list[list[dict[str, Any]]] = [[] for _ in boxes]
    for line in lines:
        points = line.get("box") or []
        if not points or not boxes:
            continue
        x, y = sum(p[0] for p in points) / len(points), sum(p[1] for p in points) / len(points)
        away = [max(bx - x, 0, x - bx - bw) ** 2 + max(by - y, 0, y - by - bh) ** 2 for bx, by, bw, bh in boxes]
        at = min(range(len(boxes)), key=away.__getitem__)
        if away[at] <= (0.08 * max(boxes[at][2], boxes[at][3])) ** 2:
            out[at].append(line)
    return out


def from_text(matcher: Matcher, lines: list[dict[str, Any]], series_id: str = "") -> list[dict[str, Any]]:
    """The pieces of a photo nobody has marked: each line is judged on its own, because a name and its number may be far apart and
    closer to the next piece than to each other. A name and a number of the same piece are one; two names are two copies."""
    hits: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for line in lines:
        xs, ys = [p[0] for p in line.get("box") or []], [p[1] for p in line.get("box") or []]
        found = matcher.find(str(line.get("text") or ""), series_id=series_id) if xs else []
        verdict = matcher.verdict(found)
        if verdict == "sure" or verdict == "maybe" and found[0]["score"] >= 0.44:
            hits[found[0]["piece_id"]].append({"line": line, "found": found, "sure": verdict == "sure", "number": found[0]["why"] == "number", "rect": [min(xs), min(ys), max(xs), max(ys)]})
    out = []
    for rows in hits.values():
        names, numbers = [r for r in rows if not r["number"]], [r for r in rows if r["number"]]
        for first in names or numbers:
            mine = [first, *numbers] if len(names) == 1 else [first]
            box = [min(r["rect"][0] for r in mine), min(r["rect"][1] for r in mine), max(r["rect"][2] for r in mine), max(r["rect"][3] for r in mine)]
            out.append({"box": [box[0], box[1], box[2] - box[0], box[3] - box[1]], "text": "\n".join(str(r["line"]["text"]) for r in mine), "found": first["found"],
                        "status": "sure" if len(mine) > 1 or first["sure"] else "maybe"})
    tall = sorted(r["box"][3] for r in out)[len(out) // 2] if out else 1
    out.sort(key=lambda r: (round(r["box"][1] / max(tall, 1)), r["box"][0]))
    return out
