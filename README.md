# Localizador CV · V72 (Alicante)

V72 adapta el buscador manual de caminos exclusivamente a la provincia de Alicante/Alacant. El formulario ya no muestra un selector de provincias. La búsqueda utiliza un índice local derivado del inventario IGN-CNIG de Redes de Transporte provincial, y cuando no encuentra un nombre exacto propone alternativas por similitud fonética para que el usuario elija.

## Inventario provincial incorporado

- Archivo fuente del usuario: `RT_ALICANTE_ALACANT_shp.zip`.
- Capa usada: `rt_tramo_vial.shp`, en ETRS89 geográfico (EPSG:4258).
- El fichero explicativo del ZIP describe `rt_tramo_vial` como unión de la geometría de los viales con su información alfanumérica mediante la tabla de relación `rrt_tramo_vial`.
- La identidad del vial se conserva mediante `id_vial`; los segmentos se identifican con `id_tramo`.
- Se han indexado 1.041 identificadores de viales con nombre en las clases `Camino` y `Senda`; se incluyen 8.691 geometrías de segmento asociadas a dichos identificadores, incluso cuando el tramo asociado figura en una clase urbana u otra clase de continuidad del mismo vial.
- Se excluyen identificadores genéricos sin nombre (`Desconocido`). Los 70 nombres repetidos con distintos `id_vial` se conservan como recorridos candidatos separados, salvo que la reconstrucción geométrica acredite que son continuaciones conectadas.
- El índice optimizado se distribuye como `caminos-alicante.json` (aprox. 3,95 MB sin comprimir). El ZIP original de más de 100 MB no se necesita en el despliegue web.

## Búsqueda manual de caminos en V72

1. El usuario escribe únicamente el nombre del camino; no hay selector de provincia ni campo PK.
2. Se intenta primero una coincidencia exacta normalizada, incluyendo equivalencias comunes castellano/valenciano y acentos.
3. Si no existe coincidencia exacta en el índice provincial, se consultan los servicios cartográficos complementarios existentes. Si tampoco devuelven un resultado exacto, se calcula similitud fonética/ortográfica contra los nombres oficiales del índice IGR-RT.
4. Las sugerencias fonéticas se presentan como aproximadas, con porcentaje de similitud y municipios del recorrido, y siempre requieren selección expresa, incluso cuando solo haya una sugerencia.
5. Cada `id_vial` aporta todos sus segmentos. La reconstrucción topológica combina los segmentos conectados y conserva los componentes desconectados de una misma identidad como una sola ficha MultiLineString. Los caminos con el mismo nombre pero distintos `id_vial` permanecen como opciones diferentes cuando no hay continuidad geométrica acreditada.
6. Se mantienen el mapa Leaflet, la geometría completa, los marcadores de inicio/final y la selección del punto de acceso.

## Notas sobre las sugerencias fonéticas

La comparación tolera acentos, variantes Camino/Camí, apóstrofos y equivalencias habituales de pronunciación castellana/valenciana (b/v, h muda, qu/k, g/j ante e-i, ll/y y c/z/s con claves fonéticas alternativas). El porcentaje es una puntuación de similitud para ordenar sugerencias, no una probabilidad ni una confirmación de identidad. Debe revisarse el nombre, la longitud y los municipios antes de seleccionar una alternativa.

## Validación

- Se comprueba que la interfaz no contiene el selector provincial de caminos.
- Se comprueba que el nombre exacto devuelve rutas por `id_vial` y que los tramos del mismo vial se reúnen en una ficha.
- Se comprueba que nombres repetidos con identificadores y geometrías separados siguen siendo alternativas.
- Se comprueba que una consulta sin coincidencia exacta devuelve sugerencias fonéticas ordenadas y que una sola sugerencia no se selecciona automáticamente.
- Se comprueban conversiones EPSG:4258 a UTM 30N, mapa, extremos y caché PWA.
- `node --check app.js`, `node --check test.js` y `node test.js`.

**Límite:** el índice integrado refleja el contenido del ZIP provincial facilitado por el usuario (ficheros modificados en julio de 2026). Los topónimos que no figuren en ese inventario dependen de los servicios cartográficos complementarios; las sugerencias fonéticas no sustituyen la comprobación humana del trazado.

---

# Localizador CV · V71

V71 añade un mapa interactivo a la búsqueda manual de caminos. Dibuja la geometría completa recuperada como una capa vectorial seleccionable, identifica los extremos de inicio y final y permite elegir un punto de acceso pulsando sobre el trazado, usando sus extremos o arrastrando el marcador de acceso. La base cartográfica es OpenStreetMap y la geometría del camino procede del motor federado ICV/IGN/INSPIRE/OSM/CartoCiudad de V70.

## Cambios de V70 · Un resultado por camino completo

