# Localizador CV · V55

V55 parte de la versión final V54 y mantiene `app.js` en la raíz. Refuerza la localización de PK de carretera con fuentes cartográficas nacionales y OpenStreetMap, y amplía la búsqueda de caminos nombrados sin exigir el municipio antes de buscar.

## Cambios de V55

### Carreteras y PK

- Se mantiene la consulta oficial del ICV a `CatalogoViarioCV.PKs` y `CatalogoViarioCV.RedCarreteras`.
- Si el eje ICV no consigue ajustar los hitos consecutivos, se prueba el geocoder oficial CartoCiudad del IGN-CNIG.
- CartoCiudad se consulta mediante `candidates` para encontrar el identificador de la carretera y `find` con `id`, `type=carreteras` y el parámetro `portal` para resolver directamente el punto kilométrico. Se prueban las notaciones `12.5`, `12.500`, `12+500` y la entrada original.
- El lector del resultado CartoCiudad admite GeoJSON Point, campos JSON `lat`/`lng` y geometría WKT `POINT(...)`.
- Si no se obtiene el PK directo, se consulta la geometría lineal de CartoCiudad; después, la secuencia ordenada de `RoadLink` del WFS INSPIRE Transportes y, por último, los tramos OSM locales etiquetados con el código de carretera.
- Las geometrías externas se contrastan con los dos hitos oficiales ICV. No se inventan conexiones ni se presenta una fuente alternativa como eje oficial ICV. Los resultados identifican su proveedor.
- El WFS ICV continúa usando el filtro local de geometrías por distancia a los hitos, para evitar que un `id_vial` repetido incorpore segmentos de otros puntos del trazado.

### Caminos y selección municipal

- La búsqueda se realiza primero por nombre, sin exigir un municipio de entrada.
- CartoCiudad, Nominatim y Overpass pueden devolver candidatos de distintos municipios; el municipio se verifica después sobre el punto calculado y solo entonces se ofrece el selector cuando hay homónimos.
- Para «Camino El Raso» / «Camino del Raso» se usa como referencia de control el punto UTM publicado en el Plan Municipal de Rojales. La referencia sirve para acotar y validar geometrías, no para sustituir una geometría lineal.
- Nominatim, Overpass y CartoCiudad se consultan en paralelo para el Camino El Raso. Overpass prueba tres instancias públicas con una consulta local alrededor de la referencia municipal.
- OpenStreetMap se etiqueta como fuente complementaria no oficial. Se incluye atribución `© OpenStreetMap contributors`. El PK de un camino es una distancia geométrica orientativa desde una orientación, ya que el Nomenclátor no publica origen y sentido oficiales.

### Límites de espera

- Las búsquedas de carreteras y caminos tienen un límite global de 90 segundos y cancelan las peticiones pendientes al alcanzarlo.
- Las consultas Overpass tienen un límite acumulado de 52 segundos para la búsqueda local del Camino El Raso y 58 segundos para búsquedas regionales de otros nombres.
- Las llamadas individuales mantienen límites propios; se evita que queden peticiones `fetch` trabajando después de cancelar la búsqueda.

## Archivos y caché

- `index.html` carga `app.js?v=55` y `styles.css?v=55`.
- Los manifiestos usan `start_url` con `?v=55`.
- El service worker utiliza `localizador-cv-shell-v55` y elimina las cachés anteriores al activarse.
- El archivo JavaScript se llama `app.js` y permanece en la raíz.

## Pruebas ejecutadas

- `node --check app.js`
- `node --check test.js`
- `node test.js`
- Pruebas sintéticas heredadas de carreteras, PK, topología, clases de camino, GML 2D/3D y alias del Camino El Raso.
- Pruebas del parser CartoCiudad con las tres variantes de respuesta: `lat`/`lng`, WKT `POINT(...)` y GeoJSON Point.
- Comprobaciones de los límites temporales, la cancelación, la consulta CartoCiudad `find` con el parámetro `portal` y el fallback OSM para ejes viarios.

Estas pruebas son locales/sintéticas; no equivalen a una consulta en directo a CartoCiudad, INSPIRE, Overpass, Nominatim o al WFS del ICV. Desde el entorno de creación no se ha podido resolver DNS de dichos servicios. No se afirma que la CV-70 PK 12+500 o el Camino El Raso estén ya confirmados en los servicios reales. La comprobación final debe hacerse desde el navegador del usuario.

## Fuentes cartográficas externas

- **ICV:** `https://terramapas.icv.gva.es/0901_Viarias` — hitos PK y eje de carreteras de referencia.
- **CartoCiudad IGN-CNIG:** `https://www.cartociudad.es/geocoder/api/geocoder/candidates` y `/find` — búsqueda de carreteras, viales y puntos kilométricos.
- **INSPIRE Transportes / IDEE:** `https://servicios.idee.es/wfs-inspire/transportes` — stored query `idee:transport:StoredQueries:sequenceByName` con `RESOLVEDEPTH=1` para recuperar geometrías `tn-ro:RoadLink`.
- **OpenStreetMap:** Nominatim `https://nominatim.openstreetmap.org/search` y Overpass — fuente complementaria para geometrías de caminos y carreteras etiquetadas.

## Instalación

Sustituye los 17 archivos del repositorio GitHub Pages por los de este ZIP, manteniéndolos en la raíz. Conserva el nombre `app.js` y sustituye especialmente `index.html`, `styles.css`, los dos manifiestos y `sw.js`. Cierra y vuelve a abrir la PWA; si conserva la interfaz anterior, borra los datos del sitio en Chrome Android.
