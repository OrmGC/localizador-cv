const fs = require('fs');
const path = require('path');
function normalizeLayerText(value){return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();}
const CONFIG={portalSnapLimitMeters:110,portalToStreetSnapLimitMeters:22,pkMarkerSnapLimitMeters:100};
function normalizedKey(value) {
  return String(value || '').toLocaleLowerCase('es').replace(/[^a-z0-9]/g, '');
}
function getProperty(props, aliases) {
  if (!props) return undefined;
  const entries = new Map();
  for (const [key, value] of Object.entries(props)) {
    const normalized = normalizedKey(key);
    if (!entries.has(normalized) && value !== null && value !== undefined && String(value).trim() !== '') entries.set(normalized, value);
  }
  for (const alias of (Array.isArray(aliases) ? aliases : [aliases])) {
    const value = entries.get(normalizedKey(alias));
    if (value !== undefined) return value;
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

function parseOfficialPkKm(value) {
  if (value === undefined || value === null) return null;
  const raw = String(value).trim().replace(/^PK\s*/i, '');
  if (!raw) return null;
  let parsed = null;
  const plus = raw.match(/^(-?\d+)\s*\+\s*(\d{1,3})(?:[,.]\d+)?$/i);
  if (plus) parsed = Number(plus[1]) + Number(plus[2].padStart(3, '0')) / 1000;
  if (parsed === null) {
    const metres = raw.match(/^(-?\d+(?:[,.]\d+)?)\s*(?:m|metros|metres)$/i);
    if (metres) { const m = Number(metres[1].replace(',', '.')); parsed = Number.isFinite(m) ? m / 1000 : null; }
  }
  if (parsed === null) {
    const cleaned = raw.replace(/\s/g, '').replace(',', '.').replace(/[^0-9.+-]/g, '');
    parsed = Number(cleaned);
    if (!Number.isFinite(parsed)) return null;
    if (/^-?\d+$/.test(cleaned) && Math.abs(parsed) >= 1000) parsed /= 1000;
  }
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 2000 ? parsed : null;
}
const pkFormats = [
  ['12+350', 12.35], ['PK 12+350', 12.35], ['12.350', 12.35],
  ['12,350', 12.35], ['12350', 12.35], ['12350 m', 12.35], ['12.8', 12.8]
];
for (const [raw, expected] of pkFormats) {
  const actual = parseOfficialPkKm(raw);
  if (Math.abs(actual - expected) > 0.000001) throw new Error(`Numero_pk parsing failed for ${raw}: ${actual}`);
}
const markerWithIdentifierFirst={id_pk:'30090007971',Numero_pk:'12+500',id_vial:'123'};
if(getProperty(markerWithIdentifierFirst,['Numero_pk','id_pk'])!=='12+500')throw new Error('PK field priority must prefer Numero_pk over id_pk regardless of WFS property order');
if(parseOfficialPkKm('30090007+971')!==null)throw new Error('A huge id_pk value must never be accepted as a road kilometre');
const safePkFields=roadPkNumberFieldCandidates(['objectid','id_pk','Numero_pk','id_vial']);
if(safePkFields.some(field=>/^id_?pk$/i.test(field))||safePkFields[0]!=='Numero_pk')throw new Error('PK schema discovery must exclude id_pk and prioritize Numero_pk');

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
function firstNonEmptyProperty(...values) { return values.find(value => value !== undefined && value !== null && String(value).trim() !== ''); }
function nearestPortal(features, street, userPoint) {
  // El modelo ICV agrupa Portales y PK en rtcvs_porpkvial. La relación oficial
  // con el eje se establece mediante id_vial; no se asigna un número por mera
  // cercanía ni por coincidencia del nombre de una calle.
  const streetId = street && street.id ? normVialId(street.id) : '';
  if (!streetId) return null;
  const portals = [];
  for (const feature of features) {
    const props = feature.properties || {};
    const id = callejeroVialId(props);
    if (!id || id !== streetId) continue;
    const xy = pointFromFeature(feature);
    if (!xy) continue;

    const rawType = getProperty(props, ['dtipo_porpk', 'tipo_porpk', 'tipo_portal_pk', 'tipo_portal', 'tipo_elemento']);
    const type = normalizeLayerText(rawType === undefined ? '' : rawType);
    const label = getProperty(props, ['Portal_label', 'portal_label']);
    // En el esquema publicado dtipo_porpk distingue Portal de Pk, pero su
    // documento no publica los códigos numéricos del dominio. Por seguridad,
    // un valor numérico solo se acepta como portal si viene acompañado del
    // atributo específico Portal_label. Nunca se interpreta `numero` a secas
    // como número de portal: también puede ser el número de un PK.
    const typeSaysPortal = /(^|\b)(portal|portals|portales)(\b|$)/.test(type);
    const typeSaysPk = /(^|\b)(pk|punto kilometrico|punto km)(\b|$)/.test(type);
    if (typeSaysPk || (!typeSaysPortal && label === undefined)) continue;

    const rawNumber = firstNonEmptyProperty(label,
      typeSaysPortal ? getProperty(props, ['numero', 'number', 'num', 'portal_numero', 'numero_portal']) : undefined);
    let number = rawNumber === undefined ? null : String(rawNumber).trim();
    if (!number || ['-997', '-998', '-999'].includes(number)) continue;
    const extension = getProperty(props, ['extension', 'ext', 'letra', 'sufijo']);
    if (extension && !number.includes(String(extension))) {
      number = `${number}${String(extension).startsWith('-') ? '' : ' '}${extension}`.trim();
    }
    const d = distance(userPoint, xy);
    if (d > CONFIG.portalSnapLimitMeters) continue;
    portals.push({
      feature, props, xy, id, name: callejeroName(props), number,
      postalCode: getProperty(props, ['codigo_postal', 'cod_postal', 'codpostal', 'cpostal', 'postal_code', 'postcode', 'cp']) || '',
      municipality: getProperty(props, ['municipio', 'municipi', 'nombre_municipio', 'nom_municipi', 'nom_municipio', 'municipality', 'nommun']) || '',
      distance: d, streetAxisDistance: null, sameStreet: true,
      linkMethod: 'id_vial exacto', isPortal: true
    });
  }
  portals.sort((a, b) => a.distance - b.distance);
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
if(!portal || portal.number!=='24 A' || !portal.sameStreet || portal.linkMethod!=='id_vial exacto') throw new Error('Portal association test failed: '+JSON.stringify(portal));
console.log(JSON.stringify({interpolatedPk:interp.km,portalNumber:portal.number,portalId:portal.id}));

function streetNamesCompatible(a,b){const norm=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\b(calle|carrer|avenida|avinguda|avda|av\.?|paseo|passeig|plaza|placa|ronda|travesia|travessia|callejon|camino|carretera|ctra|c\.?|cl\.?|pza)\b/g,' ').replace(/\b(de|del|la|las|los|el|d|l)\b/g,' ').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');const x=norm(a),y=norm(b);if(!x||!y)return false;if(x===y||x.includes(y)||y.includes(x))return true;const aa=new Set(x.split(' ').filter(z=>z.length>1)),bb=new Set(y.split(' ').filter(z=>z.length>1));return [...aa].filter(z=>bb.has(z)).length/Math.max(aa.size,bb.size)>=.67;}
if(!streetNamesCompatible('Avenida de las Cortes Valencianas','Avda Cortes Valencianas')) throw new Error('street alias comparison failed');
if(streetNamesCompatible('Calle Mayor','Calle San Juan')) throw new Error('different streets must not match');


// V40: OSM must not feed urban roads/streets into the Camino enrichment.
function isEligibleOsmPathWay(way) {
  const tags = way && way.tags ? way.tags : {};
  const highway = String(tags.highway || '').toLowerCase();
  if (!['track', 'path', 'bridleway', 'footway', 'cycleway'].includes(highway)) return false;
  if (highway === 'footway' && ['sidewalk', 'crossing'].includes(String(tags.footway || '').toLowerCase())) return false;
  if (highway === 'cycleway' && ['lane', 'opposite_lane', 'shared_lane'].includes(String(tags.cycleway || '').toLowerCase())) return false;
  return true;
}
for (const highway of ['residential', 'unclassified', 'service', 'living_street', 'primary', 'secondary']) {
  if (isEligibleOsmPathWay({ tags: { highway } })) throw new Error(`OSM street/road class must be excluded: ${highway}`);
}
for (const highway of ['track', 'path', 'bridleway', 'footway', 'cycleway']) {
  if (!isEligibleOsmPathWay({ tags: { highway } })) throw new Error(`OSM path class should be accepted: ${highway}`);
}
if (isEligibleOsmPathWay({ tags: { highway: 'footway', footway: 'sidewalk' } })) throw new Error('OSM sidewalks must be excluded');
if (isEligibleOsmPathWay({ tags: { highway: 'cycleway', cycleway: 'lane' } })) throw new Error('OSM painted cycle lanes must be excluded');

// V40: same pure portal-source selection rule used by runLookup() in app.js.
function chooseStreetPortalNumber(icvNumber, cartociudadPortal) {
  const hasIcvNumber = icvNumber !== null && icvNumber !== undefined && String(icvNumber).trim() !== '';
  const hasCartoNumber = cartociudadPortal && cartociudadPortal.number !== null
    && cartociudadPortal.number !== undefined && String(cartociudadPortal.number).trim() !== '';
  if (hasIcvNumber) {
    return { number: icvNumber, source: 'Institut Cartogràfic Valencià · Callejero.Portales (id_vial exacto)',
      isIcvPrimary: true, cartociudadNumber: hasCartoNumber ? cartociudadPortal.number : null,
      cartociudadDistance: hasCartoNumber && Number.isFinite(cartociudadPortal.distance) ? cartociudadPortal.distance : null };
  }
  if (hasCartoNumber) return { number: cartociudadPortal.number,
    source: 'CartoCiudad · alternativa al no disponer ICV de un portal asociado', isIcvPrimary: false,
    cartociudadNumber: null, cartociudadDistance: null };
  return { number: null, source: null, isIcvPrimary: false, cartociudadNumber: null, cartociudadDistance: null };
}
const portalPriority = chooseStreetPortalNumber('24 A', { number: '26', distance: 18.5 });
if (portalPriority.number !== '24 A' || !portalPriority.isIcvPrimary || portalPriority.cartociudadNumber !== '26'
  || portalPriority.cartociudadDistance !== 18.5) throw new Error('ICV number must remain primary when present');
const portalFallback = chooseStreetPortalNumber(null, { number: '26', distance: 18.5 });
if (portalFallback.number !== '26' || portalFallback.isIcvPrimary || portalFallback.cartociudadNumber !== null) {
  throw new Error('CartoCiudad fallback must not be mislabeled as an alternative number');
}


// V43 manual search, road PK interpolation and path naming helpers.
function parseSearchPkKm(value) {
  const km = numberOrNull(value);
  if (!Number.isFinite(km) || km < 0) throw new Error('Invalid PK');
  return km;
}
function pointAlongLine(coords, distanceFromStart) {
  if (!Array.isArray(coords) || coords.length < 2 || !Number.isFinite(distanceFromStart) || distanceFromStart < 0) return null;
  let travelled = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i], b = coords[i + 1], length = distance(a, b);
    if (!length) continue;
    if (travelled + length >= distanceFromStart) {
      const ratio = Math.max(0, Math.min(1, (distanceFromStart - travelled) / length));
      return [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio];
    }
    travelled += length;
  }
  if (Math.abs(travelled - distanceFromStart) < 0.01) return coords[coords.length - 1].slice(0, 2);
  return null;
}
if (Math.abs(parseSearchPkKm('12+350') - 12.35) > 1e-9) throw new Error('Manual PK parser failed for km+meters');
if (Math.abs(parseSearchPkKm('2,75') - 2.75) > 1e-9) throw new Error('Manual PK parser failed for decimal comma');
const manualPoint = pointAlongLine([[0, 0], [1000, 0], [1000, 1000]], 1500);
if (!manualPoint || Math.abs(manualPoint[0] - 1000) > 0.001 || Math.abs(manualPoint[1] - 500) > 0.001) throw new Error('Manual PK chainage calculation failed');
if (pointAlongLine([[0, 0], [100, 0]], 101) !== null) throw new Error('Manual PK should fail when beyond the path length');
console.log(JSON.stringify({ manualPkKm: parseSearchPkKm('12+350'), chainagePoint: manualPoint }));

// V49: Google Maps opens the searched coordinate directly, without route guidance.
function buildGoogleMapsLocationUrl(result) {
  if (!result || !Array.isArray(result.point) || result.point.length < 2) throw new Error('No located point');
  const latitude = Number(result.point[1]);
  const longitude = Number(result.point[0]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw new Error('Invalid coordinate');
  const url = new URL('https://www.google.com/maps/search/');
  url.searchParams.set('api', '1');
  url.searchParams.set('query', `${latitude.toFixed(7)},${longitude.toFixed(7)}`);
  return url.toString();
}
const maps = new URL(buildGoogleMapsLocationUrl({ point: [-0.1234567, 39.7654321] }));
if (maps.pathname !== '/maps/search/' || maps.searchParams.get('query') !== '39.7654321,-0.1234567' || maps.searchParams.has('destination') || maps.searchParams.has('travelmode') || maps.searchParams.has('dir_action')) {
  throw new Error('Google Maps must open the exact searched point without starting navigation');
}
console.log(JSON.stringify({ googleMapsQuery: maps.searchParams.get('query'), mode: 'direct map search; no route' }));

// V43: the ICV model documents `nombre`, `clase_cas/clase_val` and `id_vial`.
function normalizeSearchName(value) {
  return normalizeLayerText(value).replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}
function isOfficialPathFeature(feature) {
  const props = feature && feature.properties ? feature.properties : {};
  const classValues = Object.entries(props)
    .filter(([key, value]) => /^clase(?:_|$)/i.test(String(key)) && value !== null && value !== undefined && String(value).trim())
    .map(([, value]) => normalizeSearchName(value));
  const isCaminoClass = classValues.some(value => /^(camino|cami)(?:\s+(?:camino|cami))?$/.test(value));
  const hierarchyValues = Object.entries(props)
    .filter(([key, value]) => /jerarquia/i.test(String(key)) && value !== null && value !== undefined)
    .map(([, value]) => normalizeSearchName(value));
  return isCaminoClass && !hierarchyValues.some(value => /camino vial urbano|cami vial urba/.test(value));
}
function getPathFeatureName(props) {
  for (const alias of ['nombre','nom_actual_catvias','nom_ant_catvias','nombre_camino','nom_camino','nom_cami','name']) {
    const value = getProperty(props, [alias]);
    if (value !== undefined) return String(value).trim();
  }
  return '';
}
if (!isOfficialPathFeature({ properties: { clase_cas: 'Camino' } })) throw new Error('ICV Camino classification not recognized');
if (!isOfficialPathFeature({ properties: { clase_val: 'Camí' } })) throw new Error('ICV Camí classification not recognized');
if (!isOfficialPathFeature({ properties: { clase_cas: 'Camino / Camí' } })) throw new Error('Bilingual Camino/Camí classification not recognized');
if (!isOfficialPathFeature({ properties: { clase_cas: 'Urbano', clase_val: 'Camí' } })) throw new Error('A valid Camino/Camí field must not be hidden by the other language field');
if (isOfficialPathFeature({ properties: { clase_cas: 'Urbano' } })) throw new Error('Urban streets must not be classified as paths');
if (isOfficialPathFeature({ properties: { clase_cas: 'Camino', jerarquia_cas: 'Camino-Vial urbano' } })) throw new Error('Urban path/way hierarchy must be excluded');
if (getPathFeatureName({ nombre: 'Camí del Pla', nom_actual_catvias: 'Otra denominación' }) !== 'Camí del Pla') throw new Error('Generic ICV `nombre` field must be preferred for path names');

function getPkPointMarkers(pkFeatures, idVial) {
  return (pkFeatures || []).map(feature => {
    const props = feature.properties || {};
    const id = normVialId(getProperty(props, ['id_vial','ID_VIAL','idvial']));
    if (idVial && id !== idVial) return null;
    const xy = pointFromFeature(feature);
    const km = parseOfficialPkKm(getProperty(props, ['Numero_pk','numero_pk','numero','pk']));
    if (!xy || km === null) return null;
    return { feature, props, xy, km };
  }).filter(Boolean);
}
// The production routine also emits WGS84 for the map; these tests keep
// the synthetic UTM coordinates so axis assertions can compare them directly.
function utm30ToLonLat(x, y) { return [x, y]; }
function formatPk(km) { const m=Math.round(km*1000); return `PK ${Math.floor(m/1000)}+${String(Math.abs(m%1000)).padStart(3,'0')}`; }
// V47: el eje se reconstruye como grafo topológico, sin concatenar redes ramificadas.
function projectPointToSegment(point, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (!len2) return { point: a.slice(), t: 0, distance: distance(point, a) };
  const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / len2));
  const projected = [a[0] + t * dx, a[1] + t * dy];
  return { point: projected, t, distance: distance(point, projected) };
}

function buildRoadAxisGraph(roadFeatures, endpointTolerance = 8.0) {
  // RedCarreteras puede devolver fragmentos separados por cambios de atributos
  // o cortes administrativos. Reconectamos extremos con tolerancia limitada,
  // continuidad direccional y sin dibujar segmentos rectos artificiales.
  const nodes = [];
  const rawSegments = [];
  const endpoints = [];
  const addNode = xy => {
    const id = nodes.length;
    nodes.push({ id, xy: xy.slice(0, 2), edges: [] });
    return id;
  };
  const setEndpointNode = (endpoint, nodeId) => {
    endpoint.nodeId = nodeId;
    const split = endpoint.incidentSegment.splits.find(item => Math.abs(item.t - endpoint.t) < 1e-8);
    if (split) split.nodeId = nodeId;
    else endpoint.incidentSegment.splits.push({ t: endpoint.t, nodeId });
  };
  const inwardVector = endpoint => {
    const other = endpoint.t === 0 ? endpoint.incidentSegment.bXY : endpoint.incidentSegment.aXY;
    return [other[0] - endpoint.xy[0], other[1] - endpoint.xy[1]];
  };
  const normalizedDot = (a, b) => {
    const la = Math.hypot(a[0], a[1]), lb = Math.hypot(b[0], b[1]);
    return la && lb ? (a[0] * b[0] + a[1] * b[1]) / (la * lb) : 1;
  };
  let partId = 0;
  for (const feature of roadFeatures || []) {
    for (const part of geometryLineParts(feature && feature.geometry)) {
      const coords = (part || []).map(featureXY).filter(Boolean)
        .filter((xy, index, list) => index === 0 || distance(xy, list[index - 1]) > 0.001);
      if (coords.length < 2) { partId++; continue; }
      const ids = coords.map(addNode);
      const partSegments = [];
      for (let index = 0; index < coords.length - 1; index++) {
        const segment = {
          partId, a: ids[index], b: ids[index + 1],
          aXY: coords[index], bXY: coords[index + 1],
          splits: [{ t: 0, nodeId: ids[index] }, { t: 1, nodeId: ids[index + 1] }]
        };
        rawSegments.push(segment);
        partSegments.push(segment);
      }
      endpoints.push({ partId, xy: coords[0], nodeId: ids[0], incidentSegment: partSegments[0], t: 0, matched: false });
      endpoints.push({ partId, xy: coords[coords.length - 1], nodeId: ids[ids.length - 1], incidentSegment: partSegments[partSegments.length - 1], t: 1, matched: false });
      partId++;
    }
  }

  let endpointSnapCount = 0;
  let maxEndpointSnapMeters = 0;
  // Primero se agrupan extremos prácticamente coincidentes (incluidas uniones
  // en T o cruces que el WFS separó en entidades distintas).
  const parent = endpoints.map((_, index) => index);
  const find = value => parent[value] === value ? value : (parent[value] = find(parent[value]));
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[rb] = ra; };
  for (let i = 0; i < endpoints.length; i++) for (let j = i + 1; j < endpoints.length; j++) {
    if (endpoints[i].partId === endpoints[j].partId) continue;
    if (distance(endpoints[i].xy, endpoints[j].xy) <= 2.0) union(i, j);
  }
  const clusters = new Map();
  endpoints.forEach((endpoint, index) => {
    const root = find(index);
    if (!clusters.has(root)) clusters.set(root, []);
    clusters.get(root).push(endpoint);
  });
  for (const cluster of clusters.values()) {
    if (cluster.length < 2) continue;
    const shared = addNode([
      cluster.reduce((sum, item) => sum + item.xy[0], 0) / cluster.length,
      cluster.reduce((sum, item) => sum + item.xy[1], 0) / cluster.length
    ]);
    for (const endpoint of cluster) {
      maxEndpointSnapMeters = Math.max(maxEndpointSnapMeters, distance(endpoint.xy, nodes[shared].xy));
      setEndpointNode(endpoint, shared);
      endpoint.matched = true;
      endpointSnapCount++;
    }
  }

  // Para huecos mayores de 2 m (hasta 8 m) solo se unen pares que se aproximan
  // como continuación de un mismo eje: ambos tramos deben apuntar alejándose
  // del pequeño hueco. Esto evita pegar ejes paralelos por proximidad lateral.
  const endpointPairs = [];
  for (let i = 0; i < endpoints.length; i++) for (let j = i + 1; j < endpoints.length; j++) {
    const first = endpoints[i], second = endpoints[j];
    if (first.matched || second.matched || first.partId === second.partId) continue;
    const dx = second.xy[0] - first.xy[0], dy = second.xy[1] - first.xy[1];
    const gap = Math.hypot(dx, dy);
    if (gap <= 2.0 || gap > endpointTolerance) continue;
    const towardSecond = [dx / gap, dy / gap];
    const towardFirst = [-towardSecond[0], -towardSecond[1]];
    const firstDot = normalizedDot(inwardVector(first), towardSecond);
    const secondDot = normalizedDot(inwardVector(second), towardFirst);
    if (firstDot <= -0.20 && secondDot <= -0.20) endpointPairs.push({ i, j, gap });
  }
  endpointPairs.sort((a, b) => a.gap - b.gap);
  const compatible = new Map();
  for (const pair of endpointPairs) {
    if (!compatible.has(pair.i)) compatible.set(pair.i, []);
    if (!compatible.has(pair.j)) compatible.set(pair.j, []);
    compatible.get(pair.i).push({ other: pair.j, gap: pair.gap });
    compatible.get(pair.j).push({ other: pair.i, gap: pair.gap });
  }
  for (const pair of endpointPairs) {
    const first = endpoints[pair.i], second = endpoints[pair.j];
    if (first.matched || second.matched) continue;
    const nearFirst = (compatible.get(pair.i) || []).sort((a, b) => a.gap - b.gap);
    const nearSecond = (compatible.get(pair.j) || []).sort((a, b) => a.gap - b.gap);
    const firstUnique = nearFirst[0] && nearFirst[0].other === pair.j && (!nearFirst[1] || nearFirst[1].gap - pair.gap > 0.75);
    const secondUnique = nearSecond[0] && nearSecond[0].other === pair.i && (!nearSecond[1] || nearSecond[1].gap - pair.gap > 0.75);
    if (!firstUnique || !secondUnique) continue;
    const shared = addNode([(first.xy[0] + second.xy[0]) / 2, (first.xy[1] + second.xy[1]) / 2]);
    setEndpointNode(first, shared);
    setEndpointNode(second, shared);
    first.matched = second.matched = true;
    endpointSnapCount++;
    maxEndpointSnapMeters = Math.max(maxEndpointSnapMeters, pair.gap / 2);
  }

  // Un extremo también puede acabar en el interior de un tramo adyacente
  // (unión en T). Se usa una tolerancia más estricta y se divide ese tramo en
  // la proyección exacta; nunca se crea una arista recta de unión.
  const interiorTolerance = Math.min(4.0, endpointTolerance);
  for (const endpoint of endpoints) {
    if (endpoint.matched) continue;
    const projections = [];
    for (const segment of rawSegments) {
      if (segment.partId === endpoint.partId) continue;
      const projection = projectPointToSegment(endpoint.xy, segment.aXY, segment.bXY);
      if (projection.t <= 0.001 || projection.t >= 0.999 || projection.distance > interiorTolerance) continue;
      projections.push({ segment, projection });
    }
    projections.sort((a, b) => a.projection.distance - b.projection.distance);
    if (!projections.length) continue;
    const best = projections[0];
    const ambiguous = projections.slice(1).some(item =>
      item.projection.distance <= best.projection.distance + 0.75
      && distance(item.projection.point, best.projection.point) > 0.5
    );
    if (ambiguous) continue;
    const nodeId = addNode(best.projection.point);
    setEndpointNode(endpoint, nodeId);
    best.segment.splits.push({ t: best.projection.t, nodeId });
    endpoint.matched = true;
    endpointSnapCount++;
    maxEndpointSnapMeters = Math.max(maxEndpointSnapMeters, best.projection.distance);
  }

  const segments = [];
  const addEdge = (a, b) => {
    if (a === b) return;
    const aXY = nodes[a].xy, bXY = nodes[b].xy;
    const weight = distance(aXY, bXY);
    if (!Number.isFinite(weight) || weight <= 0.001) return;
    if (nodes[a].edges.some(edge => edge.to === b)) return;
    nodes[a].edges.push({ to: b, weight });
    nodes[b].edges.push({ to: a, weight });
    segments.push({ a, b, aXY, bXY });
  };
  for (const segment of rawSegments) {
    const splits = segment.splits.sort((a, b) => a.t - b.t);
    const ordered = [];
    for (const split of splits) {
      const previous = ordered[ordered.length - 1];
      if (!previous || split.t - previous.t > 1e-7) ordered.push(split);
      else if (previous.nodeId !== split.nodeId) previous.nodeId = split.nodeId;
    }
    for (let index = 0; index < ordered.length - 1; index++) addEdge(ordered[index].nodeId, ordered[index + 1].nodeId);
  }
  return { nodes, segments, connectionTolerance: endpointTolerance, endpointSnapCount, maxEndpointSnapMeters };
}
function addMarkerSnapCandidates(graph, marker, snapLimitMeters = 1.5, maxCandidates = 8) {
  const projections=[];
  for(const roadEdge of graph.segments||[]){
    const projected=projectPointToSegment(marker.xy,roadEdge.aXY,roadEdge.bXY);
    if(projected.distance>snapLimitMeters)continue;
    projections.push({...projected,sourceEdge:roadEdge});
  }
  if(!projections.length)return[];
  projections.sort((a,b)=>a.distance-b.distance);
  const best=projections[0].distance,selected=[];
  for(const projection of projections){
    if(projection.distance>Math.min(snapLimitMeters,best+.2))continue;
    if(selected.some(item=>distance(item.point,projection.point)<=.15))continue;
    const sourceEdge=projection.sourceEdge;if(!sourceEdge)continue;
    const nodeId=graph.nodes.length;graph.nodes.push({id:nodeId,xy:projection.point.slice(),edges:[]});
    const {a,b,aXY,bXY}=sourceEdge;
    const weightA=distance(projection.point,aXY),weightB=distance(projection.point,bXY);
    graph.nodes[nodeId].edges.push({to:a,weight:weightA},{to:b,weight:weightB});
    graph.nodes[a].edges.push({to:nodeId,weight:weightA});graph.nodes[b].edges.push({to:nodeId,weight:weightB});
    selected.push({nodeId,point:projection.point,distance:projection.distance,segment:sourceEdge,t:projection.t});
    if(selected.length>=maxCandidates)break;
  }
  return selected;
}