- La búsqueda manual ejecuta ahora el recolector de geometrías CV05. En V69 existía el código del servicio, pero no se incorporaba al flujo de búsqueda manual.
- Los tramos CV05 se consultan sin filtrar por municipio. Cuando está disponible, `ID_TOPO` se conserva como identidad de apoyo para consolidar registros procedentes de esa cartografía; no se utiliza como frontera obligatoria porque puede cambiar entre municipios.
- La consulta nacional INSPIRE `sequenceByName` se ejecuta sin recortar por la provincia; asigna una identidad de secuencia compartida a los RoadLink devueltos por cada alias. Los componentes de una secuencia se presentan en una única ficha, incluso si el servicio los devuelve separados.
- La provincia seleccionada acota la consulta inicial de IGN y sirve para descubrir `Vial_id` candidatos. Después, la app vuelve a consultar esos identificadores en la capa nacional sin filtro provincial ni municipal, por lo que recupera también las continuaciones fuera del término municipal o provincia inicial. Conserva los tramos aunque los registros recuperados no repitan el nombre completo o queden lejos del punto de referencia local.
- Las identidades de ruta procedentes de IGN, ICV-CV05 e INSPIRE se consolidan mediante geometrías compartidas: cuando una geometría completa enlaza dos identificadores locales distintos, ambos quedan agrupados en el mismo camino. La reconstrucción también elimina duplicados con una tolerancia más estricta para no colapsar caminos paralelos cercanos.
- La reconstrucción y deduplicación se ejecutan antes de presentar opciones. Las distintas localidades o municipios no generan por sí mismos alternativas separadas.
- Los caminos realmente diferentes con el mismo nombre continúan siendo alternativas independientes cuando sus secuencias/recorridos no se enlazan.
- Si una identidad oficial/INSPIRE acredita que varios componentes pertenecen a una misma secuencia, se muestran juntos en una sola ficha como `MultiLineString`. Cuando hay un hueco de hasta 500 m con extremos únicos y alineados, se añade un conector geométrico inferido y se identifica como tal; los huecos mayores permanecen como componentes separados dentro de la misma ficha si comparten identidad oficial.
- Se mantiene el formulario manual de caminos por nombre y provincia, sin campo PK. Se conserva el punto medio del recorrido completo como ubicación representativa.
- Se actualiza la caché PWA a `localizador-cv-shell-v70` y los recursos estáticos a `?v=70`.

### Pruebas V70

- La búsqueda manual incorpora CV05 e INSPIRE como fuentes de geometría.
- Se verifica que las secciones RoadLink separadas bajo una misma secuencia forman una única opción.
- Se verifica que una separación municipal de 350 m, con extremos inequívocos y continuidad direccional, se reconstruye como un único recorrido; una discontinuidad de 700 m permanece sin coser.
- Se verifica que diferentes `Vial_id` del IGN quedan agrupados cuando una secuencia nacional/geométrica enlaza sus trazados.
- Se verifica que dos secuencias distintas y separadas con el mismo nombre siguen produciendo dos opciones.
- Se comprueba que las continuaciones IGN con nombre vacío/abreviado no se descartan cuando pertenecen a un `Vial_id` descubierto en la consulta semilla.
- `node --check app.js`, `node --check test.js` y `node test.js`.

**Límite de verificación:** las pruebas automatizadas emplean geometrías simuladas. El acceso a los servicios WFS/ArcGIS, sus respuestas reales para cada topónimo y la continuidad efectiva de un camino concreto deben comprobarse en ejecución desde la PWA. No se conectan artificialmente discontinuidades grandes: cuando las fuentes no acreditan el trazado faltante, la app conserva la falta de continuidad como componente dentro de una sola ficha de ruta identificada o informa de que la cobertura es incompleta, en vez de fabricar una geometría.

---

# Localizador CV · V69

V69 modifica la búsqueda manual de caminos: ya no solicita ni calcula un punto kilométrico. El formulario pide únicamente el nombre del camino y la provincia. La aplicación recupera las geometrías lineales de las fuentes disponibles, reconstruye cada recorrido conectado como una sola línea, comprueba los municipios y provincias que atraviesa, y presenta una alternativa por recorrido completo cuando existen caminos homónimos.

## Cambios de V69 · Localización del camino sin PK

- Eliminado el campo de punto kilométrico del formulario manual de caminos. Se conserva el PK para las búsquedas manuales de carreteras y en los motores internos que se usan como complemento de otras funciones.
- La búsqueda manual de caminos usa un flujo independiente (`searchPathLocation`): recupera geometrías completas y reconstruye los recorridos antes de aplicar la provincia seleccionada.
- La ubicación mostrada es un punto representativo calculado en el punto medio geométrico del recorrido completo. Se identifica expresamente como ubicación representativa y no como PK ni como origen oficial.
- La ficha presenta coordenadas del punto medio, longitud total, inicio, final, provincia(s), municipios que atraviesa y fuentes cartográficas.
- Si hay un único recorrido se selecciona directamente; si hay varios caminos homónimos en la provincia, se presentan las geometrías completas para elegir.
- El visor GVA se centra en el punto medio y ajusta el zoom a la extensión aproximada de la geometría. Google Maps abre ese punto como referencia, sin simular una ruta a lo largo del camino.
- Se actualizan `index.html`, `app.js`, manifiestos y service worker a V69 (`localizador-cv-shell-v69`).

