# Localizador CV V27

## Cambios de esta versión
- Eliminada la consulta de datos catastrales desde la aplicación (panel, extracción y datos catastrales en informes).
- Se conserva el acceso al visor cartográfico de la Generalitat Valenciana, centrado en las coordenadas GPS mediante `zoomXY`, sin `modoI=sinGC`, por lo que mantiene las pestañas «Inf. General» y «Catastro (WMS)».
- La altitud ya no se consulta al IGN. La interfaz indica que debe leerse en la pestaña «Inf. General» del visor GVA, que publica la altitud ortométrica referida al NMM en Alicante.
- Se mantienen las consultas viarias del ICV, incluidos los portales; cuando el servicio no enlaza portal al vial, la aplicación no inventa un número.

## Nota sobre altitud
El manual público del visor GVA documenta que la pestaña «Inf. General» muestra la altitud ortométrica referida al nivel medio del mar en Alicante. No publica una API independiente para extraer automáticamente ese campo desde una PWA externa. Por ello V27 no presenta una cifra de altitud inventada ni reutiliza la elevación del IGN; abre el visor GVA en el punto exacto para consultar el valor oficial.

## Publicación
Subir todo el contenido del ZIP a la raíz del repositorio GitHub Pages, sustituyendo los archivos anteriores. La caché del service worker cambia a V27.
