# HomeHoard

[English](README.md)

Inventario doméstico totalmente local: anota dónde está cada cosa y encuéntrala por nombre, habitación, mueble o preguntándole a Faustus «¿Dónde dejé la linterna Philips?».

## Qué es

HomeHoard guarda una jerarquía Casa > Planta > Habitación > Mueble > Objeto, con fotos, etiquetas, cantidades, fichas de electrodomésticos, garantías y tareas de mantenimiento. No necesita cuenta ni servicio en la nube.

El servidor de HomeHoard (`python bridge/server.py`, solo en loopback, `127.0.0.1:5196` por defecto) guarda el inventario y las fotos, sirve la aplicación web y responde a Faustus. La web se sincroniza con el servidor y conserva una copia en el navegador para trabajar sin conexión. La app móvil usa SQLite en el dispositivo y transfiere los datos al ordenador mediante una exportación JSON local. La interfaz está en castellano o en inglés, según el idioma del navegador o del móvil. El [diseño inicial del modelo de datos, el plano 2D y la interfaz](HomeHoard_Spec-Tecnico_ModeloDatos-Plano2D-UI.md) se conserva como referencia histórica.

## Qué hace

**La casa de un vistazo**
- La portada enseña el plano con lo que guarda cada habitación, lo último que se ha guardado y lo pendiente: mantenimiento, compras por colocar, lo que hay que reponer y las recogidas a medias. Al pulsar una habitación en el plano, se abre.
- En el ordenador, las habitaciones y los muebles están en un árbol al lado, y la cosa que eliges se abre en un panel junto a la lista. En el móvil, las mismas páginas van en una columna, con las habitaciones en lista y una barra abajo.
- Arrastra una cosa a una habitación o un mueble para moverla, con **Deshacer**. El botón derecho o una pulsación larga abre sus acciones, Espacio la enseña y Ctrl K busca cosas, sitios y órdenes.

**Inventario con fotos**
- **Inventariar con fotos**, en una habitación, un mueble o una caja, lee hasta 8 fotos con el modelo de visión de este ordenador y propone lo que hay en ellas. El botón **Fotos** de la página de la etiqueta de un cajón o una habitación hace lo mismo desde el móvil.
- Lo nuevo viene con su nombre, su cantidad, sus etiquetas y su trozo de foto. Lo que estaba apuntado en otro sitio se propone como traslado, y aquello de lo que hay más, como cantidad nueva. Cada cosa se conserva o se descarta; antes no se guarda nada.
- También dice qué debería estar y no sale en las fotos, sin contar lo prestado. Las fotos hechas con el modelo apagado esperan y se leen cuando vuelve.

**Inventario**
- Alta rápida de objetos con foto, ubicación elegida según el contexto, etiquetas, cantidad y marca de favorito; avisos de duplicados y «guardar y añadir otro».
- Búsqueda por relevancia, sin acentos y de varias palabras, en nombres, notas, etiquetas y ubicaciones; con la búsqueda vacía se muestran favoritos y recientes.
- Acciones rápidas de cantidad, mover, favorito y borrar; el borrado se puede deshacer (marcas de borrado).
- Vistas de habitación y mueble con contenido anidado. En Ajustes puedes gestionar las etiquetas y consultar las estadísticas del inventario.
- Etiquetas para cosas, muebles y habitaciones, en papel o en la impresora 3D (ver «Etiquetas»). La app del móvil sigue leyendo las etiquetas QR anteriores sin conexión.
- Rollos de filamento contados en gramos: lo que queda, dónde está cada uno y en qué se ha ido. Lo que se acaba pasa a la lista de la compra.
- Copia de seguridad JSON portátil con las fotos incrustadas; las versiones antiguas siguen siendo importables. Hecha desde la web con el ordenador, lleva también lo que solo guarda él: préstamos, mínimos, búsquedas guardadas, etiquetas con código, averías, bobinas, la historia de cada objeto y las colecciones con sus fotos.
- Primer arranque vacío; la casa de ejemplo solo se carga si la eliges.

**Etiquetas**

