"""Proposals: what an agent changes waits for the person, on the real tools and routes."""
import json
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory

from homehoard_server.app import App, make_handler

ROOM = "Piso › Planta › Trastero"
SHELF = ROOM + " › Estantería"


class ProposalsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.events = []
        self.app = App(Path(self.tmp.name) / "data", emit=lambda kind, data=None: self.events.append(kind), kafka_call=lambda *a, **k: {"ok": False}, mirror=False)
        base = {"updated_at": 1}
        self.app.store.merge({"households": [{"id": "hh", "name": "Casa", **base}], "homes": [{"id": "h", "household_id": "hh", "name": "Piso", **base}],
                              "floors": [{"id": "f", "home_id": "h", "name": "Planta", **base}], "rooms": [{"id": "r", "floor_id": "f", "name": "Trastero", **base}],
                              "containers": [{"id": "c", "room_id": "r", "name": "Estantería", **base}],
                              "items": [{"id": rid, "household_id": "hh", "name": name, "quantity": 1, "room_id": "r", "container_id": None, **base} for rid, name in (("tent", "Tienda"), ("lamp", "Linterna"), ("drill", "Taladro"))]})
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.app))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.app.proposals.core.close()
        self.app.ctx.collecting.close()
        self.tmp.cleanup()

    def http(self, path, body=None, **headers):
        request = urllib.request.Request(f"http://127.0.0.1:{self.server.server_port}{path}", None if body is None else json.dumps(body).encode(), {"Content-Type": "application/json", **headers})
        try:
            with urllib.request.urlopen(request) as answer:
                return json.loads(answer.read())
        except urllib.error.HTTPError as error:
            return json.loads(error.read())

    def agent(self, tool, **arguments):
        return self.http("/api/agent/call", {"name": tool, "arguments": arguments, "reason": "Ordenar"}, Authorization=f"Bearer {self.app.token}", **{"X-Agent-Session": "s1", "X-Agent-Id": "faustus"})

    def place(self, rid):
        return self.app.store.get("items", rid)["container_id"]

    def test_an_object_called_by_a_name_of_one_word_can_be_proposed_on(self):
        made = self.http("/api/agent/call", {"name": "home_update_item", "arguments": {"item": "Taladro", "note": "Con brocas"}, "reason": "Ordenar", "mode": "propose"},
                         Authorization=f"Bearer {self.app.token}", **{"X-Agent-Id": "faustus"})
        self.assertEqual(self.http(f"/api/family/proposals/{made['proposal']['id']}")["uri"], "hoard://homehoard/item/drill")
        self.assertIsNone(self.app.store.get("items", "drill").get("description"))
        added = self.http("/api/agent/call", {"name": "maintenance_add", "arguments": {"target_kind": "item", "target": "Linterna", "title": "Cambiar pilas", "every_months": 6}, "reason": "Ordenar", "mode": "propose"},
                          Authorization=f"Bearer {self.app.token}", **{"X-Agent-Id": "faustus"})
        self.assertIn("/task/", self.http(f"/api/family/proposals/{added['proposal']['id']}")["uri"])

    def test_of_two_boxes_called_the_same_the_proposed_one_gets_the_object(self):
        self.app.store.merge({"containers": [{"id": "c2", "room_id": "r", "name": "Estantería", "created_at": 5, "updated_at": 5}]})
        move = lambda place: self.http("/api/agent/call", {"name": "home_move_item", "arguments": {"item": "lamp", "location": place}, "reason": "Ordenar", "mode": "propose"},  # noqa: E731
                                       Authorization=f"Bearer {self.app.token}", **{"X-Agent-Id": "faustus"})
        made = move("c2")
        self.http(f"/api/family/proposals/{made['proposal']['id']}/decide", {"keep": "all"})
        self.assertEqual(self.place("lamp"), "c2")
        again = move("c")
        self.http(f"/api/family/proposals/{again['proposal']['id']}/decide", {"keep": "all"})
        self.assertEqual(self.place("lamp"), "c")
        self.http(f"/api/family/proposals/{again['proposal']['id']}/undo", {})
        self.assertEqual(self.place("lamp"), "c2")

    def test_some_are_kept_some_discarded_and_one_taken_back(self):
        opened = self.agent("proposal_open", uri="hoard://homehoard/room/r", request="Ordena el trastero")
        version = self.app.store.info()["version"]
        moved = self.agent("home_move_items", items=["tent", "lamp"], location="c")
        self.assertEqual(moved["proposal"]["pending"], 2)
        self.agent("home_update_item", item="Taladro", note="Con brocas", tags=["herramientas"])
        self.agent("home_item_details", item="drill", set={"brand": "Bosch"})
        added = self.agent("home_add_item", name="Caja de brocas", location="c", quantity=2)
        self.assertEqual(self.app.store.info()["version"], version, "nothing is written before the person decides")
        self.assertEqual(len(self.agent("home_list_location", location="c")["items"]), 3, "the agent sees its own changes")
        self.agent("proposal_ready", proposal=opened["id"], summary="Cuatro cambios")

        found = self.http("/api/family/proposals/" + opened["id"])
        changes = {(c["uri"].rsplit("/", 1)[1], c["path"]): c for c in found["changes"]}
        self.assertEqual((changes["tent", "place"]["before"], changes["tent", "place"]["after"]), (ROOM, SHELF))
        self.assertEqual(changes["drill", "card/brand"]["label"], "Taladro, Marca")
        shelf = self.http("/api/family/proposals?uri=hoard%3A%2F%2Fhomehoard%2Fcontainer%2Fc")["proposals"]
        self.assertEqual([p["id"] for p in shelf], [opened["id"]], "what is going to reach the shelf shows there too")
        self.assertEqual(len(self.http("/api/family/proposals?uri=hoard%3A%2F%2Fhomehoard%2Fhome%2Fh")["proposals"]), 1, "the home shows every one")
        self.assertEqual(len(self.http("/api/family/proposals?uri=hoard%3A%2F%2Fhomehoard%2Froom%2Fr")["proposals"]), 1)
        new = added["item"]["id"]
        keep = [changes["tent", "place"]["id"], changes["drill", "note"]["id"], changes["drill", "card/brand"]["id"], changes[new, ""]["id"]]
        done = self.http(f"/api/family/proposals/{opened['id']}/decide", {"keep": keep, "discard": [changes["lamp", "place"]["id"], changes["drill", "tags"]["id"]]})
        self.assertEqual((len(done["kept"]), len(done["discarded"]), done["failed"]), (4, 2, []))
        self.assertEqual((self.place("tent"), self.place("lamp"), self.place(new)), ("c", None, "c"))
        self.assertEqual(self.app.store.get("items", "drill")["description"], "Con brocas")

        self.http(f"/api/family/proposals/{opened['id']}/undo", {"changes": [changes["tent", "place"]["id"], changes[new, ""]["id"]]})
        self.assertIsNone(self.place("tent"))
        self.assertIsNotNone(self.app.store.get("items", new)["deleted_at"])

    def test_an_edit_made_meanwhile_is_not_overwritten(self):
        self.agent("proposal_open", uri="hoard://homehoard/item/tent", request="Corrige la nota")
        pid = self.agent("home_update_item", item="tent", quantity=3)["proposal"]["id"]
        change = self.http("/api/family/proposals/" + pid)["changes"][0]["id"]
        self.app.store.patch_item("tent", {"quantity": 7})
        done = self.http(f"/api/family/proposals/{pid}/decide", {"keep": [change]})
        self.assertEqual((done["kept"], len(done["stale"])), ([], 1))
        self.assertEqual(self.app.store.get("items", "tent")["quantity"], 7)

    def changed(self, **query):
        return self.http("/api/agent/changes?" + urllib.parse.urlencode(query), Authorization=f"Bearer {self.app.token}")["changes"]

    def undo(self, *ids):
        bearer, select = {"Authorization": f"Bearer {self.app.token}"}, {"ids": list(ids)}
        plan = self.http("/api/agent/changes/plan", {"select": select}, **bearer)
        return plan, self.http("/api/agent/changes/apply", {"select": select, "digest": plan["digest"], "op": "-".join(ids)}, **bearer)

    def test_what_is_written_at_once_is_kept_place_by_place_and_goes_back(self):
        self.agent("home_update_item", item="Taladro", note="Con brocas", tags=["herramientas"])        # by its name: the tool finds it
        self.agent("home_move_items", items=["tent", "lamp"], location="Estantería")
        moved, edited = self.changed()
        self.assertEqual((edited["tool"], edited["agent"], edited["session"], edited["reason"], edited["undo"]), ("home_update_item", "faustus", "s1", "Ordenar", "yes"))
        self.assertEqual({(s["path"], json.dumps(s["before"]), json.dumps(s["after"], ensure_ascii=False)) for s in edited["steps"]},
                         {("note", "null", '"Con brocas"'), ("tags", '""', '"herramientas"')})
        self.assertEqual({(s["uri"].rsplit("/", 1)[1], s["before"], s["after"]) for s in moved["steps"]}, {("tent", ROOM, SHELF), ("lamp", ROOM, SHELF)})
        self.app.store.patch_item("lamp", {"container_id": None})                                       # the person takes one out again
        plan, done = self.undo(moved["id"], edited["id"])
        self.assertEqual((plan["counts"]["back"], len(done["left"])), (3, 0))
        self.assertEqual((self.place("tent"), self.place("lamp"), self.app.store.get("items", "drill")["description"]), (None, None, None))
        self.assertEqual({c["state"] for c in self.changed() if c["what"] == "write"}, {"undone"})

    def test_what_was_bought_goes_away_whole_and_the_same_purchase_again_does_not(self):
        bought = self.agent("item_add_from_purchase", name="Router Demo", price=39.9, date="2026-12-20", source_ref="hoard://hub/purchase/7")
        [line] = self.changed()
        whole = self.http("/api/agent/changes?id=" + line["id"], Authorization=f"Bearer {self.app.token}")["change"]
        self.assertEqual([(s["uri"].rsplit("/", 1)[1], s["op"], s["path"]) for s in whole["steps"]], [(bought["item_id"], "insert", "")])
        self.assertIn("Por colocar", whole["steps"][0]["after"])
        self.agent("item_add_from_purchase", name="router demo", source_ref="hoard://hub/purchase/7")
        self.assertEqual(self.changed()[0]["steps"], [])
        _plan, done = self.undo(line["id"])
        self.assertEqual((len(done["undone"]), done["left"]), (1, []))
        self.assertIsNotNone(self.app.store.get("items", bought["item_id"])["deleted_at"])
        self.undo(self.changed()[0]["id"])                                                              # and the undo is undone
        self.assertIsNone(self.app.store.get("items", bought["item_id"])["deleted_at"])

    def test_the_catalogue_says_before_what_can_be_taken_back_and_the_record_asks_for_the_token(self):
        said = {t["name"]: t.get("x-undo") for t in self.http("/api/agent/tools")["tools"]}
        self.assertEqual((said["home_find_item"], said["home_move_item"], said["item_add_from_purchase"]), (None, "yes", "partly"))
        self.assertEqual(self.http("/api/agent/changes")["code"], "unauthorized")

    def test_writes_outside_a_proposal_go_straight_in(self):
        self.agent("home_move_item", item="lamp", location="c")
        self.assertEqual(self.place("lamp"), "c")


if __name__ == "__main__":
    unittest.main()
