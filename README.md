# Localizador CV · V46

## Cambios de V46

### Búsqueda de puntos kilométricos en carreteras

- La búsqueda de hitos exige coincidencia completa con la designación solicitada. Por ejemplo, `CV-920` no incorpora hitos de `CV-920A` ni de `CV-9201` por una coincidencia parcial.
- Los hitos se agrupan por la carretera consultada y no por `id_vial` o por el texto de la placa. Los identificadores y atributos de los segmentos pueden cambiar al cruzar términos municipales, en intersecciones y cuando cambia un atributo del tramo.
- El eje se recupera exclusivamente desde `CatalogoViarioCV.RedCarreteras`, primero por los `id_vial` de los hitos y después mediante consultas espaciales del corredor, admitiendo segmentos intermedios que tengan otros identificadores solo cuando su designación de carretera coincida íntegramente.
- El eje se reconstruye como un grafo topológico. Se conectan los extremos de segmentos coincidentes y se consideran los segmentos sin depender del orden de respuesta del WFS ni de la dirección de sus coordenadas.
- Los hitos oficiales se proyectan sobre el eje identificado con una tolerancia máxima de 2 m. La coordenada final se devuelve sobre la geometría lineal, no en la coordenada original del hito ni sobre una calle/camino próximo.
- Para un PK entre hitos consecutivos, se interpola la distancia kilométrica sobre el recorrido conectado de la polilínea. Si ambos hitos caen en el mismo segmento fuente, se conecta directamente la proyección a lo largo de ese segmento para evitar que el recorrido vaya a uno de sus extremos y vuelva.
- Se rechazan recorridos desconectados o de longitud geométrica incompatible con el salto entre PK. No se utiliza una línea recta entre puntos ni se sustituye el eje por una vía cercana. Si no se puede recuperar un eje coherente, la búsqueda informa del fallo en lugar de devolver una ubicación aproximada.

El modelo de datos oficial del ICV define los PK como puntos y los tramos como líneas; exige que los hitos se sitúen sobre el tramo correspondiente y que los tramos conectados cumplan continuidad geométrica. También documenta que los tramos se cortan al cambiar de término municipal, en intersecciones y cuando cambian atributos. Ver el [modelo de datos del Catálogo Viario](https://icvficherosweb.icv.gva.es/04/geonetwork/definicion_datos/0901_rtcv_sistemaviario_mdatos_cas.pdf).

### Búsqueda de caminos

- La búsqueda utiliza tres consultas de geometría lineal del Nomenclàtor ICV: `FeatureServer/1/query`, `MapServer/1/query` y, como tercer respaldo, la capa cartográfica `wms_toponimia_escalas/MapServer/10/query` (`cv250_lineal`).
- Si un servicio devuelve el nombre pero no una clase de camino reconocible, la aplicación continúa con las otras capas lineales en vez de detenerse en la primera coincidencia nominal.
- Se buscan los campos `texto` y `texto_normalizado`, con variantes de consulta que contemplan el nombre completo y su parte distintiva.
- La comparación trata `Camino` y `Camí` como equivalentes. Por ejemplo, `Camino Del Dos` puede coincidir con `Camí del Dos`.
- Se aceptan los códigos de clase conocidos para camí/senda, assagador y pista, así como GR/PR. Cuando el código de la capa cartográfica varía, se admite también una geometría lineal cuyo propio topónimo comienza explícitamente por `Camí`, `Senda`, `Assagador`, `Pista`, `Carrerada` o `Cabanera`, salvo códigos que identifican expresamente vías urbanas o ferroviarias.
- El PK de un camino es una distancia acumulada desde el extremo inicial de la geometría lineal publicada; no es un hito kilométrico oficial.
- Si hay varias geometrías del mismo nombre, se calculan alternativas y se muestra el término municipal de cada punto para que el usuario seleccione la correcta.

### Conservación del resto de la aplicación

Se conserva la geolocalización, la selección de precisión de 5/10/20 m, la identificación de calles y portales, la consulta catastral, el visor GVA, las búsquedas de Google Maps y las capturas PNG de la versión precedente.

## Fuentes cartográficas

- WFS Catálogo del Sistema Viario ICV: `https://terramapas.icv.gva.es/0901_Viarias`
- Capas: `CatalogoViarioCV.PKs` y `CatalogoViarioCV.RedCarreteras`
- Modelo de datos oficial: `https://icvficherosweb.icv.gva.es/04/geonetwork/definicion_datos/0901_rtcv_sistemaviario_mdatos_cas.pdf`
- Nomenclàtor ICV línea: `https://carto.icv.gva.es/arcgis/rest/services/nomenclator/toponimia_mayor/FeatureServer/1`
- Nomenclàtor ICV escala cartográfica: `https://carto.icv.gva.es/arcgis/rest/services/nomenclator/wms_toponimia_escalas/MapServer/10`
- Ficha del Nomenclàtor: `https://dadesobertes.gva.es/dataset/nomenclator-toponimic-valencia-de-la-comunitat-valenciana5`

## Pruebas incluidas

`test.js` comprueba con geometrías sintéticas:

- Interpolación sobre un eje curvo con hitos pertenecientes a diferentes `id_vial` y segmentos intermedios.
- Interpolación de dos hitos que caen dentro del mismo segmento de línea.
- Proyección de un PK exacto sobre el eje.
- Independencia respecto del orden de descarga y la orientación de líneas.
- Rechazo de hitos alejados del eje, de segmentos desconectados y de líneas paralelas cercanas.
- Coincidencia exacta de la designación de carretera y rechazo de nombres con sufijos de otra carretera.
- Conversión de las geometrías lineales del Nomenclàtor, reconocimiento de clases de camino y equivalencia entre `Camino Del Dos` y `Camí del Dos`.

Las pruebas locales no sustituyen una comprobación en vivo. En este entorno no se ha podido ejecutar una descarga directa de los servicios WFS/ArcGIS del ICV por limitaciones de DNS/red. Es necesario verificar las peticiones reales desde GitHub Pages y el teléfono Android, especialmente la carretera y el camino que han dado problemas.

## Instalación

Descomprime el ZIP y sube todos los archivos directamente a la raíz del repositorio GitHub Pages, sustituyendo los anteriores. La primera carga debe realizarse mediante HTTPS. Si la PWA conserva archivos antiguos, cierra la aplicación y limpia la caché/datos del sitio para instalar la caché V46.