- Cada cosa, mueble o habitación puede llevar una etiqueta con un código corto que no cambia aunque la cosa cambie de nombre o de sitio. Al leerla con la cámara del móvil se abre su página (`/t/<código>`).
- La página de una cosa enseña la foto, dónde está, el mantenimiento con su botón **Hecho**, la garantía y lo que queda, el manual por la página guardada o por la que habla de lo que toca, la factura y los demás papeles, las piezas para imprimir y el historial.
- **Se ha roto** abre una avería. Desde ella se imprime la pieza vinculada en Vulcan con los ajustes de la última vez, se busca otra en su biblioteca, se diseña una nueva diciendo qué es o con una foto junto a una moneda, se pide a la lista de la compra o se cierra con lo que se hizo.
- La página de un cajón, una caja o una habitación enseña lo que hay dentro. **Meter aquí** y **Sacar** mueven las cosas según se van leyendo, y cada movimiento se puede deshacer.
- Las etiquetas sin estrenar se imprimen y se pegan primero. Al leer una, el móvil pregunta qué es y puede hacerle la foto.
- **Hacer etiquetas** (`/etiquetas`) prepara un PDF para hojas de pegatinas de 8 a 189 por página, rollos u otras medidas, empezando en el hueco que quede libre, y muestra la hoja antes de imprimirla. También pide a Vulcan etiquetas 3D en relieve, a dos colores o hundidas, con agujero o hueco para adhesivo, varias por placa.
- Si el enlace no cabe en un QR legible, la etiqueta lleva solo el código en un Data Matrix. Esa la abre el lector de la página, no la cámara del móvil.

**Colecciones**

- Una colección tiene series, y cada serie sus piezas: las que están en casa y las que faltan. Se abre en `/colecciones`, en el ordenador o en el móvil.
- **Álbum**: las piezas en su orden, con lo que falta en su hueco, las repetidas y la oferta que se haya visto. **Lista**: una fila por pieza, ordenable, con estado, sitio, coste y valor.
- **Importar una lista** desde CSV, Excel, ODS o texto pegado («12 Nombre (versión) x2», con las series como títulos). Reconoce las columnas, enseña qué va a pasar y volver a importar la misma lista no repite nada.
- **Meter piezas** muchas a la vez: escribiendo «12, 14, 20-27, dos del 31» o «todas menos 3 y 40-44», tocando los huecos, leyendo códigos de barras o con una foto de varias. La foto se recorta sola, Kafka lee el texto en este ordenador y cada recorte se compara con la lista; se pueden elegir varias fotos a la vez y se leen una detrás de otra mientras se repasan las primeras. Se confirma todo de un vistazo antes de guardar.
- De cada ejemplar: estado, idioma, sitio de la casa, hoja o funda, coste, fecha, procedencia, foto y nota. Al buscar dónde está algo también salen las piezas de las colecciones, y la etiqueta de una caja dice cuáles guarda.
- **¿La tengo?** contesta con el título de un anuncio, un número o un código: si ya está, qué hueco llena, qué lote a medias la trae y a cuánto sale cada pieza nueva de un lote.
- **Buscar las que faltan** pide a Hermes que vigile tiendas o segunda mano con un precio máximo. Lo que aparece se ve en su hueco. Al meter la pieza se deja de buscar.
- **Lotes**: lo que se vende junto, cuántas piezas suyas ya están en casa y cuáles son nuevas.
- **Cambiar con alguien** compara su lista con la tuya y anota el cambio. **Vender** prepara en Mercator un anuncio por ejemplar, con su foto y su estado; no publica nada.
- **Valor**: cada cifra lleva su fecha y de dónde sale. Lo que no tiene fuente se cuenta aparte. **Informe para imprimir** hace la relación para el seguro.
- Cualquier cambio se puede deshacer. Detalles y herramientas, en [docs/COLLECTIONS.md](docs/COLLECTIONS.md).

**Acceso desde el móvil**

HomeHoard sigue escuchando solo en este ordenador hasta que lo activas en **Hacer etiquetas › Acceso desde el móvil**. No se publica nada en internet.

- **Red privada**: abre la app a tus dispositivos con Tailscale (`tailscale serve`), por HTTPS, dentro y fuera de casa. La página puede usar la cámara en directo.
- **Red de casa**: abre otro puerto (8196) que solo sirve las páginas de las etiquetas y las colecciones, y solo a direcciones privadas. Sin HTTPS el navegador no deja usar la cámara en directo: se usa la cámara del móvil o una foto.

