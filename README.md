# HomeHoard

[Español](README.es.md)

A fully local home inventory: record where things live and find them by name, room, furniture or by asking Faustus "Where did I put the Philips flashlight?".

## What it is

HomeHoard keeps a hierarchy of Home > Floor > Room > Furniture > Item, with photos, tags, quantities, appliance data sheets, warranties and maintenance tasks. No account or cloud service is needed.

The HomeHoard server (`python bridge/server.py`, loopback only, `127.0.0.1:5196` by default) stores the inventory and photos, serves the web app and answers Faustus. The web app syncs with it and keeps a browser copy for offline use. The mobile app uses SQLite on the device and transfers its data to the computer through a local JSON export. The interface is in Spanish or English, following the language of the browser or the phone. The [initial design of the data model, 2D plan and interface](HomeHoard_Spec-Tecnico_ModeloDatos-Plano2D-UI.md) is available as a historical reference in Spanish.

## What it does

**The house at a glance**
- The home page shows the plan with what each room holds, the latest things and what is pending: maintenance, purchases to put away, stock to replace and unfinished packing lists. Select a room on the plan to open it.
- On the computer, rooms and furniture are in a tree at the side, and the thing you choose opens in a panel next to the list. On the phone, the same pages use one column, with the rooms as a list and a bar at the bottom.
- Drag a thing to a room or a piece of furniture to move it, with **Undo**. Right click or a long press opens its actions, Space previews it and Ctrl K searches things, places and commands.

**Inventory from photos**
- **Inventory from photos**, in a room, a piece of furniture or a box, reads up to 8 photos with the vision model of this computer and proposes what is in them. The button **Photos** on the label page of a drawer or a room does the same on the phone.
- New things come with their name, quantity, tags and their piece of the photo. What was written down in another place is proposed as a move, and what there is more of, as a new quantity. You keep or discard each one; nothing is saved before.
- It also says what should be there and is not in the photos, leaving out what is on loan. Photos taken with the model off wait and are read when it is back.

**Inventory**
- Quick item entry with a photo, location chosen from context, tags, quantity and favourite flag; duplicate warnings and "save and add another".
- Accent-insensitive, multiword relevance search across names, notes, tags and locations; an empty search shows favourites and recent items.
- Quick quantity, move, favourite and delete actions; deletion is undoable (tombstones).
- Room and furniture views with nested contents. Manage tags and view inventory statistics in Settings.
- Labels for items, furniture and rooms, on paper or from the 3D printer (see “Labels”). The phone app still reads earlier QR labels offline.
- Filament spools counted in grams: what is left, where each one is and what each print used. What runs out goes to the shopping list.
- Portable JSON backup with embedded photos; older backup versions remain importable. Made from the web app next to the computer, it also carries what only the computer keeps: loans, reorder levels, saved searches, labels, faults, spools, the history of each object and the collections with their photos.
- An empty first launch; a sample home loads only when you select it.

**Labels**

- Every item, piece of furniture or room can carry a label with a short code that stays the same when the item is renamed or moved. Reading it with the phone camera opens its page (`/t/<code>`).
- The page of an item shows the photo, where it is, maintenance with a **Done** button, the warranty and the time left, the manual at the kept page or at the one about what is due, the invoice and other papers, printable parts and history.
- **It broke** opens a fault. From there you print the part linked in Vulcan with the settings of the last time, search its library for another, have a new one designed from a sentence or a photo next to a coin, add it to the shopping list, or close the fault with what was done.
- The page of a drawer, box or room shows what is inside. **Put things here** and **Take out** move items as they are scanned, and every move can be undone.
- Unused labels are printed and stuck first. When you scan one, the phone asks what it is and can take its photo.
- **Labels** (`/etiquetas`) makes a PDF for sticker sheets of 8 to 189 per page, rolls or other sizes, starting at the first free slot, and shows the sheet before printing. It also asks Vulcan for 3D labels: raised, two-colour or sunken, with a hole or a recess for adhesive, several per plate.
- When the link does not fit in a readable QR, the label carries only the code in a Data Matrix. The scanner of the page opens it; the phone camera does not.

**Collections**

