# Localizador CV · V26

PWA adaptable a teléfonos Android, tabletas y ordenadores. Publicación recomendada en GitHub Pages mediante HTTPS.

## Cambios de V26

- Antes de iniciar la localización se puede escoger un umbral de precisión GPS de 5 m o 10 m. La posición se valida automáticamente cuando la precisión comunicada es igual o mejor que el valor elegido. «Aceptar de todos modos» permite continuar con una lectura peor y el seguimiento GPS continúa activo.
- Los accesos «Abrir visor cartográfico del Catastro» y «Abrir Sede Electrónica del Catastro» abren la página oficial del visor de cartografía, pasando las coordenadas GPS WGS84 y, cuando existe, la referencia catastral de la parcela como localizador adicional.
- La dirección urbana sigue procediendo de `Callejero.Calles` y `Callejero.Portales` del WFS del ICV. Se ha corregido una suposición no acreditada de los códigos numéricos `dtipo_porpk`: la consulta se hace a la capa específica `Callejero.Portales`, por lo que no se descarta un registro de portal por interpretar un entero como código PK.
- La asociación del portal se realiza por `id_vial`, nombre coincidente o, como último recurso, proximidad geométrica estricta del punto de portal al eje de la calle (máximo 22 m), además de estar dentro del radio GPS. La cercanía al GPS por sí sola no asigna un número.
- La interpolación del PK busca hitos en un radio de 20 km, admite hasta 100 m de separación entre el hito y el eje y puede usar hitos cuyo `id_vial` no se serializó igual solo si el punto está prácticamente sobre la geometría seleccionada (12 m). El resultado se presenta como interpolación cartográfica, no como PK certificado.
- Caché, manifiestos y recursos versionados actualizados a V26.

## Catastro: alcance del enlace por coordenadas

La ayuda oficial de la Sede Electrónica describe cómo introducir las coordenadas X/Y en el propio visor y pulsar «Centrar en el mapa», pero no publica una especificación estable de parámetros URL para centrar automáticamente el visor. V26 pasa `coordx`, `coordy`, `epsg=4326` y `zoom=18` junto con `buscar=S`; si el visor ignora esos parámetros, se abrirá el visor oficial pero será necesario introducir las coordenadas con su herramienta de localización. Cuando hay referencia catastral, se incluye también `refcat` para facilitar el posicionamiento parcelario.

## Servicios oficiales

- Visor Catastro: https://www1.sedecatastro.gob.es/Cartografia/mapa.aspx?buscar=S
- Ayuda oficial de localización por coordenadas: https://www.catastro.hacienda.gob.es/es-ES/faqs_catastro_registro.html
- WFS ICV: https://terramapas.icv.gva.es/0901_Viarias
- Modelo de datos Callejero ICV: https://icvficherosweb.icv.gva.es/04/geonetwork/definicion_datos/0901_rtcv_callejero_digital_mdatos.pdf

## Publicación en GitHub Pages

1. Descomprime `localizador_cv_pwa_v26_root.zip`.
2. Sube todo su contenido a la raíz del repositorio `localizador-cv`, sustituyendo los archivos anteriores.
3. Guarda los cambios con `Commit changes`.
4. Comprueba en `Settings > Pages` que se publica `main` desde `/ (root)`.
5. Actualiza la página o reinstala la PWA para renovar la caché.

## Comprobaciones

- Sintaxis JavaScript comprobada con `node --check`.
- Prueba sintética de interpolación entre dos hitos del mismo vial.
- Prueba sintética de portal enlazado por ID y de portal enlazado por geometría cuando los identificadores de las capas no coinciden.
- Comprobación de manifiestos y caché V26.
- No se ha podido ejecutar una consulta WFS en vivo desde el entorno de construcción por falta de resolución DNS/red hacia los servicios externos. La URL de centrado por coordenadas de Catastro tampoco está documentada oficialmente; su comportamiento debe verificarse desde el navegador publicado.