`HOMEHOARD_ALLOWED_HOSTS` añade otros nombres de host separados por comas.

**Plano y 3D**
- En la casa en 3D, selecciona un objeto y pulsa **Existencias en el plano**. Los puntos numerados muestran la cantidad disponible para trasladar. La lista separa las reservas y préstamos e incluye las fichas fuera del plano. Pulsa una ubicación para acercarte o **Ver conjunto** para volver al grupo. Para mover una parte abre la ficha elegida y entra en **Por ubicación**. Solo se agrupan fichas del mismo material y unidad.
- Plano SVG editable con habitaciones y muebles: zoom, arrastre, redimensionado por esquinas y ajuste a cuadrícula.
- En la web del ordenador, abre **Plano → 3D** o entra en `/casa3d`. Puedes ver el plano guardado desde fuera o caminar por dentro, buscar objetos, abrir sus fichas, editar puertas y ventanas y descargar un GLB. `home_3d_locate` devuelve la posición de la cámara y un enlace que abre la vista centrada en el objeto. `home_3d_export` guarda GLB u OBJ y puede enviar un OBJ a Vulcan's Hoard a través del Hub.

**Electrodomésticos, garantías y papeles**
- Ficha de electrodoméstico por objeto: marca, modelo, número de serie, fecha y tienda de compra, precio, fin de garantía, enlace al manual, consumibles y recambios, notas.
- Consulta de garantías registradas (`/warranties`, `home_warranties`) en el ordenador. Puedes filtrar por estado, fecha de referencia, habitación o mueble, y fijar un horizonte para las que caducan pronto. Muestra los días restantes, el origen registrado y la ubicación completa. Lee las fechas guardadas sin deducir plazos legales.
- Papeles en Kafka's Hoard: enlaza facturas, recibos, garantías y manuales a un objeto, consulta el estado de la garantía con su base y cita, sube papeles y busca dentro de los manuales enlazados con citas de página.

**Mantenimiento**
- Tareas sobre un objeto, mueble, habitación o la casa, cada N días o meses, opcionalmente en un mes concreto. Pestaña Mantenimiento (vencidas, este mes, próximas, por lugar), marcar como hecha con fecha, nota, coste y quién, historial, pausa y fechas fijadas a mano.
- Las plantillas marcadas como obligaciones legales citan la norma aplicable (por ejemplo, el RITE para calderas de gas y aire acondicionado). Las demás se marcan como recomendaciones.
- Avisos mediante Kafka: con «Avisar mediante Kafka» activado (por defecto) cada tarea activa se guarda como un plazo de Kafka, se mueve al marcarla como hecha y se cierra al borrarla o pausarla; si Kafka o el hub no están disponibles, el cambio queda en cola y se reintenta.

**Recepciones**

- Cada línea que devuelve una recepción a otra aplicación lleva el localizador de su ficha en el justificante. Al abrir una ficha desde una línea de un bulto, la ficha muestra el justificante y la cantidad efectiva de esa línea. El enlace de vuelta destaca la misma línea y puedes copiar su dirección para compartirla.

- El historial busca bultos por nombre, artículo o destino. La búsqueda conserva el filtro de la habitación, mueble o ficha desde el que se abrió.

- Inicio muestra el último justificante con acceso directo, el número de artículos por reponer y los envíos de compra pendientes.

- Cada línea de un pedido de reposición muestra cuánto se ha recibido en el inventario, qué queda pendiente y qué justificantes aportaron las cantidades. Los ajustes del justificante actualizan el total.
- Desde el pedido puedes abrir la línea correspondiente del justificante y volver al pedido desde la recepción.
- En el historial puedes buscar por nombre del pedido. Si el justificante llega sin nombre propio, se muestra el del pedido junto con la fecha y el destino.
- **Recibir en el inventario** registra todo o parte de un pedido en seguimiento y lo incorpora a la habitación o el mueble que elijas. Al terminar abre el justificante. Si queda pendiente, puedes reintentar desde el mismo pedido.
- **Traer bulto registrado** muestra los bultos que ya figuran en el seguimiento y están pendientes de incorporar. Elige la ubicación para guardar el bulto y abrir su justificante.
- En **Traer bulto registrado**, usa **Incorporar todos los bultos registrados** cuando haya varios para la misma ubicación. El resultado enlaza cada justificante y muestra qué bultos siguen pendientes.
- Al elegir un bulto registrado se muestra su transporte si está vinculado. Desde el justificante, **Consultar transporte** permite encontrar y abrir el paquete exacto.
- En **Seguimientos de compra** puedes filtrar los pedidos por recibir, los que ya se han recibido y los que aún no tienen seguimiento confirmado.

