function normalizeLayerText(value){return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();}
const CONFIG={portalSnapLimitMeters:110,portalToStreetSnapLimitMeters:22,pkMarkerSnapLimitMeters:100};
function normalizedKey(value) {
  return String(value || '').toLocaleLowerCase('es').replace(/[^a-z0-9]/g, '');
}
function getProperty(props, aliases) {
  if (!props) return undefined;
  const wanted = new Set((Array.isArray(aliases) ? aliases : [aliases]).map(normalizedKey));
  for (const [key, value] of Object.entries(props)) {
    if (wanted.has(normalizedKey(key)) && value !== null && value !== undefined && String(value).trim() !== '') return value;
  }
  return undefined;
}
function normVialId(value) {
  if (value === undefined || value === null || String(value).trim() === '') return '';
  const raw = String(value).trim();
  const numeric = Number(raw);
  return Number.isFinite(numeric) ? String(Number(numeric.toFixed(6))) : raw.toLowerCase();
}
function normId(value) {
  return value === undefined || value === null ? '' : String(value).trim().toLowerCase();
}
function normalizeStreetForCompare(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\b(calle|carrer|avenida|avinguda|paseo|passeig|plaza|placa|ronda|travesia|travessia)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}
function lonLatToUtm30(lon, lat) {
  const a = 6378137.0;
  const f = 1 / 298.257222101;
  const k0 = 0.9996;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const phi = lat * Math.PI / 180;
  const lambda = lon * Math.PI / 180;
  const lambda0 = -3 * Math.PI / 180;
  const n = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const t = Math.tan(phi) ** 2;
  const c = ep2 * Math.cos(phi) ** 2;
  const A = Math.cos(phi) * (lambda - lambda0);
  const e4 = e2 * e2;
  const e6 = e4 * e2;
  const M = a * ((1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * phi
    - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * phi)
    + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * phi)
    - (35 * e6 / 3072) * Math.sin(6 * phi));
  const x = 500000 + k0 * n * (A + (1 - t + c) * A ** 3 / 6 + (5 - 18 * t + t ** 2 + 72 * c - 58 * ep2) * A ** 5 / 120);
  const y = k0 * (M + n * Math.tan(phi) * (A ** 2 / 2 + (5 - t + 9 * c + 4 * c ** 2) * A ** 4 / 24 + (61 - 58 * t + t ** 2 + 600 * c - 330 * ep2) * A ** 6 / 720));
  return [x, y];
}
function featureXY(coord) {
  if (!Array.isArray(coord) || coord.length < 2) return null;
  const x = Number(coord[0]);
  const y = Number(coord[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (Math.abs(x) <= 180 && Math.abs(y) <= 90) return lonLatToUtm30(x, y);
  return [x, y];
}
function distance(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }
function projectOnLine(point, coords) {
  let cumulative = 0;
  let best = null;
  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i];
    const b = coords[i + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const len = Math.sqrt(len2);
    if (!len) continue;
    const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / len2));
    const projected = [a[0] + t * dx, a[1] + t * dy];
    const d = distance(point, projected);
    if (!best || d < best.distance) best = { distance: d, point: projected, along: cumulative + t * len, segmentIndex: i, total: null };
    cumulative += len;
  }
  if (best) best.total = cumulative;
  return best;
}
function nearestPath(point, paths) {
  let best = null;
  for (let i = 0; i < paths.length; i++) {
    const projected = projectOnLine(point, paths[i]);
    if (projected && (!best || projected.distance < best.distance)) best = { ...projected, pathIndex: i, path: paths[i] };
  }
  return best;
}
function geometryLineParts(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'LineString') return [geometry.coordinates || []];
  if (geometry.type === 'MultiLineString') return geometry.coordinates || [];
  if (geometry.type === 'GeometryCollection') return (geometry.geometries || []).flatMap(geometryLineParts);
  return [];
}
function mergeConnectedLines(parts, tolerance = 3) {
  const lines = parts.map(part => part.map(featureXY).filter(Boolean)).filter(part => part.length >= 2);
  const paths = [];
  while (lines.length) {
    let current = lines.shift();
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < lines.length; i++) {
        const candidate = lines[i];
        const head = current[0];
        const tail = current[current.length - 1];
        const cHead = candidate[0];
        const cTail = candidate[candidate.length - 1];
        if (distance(tail, cHead) <= tolerance) current = current.concat(candidate.slice(1));
        else if (distance(tail, cTail) <= tolerance) current = current.concat(candidate.slice(0, -1).reverse());
        else if (distance(head, cTail) <= tolerance) current = candidate.slice(0, -1).concat(current);
        else if (distance(head, cHead) <= tolerance) current = candidate.slice(1).reverse().concat(current);
        else continue;
        lines.splice(i, 1);
        changed = true;
        break;
      }
    }
    paths.push(current);
  }
  return paths;
}
function pointFromFeature(feature) {
  const geom = feature && feature.geometry;
  if (!geom) return null;
  if (geom.type === 'Point') return featureXY(geom.coordinates);
  if (geom.type === 'MultiPoint' && geom.coordinates.length) return featureXY(geom.coordinates[0]);
  return null;
}
function numberOrNull(value) {
  if (value === undefined || value === null) return null;
  const str = String(value).trim();
  if (!str) return null;
  // Spanish road notation such as 12+350 is expressed in kilometres.
  const plus = str.match(/(-?\d+)\s*\+\s*(\d{1,3})/);
  if (plus) return Number(plus[1]) + Number(plus[2].padStart(3, '0')) / 1000;
  const cleaned = str.replace(/\s/g, '').replace(',', '.').replace(/[^0-9.+-]/g, '');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}
