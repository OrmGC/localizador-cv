# Localizador CV · V60

V60 parte de V60. Recupera la búsqueda manual de caminos por nombre y punto kilométrico, manteniendo las búsquedas manuales de carreteras por PK y de calles por localidad, calle y número. Conserva las mejoras de geolocalización GPS, altitud IGN MDT05 y eliminación de referencias catastrales en las fichas de calles. `app.js` permanece en la raíz.

## Cambios de V60

### Clasificación GPS y datos mostrados

La clasificación cartográfica continúa aplicando prioridad a la carretera cuando la posición coincide con un eje de carretera. En ausencia de carretera, muestra el camino si existe una denominación publicada; en entorno urbano presenta localidad/municipio, calle y número de portal cuando el callejero dispone de un número coincidente.

- **Carretera:** designación y punto kilométrico calculado al metro mediante interpolación geométrica sobre el eje entre hitos oficiales del mismo vial. Se indica expresamente que es un cálculo y no un PK certificado por el ICV. Si no existen hitos suficientes, no se inventa el PK.
- **Camino:** se muestra el nombre cartográfico cuando la fuente lo publica; si no existe nombre disponible, se indica que no está publicado.
- **Calle:** se muestran localidad/municipio, nombre de calle y número de portal. El número proviene prioritariamente de Callejero.Portales del ICV asociado al mismo vial; CartoCiudad es alternativa cuando no existe número ICV coincidente. No se convierte una calle sin portal identificado en una dirección numérica.
- Se elimina la sección de referencia e información catastral de la ficha urbana y de los informes de geolocalización. El Catastro deja de aparecer como fuente de la ficha de calle.

### Altitud del terreno

La geolocalización dispara en paralelo una consulta puntual al proceso oficial **IGN/CNIG API-Processes `getElevation`**. La petición envía las coordenadas WGS84 del punto GPS y lee el primer valor de `values` devuelto por el proceso. Se presenta la altura ortométrica del terreno, sobre el nivel medio del mar, y se indica el modelo y su resolución.

El servicio público de consulta puntual `getElevation` está documentado para el **MDT05 (malla de 5 m)** y devuelve la elevación de cada punto en el orden de entrada. V60 usa este proceso porque permite consultar directamente la coordenada GPS desde la PWA, sin descargar hojas ráster completas. La resolución de 5 m es tamaño de celda, no una garantía de error vertical de 5 m.

**Producto territorial de mayor resolución identificado:** para la provincia de Alicante, el ICV publica un MDT LiDAR de **1 m** (2016), GeoTIFF de 32 bits, ETRS89/UTM30 y alturas ortométricas. La descarga está dividida por hojas MTN50: el conjunto publicado contiene 22 ficheros y ocupa aproximadamente 19,51 GB. El servicio WMS asociado está catalogado como distribución de hojas para descarga, no como una operación de consulta puntual de cotas. Por eso V60 no afirma muestrear ese MDT de 1 m en tiempo real: para hacerlo correctamente habría que disponer de la hoja TIFF correspondiente y leer su píxel. Tampoco se utiliza el MDT02 de 2 m del CNIG, que se ofrece como producto de descarga y no aparece anunciado en `getElevation`.

En consecuencia, **la altura GPS de V60 es la cota ortométrica puntual consultada al IGN/CNIG mediante MDT05 (5 m)**. Es la consulta puntual interoperable verificada, aunque no sea el ráster de mayor resolución existente en todos los territorios. En Alicante existe el MDT 1 m del ICV como producto de descarga; su consulta puntual todavía no está integrada en esta versión.

La altitud del GPS/Android no sustituye al valor del MDT. Si el servicio no responde, se muestra «No disponible» con el motivo; no se presenta la altura GPS como si fuera elevación del terreno. La petición dispone de un timeout de 15 segundos y se cancela cuando comienza una nueva consulta de posición.

## Pruebas

- `node --check app.js`
- `node --check test.js`
- `node test.js`
- Comprobación estática de que `runLookup` ejecuta la consulta de altitud al iniciar la clasificación GPS.
- Comprobación de lectura de la salida documentada `values` y de salida encapsulada `outputs.values`.
- Comprobación de que el informe de calles incluye localidad, calle y portal, sin sección catastral.
- Comprobación de que el HTML no contiene un panel de referencia catastral dentro de la ficha de calle.
- Comprobación de que el texto de carretera identifica el PK como cálculo al metro y mantiene la advertencia de que no es PK certificado.

**Limitación de verificación:** los tests locales validan el código y formatos de respuesta. No equivalen a una lectura real del servicio IGN desde un dispositivo móvil; la disponibilidad de `getElevation` depende de conectividad, CORS y respuesta del servicio en el momento de uso.

## Archivos y caché

- `index.html` carga `app.js?v=59` y `styles.css?v=59`.
- Los manifiestos usan `start_url` con `?v=59`.
- El service worker utiliza `localizador-cv-shell-v59` y elimina las cachés anteriores al activarse.
- `app.js` permanece en la raíz.

## Instalación

Sustituye los 17 archivos de la raíz del repositorio GitHub Pages por los incluidos en este ZIP. Mantén `app.js` con ese nombre y sustituye especialmente `index.html`, `styles.css`, los manifiestos y `sw.js`. Cierra y vuelve a abrir la PWA; si conserva la interfaz anterior, borra los datos del sitio en Chrome Android.


## Cambios de V60

- Se recupera en el formulario manual el tipo **Caminos** junto a **Carreteras** y **Calles**.
- El formulario de caminos solicita exclusivamente nombre del camino y punto kilométrico. No pregunta el municipio antes de buscar.
- Se conserva el motor de búsqueda de caminos incorporado y corregido en V57: Nomenclátor Toponímic Valencià, Catálogo Viario ICV/RedCarreteras cuando la capa está disponible, capa nacional IGN de caminos, CartoCiudad, Nominatim y OpenStreetMap/Overpass como fuente complementaria.
- Se conservan las equivalencias de nombres castellano/valenciano, agrupación por geometría y escala, lectura GML 2D/3D, referencias locales documentadas para El Raso y comprobación del municipio del punto.
- Si el mismo nombre tiene geometrías verificadas en varios términos municipales, el selector de municipio aparece **después** de la búsqueda. Tras elegir municipio, se muestran las orientaciones y trazados posibles.
- Se avisa de que los caminos no necesariamente tienen PK cero ni sentido kilométrico oficial; el resultado es una distancia geométrica desde uno de los extremos de la línea publicada.
- La búsqueda manual de calles de V60 permanece intacta: localidad, calle y número de portal, con coincidencia estricta y sin referencia catastral.
- La búsqueda de carreteras, geolocalización GPS, elevación puntual IGN MDT05 y apertura de Google Maps se mantienen.

## Validación

Se comprueban sintaxis de `app.js` y `test.js` y se ejecutan los tests automatizados. Las pruebas de fuentes externas se realizan con datos simulados; la disponibilidad real de los servicios cartográficos depende de cada servidor al usar la PWA.

## Caché

- `index.html` carga `app.js?v=60` y `styles.css?v=60`.
- Los manifiestos usan `start_url` con `?v=60`.
- El service worker utiliza `localizador-cv-shell-v60` y elimina las cachés anteriores al activarse.
