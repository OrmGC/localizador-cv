# Localizador CV · Versión 18

## Cambios de esta versión

- El acceso **«Abrir parcela en el visor del Catastro»** aparece siempre en el panel de geoposicionamiento, no dentro de una tarjeta que depende de la consulta GPS/viaria. El botón sigue visible desde el primer acceso. Cuando Catastro resuelve la parcela a partir de las coordenadas, abre el visor oficial centrado en la parcela identificada.
- Se corrige la consulta de parcela por coordenadas: el servicio oficial `Consulta_RCCOOR` exige los parámetros `Coordenada_X` y `Coordenada_Y`; la versión previa enviaba `CoorX` y `CoorY`. Se usa `SRS=EPSG:25830` para las coordenadas UTM de la Comunitat Valenciana.
- Para los resultados de calle, se elimina desde el primer render el número del portal que aporta el Callejero Digital Normalizado del ICV. La app muestra «Consultando Catastro…» y solo añade un número cuando Catastro lo devuelve para la parcela localizada por las coordenadas. Si Catastro no lo confirma, el número queda como «No identificado por Catastro»; no se sustituye por el portal aproximado del ICV.
- En V18, la dirección INSPIRE georreferenciada más próxima dentro de la parcela es la primera opción para escoger el portal; la dirección alfanumérica DNP asociada a esa parcela sirve como respaldo.
- Se corrige la distancia de los puntos INSPIRE AD cuando llegan en coordenadas geográficas: se convierten a UTM 30N antes de compararlos con la posición GPS en metros.
- Toda referencia al modelo concreto de teléfono se elimina. La PWA está diseñada para teléfonos Android compatibles con Chrome/Chromium y servicios de geolocalización.
- Manifiesto, CSS, JavaScript y caché del service worker actualizados a V18.

**Visor oficial:** se abre por la referencia de parcela que devuelve `Consulta_RCCOOR`, mediante `mapa.aspx?refcat=...&from=OVCBusqueda&pest=rc`; añade provincia y municipio cuando la consulta alfanumérica los publica.

---

# Localizador CV · PWA · Versión 15

Aplicación web progresiva orientada a Android (incluido teléfonos Android) para obtener coordenadas WGS84 y consultar las capas oficiales del Institut Cartogràfic Valencià.

## Funciones

- Altitud del terreno sobre el nivel medio del mar mediante el servicio oficial IGN/CNIG `getElevation` y el MDT05 (resolución de 5 m). Se presenta como altura ortométrica; no como altitud elipsoidal del GNSS ni como altura sobre puentes o edificios.
- Atributos viarios disponibles: término municipal (o código INE cuando el nombre no esté publicado), tipo de vial, clase física, firme, calzada, sentido, titularidad, acceso y restricciones por dimensiones, además de velocidad y carriles si constan. Los campos ausentes se indican como no publicados.
- En calles, Catastro es la fuente prioritaria para identificar nombre y número de portal. El número del portal más próximo del Callejero del ICV no se usa como sustituto cuando Catastro no devuelve número.
- Botón para acceder directamente a la ficha de información catastral desde el resultado.
- Las distancias a los ejes viarios y a los portales no se muestran en la ficha ni en las capturas/informes.