### Pruebas V69
- El formulario de caminos contiene nombre y provincia y no contiene campo PK.
- `runManualSearch` usa `searchPathLocation`, no `searchPathPk`, para el tipo camino.
- La reconstrucción en modo `locationOnly` no filtra por longitud/PK, no devuelve valor PK y coloca el punto representativo a mitad del recorrido unificado.
- Se conservan las pruebas de caminos homónimos, geometrías conectadas, solapamientos, huecos, filtro provincial y cobertura municipal.
- `node --check app.js`, `node --check test.js` y `node test.js`.

**Limitación de verificación:** las pruebas automatizadas usan geometrías sintéticas y no sustituyen una consulta en vivo de ICV/IGN para un camino real. El punto medio es una referencia geográfica del recorrido, no un acceso garantizado a la línea completa dentro del visor GVA ni una navegación por su trazado.

---

# Localizador CV · V68

V68 corrige la reconstrucción incompleta de caminos que V67 todavía podía presentar como varias opciones cuando las fuentes cartográficas cortaban el trazado por términos municipales. La reconstrucción ya no depende de municipio, identificador de tramo ni capa de origen: reúne todas las secciones del mismo nombre recuperadas para la provincia seleccionada y construye componentes de recorrido por continuidad geométrica.

## Cambios de V68 · Reconstrucción intermunicipal del recorrido completo

- Todas las secciones lineales recuperadas para el topónimo se incorporan a una única fase de reconstrucción antes de presentar alternativas al usuario. El municipio y el `id` de la entidad no son claves para separar recorridos.
- Se conservan las uniones exactas, las secciones en sentido inverso, los solapamientos parciales y los extremos que caen sobre el interior de otra sección.
- Para los cortes de cartografía en límites municipales, se permite coser huecos de hasta 500 m únicamente cuando los dos extremos son correspondencias mutuas únicas y sus direcciones de salida son muy compatibles (alineación mínima 0,82 para huecos superiores a 40 m). Los conectores inferidos se marcan expresamente en el resultado, se cuantifican y se incluyen en la longitud geométrica; no se presentan como geometría oficial publicada.
- Los caminos homónimos paralelos o con conexiones ambiguas no se unen automáticamente. Se mantienen como recorridos alternativos separados para que el usuario pueda elegir el trazado completo correcto.
- Las discontinuidades superiores a 220 m o ambiguas no se inventan: se mantienen diferenciadas y deben resolverse con geometría cartográfica adicional. Esto evita fabricar kilómetros o conectar dos caminos homónimos distintos.
- El PK orientativo sigue acumulándose desde el primer extremo de la geometría reconstruida, respetando el orden direccional de la fuente prioritaria publicada. Los metros de conectores inferidos se identifican en la nota de resultado.
- La selección provincial, la identificación de municipios atravesados y la presentación de una alternativa por recorrido completo se conservan. La relación de municipios se calcula después de reconstruir la línea.
- Se actualiza la caché a `localizador-cv-shell-v68`, los recursos a `?v=68` y el script principal a `app.js?v=68`.

### Pruebas V68
- Tres secciones etiquetadas con municipios distintos, separadas por dos huecos direccionalmente compatibles, se reconstruyen como una sola alternativa.
- Los dos conectores inferidos se contabilizan exactamente una vez en la longitud total.
- Caminos homónimos paralelos y próximos continúan separados.
- Secciones con una discontinuidad grande superior a 220 m no se unen automáticamente.
- Se mantienen las pruebas previas de fragmentos contiguos, geometrías invertidas, solapamientos, PK desde el primer extremo, provincias y consulta de municipios a lo largo de toda la geometría.
- `node --check app.js`, `node --check test.js` y `node test.js`.

**Limitación de verificación:** los tests simulan líneas y cortes municipales. No hay un conjunto de coordenadas facilitado para el camino real que está fallando y no se ha podido certificar todavía que las geometrías en vivo del ICV/IGN publiquen todas sus secciones. Si una fuente omite una parte larga o no existe una continuación geométrica inequívoca, V68 no la inventa: lo informa/ mantiene como componente separado para evitar asignar PK sobre una conexión falsa.

---

# Localizador CV · V67

V67 parte de V66 y vuelve a incorporar la provincia como filtro explícito en el formulario de búsqueda manual de caminos. La selección provincial limita el ámbito de resultados. La geometría se reconstruye antes de calcular el PK y el resultado es una línea completa por recorrido conectado, no una lista de secciones.

## Cambios de V67 · Selector provincial, geometría completa y origen de medición

