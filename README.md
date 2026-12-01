# Localizador CV · V52

V52 parte de la V51 final (mantiene `app.js` en la raíz) y corrige dos problemas que siguen apareciendo en los registros reales: fragmentación de `RedCarreteras` al situar PK intermedios y discrepancia de nombre/localización del Camino del Raso en Rojales.

## Cambios de V52

### 1. CV-70 · PK 12+500

- La reconstrucción del eje admite conexiones topológicas entre fragmentos de `RedCarreteras` con una tolerancia máxima de 8 m.
- Para huecos superiores a 2 m, solo une extremos que geométricamente continúan el mismo eje y que tienen una pareja compatible única. Esto evita pegar líneas paralelas por cercanía lateral.
- Los extremos prácticamente coincidentes (hasta 2 m) pueden agruparse también en uniones en T o cruces.
- Se admite que el extremo de un fragmento termine en el interior de otro tramo cercano (hasta 4 m); el tramo receptor se divide en la proyección exacta.
- No se añaden aristas rectas artificiales entre fragmentos. Las geometrías originales se ajustan al nodo compartido y el recorrido usa los segmentos de carretera.
- Se mantiene el límite de 2 m entre cada hito oficial y el eje para poder calcular un PK no exacto. Los valores kilométricos oficiales siguen viniendo de `Numero_pk`; nunca se usa `id_pk` como kilometraje.
- Si no se puede formar un eje válido, el mensaje incluye componentes de red, número de ajustes y distancia máxima de los ajustes para poder diagnosticar el fallo sin inventar el punto.

### 2. Camino del Raso · Rojales

- El Plan de Actuación Municipal frente al riesgo de incendios forestales de Rojales (revisión 2025) denomina el vial «Camino El Raso» y publica una coordenada de referencia UTM (ETRS89 / UTM 30N): X 701.967,57; Y 4.214.976,65.
- V52 reconoce esta variante municipal documentada como equivalente exacta local de «Camino del Raso», junto con sus formas valencianas. No se permite añadir calificativos como «Norte» ni aceptar nombres similares.
- Si el WFS `0101_BCV05` no anuncia `CV05ComuRed` en `GetCapabilities`, la aplicación deja de probar `typename` inventados y continúa con las otras fuentes.
- Como fuente complementaria, consulta OpenStreetMap/Overpass dentro del municipio solicitado, acepta exclusivamente nombres coincidentes con las variantes indicadas y comprueba que la geometría pasa a menos de 250 m del punto de referencia municipal publicado.
- El municipio del punto calculado se vuelve a verificar con el servicio de límites del ICV. No se muestran ubicaciones sin municipio comprobado.
- OpenStreetMap se etiqueta como fuente complementaria no oficial. El PK de un camino es una distancia geométrica orientativa desde uno de los extremos, porque no existe origen/sentido kilométrico oficial publicado para el camino.

### 3. Instalación y caché

- El JavaScript principal sigue llamándose `app.js`.
- `index.html` carga `app.js?v=52` y `styles.css?v=52`.
- El service worker utiliza `localizador-cv-shell-v52` y elimina cachés anteriores al activarse.
- Los manifiestos se actualizan a `?v=52`.

## Pruebas

- `node --check app.js`: superado.
- `node --check test.js`: superado.
- `node test.js`: superado. Incluye la reconstrucción de eje con hueco de 6 m, rechazo de hueco de 9 m, unión extremo-interior, rechazo de líneas paralelas cercanas, equivalencia «Camino del Raso» / «Camino El Raso» y validación de la coordenada municipal publicada.
- Integridad del ZIP y comprobación de nombres/versiones de los archivos: se verifican al empaquetar.

## Limitaciones

No se ha podido consultar el WFS del ICV ni Overpass en directo desde el entorno de creación (resolución DNS de los servicios externos no disponible). Por ello no se afirma que la geometría real del Camino del Raso esté actualmente publicada en OpenStreetMap, ni que la topología real de los 26 segmentos de CV-70 ya conecte con el nuevo criterio. V52 corrige la lógica de consulta y reconstrucción; la prueba con datos reales debe realizarse desde la PWA publicada.

## Fuentes

- Ayuntamiento de Rojales / Generalitat Valenciana, PAM frente al riesgo de incendios forestales de Rojales, revisión 2025, tabla de caminos y coordenadas UTM: https://www.rojales.es/wp-content/uploads/2025/12/20251209_PAM_IF_Rojales-2025.pdf
- Ayuntamiento de Rojales, cartografía municipal donde aparece Camino del Raso, octubre de 2025: https://www.rojales.es/wp-content/uploads/2025/12/20251209_Cartografia-1_-PTM.pdf
- ICV, Catálogo del Sistema Viario y servicios WFS/WMS: https://dadesobertes.gva.es/es/dataset/catalogo-del-sistema-viario-de-la-comunitat-valenciana
- ICV, cartografía oficial CV05 1:5.000 y servicios WFS/WMS: https://dadesobertes.gva.es/dataset/cartografia-oficial-de-la-comunitat-valenciana-a-escala-1-5-000-del-institut-cartografic-valenc5
