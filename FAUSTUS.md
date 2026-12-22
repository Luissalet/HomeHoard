# HomeHoard en Faustus

Para localizar un objeto, usa `home_find_item` con su nombre o una descripción breve. Para saber qué hay en una ubicación, usa `home_list_location`. Cita el camino devuelto por la herramienta y abre la ficha por su dirección de la familia cuando esté disponible. `home_saved_searches` guarda búsquedas con texto, etiquetas y ubicación opcional. Se pueden abrir por su dirección desde Buscar e Inicio.

## Inventario y existencias

- `home_photo_inventory` hace el inventario de una habitación, un mueble o una caja con fotos: pasa `location` y en `photos` las rutas de las fotos en este ordenador. Lo que ve se queda en una propuesta (`proposal`) para que la persona la revise en el sitio: cosas nuevas (`added`), las que estaban apuntadas en otro lado (`moved`) y aquello de lo que hay más (`more`). No repitas esos cambios con `home_add_item`. `missing` es lo que debería estar y no se ve: pregunta antes de moverlo o borrarlo. Con `status: "waiting"` el modelo está apagado y las fotos se guardan: vuelve a llamar con `look`.

- Con `home_stock_locations(item, map3d=true)`, `map3d.url` abre todas las ubicaciones del material en Casa 3D. Cada `locations[].point.url` centra una ficha sin perder el conjunto. Si `point` es nulo, esa ficha queda fuera del plano actual. Si `automatic` es verdadero, la posición es aproximada. Los totales incluyen las fichas fuera del plano. Usa `movable` de la ficha de origen antes de trasladar una cantidad y vuelve a consultar el reparto después.

- `home_reservation_status` recupera una reserva por su dirección o identificador, con su revisión, lo recogido y el estado de cierre. Sin identificador lista las reservas terminadas más recientes.

- `home_pick_reservation` fija lo recogido de una línea y una ficha asignada. La recogida conserva esas cantidades al actualizar la reserva.
- `home_pick_reserved_stock` anota como recogidas todas las cantidades asignadas de una reserva. Conserva las cantidades ya recogidas que superen la asignación vigente y no libera la reserva.
- `home_reservation_rooms` agrupa por habitación las asignaciones pendientes. Indica `room` en `home_pick_reserved_stock` para marcar solo esa habitación.
- `home_consume_reservation` descuenta el material recogido, cierra la reserva y devuelve su justificante. Repite el `request_id` para recuperar el mismo resultado. Al reabrir se mantienen los consumos y se reinician las marcas de recogida.
- Los filtros **Con faltantes** y **Por recoger** de Kits mantienen los índices originales de las líneas para registrar lo recogido.

- `home_refresh_reservation` recalcula las cantidades reservadas y pendientes de una recogida abierta a partir del plan original. Devuelve la nueva revisión de la recogida y conserva el justificante original del plan.
- Pasa `place` a `home_refresh_reservation` para reasignar una reserva desde otra ubicación. Conserva su dirección, el plan y lo recogido.
- `whole_home` en `home_refresh_reservation` amplía la reserva a las habitaciones de la misma vivienda. La ubicación elegida sigue siendo el destino de las entregas. Pasa `false` para volver a usar solo esa ubicación.
- `home_reservation_alternatives` devuelve habitaciones que reducen los faltantes de una reserva sin empeorar otras líneas. Permite comparar el material disponible antes de pasar `place` a `home_refresh_reservation`.
- La dirección de una recogida abre sus datos directamente. Desde la flecha de volver se llega a las listas guardadas y al editor.
- La reserva y el justificante de recepción permiten copiar sus direcciones de familia desde sus propias fichas.
- `home_reservation_restock` muestra los faltantes, las cantidades pendientes de llegar y los pedidos de la reserva. Pasa `collection` y los identificadores de línea como `items` a `home_track_restock` para pedir material con el ámbito y proyecto del plan.
- En los pedidos nacidos de una reserva, `home_restock_orders` y `home_deliveries` devuelven su referencia y la ubicación sugerida si sigue disponible.
- `home_reopen_reservation` recupera una reserva terminada por su identificador o dirección. Conserva lo recogido y recalcula la asignación del plan según las existencias disponibles.

- `home_stock_overview` reúne el número de artículos por reponer, el último justificante y los envíos de compra pendientes que muestra Inicio.

- `home_correct_delivery_quantity` aplica la diferencia de una línea del justificante a su ficha de existencias. `home_deliveries` muestra el ajuste y conserva la respuesta original para `family_delivery_get`.

- `home_stock_locations` agrupa las fichas del mismo material y unidad. `home_transfer_stock` traslada una cantidad disponible a otra ubicación y devuelve las dos fichas, con sus revisiones. El `request_id` permite reintentar el traslado y obtener la misma respuesta.

