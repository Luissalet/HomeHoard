"""Maintenance and loans moved or finished from the family calendar, over HTTP with the app's own token."""
import json
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from helpers_test import Running, make_app, sample_records, tempdir
from homehoard_server import tools


class AgendaChangeTest(unittest.TestCase):
    def test_tasks_and_loans_move_and_each_change_can_be_put_back(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records(), origin="app")
            add = {"target_kind": "home", "every_months": 3, "last_done": "2026-08-01"}
            free = tools.t_maint_add(app.ctx, {**add, "title": "Limpiar los filtros"})["task"]["id"]
            law = tools.t_maint_add(app.ctx, {**add, "title": "Revisión del gas", "basis": "law", "legal_ref": "RD 919/2006"})["task"]["id"]
            tools.t_loans(app.ctx, {"action": "lend", "loan": "due-demo", "item": "torch", "borrower": "Demo", "due": "2026-10-06"})
            row = lambda table, rid: next(t for t in app.ctx.store.alive(table) if t["id"] == rid)
            dates = lambda: {k: row("maintenance_tasks", free).get(k) for k in ("next_due", "next_due_manual", "last_done_at")}
            with Running(app) as base:
                def change(body, token=app.token):
                    request = Request(base + "/api/family/agenda/change", data=json.dumps(body).encode(), headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
                    try:
                        with urlopen(request) as response:
                            return response.status, json.load(response)
                    except HTTPError as error:
                        return error.code, json.load(error)

                before, ref = dates(), f"homehoard:maintenance:{free}"
                self.assertEqual(change({"id": ref, "action": "done"}, token="nope")[0], 401)
                status, moved = change({"id": ref, "action": "move", "start": "2026-12-01"})
                self.assertEqual((status, dates()["next_due"]), (200, "2026-12-01"))
                change(moved["undo"])
                self.assertEqual((dates()["next_due"], bool(dates()["next_due_manual"])), (before["next_due"], bool(before["next_due_manual"])))
                done = change({"id": ref, "action": "done"})[1]
                self.assertNotEqual(dates()["last_done_at"], before["last_done_at"])
                change(done["undo"])
                self.assertEqual((dates()["next_due"], dates()["last_done_at"]), (before["next_due"], before["last_done_at"]))
                status, refused = change({"id": f"homehoard:maintenance:{law}", "action": "move", "start": "2026-12-01"})
                self.assertEqual((status, refused["code"]), (409, "fixed"))
                loan = change({"id": "homehoard:loan:due-demo", "action": "move", "start": "2026-10-20"})[1]
                self.assertEqual(row("item_loans", "due-demo")["due"], "2026-10-20")
                change(loan["undo"])
                self.assertEqual(row("item_loans", "due-demo")["due"], "2026-10-06")
                self.assertEqual(change({"id": "homehoard:maintenance:no", "action": "done"})[0], 404)


if __name__ == "__main__":
    unittest.main()
