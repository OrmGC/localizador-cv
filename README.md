# Localizador CV · V24

PWA adaptable a teléfonos Android, tabletas y ordenadores. Publicación recomendada en GitHub Pages mediante HTTPS.

## Cambios de V24

- La identificación de la parcela se realiza en paralelo mediante `GetFeatureInfo` WMS de la capa `Catastro` (píxel central exacto correspondiente al GPS, como la pestaña Catastro del visor GVA) y el servicio oficial `Consulta_RCCOOR` (`SRS=EPSG:4326`, longitud `CoorX` / `Coordenada_X`, latitud `CoorY` / `Coordenada_Y`).
- Si `GetFeatureInfo` devuelve una referencia completa de inmueble de 20 caracteres, se prioriza para consultar la dirección individual. Si devuelve solo la referencia de parcela, se contrasta con `Consulta_RCCOOR`; cuando ambas consultas discrepan, se utiliza la identificación WMS del píxel y se descarta el domicilio contradictorio de la otra consulta.
- Se ha restaurado el analizador de `Consulta_DNPRC` para interpretar la lista de inmuebles de una parcela (referencias completas, direcciones y datos no protegidos). Se recuperan también las direcciones estructuradas de los candidatos cuando existen.
- Si una referencia de parcela contiene varios inmuebles, la dirección solo se considera inequívoca cuando: (a) existe una referencia completa de inmueble que coincide exactamente con la consulta puntual, o (b) todos los inmuebles devueltos comparten exactamente el mismo domicilio. Si hay distintos portales, se marca como ambiguo y no se elige el primero ni el más cercano.
- La app nunca utiliza `Consulta_RCCOOR_Distancia` para sustituir una parcela no encontrada por otra dentro de un radio de 50 m.
- El botón de acceso abre el **visor cartográfico GVA** centrado en las coordenadas GPS mediante `zoomXY=longitud,latitud,4326,18`, manteniendo las pestañas **Inf. General** y **Catastro (WMS)**. La documentación del visor confirma que `zoomXY` centra la vista en coordenadas determinadas y que `modoI=sinGC` oculta las pestañas; por eso no se añade este último parámetro.
- Se ha restaurado el generador de la petición WMS `GetFeatureInfo` y el lector de su referencia catastral para la consulta técnica de reserva.
- Se mantiene el Callejero del ICV como fuente del eje vial; el portal más próximo del ICV no se presenta como domicilio exacto.
- Manifiestos, recursos versionados y caché del service worker actualizados a V24.

## Servicios oficiales

- Catastro `Consulta_RCCOOR` (WCF/JSON): https://ovc.catastro.meh.es/OVCServWeb/OVCWcfCallejero/COVCCoordenadas.svc/json/Consulta_RCCOOR
- Catastro `Consulta_RCCOOR` (ASMX): https://ovc.catastro.meh.es/ovcservweb/OVCSWLocalizacionRC/OVCCoordenadas.asmx/Consulta_RCCOOR
- Catastro `Consulta_CPMRC`: https://ovc.catastro.meh.es/OVCServWeb/OVCWcfCallejero/COVCCoordenadas.svc/json/Consulta_CPMRC
- Catastro `Consulta_DNPRC`: https://ovc.catastro.meh.es/OVCServWeb/OVCWcfCallejero/COVCCallejero.svc/json/Consulta_DNPRC
- Catastro WMS: https://ovc.catastro.meh.es/Cartografia/WMS/ServidorWMS.aspx (`GetFeatureInfo`, `QUERY_LAYERS=Catastro`).
- ICV WFS viarias: https://terramapas.icv.gva.es/0901_Viarias
- Visor GVA: https://visor.gva.es/visor/

## Distinción entre consultas puntuales y búsquedas por proximidad

- `Consulta_RCCOOR` resuelve la referencia catastral correspondiente a las coordenadas recibidas. Se consulta en paralelo a `GetFeatureInfo` WMS para contrastar la selección de la parcela o del edificio en el píxel GPS.
- `Consulta_RCCOOR_Distancia` es una operación diferente: puede buscar en un área alrededor del punto si no encuentra parcela exactamente en las coordenadas. **La aplicación no llama a esta operación**.
- `Consulta_DNPRC` con una referencia de 14 caracteres puede devolver varios inmuebles de una misma finca. En tal caso, la app no debe escoger un portal solo por ser el único candidato procesado o por proximidad; solo acepta una dirección si es única/compartida o si coincide una referencia completa de inmueble.
- Si el servicio devuelve direcciones diferentes para la misma parcela, la ubicación de portal se marca como ambigua. El usuario puede abrir el visor GVA en el mismo punto y consultar expresamente la pestaña **Catastro (WMS)**.
- Si el navegador bloquea las consultas por CORS o el servicio no está disponible, se informa del fallo. No se sustituye el resultado por un portal vecino.
- No se realizan consultas de titularidad ni otros datos catastrales protegidos.

## Publicación en GitHub Pages

1. Descomprime `localizador_cv_pwa_v24_root.zip`.
2. Sube todo el contenido del ZIP a la raíz del repositorio `localizador-cv`, sustituyendo los archivos anteriores.
3. Guarda los cambios con `Commit changes`.
4. Comprueba en `Settings > Pages` que se publica `main` desde `/ (root)`.
5. Abre la web por HTTPS. Si había una instalación anterior, actualiza el sitio o reinstala la PWA para renovar la caché.

## Comprobaciones de esta versión

- Sintaxis JavaScript comprobada con `node --check`.
- Consulta WMS de identificación construida como WMS 1.1.1 con `SRS=EPSG:4326` y el píxel central para las coordenadas GPS; botón GVA probado para mantener visibles las pestañas de información.
- Manifiestos JSON comprobados.
- Prueba simulada de lectura de RC y `ldt` desde `Consulta_RCCOOR`.
- Prueba simulada de interpretación de referencias completas y direcciones `Consulta_DNPRC`.
- Prueba de selección no ambigua: se acepta una dirección solo si todos los inmuebles devueltos comparten exactamente el domicilio; direcciones distintas se marcan como ambiguas.
- Prueba simulada de lectura de referencia desde la respuesta HTML de `GetFeatureInfo`.
- No se ha podido ejecutar una consulta real desde el entorno de construcción porque no dispone de resolución DNS/red hacia los servicios externos. La respuesta real y la política CORS deben comprobarse desde la PWA publicada.
