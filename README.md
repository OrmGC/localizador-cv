# Localizador CV · V25

PWA adaptable a teléfonos Android, tabletas y ordenadores. Publicación recomendada en GitHub Pages mediante HTTPS.

## Cambios de V25

- La identificación de la parcela se realiza en paralelo mediante `GetFeatureInfo` WMS de la capa `Catastro` (píxel central exacto correspondiente al GPS, como la pestaña Catastro del visor GVA) y el servicio oficial `Consulta_RCCOOR` (`SRS=EPSG:4326`, longitud `CoorX` / `Coordenada_X`, latitud `CoorY` / `Coordenada_Y`).
- Catastro WMS y `Consulta_RCCOOR` se mantienen para la identificación parcelaria y los datos catastrales. No se utilizan para asignar el número de portal mostrado en el resultado de calle; ese dato procede del Callejero del ICV.
- La app nunca utiliza `Consulta_RCCOOR_Distancia` para sustituir una parcela no encontrada por otra dentro de un radio de 50 m.
- El botón de acceso abre el **visor cartográfico GVA** centrado en las coordenadas GPS mediante `zoomXY=longitud,latitud,4326,18`, manteniendo las pestañas **Inf. General** y **Catastro (WMS)**. La documentación del visor confirma que `zoomXY` centra la vista en coordenadas determinadas y que `modoI=sinGC` oculta las pestañas; por eso no se añade este último parámetro.
- Se ha restaurado el generador de la petición WMS `GetFeatureInfo` y el lector de su referencia catastral para la consulta técnica de reserva.
- La dirección urbana se obtiene del WFS oficial del ICV: `Callejero.Calles` identifica el eje y `Callejero.Portales` aporta el número mediante los campos oficiales `dtipo_porpk` (1=Portal, 2=PK), `id_vial`, `nombre`, `numero`, `extension` y `Portal_label`. Se excluyen expresamente los puntos clasificados como PK y se vincula el portal al mismo `id_vial` o, como respaldo, al mismo nombre normalizado de calle. El número se muestra como portal asociado más próximo del mismo vial, no como una coordenada de puerta medida con precisión centimétrica.
- Manifiestos, recursos versionados y caché del service worker actualizados a V25.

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
- El número de portal del resultado de calle se toma de `Callejero.Portales`, asociado al eje seleccionado mediante `id_vial` o nombre de calle. Se excluyen los elementos que el esquema clasifica como PK.
- Si el navegador bloquea las consultas por CORS o el servicio no está disponible, se informa del fallo. No se sustituye el resultado por un portal vecino.
- No se realizan consultas de titularidad ni otros datos catastrales protegidos.

## Publicación en GitHub Pages

1. Descomprime `localizador_cv_pwa_v25_root.zip`.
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
- Prueba sintética de portal: el elemento `dtipo_porpk=2` (PK) se descarta y `dtipo_porpk=1` (Portal) se acepta cuando coincide el `id_vial` con el eje de calle.
- Prueba sintética de interpolación de PK: dos hitos del mismo vial (10+000 y 12+000) producen 11+000 en el punto medio.
- Prueba sintética de normalización de `id_vial` entre valores enteros y decimales.
- No se ha podido ejecutar una consulta real desde el entorno de construcción porque no dispone de resolución DNS/red hacia los servicios externos. La respuesta real y la política CORS deben comprobarse desde la PWA publicada.
