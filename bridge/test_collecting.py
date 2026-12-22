"""Collections end to end: lists in, many pieces at once, photos of several, what is missing, lots, swaps, selling, value and undo."""
import base64
import csv
import io
import json
import random
import unittest
import urllib.request
import zipfile

import collecting_sample as CS
from helpers_test import Running, make_app, sample_records, tempdir
from homehoard_server import tools as T
from homehoard_server.collecting import entry as E
from homehoard_server.collecting import lists as LI
from homehoard_server.collecting import match as M
from homehoard_server.collecting.market import Lookout

PIXEL = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")


class Family:
    """Hermes and Mercator as the hub would answer for them."""

    def __init__(self):
        self.calls, self.down, self.price = [], set(), {}

    def __call__(self, app, tool, args, timeout=0):
        self.calls.append((app, tool, args))
        if app in self.down:
            return {"ok": False, "status": 502, "error": "app not running"}
        ok = lambda result: {"ok": True, "status": 200, "result": result}  # noqa: E731
        if tool == "watcher_add":
            return ok({"ok": True, "watcher_id": "w" + args["source_ref"].rsplit("/", 1)[1]})
        if tool == "watcher_create":
            return ok({"id": "s1", "name": args["name"]})
        if tool == "watcher_get":
            price = self.price.get(args["watcher_id"])
            return ok({"best_prices": [{"target_id": "t1", "price": price, "currency": "EUR", "label": "Suelta, buen estado", "retailer": "Puesto", "checked_at": 1790900000}] if price else [],
                       "targets": [{"id": "t1", "url": "https://example.org/1"}]})
        if tool == "listings_list":
            return ok({"listings": [{"price": 9, "title": "Cara", "url": "https://example.org/a"}, {"price": 3, "title": "Buena", "url": "https://example.org/b", "location_text": "Cerca"}]})
        if tool == "launch_create":
            return ok({"ref": f"hoard://mercator/launch/{len(self.calls)}"})
        return ok({})


class Case(unittest.TestCase):
    def setUp(self):
        self.tmp = tempdir()
        self.addCleanup(self.tmp.cleanup)
        self.app, self.clock, _, self.events = make_app(self.tmp.name)
        self.addCleanup(self.app.ctx.collecting.close)
        self.app.store.merge(sample_records())
        self.family = self.app.ctx.family_call = Family()
        self.app.ctx.background = lambda fn: fn()

    def call(self, tool, /, **args):
        return T.call(self.app.ctx, tool, args)

    def album(self):
        store = self.app.ctx.collecting
        return store.album(store.resolve("Estampas"))

    def load(self):
        return self.call("collection_import", name="Estampas del monte", text=CS.csv_text())


