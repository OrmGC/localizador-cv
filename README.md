# Localizador CV · V57

V57 parte de la versión final V56 y conserva `app.js` en la raíz. Esta versión corrige la identificación del Camino El Raso con varias referencias documentales distribuidas a lo largo de su trazado, en lugar de depender de una única coordenada del PAM de Rojales.

## Cambios de V57

### Camino El Raso: referencias oficiales y datum explícito

El Decreto 36/2010 publica los puntos UTM 3, 4 y 5, pero su descripción literaria no especifica el datum geodésico. Para no descartar el camino por un desplazamiento de datum, V57 mantiene dos interpretaciones de cada punto: coordenadas UTM tal como aparecen publicadas (si ya estaban en ETRS89) y coordenadas transformadas de ED50/UTM30 a ETRS89/UTM30. La transformación ED50→ETRS89 está calculada con la operación geodésica disponible en PROJ, con precisión nominal de 2 m. Cada interpretación dispone de un umbral de 120 m y solo se usa como referencia para contrastar una geometría lineal obtenida de IGN, OSM, Nominatim, CartoCiudad o NTV. No se conectan entre sí los puntos del decreto ni se fabrica una línea a partir de ellos.

El mismo decreto describe que el camino continúa hacia Guardamar después del punto 5. Por eso el anclaje conocido se conserva al consultar Rojales o Guardamar, pero no se fuerza para otros municipios con un topónimo homónimo. Los puntos legales se asocian como referencias de Rojales, pero el municipio del punto calculado se comprueba siempre con los polígonos administrativos. Si el usuario elige expresamente Rojales o Guardamar, esa selección tiene prioridad como municipio que se comprueba; no se fuerza el resultado si el punto cae fuera de su polígono.

### Camino El Raso: varias referencias oficiales

Se utiliza como punto principal de control la referencia municipal del **Plan de Actuación Municipal frente al riesgo de incendios forestales de Rojales, revisión 2025**: UTM 30N X 701.967,57 / Y 4.214.976,65.

Además, se incorporan tres puntos descritos expresamente en el **Decreto 36/2010**, Plan Rector de Uso y Gestión del Parque Natural de las Lagunas de La Mata y Torrevieja, que conectan con el Camino del Raso o se sitúan en su trazado:

- Punto 3: X 701.147 / Y 4.213.408.
- Punto 4: X 701.463 / Y 4.213.658.
- Punto 5: X 701.607 / Y 4.213.727.

La referencia municipal del PAM tiene un umbral de 300 m. Cada interpretación de los puntos del Decreto tiene un umbral de 120 m. Estos umbrales sirven solo para identificar una geometría cartográfica próxima; no se utilizan para dibujar una carretera ficticia ni para asignar el municipio sin comprobación espacial.

### Búsqueda en fuentes cartográficas

- **IGN-CNIG · Caminos y sendas (MapServer/7):** la consulta sigue buscando por `Vial_Nombre`, `Vial_Nombre_alt` y `Clase`. Los resultados se contrastan con todas las referencias anteriores, y la selección por proximidad ya no depende únicamente de la coordenada del PAM.
- **OpenStreetMap / Overpass:** las consultas locales se centran alrededor de todas las referencias documentales. Los caminos se agrupan por el topónimo solicitado aunque cambie la etiqueta entre «El Raso» y «Camino El Raso».
- **Nominatim y CartoCiudad:** para la búsqueda anclada del Camino El Raso se da prioridad al topónimo corto «El Raso» y a las variantes completas. Las geometrías de un mismo nombre no se dividen por el municipio textual devuelto por el geocodificador. El término municipal del punto candidato se obtiene después, mediante las delimitaciones administrativas.
- **Nomenclátor Toponímic Valencià:** si devuelve una geometría lineal para el nombre, también se contrasta con las referencias documentales antes de generar alternativas.

### Cálculo del PK orientativo

