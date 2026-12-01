# Localizador CV V40

## Cambios sobre V39

1. **Información GVA de caminos visible:** se rellenan en pantalla el inicio cartográfico, la distancia acumulada desde el inicio hasta la posición, la longitud del trazado conectado, el número de tramos y la continuidad de la reconstrucción.
2. **Contraste OpenStreetMap más selectivo:** OSM solo complementa un resultado que GVA/ICV ya ha clasificado como camino. Se excluyen `residential`, `unclassified`, `service` y otras clases de calles/carreteras; se filtran aceras (`footway=sidewalk`) y carriles ciclistas pintados. La geometría debe quedar dentro de un umbral de proximidad calculado a partir de la precisión Android y limitado a 10–25 m. OSM nunca decide la clase de vía ni las intersecciones.
3. **Copiar e informe PNG completos:** se incluyen los datos GVA y los datos OSM que aparecen en la ficha, diferenciando ambas fuentes. También se aclara que la distancia es acumulada sobre el trazado desde su extremo geométrico inicial, no distancia recta GPS-extremo.
4. **Caché/versiones coherentes:** `index.html`, `manifest.json`, `manifest.webmanifest`, `sw.js`, CSS, JavaScript y caché del service worker están versionados como V40.
5. **Número de portal y procedencia correctos:** si ICV devuelve un portal asociado mediante `id_vial` exacto, su número permanece como resultado principal. CartoCiudad se conserva como contraste secundario y solo proporciona el número mostrado cuando ICV no tiene un portal asociado. La interfaz, el texto copiado y el PNG identifican la fuente del número.

## Conservado de V39

- Se mantiene la selección de precisión de 5, 10 y 20 metros sin cambios.
- Se mantiene la consulta y visualización de información catastral.
- Se mantienen los visores cartográficos, los resultados de carreteras/PK, calles, caminos e intersecciones, y la captura PNG.
- GVA/ICV sigue siendo la fuente que clasifica carreteras, caminos y calles.

## Pruebas

- `node --check app.js`: sintaxis JavaScript correcta.
- `node --check test.js` y `node test.js`: pruebas automatizadas incluidas superadas.
- Las pruebas locales no sustituyen la comprobación en línea de los servicios WFS del ICV, CartoCiudad, Catastro y Overpass/OSM ni una prueba real en Android. Esas consultas dependen de conectividad, disponibilidad del proveedor y políticas CORS.

## Publicación

Sube **todo el contenido** de este ZIP a la raíz del repositorio GitHub Pages, sustituyendo los archivos anteriores. Tras publicar, cierra la PWA y vuelve a abrirla para que el navegador descargue el service worker V40. Si conserva recursos antiguos, elimina los datos de sitio/caché de la PWA y vuelve a cargar la página.

Atribución OSM: © OpenStreetMap contributors. Datos bajo licencia ODbL.