- Geolocalización del navegador con `enableHighAccuracy: true`.
- Precisión GPS expresada en metros, con actualización en tiempo real.
- Modo estricto: solo valida automáticamente la posición si Android informa una precisión de 5 metros o mejor.
- Si la precisión supera los 5 metros, muestra una advertencia visible y el botón **Aceptar de todos modos** desde la primera lectura. Después de aceptar, el GPS sigue observando sin límite de tiempo y utiliza también nuevas posiciones cuando el usuario se desplaza; vuelve automáticamente al modo estricto si recibe una lectura de 5 metros o mejor.
- Consultas WFS reforzadas: la app intenta GeoJSON WFS 2.0.0 y, si el servidor responde con HTTP 400 o rechaza JSON, reintenta con GML predeterminado, prueba BBOX con y sin CRS explícito y usa compatibilidad WFS 1.1.0 cuando sea necesario. Los errores OGC del servidor se muestran con el detalle recibido.
- La ficha cartográfica muestra una sola categoría: carretera, calle o camino. Solo aparecen los campos propios de la categoría seleccionada; las coordenadas, precisión, fecha/hora, altitud y acceso a Catastro se mantienen como datos comunes de la posición.
- Consulta WFS de `CatalogoViarioCV.PKs` y `CatalogoViarioCV.RedCarreteras` para obtener carretera y PK; las distancias a ejes no se muestran en la ficha.
- Consulta de respaldo del callejero con `Callejero.Portales` y `Callejero.Calles`.
- Detección dinámica de la capa **Caminos**: lee `GetCapabilities` del WFS `0901_Viarias`, busca una capa cuyo nombre o título sea Caminos/Camins y consulta sus geometrías. No se presupone un nombre técnico de capa que no haya anunciado el servicio.
- Cuando encuentra una geometría de Caminos dentro del umbral cartográfico, muestra el nombre del camino, la capa y las coordenadas de la posición; no muestra distancias al eje. Si la capa no está publicada en ese WFS o la consulta falla, lo indica expresamente en lugar de afirmar que no hay caminos.
- Coordenadas geográficas WGS84, fecha y hora de adquisición que entrega la API de geolocalización del navegador, precisión GPS, nombre/designación de carretera, hito PK de referencia y, si hay dos hitos adecuados en el mismo eje, cálculo interpolado claramente etiquetado como estimación.
- Si no detecta una carretera, contrasta la calle con el Callejero y prioriza la dirección catastral para identificar nombre y número. No utiliza el número del portal más próximo del Callejero como sustituto cuando Catastro no devuelve un número.
- Botón **Guardar captura PNG**: genera una imagen tipo ficha con fecha/hora, coordenadas, precisión y únicamente los datos de la categoría cartográfica seleccionada (carretera/PK, calle/portal o camino), además de las advertencias aplicables. La imagen se descarga en el dispositivo.
- Copia de coordenadas y resultados; acceso a Google Maps y al visor oficial.
- Caché del armazón de la app para que abra sin conexión. Las consultas cartográficas necesitan Internet y nunca se guardan en caché.

## Importante: umbral de precisión de 5 metros

La aplicación no puede ordenar al teléfono que consiga siempre una precisión de 5 metros o mejor. Utiliza el valor `coords.accuracy` comunicado por el proveedor de ubicación de Android/Chrome y lo presenta en metros. En modo estricto no valida automáticamente la captura hasta que ese valor es de 5 metros o menos. Si es superior, muestra una advertencia y el botón **Aceptar de todos modos**; al pulsarlo, la consulta continúa y el resultado queda señalado expresamente como de baja precisión aceptada manualmente. La señal real depende del hardware, visibilidad del cielo, edificios, arbolado, interferencias y configuración del dispositivo. También debe distinguirse la precisión del GPS de la precisión posicional de la cartografía.

## Importante: PK exacto

La capa oficial `CatalogoViarioCV.PKs` contiene hitos kilométricos puntuales y atributos como `Carretera`, `Numero_pk`, `id_vial` y sentido. Un hito tiene un PK registrado exacto para ese hito; no significa que la posición actual del teléfono coincida con él. Cuando la app consigue dos hitos con el mismo `id_vial` y los proyecta sobre el mismo eje lineal, interpola un PK para la ubicación. Esa cifra se muestra como **estimación interpolada**, no como una medición oficial certificada. Si no puede interpolar, muestra el PK registrado del hito más cercano y la distancia hasta él.

## Publicar y usar en Android

La geolocalización y la instalación PWA necesitan un origen seguro HTTPS (o `localhost` durante desarrollo). No abras `index.html` directamente como archivo.

Opciones sencillas:

1. Sube el contenido de esta carpeta a un alojamiento estático con HTTPS, por ejemplo GitHub Pages, Netlify o Cloudflare Pages.
2. Abre la URL HTTPS en Chrome de teléfonos Android.
3. Concede permiso de ubicación precisa al sitio y activa la ubicación del teléfono.
4. En Chrome, abre el menú ⋮ y elige **Instalar aplicación** o **Añadir a pantalla de inicio** (el texto depende de la versión de Chrome/Android).
5. Ejecuta la aplicación instalada y pulsa **Localizar mi posición**. Para lograr una lectura de 5 metros o mejor, prueba en exterior con el móvil descubierto y espera a que el indicador confirme el umbral. Si necesitas continuar con una lectura peor, revisa la advertencia y pulsa **Aceptar de todos modos**; la app conservará la precisión comunicada junto al resultado.

Tras completar una localización puedes usar **Guardar captura PNG** para descargar una imagen vertical con todos los datos del resultado. Es una ficha generada por la aplicación, no una captura literal de toda la pantalla/interfaz del teléfono.

Para probar localmente en un ordenador, desde esta carpeta ejecuta un servidor estático, por ejemplo `python -m http.server 8000`; la ubicación real solo estará disponible en `localhost` y el servicio WFS necesita conexión.

## Servicios oficiales usados