- A collection has series, and each series its pieces: the ones at home and the ones that are missing. It opens at `/colecciones`, on the computer or on the phone.
- **Album**: the pieces in order, with what is missing in its slot, the repeats and the offer that has been seen. **List**: a row per piece, sortable, with condition, place, cost and value.
- **Import a list** from CSV, Excel, ODS or pasted text (“12 Name (version) x2”, with the series as headings). It recognises the columns, shows what is going to happen, and importing the same list again repeats nothing.
- **Add pieces**, many at once: typing “12, 14, 20-27, two of 31” or “all except 3 and 40-44”, tapping the slots, scanning barcodes or with a photo of several. The photo is cropped by itself, Kafka reads the text on this computer and each crop is compared with the list; several photos can be chosen at once and are read one after another while the first ones are reviewed. Everything is confirmed at a glance before it is saved.
- For each copy: condition, language, place in the home, page or pocket, cost, date, origin, photo and note. Looking for where something is also finds the pieces of the collections, and the label of a box says which ones it keeps.
- **Do I have it?** answers for the title of an advert, a number or a barcode: whether it is already there, which slot it fills, which half-owned lot brings it and what each new piece of a lot comes out at.
- **Look for the missing ones** asks Hermes to watch shops or second-hand listings with a highest price. What turns up shows in its slot. Putting the piece in stops the search.
- **Lots**: what is sold together, how many of its pieces are already at home and which are new.
- **Swap with someone** compares their list with yours and records the swap. **Sell** prepares a listing per copy in Mercator, with its photo and condition; it publishes nothing.
- **Value**: every figure has its date and where it comes from. What has no source is counted apart. **Printable report** makes the list for the insurance.
- Any change can be undone. Details and tools: [docs/COLLECTIONS.md](docs/COLLECTIONS.md).

**Phone access**

HomeHoard listens only on this computer until you turn it on in **Labels › Phone access**. Nothing is published on the internet.

- **Private network**: opens the app to your devices with Tailscale (`tailscale serve`), over HTTPS, at home and away. The page can use the live camera.
- **Home network**: opens another port (8196) that serves only the pages of the labels and the collections, and only to private addresses. Without HTTPS the browser does not allow the live camera: use the phone camera or a photo.

`HOMEHOARD_ALLOWED_HOSTS` adds other host names, separated by commas.

**Plan and 3D**
- Select an object in the 3D house and choose **Stock on the plan**. Numbered markers show movable stock. The list includes reserved and loaned quantities and records outside the open plan. Select a location to focus it, or **See them all** to see the group again. To move part of the stock, open the selected record and choose **By location**. Only records for the same material and unit are grouped.
- Editable SVG floor plan with rooms and furniture: zoom, drag, corner resizing, grid snapping.
- In the computer’s web app, open **Plan → 3D** or go to `/casa3d`. Look at the saved floor plan from outside or walk inside it, find objects, open their records, edit doors and windows, and download a GLB. `home_3d_locate` returns the camera position and a link that opens the view focused on the object. `home_3d_export` saves GLB or OBJ and can send an OBJ to Vulcan's Hoard through the Hub.

**Appliances, warranties and papers**
- Appliance card per object: brand, model, serial number, purchase date and shop, price, warranty end, manual link, consumables and spare parts, notes.
- Recorded warranty overview (`/warranties`, `home_warranties`) on the computer: filter by status, reference date, room or furniture, and set a horizon for warranties expiring soon. It shows days left, the recorded source and full location. It reads stored dates without inferring a legal term.
- Papers in Kafka's Hoard: link invoices, receipts, warranties and manuals to an object, see the warranty status with its basis and citation, upload papers, and search inside linked manuals with page citations.

**Maintenance**
- Tasks on an object, furniture, room or the home, every N days or months, optionally in a given month. A Maintenance page (overdue, this month, upcoming, by place), mark done with date, note, cost and who, history, pause and fixed dates.
- Templates marked as legal duties cite the applicable regulation (for example, the RITE for gas boilers and air conditioning). Other templates are marked as advice.
- Reminders through Kafka: with "Remind through Kafka" on (default) each active task is kept as one Kafka deadline, moved when marked done and closed when deleted or paused; if Kafka or the hub is away the change is queued and retried.

**Deliveries**

- Each line returned to a family app carries the item reference for that specific receipt line. Open an item from a package line to see its receipt and effective quantity. The return link highlights the same line in the receipt, and you can copy its address to share it.