function connectSnapCandidatesOnSharedSegments(graph, firstCandidates, secondCandidates) {
 let connections=0;
 for(const first of firstCandidates||[])for(const second of secondCandidates||[]){
  if(!first.segment||first.segment!==second.segment||first.nodeId===second.nodeId)continue;
  const weight=distance(first.point,second.point);
  if(!Number.isFinite(weight)||weight<=0.001)continue;
  if(graph.nodes[first.nodeId].edges.some(edge=>edge.to===second.nodeId))continue;
  graph.nodes[first.nodeId].edges.push({to:second.nodeId,weight});
  graph.nodes[second.nodeId].edges.push({to:first.nodeId,weight});
  connections++;
 }
 return connections;
}

function shortestRoadGraphPath(graph, startId, endId) {
  const count = graph.nodes.length;
  const distances = new Array(count).fill(Infinity);
  const previous = new Array(count).fill(-1);
  const visited = new Uint8Array(count);
  const heap = [];
  const push = item => {
    heap.push(item);
    let index = heap.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (heap[parent].distance <= item.distance) break;
      heap[index] = heap[parent]; index = parent;
    }
    heap[index] = item;
  };
  const pop = () => {
    if (!heap.length) return null;
    const first = heap[0], last = heap.pop();
    if (heap.length) {
      let index = 0;
      while (true) {
        let child = index * 2 + 1;
        if (child >= heap.length) break;
        if (child + 1 < heap.length && heap[child + 1].distance < heap[child].distance) child++;
        if (heap[child].distance >= last.distance) break;
        heap[index] = heap[child]; index = child;
      }
      heap[index] = last;
    }
    return first;
  };
  distances[startId] = 0;
  push({ id: startId, distance: 0 });
  while (heap.length) {
    const current = pop();
    if (!current || visited[current.id]) continue;
    if (current.distance > distances[current.id]) continue;
    visited[current.id] = 1;
    if (current.id === endId) break;
    for (const edge of graph.nodes[current.id].edges) {
      const candidate = current.distance + edge.weight;
      if (candidate < distances[edge.to]) {
        distances[edge.to] = candidate;
        previous[edge.to] = current.id;
        push({ id: edge.to, distance: candidate });
      }
    }
  }
  if (!Number.isFinite(distances[endId])) return null;
  const ids = [];
  for (let id = endId; id !== -1; id = previous[id]) {
    ids.push(id);
    if (id === startId) break;
  }
  if (ids[ids.length - 1] !== startId) return null;
  ids.reverse();
  const coordinates = [];
  for (const id of ids) {
    const xy = graph.nodes[id].xy;
    if (!coordinates.length || distance(coordinates[coordinates.length - 1], xy) > 0.001) coordinates.push(xy.slice());
  }
  return { coordinates, length: distances[endId] };
}

function locateRoadPointAtPk(roadFeatures, pkFeatures, idVial, targetKm) {
  // El eje se reconstruye como una red de segmentos. Los cortes de línea por
  // municipio/cambio de atributos no rompen el trazado, y las intersecciones
  // no se recorren de forma arbitraria como ocurría al concatenar líneas.
  const graph = buildRoadAxisGraph(roadFeatures, 8.0);
  const markers = getPkPointMarkers(pkFeatures, idVial || '');
  const exactMarkers = markers.filter(marker => Math.abs(marker.km - targetKm) <= 0.0005);
  const snapLimitMeters = 2.0;
  const results = [];

  if (exactMarkers.length) {
    for (const marker of exactMarkers) {
      const snaps = graph.segments.length ? addMarkerSnapCandidates(graph, marker, snapLimitMeters, 8) : [];
      const nearestSnap = snaps.sort((a,b)=>a.distance-b.distance)[0] || null;
      results.push({
        point: utm30ToLonLat(marker.xy[0], marker.xy[1]),
        xy: marker.xy.slice(),
        method: `Hito oficial exacto ${formatPk(marker.km)}; coordenada original del punto publicado por el ICV`,
        axisErrorMeters: nearestSnap ? nearestSnap.distance : null,
        axisId: marker.id || ''
      });
    }
  } else {
    if (!graph.segments.length) return [];
    // Se evalúan todos los posibles hitos inferior/superior. Elegir solo el
    // PK inmediatamente anterior/siguiente antes de consultar la geometría
    // podía descartar una pareja válida de otra calzada o serie de hitos.
    const lowerKm = markers.filter(marker => marker.km < targetKm - 0.0005).reduce((max, marker) => Math.max(max, marker.km), -Infinity);
    const upperKm = markers.filter(marker => marker.km > targetKm + 0.0005).reduce((min, marker) => Math.min(min, marker.km), Infinity);
    if (!Number.isFinite(lowerKm) || !Number.isFinite(upperKm) || upperKm <= lowerKm) return [];
    const lowerMarkers = markers.filter(marker => Math.abs(marker.km - lowerKm) <= 0.0005);
    const upperMarkers = markers.filter(marker => Math.abs(marker.km - upperKm) <= 0.0005);
    const lowerCandidates = lowerMarkers.flatMap(marker => addMarkerSnapCandidates(graph, marker, snapLimitMeters, 8).map(snap => ({ ...snap, marker })));
    const upperCandidates = upperMarkers.flatMap(marker => addMarkerSnapCandidates(graph, marker, snapLimitMeters, 8).map(snap => ({ ...snap, marker })));
    connectSnapCandidatesOnSharedSegments(graph, lowerCandidates, upperCandidates);
    const expectedMeters = (upperKm - lowerKm) * 1000;
    let best = null;
    for (const lower of lowerCandidates) for (const upper of upperCandidates) {
      if (lower.nodeId === upper.nodeId) continue;
      const path = shortestRoadGraphPath(graph, lower.nodeId, upper.nodeId);
      if (!path || path.length < 1) continue;
      // El PK representa distancia a lo largo del vial. Una ruta alternativa
      // que se desvía por una intersección suele tener una longitud incompatible
      // con la diferencia entre hitos y se descarta.
      const ratioLength = path.length / expectedMeters;
      if (!Number.isFinite(ratioLength) || ratioLength < 0.65 || ratioLength > 1.35) continue;
      const score = Math.abs(path.length - expectedMeters) + (lower.distance + upper.distance) * 20;
      if (!best || score < best.score) best = { path, lower, upper, score };
    }
    if (best) {
      const stationFraction = (targetKm - lowerKm) / (upperKm - lowerKm);
      const xy = pointAlongLine(best.path.coordinates, best.path.length * stationFraction);
      if (xy) {
        const check = projectOnLine(xy, best.path.coordinates);
        if (check && check.distance <= 0.01) results.push({
          point: utm30ToLonLat(xy[0], xy[1]),
          xy: xy.slice(),
          method: `Interpolación por distancia kilométrica sobre el eje conectado de RedCarreteras entre ${formatPk(lowerKm)} y ${formatPk(upperKm)} (ruta de geometría ${best.path.length.toFixed(1)} m; ajuste de hitos ${best.lower.distance.toFixed(2)} m / ${best.upper.distance.toFixed(2)} m)`,
          axisErrorMeters: 0,
          axisId: [best.lower.marker.id, best.upper.marker.id].filter(Boolean).join(' → ')
        });
      }
    }
  }

  const unique = [];
  for (const result of results) {
    if (!unique.some(old => distance(old.xy || lonLatToUtm30(old.point[0], old.point[1]), result.xy || lonLatToUtm30(result.point[0], result.point[1])) <= 1)) unique.push(result);
  }
  return unique;
}

const roadLineV47=[[500000,4300000],[500600,4300120],[501400,4300120],[502000,4300000]];
// El hito de 10 km pertenece a un término y el de 12 km al siguiente.
const splitMunicipalPkFeatures=[
 {properties:{id_vial:'123.0000001',Numero_pk:'10+000'},geometry:{type:'Point',coordinates:[500000,4300000]}},
 {properties:{id_vial:'456',Numero_pk:'12+000'},geometry:{type:'Point',coordinates:[502000,4300000]}}
];
const splitMunicipalRoadFeatures=[
 {properties:{id_vial:'123',clase_cas:'Carretera convencional'},geometry:{type:'LineString',coordinates:[[500000,4300000],[500600,4300120]]}},
 // Segmento intermedio con un tercer id_vial por cambio de atributos/intersección.
 {properties:{id_vial:'789',clase_cas:'Carretera convencional'},geometry:{type:'LineString',coordinates:[[500600,4300120],[501400,4300120]]}},
 {properties:{id_vial:'456',clase_cas:'Carretera convencional'},geometry:{type:'LineString',coordinates:[[501400,4300120],[502000,4300000]]}}
];
const shuffledRoadFeatures=[
 ...splitMunicipalRoadFeatures.slice().reverse().map(feature=>({
   ...feature,
   geometry:{type:'LineString',coordinates:feature.geometry.coordinates.slice().reverse()}
 }))
];
const snapRegressionGraph=buildRoadAxisGraph([{geometry:{type:'LineString',coordinates:[[490000,4300000],[490100,4300000]]}}]);
const snapRegressionCandidates=addMarkerSnapCandidates(snapRegressionGraph,{xy:[490050,4300000],km:1,id:'segment-test'},2,8);
if(snapRegressionCandidates.length!==1||snapRegressionCandidates[0].segment!==snapRegressionGraph.segments[0])throw new Error('V47 addMarkerSnapCandidates must retain projection.segment and never reference an out-of-scope segment variable');
const axisLocated=locateRoadPointAtPk(shuffledRoadFeatures,splitMunicipalPkFeatures,'',11);
if(axisLocated.length!==1)throw new Error('V47 must interpolate between official markers from different municipal id_vial values');
const axisCheck=projectOnLine(axisLocated[0].xy,roadLineV47);
if(!axisCheck||axisCheck.distance>.01)throw new Error('V47 interpolated PK must lie exactly on the continuous road axis');
if(Math.abs(axisLocated[0].xy[1]-4300120)>1)throw new Error('V47 must include the intermediate id_vial segment in the corridor geometry');
const inOrderAxis=locateRoadPointAtPk(splitMunicipalRoadFeatures,splitMunicipalPkFeatures,'',11);
if(inOrderAxis.length!==1||distance(inOrderAxis[0].xy,axisLocated[0].xy)>0.01)throw new Error('V47 route reconstruction must be independent of WFS feature order and line direction');
const roadWithNearbyLine=[
 ...splitMunicipalRoadFeatures,
 {properties:{id_vial:'side-road',clase_cas:'Carretera convencional'},geometry:{type:'LineString',coordinates:[[500000,4300005],[500600,4300125],[501400,4300125],[502000,4300005]]}}
];
const nearbyLineLocated=locateRoadPointAtPk(roadWithNearbyLine,splitMunicipalPkFeatures,'',11);
if(nearbyLineLocated.length!==1||distance(nearbyLineLocated[0].xy,axisLocated[0].xy)>0.01)throw new Error('V47 must prefer the actual axis over a nearby parallel line when the official markers lie on the true axis');
const exactAxis=locateRoadPointAtPk([{geometry:{type:'LineString',coordinates:roadLineV47}}],[
 {properties:{id_vial:'123',Numero_pk:'10+000'},geometry:{type:'Point',coordinates:[500000,4300000.2]}}
],'123',10);
if(exactAxis.length!==1||distance(exactAxis[0].xy,[500000,4300000.2])>.01)throw new Error('V50 exact PK must preserve the official coordinate published in CatalogoViarioCV.PKs');
const exactOfficialNoAxis=locateRoadPointAtPk([], [{properties:{Numero_pk:'12+500'},geometry:{type:'Point',coordinates:[501234,4300567]}}], '', 12.5);
if(exactOfficialNoAxis.length!==1||distance(exactOfficialNoAxis[0].xy,[501234,4300567])>.01)throw new Error('V50 must return an exact official PK marker even if RedCarreteras has no matching line geometry');
const noAxis=locateRoadPointAtPk([],splitMunicipalPkFeatures,'',11);
if(noAxis.length!==0)throw new Error('V47 must not synthesize a road point if the road axis is not returned');
const nearStreetFeatures=splitMunicipalPkFeatures.map(feature=>({...feature,geometry:{type:'Point',coordinates:[feature.geometry.coordinates[0],feature.geometry.coordinates[1]+8]}}));
if(locateRoadPointAtPk(splitMunicipalRoadFeatures,nearStreetFeatures,'',11).length!==0)throw new Error('V47 must reject hitos more than 1.5m from a nearby parallel line');
const gapLines=[
 {geometry:{type:'LineString',coordinates:[[500000,4300000],[501000,4300200]]}},
 {geometry:{type:'LineString',coordinates:[[501009,4300200],[502000,4300000]]}}
];
if(locateRoadPointAtPk(gapLines,splitMunicipalPkFeatures,'',11).length!==0)throw new Error('V52 must not bridge a 9 m gap or fabricate a straight road connection');
const repairableGapLines=[
 {geometry:{type:'LineString',coordinates:[[500000,4300000],[501000,4300200]]}},
 {geometry:{type:'LineString',coordinates:[[501006,4300200],[502000,4300000]]}}
];
const repairedGap=locateRoadPointAtPk(repairableGapLines,splitMunicipalPkFeatures,'',11);
if(repairedGap.length!==1||distance(repairedGap[0].xy,[501000,4300200])>4)throw new Error('V52 must join a 6 m fragmented continuation by snapping endpoints without adding a straight connector');
const endpointToInteriorMarkers=[
 {properties:{Numero_pk:'10+000'},geometry:{type:'Point',coordinates:[510000,4300000]}},
 {properties:{Numero_pk:'11+000'},geometry:{type:'Point',coordinates:[510499,4300500]}}
];
const endpointToInteriorRoad=[
 {geometry:{type:'LineString',coordinates:[[510000,4300000],[510500,4300000]]}},
 {geometry:{type:'LineString',coordinates:[[510499,4300001],[510499,4300500]]}}
];
const endpointToInteriorResult=locateRoadPointAtPk(endpointToInteriorRoad,endpointToInteriorMarkers,'',10.5);
if(endpointToInteriorResult.length!==1||distance(endpointToInteriorResult[0].xy,[510499,4300000])>3)throw new Error('V52 must reconnect a 1 m endpoint-to-interior fragment split at the neighbouring road segment');
if(normVialId('123.0000001')!==normVialId('123'))throw new Error('V47 id_vial numeric normalization failed');
// PK anchors inside the same source LineString must be connected directly
// along that source segment (not via both outer endpoints).
const oneRoadSegment={geometry:{type:'LineString',coordinates:[[600000,4300000],[603000,4300000]]}};
const sameSegmentMarkers=[
 {properties:{Numero_pk:'10+000'},geometry:{type:'Point',coordinates:[600500,4300000]}},
 {properties:{Numero_pk:'12+000'},geometry:{type:'Point',coordinates:[602500,4300000]}}
];
const sameSegmentTarget=locateRoadPointAtPk([oneRoadSegment],sameSegmentMarkers,'',11);
if(sameSegmentTarget.length!==1||distance(sameSegmentTarget[0].xy,[601500,4300000])>.01)throw new Error('V47 must interpolate directly between two PK markers projected on the same road segment');
function normalizeRoadDesignation(value){return normalizeSearchName(value).replace(/\s+/g,'');}
function roadPkFeatureMatchesName(feature,requested){const p=feature.properties||{},q=normalizeRoadDesignation(requested);return Object.entries(p).filter(([key,value])=>['carretera','nombre','name','car_placa','placa','codigo_carretera'].includes(key.toLowerCase())&&value!=null&&String(value).trim()).some(([,value])=>normalizeRoadDesignation(value)===q);}
if(!roadPkFeatureMatchesName({properties:{Carretera:'CV-920'}},'CV 920')||roadPkFeatureMatchesName({properties:{Carretera:'CV-920A'}},'CV-920')||!roadPkFeatureMatchesName({properties:{Carretera:'CV-920A',car_placa:'CV-920'}},'CV-920'))throw new Error('V47 road marker search must match the complete road designation and reject suffix roads');
console.log(JSON.stringify({v47MunicipalSplitInterpolation:axisLocated[0].xy,v46SameSegmentInterpolation:sameSegmentTarget[0].xy,v46ExactMarkerProjection:exactAxis[0].xy,v46NoAxisFallback:noAxis.length,v46FeatureOrderIndependent:true,v46RejectNearbyLine:true,v46RejectUnconnectedSegments:true,v46ExactRoadNameMatching:true}));

function ntvLayerFieldNames(metadata){return new Set((metadata.fields||[]).map(field=>String(field.name||'').toLowerCase()).filter(Boolean));}
function ntvLayerHasRequiredFields(metadata){return [...ntvLayerFieldNames(metadata)].some(field=>/^(texto|texto_normalizado|textos\d+|transcripcion|nombre|name)$/i.test(field));}
if(!ntvLayerHasRequiredFields({fields:[{name:'textos500'},{name:'clave_top'}]}))throw new Error('V48 must discover a line layer whose only descriptive field is textos500');
function ntvLayerScaleRank(name){const match=String(name||'').match(/cv\s*0*(\d+)\s*_?lineal/i);return match?Number(match[1]):999999;}
function ntvLineLayerEntries(serviceMetadata){return (serviceMetadata&&Array.isArray(serviceMetadata.layers)?serviceMetadata.layers:[]).filter(layer=>/lineal/i.test(String(layer.name||''))&&!/(puntual|point|pol[ií]gon|polygon)/i.test(String(layer.name||''))).sort((a,b)=>ntvLayerScaleRank(a.name)-ntvLayerScaleRank(b.name));}
const layerDiscoveryTest=ntvLineLayerEntries({layers:[{id:10,name:'cv250_lineal'},{id:4,name:'cv05_puntual'},{id:2,name:'cv05_lineal'},{id:3,name:'cv10_lineal'},{id:1,name:'grupo_toponimia'}]});
if(layerDiscoveryTest.map(x=>x.id).join(',')!=='2,3,10')throw new Error('V47 must discover local-scale lineal Nomenclator layers, prioritize cv05 and exclude point layers');
// V47: NTV search continues across line layers; explicit Camí names survive
// the published code with or without a suffix.
function ntvFieldNameVariants(value){const raw=String(value||'').replace(/\s+/g,' ').trim();if(!raw)return [];const split=raw.split(/[\n;|]+/).map(x=>x.trim()).filter(Boolean);return [...new Set([raw,...split])];}
function arcgisLineFeatureToGeoJson(feature,index){
 const a=feature&&feature.attributes||{},g=feature&&feature.geometry||{};
 const paths=(g.paths||[]).map(path=>path.map(p=>[Number(p[0]),Number(p[1])]).filter(p=>p.every(Number.isFinite))).filter(path=>path.length>=2);
 if(!paths.length)return null;
 const code=String(a.clave_top||'').trim().toUpperCase(),name=String(a.texto||a.texto_normalizado||a.textos500||a.transcripcion||'').trim();
 if(!name)return null;
 const nameVariants=[...new Set([...ntvFieldNameVariants(a.texto),...ntvFieldNameVariants(a.texto_normalizado),...ntvFieldNameVariants(a.textos500),...ntvFieldNameVariants(a.transcripcion)])];
 return {type:'Feature',id:`icv-ntv-${a.toponimo_id||a.OBJECTID||index}`,properties:{name,nameVariants,clave_top:code,toponimoId:String(a.toponimo_id||'')},geometry:paths.length===1?{type:'LineString',coordinates:paths[0]}:{type:'MultiLineString',coordinates:paths}};
}
function normalizeNtvSearchName(value){return normalizeSearchName(value)
 .replace(/\bcaminos?\b/g,'cami').replace(/\bcamins?\b/g,'cami')
 .replace(/\bpalmeras?\b/g,'palmeres').replace(/\bpinos?\b/g,'pins').replace(/\bcarrilleros?\b/g,'carrillers')
 .replace(/\bde\s+las\b/g,'de les').replace(/\bde\s+los\b/g,'dels').replace(/\ba\s+los\b/g,'als').replace(/\ba\s+las\b/g,'a les')
 .replace(/\s+/g,' ').trim();}
