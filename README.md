# Localizador CV · V47

## Correcciones de V47

### Búsqueda de puntos kilométricos en carreteras

- Corregido el error JavaScript `segment is not defined` que se producía al crear los candidatos de proyección de los hitos. La referencia de cada segmento se conserva desde el objeto de proyección (`projection.segment`), en vez de utilizar una variable de bucle fuera de su ámbito.
- Se mantiene la reconstrucción topológica del eje de V46: segmentos conectados, hitos oficiales proyectados sobre la geometría, interpolación por distancia a lo largo de la polilínea y rechazo de líneas desconectadas o vías próximas que no correspondan.
- Se conserva la coincidencia completa de la designación de carretera para impedir mezclar, por ejemplo, CV-920 con CV-920A.

### Búsqueda de caminos del Nomenclátor

- La búsqueda descubre las capas lineales publicadas por el servicio `nomenclator/wms_toponimia_escalas/MapServer` y las ordena por nivel de detalle (`cv05_lineal`, `cv10_lineal`, `cv25_lineal`, etc.). Se mantiene como respaldo el servicio `nomenclator/toponimia_mayor/MapServer/1` y la capa `cv250_lineal`.
- Cada capa almacena su lista real de campos. La aplicación solo consulta columnas existentes en esa capa, evitando que una columna ausente en una escala invalide la consulta.
- Busca en `texto`, `texto_normalizado`, `textos20`, `textos500` y `transcripcion` cuando estén publicados por la capa. Esto permite recuperar nombres alternativos que no siempre son el rótulo principal.
- La comparación normaliza acentos y equipara `Camino` con `Camí`, pero ahora exige que todas las palabras distintivas del nombre consultado aparezcan en la etiqueta almacenada. Una etiqueta genérica como `Camí` ya no se considera coincidencia de `Camino del Dos`.
- Cuando hay varias etiquetas del mismo registro, la ficha muestra la coincidencia completa más específica (por ejemplo, `Camí del Dos`) y no el rótulo genérico (`Camí`).
- La ficha identifica la capa real que ha proporcionado la geometría lineal, por ejemplo `cv05_lineal`, en lugar de mostrar siempre un nombre de capa genérico.
- Se mantiene el filtro de geometría lineal y la validación de clase de camino, además de la asignación del término municipal y el cálculo de PK geométrico (distancia acumulada desde el extremo inicial; no es un PK oficial).

## Fuentes cartográficas y criterios

- Catálogo del Sistema Viario ICV: `https://terramapas.icv.gva.es/0901_Viarias`, capas `CatalogoViarioCV.PKs` y `CatalogoViarioCV.RedCarreteras`.
- Nomenclàtor Toponímic Valencià: capas lineales por escala publicadas en `https://carto.icv.gva.es/arcgis/rest/services/nomenclator/wms_toponimia_escalas/MapServer` y capa de toponimia lineal `https://carto.icv.gva.es/arcgis/rest/services/nomenclator/toponimia_mayor/MapServer/1`.
- La documentación oficial del ICV explica que el NTV tiene geometrías puntuales, lineales y poligonales; entre los elementos lineales incluye expresamente caminos y sendas, y el visor muestra la toponimia a distintas escalas. También describe el servicio WFS INSPIRE y el buscador Solr. Ver la documentación del NTV: `https://icv.gva.es/documents/163232390/167415681/nomenclator_toponimico_valenciano_cast.pdf/0775d85a-2dd3-4f26-9fd9-bcf5e44fb825`.
- Municipios: servicio ICV `0105_Delimitaciones/MapServer/0/query`.

## Pruebas realizadas

- `node --check app.js` y `node --check test.js`.
- `node test.js`: pruebas geométricas de PK, proyección de hitos, continuidad de segmentos, coincidencia de denominaciones, equivalencia Camino/Camí y selección de etiqueta completa.
- Prueba de navegador Chromium con respuestas WFS/ArcGIS simuladas: la búsqueda `CV-920`, PK `16+200`, devuelve una posición sobre el eje entre los hitos `16+000` y `17+000` sin `ReferenceError`; `Camino del Dos` recupera `Camí del Dos` en la capa detallada `cv05_lineal`, con municipio Guardamar del Segura. No se registraron errores JavaScript.
- **Limitación:** las pruebas del navegador usan respuestas simuladas. No se ha podido ejecutar desde este entorno la consulta real a los servidores ICV; la disponibilidad CORS y el registro real del topónimo deben confirmarse en GitHub Pages y en el Xiaomi 17T.

## Instalación

Descomprime el ZIP y sube todos los archivos directamente a la raíz del repositorio GitHub Pages, sustituyendo los anteriores. La primera carga debe realizarse mediante HTTPS. Después, cierra la PWA y vuelve a abrirla. Si conserva recursos antiguos, limpia la caché/datos del sitio para instalar la caché V47.
