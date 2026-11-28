# Localizador CV · V20

PWA adaptable a teléfonos Android, tabletas y ordenadores. Publicación recomendada en GitHub Pages mediante HTTPS.

## Cambios de V20

- **La identificación de calles procede exclusivamente del Callejero Digital Normalizado del ICV**, consultado mediante el WFS `https://terramapas.icv.gva.es/0901_Viarias`.
- Nombre de vía: capa `Callejero.Calles` (ejes de calles).
- Número de portal: capa `Callejero.Portales` (portales/números de policía).
- El portal solo se asigna si está suficientemente próximo y puede vincularse a la misma vía por identificador vial o nombre coincidente. La proximidad por sí sola no permite asignar un número de una calle transversal o paralela.
- Se ha eliminado la consulta del servicio de direcciones INSPIRE AD de la Dirección General del Catastro (`wfsAD.aspx`) y la aplicación ya no usa sus resultados ni direcciones DNP para rellenar el nombre de calle o número de portal.
- La consulta de Catastro se mantiene separada para referencia y datos parcelarios, geometría de parcelas, edificios y construcciones; no se utiliza para resolver direcciones urbanas.
- El municipio, el código postal y el identificador de vía del resultado de calle se toman de los atributos devueltos por las capas del ICV, cuando estén disponibles.
- Si el WFS no devuelve un portal asociado y próximo, el número se muestra como **«No identificado en Callejero.Portales»** en lugar de sustituirse por un dato de otra fuente.
- Manifiestos, recursos versionados y caché del service worker actualizados a V20.

## Fuente cartográfica de calles

El conjunto de datos oficial del ICV se denomina **Callejero Digital Normalizado de la Comunitat Valenciana**. Incluye los datos alfanuméricos y geográficos de vías y portales de todos los municipios de la Comunitat Valenciana. El conjunto integra fuentes públicas como Catastro, INE, CartoCiudad y CV05, y mantiene capas diferenciadas de ejes de vías y portales. La aplicación consulta directamente las capas publicadas por el ICV: `Callejero.Calles` y `Callejero.Portales`.

- Ficha oficial del conjunto: https://datos.gob.es/es/catalogo/a10002983-callejero-digital-normalizado-de-la-comunitat-valenciana
- Servicio WFS: https://terramapas.icv.gva.es/0901_Viarias?service=WFS&request=GetCapabilities
- Visor oficial con ambas capas: https://visor.gva.es/visor/?capasids=0901_Viarias;Callejero.Portales,0901_Viarias;Callejero.Calles

## Publicación en GitHub Pages

1. Descomprime `localizador_cv_pwa_v20_root.zip`.
2. Sube **todo el contenido** del ZIP a la raíz del repositorio, sustituyendo los archivos anteriores.
3. Guarda los cambios con `Commit changes`.
4. Comprueba en `Settings > Pages` que se publica `main` desde `/ (root)`.
5. Abre la web por HTTPS. Si había una instalación anterior, actualiza el sitio o reinstala la PWA para renovar la caché.

## Precisión y limitaciones

El umbral de 5 m utiliza el valor de precisión comunicado por el sistema de geolocalización del navegador. Es una estimación, no una garantía de error real inferior a 5 m. La PWA necesita HTTPS y permiso de ubicación. Si el servicio WFS del ICV está temporalmente indisponible o el navegador bloquea la consulta por CORS, la app indicará que la información del Callejero no se ha podido obtener; no sustituirá esos datos por direcciones de la DGC.