const NTV_GENERIC_TOKENS=new Set(['camino','cami','camin','senda','sender','sendero','assagador','pista','carrerada','cabanera','via','camins','de','del','dels','la','las','les','el','els','los','a','al','als','en']);
function ntvSignificantTokens(value){return normalizeNtvSearchName(value).split(' ').filter(token=>token&&!NTV_GENERIC_TOKENS.has(token));}
function ntvTokenEquivalent(a,b){if(a===b)return true;if(Math.min(a.length,b.length)<4||Math.abs(a.length-b.length)>1)return false;const prev=Array.from({length:b.length+1},(_,i)=>i);for(let i=1;i<=a.length;i++){let diag=prev[0];prev[0]=i;for(let j=1;j<=b.length;j++){const above=prev[j];prev[j]=Math.min(prev[j]+1,prev[j-1]+1,diag+(a[i-1]===b[j-1]?0:1));diag=above;}}return prev[b.length]<=1;}
function ntvSearchNameMatches(actual,requested){const a=normalizeNtvSearchName(actual),q=normalizeNtvSearchName(requested);return Boolean(a&&q&&a===q);}
function ntvSqlSearchVariants(requested){const canonical=normalizeNtvSearchName(requested),tokens=ntvSignificantTokens(requested);return [...new Set([String(requested||'').trim(),canonical,tokens.join(' '),...tokens].filter(Boolean))];}
function ntvLayerScaleRank(name){const m=String(name||'').match(/cv\s*0*(\d+)\s*_?lineal/i);return m?Number(m[1]):999999;}
function ntvPathGroupKey(feature){const p=feature.properties||{};return `${p.sourceLayer||'capa lineal'}|${p.toponimoId||feature.id||normalizeNtvSearchName(p.name||'')}`;}
function preferMostDetailedNtvFeatures(features){const ranks=new Map();for(const f of features){const p=f.properties||{},k=p.toponimoId?`top:${p.toponimoId}`:`feature:${p.sourceLayer||''}:${f.id}`;const r=ntvLayerScaleRank(p.sourceLayer||'');if(!ranks.has(k)||r<ranks.get(k))ranks.set(k,r);}return features.filter(f=>{const p=f.properties||{},k=p.toponimoId?`top:${p.toponimoId}`:`feature:${p.sourceLayer||''}:${f.id}`;return ntvLayerScaleRank(p.sourceLayer||'')===ranks.get(k);});}
function pathChainagePointsFromBothEnds(line,meters){const a=pointAlongLine(line,meters),b=pointAlongLine(line.slice().reverse(),meters),out=[];if(a)out.push({xy:a,direction:'Desde el primer extremo de la geometría publicada'});if(b&&(!a||distance(a,b)>2))out.push({xy:b,direction:'Desde el extremo contrario de la geometría publicada'});return out;}
function ntvFeatureIsPath(feature){
 if(!geometryLineParts(feature&&feature.geometry).length)return false;
 const code=String(feature.properties&&feature.properties.clave_top||'').trim().toUpperCase();
 if(/^(30507[A-Z]?|30508[A-Z]?|30511[A-Z]?|30515[A-Z]?|30516[A-Z]?)$/.test(code))return true;
 const name=normalizeNtvSearchName(feature.properties&&feature.properties.name||'');
 const explicit=/^(cami|senda|assagador|pista|carrerada|cabanera|sender|sendero)\b/.test(name);
 return explicit&&!/^(10202|30401[A-Z]?)$/.test(code);
}
const ntvPath=arcgisLineFeatureToGeoJson({attributes:{OBJECTID:42,toponimo_id:'NTV-42',clave_top:'30507',texto:'Camí del Dos',texto_normalizado:'cami del dos'},geometry:{paths:[[[700000,4300000],[700100,4300010],[700200,4300020]]]}},0);
const ntvPathTextos500=arcgisLineFeatureToGeoJson({attributes:{OBJECTID:50,toponimo_id:'NTV-50',clave_top:'30507',texto:'Camí',texto_normalizado:'cami',textos500:'Camí; Camí del Dos'},geometry:{paths:[[[700000,4300000],[700100,4300010]]]}},8);
if(!ntvPathTextos500.properties.nameVariants.includes('Camí del Dos')||!ntvPathTextos500.properties.nameVariants.some(value=>ntvSearchNameMatches(value,'Camino Del Dos')))throw new Error('V47 must search alternate NTV names stored in textos500');
const ntvPathSuffix=arcgisLineFeatureToGeoJson({attributes:{OBJECTID:43,clave_top:'30507A',texto:'Camí de Prova'},geometry:{paths:[[[700000,4300000],[700100,4300010]]]}},1);
const ntvAssagador=arcgisLineFeatureToGeoJson({attributes:{OBJECTID:44,clave_top:'30508',texto:'Assagador del Dos'},geometry:{paths:[[[700000,4300000],[700100,4300010]]]}},2);
const ntvTrack=arcgisLineFeatureToGeoJson({attributes:{OBJECTID:45,clave_top:'30511',texto:'Pista del Dos'},geometry:{paths:[[[700000,4300000],[700100,4300010]]]}},3);
const ntvStreet=arcgisLineFeatureToGeoJson({attributes:{OBJECTID:46,clave_top:'10202',texto:'Carrer Major'},geometry:{paths:[[[700000,4300000],[700100,4300010]]]}},4);
const ntvExplicitPathUnknownCode=arcgisLineFeatureToGeoJson({attributes:{OBJECTID:49,clave_top:'30503B',texto:'Camí del Dos'},geometry:{paths:[[[700000,4300000],[700100,4300010]]]}},7);
const ntvGR=arcgisLineFeatureToGeoJson({attributes:{OBJECTID:47,clave_top:'30515',texto:'Sender de Prova'},geometry:{paths:[[[700000,4300000],[700100,4300010]]]}},5);
const ntvPR=arcgisLineFeatureToGeoJson({attributes:{OBJECTID:48,clave_top:'30516',texto:'Sender de Prova PR'},geometry:{paths:[[[700000,4300000],[700100,4300010]]]}},6);
if(!ntvFeatureIsPath(ntvPath)||!ntvFeatureIsPath(ntvPathSuffix)||!ntvFeatureIsPath(ntvAssagador)||!ntvFeatureIsPath(ntvTrack)||!ntvFeatureIsPath(ntvGR)||!ntvFeatureIsPath(ntvPR)||!ntvFeatureIsPath(ntvExplicitPathUnknownCode)||ntvFeatureIsPath(ntvStreet))throw new Error('V47 NTV path class validation failed');
if(!ntvSearchNameMatches('Camí del Dos','Camino Del Dos'))throw new Error('V47 must match Spanish Camino to Valencian Camí');
if(!ntvSearchNameMatches('Camí de les Palmeres als Carrillers','Camino de las Palmeras a los Carrilleros'))throw new Error('V48 must normalize articles, plurals and Spanish/Valencian path-name variants for the long Palmeras-Carrilleros route');
if(!ntvSearchNameMatches('Camí dels Pins','Camino de los Pinos'))throw new Error('V48 must match Camino de los Pinos to Camí dels Pins');
if(ntvSearchNameMatches('Camí','Camino de los Pinos'))throw new Error('V48 must not let a generic path label match a specific path name');
if(ntvSearchNameMatches('Camí dels Pins de la Finca','Camino de los Pinos'))throw new Error('V49 must reject a similar path name with extra words');
if(ntvSearchNameMatches('Camí dels Pins del Nord','Camino de los Pinos'))throw new Error('V49 must reject similarly named paths with a different qualifier');
if(!ntvSearchNameMatches('Camí de les Palmeres als Carrillers','Camino de las Palmeras a los Carrilleros'))throw new Error('V49 must preserve exact Spanish/Valencian canonical equivalence');

// Road-code tokens and WFS wildcard query for spaces/hyphens (retained in V50).
function extractRoadDesignationCodes(value){const raw=String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();const codes=[];const re=/(?:^|[^A-Z0-9])([A-Z]{1,5})[\s._/-]*0*(\d{1,5}[A-Z]?)(?=$|[^A-Z0-9])/g;let m;while((m=re.exec(raw)))codes.push(`${m[1]}${m[2]}`);if(!codes.length){const compact=raw.replace(/[^A-Z0-9]/g,'').match(/^([A-Z]{1,5})0*(\d{1,5}[A-Z]?)$/);if(compact)codes.push(`${compact[1]}${compact[2]}`);}return [...new Set(codes)];}
function roadDesignationMatches(actual,requested){const a=normalizeRoadDesignation(actual),q=normalizeRoadDesignation(requested);if(!a||!q)return false;if(a===q)return true;const wanted=extractRoadDesignationCodes(requested);return wanted.length>0&&wanted.some(code=>extractRoadDesignationCodes(actual).includes(code));}
function roadPkSearchPatterns(requested){const text=String(requested||'').trim(),out=[{kind:'literal',value:text}];for(const code of extractRoadDesignationCodes(text)){const m=code.match(/^([A-Z]{1,5})(\d{1,5}[A-Z]?)$/);if(m)out.push({kind:'wildcard',value:`${m[1]}%${m[2]}`});}return out;}
function roadPkNameFieldCandidates(fields=[]){const preferred=['Carretera','car_placa'];return [...new Set([...preferred,...fields.filter(field=>/carretera|placa|codigo.*(?:car|via)|codi.*(?:car|via)|nombre.*(?:car|via)|name.*road/i.test(String(field)))])];}
function roadPkNumberFieldCandidates(fields=[]){const norm=v=>String(v||'').toLowerCase().replace(/[^a-z0-9]/g,'');const preferred=fields.filter(f=>norm(f)==='numeropk');const safe=fields.filter(f=>{const k=norm(f);if(/^(id|objectid|globalid|fid|vialid|idpk|pkid)$/.test(k))return false;return /(?:numero|num|punto|point|kilomet|metre|meter).*pk|pk.*(?:numero|num|metro|metre|meter)/i.test(String(f));});return [...new Set([...preferred,'Numero_pk',...safe])];}
function buildWfsLikePatternFilter(property,pattern,version){const ns=version==='2.0.0'?{p:'fes',uri:'http://www.opengis.net/fes/2.0',tag:'ValueReference'}:{p:'ogc',uri:'http://www.opengis.net/ogc',tag:'PropertyName'};return `<${ns.p}:Filter xmlns:${ns.p}=\"${ns.uri}\"><${ns.p}:PropertyIsLike wildCard=\"%\" singleChar=\"_\" escapeChar=\"!\" matchCase=\"false\"><${ns.p}:${ns.tag}>${property}</${ns.p}:${ns.tag}><${ns.p}:Literal>%${pattern}%</${ns.p}:Literal></${ns.p}:PropertyIsLike></${ns.p}:Filter>`;}
if(!roadDesignationMatches('CV 70','CV-70')||!roadDesignationMatches('CV-70','CV70'))throw new Error('V49 road lookup must accept hyphen/space formatting differences');
if(roadDesignationMatches('CV-700','CV-70')||roadDesignationMatches('CV-70A','CV-70'))throw new Error('V49 road lookup must not confuse CV-70 with CV-700 or CV-70A');
const cv70Patterns=roadPkSearchPatterns('CV-70');
if(!cv70Patterns.some(p=>p.kind==='wildcard'&&p.value==='CV%70'))throw new Error('V49 road lookup must try a flexible CV-70 pattern');
if(!buildWfsLikePatternFilter('Carretera','CV%70','2.0.0').includes('<fes:Literal>%CV%70%</fes:Literal>'))throw new Error('V49 WFS road pattern filter must preserve the wildcard');
if(roadPkNameFieldCandidates(['Carretera','car_placa','id_vial']).join('|')!=='Carretera|car_placa')throw new Error('V49 must prioritize official road-name fields');
if(!roadPkNumberFieldCandidates(['Numero_pk','id_vial']).includes('Numero_pk'))throw new Error('V49 must prioritize the official PK value field');
if(Math.abs(parseSearchPkKm('12,500')-12.5)>1e-9)throw new Error('V49 must parse 12,500 as 12.500 km');
if(Math.abs(parseOfficialPkKm('12,500')-12.5)>1e-9||Math.abs(parseOfficialPkKm('12500')-12.5)>1e-9)throw new Error('V49 must normalize official ICV PK string formats');
const longNameSqlVariants=ntvSqlSearchVariants('Camino de las Palmeras a los Carrilleros');
if(!longNameSqlVariants.includes('palmeres carrillers')||!longNameSqlVariants.includes('palmeres')||!longNameSqlVariants.includes('carrillers'))throw new Error('V48 SQL search must include distinctive tokens of a long path name');
const multiScaleNtv=[
 {id:'same-id',properties:{toponimoId:'TOP-1',sourceLayer:'cv250_lineal',name:'Camí dels Pins'}},
 {id:'same-id',properties:{toponimoId:'TOP-1',sourceLayer:'cv05_lineal',name:'Camí dels Pins'}},
 {id:'same-id-segment-2',properties:{toponimoId:'TOP-1',sourceLayer:'cv05_lineal',name:'Camí dels Pins'}}
];
const preferredNtv=preferMostDetailedNtvFeatures(multiScaleNtv);
if(preferredNtv.length!==2||preferredNtv.some(f=>f.properties.sourceLayer!=='cv05_lineal'))throw new Error('V48 must keep all features from the best-detail scale but never mix cv05 with cv250 for one toponym ID');
if(ntvPathGroupKey({id:'same-id',properties:{toponimoId:'TOP-1',sourceLayer:'cv05_lineal'}})===ntvPathGroupKey({id:'same-id',properties:{toponimoId:'TOP-1',sourceLayer:'cv250_lineal'}}))throw new Error('V48 grouping must separate the same toponym ID across scale layers');
const directionPoints=pathChainagePointsFromBothEnds([[0,0],[1000,0],[3000,0]],500);
if(directionPoints.length!==2||distance(directionPoints[0].xy,[500,0])>.01||distance(directionPoints[1].xy,[2500,0])>.01)throw new Error('V48 must expose chainage from both endpoints where no official PK origin is defined');
if(ntvSearchNameMatches('Camí','Camino Del Dos'))throw new Error('V47 must not accept a generic short label as a full path-name match');
function ntvNameOfFeatureTest(feature,requestedName){const props=feature.properties||{};const names=[props.name,...(Array.isArray(props.nameVariants)?props.nameVariants:[])].filter(Boolean);const matching=names.filter(candidate=>ntvSearchNameMatches(candidate,requestedName));matching.sort((a,b)=>(normalizeNtvSearchName(b)===normalizeNtvSearchName(requestedName)?1:0)-(normalizeNtvSearchName(a)===normalizeNtvSearchName(requestedName)?1:0)||b.length-a.length);return String(matching[0]||props.name||names[0]||'').trim();}
if(ntvNameOfFeatureTest({properties:{name:'Camí',nameVariants:['Camí','cami','Camí del Dos']}},'Camino Del Dos')!=='Camí del Dos')throw new Error('V47 must display the most complete matching path name');
const ntvWhereVariants=['CAMI DEL DOS','DEL DOS','DOS'].flatMap(v=>['texto_normalizado','texto','textos500','transcripcion'].map(field=>`UPPER(${field}) LIKE '%${v}%'`));
const ntvLineEndpoints=[
 'https://carto.icv.gva.es/arcgis/rest/services/nomenclator/toponimia_mayor/FeatureServer/1/query',
 'https://carto.icv.gva.es/arcgis/rest/services/nomenclator/toponimia_mayor/MapServer/1/query',
 'https://carto.icv.gva.es/arcgis/rest/services/nomenclator/wms_toponimia_escalas/MapServer/10/query'
];
if(!ntvLineEndpoints.some(url=>url.includes('wms_toponimia_escalas/MapServer/10/query')))throw new Error('V47 must query the scale-rendered ICV NTV line layer as a fallback');
if(ntvWhereVariants.some(where=>/clave_top\s+IN/i.test(where)))throw new Error('V47 NTV lookup must not filter out unknown code variants before fetching by name');
console.log(JSON.stringify({v47NtvSynonym:'Camino Del Dos → Camí del Dos',ntvAlternateField:'textos500',acceptedNtvCodes:['30507','30507A','30508','30511','30515','30516'],excludedNtvCode:'10202',lineQueryFallback:'wms_toponimia_escalas/MapServer/10'}));

function escapeXmlText(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function wfsFilterNamespace(version) {
  return version === '2.0.0'
    ? { prefix: 'fes', uri: 'http://www.opengis.net/fes/2.0', propertyTag: 'ValueReference' }
    : { prefix: 'ogc', uri: 'http://www.opengis.net/ogc', propertyTag: 'PropertyName' };
}
function buildWfsLikeFilter(property, value, version) {
  const ns = wfsFilterNamespace(version), p = ns.prefix;
  const pattern = String(value || '').trim().replace(/!/g, '!!').replace(/%/g, '!%').replace(/_/g, '!_');
  return `<${p}:Filter xmlns:${p}="${ns.uri}"><${p}:PropertyIsLike wildCard="%" singleChar="_" escapeChar="!" matchCase="false"><${p}:${ns.propertyTag}>${escapeXmlText(property)}</${p}:${ns.propertyTag}><${p}:Literal>%${escapeXmlText(pattern)}%</${p}:Literal></${p}:PropertyIsLike></${p}:Filter>`;
}
function buildWfsEqualFilter(property, value, version) {
  const ns = wfsFilterNamespace(version), p = ns.prefix;
  return `<${p}:Filter xmlns:${p}="${ns.uri}"><${p}:PropertyIsEqualTo matchCase="false"><${p}:${ns.propertyTag}>${escapeXmlText(property)}</${p}:${ns.propertyTag}><${p}:Literal>${escapeXmlText(value)}</${p}:Literal></${p}:PropertyIsEqualTo></${p}:Filter>`;
}
function buildWfsAndFilter(filters, version) {
  const ns = wfsFilterNamespace(version), p = ns.prefix;
  const children = filters.map(filter => {
    const match = String(filter).match(/^<([A-Za-z0-9_]+):Filter[^>]*>([\s\S]*)<\/\1:Filter>$/);
    if (!match) throw new Error('Invalid combined filter');
    return match[2];
  }).join('');
  return `<${p}:Filter xmlns:${p}="${ns.uri}"><${p}:And>${children}</${p}:And></${p}:Filter>`;
}
const likeV2 = buildWfsLikeFilter('Carretera', 'CV-35', '2.0.0');
const likeV11 = buildWfsLikeFilter('nombre', 'Camí', '1.1.0');
const combinedV2 = buildWfsAndFilter([likeV2, buildWfsEqualFilter('clase_cas', 'Camino', '2.0.0')], '2.0.0');
if (!likeV2.includes('fes:ValueReference>Carretera') || !likeV2.includes('fes:Literal>%CV-35%')) throw new Error('WFS 2.0 FES PropertyIsLike filter invalid');
if (!likeV11.includes('ogc:PropertyName>nombre')) throw new Error('WFS 1.1 OGC PropertyIsLike filter invalid');
if (!combinedV2.includes('<fes:And>') || !combinedV2.includes('clase_cas')) throw new Error('WFS combined name+class filter invalid');
console.log(JSON.stringify({
  officialPkStringFormats: pkFormats.map(([raw]) => raw),
  officialPkIdentifierCollision: { selected: getProperty(markerWithIdentifierFirst,['Numero_pk','id_pk']), rejectedHugeValue: parseOfficialPkKm('30090007+971') === null, safeFields: safePkFields },
  officialPathClasses: ['Camino', 'Camí', 'Camino / Camí'],
  excludedClasses: ['Urbano', 'Camino-Vial urbano'],
  wfsFilterVersions: ['2.0.0 FES', '1.1.0 OGC'],
  municipalityLookup: 'ICV.Municipios ArcGIS REST point query'
}));


// V51: CV05ComuRed classifies the physical road surface separately from its
// associated NTV name. Explicit Camino/Camí toponyms must still be found when
// their mapped surface is paved (COM02), but ordinary roads/streets are not paths.
const CV05_PATH_FICHAS_TEST=new Set(['COM03','COM04','COM12','COM14','COM60','COM160','COM162','COM163','COM166','COM80']);
function cv05FeatureNameVariantsTest(props){return Object.entries(props||{}).filter(([key,value])=>/^(texto|texto_normalizado|textos\d+|nombre|name|toponimo|top[oò]nim)$/i.test(key)&&value!=null&&String(value).trim()).flatMap(([,value])=>[String(value).trim()]);}
function cv05FeatureIsPathTest(feature){const p=feature.properties||{},f=String(p.FICHA||'').trim().toUpperCase(),c=String(p.CLAVE_TOP||'').trim().toUpperCase(),names=cv05FeatureNameVariantsTest(p);const explicit=names.some(n=>/^(?:camino|cami|camin|senda|sendero|sender|assagador|pista|carrerada|cabanera)\b/i.test(normalizeNtvSearchName(n)));const topPath=/^(30507[A-Z]?|30508[A-Z]?|30511[A-Z]?|30515[A-Z]?|30516[A-Z]?)$/.test(c);return topPath||CV05_PATH_FICHAS_TEST.has(f)||(['COM02','COM73'].includes(f)&&explicit);}
const cv05CaminoRaso={properties:{FICHA:'COM02',TEXTO:'Camino del Raso',ID_TOPO:'NTV-RASO',CLAVE_TOP:'30507'},geometry:{type:'LineString',coordinates:[[700000,4300000],[700500,4300000]]}};
const cv05PavedRoad={properties:{FICHA:'COM02',TEXTO:'Carretera de Rojales',ID_TOPO:'NTV-ROAD',CLAVE_TOP:'30401'},geometry:{type:'LineString',coordinates:[[700000,4300000],[700500,4300000]]}};
const cv05Senda={properties:{FICHA:'COM04',TEXTO:'Senda del Raso',CLAVE_TOP:'30507'},geometry:{type:'LineString',coordinates:[[700000,4300000],[700500,4300000]]}};
if(!cv05FeatureIsPathTest(cv05CaminoRaso)||!cv05FeatureIsPathTest(cv05Senda)||cv05FeatureIsPathTest(cv05PavedRoad))throw new Error('V50 CV05ComuRed must include explicitly named paved caminos and exclude ordinary paved roads');
function gmlNumberPairsTest(text,dimension=2){const n=Number(dimension)>=2?Number(dimension):2,values=String(text||'').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite),out=[];for(let i=0;i+1<values.length;i+=n)out.push([values[i],values[i+1]]);return out;}
const gml2d=gmlNumberPairsTest('700000 4300000 700100 4300050');
const gml3d=gmlNumberPairsTest('700000 4300000 12 700100 4300050 13',3);
if(gml2d.length!==2||gml2d[1][0]!==700100||gml3d.length!==2||gml3d[1][1]!==4300050)throw new Error('V50 GML parser must correctly read both declared 2D and 3D posList coordinates');
console.log(JSON.stringify({v51Cv05PavedCamino:'accepted by explicit Camino toponym',v51Cv05NormalRoad:'excluded',v51Gml2dCoordinates:gml2d,v51Gml3dCoordinates:gml3d,v51ExactOfficialMarkerWithoutAxis:exactOfficialNoAxis[0].point}));


