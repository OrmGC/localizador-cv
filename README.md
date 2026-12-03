# Localizador CV · V58

V58 parte de V57, conserva `app.js` en la raíz y modifica exclusivamente la **búsqueda manual**: se elimina la opción de localizar caminos mediante nombre y PK y se sustituye por búsqueda de direcciones urbanas mediante localidad/municipio, nombre de calle y número de portal. La detección GPS de carreteras, calles y caminos permanece intacta.

## Cambios de V58

### Búsqueda manual

El selector manual ofrece ahora dos opciones:

- **Carreteras:** nombre de carretera y PK, conservando el flujo y las fuentes de las versiones anteriores.
- **Calles:** localidad o municipio, nombre de la calle y número de portal. Los tres campos son obligatorios.

Se han retirado del formulario manual los campos «Nombre del camino» y «Punto kilométrico» y no se llama a `searchPathPk` desde el envío del formulario. Las funciones cartográficas de caminos que utiliza la localización GPS se conservan; no se ha eliminado esa funcionalidad.

### Geocodificación de direcciones

1. **CartoCiudad (IGN-CNIG)** es la fuente principal. Se consulta `candidates` con la dirección completa y con `poblacion_filter` como ayuda para reducir resultados. También se hace una consulta sin filtro de población para evitar falsos negativos cuando la localidad y el núcleo de población no tienen el mismo nombre.
2. Solo se aceptan entidades `portal` con localidad, nombre de calle y número coincidentes. Si CartoCiudad devuelve una entidad `callejero` (el eje completo de la calle), se resuelve mediante `find` indicando expresamente el número de portal. Nunca se utiliza el punto representativo de la calle como si fuera el portal.
3. Se comprueba de nuevo el número, el nombre de calle y el municipio de la respuesta de `find`. Las discrepancias se rechazan.
4. **OpenStreetMap Nominatim** se utiliza como alternativa complementaria solo si CartoCiudad no devuelve un portal exacto. También exige coincidencia de municipio, calle y número de casa (`house_number`). La fuente se identifica como no oficial.

La búsqueda puede devolver varios portales válidos; en ese caso se muestran sus coordenadas y fuente para que el usuario seleccione. No se asigna un número aproximado ni se selecciona el portal más cercano.

### Resultado

El panel de resultado adapta su rótulo: para carreteras muestra el PK buscado; para calles muestra el número de portal. En ambos casos presenta coordenadas WGS84, municipio, procedencia cartográfica y permite abrir el punto en el visor GVA y Google Maps.

### Pruebas ejecutadas

- `node --check app.js`
- `node --check test.js`
- `node test.js`
- Pruebas unitarias de normalización de formatos de número (`12 A`, `12-A`, `N.º 12 A`).
- Coincidencia exacta de municipio: acepta Rojales/Rojales y rechaza Guardamar/Rojales.
- Coincidencia de nombre de calle con prefijos equivalentes y rechazo de nombres distintos.
- Coincidencia exacta de número de portal.
- Rechazo de candidatos CartoCiudad con municipio o número diferente.
- Confirmación estática de que la búsqueda manual ya no presenta la opción ni los campos de caminos.
- Confirmación de que la búsqueda manual de carreteras sigue llamando a `searchRoadPk`.

**Limitación de verificación:** los tests son locales y sintéticos; no representan una consulta real a la dirección de un domicilio concreto. CartoCiudad y Nominatim se consultan desde el navegador del usuario al realizar una búsqueda. El resultado depende de que las fuentes tengan registrado el portal solicitado y de que el servicio responda.

## Archivos y caché

- `index.html` carga `app.js?v=58` y `styles.css?v=58`.
- Los manifiestos usan `start_url` con `?v=58`.
- El service worker utiliza `localizador-cv-shell-v58` y elimina las cachés anteriores al activarse.
- El JavaScript se llama `app.js` y permanece en la raíz.

## Instalación

Sustituye los 17 archivos de la raíz del repositorio GitHub Pages por los incluidos en este ZIP. Mantén `app.js` con ese nombre y sustituye especialmente `index.html`, `styles.css`, los manifiestos y `sw.js`. Cierra y vuelve a abrir la PWA; si conserva la interfaz anterior, borra los datos del sitio en Chrome Android.
