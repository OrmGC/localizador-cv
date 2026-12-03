# Localizador CV · V56

V56 parte de la versión final V55, conserva `app.js` en la raíz y amplía la resolución de caminos con la capa nacional vectorial del IGN-CNIG **RT/igr_rt_viario/MapServer/7 — Caminos y sendas**. También añade una segunda fuente independiente para verificar municipios.

## Cambios de V56

### Camino El Raso y red de caminos

- Se consulta la capa vectorial `Caminos y sendas` del IGN-CNIG (MapServer/7), que publica geometrías lineales y los atributos `Vial_Nombre`, `Vial_Nombre_alt`, `Vial_id` y `Clase`.
- La consulta utiliza ArcGIS JSON (`f=json`) para conservar la referencia espacial que devuelve el servidor; se solicita EPSG:25830 y se normalizan respuestas que lleguen en Web Mercator (EPSG:3857/102100), UTM 30 o coordenadas geográficas.
- El filtro de nombre genera dinámicamente el token distintivo del topónimo; no está fijado a «Raso». Si no hay coincidencia nominal en el entorno de la referencia, consulta los caminos del entorno y permite una coincidencia espacial solo cuando la geometría pasa cerca de la coordenada municipal publicada.
- Se mantiene la referencia del Plan Municipal de Rojales (2025) para «Camino El Raso»: X 701.967,57 / Y 4.214.976,65. Esa referencia solo se usa para contrastar geometrías y orientar las alternativas; no se presenta por sí sola como una geometría lineal ni como un PK oficial.
- Los candidatos de Rojales se priorizan en el selector únicamente cuando un servicio de límites administrativos confirma que el punto está dentro del municipio.

### Verificación del término municipal

- Primero se consulta la capa de delimitaciones municipales del ICV.
- Si el ICV no devuelve el polígono o falla, se utiliza la capa «Municipios» del servicio SignA/Unidades Administrativas del IGN-CNIG (MapServer/15), basada en el Registro Central de Cartografía.
- La consulta de respaldo se realiza en su CRS nativo ETRS89 geográfico (EPSG:4258), transformando localmente el punto UTM. Si devuelve varios polígonos, se prefiere el municipio solicitado solo cuando ese municipio está entre las geometrías que realmente intersectan el punto.
- El selector sigue apareciendo después de descubrir el nombre y las ubicaciones; no se exige elegir municipio antes de buscar.

### Límites y criterios

- No se asigna Rojales por proximidad de forma automática. La geometría candidata debe intersectar un polígono oficial de Rojales para aparecer como ubicada allí.
- El Nomenclátor no publica PK cero/sentido oficial de los caminos. Los valores de camino siguen siendo distancias geométricas orientativas y se identifican como tales.
- La geometría del IGN es una fuente nacional independiente; se identifica como IGN-CNIG y no como eje oficial ICV.

## Fuentes cartográficas

- **IGN-CNIG, red de transportes, Caminos y sendas (capa 7):** `https://certiserviciosgis.ign.es/servicios/rest/services/RT/igr_rt_viario/MapServer/7`
- **IGN-CNIG, unidades administrativas, Municipios (capa 15):** `https://certiserviciosgis.ign.es/servicios/rest/services/signa/Unidades_Administrativas/MapServer/15`
- **ICV, delimitaciones municipales:** se mantiene la consulta anterior como primera fuente.
- **Ayuntamiento de Rojales, Plan de Actuación Municipal frente al riesgo de incendios forestales (revisión 2025):** referencia publicada de Camino El Raso, coordenadas UTM X 701.967,57 e Y 4.214.976,65.
- Se mantienen CartoCiudad, Nominatim y Overpass como fuentes complementarias donde corresponda.

## Pruebas ejecutadas

- `node --check app.js`
- `node --check test.js`
- `node test.js`
- Prueba de conversión de coordenadas IGN Web Mercator → UTM 30 sobre el punto municipal publicado (error inferior a 1 mm en el caso sintético).
- Prueba de conservación de coordenadas EPSG:25830.
- Comprobaciones estáticas de la capa Caminos y sendas, campos de nombre y clase, respuesta ArcGIS JSON, consulta municipal IGN y prioridad del municipio solo cuando figura entre los polígonos intersectados.

Las pruebas son locales/sintéticas. No equivalen a una consulta en directo al servicio de caminos del IGN ni a una verificación real de la geometría del Camino El Raso en el navegador del usuario. La capa y sus campos están documentados por el IGN-CNIG, y el punto de referencia se obtiene del Plan Municipal de Rojales; la entrega no afirma que la consulta live haya sido comprobada desde el entorno de generación.

## Archivos y caché

- `index.html` carga `app.js?v=56` y `styles.css?v=56`.
- Los manifiestos usan `start_url` con `?v=56`.
- El service worker utiliza `localizador-cv-shell-v56` y elimina las cachés anteriores al activarse.
- El JavaScript se llama `app.js` y permanece en la raíz.

## Instalación

Sustituye los 17 archivos de la raíz del repositorio GitHub Pages por los incluidos en este ZIP. Conserva el nombre `app.js` y sustituye especialmente `index.html`, `styles.css`, los dos manifiestos y `sw.js`. Cierra y vuelve a abrir la PWA; si conserva la interfaz anterior, borra los datos del sitio en Chrome Android.