// V52: Camino del Raso aparece como «Camino El Raso» en el PAM IF municipal
// 2025 de Rojales. Solo se añade esta equivalencia local documentada y se usa
// su punto UTM de referencia para validar la geometría complementaria OSM.
function osmPathNameAliasesTest(name) {
  const raw=String(name||'').trim();
  const aliases=[raw,raw.replace(/^Camino\b/i,'Camí').replace(/^Camins?\b/i,'Camí'),raw.replace(/^Camí\b/i,'Camino')];
  if(/^cami(?:no)? del raso$/i.test(normalizeNtvSearchName(raw)))aliases.push('Camino El Raso','Camí El Raso','Camí del Raso');
  if(/^cami(?:no)? el raso$/i.test(normalizeNtvSearchName(raw)))aliases.push('Camino del Raso','Camí del Raso','Camí El Raso');
  return [...new Set(aliases.map(v=>String(v||'').trim()).filter(Boolean))];
}
function osmNameMatchesRequestedTest(actual,requested){return osmPathNameAliasesTest(requested).some(alias=>ntvSearchNameMatches(actual,alias));}
const rasoAliases=osmPathNameAliasesTest('Camino del Raso');
if(!rasoAliases.includes('Camino El Raso')||!osmNameMatchesRequestedTest('Camino El Raso','Camino del Raso'))throw new Error('V52 must match the municipal variant «Camino El Raso» to the requested «Camino del Raso»');
if(osmNameMatchesRequestedTest('Camino El Raso Norte','Camino del Raso'))throw new Error('V52 must not accept a path with extra name qualifiers');
const officialRasoAnchor=[701967.57,4214976.65];
const rasoNearReference=projectOnLine(officialRasoAnchor,[[701960,4214970],[701980,4214980]]);
const rasoFarReference=projectOnLine(officialRasoAnchor,[[702500,4215200],[702700,4215200]]);
if(!rasoNearReference||rasoNearReference.distance>250||!rasoFarReference||rasoFarReference.distance<=250)throw new Error('V52 Camino El Raso must be cross-checked against the published Rojales municipal reference point');
console.log(JSON.stringify({v52RoadGapRepair:'6 m endpoint snap',v52RoadGapRejected:'9 m / no artificial connector',v52EndpointToInterior:true,v52RasoAlias:rasoAliases,v52RasoOfficialReferenceUTM:officialRasoAnchor}));


// V53: GML Curve may contain multiple LineStringSegment children. Every
// segment must survive conversion; RedCarreteras is 3D in the ICV product.
function inferGmlDimensionV53(text, fallbackDimension = 2) {
  const values = String(text || '').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
  if (values.length < 6) return fallbackDimension;
  const score = dimension => {
    const count = Math.floor(values.length / dimension);
    if (!count) return { ratio: 0, zRatio: 0, count: 0 };
    let valid = 0, validZ = 0;
    for (let i=0;i+1<count*dimension;i+=dimension) {
      const x=values[i], y=values[i+1];
      const plausible=(Math.abs(x)<=180&&Math.abs(y)<=90)||(x>=100000&&x<=900000&&y>=3000000&&y<=5000000);
      if(plausible) valid++;
      if(dimension===3&&Number.isFinite(values[i+2])&&Math.abs(values[i+2])<=15000) validZ++;
    }
    return {ratio:valid/count,zRatio:dimension===3?validZ/count:1,count};
  };
  const two=score(2),three=score(3);
  if(fallbackDimension===3&&three.count>=2&&three.ratio>=.98&&three.zRatio>=.95)return 3;
  if(three.count>=2&&three.ratio>=.98&&three.zRatio>=.95&&two.ratio<.85)return 3;
  if(two.ratio>=.90)return 2;
  return fallbackDimension;
}
function gmlPairsV53(text,dimension){const v=String(text||'').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite),out=[];for(let i=0;i+1<v.length;i+=dimension)out.push([v[i],v[i+1]]);return out;}
const road3dText='701000 4214000 12 701100 4214100 13 701200 4214200 14';
const road2dText='701000 4214000 701100 4214100 701200 4214200';
const detected3d=inferGmlDimensionV53(road3dText,3), detected2d=inferGmlDimensionV53(road2dText,3);
if(detected3d!==3||detected2d!==2)throw new Error('V53 must distinguish 3D and 2D UTM RedCarreteras coordinates when srsDimension is absent');
if(gmlPairsV53(road3dText,detected3d).length!==3||gmlPairsV53(road3dText,detected3d)[1][0]!==701100)throw new Error('V53 must keep X/Y pairs and skip every Z ordinate in 3D GML');
function gmlCurveSegmentsV53(segmentTexts,fallbackDimension=3){return segmentTexts.map(text=>gmlPairsV53(text,inferGmlDimensionV53(text,fallbackDimension))).filter(line=>line.length>=2);}
const curvePartsV53=gmlCurveSegmentsV53([
  '701000 4214000 10 701100 4214100 10',
  '701100 4214100 10 701200 4214200 10',
  '701200 4214200 10 701300 4214300 10'
]);
if(curvePartsV53.length!==3||curvePartsV53[2][1][0]!==701300)throw new Error('V53 GML Curve parser must preserve all LineStringSegment children, not only the first posList');
function v54RasoAnchorApplies(name,municipality=''){const first=String(municipality||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().split(/[,·(]/)[0].trim();const n=String(name||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\bcamino\b/g,'cami').trim();return (!first||first==='rojales')&&['cami del raso','cami el raso'].includes(n);}
if(!v54RasoAnchorApplies('Camino El Raso')||!v54RasoAnchorApplies('Camino El Raso','Rojales, Alicante'))throw new Error('V54 must recognize the Raso anchor without asking for municipality before the search');
const v53Source=fs.readFileSync(require('path').join(__dirname,'app.js'),'utf8');
if(!v53Source.includes('const timeoutMs = 90000') || !v53Source.includes('state.searchAbortController = controller') || !v53Source.includes('linkManualSearchAbort(controller)'))throw new Error('V54 path lookup must have a finite abortable total timeout');
if(!v53Source.includes('gmlTopLevelGeometryChildren')||!v53Source.includes('LineStringSegment'))throw new Error('V53 must process all GML Curve segments');
console.log(JSON.stringify({v53GmlDimension3d:detected3d,v53GmlDimension2d:detected2d,v53CurveSegments:curvePartsV53.length,v55PathLookupTimeoutSeconds:90,v53RojalesAnchorWithProvince:true}));

// V53.1: recognize axis-ordered 2D geographic coordinates near Alicante and
// normalize both latitude/longitude and longitude/latitude to the same UTM30 point.
function isValencianGeographicPairTest(a,b){return (a>=-10&&a<=5&&b>=35&&b<=45)||(a>=35&&a<=45&&b>=-10&&b<=5);}
function inferGmlDimensionV53_1(text,fallbackDimension=2){
  const values=String(text||'').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
  if(values.length<6)return fallbackDimension;
  const pairCount=Math.floor(values.length/2);let geographicPairs=0;
  for(let i=0;i+1<pairCount*2;i+=2)if(isValencianGeographicPairTest(values[i],values[i+1]))geographicPairs++;
  if(geographicPairs/pairCount>=.95)return 2;
  return inferGmlDimensionV53(text,fallbackDimension);
}
function featureXYV53Test(coord){const x=Number(coord[0]),y=Number(coord[1]);if(x>=35&&x<=45&&y>=-10&&y<=5)return lonLatToUtm30(y,x);if(x>=-10&&x<=5&&y>=35&&y<=45)return lonLatToUtm30(x,y);if(Math.abs(x)<=180&&Math.abs(y)<=90)return lonLatToUtm30(x,y);return [x,y];}
const axisOrdered2d='38.079 -0.721 38.080 -0.720 38.081 -0.719';
if(inferGmlDimensionV53_1(axisOrdered2d,3)!==2)throw new Error('V53 must not mistake EPSG axis-ordered 2D coordinates for 3D XYZ');
const xyLonLat=featureXYV53Test([-0.721,38.079]);
const xyLatLon=featureXYV53Test([38.079,-0.721]);
if(distance(xyLonLat,xyLatLon)>0.01)throw new Error('V53 must normalize either geographic axis order to the same UTM30 coordinate');
const v53ActualSource=fs.readFileSync(require('path').join(__dirname,'app.js'),'utf8');
if(!v53ActualSource.includes("String(municipalityFilter || '').split(/[,·(]/)[0]"))throw new Error('V53 must split the municipality suffix before normalization');
if(!v53ActualSource.includes('if (hasOfficialLocalAnchor)') || !v53ActualSource.includes("searchPathPkOsm(name, geometryKm, '', false)") || !v53ActualSource.includes("searchPathPkOsm(name, geometryKm, '', true)"))throw new Error('V55 must preserve the bounded Rojales local OSM fallback inside path search');
if(!v53ActualSource.includes('const timeoutMs = 90000'))throw new Error('V54 must end a path search within a finite 90-second maximum');
console.log(JSON.stringify({v53AxisOrderedGeographic2d:true,v53AxisOrderNormalizationMeters:distance(xyLonLat,xyLatLon),v53RojalesMunicipalitySuffix:true,v53AnchoredOsmFirst:true,v55PathLookupTimeoutSeconds:90}));

const ntvDiscoverySource=v53ActualSource.slice(v53ActualSource.indexOf('async function discoverNtvLineLayers'),v53ActualSource.indexOf('async function discoverNtvPathCodes'));
const ntvQuerySource=v53ActualSource.slice(v53ActualSource.indexOf('async function queryNtvArcgisWhere'),v53ActualSource.indexOf('function preferMostDetailedNtvFeatures'));
if(!ntvDiscoverySource.includes('fetchJsonWithTimeout')||!ntvQuerySource.includes('fetchJsonWithTimeout'))throw new Error('V53 must put timeouts on NTV layer discovery and geometry queries');
if(!v53ActualSource.includes('const searchDeadline = Date.now() + (officialAnchor ? 52000 : 58000)'))throw new Error('V55 must retain longer bounded Overpass deadlines for local and regional path searches');
console.log(JSON.stringify({v53NtvNetworkCallsBounded:true,v55OverpassDeadlineMs:52000,v53CapabilitiesDiscoveryShortCircuit:true}));


// V54: search by path name first, then offer municipal choices only if the
// returned geometry has matches in several independently verified municipalities.
const v54Source=fs.readFileSync(path.join(__dirname,'app.js'),'utf8');
const v54Html=fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
if(v54Html.includes('searchPathMunicipality')||v54Source.includes("$('searchPathMunicipality')"))throw new Error('V54/V60 must not require municipality before searching by path name');
if(!v54Html.includes('pathSearchFields')||!v54Html.includes('searchPathName')||!v54Html.includes('value="path"'))throw new Error('V60 must restore the manual path-search option and fields');
if(!v54Html.includes('value="street"')||!v54Html.includes('id="searchStreetMunicipality"')||!v54Html.includes('id="searchStreetName"')||!v54Html.includes('id="searchStreetNumber"'))throw new Error('V58 manual search must request locality, street name and portal number');
if(!v54Source.includes('routeProvinces') || !v54Source.includes('requireProvinceDisambiguation') || !v54Source.includes('const provinceQuery = normalizeSearchName(provinceFilter)'))throw new Error('V67 must verify the selected province against the full reconstructed route');
if(!v54Source.includes('keepFeaturesNearPkMarkers')||!v54Source.includes('distantIdLinesDiscarded'))throw new Error('V54 road search must exclude remote same-id_vial geometries and expose diagnostics');
if(!v54Source.includes('documented-local-reference')||!v54Source.includes('osmWayNearOfficialReference(way, officialAnchor)'))throw new Error('V54 must add a bounded local Camino El Raso fallback while avoiding unrelated residential ways');
if(!v54Source.includes('La búsqueda se ha detenido al alcanzar su límite de tiempo'))throw new Error('V54 timed searches must cancel outstanding fetches');
console.log(JSON.stringify({v54MunicipalityAfterSearch:true,v54PathSearchAbortable:true,v55TimeoutSeconds:90,v54RoadGeometryDistanceFilter:true,v54RasoLocalAnchorFallback:true}));

// V54: reject same-id_vial geometries located kilometres away from the
// official PK markers before building the local road-axis graph.
function featureDistanceToAnyPointV54(feature, points) {
  const parts = geometryLineParts(feature && feature.geometry)
    .map(part => part.map(featureXY).filter(Boolean))
    .filter(part => part.length >= 2);
  let best = Infinity;
  for (const point of points) for (const part of parts) {
    const projection = projectOnLine(point, part);
    if (projection && projection.distance < best) best = projection.distance;
  }
  return best;
}
const cv70MarkersV54 = [[729490.39,4286065.96],[730399.61,4285849.56]];
const cv70NearLineV54 = {type:'Feature',properties:{id_vial:'610000000028'},geometry:{type:'LineString',coordinates:[[729490.4,4286066],[729800,4286000],[730399.6,4285849.6]]}};
const cv70RemoteLineV54 = {type:'Feature',properties:{id_vial:'610000000028'},geometry:{type:'LineString',coordinates:[[741308,4280000],[750249,4271122]]}};
const nearDistanceV54 = featureDistanceToAnyPointV54(cv70NearLineV54,cv70MarkersV54);
const remoteDistanceV54 = featureDistanceToAnyPointV54(cv70RemoteLineV54,cv70MarkersV54);
if(nearDistanceV54>2||remoteDistanceV54<10000)throw new Error('V54 must keep geometries near CV-70 PK markers and discard remote same-id_vial lines');
if(!v54Source.includes('líneas válidas próximas a los hitos')||!v54Source.includes('geometría descartada más cercana'))throw new Error('V54 road failure diagnostics must report only local line counts and nearest rejected geometry');
console.log(JSON.stringify({v54Cv70NearAxisDistanceMeters:nearDistanceV54,v54Cv70RemoteSameIdDistanceMeters:remoteDistanceV54,v54RemoteGeometryRejected:true}));


// V55: external IGN-CNIG CartoCiudad and INSPIRE fallbacks for road axes and paths.
const v55Source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
if (!v55Source.includes("CARTOCIUDAD_GEOCODER_BASE = 'https://www.cartociudad.es/geocoder/api/geocoder'")) throw new Error('V55 must use the official CartoCiudad REST geocoder');
if (!v55Source.includes('/candidates?') || !v55Source.includes('/find?')) throw new Error('V55 must use CartoCiudad candidates and find to obtain linear geometries');
if (!v55Source.includes('async function searchRoadAxisCartoCiudad') || !v55Source.includes('async function searchRoadAxisInspire')) throw new Error('V55 must include independent road-axis fallbacks');
if (!v55Source.includes('idee:transport:StoredQueries:sequenceByName') || !v55Source.includes('RESOLVEDEPTH: \'1\'')) throw new Error('V55 must query the INSPIRE RoadLink ordered sequence with resolved geometries');
if (!v55Source.includes('async function searchPathPkCartoCiudad')) throw new Error('V55 must query CartoCiudad linear candidates for named paths');
if (!v55Source.includes('const timeoutMs = 90000')) throw new Error('V55 path search global timeout must be 90 seconds');
if (!v55Source.includes('const searchDeadline = Date.now() + (officialAnchor ? 52000 : 58000)')) throw new Error('V55 must bound Overpass search but give local and regional queries sufficient time');
if (!v55Source.includes('snapLimitMetersOverride = 2.0')) throw new Error('V55 must only relax snapping for separately sourced geometry');
if (!v55Source.includes('locateRoadPointAtPk(features, markerFeatures, \'\', targetKm, pkFields, 40)')) throw new Error('V55 CartoCiudad road geometry must be checked against both ICV PK markers at bounded tolerance');
if (!v55Source.includes('async function searchRoadPkInternal') || !v55Source.includes('async function searchRoadPk(name, pkText)') || !v55Source.includes('const timeoutMs = 90000')) throw new Error('V55 road search must have a finite abortable 90-second limit');
if (!v55Source.includes('async function searchRoadAxisOsm')) throw new Error('V55 must include a locally constrained OpenStreetMap road-axis fallback');
if (!v55Source.includes("type: 'carreteras', portal,")) throw new Error('V55 must request an exact PK through CartoCiudad find portal parameter');
if (!v55Source.includes('const rawLng = value.lng ?? value.lon ?? value.longitude;') || !v55Source.includes('parsePointWkt')) throw new Error('V55 CartoCiudad must parse documented lat/lng and WKT point response variants');
if (!v55Source.includes("searchPathPkCartoCiudad(name, geometryKm, '', false)") && !v55Source.includes("searchPathPkCartoCiudad(name, geometryKm, '', true)")) throw new Error('V55/V64 path lookup must retain CartoCiudad alongside Nominatim and Overpass');
if (!v55Source.includes("countrycodes: 'es'")) throw new Error('V55 Nominatim request must use its documented countrycodes filter');
console.log(JSON.stringify({v55CartoCiudadFallback:true,v55CartoCiudadDirectPk:true,v55InspireRoadLinkFallback:true,v55OpenStreetMapRoadAxis:true,v55CartoCiudadPathLookup:true,v55PathTimeoutSeconds:90,v55RoadSnapToleranceMeters:40}));

// Run the actual CartoCiudad point parser against the documented JSON response
// shape (lat/lng) and the GeoJSON/WKT shapes used by find.
const vm = require('vm');
const cartoPointStart = v55Source.indexOf('function cartoCiudadPointFromPayload(payload) {');
const cartoPointEnd = v55Source.indexOf('\nasync function searchRoadPkExactCartoCiudad', cartoPointStart);
if (cartoPointStart < 0 || cartoPointEnd < 0) throw new Error('V55 CartoCiudad point parser not found');
const cartoPointContext = {};
vm.runInNewContext(`${v55Source.slice(cartoPointStart, cartoPointEnd)}; result = cartoCiudadPointFromPayload;`, cartoPointContext);
const parseCartoPoint = cartoPointContext.result;
const jsonPoint = parseCartoPoint({lat:38.1,lng:-0.7});
const wktPoint = parseCartoPoint({geom:'POINT(-0.71 38.08)'});
const geoJsonPoint = parseCartoPoint({type:'FeatureCollection',features:[{type:'Feature',geometry:{type:'Point',coordinates:[-0.72,38.07]}}]});
if (JSON.stringify(jsonPoint)!==JSON.stringify([-0.7,38.1]) || JSON.stringify(wktPoint)!==JSON.stringify([-0.71,38.08]) || JSON.stringify(geoJsonPoint)!==JSON.stringify([-0.72,38.07])) throw new Error('V55 CartoCiudad parser must support lat/lng, WKT POINT and GeoJSON Point responses');
console.log(JSON.stringify({v55CartoCiudadJsonLatLng:true,v55CartoCiudadWktPoint:true,v55CartoCiudadGeoJsonPoint:true}));


// V56: add the IGN-CNIG national "Caminos y sendas" layer and correct its
// native Web Mercator coordinates before checking municipal membership.
const v56Source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
if (!v56Source.includes('https://certiserviciosgis.ign.es/servicios/rest/services/RT/igr_rt_viario/MapServer/7/query')) throw new Error('V56 must query the IGN-CNIG Caminos y sendas layer 7');
for (const field of ['Vial_Nombre','Vial_Nombre_alt','Vial_id','Clase']) if (!v56Source.includes(field)) throw new Error(`V56 must query IGN path field ${field}`);
if (!v56Source.includes("f: 'json'")) throw new Error('V56 must use ArcGIS JSON to retain the response spatialReference');
if (!v56Source.includes('function transportPathCoordinateToUtm30')) throw new Error('V56 must normalize IGN Web Mercator and UTM geometries');
if (!v56Source.includes('function municipalityAtPointIgn')) throw new Error('V56 must have an IGN official municipality boundary fallback');
if (!v56Source.includes('MapServer/15/query')) throw new Error('V56 must query the IGN municipal polygon layer');
if (!v56Source.includes("preferredMunicipality = ''")) throw new Error('V56 must prefer the requested municipality only among spatially intersecting polygons');
if (!v56Source.includes("'El Raso'")) throw new Error('V56 must allow the documented short toponym alias El Raso');
if (!v56Source.includes("searchPathPkIgnTransport(name, geometryKm, provinceFilter, false)")) throw new Error('V56 must include the national IGN path network in the search flow');
if (!v56Source.includes("aliases.push('Camino El Raso', 'Camí El Raso', 'Camí del Raso', 'El Raso')")) throw new Error('V56 must retain the documented Camino El Raso aliases used by the local IGN/OSM search');
console.log(JSON.stringify({v56IgnCaminosLayer7:true,v56DynamicNameToken:true,v56ArcgisJsonSpatialReference:true,v56IgnMunicipalFallback:true,v56RojalesPreferredWhenPolygonMatches:true}));

// Execute the actual V56 coordinate converter against the municipal plan point
// represented in Web Mercator (the native CRS advertised by the IGN layer).
const lonLatStart = v56Source.indexOf('function lonLatToUtm30(lon, lat) {');
const lonLatEnd = v56Source.indexOf('\nfunction utm30ToLonLat', lonLatStart);
const featureXYStart = v56Source.indexOf('function featureXY(coord) {');
const featureXYEnd = v56Source.indexOf('\nfunction getProperty', featureXYStart);
const converterStart = v56Source.indexOf('function transportPathCoordinateToUtm30', featureXYEnd);
const converterEnd = v56Source.indexOf('\nfunction ignPathFeatureToGeoJson', converterStart);
if ([lonLatStart,lonLatEnd,featureXYStart,featureXYEnd,converterStart,converterEnd].some(index => index < 0)) throw new Error('V56 coordinate conversion functions were not found');
const converterContext = {};
vm.runInNewContext(`${v56Source.slice(lonLatStart, lonLatEnd)}\n${v56Source.slice(featureXYStart, featureXYEnd)}\n${v56Source.slice(converterStart, converterEnd)}; result = transportPathCoordinateToUtm30;`, converterContext);
const convertTransportCoordinate = converterContext.result;
const webMercatorRaso = convertTransportCoordinate([-77688.57851457386, 4587908.246464242], {wkid:3857});
const utmRaso = convertTransportCoordinate([701967.57, 4214976.65], {wkid:25830});
if (Math.hypot(webMercatorRaso[0]-701967.57, webMercatorRaso[1]-4214976.65) > 2) throw new Error(`V56 must convert IGN Web Mercator to Rojales UTM anchor, got ${webMercatorRaso}`);
if (Math.hypot(utmRaso[0]-701967.57, utmRaso[1]-4214976.65) > 0.001) throw new Error('V56 must preserve already-normalized UTM coordinates');
console.log(JSON.stringify({v56WebMercatorToUtmAnchorMeters:Math.hypot(webMercatorRaso[0]-701967.57, webMercatorRaso[1]-4214976.65),v56UtmPassThrough:true}));

// V56 parser integration: an ArcGIS REST feature in EPSG:102100 must become
// a valid UTM LineString before it is measured against the Rojales reference.
const ignParserContext = {};
const ignFeatureParserStart = v56Source.indexOf('function ignPathFeatureToGeoJson(');
const ignFeatureParserEnd = v56Source.indexOf('\nasync function queryIgnCaminosLayer', ignFeatureParserStart);
if (ignFeatureParserStart < 0 || ignFeatureParserEnd < 0) throw new Error('V56 IGN ArcGIS feature parser not found');
vm.runInNewContext(`${v56Source.slice(lonLatStart, lonLatEnd)}\n${v56Source.slice(featureXYStart, featureXYEnd)}\n${v56Source.slice(converterStart, converterEnd)}\n${v56Source.slice(ignFeatureParserStart, ignFeatureParserEnd)}; result = ignPathFeatureToGeoJson;`, ignParserContext);
const parseIgnFeature = ignParserContext.result;
const parsedIgn = parseIgnFeature({
  attributes:{OBJECTID:42,Vial_id:'R-42',Vial_Nombre:'El Raso',Clase:'Camino'},
  geometry:{paths:[[[-77688.57851457386,4587908.246464242,12],[-77600,4587950,14]]],spatialReference:{wkid:102100}}
},0,{wkid:3857});
if (!parsedIgn || parsedIgn.geometry.type!=='LineString' || Math.hypot(parsedIgn.geometry.coordinates[0][0]-701967.57,parsedIgn.geometry.coordinates[0][1]-4214976.65)>2) throw new Error('V56 must transform ArcGIS 3D Web Mercator path geometries into UTM correctly');
if (parsedIgn.properties.Vial_Nombre!=='El Raso') throw new Error('V56 must preserve IGN path attributes for toponym matching');
console.log(JSON.stringify({v56ArcgisFeatureGeometryConverted:true,v56IgnPathNamePreserved:true}));

// V57: Camino El Raso is checked against the municipal PAM reference and
// three legally described points on the path (Decreto 36/2010). Every source
// must use all references for matching and for the 500 m chainage candidates.
const v57Source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
for (const token of [
  'function pathReferencePoints(anchor)',
  'function pathLineReferenceProjections(line, anchor)',
  'function bestPathReferenceProjection(line, anchor)',
  'Punto 3 del trazado legal del Camino del Raso',
  'Punto 4 del trazado legal del Camino del Raso',
  'Punto 5 de enlace con el Camino del Raso',
  'Decreto 36/2010',
  'interpretación ED50→ETRS89/UTM30',
  '701035.155, 4213198.979',
  'referenceProjection.withinLimit',
  'referenceMunicipality: variant.referenceMunicipality',
  'const key = normalizeNtvSearchName(name);'
]) {
  if (!v57Source.includes(token)) throw new Error(`V57 missing expected multi-reference path fix: ${token}`);
}
if (!v57Source.includes('pathReferencePoints(officialAnchor).map(reference =>')) throw new Error('V57 Overpass search must cover all documented Camino El Raso references');
if (!v57Source.includes('pathReferencePoints(anchor)')) throw new Error('V57 must expose the full documented reference chain');

const v57NormStart = v57Source.indexOf('function normalizeNtvSearchName(value) {');
const v57NormEnd = v57Source.indexOf('\nconst NTV_GENERIC_TOKENS', v57NormStart);
const v57AnchorStart = v57Source.indexOf('function osmPathOfficialReferenceAnchor(name, municipalityFilter = \'\') {');
const v57AnchorEnd = v57Source.indexOf('\nfunction osmWayNearOfficialReference', v57AnchorStart);
const v57ChainageStart = v57Source.indexOf('function addReferenceChainageCandidates(line, anchor, distanceMeters) {');
const v57ChainageEnd = v57Source.indexOf('\nfunction prioritizePathCandidatesByProvince', v57ChainageStart);
if ([v57NormStart,v57NormEnd,v57AnchorStart,v57AnchorEnd,v57ChainageStart,v57ChainageEnd].some(i => i < 0)) throw new Error('V57 reference helper functions could not be located for unit tests');
function normalizeLayerTextV57(value) { return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); }
function normalizeSearchNameV57(value) { return normalizeLayerTextV57(value).replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' '); }
function polylineLengthV57(coords) { return coords.slice(1).reduce((sum, point, index) => sum + distance(coords[index], point), 0); }
const v57Ctx = {
  normalizeSearchName: normalizeSearchNameV57,
  projectOnLine,
  distance,
  polylineLength: polylineLengthV57,
  pointAlongLine
};
vm.runInNewContext(
  `${v57Source.slice(v57NormStart,v57NormEnd)}\n${v57Source.slice(v57AnchorStart,v57AnchorEnd)}\n${v57Source.slice(v57ChainageStart,v57ChainageEnd)}\nresult={osmPathOfficialReferenceAnchor,pathReferencePoints,pathLineReferenceProjections,bestPathReferenceProjection,addReferenceChainageCandidates};`,
  v57Ctx
);
const v57Helpers = v57Ctx.result;
const v57Anchor = v57Helpers.osmPathOfficialReferenceAnchor('Camino El Raso');
if (!v57Anchor || v57Anchor.municipalityName !== 'Rojales') throw new Error('V57 must preserve the municipal Rojales reference for Camino El Raso');
const v57Refs = v57Helpers.pathReferencePoints(v57Anchor);
if (v57Refs.length !== 7) throw new Error(`V57 should expose the PAM reference plus six coordinate interpretations of the three legal control points, got ${v57Refs.length}`);
const v57GuardamarAnchor = v57Helpers.osmPathOfficialReferenceAnchor('Camino El Raso', 'Guardamar del Segura');
const v57OtherMunicipalityAnchor = v57Helpers.osmPathOfficialReferenceAnchor('Camino El Raso', 'Torrevieja');
if (!v57GuardamarAnchor || v57OtherMunicipalityAnchor) throw new Error('V57 should retain the Raso reference for its documented continuation in Guardamar, but not force it on other homonymous municipalities');
if (!v57Refs.some(item => /ED50→ETRS89/.test(item.label)) || !v57Refs.slice(1).every(item => /Rojales/.test(item.referenceMunicipality || ''))) throw new Error('V57 must include ED50/ETRS89 alternatives and mark the legal Rojales controls');
if (!v57Source.includes("const primaryName = anchor ? 'El Raso'")) throw new Error('V57 Nominatim search must prioritize the documented short name El Raso');
// Synthetic connected line through the documented control points and PAM point.
// This tests matching and chainage behaviour only; it is not represented as a
// real road geometry or as live verification of the IGN service.
const v57SyntheticLine = [
  [701147,4213408], [701463,4213658], [701607,4213727],
  [701967.57,4214976.65], [702600,4215200]
];
const v57Best = v57Helpers.bestPathReferenceProjection(v57SyntheticLine, v57Anchor);
if (!v57Best || !v57Best.withinLimit || v57Best.distance > 0.01) throw new Error('V57 must match the path through a legally documented point even when the primary PAM anchor is not the nearest control');
const v57SyntheticEd50TransformedLine = [
  [701035.155,4213198.979], [701351.156,4213448.976],
  [701495.156,4213517.974], [701967.57,4214976.65], [702600,4215200]
];
const v57BestEd50 = v57Helpers.bestPathReferenceProjection(v57SyntheticEd50TransformedLine, v57Anchor);
if (!v57BestEd50 || !v57BestEd50.withinLimit || v57BestEd50.distance > 0.01) throw new Error('V57 must also match the ED50-transformed interpretation of the legal control points');
if (!v57Source.includes('candidate.referenceMunicipality || (anchor && anchor.municipalityName)')) throw new Error('V64 must preserve documentary locality references without using municipality as a search boundary');
const v57Chainage = v57Helpers.addReferenceChainageCandidates(v57SyntheticLine, v57Anchor, 500);
if (v57Chainage.length < 2) throw new Error(`V57 must derive 500 m candidates from all matching reference points, got ${v57Chainage.length}`);
if (!v57Chainage.some(item => /Punto 3|Punto 4|Punto 5/.test(item.referenceLabel))) throw new Error('V57 chainage must retain legal-decree reference provenance');
console.log(JSON.stringify({v57RojalesAnchor:true,v57ReferencePoints:v57Refs.length,v57LegalControlProjectionMeters:v57Best.distance,v57DocumentedChainageCandidates:v57Chainage.length,v57AliasSegmentGrouping:true}));


