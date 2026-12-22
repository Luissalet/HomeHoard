import base64
import http.client
import json
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch

import inventory
from helpers_test import Running, make_app, sample_records, tempdir
from homehoard_server import app as server
from homehoard_server.hoard_link import guard
from test_inventory import fixture

PNG = "data:image/png;base64," + base64.b64encode(b"\x89PNG demo").decode()


def get(url, headers=None):
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers or {})) as r:
        return r.status, r.headers, r.read()


def post(url, body, headers=None):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


class ServerHttpTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempdir()
        self.app, self.clock, self.kafka, self.events = make_app(self.tmp.name, mirror=False)

    def tearDown(self):
        inventory.use_store(None)
        self.tmp.cleanup()

    def test_browser_preflight_and_import_stay_local_and_exclude_photos_from_the_snapshot(self):
        with Running(self.app) as base:
            url = base + "/api/import"
            for origin in ("http://127.0.0.1:19006", "http://localhost:8082"):
                with urllib.request.urlopen(urllib.request.Request(url, method="OPTIONS", headers={"Origin": origin})) as response:
                    self.assertEqual(response.status, 204)
                    self.assertEqual(response.headers["Access-Control-Allow-Origin"], origin)
            status, body = post(url, fixture(), {"Origin": "http://127.0.0.1:19006"})
            self.assertEqual((status, body["items"]), (200, 1))
            self.assertEqual(inventory.find("linterna phillips")["status"], "found")
            snapshot = (Path(self.tmp.name) / "data" / "faustus-inventory.json").read_text(encoding="utf-8")
            self.assertNotIn("base64", snapshot)
            status, body = post(url, fixture(), {"Origin": "http://evil.example"})
            self.assertEqual(status, 403)

    def test_house3d_stock_map(self):
        with Running(self.app) as base:
            self.app.store.merge(sample_records())
            status, _, raw = get(base + "/api/house3d/stock?item=torch")
            self.assertEqual(status, 200)
            result = json.loads(raw)
            self.assertEqual(result["map3d"]["totals"]["movable"], 1)
            self.assertEqual(result["locations"][0]["point"]["floor_id"], "floor")

    def test_home_state_sync_version_and_photos(self):
        with Running(self.app) as base:
            _, _, raw = get(base + "/api/health")
            health = json.loads(raw)
            self.assertEqual((health["service"], health["version"], health["app"]), ("homehoard-bridge", "0.3.0", "homehoard"))
            self.assertIn("hoard_link", health)
            records = sample_records(1_000)
            records["items"][0] = {**records["items"][0], "photo_uri": PNG}
            status, body = post(base + "/api/home/sync", {"base_version": 0, "records": records})
            self.assertEqual(status, 200)
            self.assertEqual(body["version"], 1)
            torch = next(i for i in body["state"]["tables"]["items"] if i["id"] == "torch")
            self.assertTrue(torch["photo_uri"].startswith("/photos/torch?v="))
            _, headers, photo = get(base + torch["photo_uri"])
            self.assertEqual((photo, headers["Content-Type"]), (b"\x89PNG demo", "image/png"))
            _, _, raw = get(base + "/api/home/version")
            self.assertEqual(json.loads(raw)["version"], 1)
            _, _, raw = get(base + "/api/home")
            state = json.loads(raw)
            self.assertEqual(len(state["tables"]["items"]), 3)
            self.assertIn("maintenance_tasks", state["tables"])
            status, body = post(base + "/api/home/sync", {"records": "nada"})
            self.assertEqual(status, 400)

    def test_oversized_request_closes_the_connection_without_reading_body(self):
        with Running(self.app) as base:
            port = int(base.rsplit(":", 1)[1])
            for endpoint, size in (
                ("/api/import", server.MAX_SYNC_BODY + 1),
                ("/api/home/sync", server.MAX_SYNC_BODY + 1),
                ("/api/kafka/upload", 60_000_001),
            ):
                with self.subTest(endpoint=endpoint):
                    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                    try:
                        conn.request("POST", endpoint, headers={"Content-Length": str(size)})
                        response = conn.getresponse()
                        body = json.load(response)
                        self.assertEqual((response.status, body["code"], response.getheader("Connection")),
                                         (413, "payload_too_large", "close"))
                    finally:
                        conn.close()

    def test_oversized_import_delivers_413_after_sending_the_body(self):
        body = b'{"fixture":"' + b"x" * server.MAX_SYNC_BODY + b'"}'
        with Running(self.app) as base:
            port = int(base.rsplit(":", 1)[1])
            connection = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
            try:
                connection.request("POST", "/api/import", body, {"Content-Type": "application/json"})
                response = connection.getresponse()
                self.assertEqual((response.status, json.load(response)["code"], response.getheader("Connection")),
                                 (413, "payload_too_large", "close"))
            finally:
                connection.close()
        self.assertEqual(self.app.store.client_state()["tables"]["items"], [])

    def test_kafka_upload_rejects_an_oversized_decoded_file(self):
        self.app.store.merge(sample_records())
        with Running(self.app) as base, patch.object(server.base64, "b64decode", return_value=range(40_000_001)):
            code, body = post(base + "/api/kafka/upload",
                              {"item_id": "torch", "filename": "fixture.pdf", "data": "AA=="})
        self.assertEqual((code, body["code"]), (413, "payload_too_large"))
        self.assertFalse(self.app.paths.outbox.exists())
        self.assertEqual(self.kafka.calls, [])

    def test_kafka_upload_cleans_up_if_writing_the_staging_file_fails(self):
        self.app.store.merge(sample_records())
        write_bytes = Path.write_bytes

        def fail_after_partial_write(path, data):
            write_bytes(path, data[:1])
            raise OSError("simulated disk failure")

        with Running(self.app) as base, patch.object(Path, "write_bytes", fail_after_partial_write):
            payload = {"item_id": "torch", "filename": "fixture.pdf", "data": "Zml4dHVyZQ=="}
            try:
                code, body = post(base + "/api/kafka/upload", payload)
            except http.client.RemoteDisconnected:
                code, body = None, {}
        self.assertEqual(list(self.app.paths.outbox.iterdir()), [])
        self.assertEqual(self.kafka.calls, [])
        self.assertEqual((code, body.get("code")), (500, "upload_write_failed"))

    def test_http_server_stops_the_listener_and_closes_its_socket(self):
        with patch.object(server, "ThreadingHTTPServer") as make_httpd, \
             patch.object(self.app, "start_background"), \
             patch.object(self.app.ha, "stop") as stop:
            make_httpd.return_value.serve_forever.side_effect = KeyboardInterrupt
            with self.assertRaises(KeyboardInterrupt):
                server.serve(self.app)
        stop.assert_called_once()
        make_httpd.return_value.server_close.assert_called_once()

    def test_guard_rejects_foreign_hosts_origins_and_cross_site_requests(self):
        with Running(self.app) as base:
            port = base.rsplit(":", 1)[1]
            conn = http.client.HTTPConnection("127.0.0.1", int(port))
            conn.request("GET", "/api/home", headers={"Host": "evil.example"})
            self.assertEqual(conn.getresponse().status, 403)
            conn.close()
            status, _ = post(base + "/api/home/sync", {"records": {}}, {"Origin": "https://evil.example"})
            self.assertEqual(status, 403)
            status, _ = post(base + "/api/home/sync", {"records": {}}, {"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors"})
            self.assertEqual(status, 403)

    def test_link_health_does_not_access_inventory_or_emit_events(self):
        from homehoard_server import APP_ID, VERSION
        from homehoard_server.hoard_link import family

        class Offline:
            def __getattr__(self, name):
                raise AssertionError(f"Health accessed {name}")

        with Running(self.app) as base, patch.object(self.app, "ctx", Offline()), patch.object(
            family, "record_call", side_effect=AssertionError("Health emitted an event")
        ):
            catalogue = json.loads(get(base + "/api/agent/tools")[2])["tools"]
            probe = next(row for row in catalogue if row["name"] == "homehoard_link_health")
            self.assertTrue(probe["annotations"]["readOnlyHint"])
            self.assertFalse(probe["inputSchema"].get("required"))
            request = {"name": probe["name"], "arguments": {}}
            self.assertEqual(post(base + "/api/agent/call", request)[0], 401)
            status, result = post(base + "/api/agent/call", request, {"Authorization": "Bearer " + self.app.token})
            self.assertEqual(status, 200)
            self.assertEqual(result, {"ok": True, "app": APP_ID, "version": VERSION})

    def test_agent_contract_needs_the_token(self):
        self.app.store.merge(sample_records(1_000))
        with Running(self.app) as base:
            _, _, raw = get(base + "/api/agent/tools")
            catalog = json.loads(raw)
            self.assertIn("home_move_item", [t["name"] for t in catalog["tools"]])
            self.assertTrue(catalog["instructions"])
            status, _ = post(base + "/api/agent/call", {"name": "home_find_item", "arguments": {"query": "linterna"}})
            self.assertEqual(status, 401)
            auth = {"Authorization": "Bearer " + self.app.token}
            status, body = post(base + "/api/agent/call", {"name": "home_find_item", "arguments": {"query": "linterna"}}, auth)
            self.assertEqual((status, body["status"]), (200, "found"))
            status, body = post(base + "/api/agent/call", {"tool": "home_burn", "arguments": {}}, auth)
            self.assertEqual(status, 404)
            self.assertIn("Unknown tool", body["error"])
            status, body = post(base + "/api/agent/call", {"name": "home_move_item", "arguments": {"item": "linterna", "location": "Sótano"}}, auth)
            self.assertEqual((status, body["code"]), (400, "not_found"))
            status, body = post(base + "/api/ui/call", {"tool": "maintenance_templates", "arguments": {"text": "caldera"}})
            self.assertEqual((status, body["suggested"][0]), (200, "caldera-gas"))
            token_file = Path(self.tmp.name) / "data" / "mcp-token"
            self.assertEqual(token_file.read_text(encoding="utf-8"), self.app.token)

    def test_serves_the_web_app_with_deep_links_and_the_import_page(self):
        with Running(self.app) as base:
            _, _, page = get(base + "/")
            self.assertIn("npm run build:web".encode(), page, "without the export the page says how to build it")
            web = Path(self.tmp.name) / "web"
            (web / "_expo" / "static" / "js").mkdir(parents=True)
            (web / "index.html").write_text("<!doctype html><title>HomeHoard</title>", encoding="utf-8")
            (web / "_expo" / "static" / "js" / "app.js").write_text("console.log(1)", encoding="utf-8")
            _, _, page = get(base + "/item/123")
            self.assertIn(b"<title>HomeHoard</title>", page)
            _, headers, js = get(base + "/_expo/static/js/app.js")
            self.assertEqual(js, b"console.log(1)")
            self.assertIn("immutable", headers["Cache-Control"])
            _, _, page = get(base + "/importar")
            self.assertIn("Importar una copia".encode(), page)
            with self.assertRaises(urllib.error.HTTPError):
                get(base + "/../../etc/passwd")
            with self.assertRaises(urllib.error.HTTPError):
                get(base + "/photos/missing")

    def test_settings_and_kafka_status_say_why_kafka_is_missing(self):
        self.kafka.down = "hub"
        with Running(self.app) as base:
            _, _, raw = get(base + "/api/kafka/status")
            status = json.loads(raw)
            self.assertFalse(status["kafka"]["reachable"])
            self.assertEqual(status["kafka"]["reason"], "hub_down")
            self.assertTrue(status["settings"]["kafka_mirror"])
            code, body = post(base + "/api/settings", {"kafka_mirror": False})
            self.assertEqual((code, body), (200, {"kafka_mirror": False, "wall_height_cm": 250, "infer_doors": True,
                                                  "ha_url": "", "ha_token": "", "ha_notify": True, "ha_token_set": False}))
            code, body = post(base + "/api/kafka/search", {"query": "lavadora"})
            self.assertEqual((code, body["ok"], body["reason"]), (200, False, "hub_down"))


class DockFramingTests(unittest.TestCase):
    def test_framed_navigation_needs_a_known_faustus_parent(self):
        from homehoard_server.app import check_request

        parent = "https://faustus.example.test"
        local = {"Host": "127.0.0.1:5196", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "iframe"}
        known = {**local, "Referer": parent + "/"}
        with tempdir() as tmp:
            origins = guard.FaustusOrigins(faustus_urls=[parent], cache_path=Path(tmp) / "dock-origins.json")
            with (patch.object(guard, "_default_faustus_origins", origins),
                  patch.object(guard, "urlopen", side_effect=ConnectionRefusedError)):
                self.assertIsNone(check_request("GET", known))
                self.assertIsNotNone(check_request("GET", {**local, "Referer": "https://evil.example/"}))
                self.assertIsNotNone(check_request("GET", {**known, "Sec-Fetch-Dest": "embed"}))


if __name__ == "__main__":
    unittest.main()