- El formulario de búsqueda de caminos incorpora un desplegable obligatorio para seleccionar Alicante, Castellón o Valencia. La provincia se valida contra los polígonos administrativos intersectados por el recorrido completo, no contra el municipio del punto PK.
- Antes de calcular el PK, la búsqueda recupera geometrías de ICV, IGN-CNIG, Nomenclàtor, OSM y CartoCiudad. Une los fragmentos que conectan por sus extremos (y repara pequeñas diferencias de digitalización de hasta 6 m), elimina duplicados y conserva como alternativas separadas los recorridos realmente desconectados.
- Un camino que atraviesa varios términos municipales se devuelve como una sola geometría continua. Los municipios se consultan intersectando la línea completa y se muestran como descripción del recorrido; no se crean opciones por cada municipio.
- Si dentro de la provincia seleccionada existen varios recorridos distintos con el mismo nombre, se muestra una alternativa por cada geometría completa, indicando provincia, municipios atravesados, extremos y longitud total.
- El PK se calcula sobre la línea ya unida, acumulando metros desde el primer extremo determinado por el orden direccional de la geometría publicada por la fuente cartográfica prioritaria disponible (ICV, IGN, OSM o CartoCiudad), con uniones de hasta 6 m. Si las fuentes no permiten determinar un sentido predominante, se utiliza una orientación geométrica estable y se informa de que no existe un origen oficial publicado. Nunca se etiqueta como PK oficial.
- `pathGeometry` se conserva en GeoJSON WGS84; `pathLine` permanece en UTM 30N para interpolación y medidas métricas.
- El fallback desde la búsqueda de carreteras a un nombre explícito de camino utiliza también el resolvedor completo, para que no devuelva por error el PK 0 de captura de geometría.
- Se incrementa la caché del service worker a `localizador-cv-shell-v67`, los recursos a `?v=67` y `start_url` a `?v=67`. El script principal se carga como `app.js?v=67`.

### Pruebas V67
- El selector de provincia existe y es obligatorio únicamente cuando se selecciona el tipo «Caminos».
- La geometría se recupera primero sin recortar por el punto PK y el filtro provincial se aplica tras reconstruir el recorrido completo.
- Fragmentos consecutivos, invertidos y con pequeñas separaciones se unen; líneas desconectadas homónimas permanecen separadas.
- Se prueba la medición del PK desde el primer extremo y la conservación del extremo inicial/final.
- Se comprueba que la salida GeoJSON contiene coordenadas WGS84 y que el cálculo usa UTM 30N.
- `node --check app.js`, `node --check test.js` y `node test.js`.

**Limitación de verificación:** las pruebas automatizadas utilizan geometrías y respuestas simuladas. La integridad del recorrido, sus extremos y su orientación final dependen de la geometría y el orden de coordenadas publicados por ICV/IGN/OSM/CartoCiudad. Si ninguna fuente identifica un sentido oficial, la app informa que el origen es geométrico y orientativo.

---


V65 parte de V64 y completa la reconstrucción de caminos que atraviesan varios términos municipales: cada alternativa representa el recorrido lineal conectado completo, e incluye todos los municipios cuyos polígonos intersecta. Los caminos homónimos desconectados dentro de una provincia continúan presentándose por separado. La búsqueda mantiene la provincia como ámbito de desambiguación y conserva las funciones anteriores: geolocalización GPS, cálculo de PK, detección geométrica de intersecciones, altitud IGN MDT05 y búsqueda manual de calles. `app.js` permanece en la raíz.


## Cambios de V65 · Recorrido completo y municipios atravesados

- La búsqueda conserva cada geometría de camino como recorrido completo, no únicamente el punto PK solicitado.
- Para cada trazado se consulta la intersección de la línea completa con los polígonos oficiales de términos municipales del ICV. Si el servicio ICV no responde o no devuelve municipios, se intenta la capa administrativa oficial del IGN-CNIG.
- El resultado muestra todos los términos municipales que atraviesa el trazado continuo, además de la provincia o provincias verificadas. No se asigna al camino únicamente el municipio en el que cae el PK solicitado.
- Cuando existen varios caminos homónimos en una misma provincia, cada componente lineal conectado se presenta como alternativa independiente junto con la relación de municipios que recorre.
- La unión de tramos de Nomenclàtor, Nominatim y CartoCiudad se hace por continuidad geométrica entre extremos, no por el municipio o el ID individual de la entidad. Las líneas que no conectan siguen siendo caminos alternativos separados.
- La deduplicación de resultados tiene en cuenta también la identidad geométrica del recorrido para no descartar dos caminos homónimos distintos solo porque sus puntos PK coincidan en una intersección.
- Si los servicios administrativos no permiten verificar toda la línea, la interfaz lo indica expresamente y no presenta el municipio del punto PK como si fuera la lista completa del recorrido.
- Se mantiene la medición orientativa del PK a lo largo de la geometría lineal completa; no se convierte en PK oficial.

### Pruebas V65
- Reconstrucción de un camino dividido en tramos conectados en municipios distintos.
- Conservación de dos caminos homónimos desconectados dentro de la misma provincia.
- Consulta administrativa espacial con la geometría de toda la línea (no solo el punto PK).
- Presentación de la lista de municipios atravesados en las alternativas y en la ficha final.
- Verificación de que los fallos de consulta administrativa se etiquetan como cobertura no verificada.
- `node --check app.js`, `node --check test.js` y `node test.js`.

**Limitación de validación:** las pruebas automatizadas simulan las respuestas de las capas administrativas. La relación definitiva de municipios depende de que ICV o IGN devuelvan los polígonos que intersectan la geometría de cada camino en el momento de la búsqueda.

