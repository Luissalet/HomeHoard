# Conexión con Faustus y el Hub

Herramientas, ajustes del puente, permisos, relevos y lo que un agente puede deshacer. El [README](../README.es.md) dice qué es la app.

## Conexión con Faustus y la familia Hoard

**Propuestas.** Un agente puede trabajar en una propuesta: lo que cambia en los objetos, sus fichas, el mantenimiento y los kits se guarda aparte (`proposals.db` en la carpeta de datos) y se ve en su sitio en la portada y en las páginas de la habitación, el mueble, el objeto, el mantenimiento y los kits: el valor de antes tachado junto al nuevo y lo que llegaría como filas de la lista, con conservar y descartar en cada cambio. Sus lecturas ven sus propios cambios. La app añade las herramientas comunes `proposal_*` de la familia; el código está en `bridge/homehoard_server/proposals.py`.

**Cambios.** Lo que un agente escribe sin preguntar en los objetos, sus fichas, el mantenimiento, los kits y los álbumes queda sitio por sitio en `agent_journal.jsonl`, con lo que había y lo que hay. Cambios, en el Hub, deshace lo que quieras: un objeto, un encargo entero o la casa como estaba a una hora. `GET /api/agent/changes` lo lista, y `x-undo`, en el catálogo, dice antes si una herramienta tiene vuelta atrás.

**Materiales.** El Hub y las demás apps pueden ver y sacar los objetos, las habitaciones, los muebles, las tareas de mantenimiento, los kits, los préstamos, las entregas y el plano de la casa: el contenido y los kits en CSV o Markdown, las tareas como cita de calendario y la casa en GLB u OBJ. Un producto comprado se puede añadir a la casa, una imagen puede ser la foto de un objeto (`home_item_photo`) y un PDF, una foto o un documento se guardan con él (`home_item_add_paper`). La declaración está en `x-family.materials` del manifiesto y el código en `bridge/homehoard_server/family_materials.py`.

- **Puente MCP**. `bridge/mcp_server.py` funciona por stdio. Actualiza el catálogo desde `GET /api/agent/tools` y reenvía las llamadas a herramientas de HomeHoard a `POST /api/agent/call` con el token Bearer de la app (archivo por defecto `data/mcp-token`). Con el arranque automático activado, consultar el catálogo por primera vez o llamar a una herramienta puede arrancar el servidor local. Si se pierde la respuesta de una escritura, el puente devuelve `outcome_unknown` para que el agente lea el estado antes de reintentar. Véase la [API HTTP](API.md).
- **Grupos de herramientas**:

| Área | Herramientas |
| --- | --- |
| Buscar y leer | `home_find_item`, `home_list_location`, `home_item_details` (sin `set`), `home_inventory_status` |
| Inventario con fotos | `home_photo_inventory` |
| Cambiar | `home_add_item`, `item_add_from_purchase`, `home_update_item`, `home_move_item`, `home_item_details` (con `set`) |
| Equipaje | `home_check_list`, `home_kits` |
| Garantías y papeles | `home_warranties`, `home_item_papers`, `home_manual_search` |
| Mantenimiento | `maintenance_list`, `maintenance_add`, `maintenance_done`, `maintenance_undo`, `maintenance_update`, `maintenance_delete` (`confirm=true`), `maintenance_templates` |
| Etiquetas | `home_label_read`, `home_labels`, `home_label_sheet`, `home_label_print3d`, `home_label_slice`, `home_scan_move`, `home_phone_access` |
| Averías y piezas | `home_faults`, `home_item_parts`, `home_manual_pages` |
| Rollos de filamento | `home_filament` |
| Plano y 3D | `home_plan_openings`, `home_3d_scene`, `home_3d_locate`, `home_3d_export` |
| Home Assistant | `ha_list_entities`, `ha_get_state`, `ha_call_service`, `ha_watch` |

- **Hub**. Los papeles, manuales y avisos llegan a Kafka's Hoard a través del Hub. HomeHoard indica cuándo el Hub o Kafka no están disponibles. Emite `homehoard.item.added`, `homehoard.item.created`, `homehoard.maintenance.done`, `homehoard.maintenance.due`, `homehoard.fault.opened`, `homehoard.fault.fixed` y `homehoard.homeassistant.rule`. También emite `homehoard.maintenance.upcoming` una vez al día si hay tareas activas vencidas o que vencen en los próximos siete días. La agenda familiar (`GET /api/family/agenda`) muestra las tareas activas con fecha como entradas de día completo, con prioridad alta para las vencidas o de obligación legal y una clave para evitar duplicados con los avisos de Kafka.
- **Copiloto**. El servidor añade un botón flotante de Faustus a la aplicación web, las páginas de importación y Home Assistant y la vista 3D independiente. El panel funciona a través de Faustus y está disponible en el navegador del ordenador. En cada turno, la web comparte la página actual, el objeto, habitación o mueble abierto cuando está disponible y el texto de los campos visibles. Al terminar el turno solicita una sincronización y conserva el borrador. Con conexión, el formulario del objeto aplica solo los campos editados al registro del servidor.
- **Skills**. El manifiesto solicita `household-inventory-and-maintenance`. Si el puente tiene copias locales de skills, añade `skills_list`, `skill_read`, `skills_library` y `skills_assign` al catálogo MCP.

**Direcciones, elementos relacionados y enlaces de la familia.** La dirección de un objeto en la familia es `hoard://homehoard/item/<id>`; las habitaciones y los contenedores también tienen la suya (`hoard://homehoard/room/<id>`, `hoard://homehoard/container/<id>`). El manifiesto (`x-family.open`) le dice al Hub qué pantalla enseña cada una, así que un resultado de búsqueda o un enlace en otra aplicación abre ese objeto, esa habitación o ese contenedor. En la web del ordenador, la pantalla de un objeto enseña **Relacionado en la familia**: lo que las demás aplicaciones saben de él (su factura, su manual, la compra). El servidor construye la consulta con el objeto guardado y envía su nombre y nada más, en la esfera personal: ni la descripción, ni dónde se guarda, ni la ficha (marca, modelo, número de serie, tienda, precio, fechas, notas), ni las etiquetas. Las habitaciones, los contenedores, los objetos eliminados y las direcciones que no son de un objeto de esta casa se rechazan sin preguntar. Las referencias que guarda la ficha de un objeto (de dónde procede, el papel de su garantía) se enseñan como enlaces que abren el elemento en la aplicación que lo guarda. En el móvil, y con la casa de ejemplo, no se pregunta nada. Código: `bridge/homehoard_server/family_related.py`, `src/features/FamilyRelated.web.tsx`; pruebas: `bridge/test_family_related.py`, `tests/familyUri.test.mjs`.