- Search delivery history by package name, item or destination. The history keeps the room, container or item filter you opened it with.

- Home links directly to the latest receipt and shows how many items need replenishing and which purchase transfers are waiting.

- Replenishment orders show each line’s received and outstanding quantities with direct links to the receipts. Quantity corrections update those totals.
- The receipt links in a replenishment order focus the corresponding delivery line. The delivery receipt links back to the order.
- The delivery history can be searched by purchase order name. When an incoming receipt has no title of its own, it uses the order name and shows its date and destination.
- **Receive into inventory** records all or part of a tracked purchase and adds it to the room or container you choose. It opens the local receipt on completion. Unconfirmed receipts can be retried from the order.
- **Bring in a recorded package** lists receipts already recorded in the shipment tracker and still waiting for inventory. Choose its location to add the existing receipt and open the result.
- In **Bring in a recorded package**, use **Add all recorded packages** when several are available for the same location. The result links to each receipt and shows which packages still need a retry.
- The package selector shows the linked carrier shipment when available. Choose **Look up carrier shipment** on an inventory receipt to find and open the exact transport record.
- In **Purchase tracking**, filter orders by what is still to receive, what has been fully received or what is awaiting tracking confirmation.

- Restock shows the stock shortfall, quantities incoming on confirmed orders, and quantities still to order. The form proposes the uncovered quantity and can include quantities already ordered.

- **Send shortages to purchase tracking** creates a tracking order for selected items in Restock. The order keeps links in both directions. Retries reuse the original quantities.
- **Add shortages to the shopping list** in Restock (`home_restock_to_shopping`) sends the missing quantities to the kitchen app's shopping list. Each created line can be opened from here, and a repeat does not add it twice.

- **Correct quantity** on a receipt applies the difference to the linked stock record. The receipt shows both the original and the effective amount. An earlier delivery request still returns its original receipt.

- **Publish delivery location** adds a named room or container to family memory and returns its address and revision. `home_list_location` also returns each location’s native revision.

- **By location**, in the stock of an item, shows the places where the same material is stored and how much can be moved. Transfer a quantity and open the destination item. Loaned and reserved stock stays assigned to the source record.

- Open **Deliveries** from Home or **Receive stock** from an item. **Deliveries here** filters the history by its original destination and selects that destination when recording a package. **Deliveries** in an item shows the packages linked to it. Pick a room or container and record the quantities received, including fractions. The receipt opens the location and the stock record for each line. Connected apps can submit the same lines through `receive_delivery_lines` and recover the original receipt with `family_delivery_get`.

**Purchase reconciliation**

- **Reconcile delivery** prepares several lines from a receipt against a single transaction. The confirmed reconciliation can be opened from the receipt and each included item.
- The delivery form uses the shipment's project when available, with the option to choose another. Repeated purchase lines are sent as separate inventory receipt lines.
- Enter paid amounts in the transaction's currency using a decimal point or comma. The form converts them to minor units for reconciliation.
- The reconciliation form reads the remaining balance from the selected transaction. It suggests that amount for a stock item and can apply the unassigned balance to one delivery line.
- In a reconciliation, **Find supporting document in memory** attaches the selected document by its family address and revision.
- The reconciliation history shows the amount applied by each operation alongside the transaction totals. A delivery receipt also shows the matched amount on each paid line.

- Open **Reconcile purchase** from an item. Pick the shared project and the ledger transaction, then enter the quantity received and the amount paid in minor units. When the destination confirms the reconciliation, the item keeps a link to the movement with the matched and remaining amounts. This action uses the destination's `reconcile_purchase` tool.

**Packing lists and kits**

- **Finished reservations** shows the picked quantities and closure date. Finishing a reservation releases the stock and keeps its collection address.

- In a reservation, mark the whole allocation as picked or enter a partial quantity. Picked quantities remain recorded when you reopen or update the collection.
- **Mark all reserved stock as picked** records all current allocations in one action. The list still shows shortages and stays open until you finish it.
- In an open reservation, use **Shortages** or **To pick** to focus on what's unavailable or what still needs to be collected. Each filter shows its line count.

