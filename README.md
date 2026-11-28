# Localizador CV · PWA · Versión 10

Aplicación web progresiva orientada a Android (incluido Xiaomi 17T) para obtener coordenadas WGS84 y consultar las capas oficiales del Institut Cartogràfic Valencià.

## Funciones

- Geolocalización del navegador con `enableHighAccuracy: true`.
- Precisión GPS expresada en metros, con actualización en tiempo real.
- Modo estricto: solo valida automáticamente la posición si Android informa una precisión de 5 metros o mejor.
- Si la precisión supera los 5 metros, muestra una advertencia visible y el botón **Aceptar de todos modos** desde la primera lectura. Después de aceptar, el GPS sigue observando sin límite de tiempo y utiliza también nuevas posiciones cuando el usuario se desplaza; vuelve automáticamente al modo estricto si recibe una lectura de 5 metros o mejor.
- Consultas WFS reforzadas: la app intenta GeoJSON WFS 2.0.0 y, si el servidor responde con HTTP 400 o rechaza JSON, reintenta con GML predeterminado, prueba BBOX con y sin CRS explícito y usa compatibilidad WFS 1.1.0 cuando sea necesario. Los errores OGC del servidor se muestran con el detalle recibido.
- La ficha cartográfica muestra una sola categoría: carretera, calle o camino. Solo aparecen los campos propios de la categoría seleccionada; las coordenadas, precisión y fecha/hora se mantienen como datos comunes de la posición.
- Consulta WFS de `CatalogoViarioCV.PKs` y `CatalogoViarioCV.RedCarreteras` para obtener carretera, PK y distancias a los ejes/hitos.
- Consulta de respaldo del callejero con `Callejero.Portales` y `Callejero.Calles`.
- Detección dinámica de la capa **Caminos**: lee `GetCapabilities` del WFS `0901_Viarias`, busca una capa cuyo nombre o título sea Caminos/Camins y consulta sus geometrías. No se presupone un nombre técnico de capa que no haya anunciado el servicio.
- Cuando encuentra una geometría de Caminos a 35 m o menos, muestra el nombre del camino, la capa, la distancia al eje y las coordenadas de la posición. Si la capa no está publicada en ese WFS o la consulta falla, lo indica expresamente en lugar de afirmar que no hay caminos.
- Coordenadas geográficas WGS84, fecha y hora de adquisición que entrega la API de geolocalización del navegador, precisión GPS, nombre/designación de carretera, hito PK de referencia y, si hay dos hitos adecuados en el mismo eje, cálculo interpolado claramente etiquetado como estimación.
- Si no detecta un eje del Catálogo del Sistema Viario cerca de la posición, busca el portal y la calle más próximos.
- Botón **Guardar captura PNG**: genera una imagen tipo ficha con fecha/hora, coordenadas, precisión y únicamente los datos de la categoría cartográfica seleccionada (carretera/PK, calle/portal o camino), además de las advertencias aplicables. La imagen se descarga en el dispositivo.
- Copia de coordenadas y resultados; acceso a Google Maps y al visor oficial.
- Caché del armazón de la app para que abra sin conexión. Las consultas cartográficas necesitan Internet y nunca se guardan en caché.

## Importante: umbral de precisión de 5 metros

La aplicación no puede ordenar al teléfono que consiga siempre una precisión de 5 metros o mejor. Utiliza el valor `coords.accuracy` comunicado por el proveedor de ubicación de Android/Chrome y lo presenta en metros. En modo estricto no valida automáticamente la captura hasta que ese valor es de 5 metros o menos. Si es superior, muestra una advertencia y el botón **Aceptar de todos modos**; al pulsarlo, la consulta continúa y el resultado queda señalado expresamente como de baja precisión aceptada manualmente. La señal real depende del hardware, visibilidad del cielo, edificios, arbolado, interferencias y configuración del dispositivo. También debe distinguirse la precisión del GPS de la precisión posicional de la cartografía.

## Importante: PK exacto

La capa oficial `CatalogoViarioCV.PKs` contiene hitos kilométricos puntuales y atributos como `Carretera`, `Numero_pk`, `id_vial` y sentido. Un hito tiene un PK registrado exacto para ese hito; no significa que la posición actual del teléfono coincida con él. Cuando la app consigue dos hitos con el mismo `id_vial` y los proyecta sobre el mismo eje lineal, interpola un PK para la ubicación. Esa cifra se muestra como **estimación interpolada**, no como una medición oficial certificada. Si no puede interpolar, muestra el PK registrado del hito más cercano y la distancia hasta él.

## Publicar y usar en el Xiaomi 17T

La geolocalización y la instalación PWA necesitan un origen seguro HTTPS (o `localhost` durante desarrollo). No abras `index.html` directamente como archivo.

Opciones sencillas:

1. Sube el contenido de esta carpeta a un alojamiento estático con HTTPS, por ejemplo GitHub Pages, Netlify o Cloudflare Pages.
2. Abre la URL HTTPS en Chrome del Xiaomi 17T.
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

### Si el Xiaomi sigue mostrando el icono anterior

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
