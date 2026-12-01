# Localizador CV · V51

V51 corrige dos errores confirmados por los mensajes reales de la V50: la detección de la capa CV05 podía aceptar como válida una respuesta de error WFS y formar un `typename` incorrecto; y la selección de campos PK podía confundir el identificador `id_pk` con el kilometraje `Numero_pk`.

La versión parte del ZIP final V50 y conserva las funciones anteriores: geolocalización y precisión GPS, búsqueda manual, visor cartográfico GVA, consulta catastral, selección de resultado y botón «Abrir en Google Maps».

## Cambios de V51

### 1. Fuente CV05 y Camino del Raso

- Se mantiene el servicio oficial WFS de la cartografía CV05 1:5.000: `https://terramapas.icv.gva.es/0101_BCV05`.
- La capa `CV05ComuRed` ya no se elige suponiendo que `CV05.CV05ComuRed` existe. Primero se consulta `GetCapabilities` y se utiliza el nombre cualificado exacto que publique el servicio.
- Se añaden variantes de namespace con mayúsculas/minúsculas como respaldo (`CV05:CV05ComuRed`, `BCV05:CV05ComuRed`, etc.).
- Se corrige el falso positivo de V50: algunos servidores responden HTTP 200 con un documento `ServiceException`; V50 lo interpretaba como un XSD importado y daba por válida la primera capa inventada. V51 detecta las excepciones y solo acepta un documento XML Schema real.
- Se verifica el esquema `TEXTO`, `FICHA`, `ID_TOPO` y, cuando existe, `CLAVE_TOP` antes de usar la capa.
- Si se indica un municipio, se comprueba la pertenencia territorial de varios puntos de cada tramo antes de agruparlo para el cálculo. También se conserva la verificación del municipio del punto final para no mostrar resultados no confirmados.

### 2. CV-70 y PK 12+500

- Se corrige la prioridad de alias de atributos: se busca `Numero_pk` antes de `id_pk`, independientemente del orden de propiedades entregado por el WFS.
- Se excluye `id_pk` del descubrimiento de campos de kilometraje. `id_pk` es el identificador del hito, no su PK.
- Se limita la lectura de kilometrajes oficiales a valores plausibles (0–2.000 km). Valores de identificador como `30090007+971` se rechazan y nunca se presentan como una serie kilométrica.
- Se mantienen los hitos oficiales exactos y la interpolación únicamente sobre el eje conectado de la carretera cuando no existe hito exacto.

### 3. Caché y nombres de archivo

- El archivo JavaScript principal sigue llamándose `app.js`.
- `index.html` carga `app.js?v=51`.
- El service worker utiliza `localizador-cv-shell-v51` y elimina las cachés anteriores al activarse.
- Los manifiestos se actualizan a `?v=51`.

## Instalación

1. Descomprime `localizador_cv_pwa_v51.zip`.
2. Sustituye en la raíz del repositorio los archivos del ZIP, manteniendo `app.js` con ese nombre.
3. Publica también el `index.html`, `sw.js`, `styles.css` y los dos manifiestos de esta versión.
4. Cierra completamente la PWA. Si no carga V51, borra los datos del sitio en Chrome Android y vuelve a abrir la dirección de GitHub Pages.

## Pruebas y limitaciones

- `node --check app.js`: superado.
- `node --check test.js`: superado.
- `node test.js`: superado, incluyendo prioridad de `Numero_pk`, exclusión de valores `id_pk` desmesurados y pruebas anteriores de geometrías, caminos y PK.
- Integridad del ZIP y comprobación de referencias de versión: superadas.
- No se ha podido consultar el endpoint WFS en directo desde el entorno de creación (fallo de resolución DNS). Por tanto, V51 corrige la detección de capa y los errores de selección de campo identificados, pero la recuperación real de la geometría del Camino del Raso y del hito CV-70 PK 12+500 debe comprobarse desde la PWA publicada. No se afirma que esos dos registros se hayan validado en directo.

## Fuentes cartográficas

- ICV, Cartografía CV05 1:5.000 y WFS `0101_BCV05`: https://dadesobertes.gva.es/es/dataset/cartografia-oficial-de-la-comunitat-valenciana-a-escala-1-5-000-del-institut-cartografic-valenc5
- ICV, Catálogo del Sistema Viario y WFS `0901_Viarias`: https://dadesobertes.gva.es/es/dataset/catalogo-del-sistema-viario-de-la-comunitat-valenciana
- Modelo de datos del Catálogo Viario ICV: https://icvficherosweb.icv.gva.es/04/geonetwork/definicion_datos/0901_rtcv_catalogo_viario_mdatos.pdf
