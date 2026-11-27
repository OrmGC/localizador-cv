'use strict';

const CONFIG = {
  wfsUrl: 'https://terramapas.icv.gva.es/0901_Viarias',
  strictAccuracyMeters: 5,
  gpsTimeoutMs: 65000,
  searchRadiusMeters: 2200,
  roadSnapLimitMeters: 55,
  streetSnapLimitMeters: 125,
  portalSnapLimitMeters: 85,
  pkMarkerSnapLimitMeters: 35,
  pathSnapLimitMeters: 35,
  maxFeatures: 1500
};

const $ = id => document.getElementById(id);
const state = {
  watchId: null,
  timerId: null,
  bestPosition: null,
  currentPosition: null,
  match: null,
  acceptedLowAccuracy: false,
  busy: false,
  toastTimer: null,
  pathsLayerDiscovery: null
};

function setGpsStatus(message, tone = 'muted') {
  const dot = $('gpsStatus').querySelector('.status-dot');
  dot.className = `status-dot ${tone}`;
  $('gpsStatusText').textContent = message;
}

function toast(message) {
  const node = $('toast');
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => node.classList.remove('show'), 2300);
}

function setBusy(isBusy, buttonLabel) {
  state.busy = isBusy;
  $('locateButton').disabled = isBusy;
  $('locateButtonText').textContent = buttonLabel || (isBusy ? 'Buscando posición…' : 'Localizar mi posición');
}

function updateAccuracy(position) {
  const accuracy = Number(position.coords.accuracy);
  $('accuracyRow').hidden = false;
  $('accuracyValue').textContent = Number.isFinite(accuracy) ? `± ${accuracy.toFixed(1)} metros` : 'No disponible';
  $('accuracyBar').style.width = `${Math.max(3, Math.min(100, (1 - Math.min(accuracy, 50) / 50) * 100))}%`;
  const accurate = Number.isFinite(accuracy) && accuracy <= CONFIG.strictAccuracyMeters;
  $('precisionPill').textContent = accurate ? 'Umbral ≤ 5 m' : 'Precisión > 5 m';
  $('precisionPill').classList.toggle('warning', !accurate);
  $('accuracyBar').style.background = accurate ? '#22a47d' : '#d89a39';
  $('accuracyWarning').hidden = accurate;
  if (!accurate) {
    $('accuracyWarningText').textContent = state.acceptedLowAccuracy
      ? `Has aceptado continuar con una precisión comunicada de ± ${accuracy.toFixed(1)} metros. El resultado queda marcado como de baja precisión.`
      : `Android comunica ± ${accuracy.toFixed(1)} metros. La app no validará automáticamente esta posición: espera a mejorar o acepta expresamente continuar. En interiores, el umbral estricto puede bloquear la localización; aceptar esta lectura puede ser más práctico, aunque será menos precisa.`;
    $('approxButton').hidden = state.acceptedLowAccuracy || !state.bestPosition;
  } else {
    $('approxButton').hidden = true;
  }
}

function stopWatching() {
  if (state.watchId !== null) navigator.geolocation.clearWatch(state.watchId);
  if (state.timerId !== null) clearTimeout(state.timerId);
  state.watchId = null;
  state.timerId = null;
}

function startLocation() {
  if (!('geolocation' in navigator)) {
    setGpsStatus('Este navegador no ofrece geolocalización.', 'error');
    return;
  }
  if (!window.isSecureContext) {
    setGpsStatus('La ubicación requiere que la app se abra mediante HTTPS.', 'error');
    toast('Abre la PWA desde una dirección HTTPS.');
    return;
  }
  stopWatching();
  state.bestPosition = null;
  state.currentPosition = null;
  state.match = null;
  state.acceptedLowAccuracy = false;
  $('approxButton').hidden = true;
  $('accuracyWarning').hidden = true;
  $('coordinatesCard').hidden = true;
  $('resultCard').hidden = true;
  $('accuracyRow').hidden = true;
  setBusy(true, 'Buscando señal GPS…');
  setGpsStatus('Solicitando permiso y buscando una lectura de 5 m o mejor. Mantén el móvil con el cielo despejado.', 'waiting');

  state.watchId = navigator.geolocation.watchPosition(onPosition, onLocationError, {
    enableHighAccuracy: true,
    maximumAge: 0,
    timeout: 30000
  });
  state.timerId = setTimeout(() => {
    stopWatching();
    setBusy(false);
    if (state.bestPosition) {
      const accuracy = state.bestPosition.coords.accuracy;
      setGpsStatus(`No se ha alcanzado el umbral de 5 metros. La mejor lectura es ± ${accuracy.toFixed(1)} metros.`, 'error');
      $('accuracyWarning').hidden = false;
      $('approxButton').hidden = false;
      $('locateButtonText').textContent = 'Volver a intentar';
    } else {
      setGpsStatus('No se ha recibido una posición. Comprueba los permisos y vuelve a intentarlo.', 'error');
      $('locateButtonText').textContent = 'Reintentar localización';
    }
  }, CONFIG.gpsTimeoutMs);
}

function onPosition(position) {
  const accuracy = Number(position.coords.accuracy);
  if (!state.bestPosition || accuracy < state.bestPosition.coords.accuracy) state.bestPosition = position;
  updateAccuracy(state.bestPosition);
  const currentAccuracy = state.bestPosition.coords.accuracy;
  setGpsStatus(`Señal recibida. Precisión comunicada: ± ${currentAccuracy.toFixed(1)} metros. ${currentAccuracy <= CONFIG.strictAccuracyMeters ? 'Umbral cumplido.' : 'Esperando una lectura de 5 metros o mejor…'}`, currentAccuracy <= CONFIG.strictAccuracyMeters ? 'good' : 'waiting');

  if (currentAccuracy <= CONFIG.strictAccuracyMeters && !state.match) {
    stopWatching();
    state.currentPosition = state.bestPosition;
    $('approxButton').hidden = true;
    setBusy(true, 'Consultando cartografía…');
    showCoordinates(state.currentPosition);
    runLookup(state.currentPosition, true);
  }
}

function onLocationError(error) {
  stopWatching();
  setBusy(false);
  let message = 'No se ha podido obtener la ubicación.';
  if (error.code === 1) message = 'Permiso de ubicación denegado. Actívalo para este sitio en los ajustes de Chrome.';
  else if (error.code === 2) message = 'No hay una señal de ubicación disponible. Comprueba que el GPS esté activado.';
  else if (error.code === 3) message = 'El GPS ha tardado demasiado. Inténtalo en una zona abierta.';
  setGpsStatus(message, 'error');
  $('locateButtonText').textContent = 'Reintentar localización';
}

function useApproximatePosition() {
  if (!state.bestPosition) return;
  const accuracy = Number(state.bestPosition.coords.accuracy);
  if (!Number.isFinite(accuracy) || accuracy <= CONFIG.strictAccuracyMeters) return;
  state.acceptedLowAccuracy = true;
  state.currentPosition = state.bestPosition;
  stopWatching();
  $('approxButton').hidden = true;
  updateAccuracy(state.currentPosition);
  $('accuracyWarning').hidden = false;
  showCoordinates(state.currentPosition);
  setBusy(true, 'Consultando cartografía…');
  setGpsStatus(`Has aceptado continuar con una precisión de ± ${accuracy.toFixed(1)} metros, superior a 5 metros.`, 'error');
  runLookup(state.currentPosition, false);
}

