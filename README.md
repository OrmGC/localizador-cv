# Localizador CV V34

## Novedad: visor GVA integrado
- El visor cartográfico oficial de la Generalitat se carga automáticamente en un apartado de la pantalla cuando se obtiene la posición GPS.
- Se utiliza la URL parametrizada `zoomXY=longitud,latitud,4326,18` para centrar el visor sobre la posición obtenida.
- El mapa se incrusta mediante iframe y conserva los controles y herramientas del propio visor oficial: zoom, desplazamiento, capas y consultas de elementos, siempre que el servicio permita la integración en marcos.
- Se mantiene un enlace alternativo para abrir el visor en una pestaña independiente y un botón para recargarlo.
- La carga del mapa no altera las consultas de localización, CartoCiudad ni Catastro.

## Limitación técnica importante
La aplicación no puede controlar el interior del visor oficial ni eludir las políticas `X-Frame-Options` o `Content-Security-Policy` que establezca el servidor GVA. La documentación oficial ofrece también IDEVAPI para construir visores propios con Leaflet, WMS/WMTS y GeoJSON; si el iframe está bloqueado, la alternativa fiable es integrar un visor propio con IDEVAPI/servicios oficiales, no intentar saltarse la política del servidor. La respuesta de cabeceras no pudo verificarse desde este entorno.

## Instalación
Sube el contenido del ZIP raíz a la raíz del repositorio GitHub Pages, sustituyendo los archivos anteriores. La caché y los recursos se incrementan a V34.
