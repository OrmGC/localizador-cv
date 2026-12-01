# Localizador CV · V41

## Novedades de V41

- Se mantiene la geolocalización y la selección de precisión de 5, 10 y 20 metros sin cambios.
- Se añade búsqueda manual desde la pantalla de inicio con dos modalidades: **Carreteras** y **Caminos**.
- En ambas modalidades se solicitan nombre y punto kilométrico. Se admite el formato `km+metros` (por ejemplo, `12+350`) o kilómetros decimales.
- **Carreteras:** la búsqueda utiliza los hitos de `CatalogoViarioCV.PKs` del ICV (atributos `Carretera`, `Numero_pk` e `id_vial`). Si el PK no coincide con un hito puntual, se obtiene el eje de `CatalogoViarioCV.RedCarreteras` por `id_vial` y se interpola la posición entre hitos oficiales del mismo vial.
- **Caminos:** se localiza el trazado por nombre en la capa específica Caminos descubierta mediante WFS GetCapabilities. El PK se interpreta como distancia acumulada sobre la geometría conectada recuperada desde su primer extremo. La interfaz advierte que este PK es una referencia geométrica y no un hito oficial si la capa no publica hitos propios.
- Cuando existen varias geometrías válidas para el mismo nombre y PK, se muestran opciones para que la persona elija el punto. No se escoge silenciosamente una ubicación ambigua.
- El resultado muestra coordenadas y centra el visor cartográfico GVA mediante `zoomXY`, manteniendo las capas y pestañas propias del visor.
- Se añade el botón **Guiado en Google Maps**. Abre Google Maps con destino en el punto encontrado y modo de conducción; no fija un origen para que Maps utilice la ubicación actual del dispositivo.
- Recursos, `start_url` del manifiesto y caché del service worker actualizados a V41.

## Fuentes cartográficas

- Catálogo del Sistema Viario del ICV: `https://terramapas.icv.gva.es/0901_Viarias`
- Capas de carretera y PK: `CatalogoViarioCV.RedCarreteras` y `CatalogoViarioCV.PKs`.
- Capa Caminos: se detecta por nombre/título exacto en WFS GetCapabilities del servicio viario.
- Visor GVA: `https://visor.gva.es/visor/`.

## Consideraciones

- La búsqueda requiere conexión a Internet y que los servicios WFS permitan las solicitudes desde el navegador (CORS).
- Los nombres y atributos de la capa Caminos pueden variar según el servicio publicado. Si la capa no expone un campo reconocible de denominación o bloquea filtros CQL, la búsqueda mostrará el error del servicio en lugar de inventar una ubicación.
- El PK de carretera se apoya en los hitos oficiales del ICV; si se interpola, se identifica expresamente como cálculo sobre el eje.
- Para Caminos, el PK es una distancia calculada desde un extremo geométrico de la geometría que el servicio devuelve. No debe interpretarse como orientación o kilometraje oficial salvo confirmación en los propios datos de la capa.
- Google Maps puede abrir la aplicación nativa o el navegador según el dispositivo y la configuración. La navegación paso a paso requiere que Google Maps disponga de la ubicación actual; de lo contrario puede mostrar una vista previa de la ruta o solicitar el origen.

## Instalación

Descomprime el ZIP y sube todos los archivos a la raíz del repositorio GitHub Pages, sustituyendo los anteriores. La primera carga debe realizarse mediante HTTPS. Si la PWA conserva archivos antiguos, cierra la aplicación y limpia la caché/datos del sitio para instalar la caché V41.