class Backup(Case):
    """The backup of the home carries what only the computer keeps, and puts it back."""

    def ask(self, url, body=None):
        req = urllib.request.Request(url, data=json.dumps(body).encode() if body is not None else None, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req) as answer:
            return json.load(answer)

    def bundle(self, base):
        home, kept = self.ask(base + "/api/home")["tables"], self.ask(base + "/api/collecting/backup")["tables"]
        photos = {c["photo"]: "data:image/png;base64," + base64.b64encode(self.app.ctx.collecting.photo_path(c["photo"]).read_bytes()).decode()
                  for c in kept["copies"] if c["photo"]}
        return {"format": "homehoard-export", "version": 3, "exported_at": 1, "data": home, "collections": {"tables": kept, "photos": photos}}

    def test_a_backup_put_back_in_an_empty_home_is_the_same(self):
        self.load()
        store = self.app.ctx.collecting
        copy = store.rows("copies")[0]
        with store.change(copy["collection_id"], "edit_copy") as batch:
            batch.put("copies", {"id": copy["id"], "photo": store.save_photo(copy["id"], PIXEL), "note": "Firmada"})
        self.app.store.merge({"item_loans": [{"id": "l1", "item_id": "torch", "to": "Zoë", "updated_at": 5, "deleted_at": None}]})
        with Running(self.app) as base:
            saved = json.loads(json.dumps(self.bundle(base)))
        with tempdir() as other:
            app, _, _, _ = make_app(other)
            self.addCleanup(app.ctx.collecting.close)
            with Running(app) as base:
                self.assertEqual(self.ask(base + "/api/collecting/backup"), {"tables": {}})
                self.assertGreater(self.ask(base + "/api/import", saved)["applied"], 1200)
                again = self.ask(base + "/api/import", saved)
            there, plain = app.ctx.collecting, lambda st, t: [{k: v for k, v in r.items() if k not in ("updated_at", "rev")} for r in st.rows(t, order="id")]
            for table in saved["collections"]["tables"]:
                self.assertEqual(plain(there, table), plain(store, table), table)
            self.assertEqual(there.photo_path(there.row("copies", copy["id"])["photo"]).read_bytes(), PIXEL)
            self.assertEqual(app.store.get("item_loans", "l1")["to"], "Zoë")
            self.assertEqual(again["applied"], 0)
            self.assertEqual([j["what"] for j in there.journal(copy["collection_id"])], ["restore"])
            there.undo(copy["collection_id"])
            self.assertEqual(there.backup(), {})
            there.close()

    def test_a_backup_never_undoes_what_changed_later_nor_takes_what_it_should_not(self):
        self.load()
        store = self.app.ctx.collecting
        saved = json.loads(json.dumps(store.backup()))
        kept, lost = store.rows("copies")[:2]
        cid = kept["collection_id"]
        self.clock.advance(60)
        with store.change(cid, "edit_copy") as batch:
            batch.put("copies", {"id": kept["id"], "note": "Escrita después"})
            batch.drop("copies", lost["id"])
        saved["copies"] += [{"id": "x", "collection_id": "nobody", "piece_id": "p"}, "not a row", {"id": 7}]
        saved["pieces"][0]["name); DROP TABLE copies; --"] = "x"
        self.assertEqual(store.restore(saved, {"../../out.png": "data:image/png;base64,aa==", "aaaa-00000000.png": "data:image/png;base64,aGk="}), 1)
        self.assertEqual(store.row("copies", kept["id"])["note"], "Escrita después")
        self.assertEqual(store.row("copies", lost["id"])["piece_id"], lost["piece_id"])
        self.assertIsNone(store.row("copies", "x"))
        self.assertFalse(store.photos.exists() and any(store.photos.iterdir()))


