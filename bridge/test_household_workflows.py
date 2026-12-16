"""The household actions reuse the same inventory and tool API."""
import unittest
from unittest.mock import patch

from helpers_test import make_app, sample_records, tempdir
from homehoard_server import tools


def stock_ref(kind, identifier, revision="1000", app="homehoard", **extra):
    return {"uri": f"hoard://{app}/{kind}/{identifier}", "revision": revision, **extra}


def handoff(request_id, origin, payload):
    return {"v": 1, "request_id": request_id, "flow_id": "demo-flow", "origin": origin,
            "scope": {"sphere": "demo"}, "project": stock_ref("project", "demo", app="atlas"), "payload": payload}


class HouseholdWorkflowsTest(unittest.TestCase):
    def test_shortages_go_to_the_kitchen_list_with_their_line_address(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            tools.call(app.ctx, "home_restock", {"action": "set", "item": "torch", "minimum": 6})
            calls = []

            def kitchen(app_id, tool, args, **options):
                calls.append((app_id, tool, args))
                return {"ok": True, "result": {"list": {"uri": "hoard://cookhoard/shopping/current"}, "lines": [
                    {"status": "added", "ref": {"uri": "hoard://cookhoard/shopping/current", "locator": "item:line_torch"}}
                    for _ in args["items"]]}}

            app.ctx.family_call = kitchen
            sent = tools.call(app.ctx, "home_restock_to_shopping", {"items": ["torch"]})
            self.assertEqual(calls[0][:2], ("cookhoard", "shopping_add_lines"))
            self.assertEqual(calls[0][2]["items"][0]["qty"], 5)
            self.assertEqual(calls[0][2]["items"][0]["source"]["uri"], "hoard://homehoard/item/torch")
            self.assertEqual((sent["status"], sent["lines"][0]["ref"]["locator"]), ("done", "item:line_torch"))
            app.ctx.family_call = lambda *_a, **_k: {"ok": False}
            self.assertTrue(tools.call(app.ctx, "home_restock_to_shopping", {})["retryable"])

    def test_lines_of_one_foreign_order_stay_apart_and_add_to_the_item_of_that_name(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            drawer = tools.call(app.ctx, "home_list_location", {"location": "drawer"})["location"]
            shipment = {"uri": "hoard://hermes/shipment/s1", "locator": "receipt:a", "revision": "1"}
            order = "hoard://cookhoard/menu-purchase/one"
            line = lambda key, label, units: {"line_id": key, "label": label, "item": {"uri": order, "locator": "line:" + key, "revision": "1"},
                                              "quantity": units, "unit": "ud"}
            parcel = handoff("foreign", shipment, {"shipment": shipment, "place": {"uri": drawer["uri"], "revision": "1"},
                             "received_at": "2026-12-16T10:00:00+01:00",
                             "lines": [line("t", "linterna philips", 2), line("a", "Example tape", 3), line("b", "Example glue", 4)]})
            self.assertEqual(tools.call(app.ctx, "receive_delivery_lines", parcel)["status"], "done")
            stock = {row["name"]: row["quantity"] for row in tools.call(app.ctx, "home_list_location", {"location": "drawer"})["items"]}
            self.assertEqual(stock, {"Linterna Philips": 2, "Example tape": 3, "Example glue": 4})
            self.assertEqual(len(tools.call(app.ctx, "home_stock_locations", {"item": "torch"})["locations"]), 2)

    def test_shortages_count_the_same_material_in_every_room(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            tools.call(app.ctx, "home_restock", {"action": "set", "item": "torch", "minimum": 4})
            drawer = tools.call(app.ctx, "home_list_location", {"location": "drawer"})["location"]
            torch = {"uri": "hoard://homehoard/item/torch", "revision": "1"}
            parcel = handoff("second-room", {"uri": "hoard://hermes/shipment/s1", "locator": "receipt:a", "revision": "1"}, {
                "shipment": {"uri": "hoard://hermes/shipment/s1", "locator": "receipt:a", "revision": "1"},
                "place": {"uri": drawer["uri"], "revision": "1"}, "received_at": "2026-12-16T10:00:00+01:00",
                "lines": [{"line_id": "torch", "item": torch, "quantity": 2, "unit": "unit"}]})
            self.assertEqual(tools.call(app.ctx, "receive_delivery_lines", parcel)["status"], "done")
            [row] = tools.call(app.ctx, "home_restock", {})["items"]
            self.assertEqual((row["id"], row["available"], row["places"], row["missing"]), ("torch", 3, 2, 1))

    def test_restock_exposes_confirmed_coverage_and_orders_only_the_uncovered_amount(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            tools.call(app.ctx, "home_restock", {"action": "set", "item": "torch", "minimum": 6})
            calls = []

            def tracker(app_id, tool, args, **options):
                calls.append(args)
                target = stock_ref("shipment", args["request_id"], app="hermes")
                return {"ok": True, "result": {"status": "done", "request_id": args["request_id"], "result": target,
                                                "outputs": [target], "details": {}}}

            app.ctx.family_call = tracker
            args = {"request_id": "ordered", "items": ["torch"], "scope": {"sphere": "personal"}, "currency": "EUR",
                    "order_ref": "Demo order", "project": stock_ref("project", "sample", app="atlas"), "uncovered_only": True}
            first = tools.call(app.ctx, "home_track_restock", args)
            self.assertEqual(calls[0]["payload"]["lines"][0]["quantity"], 5)
            shipment = first["result"]
            package = handoff("partial-covered", shipment, {"shipment": shipment, "received_at": "2026-01-02T03:04:05Z",
                "place": stock_ref("container", "redbox"), "lines": [{"line_id": "torch", "item": stock_ref("item", "torch"),
                                                                      "quantity": 2, "unit": "ud"}]})
            tools.call(app.ctx, "receive_delivery_lines", package)
            row = tools.call(app.ctx, "home_restock", {"item": "torch"})["items"][0]
            self.assertEqual((row["missing"], row["on_order"], row["to_order"]), (3, 3, 0))
            tools.call(app.ctx, "home_restock", {"action": "set", "item": "torch", "minimum": 8})
            row = tools.call(app.ctx, "home_restock", {"item": "torch"})["items"][0]
            self.assertEqual((row["missing"], row["on_order"], row["to_order"]), (5, 3, 2))
            tools.call(app.ctx, "home_track_restock", {**args, "request_id": "uncovered"})
            self.assertEqual(calls[1]["payload"]["lines"][0]["quantity"], 2)

    def test_restock_order_state_distinguishes_unconfirmed_open_and_received_orders(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            tools.call(app.ctx, "home_restock", {"action": "set", "item": "torch", "minimum": 5})

            def tracker(app_id, tool, args, **options):
                request_id = args["request_id"]
                target = stock_ref("shipment", request_id, app="hermes")
                return {"ok": True, "result": {"status": "pending" if request_id == "waiting" else "done",
                                                "request_id": request_id, "result": target}}

            app.ctx.family_call = tracker
            for label in ("waiting", "incoming", "received"):
                tools.call(app.ctx, "home_track_restock", {"request_id": label, "items": ["torch"], "currency": "EUR",
                    "order_ref": label, "project": stock_ref("project", "sample", app="atlas"), "scope": {"sphere": "home"}})
            shipment = stock_ref("shipment", "received", app="hermes")
            tools.call(app.ctx, "receive_delivery_lines", handoff("delivered", shipment, {
                "shipment": shipment, "place": stock_ref("container", "redbox"), "received_at": "2026-01-02T03:04:05Z",
                "lines": [{"line_id": "torch", "item": stock_ref("item", "torch"), "unit": "ud", "quantity": 4}],
            }))
            orders = tools.call(app.ctx, "home_restock_orders", {})["orders"]
            self.assertEqual({row["label"]: row["state"] for row in orders},
                             {"waiting": "unconfirmed", "incoming": "outstanding", "received": "received"})
            finished = next(row for row in orders if row["state"] == "received")
            self.assertEqual(tools.call(app.ctx, "home_restock_orders", {"order": finished["id"]})["orders"], [finished])

    def test_purchase_document_search_and_resolution_keep_its_exact_reference(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            uri = "hoard://kafka/document/demo"
            scope = {"sphere": "personal", "project": "demo"}
            hits = {"ok": True, "result": {"hits": [{"uri": uri, "title": "Sample invoice"}, {"uri": uri},
                                                    {"uri": "hoard://atlas/project/demo", "title": "Sample project"}]}}
            with patch.object(tools.fam_know, "recall", return_value=hits) as search:
                found = tools.call(app.ctx, "home_purchase_documents", {"query": "invoice", "scope": scope})
                self.assertEqual(found["documents"], [{"uri": uri, "title": "Sample invoice"}])
                self.assertEqual(search.call_args.kwargs["scope"], scope)
            items = {"ok": True, "result": {"items": [{"uri": uri, "title": "Sample invoice", "revision": 42, "locator": "page:2"}]}}
            with patch.object(tools.fam_know, "get", return_value=items) as lookup:
                result = tools.call(app.ctx, "home_purchase_documents", {"action": "resolve", "uri": uri, "scope": scope})
                self.assertEqual(result["document"]["ref"], {"uri": uri, "revision": "42", "locator": "page:2"})
                lookup.assert_called_once_with(uri, scope=scope, timeout_s=10)

    def test_purchase_balance_reads_the_native_transaction_and_returns_only_its_totals(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)

            def ledger(app_id, tool, args, **options):
                self.assertEqual((app_id, tool, args), ("ledger", "purchase_reconciliations", {"tx_id": "demo movement"}))
                return {"ok": True, "result": {"currency": "EUR", "matched_minor": 1250,
                                                "remaining_minor": 3750, "receipts": [{"request_id": "demo"}]}}

            app.ctx.family_call = ledger
            balance = tools.call(app.ctx, "home_purchase_balance", {"movement": "hoard://ledger/tx/demo%20movement"})
            self.assertEqual(balance, {"currency": "EUR", "matched_minor": 1250, "remaining_minor": 3750})

    def test_delivery_exposes_its_purchase_context_when_it_has_a_shared_project(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            shipment = stock_ref("shipment", "demo", app="hermes")
            request = handoff("delivered", shipment, {"shipment": shipment, "place": stock_ref("container", "redbox"),
                "received_at": "2026-01-02T03:04:05Z",
                "lines": [{"line_id": "torch", "item": stock_ref("item", "torch"), "unit": "ud", "quantity": 1}]})
            first = tools.call(app.ctx, "receive_delivery_lines", request)
            receipt = first["result"]["locator"].split(":")[1]
            row = tools.call(app.ctx, "home_deliveries", {"receipt": receipt})["deliveries"][0]
            self.assertEqual(row["purchase_context"], {key: request[key] for key in ("project", "scope", "flow_id")})
            second = tools.call(app.ctx, "receive_delivery_lines", {**request, "request_id": "manual",
                "project": stock_ref("inventory", "local")})
            receipt = second["result"]["locator"].split(":")[1]
            self.assertIsNone(tools.call(app.ctx, "home_deliveries", {"receipt": receipt})["deliveries"][0]["purchase_context"])

    def test_delivery_transport_looks_up_the_exact_original_receipt(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            location = stock_ref("room", "kitchen")
            parcel = stock_ref("shipment", "order", app="hermes", locator="receipt:parcel-two")
            result = tools.call(app.ctx, "receive_delivery_lines", handoff("delivered", parcel, {
                "shipment": parcel, "place": location, "received_at": "2026-01-02T03:04:05Z",
                "lines": [{"line_id": "torch", "item": stock_ref("item", "torch"), "unit": "ud", "quantity": 1}],
            }))
            receipt = result["result"]["locator"].split(":")[1]
            package = {"uri": "hoard://hermes/shipment/carrier-two", "title": "Second parcel", "tracking_number": "TEST-TWO"}

            def tracker(app_id, tool, args, **options):
                self.assertEqual((app_id, tool, args), ("hermes", "shipment_purchase_lines", {"shipment": "order"}))
                return {"ok": True, "result": {"order": {"receipts": [
                    {"id": "parcel-one", "package": {"uri": "hoard://hermes/shipment/carrier-one", "title": "First parcel"}},
                    {"id": "parcel-two", "package": package},
                ]}}}

            app.ctx.family_call = tracker
            self.assertEqual(tools.call(app.ctx, "home_delivery_transport", {"receipt": receipt}), {"transport": package})
            manual = stock_ref("receiving", "manual")
            result = tools.call(app.ctx, "receive_delivery_lines", handoff("manual", manual, {
                "shipment": manual, "place": location, "received_at": "2026-01-02T03:04:05Z",
                "lines": [{"line_id": "torch", "item": stock_ref("item", "torch"), "unit": "ud", "quantity": 1}],
            }))
            self.assertEqual(tools.call(app.ctx, "home_delivery_transport", {"receipt": result["result"]["locator"].split(":")[1]}),
                             {"transport": None})

    def test_reservation_alternatives_only_show_rooms_that_improve_the_current_shortages(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            kitchen = app.store.get("rooms", "kitchen")
            app.store.put("rooms", {**kitchen, "id": "other-room", "name": "Other room"})
            torch = stock_ref("item", "torch")
            boiler = stock_ref("item", "boiler")
            app.store.put("items", {**app.store.get("items", "boiler"), "room_id": "storage", "container_id": "redbox"})
            for ident, original, room in [("first-torch", "torch", "kitchen"), ("second-torch", "torch", "other-room"),
                                          ("second-boiler", "boiler", "kitchen")]:
                app.store.put("items", {**app.store.get("items", original), "id": ident, "quantity": 3,
                    "stock_source": stock_ref("item", original)["uri"], "room_id": room, "container_id": None})
            plan = stock_ref("plan", "demo", app="dantzig")
            reserved = tools.call(app.ctx, "reserve_inventory", handoff("reservation", plan, {
                "plan": plan, "location": stock_ref("container", "redbox"),
                "parts": [{"line_id": "torch", "part_ref": torch, "unit": "ud", "quantity": 2},
                          {"line_id": "boiler", "part_ref": boiler, "unit": "ud", "quantity": 1}],
            }))
            collection = {"collection": reserved["result"]["uri"]}
            options = tools.call(app.ctx, "home_reservation_alternatives", collection)["alternatives"]
            self.assertEqual(len(options), 1)
            option = options[0]
            self.assertEqual(option["place"], stock_ref("room", "kitchen"))
            self.assertEqual(option["missing_lines"], 0)
            self.assertEqual([(line["line_id"], line["previous_missing"], line["missing"]) for line in option["improved"]],
                             [("torch", 1, 0)])
            self.assertEqual(tools.call(app.ctx, "home_reservation_status", collection)["result"], reserved["result"])
            changed = tools.call(app.ctx, "home_refresh_reservation", {**collection, "place": option["place"]})
            self.assertTrue(all(not line["missing"] for line in changed["progress"]["reservation"]["lines"]))

    def test_consuming_picked_stock_closes_once_and_keeps_history_when_reopened(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            plan = stock_ref("plan", "demo", app="dantzig")
            request = handoff("reservation", plan, {"plan": plan, "location": stock_ref("container", "redbox"),
                "parts": [{"line_id": "torch", "part_ref": stock_ref("item", "torch"), "unit": "ud", "quantity": 1}]})
            reserved = tools.call(app.ctx, "reserve_inventory", request)
            collection = reserved["result"]["uri"]
            native_id = collection.rsplit("/", 1)[1]
            tools.call(app.ctx, "home_pick_reservation", {"collection": native_id, "line_index": 0, "item": "torch", "quantity": 0.5})
            args = {"collection": collection, "request_id": "used-first"}
            closed = tools.call(app.ctx, "home_consume_reservation", args)
            self.assertEqual(closed["status"], "done")
            self.assertEqual(closed["result"]["uri"], collection)
            self.assertEqual(closed["details"]["lines"][0]["quantity"], 0.5)
            self.assertEqual(app.store.get("items", "torch")["quantity"], 0.5)
            self.assertEqual(tools.call(app.ctx, "home_consume_reservation", args), closed)
            self.assertEqual(tools.call(app.ctx, "home_reservation_status", {"collection": collection})["status"], "finished")
            opened = tools.call(app.ctx, "home_reopen_reservation", {"collection": collection})
            current = opened["progress"]["reservation"]
            self.assertEqual(current["picks"], {})
            self.assertEqual(current["consumptions"], [closed["details"]])
            self.assertEqual(tools.call(app.ctx, "home_consume_reservation", args), closed)
            self.assertEqual(app.store.get("items", "torch")["quantity"], 0.5)
            self.assertEqual(tools.call(app.ctx, "home_reservation_status", {"collection": collection})["status"], "active")

    def test_picking_one_room_only_marks_pending_allocations_in_that_room(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            plan = stock_ref("plan", "demo", app="dantzig")
            request = handoff("reservation", plan, {
                "plan": plan, "location": stock_ref("room", "storage"),
                "parts": [{"line_id": name, "part_ref": stock_ref("item", name), "unit": "ud", "quantity": 1}
                          for name in ("washer", "torch")],
            })
            reserved = tools.call(app.ctx, "reserve_inventory", request)
            collection = {"collection": reserved["result"]["uri"]}
            tools.call(app.ctx, "home_refresh_reservation", {**collection, "whole_home": True})
            tools.call(app.ctx, "home_pick_reservation", {"collection": collection["collection"].rsplit("/", 1)[1],
                       "line_index": 1, "item": "torch", "quantity": 0.5})
            by_room = tools.call(app.ctx, "home_reservation_rooms", collection)["rooms"]
            self.assertEqual([(row["room"]["uri"], row["pending"][0]["quantity"]) for row in by_room],
                [("hoard://homehoard/room/kitchen", 1), ("hoard://homehoard/room/storage", 0.5)])
            action = {**collection, "room": "hoard://homehoard/room/kitchen"}
            picked = tools.call(app.ctx, "home_pick_reserved_stock", action)
            self.assertEqual(picked, tools.call(app.ctx, "home_pick_reserved_stock", action))
            picks = picked["progress"]["reservation"]["picks"]
            self.assertEqual(picks["0"]["washer"]["quantity"], 1)
            self.assertEqual(picks["1"]["torch"]["quantity"], 0.5)
            self.assertEqual(tools.call(app.ctx, "home_reservation_rooms", collection)["rooms"], by_room[1:])
            self.assertEqual(tools.call(app.ctx, "home_reservation_status", collection)["status"], "active")

    def test_whole_home_reservation_combines_rooms_and_keeps_the_delivery_destination(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            torch, boiler = stock_ref("item", "torch"), stock_ref("item", "boiler")
            app.store.put("items", {**app.store.get("items", "torch"), "id": "spare-torch", "quantity": 1,
                "room_id": "kitchen", "container_id": None, "stock_source": torch["uri"]})
            app.store.put("homes", {**app.store.alive("homes")[0], "id": "other-home"})
            app.store.put("floors", {**app.store.get("floors", "floor"), "id": "other-floor", "home_id": "other-home"})
            app.store.put("rooms", {**app.store.get("rooms", "kitchen"), "id": "other-room", "floor_id": "other-floor"})
            app.store.put("items", {**app.store.get("items", "spare-torch"), "id": "other-torch", "quantity": 10, "room_id": "other-room"})
            plan = stock_ref("plan", "demo", app="dantzig")
            place = stock_ref("container", "redbox")
            reserved = tools.call(app.ctx, "reserve_inventory", handoff("reservation", plan, {
                "plan": plan, "location": place,
                "parts": [{"line_id": "torch", "part_ref": torch, "unit": "ud", "quantity": 3},
                          {"line_id": "boiler", "part_ref": boiler, "unit": "ud", "quantity": 1}],
            }))
            collection = {"collection": reserved["result"]["uri"]}
            tools.call(app.ctx, "home_pick_reservation", {"collection": reserved["result"]["uri"].rsplit("/", 1)[1],
                       "line_index": 0, "item": "torch", "quantity": 0.5})
            wider = tools.call(app.ctx, "home_refresh_reservation", {**collection, "whole_home": True})
            progress = wider["progress"]
            reservation = progress["reservation"]
            self.assertTrue(reservation["whole_home"])
            self.assertEqual(reservation["place"], place)
            self.assertEqual(reservation["picks"]["0"]["torch"]["quantity"], 0.5)
            self.assertEqual(progress["reservations"], {"torch": 1, "spare-torch": 1, "boiler": 1})
            self.assertEqual([line["missing"] for line in reservation["lines"]], [1, 0])
            self.assertEqual([line["to_order"] for line in tools.call(app.ctx, "home_reservation_restock", collection)["items"]], [1])
            self.assertEqual(tools.call(app.ctx, "home_refresh_reservation", collection), wider)
            narrower = tools.call(app.ctx, "home_refresh_reservation", {**collection, "whole_home": False})
            self.assertNotIn("whole_home", narrower["progress"]["reservation"])
            self.assertEqual(narrower["progress"]["reservations"], {"torch": 1})

    def test_move_reservation_reassigns_open_stock_and_keeps_previous_picks(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            torch = stock_ref("item", "torch")
            copy = {**app.store.get("items", "torch"), "id": "spare-torch", "quantity": 3,
                    "room_id": "kitchen", "container_id": None, "stock_source": torch["uri"]}
            app.store.put("items", copy)
            plan = stock_ref("plan", "demo", app="dantzig")
            request = handoff("reservation", plan, {
                "plan": plan, "location": stock_ref("container", "redbox"),
                "parts": [{"line_id": "torch", "part_ref": torch, "unit": "ud", "quantity": 3}],
            })
            original = tools.call(app.ctx, "reserve_inventory", request)
            collection = original["result"]["uri"]
            ident = collection.rsplit("/", 1)[1]
            tools.call(app.ctx, "home_pick_reservation", {"collection": ident, "line_index": 0, "item": "torch", "quantity": 0.5})
            kitchen = stock_ref("room", "kitchen")
            changed = tools.call(app.ctx, "home_refresh_reservation", {"collection": collection, "place": kitchen})
            self.assertEqual(changed["result"]["uri"], collection)
            self.assertEqual(changed["progress"]["reservations"], {"torch": 0.5, "spare-torch": 2.5})
            current = changed["progress"]["reservation"]
            self.assertEqual(current["place"], kitchen)
            self.assertEqual(current["picks"]["0"]["torch"]["quantity"], 0.5)
            self.assertEqual(tools.call(app.ctx, "home_reservation_restock", {"collection": collection})["items"], [])
            self.assertEqual(tools.call(app.ctx, "home_refresh_reservation", {"collection": collection}), changed)
            tools.call(app.ctx, "home_packing_progress", {"action": "clear", "collection": ident})
            reopened = tools.call(app.ctx, "home_reopen_reservation", {"collection": collection})
            self.assertEqual(reopened["progress"]["reservation"]["place"], kitchen)
            self.assertEqual(tools.call(app.ctx, "reserve_inventory", request), original)

    def test_reservation_orders_only_uncovered_shortages_with_the_original_plan_context(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            plan = stock_ref("plan", "demo", app="dantzig")
            part = stock_ref("part", "remote", app="dantzig")
            request = handoff("reservation", plan, {
                "plan": plan, "location": stock_ref("room", "storage"),
                "parts": [{"line_id": "torch", "part_ref": stock_ref("item", "torch"), "unit": "ud", "quantity": 3},
                          {"line_id": "other", "part_ref": part, "unit": "m", "quantity": 1.5}],
            })
            reserved = tools.call(app.ctx, "reserve_inventory", request)
            collection = reserved["result"]["uri"]
            preview = tools.call(app.ctx, "home_reservation_restock", {"collection": collection})
            self.assertEqual([(line["id"], line["to_order"]) for line in preview["items"]], [("0", 2), ("1", 1.5)])
            calls = []

            def tracker(app_id, tool, args, **options):
                self.assertEqual((app_id, tool), ("hermes", "track_purchase_lines"))
                calls.append(args)
                pending = tools.call(app.ctx, "home_reservation_restock", {"collection": collection})
                self.assertTrue(all(line["to_order"] == 0 for line in pending["items"]))
                return {"ok": True, "result": {"status": "done", "request_id": args["request_id"],
                                                 "result": stock_ref("shipment", "incoming-demo", app="hermes")}}

            app.ctx.family_call = tracker
            args = {"request_id": "order", "collection": collection, "items": ["0", "1"], "currency": "EUR", "order_ref": "Demo order"}
            first = tools.call(app.ctx, "home_track_restock", args)
            self.assertEqual(first, tools.call(app.ctx, "home_track_restock", {"request_id": "order"}))
            self.assertEqual(len(calls), 1)
            sent = calls[0]
            self.assertEqual({key: sent[key] for key in ("flow_id", "scope", "project")},
                             {key: request[key] for key in ("flow_id", "scope", "project")})
            self.assertEqual(sent["payload"]["lines"][1], {"line_id": "1", "title": sent["payload"]["lines"][1]["title"], "item": part, "quantity": 1.5, "unit": "m"})
            fresh = tools.call(app.ctx, "home_reservation_restock", {"collection": collection})
            self.assertEqual([(line["missing"], line["on_order"], line["to_order"]) for line in fresh["items"]], [(2, 2, 0), (1.5, 1.5, 0)])
            self.assertEqual(fresh["orders"], tools.call(app.ctx, "home_restock_orders", {"collection": collection})["orders"])
            self.assertEqual(tools.call(app.ctx, "home_track_restock", {**args, "request_id": "another"})["code"], "no_shortages")

    def test_reservation_order_and_its_receipt_return_the_origin_and_suggested_place(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            plan = stock_ref("plan", "demo", app="dantzig")
            place = stock_ref("container", "redbox")
            torch = stock_ref("item", "torch")
            original = tools.call(app.ctx, "reserve_inventory", handoff("reservation", plan, {
                "plan": plan, "label": "Weekend kit", "location": place,
                "parts": [{"line_id": "torch", "part_ref": torch, "unit": "ud", "quantity": 3}],
            }))
            shipment = stock_ref("shipment", "incoming-demo", app="hermes")
            app.ctx.family_call = lambda _app, _tool, args, **_: {
                "ok": True, "result": {"status": "done", "request_id": args["request_id"], "result": shipment},
            }
            collection = original["result"]["uri"]
            tools.call(app.ctx, "home_track_restock", {"request_id": "order", "collection": collection,
                "items": ["0"], "currency": "EUR", "order_ref": "Demo order"})
            order = tools.call(app.ctx, "home_restock_orders", {"collection": collection})["orders"][0]
            linked = order["reservation"]
            self.assertEqual(linked["ref"], original["result"])
            self.assertEqual(linked["label"], "Weekend kit")
            self.assertEqual(linked["destination"]["room_id"], "storage")
            self.assertEqual(linked["destination"]["container_id"], "redbox")
            self.assertTrue(linked["destination"]["label"].endswith("Caja roja"))
            received = tools.call(app.ctx, "receive_delivery_lines", handoff("parcel", shipment, {
                "shipment": shipment, "place": place, "received_at": "2026-01-02T03:04:05Z",
                "lines": [{"line_id": "0", "item": torch, "unit": "ud", "quantity": 2}],
            }))
            receipt = received["result"]["locator"].split(":")[1]
            delivery = tools.call(app.ctx, "home_deliveries", {"receipt": receipt})["deliveries"][0]
            self.assertEqual(delivery["restock_order"]["reservation"], linked)
            refreshed = tools.call(app.ctx, "home_refresh_reservation", {"collection": linked["id"]})
            self.assertEqual(refreshed["progress"]["reservation"]["lines"][0]["missing"], 0)

    def test_restock_imports_an_existing_package_without_recording_it_again(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            tools.call(app.ctx, "home_restock", {"action": "set", "item": "torch", "minimum": 4})
            shipment = stock_ref("shipment", "incoming-demo", app="hermes")
            place = stock_ref("container", "redbox")
            line = {"line_id": "torch", "item": stock_ref("item", "torch"), "unit": "ud", "quantity": 1.5}
            date = "2026-01-02T03:04:05Z"
            transfers = []

            def tracker(app_id, tool, args, **options):
                self.assertEqual(app_id, "hermes")
                if tool == "track_purchase_lines":
                    return {"ok": True, "result": {"status": "done", "request_id": args["request_id"], "result": shipment}}
                if tool == "shipment_purchase_lines":
                    self.assertEqual(args, {"shipment": "incoming-demo"})
                    received = {"id": "parcel", "received_at": date, "lines": [line]}
                    pantry = {**received, "id": "other", "handoffs": {
                        "transferred": {"status": "done", "operation": "receive_delivery_lines"}}}
                    return {"ok": True, "result": {"order": {"receipts": [received, pantry]}}}
                self.assertEqual(tool, "shipment_send_delivery_lines")
                self.assertEqual(args, {"shipment": "incoming-demo", "receipt": "parcel", "place": place})
                transfers.append(args)
                original = {**shipment, "locator": "receipt:parcel"}
                received = tools.call(app.ctx, "receive_delivery_lines", handoff("remote-parcel", original, {
                    "shipment": original, "place": place, "received_at": date, "lines": [line],
                }))
                return {"ok": True, "result": received}

            app.ctx.family_call = tracker
            tools.call(app.ctx, "home_track_restock", {"request_id": "waiting", "items": ["torch"], "currency": "EUR",
                "order_ref": "Demo order", "project": stock_ref("project", "sample", app="atlas"), "scope": {"sphere": "home"}})
            order = tools.call(app.ctx, "home_restock_orders", {})["orders"][0]["id"]
            self.assertEqual([row["id"] for row in tools.call(app.ctx, "home_restock_source_receipts", {"order": order})["receipts"]], ["parcel"])
            args = {"request_id": "import", "order": order, "place": place, "receipt": "parcel"}
            confirmed = tools.call(app.ctx, "home_receive_restock_order", args)
            self.assertEqual(confirmed["status"], "done")
            self.assertEqual(confirmed, tools.call(app.ctx, "home_receive_restock_order", {"request_id": "import"}))
            self.assertEqual(len(transfers), 1)
            self.assertEqual(app.store.get("items", "torch")["quantity"], 2.5)
            self.assertEqual(tools.call(app.ctx, "home_restock_source_receipts", {"order": order}), {"receipts": []})

    def test_batch_receipt_preserves_confirmations_when_retrying_a_partial_result(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            tools.call(app.ctx, "home_restock", {"action": "set", "item": "torch", "minimum": 3})
            shipment = stock_ref("shipment", "incoming-demo", app="hermes")
            place = stock_ref("container", "redbox")
            calls = []

            def tracker(app_id, tool, args, **options):
                self.assertEqual(app_id, "hermes")
                if tool == "track_purchase_lines":
                    return {"ok": True, "result": {"status": "done", "request_id": args["request_id"], "result": shipment}}
                self.assertEqual(tool, "shipment_send_receipts_inventory")
                self.assertEqual(args, {"shipment": "incoming-demo", "place": place})
                calls.append(args)
                results = []
                for index, quantity in enumerate((0.75, 1.25)):
                    receipt = f"receipt-{index}"
                    if index and len(calls) == 1:
                        results.append({"receipt": receipt, "status": "pending"})
                        continue
                    origin = {**shipment, "locator": "receipt:" + receipt}
                    result = tools.call(app.ctx, "receive_delivery_lines", handoff(receipt, origin, {
                        "shipment": origin, "place": args["place"], "received_at": "2026-01-02T03:04:05Z",
                        "lines": [{"line_id": "torch", "item": stock_ref("item", "torch"), "unit": "ud", "quantity": quantity}],
                    }))
                    results.append({"receipt": receipt, **result})
                counts = {state: sum(row["status"] == state for row in results) for state in ("done", "pending", "failed", "skipped")}
                return {"ok": True, "result": {"items": results, "counts": counts}}

            app.ctx.family_call = tracker
            tools.call(app.ctx, "home_track_restock", {"request_id": "waiting", "items": ["torch"], "currency": "EUR",
                "order_ref": "Demo order", "project": stock_ref("project", "sample", app="atlas"), "scope": {"sphere": "home"}})
            order = tools.call(app.ctx, "home_restock_orders", {})["orders"][0]["id"]
            args = {"order": order, "place": place}
            first = tools.call(app.ctx, "home_receive_restock_batch", args)
            self.assertEqual((first["counts"]["done"], first["counts"]["pending"]), (1, 1))
            replay = tools.call(app.ctx, "home_receive_restock_batch", args)
            self.assertEqual(replay["counts"]["done"], 2)
            self.assertEqual(replay["items"][0], first["items"][0])
            self.assertTrue(all(row["result"]["locator"].startswith("delivery:") for row in replay["items"]))
            self.assertEqual(app.store.get("items", "torch")["quantity"], 3)
            self.assertEqual(tools.call(app.ctx, "home_restock_orders", {"order": order})["orders"][0]["state"], "received")

    def test_receive_restock_order_retries_partial_receipt_without_counting_it_twice(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            tools.call(app.ctx, "home_restock", {"action": "set", "item": "torch", "minimum": 5})
            shipment = stock_ref("shipment", "incoming-demo", app="hermes")
            registrations = []
            transfers = []

            def tracker(app_id, tool, args, **options):
                self.assertEqual(app_id, "hermes")
                if tool == "track_purchase_lines":
                    return {"ok": True, "result": {"status": "done", "request_id": args["request_id"], "result": shipment}}
                self.assertEqual(args["shipment"], "incoming-demo")
                if tool == "shipment_receive_lines":
                    registrations.append(args)
                    return {"ok": True, "result": {"status": "done", "request_id": args["request_id"]}}
                self.assertEqual(tool, "shipment_send_delivery_lines")
                transfers.append(args)
                original = {**shipment, "locator": "receipt:" + args["receipt"]}
                received = tools.call(app.ctx, "receive_delivery_lines", handoff(args["receipt"], original, {
                    "shipment": original, "place": args["place"], "received_at": "2026-01-02T03:04:05Z",
                    "lines": [{**registrations[-1]["lines"][0], "item": stock_ref("item", "torch"), "unit": "ud"}],
                }))
                return {"ok": True, "result": received} if len(transfers) > 1 else {"ok": False}

            app.ctx.family_call = tracker
            tools.call(app.ctx, "home_track_restock", {"request_id": "waiting", "items": ["torch"], "currency": "EUR",
                "order_ref": "Demo order", "project": stock_ref("project", "sample", app="atlas"), "scope": {"sphere": "home"}})
            order = tools.call(app.ctx, "home_restock_orders", {})["orders"][0]
            args = {"request_id": "parcel", "order": order["id"], "place": stock_ref("container", "redbox"),
                    "lines": [{"line_id": "torch", "quantity": 1.5}]}
            first = tools.call(app.ctx, "home_receive_restock_order", args)
            self.assertTrue(first["retryable"])
            order = tools.call(app.ctx, "home_restock_orders", {"order": order["id"]})["orders"][0]
            self.assertEqual(order["unfinished_receipts"][0]["request_id"], "parcel")
            retry = {"request_id": "parcel"}
            confirmed = tools.call(app.ctx, "home_receive_restock_order", retry)
            self.assertEqual(confirmed, tools.call(app.ctx, "home_receive_restock_order", retry))
            self.assertEqual((registrations[0], transfers[0]), (registrations[1], transfers[1]))
            self.assertEqual((len(registrations), len(transfers)), (2, 2))
            order = tools.call(app.ctx, "home_restock_orders", {"order": order["id"]})["orders"][0]
            self.assertEqual(order["unfinished_receipts"], [])
            line = order["lines"][0]
            self.assertEqual((line["received_quantity"], line["pending_quantity"]), (1.5, 2.5))
            self.assertEqual(confirmed["result"]["locator"], "delivery:" + line["receipts"][0]["id"])
            self.assertEqual(app.store.get("items", "torch")["quantity"], 2.5)

    def test_mark_reserved_stock_as_picked_keeps_shortages_and_reservations(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            plan = stock_ref("plan", "packing-demo", app="dantzig")
            request = handoff("packing", plan, {"plan": plan, "location": stock_ref("room", "kitchen"),
                "parts": [{"line_id": name, "part_ref": stock_ref("item", item), "quantity": quantity, "unit": "ud"}
                          for name, item, quantity in (("laundry", "washer", 2), ("heating", "boiler", 1))]})
            original = tools.call(app.ctx, "reserve_inventory", request)
            uri = original["result"]["uri"]
            collection = uri.rsplit("/", 1)[-1]
            tools.call(app.ctx, "home_pick_reservation", {"collection": collection, "item": "washer", "line_index": 0, "quantity": 0.5})
            first = tools.call(app.ctx, "home_pick_reserved_stock", {"collection": uri})
            self.assertEqual(first, tools.call(app.ctx, "home_pick_reserved_stock", {"collection": uri}))
            progress = first["progress"]
            self.assertEqual(progress["reservation"]["picks"]["0"]["washer"]["quantity"], 1)
            self.assertEqual(progress["reservation"]["picks"]["1"]["boiler"]["quantity"], 1)
            self.assertEqual(progress["reservation"]["lines"][0]["missing"], 1)
            self.assertEqual(progress["reservations"], {"washer": 1, "boiler": 1})
            self.assertEqual(tools.call(app.ctx, "home_reservation_status", {"collection": uri})["status"], "active")

    def test_finished_reservation_retains_picks_and_releases_stock(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            plan = stock_ref("plan", "closure-demo", app="dantzig")
            request = handoff("reservation-close", plan, {"plan": plan, "location": stock_ref("container", "redbox"),
                "parts": [{"line_id": "torch", "part_ref": stock_ref("item", "torch"), "quantity": 1, "unit": "ud"}]})
            original = tools.call(app.ctx, "reserve_inventory", request)
            uri = original["result"]["uri"]
            collection = uri.rsplit("/", 1)[-1]
            tools.call(app.ctx, "home_pick_reservation", {"collection": collection, "item": "torch", "line_index": 0, "quantity": 0.5})
            self.assertEqual(tools.call(app.ctx, "home_reservation_status", {"collection": uri})["status"], "active")
            tools.call(app.ctx, "home_packing_progress", {"collection": collection, "action": "clear"})
            closed = tools.call(app.ctx, "home_reservation_status", {"collection": uri})
            self.assertEqual(closed["status"], "finished")
            self.assertEqual(closed["progress"]["reservation"]["picks"]["0"]["torch"]["quantity"], 0.5)
            self.assertEqual(closed["result"]["uri"], uri)
            self.assertEqual(tools.call(app.ctx, "home_reservation_status", {})["history"][0]["finished_at"], closed["finished_at"])
            fresh = tools.call(app.ctx, "reserve_inventory", {**request, "request_id": "reservation-reuse"})
            self.assertEqual(fresh["details"]["lines"][0]["reserved"], 1)

    def test_reopen_reservation_keeps_its_address_and_picks_and_rechecks_available_stock(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            plan = stock_ref("plan", "reopen-demo", app="dantzig")
            request = handoff("first", plan, {"plan": plan, "location": stock_ref("container", "redbox"),
                "parts": [{"line_id": "torch", "part_ref": stock_ref("item", "torch"), "quantity": 1, "unit": "ud"}]})
            previous = tools.call(app.ctx, "reserve_inventory", request)
            uri = previous["result"]["uri"]
            collection = uri.rsplit("/", 1)[-1]
            tools.call(app.ctx, "home_pick_reservation", {"collection": collection, "item": "torch", "line_index": 0, "quantity": 0.5})
            tools.call(app.ctx, "home_packing_progress", {"collection": collection, "action": "clear"})
            tools.call(app.ctx, "reserve_inventory", {**request, "request_id": "other"})
            args = {"collection": uri}
            reopened = tools.call(app.ctx, "home_reopen_reservation", args)
            self.assertEqual(reopened, tools.call(app.ctx, "home_reopen_reservation", args))
            self.assertEqual(reopened["result"]["uri"], uri)
            self.assertEqual(tools.call(app.ctx, "home_reservation_status", args)["status"], "active")
            self.assertEqual(tools.call(app.ctx, "home_reservation_status", {})["history"], [])
            reservation = reopened["progress"]["reservation"]
            self.assertEqual(reservation["picks"]["0"]["torch"]["quantity"], 0.5)
            self.assertEqual((reservation["lines"][0]["reserved"], reservation["lines"][0]["missing"]), (0, 1))
            self.assertEqual(tools.call(app.ctx, "reserve_inventory", request), previous)

    def test_restock_receipt_links_keep_the_exact_lines_and_purchase_order(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            tools.call(app.ctx, "home_restock", {"action": "set", "item": "torch", "minimum": 5})
            shipment = stock_ref("shipment", "incoming-demo", app="hermes", locator="receipt:parcel")

            def tracker(app_id, tool, args, **options):
                return {"ok": True, "result": {"status": "done", "request_id": args["request_id"], "result": shipment}}

            app.ctx.family_call = tracker
            tools.call(app.ctx, "home_track_restock", {"request_id": "waiting", "items": ["torch"], "currency": "EUR",
                "order_ref": "Demo order", "project": stock_ref("project", "sample", app="atlas"), "scope": {"sphere": "home"}})
            response = tools.call(app.ctx, "receive_delivery_lines", handoff("delivered", shipment, {
                "shipment": shipment, "place": stock_ref("container", "redbox"), "received_at": "2026-01-02T03:04:05Z",
                "lines": [{"line_id": "torch", "item": stock_ref("item", "torch"), "unit": "ud", "quantity": amount}
                          for amount in (0.5, 1.5)],
            }))
            receipt = response["result"]["locator"].split(":")[1]
            order = tools.call(app.ctx, "home_restock_orders", {})["orders"][0]
            contribution = order["lines"][0]["receipts"][0]
            self.assertEqual((contribution["id"], contribution["quantity"]), (receipt, 2))
            self.assertEqual(contribution["lines"], [{"index": 0, "quantity": 0.5}, {"index": 1, "quantity": 1.5}])
            delivery = tools.call(app.ctx, "home_deliveries", {"receipt": receipt})["deliveries"][0]
            self.assertEqual(delivery["restock_order"], {key: order[key] for key in ("id", "label", "ref")})
            self.assertEqual(delivery["line_refs"][1]["locator"], f"delivery:{receipt}:line:1")

    def test_delivery_history_searches_purchase_names_and_keeps_custom_receipt_titles(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            tools.call(app.ctx, "home_restock", {"action": "set", "item": "torch", "minimum": 4})
            shipment = stock_ref("shipment", "shipment-id", app="hermes")
            app.ctx.family_call = lambda _app, _tool, args, **_: {
                "ok": True, "result": {"status": "done", "request_id": args["request_id"], "result": shipment},
            }
            tools.call(app.ctx, "home_track_restock", {"request_id": "waiting", "items": ["torch"], "currency": "EUR",
                "order_ref": "Pedido de lámparas", "project": stock_ref("project", "sample", app="atlas"), "scope": {"sphere": "home"}})
            payload = {"shipment": shipment, "place": stock_ref("container", "redbox"), "received_at": "2026-01-02T03:04:05Z",
                "lines": [{"line_id": "torch", "item": stock_ref("item", "torch"), "unit": "ud", "quantity": 0.5}]}
            tools.call(app.ctx, "receive_delivery_lines", handoff("first", shipment, payload))
            tools.call(app.ctx, "receive_delivery_lines", handoff("second", shipment, {**payload, "label": "Bulto pequeño"}))
            found = tools.call(app.ctx, "home_deliveries", {"q": "lamparas"})["deliveries"]
            self.assertEqual({row["label"]: row["display_label"] for row in found},
                             {"shipment-id": "Pedido de lámparas", "Bulto pequeño": "Bulto pequeño"})
            receipts = tools.call(app.ctx, "home_restock_orders", {})["orders"][0]["lines"][0]["receipts"]
            self.assertEqual({row["display_label"] for row in receipts}, {"Pedido de lámparas", "Bulto pequeño"})
            self.assertTrue(all(row["received_at"] == payload["received_at"] for row in receipts))

    def test_delivery_line_links_distinguish_two_lines_for_the_same_item(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            shipment = stock_ref("shipment", "same-item", app="hermes")
            request = handoff("same-item-lines", shipment, {"shipment": shipment, "received_at": "2026-01-02T03:04:05Z",
                "place": stock_ref("container", "redbox"), "lines": [{"line_id": str(i), "item": stock_ref("item", "torch"),
                                                                          "quantity": quantity, "unit": "ud"}
                                                                         for i, quantity in enumerate((1, 2))]})
            original = tools.call(app.ctx, "receive_delivery_lines", request)
            receipt = original["result"]["locator"].split(":", 1)[1]
            entry = tools.call(app.ctx, "home_deliveries", {"receipt": receipt})["deliveries"][0]
            links = [{**original["result"], "locator": f"delivery:{receipt}:line:{i}"} for i in range(2)]
            self.assertEqual(entry["line_refs"], links)
            self.assertEqual([line["item"] for line in original["details"]["applied"]], links)
            self.assertEqual(tools.call(app.ctx, "receive_delivery_lines", request), original)

    def test_reconcile_multiple_delivery_lines_and_link_only_paid_items(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            shipment = stock_ref("shipment", "batch", app="hermes")
            request = handoff("purchase-batch", shipment, {"shipment": shipment, "received_at": "2026-01-02T03:04:05Z",
                "place": stock_ref("room", "kitchen"), "lines": [{"line_id": item, "item": stock_ref("item", item),
                "quantity": quantity, "unit": "ud"} for item, quantity in (("torch", 2.5), ("washer", 1), ("boiler", 1))]})
            received = tools.call(app.ctx, "receive_delivery_lines", request)
            receipt = received["result"]["locator"].split(":", 1)[1]
            entry = tools.call(app.ctx, "home_deliveries", {"receipt": receipt})["deliveries"][0]
            lines = [{"line_id": line["line_id"], "item": line["item"], "received": line["quantity"], "unit": line["unit"], "paid_minor": amount}
                     for line, amount in zip(received["details"]["applied"], (225, 125))]
            movement = stock_ref("tx", "demo", app="ledger")
            payment = handoff("batch-confirmed", entry["ref"], {"movement": movement, "currency": "EUR", "lines": lines})
            confirmed = {"status": "done", "request_id": "batch-confirmed", "result": movement, "outputs": [movement],
                         "details": {"matched_minor": 450, "remaining_minor": 50}}
            calls = []

            def ledger(app_id, tool, args, **options):
                calls.append((app_id, tool, args))
                return {"ok": True, "result": confirmed}

            app.ctx.family_call = ledger
            self.assertEqual(tools.call(app.ctx, "home_reconcile_purchase", payment), confirmed)
            self.assertEqual(tools.call(app.ctx, "home_reconcile_purchase", payment), confirmed)
            self.assertEqual(calls, [("ledger", "reconcile_purchase", payment)])
            entry = tools.call(app.ctx, "home_purchase_reconciliations", {"receipt": receipt})["reconciliations"][0]
            self.assertEqual(entry["response"], confirmed)
            self.assertEqual(entry["applied_minor"], 350)
            self.assertEqual(entry["payments"], [{"item": line["item"], "paid_minor": line["paid_minor"]} for line in lines])
            for line in lines:
                item = line["item"]["uri"].rsplit("/", 1)[-1]
                row = tools.call(app.ctx, "home_purchase_reconciliations", {"item": item})["reconciliations"][0]
                self.assertEqual(row["response"], confirmed)
                self.assertEqual(row["applied_minor"], line["paid_minor"])
            self.assertFalse(tools.call(app.ctx, "home_purchase_reconciliations", {"item": "boiler"})["reconciliations"])

    def test_record_partial_pick_and_keep_it_after_refreshing_reservation(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            plan = stock_ref("plan", "demo", app="dantzig")
            location = stock_ref("container", "redbox")
            original = handoff("pick-demo", plan, {"plan": plan, "location": location, "parts": [
                {"line_id": "torch", "part_ref": stock_ref("item", "torch"), "quantity": 3, "unit": "ud"}]})
            reserved = tools.call(app.ctx, "reserve_inventory", original)
            collection = reserved["result"]["uri"].rsplit("/", 1)[-1]
            args = {"collection": collection, "line_index": 0, "item": "torch", "quantity": 0.5}
            picked = tools.call(app.ctx, "home_pick_reservation", args)
            self.assertEqual(picked["progress"]["reservation"]["picks"]["0"]["torch"]["quantity"], 0.5)
            self.assertEqual(tools.call(app.ctx, "home_pick_reservation", args), picked)
            tools.call(app.ctx, "home_update_item", {"item": "torch", "quantity": 3})
            refresh = tools.call(app.ctx, "home_refresh_reservation", {"collection": collection})["progress"]
            self.assertEqual(refresh["reservation"]["picks"], picked["progress"]["reservation"]["picks"])
            self.assertEqual(refresh["reservation"]["lines"][0]["reserved"], 3)
            self.assertEqual(tools.call(app.ctx, "reserve_inventory", original), reserved)

    def test_delivery_history_search_preserves_scope_and_pages_matches(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            for i, (label, kind, place) in enumerate((("Repuestos aislados", "container", "redbox"),
                ("Repuestos de prueba", "container", "redbox"), ("Repuestos del baño", "room", "bath"))):
                shipment = stock_ref("shipment", str(i), app="hermes")
                args = handoff(f"search-{i}", shipment, {"shipment": shipment, "label": label,
                    "place": stock_ref(kind, place), "received_at": f"2026-01-0{i+1}T03:04:05Z",
                    "lines": [{"line_id": "torch", "item": stock_ref("item", "torch"), "quantity": 1, "unit": "ud"}]})
                tools.call(app.ctx, "receive_delivery_lines", args)
            search = {"location": "redbox", "q": "repuestos linterna", "limit": 1}
            first = tools.call(app.ctx, "home_deliveries", search)
            self.assertEqual((first["total"], first["has_more"], first["deliveries"][0]["label"]), (2, True, "Repuestos de prueba"))
            second = tools.call(app.ctx, "home_deliveries", {**search, "offset": 1})
            self.assertEqual((second["has_more"], second["deliveries"][0]["label"]), (False, "Repuestos aislados"))
            bath = tools.call(app.ctx, "home_deliveries", {"q": "bano linterna"})
            self.assertEqual([row["label"] for row in bath["deliveries"]], ["Repuestos del baño"])

    def test_restock_line_progress_counts_only_matching_receipts_and_corrections(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            tools.call(app.ctx, "home_restock", {"action": "set", "item": "torch", "minimum": 5})
            source = stock_ref("shipment", "tracked", app="hermes", locator="purchase-lines")
            app.ctx.family_call = lambda *a, **kw: {"ok": True, "result": {"status": "done", "request_id": "restock-progress",
                                                                            "result": source, "outputs": [], "details": {}}}
            project = stock_ref("project", "sample", app="atlas")
            args = {"request_id": "restock-progress", "items": ["torch"], "project": project,
                    "scope": {"sphere": "personal"}, "currency": "EUR", "order_ref": "Restock sample"}
            tools.call(app.ctx, "home_track_restock", args)
            receipts = []
            for i, (shipment, quantity) in enumerate(((source, 1.25), (source, 1.5), (stock_ref("shipment", "other", app="hermes"), 2))):
                request = handoff(f"receipt-{i}", shipment, {"shipment": shipment, "received_at": "2026-01-02T03:04:05Z",
                    "place": stock_ref("container", "redbox"), "lines": [{"line_id": "torch", "item": stock_ref("item", "torch"),
                                                                        "quantity": quantity, "unit": "ud"}]})
                result = tools.call(app.ctx, "receive_delivery_lines", request)
                receipts.append(result["result"]["locator"].split(":", 1)[1])
            tools.call(app.ctx, "home_correct_delivery_quantity", {"receipt": receipts[0], "line_index": 0,
                                                                    "quantity": 0.75, "request_id": "correction"})
            line = tools.call(app.ctx, "home_restock_orders", {})["orders"][0]["lines"][0]
            self.assertEqual((line["quantity"], line["received_quantity"], line["pending_quantity"]), (4, 2.25, 1.75))
            self.assertEqual([(row["id"], row["quantity"]) for row in line["receipts"]], [(receipts[0], 0.75), (receipts[1], 1.5)])

    def test_refresh_reservation_after_a_delivery_preserves_original_response(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            plan = stock_ref("plan", "demo", app="dantzig")
            payload = {"plan": plan, "location": stock_ref("container", "redbox"), "parts": [
                {"line_id": "torch", "part_ref": stock_ref("item", "torch"), "quantity": 4, "unit": "ud"}]}
            original = handoff("kit-demo", plan, payload)
            result = tools.call(app.ctx, "reserve_inventory", original)
            self.assertEqual(result["details"]["lines"][0]["missing"], 3)
            shipment = stock_ref("shipment", "demo", app="hermes")
            tools.call(app.ctx, "receive_delivery_lines", handoff("parcel-demo", shipment, {"shipment": shipment,
                "place": payload["location"], "received_at": "2026-01-02T03:04:05Z", "lines": [
                    {"line_id": "torch", "item": stock_ref("item", "torch"), "quantity": 2.5, "unit": "ud"}]}))
            tools.call(app.ctx, "reserve_inventory", handoff("other-plan", plan, {**payload, "parts": [{**payload["parts"][0], "quantity": 1}]}))
            collection = result["result"]["uri"].rsplit("/", 1)[-1]
            refresh = tools.call(app.ctx, "home_refresh_reservation", {"collection": collection})
            line = refresh["progress"]["reservation"]["lines"][0]
            self.assertEqual((line["reserved"], line["missing"]), (2.5, 1.5))
            self.assertNotEqual(refresh["result"]["revision"], result["result"]["revision"])
            self.assertEqual(tools.call(app.ctx, "home_refresh_reservation", {"collection": collection}), refresh)
            self.assertEqual(tools.call(app.ctx, "reserve_inventory", original), result)

    def test_home_overview_links_to_latest_receipt_and_pending_order(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            for day in (3, 1):
                shipment = stock_ref("shipment", str(day), app="hermes")
                request = handoff(f"day-{day}", shipment, {"shipment": shipment, "received_at": f"2026-01-0{day}T08:00:00Z",
                    "place": stock_ref("container", "redbox"), "lines": [{"line_id": "demo", "item": stock_ref("item", "torch"),
                                                                         "quantity": 1, "unit": "ud"}]})
                tools.call(app.ctx, "receive_delivery_lines", request)
            tools.call(app.ctx, "home_restock", {"action": "set", "item": "torch", "minimum": 5})
            app.ctx.family_call = lambda *a, **kw: {"ok": False}
            request = {"request_id": "home-demo", "items": ["torch"], "project": stock_ref("project", "demo", app="atlas"),
                       "scope": {"sphere": "personal"}, "currency": "EUR", "order_ref": "Demo order"}
            tools.call(app.ctx, "home_track_restock", request)
            summary = tools.call(app.ctx, "home_stock_overview", {})
            self.assertEqual((summary["restock_count"], summary["pending_count"]), (1, 1))
            self.assertEqual(summary["latest_delivery"]["label"], "3")
            self.assertEqual(summary["pending_order"]["label"], "Demo order")
            orders = tools.call(app.ctx, "home_restock_orders", {"order": summary["pending_order"]["id"]})
            self.assertEqual(orders["orders"][0]["response"]["request_id"], "home-demo")

    def test_track_selected_shortage_and_retry_the_same_frozen_lines(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            tools.call(app.ctx, "home_restock", {"action": "set", "item": "torch", "minimum": 4})
            tools.call(app.ctx, "home_restock", {"action": "set", "item": "washer", "minimum": 2})
            calls = []
            result = stock_ref("shipment", "demo-track", "12", app="hermes", locator="purchase-lines")

            def destination(app_id, tool, forwarded, **kwargs):
                calls.append((app_id, tool, forwarded))
                return {"ok": False} if len(calls) == 1 else {"ok": True, "result": {
                    "status": "done", "request_id": "restock-demo", "result": result, "outputs": [], "details": {}}}

            app.ctx.family_call = destination
            args = {"request_id": "restock-demo", "items": ["torch"], "project": stock_ref("project", "demo", app="atlas"),
                    "scope": {"sphere": "personal"}, "currency": "EUR", "order_ref": "Demo restock"}
            first = tools.call(app.ctx, "home_track_restock", args)
            self.assertTrue(first["retryable"])
            tools.call(app.ctx, "home_update_item", {"item": "torch", "quantity": 3})
            second = tools.call(app.ctx, "home_track_restock", {"request_id": "restock-demo"})
            self.assertEqual(second["result"], result)
            self.assertEqual(calls[0], calls[1])
            self.assertEqual(calls[0][:2], ("hermes", "track_purchase_lines"))
            self.assertEqual(calls[0][2]["payload"]["lines"], [{"line_id": "torch", "title": "Linterna Philips", "item": stock_ref("item", "torch"),
                                                               "quantity": 3, "unit": "unit"}])
            self.assertEqual(tools.call(app.ctx, "home_track_restock", args), second)
            self.assertEqual(len(calls), 2)
            source = calls[0][2]["origin"]
            record = tools.call(app.ctx, "home_restock_orders", {"order": source["uri"].rsplit("/", 1)[-1]})["orders"][0]
            self.assertEqual((record["ref"], record["response"]), (source, second))

    def test_correct_received_quantity_without_changing_original_receipt(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            shipment = stock_ref("shipment", "demo", app="hermes")
            request = handoff("delivery-correction", shipment, {"shipment": shipment, "received_at": "2026-01-02T03:04:05Z",
                "place": stock_ref("container", "redbox"), "lines": [{"line_id": "demo", "item": stock_ref("part", "cable", app="dantzig"),
                                                                     "quantity": 2.5, "unit": "m"}]})
            original = tools.call(app.ctx, "receive_delivery_lines", request)
            receipt = original["result"]["locator"].split(":", 1)[1]
            item = original["result"]["uri"].rsplit("/", 1)[-1]
            correction = {"receipt": receipt, "line_index": 0, "quantity": 1.75, "request_id": "adjust-one"}
            adjusted = tools.call(app.ctx, "home_correct_delivery_quantity", correction)
            self.assertEqual(adjusted["details"]["delta"], -0.75)
            self.assertEqual(tools.call(app.ctx, "home_correct_delivery_quantity", correction), adjusted)
            self.assertEqual(app.store.get("items", item)["quantity"], 1.75)
            self.assertEqual(tools.call(app.ctx, "receive_delivery_lines", request), original)
            current = tools.call(app.ctx, "home_deliveries", {"receipt": receipt})["deliveries"][0]
            self.assertEqual(current["adjustments"], {"0": 1.75})
            self.assertEqual(current["response"], original)
            up = tools.call(app.ctx, "home_correct_delivery_quantity", {**correction, "quantity": 2.25, "request_id": "adjust-two"})
            self.assertEqual(up["details"]["delta"], 0.5)
            self.assertEqual(app.store.get("items", item)["quantity"], 2.25)

    def test_list_receipts_by_the_original_destination_and_stock_item(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            target_ids = []
            for kind, location, label in (("container", "redbox", "First"), ("room", "bath", "Second")):
                shipment = stock_ref("shipment", label, app="hermes")
                request = handoff(label, shipment, {"shipment": shipment, "received_at": "2026-01-02T03:04:05Z",
                    "place": stock_ref(kind, location), "lines": [{"line_id": "torch", "item": stock_ref("item", "torch"),
                                                                  "quantity": 1, "unit": "ud"}]})
                result = tools.call(app.ctx, "receive_delivery_lines", request)
                target_ids.append(result["result"]["uri"].rsplit("/", 1)[-1])
            tools.call(app.ctx, "home_move_item", {"item": target_ids[0], "location": "kitchen"})
            for args in ({"location": "redbox"}, {"item": target_ids[0]}):
                receipts = tools.call(app.ctx, "home_deliveries", args)["deliveries"]
                self.assertEqual([row["label"] for row in receipts], ["First"])
                self.assertEqual(receipts[0]["place"]["uri"], "hoard://homehoard/container/redbox")
            self.assertEqual(tools.call(app.ctx, "home_deliveries", {"location": "kitchen"})["deliveries"], [])

    def test_publish_location_reference_and_receive_a_package_with_it(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            with patch.object(tools.fam_know, "remember", return_value={"ok": True}) as publish:
                published = tools.call(app.ctx, "home_publish_delivery_location", {"location": "redbox"})
            public = {"uri": "hoard://homehoard/location/container-redbox", "revision": "1000"}
            self.assertEqual(published["ref"], public)
            self.assertEqual(publish.call_args.args[0]["source"], public)
            listing = tools.call(app.ctx, "home_list_location", {"location": "redbox", "limit": 1})
            self.assertEqual(listing["location"]["revision"], public["revision"])
            shipment = stock_ref("shipment", "demo", app="hermes")
            request = handoff("place-published", shipment, {"shipment": shipment, "received_at": "2026-01-02T03:04:05Z",
                "place": public, "lines": [{"line_id": "demo", "item": stock_ref("part", "demo-cable", app="dantzig"),
                                            "quantity": 0.75, "unit": "m"}]})
            result = tools.call(app.ctx, "receive_delivery_lines", request)
            self.assertEqual(result["status"], "done")
            item = app.store.get("items", result["result"]["uri"].rsplit("/", 1)[-1])
            self.assertEqual((item["container_id"], item["quantity"]), ("redbox", 0.75))

    def test_transfer_part_of_stock_preserves_related_records_and_replays(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            records = sample_records()
            torch = records["items"][0]
            torch.update(quantity=4.5, stock_unit="m")
            records["items"].append({**torch, "id": "unrelated", "room_id": "bath", "container_id": None})
            app.store.merge(records)
            plan = stock_ref("plan", "demo", app="dantzig")
            args = handoff("hold", plan, {"plan": plan, "location": stock_ref("room", "storage"), "parts": [
                {"line_id": "torch", "part_ref": stock_ref("item", "torch"), "quantity": 2.25, "unit": "m"}]})
            tools.call(app.ctx, "reserve_inventory", args)
            before = tools.call(app.ctx, "home_stock_locations", {"item": "torch", "map3d": True})
            self.assertEqual(before["map3d"]["totals"], {"quantity": 4.5, "loaned": 0, "movable": 2.25, "reserved": 2.25})
            move = {"item": "torch", "location": "bath", "quantity": 2.5, "request_id": "move-stock"}
            self.assertEqual(tools.call(app.ctx, "home_transfer_stock", move), {"status": "insufficient", "movable": 2.25})
            move["quantity"] = 1.75
            result = tools.call(app.ctx, "home_transfer_stock", move)
            self.assertEqual(result["status"], "done")
            self.assertEqual(tools.call(app.ctx, "home_transfer_stock", move), result)
            destination = result["destination"]["uri"].rsplit("/", 1)[-1]
            mapped = tools.call(app.ctx, "home_stock_locations", {"item": destination, "map3d": True})
            self.assertEqual(mapped["map3d"]["totals"], before["map3d"]["totals"])
            self.assertEqual(mapped["map3d"]["located"], 2)
            self.assertTrue(mapped["locations"][1]["point"]["url"].endswith(f"?material={destination}&objeto=torch"))
            places = tools.call(app.ctx, "home_stock_locations", {"item": destination})["locations"]
            self.assertEqual([(row["id"], row["quantity"], row["movable"]) for row in places],
                             [(destination, 1.75, 1.75), ("torch", 2.75, 0.5)])
            self.assertEqual(places[0]["tags"], ["Material eléctrico"])
            self.assertEqual(app.store.get("items", "unrelated")["quantity"], 4.5)

    def test_reconcile_purchase_and_reopen_stored_destination(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            origin = stock_ref("item", "torch", locator="delivery:demo")
            movement = stock_ref("tx", "demo-charge", "7", app="ledger")
            args = handoff("purchase-demo", origin, {"movement": movement, "currency": "EUR", "lines": [
                {"line_id": "demo-line", "item": origin, "received": 0.75, "unit": "m", "paid_minor": 350}]})
            confirmed = {**movement, "locator": "purchase:one", "revision": "8"}
            response = {"status": "done", "request_id": "purchase-demo", "result": confirmed, "outputs": [confirmed],
                        "details": {"matched_minor": 350, "remaining_minor": 200}}
            calls = []

            def destination(app_id, tool, forwarded, **kwargs):
                calls.append((app_id, tool, forwarded))
                if len(calls) == 1:
                    return {"ok": False, "status": None}
                return {"ok": True, "result": response}

            app.ctx.family_call = destination
            self.assertTrue(tools.call(app.ctx, "home_reconcile_purchase", args)["retryable"])
            self.assertEqual(tools.call(app.ctx, "home_reconcile_purchase", args), response)
            self.assertEqual(tools.call(app.ctx, "home_reconcile_purchase", args), response)
            self.assertEqual(calls, [("ledger", "reconcile_purchase", args)] * 2)
            saved = tools.call(app.ctx, "home_purchase_reconciliations", {"item": "torch"})["reconciliations"]
            self.assertEqual(saved, [{"currency": "EUR", "response": response, "applied_minor": 350,
                                      "payments": [{"item": origin, "paid_minor": 350}]}])
            self.assertEqual(tools.call(app.ctx, "family_delivery_get", {"request_id": "purchase-demo"}), response)

    def test_reserve_plan_stock_once_and_release_from_packing(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())
            plan = stock_ref("plan", "demo-plan", app="dantzig", locator="section:parts")
            args = handoff("kit-one", plan, {"plan": plan, "location": stock_ref("container", "shelf"),
                "parts": [{"line_id": "torch", "part_ref": stock_ref("item", "torch"), "quantity": 2, "unit": "ud"}]})
            first = tools.call(app.ctx, "reserve_inventory", args)
            self.assertEqual(first["details"]["lines"], [{"line_id": "torch", "reserved": 1, "missing": 1, "unit": "ud"}])
            self.assertEqual(tools.call(app.ctx, "reserve_inventory", args), first)
            args_two = {**args, "request_id": "kit-two"}
            self.assertEqual(tools.call(app.ctx, "reserve_inventory", args_two)["details"]["lines"][0]["missing"], 2)
            collection = first["result"]["uri"].rsplit("/", 1)[-1]
            entry = tools.call(app.ctx, "home_packing_progress", {"collection": collection})["progress"]
            self.assertEqual(entry["reservation"]["plan"], plan)
            self.assertEqual(first["result"]["revision"], str(entry["updated_at"]))
            tools.call(app.ctx, "home_packing_progress", {"action": "clear", "collection": collection})
            args_three = {**args, "request_id": "kit-three"}
            self.assertEqual(tools.call(app.ctx, "reserve_inventory", args_three)["details"]["lines"][0]["reserved"], 1)
            self.assertEqual(tools.call(app.ctx, "family_delivery_get", {"request_id": "kit-one"}), first)

    def test_receive_two_partial_packages_and_replay_first(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records())

            def receive(key, kind, place, amount):
                shipment = stock_ref("shipment", key, app="hermes", locator="line:demo")
                args = handoff(key, shipment, {"shipment": shipment, "place": stock_ref(kind, place),
                    "received_at": "2026-01-02T03:04:05Z", "lines": [{"line_id": "installed-part",
                    "item": stock_ref("product", "demo-cable", app="hermes"), "quantity": amount, "unit": "m"}]})
                return args, tools.call(app.ctx, "receive_delivery_lines", args)

            first_args, first = receive("first-box", "room", "bath", 0.75)
            _, second = receive("second-box", "container", "redbox", 1.25)
            self.assertEqual(tools.call(app.ctx, "receive_delivery_lines", first_args), first)
            self.assertEqual(tools.call(app.ctx, "family_delivery_get", {"request_id": "first-box"}), first)
            bad_args = {**first_args, "flow_id": "changed"}
            self.assertEqual(tools.call(app.ctx, "receive_delivery_lines", bad_args)["code"], "request_mismatch")
            for response, room, container, amount in ((first, "bath", None, 0.75), (second, "storage", "redbox", 1.25)):
                self.assertEqual(response["status"], "done")
                ref = response["details"]["applied"][0]["item"]
                self.assertEqual(ref, {**response["result"], "locator": f"{response['result']['locator']}:line:0"})
                stored = app.store.get("items", ref["uri"].rsplit("/", 1)[-1])
                self.assertEqual((stored["room_id"], stored["container_id"], stored["quantity"], stored["stock_unit"]),
                                 (room, container, amount, "m"))
                self.assertEqual(ref["revision"], str(stored["updated_at"]))
                receipt = tools.call(app.ctx, "home_deliveries", {"receipt": response["result"]["locator"].split(":", 1)[1]})["deliveries"][0]
                self.assertEqual(receipt["response"], response)


    def test_move_multiple_items_updates_only_the_destination_and_reports_missing_ids(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records(), origin="app")
            change = tools.call(app.ctx, "home_move_items", {"items": ["torch", "missing", "washer"], "location": "drawer"})
            self.assertEqual(change["moved"], ["torch", "washer"])
            self.assertEqual(change["failed"], ["missing"])
            self.assertEqual(change["destination"]["uri"], "hoard://homehoard/container/drawer")
            for rid in change["moved"]:
                item = app.store.get("items", rid)
                self.assertEqual((item["room_id"], item["container_id"], item["quantity"]), ("kitchen", "drawer", 1))

    def test_packing_progress_resumes_with_current_inventory_and_keeps_collected_units(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records(), origin="app")
            progress = {"action": "save", "requests": [{"item_id": "torch", "quantity": 2}], "collected": {"torch": 1}}
            tools.call(app.ctx, "home_packing_progress", progress)
            tools.call(app.ctx, "home_update_item", {"item": "torch", "quantity": 3})
            resumed = tools.call(app.ctx, "home_packing_progress", {"action": "get"})
            self.assertEqual(resumed["progress"]["collected"], {"torch": 1})
            self.assertEqual(resumed["progress"]["availability"], {"torch": 1})
            self.assertEqual(resumed["check"]["items"][0]["available"], 3)

    def test_restock_only_lists_shortages_and_uses_available_units(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records(), origin="app")
            tools.call(app.ctx, "home_restock", {"action": "set", "item": "torch", "minimum": 1})
            self.assertEqual(tools.call(app.ctx, "home_restock", {})["items"], [])
            tools.call(app.ctx, "home_loans", {"action": "lend", "item": "torch", "borrower": "Demo"})
            shortage = tools.call(app.ctx, "home_restock", {})["items"][0]
            self.assertEqual((shortage["available"], shortage["missing"]), (0, 1))
            self.assertEqual(shortage["uri"], "hoard://homehoard/item/torch")

    def test_publishing_an_appliance_uses_its_stable_address_and_links_documents(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records(), origin="app")
            tools.save_details(app.ctx, "washer", {"brand": "Example", "model": "D4", "serial": "NOT-A-TITLE",
                                                   "kafka_doc_ids": ["manual-demo"]})
            with patch.object(tools.fam_know, "remember", return_value={"ok": True}) as remember, \
                 patch.object(tools.fam_know, "relate", return_value={"ok": True}) as relate:
                result = tools.call(app.ctx, "home_publish_appliance", {"item": "washer"})
            self.assertEqual(result, {"ok": True, "uri": "hoard://homehoard/item/washer", "unlinked": []})
            item = remember.call_args.args[0]
            self.assertEqual(item["meta"], {"brand": "Example", "model": "D4"})
            self.assertEqual(relate.call_args.args[:2], (item["uri"], "hoard://kafka/document/manual-demo"))

    def test_attach_a_document_found_in_memory_as_an_item_warranty(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records(), origin="app")
            uri = "hoard://kafka/document/paper-demo"
            answer = {"ok": True, "result": {"hits": [{"uri": uri, "title": "Synthetic warranty"}]}}
            with patch.object(tools.fam_know, "recall", return_value=answer) as recall:
                found = tools.call(app.ctx, "home_memory_documents", {"item": "washer"})
            self.assertEqual(found["documents"], [{"uri": uri, "title": "Synthetic warranty"}])
            self.assertEqual(recall.call_args.kwargs["source_app"], "kafka")
            args = {"item": "washer", "action": "attach", "uri": uri, "warranty": True}
            tools.call(app.ctx, "home_memory_documents", args)
            tools.call(app.ctx, "home_memory_documents", args)
            detail = tools.details_of(app.ctx, "washer")
            self.assertEqual(detail["kafka_doc_ids"], ["paper-demo"])
            self.assertEqual(detail["warranty_ref"], uri)

    def test_create_and_close_a_linked_return_commitment(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records(), origin="app")
            lend = {"action": "lend", "loan": "l1", "item": "torch", "borrower": "Demo", "contact": "contact-demo"}
            tools.call(app.ctx, "home_loans", lend)
            response = {"ok": True, "result": {"commitment": {"id": "commitment-demo"}}}
            with patch.object(tools.family, "call", return_value=response) as remote:
                sent = tools.call(app.ctx, "home_loan_contact", {"action": "publish", "loan": "l1"})
                called = remote.call_args.args
                self.assertEqual(called[:2], ("people", "commitment_add"))
                self.assertEqual(called[2]["person"], "contact-demo")
                self.assertEqual(called[2]["source_ref"], "hoard://homehoard/loan/l1")
                tools.call(app.ctx, "home_loans", {"action": "return", "loan": "l1"})
                tools.call(app.ctx, "home_loan_contact", {"action": "close", "loan": "l1"})
                self.assertEqual(remote.call_args.args[1], "commitment_done")
            self.assertEqual(sent["uri"], "hoard://people/commitment/commitment-demo")
            self.assertTrue(app.store.get("item_loans", "l1")["commitment_closed"])

    def test_packing_collections_keep_combined_snapshots_and_finish_independently(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records(), origin="app")
            requests = [{"item_id": f"demo-{index}", "quantity": 1} for index in range(101)]
            progress = {"action": "save", "name": "Demo", "requests": requests}
            tools.call(app.ctx, "home_packing_progress", {**progress, "collection": "combined", "collected": {"demo-0": 1}})
            tools.call(app.ctx, "home_packing_progress", {**progress, "requests": requests[:1]})
            listed = tools.call(app.ctx, "home_packing_progress", {"action": "list"})["collections"]
            self.assertEqual({entry["uri"] for entry in listed}, {"hoard://homehoard/collection/active", "hoard://homehoard/collection/combined"})
            resumed = tools.call(app.ctx, "home_packing_progress", {"collection": "combined"})
            self.assertEqual((len(resumed["check"]["items"]), resumed["progress"]["collected"]), (101, {"demo-0": 1}))
            tools.call(app.ctx, "home_packing_progress", {"action": "clear", "collection": "combined"})
            self.assertIsNone(tools.call(app.ctx, "home_packing_progress", {"collection": "combined"})["progress"])
            self.assertEqual(tools.call(app.ctx, "home_packing_progress", {})["progress"]["id"], "active")

    def test_purchase_inbox_keeps_its_address_and_clears_after_moving_items(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records(), origin="app")
            self.assertIsNone(tools.call(app.ctx, "home_purchase_inbox", {})["room"])
            purchase = tools.call(app.ctx, "item_add_from_purchase", {"name": "Demo purchase"})
            received = tools.call(app.ctx, "home_purchase_inbox", {})
            self.assertEqual(received["items"], [{"id": purchase["item_id"], "name": "Demo purchase", "uri": purchase["uri"]}])
            room = app.store.get("rooms", received["room"]["id"])
            app.store.put("rooms", {**room, "name": "Intake shelf"})
            self.assertEqual(tools.call(app.ctx, "home_purchase_inbox", {})["room"]["uri"], received["room"]["uri"])
            tools.call(app.ctx, "home_move_items", {"items": [purchase["item_id"]], "location": "drawer"})
            self.assertEqual(tools.call(app.ctx, "home_purchase_inbox", {})["count"], 0)

    def test_stocktake_keeps_lent_units_and_updates_only_items_still_in_place(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records(), origin="app")
            tools.call(app.ctx, "home_loans", {"action": "lend", "item": "torch", "borrower": "Demo"})
            before = tools.call(app.ctx, "home_stocktake", {"location": "shelf"})
            self.assertEqual([(row["id"], row["available"], row["loaned"]) for row in before["items"]], [("torch", 0, 1)])
            result = tools.call(app.ctx, "home_stocktake", {"location": "shelf", "counts": {"torch": 3, "washer": 0}})
            self.assertEqual((result["updated"], result["missing"]), (["torch"], ["washer"]))
            self.assertEqual((result["items"][0]["quantity"], result["items"][0]["available"]), (4, 3))
            self.assertEqual(app.store.get("items", "torch")["container_id"], "redbox")
            self.assertEqual(app.store.get("items", "washer")["quantity"], 1)

    def test_papers_and_manual_hits_share_the_family_document_address(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records(), origin="app")
            tools.save_details(app.ctx, "washer", {"kafka_doc_ids": ["d_manual"]})
            papers = tools.call(app.ctx, "home_item_papers", {"item": "washer"})
            hits = tools.call(app.ctx, "home_manual_search", {"item": "washer", "query": "E21"})
            self.assertEqual(papers["documents"][0]["uri"], "hoard://kafka/document/d_manual")
            self.assertEqual((hits["results"][0]["uri"], hits["results"][0]["locator"]),
                             (papers["documents"][0]["uri"], "page:2"))

    def test_saved_search_keeps_filters_and_a_direct_address(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records(), origin="app")
            filters = {"action": "save", "search": "tools-demo", "name": "Tools", "query": "torch",
                       "tags": ["electric"], "scope": "redbox"}
            saved = tools.call(app.ctx, "home_saved_searches", filters)["search"]
            self.assertEqual(saved["uri"], "hoard://homehoard/search/tools-demo")
            self.assertEqual((saved["query"], saved["tags"], saved["scope"], saved["kind"]),
                             ("torch", ["electric"], "redbox", "container"))
            self.assertEqual(tools.call(app.ctx, "home_saved_searches", {"action": "get", "search": "tools-demo"})["search"], saved)
            tools.call(app.ctx, "home_saved_searches", {"action": "remove", "search": "tools-demo"})
            self.assertEqual(tools.call(app.ctx, "home_saved_searches", {})["searches"], [])