// V58/V60: manual street address search remains available; V60 restores manual path-by-PK search.
const v58App = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
const v58Html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
for (const token of ['async function searchStreetAddress(', 'async function searchStreetAddressCartoCiudad(', 'async function searchStreetAddressNominatim(', 'poblacion_filter: municipality', "url.searchParams.set('street', `${number} ${streetName}`)", "url.searchParams.set('city', municipality)", "type: 'street'"]) {
  if (!v58App.includes(token)) throw new Error(`V58 manual street search missing ${token}`);
}
if (!v58Html.includes('value="street"') || !v58Html.includes('Localidad o municipio') || !v58Html.includes('Nombre de la calle') || !v58Html.includes('Número')) {
  throw new Error('V58 street form must ask locality, street name and portal number');
}
if (!v58Html.includes('value="path"') || !v58Html.includes('id="searchPathName"') || v58Html.includes('id="searchPathPk"') || !v58Html.includes('id="pathSearchFields"')) {
  throw new Error('V69 manual path form must request the path name without a PK field');
}
if (!v58App.includes("async function searchPathPk(name, pkText, provinceFilter = '')")) throw new Error('V60 must retain the corrected manual path search engine');
if (!v58App.includes("await searchPathLocation(name)")) throw new Error('V72 must locate a path by name within the fixed Alicante province');
if (v58Html.includes('id="searchPathProvince"') || v58App.includes('pathProvince = path ?')) throw new Error('V72 must remove the province selector because the app is Alicante-only');
if (!v58App.includes('function pathChainagePointFromPublishedStart') || !v58App.includes('candidate.routeMunicipalityNames')) throw new Error('V66 must measure paths from the published start and label homonymous routes with full municipality coverage');
if (!v58App.includes("const isPath = result.type === 'path'")) throw new Error('V60 manual result card must distinguish a path from a road and a street');
if (!v58Html.includes('manualSearchResultValueLabel')) throw new Error('V58 result card must change from PK label to requested portal number for street results');

const v58NormStreetStart = v58App.indexOf('function normalizeStreetForCompare(value) {');
const v58NormStreetEnd = v58App.indexOf('\nfunction streetNamesCompatible', v58NormStreetStart);
const v58NormSearchStart = v58App.indexOf('function normalizeSearchName(value) {');
const v58NormSearchEnd = v58App.indexOf('\nfunction uniqueByCoordinates', v58NormSearchStart);
const v58ManualStart = v58App.indexOf('function manualNormalizePortalNumber(value) {');
const v58ManualEnd = v58App.indexOf('\nfunction manualAddressCandidateResult', v58ManualStart);
if ([v58NormStreetStart,v58NormStreetEnd,v58NormSearchStart,v58NormSearchEnd,v58ManualStart,v58ManualEnd].some(i => i < 0)) throw new Error('V58 street matching helpers could not be located');
const v58Context = { normalizeLayerText, normalizeStreetForCompare: null, normalizeSearchName: null,
  cartoCiudadCandidateType: candidate => String(candidate && (candidate.type || candidate.entityType || candidate.tipo) || '').toLowerCase() };
vm.runInNewContext(
  `${v58App.slice(v58NormStreetStart,v58NormStreetEnd)}\n${v58App.slice(v58NormSearchStart,v58NormSearchEnd)}\n${v58App.slice(v58ManualStart,v58ManualEnd)}\nresult={manualNormalizePortalNumber,manualMunicipalityMatches,manualStreetNameMatches,manualCartoPortalNumber,manualCartoStreetCandidateMatches};`,
  v58Context
);
const v58Street = v58Context.result;
if (v58Street.manualNormalizePortalNumber('N.º 12 A') !== '12A' || v58Street.manualNormalizePortalNumber('12-A') !== '12A') throw new Error('V58 must normalize equivalent address-number formats');
if (!v58Street.manualMunicipalityMatches('Rojales', 'Rojales') || v58Street.manualMunicipalityMatches('Guardamar del Segura', 'Rojales')) throw new Error('V58 must verify the requested municipality exactly');
if (!v58Street.manualStreetNameMatches('CALLE MAYOR', 'Calle Mayor') || !v58Street.manualStreetNameMatches('MAYOR', 'Calle Mayor') || v58Street.manualStreetNameMatches('Calle Menor', 'Calle Mayor')) throw new Error('V58 must match street name variants while rejecting different streets');
const v58Portal = {type:'portal',id:'portal-1',muni:'Rojales',address:'CALLE MAYOR',portalNumber:'12',extension:'A',lat:38.08,lng:-0.72};
if (!v58Street.manualCartoStreetCandidateMatches(v58Portal,'Rojales','Calle Mayor','12 A')) throw new Error('V58 must accept a CartoCiudad portal with exact locality, street and number');
if (v58Street.manualCartoStreetCandidateMatches(v58Portal,'Guardamar del Segura','Calle Mayor','12 A')) throw new Error('V58 must reject the same street/number in a different municipality');
if (v58Street.manualCartoStreetCandidateMatches(v58Portal,'Rojales','Calle Mayor','14')) throw new Error('V58 must reject a different portal number');
const v58StreetEntity = {type:'callejero',id:'street-1',muni:'Rojales',address:'CALLE MAYOR',lat:38.08,lng:-0.72};
if (!v58Street.manualCartoStreetCandidateMatches(v58StreetEntity,'Rojales','Calle Mayor','12')) throw new Error('V58 may resolve a street entity only through its explicit portal-number find operation');
console.log(JSON.stringify({v72ManualPathFields:['path name only; fixed Alicante scope'],v72PathLocationOnly:true,v60PathEngineRetained:true,v58StreetFields:['locality','street','number'],v58ExactAddressMatching:true,v58MunicipalityVerified:true,v58PortalNumberVerified:true,v58CartoCiudadPrimary:true,v58NominatimFallback:true}));

// V59/V60: GPS lookup must obtain ground elevation from the official IGN point process,
// show road/path/street details, and omit cadastral-reference panels from street reports.
const v59App = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
const v59Html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
if (!v59Html.includes('value="road"') || !v59Html.includes('value="path"') || !v59Html.includes('value="street"')) throw new Error('V60 must provide all three manual-search types');
if (!v59Html.includes('Nombre del camino') || !v59Html.includes('id="searchPathName"') || v59Html.includes('id="searchPathPk"')) throw new Error('V69 path form must request the path name and remove its PK field');
if (!v59App.includes("const path = type === 'path'")) throw new Error('V60 manual path handler must distinguish path mode');
if (!v59App.includes("$('pathSearchFields').hidden = !path")) throw new Error('V60 must toggle the path fields');
if (!v59App.includes("(path && !name)")) throw new Error('V72 must validate the path name only, without requiring a province selector');
if (!v59App.includes("await searchPathLocation(name)")) throw new Error('V72 must run Alicante-only name search without a PK or province parameter');
if (!v59App.includes('requestElevation(position);')) throw new Error('V59 runLookup must invoke the terrain elevation query for GPS fixes');
if (!v59App.includes("https://api-processes.idee.es/processes/getElevation/execution?f=json")) throw new Error('V59 must use the official IGN getElevation process');
if (!v59App.includes("Modelo digital del terreno MDT05") || !v59App.includes('malla de 5 m')) throw new Error('V59 must identify MDT05 and its 5m cell size');
if (!v59Html.includes('id="streetMunicipality"') || !v59Html.includes('id="streetName"') || !v59Html.includes('id="streetNumber"')) throw new Error('V59 street geolocation result must show municipality, street and portal number');
if (v59Html.includes('streetCadastreCard') || v59Html.includes('id="streetCadastreCard"')) throw new Error('V59 must remove the cadastral section from street geolocation');
if (v59App.includes('const cadastreRows = match.type === \'street\'')) throw new Error('V59 reports must not append cadastral parcel details to street results');
if (v59App.includes("Dirección General del Catastro · IGN/CNIG MDT05")) throw new Error('V59 report footer must not include Cadastre as a source of street address data');
if (!v59App.includes('PK calculado al metro sobre el eje entre dos hitos oficiales del mismo vial')) throw new Error('V59 must report a metre-level PK calculation from markers of the same road');
if (!v59App.includes('function pathDisplayedName(') || !v59App.includes("return gvaName || 'Camino sin nombre publicado'")) throw new Error('V59 must show a published path name when available and avoid inventing one otherwise');
if (!v59App.includes("value.textContent = `${info.value.toFixed(1)} m`")) throw new Error('V59 must display the elevation returned by the IGN service');
if (!v59App.includes("source.textContent = `${info.source || 'IGN · API-Processes getElevation'}")) throw new Error('V59 must display the elevation service provenance');
if (!v59App.includes('Fuentes: Institut Cartogràfic Valencià · IGN/CNIG MDT05 · CartoCiudad. Coordenadas WGS84.')) throw new Error('V59 report footer must list the actual geospatial sources');
const v59ElevationStart = v59App.indexOf('function firstFiniteNumber(value) {');
const v59ElevationEnd = v59App.indexOf('\nasync function queryOrthometricElevation', v59ElevationStart);
if (v59ElevationStart < 0 || v59ElevationEnd < 0) throw new Error('V59 elevation payload helpers could not be located');
const v59ElevationContext = {};
vm.runInNewContext(`${v59App.slice(v59ElevationStart, v59ElevationEnd)}\nresult=elevationValueFromPayload;`, v59ElevationContext);
const parseV59Elevation = v59ElevationContext.result;
if (parseV59Elevation({values:[123.45]}) !== 123.45) throw new Error('V59 must parse the official getElevation `values` array');
if (parseV59Elevation({outputs:{values:{value:[88.2]}}}) !== 88.2) throw new Error('V59 must parse wrapped getElevation output values');
let v59ErrorRejected = false;
try { parseV59Elevation({error:{message:'No data'}}); } catch (_) { v59ErrorRejected = true; }
if (!v59ErrorRejected) throw new Error('V59 must reject service error payloads instead of treating them as altitude');
console.log(JSON.stringify({v59GpsElevationProcess:'IGN getElevation / MDT05 / 5m',v59ElevationArrayParsing:true,v59ElevationWrappedOutput:true,v59ElevationErrorsRejected:true,v59StreetAddressFields:['municipality','street','portal number'],v59StreetCadastreSectionRemoved:true,v59RoadPk:'metre-level geometric calculation with same-vial official markers',v59PathName:'published name only',v60ManualTypes:['road','path','street']}));

(async () => {
  const queryStart = v59App.indexOf('async function queryOrthometricElevation(position, signal) {');
  const queryEnd = v59App.indexOf('\nfunction displayElevation', queryStart);
  if (queryStart < 0 || queryEnd < 0) throw new Error('V59 IGN elevation query function could not be located');
  let capturedUrl = '';
  let capturedOptions = null;
  const queryContext = {
    IGN_ELEVATION_ENDPOINT: 'https://api-processes.idee.es/processes/getElevation/execution?f=json',
    fetch: async (url, options) => {
      capturedUrl = url;
      capturedOptions = options;
      return { ok: true, status: 200, json: async () => ({ values: [148.6] }) };
    },
    JSON,
    Number,
    Error,
    AbortController
  };
  vm.runInNewContext(`${v59App.slice(v59ElevationStart, v59ElevationEnd)}\n${v59App.slice(queryStart, queryEnd)}\nresult=queryOrthometricElevation;`, queryContext);
  const position = { coords: { longitude: -0.72, latitude: 38.08 } };
  const sampled = await queryContext.result(position, new AbortController().signal);
  if (capturedUrl !== 'https://api-processes.idee.es/processes/getElevation/execution?f=json') throw new Error('V59 must POST to the official IGN point-elevation service');
  if (capturedOptions.method !== 'POST' || capturedOptions.credentials !== 'omit') throw new Error('V59 IGN elevation query must use the documented unauthenticated POST mode');
  const requestBody = JSON.parse(capturedOptions.body);
  const pointFeature = JSON.parse(requestBody.inputs.geom).features[0];
  if (pointFeature.geometry.coordinates[0] !== -0.72 || pointFeature.geometry.coordinates[1] !== 38.08 || requestBody.inputs.crs !== 4326 || requestBody.inputs.formato !== 'geojson') throw new Error('V59 must send the GPS point as WGS84 GeoJSON to IGN');
  if (sampled.status !== 'found' || sampled.value !== 148.6 || !/MDT05/.test(sampled.source)) throw new Error('V59 must return and identify the IGN MDT05 terrain height');
  console.log(JSON.stringify({v59ElevationRequest:'POST IGN getElevation',v59ElevationWgs84Point:true,v59MockAltitudeMetres:sampled.value,v59ElevationProvenance:sampled.source}));
})().catch(error => { console.error(error); process.exitCode = 1; });