class Lists(Case):
    def test_twelve_hundred_pieces_in_fourteen_series_and_again(self):
        got = self.load()
        owned = [r for r in CS.rows() if r[6]]
        self.assertEqual(got["collection"]["progress"], {"total": 1200, "have": len(owned), "missing": 1200 - len(owned), "copies": sum(r[6] for r in owned), "repeated": sum(r[6] - 1 for r in owned)})
        self.assertEqual(len(got["series"]), 14)
        again = self.call("collection_import", collection="Estampas del monte", text=CS.csv_text())
        self.assertEqual((again["new_pieces"], again["new_copies"], again["change"]), (0, 0, None))
        self.assertEqual([p["number"] for p in self.album().pieces[:3]], ["001/088", "002/088", "003/088"])
        self.call("collection_undo", change=got["change"])
        self.assertEqual(self.call("collections")["collections"], [])

    def test_pasted_lines_with_series_as_headings(self):
        text = "## Norte Boreal (NB)\n1. Lince de ceniza\n2 Cuervo (brillante) x2\n[x] 3 Oso\n\nMarea Baja:\n- 1 - Cangrejo"
        got = self.call("collection_import", name="A mano", text=text)
        self.assertEqual([(s["name"], s["code"], s["progress"]["have"], s["progress"]["total"]) for s in got["series"]], [("Norte Boreal", "NB", 2, 3), ("Marea Baja", "", 0, 1)])
        self.assertTrue(self.call("collection_import", name="Otra", text="Lince\nCuervo", preview=True)["new_copies"] == 0)
        self.assertEqual(self.call("collection_import", name="Otra", text="Lince\nCuervo", owned="all")["collection"]["progress"]["have"], 2)

    def test_a_value_without_date_and_source_is_reported_and_not_stored(self):
        text = "Número;Nombre;Tengo;Valor;Fuente;Fecha del valor\n1;Lince;1;1.250,50;Tasación;12/11/2026\n2;Oso;1;30;;\n3;Topo;1;30;Feria;"
        got = self.call("collection_import", name="Caras", text=text)
        self.assertEqual([(p["line"], p["code"]) for p in got["problems"]], [(3, "value_without_source"), (4, "value_without_date")])
        worth = got["collection"]["worth"]
        self.assertEqual((worth["cents"], worth["valued"], worth["unvalued"]), (125050, 1, 2))
        self.assertEqual(worth["sources"][0]["source"], "Tasación")

    def test_a_spreadsheet_and_a_table_of_another_app(self):
        book = io.BytesIO()
        with zipfile.ZipFile(book, "w") as z:
            z.writestr("xl/sharedStrings.xml", '<sst xmlns="x"><si><t>Título</t></si><si><t>El faro</t></si></sst>')
            z.writestr("xl/worksheets/sheet1.xml", '<worksheet xmlns="x"><sheetData><row><c r="A1" t="inlineStr"><is><t>Nº</t></is></c><c r="B1" t="s"><v>0</v></c></row>'
                                                   '<row><c r="A2"><v>7</v></c><c r="B2" t="s"><v>1</v></c></row></sheetData></worksheet>')
        path = self.app.paths.data / "libros.xlsx"
        path.write_bytes(book.getvalue())
        got = self.call("collection_import", name="Libros", path=str(path.resolve()), owned="all")
        self.assertEqual(self.call("collections", collection="Libros", show="all")["pieces"][0]["name"], "El faro")
        self.assertEqual(got["mapping"], {"number": 0, "name": 1})

    def test_the_columns_can_be_corrected(self):
        got = self.call("collection_import", name="X", text="uno;dos\nLince;5\nOso;6", columns={"name": 0, "number": 1}, preview=True)
        self.assertEqual((got["rows"], got["mapping"]["number"]), (2, 1))
        with self.assertRaises(T.ToolError) as nope:
            self.call("collection_import", name="X", text="uno;dos\n;5\n;6", columns={"name": -1, "number": -1, "series": 0, "quantity": -1})
        self.assertEqual(nope.exception.code, "no_columns")


