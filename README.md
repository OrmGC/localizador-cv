# Localizador CV · V49

## Cambios de V49

### Búsqueda de caminos: evitar topónimos parecidos y municipios ajenos

- La coincidencia del nombre pasa a ser estricta después de normalizar las equivalencias castellano/valenciano. Ya no se aceptan coincidencias por subconjuntos de palabras ni aproximaciones ortográficas que puedan confundir caminos distintos.
- Se conservan las equivalencias de uso necesarias para los nombres probados:
  - `Camino de los Pinos` ↔ `Camí dels Pins`.
  - `Camino de las Palmeras a los Carrilleros` ↔ `Camí de les Palmeres als Carrillers`.
  - `Camino del Dos` ↔ `Camí del Dos`.
- Se siguen consultando los campos de nombre publicados por las capas lineales del Nomenclàtor, incluidos `texto`, `texto_normalizado`, `textosNNN`, `transcripcion`, `nombre` y `name` cuando estén disponibles.
- Antes de presentar las ubicaciones se verifica el término municipal de cada punto mediante el servicio de municipios del ICV. Si el mismo nombre exacto produce ubicaciones en municipios distintos, la app deja de mostrar una lista mezclada y pide que se indique el término municipal en el nuevo campo de búsqueda. Si el ICV no logra verificar el municipio, no presenta la ubicación como confirmada.
- Se conserva la separación por escala y por `toponimo_id`: no se unen geometrías generalizadas de escalas diferentes como si fueran partes de un mismo camino.
- El PK de los caminos sigue siendo una distancia geométrica orientativa desde uno de los extremos de la línea. El Nomenclàtor no publica para ellos un PK cero ni un sentido kilométrico oficial; por eso se siguen presentando las dos orientaciones posibles.

### Búsqueda de PK de carreteras: CV-70 y variantes de escritura

- La app consulta `DescribeFeatureType` para descubrir los campos realmente publicados por `CatalogoViarioCV.PKs` y conserva como respaldo los nombres oficiales del modelo de datos ICV.
- Para la capa de PK se contemplan los campos oficiales `Carretera`, `car_placa`, `Numero_pk` e `id_vial`. El modelo de datos del ICV define `Carretera` como nombre de la carretera, `car_placa` como texto de la señal y `Numero_pk` como número del PK. Véase el modelo oficial enlazado al final.
- La búsqueda prueba distintas grafías de un código viario: por ejemplo, `CV-70`, `CV 70` y `CV70`. Para ello añade una consulta con comodín intermedio (`CV%70`) y valida después el código completo para impedir coincidencias como `CV-700` o `CV-70A`.
- Se normalizan los valores de PK publicados como texto, incluidos `12+500`, `12.500`, `12,500` y `12500` (cuando el servicio expresa el valor entero en metros). La entrada `12,500` se interpreta como 12,500 km, es decir, 12 km y 500 m.
- La coordenada se sigue obteniendo mediante el hito oficial o interpolación sobre el eje conectado de `CatalogoViarioCV.RedCarreteras`. No se sustituye por una línea recta ni por una carretera cercana.

### Google Maps

- Se sustituye el botón **«Guiado en Google Maps»** por **«Abrir en Google Maps»**.
- El nuevo botón abre la ubicación exacta de las coordenadas del punto PK ya localizado mediante una búsqueda directa en Google Maps. No solicita un modo de transporte, no construye una ruta y no inicia la navegación.

### Compatibilidad

- V49 parte de V48 y mantiene las correcciones anteriores de búsqueda y geolocalización, incluida la corrección que permitió localizar la CV-920 y el Camino del Dos en las pruebas reales previas del usuario.
- Se mantienen los recursos y la caché del service worker versionados como V49 para forzar la actualización de la PWA.

## Fuentes cartográficas

- Catálogo del Sistema Viario ICV: `https://terramapas.icv.gva.es/0901_Viarias`, capas `CatalogoViarioCV.PKs` y `CatalogoViarioCV.RedCarreteras`.
- Modelo oficial de datos del Catálogo Viario ICV: `https://icvficherosweb.icv.gva.es/04/geonetwork/definicion_datos/0901_rtcv_catalogo_viario_mdatos.pdf`.
- Nomenclàtor Toponímic ICV: capas lineales del servicio `https://carto.icv.gva.es/arcgis/rest/services/nomenclator/wms_toponimia_escalas/MapServer`.
- Municipios: `https://carto.icv.gva.es/arcgis/rest/services/0105_delimitaciones/0105_Delimitaciones/MapServer/0/query`.

## Pruebas realizadas

- `node --check app.js` y `node --check test.js`.
- `node test.js`: pruebas unitarias de interpolación de PK, proyección de hitos, continuidad de segmentos, clases de caminos, equivalencias castellano/valenciano, rechazo de nombres parecidos, normalización de `CV-70`, formatos de PK y URL directa de Google Maps.
- Prueba de navegador Chromium con respuestas Nomenclàtor y municipios simuladas: valida que `Camino de los Pinos` se corresponda con `Camí dels Pins`, que se descarte `Camí dels Pins de la Finca`, que se respete la escala cartográfica más detallada y que los nombres coincidentes en municipios distintos no se presenten juntos.
- Prueba de navegador Chromium con respuestas WFS simuladas: valida la lectura del esquema de PK, la búsqueda de `CV-70` aunque el registro indique `CV 70`, y la interpolación del PK `12,500` sobre un eje de carretera de prueba.
- **Limitación importante:** las pruebas de navegador usan datos simulados y verifican el funcionamiento del código; no demuestran que el WFS/ArcGIS del ICV esté devolviendo ahora mismo el registro real de la CV-70 o los caminos concretos. No he podido ejecutar una consulta directa en vivo a esos servicios desde este entorno. Por tanto, V49 necesita validación final desde GitHub Pages y el Xiaomi 17T.

## Instalación

1. Descomprime `localizador_cv_pwa_v49.zip`.
2. Sube y sustituye los 17 archivos directamente en la raíz del repositorio GitHub Pages.
3. Espera a que GitHub Pages publique la nueva versión, cierra la PWA y vuelve a abrirla.
4. Si aparece todavía V48, borra la caché/datos del sitio en Chrome Android o vuelve a instalar la PWA.

**Importante:** cuando busques un camino con un nombre repetido en distintos municipios, rellena el campo «Término municipal» para restringir la búsqueda.
