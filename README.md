# Localizador CV · V62

V61 parte de V60 y añade la detección geométrica de intersecciones entre carreteras, caminos y calles a la geolocalización GPS. Conserva las búsquedas manuales de carreteras, caminos y calles, las mejoras de geolocalización GPS, la altitud IGN MDT05 y la eliminación de referencias catastrales en las fichas urbanas. `app.js` permanece en la raíz.

## Cambios de V62 · Geoposicionamiento de caminos, PK y continuidad viaria

### Caminos por geoposicionamiento GPS
- Se recupera en el geoposicionamiento la cobertura de fuentes que ya utilizaba la búsqueda manual: primero el Catálogo del Sistema Viario del ICV; si no encuentra un camino próximo, consulta la capa oficial IGN-CNIG **Caminos y sendas** y las capas lineales del **Nomenclàtor Toponímic ICV**.
- La consulta inversa de IGN se limita al entorno del GPS y solo acepta geometrías clasificadas como `Camino` con nombre publicado y dentro del umbral de ajuste de la aplicación (35 m).
- La consulta local del Nomenclàtor utiliza las capas lineales de mayor detalle disponibles, filtra los topónimos que son caminos y calcula la distancia sobre su geometría real.
- Los candidatos de caminos recuperados se incorporan también al detector de intersecciones. La elección entre carretera, camino y calle tiene en cuenta la distancia de cada eje al GPS; la carretera conserva prioridad cuando la diferencia está dentro del margen de 5 m.

### Carreteras, puntos kilométricos e intersecciones
- Los fragmentos de una carretera con el mismo `id_vial` se reconstruyen juntos aunque el WFS publique cambios de jerarquía, clase física o tipo entre entidades contiguas. Se conservan los atributos del fragmento más próximo y se completan campos que falten con los otros fragmentos del mismo vial.
- La clasificación de carretera también reconoce designaciones explícitas publicadas en campos como `designacion`, `carretera` o `cod_carretera` (por ejemplo, `CV-905`), sin dejar que esa designación prevalezca sobre una clasificación urbana o de camino expresa.
- Cuando la posición proyectada está a 8 m o menos de un hito oficial del mismo eje, se presenta el valor oficial de ese hito en vez de informar de que falta un segundo hito para interpolar. La ficha y los informes distinguen ese supuesto de una interpolación.
- Si el GPS se ha identificado sobre una carretera pero la primera interpolación PK no es posible, se recuperan los segmentos de `RedCarreteras` y los hitos de `PKs` correspondientes al mismo `id_vial`; después se reconstruye el eje conectado y se repite el cálculo. Esta consulta adicional solo se ejecuta cuando falla el primer cálculo, y sus geometrías se limitan al mismo identificador viario y se vuelven a proyectar sobre la posición GPS.
- El detector de intersecciones amplía los candidatos próximos (32 carreteras, 24 caminos y 36 calles como máximo, después del filtro geométrico local) para reducir el riesgo de descartar una carretera secundaria en zonas con muchas vías.

### Pruebas V62
- La suite de regresión V46–V61 se mantiene y supera.
- Nueva prueba de hito PK oficial cuando el eje GPS queda a 4 m del extremo de la geometría y a 4 m del hito.
- Nueva prueba de clasificación de una designación `CV-905`, respetando la prioridad de las clases urbanas.
- Nueva prueba de unión de fragmentos contiguos con el mismo `id_vial` pese a cambios de metadatos.
- Nueva prueba de búsqueda inversa de un camino IGN con nombre publicado y ajuste geométrico de 5 m.
- Comprobación de que, al fallar la primera interpolación, se recuperan por `id_vial` tanto el eje completo como los hitos PK; comprobación adicional de que un nombre genérico en el campo `carretera` no clasifica una calle como carretera numerada.
- `node --check app.js`, `node --check test.js` y `node test.js`.

**Limitación de validación:** las pruebas de esta versión utilizan geometrías y respuestas simuladas. No se ha podido confirmar desde el ZIP una consulta en vivo de los servicios WFS/ArcGIS ni probar en campo las coordenadas exactas de la CV-895, Camino del Dos, Camino del Raso y CV-905. La confirmación final requiere instalar V62 y repetir las mediciones en esos puntos; no se deben dar por verificados esos tres escenarios hasta entonces.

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

## Archivos y caché · V62

- `index.html` carga `app.js?v=62` y `styles.css?v=62`.
- Los manifiestos usan `start_url` con `?v=62`.
- El service worker utiliza `localizador-cv-shell-v62` y elimina las cachés anteriores al activarse.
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

- `index.html` carga `app.js?v=61` y `styles.css?v=61`.
- Los manifiestos usan `start_url` con `?v=61`.
- El service worker utiliza `localizador-cv-shell-v61` y elimina las cachés anteriores al activarse.


## Cambios de V61 · Intersecciones viarias

- La geolocalización incorpora un cálculo geométrico de cruces entre los ejes de carreteras (`CatalogoViarioCV.RedCarreteras`), caminos (candidatos de la capa Caminos) y calles (`Callejero.Calles`).
- Solo se presenta una intersección si los segmentos se cruzan geométricamente o conectan por extremos con un ajuste máximo de 2 m, y el nodo se encuentra dentro de un radio adaptado a la precisión GPS. No basta con que dos viales pasen cerca ni con que tengan orientaciones diferentes.
- Se conserva la coordenada del nodo y se calcula cada dato sobre el eje individual: PK de carretera mediante hitos del mismo `id_vial`; para caminos, PK si el catálogo publica hitos utilizables o distancias desde ambos extremos geométricos cuando no existe origen kilométrico oficial; para calles, el portal vinculado al mismo `id_vial` más próximo al cruce, indicando su distancia.
- La búsqueda incluye calles además de carreteras y caminos. Los portales se vinculan por identificador de vial y nunca por mera proximidad a una calle distinta.
- Se conservan las coordenadas Z de las geometrías 3D para descartar cruces a distinto nivel cuando la diferencia vertical supera 3,5 m. También se excluyen cruces con indicación cartográfica de puente/túnel incompatible.
- El análisis se limita a segmentos dentro del entorno GPS para evitar recorrer todas las geometrías completas de las capas.
- La tarjeta de intersección, el texto copiado y la captura PNG muestran el tipo y nombre de cada vía, PK/distancia/portal según corresponda, coordenadas del cruce y distancia al GPS.

### Pruebas V61

- Cruce sintético de carretera + camino + calle: tres viales detectados.
- PK de carretera interpolado en el nodo real, no en la proyección GPS de la carretera.
- Distancia desde los dos extremos geométricos para caminos sin PK oficial.
- Número de portal de la misma calle y distancia al cruce.
- Rechazo de viales paralelos próximos, cruces alejados de la posición GPS y pasos elevados/subterráneos con cotas Z diferentes.
- Unión de extremos con tolerancia máxima de 2 m.
- Sintaxis de `app.js` y `test.js` y suite automatizada completa superadas.

Las pruebas de intersección utilizan geometrías sintéticas; la detección real depende de que las capas cartográficas consultadas publiquen ejes y portales con geometría y atributos suficientes. El número de portal mostrado para una calle es el portal más próximo al nodo, no necesariamente el número cívico exacto del propio vértice.
