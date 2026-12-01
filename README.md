# Localizador CV · V48

## Cambios de V48

### Búsqueda de caminos: geometría correcta por escala

- Corregido un problema de V47: el mismo `toponimo_id` puede aparecer repetido en las capas `cv05_lineal`, `cv10_lineal`, `cv25_lineal` y `cv250_lineal`, pero cada escala contiene una geometría generalizada diferente. V48 ya no concatena esas geometrías como si fueran segmentos consecutivos.
- Cuando un mismo topónimo está publicado en varias escalas, se conserva la geometría de mayor detalle disponible para ese topónimo (por ejemplo, `cv05_lineal` tiene prioridad sobre `cv250_lineal`). Se mantienen todos los fragmentos que pertenecen a ese mismo topónimo dentro de la capa elegida.
- Los grupos de geometría se identifican ahora mediante `sourceLayer + toponimo_id`. También se eliminan fragmentos duplicados antes de unirlos y se reduce la tolerancia de conexión para evitar unir caminos distintos por proximidad.

### Búsqueda de nombres castellanos y valencianos

- La normalización reconoce equivalencias de artículos y contracciones, además de acentos y plurales. Por ejemplo:
  - `Camino de los Pinos` ↔ `Camí dels Pins`.
  - `Camino de las Palmeras a los Carrilleros` ↔ `Camí de les Palmeres als Carrillers`.
- La búsqueda consulta los campos de nombre realmente publicados por cada capa, incluyendo `texto`, `texto_normalizado`, campos `textosNNN`, `transcripcion`, `nombre` o `name` cuando existan.
- Para nombres largos, además de la denominación completa, consulta las palabras distintivas por separado; después valida localmente que todas las palabras importantes estén presentes. De este modo, una coincidencia genérica como `Camí` no puede sustituir a `Camino de los Pinos`.
- La ficha conserva la denominación completa que mejor coincide con el texto introducido.

### Sentido del PK geométrico en caminos

- El Nomenclàtor no publica un hito PK cero ni un sentido kilométrico oficial para los caminos. La dirección del primer vértice de una línea puede depender de cómo se digitalizó el elemento.
- Para evitar presentar una orientación arbitraria como si fuera la única correcta, V48 muestra las dos posibilidades: distancia desde el primer extremo de la geometría publicada y distancia desde el extremo contrario.
- La pantalla de alternativas explica esta limitación y permite seleccionar el extremo de referencia. El PK sigue siendo una distancia acumulada calculada sobre la geometría, no un PK oficial.
- Esta doble orientación se aplica tanto a caminos obtenidos del Catálogo Viario como a caminos obtenidos del Nomenclàtor.

### Carreteras y resto de la aplicación

- Se conserva la búsqueda de CV-920, incluida la corrección del error `segment is not defined`, la reconstrucción del eje y la interpolación sobre la geometría oficial.
- No se modifican la geolocalización, la selección de precisión 5/10/20 m, la información catastral, el visor GVA ni el guiado de Google Maps.
- Manifiestos, recursos y caché del service worker actualizados a V48.

## Fuentes cartográficas

- Catálogo del Sistema Viario ICV: `https://terramapas.icv.gva.es/0901_Viarias`, capas `CatalogoViarioCV.PKs` y `CatalogoViarioCV.RedCarreteras`.
- Nomenclàtor Toponímic ICV: capas lineales del servicio `https://carto.icv.gva.es/arcgis/rest/services/nomenclator/wms_toponimia_escalas/MapServer`.
- Las capas lineales se seleccionan por su nivel de detalle y por los campos de denominación que declara su metadata ArcGIS REST.
- Municipios: `https://carto.icv.gva.es/arcgis/rest/services/0105_delimitaciones/0105_Delimitaciones/MapServer/0/query`.

## Pruebas realizadas

- `node --check app.js` y `node --check test.js`.
- `node test.js`: pruebas previas de localización de carreteras, proyección de hitos, continuidad de segmentos, clases de caminos y equivalencias toponímicas.
- Prueba de navegador Chromium con respuestas ArcGIS REST simuladas para `Camino de los Pinos` y `Camino de las Palmeras a los Carrilleros`: verifica selección de `cv05_lineal` frente a la geometría generalizada de `cv250_lineal`, nombres valencianos completos, conexión de dos fragmentos del mismo topónimo y generación de las dos orientaciones posibles. No se registraron errores JavaScript.
- **Limitación:** estas pruebas usan respuestas simuladas. No se ha podido verificar en directo que los dos topónimos concretos estén publicados en las capas del ICV, ni cuál es el sentido de kilometraje que esperas usar. La búsqueda real debe probarse desde GitHub Pages y el Xiaomi 17T.

## Instalación

Descomprime el ZIP y sube todos los archivos directamente a la raíz del repositorio GitHub Pages, sustituyendo los anteriores. La primera carga debe realizarse mediante HTTPS. Después, cierra la PWA y vuelve a abrirla. Si conserva recursos antiguos, limpia la caché/datos del sitio para instalar la caché V48.
