# Localizador CV V28

## Cambios de esta versión
- Eliminado de la pantalla principal el bloque «Fuentes cartográficas oficiales».
- La consulta de portales utiliza un área de búsqueda más reducida y un límite de entidades mayor para evitar que una respuesta extensa deje fuera los portales próximos.
- El número solo se acepta cuando el registro puede identificarse como portal y su `id_vial` coincide exactamente con el `id_vial` del eje de calle detectado. No se asigna por proximidad ni por coincidencia de nombre.
- En el modelo del ICV, `Callejero.Portales` contiene portales y puntos kilométricos en la misma estructura. Como el documento consultado no publica los códigos numéricos del dominio `dtipo_porpk`, un registro con tipo numérico solo se acepta si también incluye el atributo específico `Portal_label`. No se interpreta `numero` por sí solo como número de portal.
- Si el servicio no ofrece un portal verificable para ese vial, se mantiene «No identificado»; no se inventa ni se toma un número de otra calle.

## Instalación
Descomprime el ZIP raíz y sube todos sus archivos directamente a la raíz del repositorio GitHub Pages, sustituyendo los anteriores. El service worker cambia a V28 para renovar la caché.

## Importante sobre la verificación
La estructura de atributos se ha contrastado con el modelo publicado por el ICV y la descripción oficial del Callejero Digital Normalizado. No se ha podido probar desde este entorno una consulta real del WFS desde el dominio GitHub Pages ni con la ubicación física del dispositivo. Si continúa sin aparecer un número, hará falta revisar una respuesta real de `Callejero.Portales` y `Callejero.Calles` del lugar de prueba; el número solo se mostrará cuando exista vínculo inequívoco por `id_vial`.