function acquisitionDate(position) {
  const stamp = Number(position && position.timestamp);
  return new Date(Number.isFinite(stamp) && stamp > 0 ? stamp : Date.now());
}

function formatAcquisitionTime(position) {
  return new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'medium', timeStyle: 'medium'
  }).format(acquisitionDate(position));
}

function showCoordinates(position) {
  const lat = position.coords.latitude;
  const lon = position.coords.longitude;
  $('latitudeValue').textContent = lat.toFixed(7);
  $('longitudeValue').textContent = lon.toFixed(7);
  $('coordinateAccuracy').textContent = `Precisión GPS: ± ${position.coords.accuracy.toFixed(1)} metros`;
  $('acquisitionTime').textContent = formatAcquisitionTime(position);
  $('coordinatesCard').hidden = false;
}

// The official datasets are stored in ETRS89 / UTM zone 30 (EPSG:25830).
// Use that native metric CRS for both WFS BBOX queries and local distances.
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

function getProperty(props, aliases) {
  if (!props) return undefined;
  const keys = Object.keys(props);
  for (const alias of aliases) {
    const match = keys.find(key => key.toLowerCase() === alias.toLowerCase());
    if (match && props[match] !== null && props[match] !== undefined && String(props[match]).trim() !== '') return props[match];
  }
  return undefined;
}

function normId(value) {
  return value === undefined || value === null ? '' : String(value).trim().toLowerCase();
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

function formatPk(km) {
  if (!Number.isFinite(km)) return 'No disponible';
  const totalMetres = Math.round(km * 1000);
  const wholeKm = Math.floor(totalMetres / 1000);
  const metres = Math.abs(totalMetres % 1000);
  return `PK ${wholeKm}+${String(metres).padStart(3, '0')}`;
}

function xmlLocalName(node) {
  return String(node && (node.localName || node.nodeName) || '').split(':').pop();
}

function xmlChildren(node) {
  return Array.from(node && node.children ? node.children : []);
}

function gmlNumberPairs(text, dimension = 2) {
  const values = String(text || '').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
  const points = [];
  for (let i = 0; i + 1 < values.length; i += dimension) points.push([values[i], values[i + 1]]);
  return points;
}

function gmlGeometry(node) {
  if (!node) return null;
  const name = xmlLocalName(node);
  const descendants = Array.from(node.getElementsByTagNameNS('*', '*'));
  const findFirst = names => descendants.find(item => names.includes(xmlLocalName(item)));
  const nodeDimension = Number(node.getAttribute && (node.getAttribute('srsDimension') || node.getAttribute('dimension'))) || 0;
  const posList = findFirst(['posList', 'coordinates']);
  // ICV viaria geometries are 3D (X, Y, Z). In GML the srsDimension
  // attribute is commonly declared on posList/pos, not on LineString.
  // Read it from the actual coordinate element to avoid pairing Z with X.
  const listDimension = Number(posList && (posList.getAttribute('srsDimension') || posList.getAttribute('dimension'))) || nodeDimension || 2;
  const positions = posList ? gmlNumberPairs(posList.textContent, listDimension) : [];
  if (name === 'Point') {
    const pos = findFirst(['pos', 'coordinates']);
    const pointDimension = Number(pos && (pos.getAttribute('srsDimension') || pos.getAttribute('dimension'))) || nodeDimension || 2;
    const coords = pos ? gmlNumberPairs(pos.textContent, pointDimension) : positions;
    return coords.length ? { type: 'Point', coordinates: coords[0] } : null;
  }
  if (name === 'MultiPoint') {
    const points = descendants.filter(item => xmlLocalName(item) === 'Point').map(gmlGeometry).filter(Boolean).map(item => item.coordinates);
    return points.length ? { type: 'MultiPoint', coordinates: points } : null;
  }
  if (['LineString', 'Curve', 'LineStringSegment'].includes(name)) {
    const coords = positions.length ? positions : descendants.filter(item => xmlLocalName(item) === 'pos').flatMap(item => gmlNumberPairs(item.textContent, srsDimension));
    return coords.length >= 2 ? { type: 'LineString', coordinates: coords } : null;
  }
  if (['MultiLineString', 'MultiCurve'].includes(name)) {
    const lines = descendants.filter(item => ['LineString', 'Curve', 'LineStringSegment'].includes(xmlLocalName(item)))
      .map(gmlGeometry).filter(Boolean).map(item => item.coordinates);
    return lines.length ? { type: 'MultiLineString', coordinates: lines } : null;
  }
  if (name === 'GeometryCollection') {
    const geometries = descendants.map(item => gmlGeometry(item)).filter(Boolean);
    return geometries.length ? { type: 'GeometryCollection', geometries } : null;
  }
  return null;
}

function parseGmlFeatureCollection(xmlText, typeName) {
  const xml = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error(`El WFS devolvió XML no válido para ${typeName}.`);
  const exception = Array.from(xml.getElementsByTagNameNS('*', '*')).find(node =>
    ['ExceptionText', 'ServiceException'].includes(xmlLocalName(node))
  );
  if (exception) throw new Error(`${typeName}: ${exception.textContent.trim() || 'excepción WFS sin detalle'}`);
  const members = [
    ...Array.from(xml.getElementsByTagNameNS('*', 'member')),
    ...Array.from(xml.getElementsByTagNameNS('*', 'featureMember'))
  ];
  // GML 3.1 services may group all returned entities in one featureMembers node.
  const groupedMembers = Array.from(xml.getElementsByTagNameNS('*', 'featureMembers'))
    .flatMap(group => xmlChildren(group));
  const featureNodes = [
    ...members.map(member => xmlChildren(member).find(node => !['boundedBy'].includes(xmlLocalName(node)))),
    ...groupedMembers
  ].filter(Boolean);
  const features = [];
  for (const featureNode of featureNodes) {
    if (!featureNode) continue;
    const properties = {};
    let geometry = null;
    for (const propertyNode of xmlChildren(featureNode)) {
      const propertyName = xmlLocalName(propertyNode);
      if (['boundedBy', 'location'].includes(propertyName)) continue;
      const geometryNode = xmlChildren(propertyNode).find(child =>
        /^(Point|MultiPoint|LineString|MultiLineString|Curve|MultiCurve|GeometryCollection)$/.test(xmlLocalName(child))
      );
      if (geometryNode) {
        geometry = gmlGeometry(geometryNode);
      } else if (xmlChildren(propertyNode).length === 0) {
        properties[propertyName] = propertyNode.textContent.trim();
      }
    }
    if (geometry) features.push({ type: 'Feature', properties, geometry });
  }
  if (!featureNodes.length && features.length === 0) throw new Error(`El WFS no devolvió entidades GML reconocibles para ${typeName}.`);
  return features;
}

function wfsExceptionText(body) {
  const source = String(body || '');
  const match = source.match(/<(?:\w+:)?(?:ExceptionText|ServiceException)[^>]*>([\s\S]*?)<\/(?:\w+:)?(?:ExceptionText|ServiceException)>/i);
  if (match) return match[1].replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
  return source.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 260);
}

