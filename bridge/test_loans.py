"""Loans reserve available units until they are returned."""
import unittest

from helpers_test import make_app, sample_records, tempdir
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
