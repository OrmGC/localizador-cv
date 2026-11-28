# Localizador CV · V19

PWA adaptable a teléfonos Android, tabletas y ordenadores. Publicación recomendada en GitHub Pages mediante HTTPS.

## Cambios de V19

- **Cabecera introductoria compacta en móviles** (pantallas de hasta 600 px): menos altura, título y descripción reducidos y escudo en una columna independiente. La composición amplia de tabletas y PC se conserva.
- **Acceso al Catastro condicionado a la validación de la posición**: el panel permanece oculto mientras se busca GPS con precisión superior a 5 m.
- El acceso aparece cuando la precisión comunicada es de 5 m o mejor, o inmediatamente después de pulsar **«Aceptar de todos modos»**.
- El botón queda desactivado mientras el servicio de Catastro resuelve la parcela. Se activa cuando llega una referencia catastral válida; si Catastro falla o no encuentra parcela, explica el motivo y no abre una ubicación aproximada.
- La vigilancia GPS mantiene el comportamiento sin límite de tiempo de versiones anteriores y sigue actualizando la posición después de la aceptación manual.
- Manifiestos, recursos versionados y caché del service worker actualizados a V19.

## Publicación en GitHub Pages

1. Descomprime `localizador_cv_pwa_v19_root.zip`.
2. Sube **todo el contenido** del ZIP a la raíz del repositorio, sustituyendo los archivos anteriores.
3. Guarda los cambios con `Commit changes`.
4. Comprueba en `Settings > Pages` que se publica `main` desde `/ (root)`.
5. Abre la web por HTTPS. Si había una instalación anterior, actualiza el sitio o reinstala la PWA para renovar la caché.

## Comportamiento del acceso catastral

- Antes de validar o aceptar una lectura: el panel no se muestra.
- Con precisión GPS de 5 m o mejor: el panel aparece automáticamente.
- Con precisión peor de 5 m: el panel aparece al pulsar «Aceptar de todos modos».
- Mientras Catastro consulta la referencia: el botón se muestra desactivado.
- Con referencia catastral válida: el botón se activa y abre la parcela correspondiente.
- Sin respuesta o sin parcela identificada: se informa del problema y no se presenta una ubicación como exacta.

## Precisión

El umbral de 5 m utiliza el valor de precisión comunicado por el sistema de geolocalización del navegador. Es una estimación del proveedor de ubicación, no una garantía de error real inferior a 5 m. La PWA necesita HTTPS y permiso de ubicación.
