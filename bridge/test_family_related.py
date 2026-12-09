"""Open by URI, «related across the family» on an object's card and «family links»: the manifest against the Hub's own
resolver, the routes of the plain HTTP handler, the question built from the object's name only, the imposed scope and
the refusal of anything that is not a live object. The memory is a fake (no hub); the home is invented."""
import json
import os
import subprocess
import tempfile
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from unittest.mock import patch

from helpers_test import Running, make_app, rec, sample_records, tempdir
from homehoard_server import family_related as FR
from homehoard_server import tools
from homehoard_server.hoard_link import fam_related

ROOT = Path(__file__).resolve().parent.parent
HUB = Path(os.environ.get("HOARD_HUB_DIR") or ROOT.parent / "Hoard Hub")
SECRETS = ["SN-99887766", "99887766", "1.299", "1299", "Tienda Demo", "Bosch", "WAX32", "Trastero", "Caja roja", "nota reservada",
           "zenobia@correo.invalid", "hoard://ledger/tx/77", "regalo"]

CASES = [
    ("hoard://homehoard/item/torch", "/item/torch?from=hoard"),
    ("hoard://homehoard/item/torch#delivery:demo:line:1", "/item/torch?delivery=demo&line=1&from=hoard"),
    ("hoard://homehoard/item/torch#delivery:demo", "/item/torch?delivery=demo&from=hoard"),
    ("hoard://homehoard/restock/demo", "/restock?order=demo&from=hoard"),
    ("hoard://homehoard/delivery/demo", "/deliveries?receipt=demo&from=hoard"),
    ("hoard://homehoard/location/room-kitchen", "/room/kitchen?from=hoard"),
    ("hoard://homehoard/location/container-red%20box", "/container/red%20box?from=hoard"),
    ("hoard://homehoard/room/kitchen", "/room/kitchen?from=hoard"),
    ("hoard://homehoard/container/red%20box", "/container/red%20box?from=hoard"),
    ("hoard://homehoard/task/check%20filter", "/maintenance?task=check%20filter&from=hoard"),
    ("hoard://homehoard/kit/weekend%20pack", "/kits?kit=weekend%20pack&from=hoard"),
    ("hoard://homehoard/loan/l1", "/loans?loan=l1&from=hoard"),
    ("hoard://homehoard/collection/s1", "/kits?collection=s1&from=hoard"),
    ("hoard://homehoard/search/s1", "/search?saved=s1&from=hoard"),
]
NOT_LINKED = ["hoard://homehoard/warranty/w1"]

RESOLVER = r"""
import json, sys
sys.path.insert(0, sys.argv[1])
from hoard_link.hub.open_uri import declared_patterns, resolve
data = json.loads(sys.stdin.read())
family = data["manifest"].get("x-family") or {}
patterns, errors = declared_patterns(family)
apps = [{"id": data["manifest"]["id"], "name": data["manifest"]["name"], "url": "http://app.test", "state": "running",
         "launchable": True, "family": family}]
print(json.dumps({"patterns": len(patterns), "errors": errors, "results": [resolve(c, None, apps) for c in data["cases"]]}))
"""


def get(url):
    try:
        with urllib.request.urlopen(url) as r:
            return r.status, r.headers, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read()


def hit(uri, title, scope=None):
    return {"uri": uri, "title": title, "kind": uri.split("/")[3], "by_app": uri.split("/")[2], "snippet": "An invented passage",
            "scope": scope or {"sphere": "personal", "project": None, "world": None}, "score": 0.5, "source": {}}