- Servicio WFS: `https://terramapas.icv.gva.es/0901_Viarias`
- PKs: `CatalogoViarioCV.PKs`
- Ejes del Catálogo: `CatalogoViarioCV.RedCarreteras`
- Caminos: capa resuelta dinámicamente mediante `GetCapabilities` si el servicio WFS anuncia un nombre/título que contenga Caminos/Camins
- Portales: `Callejero.Portales`
- Calles: `Callejero.Calles`
- Visor oficial: `https://visor.gva.es/visor/`

La aplicación realiza peticiones WFS directamente desde el navegador. Para Caminos primero lee el documento `GetCapabilities` del servicio `0901_Viarias`; después consulta la capa que el propio servicio anuncie como Caminos/Camins. La ruta de menú del visor no garantiza por sí sola que esa capa esté expuesta en el mismo WFS: si no aparece en `GetCapabilities`, la app marca la consulta como no disponible y no inventa un resultado. En ese supuesto hará falta conocer el servicio WFS/Feature Service específico que sirve esa capa y conectarlo expresamente.

Si el servidor del ICV no permite peticiones CORS desde el dominio donde se aloje, Chrome impedirá leer la respuesta. En ese caso hará falta publicar un pequeño proxy HTTPS del mismo origen; el aviso de error de la app lo indicará. No se debe instalar un complemento que desactive la seguridad CORS.

## Privacidad

No se envía la ubicación a ningún servidor propio ni se registra historial. La posición se utiliza en el navegador para construir las consultas espaciales del WFS del ICV y para mostrar el resultado. La consulta cartográfica se envía al servicio oficial del ICV.

## Fuentes de datos y atribución

Datos publicados por la Generalitat Valenciana / Institut Cartogràfic Valencià, con licencia indicada como Creative Commons Attribution / CC-BY en los metadatos de datos.gob.es. Se recomienda conservar la atribución al ICV cuando se reutilicen los datos.

- Catálogo del Sistema Viario: https://datos.gob.es/es/catalogo/a10002983-catalogo-del-sistema-viario-de-la-comunitat-valenciana
- Callejero Digital Normalizado: https://datos.gob.es/es/catalogo/a10002983-callejero-digital-normalizado-de-la-comunitat-valenciana
- Modelo de datos del Catálogo del Sistema Viario: https://icvficherosweb.icv.gva.es/04/geonetwork/definicion_datos/0901_rtcv_sistemaviario_mdatos_cas.pdf
- Modelo de datos del Callejero: https://icvficherosweb.icv.gva.es/04/geonetwork/definicion_datos/0901_rtcv_callejero_digital_mdatos.pdf


## Corrección V5: calles urbanas y caminos

- El lector GML detecta la dimensión declarada en `posList`/`pos` y conserva X/Y cuando la geometría del ICV incluye Z (3D).
- Los tramos del Catálogo clasificados como `Urbano` o `Camino-Vial urbano` ya no se presentan como carreteras ni como caminos: se muestran como vía urbana identificada por su nombre cuando el Callejero no aporta una coincidencia.
- Cuando el Callejero Digital Normalizado encuentra una calle o un portal, esa dirección prevalece sobre una coincidencia geométrica cercana de la capa Caminos; la tarjeta de Caminos se oculta para evitar una clasificación engañosa.
- Se mantiene la prioridad de las carreteras del catálogo frente a caminos en intersecciones.
- Se mejora la selección de portales cuando `dtipo_porpK` llega como código numérico, sin confundir deliberadamente un hito PK textual con un portal.

La documentación del ICV define geometrías viarias tridimensionales y clasifica los tramos mediante atributos de jerarquía y clase, incluyendo `Camino-Vial urbano`, `Urbano` y `Camino`. La capa de Callejero se describe como una red urbana continua de calles, tramos y portales.


## Correcciones V6: clasificación exclusiva y seguimiento GPS continuo

