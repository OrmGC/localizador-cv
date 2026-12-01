# Localizador CV · V44

## Cambios de V44

- **Carreteras: posición siempre sobre el eje.** La búsqueda manual ya no utiliza la interpolación recta entre las coordenadas de dos hitos como alternativa. Esa cuerda podía cruzar una calle o un camino y colocar el destino fuera de la carretera.
- Para un PK exacto, la coordenada del hito oficial se proyecta sobre la geometría de `CatalogoViarioCV.RedCarreteras`; se ha eliminado el atajo que devolvía directamente la coordenada puntual del hito sin comprobar el eje.
- Para un PK intermedio, la posición se interpola por distancia de estación sobre una única polilínea del eje, entre hitos consecutivos del mismo `id_vial`, previamente proyectados a esa misma geometría.
- Se exige que los hitos queden a un máximo de 55 m de la línea y que la proyección final esté sobre la geometría con tolerancia numérica de 10 cm. Si no se recupera el eje o no hay dos hitos válidos, la búsqueda devuelve un error explicativo y no inventa una coordenada alternativa.
- La recuperación de `RedCarreteras` verifica también ventanas espaciales alrededor de los hitos para completar respuestas parciales del filtro `id_vial`.
- **Caminos: nueva consulta de Nomenclátor.** Se deja de utilizar el WFS INSPIRE `GN.GeographicalNames`, que no era accesible desde la PWA del usuario. La alternativa oficial es el servicio ArcGIS REST del ICV `nomenclator/toponimia_mayor/MapServer/1`, capa `icv_updater.nomenclator.toponimia_lineas`.
- La consulta utiliza `texto_normalizado` y `texto` para buscar el nombre y filtra por los códigos oficiales de clase `30507A` (camí, senda y otras carreteras) y `30508` (assagador). Se convierten las geometrías ArcGIS `paths` en líneas para calcular la distancia acumulada.
- Se mantienen la selección de caminos homónimos por término municipal y el resto de la V43: geolocalización, selección de precisión, información catastral, visor GVA, guiado Google Maps, capturas e informes.
- Recursos y caché del service worker actualizados a V44.

## Fuentes cartográficas y esquema

- Catálogo viario WFS: `https://terramapas.icv.gva.es/0901_Viarias`.
- Capas: `CatalogoViarioCV.PKs` y `CatalogoViarioCV.RedCarreteras`.
- Nomenclátor lineal ICV (ArcGIS REST): `https://carto.icv.gva.es/arcgis/rest/services/nomenclator/toponimia_mayor/MapServer/1`.
- Dominio oficial de `clave_top` en la capa lineal: `30507A` = Camí, senda, altres carreteres; `30508` = Assagador.
- Capa de municipios: `https://carto.icv.gva.es/arcgis/rest/services/0105_delimitaciones/0105_Delimitaciones/MapServer/0/query`.

## Pruebas y limitaciones

- Las pruebas locales verifican que un PK de carretera se proyecta/interpola sobre la línea del eje, que el sistema no usa la interpolación directa entre puntos cuando falta el eje, que no acepta hitos demasiado alejados de la geometría, y que la geometría ArcGIS de caminos se convierte en líneas y reconoce únicamente las clases oficiales de camino.
- La ficha de carretera solo muestra una coordenada generada sobre la geometría lineal devuelta por `RedCarreteras`; no certifica que la geometría de origen esté actualizada o sea topológicamente perfecta.
- El PK de caminos obtenido desde el Nomenclátor continúa siendo una distancia acumulada desde el extremo de la línea; no se presenta como PK oficial.
- La metadata del servicio REST del Nomenclátor ha sido contrastada. La disponibilidad real de consultas CORS desde GitHub Pages y la correspondencia del camino concreto se deben verificar en el teléfono del usuario. En este entorno no se ha podido ejecutar una descarga directa del servicio por limitaciones de DNS/red del contenedor.

## Instalación

Descomprime el ZIP y sube todos los archivos directamente a la raíz del repositorio GitHub Pages, sustituyendo los anteriores. La primera carga debe realizarse mediante HTTPS. Si la PWA conserva archivos antiguos, cierra la aplicación y limpia la caché/datos del sitio para instalar la caché V44.
