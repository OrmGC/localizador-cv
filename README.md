# Localizador CV · PWA · Versión 5

Aplicación web progresiva orientada a Android (incluido Xiaomi 17T) para obtener coordenadas WGS84 y consultar las capas oficiales del Institut Cartogràfic Valencià.

## Funciones

- Geolocalización del navegador con `enableHighAccuracy: true`.
- Precisión GPS expresada en metros, con actualización en tiempo real.
- Modo estricto: solo valida automáticamente la posición si Android informa una precisión de 5 metros o mejor.
- Si la precisión supera los 5 metros, muestra una advertencia visible y el botón **Aceptar de todos modos** desde la primera lectura. La aceptación manual queda identificada como baja precisión en el resultado; también permite trabajar en interiores cuando el umbral estricto no se alcanza.
- Consultas WFS reforzadas: la app intenta GeoJSON WFS 2.0.0 y, si el servidor responde con HTTP 400 o rechaza JSON, reintenta con GML predeterminado, prueba BBOX con y sin CRS explícito y usa compatibilidad WFS 1.1.0 cuando sea necesario. Los errores OGC del servidor se muestran con el detalle recibido.
- En cruces donde coinciden una carretera del Catálogo y un camino, la carretera obtiene prioridad como resultado principal; el camino sigue apareciendo como información secundaria.
- Consulta WFS de `CatalogoViarioCV.PKs` y `CatalogoViarioCV.RedCarreteras` para obtener carretera, PK y distancias a los ejes/hitos.
- Consulta de respaldo del callejero con `Callejero.Portales` y `Callejero.Calles`.
- Detección dinámica de la capa **Caminos**: lee `GetCapabilities` del WFS `0901_Viarias`, busca una capa cuyo nombre o título sea Caminos/Camins y consulta sus geometrías. No se presupone un nombre técnico de capa que no haya anunciado el servicio.
- Cuando encuentra una geometría de Caminos a 35 m o menos, muestra el nombre del camino, la capa, la distancia al eje y las coordenadas de la posición. Si la capa no está publicada en ese WFS o la consulta falla, lo indica expresamente en lugar de afirmar que no hay caminos.
- Coordenadas geográficas WGS84, fecha y hora de adquisición que entrega la API de geolocalización del navegador, precisión GPS, nombre/designación de carretera, hito PK de referencia y, si hay dos hitos adecuados en el mismo eje, cálculo interpolado claramente etiquetado como estimación.
- Si no detecta un eje del Catálogo del Sistema Viario cerca de la posición, busca el portal y la calle más próximos.
- Botón **Guardar captura PNG**: genera una imagen tipo ficha con fecha/hora, coordenadas, precisión, carretera/PK, calle/portal, camino encontrado y advertencias aplicables. La imagen se descarga en el dispositivo.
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
