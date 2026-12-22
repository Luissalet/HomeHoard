"""What is collected: collections with their series, the pieces each series has, and the copies in the house.

A *piece* is a slot of the album, owned or not; a *copy* is the physical thing that fills it, with its condition, place, cost
and photo. Everything lives in ``data/collections.db``. Each change goes through :meth:`Collecting.change`, which keeps the rows
as they were, so any of them can be undone without touching what came later."""
from __future__ import annotations

import base64
import contextlib
import hashlib
import json
import re
import sqlite3
import threading
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Iterable, Iterator, Optional

from .. import maintenance as MT
from ..hoard_link.atomic import write_bytes_atomic
from ..hoard_link.sqlkit import Database

SHAPES = ("card", "book", "game", "square", "coin", "disc")
GOALS = ("numbers", "versions")
IN_HAND = ("kept", "swap", "sale")
GONE = ("sold", "traded", "given", "lost")
TABLES = ("collections", "series", "pieces", "copies", "prices", "lots", "lot_pieces", "barcodes", "watches")
PHOTO_NAME = re.compile(r"^[0-9a-z]{4,32}-[0-9a-f]{8}\.(jpg|png|webp)$")
MAX_PHOTO = 15_000_000
KEEP_LOOSE_PHOTOS_S = 30 * 86400

MIGRATIONS = [
    """
CREATE TABLE collections(id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '', shape TEXT NOT NULL DEFAULT 'card',
  goal TEXT NOT NULL DEFAULT 'numbers', currency TEXT NOT NULL DEFAULT 'EUR', grades TEXT NOT NULL DEFAULT '[]', place TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '', rev INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE series(id TEXT PRIMARY KEY, collection_id TEXT NOT NULL, name TEXT NOT NULL, code TEXT NOT NULL DEFAULT '', position REAL NOT NULL DEFAULT 0,
  total INTEGER, year TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX series_of ON series(collection_id, position);
CREATE TABLE pieces(id TEXT PRIMARY KEY, collection_id TEXT NOT NULL, series_id TEXT NOT NULL, number TEXT NOT NULL DEFAULT '', key TEXT NOT NULL DEFAULT '',
  position REAL NOT NULL DEFAULT 0, name TEXT NOT NULL DEFAULT '', variant TEXT NOT NULL DEFAULT '', rarity TEXT NOT NULL DEFAULT '',
  wanted INTEGER NOT NULL DEFAULT 1, max_cents INTEGER, note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX pieces_of ON pieces(collection_id, series_id, position);
CREATE INDEX pieces_key ON pieces(series_id, key);
CREATE TABLE copies(id TEXT PRIMARY KEY, piece_id TEXT NOT NULL, collection_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'kept', grade TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT '', place TEXT NOT NULL DEFAULT '', spot TEXT NOT NULL DEFAULT '', cost_cents INTEGER, currency TEXT NOT NULL DEFAULT 'EUR',
  acquired_on TEXT NOT NULL DEFAULT '', origin TEXT NOT NULL DEFAULT '', photo TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', best INTEGER NOT NULL DEFAULT 0,
  sale_ref TEXT NOT NULL DEFAULT '', gone_on TEXT NOT NULL DEFAULT '', gone_cents INTEGER, gone_to TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX copies_of ON copies(collection_id);
CREATE INDEX copies_piece ON copies(piece_id);
CREATE INDEX copies_place ON copies(place);
CREATE TABLE prices(id TEXT PRIMARY KEY, collection_id TEXT NOT NULL, piece_id TEXT NOT NULL, copy_id TEXT NOT NULL DEFAULT '', cents INTEGER NOT NULL, currency TEXT NOT NULL,
  on_date TEXT NOT NULL, source TEXT NOT NULL, url TEXT NOT NULL DEFAULT '', grade TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX prices_of ON prices(collection_id, piece_id);
CREATE TABLE lots(id TEXT PRIMARY KEY, collection_id TEXT NOT NULL, name TEXT NOT NULL, price_cents INTEGER, url TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  bought_on TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE lot_pieces(id TEXT PRIMARY KEY, collection_id TEXT NOT NULL, lot_id TEXT NOT NULL, piece_id TEXT NOT NULL, quantity INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX lot_pieces_of ON lot_pieces(collection_id, lot_id);
CREATE TABLE barcodes(id TEXT PRIMARY KEY, collection_id TEXT NOT NULL, code TEXT NOT NULL, piece_id TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE UNIQUE INDEX barcode_once ON barcodes(collection_id, code);
CREATE TABLE watches(id TEXT PRIMARY KEY, collection_id TEXT NOT NULL, watcher_id TEXT NOT NULL DEFAULT '', shops INTEGER NOT NULL DEFAULT 1, max_cents INTEGER,
  state TEXT NOT NULL DEFAULT 'asked', offer TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', checked_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE journal(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, collection_id TEXT NOT NULL, what TEXT NOT NULL, detail TEXT NOT NULL, rows TEXT NOT NULL, undone_at INTEGER);
CREATE INDEX journal_of ON journal(collection_id, id);
""",
]


