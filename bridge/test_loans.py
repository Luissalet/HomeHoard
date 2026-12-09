"""Loans reserve available units until they are returned."""
import json
import unittest
from urllib.request import Request, urlopen

from helpers_test import Running, make_app, sample_records, tempdir
from homehoard_server import tools


class LoansTest(unittest.TestCase):
    def test_partial_return_releases_units_for_kits_and_can_be_retried(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            people = sample_records()
            people["items"][0]["quantity"] = 3
            app.store.merge(people, origin="app")
            lend = {"action": "lend", "loan": "loan-demo", "item": "torch", "borrower": "Demo", "quantity": 2}
            initial = tools.call(app.ctx, "home_loans", lend)
            self.assertEqual(tools.call(app.ctx, "home_loans", lend), initial)
            self.assertTrue(initial["loan"]["return_location"].endswith("Caja roja"))
            check = lambda: tools.call(app.ctx, "home_check_list", {"requests": [{"item_id": "torch", "quantity": 3}]})
            self.assertEqual(check()["items"][0]["available"], 1)
            returned = {"action": "return", "loan": "loan-demo", "quantity": 1, "operation": "return-demo"}
            receipt = tools.call(app.ctx, "home_loans", returned)
            self.assertEqual(tools.call(app.ctx, "home_loans", returned), receipt)
            self.assertEqual(check()["items"][0]["available"], 2)
            tools.call(app.ctx, "home_loans", {"action": "return", "loan": "loan-demo"})
            self.assertEqual(check()["items"][0]["available"], 3)
            self.assertEqual(tools.call(app.ctx, "home_loans", {})["loans"], [])

    def test_family_agenda_follows_loan_due_date_and_full_return(self):
        with tempdir() as tmp:
            app, *_ = make_app(tmp, mirror=False)
            app.store.merge(sample_records(), origin="app")
            lend = {"action": "lend", "loan": "due-demo", "item": "torch", "borrower": "Demo", "due": "2026-10-06"}
            tools.call(app.ctx, "home_loans", lend)
            with Running(app) as base:
                def entries():
                    request = Request(base + "/api/family/agenda?from=2026-10-01&to=2026-10-31",
                                      headers={"Authorization": f"Bearer {app.token}"})
                    with urlopen(request) as response:
                        return [row for row in json.load(response)["items"] if row["id"] == "homehoard:loan:due-demo"]

                entry, = entries()
                self.assertEqual((entry["start"], entry["uri"]), ("2026-10-06", "hoard://homehoard/loan/due-demo"))
                self.assertTrue(entry["url"].endswith("/loans?loan=due-demo&from=hoard"))
                tools.call(app.ctx, "home_loans", {"action": "reschedule", "loan": "due-demo", "due": "2026-10-07"})
                self.assertEqual(entries()[0]["start"], "2026-10-07")
                tools.call(app.ctx, "home_loans", {"action": "reschedule", "loan": "due-demo", "due": ""})
                self.assertEqual(entries(), [])
                tools.call(app.ctx, "home_loans", {"action": "reschedule", "loan": "due-demo", "due": "2026-10-08"})
                tools.call(app.ctx, "home_loans", {"action": "return", "loan": "due-demo"})
                self.assertEqual(entries(), [])