- Reposición separa la falta física, las cantidades en camino de pedidos confirmados y lo que queda por pedir. El envío propone la parte sin cubrir. Puedes incluir las cantidades ya pedidas desde el formulario.

- **Enviar faltantes a seguimiento** crea un seguimiento de compra desde Reposición con los artículos elegidos. El pedido conserva los enlaces de ida y vuelta y se puede reintentar con las cantidades originales.
- **Añadir faltantes a la lista de la compra**, en Reposición (`home_restock_to_shopping`), envía las cantidades que faltan a la lista de la compra de la app de cocina. Cada línea creada se abre desde aquí y repetir el envío no la duplica.

- **Corregir cantidad** en un justificante aplica la diferencia a la ficha enlazada. El justificante muestra la cantidad original y la efectiva. Las respuestas a envíos anteriores conservan la cantidad recibida en ese momento.

- **Publicar ubicación para entregas** hace que el nombre de una habitación o un mueble se pueda consultar en la memoria de la familia. Devuelve su dirección y revisión. `home_list_location` también devuelve la revisión nativa de la ubicación.

- **Por ubicación**, en las existencias de la ficha, muestra dónde está guardado el mismo material y cuánto se puede trasladar. Puedes mover una parte y abrir la ficha de destino. Las cantidades prestadas o reservadas se quedan asignadas a su ficha de origen.

- Abre **Recepciones** desde Inicio o **Recibir existencias** desde una ficha. **Recepciones aquí** filtra el historial por el destino original y lo preselecciona al registrar un bulto. **Recepciones**, en una ficha, muestra los bultos que la alimentaron. Elige la habitación o el mueble y registra las cantidades que han llegado, incluidas las fracciones. El justificante abre la ubicación y la ficha exacta de cada línea. Las aplicaciones de la familia pueden enviar esas líneas con `receive_delivery_lines` y recuperar el justificante con `family_delivery_get`.

**Conciliación de compras**

- **Conciliar bulto** prepara varias líneas de un justificante contra un mismo movimiento. La conciliación confirmada se puede abrir desde el justificante y cada ficha incluida.
- Si el bulto trae un proyecto, la conciliación lo propone y permite cambiarlo. Las líneas repetidas de una compra se concilian como líneas distintas del justificante.
- Introduce el importe pagado en la moneda del movimiento, con coma o punto decimal. Home lo convierte a unidades menores para conciliar.
- El formulario consulta el saldo pendiente del movimiento. Lo propone al conciliar un objeto y permite aplicar el saldo sin repartir a una línea del bulto.
- En una conciliación, **Buscar justificante en la memoria** adjunta el documento elegido con su dirección de familia y su revisión.
- El historial distingue cuánto se aplicó en cada conciliación y cuánto lleva conciliado el movimiento. El justificante muestra también el importe conciliado en cada línea pagada.

- Abre **Conciliar compra** desde una ficha. Elige el proyecto y el movimiento contable e indica la cantidad recibida y el importe pagado en unidades menores de esa moneda. Cuando el destino confirma la conciliación, la ficha conserva el enlace al movimiento y muestra los importes conciliado y pendiente. La acción usa `reconcile_purchase` en el destino.

**Listas de equipaje y kits**

- **Reservas terminadas** permite volver a una recogida con sus cantidades recogidas y su fecha de cierre. El cierre libera las existencias y conserva la dirección de la recogida.