class ManyAtOnce(Case):
    def setUp(self):
        super().setUp()
        self.call("collection_save", name="Estampas", place="Caja roja", series=[{"name": "Norte Boreal", "code": "NB", "total": 60}, {"name": "Marea Baja", "code": "MB", "total": 44}])
        self.call("collection_piece", action="create", series="NB", number="12", name="Lince", variant="Brillante")
        self.call("collection_piece", action="update", piece="NB 44", name="Garza dormida")

    def read(self, text, series="NB"):
        album = self.album()
        sid = next((s["id"] for s in album.series if s["code"] == series), "")
        return [(album.by_id[ln["piece_id"]]["key"] + ("*" if album.by_id[ln["piece_id"]]["variant"] else ""), ln["quantity"]) if ln["status"] == "found" else (ln["text"], ln["status"]) for ln in E.read(album, text, sid)]

    def test_the_ways_people_write_numbers(self):
        for text, want in {
            "12, 14, 20-22, dos del 31": [("12", 1), ("14", 1), ("20", 1), ("21", 1), ("22", 1), ("31", 2)],
            "31x2; 2x 30; 2x29": [("31", 2), ("30", 2), ("29", 2)], "12 brillante, nº 9 (3)": [("12*", 1), ("9", 3)], "del 40 al 42 y otra del 7": [("40", 1), ("41", 1), ("42", 1), ("7", 1)],
            "todas menos 1-57 y 59": [("58", 1), ("60", 1)], "two of 31, from 4 to 6": [("31", 2), ("4", 1), ("5", 1), ("6", 1)], "MB: 5, 6 y 7\nNB 9": [("5", 1), ("6", 1), ("7", 1), ("9", 1)],
            "garza dormida": [("44", 1)], "60 y 61": [("60", 1), ("61", "unknown")], "14\n15\n14": [("14", 2), ("15", 1)], "8412345678905": [("8412345678905", "new_code")], "Cosa: 1, 2": [("Cosa", "no_series")]}.items():
            with self.subTest(text):
                self.assertEqual(self.read(text), want)
        self.assertEqual(self.read("12", "")[0][1], "ambiguous")
        self.assertEqual(E.compact(["1", "2", "3", "5", "7", "8", "SV1", "SV2", "SV3", "12a"]), "1-3, 5, 7, 8, SV1-SV3, 12a")

    def test_put_in_share_the_cost_and_take_it_back(self):
        seen = self.call("collection_add", text="1, 2, dos del 3, 99", series="NB", preview=True)
        self.assertEqual(seen["totals"], {"copies": 4, "fills": 3, "repeated": 1, "unresolved": 1})
        done = self.call("collection_add", text="1, 2, dos del 3, 99", series="NB", cost_total="10,01", origin="Mercadillo", grade="Usado")
        self.assertEqual((done["added"], done["fills"], done["repeated"], done["unresolved"]), (4, 3, 1, ["99"]))
        copies = [c for rows in self.album().copies.values() for c in rows]
        self.assertEqual(sorted(c["cost_cents"] for c in copies), [250, 250, 250, 251])
        self.assertEqual({(c["place"], c["origin"], c["grade"]) for c in copies}, {("container:redbox", "Mercadillo", "Usado")})
        self.call("collection_piece", action="copy", piece="NB 1", grade="Nuevo")
        with self.assertRaises(T.ToolError) as later:
            self.call("collection_undo", change=done["change"])
        self.assertEqual(later.exception.code, "conflict")
        self.call("collection_undo")
        self.call("collection_undo", change=done["change"])
        self.assertEqual(self.album().progress()["copies"], 0)

    def test_numbers_that_are_not_in_the_list_and_barcodes(self):
        self.call("collection_add", text="61, 62", series="NB", create=True)
        self.assertEqual([p["number"] for p in self.album().pieces if p["key"] in ("60", "61", "62")][:3], ["60", "61", "62"])
        piece = self.album().keyed[(self.album().series[0]["id"], "5")][0]
        self.call("collection_add", lines=[{"piece": piece["id"], "code": "841234567890 5", "quantity": 1}])
        again = self.call("collection_add", text="8412345678905", preview=True)
        self.assertEqual((again["lines"][0]["piece"]["id"], again["lines"][0]["have"]), (piece["id"], 1))

    def test_goal_by_number_or_by_version(self):
        self.call("collection_add", text="12 brillante", series="NB")
        self.assertEqual(self.album().progress()["have"], 1)
        self.assertEqual(self.album().progress()["total"], 104)
        self.call("collection_save", collection="Estampas", goal="versions")
        self.assertEqual((self.album().progress()["total"], len([p for p in self.album().missing() if p["key"] == "12"])), (105, 2))

    def test_the_copy_in_the_album_is_the_chosen_one_or_the_best(self):
        self.call("collection_add", lines=[{"piece": self.piece("NB 3"), "grade": g} for g in ("Usado", "Nuevo", "Bueno")])
        self.assertEqual([c["grade"] for c in self.album().copies[self.piece("NB 3")]], ["Nuevo", "Bueno", "Usado"])
        worst = self.album().copies[self.piece("NB 3")][2]
        self.call("collection_piece", action="copy", piece="NB 3", copy=worst["id"], best=True)
        self.assertEqual(self.album().copies[self.piece("NB 3")][0]["id"], worst["id"])
        self.call("collection_piece", action="gone", piece="NB 3", copy=worst["id"], how="lost")
        self.assertEqual(len(self.album().repeats()), 1)

    def piece(self, text):
        return self.call("collection_piece", piece=text)["piece"]["id"]


