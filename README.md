# Localizador CV V32

## Corrección
Se incorpora la función `parseCadastralCentroid(payload)` que faltaba en V31 y provocaba el error `parseCadastralCentroid is not defined`. La función interpreta de forma tolerante las distintas envolturas JSON de Consulta_CPMRC y extrae domicilio, municipio, código postal, referencia y coordenadas cuando están presentes. Si la respuesta no contiene esos datos, devuelve `null` sin interrumpir la consulta catastral.

Se mantiene el panel catastral exclusivamente para resultados clasificados como calle. No se muestra para caminos ni carreteras. Se incrementa la caché y los recursos a V32.

## Publicación
Descomprimir el ZIP raíz y sustituir todos los archivos de GitHub Pages. Después recargar la PWA para actualizar el service worker.