- En una reserva puedes marcar toda una asignación como recogida o anotar una cantidad parcial. Las marcas se conservan al recuperar o actualizar la recogida.
- **Marcar todo lo reservado como recogido** anota las asignaciones actuales de una vez. La recogida sigue abierta y muestra el material que falta hasta que la termines.
- En una reserva abierta, **Con faltantes** muestra las líneas sin material suficiente y **Por recoger** las que todavía tienen material reservado pendiente de recoger. Cada filtro indica cuántas líneas hay.

- **Actualizar reserva** vuelve a comprobar una recogida abierta y asigna las existencias que han quedado disponibles. Las cantidades reservadas en otras recogidas siguen asignadas a ellas.
- **Cambiar ubicación de la reserva** reasigna el material desde otra habitación o mueble. Conserva la dirección de la reserva y las cantidades ya recogidas.
- **Buscar material en otras ubicaciones** muestra habitaciones que reducen los faltantes sin empeorar la cobertura de las demás líneas. Puedes usar una de ellas desde el resultado.
- **Incluir toda la vivienda** reúne el material de varias habitaciones de la misma vivienda en una reserva. Las entregas conservan el destino elegido.
- **Recoger por habitación** muestra el material aún por recoger en cada habitación. Puedes marcar una habitación de una vez y continuar con las demás.
- **Terminar y descontar lo recogido** registra el material utilizado y cierra la reserva. Al reabrirla, se conserva el historial de consumos y empieza una recogida nueva.
- Al abrir una recogida guardada por su enlace se muestra directamente su contenido. La flecha de volver devuelve al listado y al editor.
- **Copiar enlace de la reserva** y **Copiar enlace del justificante** permiten compartir su dirección exacta desde la ficha correspondiente.
- **Pedir material que falta** crea un seguimiento de compra desde la reserva con el proyecto del plan. Muestra qué cantidades ya están en camino y enlaza los pedidos de la recogida.
- Al recibir material de una reserva, el pedido propone su ubicación. El pedido y su justificante permiten abrir la reserva de origen.
- **Reabrir reserva** recupera una recogida terminada con la misma dirección y lo que ya se recogió. Vuelve a asignar las existencias disponibles en ese momento.

- Un plan recibido con `reserve_inventory` abre una recogida guardada con la cantidad reservada, el material que falta y los enlaces a las fichas. Al terminar la recogida se liberan las existencias reservadas.
- Compara las cantidades pedidas con las existencias registradas (`home_check_list`): los ids repetidos se suman y las faltas se muestran con sus ubicaciones completas. La comprobación lee una instantánea y no cambia nada.
- Kits reutilizables guardados (`home_kits`), con búsqueda por nombre y notas, que se pueden combinar. Abre **Kits y equipo** (`/kits`) en la web conectada para editarlos y comprobar las existencias. Las marcas temporales de recogida dejan las existencias intactas. Véanse las [listas de equipaje](docs/PACKING_LISTS.md) y la [búsqueda de kits](docs/kits-search.md).

**Compras**
- `item_add_from_purchase` registra una compra (tienda, precio, fecha, referencia de origen y documento de garantía) y reutiliza un objeto existente si coinciden la referencia de origen y el nombre. Si no encuentra la ubicación, la herramienta lo guarda en la habitación «Por colocar». En la web, `#/add?name=...` abre el formulario prerrellenado para que lo revises y lo guardes.

**Home Assistant**
- En el ordenador, abre **Ajustes → Home Assistant** o entra en `/homeassistant` para conectar una instancia mediante su dirección y un token de larga duración. La API de ajustes solo indica si hay un token configurado.
- Entidades y estados (`ha_list_entities`, `ha_get_state`), filtrados por dominio y por texto, con unidad y atributos; llamadas a servicios (`ha_call_service`) para luces, clima, scripts y lo demás.
- Reglas «cuando X cambie a Y, avisa o haz Z» (`ha_watch`): el servidor escucha el bus de eventos de la instancia por WebSocket y, cuando un cambio coincide, manda un aviso por las notificaciones de la familia (toast, ntfy, Telegram o correo, con las horas de silencio y los límites del Hub) y/o llama a un servicio. Las reglas viven en `data/homeassistant-rules.json`, admiten comodín de dominio (`light.*`) y una espera entre avisos. La página `/homeassistant` edita la conexión, enseña los dispositivos, enciende y apaga luces y enchufes, llama a un servicio y gestiona las reglas; una regla se puede empezar desde un dispositivo. Véase [`docs/HOME_ASSISTANT.md`](docs/HOME_ASSISTANT.md).

