# Localizador CV · V50

## Objetivo de esta versión

V50 corrige dos fallos reportados al buscar caminos y puntos kilométricos de carreteras. Se construye sobre V49 y conserva la selección de precisión GPS, la consulta del visor GVA, las búsquedas manuales y el botón «Abrir en Google Maps».

## Cambios de V50

### 1. Nueva fuente de caminos: cartografía CV05 del ICV (escala 1:5.000)

- Se incorpora como primera fuente de búsqueda la capa lineal `CV05ComuRed` del WFS oficial `0101_BCV05`, además del Catálogo Viario y el Nomenclàtor Toponímic Valencià.
- Se consulta el topónimo asociado (`TEXTO`) y se agrupan los tramos mediante el identificador de topónimo (`ID_TOPO`). Se conserva la clase física (`FICHA`) y la tipología toponímica (`CLAVE_TOP`) para no confundir calles y carreteras con caminos.
- Un camino rotulado expresamente como «Camino/Camí …» se admite aunque su superficie física esté clasificada como carretera asfaltada (`COM02`). Esto evita descartar un camino por su pavimentación. Una carretera asfaltada sin nombre explícito de camino no se incorpora como camino.
- Las consultas prueban filtro OGC/FES y, como alternativa, CQL en el mismo servicio CV05. Se descubren el nombre real de la capa y los campos publicados a través de `GetCapabilities` y `DescribeFeatureType`, con respaldo en el esquema oficial cuando el XSD llega mediante importaciones.
- Se mantiene la coincidencia bilingüe estricta castellano/valenciano: por ejemplo, `Camino del Dos` ↔ `Camí del Dos`. No se aceptan nombres incompletos ni caminos con calificadores distintos.
- El municipio se verifica sobre las coordenadas del PK geométrico. Cuando se indica un municipio, las alternativas no verificadas o de otras localidades no se muestran como ubicaciones confirmadas.
- Los caminos no tienen necesariamente un PK cero ni un sentido kilométrico oficial en estas capas. Se muestran las orientaciones geométricas posibles y se identifica el resultado como distancia orientativa, no como PK oficial certificado.

### 2. Lectura de geometrías WFS/GML

- El lector ahora respeta la dimensión declarada en `posList`, `pos` y sus elementos GML contenedores.
- Si el WFS no declara dimensión, se interpreta la geometría EPSG:25830 como 2D. Si declara 3D, se conserva la tercera coordenada como Z y se utilizan correctamente X/Y.
- Este cambio evita que una línea 2D sea interpretada erróneamente como tripletas X/Y/Z, lo que podía descomponer o desplazar las geometrías de carreteras y caminos.

### 3. CV-70 y PK 12+500

- Se ha reescrito la proyección de hitos sobre las aristas del eje con referencias explícitas (`sourceEdge`), eliminando la dependencia de una variable `segment` fuera de su ámbito.
- Cuando existe un hito oficial exacto en `CatalogoViarioCV.PKs`, se conserva la coordenada publicada por el ICV. No se descarta por no recuperar el eje de `RedCarreteras` o por una pequeña separación entre capas.
- Cuando el PK no tiene hito exacto, se calcula sobre una ruta conectada de `RedCarreteras` entre los hitos oficiales inferior y superior. No se dibuja una línea recta ni se usa otra vía como sustituto.
- Se mantiene la validación del código viario completo, de modo que `CV-70` no se confunda con `CV-700` o `CV-70A`.

### 4. Evitar que el navegador cargue el JavaScript anterior

- El archivo principal se publica con el nombre estándar `app.js` y la página carga `app.js?v=50`.
- Se renuevan el identificador de caché del service worker y las referencias `?v=50` en HTML y manifiestos. El service worker elimina las cachés anteriores al activarse.
- El archivo `app.js` incluido en este ZIP es la versión V50; sustituye el `app.js` anterior del repositorio.

### 5. Google Maps

- Se mantiene el botón «Abrir en Google Maps», que abre directamente las coordenadas del punto localizado. No crea una ruta ni inicia navegación.

## Fuentes cartográficas

- Cartografía oficial ICV CV05, escala 1:5.000: `https://terramapas.icv.gva.es/0101_BCV05` — capa `CV05ComuRed`.
- Ficha del conjunto de datos y servicios CV05: `https://dadesobertes.gva.es/es/dataset/cartografia-oficial-de-la-comunitat-valenciana-a-escala-1-5-000-del-institut-cartografic-valenc5`.
- Modelo de datos BCV05: `https://contrataciondelestado.es/wps/wcm/connect/PLACE_es/Site/area/docAccCmpnt?DocumentIdParam=d32153b6-b11b-45e6-87ee-08c7a08ee98c&cmpntname=GetDocumentsById&source=library&srv=cmpnt`.
- Catálogo del Sistema Viario ICV: `https://terramapas.icv.gva.es/0901_Viarias`, capas `CatalogoViarioCV.PKs` y `CatalogoViarioCV.RedCarreteras`.
- Nomenclàtor Toponímic ICV: `https://carto.icv.gva.es/arcgis/rest/services/nomenclator/wms_toponimia_escalas/MapServer`.
- Municipios ICV: `https://carto.icv.gva.es/arcgis/rest/services/0105_delimitaciones/0105_Delimitaciones/MapServer/0/query`.

## Pruebas realizadas

- `node --check app.js` y `node --check test.js`.
- `node test.js`: pruebas de interpolación de PK, hitos oficiales exactos incluso sin eje recuperado, conectividad de carreteras, conservación de referencias de arista, clasificación de caminos CV05, aceptación de un camino asfaltado con topónimo explícito, rechazo de carretera ordinaria y lectura de coordenadas GML 2D/3D.
- No se ha podido ejecutar una prueba de navegador en esta sesión; la navegación local de prueba fue bloqueada por el entorno de ejecución. La comprobación de extremo a extremo debe hacerse desde el alojamiento de GitHub Pages.
- **Limitación importante:** el entorno de creación no ha podido ejecutar consultas directas a los servidores WFS/ArcGIS del ICV. Las pruebas de navegador usan respuestas simuladas. Por eso no puedo afirmar que el servicio esté devolviendo ahora mismo el registro real de «Camino del Raso» en Rojales ni los hitos/eje reales de la CV-70. La incorporación de CV05 cubre una fuente oficial que V49 no consultaba, pero la comprobación final de esas dos ubicaciones debe hacerse desde GitHub Pages.

## Instalación

1. Descomprime `localizador_cv_pwa_v50.zip`.
2. Sube y sustituye los archivos en la raíz del repositorio de GitHub Pages. Incluye y sobrescribe el `app.js` anterior con el archivo de este paquete.
3. Comprueba que se han publicado `index.html` y `sw.js` de V50 junto con `app.js`.
4. Cierra completamente la PWA y vuelve a abrirla. V50 conserva el nombre estándar `app.js`, pero utiliza la referencia `?v=50` y un nombre de caché nuevo para evitar reutilizar el código de V49.
5. En caso de que Chrome siga mostrando la versión anterior, actualiza la página y borra los datos del sitio de GitHub Pages en Chrome Android.

**Para probar el Camino del Raso:** selecciona «Caminos», introduce `Camino del Raso`, `0+500` y `Rojales` en «Término municipal».

**Para probar la carretera:** selecciona «Carreteras», introduce `CV-70` y `12,500`.
