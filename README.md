# Localizador CV · V59

V59 parte de V58 y mejora el resultado de la **geolocalización GPS**, la altitud del terreno y la ficha de dirección urbana. Se conserva `app.js` en la raíz y se mantienen la búsqueda manual de carreteras por PK y la búsqueda manual de calles por localidad, calle y número.

## Cambios de V59

### Clasificación GPS y datos mostrados

La clasificación cartográfica continúa aplicando prioridad a la carretera cuando la posición coincide con un eje de carretera. En ausencia de carretera, muestra el camino si existe una denominación publicada; en entorno urbano presenta localidad/municipio, calle y número de portal cuando el callejero dispone de un número coincidente.

- **Carretera:** designación y punto kilométrico calculado al metro mediante interpolación geométrica sobre el eje entre hitos oficiales del mismo vial. Se indica expresamente que es un cálculo y no un PK certificado por el ICV. Si no existen hitos suficientes, no se inventa el PK.
- **Camino:** se muestra el nombre cartográfico cuando la fuente lo publica; si no existe nombre disponible, se indica que no está publicado.
- **Calle:** se muestran localidad/municipio, nombre de calle y número de portal. El número proviene prioritariamente de Callejero.Portales del ICV asociado al mismo vial; CartoCiudad es alternativa cuando no existe número ICV coincidente. No se convierte una calle sin portal identificado en una dirección numérica.
- Se elimina la sección de referencia e información catastral de la ficha urbana y de los informes de geolocalización. El Catastro deja de aparecer como fuente de la ficha de calle.

### Altitud del terreno

La geolocalización dispara en paralelo una consulta puntual al proceso oficial **IGN/CNIG API-Processes `getElevation`**. La petición envía las coordenadas WGS84 del punto GPS y lee el primer valor de `values` devuelto por el proceso. Se presenta la altura ortométrica del terreno, sobre el nivel medio del mar, y se indica el modelo y su resolución.

El servicio público de consulta puntual `getElevation` está documentado para el **MDT05 (malla de 5 m)** y devuelve la elevación de cada punto en el orden de entrada. V59 usa este proceso porque permite consultar directamente la coordenada GPS desde la PWA, sin descargar hojas ráster completas. La resolución de 5 m es tamaño de celda, no una garantía de error vertical de 5 m.

**Producto territorial de mayor resolución identificado:** para la provincia de Alicante, el ICV publica un MDT LiDAR de **1 m** (2016), GeoTIFF de 32 bits, ETRS89/UTM30 y alturas ortométricas. La descarga está dividida por hojas MTN50: el conjunto publicado contiene 22 ficheros y ocupa aproximadamente 19,51 GB. El servicio WMS asociado está catalogado como distribución de hojas para descarga, no como una operación de consulta puntual de cotas. Por eso V59 no afirma muestrear ese MDT de 1 m en tiempo real: para hacerlo correctamente habría que disponer de la hoja TIFF correspondiente y leer su píxel. Tampoco se utiliza el MDT02 de 2 m del CNIG, que se ofrece como producto de descarga y no aparece anunciado en `getElevation`.

En consecuencia, **la altura GPS de V59 es la cota ortométrica puntual consultada al IGN/CNIG mediante MDT05 (5 m)**. Es la consulta puntual interoperable verificada, aunque no sea el ráster de mayor resolución existente en todos los territorios. En Alicante existe el MDT 1 m del ICV como producto de descarga; su consulta puntual todavía no está integrada en esta versión.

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
