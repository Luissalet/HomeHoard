"""Materials: what the home shows and exports to the other apps, over the real server."""
import base64
import json
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import quote

from homehoard_server import tools as T
from homehoard_server.app import App, make_handler
from homehoard_server.hoard_link import fam_materials as fm

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")


class MaterialsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.calls = []

        def kafka(app, tool, args, **_):
            self.calls.append((tool, args))
            return {"ok": True, "result": {"created": True, "documents": [{"id": "d_manual", "title": "Manual"}]}}

        self.app = App(Path(self.tmp.name) / "data", emit=lambda *a, **k: None, kafka_call=kafka, mirror=False)
        self.app.ctx.background = lambda fn: fn()
        self.app.ctx.refs = lambda *a, **k: {"ok": True}
        store = self.app.store
        store.merge({"households": [{"id": "hh", "name": "Casa", "updated_at": 1}], "homes": [{"id": "h", "household_id": "hh", "name": "Piso", "updated_at": 1}],
                     "floors": [{"id": "f", "home_id": "h", "name": "Planta", "updated_at": 1}],
                     "rooms": [{"id": "r", "floor_id": "f", "name": "Trastero", "plan_x": 0, "plan_y": 0, "plan_w": 200, "plan_h": 200, "updated_at": 1}],
                     "containers": [{"id": "c", "room_id": "r", "name": "Estantería", "updated_at": 1}, {"id": "b", "room_id": "r", "parent_container_id": "c", "name": "Caja", "updated_at": 1}],
                     "items": [{"id": "i", "household_id": "hh", "name": "Taladro", "quantity": 1, "room_id": "r", "container_id": "b", "updated_at": 1}]})
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.app))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def get(self, path, raw=False):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{self.server.server_port}{path}") as answer:
                body = answer.read()
                return answer.status, body if raw else json.loads(body)
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def one(self, uri):
        return self.get(f"/api/family/things?uri={quote(uri, safe='')}")[1]["things"][0]

    def test_declaration_names_real_tools_and_arguments(self):
        manifest = json.loads((Path(__file__).resolve().parent.parent / "faustus-plugin.json").read_text(encoding="utf-8"))
        declaration = fm.read_declaration(manifest["x-family"])
        self.assertEqual(declaration["errors"], [])
        self.assertEqual(fm.check_tools(declaration, T.catalog()), [])

    def test_furniture_holds_what_is_in_its_boxes_and_changes_with_it(self):
        uri = "hoard://homehoard/container/c"
        before = self.one(uri)
        self.assertIn("1 objeto", before["summary"])
        status, csv = self.get(f"/api/family/material?uri={quote(uri, safe='')}&type=table/csv")
        self.assertEqual(status, 200)
        self.assertIn("Taladro,1,,Piso › Planta › Trastero › Estantería › Caja", csv["text"])
        self.assertEqual(self.one(uri)["revision"], before["revision"])
        T.call(self.app.ctx, "home_update_item", {"item": "i", "quantity": 2})
        self.assertNotEqual(self.one(uri)["revision"], before["revision"])

    def test_photo_and_paper_stay_with_the_object(self):
        image = Path(self.tmp.name) / "foto.png"
        image.write_bytes(PNG)
        T.call(self.app.ctx, "home_item_photo", {"item": "i", "path": str(image)})
        preview = self.get("/api/family/things/preview?uri=hoard%3A%2F%2Fhomehoard%2Fitem%2Fi")[1]
        self.assertEqual([b["as"] for b in preview["blocks"]], ["image", "facts"])
        self.assertEqual(self.get(preview["blocks"][0]["src"], raw=True), (200, PNG))
        out = T.call(self.app.ctx, "home_item_add_paper", {"item": "i", "path": str(image), "kind": "manual"})
        self.assertEqual(self.calls[-1][0], "doc_add_file")
        self.assertEqual(out["details"]["kafka_doc_ids"], ["d_manual"])
        sheet = self.get("/api/family/material?uri=hoard%3A%2F%2Fhomehoard%2Fitem%2Fi&type=item/json")[1]["json"]
        self.assertEqual(sheet["papers"], ["hoard://kafka/document/d_manual"])

    def test_the_house_leaves_as_a_model(self):
        status, body = self.get("/api/family/material?uri=hoard%3A%2F%2Fhomehoard%2Fhome%2Fh&type=mesh/glb&raw=1", raw=True)
        self.assertEqual((status, body[:4]), (200, b"glTF"))
        self.assertEqual(self.get("/api/family/material?uri=hoard%3A%2F%2Fhomehoard%2Fitem%2Fnope")[0], 404)


if __name__ == "__main__":
    unittest.main()