class OpenUriTest(unittest.TestCase):
    def resolve(self, cases):
        python = next((HUB / rel for rel in (".venv/Scripts/python.exe", ".venv/bin/python", "venv/Scripts/python.exe", "venv/bin/python")
                       if (HUB / rel).is_file()), None)
        if python is None or not (HUB / "hoard_link" / "hub" / "open_uri.py").is_file():
            self.skipTest("the Hub repository (with its venv) is not next to this one; set HOARD_HUB_DIR")
        manifest = json.loads((ROOT / "faustus-plugin.json").read_text(encoding="utf-8"))
        with tempfile.TemporaryDirectory() as tmp:
            script = Path(tmp) / "resolve_with_hub.py"
            script.write_text(RESOLVER, encoding="utf-8")
            out = subprocess.run([str(python), str(script), str(HUB)], input=json.dumps({"manifest": manifest, "cases": cases}),
                                 capture_output=True, text=True, timeout=120, cwd=tmp)
        self.assertEqual(out.returncode, 0, out.stderr)
        return manifest, json.loads(out.stdout)

    def test_patterns_are_valid_for_the_hub_and_open_the_exact_screen(self):
        manifest, answer = self.resolve([u for u, _ in CASES] + NOT_LINKED)
        self.assertEqual(answer["errors"], [])
        self.assertEqual(answer["patterns"], len(manifest["x-family"]["open"]))
        self.assertEqual(answer["patterns"], len(CASES))
        for (uri, path), res in zip(CASES, answer["results"]):
            self.assertTrue(res["ok"] and res["exact"], uri)
            self.assertEqual(res["url"], "http://app.test" + path, uri)
        for uri, res in zip(NOT_LINKED, answer["results"][len(CASES):]):
            self.assertFalse(res["exact"], uri)
            self.assertEqual(res["url"], "http://app.test/", uri)

    def test_the_interface_has_the_screens_and_the_server_falls_back_to_the_app_for_them(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.web.mkdir(parents=True)
            (app.web / "index.html").write_text("<!doctype html><div id=root>shell</div>", encoding="utf-8")
            with Running(app) as base:
                for _, path in CASES:
                    status, headers, body = get(base + path)
                    self.assertEqual(status, 200, path)
                    self.assertIn(b"shell", body, path)


class RelatedTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempdir()
        self.app, self.clock, self.kafka, self.events = make_app(self.tmp.name, mirror=False)
        records = sample_records()
        records["items"][1]["name"] = "Lavadora Demo SN-99887766 zenobia@correo.invalid"
        records["items"][1]["description"] = "nota reservada: regalo"
        records["items"].append(rec("gone", "Tostadora retirada", household_id="hh", room_id="kitchen", container_id=None, quantity=1,
                                    photo_uri=None, favorite=0) | {"deleted_at": 2_000})
        records["items"].append(rec("digits", "99887766", household_id="hh", room_id="kitchen", container_id=None, quantity=1,
                                    photo_uri=None, favorite=0))
        records["items"].append(rec("generic", "Objeto", household_id="hh", room_id="kitchen", container_id=None, quantity=1,
                                    photo_uri=None, favorite=0))
        records["item_details"] = [rec("washer", "", brand="Bosch", model="WAX32", serial="SN-99887766", store="Tienda Demo", price=1299,
                                      notes="nota reservada", source_ref="hoard://ledger/tx/77")]
        self.app.store.merge(records, mode="sync", origin="app")
        self.calls = []
        hits = [hit("hoard://kafka/document/d1", "Manual de la lavadora"), hit("hoard://homehoard/item/other", "Another object of this home"),
                hit("hoard://talos/minutes/m1", "Work meeting", scope={"sphere": "work"})]

        def recall(query, scope=None, **kw):
            self.calls.append({"query": query, "scope": scope, **kw})
            return {"ok": True, "result": {"hits": hits}}

        self.patches = [patch.object(fam_related._know, "recall", recall),
                        patch.object(fam_related, "_apps", lambda timeout: {"kafka": {"name": "Kafka's Hoard", "url": "http://127.0.0.1:9"}})]
        for p in self.patches:
            p.start()
        fam_related.forget()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        fam_related.forget()
        self.tmp.cleanup()

    def related(self, base, **params):
        status, headers, body = get(base + "/api/family/related?" + urllib.parse.urlencode(params))
        return status, headers, json.loads(body)

    def test_the_question_is_the_name_of_the_object_and_nothing_else(self):
        self.assertEqual(self.app.store.get("items", "washer")["name"], "Lavadora Demo SN-99887766 zenobia@correo.invalid")
        with Running(self.app) as base:
            status, headers, body = self.related(base, uri="hoard://homehoard/item/washer", title="Bosch WAX32 1.299 EUR",
                                                 text="Trastero Caja roja nota reservada Tienda Demo", scope="work", limit="4")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertTrue(body["ok"], body)
        self.assertEqual(len(self.calls), 1)
        call = self.calls[0]
        self.assertTrue(call["query"].startswith("Lavadora Demo"), call["query"])
        sent = json.dumps(call, ensure_ascii=False)
        for secret in SECRETS:
            self.assertNotIn(secret.lower(), sent.lower(), secret)
        self.assertEqual(call["scope"], {"sphere": "personal"})
        self.assertEqual([i["uri"] for i in body["items"]], ["hoard://kafka/document/d1"])     # not this app, not another sphere
        self.assertEqual(FR.question_for(self.app.store, "hoard://homehoard/item/washer"),
                         {"uri": "hoard://homehoard/item/washer", "title": "Lavadora Demo", "text": None})

    def test_anything_that_is_not_a_live_object_is_refused_without_asking(self):
        with Running(self.app) as base:
            for uri in ("hoard://homehoard/item/gone", "hoard://homehoard/item/nope", "hoard://homehoard/item/digits",
                        "hoard://homehoard/item/generic", "hoard://homehoard/room/kitchen",
                        "hoard://homehoard/container/redbox", "hoard://kafka/document/d1", "hoard://homehoard/item/a/b", "", "nonsense"):
                status, _, body = self.related(base, uri=uri, title="Lavadora Demo", text="Cocina")
                self.assertEqual(status, 200, uri)
                self.assertEqual(body, {"ok": False, "items": [], "apps": [], "terms": [], "took_ms": 0, "reason": "declined", "detail": "not_an_item"}, uri)
        self.assertEqual(self.calls, [])

    def test_a_memory_that_is_away_is_a_quiet_answer(self):
        with patch.object(fam_related._know, "recall", lambda *a, **k: {"ok": False, "kind": "hub_down"}):
            fam_related.forget()
            with Running(self.app) as base:
                status, _, body = self.related(base, uri="hoard://homehoard/item/torch")
        self.assertEqual(status, 200)
        self.assertEqual((body["ok"], body["reason"], body["items"]), (False, "memory_unavailable", []))

    def test_scripts_and_family_links_routes(self):
        with Running(self.app) as base:
            for path, mark in (("/api/family/related.js", b"hoard-related"), ("/api/family/uri-links.js", b"hoard-links")):
                status, headers, body = get(base + path)
                self.assertEqual(status, 200, path)
                self.assertIn("javascript", headers["Content-Type"])
                self.assertIn(mark, body)
            self.assertEqual(get(base + "/api/family/open?uri=nonsense")[0], 400)
            self.assertEqual(get(base + "/api/family/open/describe?uri=nonsense")[0], 400)
            with patch.object(FR.fam_open, "open_target", lambda uri, locator=None, **kw: {"ok": True, "url": "http://127.0.0.1:9/x", "exact": True, "seen": [uri, locator, kw]}):
                status, _, body = get(base + "/api/family/open?uri=hoard://ledger/tx/77")
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(body)["seen"], ["hoard://ledger/tx/77", None, {"full": True}])
            with patch.object(FR.fam_open, "open_in_app", lambda uri, locator=None, **kw: {"ok": False, "status": 409, "code": "not_running", "seen": [uri, kw["start"], kw["mode"]]}):
                req = urllib.request.Request(base + "/api/family/open", data=json.dumps({"uri": "hoard://ledger/tx/77", "start": "yes"}).encode(),
                                             headers={"Content-Type": "application/json"})
                with self.assertRaises(urllib.error.HTTPError) as caught:
                    urllib.request.urlopen(req)
            self.assertEqual(caught.exception.code, 409)
            self.assertEqual(json.loads(caught.exception.read())["seen"], ["hoard://ledger/tx/77", False, "window"])

    def test_legacy_browser_fallback_loses_any_nonlocal_address(self):
        reply = {"ok": True, "items": [], "apps": [
            {"app": "sample", "url": "https://example.invalid/"},
            {"app": "same_computer", "url": "http://localhost:9500/"},
        ]}
        received = []
        self.app.related_ask = lambda **kwargs: (received.append(kwargs) or reply)
        with Running(self.app) as base:
            _, _, body = self.related(base, uri="hoard://homehoard/item/torch")
            self.assertEqual([app["url"] for app in body["apps"]], ["", "http://localhost:9500/"])
            with patch.object(FR.fam_related, "open_target", return_value={"ok": True, "url": "https://example.invalid/a"}):
                _, _, payload = get(base + "/api/family/related/open?uri=hoard://sample/note/a")
        self.assertEqual(json.loads(payload), {"ok": False, "reason": "no_target"})
        self.assertEqual(reply["apps"][0]["url"], "https://example.invalid/")
        self.assertGreater(received[0]["timeout_s"], 2.5)

    def test_family_addresses_are_returned_by_the_normal_tools(self):
        ctx = self.app.ctx
        find = tools.call(ctx, "home_find_item", {"query": "Lavadora"})
        self.assertEqual(find["matches"][0]["uri"], "hoard://homehoard/item/washer")
        location = tools.call(ctx, "home_list_location", {"location": "kitchen"})
        self.assertEqual(location["location"]["uri"], "hoard://homehoard/room/kitchen")
        self.assertTrue(any(row["uri"] == "hoard://homehoard/item/washer" for row in location["items"]))
        kit = tools.call(ctx, "home_kits", {"action": "save", "name": "Equipo de prueba", "requests": [{"item_id": "torch", "quantity": 1}]})["kit"]
        found = tools.call(ctx, "home_kits", {"action": "get", "kit": kit["id"], "exact": True})
        self.assertEqual(found["uri"], FR.address("kit", kit["id"]))
        found_by_name = tools.call(ctx, "home_kits", {"action": "get", "kit": kit["name"]})
        self.assertEqual(found_by_name, found)
        with self.assertRaises(tools.ToolError) as err:
            tools.call(ctx, "home_kits", {"action": "get", "kit": kit["name"], "exact": True})
        self.assertEqual(err.exception.code, "not_found")

    def test_scrub_and_uri_helpers(self):
        self.assertEqual(FR.scrub("  Taladro Demo 600 111 222 www.tienda.invalid a@b.invalid "), "Taladro Demo")
        self.assertEqual(FR.item_id_of("hoard://homehoard/item/a%20b"), "a b")
        self.assertEqual(FR.item_uri("a b"), "hoard://homehoard/item/a%20b")
        for bad in ("hoard://homehoard/room/r", "hoard://homehoard/item/", "hoard://homehoard/item/a/b", "hoard://homehoard/item/a%2Fb", "hoard://kafka/item/x", None):
            self.assertIsNone(FR.item_id_of(bad), bad)


if __name__ == "__main__":
    unittest.main()
