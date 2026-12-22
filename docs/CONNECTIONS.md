# Connection with Faustus and the Hub

Tools, bridge settings, permissions, handoffs and what an agent can undo. The [README](../README.md) says what the app is.

## Connect to Faustus and the Hoard family

**Proposals.** An agent can work on a proposal: what it changes in objects, their cards, maintenance tasks and kits is kept apart (`proposals.db` in the data folder) and shows in its place on the home, room, furniture, object, maintenance and kit pages: the old value struck through next to the new one, and the things that would arrive as rows of the list, with keep and discard for each change. Its reads see its own changes. The app adds the family's common `proposal_*` tools; the code is in `bridge/homehoard_server/proposals.py`.

**Changes.** What an agent writes at once in objects, their cards, maintenance tasks, kits and albums is kept place by place in `agent_journal.jsonl`, with the value before and after. Changes, in the Hub, takes back any of it: one object, a whole errand, or the home as it was at an hour. `GET /api/agent/changes` lists it, and `x-undo` in the catalogue says beforehand whether a tool can be taken back.

**Materials.** Objects, rooms, furniture, maintenance tasks, kits, loans, deliveries and the house plan can be previewed and exported by the Hub and the other apps: contents and kits as CSV or Markdown, tasks as a calendar entry, the house as GLB or OBJ. A bought product can be added to the home, an image can become the photo of an object (`home_item_photo`) and a PDF, photo or document can be filed with it (`home_item_add_paper`). The declaration is in `x-family.materials` of the manifest and the code in `bridge/homehoard_server/family_materials.py`.

- **MCP bridge**. `bridge/mcp_server.py` runs over stdio. It refreshes its tool list from `GET /api/agent/tools` and forwards HomeHoard tool calls to `POST /api/agent/call` with the app’s Bearer token (default file `data/mcp-token`). With autostart enabled, fetching the initial catalogue or calling a tool can start the local server. If a write loses its reply, the bridge returns `outcome_unknown` so the agent can read the current state before retrying. See the [HTTP API](API.md).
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