class Problem(Exception):
    """Something the person can put right: a code for programs and a sentence for them."""

    def __init__(self, code: str, message: str, hint: str = ""):
        super().__init__(message)
        self.code, self.message, self.hint = code, message, hint


def new_id() -> str:
    return uuid.uuid4().hex[:16]


def number_key(value: Any) -> str:
    """How two ways of writing a number compare: ``012/088`` and ``12`` are the same, ``SV-007`` is ``SV7``."""
    text = re.sub(r"[\s._#·-]+", "", MT.fold(str(value or "")).split("/")[0]).upper()
    return re.sub(r"\d+", lambda m: str(int(m.group())), text)


def natural(value: Any) -> tuple[Any, ...]:
    """Sort key that puts 9 before 10 and loose letters after the numbers they follow."""
    return tuple((0, int(part), "") if part.isdigit() else (1, 0, part) for part in re.findall(r"\d+|\D+", MT.fold(str(value or ""))))


LIVE = frozenset({"updated_at", "rev", "state", "offer", "error", "checked_at", "watcher_id"})       # what changes on its own, not because the person says so


def _same(a: Optional[dict[str, Any]], b: Optional[dict[str, Any]], skip: frozenset[str] = LIVE) -> bool:
    plain = lambda r: {k: v for k, v in r.items() if k not in skip} if r else None  # noqa: E731
    return plain(a) == plain(b)


class Batch:
    """The rows one change writes, each with what it was before."""

    def __init__(self, store: "Collecting"):
        self.store = store
        self.rows: list[list[Any]] = []
        self.detail: dict[str, Any] = {}
        self._seen: dict[tuple[str, str], int] = {}

    def put(self, table: str, row: dict[str, Any]) -> dict[str, Any]:
        now = self.store.now()
        before = self.store.row(table, row["id"])
        after = {**(before or {}), **row, "updated_at": now}
        after.setdefault("created_at", now)
        if before and _same(before, after, frozenset({"updated_at"})):
            return before
        self.store.write(table, after)
        saved = self.store.row(table, row["id"]) or after
        self._note(table, row["id"], before, saved)
        return saved

    def drop(self, table: str, rid: str) -> None:
        before = self.store.row(table, rid)
        if before:
            self.store.db.execute(f"DELETE FROM {table} WHERE id=?", (rid,))
            self._note(table, rid, before, None)

    def _note(self, table: str, rid: str, before: Optional[dict[str, Any]], after: Optional[dict[str, Any]]) -> None:
        at = self._seen.get((table, rid))
        if at is None:
            self._seen[(table, rid)] = len(self.rows)
            self.rows.append([table, rid, before, after])
        else:
            self.rows[at][3] = after


