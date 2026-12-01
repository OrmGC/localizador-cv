# Localizador CV V39

## Información del camino: integración híbrida GVA + OpenStreetMap
- GVA sigue siendo la fuente de carreteras, PK, calles, portales, catastro e intersecciones.
- Los candidatos de caminos GVA siguen siendo los únicos que intervienen en el cálculo de intersecciones.
- Se añade una consulta independiente Overpass/OSM (radio 100 m) para vías con etiquetas highway track, path, unclassified, residential, service, living_street, footway, bridleway y cycleway.
- OSM solo enriquece el apartado Información del camino cuando el sistema existente ya ha clasificado el resultado como camino. No modifica la clasificación de carreteras/calles ni las intersecciones.
- Se muestran nombre/referencia, identificador way, inicio de geometría, distancia acumulada desde ese extremo, longitud y número de tramos conectados.
- Solo se unen ways que comparten un nodo extremo y una identidad explícita común (name o ref). No se unen por mera proximidad.
- OSM no suele definir un inicio o sentido oficial para caminos; el extremo indicado es el de la geometría reconstruida.
- Se consultan dos endpoints públicos alternativos. Si fallan, se conserva la información GVA y se muestra el error OSM.
- Atribución: © OpenStreetMap contributors. Datos bajo ODbL.

Los servidores Overpass públicos tienen disponibilidad y límites compartidos; para despliegue con muchos usuarios debe configurarse un proveedor propio/contratado o proxy con caché.

## Publicación
Sube el contenido de este ZIP directamente a la raíz del repositorio GitHub Pages sustituyendo los archivos anteriores.