class Reading(Case):
    def test_smudged_photos_and_adverts(self):
        self.load()
        album, rng = self.album(), random.Random(3)
        matcher, sure, wrong = M.Matcher(album), 0, 0
        for _ in range(200):
            piece = rng.choice(album.pieces)
            text = CS.smudge(f"{piece['name']}\n{piece['rarity']}\nFuerza 40\n{piece['number']}\nDibujo de A. Pérez", rng, 0.08)
            found = matcher.find(text)
            right = bool(found) and album.by_id[found[0]["piece_id"]]["number"] == piece["number"] and album.by_id[found[0]["piece_id"]]["name"] == piece["name"]
            if matcher.verdict(found) == "sure":
                sure, wrong = sure + right, wrong + (not right)
        self.assertEqual(wrong, 0)
        self.assertGreater(sure, 180)
        self.assertEqual(matcher.verdict(matcher.find("Factura de la luz, diciembre, importe 86,42")), "no")

    def test_a_photo_of_four_with_and_without_boxes(self):
        self.load()
        album = self.album()
        four = [album.pieces[i] for i in (0, 4, 90, 200)]
        at = [(0, 0), (500, 0), (0, 700), (500, 700)]
        codes = {s["id"]: s["code"] for s in album.series}             # the name on top and the number at the foot, closer to the next card
        lines = [{"text": text, "box": [[x + 20, y + dy], [x + 200, y + dy], [x + 200, y + dy + 30], [x + 20, y + dy + 30]], "score": 0.9}
                 for piece, (x, y) in zip(four, at) for text, dy in ((piece["name"], 20), ("Se esconde cuando oye pasos", 400), (f"{codes[piece['series_id']]} {piece['number']}", 560))]
        self.app.ctx.ocr = lambda path, lang: {"ok": True, "blocks": lines, "backend": "prueba"}
        photo = self.app.paths.data / "foto.png"
        photo.write_bytes(PIXEL)
        for boxes in ([[x, y, 400, 600] for x, y in at], []):
            got = self.call("collection_photo", path=str(photo.resolve()), boxes=boxes)
            self.assertEqual([s["piece"]["id"] for s in got["slots"]], [p["id"] for p in four])
            self.assertEqual(got["sure"], 4)
        self.assertEqual(M.Matcher(album).verdict(M.Matcher(album).find("Poco común\nNB 005/088")), "sure")
        done = self.call("collection_photo", path=str(photo.resolve()), add=True, grade="Nuevo")
        self.assertEqual((done["added"], done["unresolved"]), (4, []))
        self.app.ctx.ocr = lambda path, lang: {"ok": False, "kind": "app_down"}
        self.assertFalse(self.call("collection_photo", path=str(photo.resolve()), boxes=[[0, 0, 10, 10]])["read"])

    def test_before_buying(self):
        self.load()
        album = self.album()
        have = next(p for p in album.pieces if album.have(p["id"]))
        miss = next(p for p in album.pieces if not album.filled(p))
        self.call("collection_lots", action="save", name="Estuche", pieces=[have["id"], miss["id"]], price="8")
        self.call("collection_piece", action="update", piece=miss["id"], max_price="2")
        self.assertEqual(self.call("collection_check", text=f"{have['name']} {have['number']}")["verdict"], "have")
        got = self.call("collection_check", text=f"Vendo {miss['name']} {miss['number']} por 3,50 €")
        self.assertEqual((got["verdict"], got["piece"]["id"], got["price_cents"], got["over_max"]), ("fills", miss["id"], 350, True))
        self.assertIn("Estuche", got["says"])
        self.assertEqual((got["lots"][0]["have"], got["lots"][0]["total"], got["lots"][0]["cents_per_new"]), (1, 2, 800))
        lot = self.call("collection_check", text="Lote 1-10 de Norte Boreal por 12 €")
        new = [p for p in album.pieces[:10] if not album.filled(p)]
        self.assertEqual((lot["verdict"], [p["id"] for p in lot["new"]], lot["repeated"], lot["cents_per_new"]), ("lot", [p["id"] for p in new], 10 - len(new), round(1200 / len(new))))
        self.assertEqual(self.call("collection_check", text="tornillos de madera")["verdict"], "unknown")