// V61: geolocation intersection detection includes roads, paths and streets.
// Junctions are derived from actual intersecting line segments (or an endpoint
// join <=2 m), and the position must lie within a bounded radius of the node.
{
  const v61App = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const v61Start = v61App.indexOf('function segmentCrossAngleDegrees(a, b, c, d) {');
  const v61End = v61App.indexOf('\nasync function lookupLocation(position, strictAccuracy) {', v61Start);
  if (v61Start < 0 || v61End < 0) throw new Error('V61 intersection helpers could not be located');
  const v61Context = {
    Math, Number, String, Array, Map, Set,
    normalizeLayerText: value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(),
    getProperty: (props, aliases) => {
      for (const alias of aliases) if (props && props[alias] !== undefined && props[alias] !== null) return props[alias];
      return undefined;
    },
    normVialId: value => value == null ? '' : String(value),
    distance: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]),
    projectOnLine: (point, coords) => {
      let best = null, cumulative = 0;
      for (let i = 0; i < coords.length - 1; i++) {
        const a = coords[i], b = coords[i + 1], dx = b[0]-a[0], dy = b[1]-a[1];
        const len2 = dx*dx+dy*dy, len = Math.sqrt(len2);
        if (!len) continue;
        const t = Math.max(0, Math.min(1, ((point[0]-a[0])*dx+(point[1]-a[1])*dy)/len2));
        const projected = [a[0]+t*dx,a[1]+t*dy];
        const d = Math.hypot(point[0]-projected[0],point[1]-projected[1]);
        if (!best || d < best.distance) best = {distance:d,point:projected,along:cumulative+t*len,segmentIndex:i,total:null};
        cumulative += len;
      }
      if (best) best.total = cumulative;
      return best;
    },
    nearestPath: (point, paths) => {
      let best = null;
      for (let i=0;i<paths.length;i++) { const p=v61Context.projectOnLine(point,paths[i]); if(p&&(!best||p.distance<best.distance)) best={...p,pathIndex:i,path:paths[i]}; }
      return best;
    },
    featureXY: coord => coord,
    geometryLineParts: geometry => !geometry ? [] : geometry.type==='LineString' ? [geometry.coordinates||[]] : geometry.type==='MultiLineString' ? geometry.coordinates||[] : [],
    mergeConnectedLines: (parts, tolerance=3) => parts.filter(part=>part.length>=2),
    callejeroVialId: props => props && props.id_vial ? String(props.id_vial) : '',
    callejeroName: props => props && props.name || '',
    extractCallejeroAttributes: () => ({municipality:'Rojales',verticalSituation:''}),
    extractViarioAttributes: () => ({verticalSituation:''}),
    fieldName: (features, aliases) => {
      for (const feature of features) for (const alias of aliases) if (feature.properties && feature.properties[alias]) return String(feature.properties[alias]);
      return '';
    },
    getPathFeatureName: props => props && props.name || '',
    interpolatePk: () => null,
    findNearestPk: () => [],
    nearestPortal: (features, street, point) => ({isPortal:true,sameStreet:true,number:'16',distance:8}),
    utm30ToLonLat: (x,y) => [x,y],
    formatPk: km => `${km.toFixed(3)}`
  };
  vm.runInNewContext(`${v61App.slice(v61Start,v61End)}\nresult={segmentIntersectionPoint,buildStreetIntersectionCandidates,buildIntersectionCandidates,intersectionItemText};`, v61Context);
  const h = v61Context.result;
  const roadLine = [[-100,0],[100,0]];
  const pathLine = [[0,-100],[0,100]];
  const streetLine = [[-100,-100],[100,100]];
  const userPoint = [1,1];
  const roads = [{kind:'road',id:'road-1',props:{name:'CV-1'},name:'CV-1',paths:[roadLine],projection:v61Context.nearestPath(userPoint,[roadLine])}];
  const paths = [{kind:'path',id:'path-1',props:{name:'Camí Nou'},name:'Camí Nou',paths:[pathLine],projection:v61Context.nearestPath(userPoint,[pathLine])}];
  const streetFeatures = [{id:'street-1',properties:{id_vial:'street-1',name:'Calle Mayor',municipio:'Rojales'},geometry:{type:'LineString',coordinates:streetLine}}];
  const streets = h.buildStreetIntersectionCandidates(streetFeatures,userPoint);
  if (streets.length !== 1 || streets[0].name !== 'Calle Mayor') throw new Error('V61 must build a street candidate for junction detection');
  const junction = h.buildIntersectionCandidates(roads,paths,streets,[],[],userPoint,5);
  const kinds = junction.map(item=>item.kind).sort();
  if (junction.length !== 3 || kinds.join(',') !== 'path,road,street') throw new Error('V61 must report the road, path and street meeting at one junction');
  const pathItem = junction.find(item=>item.kind==='path');
  if (Math.abs(pathItem.pathChainageFromStart-100)>0.01 || Math.abs(pathItem.pathChainageFromEnd-100)>0.01) throw new Error('V61 path intersection must report distance from both geometric endpoints');
  const streetItem = junction.find(item=>item.kind==='street');
  if (streetItem.streetNumber !== '16' || !h.intersectionItemText(streetItem).some(line=>line.includes('nº 16'))) throw new Error('V61 street intersection must report the nearest portal number with an explicit label');
  const farAway = h.buildIntersectionCandidates(roads,paths,streets,[],[],[100,100],5);
  if (farAway.length) throw new Error('V61 must not report a junction far from the GPS position');
  const parallelRoad = [{kind:'road',id:'road-2',props:{name:'CV-2'},name:'CV-2',paths:[[[-100,3],[100,3]]],projection:v61Context.nearestPath(userPoint,[[[-100,3],[100,3]]])}];
  const nearParallel = h.buildIntersectionCandidates(parallelRoad,[],[],[],[],userPoint,5);
  if (nearParallel.length) throw new Error('V61 must not misclassify parallel nearby roads as an intersection');
  const gradeSeparated = h.segmentIntersectionPoint([-100,0,0],[100,0,0],[0,-100,9],[0,100,9]);
  if (gradeSeparated) throw new Error('V61 must reject a 3D overpass/underpass crossing with different elevations');
  const endpointJoin = h.segmentIntersectionPoint([0,0],[100,0],[101.5,0],[101.5,100]);
  if (!endpointJoin || endpointJoin.method !== 'union-de-extremos-ajustada') throw new Error('V61 must accept a cartographic endpoint join within 2 m');
  const v61Html = fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
  if (!v61Html.includes('Intersección de carreteras, caminos y calles')) throw new Error('V61 intersection card must mention streets as well as roads and paths');
  console.log(JSON.stringify({v61IntersectionKinds:kinds,v61StreetPortal:'16',v61PathChainageFromBothEnds:true,v61RejectsDistantCrossings:true,v61RejectsParallelLines:true,v61RejectsGradeSeparatedCrossing:true,v61EndpointJoinToleranceMeters:2}));
}

// V61: the road PK reported at a junction is interpolated at the geometry's
// exact crossing point, not at an unrelated nearest point on the GPS side.
{
  const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const pkStart = source.indexOf('function interpolatePk(pkFeatures, road, userPoint) {');
  const pkEnd = source.indexOf('\nfunction callejeroName', pkStart);
  if (pkStart < 0 || pkEnd < 0) throw new Error('V61 PK interpolation helper could not be located');
  const context = {
    Math, Number, String,
    CONFIG: { pkMarkerSnapLimitMeters: 100 },
    normVialId: value => value == null ? '' : String(value),
    getProperty: (props, aliases) => {
      for (const alias of aliases) if (props && props[alias] !== undefined) return props[alias];
      return undefined;
    },
    pointFromFeature: feature => feature && feature.geometry && feature.geometry.type === 'Point' ? feature.geometry.coordinates : null,
    parseOfficialPkKm: value => Number(value),
    distance: (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]),
    projectOnLine: (point, coords) => {
      let best=null,cumulative=0;
      for(let i=0;i<coords.length-1;i++){
        const a=coords[i],b=coords[i+1],dx=b[0]-a[0],dy=b[1]-a[1],len2=dx*dx+dy*dy,len=Math.sqrt(len2);
        if(!len)continue;
        const t=Math.max(0,Math.min(1,((point[0]-a[0])*dx+(point[1]-a[1])*dy)/len2));
        const p=[a[0]+t*dx,a[1]+t*dy],d=Math.hypot(point[0]-p[0],point[1]-p[1]);
        if(!best||d<best.distance)best={distance:d,point:p,along:cumulative+t*len};
        cumulative+=len;
      }
      return best;
    }
  };
  vm.runInNewContext(`${source.slice(pkStart,pkEnd)}\nresult=interpolatePk;`,context);
  const line=[[0,0],[1000,0]];
  const road={id:'road-7',projection:{path:line,along:500}};
  const markers=[
    {properties:{id_vial:'road-7',Numero_pk:'0'},geometry:{type:'Point',coordinates:[0,0]}},
    {properties:{id_vial:'road-7',Numero_pk:'1'},geometry:{type:'Point',coordinates:[1000,0]}}
  ];
  const pk=context.result(markers,road,[500,0]);
  if(!pk||Math.abs(pk.km-.5)>1e-9)throw new Error('V61 must interpolate PK 0+500 at the actual intersection coordinate');
  const atEnd=context.result(markers,{id:'road-7',projection:{path:line,along:1004,distance:0}},[1004,0]);
  if(!atEnd||!atEnd.exactMarker||Math.abs(atEnd.km-1)>1e-9)throw new Error('V62 must return the official PK marker when GPS is within 8 m of a road-axis endpoint');
  console.log(JSON.stringify({v61IntersectionRoadPkAtNode:pk.km,expectedPk:0.5,v62NearEndpointOfficialMarker:atEnd.km,markerGpsDistance:atEnd.markerDistance}));
}


// V62: CV road designation fields, including designacion, can establish a road
// even when hierarchy/class metadata is incomplete.
{
  const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const start = source.indexOf('function catalogSegmentClass(props) {');
  const end = source.indexOf('\nfunction projectFeatureLines', start);
  if (start < 0 || end < 0) throw new Error('V62 road classification helper not found');
  const context = {
    normalizeLayerText: value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(),
    getProperty: (props, aliases) => {
      const wanted = new Set(aliases.map(value => String(value).toLowerCase().replace(/[^a-z0-9]/g, '')));
      for (const [key, value] of Object.entries(props || {})) {
        if (wanted.has(String(key).toLowerCase().replace(/[^a-z0-9]/g, '')) && value != null && String(value).trim()) return value;
      }
      return undefined;
    },
    extractRoadDesignationCodes: value => {
      const match = String(value || '').toUpperCase().match(/\b([A-Z]{1,5})[\s._/-]*0*(\d{1,5}[A-Z]?)\b/);
      return match ? [`${match[1]}${match[2]}`] : [];
    }
  };
  vm.runInNewContext(`${source.slice(start, end)}\nresult=catalogSegmentClass;`, context);
  const road = context.result({ designacion: 'CV-905' });
  if (road.kind !== 'road') throw new Error('V62 must classify a published CV road designation as a road');
  const urban = context.result({ designacion: 'CV-905', clase_cas: 'Urbano' });
  if (urban.kind !== 'street') throw new Error('V62 must not override explicit urban classification with a road code');
  const genericName = context.result({ carretera: 'Avenida Principal' });
  if (genericName.kind === 'road') throw new Error('V62 must not classify a generic carretera/name field as a numbered road');
  console.log(JSON.stringify({v62Cv905DesignationClass:road.kind,v62UrbanClassPriority:urban.kind,v62GenericNameNotRoad:genericName.kind}));
}

// V62: connected road fragments sharing id_vial are kept together when
// hierarchy/class labels differ between WFS features.
{
  const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const start = source.indexOf('function roadCandidates(features, userPoint) {');
  const end = source.indexOf('\nfunction findNearestPk', start);
  if (start < 0 || end < 0) throw new Error('V62 road candidate helper not found');
  const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
  const projectOnLine = (point, coords) => {
    let best=null,cumulative=0;
    for(let i=0;i<coords.length-1;i++){
      const a=coords[i],b=coords[i+1],dx=b[0]-a[0],dy=b[1]-a[1],len2=dx*dx+dy*dy,len=Math.sqrt(len2);
      if(!len)continue;
      const t=Math.max(0,Math.min(1,((point[0]-a[0])*dx+(point[1]-a[1])*dy)/len2));
      const projected=[a[0]+t*dx,a[1]+t*dy],d=distance(point,projected);
      if(!best||d<best.distance)best={distance:d,point:projected,along:cumulative+t*len,segmentIndex:i,total:null};
      cumulative+=len;
    }
    if(best)best.total=cumulative;
    return best;
  };
  const nearestPath = (point, paths) => {
    let best=null;
    for(let i=0;i<paths.length;i++){
      const projected=projectOnLine(point,paths[i]);
      if(projected&&(!best||projected.distance<best.distance))best={...projected,pathIndex:i,path:paths[i]};
    }
    return best;
  };
  const mergeConnectedLines = (parts,tolerance=3) => {
    const lines=parts.map(part=>part.slice()).filter(part=>part.length>=2);
    const out=[];
    while(lines.length){
      let current=lines.shift(),changed=true;
      while(changed){
        changed=false;
        for(let i=0;i<lines.length;i++){
          const candidate=lines[i];
          if(distance(current[current.length-1],candidate[0])<=tolerance){
            current=current.concat(candidate.slice(1));lines.splice(i,1);changed=true;break;
          }
          if(distance(current[0],candidate[candidate.length-1])<=tolerance){
            current=candidate.slice(0,-1).concat(current);lines.splice(i,1);changed=true;break;
          }
        }
      }
      out.push(current);
    }
    return out;
  };
  const context = {
    Map, Math, Number, String,
    normVialId: value => value == null ? '' : String(value).trim(),
    getProperty: (props, aliases) => {
      const wanted=new Set(aliases.map(value=>String(value).toLowerCase().replace(/[^a-z0-9]/g,'')));
      for(const [key,value] of Object.entries(props||{})){
        if(wanted.has(String(key).toLowerCase().replace(/[^a-z0-9]/g,''))&&value!=null&&String(value).trim())return value;
      }
      return undefined;
    },
    catalogSegmentClass: props => ({
      kind:'road', hierarchy:String(props.jerarquia_cas||''), physicalClass:String(props.clase_cas||''),
      vialType:String(props.dtipovial||'')
    }),
    projectFeatureLines: (feature,point) => {
      const paths=[feature.geometry.coordinates];
      const projection=nearestPath(point,paths);
      return projection?{paths,projection}:null;
    },
    geometryLineParts: geometry => geometry&&geometry.type==='LineString'?[geometry.coordinates]:[],
    mergeConnectedLines, nearestPath
  };
  vm.runInNewContext(`${source.slice(start, end)}\nresult=roadCandidates;`, context);
  const features = [
    {id:'a',properties:{id_vial:'905',jerarquia_cas:'Red local'},geometry:{type:'LineString',coordinates:[[0,0],[100,0]]}},
    {id:'b',properties:{id_vial:'905',jerarquia_cas:'Vía colectora'},geometry:{type:'LineString',coordinates:[[100,0],[200,0]]}}
  ];
  const found=context.result(features,[150,2]);
  if(found.roads.length!==1||found.roads[0].projection.path.length!==3||found.roads[0].features.length!==2) {
    throw new Error('V62 must merge connected CV road segments by id_vial across metadata changes and retain source features');
  }
  console.log(JSON.stringify({v62SameVialRoadCandidates:found.roads.length,v62MergedRoadCoordinates:found.roads[0].projection.path.length,v62RetainedSourceFeatures:found.roads[0].features.length}));
}

// V62: the pure reverse-name matcher accepts a named IGN road/path feature and
// projects the GPS coordinate to its published line.
{
  const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const start = source.indexOf('function buildNearbyNamedPathCandidates(features, userPoint, sourceType) {');
  const end = source.indexOf('\nasync function queryNtvPathsNearPoint', start);
  if (start < 0 || end < 0) throw new Error('V62 nearby named path matcher not found');
  const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
  const projectOnLine = (point,coords) => {
    let best=null,cumulative=0;
    for(let i=0;i<coords.length-1;i++){
      const a=coords[i],b=coords[i+1],dx=b[0]-a[0],dy=b[1]-a[1],len2=dx*dx+dy*dy,len=Math.sqrt(len2);
      if(!len)continue;
      const t=Math.max(0,Math.min(1,((point[0]-a[0])*dx+(point[1]-a[1])*dy)/len2));
      const p=[a[0]+t*dx,a[1]+t*dy],d=distance(point,p);
      if(!best||d<best.distance)best={distance:d,point:p,along:cumulative+t*len,total:null};
      cumulative+=len;
    }
    if(best)best.total=cumulative;
    return best;
  };
  const nearestPath = (point,paths) => {
    let best=null;
    for(let i=0;i<paths.length;i++){
      const projected=projectOnLine(point,paths[i]);
      if(projected&&(!best||projected.distance<best.distance))best={...projected,pathIndex:i,path:paths[i]};
    }
    return best;
  };
  const context = {
    Map, Math, Number, String,
    getProperty: (props,aliases) => {
      for(const alias of aliases){const key=Object.keys(props||{}).find(k=>k.toLowerCase()===alias.toLowerCase());if(key&&props[key]!=null)return props[key];}
      return undefined;
    },
    normalizeNtvSearchName: value => String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim(),
    pathFeatureNamesFromProperties: props => [props.Vial_Nombre,props.Vial_Nombre_alt].filter(Boolean),
    geometryLineParts: geometry => geometry&&geometry.type==='LineString'?[geometry.coordinates]:[],
    mergeConnectedLines: parts => parts.filter(part=>part.length>=2),
    nearestPath,
    featureXY: coord => coord,
    utm30ToLonLat: (x,y) => [x,y]
  };
  vm.runInNewContext(`${source.slice(start, end)}\nresult=buildNearbyNamedPathCandidates;`, context);
  const found=context.result([
    {id:'ign-way-1',properties:{Vial_id:'dos-1',Vial_Nombre:'Camino del Dos'},geometry:{type:'LineString',coordinates:[[100,100],[300,100]]}}
  ],[200,105],'ign');
  if(found.length!==1||found[0].name!=='Camino del Dos'||Math.abs(found[0].projection.distance-5)>1e-9) {
    throw new Error('V62 must reverse-resolve and snap to a named nearby IGN camino');
  }
  console.log(JSON.stringify({v62NearbyPathName:found[0].name,v62NearbyPathDistance:found[0].projection.distance}));
}

// The GPS reverse lookup must keep the same official fallback sources already
// used by manual path search, and its result must feed the junction candidate set.
{
  const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  if (!source.includes('queryNearbyNamedPathFallback(userPoint, accuracy)')) throw new Error('V62 GPS lookup must invoke the named-path fallback');
  if (!source.includes("queryIgnCaminosLayer(\n      '', { xy: userPoint }, false, searchRadius, 7500")) throw new Error('V62 GPS lookup must query the local IGN Caminos layer');
  if (!source.includes('queryNtvPathsNearPoint(userPoint, searchRadius)')) throw new Error('V62 GPS lookup must query nearby NTV line layers');
  if (!source.includes('pathInfo.candidates || []')) throw new Error('V62 nearby path geometries must be supplied to junction detection');
  if (!source.includes('recoverGpsRoadForPk(road, userPoint, pkFeatures)')) throw new Error('V62 must recover the full road/PK series by id_vial when GPS PK interpolation fails');
  if (!source.includes("fetchWfsByVialId('CatalogoViarioCV.RedCarreteras', road.id, 10000, seedLines)")) throw new Error('V62 must retry the full road axis by exact id_vial');
  if (!source.includes("fetchWfsByVialId('CatalogoViarioCV.PKs', road.id, 10000, seedMarkers)")) throw new Error('V62 must retry PK markers by exact id_vial');
  if (!source.includes('references.length < 2')) throw new Error('V62 Raso fallback must require independent public reference points');
  console.log(JSON.stringify({v62GpsPathFallbackSources:['IGN-CNIG Caminos','ICV Nomenclàtor'],v62PkAxisAndMarkersRecovery:true,v62RasoAnchoredFallback:true,v62JunctionPathIntegration:true}));
}

// V63: when a path name is searched from the road tab, preserve the official
// PK lookup first, then fall back to the dedicated path engine only if no ICV
// road-PK markers were recovered.
{
  const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const start = source.indexOf('function isExplicitPathName(value) {');
  const end = source.indexOf('\n\nfunction uniqueFeaturesByGeometry', start);
  if (start < 0 || end < 0) throw new Error('V63 explicit path-name classifier not found');
  const context = {
    normalizeSearchName: value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ')
  };
  vm.runInNewContext(source.slice(start, end) + '\nresult = isExplicitPathName;', context);
  const classify = context.result;
  for (const name of ['Camino El Raso', 'Camino del Raso', 'Camino del Dos', 'Camí del Raso', 'Senda del Pinar', 'Pista forestal']) {
    if (!classify(name)) throw new Error(`V63 must classify ${name} as an explicit path name`);
  }
  for (const name of ['CV-905', 'Carretera del Raso', 'Calle del Camino', 'El Raso']) {
    if (classify(name)) throw new Error(`V63 must not classify ${name} as an explicit path name`);
  }
  const searchStart = source.indexOf('async function searchRoadPkInternal(name, pkText) {');
  const searchEnd = source.indexOf('\n\nasync function searchRoadPk(name, pkText)', searchStart);
  const searchBody = source.slice(searchStart, searchEnd);
  if (!searchBody.includes('if (isExplicitPathName(requested))')) throw new Error('V63 road PK search must detect explicit path names after empty PK lookup');
  if (!searchBody.includes("await searchPathPk(requested, pkText, '')")) throw new Error('V67 road PK search must fall back to the complete path resolver');
  if (searchBody.indexOf('const deduped') > searchBody.indexOf("await searchPathPk(requested, pkText, '')")) throw new Error('V67 must retain the official road-PK lookup before path fallback');
  console.log(JSON.stringify({v63ExplicitPathNames:['Camino El Raso','Camino del Raso','Camino del Dos','Camí del Raso','Senda del Pinar','Pista forestal'],v63RoadPkFirst:true,v63PathFallbackOnNoPkMarkers:true}));
}


// V64: path candidates are distinguished by province, not municipality.
{
  const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const start = source.indexOf('function canonicalPathProvinceName(value) {');
  const end = source.indexOf('\nasync function searchPathPkNtv', start);
  if (start < 0 || end < 0) throw new Error('V64 province-based path disambiguation helpers not found');
  const context = {
    normalizeSearchName: value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' '),
    String, Boolean, Number, Math
  };
  vm.runInNewContext(source.slice(start, end) + '\nresult={canonicalPathProvinceName,getPathCandidateProvince,getPathCandidateLocality,filterPathCandidatesByProvince,requireProvinceDisambiguation,comparePathCandidatesByProvince};', context);
  const helpers = context.result;
  const sameProvince = [
    {type:'path',name:'Camino del Dos',municipality:'Rojales · Alicante',municipalityData:{name:'Rojales',province:'Alicante'},point:[-0.72,38.08]},
    {type:'path',name:'Camino del Dos',municipality:'Guardamar del Segura · Alicante',municipalityData:{name:'Guardamar del Segura',province:'Alicante'},point:[-0.65,38.09]}
  ];
  const sameProvinceResults = helpers.requireProvinceDisambiguation(sameProvince,'Camino del Dos');
  if (sameProvinceResults.length !== 2) throw new Error('V64 must keep same-name paths from different municipalities of the same province as separate candidates');
  if (new Set(sameProvinceResults.map(item => helpers.getPathCandidateProvince(item))).size !== 1) throw new Error('V64 must group different municipalities under their common province');
  const multiProvince = [...sameProvince, {
    type:'path',name:'Camino del Dos',municipality:'Requena · Valencia',municipalityData:{name:'Requena',province:'Valencia'},point:[-1.1,39.5]
  }];
  const filteredAlicante = helpers.filterPathCandidatesByProvince(multiProvince,'Alicante');
  if (filteredAlicante.length !== 2) throw new Error('V64 province filter must retain all homonyms in the selected province, regardless of municipality');
  const provinceKeys = new Set(multiProvince.map(item => helpers.getPathCandidateProvince(item).toLowerCase()));
  if (provinceKeys.size !== 2) throw new Error('V64 must separate same-name candidates in different provinces');
  if (helpers.getPathCandidateProvince({municipalityData:{province:'Alacant'}}) !== helpers.getPathCandidateProvince({municipalityData:{province:'Alicante'}})) throw new Error('V64 must normalize Alicante/Alacant to a single province group');
  if (helpers.getPathCandidateProvince({municipalityData:{province:'Castelló'}}) !== helpers.getPathCandidateProvince({municipalityData:{province:'Castellón'}})) throw new Error('V64 must normalize Castelló/Castellón to a single province group');
  const provinceOnlyCandidate = {type:'path',name:'Camino de prueba',province:'Castellón',point:[-0.2,40.0]};
  if (helpers.requireProvinceDisambiguation([provinceOnlyCandidate],'Camino de prueba').length !== 1) throw new Error('V64 should accept verified province data without requiring municipality-specific partitioning');
  console.log(JSON.stringify({v64SameProvinceDifferentMunicipalities:2,v64ProvinceGroups:2,v64ProvinceFilterRetainsAllHomonyms:true,v64ProvinceWithoutMunicipality:true}));
}

