"""Labels end to end: codes, what a phone sees and does, paper sheets, reading in a row, faults, parts and the way in."""
import dataclasses
import json
import re
import socket
import unittest
import urllib.error
import urllib.request
import zlib
from pathlib import Path

import inventory
from helpers_test import Running, make_app, rec, sample_records, tempdir
from homehoard_server import label_sheet as LS
from homehoard_server import labels as LB
from homehoard_server import tools as T
from homehoard_server.hoard_link import codes

NAME = "pc.tail1.ts.net"


class PrivateNetwork:
    """Stands in for the client of the private network."""

    def __init__(self):
        self.web = {}

    def __call__(self, args, timeout):
        if args == ["status", "--json"]:
            return 0, json.dumps({"BackendState": "Running", "Self": {"DNSName": NAME + "."}})
        if args == ["serve", "status", "--json"]:
            return 0, json.dumps({"Web": self.web})
        if args[-1] == "off":
            self.web.clear()
        else:
            self.web[f"{NAME}:{args[2].split('=')[1]}"] = {"Handlers": {"/": {"Proxy": args[-1]}}}
        return 0, ""


class Vulcan:
    """Vulcan's side of the link, as the hub would answer it."""

    def __init__(self):
        self.calls, self.links, self.down = [], {}, False

    def __call__(self, app, tool, args, timeout=0):
        self.calls.append((app, tool, args))
        if self.down:
            return {"ok": False, "status": 502, "error": "app not running"}
        if app == "cookhoard":
            return {"ok": True, "status": 200, "result": {"lines": [{"status": "added", "ref": "hoard://cookhoard/line/1"}]}}
        result = {
            "made_for_list": lambda: {"models": [{"ref": f"hoard://vulcan/model/{i}", "name": f"pieza-{i}", "label": label, "linked": True, "size_mm": [10, 20, 5]}
                                                 for i, label in self.links.items()]},
            "made_for_link": lambda: self.links.pop(args["id"], None) and {} or {} if args["remove"] else self.links.update({args["id"]: args["label"]}) or {},
            "models_search": lambda: {"hits": [{"id": 7, "name": "pestillo", "bbox": [10, 20, 5], "format": "stl"}]},
            "heron_piece_from_text": lambda: {"found": "tapa" in args["text"], "piece": {"id": "abc123abc123", "uri": "hoard://vulcan/piece/abc123abc123", "title": "Tapa"},
                                              "questions": [{"id": "tabs", "es": "¿Cuántas pestañas?", "en": "How many tabs?", "params": ["tabs"], "fields": [{"name": "tabs", "kind": "count"}]}]},
            "heron_piece_from_photo": lambda: {"piece": {"id": "f00f00f00f00", "uri": "hoard://vulcan/piece/f00f00f00f00", "title": args["title"], "questions": []}},
            "heron_piece_set": lambda: {"piece": {"id": args["id"], "uri": f"hoard://vulcan/piece/{args['id']}", "title": "Tapa", "questions": []}},
            "heron_piece_finish": lambda: {"library": {"id": 21, "size_mm": [62, 48, 4], "grams": 9.6, "minutes": 24}},
            "print_again": lambda: {"name": "pestillo", "recipe_text": "PETG · 0,2 mm", "opened": True, "dry_run": args["dry_run"]},
        }[tool]()
        return {"ok": True, "status": 200, "result": result}


class LabelTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempdir()
        self.net, self.vulcan = PrivateNetwork(), Vulcan()
        self.app, self.clock, self.kafka, self.events = make_app(self.tmp.name, mirror=False, phone_run=self.net)
        self.app.store.merge(sample_records(1_000))
        for obj in (self.app.ctx,):
            obj.family_call, obj.refs, obj.background = self.vulcan, (lambda *a, **k: {"ok": True}), (lambda fn: fn())
        self.ctx = self.app.ctx

    def tearDown(self):
        self.app.phone.stop()
        inventory.use_store(None)
        self.tmp.cleanup()

    def call(self, tool, **args):
        return T.call(self.ctx, tool, args)

    def code(self, target):
        return self.call("home_labels", action="get", targets=[target])["labels"][0]["code"]

    # -------------------------------------------------------------- codes
    def test_a_label_outlives_a_new_name_and_a_new_place(self):
        code = self.code("torch")
        self.assertEqual(codes.clean_code(code), code)
        self.call("home_update_item", item="torch", name="Frontal")
        self.call("home_move_item", item="torch", location="Cocina")
        seen = self.call("home_label_read", code=f"https://any.host/t/{code.lower()}")
        self.assertEqual((seen["name"], [s["name"] for s in seen["place"]]), ("Frontal", ["Cocina"]))
        self.assertEqual(self.code("Frontal"), code)
        moved = next(h for h in seen["history"] if h["what"] == "moved")
        self.assertEqual((moved["text"], moved["detail"]), ("Cocina", "Trastero, Caja roja"))

    def test_labels_printed_before_still_open(self):
        seen = self.call("home_label_read", code="homehoard:///item/washer")
        self.assertEqual(seen["name"], "Lavadora Demo")
        for text, code in (("https://example.com/x", "unknown_label"), ("ZZZZZ", "unknown_label"), ("homehoard:///item/nope", "gone")):
            with self.assertRaises(T.ToolError) as failed:
                self.call("home_label_read", code=text)
            self.assertEqual(failed.exception.code, code)

    def test_a_blank_label_becomes_a_thing(self):
        blank = self.call("home_labels", action="blank", count=2)["labels"]
        self.assertEqual(self.call("home_label_read", code=blank[0]["code"])["kind"], "blank")
        self.call("home_labels", action="assign", code=blank[0]["code"], targets=["drawer"])
        self.assertEqual(self.call("home_label_read", code=blank[0]["code"])["name"], "Cajón rojo")
        with self.assertRaises(T.ToolError) as failed:
            self.call("home_labels", action="assign", code=blank[0]["code"], targets=["washer"])
        self.assertEqual(failed.exception.code, "confirm_required")
        made = LB.new_thing(self.ctx, {"code": blank[1]["code"], "name": "Pilas AA", "location": "Cajón rojo"})
        self.assertEqual((made["kind"], made["name"], made["place"][-1]["name"]), ("item", "Pilas AA", "Cajón rojo"))

    def test_a_deleted_thing_leaves_its_label_free(self):
        code = self.code("torch")
        self.app.store.put("items", {**self.app.store.get("items", "torch"), "deleted_at": 5})
        seen = self.call("home_label_read", code=code)
        self.assertEqual((seen["kind"], seen["was"]), ("blank", "Linterna Philips"))

    # -------------------------------------------------------------- the page
    def test_what_is_in_a_drawer_with_its_boxes(self):
        self.app.store.merge({"items": [rec("cable", "Cable HDMI", 1_000, household_id="hh", room_id="storage", container_id="shelf", quantity=2)]})
        shelf = self.call("home_label_read", code=self.code("shelf"))
        self.assertEqual(([i["name"] for i in shelf["items"]], [(c["name"], c["count"]) for c in shelf["containers"]]), (["Cable HDMI"], [("Caja roja", 1)]))
        room = self.call("home_label_read", code=self.code("room:storage"))
        self.assertEqual((room["items"], [(c["name"], c["count"]) for c in room["containers"]]), ([], [("Estantería", 2)]))

    def test_done_and_undone(self):
        task = self.call("maintenance_add", target_kind="item", target="washer", title="Limpiar el filtro", every_months=3, last_done="2026-05-01")["task"]
        code = self.code("washer")
        self.assertEqual(self.call("home_label_read", code=code)["tasks"][0]["group"], "overdue")
        self.call("maintenance_done", task=task["id"], note="con vinagre")
        seen = self.call("home_label_read", code=code)
        self.assertGreater(seen["tasks"][0]["days"], 80)
        self.assertIn(("done", "Limpiar el filtro", "con vinagre"), [(h["what"], h["text"], h["detail"]) for h in seen["history"]])
        self.call("maintenance_undo", task=task["id"])
        seen = self.call("home_label_read", code=code)
        self.assertEqual((seen["tasks"][0]["next_due"], seen["tasks"][0]["last_done"]), (task["next_due"], "2026-05-01"))
        self.assertNotIn("done", [h["what"] for h in seen["history"]])

    def test_the_useful_page_of_the_manual(self):
        self.call("home_item_details", item="washer", set={"kafka_doc_ids": ["d_manual"], "warranty_until": "2026-12-31"})
        saved = self.call("home_manual_pages", action="save", item="washer", doc="d_manual", page=12, label="Filtro")
        self.assertEqual([(m["page"], m["label"]) for m in saved["pages"]], [(12, "Filtro")])
        again = self.call("home_manual_pages", action="save", item="washer", doc="d_manual", page=12)
        self.assertEqual(len(again["pages"]), 1)
        seen = self.call("home_label_read", code=self.code("washer"))
        self.assertEqual((seen["pages"][0]["page"], seen["warranty"]["days_left"], seen["papers"]["documents"][0]["id"]), (12, 90, "d_manual"))
        with self.assertRaises(T.ToolError):
            self.call("home_manual_pages", action="save", item="washer", doc="d_other", page=1)

    # -------------------------------------------------------------- reading in a row
    def test_things_go_where_the_last_place_read_says(self):
        torch, washer, drawer, box = (self.code(x) for x in ("torch", "washer", "drawer", "redbox"))
        out = self.call("home_scan_move", codes=[washer, drawer, torch, washer, box, washer, "ZZZZZ"])
        self.assertEqual([(m["name"], m["location"].split(" › ")[-1]) for m in out["moved"]],
                         [("Linterna Philips", "Cajón rojo"), ("Lavadora Demo", "Cajón rojo"), ("Lavadora Demo", "Caja roja")])
        self.assertEqual([f["reason"] for f in out["failed"]], ["no_place", "unknown_label"])
        self.call("home_move_item", item="torch", location=out["moved"][0]["from"])
        self.assertEqual(self.app.store.get("items", "torch")["container_id"], "redbox")
        out = self.call("home_scan_move", codes=[torch], out=True)
        self.assertEqual((self.app.store.get("items", "torch")["container_id"], out["moved"][0]["from"]), (None, "redbox"))

    # -------------------------------------------------------------- broken, printed, ordered, fixed
    def test_something_breaks_and_its_part_is_printed_again(self):
        fault = self.call("home_faults", action="open", item="washer", title="Pestillo roto")["fault"]
        self.assertEqual(self.call("home_faults", action="open", item="washer", title="pestillo ROTO")["status"], "existing")
        self.assertEqual(self.call("home_item_parts", action="search", item="washer")["models"][0]["ref"], "hoard://vulcan/model/7")
        self.call("home_item_parts", action="link", item="washer", part="hoard://vulcan/model/7", label="Pestillo")
        self.assertEqual(self.vulcan.links, {7: "Pestillo"})
        self.vulcan.links[9] = "Tapa"                               # linked in Vulcan while this was closed
        self.assertEqual({p["label"] for p in self.call("home_item_parts", item="washer")["parts"]}, {"Pestillo", "Tapa"})
        self.call("home_item_parts", action="print", item="washer", part="7", fault=fault["id"], copies=2)
        self.assertEqual(self.vulcan.calls[-1][2]["copies"], 2)
        now = self.call("home_faults", item="washer")["faults"][0]
        self.assertEqual((now["state"], now["part_ref"], now["steps"][-1]["what"]), ("waiting", "hoard://vulcan/model/7", "printed"))
        self.call("home_faults", action="order", fault=fault["id"], part="Pestillo original")
        self.call("home_faults", action="fix", fault=fault["id"], resolution="Cambiado")
        self.assertEqual(self.call("home_faults", item="washer")["count"], 0)
        history = [h["what"] for h in self.call("home_label_read", code=self.code("washer"))["history"]]
        self.assertTrue({"fault", "printed", "fixed"} <= set(history))
        self.assertEqual([t for t, _ in self.events if "fault" in t], ["homehoard.fault.opened", "homehoard.fault.fixed"])

    def test_the_part_that_broke_is_drawn_and_stays_linked(self):
        fault = self.call("home_faults", action="open", item="washer", title="Tapa del filtro rota")["fault"]
        made = self.call("home_item_parts", action="design", item="washer", text="tapa de 62 x 48 mm", fault=fault["id"])
        self.assertEqual((made["ok"], made["part"]["ref"], made["part"]["grams"], made["questions"][0]["id"]), (True, "hoard://vulcan/model/21", 9.6, "tabs"))
        self.assertEqual([a["models"] for _, t, a in self.vulcan.calls if t == "made_for_list" and a.get("models")], [[21]])   # its picture, to see it before printing
        asked = next(a for _, t, a in self.vulcan.calls if t == "heron_piece_from_text")
        self.assertTrue(asked["origin"].startswith("hoard://homehoard/item/") and asked["origin_title"])
        self.call("home_item_parts", action="design", item="washer", piece=made["piece"]["id"], params={"tabs": 2}, fault=fault["id"])
        now = self.call("home_faults", item="washer")["faults"][0]
        self.assertEqual([s["what"] for s in now["steps"]], ["designed"])                       # answering is not another part
        self.assertEqual(now["part_ref"], "hoard://vulcan/model/21")
        self.assertEqual(self.call("home_item_parts", action="design", item="washer", text="algo raro")["reason"], "no_recipe")

    def test_a_photo_from_the_phone_reaches_vulcan_as_a_file(self):
        pixel = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
        self.call("home_item_parts", action="design", item="washer", photo=pixel, broken=True, thick=3, whole=90)
        sent = next(a for _, t, a in self.vulcan.calls if t == "heron_piece_from_photo")
        self.assertTrue(Path(sent["path"]).read_bytes().startswith(b"\x89PNG") and sent["complete"] == "auto" and sent["thick"] == 3 and sent["whole_mm"] == 90)
        with self.assertRaises(T.ToolError):
            LB.phone_arguments({"action": "design", "photo": "/etc/hostname"})

    def test_vulcan_closed_is_said_and_nothing_is_lost(self):
        self.vulcan.down = True
        linked = self.call("home_item_parts", action="link", item="washer", part="7", label="Pestillo")
        self.assertEqual((linked["ok"], linked["vulcan"]["reason"]), (True, "app_down"))
        listed = self.call("home_item_parts", item="washer")
        self.assertEqual((listed["ok"], len(listed["parts"])), (False, 1))
        self.assertFalse(self.call("home_item_parts", action="print", item="washer", part="7")["ok"])

    def test_a_manual_that_says_it_in_other_words_is_found(self):
        self.assertEqual(LB._looser("Limpiar el filtro de desagüe"), ["Limpiar el filtro de desagüe", "filtro desagüe", "desagüe", "filtro", "Limpiar"])
        self.assertEqual(LB._looser("filtro"), ["filtro"])
        self.assertEqual(LB._looser("No cierra"), ["No cierra", "cierra"])

    def test_what_vulcan_is_missing_is_named(self):
        self.call("home_item_parts", action="link", item="washer", part="7", label="Pestillo")
        for error, reason in (("module_disabled", "library_off"), ("No slicer is installed or configured: set its path in Settings.", "no_slicer")):
            self.ctx.family_call = lambda *a, error=error, **k: {"ok": False, "status": 409, "error": error}
            self.assertEqual(self.call("home_item_parts", action="print", item="washer", part="7")["reason"], reason)

    # -------------------------------------------------------------- paper
    def test_a_half_used_sheet_goes_on_where_it_was(self):
        with self.assertRaises(T.ToolError) as failed:
            self.call("home_label_sheet", targets=["torch"])
        self.assertEqual(failed.exception.code, "no_phone_address")
        self.call("home_phone_access", private=True)
        out = self.call("home_label_sheet", targets=["torch"], inside="Cocina", blank=2, template="a4-24", start=20)
        self.assertEqual((out["count"], out["pages"], out["next_slot"]), (6, 2, 2))
        self.assertTrue(all(r["opens"] and r["symbol"] == "qr" and r["module_mm"] >= 0.35 for r in out["labels"]))
        self.assertTrue(Path(out["path"]).read_bytes().startswith(b"%PDF-1.4"))
        self.assertEqual(self.call("home_phone_access")["printed"], [f"https://{NAME}:{self.app.port}"])
        self.call("home_phone_access", private=False)
        self.assertEqual(self.call("home_phone_access")["lost"], [f"https://{NAME}:{self.app.port}"])

    def test_every_size_holds_its_text_and_code(self):
        label = {"code": "7KQ2M", "link": codes.label_link(f"https://{NAME}:5196", "7KQ2M"), "title": "Transformador del árbol de Navidad (balcón)", "lines": ["Trastero, Caja roja"]}
        for name, t in LS.TEMPLATES.items():
            d = LS.design(label, t["w"], t["h"])
            self.assertTrue(-1e-6 <= d["x"] and d["x"] + d["code"]["width_mm"] <= t["w"] + 1e-6 and d["y"] + d["code"]["height_mm"] <= t["h"] + 1e-6, name)
            self.assertGreaterEqual(d["code"]["module_mm"], 0.35 - 1e-9, name)
            self.assertIn("7KQ2M", [x["text"] for x in d["texts"]], name)
            for x in d["texts"]:
                self.assertLessEqual(x["x"] + LS.text_width(x["text"], x["size"], x["bold"]), t["w"] + 0.01, name)
                self.assertLessEqual(x["y"], t["h"], name)
        with self.assertRaises(ValueError):
            LS.template("", {"cols": 5, "rows": 2, "w": 60, "h": 30})

    def test_accents_survive_in_the_pdf(self):
        plan = LS.layout([{"code": "7KQ2M", "link": "", "title": "Cajón (niño) ★", "lines": []}], prefer="short")
        raw = LS.pdf(plan)
        text = b"".join(zlib.decompress(s) for s in re.findall(rb"stream\n(.*?)\nendstream", raw, re.S)).decode("latin-1")
        self.assertIn("Cajón", text)
        self.assertIn("\\(niño\\)", text)

    # -------------------------------------------------------------- the way in
    def test_the_home_port_serves_only_the_label_pages(self):
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        self.app.phone.listen = "127.0.0.1"
        out = self.call("home_phone_access", home=True, port=port)
        self.assertTrue(out["home"]["running"], out)
        code = self.code("washer")

        def ask(path, body=None, **headers):
            request = urllib.request.Request(f"http://127.0.0.1:{port}{path}", None if body is None else json.dumps(body).encode(),
                                             {"Content-Type": "application/json", **headers})
            try:
                with urllib.request.urlopen(request, timeout=5) as answer:
                    return answer.status, answer.read()
            except urllib.error.HTTPError as exc:
                return exc.code, exc.read()
        self.assertEqual(ask(f"/T/{code}")[0], 200)
        self.assertEqual(json.loads(ask(f"/api/t/{code}")[1])["name"], "Lavadora Demo")
        self.assertEqual([ask(p)[0] for p in ("/api/home", "/api/settings", "/api/agent/tools", "/etiquetas", "/item/washer")], [404] * 5)
        self.assertEqual(ask("/api/ui/call", {"tool": "home_find_item", "arguments": {"query": "x"}})[0], 404)
        self.assertEqual(ask("/api/t/call", {"tool": "maintenance_delete", "arguments": {}})[0], 400)
        self.assertEqual(ask("/api/t/call", {"tool": "home_faults", "arguments": {"action": "open", "item": "washer", "title": "Fuga"}})[0], 200)
        self.assertEqual(ask(f"/api/t/{code}", Host="evil.example")[0], 403)
        self.assertEqual(ask("/api/t/call", {"tool": "home_faults"}, Origin="http://evil.example")[0], 403)

    def test_the_private_name_opens_the_whole_app_only_while_published(self):
        with Running(self.app) as server:
            def status(path, **headers):
                try:
                    with urllib.request.urlopen(urllib.request.Request(server + path, headers=headers), timeout=5) as answer:
                        return answer.status
                except urllib.error.HTTPError as exc:
                    return exc.code
            self.assertEqual(status("/api/home", Host=NAME), 403)
            self.net.web[f"{NAME}:5196"] = {"Handlers": {"/": {"Proxy": f"http://127.0.0.1:{self.app.port}"}}}
            self.app.phone.private(fresh=True)
            self.assertEqual(status("/api/home", Host=f"{NAME}:5196"), 200)
            self.assertEqual(status("/api/home", Host=f"{NAME}:5196", **{"Tailscale-Funnel-Request": "?1"}), 403)
            self.assertEqual(status("/api/home", Host="other.tail1.ts.net"), 403)
            self.assertEqual(status("/etiquetas"), 200)


if __name__ == "__main__":
    unittest.main()