async function requestWfsVariant(typeName, bbox, maxFeatures, variant) {
  const bboxValue = variant.bboxWithoutCrs
    ? `${bbox.minX},${bbox.minY},${bbox.maxX},${bbox.maxY}`
    : `${bbox.minX},${bbox.minY},${bbox.maxX},${bbox.maxY},EPSG:25830`;
  const params = new URLSearchParams({
    service: 'WFS', version: variant.version, request: 'GetFeature',
    // The ICV data portal documents the KVP parameter as `typename`.
    typename: typeName,
    bbox: bboxValue
  });
  if (variant.includeSrsName) params.set('srsName', 'EPSG:25830');
  if (variant.outputFormat) params.set('outputformat', variant.outputFormat);
  if (variant.version === '2.0.0') params.set('count', String(maxFeatures));
  else params.set('maxFeatures', String(maxFeatures));
  const url = `${CONFIG.wfsUrl}?${params.toString()}`;
  let response;
  try {
    response = await fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store' });
  } catch (_) {
    throw new Error('No se puede conectar con el servicio cartográfico del ICV. Comprueba Internet; también podría existir un bloqueo CORS.');
  }
  const body = await response.text();
  if (!response.ok) {
    const detail = wfsExceptionText(body);
    throw new Error(`HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
  }
  const contentType = String(response.headers && response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('json') || /^[\s]*[\[{]/.test(body)) {
    let data;
    try { data = JSON.parse(body); }
    catch (_) { throw new Error('El WFS indicó formato JSON, pero devolvió contenido JSON no válido.'); }
    if (!Array.isArray(data.features)) throw new Error('La respuesta JSON del WFS no contiene una colección de entidades.');
    return data.features;
  }
  return parseGmlFeatureCollection(body, typeName);
}

async function fetchWfs(typeName, bbox, maxFeatures = CONFIG.maxFeatures) {
  // Some ICV WFS deployments reject JSON output on GetFeature (HTTP 400).
  // Retry with the service's default GML response, then WFS 1.1.0 for legacy compatibility.
  const variants = [
    { version: '2.0.0', outputFormat: 'application/json' },
    { version: '2.0.0', outputFormat: '' },
    // Some WFS implementations reject the optional KVP srsName parameter;
    // the layer's native CRS is still used when omitted.
    { version: '2.0.0', outputFormat: '', bboxWithoutCrs: true },
    { version: '2.0.0', outputFormat: '', includeSrsName: true },
    { version: '1.1.0', outputFormat: 'application/json' },
    { version: '1.1.0', outputFormat: '' },
    { version: '1.1.0', outputFormat: '', bboxWithoutCrs: true }
  ];
  const errors = [];
  for (const variant of variants) {
    try {
      return await requestWfsVariant(typeName, bbox, maxFeatures, variant);
    } catch (error) {
      errors.push(`${variant.version}${variant.outputFormat ? ' JSON' : ' GML'}: ${error.message}`);
      // Do not retry an identical network/CORS failure four times.
      if (/No se puede conectar con el servicio cartográfico/.test(error.message)) break;
    }
  }
  throw new Error(`No se pudo consultar ${typeName}. ${errors.join(' | ')}`);
}

function normalizeLayerText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function getXmlChildText(node, localName) {
  const children = Array.from(node.getElementsByTagNameNS('*', localName));
  return children.length ? children[0].textContent.trim() : '';
}

async function discoverPathsLayer() {
  if (state.pathsLayerDiscovery) return state.pathsLayerDiscovery;
  state.pathsLayerDiscovery = (async () => {
    const params = new URLSearchParams({ service: 'WFS', version: '2.0.0', request: 'GetCapabilities' });
    let response;
    try {
      response = await fetch(`${CONFIG.wfsUrl}?${params.toString()}`, {
        method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
      });
    } catch (_) {
      throw new Error('No se ha podido leer GetCapabilities del WFS para localizar la capa Caminos (posible bloqueo CORS o incidencia del servicio).');
    }
    if (!response.ok) throw new Error(`GetCapabilities respondió HTTP ${response.status}.`);
    const xmlText = await response.text();
    const xml = new DOMParser().parseFromString(xmlText, 'application/xml');
    if (xml.querySelector('parsererror')) throw new Error('El servicio WFS no ha devuelto un documento GetCapabilities válido.');
    const featureTypes = Array.from(xml.getElementsByTagNameNS('*', 'FeatureType')).map(node => ({
      name: getXmlChildText(node, 'Name'),
      title: getXmlChildText(node, 'Title'),
      abstract: getXmlChildText(node, 'Abstract')
    })).filter(item => item.name);
    const matches = featureTypes.map(item => {
      const nameText = normalizeLayerText(item.name);
      const titleText = normalizeLayerText(item.title);
      const combined = `${nameText} ${titleText} ${normalizeLayerText(item.abstract)}`;
      const isCaminos = /\bcaminos?\b/.test(combined) || /\bcamins?\b/.test(combined);
      if (!isCaminos) return null;
      let score = 1;
      if (titleText === 'caminos' || titleText === 'camins') score += 100;
      if (/\.(caminos?|camins?)$/.test(nameText)) score += 80;
      if (/\bcaminos?\b/.test(titleText) || /\bcamins?\b/.test(titleText)) score += 30;
      if (/naturales|senderos|rutas|itinerarios/.test(combined)) score -= 20;
      return { ...item, score };
    }).filter(Boolean).sort((a, b) => b.score - a.score);
    if (!matches.length) {
      throw new Error('El WFS 0901_Viarias no anuncia ninguna capa con nombre o título «Caminos». No se ha asignado un camino por aproximación de otra capa.');
    }
    return matches[0];
  })();
  try {
    return await state.pathsLayerDiscovery;
  } catch (error) {
    state.pathsLayerDiscovery = null;
    throw error;
  }
}

function getPathFeatureName(props) {
  const explicit = getProperty(props, [
    'nombre_camino', 'nom_camino', 'nom_cami', 'nombre_cami', 'nom_camin',
    'nombre', 'name', 'toponimo', 'topònim', 'nom_via', 'nom',
    'denominacion', 'denominació', 'etiqueta', 'label'
  ]);
  if (explicit !== undefined) return String(explicit).trim();
  const key = Object.keys(props || {}).find(candidate =>
    /(nombre|denomin|topon|etiqueta|label|nom.?cam|cam.?nom|^nom$|^name$)/i.test(candidate)
    && props[candidate] !== null && props[candidate] !== undefined
    && String(props[candidate]).trim() !== ''
  );
  return key ? String(props[key]).trim() : '';
}

function nearestCatalogPath(features, userPoint) {
  let best = null;
  for (const feature of features) {
    const parts = geometryLineParts(feature.geometry);
    if (!parts.length) continue;
    const paths = parts.map(part => part.map(featureXY).filter(Boolean)).filter(part => part.length >= 2);
    const projection = nearestPath(userPoint, paths);
    if (projection && (!best || projection.distance < best.projection.distance)) {
      best = {
        feature,
        props: feature.properties || {},
        name: getPathFeatureName(feature.properties || {}),
        projection
      };
    }
  }
  return best;
}

async function queryCatalogPaths(bbox, userPoint) {
  const layer = await discoverPathsLayer();
  const features = await fetchWfs(layer.name, bbox);
  const nearest = nearestCatalogPath(features, userPoint);
  if (!nearest) {
    return { status: 'not-found', layerName: layer.name, layerTitle: layer.title || layer.name, featureCount: features.length, distance: null };
  }
  const withinRange = nearest.projection.distance <= CONFIG.pathSnapLimitMeters;
  return {
    status: withinRange ? 'found' : 'not-found',
    layerName: layer.name,
    layerTitle: layer.title || layer.name,
    featureCount: features.length,
    name: nearest.name || 'Camino del catálogo (sin nombre publicado)',
    distance: nearest.projection.distance,
    nearestName: nearest.name || '',
    nearestDistance: nearest.projection.distance
  };
}

function makeBBox(point, radius) {
  return { minX: point[0] - radius, minY: point[1] - radius, maxX: point[0] + radius, maxY: point[1] + radius };
}

function catalogSegmentClass(props) {
  const hierarchy = normalizeLayerText(getProperty(props, [
    'jerarquia_cas', 'jerarquia_val', 'jerarquia', 'jerarquía_cas', 'jerarquía_val'
  ]) || '');
  const physicalClass = normalizeLayerText(getProperty(props, [
    'clase_cas', 'clase_val', 'clase', 'clase_vial'
  ]) || '');
  const vialType = normalizeLayerText(getProperty(props, [
    'dtipovial', 'tipo_vial', 'tipovial', 'tipo'
  ]) || '');
  const combined = `${hierarchy} ${physicalClass} ${vialType}`;
  const majorRoadHierarchy = /autopista|autovia|red basica|red local|via colectora/.test(hierarchy);
  // Camino-Vial urbano is an explicit urban classification. A main
  // catalog hierarchy (e.g. Red local) remains a road even when its physical
  // section is marked Urbano as it crosses a town.
  const explicitUrbanHierarchy = /camino-vial urbano|cami-vial urba/.test(hierarchy);
  const urbanClass = /\burbano\b|\burba\b/.test(`${physicalClass} ${vialType}`);
  const urban = explicitUrbanHierarchy || (urbanClass && !majorRoadHierarchy);
  const servicePath = /camino de servicio|cami de servei|auxiliar-camino|auxiliar-cami/.test(combined);
  const path = !urban && !majorRoadHierarchy && (/\bcamino\b|\bcami\b/.test(combined) || servicePath);
  // The ICV model differentiates Urban, Camino and Camino-Vial urbano
  // from the road hierarchies (Autopista, Red básica/local, Vía colectora).
  return { urban, path, servicePath, majorRoadHierarchy, hierarchy, physicalClass, vialType };
}

function projectFeatureLines(feature, userPoint) {
  const parts = geometryLineParts(feature.geometry);
  if (!parts.length) return null;
  const paths = parts.map(part => part.map(featureXY).filter(Boolean)).filter(part => part.length >= 2);
  const projection = nearestPath(userPoint, paths);
  return projection ? { paths, projection } : null;
}

function roadCandidates(features, userPoint) {
  const groups = new Map();
  let nearestUrban = null;
  let nearestPathCandidate = null;
  for (const feature of features) {
    const props = feature.properties || {};
    const id = normId(getProperty(props, ['id_vial', 'ID_VIAL', 'idvial']));
    const classification = catalogSegmentClass(props);
    const projected = projectFeatureLines(feature, userPoint);
    if (!projected) continue;

    const candidate = { id, props, paths: projected.paths, projection: projected.projection, classification };
    if (classification.urban) {
      if (!nearestUrban || candidate.projection.distance < nearestUrban.projection.distance) nearestUrban = candidate;
      continue;
    }
    if (classification.path) {
      if (!nearestPathCandidate || candidate.projection.distance < nearestPathCandidate.projection.distance) nearestPathCandidate = candidate;
      continue;
    }

    const categoryKey = `${classification.hierarchy}|${classification.physicalClass}|${classification.vialType}`;
    const key = `${id || `feature-${groups.size}`}|${categoryKey}`;
    if (!groups.has(key)) groups.set(key, { id, props, parts: [], classification });
    groups.get(key).parts.push(...geometryLineParts(feature.geometry));
  }
  let bestRoad = null;
  for (const group of groups.values()) {
    const paths = mergeConnectedLines(group.parts);
    const projection = nearestPath(userPoint, paths);
    if (projection && (!bestRoad || projection.distance < bestRoad.projection.distance)) {
      bestRoad = { ...group, paths, projection };
    }
  }
  return { road: bestRoad, urban: nearestUrban, path: nearestPathCandidate };
}

function findNearestPk(features, idVial, userPoint) {
  const matches = [];
  for (const feature of features) {
    const props = feature.properties || {};
    const id = normId(getProperty(props, ['id_vial', 'ID_VIAL', 'idvial']));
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
    const id = normId(getProperty(props, ['id_vial', 'ID_VIAL', 'idvial']));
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
  if (span < 1 || span > 3000 || kmSpan > 5) return null;
  const ratio = (here - before.along) / span;
  const km = before.km + ratio * (after.km - before.km);
  return { km, before, after, span };
}

function nearestStreet(features, userPoint) {
  let best = null;
  for (const feature of features) {
    const props = feature.properties || {};
    const parts = geometryLineParts(feature.geometry);
    if (!parts.length) continue;
    const paths = parts.map(part => part.map(featureXY).filter(Boolean)).filter(part => part.length >= 2);
    const projection = nearestPath(userPoint, paths);
    if (projection && (!best || projection.distance < best.projection.distance)) best = { feature, props, projection, id: normId(getProperty(props, ['id_vial', 'id_tramo', 'id'])), name: getProperty(props, ['nombre', 'name', 'nom_via', 'nom_calle', 'via']) };
  }
  return best;
}

function nearestPortal(features, street, userPoint) {
  const portals = [];
  for (const feature of features) {
    const props = feature.properties || {};
    const xy = pointFromFeature(feature);
    if (!xy) continue;
    const rawType = getProperty(props, ['dtipo_porpK', 'dtipo_porpk', 'tipo', 'tipo_elemento']);
    const type = normalizeLayerText(rawType || '');
    const num = getProperty(props, ['Portal_label', 'portal_label', 'numero_portal', 'numero', 'num_portal', 'portal']);
    const extension = getProperty(props, ['extension', 'ext']);
    // The ICV model defines dtipo_porpK as an integer coded domain (Portal/Pk).
    // Text labels can be filtered directly. Numeric codes are not guessed here:
    // retain only records carrying a portal label/extension, or no type at all.
    const explicitPk = /(^|\b)(pk|punto kilometrico)(\b|$)/.test(type);
    const numericCode = /^\d+$/.test(type);
    const hasPortalFields = Boolean(getProperty(props, ['Portal_label', 'portal_label']) || extension);
    if (explicitPk || (type && !numericCode && !/portal/.test(type))) continue;
    if (numericCode && !hasPortalFields) continue;
    const id = normId(getProperty(props, ['id_vial', 'idvial']));
    const name = getProperty(props, ['nombre', 'name', 'nom_via', 'nom_calle']);
    const sameStreet = street && street.id && id && id === street.id;
    const sameName = street && street.name && name && String(name).toLocaleLowerCase() === String(street.name).toLocaleLowerCase();
    const number = num ? `${num}${extension && !String(num).includes(String(extension)) ? ` ${extension}` : ''}`.trim() : null;
    portals.push({ feature, props, xy, id, name, number, distance: distance(userPoint, xy), sameStreet: Boolean(sameStreet || sameName) });
  }
  portals.sort((a, b) => Number(b.sameStreet) - Number(a.sameStreet) || a.distance - b.distance);
  return portals[0] || null;
}

function fieldName(features, propsAliases) {
  for (const feature of features) {
    const value = getProperty(feature.properties || {}, propsAliases);
    if (value) return String(value);
  }
  return '';
}

async function runLookup(position, strictAccuracy) {
  try {
    const match = await lookupLocation(position, strictAccuracy);
    displayMatch(match);
    setBusy(false);
    $('locateButtonText').textContent = 'Actualizar mi posición';
    if (match.type === 'not-found') setGpsStatus('Coordenadas capturadas; no se ha localizado una vía o portal cercano en las capas consultadas.', 'error');
    else setGpsStatus('Consulta cartográfica completada.', strictAccuracy ? 'good' : 'error');
  } catch (error) {
    setBusy(false);
    $('locateButtonText').textContent = 'Reintentar consulta';
    setGpsStatus(`No se ha podido completar la consulta cartográfica: ${error.message}`, 'error');
    $('resultCard').hidden = true;
  }
}

async function lookupLocation(position, strictAccuracy) {
  const lat = position.coords.latitude;
  const lon = position.coords.longitude;
  const userPoint = lonLatToUtm30(lon, lat);
  const accuracy = position.coords.accuracy;
  const roadBBox = makeBBox(userPoint, CONFIG.searchRadiusMeters);
  const urbanBBox = makeBBox(userPoint, 450);
  setGpsStatus('Consultando PKs, carreteras, caminos y callejero del ICV…', 'waiting');

  const requests = await Promise.all([
    fetchWfs('CatalogoViarioCV.PKs', roadBBox).then(features => ({ features })).catch(error => ({ error })),
    fetchWfs('CatalogoViarioCV.RedCarreteras', roadBBox).then(features => ({ features })).catch(error => ({ error })),
    fetchWfs('Callejero.Portales', urbanBBox).then(features => ({ features })).catch(error => ({ error })),
    fetchWfs('Callejero.Calles', urbanBBox).then(features => ({ features })).catch(error => ({ error })),
    queryCatalogPaths(roadBBox, userPoint).then(paths => ({ paths })).catch(pathError => ({ pathError }))
  ]);
  const [pkResult, roadResult, portalResult, streetResult, pathsResult] = requests;
  const baseResults = [pkResult, roadResult, portalResult, streetResult];
  const anySuccess = baseResults.some(item => Array.isArray(item.features));
  if (!anySuccess) {
    const detail = baseResults.map(item => item.error && item.error.message).filter(Boolean).join(' ');
    throw new Error(detail || 'No se han podido consultar las capas del ICV.');
  }

  const pathInfo = pathsResult.paths || {
    status: 'unavailable',
    layerName: 'Capa Caminos',
    layerTitle: 'Caminos',
    error: pathsResult.pathError ? pathsResult.pathError.message : 'La consulta de Caminos no ha devuelto datos.'
  };
  const pkFeatures = pkResult.features || [];
  const roadFeatures = roadResult.features || [];
  const portalFeatures = portalResult.features || [];
  const streetFeatures = streetResult.features || [];
  const catalogCandidates = roadCandidates(roadFeatures, userPoint);
  const road = catalogCandidates.road;
  const catalogUrban = catalogCandidates.urban;
  const matchedPkList = findNearestPk(pkFeatures, road ? road.id : '', userPoint);
  const nearestPk = matchedPkList[0] || null;

  // Only road hierarchies from the ICV catalog (highway/basic/local/collector)
  // can win as a road result. Urban and Camino segments are routed to the
  // Callejero/path logic below instead of being mislabeled as a road.
  if (road && road.projection.distance <= CONFIG.roadSnapLimitMeters) {
    const interpolated = interpolatePk(pkFeatures, road, userPoint);
    const roadCode = fieldName([{ properties: road.props }], [
      'designacion', 'designació', 'codigo', 'codi', 'cod_carretera', 'carretera', 'clau', 'id_vial'
    ]);
    const roadName = fieldName([{ properties: road.props }], [
      'nom_actual_catvias', 'nombre', 'name', 'denominacion', 'denominació', 'Carretera'
    ]) || (nearestPk && nearestPk.roadName) || (roadCode ? `Carretera ${roadCode}` : 'Carretera del Catálogo del Sistema Viario');
    return {
      type: 'road', roadName, roadCode: roadCode && roadCode !== roadName ? roadCode : '',
      interpolated, nearestPk, roadDistance: road.projection.distance,
      accuracy, strictAccuracy, position, pathInfo,
      roadPriority: pathInfo.status === 'found' || Boolean(catalogCandidates.path && catalogCandidates.path.projection.distance <= CONFIG.pathSnapLimitMeters),
      sourceCounts: { pks: pkFeatures.length, roads: roadFeatures.length }
    };
  }

  const street = nearestStreet(streetFeatures, userPoint);
  const portal = nearestPortal(portalFeatures, street, userPoint);
  const streetName = (street && street.name) || (portal && portal.name) || '';
  const streetDistance = street ? street.projection.distance : null;
  const portalUsable = portal && portal.distance <= CONFIG.portalSnapLimitMeters && (portal.sameStreet || !streetName || portal.distance <= 18);
  const streetUsable = street && streetDistance <= CONFIG.streetSnapLimitMeters;
  if (streetUsable || portalUsable) {
    return {
      type: 'street', streetName: streetName || 'Callejero Digital Normalizado',
      number: portalUsable ? portal.number : null,
      portalDistance: portalUsable ? portal.distance : null,
      streetDistance, accuracy, strictAccuracy, position,
      // A street/portal match is an urban address. Do not expose a nearby
      // Caminos feature as though it were the current street.
      pathInfo: { ...pathInfo, status: 'suppressed-by-street' },
      streetSource: 'Callejero Digital Normalizado',
      sourceCounts: { portals: portalFeatures.length, streets: streetFeatures.length }
    };
  }

  // Fallback for an urban segment present in RedCarreteras when the matching
  // street/portal feature was not returned by the Callejero request.
  if (catalogUrban && catalogUrban.projection.distance <= CONFIG.streetSnapLimitMeters) {
    const urbanName = getProperty(catalogUrban.props, [
      'nombre', 'name', 'nom_via', 'nom_calle', 'denominacion', 'denominació'
    ]);
    return {
      type: 'street', streetName: urbanName ? String(urbanName) : 'Vía urbana sin nombre publicado', number: null,
      portalDistance: null, streetDistance: catalogUrban.projection.distance,
      accuracy, strictAccuracy, position,
      pathInfo: { ...pathInfo, status: 'suppressed-by-street' },
      streetSource: 'Catálogo del Sistema Viario · tramo clasificado como urbano',
      sourceCounts: { portals: portalFeatures.length, streets: streetFeatures.length }
    };
  }

  return {
    type: 'not-found', accuracy, strictAccuracy, position, pathInfo,
    nearestRoadDistance: road ? road.projection.distance : null,
    note: 'No se ha encontrado un eje del catálogo viario ni una dirección del callejero dentro del radio de búsqueda.'
  };
}

function metres(value) { return Number.isFinite(value) ? `${value.toFixed(1)} m` : 'No disponible'; }

function displayPathInfo(pathInfo, position, matchType) {
  $('pathResult').hidden = matchType === 'street';
  if (matchType === 'street') return;
  const info = pathInfo || { status: 'unavailable', layerTitle: 'Caminos', error: 'Sin datos de consulta.' };
  $('pathLayerName').textContent = info.layerTitle || info.layerName || 'Caminos';
  $('pathCoordinates').textContent = `${position.coords.latitude.toFixed(7)}, ${position.coords.longitude.toFixed(7)}`;
  $('pathResult').classList.toggle('path-found', info.status === 'found');
  $('pathResult').classList.toggle('path-unavailable', info.status === 'unavailable');
  if (info.status === 'found') {
    $('pathName').textContent = info.name || 'Camino del catálogo';
    $('pathDistance').textContent = metres(info.distance);
    $('pathStatus').textContent = `Coincidencia localizada (≤ ${CONFIG.pathSnapLimitMeters} m)`;
  } else if (info.status === 'suppressed-by-street') {
    $('pathName').textContent = 'No se clasifica como camino: se ha identificado una calle urbana';
    $('pathDistance').textContent = 'No aplicable';
    $('pathStatus').textContent = 'Prioridad del Callejero Digital Normalizado';
  } else if (info.status === 'not-found') {
    $('pathName').textContent = info.nearestName
      ? `No estás sobre el camino «${info.nearestName}»`
      : 'No se ha detectado un camino próximo';
    $('pathDistance').textContent = info.nearestDistance === null || info.nearestDistance === undefined
      ? 'No disponible' : `${metres(info.nearestDistance)} (el más próximo)`;
    $('pathStatus').textContent = `Sin coincidencia dentro de ${CONFIG.pathSnapLimitMeters} m`;
  } else {
    $('pathName').textContent = 'No se ha podido consultar la capa Caminos';
    $('pathDistance').textContent = 'No disponible';
    $('pathStatus').textContent = 'Consulta no disponible';
    $('pathLayerName').textContent = 'Capa no localizada en WFS';
  }
}

function displayMatch(match) {
  state.match = match;
  $('resultCard').hidden = false;
  $('roadResult').hidden = match.type !== 'road';
  $('streetResult').hidden = match.type !== 'street';
  $('resultTitle').textContent = match.type === 'road' ? 'Punto kilométrico localizado'
    : match.type === 'street' ? 'Dirección localizada'
      : match.pathInfo && match.pathInfo.status === 'found' ? 'Camino localizado' : 'Sin coincidencia próxima';
  const badge = $('resultBadge');
  badge.textContent = match.strictAccuracy ? 'GPS ≤ 5 m' : 'GPS > 5 m';
  badge.classList.toggle('warning', !match.strictAccuracy);
  $('resultNote').className = 'result-note';
  displayPathInfo(match.pathInfo, match.position, match.type);
  if (match.type === 'road') {
    $('roadName').textContent = match.roadName;
    $('roadCodeRow').hidden = !match.roadCode;
    $('roadCode').textContent = match.roadCode || '—';
    $('roadDistance').textContent = metres(match.roadDistance);
    $('pkDistance').textContent = match.nearestPk ? metres(match.nearestPk.distance) : 'No disponible';
    $('pkReference').textContent = match.nearestPk && match.nearestPk.numberRaw !== undefined ? `PK ${match.nearestPk.numberRaw}` : 'No se encontró un hito PK';
    if (match.interpolated) {
      $('pkValue').textContent = formatPk(match.interpolated.km);
      $('pkMethod').textContent = 'Estimación interpolada entre dos hitos oficiales del mismo vial';
      $('resultNote').textContent = 'El PK mostrado es una interpolación geométrica sobre el eje cartográfico. No es un valor emitido directamente por el ICV ni un PK certificado. El hito oficial más próximo se indica como referencia.';
    } else if (match.nearestPk && match.nearestPk.numberRaw !== undefined) {
      $('pkValue').textContent = `PK ${match.nearestPk.numberRaw}`;
      $('pkMethod').textContent = 'Hito kilométrico oficial más próximo';
      $('resultNote').textContent = 'Este es el PK registrado del hito más cercano, no necesariamente el PK exacto de tu posición. No se han encontrado dos hitos válidos para interpolar en el mismo eje.';
    } else {
      $('pkValue').textContent = 'No disponible';
      $('pkMethod').textContent = 'Carretera identificada sin un hito PK consultable próximo';
      $('resultNote').textContent = 'El eje de carretera coincide con tu posición, pero el servicio no ha devuelto un hito PK utilizable en el entorno consultado.';
    }
    if (match.roadPriority) {
      $('resultNote').textContent += ' Prioridad aplicada: estás en una intersección o proximidad coincidente con un camino; se muestra como resultado principal la CARRETERA del Catálogo del Sistema Viario. El camino se conserva en su apartado informativo.';
    }
  } else if (match.type === 'street') {
    $('roadCodeRow').hidden = true;
    $('streetName').textContent = match.streetName;
    $('streetNumber').textContent = match.number || 'No identificado';
    $('streetMethod').textContent = match.streetSource && match.streetSource.startsWith('Catálogo')
      ? match.streetSource
      : match.number ? 'Portal más próximo del Callejero Digital Normalizado' : 'Se ha localizado la calle, pero no un número de portal fiable';
    $('portalDistance').textContent = match.portalDistance === null ? 'No disponible' : metres(match.portalDistance);
    $('streetDistance').textContent = match.streetDistance === null ? 'No disponible' : metres(match.streetDistance);
    $('resultNote').textContent = match.streetSource && match.streetSource.startsWith('Catálogo')
      ? 'La posición coincide con un tramo que el Catálogo del Sistema Viario clasifica como vía urbana. No se asigna número de portal porque no se ha podido confirmar uno en el Callejero.'
      : match.number
        ? 'La dirección se ha asociado al portal más próximo del callejero oficial. La distancia indica la separación entre la posición GPS y el punto cartográfico del portal.'
        : 'Se ha identificado el eje de calle, pero no existe un portal suficientemente próximo para asignar un número sin riesgo de error.';
  } else {
    $('roadCodeRow').hidden = true;
    $('resultNote').textContent = match.note;
  }
  if (match.type !== 'street' && match.pathInfo && match.pathInfo.status === 'unavailable') {
    $('resultNote').textContent += ` La capa Caminos no ha podido verificarse: ${match.pathInfo.error}`;
  }
  if (!match.strictAccuracy) {
    $('resultNote').textContent = `BAJA PRECISIÓN ACEPTADA: Android comunicó ± ${match.accuracy.toFixed(1)} metros, por encima del umbral estricto de 5 metros. La ubicación se ha consultado porque has pulsado «Aceptar de todos modos». ${$('resultNote').textContent}`;
    $('resultNote').classList.remove('good');
  } else {
    $('resultNote').classList.add('good');
  }
}

function resultAsText() {
  const p = state.currentPosition;
  if (!p) return '';
  const coords = `Fecha y hora de adquisición: ${formatAcquisitionTime(p)}\nLatitud: ${p.coords.latitude.toFixed(7)}\nLongitud: ${p.coords.longitude.toFixed(7)}\nPrecisión GPS: ± ${p.coords.accuracy.toFixed(1)} metros${p.coords.accuracy > CONFIG.strictAccuracyMeters ? ' (baja precisión aceptada manualmente)' : ' (umbral de 5 metros cumplido)'}`;
  const match = state.match;
  if (!match) return coords;
  let details = '';
  if (match.type === 'road') {
    const pk = match.interpolated ? `${formatPk(match.interpolated.km)} (interpolado)` : match.nearestPk ? `PK ${match.nearestPk.numberRaw} (hito más próximo)` : 'No disponible';
    details = `\nCarretera: ${match.roadName}${match.roadCode ? `\nCódigo / designación: ${match.roadCode}` : ''}\nPunto kilométrico: ${pk}\nDistancia al eje viario: ${metres(match.roadDistance)}\nPK oficial de referencia: ${match.nearestPk ? match.nearestPk.numberRaw : 'No disponible'}\nDistancia al hito PK: ${match.nearestPk ? metres(match.nearestPk.distance) : 'No disponible'}`;
  } else if (match.type === 'street') {
    details = `\nCalle: ${match.streetName}\nFuente: ${match.streetSource || 'Callejero Digital Normalizado'}\nNúmero: ${match.number || 'No identificado'}\nDistancia al portal: ${match.portalDistance === null ? 'No disponible' : metres(match.portalDistance)}\nDistancia al eje de calle: ${match.streetDistance === null ? 'No disponible' : metres(match.streetDistance)}`;
  } else {
    details = `\nResultado viario: ${match.note || 'Sin coincidencia próxima'}`;
  }
  const pathInfo = match.pathInfo || {};
  const pathText = match.type === 'street'
    ? '\nCapa Caminos: no utilizada; la posición se ha identificado como vía urbana mediante el callejero.'
    : pathInfo.status === 'found'
    ? `\nCamino del catálogo: ${pathInfo.name}\nCapa: ${pathInfo.layerTitle || pathInfo.layerName}\nDistancia al eje del camino: ${metres(pathInfo.distance)}`
    : pathInfo.status === 'not-found'
      ? `\nCaminos: no se detecta coincidencia sobre la capa (${pathInfo.layerTitle || pathInfo.layerName}).${pathInfo.nearestName ? ` Camino más próximo: ${pathInfo.nearestName} a ${metres(pathInfo.nearestDistance)}.` : ''}`
      : `\nCaminos: consulta no disponible (${pathInfo.error || 'sin detalles'}).`;
  return `${coords}${details}${pathText}\n\nFuente: Institut Cartogràfic Valencià · Servicio WFS 0901_Viarias.`;
}

function reportSections() {
  const p = state.currentPosition;
  const match = state.match;
  const accuracy = p.coords.accuracy;
  const sections = [
    { type: 'heading', text: 'ADQUISICIÓN DE LA POSICIÓN' },
    { type: 'row', text: `Fecha y hora: ${formatAcquisitionTime(p)}` },
    { type: 'row', text: `Precisión GPS: ± ${accuracy.toFixed(1)} metros` },
    { type: 'row', text: `Validación: ${accuracy <= CONFIG.strictAccuracyMeters ? 'umbral estricto de 5 m cumplido' : 'baja precisión aceptada manualmente'}` },
    { type: 'heading', text: 'COORDENADAS GEOGRÁFICAS · WGS84' },
    { type: 'row', text: `Latitud: ${p.coords.latitude.toFixed(7)}` },
    { type: 'row', text: `Longitud: ${p.coords.longitude.toFixed(7)}` }
  ];
  if (match.type === 'road') {
    const pk = match.interpolated ? `${formatPk(match.interpolated.km)} · estimación interpolada` : match.nearestPk ? `PK ${match.nearestPk.numberRaw} · hito oficial más próximo` : 'No disponible';
    sections.push(
      { type: 'heading', text: 'CARRETERA · CATÁLOGO DEL SISTEMA VIARIO' },
      { type: 'row', text: `Carretera: ${match.roadName}` },
      ...(match.roadCode ? [{ type: 'row', text: `Código / designación: ${match.roadCode}` }] : []),
      { type: 'row', text: `Punto kilométrico: ${pk}` },
      { type: 'row', text: `Distancia al eje: ${metres(match.roadDistance)}` },
      { type: 'row', text: `Hito PK de referencia: ${match.nearestPk ? match.nearestPk.numberRaw : 'No disponible'}` },
      { type: 'row', text: `Distancia al hito: ${match.nearestPk ? metres(match.nearestPk.distance) : 'No disponible'}` }
    );
  } else if (match.type === 'street') {
    sections.push(
      { type: 'heading', text: 'CALLEJERO DIGITAL NORMALIZADO' },
      { type: 'row', text: `Calle: ${match.streetName}` },
      { type: 'row', text: `Fuente: ${match.streetSource || 'Callejero Digital Normalizado'}` },
      { type: 'row', text: `Número de portal: ${match.number || 'No identificado'}` },
      { type: 'row', text: `Distancia al portal: ${match.portalDistance === null ? 'No disponible' : metres(match.portalDistance)}` },
      { type: 'row', text: `Distancia al eje de calle: ${match.streetDistance === null ? 'No disponible' : metres(match.streetDistance)}` }
    );
  } else {
    sections.push({ type: 'heading', text: 'RESULTADO CARTOGRÁFICO' }, { type: 'row', text: match.note || 'Sin coincidencia próxima.' });
  }
  const pathInfo = match.pathInfo || {};
  if (match.type !== 'street') sections.push({ type: 'heading', text: 'CAMINOS · CARTOGRAFÍA ICV' });
  if (match.type === 'street') {
    // The official Callejero match suppresses nearby Caminos features in an urban street context.
  } else if (pathInfo.status === 'found') {
    sections.push(
      { type: 'row', text: `Nombre del camino: ${pathInfo.name}` },
      { type: 'row', text: `Capa: ${pathInfo.layerTitle || pathInfo.layerName}` },
      { type: 'row', text: `Distancia al eje del camino: ${metres(pathInfo.distance)}` }
    );
  } else if (pathInfo.status === 'not-found') {
    sections.push({ type: 'row', text: `No se detectó coincidencia dentro de ${CONFIG.pathSnapLimitMeters} m.` });
    if (pathInfo.nearestName) sections.push({ type: 'row', text: `Camino más próximo: ${pathInfo.nearestName} · ${metres(pathInfo.nearestDistance)}` });
    sections.push({ type: 'row', text: `Capa consultada: ${pathInfo.layerTitle || pathInfo.layerName}` });
  } else {
    sections.push({ type: 'row', text: `No disponible: ${pathInfo.error || 'No se ha podido consultar la capa Caminos.'}` });
  }
  if (match.strictAccuracy === false) sections.push({ type: 'warning', text: `ADVERTENCIA: ubicación aceptada manualmente con precisión superior a 5 m (± ${accuracy.toFixed(1)} m). Comprueba la posición antes de utilizarla como referencia técnica.` });
  if (match.type === 'road' && match.interpolated) sections.push({ type: 'note', text: 'El PK interpolado es una estimación geométrica y no un dato certificado emitido directamente por el ICV.' });
  sections.push({ type: 'footer', text: 'Fuente: Institut Cartogràfic Valencià · Servicio WFS 0901_Viarias. Coordenadas WGS84.' });
  return sections;
}

function wrapCanvasText(ctx, text, maxWidth) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line);
      line = word;
    } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

function makeReportCanvas() {
  const width = 1080;
  const margin = 64;
  const contentWidth = width - margin * 2;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const sections = reportSections();
  const prepared = [];
  // Header is 170px high; reserve the body card, top padding and bottom padding.
  let height = 194 + 45 + 35;
  for (const item of sections) {
    if (item.type === 'heading') { ctx.font = '700 24px system-ui, sans-serif'; item.lines = wrapCanvasText(ctx, item.text, contentWidth); item.lineHeight = 32; item.gap = 25; }
    else if (item.type === 'warning') { ctx.font = '700 20px system-ui, sans-serif'; item.lines = wrapCanvasText(ctx, item.text, contentWidth - 38); item.lineHeight = 29; item.gap = 15; }
    else if (item.type === 'footer') { ctx.font = '500 18px system-ui, sans-serif'; item.lines = wrapCanvasText(ctx, item.text, contentWidth); item.lineHeight = 25; item.gap = 20; }
    else { ctx.font = '500 22px system-ui, sans-serif'; item.lines = wrapCanvasText(ctx, item.text, contentWidth - 28); item.lineHeight = 31; item.gap = item.type === 'note' ? 13 : 7; }
    item.height = item.lines.length * item.lineHeight + item.gap;
    height += item.height;
    prepared.push(item);
  }
  canvas.width = width;
  canvas.height = height;
  const c = canvas.getContext('2d');
  c.fillStyle = '#eef3f1'; c.fillRect(0, 0, width, height);
  c.fillStyle = '#102b36'; c.fillRect(0, 0, width, 170);
  c.fillStyle = '#8ed0bc'; c.font = '800 18px system-ui, sans-serif'; c.fillText('CARTOGRAFÍA OFICIAL · COMUNITAT VALENCIANA', margin, 48);
  c.fillStyle = '#ffffff'; c.font = '800 43px system-ui, sans-serif'; c.fillText('LOCALIZADOR CV', margin, 108);
  c.fillStyle = '#c9ded8'; c.font = '500 20px system-ui, sans-serif'; c.fillText('Informe de posición y consulta cartográfica', margin, 143);
  const cardY = 194;
  c.fillStyle = '#ffffff'; c.fillRect(40, cardY, width - 80, height - cardY - 35);
  let y = cardY + 45;
  for (const item of prepared) {
    if (item.type === 'heading') {
      y += 6;
      c.fillStyle = '#087c78'; c.font = '800 24px system-ui, sans-serif';
      item.lines.forEach(line => { c.fillText(line, margin, y); y += item.lineHeight; });
      c.strokeStyle = '#dce9e5'; c.lineWidth = 2; c.beginPath(); c.moveTo(margin, y + 2); c.lineTo(width - margin, y + 2); c.stroke();
      y += item.gap - 6;
    } else if (item.type === 'warning') {
      const boxHeight = item.lines.length * item.lineHeight + 20;
      c.fillStyle = '#fff2dd'; c.fillRect(margin - 8, y - 22, contentWidth + 16, boxHeight);
      c.fillStyle = '#8a5717'; c.font = '700 20px system-ui, sans-serif';
      item.lines.forEach(line => { c.fillText(line, margin + 10, y); y += item.lineHeight; });
      y += item.gap;
    } else if (item.type === 'note') {
      c.fillStyle = '#435f64'; c.font = '500 20px system-ui, sans-serif';
      item.lines.forEach(line => { c.fillText(line, margin + 10, y); y += item.lineHeight; });
      y += item.gap;
    } else if (item.type === 'footer') {
      y += 4; c.fillStyle = '#71848a'; c.font = '500 18px system-ui, sans-serif';
      item.lines.forEach(line => { c.fillText(line, margin, y); y += item.lineHeight; });
      y += item.gap;
    } else {
      c.fillStyle = '#1c353d'; c.font = '500 22px system-ui, sans-serif';
      item.lines.forEach(line => { c.fillText(line, margin + 8, y); y += item.lineHeight; });
      y += item.gap;
    }
  }
  return canvas;
}

async function captureScreenshot() {
  if (!state.currentPosition || !state.match) {
    toast('Primero realiza una localización completa.');
    return;
  }
  try {
    const canvas = makeReportCanvas();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('El navegador no ha podido generar la imagen PNG.');
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const stamp = acquisitionDate(state.currentPosition);
    const pad = value => String(value).padStart(2, '0');
    link.href = url;
    link.download = `localizador-cv-${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())}_${pad(stamp.getHours())}-${pad(stamp.getMinutes())}-${pad(stamp.getSeconds())}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast('Captura PNG preparada. Consulta las descargas del dispositivo.');
  } catch (error) {
    toast(error.message || 'No se ha podido crear la captura.');
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copiado al portapapeles.');
  } catch (_) {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed'; area.style.opacity = '0';
    document.body.appendChild(area); area.select();
    const ok = document.execCommand('copy');
    area.remove();
    toast(ok ? 'Copiado al portapapeles.' : 'No se ha podido copiar.');
  }
}