**Apariencia**
- Tema oscuro por defecto con la paleta de la familia; hay una paleta clara en Ajustes. La cabecera indica si la casa está sincronizada con el ordenador, sin conexión o en el dispositivo.

## Cómo se ejecuta

Usa Node.js 18.18 o posterior para la app y Python 3.11+ para el servidor. El servidor usa la biblioteca estándar. El puente MCP por stdio requiere `mcp`. El comando `pip install -r bridge/requirements.txt` instala `mcp` y `httpx`.

```sh
git clone https://github.com/Luissalet/HomeHoard.git
cd HomeHoard
npm install
npm run build:web
python bridge/server.py   # http://127.0.0.1:5196
```

En Linux y macOS, `python3` en lugar de `python`.

Para desarrollar la app web o la del móvil:

```sh
npm run web     # en el navegador; encuentra el servidor en su puerto por defecto
npm start       # servidor de desarrollo de Expo
npm run android
npm run ios
```

| Variable | Para qué sirve |
| --- | --- |
| `HOMEHOARD_DATA_DIR` | Carpeta de datos (por defecto `data/`). |
| `HOMEHOARD_PORT` | Puerto del servidor (por defecto `5196`). |
| `HOMEHOARD_WEB_DIR` | Aplicación web exportada (por defecto `bridge/web`). |
| `HOARD_HUB_URL` | Cambia la URL del Hub de la familia. |
| `HOMEHOARD_URL`, `HOMEHOARD_TOKEN_FILE` | Puente MCP: URL del servidor local y archivo del token de acceso. `HOMEHOARD_TOKEN` tiene prioridad sobre el archivo. |
| `HOMEHOARD_BRIDGE_AUTOSTART` | Usa `0` para impedir que el puente MCP arranque el servidor. |
| `HOARD_COPILOT` | Usa `0` para desactivar el panel de Faustus. |
| `HOMEHOARD_FAUSTUS_URL`, `HOARD_FAUSTUS_URL`, `HOARD_FAUSTUS_TOKEN` | Ajustes del enlace con Faustus. La URL de la app tiene prioridad sobre la compartida. |
| `HOARD_SKILLS` | Usa `0` para desactivar las herramientas de skills del puente. |

El lector de QR usa `expo-camera`; añadir su permiso exige una nueva compilación nativa.

**Cómo guarda el ordenador la casa**
- El estado vive en `data/home.json` (cada registro con `updated_at` y una marca `deleted_at` de borrado, escrituras atómicas); las fotos son archivos en `data/photos/`. El token de acceso (`data/mcp-token`) se crea una vez y se conserva entre arranques.
- `npm run build:web` exporta la aplicación web a `bridge/web/`, servida en `/` con enlaces profundos.
- La aplicación web carga la casa desde el servidor, conserva `localStorage` como copia sin conexión, envía los cambios (con retardo y reintentos) y consulta periódicamente los cambios hechos por Faustus. Sin conexión lo indica y las ediciones esperan en el navegador.
- Regla de fusión: por registro gana el `updated_at` más reciente y, en empate, gana la marca de borrado. Las fotos pasan a ser archivos del servidor; la casa de ejemplo nunca se envía.
- Importa las copias del móvil (versiones 1 a 4) en el ordenador desde `http://127.0.0.1:5196/importar` o desde la copia de seguridad de **Ajustes** en la web sincronizada. Las dos vías fusionan por registro. La página `/importar` conserva las fotos del servidor si la copia las omite. En el móvil o en un navegador que nunca se ha sincronizado, importar desde Ajustes sustituye el inventario local.

## Conexión con Faustus y la familia Hoard

**Propuestas.** Un agente puede trabajar en una propuesta: lo que cambia en los objetos, sus fichas, el mantenimiento y los kits se guarda aparte (`proposals.db` en la carpeta de datos) y se ve en su sitio en la portada y en las páginas de la habitación, el mueble, el objeto, el mantenimiento y los kits: el valor de antes tachado junto al nuevo y lo que llegaría como filas de la lista, con conservar y descartar en cada cambio. Sus lecturas ven sus propios cambios. La app añade las herramientas comunes `proposal_*` de la familia; el código está en `bridge/homehoard_server/proposals.py`.