function callejeroName(props) {
  return getProperty(props, [
    'nombre', 'name', 'nom_via', 'nom_calle', 'via', 'nombre_via', 'nom',
    'nomvia', 'nomvial', 'nom_cas', 'nom_es', 'nom_cast', 'nombre_calle',
    'denominacion', 'denominació', 'toponimo', 'topònim', 'nomb_via',
    'street_name', 'road_name', 'thoroughfarename'
  ]);
}
function callejeroVialId(props) {
  return normVialId(getProperty(props, [
    'id_vial', 'idvial', 'id_via', 'idvia', 'id_calle', 'idcalle',
    'vial_id', 'vialid', 'id_del_vial', 'cod_via', 'codigo_via', 'codi_via',
    'codi_vial', 'cod_vial', 'codigo_calle', 'cod_calle', 'street_id', 'road_id',
    'id_tramo', 'idtramo', 'id_callejero'
  ]));
}
function nearestPortal(features, street, userPoint) {
  const portals = [];
  const streetId = street && street.id ? normVialId(street.id) : '';
  const streetName = street && street.name ? normalizeStreetForCompare(street.name) : '';
  const streetPaths = street && street.paths ? street.paths : (street && street.projection && street.projection.path ? [street.projection.path] : []);
  for (const feature of features) {
    const props = feature.properties || {};
    const xy = pointFromFeature(feature);
    if (!xy) continue;
    // Esta consulta se realiza exclusivamente sobre Callejero.Portales.
    // No reinterpretamos códigos enteros de dtipo_porpk como si fueran
    // códigos de dominio documentados: el modelo publica Portal/Pk, pero no
    // asigna aquí los valores numéricos. La capa consultada ya es Portales.
    const rawType = getProperty(props, [
      'dtipo_porpk', 'tipo_porpk', 'dtipo_porpK', 'dtipo_porpkvial',
      'tipo_portal_pk', 'tipo_portal', 'tipo_elemento', 'tipo'
    ]);
    const type = normalizeLayerText(rawType === undefined ? '' : rawType);
    const portalLabel = getProperty(props, ['Portal_label', 'portal_label']);
    const explicitlyPortal = /(^|\b)(portal|portals|portales)(\b|$)/.test(type) || portalLabel !== undefined;
    // Solo se excluye un PK cuando el propio valor textual lo identifica.
    // No se descartan portales por un código numérico no documentado.
    const explicitlyPk = /(^|\b)(pk|punto kilometrico|punto km)(\b|$)/.test(type);
    if (explicitlyPk) continue;
    const rawNumber = getProperty(props, ['Portal_label', 'portal_label', 'numero', 'number', 'num', 'portal_numero', 'numero_portal']);
    const extension = getProperty(props, ['extension', 'ext', 'letra', 'sufijo']);
    let number = rawNumber === undefined ? null : String(rawNumber).trim();
    if (number === '-997' || number === '-999' || number === '-998') number = null;
    if (number && extension && !number.includes(String(extension))) number = `${number}${String(extension).startsWith('-') ? '' : ' '}${extension}`.trim();
    if (!number && explicitlyPortal) number = 'S/N';
    if (!number) continue;

    const id = callejeroVialId(props);
    const nameValue = callejeroName(props);
    const name = nameValue ? String(nameValue).trim() : '';
    const sameId = Boolean(streetId && id && id === streetId);
    const sameName = Boolean(streetName && name && normalizeStreetForCompare(name) === streetName);
    const streetProjection = streetPaths.length ? nearestPath(xy, streetPaths) : null;
    // Vinculación robusta: primero id_vial, después nombre exacto y, si el
    // identificador no coincide entre las dos capas, proximidad geométrica
    // estricta del punto de portal al eje seleccionado. La proximidad al GPS
    // por sí sola nunca basta para asignar un portal.
    const spatiallyLinked = Boolean(streetProjection
      && streetProjection.distance <= CONFIG.portalToStreetSnapLimitMeters
      && distance(userPoint, xy) <= CONFIG.portalSnapLimitMeters);
    const linkedToStreet = sameId || sameName || spatiallyLinked;
    if (!linkedToStreet) continue;
    portals.push({
      feature, props, xy, id, name, number,
      postalCode: getProperty(props, ['codigo_postal', 'cod_postal', 'codpostal', 'cpostal', 'postal_code', 'postcode', 'cp']) || '',
      municipality: getProperty(props, ['municipio', 'municipi', 'nombre_municipio', 'nom_municipi', 'nom_municipio', 'municipality', 'nommun']) || '',
      distance: distance(userPoint, xy),
      streetAxisDistance: streetProjection ? streetProjection.distance : null,
      sameStreet: Boolean(sameId || sameName || spatiallyLinked),
      linkMethod: sameId ? 'id_vial' : sameName ? 'nombre de vía' : 'coincidencia geométrica con el eje (≤22 m)',
      isPortal: Boolean(explicitlyPortal || (!explicitlyPk && number))
    });
  }
  portals.sort((a, b) => Number(b.sameStreet) - Number(a.sameStreet) || a.distance - b.distance);
  return portals[0] || null;
}