// V66: the manual alternatives UI asks only when multiple complete routes exist;
// every alternative shows province and all traversed municipalities.
{
  const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const start = source.indexOf('function showManualSearchAlternatives(candidates) {');
  const end = source.indexOf('\n\nasync function runManualSearch', start);
  const ui = source.slice(start, end);
  if (fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8').includes('id="searchPathProvince"')) throw new Error('V72 Alicante-only form must not render a province dropdown');
  if (!ui.includes('candidate.routeMunicipalityNames') || !ui.includes('· Alicante · Municipios:')) throw new Error('V72 path alternatives must show the fixed province scope and all municipalities crossed');
  if (ui.includes('municipalityGroups') || ui.includes('selectedMunicipalityKey')) throw new Error('V66 must not partition a continuous path by municipality');
  const cartoStart = source.indexOf('async function searchPathPkCartoCiudad(');
  const cartoEnd = source.indexOf('\n// IGN-CNIG national reference transport network', cartoStart);
  const carto = source.slice(cartoStart, cartoEnd);
  if (!carto.includes('normalizeNtvSearchName(name)') || !carto.includes('mergeConnectedLines(group.parts, 4)')) {
    throw new Error('V65 CartoCiudad must join same-name fragments by geometry continuity and keep disconnected route components separate');
  }
  const internalStart = source.indexOf('async function searchPathPkInternal(');
  const internalEnd = source.indexOf('\n\nasync function searchPathPk(', internalStart);
  const internal = source.slice(internalStart, internalEnd);
  if (!internal.includes("searchPathPkIgnTransport(name, geometryKm, provinceFilter, false)") || !internal.includes("searchPathPkIgnTransport(name, geometryKm, provinceFilter, true)")) {
    throw new Error('V64 special local references must supplement, not limit, the broad same-name search');
  }
  console.log(JSON.stringify({v64NoMunicipalityPartition:true,v65CartoCiudadConnectedReconstruction:true,v64BroadBeforeLocalAnchor:true}));
}


// V65: a path is reconstructed across municipal boundaries and each distinct
// same-name connected component remains selectable with its complete coverage.
{
  const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const start = source.indexOf('function pathLinesRepresentSameRoute(first, second) {');
  const end = source.indexOf('function canonicalPathProvinceName(value) {', start);
  if (start < 0 || end < 0) throw new Error('V65 path identity helpers not found');
  const context = {
    Math, Number, Array, JSON,
    distance: (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]),
    polylineLength: line => line.slice(1).reduce((sum,p,i)=>sum+Math.hypot(p[0]-line[i][0],p[1]-line[i][1]),0),
    pointAlongLine: (line, wanted) => {
      let left=wanted;
      for(let i=1;i<line.length;i++){
        const a=line[i-1],b=line[i],len=Math.hypot(b[0]-a[0],b[1]-a[1]);
        if(left<=len){const t=len?left/len:0;return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];}
        left-=len;
      }
      return wanted===0?line[0]:null;
    },
    lonLatToUtm30: point => point
  };
  vm.runInNewContext(source.slice(start,end)+'\nresult={pathLinesRepresentSameRoute,uniquePathCandidatesByCoordinates};',context);
  const helpers=context.result;
  const joinedRoute=[[0,0],[1000,0],[2000,0]];
  const sameRouteReversed=[[2000,0],[1000,0],[0,0]];
  const differentHomonym=[[0,1000],[1000,1000],[2000,1000]];
  if(!helpers.pathLinesRepresentSameRoute(joinedRoute,sameRouteReversed)) throw new Error('V65 must identify reverse digitization of the same complete path');
  if(helpers.pathLinesRepresentSameRoute(joinedRoute,differentHomonym)) throw new Error('V65 must not merge a disconnected same-name homonym into the route');
  const candidates=[
    {type:'path',point:[-0.7,38.1],pathLine:joinedRoute,name:'Camino de prueba'},
    {type:'path',point:[-0.7,38.1],pathLine:differentHomonym,name:'Camino de prueba'}
  ];
  if(helpers.uniquePathCandidatesByCoordinates(candidates,2).length!==2) throw new Error('V65 must retain different same-name paths even when their requested PK points coincide');
  console.log(JSON.stringify({v65FullPathGeometry:true,v65DifferentHomonymsRemainSeparate:true,v65ReverseDigitizingDeduplicated:true}));
}

// V65: the municipal query must intersect the complete path polyline and the
// result enrichment must list every intersected municipality, not just the PK town.
{
  const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const start = source.indexOf('function pathMunicipalityRecordsFromFeatures(features, source) {');
  const end = source.indexOf("\nasync function searchPathPk(name, pkText, provinceFilter = '') {", start);
  if(start<0||end<0) throw new Error('V65 route-wide municipality functions not found');
  const section=source.slice(start,end);
  if(!section.includes("geometryType: 'esriGeometryPolyline'") || !section.includes("spatialRel: 'esriSpatialRelIntersects'") || !section.includes('geometry: JSON.stringify({ paths')) {
    throw new Error('V65 must query municipality polygons intersecting the full path line');
  }
  if(!section.includes('queryMunicipalitiesIntersectingPathIgn') || !section.includes('municipalCoverageVerified')) throw new Error('V65 must use IGN as fallback and flag complete municipal coverage');
  if(!source.includes('fetchWfsByVialId(layer.name, group.vialId') || !source.includes('reconstructCompletePathCandidates')) throw new Error('V67 must retrieve all sections by vial ID and reconstruct the route before measuring the PK');
  const uiStart=source.indexOf('function showManualSearchAlternatives(candidates) {');
  const uiEnd=source.indexOf('\n\nasync function runManualSearch',uiStart);
  const pathUi=source.slice(uiStart,uiEnd);
  if(!pathUi.includes('candidate.routeMunicipalityNames') || !pathUi.includes('candidate.municipalCoverageVerified')) throw new Error('V65 alternatives must show every municipality crossed by each separate path');
  if(!section.includes("method: 'POST'") || !section.includes('body: params.toString()')) throw new Error('V65 must POST the full route geometry so long paths do not exceed URL limits');
  const ntvStart=source.indexOf("function ntvPathGroupKey(feature, requestedName = '') {");
  const ntvEnd=source.indexOf('function pathChainagePointFromPublishedStart',ntvStart);
  const ntvContext={normalizeNtvSearchName:value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()};
  vm.runInNewContext(source.slice(ntvStart,ntvEnd)+'\nresult=ntvPathGroupKey;',ntvContext);
  const pathGroupKey=ntvContext.result;
  const n1={properties:{sourceLayer:'cv05',toponimoId:'municipio-a',name:'Camino del Dos'}};
  const n2={properties:{sourceLayer:'cv05',toponimoId:'municipio-b',name:'Camino del Dos'}};
  if(pathGroupKey(n1,'Camino del Dos')!==pathGroupKey(n2,'Camino del Dos')) throw new Error('V65 must group same route fragments split into different NTV municipal toponym IDs');
  const queryStart=section.indexOf('async function queryMunicipalitiesIntersectingPathIcv(line) {');
  const queryEnd=section.indexOf('async function queryMunicipalitiesIntersectingPathIgn',queryStart);
  const queryCode=section.slice(0,queryEnd);
  let capturedUrl='', capturedOptions=null;
  const queryContext={
    URLSearchParams,JSON,Number,String,Array,Set,Map,Math,
    MUNICIPALITY_QUERY_URL:'https://example.test/municipalities/query',
    normalizeSearchName:value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim(),
    canonicalPathProvinceName:value=>value,
    fetchJsonWithTimeout:async(url,options)=>{capturedUrl=url;capturedOptions=options;return {response:{ok:true},data:{features:[
      {attributes:{cod_ine_mun:'03113',nom_mun_cas:'Rojales',nom_mun_val:'Rojals',provincia:'Alicante'}},
      {attributes:{cod_ine_mun:'03076',nom_mun_cas:'Guardamar del Segura',nom_mun_val:'Guardamar del Segura',provincia:'Alicante'}}
    ]}};}
  };
  vm.runInNewContext(queryCode+'\nresult=queryMunicipalitiesIntersectingPathIcv;',queryContext);
  queryContext.result([[700000,4210000],[701000,4210000],[702000,4210000]]).then(records=>{
    const form=new URLSearchParams(capturedOptions.body);
    const geometry=JSON.parse(form.get('geometry'));
    if(capturedUrl!=='https://example.test/municipalities/query'||capturedOptions.method!=='POST') throw new Error('V65 must POST the administrative intersection query');
    if(form.get('geometryType')!=='esriGeometryPolyline'||geometry.paths[0].length!==3) throw new Error('V65 must submit the whole path polyline, not a single PK coordinate');
    if(records.length!==2) throw new Error('V65 must collect every municipality intersecting the full line');
    console.log(JSON.stringify({v65FullLineSpatialQuery:true,v65MunicipalityIntersectionRecords:records.length,v65LongGeometryPost:true}));
  }).catch(error=>{throw error;});
  const enrichStart=section.indexOf('async function enrichPathCandidatesWithMunicipalities(candidates) {');
  const enrichEnd=section.indexOf('async function searchPathPk',enrichStart);
  const enrichCode=section.slice(enrichStart,enrichEnd);
  const context={
    Map,Set,Array,String,Number,Boolean,Math,
    normalizedPathLineParts:lineOrLines=>{if(!Array.isArray(lineOrLines)||!lineOrLines.length)return[];const first=lineOrLines[0];return Array.isArray(first)&&Number.isFinite(Number(first[0]))&&Number.isFinite(Number(first[1]))?[lineOrLines]:lineOrLines.filter(line=>Array.isArray(line)&&line.length>=2);},
    mapWithConcurrency:async(items,limit,fn)=>Promise.all(items.map(fn)),
    pathGeometryCacheKey:()=> 'route',
    utm30ToLonLat:(x,y)=>[-0.7+(x/10000000),38+(y/10000000)],
    polylineLength:line=>line.slice(1).reduce((sum,p,i)=>sum+Math.hypot(p[0]-line[i][0],p[1]-line[i][1]),0),
    municipalityAtPoint:async()=>({name:'Rojales',province:'Alicante'}),
    municipalitiesAlongPath:async()=>({records:[
      {name:'Guardamar del Segura',province:'Alicante',source:'ICV'},
      {name:'Rojales',province:'Alicante',source:'ICV'}
    ],source:'ICV',errors:[]}),
    canonicalPathProvinceName:value=>value,
    getPathCandidateLocality:candidate=>'Rojales',
    getPathCandidateProvince:candidate=>'Alicante'
  };
  vm.runInNewContext(enrichCode+'\nresult=enrichPathCandidatesWithMunicipalities;',context);
  context.result=undefined;
  const enrich=vm.runInNewContext(enrichCode+'\nenrichPathCandidatesWithMunicipalities;',context);
  enrich([{type:'path',name:'Camino de prueba',pathLine:[[0,0],[1000,0]],point:[-0.7,38.1],municipality:'Rojales · Alicante',municipalityData:{name:'Rojales',province:'Alicante'}}]).then(results=>{
    const item=results[0];
    if(!item.municipalCoverageVerified||item.routeMunicipalityNames.join('|')!=='Guardamar del Segura|Rojales') throw new Error('V65 must list every municipality traversed by a complete path');
    if(!Array.isArray(item.pathLine) || item.pathLine.length!==2) throw new Error('V67 must preserve the complete route geometry after administrative enrichment');
    if(item.pathGeometry.coordinates[0][0] > 180 || item.pathGeometry.coordinates[0][0] < -180) throw new Error('V67 GeoJSON pathGeometry must expose WGS84 longitude/latitude coordinates');
    console.log(JSON.stringify({v65MunicipalitiesAlongWholePath:['Guardamar del Segura','Rojales'],v65VerifiedRouteCoverage:true}));
  }).catch(error=>{throw error;});
}


// V66: one connected route is one result even if it traverses multiple municipalities;
// only genuinely different same-name paths are selectable, with their full admin coverage.
{
  const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const start = source.indexOf('function pathChainagePointFromPublishedStart(line, distanceMeters) {');
  const end = source.indexOf('\nfunction pathLinesRepresentSameRoute', start);
  if (start < 0 || end < 0) throw new Error('V66 published-start chainage helper not found');
  const context = {
    Array, Number, Math,
    pointAlongLine: (line, wanted) => {
      let left = wanted;
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1], b = line[i];
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (left <= length) {
          const t = length ? left / length : 0;
          return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        }
        left -= length;
      }
      return null;
    }
  };
  vm.runInNewContext(source.slice(start, end) + '\nresult=pathChainagePointFromPublishedStart;', context);
  const pointFromStart = context.result([[0, 0], [1000, 0], [3000, 0]], 500);
  if (!pointFromStart || Math.abs(pointFromStart.xy[0] - 500) > 0.001 || pointFromStart.direction !== 'Desde el primer extremo de la geometría publicada/reconstruida') {
    throw new Error('V66 PK must be measured only from the first published geometry endpoint');
  }
  if (source.includes('pathChainagePointsFromBothEnds(') || /(?<!function )addReferenceChainageCandidates\(/.test(source)) {
    throw new Error('V66 active path search must not use the opposite endpoint or intermediate documented chainage origins');
  }

  const identityStart = source.indexOf('function pathLinesRepresentSameRoute(first, second) {');
  const identityEnd = source.indexOf('function canonicalPathProvinceName(value) {', identityStart);
  const identityContext = {
    Math, Number, Array, JSON,
    distance: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]),
    polylineLength: line => line.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - line[i][0], p[1] - line[i][1]), 0),
    pointAlongLine: context.pointAlongLine,
    lonLatToUtm30: point => point
  };
  vm.runInNewContext(source.slice(identityStart, identityEnd) + '\nresult={pathLinesRepresentSameRoute,uniquePathCandidatesByCoordinates};', identityContext);
  const route = [[0, 0], [1000, 0], [2000, 0]];
  const duplicateReverse = route.slice().reverse();
  const otherRoute = [[0, 1000], [1000, 1000], [2000, 1000]];
  const distinct = identityContext.result.uniquePathCandidatesByCoordinates([
    {type: 'path', name: 'Camino del Dos', point: [500, 0], pathLine: route},
    {type: 'path', name: 'Camino del Dos', point: [1500, 0], pathLine: duplicateReverse},
    {type: 'path', name: 'Camino del Dos', point: [500, 1000], pathLine: otherRoute}
  ], 2);
  if (distinct.length !== 2) throw new Error('V66 must merge duplicate source geometries but preserve two disconnected homonymous routes');

  const uiStart = source.indexOf('function showManualSearchAlternatives(candidates) {');
  const uiEnd = source.indexOf('\n\nasync function runManualSearch', uiStart);
  const ui = source.slice(uiStart, uiEnd);
  if (uiStart < 0 || !ui.includes('candidate.routeMunicipalityNames') || !ui.includes('· Alicante · Municipios:')) {
    throw new Error('V66 each route choice must show fixed Alicante scope and all municipalities crossed');
  }
  if (source.includes('searchPathProvince') || fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8').includes('id="searchPathProvince"')) {
    throw new Error('V72 Alicante-only manual path form must not include a province selector');
  }
  if (!ui.includes('pathStartDescription') || !ui.includes('pathEndDescription')) throw new Error('V67 choices must show the start and end of the unified path geometry');
  if (!source.includes('pathOriginMethod') || !source.includes('orientPathLineFromPublishedParts')) throw new Error('V67 must determine and record the orientation used for the PK origin');
  const provinceStart = source.indexOf('function getPathCandidateProvince(candidate) {');
  const provinceEnd = source.indexOf('\nfunction getPathCandidateLocality', provinceStart);
  const provinceContext = {
    String, Array, Set,
    normalizeSearchName: value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(),
    canonicalPathProvinceName: value => value === 'Alacant' ? 'Alicante' : value
  };
  vm.runInNewContext(source.slice(provinceStart, provinceEnd) + '\nresult=getPathCandidateProvince;', provinceContext);
  const provinces = provinceContext.result({routeProvinces: ['Alicante', 'Valencia']});
  if (provinces !== 'Alicante, Valencia') throw new Error('V66 should report every province crossed by a route');
  console.log(JSON.stringify({v66PublishedStartOnlyPk:pointFromStart.xy,v66DuplicateSourceRouteDeduplicated:true,v66DistinctHomonymsRemainSelectable:distinct.length,v72AlicanteScopeSelectorRemoved:true,v66RouteProvinces:provinces}));
}

// V67: province-scoped search, one complete joined geometry per connected
// route, and chainage measured from the selected geometry's published start.
{
  const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8');
  if (html.includes('id="searchPathProvince"') || !html.includes('Alicante / Alacant')) {
    throw new Error('V72 manual path search must be fixed to Alicante and omit the province dropdown');
  }
  if (html.includes('id="searchPathPk"') || !html.includes('id="searchPathName"')) throw new Error('V69 manual path search must remove the PK input and retain the path name');
  if (!source.includes("? await searchPathLocation(name)")) throw new Error('V72 runManualSearch must route paths through the Alicante-only location search');
  if (!source.includes("'Punto medio del camino'") || !source.includes('UBICACIÓN REPRESENTATIVA DEL RECORRIDO')) throw new Error('V69 manual path result must describe a representative path location rather than a PK');
  if (source.includes('searchPathProvince') || source.includes('pathProvince = path ?')) {
    throw new Error('V72 must not read or pass a province from the manual path form');
  }
  const internalStart = source.indexOf('async function searchPathPkInternal(name, pkText, provinceFilter = \'\') {');
  const internalEnd = source.indexOf('\nfunction pathMunicipalityRecordsFromFeatures', internalStart);
  const internal = source.slice(internalStart, internalEnd);
  if (!internal.includes('const geometryKm = 0') || !internal.includes('searchPathPkIgnTransport(name, geometryKm') || !internal.includes('searchPathPkOsm(name, geometryKm')) {
    throw new Error('V67 must collect full path geometries before applying the requested chainage');
  }
  const searchStart = source.indexOf('async function searchPathLocation(name) {');
  const searchEnd = source.indexOf('\nasync function searchPathPk(name, pkText, provinceFilter = \'\') {', searchStart);
  const search = source.slice(searchStart, searchEnd);
  if (!search.includes('loadAlicantePathNetwork()') || !search.includes('matchAlicantePathNames(data.routes, name)') || !search.includes('searchAlicanteOfficialPathRoutes') || !search.includes("matches.mode === 'phonetic'") || search.includes('parseSearchPkKm')) {
    throw new Error('V72 must search the Alicante route index, reconstruct complete routes and fall back to phonetic suggestions without PK or province filtering');
  }
  if (!source.includes('fetchWfsByVialId(layer.name, group.vialId') || !source.includes('PATH_GEOMETRY_JOIN_TOLERANCE_METERS = 6')) {
    throw new Error('V67 must recover all ICV vial sections and join only small endpoint gaps');
  }
  if (!source.includes('pathPointAlongComponents(routeLines, locationAlongMeters)') || !source.includes('pathStartXY: firstLine[0].slice(0, 2)') || !source.includes('pathEndXY: lastLine[lastLine.length - 1].slice(0, 2)')) {
    throw new Error('V69 must locate paths on their complete reconstructed geometry and expose both endpoints');
  }
  if (!source.includes("pathGeometry: multiLine") || !source.includes("type: 'MultiLineString', coordinates")) {
    throw new Error('V67 must preserve the complete route as WGS84 GeoJSON while retaining UTM for metric calculations');
  }
  if (!html.includes('./app.js?v=72') || !sw.includes('localizador-cv-shell-v72') || !sw.includes('./app.js?v=72') || !sw.includes('./caminos-alicante.json?v=72')) {
    throw new Error('V72 must load the matching JavaScript and bundled Alicante path index');
  }

  const featureStart = source.indexOf('function lonLatToUtm30(lon, lat) {');
  const featureEnd = source.indexOf('\nfunction getProperty(props, aliases)', featureStart);
  const mergeStart = source.indexOf('function mergeConnectedLines(parts, tolerance = 3) {');
  const mergeEnd = source.indexOf('\nfunction distance(a, b)', mergeStart);
  const distanceStart = source.indexOf('function distance(a, b)', mergeEnd);
  const distanceEnd = source.indexOf('\nfunction nearestPath', distanceStart);
  const pointStart = source.indexOf('function pointAlongLine(coords, distanceFromStart) {');
  const pointEnd = source.indexOf('\nfunction escapeCqlValue', pointStart);
  const formatStart = source.indexOf('function formatPk(km) {');
  const formatEnd = source.indexOf('\nfunction xmlLocalName', formatStart);
  const helperStart = source.indexOf('function pathChainagePointFromPublishedStart(line, distanceMeters) {');
  const helperEnd = source.indexOf('function canonicalPathProvinceName(value) {', helperStart);
  if ([featureStart, mergeStart, distanceStart, pointStart, formatStart, helperStart].some(index => index < 0)) {
    throw new Error('V67 synthetic geometry test could not load required geometry helpers');
  }
  const context = { Array, Number, String, Boolean, Map, Set, JSON, Math };
  const code = [
    source.slice(featureStart, featureEnd),
    source.slice(mergeStart, mergeEnd),
    source.slice(distanceStart, distanceEnd),
    source.slice(pointStart, pointEnd),
    source.slice(formatStart, formatEnd),
    source.slice(helperStart, helperEnd),
    'result = { reconstructCompletePathCandidates, pathChainagePointFromPublishedStart, lonLatToUtm30 };'
  ].join('\n');
  vm.runInNewContext(code, context);
  const reconstruct = context.result.reconstructCompletePathCandidates;
  const sourceSections = [
    { type: 'path', name: 'Camino de prueba', source: 'ICV · RedCarreteras', pathLine: [[700000,4210000],[700500,4210000]] },
    { type: 'path', name: 'Camino de prueba', source: 'IGN-CNIG · Caminos y sendas', pathLine: [[701000,4210000],[700500,4210000]] },
    { type: 'path', name: 'Camino de prueba', source: 'CartoCiudad', pathLine: [[700000,4210000],[700500,4210000],[701000,4210000]] },
    { type: 'path', name: 'Camino de prueba', source: 'ICV · RedCarreteras', pathLine: [[700000,4211000],[701000,4211000]] }
  ];
  const routes = reconstruct(sourceSections, 'Camino de prueba', 0.75);
  if (routes.length !== 2) throw new Error('V67 must return two connected route geometries, not one candidate per section or one merged homonym');
  const mainRoute = routes.find(item => Math.abs(item.pathStartXY[1] - 4210000) < 0.1);
  if (!mainRoute || Math.abs(mainRoute.pathLength - 1000) > 0.1) throw new Error('V67 must join the complete 1 km route from two connected sections');
  if (Math.abs(mainRoute.pathStartXY[0] - 700000) > 0.1 || Math.abs(mainRoute.pathEndXY[0] - 701000) > 0.1) {
    throw new Error('V67 must preserve the primary source direction and determine the start and end of the joined path');
  }
  if (!Array.isArray(mainRoute.pathLine) || mainRoute.pathLine.length < 2) throw new Error('V67 result must keep the unified path line, not just its section records');
  const pkPoint = context.result.pathChainagePointFromPublishedStart(mainRoute.pathLine, 750);
  if (!pkPoint || Math.abs(pkPoint.xy[0] - 700750) > 0.5) throw new Error('V67 PK 0+750 must be measured from the first end of the joined geometry');
  const locationOnlyRoutes = reconstruct(sourceSections.slice(0, 3), 'Camino de prueba', null, { locationOnly: true });
  const locationRoute = locationOnlyRoutes.find(item => Math.abs(item.pathStartXY[1] - 4210000) < 0.1);
  if (!locationRoute || locationRoute.pathLocationMode !== true || locationRoute.pk !== null) throw new Error('V69 manual path location must not calculate or return a PK');
  const locationUtm = context.result.lonLatToUtm30(locationRoute.point[0], locationRoute.point[1]);
  if (Math.abs(locationRoute.pathLocationAlongMeters - 500) > 0.5 || Math.hypot(locationUtm[0] - 700500, locationUtm[1] - 4210000) > 0.5) throw new Error('V69 path location must be placed at the midpoint of the complete joined route');

  const gapRoutes = reconstruct([
    { type:'path', name:'Camino con pequeño hueco', source:'ICV · RedCarreteras', pathLine:[[710000,4210000],[710500,4210000]] },
    { type:'path', name:'Camino con pequeño hueco', source:'IGN-CNIG', pathLine:[[710506,4210000],[711000,4210000]] }
  ], 'Camino con pequeño hueco', 0.75);
  if (gapRoutes.length !== 1 || gapRoutes[0].pathLine.length < 2 || gapRoutes[0].pathLength < 1000) {
    throw new Error('V67 must snap and join route sections separated by a small cartographic endpoint gap');
  }
  const overlapRoutes = reconstruct([
    { type:'path', name:'Camino solapado', source:'ICV · RedCarreteras', pathLine:[[720000,4212000],[720500,4212000]] },
    { type:'path', name:'Camino solapado', source:'IGN-CNIG', pathLine:[[720250,4212000],[720750,4212000]] }
  ], 'Camino solapado', 0.6);
  if (overlapRoutes.length !== 1 || Math.abs(overlapRoutes[0].pathLength - 750) > 0.5) {
    throw new Error('V67 must merge partially overlapping published sections without counting the overlap twice');
  }
  const closeHomonyms = reconstruct([
    { type:'path', name:'Camino cercano', source:'ICV · RedCarreteras', pathLine:[[730000,4213000],[731000,4213000]] },
    { type:'path', name:'Camino cercano', source:'IGN-CNIG', pathLine:[[730000,4213008],[731000,4213008]] }
  ], 'Camino cercano', 0.5);
  if (closeHomonyms.length !== 2) throw new Error('V67 must not collapse distinct same-name paths running close and parallel to each other');

  // V68: municipal boundary segmentation may leave larger digitizing gaps.
  // Reconstruct one whole route from all connected same-name sections before
  // exposing alternatives; each source section carries its own local label.
  const municipalSections = reconstruct([
    { type:'path', name:'Camino intermunicipal', source:'ICV · municipio A', municipality:'Municipio A', pathLine:[[740000,4215000],[740100,4215000]] },
    { type:'path', name:'Camino intermunicipal', source:'ICV · municipio B', municipality:'Municipio B', pathLine:[[740140,4215000],[740240,4215000]] },
    { type:'path', name:'Camino intermunicipal', source:'ICV · municipio C', municipality:'Municipio C', pathLine:[[740280,4215000],[740380,4215000]] }
  ], 'Camino intermunicipal', 0.25);
  if (municipalSections.length !== 1) throw new Error('V68 must join same-name sections across municipal boundary gaps into one path option');
  if (Math.abs(municipalSections[0].pathLength - 380) > 0.2) throw new Error('V68 full route length must include each municipal section and each inferred continuity connector once');
  if (municipalSections[0].pathInferredGapCount !== 2 || Math.abs(municipalSections[0].pathInferredGapMeters - 80) > 0.1) {
    throw new Error('V68 must explicitly report the two inferred municipal continuity gaps');
  }
  const parallelSeparated = reconstruct([
    { type:'path', name:'Camino paralelo', source:'ICV · municipio A', pathLine:[[750000,4216000],[750100,4216000]] },
    { type:'path', name:'Camino paralelo', source:'ICV · municipio B', pathLine:[[750140,4216060],[750240,4216060]] }
  ], 'Camino paralelo', 0.1);
  if (parallelSeparated.length !== 2) throw new Error('V68 must not join nearby parallel homonymous routes without endpoint direction continuity');
  const extendedMunicipalGap = reconstruct([
    { type:'path', name:'Camino con hueco municipal amplio', source:'ICV', pathLine:[[755000,4216500],[755100,4216500]] },
    { type:'path', name:'Camino con hueco municipal amplio', source:'IGN-CNIG', pathLine:[[755450,4216500],[755550,4216500]] }
  ], 'Camino con hueco municipal amplio', 0.1);
  if (extendedMunicipalGap.length !== 1 || extendedMunicipalGap[0].pathInferredGapCount !== 1) throw new Error('V70 must bridge a clear, uniquely aligned 350 m municipal data seam');
  const farGap = reconstruct([
    { type:'path', name:'Camino con discontinuidad', source:'ICV', pathLine:[[760000,4217000],[760100,4217000]] },
    { type:'path', name:'Camino con discontinuidad', source:'IGN-CNIG', pathLine:[[760800,4217000],[760900,4217000]] }
  ], 'Camino con discontinuidad', 0.1);
  if (farGap.length !== 2) throw new Error('V68 must not invent a connector across a gap larger than the safe reconstruction limit');

  console.log(JSON.stringify({
    v68MunicipalSectionsJoinedBeforeSelection:municipalSections.length,
    v68MunicipalBoundaryConnectorCount:municipalSections[0].pathInferredGapCount,
    v68MunicipalBoundaryConnectorMeters:municipalSections[0].pathInferredGapMeters,
    v68ParallelHomonymsRemainSeparate:parallelSeparated.length,
    v70ExtendedMunicipalGapJoined:extendedMunicipalGap.length,
    v70ExtendedMunicipalGapMeters:extendedMunicipalGap[0].pathInferredGapMeters,
    v70LargeUnverifiedGapRemainsSeparate:farGap.length,
    v72ProvinceSelectorRemoved:true,
    v67LegacyProvinceFilterAfterRouteReconstruction:true,
    v67JoinedSectionCount:2,
    v67ConnectedRouteCount:routes.length,
    v67PrimaryRouteLengthMeters:mainRoute.pathLength,
    v67Pk0750FromPublishedStart:pkPoint.xy,
    v67SmallGapJoined:true,
    v67PartialOverlapMerged:true,
    v67PartialOverlapLengthMeters:overlapRoutes[0].pathLength,
    v67NearbyParallelHomonymsPreserved:closeHomonyms.length,
    v67DisconnectedHomonymPreserved:true,
    v67CompleteGeometryRetained:true
  }));
}


