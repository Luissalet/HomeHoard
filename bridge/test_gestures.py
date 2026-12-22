"""The family's gestures in this server: the script and the theme it serves, and the few Hub routes it relays."""

import json
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

from homehoard_server.app import App, make_handler  # noqa: E402
from homehoard_server.gestures import G  # noqa: E402


class GesturesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.app = App(Path(self.tmp.name) / "data", emit=lambda *a: None, kafka_call=lambda *a, **k: {"ok": False}, mirror=False)
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.app))
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.httpd.server_address[1]}"

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.tmp.cleanup()

    def ask(self, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(self.base + path, data, {"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=10) as answer:
                return answer.status, answer.headers, answer.read()
        except urllib.error.HTTPError as error:
            return error.code, error.headers, error.read()

    def test_serves_the_script_the_theme_and_what_this_app_is(self):
        status, headers, body = self.ask("/api/family/gestures.js")
        self.assertEqual((status, headers["Content-Type"].split(";")[0]), (200, "application/javascript"))
        self.assertIn(b"hoardGestures", body)
        self.assertEqual(self.ask(G.THEME_PATH)[0], 200)
        info = json.loads(self.ask(G.INFO_PATH)[2])
        self.assertEqual(info["name"], "HomeHoard")

    def test_relays_only_the_routes_the_gestures_use(self):
        asked = []

        def hub(method, target, **options):
            asked.append((method, target, options.get("body")))
            return 200, {}, None

        with mock.patch.object(G, "ask_hub", hub):
            self.assertEqual(self.ask(G.HUB_PATH + "/api/settings", {"x": 1})[0], 404)
            self.assertEqual(self.ask(G.HUB_PATH + "/../secret")[0], 404)
            self.assertEqual(asked, [])
            status, _, body = self.ask(G.HUB_PATH + "/api/search", {"query": "taladro"})
        self.assertEqual((status, json.loads(body)["reason"]), (200, "hub_unavailable"))
        self.assertEqual(asked[0][:2], ("POST", "/api/search"))
        self.assertIn(b"taladro", asked[0][2])


if __name__ == "__main__":
    unittest.main()