Como los caminos no publican un PK cero ni un sentido oficial, el valor de 0,500 sigue siendo una distancia geométrica orientativa. V57 calcula alternativas a 500 metros en los dos sentidos desde cada referencia documental que se proyecta dentro de su tolerancia sobre la geometría lineal. También conserva las orientaciones desde los extremos de la línea. Cada resultado identifica su fuente y la referencia utilizada.

### Municipio

El municipio se resuelve para cada punto calculado mediante las capas administrativas del ICV y, como respaldo, el Registro Central de Cartografía del IGN-CNIG (SignA, MapServer/15). Rojales solo se selecciona cuando el polígono municipal oficial intersecta el punto. La búsqueda se hace primero por el nombre del camino; el selector municipal aparece después de descubrir las ubicaciones disponibles.

### Agrupación geométrica

Los fragmentos con alias o identificadores de tramo distintos se consideran candidatos del mismo topónimo, pero solo se unen cuando sus extremos presentan continuidad geométrica dentro de la tolerancia de conexión. Los componentes desconectados permanecen separados y se contrastan individualmente con las referencias oficiales.

## Fuentes cartográficas y documentales

- IGN-CNIG, red de transportes, Caminos y sendas (capa 7): `https://certiserviciosgis.ign.es/servicios/rest/services/RT/igr_rt_viario/MapServer/7`
- IGN-CNIG, unidades administrativas, Municipios (capa 15): `https://certiserviciosgis.ign.es/servicios/rest/services/signa/Unidades_Administrativas/MapServer/15`
- ICV, delimitaciones municipales: servicio de delimitaciones utilizado en versiones anteriores.
- Ayuntamiento de Rojales, Plan de Actuación Municipal frente al riesgo de incendios forestales, revisión 2025 (tabla de caminos municipales; Camino El Raso).
- Decreto 36/2010, Plan Rector de Uso y Gestión del Parque Natural de las Lagunas de La Mata y Torrevieja (descripción del trazado y puntos de enlace del Camino del Raso).
- OpenStreetMap, Nominatim, Overpass y CartoCiudad se mantienen como fuentes complementarias. Su geometría se identifica por su procedencia y no se presenta como eje oficial ICV.

## Pruebas ejecutadas

- `node --check app.js`
- `node --check test.js`
- `node test.js`
- Prueba sintética que confirma la referencia PAM de Rojales y las dos interpretaciones de datum de los tres puntos de control del Decreto 36/2010 (siete referencias en total).
- Prueba sintética que proyecta líneas con coordenadas publicadas o transformadas ED50→ETRS89 sobre los puntos de control legales incluso cuando la referencia PAM no es el punto más cercano.
- Prueba sintética que genera candidatos a 500 m en ambos sentidos desde las referencias que intersectan la línea.
- Comprobación estática de que Overpass consulta alrededor de todas las referencias documentales y de que los segmentos con alias distintos se agrupan por el topónimo solicitado.
- Las pruebas históricas de carreteras, PK, conversión GML, CRS, cartografía IGN, municipio y CartoCiudad siguen pasando.

**Limitación de verificación:** estas pruebas son locales y sintéticas. No equivalen a una consulta en directo del servicio IGN, ICV, Overpass, Nominatim o CartoCiudad. La V57 mejora la lógica de selección y el uso de referencias documentales, pero no afirma que las fuentes externas hayan devuelto en vivo la geometría del Camino El Raso durante la generación del paquete. La interpretación del datum del Decreto se conserva en las dos variantes, pues el texto legal no permite elegir una sola de forma concluyente.

## Archivos y caché

- `index.html` carga `app.js?v=57` y `styles.css?v=57`.
- Los manifiestos usan `start_url` con `?v=57`.
- El service worker utiliza `localizador-cv-shell-v57` y elimina las cachés anteriores al activarse.
- El JavaScript se llama `app.js` y permanece en la raíz.

## Instalación

Sustituye los 17 archivos de la raíz del repositorio GitHub Pages por los incluidos en este ZIP. Conserva el nombre `app.js` y sustituye especialmente `index.html`, `styles.css`, los dos manifiestos y `sw.js`. Cierra y vuelve a abrir la PWA; si conserva la interfaz anterior, borra los datos del sitio en Chrome Android.
