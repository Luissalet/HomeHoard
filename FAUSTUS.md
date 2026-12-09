# HomeHoard en Faustus

Para localizar un objeto, usa `home_find_item` con su nombre o una descripción breve. Para saber qué hay en una ubicación, usa `home_list_location`. Cita el camino devuelto por la herramienta y abre la ficha por su dirección de la familia cuando esté disponible.

Para trasladar un objeto por MCP, usa `home_move_item` con el objeto y la habitación o el contenedor de destino. Desde **Buscar → Mover varios objetos**, la interfaz permite elegir varios, indicar un destino una vez y abrir el destino al terminar. Las operaciones que no se completan quedan seleccionadas para poder reintentarlas. En la web conectada, la interfaz guarda cada cambio de ubicación con la API de edición de objetos. El catálogo MCP ofrece el traslado de un objeto por llamada.

El [README en castellano](README.es.md) describe la sincronización, las fichas, el mantenimiento y las demás conexiones disponibles. La [referencia HTTP](docs/API.md) documenta las rutas y el catálogo de herramientas.
