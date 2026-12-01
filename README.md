# Localizador CV · V43

## Cambios de V43

- **Carreteras:** la lectura de `Numero_pk` ahora contempla que el ICV lo publica como `CharacterString`. Se normalizan PK en formato `12+350`, `12.350`, `12,350`, valores expresados explícitamente en metros y enteros que representan metros (por ejemplo, `12350` = 12,350 km). Esta conversión se aplica tanto a la búsqueda manual como a la interpolación de PK en geolocalización.
- Para cada carretera encontrada por nombre, la aplicación recupera de nuevo la serie de hitos del mismo `id_vial`, combinando la consulta por identificador con ventanas espaciales de hasta 6,5 km alrededor de los hitos ya encontrados. Así evita depender exclusivamente del subconjunto que devuelva el primer filtro de nombre o de una comparación exacta de un campo Float.
- La posición del PK se calcula primero sobre la geometría del eje de `CatalogoViarioCV.RedCarreteras`, proyectando sobre ella los hitos oficiales consecutivos. Si el WFS no devuelve una geometría lineal utilizable, se aplica una interpolación explícita entre las coordenadas de los dos hitos oficiales consecutivos del mismo vial. La ficha identifica el método utilizado.
- **Caminos:** se mantiene `CatalogoViarioCV.RedCarreteras` como primera fuente para los caminos clasificados por `clase_cas/clase_val = Camino/Camí`.
- Se añade como segunda fuente el **Nomenclàtor Toponímic Valencià (NTV)** del ICV, mediante su servicio WFS INSPIRE `GN.GeographicalNames`. Esta fuente oficial contiene toponimia mayor y menor, incluidos nombres de caminos y sendas, que pueden aparecer etiquetados en el visor sin formar parte de la capa `RedCarreteras`.
- El NTV se utiliza como alternativa cuando `RedCarreteras` no devuelve la geometría del camino o no permite calcular el PK. Solo se aceptan coincidencias nominales con geometría lineal; los puntos de rotulación aislados no se utilizan para inventar un PK.
- Cuando se utiliza NTV, el PK es una distancia acumulada calculada desde el extremo inicial de la geometría lineal publicada. No se presenta como PK oficial. La fuente y el método quedan indicados en la ficha.
- Si aparecen varios trazados con el mismo nombre, se calcula el punto en cada uno y se intenta resolver su término municipal con el servicio `ICV.Municipios`; se muestran alternativas por municipio para elegir.
- Se conserva el resto de V42: geolocalización continua, selección de precisión 5/10/20 m, información catastral, visor GVA, guiado Google Maps, capturas y funciones de consulta.
- Manifiestos, referencias de recursos y caché del service worker actualizados a V43.

## Fuentes cartográficas y esquema de datos

- Servicio WFS del Catálogo del Sistema Viario: `https://terramapas.icv.gva.es/0901_Viarias`.
- Capas del catálogo viario: `CatalogoViarioCV.PKs` y `CatalogoViarioCV.RedCarreteras`.
- En el modelo oficial de PK, `Numero_pk` es `CharacterString` y se relaciona con `id_vial`; por eso se requiere normalizar sus diferentes representaciones antes de comparar o interpolar.
- El modelo de `RedCarreteras` documenta `nombre`, `id_vial`, `clase_cas` y `clase_val`. La clase Camino/Camí es un valor de clase física.
- Servicio WFS INSPIRE del Nomenclàtor Toponímic Valencià: `https://catalogo.icv.gva.es/inspireICV/services/wfsGN`.
- Tipo de fenómeno NTV: `GN.GeographicalNames`.
- El NTV incluye topónimos mayores y menores, entre ellos nombres de caminos, sendas, barrancos y otros elementos. Su geometría puede ser puntual, lineal o poligonal; la búsqueda PK requiere geometría lineal.
- Servicio de municipios del ICV: `https://carto.icv.gva.es/arcgis/rest/services/0105_delimitaciones/0105_Delimitaciones/MapServer/0/query`.
- Visor GVA: `https://visor.gva.es/visor/`.

## Pruebas y limitaciones

- Las pruebas locales verifican la normalización de formatos `Numero_pk`, la interpolación entre hitos consecutivos, las consultas WFS, la búsqueda por nombre y la selección por municipio con servicios simulados.
- No se ha podido confirmar desde el entorno de edición la ejecución real de las peticiones WFS del catálogo viario o del Nomenclátor, ni el comportamiento de CORS en GitHub Pages o en el Xiaomi 17T. Se debe probar en la instalación publicada con los nombres y PK concretos que dieron problemas.
- Si el visor muestra un camino a partir de un servicio o capa distinta del Catálogo Viario y del Nomenclátor NTV, puede ser necesario añadir ese servicio concreto. El NTV cubre topónimos lineales, pero no garantiza geometría lineal para todos los nombres representados en el mapa.
- Un PK de camino calculado desde una geometría no debe interpretarse como kilometraje oficial ni como sentido oficial del recorrido.

## Instalación

Descomprime el ZIP y sube todos los archivos directamente a la raíz del repositorio GitHub Pages, sustituyendo los anteriores. La primera carga debe realizarse mediante HTTPS. Si la PWA conserva archivos antiguos, cierra la aplicación y limpia la caché/datos del sitio para instalar la caché V43.