**Cambios.** Lo que un agente escribe sin preguntar en los objetos, sus fichas, el mantenimiento, los kits y los álbumes queda sitio por sitio en `agent_journal.jsonl`, con lo que había y lo que hay. Cambios, en el Hub, deshace lo que quieras: un objeto, un encargo entero o la casa como estaba a una hora. `GET /api/agent/changes` lo lista, y `x-undo`, en el catálogo, dice antes si una herramienta tiene vuelta atrás.

**Materiales.** El Hub y las demás apps pueden ver y sacar los objetos, las habitaciones, los muebles, las tareas de mantenimiento, los kits, los préstamos, las entregas y el plano de la casa: el contenido y los kits en CSV o Markdown, las tareas como cita de calendario y la casa en GLB u OBJ. Un producto comprado se puede añadir a la casa, una imagen puede ser la foto de un objeto (`home_item_photo`) y un PDF, una foto o un documento se guardan con él (`home_item_add_paper`). La declaración está en `x-family.materials` del manifiesto y el código en `bridge/homehoard_server/family_materials.py`.

- **Puente MCP**. `bridge/mcp_server.py` funciona por stdio. Actualiza el catálogo desde `GET /api/agent/tools` y reenvía las llamadas a herramientas de HomeHoard a `POST /api/agent/call` con el token Bearer de la app (archivo por defecto `data/mcp-token`). Con el arranque automático activado, consultar el catálogo por primera vez o llamar a una herramienta puede arrancar el servidor local. Si se pierde la respuesta de una escritura, el puente devuelve `outcome_unknown` para que el agente lea el estado antes de reintentar. Véase la [API HTTP](docs/API.md).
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

## Arquitectura y comprobaciones

Una única interfaz `DataSource` tiene una implementación móvil con `expo-sqlite` y otra web persistida en `localStorage` y sincronizada con el servidor (`src/db/serverSync.ts`). Las reglas compartidas viven en `src/db/` y `src/features/maintenanceCore.ts`. El servidor las repite en `bridge/homehoard_server/` y `tests/maintenance-cases.json` comprueba ambos lados. Las plantillas de mantenimiento están en `shared/maintenance-templates.json`. `bridge/homehoard_server/hoard_link/` incluye la biblioteca de la familia. `bridge/homehoard_server/homeassistant.py` contiene la conexión con Home Assistant (cliente REST, cliente WebSocket para el bus de eventos, reglas y avisos). Su página está en `bridge/homehoard_server/static/homeassistant/`.

| Ruta | Contenido |
| --- | --- |
| `app/`, `src/` | App Expo / React Native y aplicación web |
| `bridge/` | Servidor Python, puente MCP y pruebas del servidor |
| `shared/` | Plantillas de mantenimiento |
| `docs/` | API HTTP, Home Assistant, listas de equipaje y búsqueda de kits |
| `tests/` | Pruebas de Node |

Las pruebas de Node usan `--experimental-strip-types` y requieren una versión de Node.js que admita esa opción.
```sh
npm test
npm run typecheck
python -m unittest discover -s bridge -p 'test_*.py'   # servidor
```

Límites: el móvil sigue siendo solo local y pasa los datos con JSON; los papeles, manuales y avisos de Kafka necesitan el ordenador, el hub y Kafka's Hoard; los cambios hechos en Kafka sobre un plazo reflejado se quedan en Kafka; ante un empate exacto de `updated_at` entre dos dispositivos con contenido distinto, cada lado conserva el suyo (salvo las marcas de borrado).

Licencia: AGPL-3.0-or-later.

## Memoria central

El bloque `x-knowledge` del manifiesto declara los tipos de escritura en la memoria central (`appliance`) y los eventos que se pueden indexar (`homehoard.item.created`, `homehoard.maintenance.done`).

La herramienta de solo lectura `homehoard_link_health` acepta una llamada HTTP autenticada sin argumentos. Devuelve el ID y la versión de la app sin leer el inventario ni consultar servicios domésticos.