- **Update reservation** rechecks an open collection and allocates newly available stock. Existing allocations on other collections stay assigned to them.
- **Change reservation location** reallocates the reservation from a different room or container. It keeps the reservation address and all recorded picks.
- **Find materials in other locations** shows rooms that reduce shortages while preserving coverage of the other lines. You can apply one of those locations directly.
- **Include the whole home** allows one reservation to draw stock from several rooms in the same home. The selected location stays the destination for incoming deliveries.
- **Pick by room** lists what is still to collect in each room. Mark one room as picked while the other rooms stay pending.
- **Finish and deduct picked materials** records stock used in a repair or activity and closes the reservation. Reopening retains the consumption history and starts a fresh picking list.
- Opening a saved packing list by its address shows the list on its own. The back arrow returns to the saved kits and editor.
- Use **Copy reservation link** or **Copy receipt link** in the corresponding detail screen to share its exact family address.
- **Order missing materials** starts a purchase tracker from a reservation using its original project. It shows what is already incoming and links to the orders created for the reservation.
- The purchase order suggests the reservation's location when receiving stock. Both the order and delivery receipt link back to the original reservation.
- **Reopen reservation** restores a finished list under the same address, keeps its picked quantities and reserves the stock available now.

- A plan sent through `reserve_inventory` opens as a saved packing list with the reserved quantity, shortages and links to the stock items. Finishing the list releases its reservation.
- Compare requested quantities with recorded stock (`home_check_list`): repeated ids are combined and shortages are shown with full locations. The check reads one snapshot and changes nothing.
- Saved reusable kits (`home_kits`), searchable by name and notes, which can be combined. Open **Kits and gear** (`/kits`) in the connected web app to edit them and check stock. Temporary collection checkmarks leave stock unchanged. See [packing lists](docs/PACKING_LISTS.md) and [kit search](docs/kits-search.md).

**Purchases**
- `item_add_from_purchase` records a purchase (shop, price, date, source reference, warranty paper) and reuses an existing item when the source reference and name match. Without a matching place, the tool files it in the «Por colocar» room. In the web app, `#/add?name=...` opens the prefilled form for you to review and save.