- La pantalla, el texto copiado y la captura PNG muestran una sola categoría por resultado: carretera, calle o camino. No se muestran campos de otra categoría como información secundaria. La carretera conserva prioridad frente al camino; entre carretera y calle se compara la distancia a los ejes/portales, manteniendo prioridad de carretera solo cuando las distancias son prácticamente iguales (margen de 5 m).
- La identificación del Catálogo usa los atributos oficiales `jerarquia_cas/jerarquia_val`, `clase_cas/clase_val`, `dtipovial` y `clau`. Los tipos de vía urbana (por ejemplo, calle, carrer, avenida, plaça o paseo), la jerarquía `Camino-Vial urbano` y la clase física `Urbano` se clasifican como calle; `Camino/Camí` y `Auxiliar-Camino de servicio` se clasifican como camino solo cuando no hay una clasificación urbana explícita; `Carretera convencional`, jerarquías de carretera y códigos CEGESEM se clasifican como carretera.
- El Callejero Digital Normalizado (ejes `Callejero.Calles` y portales `Callejero.Portales`) prevalece sobre coincidencias de caminos. Una calle oficial cercana evita que una geometría de camino paralela o cruzada se presente como resultado principal.
- La lectura GML asume coordenadas 3D (X/Y/Z) cuando el servicio no indica la dimensión en el propio elemento, de acuerdo con el modelo del ICV. Así se evita que la altura Z se convierta por error en la coordenada X del siguiente vértice.
- Tras pulsar **Aceptar de todos modos**, el GPS sigue activo indefinidamente. Cada lectura nueva actualiza la precisión; si cambia la ubicación o mejora la precisión, se repite la consulta cartográfica sin abrir varias consultas simultáneas. Si llega una lectura de 5 m o mejor, se pasa automáticamente a validación estricta.
- El seguimiento GPS no tiene temporizador de 65 segundos ni opción `timeout` impuesta por la app. Una pérdida temporal de señal no cancela el seguimiento; la denegación del permiso sí requiere intervención del usuario.

La clasificación sigue la semántica de los atributos descritos en el modelo de datos oficial del ICV. La presencia de un nombre de vía por sí sola no convierte un elemento en carretera; tampoco basta con encontrar la palabra «camino» en el texto descriptivo de una capa para clasificarla como camino.

## Versión 7 · Icono actualizado

Se han sustituido los iconos de la PWA (`icons/icon-192.png`, `icons/icon-512.png` e `icons/icon-maskable-512.png`) por un escudo gráfico original de navegación: fondo verde, borde dorado, carretera y marcador de ubicación. También se ha actualizado el color del navegador y la caché del service worker a V7 para facilitar que el móvil descargue los nuevos recursos.

**Nota de identidad:** el icono es una ilustración original de temática vial y no reproduce el emblema oficial de la Guardia Civil ni identifica esta aplicación como un producto oficial. La Guardia Civil publica un procedimiento específico para autorizar el uso de su marca y emblemas: https://web.guardiacivil.es/es/tramites/otros/Solicitud-de-autorizacion-de-uso-marca-Guardia-Civil/


## Versión 8 · Icono PWA corregido

- Manifiesto PWA principal servido como `manifest.json` (JSON estándar), manteniendo también `manifest.webmanifest` como copia compatible.
- Iconos separados para uso normal y para máscaras adaptativas de Android, con zona segura para evitar recortes.
- Icono del navegador (`favicon.ico` y PNG de 48 px) y de iOS (`apple-touch-icon.png`).
- El encabezado de la aplicación utiliza el mismo escudo gráfico.
- Caché del service worker renovada a `localizador-cv-shell-v8`; se precargan los manifiestos y todos los iconos.

### Si el teléfono Android sigue mostrando el icono anterior

Android puede conservar en el lanzador el icono de la instalación previa. Después de publicar V8: (1) desinstala/elimina la PWA anterior de la pantalla de inicio; (2) en Chrome abre la web, pulsa el candado/ajustes del sitio y borra los datos del sitio si sigue mostrando datos antiguos; (3) vuelve a abrir la URL y selecciona **Instalar aplicación**. No basta con recargar la ventana de una PWA ya instalada para forzar al lanzador a sustituir su icono.


## Versión 9 · Solución reforzada de iconos

- El icono visible de la cabecera y el escudo decorativo del panel principal se incrustan directamente en `index.html` como PNG, de modo que siguen apareciendo aunque el navegador resuelva mal una ruta de carpeta.
- Se utiliza `manifest.webmanifest` (enlace de tipo PWA) y nombres de archivo nuevos y únicos `escudo-localizador-cv-*-v9.png`, evitando reutilizar iconos antiguos de caché.
- Se actualiza el manifiesto con iconos `any` y `maskable`, favicon y Apple touch icon.
- Service worker V9 precarga todos los nuevos recursos, elimina las cachés antiguas propias y solicita actualización sin reutilizar la caché HTTP.

Para publicar: subir todo el contenido de esta carpeta a la raíz del repositorio GitHub Pages, sustituyendo los ficheros existentes y conservando la carpeta `icons`. Después, quitar la PWA antigua del lanzador e instalarla de nuevo desde Chrome.


## Corrección V10: icono del acceso directo Android