- `home_move_item` traslada un objeto. `home_move_items` mueve varios objetos por sus identificadores a la misma habitación, mueble o caja y devuelve el destino y los identificadores que no se han movido. En la interfaz, el traslado múltiple parte de Buscar o de una ubicación.
- `home_loans` registra un préstamo, lista los abiertos y registra devoluciones totales o parciales. Los préstamos conservan el lugar de devolución. La fecha prevista se puede cambiar o quitar desde el préstamo con la acción `reschedule`. Las devoluciones pendientes con fecha aparecen en la agenda familiar con un enlace directo. La búsqueda y las listas de recogida distinguen las unidades disponibles de las prestadas.
- `home_stocktake` muestra el recuento por habitación, mueble o caja. Se pueden aplicar varias cantidades físicas a la vez. Las unidades prestadas se conservan en el total y los demás campos de cada objeto se mantienen.
- `home_restock` guarda un mínimo por objeto y lista lo que falta según las unidades disponibles. La pantalla Reposición lleva a las fichas afectadas.
- Los faltantes suman las unidades del mismo material en toda la casa; `places` indica en cuántos sitios hay. `home_restock_to_shopping` manda a la lista de la compra solo lo que falta en total.
- `home_packing_progress` guarda y lista recogidas separadas por identificador, incluidas las combinaciones de kits. Cada una tiene una dirección de la familia y vuelve a comprobar las existencias al reanudarla desde Inicio. Conserva las marcas al margen de la definición reutilizable del kit y del inventario.

- `receive_delivery_lines` suma las cantidades efectivas de un bulto en su habitación o mueble, conservando las unidades de origen. Devuelve cada ficha resultante con su revisión y el localizador del justificante. En `details.applied`, cada referencia lleva el localizador de su línea exacta. `home_deliveries` muestra recepciones por destino original, ficha o justificante. Admite búsqueda por palabras y paginación con `q`, `offset` y `limit`. `line_refs` abre cada ficha en el contexto de la línea correspondiente del justificante. `family_delivery_get` recupera la respuesta original por `request_id`. Repetir el envío con los mismos datos devuelve ese justificante.
- Si la línea viene de otra app, `label` la suma al único material con ese nombre y unidad. Sin coincidencia crea una ficha por línea, aunque varias compartan la dirección del pedido.

- `reserve_inventory` reserva existencias de una habitación o mueble para un plan y devuelve lo reservado y lo que falta por línea en sus unidades originales. La referencia de recogida abre Kits con el plan, la ubicación y las fichas de inventario. Terminar la recogida libera su reserva.

## Aplicaciones de la familia

- `home_track_restock` envía los faltantes elegidos a `track_purchase_lines`, con su proyecto y moneda. Se puede reintentar con el mismo `request_id`. `home_restock_orders` recupera las líneas enviadas, el estado y la referencia del seguimiento. Para cada línea devuelve lo recibido en el inventario, lo pendiente y los justificantes que aportaron cantidades efectivas. `home_restock` devuelve `missing`, `on_order` y `to_order`. Envía `uncovered_only` para pedir únicamente la cantidad sin cubrir.
- `home_receive_restock_order` registra cantidades por línea de un pedido de reposición y las incorpora a la ubicación indicada. Usa las operaciones nativas del gestor de envíos y abre el justificante de Home. Para recuperar un intento pendiente basta con su `request_id`, disponible en `home_restock_orders`.
- `home_restock_source_receipts` lista los bultos que ya figuran en el seguimiento y siguen pendientes de incorporar. Pasa el identificador de un bulto en `receipt` a `home_receive_restock_order` para aprovechar ese registro y elegir su destino.
- `home_receive_restock_batch` incorpora los bultos registrados de un pedido a la ubicación indicada. Devuelve el estado y la referencia de cada justificante. Vuelve a indicar el mismo destino para recuperar los envíos pendientes.
- `home_delivery_transport` consulta el paquete de transporte de un justificante de Home si el origen lo ha vinculado. `home_restock_source_receipts` incluye ese dato para los bultos pendientes.
- `home_deliveries` busca también por nombre del pedido. `display_label` usa ese nombre cuando el bulto llega sin título propio.
- El campo `state` de cada pedido en `home_restock_orders` indica si el seguimiento está sin confirmar (`unconfirmed`), si queda algo por recibir o confirmar (`outstanding`) o si la recepción está completa (`received`).
- `home_restock_orders` incluye en cada justificante los índices y las cantidades efectivas de sus líneas. `home_deliveries` devuelve `restock_order` si el bulto procede de un pedido de Home.

