# Localizador CV V30

## Corrección de CartoCiudad
- La versión anterior rechazaba el resultado si el nombre del vial no coincidía literalmente tras una normalización demasiado simple.
- V30 compara nombres con variantes de tipo de vía y tolerancia a diferencias de abreviaturas/partículas.
- Interpreta tanto `lat`/`lng` como la geometría `POINT(lon lat)` documentada por CartoCiudad.
- Tolera respuestas JSON envueltas en `result`, `results`, `data`, `features` o `candidates`.
- Amplía el umbral de distancia a 45–120 m según la precisión GPS, sin aceptar un resultado de otra calle.
- Si rechaza un resultado, la pantalla muestra el motivo concreto: tipo devuelto, número ausente, coordenadas ausentes, distancia o nombre de calle incompatible.

## Fuentes
CartoCiudad documenta `reverseGeocode` como una consulta de dirección más próxima dentro de un radio de 350 m. Su respuesta oficial incluye `type`, `address`, `lat`, `lng`, `portalNumber`, `noNumber`, `extension` y `refCatastral`. V30 usa esos campos y conserva el filtro de distancia/nombre para no presentar un portal de otra vía como correcto.

## Instalación
Sube todos los archivos del ZIP raíz a la raíz del repositorio GitHub Pages, sustituyendo los anteriores. Service worker y recursos versionados a V30.