function findNearestPk(features, idVial, userPoint) {
  const matches = [];
  for (const feature of features) {
    const props = feature.properties || {};
    const id = normVialId(getProperty(props, ['id_vial', 'ID_VIAL', 'idvial']));
    if (idVial && id !== idVial) continue;
    const xy = pointFromFeature(feature);
    if (!xy) continue;
    const numRaw = getProperty(props, ['Numero_pk', 'numero_pk', 'numero', 'pk']);
    const num = numberOrNull(numRaw);
    matches.push({ feature, props, xy, distance: distance(userPoint, xy), numberRaw: numRaw, km: num,
      roadName: getProperty(props, ['Carretera', 'carretera', 'nombre', 'name']),
      plate: getProperty(props, ['car_placa', 'placa']) });
  }
  matches.sort((a, b) => a.distance - b.distance);
  return matches;
}
function interpolatePk(pkFeatures, road, userPoint) {
  if (!road || !road.projection || !road.projection.path) return null;
  const path = road.projection.path;
  const projectedMarkers = [];
  for (const feature of pkFeatures) {
    const props = feature.properties || {};
    const id = normVialId(getProperty(props, ['id_vial', 'ID_VIAL', 'idvial']));
    if (road.id && id !== road.id) continue;
    const xy = pointFromFeature(feature);
    if (!xy) continue;
    const proj = projectOnLine(xy, path);
    if (!proj || proj.distance > CONFIG.pkMarkerSnapLimitMeters) continue;
    const raw = getProperty(props, ['Numero_pk', 'numero_pk', 'numero', 'pk']);
    const km = numberOrNull(raw);
    if (km === null) continue;
    projectedMarkers.push({ along: proj.along, km, raw, feature, distance: distance(userPoint, xy), props });
  }
  projectedMarkers.sort((a, b) => a.along - b.along);
  if (projectedMarkers.length < 2) return null;
  const here = road.projection.along;
  let before = null;
  let after = null;
  for (const marker of projectedMarkers) {
    if (marker.along <= here) before = marker;
    if (marker.along >= here && !after) after = marker;
  }
  if (!before || !after || before === after) return null;
  const span = after.along - before.along;
  const kmSpan = Math.abs(after.km - before.km);
  if (span < 1 || span > 12000 || kmSpan > 12) return null;
  const ratio = (here - before.along) / span;
  const km = before.km + ratio * (after.km - before.km);
  return { km, before, after, span };
}

const roadLine=[[500000,4300000],[502000,4300000]];
const road={id:'123',props:{},paths:[roadLine],projection:{...projectOnLine([501000,4300000],roadLine),path:roadLine}};
const pkFeatures=[
 {properties:{id_vial:123.0,Numero_pk:'10+000'},geometry:{type:'Point',coordinates:[500000,4300000]}},
 {properties:{id_vial:'123',Numero_pk:'12+000'},geometry:{type:'Point',coordinates:[502000,4300000]}}
];
const interp=interpolatePk(pkFeatures,road,[501000,4300000]);
if(!interp || Math.abs(interp.km-11)>0.001) throw new Error('PK interpolation test failed: '+JSON.stringify(interp));
const street={id:'123.0',name:'Calle Mayor',projection:{path:roadLine}};
const portals=[
 {properties:{id_vial:999,dtipo_porpk:2,nombre:'',numero:'22',Portal_label:'22'},geometry:{type:'Point',coordinates:[501005,4300001]}},
 {properties:{id_vial:'123.0',dtipo_porpk:1,nombre:'Calle Mayor',numero:'24',extension:'A',Portal_label:'24 A'},geometry:{type:'Point',coordinates:[501010,4300000]}}
];
const portal=nearestPortal(portals,street,[501005,4300000]);
if(!portal || portal.number!=='22' || !portal.sameStreet || !portal.linkMethod.startsWith('coincidencia geométrica con el eje')) throw new Error('Portal association test failed: '+JSON.stringify(portal));
console.log(JSON.stringify({interpolatedPk:interp.km,portalNumber:portal.number,portalId:portal.id}));
