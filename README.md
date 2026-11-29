# Localizador CV V38

## Información del camino
- El apartado «Información del camino» muestra nombre, coordenadas GPS actuales, coordenadas del inicio del tramo conectado y distancia recorrida desde el inicio hasta la proyección GPS sobre el eje.
- Se calcula también la longitud del trazado conectado y el número de entidades cartográficas agrupadas.
- La consulta de Caminos amplía el BBOX al radio de red (12 km), solicita hasta 3000 entidades y, cuando existe `id_vial`, intenta recuperar todos los segmentos mediante un filtro WFS por ese identificador (hasta 10000 entidades).
- Los segmentos solo se reconstruyen cuando comparten el mismo `id_vial`. No se fusionan por nombre, ya que nombres iguales no prueban que sea el mismo camino. Si falta `id_vial`, cada entidad se mantiene independiente.
- Los segmentos se unen por extremos separados hasta 3 metros. Si el mismo id_vial contiene componentes desconectados, se selecciona el componente que contiene la posición y se informa de que no se ha podido reconstruir un trazado único completo.
- La distancia desde la posición al inicio es la longitud acumulada sobre la geometría del componente seleccionado, no la distancia en línea recta.
- No se modifican la clasificación de carreteras/calles ni los cálculos de intersecciones.

## Limitación de cobertura
La consulta de todos los segmentos depende de que el WFS admita `CQL_FILTER`. Si no lo admite, se informa y se muestra el inicio del componente conectado recuperado en el BBOX de 12 km, sin presentarlo como extremo absoluto del camino completo.

## Instalación
Sube el contenido de este ZIP directamente a la raíz del repositorio GitHub Pages sustituyendo los archivos anteriores.