- `home_publish_delivery_location` publica el nombre y la ruta de una habitación o mueble en la memoria. Devuelve una referencia con revisión utilizable en `receive_delivery_lines` y `reserve_inventory`. En `home_list_location` cada ubicación lleva su propia revisión.

- `home_purchase_choices` busca proyectos y movimientos desde la ficha. `home_reconcile_purchase` envía las cantidades e importes en unidades menores a `reconcile_purchase` del destino. Una conciliación desde un justificante conserva el resultado para las fichas incluidas. `home_purchase_reconciliations` recupera los importes confirmados y el enlace al movimiento con su revisión y localizador.
- Si el envío incluye un proyecto compartido, `home_deliveries` devuelve su proyecto, ámbito y flujo en `purchase_context`. La pantalla los reutiliza y conserva la diferencia entre las líneas físicas del justificante.
- El formulario acepta importes en la moneda del movimiento y los convierte a `paid_minor` antes de enviarlos.
- `home_purchase_balance` consulta la moneda y los importes conciliado y pendiente del movimiento en el receptor contable.
- Usa `home_purchase_documents` para buscar justificantes en la memoria y recuperar la referencia con revisión del documento elegido. Pásala como `payload.document` a la conciliación.
- `home_purchase_reconciliations` devuelve `applied_minor` y las líneas pagadas, con sus referencias de inventario, además del resultado acumulado del movimiento.

- `home_publish_appliance` publica el aparato en la memoria central por su dirección estable. Envía el nombre y la marca y el modelo registrados, y enlaza las referencias a documentos que ya figuran en la ficha.
- `home_memory_documents` consulta documentos de la memoria central y los vincula por su dirección al inventario. La búsqueda y el alta del documento de garantía también están en Papeles. `home_item_papers` devuelve la dirección de cada documento, y `home_manual_search` devuelve además el localizador de la página de la cita.
- `home_loan_contact` busca contactos y crea un compromiso de devolución desde el préstamo. Al devolver todas las unidades se puede cerrar el compromiso vinculado. La ficha permite abrirlo en Contactos.
- `item_add_from_purchase` archiva una compra procedente de otra aplicación y devuelve la dirección de la ficha. `home_purchase_inbox` muestra los objetos que esperan ubicación. El acceso **Por colocar** de Inicio abre esa selección para mover uno o varios directamente. Las direcciones de objetos, ubicaciones, tareas, kits y préstamos abren el elemento correspondiente.
- Colecciones. `collections` dice cuánto lleva cada una y, con `show`, qué falta o qué está repetido, con la lista lista para enviar. Para meter piezas usa `collection_add` con el texto tal como lo dice la persona («12, 14, 20-27, dos del 31»), primero con `preview: true`; `collection_photo` lee una foto de varias y `collection_import` una lista. Antes de recomendar comprar algo que se colecciona, llama a `collection_check` con el título y el precio: dice si ya lo tiene, qué hueco llena y si un lote a medias lo trae. `collection_watch` busca lo que falta con Hermes, `collection_trade` y `collection_sell` se ocupan de las repetidas y `collection_lots` de lo que se vende junto. `collection_value` no admite una cifra sin fecha y fuente: no pongas nunca una tuya. `collection_undo` deshace cualquier cambio con el `change` que devolvió.
- Etiquetas para lo físico. `home_label_read` dice qué es una etiqueta leída (cosa, cajón, habitación o sin estrenar), `home_labels` da, asigna o libera códigos, `home_label_sheet` hace el PDF de pegatinas desde el hueco libre y `home_label_print3d` las pide a Vulcan en 3D. `home_scan_move` guarda cosas en el orden en que se leen las etiquetas. `home_phone_access` dice cómo entra el móvil y abre o cierra la red privada y la de casa.
- Filamento: `home_filament` lleva los rollos de la impresora 3D, cada uno una cosa de la casa contada en gramos, con su sitio y su etiqueta. `save` lo apunta (con lo que queda o lo que pesa en la báscula), `use` descuenta lo que gastó una impresión una sola vez por `request_id` y manda a la lista de la compra lo que se acaba, `uses` lee en qué se fue, `finish` lo da por terminado y `order` pide más.
- Averías: `home_faults` abre, pide el repuesto a la lista de la compra y cierra. `home_item_parts` busca, vincula e imprime otra vez las piezas de Vulcan; con `action=design` Vulcan dibuja la que falta desde un texto o una foto y queda vinculada a la cosa. `home_manual_pages` encuentra y guarda la página útil del manual. `maintenance_undo` deshace el último «hecho».

El [README en castellano](README.es.md) describe la sincronización y el arranque. La [referencia HTTP](docs/API.md) documenta las rutas y el catálogo de herramientas.
