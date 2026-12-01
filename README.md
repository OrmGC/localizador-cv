# Localizador CV · V42

## Cambios de V42

- Se mantiene la geolocalización existente mediante `navigator.geolocation.watchPosition`, con `enableHighAccuracy: true` y sin límite de tiempo. Se admite una lectura de ubicación en caché de hasta 5 segundos para acelerar la primera respuesta; el seguimiento continúa activo y puede sustituirla por una lectura más precisa.
- En Android, la PWA utiliza el proveedor de ubicación del sistema. Con la opción de Precisión de la ubicación activada, Android/Google Play Services puede combinar GPS, Wi‑Fi, redes móviles y sensores. No se llama directamente a la API web de Google Geolocation: Google recomienda usar la geolocalización nativa/HTML5 en dispositivos que ya disponen de servicios de ubicación; la API web de Geolocation requiere enviar datos de torres celulares y puntos Wi‑Fi que una PWA normal no puede consultar directamente.
- Se conserva sin cambios la selección de precisión de 5, 10 y 20 metros y la validación existente.
- **Carreteras:** la búsqueda manual utiliza `CatalogoViarioCV.PKs`, buscando por `Carretera` y, como alternativa, por `car_placa`. Los filtros OGC/FES de WFS son el método principal; CQL se mantiene como alternativa de compatibilidad. Para WFS 2.0 se prueba primero el parámetro `typename` usado en los ejemplos oficiales del ICV y después `typeNames`; también se prueba WFS 1.1. Se utilizan `Numero_pk` e `id_vial` para localizar el hito exacto o interpolar entre hitos del mismo vial sobre `CatalogoViarioCV.RedCarreteras`.
- **Caminos:** se elimina la búsqueda de una capa separada llamada `Caminos`, porque el servicio WFS 0901_Viarias publica las entidades viarias en `CatalogoViarioCV.RedCarreteras`. Los caminos se seleccionan por su clasificación física oficial `clase_cas/clase_val = Camino/Camí`; se excluye la clase `Urbano` y la jerarquía `Camino-Vial urbano`. La búsqueda del nombre utiliza el campo general `nombre` y los alias disponibles en `DescribeFeatureType`.
- **Término municipal:** para cada geometría de camino encontrada se consulta la capa oficial `Municipios` del servicio ArcGIS REST del ICV. Si hay varios caminos con el mismo nombre en distintos términos municipales y el PK introducido puede ubicarse en más de uno, se muestran opciones etiquetadas con municipio y provincia para que se elija la correcta.
- El PK de los caminos es una distancia geométrica acumulada desde un extremo de la geometría conectada reconstruida para el mismo `id_vial`; no es un hito PK oficial independiente. Como el ICV puede dividir los tramos al cruzar límites municipales, la app agrupa primero los segmentos del mismo vial y no reinicia el kilometraje en cada municipio. Después consulta el término municipal en la coordenada exacta del PK obtenido.
- La selección del municipio se muestra también en la ficha del punto elegido. Se conservan el visor GVA, el guiado de Google Maps, la geolocalización, la información catastral y el resto de funciones de V41.
- Manifiestos, referencias de recursos y caché del service worker actualizados a V42.

## Fuentes cartográficas y esquema de datos

- Servicio WFS del Catálogo del Sistema Viario: `https://terramapas.icv.gva.es/0901_Viarias`
- Capas publicadas: `CatalogoViarioCV.PKs` y `CatalogoViarioCV.RedCarreteras`.
- En `rtcvs_pk_visor`, el modelo de datos documenta `Carretera`, `car_placa`, `Numero_pk` e `id_vial`.
- En `rtcvs_tramo_visor`, el modelo documenta `clase_cas/clase_val`, `nombre` e `id_vial`. Los valores de clase incluyen `Camino / Camí` y `Urbano / Urbà`.
- El modelo de datos indica que los tramos se cortan cuando discurren por diferentes términos municipales.
- Servicio de municipios del ICV: `https://carto.icv.gva.es/arcgis/rest/services/0105_delimitaciones/0105_Delimitaciones/MapServer/0/query`.
- Visor GVA: `https://visor.gva.es/visor/`.

## Consideraciones y pruebas pendientes

- Las pruebas locales verifican sintaxis, conversión del PK, construcción de filtros WFS 2.0/FES y WFS 1.1/OGC, clasificación de caminos y exclusión de viales urbanos, además de las pruebas preexistentes de portal y navegación.
- No se ha podido confirmar desde el entorno de edición la ejecución real de las peticiones WFS, el acceso CORS al servicio ArcGIS de municipios ni el comportamiento de estos servicios en el Xiaomi 17T. Es necesaria una prueba en la PWA publicada con nombres y PK concretos de carreteras y caminos.
- Un camino puede aparecer dividido en varios tramos por límites municipales. Los segmentos con el mismo `id_vial` se conectan antes de calcular el PK; el municipio mostrado se obtiene consultando la capa `Municipios` en la coordenada final del PK. Si el servicio de municipios no responde, la app informa del problema en lugar de inventar el término municipal.
- Un PK de camino calculado desde la geometría no debe interpretarse como kilometraje oficial ni como sentido oficial del recorrido.
- La API de geolocalización del navegador depende de que el usuario autorice la ubicación y de los servicios del dispositivo. La caché de 5 segundos solo adelanta una posible primera lectura; el seguimiento de alta precisión continúa buscando una mejor.

## Instalación

Descomprime el ZIP y sube todos los archivos directamente a la raíz del repositorio GitHub Pages, sustituyendo los anteriores. La primera carga debe realizarse mediante HTTPS. Si la PWA conserva archivos antiguos, cierra la aplicación y limpia la caché/datos del sitio para instalar la caché V42.
