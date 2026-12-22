"""Inventory from photos: what is proposed, what is only told, and photos that wait for the model."""

import base64
import json
import struct
import sys
import threading
import time
import unittest
import urllib.error
import urllib.request
import zlib
from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parent))

from homehoard_server import tools as T  # noqa: E402
from homehoard_server.app import App, make_handler  # noqa: E402


def png(width=40, height=30, colour=(200, 120, 40)):
    rows = b"".join(b"\0" + bytes(colour) * width for _ in range(height))
    chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))  # noqa: E731
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


PHOTO = "data:image/png;base64," + base64.b64encode(png()).decode()


def thing(name, known="", count=1, photo=1, box=(100, 100, 400, 500), detail="", tags=()):
    return {"name": name, "known": known, "count": count, "photo": photo, "box": list(box), "detail": detail, "tags": list(tags)}


class PhotoLookTest(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.app = App(Path(self.tmp.name) / "data", emit=lambda *a, **k: None, kafka_call=lambda *a, **k: {"ok": False}, mirror=False)
        base = {"updated_at": 1}
        items = [("drill", "Taladro", "c", 1), ("aa", "Pilas AA", "c", 4), ("tent", "Tienda de campaña", "c", 1), ("lamp", "Linterna", None, 1), ("tape", "Cinta aislante", "k", 1)]
        self.app.store.merge({"households": [{"id": "hh", "name": "Casa", **base}], "homes": [{"id": "h", "household_id": "hh", "name": "Piso", **base}],
                              "floors": [{"id": "f", "home_id": "h", "name": "Planta", **base}],
                              "rooms": [{"id": "r", "floor_id": "f", "name": "Trastero", **base}, {"id": "o", "floor_id": "f", "name": "Despacho", **base}],
                              "containers": [{"id": "c", "room_id": "r", "name": "Estantería", **base}, {"id": "k", "room_id": "o", "name": "Cajón", **base}],
                              "tags": [{"id": "t1", "name": "herramientas", **base}],
                              "items": [{"id": i, "household_id": "hh", "name": n, "quantity": q, "room_id": "o" if box == "k" else "r", "container_id": box, **base} for i, n, box, q in items]})
        self.asked, self.answer = [], {"ok": True, "json": {"things": []}}
        self.app.looks.ask = lambda messages, **options: (self.asked.append((messages[0]["content"], options)), self.answer)[1]
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.app))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.app.proposals.core.close()
        self.app.ctx.collecting.close()
        self.tmp.cleanup()

    def http(self, path, body=None):
        request = urllib.request.Request(f"http://127.0.0.1:{self.server.server_port}{path}", None if body is None else json.dumps(body).encode(), {"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request) as answer:
                raw = answer.read()
                return json.loads(raw) if "json" in answer.headers["Content-Type"] else raw
        except urllib.error.HTTPError as error:
            return {"status": error.code, **json.loads(error.read())}

    def done(self, look):
        for _ in range(100):
            found = self.http(f"/api/photo-looks/{look}")["look"]
            if found["status"] != "looking":
                return found
            time.sleep(0.05)
        self.fail("the look never ended")

    def names(self):
        return {i["name"]: i for i in self.app.store.alive("items")}

    def test_what_is_seen_becomes_a_proposal_and_what_is_not_is_told(self):
        self.answer = {"ok": True, "json": {"things": [
            thing("taladro", known="k3"), thing("Pilas AA", count=8), thing("Cinta aislante"), thing("sierra de calar", detail="Azul", tags=["Herramientas", "inventada"]),
            thing("Sierra de calar", photo=2), thing("Estantería"), thing(""), {"name": 3}, thing("Tornillos", count=-4, box=(5, 5, 6, 6))]}}
        look = self.done(self.http("/api/photo-looks", {"place": "container:c", "photos": [PHOTO, PHOTO], "note": "Es lo del bricolaje"})["look"]["id"])
        text, options = self.asked[0]
        self.assertIn("Trastero › Estantería", text)
        self.assertIn("Es lo del bricolaje", text)
        self.assertEqual((options["capability"], len(options["images"])), ("vision", 2))
        self.assertEqual([(x["name"], x["quantity"]) for x in look["added"]], [("Sierra de calar", 1), ("Tornillos", 1)])
        self.assertEqual([x["name"] for x in look["moved"]], ["Cinta aislante"])
        self.assertEqual([(x["name"], x["seen"], x["had"]) for x in look["more"]], [("Pilas AA", 8, 4)])
        self.assertEqual([x["name"] for x in look["same"]], ["Taladro"], "the name wins over a wrong key")
        self.assertEqual([x["name"] for x in look["missing"]], ["Tienda de campaña"])
        self.assertEqual(look["pending"], 4)
        self.assertNotIn("Sierra de calar", self.names(), "nothing is written before the person keeps it")

        saw = look["added"][0]["item"]
        self.http(f"/api/photo-looks/{look['id']}/crops", {"crops": {saw: PHOTO, "drill": PHOTO}})
        self.assertEqual(self.http(f"/api/photo-looks/crop/{saw}"), png())
        after = self.http(f"/api/photo-looks/{look['id']}/decide", {"keep": [saw, "tape"], "discard": ["aa"]})["look"]
        self.assertEqual([x["pending"] for x in after["added"]], [False, True])
        names = self.names()
        self.assertEqual((names["Sierra de calar"]["container_id"], names["Sierra de calar"]["description"]), ("c", "Azul"))
        self.assertTrue(names["Sierra de calar"]["photo_uri"].startswith("/photos/"), "it gets its piece of the photo")
        self.assertIsNone(names["Taladro"].get("photo_uri"), "only the new things of the look take a piece")
        self.assertEqual((names["Cinta aislante"]["container_id"], names["Pilas AA"]["quantity"]), ("c", 4))
        self.assertNotIn("Tornillos", names)

    def test_a_second_look_does_not_propose_the_same_again(self):
        self.answer = {"ok": True, "json": {"things": [thing("Sierra de calar")]}}
        first = T.call(self.app.ctx, "home_photo_inventory", {"location": "Estantería", "photos": [PHOTO]})
        again = T.call(self.app.ctx, "home_photo_inventory", {"location": "Estantería", "photos": [PHOTO]})
        self.assertEqual((first["status"], [x["item"] for x in first["added"]]), ("done", [x["item"] for x in again["added"]]), "the same thing, still to decide")
        self.assertIsNone(again["proposal"], "no second proposal")
        self.answer = {"ok": True, "json": {"things": [thing("Pilas AA", count=9), thing("Cinta aislante")]}}
        calls = [T.call(self.app.ctx, "home_photo_inventory", {"location": "Estantería", "photos": [PHOTO]}) for _ in range(2)]
        self.assertEqual([(len(c["more"]), len(c["moved"]), bool(c["proposal"])) for c in calls], [(1, 1, True), (1, 1, False)])
        self.assertEqual(len(self.http("/api/photo-looks?place=container:c")["looks"]), 1, "only the last one read is shown")
        self.http(f"/api/photo-looks/{calls[1]['look']}/decide", {"keep": "all"})
        kept = self.names()
        self.assertEqual((kept["Pilas AA"]["quantity"], kept["Cinta aislante"]["container_id"]), (9, "c"), "decided from the last look")
        self.http(f"/api/photo-looks/{calls[1]['look']}/forget", {})
        self.assertEqual(self.http("/api/photo-looks?place=container:c")["looks"], [], "an older one does not come back")
        self.assertNotIn("Sierra de calar", kept, "what is not in the last look keeps waiting")

    def test_with_the_model_off_the_photos_wait(self):
        self.answer = {"ok": False, "error": "no_model", "code": "no_model"}
        look = self.done(self.http("/api/photo-looks", {"place": "room:r", "photos": [PHOTO], "lang": "en"})["look"]["id"])
        self.assertEqual((look["status"], look["error"]), ("waiting", "no_model"))
        self.assertTrue(self.http(f"/api/photo-looks/{look['id']}/photo/1").startswith(b"\x89PNG"))
        self.answer = {"ok": True, "json": {"things": [thing("Head torch", known="k2")]}}
        self.http(f"/api/photo-looks/{look['id']}/again", {})
        look = self.done(look["id"])
        self.assertEqual((look["status"], look["summary"]), ("done", "Everything in the photos was already written down."))
        self.assertEqual([x["id"] for x in self.http("/api/photo-looks?place=room:r")["looks"]], [look["id"]])
        self.http(f"/api/photo-looks/{look['id']}/forget", {})
        self.assertEqual(self.http("/api/photo-looks?place=room:r")["looks"], [])

    def test_a_loaned_thing_is_not_missed_and_a_bad_photo_is_refused(self):
        T.call(self.app.ctx, "home_loans", {"action": "lend", "item": "tent", "borrower": "Nora"})
        self.answer = {"ok": True, "json": {"things": [thing("Taladro"), thing("Pilas AA", count=2)]}}
        look = T.call(self.app.ctx, "home_photo_inventory", {"location": "c", "photos": [PHOTO]})
        self.assertEqual((look["missing"], [(x["seen"], x["had"]) for x in look["same"]]), ([], [(1, 1), (2, 4)]))
        self.assertEqual(self.http("/api/photo-looks", {"place": "container:c", "photos": ["data:image/png;base64,aGk="]})["status"], 400)
        self.assertEqual(self.http("/api/photo-looks", {"place": "container:c", "photos": []})["status"], 400)
        self.assertEqual(self.http("/api/photo-looks/" + "0" * 32)["status"], 400)

    def test_the_phone_page_of_a_label_keeps_the_ticked_things(self):
        self.answer = {"ok": True, "json": {"things": [thing("Sierra de calar"), thing("Tornillos", count=3)]}}
        self.done(self.http("/api/t/looks", {"place": "container:c", "photos": [PHOTO], "lang": "es"})["look"]["id"])
        look = self.http("/api/t/looks?place=container:c")["looks"][0]
        first, second = [x["item"] for x in look["added"]]
        self.http(f"/api/t/looks/{look['id']}/decide", {"keep": [first], "discard": [second]})
        self.assertIn("Sierra de calar", self.names())
        self.assertNotIn("Tornillos", self.names())
        self.http(f"/api/t/looks/{look['id']}/forget", {})
        self.assertEqual(self.http("/api/t/looks?place=container:c")["looks"], [])


if __name__ == "__main__":
    unittest.main()
