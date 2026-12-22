# HomeHoard server HTTP API

`bridge/server.py` listens on `127.0.0.1:5196` by default (`HOMEHOARD_PORT`). The family guard applies to GET, HEAD and
POST. It requires a loopback `Host` and checks that any non-null `Origin` is local. Using Fetch Metadata, it allows
cross-site top-level navigations and framed GET navigations in the [Faustus App Dock](#app-dock). Cross-site API
fetches and POST form navigations are rejected.

`OPTIONS` has a separate CORS preflight handler. It returns 204 for `/api/` paths with an HTTP origin on
`localhost` or `127.0.0.1` and an explicit port. Other preflights return 403.

Use `Authorization: Bearer <token>` for `POST /api/agent/call` and `GET /api/family/agenda` (default token file
`data/mcp-token`). The tool catalogue and browser routes are available without this token.

## The home

| Route | What it does |
|---|---|
| `GET /api/health`, `/api/status` | service, version, inventory status, store version / instance, whether the web export exists, Hoard Link block, `copilot` (true when the Faustus relay is on) |
| `GET /api/home` | the computer's copy of the home: `{instance, version, tables}` (households, homes, floors, rooms, containers, items, tags, itemTags, item_details, maintenance_tasks, maintenance_log, packing_kits) |
| `GET /api/home/version` | `{version, instance}`, cheap to poll |
| `POST /api/home/sync` | `{base_version, records, photos}`: merge the web app's changes (the most recent change of each record wins) and return the new state |
| `POST /api/home/item-patch` | `{id, patch}`: atomically change only submitted item fields on the current computer row; returns `{ok, state}`. Fields: `name`, `description`, `quantity`, `room_id`, `container_id`, `photo_uri`, `favorite`, `tagIds`; null and empty tag lists retain their clearing meaning. Photos use the existing data-image or stored-photo representation. |
| `POST /api/import` | merge a JSON backup (versions 1–4) by record and preserve existing server photos when the backup omits them. `collections: {tables, photos}` puts the collections back, one undoable change for each |
| `GET /api/collecting/backup` | `{tables}`: every row of the collections, for the backup of the web app. Not served to the phone |
| `GET /photos/<id>` | an object's photo |
| `GET /importar` | the import page |
| `GET /api/settings`, `POST /api/settings` | `kafka_mirror`, `wall_height_cm`, `infer_doors`, `ha_url`, `ha_token`, `ha_notify`. The Home Assistant token is never returned: it comes back empty with `ha_token_set` |
| `GET /api/homeassistant/status` | `{configured, url, token_set, connected, rules, last_event, last_error, last_notify}`; with `?probe=1` it also asks the instance (`reachable`, `version`, `location_name`, `entities`) |
| `GET /homeassistant` | the Home Assistant page: connection, entities, service calls and rules |
| `GET /api/kafka/status`, `POST /api/kafka/search`, `/api/kafka/upload`, `/api/kafka/mirror/run` | papers and reminders through the hub |
| `GET /api/maintenance/templates` | maintenance templates |
| `POST /api/ui/call` | `{tool, arguments}`: the web app runs a tool without the token |

## House in 3D

| Route | What it does |
|---|---|
| `GET /casa3d` | browser viewer. `?objeto=<id>` focuses an item and `?embed=1` opens the embedded view |
| `GET /api/house3d/scene` | full geometry, optionally for `?home=<id or name>` |
| `GET /api/house3d/locate` | search by `q` or item ID and return matches with camera positions and links |
| `GET /api/house3d/stock?item=<id>` | return the same stock group, totals and 3D locations as `home_stock_locations(item, map3d=true)` |
| `GET /api/house3d/export.glb`, `GET /api/house3d/export.obj` | download the model. Optional query fields are `home`, `items` and `scale` (OBJ only) |
| `POST /api/house3d/export` | save a model under the data directory. Accepts the same arguments as `home_3d_export` |
| `GET /api/house3d/vulcan` | whether Vulcan's Hoard can accept an export through the Hub |
| `POST /api/house3d/openings` | read or edit doors, windows and wall settings. Accepts the same arguments as `home_plan_openings` |

Stock groups use the material source and unit, so matching names alone never
merge quantities. `map3d.totals` covers all matching records including those
outside the open home. Each of `quantity`, `movable`, `reserved` and `loaned`
is null when its sum is unknown. Use `locations[].movable` when choosing how
much to transfer from an individual record.

`map3d.url` opens the group in Casa 3D. Each location has a `point` with
its floor, scene coordinates and a URL focusing that record within the group.
`automatic` marks a room or cabinet positioned by the layout engine. A null
point means that the record is outside the current plan. The links show the
current stock when opened.

## Agent

| Route | What it does |
|---|---|
| `GET /api/agent/tools` | the tool catalogue and instructions |
| `POST /api/agent/call` | `{name, arguments, caller?}`: run one tool (bearer token) |
| `GET /api/family/agenda?from&to&sphere` | maintenance tasks as agenda items (bearer token) |
| `POST /api/family/agenda/change` | `{id, action: move\|done\|reopen, start?}`: a task moved or done from the family calendar; answers `undo` (bearer token) |

## Inventory from photos

The same routes exist under `/api/t/looks` for the phone pages, on the home network port too.

| Route | What it does |
|---|---|
| `POST /api/photo-looks` | `{place: "container:<id>", photos: [data URL, …], note?, lang?}`: keep the photos and look at them in the background. Answers `{look}` |
| `GET /api/photo-looks?place=<kind>:<id>` | the looks at a place that still say something: `status` (`looking`, `waiting`, `failed`, `done`), `added`, `moved`, `more`, `same`, `missing`, and in each thing whether it is still `pending` |
| `GET /api/photo-looks/<id>`, `/<id>/photo/<n>`, `/crop/<item>` | one look, one of its photos, the piece of photo of a new thing |
| `POST /api/photo-looks/<id>/again` | look again at photos that were waiting or failed |
| `POST /api/photo-looks/<id>/crops` | `{crops: {<item>: data URL}}`: the pieces cut by the page when the server has no Pillow |
| `POST /api/photo-looks/<id>/decide` | `{keep: [item, …] \| "all", discard: …}` |
| `POST /api/photo-looks/<id>/forget` | drop the photos and what was said of them; what is proposed stays |

The photos wait in `<data>/photo-looks` and go after 14 days. When a look finishes it replaces the earlier ones of its place; what was already
proposed and is seen again is the same change, not a second one.

## Faustus copilot (`/api/copilot/*`)

The vendored Hoard Link `CopilotRelay` (standard library), wired in by `bridge/homehoard_server/copilot.py`; absent with `HOARD_COPILOT=0`. Behind the same family
guard as everything above, no token (like the web app).

| Route | What it does |
|---|---|
| `GET /api/copilot/info` | `{app_id: "homehoard", app_name, data_space_id, panel_url, server, tool_server_id, settings_url}`; the data space id is stable (`data/copilot-space-id`); 503 when Faustus cannot be reached |
| `GET /api/copilot/panel.js` | the `<faustus-chat>` element, served by Faustus through the relay |
| `POST /api/copilot/proxy` | `{path, method, headers?, body? \| raw_body?, content_type?}` to Faustus. Chat turns stream as Server-Sent Events. The Faustus token stays on the server and the relay supplies the origin. Allowed paths include `/api/hoard-copilot/`, `/api/chat/`, `/api/session/`, `/api/sessions/` and the exact endpoints `/api/session`, `/api/sessions`, `/api/chat_stream` and `/api/upload` |
| `GET /api/copilot/launcher.js` | the floating button and side panel script |
| `GET /copilot.js` | the page script (`window.hoardCopilot`) |

With the relay enabled, the server adds the page script and launcher before `</body>` on the exported web app and its
single-page fallback, `/importar`, `/homeassistant` and the standalone 3D viewer.

The page side is `window.hoardCopilot` (`bridge/homehoard_server/static/copilot.js`): `context(base)` returns `project`
(the home), `active_objects` (the open object, room or furniture, read from `GET /api/home`) and `view` (`page`,
`summary`, `view.editor`). After each turn it requests a browser sync with the computer.

An unknown URL id with no computer or browser row has no active object. A verified row in the browser's persisted offline store may be sent with `unsynced: true`. The item form compares against its saved baseline, preserves dirty fields as native updates arrive, and sends only edited fields through the atomic patch route while online. A later edit during Save remains on screen for the next Save. The offline and local record paths use the usual record merge on reconnection.

The context captures its route, form values, local rows, heading and date before awaiting the computer. Navigating during that read does not replace the original turn's screen or pending draft; the next context request reads the new screen.

## Labels

The pages of the labels, on the computer, through the private network and on the port of the home network. That last port
serves only this table, `/photos/<id>` and `/icon.png`; everything else there is 404.

| Route | What it does |
|---|---|
| `GET /t/<code>`, `/T/<code>`, `/t/` | the page of a label; without a code, the scanner and a search |
| `GET /api/t/<code>` | what the label is: `kind` (`item`, `container`, `room`, `blank`) with its place, maintenance, card, faults, parts and history, or what is inside |
| `GET /api/t/<code>/papers`, `/parts`, `/manual?q=` | invoice, warranty and manual from Kafka; printable parts from Vulcan; pages of the manual about `q`, or about what is broken or due |
| `GET /api/t/<code>/doc/<doc>/<n>.png`, `/doc/<doc>/file` | a page of a linked paper as a picture, or the original |
| `GET /api/t/find?q=`, `/api/t/code?kind=&id=`, `/api/t/read?text=` | things and places by name; the code of one; the code inside a scanned text, earlier QR labels included |
| `POST /api/t/call` | `{tool, arguments}` for the tools a phone uses (`PHONE_TOOLS` in `labels.py`) |
| `POST /api/t/new`, `/api/t/photo` | `{code, name, location, photo?}` turns an unused label into a new item; `{item, photo}` changes a photo |

Only on the computer and the private network:

| Route | What it does |
|---|---|
| `GET /etiquetas?de=item:<id>,container:<id>,room:<id>` | the page that makes labels, with those selected |
| `GET /api/labels/things` | things, rooms, sheet sizes and phone access for that page |
| `POST /api/labels/preview` | the sheet as SVG pages, with the same arguments as `home_label_sheet` |
| `GET /api/labels/pdf/<name>` | a PDF made by `home_label_sheet` |
| `GET /averia/<fault id>` | redirects to the thing, at its faults |

A name other than loopback is accepted when it is this computer's name in the private network and the app is published
there, or when it is in `HOMEHOARD_ALLOWED_HOSTS`.

## App Dock

The server can be framed inside the Faustus App Dock: a framed navigation (`iframe`/`frame`, GET only) passes the request guard (`check_request`) when the page that opens it is a known Faustus origin, the same rule as the family's common guard. Foreign origins and `embed`/`object` frames are still rejected. Covered by `bridge/test_http_sync.py::DockFramingTests`.

The bridge test suite (`npm run test:server`) supplies its own loopback Faustus for relay tests and a reserved,
non-listening port for the 503 checks. Both use a stubbed Hub placement response. The framing test supplies
its own parent origin and temporary placement cache, so it can run against any local Faustus configuration.

## Collections

Also served on the port of the home network. Tools and rules: [COLLECTIONS.md](COLLECTIONS.md).

| Route | What it does |
|---|---|
| `GET /colecciones[/<id>]?pieza=&serie=&ver=missing\|repeated\|watched&meter=1` | the page of the collections |
| `GET /colecciones/pieza/<id>`, `/colecciones/ejemplar/<id>` | goes to the album of that piece or copy |
| `GET /colecciones/<id>/informe?lang=&desde=` | the printable report, optionally only from an amount |
| `GET /api/collecting` | the collections with their progress and value, the places of the home and the phone address |
| `GET /api/collecting/<id>` | one collection whole: series, pieces with their copies, lots and last changes |
| `POST /api/collecting/call` | `{tool, arguments}` for the `collection*` tools |
| `POST /api/collecting/photo` | `{collection, image, boxes, codes, series}`: which piece is in each box of a photo; the photo is not kept |
| `POST /api/collecting/table` | `{name, data}`: the first sheet of an `.xlsx` or `.ods` as tab-separated text |
| `GET /api/collecting/photo/<name>` | the picture of a copy |
