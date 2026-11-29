# Localizador CV V31

## Novedad
Se incorpora un apartado independiente «Información catastral» que aparece únicamente cuando GVA/ICV clasifica el resultado como `street` (calle). No se consulta ni se muestra para resultados `path` (camino), `road` (carretera) o `not-found`.

## Funcionamiento
- Se mantiene CartoCiudad como fuente principal del número de portal.
- En paralelo posterior a la clasificación de calle, se consulta Catastro mediante identificación puntual por coordenadas GPS: Consulta_RCCOOR y GetFeatureInfo WMS; después se recuperan los datos no protegidos del inmueble/parcela y capas INSPIRE CP/BU cuando están disponibles.
- El resultado catastral se muestra en su propio panel con referencia catastral, municipio, provincia, domicilios catastrales disponibles, superficie de parcela y datos descriptivos públicos del inmueble.
- Se incluye enlace al visor cartográfico catastral.
- La información catastral no sustituye ni modifica el número de portal que CartoCiudad ya está identificando.
- La captura PNG y «Copiar resultado» incorporan la información catastral solo si el resultado es una calle.

## Fuentes oficiales
- Catastro INSPIRE: https://www.catastro.hacienda.gob.es/webinspire/
- WFS INSPIRE de direcciones AD: https://ovc.catastro.meh.es/INSPIRE/wfsAD.aspx
- WFS INSPIRE de parcelas CP y edificios BU.
- Servicios oficiales de consulta de coordenadas y datos no protegidos de Catastro.

## Instalación
Descomprime el ZIP raíz y sube su contenido a la raíz del repositorio GitHub Pages, sustituyendo los archivos anteriores. Se incrementa la versión de caché del service worker a V31.

## Verificación
JavaScript y pruebas locales del proyecto deben ejecutarse antes de publicar. Las consultas en vivo dependen de disponibilidad y CORS de los servicios oficiales.