$('locateButton').addEventListener('click', startLocation);
$('approxButton').addEventListener('click', useApproximatePosition);
$('copyCoordinates').addEventListener('click', () => {
  if (!state.currentPosition) return;
  copyText(`${state.currentPosition.coords.latitude.toFixed(7)}, ${state.currentPosition.coords.longitude.toFixed(7)}`);
});
document.querySelectorAll('[data-copy]').forEach(button => button.addEventListener('click', () => {
  const node = $(button.dataset.copy);
  if (node) copyText(node.textContent);
}));
$('copyResult').addEventListener('click', () => copyText(resultAsText()));
$('captureScreenshot').addEventListener('click', captureScreenshot);
$('openMaps').addEventListener('click', () => {
  if (!state.currentPosition) return;
  const lat = state.currentPosition.coords.latitude;
  const lon = state.currentPosition.coords.longitude;
  window.open(`https://www.google.com/maps?q=${lat},${lon}`, '_blank', 'noopener,noreferrer');
});

function updateNetworkStatus() {
  const online = navigator.onLine;
  $('networkText').textContent = online ? 'En línea' : 'Sin conexión';
  $('networkStatus').querySelector('.status-dot').className = `status-dot ${online ? '' : 'error'}`;
}
window.addEventListener('online', updateNetworkStatus);
window.addEventListener('offline', updateNetworkStatus);
updateNetworkStatus();

if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