- El mismo PNG del escudo se utiliza ahora dentro de la aplicación, como favicon y como icono de instalación PWA.
- Los iconos de instalación se publican en la raíz del repositorio (`localizador-cv-icon-192-v10.png`, `localizador-cv-icon-512-v10.png` y variantes maskable), evitando depender de rutas dentro de `icons/`.
- `index.html` enlaza de forma explícita los favicons PNG, ICO y Apple Touch Icon, y usa `manifest.json?v=10`.
- El manifiesto declara iconos `any` y `maskable` de 192 y 512 píxeles con rutas verificadas.
- El service worker V10 precarga primero los recursos esenciales y trata los iconos como recursos opcionales, de modo que un fallo al descargar un icono no impide instalar el service worker.

Para que Android recoja el icono nuevo, sustituye todos los archivos de la raíz del repositorio, desinstala el acceso directo/aplicación antiguo y vuelve a abrir la URL de GitHub Pages. En Chrome, usa preferentemente **Instalar aplicación**; si solo se ofrece **Añadir a pantalla de inicio**, el favicon PNG de 192 píxeles también está enlazado explícitamente.


## Versión 11 · Integración de Catastro

- Se incorpora consulta automática de parcela por coordenadas al servicio oficial `COVCCoordenadas.svc/json/Consulta_RCCOOR`, enviando la posición en ETRS89 / UTM 30N (EPSG:25830). La referencia devuelta corresponde a la parcela localizada en ese punto, no a la parcela más cercana. Si el servicio no encuentra una parcela que contenga el punto, se informa de ello y no se inventa una coincidencia.
- Con la referencia base de 14 caracteres se invoca `COVCCallejero.svc/json/Consulta_DNPRC` para recuperar datos catastrales públicos no protegidos. Cuando la consulta devuelve referencias individuales de inmuebles, la app intenta recuperar sus detalles, con un máximo limitado de 8 registros por consulta.
- Se consulta `Consulta_CPMRC` para obtener el centroide catastral en EPSG:25830 cuando el servicio lo ofrece.
- Se muestran, cuando están disponibles: referencia catastral, domicilio tributario, municipio y provincia, naturaleza urbana/rústica, uso, superficie construida, superficie de finca/solar, antigüedad, coeficiente de participación, tipo de finca, código postal, polígono/parcela/paraje, unidades constructivas y subparcelas/cultivos.
- En una calle, una dirección urbana estructurada de Catastro puede completar nombre y número del Callejero del ICV o ayudar a recuperar una calle cuando el resultado previo era camino/no encontrado. Nunca sustituye una carretera identificada por el Catálogo Viario. Si la dirección catastral no coincide claramente con el nombre del ICV, se conserva la identificación ICV y se muestra la dirección catastral como contraste.
- La referencia de parcela es la que devuelve el servicio oficial para las coordenadas suministradas. En ubicaciones con precisión GPS peor de 5 m o cerca de un límite parcelario, puede cambiar la parcela devuelta al mejorar la posición.
- Solo se consultan datos públicos no protegidos. El servicio libre no devuelve titularidad ni valor catastral; la app no intenta obtener ni inferir esos datos.
- Los informes copiados y capturas PNG incluyen la información catastral que haya llegado a tiempo para la captura.
- Se utiliza `fetch` desde el navegador a los endpoints oficiales REST JSON del Catastro. Si el dominio del servicio no permite CORS desde GitHub Pages, la tarjeta informa del bloqueo. En ese caso será necesario un proxy HTTPS propio; no se envía la ubicación a proxies públicos de terceros.

### Servicios oficiales del Catastro

- Servicios INSPIRE / WFS parcelas, direcciones y edificios: https://www.catastro.hacienda.gob.es/webinspire/
- Servicio de coordenadas y documentación de servicios libres: https://www.catastro.hacienda.gob.es/ws/Webservices_Libres.pdf
- Servicio de coordenadas (RCCOOR y CPMRC): `https://ovc.catastro.meh.es/OVCServWeb/OVCWcfCallejero/COVCCoordenadas.svc/json/`
- Datos no protegidos por referencia (DNPRC): `https://ovc.catastro.meh.es/OVCServWeb/OVCWcfCallejero/COVCCallejero.svc/json/`

La documentación oficial indica que RCCOOR convierte coordenadas y sistema de referencia en la referencia catastral y domicilio de la parcela ubicada en el punto; DNPRC proporciona los datos no protegidos del inmueble.


## Versión 12 · Catastro INSPIRE ampliado: parcelas, direcciones y edificios

La consulta automática por coordenadas continúa identificando primero la parcela que contiene el punto. Con la referencia catastral de 14 caracteres, la aplicación amplía la consulta a los servicios WFS INSPIRE oficiales:

- **CP · CadastralParcel:** geometría GML de la parcela, área oficial publicada, etiqueta/número de parcela, referencia catastral, fecha de alta, punto de referencia interior, número de vértices/anillos/superficies, envolvente UTM y vínculo de zoning cuando esté disponible.
- **AD · Addresses:** direcciones georreferenciadas asociadas a la parcela, nombre de vía, número de portal, código postal, municipio, tipo de georreferenciación (Entrance/Parcel), fecha de alta y distancia a la posición. Se utiliza para completar/contrastar el nombre y número de la calle; solo puede convertir una coincidencia de camino/no encontrada en calle si la dirección oficial es urbana y la posición del portal es suficientemente próxima (o la consulta alfanumérica ya confirma dirección urbana). Nunca sustituye una carretera identificada.
- **BU · Buildings:** edificios de la parcela, uso dominante, estado de construcción, intervalo de fechas de construcción, número de unidades, viviendas, superficie oficial de edificio, precisión y tipo de huella geométrica.
- **BU · BuildingPart:** partes de edificios, plantas sobre/bajo rasante, altura bajo rasante, precisión y huella geométrica.
- **BU · OtherConstruction:** otras construcciones (el modelo español incluye, entre otras, piscinas).
- Se mantiene la consulta alfanumérica DNPRC: uso, superficie construida, superficies de finca/solar, antigüedad, participación, unidades constructivas y subparcelas/cultivos cuando se publican.

La app mantiene como opcionales los WFS INSPIRE complementarios. Si un servicio no responde, se conserva la referencia catastral base y se muestra qué conjunto no pudo consultarse. Los informes copiados y capturas PNG incorporan los atributos que hayan llegado correctamente.

**Límites de los datos:** los servicios de acceso libre no ofrecen información protegida como titularidad ni valor catastral. En una posición cercana a un límite parcelario, la referencia depende de las coordenadas y de la precisión GPS; un error de ubicación puede situar el punto en una parcela vecina. Los datos INSPIRE cubren el 95% del territorio responsabilidad de la DGC según la documentación del servicio, con exclusión del País Vasco y Navarra.

**Servicios oficiales consultados:**
- WFS de parcelas CP: `https://ovc.catastro.meh.es/INSPIRE/wfsCP.aspx` — consulta almacenada `GetParcel`.
- WFS de direcciones AD: `https://ovc.catastro.meh.es/INSPIRE/wfsAD.aspx` — consulta almacenada `GetADByRefCat`.
- WFS de edificios BU: `https://ovc.catastro.meh.es/INSPIRE/wfsBU.aspx` — consultas almacenadas `GetBuildingByParcel`, `GetBuildingPartByParcel` y `GetOtherBuildingByParcel`.
- Documentación: `https://www.catastro.hacienda.gob.es/webinspire/`.

La consulta se hace directamente desde el navegador mediante `fetch`. La disponibilidad depende de que los servicios permitan CORS desde el dominio GitHub Pages; si el navegador bloquea alguno, la app informa del error parcial. No se emplean proxies públicos para no enviar la ubicación a terceros.


## Versión 13 · Ajustes de consultas WFS y detalle catastral ampliado

- Se envía primero el identificador de consulta almacenada estándar de WFS 2.0 (`STOREDQUERY_ID`), que también aparece en los enlaces GML generados por el propio Catastro. Si el servicio devuelve un error de consulta, se prueba además la variante de parámetro que aparece en algunas versiones de la documentación técnica (`STOREDQUERIE_ID` / `StoredQuerie_id`). Los errores de CORS y de tiempo de espera no se repiten con parámetros alternativos.
- Las consultas se adaptan al nombre de parámetro indicado en cada servicio: CP, AD y BU. Esto evita que un único error de escritura/capitalización deje sin geometría parcelaria, direcciones y edificios.
- Se amplían los atributos leídos de direcciones: identificador, fecha de alta, método, tipo de georreferenciación (entrada o parcela), posición UTM y si el punto está marcado como predeterminado.
- Se amplían los atributos de edificios y construcciones: identificador INSPIRE, referencia externa, fecha de alta, estado, intervalo de construcción, uso, unidades, viviendas, área oficial y unidad, precisión/tipo de huella y URL de fotografía de fachada cuando el servicio la publica. Las partes de edificio incluyen plantas y altura bajo rasante, además de fecha de alta.
- La tarjeta Catastro ofrece enlaces a las fotografías de fachada cuando existe una URL HTTPS válida. La dirección georreferenciada del Catastro se utiliza para completar y contrastar el nombre y número de las calles, manteniendo la jerarquía viaria previamente identificada.
- La consulta de parcelas, direcciones y edificios sigue siendo opcional por conjunto: si falla un WFS, los datos de las otras consultas y la referencia obtenida por coordenadas se conservan.
- La caché del shell se actualiza a V13.

