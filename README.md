# Localizador CV V29

## Cambios
- Se mantiene GVA/ICV como fuente para identificar el tipo y nombre del vial (carretera, camino o calle).
- Para calles, se añade CartoCiudad (IGN/CNIG) `reverseGeocode` como fuente principal del número de portal. Se acepta solo una respuesta `type=portal`, con número, coordenadas válidas y coincidencia normalizada del nombre de la calle.
- Se calcula la distancia GPS-portal con Haversine y se rechazan resultados fuera de un umbral de 30–60 m según la precisión comunicada por Android. Aunque CartoCiudad puede buscar en un radio de 350 m, no se acepta sin filtro el portal más próximo.
- Si CartoCiudad devuelve referencia catastral, se consulta el WFS INSPIRE de direcciones (AD) mediante `GetADByRefcat` para intentar contrastar la calle y el número. La comprobación se muestra como confirmada, no confirmada o no disponible. El número CartoCiudad no se oculta si el WFS no está accesible, pero la falta de contraste queda indicada.
- Se mantiene el resto de la lógica GVA/ICV, GPS, selección de precisión, captura, visor GVA y clasificación de carreteras/caminos/calles.
- Service worker y recursos versionados a V29.

## Servicios oficiales utilizados
- CartoCiudad Geocoder: https://www.cartociudad.es/web/portal/directorio-de-servicios/geoprocesamiento
- Documentación de servicios CartoCiudad: https://www.idee.es/resources/documentos/Cartociudad/CartoCiudad_ServiciosWeb.pdf
- Catastro INSPIRE AD: https://www.catastro.hacienda.gob.es/webinspire/documentos/inspire-ad-WFS.pdf
- Portal de servicios INSPIRE: https://www.catastro.hacienda.gob.es/webinspire/

## Limitaciones
- CartoCiudad documenta que `reverseGeocode` devuelve la dirección más próxima dentro de un radio de hasta 350 m. V29 aplica un umbral propio más estricto y verifica el nombre de la calle para reducir falsos positivos; aun así, no garantiza el portal físico exacto si el punto GPS está desplazado o la cartografía no tiene el acceso representado.
- La petición directa desde navegador depende de que los servicios permitan CORS y estén disponibles. Si el navegador bloquea la petición, se mostrará el aviso y se conservará el resultado de calle GVA/ICV.
- La consulta WFS AD de Catastro es una comprobación secundaria por referencia catastral, no sustituye la geometría del portal ni acredita el acceso físico al edificio.
- No se ha podido probar la conexión en vivo desde este entorno por limitaciones DNS/red. Hay que validar en GitHub Pages y en la zona de prueba.

## Instalación
Descomprime el ZIP raíz y sube todo su contenido a la raíz del repositorio GitHub Pages, sustituyendo los archivos anteriores. La caché del service worker cambia a V29.