class Market(Case):
    def setUp(self):
        super().setUp()
        self.call("collection_save", name="Estampas", series=[{"name": "Norte Boreal", "code": "NB", "total": 12}])
        self.call("collection_add", text="1, tres del 2, 3-6")

    def test_what_is_missing_is_looked_for_until_it_arrives(self):
        got = self.call("collection_watch", action="start", missing=True, max_price="6")
        self.assertEqual((got["count"], got["waiting"], {w["watch"]["state"] for w in got["watches"]}), (6, 0, {"watching"}))
        first = self.family.calls[0][2]
        self.assertEqual((first["max_price"], first["source_ref"].startswith("hoard://homehoard/piece/")), (6.0, True))
        seven = next(w for w in got["watches"] if w["number"] == "7")
        self.family.price = {"w" + seven["id"]: 5.5, "w" + next(w for w in got["watches"] if w["number"] == "8")["id"]: 9}
        seen = self.call("collection_watch", action="refresh")
        self.assertEqual([(w["number"], w["watch"]["state"], w["watch"]["offer"]["cents"]) for w in seen["watches"] if w["watch"]["offer"]], [("7", "found", 550), ("8", "watching", 900)])
        self.assertEqual([e[1]["title"] for e in self.events if e[0] == "homehoard.collection.found"], ["NB 7"])
        self.call("collection_watch", action="refresh")
        self.assertEqual(len([e for e in self.events if e[0] == "homehoard.collection.found"]), 1)
        self.call("collection_value", action="set", pieces=["NB 7"], from_offer=True)
        value = self.call("collection_piece", piece="NB 7")["piece"]["values"][0]
        self.assertEqual((value["cents"], value["source"], value["url"]), (550, "Oferta vista en Puesto", "https://example.org/1"))
        done = self.call("collection_add", text="7")
        self.assertEqual(done["stopped_watching"], 1)
        self.assertIn(("hermes", "watcher_mark_bought"), [c[:2] for c in self.family.calls])

    def test_without_hermes_it_waits_and_asks_less_and_less(self):
        self.family.down = {"hermes"}
        got = self.call("collection_watch", action="start", pieces="7, 8, 9")
        self.assertEqual((got["waiting"], len(self.family.calls)), (3, 1))
        lookout = Lookout(self.app.ctx)
        waits = [lookout.turn() for _ in range(7)]
        self.assertEqual(waits, sorted(waits))
        self.assertEqual((waits[0], waits[-1], len(self.family.calls)), (2400, 21600, 8))
        self.family.down = set()
        self.assertEqual(lookout.turn(), 1200)
        self.assertEqual({w["watch"]["state"] for w in self.call("collection_watch")["watches"]}, {"watching"})

    def test_second_hand_within_the_limit(self):
        self.call("collection_watch", action="start", pieces="9", max_price="4", second_hand=True)
        got = self.call("collection_watch", action="refresh")["watches"][0]["watch"]
        self.assertEqual((got["state"], got["offer"]["title"], got["offer"]["shop"]), ("found", "Buena", "Cerca"))
        self.assertEqual(self.family.calls[0][2]["mode"], "secondhand")

    def test_owned_pieces_are_not_looked_for(self):
        with self.assertRaises(T.ToolError) as owned:
            self.call("collection_watch", action="start", pieces="1")
        self.assertEqual(owned.exception.code, "owned")

    def test_a_lot_half_owned_and_bought(self):
        got = self.call("collection_lots", action="save", name="Caja", pieces="5-10", price="12")["lot"]
        self.assertEqual((got["have"], len(got["new"]), got["repeated"], got["cents_per_new"]), (2, 4, 2, 300))
        done = self.call("collection_lots", action="buy", lot="Caja")
        self.assertEqual((done["added"], done["fills"]), (6, 4))
        self.assertTrue(self.call("collection_lots")["lots"][0]["bought_on"])
        self.call("collection_undo")
        self.assertIsNone(self.call("collection_lots")["lots"][0]["bought_on"])

    def test_swap_with_someone(self):
        lists = self.call("collection_trade")
        self.assertEqual((lists["missing"], lists["repeated"]), ("Norte Boreal (NB): 7-12", "Norte Boreal (NB): 2 ×2"))
        got = self.call("collection_trade", action="compare", they_have="1, 7, 8", they_want="2, 3")
        self.assertEqual(([p["number"] for p in got["get"]], [p["number"] for p in got["give"]]), (["7", "8"], ["2"]))
        done = self.call("collection_trade", action="do", give=[p["copy"] for p in got["give"]], take=[p["id"] for p in got["get"]], **{"with": "Vecina"})
        self.assertEqual((done["given"], done["taken"], done["progress"]["have"]), (1, 2, 8))
        self.assertEqual(self.call("collection_piece", piece="NB 2")["piece"]["gone"][0]["gone_to"], "Vecina")

    def test_repeats_go_to_mercator_with_photo_and_condition(self):
        album = self.album()
        spare = album.repeats()[0][1]["id"]
        self.call("collection_piece", action="copy", piece="NB 2", copy=spare, grade="Bueno", photo="data:image/png;base64," + base64.b64encode(PIXEL).decode())
        got = self.call("collection_sell", copies=[spare], prices={spare: "4,50"})
        product = self.family.calls[-1][2]["product"]
        self.assertEqual((got["count"], product["price"], len(product["photos"])), (1, 4.5, 1))
        self.assertIn("Estado: Bueno", product["description"])
        self.assertEqual(self.call("collection_piece", piece="NB 2")["piece"]["copies"][-1]["sale_ref"], got["listings"][0]["ref"])
        self.call("collection_sell", action="sold", copies=[spare], price="4", to="Alguien")
        self.assertEqual(self.album().progress()["copies"], 7)
        self.family.down = {"mercator"}
        with self.assertRaises(T.ToolError) as down:
            self.call("collection_sell", pieces="2")
        self.assertEqual(down.exception.code, "mercator_unavailable")

    def test_no_figure_without_a_source(self):
        with self.assertRaises(T.ToolError) as nope:
            self.call("collection_value", action="set", pieces="1", amount="20")
        self.assertEqual(nope.exception.code, "value_without_source")
        got = self.call("collection_value", action="set", pieces="1-3", amount="20", source="Catálogo", date="2026-10-01")
        self.assertEqual((got["worth"]["cents"], got["worth"]["valued"], got["worth"]["unvalued"]), (10000, 5, 3))


