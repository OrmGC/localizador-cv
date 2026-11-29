# Localizador CV V33

## Cambios
- Para resultados de tipo calle, CartoCiudad se utiliza para mostrar el portal más cercano de la misma calle cuando la posición GPS está en el espacio público. Se muestra la distancia al portal; el radio máximo aplicado es 350 m, coherente con el alcance documentado del reverseGeocode. Se mantiene la comprobación de nombre de calle para evitar asignar portales de otra vía.
- Se amplía la consulta de Caminos para conservar las entidades y geometrías candidatas, no solo el camino más próximo.
- Se conservan todos los tramos de carretera agrupados por vial y se buscan cruces entre ejes de carreteras y caminos en el entorno GPS. Se excluyen pares paralelos y se exige proximidad entre las proyecciones sobre ambos ejes.
- En una intersección se muestra cada carretera/camino detectado, su designación/nombre y su PK interpolado usando los hitos del mismo vial (`id_vial`). Si no hay dos hitos válidos, se informa que el PK no es calculable; el hito más próximo solo se muestra como referencia, nunca como PK exacto.
- Se mantiene la prioridad de carretera sobre camino en la tarjeta principal. La tarjeta de intersección complementa el resultado y puede aparecer aunque el resultado principal sea una calle si en el entorno también se detecta un cruce de al menos dos ejes de carretera/camino.
- La información catastral sigue siendo exclusiva de resultados de tipo calle.
- Service worker y recursos versionados a V33.

## Limitaciones
- El portal se elige como el más cercano devuelto por CartoCiudad dentro de 350 m y debe coincidir con la calle identificada. La distancia y la calidad de la geolocalización condicionan la precisión.
- Una intersección se confirma por proximidad geométrica de los ejes cartográficos; pasos a distinto nivel pueden requerir atributos de nivel/estructura que no siempre publica la capa.
- Los PK calculados son interpolaciones geométricas, no certificaciones oficiales. Los caminos solo tendrán PK si la capa de hitos los identifica y permite asociarlos al mismo vial.
- La conectividad y CORS de los servicios WFS deben verificarse en el navegador del usuario.

## Instalación
Descomprime el ZIP raíz y sustituye los archivos en la raíz de GitHub Pages. La caché del service worker cambia a V33.