class Collecting:
    def __init__(self, data: Path, clock: Callable[[], float] = time.time):
        self.data, self.clock = Path(data), clock
        self.photos = self.data / "collection-photos"
        self.listeners: list[Callable[[str, str], None]] = []
        self._db: Optional[Database] = None
        self._opening = threading.Lock()

    @property
    def db(self) -> Database:
        """Opened the first time it is needed: a home without collections never has the file."""
        if self._db is None:
            with self._opening:
                if self._db is None:
                    self._db = Database(self.data / "collections.db", migrations=MIGRATIONS)
        return self._db

    @property
    def empty(self) -> bool:
        return self._db is None and not (self.data / "collections.db").exists()

    def close(self) -> None:
        if self._db is not None:
            self._db.close()
            self._db = None

    def now(self) -> int:
        return int(self.clock() * 1000)

    def today(self) -> str:
        return datetime.fromtimestamp(self.clock()).date().isoformat()

    # ------------------------------------------------------------------ rows
    def row(self, table: str, rid: str) -> Optional[dict[str, Any]]:
        assert table in TABLES
        found = self.db.one(f"SELECT * FROM {table} WHERE id=?", (rid,))
        return dict(found) if found else None

    def rows(self, table: str, where: str = "", params: Iterable[Any] = (), order: str = "") -> list[dict[str, Any]]:
        assert table in TABLES
        return [dict(r) for r in self.db.query(f"SELECT * FROM {table}" + (f" WHERE {where}" if where else "") + (f" ORDER BY {order}" if order else ""), tuple(params))]

    def write(self, table: str, row: dict[str, Any]) -> None:
        assert table in TABLES
        names = list(row)
        self.db.execute(f"INSERT INTO {table}({', '.join(names)}) VALUES ({', '.join('?' for _ in names)}) ON CONFLICT(id) DO UPDATE SET "
                        + ", ".join(f"{n}=excluded.{n}" for n in names if n != "id"), [row[n] for n in names])

    def _touch(self, collection_id: str) -> None:
        self.db.execute("UPDATE collections SET rev=rev+1, updated_at=? WHERE id=?", (self.now(), collection_id))

    @contextlib.contextmanager
    def change(self, collection_id: str, what: str, **detail: Any) -> Iterator[Batch]:
        """One change the person can undo. Nothing is written when the block fails, and nothing is noted when it changed nothing."""
        with self.db.tx():
            batch = Batch(self)
            batch.detail = detail
            yield batch
            if batch.rows:
                self.db.execute("INSERT INTO journal(at, collection_id, what, detail, rows) VALUES (?,?,?,?,?)",
                                (self.now(), collection_id, what, json.dumps(batch.detail, ensure_ascii=False), json.dumps(batch.rows, ensure_ascii=False)))
                self._touch(collection_id)
        if batch.rows:
            self._tell(collection_id, what)

    def _tell(self, collection_id: str, what: str) -> None:
        for listener in list(self.listeners):
            try:
                listener(collection_id, what)
            except Exception:  # noqa: BLE001 - whoever listens never breaks a write
                pass

    def journal(self, collection_id: str, limit: int = 30) -> list[dict[str, Any]]:
        return [{"id": r["id"], "at": r["at"], "what": r["what"], "detail": json.loads(r["detail"]), "undone": r["undone_at"] is not None}
                for r in self.db.query("SELECT id, at, what, detail, undone_at FROM journal WHERE collection_id=? ORDER BY id DESC LIMIT ?", (collection_id, limit))]

    def undo(self, collection_id: str, entry: Optional[int] = None) -> dict[str, Any]:
        """Take back one change (the last one by default). What was edited afterwards is never overwritten."""
        with self.db.tx():
            found = self.db.one("SELECT * FROM journal WHERE collection_id=? AND undone_at IS NULL" + (" AND id=?" if entry else "") + " ORDER BY id DESC LIMIT 1",
                                (collection_id, entry) if entry else (collection_id,))
            if not found:
                raise Problem("nothing_to_undo", "No hay nada que deshacer.")
            rows = json.loads(found["rows"])
            if any(not _same(self.row(table, rid), after) for table, rid, _, after in rows):
                raise Problem("conflict", "Eso se ha cambiado después. Deshaz antes lo más reciente.")
            for table, rid, before, _ in reversed(rows):
                if before is None:
                    self.db.execute(f"DELETE FROM {table} WHERE id=?", (rid,))
                else:
                    self.write(table, before)
            self.db.execute("UPDATE journal SET undone_at=? WHERE id=?", (self.now(), found["id"]))
            self._touch(collection_id)
        self._tell(collection_id, "undo")
        return {"undone": found["id"], "what": found["what"], "detail": json.loads(found["detail"]), "rows": len(rows)}

    def note(self, table: str, rid: str, **fields: Any) -> bool:
        """What the app finds out by itself (an offer seen, a watcher that answered): kept without an entry to undo."""
        with self.db.tx():
            before = self.row(table, rid)
            if not before or all(before[k] == v for k, v in fields.items()):
                return False
            self.write(table, {**before, **fields, "updated_at": self.now()})
            if any(before[k] != v for k, v in fields.items() if k != "checked_at"):
                self._touch(before["collection_id"])
        return True

    # ------------------------------------------------------------------ photos
    def save_photo(self, owner: str, raw: bytes) -> str:
        """Keep a picture next to the data and return its name. The content names the file: the same picture is kept once."""
        ext = "jpg" if raw[:2] == b"\xff\xd8" else "png" if raw[:8] == b"\x89PNG\r\n\x1a\n" else "webp" if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP" else ""
        if not ext:
            raise Problem("invalid", "La foto tiene que ser JPEG, PNG o WebP.")
        if len(raw) > MAX_PHOTO:
            raise Problem("invalid", "La foto pasa de 15 MB.")
        name = f"{(re.sub(r'[^0-9a-z]', '', owner.lower()) or new_id())[:32].ljust(4, '0')}-{hashlib.sha256(raw).hexdigest()[:8]}.{ext}"
        if not (self.photos / name).is_file():
            write_bytes_atomic(self.photos / name, raw)
        return name

    def photo_path(self, name: str) -> Optional[Path]:
        path = self.photos / name if PHOTO_NAME.match(name or "") else None
        return path if path and path.is_file() else None

    def sweep_photos(self) -> int:
        """Remove pictures no copy points to, once nobody is likely to want them back by undoing."""
        if self.empty or not self.photos.is_dir():
            return 0
        used, gone, limit = {r["photo"] for r in self.db.query("SELECT DISTINCT photo FROM copies WHERE photo<>''")}, 0, self.clock() - KEEP_LOOSE_PHOTOS_S
        for path in self.photos.iterdir():
            if PHOTO_NAME.match(path.name) and path.name not in used and path.stat().st_mtime < limit:
                path.unlink(missing_ok=True)
                gone += 1
        return gone

    # ------------------------------------------------------------------ backup
    def backup(self) -> dict[str, list[dict[str, Any]]]:
        """Every row, to travel inside the backup of the home. Its pictures are asked for by name."""
        return {} if self.empty else {t: rows for t in TABLES if (rows := self.rows(t, order="id"))}

    def restore(self, tables: Any, photos: Any = None) -> int:
        """Put a backup back: what is missing returns, and of each row the latest change stays. One entry to undo per collection."""
        for name, picture in (photos if isinstance(photos, dict) else {}).items():
            self._restore_photo(str(name), str(picture))
        given = {t: rows for t in TABLES if (rows := [r for r in (tables if isinstance(tables, dict) else {}).get(t) or [] if isinstance(r, dict)])}
        if not given:
            return 0
        mine: dict[str, list[tuple[str, dict[str, Any]]]] = {}
        for table, rows in given.items():
            columns = {c["name"] for c in self.db.query(f"PRAGMA table_info({table})")}
            for row in rows:
                clean = {k: v for k, v in row.items() if k in columns and (v is None or isinstance(v, (str, int, float)))}
                cid = clean.get("id" if table == "collections" else "collection_id")
                if all(isinstance(x, str) and 0 < len(x) <= 64 for x in (clean.get("id"), cid)):
                    mine.setdefault(cid, []).append((table, clean))
        done = 0
        for cid, rows in mine.items():
            named = next((r.get("name") for t, r in rows if t == "collections"), "") or (self.row("collections", cid) or {}).get("name")
            if not named:
                continue                                        # rows of a collection that is neither here nor in the backup
            try:
                with self.change(cid, "restore", name=named) as batch:
                    for table, row in rows:
                        here = self.row(table, row["id"])
                        if here and (here.get("collection_id", cid) != cid or here["updated_at"] >= int(row.get("updated_at") or 0)):
                            continue
                        if table == "barcodes" and self.db.one("SELECT 1 FROM barcodes WHERE collection_id=? AND code=? AND id<>?", (cid, row.get("code"), row["id"])):
                            continue
                        batch.put(table, {**row, **({"rev": here["rev"]} if here and table == "collections" else {})})
                    done += len(batch.rows)
            except (sqlite3.IntegrityError, ValueError, TypeError) as exc:
                raise Problem("invalid", f"La colección «{named}» de la copia no se puede leer.") from exc
        return done

    def _restore_photo(self, name: str, picture: str) -> None:
        """A picture of the backup, only under the name its content gives it."""
        try:
            raw = base64.b64decode(picture.partition(",")[2], validate=True)
        except ValueError:
            return
        if PHOTO_NAME.match(name) and len(raw) <= MAX_PHOTO and hashlib.sha256(raw).hexdigest()[:8] == name.rsplit("-", 1)[1][:8] and not (self.photos / name).is_file():
            write_bytes_atomic(self.photos / name, raw)

    # ------------------------------------------------------------------ reading
    def collections(self) -> list[dict[str, Any]]:
        return [] if self.empty else self.rows("collections", order="updated_at DESC, name")

    def resolve(self, ref: str = "") -> dict[str, Any]:
        """A collection by id, address or name; the only one there is when nothing is said."""
        ref = str(ref or "").strip()
        ref = ref.rsplit("/", 1)[1] if ref.startswith("hoard://") else ref
        every = self.collections()
        if not ref:
            if len(every) == 1:
                return every[0]
            raise Problem("which_collection" if every else "no_collections", "¿De qué colección?" if every else "Todavía no hay ninguna colección.",
                          "Colecciones: " + ", ".join(c["name"] for c in every) if every else "Créala con collection_save o collection_import.")
        near = [c for c in every if c["id"] == ref] or [c for c in every if MT.fold(c["name"]) == MT.fold(ref)] or [c for c in every if MT.fold(ref) in MT.fold(c["name"])]
        if len(near) == 1:
            return near[0]
        raise Problem("ambiguous" if near else "not_found", f"Varias colecciones se parecen a «{ref}»." if near else f"No hay una colección «{ref}».",
                      "Colecciones: " + "; ".join(f"{c['id']} = {c['name']}" for c in (near or every)[:12]))

    def album(self, collection: dict[str, Any]) -> "Album":
        return Album(self, collection)