class WithTheFamily(Case):
    def setUp(self):
        super().setUp()
        self.addCleanup(lambda: self.app.proposals.core.close())
        self.call("collection_save", name="Estampas", kind="Cartas", series=[{"name": "Norte Boreal", "code": "NB", "total": 12}])
        self.call("collection_piece", action="update", piece="NB 2", name="Lince", barcode="8412345678905")
        self.call("collection_add", text="1, tres del 2", place="Caja roja", grade="Nuevo")

    def agent(self, tool, session="s1", **args):
        return self.app.proposals.call(tool, args, {"X-Agent-Id": "faustus", "X-Agent-Session": session, "X-Hoard-Mode": "propose"}, {"reason": "Han llegado las nuevas"})

    def test_an_agent_proposes_and_each_change_is_kept_or_not(self):
        cid = self.album().id
        got = self.agent("collection_add", collection=cid, text="5, 6, 7", origin="Regalo")
        self.assertEqual((got["added"], got["proposal"]["changes"], self.album().progress()["have"]), (3, [1, 2, 3], 2))
        piece = self.album().keyed[(self.album().series[0]["id"], "9")][0]["id"]
        self.agent("collection_piece", collection=cid, action="update", piece=piece, name="Garza", max_price="4,50")
        core = self.app.proposals.core
        core.ready(got["proposal"]["id"], "Tres nuevas y un nombre")
        full = core.get(got["proposal"]["id"])
        self.assertEqual([(c["op"], c["path"].split("/")[0]) for c in full["changes"]], [("insert", "copies")] * 3 + [("set", "pieces")] * 2)
        self.assertIn(": nombre", full["changes"][3]["label"])
        done = core.decide(full["id"], keep=[1, 2, 4], discard=[3, 5])
        self.assertEqual((len(done["kept"]), len(done["discarded"]), done["failed"]), (3, 2, []))
        album = self.album()
        self.assertEqual((album.progress()["have"], album.by_id[piece]["name"], album.by_id[piece]["max_cents"]), (4, "Garza", None))
        core.undo(full["id"], [1])
        self.assertEqual(self.album().progress()["have"], 3)

    def test_reading_is_never_kept_apart(self):
        self.assertNotIn("proposal", self.agent("collection_check", text="Lince 2"))
        self.assertNotIn("proposal", self.agent("collection_piece", piece="NB 2"))

    def test_the_things_previews_and_exports(self):
        import asyncio
        provider, album = self.app.things.provider, self.album()
        ask = lambda **q: asyncio.run(provider.things(q))[1]["things"]  # noqa: E731
        mine = [t for t in ask() if t["kind"] in ("album", "piece")]
        self.assertEqual([(t["kind"], t["summary"]) for t in mine], [("album", "2 de 12, faltan 10, 2 repetidas")])
        lynx = next(t for t in ask(q="lince") if t["kind"] == "piece")
        self.assertEqual(lynx["summary"], "Estampas, Norte Boreal 2, tienes 3")
        self.assertEqual(len(ask(kind="piece")), 12)
        for uri in (mine[0]["uri"], lynx["uri"]):
            status, seen = asyncio.run(provider.preview(uri))
            self.assertEqual((status, bool(seen["blocks"])), (200, True))
        _, table = asyncio.run(provider.material(mine[0]["uri"], "table/csv", False))
        rows = list(csv.reader(io.StringIO(table["text"])))
        self.assertEqual(rows[2][:9], ["Norte Boreal", "NB", "2", "Lince", "", "", "3", "Nuevo", "Trastero, Estantería, Caja roja"])
        back = self.call("collection_import", name="Copia", text=table["text"])
        self.assertEqual(back["collection"]["progress"], album.progress())
        self.assertEqual(self.app.ctx.collecting.album(self.app.ctx.collecting.resolve("Copia")).copies.popitem()[1][0]["place"], "container:redbox")
        _, card = asyncio.run(provider.material(lynx["uri"], "product/json", False))
        self.assertEqual((card["json"]["name"], card["json"]["ean"], card["json"]["photos"]), ("Lince Norte Boreal 2", "8412345678905", []))
        self.assertIn("## Me faltan\n\n- Norte Boreal (NB): 3-12", asyncio.run(provider.material(mine[0]["uri"], "text/markdown", False))[1]["text"])

    def test_the_house_knows_where_the_pieces_are(self):
        found = self.call("home_find_item", query="¿dónde está el lince?")["collected"][0]
        self.assertEqual((found["quantity"], found["location"]), (3, "Trastero, Estantería, Caja roja"))
        self.assertEqual(self.call("home_list_location", location="Caja roja")["collections"], [{"id": self.album().id, "name": "Estampas", "count": 4, "uri": f"hoard://homehoard/album/{self.album().id}"}])