## Cambios de V64 · Caminos identificados por provincia

- La búsqueda manual de caminos deja de separar, filtrar o solicitar una elección por término municipal. La provincia es ahora el ámbito administrativo de desambiguación.
- Cuando existen coincidencias del mismo nombre en varias provincias, la aplicación ofrece primero elegir la provincia. Dentro de una misma provincia muestra los trazados coincidentes individualmente; la localidad/municipio puede aparecer como dato descriptivo para ayudar a reconocer el recorrido, pero no crea un filtro ni bloquea resultados.
- La validación administrativa de los candidatos exige provincia comprobada, no que cada trazado se trate como un camino distinto por su municipio.
- Se amplía la búsqueda de nombres especiales como Camino El Raso a toda la cobertura disponible antes de aplicar sus referencias documentales locales de Rojales. La referencia legal se conserva como complemento y no debe ocultar caminos homónimos de otras localidades/provincias.
- CartoCiudad conserva cada geometría de camino por el identificador de su entidad, evitando concatenar todos los resultados con el mismo nombre en una sola ruta.
- Se mantiene la información municipal en la ficha como referencia descriptiva; la selección funcional se realiza por provincia y por trazado/geométrica.
- En V64 la caché del service worker era `localizador-cv-shell-v64` y las referencias de recursos eran `?v=64`; V65 las incrementa a `v=65`.

### Pruebas V64
- Candidatos con el mismo nombre en dos municipios de Alicante permanecen en el mismo grupo provincial y no activan selector municipal.
- Los alias Alicante/Alacant y Castellón/Castelló se normalizan para no dividir una provincia por diferencias lingüísticas entre fuentes.
- Homónimos en Alicante y Valencia se separan por provincia.
- Cada geometría homónima de CartoCiudad se procesa mediante el ID de entidad y permanece separada aunque comparta topónimo.
- Camino El Raso se busca primero sin anclaje municipal y conserva la búsqueda local documentada como complemento.
- `node --check app.js`, `node --check test.js` y `node test.js`.

**Limitación de validación:** las pruebas automatizadas verifican la lógica con candidatos y geometrías simulados. No confirman por sí solas que todos los servicios externos devuelvan el inventario completo de caminos de una provincia; la disponibilidad y cobertura dependen de cada fuente cartográfica.

## Cambios de V63 · Derivación automática de nombres de caminos

- La búsqueda manual conserva primero la consulta de hitos oficiales `CatalogoViarioCV.PKs` cuando se introduce un nombre que podría corresponder a un vial catalogado. Esto mantiene el resultado oficial existente para caminos como Camino del Dos si el ICV publica hitos asociados.
- Si no se recupera ningún hito y el nombre comienza por un tipo explícito de camino (Camino/Camí, Senda, Sendero, Pista, Assagador, Vereda, Carrerada o Vía pecuaria), la búsqueda deriva automáticamente al motor geométrico específico de caminos.
- Para Camino El Raso se aprovechan las fuentes y referencias documentales municipales ya integradas en V62. El resultado se identifica como PK geométrico orientativo y no como hito oficial.
- Si el motor de caminos tampoco consigue verificar una geometría, el mensaje final explica ambos intentos: ausencia de hitos oficiales y resultado del motor de caminos, evitando presentar el diagnóstico de PK de carretera como si fuera el único intento.
- El estado de la búsqueda manual identifica correctamente un resultado `path` aunque la consulta se hubiera iniciado desde la pestaña Carreteras.
- Se incrementa la caché del service worker a `localizador-cv-shell-v63` para forzar la actualización de los archivos.

### Pruebas V63
- Detección de prefijos explícitos de caminos en castellano y valenciano.
- Rechazo de designaciones viarias que no son nombres de caminos (por ejemplo CV-905 y Carretera del Raso).
- Comprobación de que la búsqueda de PK de carretera mantiene prioridad y solo deriva al motor de caminos cuando no recupera hitos.
- Suite de regresión V46–V62, `node --check app.js`, `node --check test.js` y `node test.js`.

**Validación:** el cambio corrige el flujo de búsqueda en el código, pero la resolución final de Camino El Raso depende de que las fuentes IGN/ICV/OSM disponibles en el dispositivo devuelvan una geometría que supere los controles de proximidad y continuidad. El resultado seguirá etiquetado como geométrico orientativo si no existe un origen PK oficial.

## Cambios de V62 · Geoposicionamiento de caminos, PK y continuidad viaria

### Caminos por geoposicionamiento GPS
- Se recupera en el geoposicionamiento la cobertura de fuentes que ya utilizaba la búsqueda manual: primero el Catálogo del Sistema Viario del ICV; si no encuentra un camino próximo, consulta la capa oficial IGN-CNIG **Caminos y sendas** y las capas lineales del **Nomenclàtor Toponímic ICV**.
- La consulta inversa de IGN se limita al entorno del GPS y solo acepta geometrías clasificadas como `Camino` con nombre publicado y dentro del umbral de ajuste de la aplicación (35 m).
- La consulta local del Nomenclàtor utiliza las capas lineales de mayor detalle disponibles, filtra los topónimos que son caminos y calcula la distancia sobre su geometría real.
- Los candidatos de caminos recuperados se incorporan también al detector de intersecciones. La elección entre carretera, camino y calle tiene en cuenta la distancia de cada eje al GPS; la carretera conserva prioridad cuando la diferencia está dentro del margen de 5 m.

