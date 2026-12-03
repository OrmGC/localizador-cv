# Localizador CV · V54

V54 parte de la versión final V53 y conserva `app.js` en la raíz del proyecto. Esta versión se centra en dos fallos comunicados en las pruebas reales: la consulta de tramos de la CV-70 estaba mezclando geometrías con el mismo `id_vial` pero alejadas de los hitos PK, y la búsqueda de caminos requería conocer el municipio antes de buscar y podía dejar peticiones externas activas después del timeout.

## Cambios de V54

### CV-70 · geometrías del eje

- Las geometrías recuperadas por `id_vial` se contrastan ahora con las coordenadas UTM de los hitos oficiales antes de incorporarlas al grafo del eje.
- Se descartan del cálculo los tramos que estén fuera del corredor espacial local de los hitos. Un `id_vial` coincidente ya no basta para considerar una geometría como perteneciente al eje en esa ubicación.
- Las consultas espaciales se filtran también en el cliente, por si el WFS devuelve entidades fuera del BBOX solicitado.
- El mensaje de diagnóstico informa de registros lineales recibidos por `id_vial`, registros devueltos por los corredores espaciales, tramos locales aceptados, geometrías alejadas descartadas, radio de búsqueda y distancia de la geometría descartada más próxima.
- Se mantiene la validación estricta: para interpolar el PK, los hitos deben poder ajustarse al mismo eje conectado a menos de 2 m. No se dibujan rectas entre hitos ni se aceptan otras vías como sustituto.

### Caminos · búsqueda antes de elegir municipio

- Se elimina el campo que exigía escribir el término municipal antes de buscar.
- La búsqueda se realiza primero por nombre exacto. Los candidatos solo se muestran si el servicio municipal del ICV ha podido verificar su municipio.
- Si el mismo topónimo devuelve candidatos en varios municipios, la interfaz muestra después del resultado un selector de municipio. Tras elegirlo, presenta las orientaciones/trazados correspondientes.
- Para «Camino del Raso» / «Camino El Raso» se conserva la referencia UTM publicada en el Plan Municipal de Rojales. La búsqueda Overpass regional detecta otros posibles homónimos y añade una consulta local alrededor de esa referencia si la respuesta regional es parcial.
- Las vías residenciales de OpenStreetMap solo se admiten para el Camino El Raso cuando la geometría pasa cerca de la referencia municipal; no se convierten en caminos todas las calles con ese nombre.
- OpenStreetMap se identifica como fuente complementaria no oficial. Un PK geométrico de camino no se presenta como PK oficial.

### Tiempos de espera

- La búsqueda completa de caminos tiene un límite de 24 segundos.
- El límite global cancela las peticiones `fetch` que sigan activas, en vez de limitarse a dejar de esperar su resultado.
- Las consultas Overpass tienen un límite propio y se prueban ventanas regional/local sin dejar la búsqueda indefinidamente activa.

## Archivos y caché

- `index.html` carga `app.js?v=54` y `styles.css?v=54`.
- Los manifiestos usan `start_url` con `?v=54`.
- El service worker utiliza `localizador-cv-shell-v54` y elimina las cachés anteriores al activarse.
- El archivo JavaScript se llama `app.js` y permanece en la raíz.

## Pruebas ejecutadas

- `node --check app.js`
- `node --check test.js`
- `node test.js`
- Pruebas sintéticas heredadas de carreteras, PK, topología, clases de camino, geometrías GML 2D/3D y aliases del Camino El Raso.
- Comprobaciones de fuente para el filtro espacial de tramos por distancia a los hitos, cancelación de peticiones, búsqueda de topónimos sin campo municipal previo y selector de municipio posterior a resultados.

Estas pruebas son locales/sintéticas. No equivalen a una consulta en directo al WFS del ICV ni a Overpass. No se afirma que la geometría real del eje de la CV-70 ya supere la validación de 2 m ni que OpenStreetMap esté devolviendo en directo la geometría del Camino El Raso. La confirmación final requiere probar la PWA publicada contra los servicios cartográficos reales.

## Instalación

Sustituye los archivos del repositorio de GitHub Pages por los 17 archivos de este ZIP, manteniéndolos en la raíz. Conserva el nombre `app.js` y sustituye especialmente `index.html`, `styles.css`, los dos manifiestos y `sw.js`. Cierra y vuelve a abrir la PWA; si conserva la interfaz anterior, borra los datos del sitio en Chrome Android.