**Home Assistant**
- On the computer, open **Settings → Home Assistant** or go to `/homeassistant` to connect an instance using its address and a long-lived token. The settings API returns only whether the token is set.
- Entities and states (`ha_list_entities`, `ha_get_state`), filtered by domain and by text, with unit and attributes; service calls (`ha_call_service`) for lights, climate, scripts and the rest.
- Rules «when X changes to Y, notify or call Z» (`ha_watch`): the server listens to the instance's event bus over WebSocket, and a matching change sends a notification through the family's notifications (toast, ntfy, Telegram or mail, with the hub's quiet hours and limits) and/or calls a service. Rules live in `data/homeassistant-rules.json`, accept a domain wildcard (`light.*`) and a cooldown. The page `/homeassistant` edits the connection, browses the devices, turns lights and switches on and off, calls a service and manages the rules; a rule can be started from a device. See [`docs/HOME_ASSISTANT.md`](docs/HOME_ASSISTANT.md).

**Appearance**
- Dark theme by default with the family's palette; a light palette is available in Settings. The header shows whether the home is synced with the computer, offline or on the device.

## Run it

Use Node.js 18.18 or newer for the app and Python 3.11+ for the server. The server uses the standard library. The stdio MCP bridge requires `mcp`; `pip install -r bridge/requirements.txt` installs `mcp` and `httpx`.

```sh
git clone https://github.com/Luissalet/HomeHoard.git
cd HomeHoard
npm install
npm run build:web
python bridge/server.py   # http://127.0.0.1:5196
```

On Linux and macOS, use `python3` instead of `python`.

To work on the web or phone app:

```sh
npm run web     # in the browser; finds the server on its default port
npm start       # Expo development server
npm run android
npm run ios
```

| Variable | Purpose |
| --- | --- |
| `HOMEHOARD_DATA_DIR` | Data folder (default `data/`). |
| `HOMEHOARD_PORT` | Server port (default `5196`). |
| `HOMEHOARD_WEB_DIR` | Exported web app (default `bridge/web`). |
| `HOARD_HUB_URL` | Override the family Hub URL. |
| `HOMEHOARD_URL`, `HOMEHOARD_TOKEN_FILE` | MCP bridge: local server URL and access token file. `HOMEHOARD_TOKEN` overrides the file. |
| `HOMEHOARD_BRIDGE_AUTOSTART` | Set to `0` to prevent the MCP bridge from starting the server. |
| `HOARD_COPILOT` | Set to `0` to disable the Faustus panel. |
| `HOMEHOARD_FAUSTUS_URL`, `HOARD_FAUSTUS_URL`, `HOARD_FAUSTUS_TOKEN` | Faustus relay settings. The app-specific URL takes precedence over the shared URL. |
| `HOARD_SKILLS` | Set to `0` to disable the bridge’s skill tools. |

The QR scanner uses `expo-camera`; adding its permission needs a new native build.

**How the computer holds the home**
- State lives in `data/home.json` (every record with `updated_at` and a `deleted_at` tombstone, atomic writes); photos are files in `data/photos/`. The access token (`data/mcp-token`) is created once and kept across restarts.
- `npm run build:web` exports the web app into `bridge/web/`, served at `/` with deep links.
- The web app loads the home from the server, keeps `localStorage` as an offline copy, pushes changes (debounced, retried) and polls for changes made by Faustus. Offline it says so and edits wait in the browser.
- Merge rule: per record the newest `updated_at` wins and a tombstone wins a tie. Photos become server files; the sample home is never sent.
- Import phone backups (versions 1–4) on the computer at `http://127.0.0.1:5196/importar` or from the backup section of **Settings** in the synced web app. Both merge by record. The `/importar` page preserves existing server photos when the backup omits them. On the phone or in a browser that has never synced, importing from Settings replaces the local inventory.

## Connect to Faustus and the Hoard family

**Proposals.** An agent can work on a proposal: what it changes in objects, their cards, maintenance tasks and kits is kept apart (`proposals.db` in the data folder) and shows in its place on the home, room, furniture, object, maintenance and kit pages: the old value struck through next to the new one, and the things that would arrive as rows of the list, with keep and discard for each change. Its reads see its own changes. The app adds the family's common `proposal_*` tools; the code is in `bridge/homehoard_server/proposals.py`.

**Changes.** What an agent writes at once in objects, their cards, maintenance tasks, kits and albums is kept place by place in `agent_journal.jsonl`, with the value before and after. Changes, in the Hub, takes back any of it: one object, a whole errand, or the home as it was at an hour. `GET /api/agent/changes` lists it, and `x-undo` in the catalogue says beforehand whether a tool can be taken back.

**Materials.** Objects, rooms, furniture, maintenance tasks, kits, loans, deliveries and the house plan can be previewed and exported by the Hub and the other apps: contents and kits as CSV or Markdown, tasks as a calendar entry, the house as GLB or OBJ. A bought product can be added to the home, an image can become the photo of an object (`home_item_photo`) and a PDF, photo or document can be filed with it (`home_item_add_paper`). The declaration is in `x-family.materials` of the manifest and the code in `bridge/homehoard_server/family_materials.py`.

- **MCP bridge**. `bridge/mcp_server.py` runs over stdio. It refreshes its tool list from `GET /api/agent/tools` and forwards HomeHoard tool calls to `POST /api/agent/call` with the app’s Bearer token (default file `data/mcp-token`). With autostart enabled, fetching the initial catalogue or calling a tool can start the local server. If a write loses its reply, the bridge returns `outcome_unknown` so the agent can read the current state before retrying. See the [HTTP API](docs/API.md).
- **Tool groups**:

| Area | Tools |
| --- | --- |
| Find and read | `home_find_item`, `home_list_location`, `home_item_details` (without `set`), `home_inventory_status` |
| Inventory from photos | `home_photo_inventory` |
| Change | `home_add_item`, `item_add_from_purchase`, `home_update_item`, `home_move_item`, `home_item_details` (with `set`) |
| Packing | `home_check_list`, `home_kits` |
| Warranties and papers | `home_warranties`, `home_item_papers`, `home_manual_search` |
| Maintenance | `maintenance_list`, `maintenance_add`, `maintenance_done`, `maintenance_undo`, `maintenance_update`, `maintenance_delete` (`confirm=true`), `maintenance_templates` |
| Labels | `home_label_read`, `home_labels`, `home_label_sheet`, `home_label_print3d`, `home_label_slice`, `home_scan_move`, `home_phone_access` |
| Faults and parts | `home_faults`, `home_item_parts`, `home_manual_pages` |
| Filament spools | `home_filament` |
| Plan and 3D | `home_plan_openings`, `home_3d_scene`, `home_3d_locate`, `home_3d_export` |
| Home Assistant | `ha_list_entities`, `ha_get_state`, `ha_call_service`, `ha_watch` |

- **Hub**. Papers, manuals and reminders reach Kafka's Hoard through the Hub. HomeHoard reports when the Hub or Kafka is unavailable. It emits `homehoard.item.added`, `homehoard.item.created`, `homehoard.maintenance.done`, `homehoard.maintenance.due`, `homehoard.fault.opened`, `homehoard.fault.fixed` and `homehoard.homeassistant.rule`. It also emits `homehoard.maintenance.upcoming` once a day when there are active tasks overdue or due within seven days. The family agenda (`GET /api/family/agenda`) lists active dated maintenance tasks as all-day entries, with high priority for overdue or legally required tasks and a key to deduplicate them against Kafka reminders.
- **Copilot**. The server adds a floating Faustus button to the web app, the import and Home Assistant pages, and the standalone 3D page. The panel runs through Faustus and is available in the computer’s browser. For each turn the web app shares the current page, the open object, room or furniture when available, and text from visible form fields. After a turn it requests a sync and preserves the draft. When online, the item form applies only the edited fields to the server record.
- **Skills**. The manifest requests `household-inventory-and-maintenance`. When the bridge has local skill copies, it adds `skills_list`, `skill_read`, `skills_library` and `skills_assign` to the MCP catalogue.

**Addresses, related records and family links.** An object's family address is `hoard://homehoard/item/<id>`; rooms and containers have one too (`hoard://homehoard/room/<id>`, `hoard://homehoard/container/<id>`). The manifest (`x-family.open`) tells the Hub which screen shows each, so a search result or a link in another app opens that object, room or container. On the computer's web app, an object's screen shows **Related across the family**: what the other apps know about it (its invoice, its manual, the purchase). The server builds the question from the stored object and sends its name and nothing else, in the personal sphere: not the description, the place it is kept, the card (brand, model, serial number, shop, price, dates, notes) or the tags. Rooms, containers, deleted objects and addresses that are not an object of this home are refused without asking. The references kept on an object's card (where it comes from, its warranty paper) are shown as links that open the record in the app that owns it. On the phone, and with the sample home, nothing is asked. Code: `bridge/homehoard_server/family_related.py`, `src/features/FamilyRelated.web.tsx`; tests: `bridge/test_family_related.py`, `tests/familyUri.test.mjs`.

## Architecture and checks

One `DataSource` interface has a mobile `expo-sqlite` implementation and a web implementation persisted to `localStorage` and synced with the server (`src/db/serverSync.ts`). Shared rules live in `src/db/` and `src/features/maintenanceCore.ts`; the server repeats them in `bridge/homehoard_server/`, and `tests/maintenance-cases.json` checks both sides. Maintenance templates live in `shared/maintenance-templates.json`. `bridge/homehoard_server/hoard_link/` is the vendored family library. `bridge/homehoard_server/homeassistant.py` holds the Home Assistant gateway (REST client, a small WebSocket client for the event bus, the rules and their notifications), and its page lives in `bridge/homehoard_server/static/homeassistant/`.

| Path | Contents |
| --- | --- |
| `app/`, `src/` | Expo / React Native app and web app |
| `bridge/` | Python server, MCP bridge and server tests |
| `shared/` | Maintenance templates |
| `docs/` | HTTP API, Home Assistant, packing lists and kit search |
| `tests/` | Node tests |

The Node tests use `--experimental-strip-types` and need a Node.js release that supports it.
```sh
npm test
npm run typecheck
python -m unittest discover -s bridge -p 'test_*.py'   # server
```

Limits: the phone stays local-only and moves data with JSON; papers, manuals and Kafka reminders need the computer, the hub and Kafka's Hoard; changes made to a mirrored deadline inside Kafka stay in Kafka; on an exact `updated_at` tie between two devices with different content each side keeps its own (tombstones excepted).

License: AGPL-3.0-or-later.

## Central memory

The manifest's `x-knowledge` block declares central-memory writes (`appliance`) and events available for indexing (`homehoard.item.created`, `homehoard.maintenance.done`).

The read-only `homehoard_link_health` tool takes no arguments. Its authenticated HTTP call returns the app ID and version without reading the inventory or contacting home services.