class Album:
    """One collection read whole: its pieces in order with what is owned of each."""

    def __init__(self, store: Collecting, collection: dict[str, Any]):
        cid = collection["id"]
        self.store, self.collection, self.id = store, collection, cid
        self.series = store.rows("series", "collection_id=?", (cid,), "position, name")
        self.series_by_id = {s["id"]: s for s in self.series}
        order = {s["id"]: i for i, s in enumerate(self.series)}
        self.pieces = store.rows("pieces", "collection_id=?", (cid,), "position, id")
        self.pieces.sort(key=lambda p: (order.get(p["series_id"], len(order)), p["position"]))
        self.by_id = {p["id"]: p for p in self.pieces}
        self.copies: dict[str, list[dict[str, Any]]] = {}
        self.gone: dict[str, list[dict[str, Any]]] = {}
        for copy in store.rows("copies", "collection_id=?", (cid,), "created_at, id"):
            (self.copies if copy["status"] in IN_HAND else self.gone).setdefault(copy["piece_id"], []).append(copy)
        grades = {MT.fold(g): i for i, g in enumerate(self.grades)}
        for rows in self.copies.values():        # the one that fills the slot first: the one chosen, then the best condition, then the oldest
            rows.sort(key=lambda c: (c["status"] != "kept", not c["best"], grades.get(MT.fold(c["grade"]), len(grades)), not c["photo"], c["created_at"]))
        self.prices: dict[str, list[dict[str, Any]]] = {}
        for price in store.rows("prices", "collection_id=?", (cid,), "on_date DESC, created_at DESC"):
            self.prices.setdefault(price["piece_id"], []).append(price)
        self.watches = {w["id"]: w for w in store.rows("watches", "collection_id=?", (cid,))}
        self.lots = store.rows("lots", "collection_id=?", (cid,), "created_at, name")
        self.lot_pieces: dict[str, dict[str, int]] = {}
        for row in store.rows("lot_pieces", "collection_id=?", (cid,)):
            if row["piece_id"] in self.by_id:
                self.lot_pieces.setdefault(row["lot_id"], {})[row["piece_id"]] = row["quantity"]
        self.codes = {r["code"]: r["piece_id"] for r in store.rows("barcodes", "collection_id=?", (cid,)) if r["piece_id"] in self.by_id}
        self.keyed: dict[tuple[str, str], list[dict[str, Any]]] = {}
        for piece in self.pieces:
            self.keyed.setdefault((piece["series_id"], piece["key"]), []).append(piece)

    @property
    def grades(self) -> list[str]:
        return json.loads(self.collection["grades"] or "[]")

    @property
    def by_version(self) -> bool:
        return self.collection["goal"] == "versions"

    # ------------------------------------------------------------------ owned, missing, repeated
    def have(self, piece_id: str) -> int:
        return len(self.copies.get(piece_id, ()))

    def siblings(self, piece: dict[str, Any]) -> list[dict[str, Any]]:
        """The versions of the same number, the piece included."""
        return self.keyed.get((piece["series_id"], piece["key"]), [piece]) if piece["key"] else [piece]

    def filled(self, piece: dict[str, Any]) -> bool:
        """The slot counts as done: this version is here, or any version when one of each number is the goal."""
        return self.have(piece["id"]) > 0 if self.by_version else any(self.have(s["id"]) for s in self.siblings(piece))

    def slots(self, series_id: str = "") -> list[dict[str, Any]]:
        """What the goal counts, one entry per number or per version."""
        rows = [p for p in self.pieces if p["wanted"] and (not series_id or p["series_id"] == series_id)]
        if self.by_version:
            return rows
        seen: set[tuple[str, str]] = set()
        out = []
        for piece in rows:
            key = (piece["series_id"], piece["key"] or piece["id"])
            if key not in seen:
                seen.add(key)
                out.append(piece)
        return out

    def missing(self, series_id: str = "") -> list[dict[str, Any]]:
        return [p for p in self.slots(series_id) if not self.filled(p)]

    def repeats(self) -> list[tuple[dict[str, Any], dict[str, Any]]]:
        """``(piece, copy)`` of every copy beyond the one that fills its slot."""
        return [(p, c) for p in self.pieces for c in self.copies.get(p["id"], [])[1:]]

    def progress(self, series_id: str = "") -> dict[str, int]:
        slots = self.slots(series_id)
        have = sum(1 for p in slots if self.filled(p))
        held = [self.have(p["id"]) for p in self.pieces if not series_id or p["series_id"] == series_id]
        return {"total": len(slots), "have": have, "missing": len(slots) - have, "copies": sum(held), "repeated": sum(max(0, n - 1) for n in held)}

    # ------------------------------------------------------------------ value
    def value_of(self, copy: dict[str, Any]) -> Optional[dict[str, Any]]:
        """The latest value noted for this copy; without one, the latest of the piece in the same condition."""
        rows = self.prices.get(copy["piece_id"], [])
        shared = [r for r in rows if not r["copy_id"]]
        return next(iter([r for r in rows if r["copy_id"] == copy["id"]]
                         or [r for r in shared if r["grade"] and MT.fold(r["grade"]) == MT.fold(copy["grade"])]
                         or [r for r in shared if not r["grade"] or not copy["grade"]]), None)

    def worth(self) -> dict[str, Any]:
        """Totals of the copies in hand. A copy without a sourced value is counted apart, never guessed."""
        currency = self.collection["currency"]
        value = cost = valued = costed = other = 0
        sources: dict[str, dict[str, Any]] = {}
        oldest = ""
        copies = [c for rows in self.copies.values() for c in rows]
        for copy in copies:
            if copy["cost_cents"] is not None and copy["currency"] == currency:
                cost, costed = cost + copy["cost_cents"], costed + 1
            price = self.value_of(copy)
            if price is None:
                continue
            if price["currency"] != currency:
                other += 1
                continue
            value, valued = value + price["cents"], valued + 1
            oldest = min(oldest or price["on_date"], price["on_date"])
            row = sources.setdefault(price["source"], {"source": price["source"], "copies": 0, "cents": 0, "from": price["on_date"], "to": price["on_date"]})
            row["copies"], row["cents"] = row["copies"] + 1, row["cents"] + price["cents"]
            row["from"], row["to"] = min(row["from"], price["on_date"]), max(row["to"], price["on_date"])
        return {"currency": currency, "cents": value, "valued": valued, "unvalued": len(copies) - valued - other, "other_currency": other, "oldest": oldest or None,
                "cost_cents": cost, "costed": costed, "copies": len(copies), "sources": sorted(sources.values(), key=lambda r: -r["cents"])}

    # ------------------------------------------------------------------ lots
    def lot_view(self, lot: dict[str, Any]) -> dict[str, Any]:
        """A lot seen from the album: what it would fill, what would be repeated and what each new piece comes out at."""
        inside = self.lot_pieces.get(lot["id"], {})
        order = [p["id"] for p in self.pieces if p["id"] in inside]
        new, taken = [], set()
        for pid in order:
            piece = self.by_id[pid]
            slot = pid if self.by_version else (piece["series_id"], piece["key"] or pid)
            if not self.filled(piece) and slot not in taken:
                taken.add(slot)
                new.append(pid)
        return {"id": lot["id"], "name": lot["name"], "price_cents": lot["price_cents"], "url": lot["url"], "note": lot["note"], "bought_on": lot["bought_on"] or None,
                "pieces": order, "quantities": {i: q for i, q in inside.items() if q > 1}, "total": len(order), "have": len(order) - len(new), "new": new,
                "repeated": sum(inside.values()) - len(new), "cents_per_new": round(lot["price_cents"] / len(new)) if lot["price_cents"] is not None and new else None}

    def label(self, piece: dict[str, Any], *, series: bool = True) -> str:
        """How a piece is written in a sentence: series, number, name and version."""
        where = self.series_by_id.get(piece["series_id"], {}) if series else {}
        parts = [where.get("code") or where.get("name") or "", piece["number"], piece["name"], f"({piece['variant']})" if piece["variant"] else ""]
        return " ".join(x for x in parts if x)