### Carreteras, puntos kilométricos e intersecciones
- Los fragmentos de una carretera con el mismo `id_vial` se reconstruyen juntos aunque el WFS publique cambios de jerarquía, clase física o tipo entre entidades contiguas. Se conservan los atributos del fragmento más próximo y se completan campos que falten con los otros fragmentos del mismo vial.
- La clasificación de carretera también reconoce designaciones explícitas publicadas en campos como `designacion`, `carretera` o `cod_carretera` (por ejemplo, `CV-905`), sin dejar que esa designación prevalezca sobre una clasificación urbana o de camino expresa.
- Cuando la posición proyectada está a 8 m o menos de un hito oficial del mismo eje, se presenta el valor oficial de ese hito en vez de informar de que falta un segundo hito para interpolar. La ficha y los informes distinguen ese supuesto de una interpolación.
- Si el GPS se ha identificado sobre una carretera pero la primera interpolación PK no es posible, se recuperan los segmentos de `RedCarreteras` y los hitos de `PKs` correspondientes al mismo `id_vial`; después se reconstruye el eje conectado y se repite el cálculo. Esta consulta adicional solo se ejecuta cuando falla el primer cálculo, y sus geometrías se limitan al mismo identificador viario y se vuelven a proyectar sobre la posición GPS.
- El detector de intersecciones amplía los candidatos próximos (32 carreteras, 24 caminos y 36 calles como máximo, después del filtro geométrico local) para reducir el riesgo de descartar una carretera secundaria en zonas con muchas vías.

### Pruebas V62
- La suite de regresión V46–V61 se mantiene y supera.
- Nueva prueba de hito PK oficial cuando el eje GPS queda a 4 m del extremo de la geometría y a 4 m del hito.
- Nueva prueba de clasificación de una designación `CV-905`, respetando la prioridad de las clases urbanas.
- Nueva prueba de unión de fragmentos contiguos con el mismo `id_vial` pese a cambios de metadatos.
- Nueva prueba de búsqueda inversa de un camino IGN con nombre publicado y ajuste geométrico de 5 m.
- Comprobación de que, al fallar la primera interpolación, se recuperan por `id_vial` tanto el eje completo como los hitos PK; comprobación adicional de que un nombre genérico en el campo `carretera` no clasifica una calle como carretera numerada.
- `node --check app.js`, `node --check test.js` y `node test.js`.

**Limitación de validación:** las pruebas de esta versión utilizan geometrías y respuestas simuladas. No se ha podido confirmar desde el ZIP una consulta en vivo de los servicios WFS/ArcGIS ni probar en campo las coordenadas exactas de la CV-895, Camino del Dos, Camino del Raso y CV-905. La confirmación final requiere instalar V62 y repetir las mediciones en esos puntos; no se deben dar por verificados esos tres escenarios hasta entonces.

## Cambios de V60

### Clasificación GPS y datos mostrados

La clasificación cartográfica continúa aplicando prioridad a la carretera cuando la posición coincide con un eje de carretera. En ausencia de carretera, muestra el camino si existe una denominación publicada; en entorno urbano presenta localidad/municipio, calle y número de portal cuando el callejero dispone de un número coincidente.

- **Carretera:** designación y punto kilométrico calculado al metro mediante interpolación geométrica sobre el eje entre hitos oficiales del mismo vial. Se indica expresamente que es un cálculo y no un PK certificado por el ICV. Si no existen hitos suficientes, no se inventa el PK.
- **Camino:** se muestra el nombre cartográfico cuando la fuente lo publica; si no existe nombre disponible, se indica que no está publicado.
- **Calle:** se muestran localidad/municipio, nombre de calle y número de portal. El número proviene prioritariamente de Callejero.Portales del ICV asociado al mismo vial; CartoCiudad es alternativa cuando no existe número ICV coincidente. No se convierte una calle sin portal identificado en una dirección numérica.
- Se elimina la sección de referencia e información catastral de la ficha urbana y de los informes de geolocalización. El Catastro deja de aparecer como fuente de la ficha de calle.

### Altitud del terreno

La geolocalización dispara en paralelo una consulta puntual al proceso oficial **IGN/CNIG API-Processes `getElevation`**. La petición envía las coordenadas WGS84 del punto GPS y lee el primer valor de `values` devuelto por el proceso. Se presenta la altura ortométrica del terreno, sobre el nivel medio del mar, y se indica el modelo y su resolución.

El servicio público de consulta puntual `getElevation` está documentado para el **MDT05 (malla de 5 m)** y devuelve la elevación de cada punto en el orden de entrada. V60 usa este proceso porque permite consultar directamente la coordenada GPS desde la PWA, sin descargar hojas ráster completas. La resolución de 5 m es tamaño de celda, no una garantía de error vertical de 5 m.

