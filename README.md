# Localizador CV · V53

V53 parte del paquete final V52 y mantiene `app.js` en la raíz del proyecto. Esta versión corrige la lectura de geometrías GML, normaliza posibles órdenes de ejes geográficos, prioriza la búsqueda local del Camino El Raso en Rojales y limita la duración de las consultas cartográficas.

## Cambios de V53

### CV-70 y geometrías de RedCarreteras

- El lector GML interpreta geometrías `Curve` con todos sus `LineStringSegment`; la versión anterior podía conservar solo el primer segmento de una curva.
- Distingue secuencias 3D XYZ y 2D cuando `srsDimension` no está declarado, con tratamiento separado para coordenadas geográficas de la Comunitat Valenciana.
- Convierte coordenadas geográficas que lleguen en orden latitud/longitud o longitud/latitud a UTM 30 antes de medir distancias contra los hitos PK.
- Las consultas WFS solicitan EPSG:25830 cuando el servidor lo admite; no se acepta una vía cercana ni se dibuja una recta artificial entre hitos.
- Cuando no consigue ajustar los hitos al eje, el diagnóstico incluye coordenadas UTM de los hitos y extensión espacial del eje recuperado, para distinguir errores de CRS de geometrías incompletas.

### Camino El Raso · Rojales

- Reconoce «Camino del Raso», «Camino El Raso» y formas valencianas documentadas como equivalencias exactas locales.
- Interpreta correctamente entradas municipales como `Rojales` y `Rojales, Alicante`.
- Para este topónimo y municipio, intenta primero una consulta Overpass local acotada alrededor del punto de referencia publicado en el Plan Municipal de Rojales (UTM X 701967.57, Y 4214976.65).
- La geometría procedente de OpenStreetMap se etiqueta como fuente complementaria no oficial. El municipio del punto calculado debe verificarse con el servicio municipal del ICV antes de presentarlo como resultado confirmado.
- No se envían nombres de capa CV05 supuestos: si `CV05ComuRed` no aparece anunciado en GetCapabilities, se informa de la limitación.

### Límites de espera

- Las consultas de metadatos y geometrías usadas en la búsqueda de caminos tienen límites de espera.
- La búsqueda completa de camino finaliza como máximo a los 35 segundos y muestra un error en lugar de dejar el indicador de búsqueda activo indefinidamente.
- La consulta local Overpass para El Raso tiene un límite propio; si el servicio externo no responde, se informa y se continúa con las fuentes ICV disponibles.

## Archivos y caché

- `index.html` carga `app.js?v=53` y `styles.css?v=53`.
- El service worker utiliza `localizador-cv-shell-v53` y elimina cachés anteriores al activarse.
- Los manifiestos se actualizan a `?v=53`.
- El archivo JavaScript de la aplicación se llama `app.js` (no `app-v53.js`).

## Pruebas ejecutadas

- `node --check app.js`
- `node --check test.js`
- `node test.js`
- Pruebas sintéticas para coordenadas GML 2D/3D, curvas con varios segmentos, normalización de eje geográfico, equivalencias del Camino El Raso, municipio con provincia y límite temporal de búsqueda.

Estas pruebas verifican lógica local con datos de prueba. No equivalen a una consulta en directo al WFS del ICV, al servicio municipal ni a Overpass. No se afirma que la geometría real del Camino El Raso esté actualmente publicada en OpenStreetMap ni que la topología real de la CV-70 ya supere la validación. La confirmación final requiere probar la PWA instalada contra los servicios cartográficos en vivo.

## Instalación

Sustituye los archivos del repositorio de GitHub Pages por los 17 archivos de este ZIP, manteniendo todos en la raíz. Publica también `index.html`, `app.js` y `sw.js`. Después cierra y vuelve a abrir la PWA; si conserva la interfaz anterior, borra los datos del sitio en Chrome Android.