**Precisión:** la parcela devuelta es la asociada por Catastro a las coordenadas enviadas. No puede garantizarse que el teléfono esté físicamente dentro de esa parcela cuando la precisión GPS sea baja o el punto esté próximo a un límite catastral.


## Versión 14 · Integración catastral ampliada

- La identificación de parcela parte de la coordenada GPS mediante `Consulta_RCCOOR`; el servicio oficial devuelve la referencia catastral de la parcela localizada y su domicilio catastral.
- Con la referencia de 14 caracteres, la aplicación consulta la geometría y superficie de la parcela en CP, las direcciones georreferenciadas en AD, y edificios, partes de edificio y otras construcciones en BU.
- Se añade la consulta del objeto INSPIRE `CadastralZoning` (manzana urbana o polígono rústico) desde el enlace `cp:zoning` de la parcela. La tarjeta y la captura informan de su referencia, nivel, escala cartográfica y geometría cuando se recibe.
- Se amplían los atributos visibles/exportables: vigencia y precisión geométrica declarada de parcela; identificadores INSPIRE; coordenadas del punto de referencia; código de vía, tipo de georreferenciación, método y fecha de alta de las direcciones; uso, estado, fechas de construcción, superficies, unidades, viviendas, geometría y fotografía de fachada de edificios cuando existe un enlace publicado.
- Los WFS complementarios siguen siendo opcionales. Si un servicio responde con error de parámetros/solicitud, se repite con la variante de identificador de consulta almacenada publicada por ese servicio; no se repite ante errores CORS ni tiempos de espera.
- Para calles, las direcciones catastrales INSPIRE y el domicilio estructurado de la ficha no protegida sirven para contrastar y completar el nombre y número. La información catastral no sustituye una carretera identificada por la cartografía viaria.
- La referencia de parcela corresponde a la posición enviada al Catastro. Si el GPS tiene baja precisión o el punto está cerca del límite entre parcelas, el resultado puede corresponder a una parcela adyacente; la app conserva la precisión GPS para interpretar el resultado.
- Solo se muestran datos públicos no protegidos. No se consultan titulares ni valor catastral protegido.
- Se actualiza el shell de la PWA a V14.

**Servicios oficiales consultados:** `Consulta_RCCOOR`, `Consulta_DNPRC`, `Consulta_CPMRC` y WFS INSPIRE CP, AD y BU de la Dirección General del Catastro.


## Versión 15 · altitud, atributos viarios y Catastro prioritario

- Muestra la altitud ortométrica sobre el nivel medio del mar consultando el proceso oficial IGN/CNIG `getElevation` basado en MDT05. La resolución del modelo es 5 m; no debe interpretarse como una medición centimétrica ni como la altitud GPS elipsoidal.
- Añade término municipal, tipo de vial, firme, calzada, sentido, titularidad, acceso y restricciones por dimensiones cuando esos atributos existan en las capas del ICV. Si un atributo no está publicado por la capa se indica como no disponible.
- En calles, el nombre/número de portal procede preferentemente de la dirección catastral georreferenciada INSPIRE o de la dirección alfanumérica urbana de Catastro. No se reutiliza el número del portal más próximo del Callejero Digital Normalizado cuando Catastro no devuelve número.
- Elimina de la interfaz, el texto copiado y la captura PNG las distancias al eje y al portal.
- Añade un botón «Acceder a la información catastral» que desplaza a la ficha de Catastro.
- Ajusta la composición del escudo en la tarjeta introductoria para que la imagen completa quede dentro de su contenedor.

La altitud utiliza el servicio público de API-Processes del IGN/CNIG a partir de MDT05. Se necesita conexión a Internet y que el navegador permita la solicitud CORS. La cartografía ICV y Catastro siguen dependiendo de la disponibilidad de sus servicios y de CORS desde el dominio de publicación.


### Nota de altitud V15

La altitud mostrada es una estimación de la altura del terreno del MDT05 (malla de 5 m) en la coordenada consultada, expresada como altura ortométrica sobre el nivel medio del mar. No representa necesariamente la altura del dispositivo sobre una estructura elevada (puente, viaducto o edificio), ni la altitud elipsoidal del receptor GNSS. Si IGN no responde o el navegador bloquea CORS, la app indica que el dato no está disponible y no inventa una altitud.


## Corrección V17: acceso permanente al Catastro y dirección por parcela