**Producto territorial de mayor resolución identificado:** para la provincia de Alicante, el ICV publica un MDT LiDAR de **1 m** (2016), GeoTIFF de 32 bits, ETRS89/UTM30 y alturas ortométricas. La descarga está dividida por hojas MTN50: el conjunto publicado contiene 22 ficheros y ocupa aproximadamente 19,51 GB. El servicio WMS asociado está catalogado como distribución de hojas para descarga, no como una operación de consulta puntual de cotas. Por eso V60 no afirma muestrear ese MDT de 1 m en tiempo real: para hacerlo correctamente habría que disponer de la hoja TIFF correspondiente y leer su píxel. Tampoco se utiliza el MDT02 de 2 m del CNIG, que se ofrece como producto de descarga y no aparece anunciado en `getElevation`.

En consecuencia, **la altura GPS de V60 es la cota ortométrica puntual consultada al IGN/CNIG mediante MDT05 (5 m)**. Es la consulta puntual interoperable verificada, aunque no sea el ráster de mayor resolución existente en todos los territorios. En Alicante existe el MDT 1 m del ICV como producto de descarga; su consulta puntual todavía no está integrada en esta versión.

La altitud del GPS/Android no sustituye al valor del MDT. Si el servicio no responde, se muestra «No disponible» con el motivo; no se presenta la altura GPS como si fuera elevación del terreno. La petición dispone de un timeout de 15 segundos y se cancela cuando comienza una nueva consulta de posición.

## Pruebas

- `node --check app.js`
- `node --check test.js`
- `node test.js`
- Comprobación estática de que `runLookup` ejecuta la consulta de altitud al iniciar la clasificación GPS.
- Comprobación de lectura de la salida documentada `values` y de salida encapsulada `outputs.values`.
- Comprobación de que el informe de calles incluye localidad, calle y portal, sin sección catastral.
- Comprobación de que el HTML no contiene un panel de referencia catastral dentro de la ficha de calle.
- Comprobación de que el texto de carretera identifica el PK como cálculo al metro y mantiene la advertencia de que no es PK certificado.

**Limitación de verificación:** los tests locales validan el código y formatos de respuesta. No equivalen a una lectura real del servicio IGN desde un dispositivo móvil; la disponibilidad de `getElevation` depende de conectividad, CORS y respuesta del servicio en el momento de uso.

## Archivos y caché · V65

- `index.html` carga `app.js?v=65` y `styles.css?v=65`.
- Los manifiestos usan `start_url` con `?v=62`.
- El service worker utiliza `localizador-cv-shell-v63` y elimina las cachés anteriores al activarse.
- `app.js` permanece en la raíz.

## Instalación

Sustituye los 17 archivos de la raíz del repositorio GitHub Pages por los incluidos en este ZIP. Mantén `app.js` con ese nombre y sustituye especialmente `index.html`, `styles.css`, los manifiestos y `sw.js`. Cierra y vuelve a abrir la PWA; si conserva la interfaz anterior, borra los datos del sitio en Chrome Android.


## Cambios de V60

- Se recupera en el formulario manual el tipo **Caminos** junto a **Carreteras** y **Calles**.
- El formulario de caminos solicita exclusivamente nombre del camino y punto kilométrico. No pregunta el municipio antes de buscar.
- Se conserva el motor de búsqueda de caminos incorporado y corregido en V57: Nomenclátor Toponímic Valencià, Catálogo Viario ICV/RedCarreteras cuando la capa está disponible, capa nacional IGN de caminos, CartoCiudad, Nominatim y OpenStreetMap/Overpass como fuente complementaria.
- Se conservan las equivalencias de nombres castellano/valenciano, agrupación por geometría y escala, lectura GML 2D/3D, referencias locales documentadas para El Raso y consulta administrativa del punto para obtener su provincia y localidad descriptiva.
- **V64 sustituye la antigua desambiguación municipal:** ya no se filtran ni agrupan los caminos por término municipal. Si el mismo nombre existe en varias provincias, se ofrece elegir provincia; dentro de ella se muestran por separado los trazados geométricos coincidentes, aunque pertenezcan a municipios distintos.
- Se avisa de que los caminos no necesariamente tienen PK cero ni sentido kilométrico oficial; el resultado es una distancia geométrica desde uno de los extremos de la línea publicada.
- La búsqueda manual de calles de V60 permanece intacta: localidad, calle y número de portal, con coincidencia estricta y sin referencia catastral.
- La búsqueda de carreteras, geolocalización GPS, elevación puntual IGN MDT05 y apertura de Google Maps se mantienen.

## Validación

Se comprueban sintaxis de `app.js` y `test.js` y se ejecutan los tests automatizados. Las pruebas de fuentes externas se realizan con datos simulados; la disponibilidad real de los servicios cartográficos depende de cada servidor al usar la PWA.

## Caché

- `index.html` carga `app.js?v=61` y `styles.css?v=61`.
- Los manifiestos usan `start_url` con `?v=61`.
- El service worker utiliza `localizador-cv-shell-v61` y elimina las cachés anteriores al activarse.


