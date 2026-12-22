"""Spools: things of the house counted in grams, spent once per print and bought before they run out."""
import json
import unittest

import inventory
from helpers_test import make_app, sample_records, tempdir
from homehoard_server import filament as F
from homehoard_server import tools as T


class FilamentTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempdir()
        self.app, self.clock, self.kafka, self.events = make_app(self.tmp.name, mirror=False)
        self.app.store.merge(sample_records(1_000))
        self.ctx, self.calls, self.shop = self.app.ctx, [], True
        self.ctx.family_call = self.family

    def tearDown(self):
        inventory.use_store(None)
        self.tmp.cleanup()

    def family(self, app, tool, args, timeout=0):
        self.calls.append((app, tool, args))
        return {"ok": True, "status": 200, "result": {"lines": [{"status": "added", "ref": "hoard://cookhoard/line/1"} for _ in args["items"]]}} if self.shop else {"ok": False, "status": 502, "error": "closed"}

    def call(self, **args):
        return T.call(self.ctx, "home_filament", args)

    def spool(self, **more):
        return self.call(action="save", spool={"material": "PLA", "colour": "#c62828", "left_g": 400, "total_g": 1000, **more})["spool"]

    def test_a_spool_is_a_thing_of_the_house(self):
        made = self.spool(brand="Demo", price=20, location="Caja roja")
        self.assertEqual((made["name"], made["left_g"], made["material"], made["price"]), ("Filamento PLA rojo", 400.0, "PLA", 20.0))
        self.assertTrue(made["location"].endswith("Caja roja"))
        item = T.call(self.ctx, "home_find_item", {"query": "filamento rojo"}) if "query" in T.TOOLS_BY_NAME["home_find_item"].schema["properties"] else None
        kept = self.ctx.store.get("items", made["id"])
        self.assertEqual((kept["quantity"], kept["stock_unit"]), (400, "g"))
        self.assertTrue(item is None or json.dumps(item).find(made["id"]) > 0)
        # moved and counted from the inventory, the printer reads it as it is now
        self.ctx.store.put("items", {**kept, "quantity": 350, "container_id": None, "room_id": "kitchen"})
        now = self.call()["spools"][0]
        self.assertEqual((now["left_g"], now["location"].split(" › ")[-1]), (350.0, "Cocina"))

    def test_what_a_print_uses_is_taken_off_once(self):
        one, two = self.spool(), self.spool(colour="#ffffff")
        use = dict(action="use", request_id="print-1", uses=[{"spool": one["id"], "grams": 120.4}, {"spool": two["id"], "grams": 10}], what="Poste", ref="hoard://vulcan/print/1")
        self.assertEqual({s["left_g"] for s in self.call(**use)["spools"]}, {279.6, 390.0})
        self.assertTrue(self.call(**use)["repeated"])
        self.assertEqual({s["id"]: s["left_g"] for s in self.call()["spools"]}, {one["id"]: 279.6, two["id"]: 390.0})
        self.assertEqual(self.call(action="uses", spool={"id": one["id"]})["uses"][0]["what"], "Poste")
        self.assertEqual(self.calls, [])

    def test_what_runs_out_goes_to_the_shopping_list_once(self):
        one = self.spool(left_g=150)
        out = self.call(action="use", request_id="a", uses=[{"spool": one["id"], "grams": 90}])
        self.assertEqual(out["bought"][0]["name"], "Filamento PLA rojo")
        self.call(action="use", request_id="b", uses=[{"spool": one["id"], "grams": 10}])
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(self.calls[0][:2], ("cookhoard", "shopping_add_lines"))

    def test_another_spool_of_the_same_is_enough(self):
        one = self.spool(left_g=150)
        self.spool(colour="#d32f2f", left_g=900)
        self.assertEqual(self.call(action="use", request_id="a", uses=[{"spool": one["id"], "grams": 100}])["bought"], [])

    def test_with_the_list_closed_it_is_asked_for_the_next_time(self):
        one, self.shop = self.spool(left_g=150), False
        self.assertEqual(self.call(action="use", request_id="a", uses=[{"spool": one["id"], "grams": 90}])["bought"], [])
        self.assertFalse(self.call(action="order", lines=[{"material": "PLA", "grams": 10}])["ok"])
        self.shop = True
        self.assertEqual(len(self.call(action="use", request_id="b", uses=[{"spool": one["id"], "grams": 1}])["bought"]), 1)

    def test_the_same_new_spool_told_twice_is_one(self):
        for _ in range(2):
            self.call(action="save", request_id="spool-9", spool={"material": "PETG", "colour": "#111111", "left_g": 700})
        self.assertEqual([(s["material"], s["colour_name"]) for s in self.call()["spools"]], [("PETG", "negro")])

    def test_weighed_corrected_and_finished(self):
        one = self.spool()
        self.assertEqual(self.call(action="save", spool={"id": one["id"], "weighed_g": 520, "tare_g": 200})["spool"]["left_g"], 320.0)
        self.assertEqual(self.call(action="finish", spool={"id": one["id"]})["status"], "finished")
        self.assertEqual(self.call()["spools"], [])

    def test_order_counts_whole_spools(self):
        lines = self.call(action="order", lines=[{"material": "PLA", "colour": "#1565c0", "grams": 1200}])["lines"]
        self.assertEqual((lines[0]["name"], lines[0]["qty"]), ("Filamento PLA azul", 2.0))

    def test_bad_input_is_said(self):
        for bad in ({"action": "save", "spool": {"colour": "#fff000"}}, {"action": "save", "spool": {"material": "PLA", "colour": "red"}}, {"action": "save", "spool": {"material": "PLA", "left_g": -4}},
                    {"action": "use", "uses": [{"spool": "torch", "grams": 3}]}, {"action": "use", "request_id": "x", "uses": [{"spool": "torch", "grams": 3}]}, {"action": "dance"}):
            with self.assertRaises(T.ToolError):
                self.call(**bad)

    def test_colour_names(self):
        self.assertEqual([F.colour_name(c) for c in ("#ffffff", "#111111", "#8c8c8c", "#f2c200", "#2e7d32", "#6a1b9a", "#5d4037", "#ff8a00")], ["blanco", "negro", "gris", "amarillo", "verde", "morado", "marrón", "naranja"])


if __name__ == "__main__":
    unittest.main()