- El acceso al visor cartográfico del Catastro está visible desde el inicio en el panel de geoposicionamiento. Permanece deshabilitado hasta que se captura una posición válida y se habilita con la última coordenada GPS.
- El botón abre el visor oficial centrado mediante la búsqueda por coordenadas de la última posición; ya no depende de la tarjeta de coordenadas ni de que el ICV haya completado sus consultas.
- Se corrigen los parámetros del servicio oficial `Consulta_RCCOOR`: usa `Coordenada_X` y `Coordenada_Y` (no `CoorX`/`CoorY`), además de `SRS=EPSG:25830`. Son los nombres documentados por la Dirección General del Catastro.
- La referencia de parcela se obtiene con la consulta punto-en-parcela `Consulta_RCCOOR`; los datos no protegidos se consultan después por la referencia de 14 caracteres.
- La dirección estructurada del inmueble/parcela devuelta por Catastro se prioriza sobre los puntos de dirección INSPIRE. Los puntos INSPIRE solo se consideran si pertenecen a la parcela devuelta por RCCOOR; el Callejero Digital Normalizado del ICV nunca proporciona un número definitivo.
- Mientras Catastro está consultando, la app no muestra ni por un instante el portal más próximo del ICV. Si Catastro no devuelve una dirección/número para el punto, se indica como no identificado y no se sustituye por un portal aproximado.
- Se reproyectan a UTM 30N las posiciones INSPIRE AD en EPSG geográfico antes de calcular proximidad; las geometrías almacenadas en coordenadas geográficas no se comparan directamente con metros UTM.
- Caché, recursos y manifiesto actualizados a V17.


## Nota de actualización V17
La PWA está diseñada para teléfonos Android en general; no depende de una marca o modelo concreto. El botón «Abrir visor del Catastro» permanece visible en el panel de geoposicionamiento desde el inicio. Si todavía no hay una posición validada/aceptada, muestra un aviso; cuando hay posición, abre el mapa oficial centrado en sus coordenadas.


## Versión 18 · botón permanente y acceso directo a la parcela catastral

- El botón «Abrir parcela en el visor del Catastro» está en el panel principal de geoposicionamiento, visible desde el primer acceso y sin depender de que aparezca la tarjeta de coordenadas o el resultado cartográfico.
- Tras capturar la posición, el estado del botón informa si Catastro está resolviendo la parcela, la ha localizado o no ha podido identificarla.
- Cuando Catastro devuelve la referencia de parcela mediante `Consulta_RCCOOR`, el botón abre el visor oficial con un enlace directo basado en `refcat`, `from=OVCBusqueda`, `pest=rc` y `RCCompleta`, usando los 14 caracteres de la parcela. Añade provincia y municipio cuando la consulta alfanumérica los publica. Si no existe referencia, la app informa del motivo y no finge abrir una ubicación exacta. La referencia de parcela se obtiene de las coordenadas GPS, no del número del portal del ICV.
- Para calles, se prioriza el punto de entrada/dirección georreferenciado de INSPIRE AD más próximo dentro de la parcela que Catastro ha identificado a partir del GPS. La dirección alfanumérica DNP asociada a esa parcela queda como respaldo. El número del Callejero Digital Normalizado del ICV no se muestra como sustituto.
- Se corrigen los parámetros `Coordenada_X` y `Coordenada_Y` de la consulta punto-en-parcela `Consulta_RCCOOR`.
- Se mantiene la app genérica para teléfonos Android compatibles; no se menciona ningún modelo de dispositivo.
- Caché, recursos y manifiestos actualizados a V18.

**Precisión y límites:** la parcela es la que Catastro asigna a las coordenadas GPS recibidas. Si la precisión GPS es insuficiente o el punto cae cerca de un lindero, la parcela resultante puede ser otra. En parcelas con varios accesos, la dirección INSPIRE elegida es la entrada georreferenciada más próxima dentro de la parcela localizada; si Catastro no publica una dirección georreferenciada, se utiliza la dirección alfanumérica catastral disponible, y si tampoco existe se deja el número sin identificar.

**Enlace oficial de cartografía:** la aplicación construye el acceso directo al visor de cartografía de la SEC a partir de la referencia parcelaria resuelta por coordenadas. La SEC también documenta búsquedas por coordenadas desde el propio visor.


## Revisión adicional V18

- La referencia de parcela se convierte en el enlace directo del visor de cartografía de la SEC; se añaden los códigos de provincia y municipio cuando los devuelve Catastro. La apertura se basa en la parcela punto-en-parcela, no en la dirección del ICV.
- La obtención de la dirección urbana prioriza la entrada georreferenciada Catastro INSPIRE más cercana dentro de la parcela consultada; la dirección alfanumérica del DNP queda como alternativa.
- El resultado Catastro se conserva incluso si falla la consulta del ICV, para que el botón de acceso no dependa de la consulta viaria.