## Cambios de V61 · Intersecciones viarias

- La geolocalización incorpora un cálculo geométrico de cruces entre los ejes de carreteras (`CatalogoViarioCV.RedCarreteras`), caminos (candidatos de la capa Caminos) y calles (`Callejero.Calles`).
- Solo se presenta una intersección si los segmentos se cruzan geométricamente o conectan por extremos con un ajuste máximo de 2 m, y el nodo se encuentra dentro de un radio adaptado a la precisión GPS. No basta con que dos viales pasen cerca ni con que tengan orientaciones diferentes.
- Se conserva la coordenada del nodo y se calcula cada dato sobre el eje individual: PK de carretera mediante hitos del mismo `id_vial`; para caminos, PK si el catálogo publica hitos utilizables o distancias desde ambos extremos geométricos cuando no existe origen kilométrico oficial; para calles, el portal vinculado al mismo `id_vial` más próximo al cruce, indicando su distancia.
- La búsqueda incluye calles además de carreteras y caminos. Los portales se vinculan por identificador de vial y nunca por mera proximidad a una calle distinta.
- Se conservan las coordenadas Z de las geometrías 3D para descartar cruces a distinto nivel cuando la diferencia vertical supera 3,5 m. También se excluyen cruces con indicación cartográfica de puente/túnel incompatible.
- El análisis se limita a segmentos dentro del entorno GPS para evitar recorrer todas las geometrías completas de las capas.
- La tarjeta de intersección, el texto copiado y la captura PNG muestran el tipo y nombre de cada vía, PK/distancia/portal según corresponda, coordenadas del cruce y distancia al GPS.

### Pruebas V61

- Cruce sintético de carretera + camino + calle: tres viales detectados.
- PK de carretera interpolado en el nodo real, no en la proyección GPS de la carretera.
- Distancia desde los dos extremos geométricos para caminos sin PK oficial.
- Número de portal de la misma calle y distancia al cruce.
- Rechazo de viales paralelos próximos, cruces alejados de la posición GPS y pasos elevados/subterráneos con cotas Z diferentes.
- Unión de extremos con tolerancia máxima de 2 m.
- Sintaxis de `app.js` y `test.js` y suite automatizada completa superadas.

Las pruebas de intersección utilizan geometrías sintéticas; la detección real depende de que las capas cartográficas consultadas publiquen ejes y portales con geometría y atributos suficientes. El número de portal mostrado para una calle es el portal más próximo al nodo, no necesariamente el número cívico exacto del propio vértice.


## Cambios de V71 · Mapa del recorrido y selección de acceso

- La búsqueda manual de caminos muestra un mapa Leaflet integrado en la ficha del resultado. La capa vectorial «Camino completo · recorrido completo» está activada por defecto y se puede ocultar/mostrar desde el control de capas.
- El mapa representa todas las líneas de `pathLines` devueltas por la reconstrucción final, convertidas de ETRS89/UTM 30N a WGS84 para su representación. No sustituye ni simplifica la geometría de trabajo.
- Se dibujan marcadores diferenciados de inicio (I) y final (F), utilizando los extremos enriquecidos de la ruta cuando están disponibles.
- Se preselecciona el inicio como referencia de acceso. El usuario puede elegir el inicio, el final o pulsar sobre cualquier segmento del trazado. El punto se ajusta al segmento más próximo en pantalla; el marcador resultante se puede arrastrar, manteniéndose ajustado a la geometría.
- El acceso elegido muestra sus coordenadas y puede abrirse en Google Maps. El mapa advierte que la coordenada es una referencia sobre el camino y no garantiza que exista un acceso transitable para cualquier vehículo.
- La base visual del mapa es OpenStreetMap con atribución visible. El trazado superpuesto es la geometría recuperada de las fuentes cartográficas de caminos; el visor GVA permanece disponible en una pestaña aparte para consultar su propia cartografía, pero no puede recibir los marcadores personalizados de la PWA.
- Leaflet 1.9.4 se carga desde un CDN primario y dispone de una segunda CDN como alternativa automática; la capa de mapa y los mosaicos requieren conexión a Internet. Si ambas fuentes fallan, se muestra un aviso y se mantiene el acceso al visor GVA.
- Se actualiza la caché PWA a `localizador-cv-shell-v71` y los recursos estáticos a `?v=71`.

### Pruebas V71
- Se valida la conversión de todas las secciones UTM a coordenadas `[latitud, longitud]` para su dibujo.
- Se comprueba que la UI contiene la capa del recorrido completo, marcadores de inicio/final, selección de acceso y apertura en Google Maps.
- Se verifica que Leaflet se carga antes del script principal y que se actualiza la caché del service worker a V71.
- `node --check app.js`, `node --check test.js` y `node test.js`.

**Límite de verificación:** los tests validan la geometría que se entrega al mapa y el cableado de la interfaz, pero no emulan una sesión completa de Leaflet ni confirman la disponibilidad futura de CDN y mosaicos. La accesibilidad física del punto elegido debe comprobarse sobre el terreno.