// V70: federated path reconstruction across municipal records and map services.
{
  const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8');
  const internalStart = source.indexOf("async function searchPathPkInternal(name, pkText, provinceFilter = '') {");
  const internalEnd = source.indexOf('\nfunction pathMunicipalityRecordsFromFeatures', internalStart);
  const internal = source.slice(internalStart, internalEnd);
  if (!internal.includes('searchPathGeometryCv05(name)')) throw new Error('V70 manual path search must actually query the ICV CV05 detailed cartography');
  if (!internal.includes('searchPathPkIgnTransport(name, geometryKm, provinceFilter, false)')) throw new Error('V70 must use the selected province to discover national IGN route IDs before retrieving the full route by Vial_id');
  if (!internal.includes("searchPathPkInspire(name, geometryKm, '')")) throw new Error('V70 manual path search must query the national INSPIRE transport sequence');
  if (!source.includes('pathRouteId: `inspire-sequence:${normalizeNtvSearchName(item.alias)}`')) throw new Error('V70 INSPIRE RoadLink components must share the stored-query sequence identity');
  if (!source.includes("pathRouteId: idTopo ? `icv-cv05-toponimo:${idTopo}` : ''") || !source.includes('const discoveredVialIdSet = new Set(discoveredVialIds.map(value => String(value)))')
    || !source.includes('if (!belongsToDiscoveredVial && !pathFeatureMatchesRequestedName(props, name, anchor) && !spatialReferenceFallback)')) {
    throw new Error('V70 IGN must keep every national continuation segment belonging to a discovered Vial_id even when its label differs or is absent');
  }
  if (!source.includes('const identityParent = new Map()') || !source.includes('const unionIdentity = (first, second)')) {
    throw new Error('V70 must unify route identities linked by overlapping cross-source geometries');
  }
  if (html.includes('./app.js?v=71') || !html.includes('./app.js?v=72') || !sw.includes('localizador-cv-shell-v72') || !sw.includes('./app.js?v=72')) {
    throw new Error('V72 must update the PWA shell, app resource and service-worker cache version');
  }

  const featureStart = source.indexOf('function lonLatToUtm30(lon, lat) {');
  const featureEnd = source.indexOf('\nfunction getProperty(props, aliases)', featureStart);
  const mergeStart = source.indexOf('function mergeConnectedLines(parts, tolerance = 3) {');
  const mergeEnd = source.indexOf('\nfunction distance(a, b)', mergeStart);
  const distanceStart = source.indexOf('function distance(a, b)', mergeEnd);
  const distanceEnd = source.indexOf('\nfunction nearestPath', distanceStart);
  const pointStart = source.indexOf('function pointAlongLine(coords, distanceFromStart) {');
  const pointEnd = source.indexOf('\nfunction escapeCqlValue', pointStart);
  const formatStart = source.indexOf('function formatPk(km) {');
  const formatEnd = source.indexOf('\nfunction xmlLocalName', formatStart);
  const helperStart = source.indexOf('function pathChainagePointFromPublishedStart(line, distanceMeters) {');
  const helperEnd = source.indexOf('function canonicalPathProvinceName(value) {', helperStart);
  const context = { Array, Number, String, Boolean, Map, Set, JSON, Math };
  const code = [source.slice(featureStart, featureEnd), source.slice(mergeStart, mergeEnd),
    source.slice(distanceStart, distanceEnd), source.slice(pointStart, pointEnd),
    source.slice(formatStart, formatEnd), source.slice(helperStart, helperEnd),
    'result = reconstructCompletePathCandidates;'].join('\n');
  vm.runInNewContext(code, context);
  const reconstruct = context.result;

  // INSPIRE ordered route may contain separate RoadLink components; all must
  // remain one selectable complete route record, without an invented bridge.
  const nationalSequence = reconstruct([
    {type:'path', name:'Camino intermunicipal', source:'IGN-CNIG · INSPIRE RoadLink', pathRouteId:'inspire-sequence:camino-intermunicipal', pathLine:[[780000,4210000],[780100,4210000]]},
    {type:'path', name:'Camino intermunicipal', source:'IGN-CNIG · INSPIRE RoadLink', pathRouteId:'inspire-sequence:camino-intermunicipal', pathLine:[[781000,4210000],[781100,4210000]]}
  ], 'Camino intermunicipal', null, {locationOnly:true});
  if (nationalSequence.length !== 1 || nationalSequence[0].pathLines.length !== 2 || Math.abs(nationalSequence[0].pathLength - 200) > 0.1) {
    throw new Error('V70 must return one complete selectable path when the same national sequence is published as multiple disconnected RoadLink components');
  }

  // A full INSPIRE geometry links municipal IGN ids that differ at the border.
  const crossSourceIdentity = reconstruct([
    {type:'path', name:'Camino unido', source:'IGN-CNIG · Caminos y sendas', pathRouteId:'ign-vial:municipio-a', pathLine:[[790000,4210000],[790100,4210000]]},
    {type:'path', name:'Camino unido', source:'IGN-CNIG · Caminos y sendas', pathRouteId:'ign-vial:municipio-b', pathLine:[[790200,4210000],[790300,4210000]]},
    {type:'path', name:'Camino unido', source:'IGN-CNIG / IDEE · INSPIRE RoadLink', pathRouteId:'inspire-sequence:camino-unido', pathLine:[[790000,4210000],[790100,4210000],[790200,4210000],[790300,4210000]]}
  ], 'Camino unido', null, {locationOnly:true});
  if (crossSourceIdentity.length !== 1 || Math.abs(crossSourceIdentity[0].pathLength - 300) > 0.5) {
    throw new Error('V70 cross-source sequence geometry must merge different IGN Vial_id values into one complete path');
  }

  // Different national sequence identities with the same name must stay as
  // two alternative paths if their geometries are genuinely separate.
  const sameNameDistinctPaths = reconstruct([
    {type:'path', name:'Camino homónimo', source:'IGN-CNIG / IDEE · INSPIRE RoadLink', pathRouteId:'inspire-sequence:homonimo-a', pathLine:[[800000,4210000],[800100,4210000]]},
    {type:'path', name:'Camino homónimo', source:'IGN-CNIG / IDEE · INSPIRE RoadLink', pathRouteId:'inspire-sequence:homonimo-b', pathLine:[[801000,4210000],[801100,4210000]]}
  ], 'Camino homónimo', null, {locationOnly:true});
  if (sameNameDistinctPaths.length !== 2) throw new Error('V70 must keep genuinely distinct homonymous route sequences as separate choices');

  console.log(JSON.stringify({
    v70Cv05EnabledInManualPathSearch:true,
    v70NationalInspireSequenceEnabled:true,
    v70IgnoredMunicipalLabelChangesForKnownIgnVialIds:true,
    v70DisconnectedNationalSequenceComponentsUnified:nationalSequence.length,
    v70DifferentIgnIdsUnifiedByNationalRoute:crossSourceIdentity.length,
    v70DistinctSameNameRoutesRemainSelectable:sameNameDistinctPaths.length
  }));
}


// V71: interactive map overlay of the complete path and selectable access point.
{
  const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
  const sw = fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8');
  const helperStart = source.indexOf('function pathMapLinesToLatLng(result) {');
  const helperEnd = source.indexOf('\nfunction pathMapIcon', helperStart);
  if (helperStart < 0 || helperEnd < 0) throw new Error('V71 path-to-map coordinate helper is missing');
  const context = { Number, Array, Math, normalizedPathLineParts: value => value || [], utm30ToLonLat: (x, y) => [x / 100000, y / 100000] };
  vm.runInNewContext(`${source.slice(helperStart, helperEnd)}\nresult = pathMapLinesToLatLng;`, context);
  const mapLines = context.result({ pathLines: [[[200000, 3900000], [200100, 3900100]], [[201000, 3901000], [201100, 3901100]]] });
  if (mapLines.length !== 2 || mapLines[0].length !== 2 || mapLines[0][0][0] !== 39 || mapLines[0][0][1] !== 2) {
    throw new Error('V71 must draw every reconstructed path section in Leaflet latitude/longitude order');
  }
  if (!html.includes('id="pathRouteMap"') || !html.includes('id="usePathStart"') || !html.includes('id="usePathEnd"') || !html.includes('id="openPathAccessGoogleMaps"') || !html.includes('id="pathRouteMapError"')) {
    throw new Error('V71 map panel must provide the route map, start/end choices and Google Maps access action');
  }
  if (!html.includes('leaflet@1.9.4/dist/leaflet.js') || html.indexOf('leaflet@1.9.4/dist/leaflet.js') > html.indexOf('./app.js?v=72')) {
    throw new Error('V71 must load Leaflet before the main application');
  }
  if (!source.includes('Capa de caminos · recorrido completo') || !source.includes('setPathMapAccessPoint') || !source.includes('nearestPointOnPathMap') || !source.includes('loadPathMapLeafletFallback') || !source.includes('cdn.jsdelivr.net/npm/leaflet') || !source.includes('L.control.layers') || !source.includes("pathMapIcon('start', 'I')") || !source.includes("pathMapIcon('end', 'F')")) {
    throw new Error('V71 must render a toggleable full-path layer, endpoint markers and a selectable snapped access point');
  }
  if (!css.includes('.path-route-map') || !css.includes('.path-map-pin-start') || !css.includes('.path-map-pin-end') || !css.includes('.path-map-pin-access')) {
    throw new Error('V71 map and endpoint marker styling is missing');
  }
  if (!sw.includes('localizador-cv-shell-v72') || !sw.includes('./app.js?v=72') || !html.includes('./styles.css?v=72') || !sw.includes('./caminos-alicante.json?v=72')) {
    throw new Error('V72 service worker, cache and Alicante path index references are not versioned');
  }
  console.log(JSON.stringify({ v71LeafletMap:true, v71CompleteRouteSegmentsDrawn:mapLines.length, v71StartEndMarkers:true, v71SelectableAccessPoint:true, v72PwaCache:true }));
}

// V72: Alicante-only path search backed by the supplied IGR-RT inventory,
// exact canonical matches first, then phonetic suggestions requiring user choice.
(async () => {
  const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8');
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'caminos-alicante.json'), 'utf8'));
  if (data.sourceCrs !== 'EPSG:4258' || data.routeIdentityField !== 'id_vial' || data.routeCount !== 1041 || data.segmentCount !== 8691 || data.routes.length !== 1041) {
    throw new Error('V72 local inventory must retain the inspected IGR-RT Alicante route identities and geometry totals');
  }
  if (html.includes('searchPathProvince') || html.includes('searchPathPk') || !html.includes('Alicante / Alacant')) {
    throw new Error('V72 path form must be Alicante-only and request neither province nor PK');
  }
  const runStart = source.indexOf('async function runManualSearch(event) {');
  const runEnd = source.indexOf('\nfunction buildGoogleMapsLocationUrl', runStart);
  const runBody = source.slice(runStart, runEnd);
  if (!runBody.includes('await searchPathLocation(name)') || runBody.includes('pathProvince')) {
    throw new Error('V72 manual path search must use name-only lookup in Alicante');
  }
  const normLayerStart = source.indexOf('function normalizeLayerText(value) {');
  const normLayerEnd = source.indexOf('\nfunction getXmlChildText', normLayerStart);
  const normSearchStart = source.indexOf('function normalizeSearchName(value) {');
  const normSearchEnd = source.indexOf('\nfunction uniqueByCoordinates', normSearchStart);
  const ntvStart = source.indexOf('function normalizeNtvSearchName(value) {');
  const ntvEnd = source.indexOf('\nfunction ntvTokenEquivalent', ntvStart);
  const pathNameStart = source.indexOf('function alicantePathNameKey(value) {');
  const pathNameEnd = source.indexOf('\nfunction buildAlicantePathSegmentCandidates', pathNameStart);
  if ([normLayerStart,normSearchStart,ntvStart,pathNameStart].some(index => index < 0)) throw new Error('V72 path-name matching helpers are missing');
  const matchContext = { String, Math, Array, Set, Map };
  vm.runInNewContext([
    source.slice(normLayerStart,normLayerEnd),
    source.slice(normSearchStart,normSearchEnd),
    source.slice(ntvStart,ntvEnd),
    source.slice(pathNameStart,pathNameEnd),
    'result={matchAlicantePathNames,alicantePathNameKey,alicantePathPhoneticSimilarity};'
  ].join('\n'), matchContext);
  const matcher = matchContext.result;

  const exact = matcher.matchAlicantePathNames(data.routes, 'Camino de la Casa de Maximo');
  if (exact.mode !== 'exact' || !exact.exact.some(route => route.name === 'Camino de la Casa de Máximo')) {
    throw new Error('V72 must ignore accents and preserve exact canonical Alicante path name matching');
  }
  const exactFoies = matcher.matchAlicantePathNames(data.routes, 'Camí de les Foies');
  if (exactFoies.mode !== 'exact' || exactFoies.exact.length !== 4) {
    throw new Error('V72 must return all four distinct id_vial records when an exact name has multiple homonymous paths');
  }
  const valencianVariant = matcher.matchAlicantePathNames(data.routes, 'Cami de les Foyes');
  const foies = valencianVariant.suggestions.find(item => item.name === 'Camí de les Foies');
  if (valencianVariant.mode !== 'phonetic' || !foies || foies.routes.length !== 4 || foies.score < 0.95) {
    throw new Error('V72 should present valencian/castilian phonetic alternatives and retain all four same-name id_vial choices');
  }
  const raso = matcher.matchAlicantePathNames(data.routes, 'Camino del Raso');
  if (raso.mode !== 'phonetic' || !raso.suggestions.length || raso.suggestions.some(item => !item.name || !item.routes.length)) {
    throw new Error('V72 must return selectable phonetic candidates when no exact Camino del Raso name exists in the uploaded inventory');
  }

  const candidatesStart = source.indexOf('function buildAlicantePathSegmentCandidates(');
  const wrapperStart = source.indexOf('async function searchAlicanteOfficialPathRoutes', candidatesStart);
  const wrapperEnd = source.indexOf('\nasync function searchPathLocation', wrapperStart);
  const cleanStart = source.indexOf('function cleanPathGeometryPart(', 0);
  const cleanEnd = source.indexOf('function canonicalPathProvinceName(value) {', cleanStart);
  const utmStart = source.indexOf('function lonLatToUtm30(lon, lat) {');
  const utmEnd = source.indexOf('\nfunction getProperty(props, aliases)', utmStart);
  const mergeStart = source.indexOf('function mergeConnectedLines(parts, tolerance = 3) {');
  const mergeEnd = source.indexOf('\nfunction distance(a, b)', mergeStart);
  const distanceStart = mergeEnd + 1;
  const distanceEnd = source.indexOf('\nfunction nearestPath', distanceStart);
  const lengthStart = source.indexOf('function pointAlongLine(coords, distanceFromStart) {');
  const lengthEnd = source.indexOf('\nfunction escapeCqlValue', lengthStart);
  const normalizedStart = source.indexOf('function normalizedPathLineParts(lineOrLines) {');
  const normalizedEnd = source.indexOf('\nasync function queryMunicipalitiesIntersectingPathIcv', normalizedStart);
  if ([candidatesStart, wrapperStart, wrapperEnd, cleanStart, utmStart, mergeStart, lengthStart, distanceStart, normalizedStart].some(index => index < 0)) {
    throw new Error('V72 official route reconstruction integration helpers are missing');
  }
  const integrationContext = {
    Number, String, Array, Set, Map, Boolean, JSON, Math,
    featureXY: point => point,
    enrichPathCandidatesWithMunicipalities: async candidates => candidates
  };
  const integrationCode = [
    'const PATH_GEOMETRY_JOIN_TOLERANCE_METERS = 6;',
    source.slice(utmStart, utmEnd),
    source.slice(mergeStart, distanceEnd),
    source.slice(lengthStart, lengthEnd),
    source.slice(cleanStart, cleanEnd),
    source.slice(normalizedStart, normalizedEnd),
    source.slice(candidatesStart, wrapperEnd),
    'result=searchAlicanteOfficialPathRoutes;'
  ].join('\n');
  vm.runInNewContext(integrationCode, integrationContext);
  const routeIdExamples = foies.routes;
  const expectedSegmentCount = routeIdExamples.reduce((sum, route) => sum + route.segments.length, 0);
  const homonymousResults = await integrationContext.result(routeIdExamples, 'Camí de les Foies', 'Cami de les Foyes', 'phonetic', foies.score);
  const routeIds = new Set(homonymousResults.map(item => item.officialRouteId));
  if (homonymousResults.length !== 4 || routeIds.size !== 4) {
    throw new Error('V72 must present exactly one complete selectable result per distinct id_vial, not one result per segment or municipality');
  }
  const returnedSegmentCount = homonymousResults.reduce((sum, item) => sum + item.segmentCount, 0);
  if (returnedSegmentCount !== expectedSegmentCount || homonymousResults.some(item => item.pathRouteIds.length !== 1 || item.pathDisconnectedPartsCount < 1)) {
    throw new Error('V72 must consolidate all published geometry components for each id_vial into one route card');
  }
  if (new Set(homonymousResults.map(item => item.pathRouteId)).size !== 4) {
    throw new Error('V72 must preserve different homonymous id_vial values as separate selectable route cards');
  }
  if (!source.includes('matchKind === \'phonetic\'') || !source.includes('requiresPathChoice = pathResults && candidates.some(candidate => candidate.matchKind === \'phonetic\')')) {
    throw new Error('V72 phonetic results must remain suggestions and require the user to select one; never auto-select a fuzzy match');
  }
  if (!sw.includes('./caminos-alicante.json?v=72') || !sw.includes('localizador-cv-shell-v72') || !sw.includes('./manifest.json?v=72') || !sw.includes('./manifest.webmanifest?v=72')) {
    throw new Error('V72 service worker must preload the Alicante route dataset and use a fully versioned shell');
  }
  console.log(JSON.stringify({
    v72AlicanteOnly:true,
    v72InventoryRoutes:data.routeCount,
    v72InventorySegments:data.segmentCount,
    v72ExactNameSearch:true,
    v72ExactHomonymousIds:exactFoies.exact.length,
    v72PhoneticSuggestions:true,
    v72FoiesHomonymousVialIds:routeIds.size,
    v72ReconstructedFoiesChoices:homonymousResults.length,
    v72AllFoiesSegmentsConsolidated:returnedSegmentCount===expectedSegmentCount,
    v72PhoneticChoiceRequired:true,
    v72ProvinceSelectorRemoved:true
  }));
})().catch(error => { console.error(error && error.stack || error); process.exitCode = 1; });