class Page(Case):
    def test_the_page_its_answers_and_the_report(self):
        self.load()
        cid = self.album().id
        self.call("collection_value", action="set", pieces="NB 2-9", amount="2,50", source="Catálogo <otoño>", date="2026-10-01")
        with Running(self.app) as base:
            def get(path):
                with urllib.request.urlopen(base + path) as answer:
                    return answer.read().decode("utf-8")

            def post(path, body):
                with urllib.request.urlopen(urllib.request.Request(base + path, json.dumps(body).encode(), {"Content-Type": "application/json"})) as answer:
                    return json.loads(answer.read())
            self.assertIn("/colecciones/_/app.js", get("/colecciones"))
            whole = json.loads(get(f"/api/collecting/{cid}"))
            self.assertEqual((len(whole["pieces"]), len(whole["series"])), (1200, 14))
            self.assertIn({"ref": "container:redbox", "name": "Trastero, Estantería, Caja roja"}, json.loads(get("/api/collecting"))["places"])
            text = get(f"/colecciones/{cid}/informe")
            self.assertIn("Catálogo &lt;otoño&gt;", text)
            self.assertIn("01/10/2026", text)
            self.app.ctx.ocr = lambda path, lang: {"ok": True, "blocks": [{"text": "Halcón de ceniza 002/088", "box": [[1, 1], [9, 1], [9, 9], [1, 9]]}]}
            read = post("/api/collecting/photo", {"collection": cid, "image": "data:image/png;base64," + base64.b64encode(PIXEL).decode(), "boxes": [[0, 0, 10, 10]]})
            self.assertEqual((read["sure"], list(self.app.ctx.collecting.photos.glob("lectura-*"))), (1, []))
            self.assertEqual(post("/api/collecting/call", {"tool": "collection_add", "arguments": {"text": "NB 1"}})["added"], 1)


if __name__ == "__main__":
    unittest.main()
