'use strict';

const CONFIG = {
  wfsUrl: 'https://terramapas.icv.gva.es/0901_Viarias',
  strictAccuracyMeters: 5,
  searchRadiusMeters: 2200,
  roadSnapLimitMeters: 55,
  streetSnapLimitMeters: 125,
  portalSnapLimitMeters: 85,
  pkMarkerSnapLimitMeters: 35,
  pathSnapLimitMeters: 35,
  // After manual acceptance, repeat the cartographic query only when the
  // best GPS reading materially improves. The GPS watch itself has no limit.
  gpsRefreshAccuracyDeltaMeters: 1.5,
  gpsRefreshMovementMeters: 12,
  maxFeatures: 1500
};

const $ = id => document.getElementById(id);
const state = {
  watchId: null,
  bestPosition: null,
  currentPosition: null,
  match: null,
  acceptedLowAccuracy: false,
  busy: false,
  lookupRequestId: 0,
  lastLookupPosition: null,
  lastLookupAccuracy: Infinity,
  toastTimer: null,
  pathsLayerDiscovery: null,
  cadastre: null,
  altitude: null,
  elevationRequestId: 0,
  elevationController: null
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
      ? `Has aceptado continuar con una precisión comunicada de ± ${accuracy.toFixed(1)} metros. La app mantiene la búsqueda GPS activa indefinidamente y actualizará el resultado cuando consiga una lectura mejor.`
      : `El dispositivo comunica ± ${accuracy.toFixed(1)} metros. La app seguirá buscando sin límite de tiempo. No validará automáticamente esta lectura; puedes esperar a que mejore o aceptar expresamente continuar. En interiores, el umbral estricto puede bloquear la localización.`;
    $('approxButton').hidden = state.acceptedLowAccuracy || !state.bestPosition;
  } else {
    $('approxButton').hidden = true;
  }
}

function stopWatching() {
  if (state.watchId !== null) navigator.geolocation.clearWatch(state.watchId);
  state.watchId = null;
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
  state.lookupRequestId += 1; // invalidate any older WFS request still in flight
  state.bestPosition = null;
  state.currentPosition = null;
  $('cadastreAccessPanel').hidden = true;
  $('openCadastreMap').disabled = true;
  const cadastreStatus = $('cadastreMapStatus');
  if (cadastreStatus) cadastreStatus.textContent = 'El acceso aparecerá cuando la posición se valide o aceptes una lectura de baja precisión.';
  state.match = null;
  state.cadastre = null;
  if (state.elevationController) state.elevationController.abort();
  state.elevationRequestId += 1;
  state.elevationController = null;
  state.altitude = null;
  state.acceptedLowAccuracy = false;
  state.lastLookupPosition = null;
  state.lastLookupAccuracy = Infinity;
  $('approxButton').hidden = true;
  $('accuracyWarning').hidden = true;
  $('coordinatesCard').hidden = true;
  $('resultCard').hidden = true;
  $('cadastralCard').hidden = true;
  $('accuracyRow').hidden = true;
  setBusy(true, 'Buscando señal GPS…');
  setGpsStatus('Buscando ubicación con máxima precisión. La búsqueda no tiene límite de tiempo; puedes aceptar una lectura superior a 5 m y la app seguirá buscando.', 'waiting');

  // Deliberately omit the `timeout` option: its default is Infinity. A GPS
  // timeout must not cancel the continuous watch, especially indoors.
  state.watchId = navigator.geolocation.watchPosition(onPosition, onLocationError, {
    enableHighAccuracy: true,
    maximumAge: 0
  });
}

function shouldRefreshAcceptedLookup(position) {
  if (!state.lastLookupPosition) return true;
  const accuracyGain = state.lastLookupAccuracy - Number(position.coords.accuracy);
  const last = state.lastLookupPosition.coords;
  const nowPoint = lonLatToUtm30(position.coords.longitude, position.coords.latitude);
  const lastPoint = lonLatToUtm30(last.longitude, last.latitude);
  const moved = distance(nowPoint, lastPoint);
  return accuracyGain >= CONFIG.gpsRefreshAccuracyDeltaMeters || moved >= CONFIG.gpsRefreshMovementMeters;
}

function onPosition(position) {
  const accuracy = Number(position.coords.accuracy);
  if (!Number.isFinite(accuracy)) return;

  const previousBest = state.bestPosition;
  const isBetter = !previousBest || accuracy < Number(previousBest.coords.accuracy);
  if (isBetter) state.bestPosition = position;

  // Once the user accepts a low-precision fix, use each new GPS reading
  // (not only the historic best-accuracy reading) so movement is reflected.
  if (state.acceptedLowAccuracy) {
    updateAccuracy(position);
    state.currentPosition = position;
    showCoordinates(position);
    if (accuracy <= CONFIG.strictAccuracyMeters) {
      state.acceptedLowAccuracy = false;
      state.bestPosition = position;
      state.currentPosition = position;
      showCoordinates(position);
      stopWatching();
      setGpsStatus(`Precisión de ± ${accuracy.toFixed(1)} metros: umbral de 5 m cumplido. Consultando cartografía…`, 'good');
      $('approxButton').hidden = true;
      setBusy(true, 'Consultando cartografía…');
      runLookup(position, true);
      return;
    }

    setGpsStatus(`Aceptación manual activa. Última lectura ± ${accuracy.toFixed(1)} m; la búsqueda GPS continúa sin límite de tiempo y actualizará el resultado al mejorar la precisión o cambiar la posición.`, 'waiting');
    if (!state.busy && shouldRefreshAcceptedLookup(position)) runLookup(position, false);
    return;
  }

  // Before manual acceptance, keep the most accurate reading while waiting
  // indefinitely for the strict 5 m threshold.
  const best = state.bestPosition;
  const bestAccuracy = Number(best.coords.accuracy);
  updateAccuracy(best);

  if (bestAccuracy <= CONFIG.strictAccuracyMeters) {
    state.acceptedLowAccuracy = false;
    state.currentPosition = best;
    showCoordinates(best);
    stopWatching();
    setGpsStatus(`Precisión de ± ${bestAccuracy.toFixed(1)} metros: umbral de 5 m cumplido. Consultando cartografía…`, 'good');
    $('approxButton').hidden = true;
    setBusy(true, 'Consultando cartografía…');
    runLookup(best, true);
    return;
  }

  if (isBetter) {
    setGpsStatus(`Señal recibida: ± ${bestAccuracy.toFixed(1)} metros. Continúo buscando una precisión de 5 m o mejor, sin límite de tiempo.`, 'waiting');
  }
  $('approxButton').hidden = false;
  setBusy(false);
}

function onLocationError(error) {
  let message = 'No se ha podido obtener una lectura de ubicación. La búsqueda seguirá activa.';
  if (error.code === 1) {
    message = 'Permiso de ubicación denegado. Actívalo para este sitio en los ajustes de Chrome.';
    stopWatching();
    setBusy(false);
    $('locateButtonText').textContent = 'Reintentar localización';
  } else if (error.code === 2) {
    message = 'La ubicación no está disponible en este momento. La app seguirá intentándolo; comprueba que los servicios de ubicación estén activados.';
    setBusy(false);
  } else if (error.code === 3) {
    message = 'Una lectura ha tardado demasiado. La búsqueda continua permanece activa y seguirá esperando nuevas lecturas.';
    setBusy(false);
  }
  setGpsStatus(message, error.code === 1 ? 'error' : 'waiting');
}

function useApproximatePosition() {
  if (!state.bestPosition) return;
  const accuracy = Number(state.bestPosition.coords.accuracy);
  if (!Number.isFinite(accuracy) || accuracy <= CONFIG.strictAccuracyMeters) return;
  state.acceptedLowAccuracy = true;
  state.currentPosition = state.bestPosition;
  // IMPORTANT: do not stop watchPosition here. It remains active indefinitely
  // and a later fix <= 5 m automatically replaces the manually accepted fix.
  updateAccuracy(state.currentPosition);
  $('accuracyWarning').hidden = false;
  showCoordinates(state.currentPosition);
  setBusy(true, 'Consultando cartografía…');
  setGpsStatus(`Has aceptado ± ${accuracy.toFixed(1)} metros. Resultado provisional; la búsqueda GPS sigue activa hasta conseguir una lectura mejor.`, 'waiting');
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

const IGN_ELEVATION_ENDPOINT = 'https://api-processes.idee.es/processes/getElevation/execution?f=json';

function firstFiniteNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = firstFiniteNumber(item);
      if (found !== null) return found;
    }
  }
  return null;
}

async function queryOrthometricElevation(position, signal) {
  const featureCollection = {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [Number(position.coords.longitude), Number(position.coords.latitude)] },
      properties: {}
    }]
  };
  const body = {
    inputs: {
      geom: JSON.stringify(featureCollection),
      formato: 'geojson',
      crs: 4326,
      withCoord: false,
      outputFormat: 'array'
    }
  };
  const response = await fetch(IGN_ELEVATION_ENDPOINT, {
    method: 'POST',
    mode: 'cors',
    credentials: 'omit',
    cache: 'no-store',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal
  });
  if (!response.ok) throw new Error(`El servicio de elevación IGN respondió HTTP ${response.status}.`);
  const payload = await response.json();
  const altitude = firstFiniteNumber(payload && payload.values);
  if (altitude === null || altitude < -500 || altitude > 9000) {
    throw new Error('El modelo MDT05 no ha devuelto una altitud válida para este punto.');
  }
  return {
    status: 'found',
    value: altitude,
    source: 'IGN · API-Processes getElevation · MDT05',
    datum: 'Altura ortométrica (sobre el nivel medio del mar)',
    resolution: 'Modelo digital del terreno de 5 m'
  };
}

function displayElevation(info, position) {
  const value = $('elevationValue');
  const source = $('elevationSource');
  if (!value || !source) return;
  if (!info || info.status === 'loading') {
    value.textContent = 'Consultando altitud…';
    source.textContent = 'Modelo digital del terreno MDT05 del IGN';
    return;
  }
  if (info.status === 'found') {
    value.textContent = `${info.value.toFixed(1)} m s. n. m.`;
    source.textContent = `${info.datum}. ${info.resolution}. Fuente: IGN/CNIG.`;
    return;
  }
  value.textContent = 'No disponible';
  const gnss = position && Number.isFinite(Number(position.coords.altitude))
    ? ` El receptor GNSS comunica ${Number(position.coords.altitude).toFixed(1)} m de altitud elipsoidal, que no equivale a altura sobre el nivel del mar.`
    : '';
  source.textContent = `${info.message || 'El servicio MDT05 no ha respondido.'}${gnss}`;
}

function requestElevation(position) {
  if (state.elevationController) state.elevationController.abort();
  const requestId = ++state.elevationRequestId;
  const controller = new AbortController();
  state.elevationController = controller;
  state.altitude = { status: 'loading' };
  displayElevation(state.altitude, position);
  const timeoutId = setTimeout(() => controller.abort(), 15000);
  queryOrthometricElevation(position, controller.signal)
    .then(info => {
      if (requestId !== state.elevationRequestId) return;
      state.altitude = info;
      displayElevation(info, position);
    })
    .catch(error => {
      if (requestId !== state.elevationRequestId) return;
      state.altitude = { status: 'error', message: error.name === 'AbortError' ? 'La consulta de altitud ha agotado su tiempo de espera o ha sido cancelada.' : (error.message || 'No se ha podido consultar el MDT05.') };
      displayElevation(state.altitude, position);
    })
    .finally(() => clearTimeout(timeoutId));
}

function altitudeText() {
  const info = state.altitude;
  if (info && info.status === 'found') return `Altitud sobre el nivel medio del mar: ${info.value.toFixed(1)} m (altura ortométrica, IGN MDT05).`;
  if (info && info.message) return `Altitud sobre el nivel medio del mar: no disponible (${info.message}).`;
  return 'Altitud sobre el nivel medio del mar: consulta pendiente.';
}

function updateCadastreMapStatus(cadastre) {
  const node = $('cadastreMapStatus');
  const button = $('openCadastreMap');
  if (!node || !button) return;
  const hasPosition = Boolean(state.currentPosition);
  const hasParcel = Boolean(cadastre && cadastre.parcelReference);
  button.disabled = !(hasPosition && hasParcel);
  if (!hasPosition) {
    node.textContent = 'El acceso aparecerá cuando la posición se valide o aceptes una lectura de baja precisión.';
  } else if (hasParcel) {
    node.textContent = `Parcela catastral ${cadastre.parcelReference} localizada. Pulsa para abrir el visor sobre esta parcela.`;
  } else if (cadastre && cadastre.status === 'error') {
    node.textContent = 'Catastro no ha respondido. El botón permanecerá desactivado hasta identificar la parcela exacta.';
  } else if (cadastre && cadastre.status === 'not-found') {
    node.textContent = 'Catastro no ha identificado una parcela para estas coordenadas; no se abrirá una ubicación aproximada.';
  } else {
    node.textContent = 'Posición aceptada. Catastro está identificando la parcela; el botón se activará al terminar.';
  }
}

function showCoordinates(position) {
  const lat = position.coords.latitude;
  const lon = position.coords.longitude;
  $('latitudeValue').textContent = lat.toFixed(7);
  $('longitudeValue').textContent = lon.toFixed(7);
  $('coordinateAccuracy').textContent = `Precisión GPS: ± ${position.coords.accuracy.toFixed(1)} metros`;
  $('acquisitionTime').textContent = formatAcquisitionTime(position);
  displayElevation(state.altitude, position);
  $('coordinatesCard').hidden = false;
  $('cadastreAccessPanel').hidden = false;
  updateCadastreMapStatus(state.cadastre);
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

function extractViarioAttributes(props, fallbackKind = 'other') {
  const read = aliases => getProperty(props, aliases);
  const idTramo = read(['id_tramo', 'idtramo', 'ID_TRAMO']);
  const clau = read(['clau', 'codigo_carretera', 'codi_carretera']);
  const restrictions = [
    ['Altura máxima', read(['restricAltura', 'restricaltura', 'restric_altura'])],
    ['Peso máximo', read(['restricPeso', 'restricpeso', 'restric_peso'])],
    ['Longitud máxima', read(['restricLongitud', 'restriclongitud', 'restric_longitud'])],
    ['Anchura máxima', read(['restricAnchura', 'restricanchura', 'restric_anchura'])]
  ].filter(([, value]) => value !== undefined).map(([label, value]) => `${label}: ${value}`);
  const municipality = read([
    'municipio', 'municipi', 'nombre_municipio', 'nom_municipi', 'nom_municipio',
    'municipio_nombre', 'municipality', 'termino_municipal', 'termini_municipal', 'muni_nom'
  ]);
  const municipalityCode = idTramo ? String(idTramo).replace(/\D/g, '').slice(0, 5) : '';
  const vialType = read(['dtipovial', 'tipo_vial', 'tipovial', 'tipo']);
  const physicalClass = read(['clase_cas', 'clase_val', 'clase', 'clase_vial']);
  const firm = read(['firme_cas', 'firme_val', 'firme']);
  const carriageway = read(['calzada_cas', 'calzada_val', 'calzada']);
  const direction = read(['sentido_cas', 'sentido_val', 'sentido']);
  const owner = read(['titular_cas', 'titular_val', 'titular']);
  const access = read(['acceso_cas', 'acceso_val', 'acceso']);
  const speedLimit = read(['limiteVelocidad', 'limitevelocidad', 'limite_velocidad', 'velocidad_maxima']);
  const lanes = read(['ncarriles', 'num_carriles', 'numero_carriles']);
  const segmentType = read(['tipotramo_cas', 'tipotramo_val', 'tipotramo', 'tipo_tramo']);
  const vehicleType = read(['tipovehiculo_cas', 'tipovehiculo_val', 'tipovehiculo', 'tipo_vehiculo']);
  const verticalSituation = read(['situacionvertical_cas', 'situacionvertical_val', 'situacionvertical']);
  const currentStatus = read(['estadoactual_cas', 'estadoactual_val', 'estadoactual']);
  const platformWidth = read(['anchoplataforma', 'ancho_plataforma']);
  return {
    municipality: municipality ? String(municipality).trim() : '',
    municipalityCode,
    vialType: vialType ? String(vialType).trim() : '',
    physicalClass: physicalClass ? String(physicalClass).trim() : '',
    firm: firm ? String(firm).trim() : '',
    carriageway: carriageway ? String(carriageway).trim() : '',
    direction: direction ? String(direction).trim() : '',
    owner: owner ? String(owner).trim() : '',
    access: access ? String(access).trim() : '',
    accessRestrictions: restrictions,
    speedLimit: speedLimit ? String(speedLimit).trim() : '',
    lanes: lanes ? String(lanes).trim() : '',
    segmentType: segmentType ? String(segmentType).trim() : '',
    vehicleType: vehicleType ? String(vehicleType).trim() : '',
    verticalSituation: verticalSituation ? String(verticalSituation).trim() : '',
    currentStatus: currentStatus ? String(currentStatus).trim() : '',
    platformWidth: platformWidth ? String(platformWidth).trim() : '',
    clau: clau ? String(clau).trim() : '',
    fallbackKind
  };
}

function renderViarioDetails(containerId, match, fallbackType) {
  const container = $(containerId);
  if (!container) return;
  container.replaceChildren();
  const info = match.viarioAttributes || {};
  const cadastralMunicipality = state.cadastre && state.cadastre.municipality;
  const municipality = info.municipality || match.municipality || cadastralMunicipality || '';
  const municipalityCode = info.municipalityCode || '';
  const typeLabel = info.vialType || fallbackType;
  const rows = [
    ['Término municipal', municipality || (municipalityCode ? `Código INE ${municipalityCode} (nombre no publicado por el ICV)` : 'No disponible en la cartografía consultada')],
    ['Tipo de vial', typeLabel || 'No disponible'],
    ['Clase física', info.physicalClass],
    ['Firme', info.firm || 'No publicado en la capa consultada'],
    ['Tipo de calzada', info.carriageway || 'No publicado en la capa consultada'],
    ['Sentido de circulación', info.direction || 'No publicado en la capa consultada'],
    ['Titular', info.owner || 'No publicado en la capa consultada'],
    ['Restricción de acceso', info.access || 'No publicada en la capa consultada']
  ];
  if (info.accessRestrictions && info.accessRestrictions.length) rows.push(['Restricciones por dimensiones', info.accessRestrictions.join(' · ')]);
  if (info.speedLimit) rows.push(['Límite de velocidad', `${info.speedLimit} km/h`]);
  if (info.lanes) rows.push(['Número de carriles', info.lanes]);
  if (info.vehicleType) rows.push(['Vehículos autorizados/diseño', info.vehicleType]);
  if (info.verticalSituation) rows.push(['Situación vertical', info.verticalSituation]);
  if (info.segmentType) rows.push(['Tipo de tramo', info.segmentType]);
  if (info.currentStatus) rows.push(['Estado del tramo', info.currentStatus]);
  if (info.platformWidth) rows.push(['Anchura de plataforma', `${info.platformWidth} m`]);
  rows.forEach(([label, value]) => {
    if (value === undefined || value === null || String(value).trim() === '') return;
    const row = createDetailRow(label, value);
    if (row) container.appendChild(row);
  });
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
  // The ICV model specifies all geometry coordinates in X/Y/Z (3D),
  // even when a GML response omits srsDimension on posList/LineString.
  // Default to 3 for this service, otherwise every third ordinate (Z)
  // can be misread as the next vertex's X coordinate and displace streets.
  const listDimension = Number(posList && (posList.getAttribute('srsDimension') || posList.getAttribute('dimension'))) || nodeDimension || 3;
  const positions = posList ? gmlNumberPairs(posList.textContent, listDimension) : [];
  if (name === 'Point') {
    const pos = findFirst(['pos', 'coordinates']);
    const pointDimension = Number(pos && (pos.getAttribute('srsDimension') || pos.getAttribute('dimension'))) || nodeDimension || 3;
    const coords = pos ? gmlNumberPairs(pos.textContent, pointDimension) : positions;
    return coords.length ? { type: 'Point', coordinates: coords[0] } : null;
  }
  if (name === 'MultiPoint') {
    const points = descendants.filter(item => xmlLocalName(item) === 'Point').map(gmlGeometry).filter(Boolean).map(item => item.coordinates);
    return points.length ? { type: 'MultiPoint', coordinates: points } : null;
  }
  if (['LineString', 'Curve', 'LineStringSegment'].includes(name)) {
    const coords = positions.length ? positions : descendants.filter(item => xmlLocalName(item) === 'pos').flatMap(item => {
      const posDimension = Number(item.getAttribute && (item.getAttribute('srsDimension') || item.getAttribute('dimension'))) || nodeDimension || 3;
      return gmlNumberPairs(item.textContent, posDimension);
    });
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
      title: getXmlChildText(node, 'Title')
    })).filter(item => item.name);

    // Never inspect the Abstract/description here. The RedCarreteras layer's
    // metadata mentions “Camino-Vial urbano” and “Camino de servicio”; matching
    // that free text caused an entire street/road layer to be mistaken for
    // the separate Caminos dataset.
    const isDedicatedPathLayer = item => {
      const layerParts = normalizeLayerText(item.name).split(/[._:/\-]+/).filter(Boolean);
      const title = normalizeLayerText(item.title);
      const nameIsPathsLayer = ['caminos', 'camins'].includes(layerParts[layerParts.length - 1]);
      const titleIsPathsLayer = title === 'caminos' || title === 'camins'
        || /(?:^|\s)(?:caminos|camins)$/.test(title);
      return nameIsPathsLayer || titleIsPathsLayer;
    };
    const match = featureTypes.find(isDedicatedPathLayer);
    if (!match) {
      throw new Error('El servicio WFS 0901_Viarias no publica una capa independiente cuyo nombre o título sea «Caminos». No se utilizará RedCarreteras como sustituto.');
    }
    return match;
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
    attributes: extractViarioAttributes(nearest.props, 'path'),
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
  const roadCode = normalizeLayerText(getProperty(props, ['clau', 'codigo_carretera', 'codi_carretera']) || '');

  // These are the ICV model's actual discriminators: jerarquia, clase and
  // dtipovial. Use the road/street type as well as the physical class; relying
  // on the word "Camino" alone was causing urban street features to leak into
  // the path category.
  const mainRoadHierarchy = /autopista|autovia|red basica|red local|via colectora/.test(hierarchy);
  const hierarchyStreet = /camino-vial urbano|cami-vial urba/.test(hierarchy);
  const physicalUrban = /\burbano\b|\burba\b/.test(physicalClass);
  const streetType = /^(calle|carrer|avenida|avinguda|plaza|placa|paseo|passeig|travesia|travessia|ronda|glorieta|rambla|callejon|carrero|bulevar|boulevard|gran via)(?:\b|$)/.test(vialType);
  const explicitStreet = hierarchyStreet || physicalUrban || streetType;

  const servicePath = /auxiliar-camino de servicio|auxiliar-cami de servei|camino de servicio|cami de servei/.test(hierarchy);
  const physicalPath = /^(camino|cami)(?:\s*\/\s*(camino|cami))?$/.test(physicalClass);
  const hierarchyPath = /^(camino|cami)$/.test(hierarchy);
  const vialTypePath = /^(camino|cami|pista|sendero|via pecuaria|via de servicio)(?:\b|$)/.test(vialType);
  const path = !explicitStreet && !mainRoadHierarchy && (servicePath || physicalPath || hierarchyPath || vialTypePath);
  const physicalRoad = /^(autopista|autovia|carretera convencional)(?:\s*\/.*)?$/.test(physicalClass)
    || /^(autopista|autovia|carretera)(?:\b|$)/.test(vialType);

  // clau is the CEGESEM road code. The physical class "Carretera
  // convencional" is also an explicit road designation; a generic name alone
  // must never turn a street into a carretera. Urban/path classes take priority.
  const road = !explicitStreet && !path && (mainRoadHierarchy || physicalRoad || Boolean(roadCode));
  const urban = explicitStreet;
  return {
    kind: road ? 'road' : urban ? 'street' : path ? 'path' : 'other',
    urban, path, road, servicePath, mainRoadHierarchy,
    hierarchy, physicalClass, vialType, roadCode
  };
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
    if (classification.kind === 'street') {
      if (!nearestUrban || candidate.projection.distance < nearestUrban.projection.distance) nearestUrban = candidate;
      continue;
    }
    if (classification.kind === 'path') {
      if (!nearestPathCandidate || candidate.projection.distance < nearestPathCandidate.projection.distance) nearestPathCandidate = candidate;
      continue;
    }
    if (classification.kind !== 'road') continue;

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
  let bestNamed = null;
  let bestAny = null;
  for (const feature of features) {
    const props = feature.properties || {};
    const parts = geometryLineParts(feature.geometry);
    if (!parts.length) continue;
    const paths = parts.map(part => part.map(featureXY).filter(Boolean)).filter(part => part.length >= 2);
    const projection = nearestPath(userPoint, paths);
    if (!projection) continue;
    const candidate = {
      feature, props, projection,
      id: normId(getProperty(props, ['id_vial', 'id_tramo', 'id'])),
      name: getProperty(props, ['nombre', 'name', 'nom_via', 'nom_calle', 'via', 'nombre_via', 'nom'])
    };
    if (!bestAny || projection.distance < bestAny.projection.distance) bestAny = candidate;
    if (candidate.name && (!bestNamed || projection.distance < bestNamed.projection.distance)) bestNamed = candidate;
  }
  // The ICV Callejero is the authoritative urban-address network. Prefer a
  // named street edge within the wider urban search window over an unnamed
  // nearby edge; never infer a "Camino" from the absence of one nearest edge.
  if (bestNamed && bestNamed.projection.distance <= CONFIG.streetSnapLimitMeters) return bestNamed;
  return bestAny;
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


const CATASTRO = {
  coordinates: 'https://ovc.catastro.meh.es/OVCServWeb/OVCWcfCallejero/COVCCoordenadas.svc/json/Consulta_RCCOOR',
  coordinatesByParcel: 'https://ovc.catastro.meh.es/OVCServWeb/OVCWcfCallejero/COVCCoordenadas.svc/json/Consulta_CPMRC',
  propertyByReference: 'https://ovc.catastro.meh.es/OVCServWeb/OVCWcfCallejero/COVCCallejero.svc/json/Consulta_DNPRC',
  parcelWfs: 'https://ovc.catastro.meh.es/INSPIRE/wfsCP.aspx',
  addressWfs: 'https://ovc.catastro.meh.es/INSPIRE/wfsAD.aspx',
  buildingWfs: 'https://ovc.catastro.meh.es/INSPIRE/wfsBU.aspx',
  timeoutMs: 12000,
  wfsTimeoutMs: 16000,
  maxPropertyRecords: 8,
  maxDisplayedBuildings: 10
};

function normalizedKey(value) {
  return String(value || '').toLocaleLowerCase('es').replace(/[^a-z0-9]/g, '');
}

function childNode(node, names) {
  if (!node || typeof node !== 'object') return null;
  const wanted = new Set((Array.isArray(names) ? names : [names]).map(normalizedKey));
  for (const [key, value] of Object.entries(node)) {
    if (wanted.has(normalizedKey(key))) return value;
  }
  return null;
}

function deepNode(node, names, maxDepth = 18) {
  const wanted = new Set((Array.isArray(names) ? names : [names]).map(normalizedKey));
  const queue = [{ value: node, depth: 0 }];
  const seen = new Set();
  while (queue.length) {
    const item = queue.shift();
    const value = item.value;
    if (!value || typeof value !== 'object' || seen.has(value) || item.depth > maxDepth) continue;
    seen.add(value);
    for (const [key, child] of Object.entries(value)) {
      if (wanted.has(normalizedKey(key))) return child;
      if (child && typeof child === 'object') queue.push({ value: child, depth: item.depth + 1 });
    }
  }
  return null;
}

function scalarValue(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value).trim();
  if (Array.isArray(value)) return value.map(scalarValue).filter(Boolean).join(', ');
  if (typeof value === 'object') {
    for (const key of ['#text', '_text', 'text', 'value', 'Value', '$']) {
      const candidate = childNode(value, [key]);
      if (candidate !== null && candidate !== value) {
        const result = scalarValue(candidate);
        if (result) return result;
      }
    }
  }
  return '';
}

function deepText(node, names) {
  return scalarValue(deepNode(node, names));
}

function pathNode(node, path) {
  let current = node;
  for (const key of path) {
    current = childNode(current, key);
    if (current === null || current === undefined) return null;
  }
  return current;
}

function pathText(node, path) {
  return scalarValue(pathNode(node, path));
}

function asArray(value) {
  if (value === null || value === undefined || value === '') return [];
  return Array.isArray(value) ? value : [value];
}

function xmlElementToObject(element) {
  const children = Array.from(element.children || []);
  if (!children.length) return (element.textContent || '').trim();
  const result = {};
  for (const child of children) {
    const key = child.localName || child.nodeName.split(':').pop();
    const value = xmlElementToObject(child);
    if (Object.prototype.hasOwnProperty.call(result, key)) {
      if (!Array.isArray(result[key])) result[key] = [result[key]];
      result[key].push(value);
    } else result[key] = value;
  }
  return result;
}

async function fetchCatastroJson(baseUrl, params, label) {
  const url = new URL(baseUrl);
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, String(value)));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CATASTRO.timeoutMs);
  try {
    let response;
    try {
      response = await fetch(url.toString(), {
        method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store',
        headers: { Accept: 'application/json, application/xml, text/xml;q=0.9' },
        signal: controller.signal
      });
    } catch (error) {
      if (error && error.name === 'AbortError') throw new Error(`${label}: el Catastro ha superado el tiempo máximo de respuesta.`);
      throw new Error(`${label}: el navegador no ha podido leer el servicio oficial del Catastro. Puede ser un bloqueo CORS del servidor o un problema de conexión.`);
    }
    if (!response.ok) throw new Error(`${label}: Catastro respondió HTTP ${response.status}.`);
    const raw = await response.text();
    if (!raw.trim()) throw new Error(`${label}: el Catastro devolvió una respuesta vacía.`);
    try {
      let json = JSON.parse(raw);
      if (typeof json === 'string') {
        try { json = JSON.parse(json); } catch (_) { /* keep wrapped string for XML fallback */ }
      }
      if (json && typeof json === 'object') return json;
    } catch (_) { /* try XML below */ }
    if (typeof DOMParser !== 'undefined') {
      const xml = new DOMParser().parseFromString(raw, 'application/xml');
      if (!xml.querySelector('parsererror')) return xmlElementToObject(xml.documentElement);
    }
    throw new Error(`${label}: el formato devuelto por Catastro no se reconoce.`);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCatastroXml(baseUrl, params, label) {
  const url = new URL(baseUrl);
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, String(value)));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CATASTRO.wfsTimeoutMs);
  try {
    let response;
    try {
      response = await fetch(url.toString(), {
        method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store',
        headers: { Accept: 'application/gml+xml, application/xml, text/xml;q=0.9' },
        signal: controller.signal
      });
    } catch (error) {
      if (error && error.name === 'AbortError') throw new Error(`${label}: el WFS del Catastro ha superado el tiempo máximo de respuesta.`);
      throw new Error(`${label}: el navegador no ha podido leer el WFS oficial del Catastro. Puede ser un bloqueo CORS o un problema de conexión.`);
    }
    if (!response.ok) throw new Error(`${label}: Catastro respondió HTTP ${response.status}.`);
    const raw = await response.text();
    if (!raw.trim()) throw new Error(`${label}: el WFS devolvió una respuesta vacía.`);
    const doc = new DOMParser().parseFromString(raw, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error(`${label}: el GML/XML devuelto por el WFS no es válido.`);
    const exception = xmlFirst(doc, 'ExceptionText') || xmlFirst(doc, 'ServiceException');
    if (exception && exception.textContent.trim()) throw new Error(`${label}: WFS_EXCEPTION: ${exception.textContent.trim()}`);
    return doc;
  } finally {
    clearTimeout(timer);
  }
}

function xmlNodes(node, localName) {
  if (!node) return [];
  if (node.getElementsByTagNameNS) return Array.from(node.getElementsByTagNameNS('*', localName));
  if (node.getElementsByTagName) return Array.from(node.getElementsByTagName(localName));
  return [];
}

function xmlFirst(node, localName) {
  return xmlNodes(node, localName)[0] || null;
}

function xmlText(node, localName) {
  const element = xmlFirst(node, localName);
  return element ? String(element.textContent || '').trim() : '';
}

function xmlAttribute(node, localName) {
  if (!node || !node.attributes) return '';
  for (const attr of Array.from(node.attributes)) {
    if (attr.localName === localName || attr.name === localName) return attr.value;
  }
  return '';
}

function xmlNodeId(node) {
  return xmlAttribute(node, 'id');
}

function parseGmlPos(text) {
  const values = String(text || '').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
  return values.length >= 2 ? { x: values[0], y: values[1] } : null;
}

function gmlGeometrySummary(root) {
  const lists = xmlNodes(root, 'posList');
  const rings = [];
  const allPoints = [];
  for (const list of lists) {
    const values = String(list.textContent || '').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
    const dim = Math.max(2, Number(xmlAttribute(list, 'srsDimension')) || 2);
    const points = [];
    for (let i = 0; i + 1 < values.length; i += dim) {
      const point = { x: values[i], y: values[i + 1] };
      if (Number.isFinite(point.x) && Number.isFinite(point.y)) {
        points.push(point);
        allPoints.push(point);
      }
    }
    if (points.length) {
      let parent = list.parentElement;
      let interior = false;
      let exterior = false;
      while (parent && parent !== root) {
        const name = parent.localName || parent.nodeName.split(':').pop();
        if (name === 'interior') interior = true;
        if (name === 'exterior') exterior = true;
        parent = parent.parentElement;
      }
      rings.push({ points, interior, exterior });
    }
  }
  if (!allPoints.length) return { vertices: 0, rings: 0, surfaces: 0, bbox: null, calculatedArea: null, srs: '' };
  const xs = allPoints.map(p => p.x), ys = allPoints.map(p => p.y);
  let area = 0, hasExterior = false;
  const ringArea = points => {
    let sum = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      sum += a.x * b.y - b.x * a.y;
    }
    return Math.abs(sum / 2);
  };
  for (const ring of rings) {
    const value = ringArea(ring.points);
    if (ring.interior) area -= value;
    else if (ring.exterior) { area += value; hasExterior = true; }
    else area += value;
  }
  const srs = xmlAttribute(root, 'srsName') || xmlAttribute(xmlFirst(root, 'MultiSurface') || xmlFirst(root, 'Surface') || {}, 'srsName');
  return {
    vertices: allPoints.length,
    rings: rings.length,
    surfaces: xmlNodes(root, 'Surface').length || xmlNodes(root, 'Polygon').length,
    bbox: { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) },
    calculatedArea: hasExterior && area > 0 ? Math.round(area * 100) / 100 : null,
    srs
  };
}

function parseCadastralParcelWfs(doc) {
  const feature = xmlFirst(doc, 'CadastralParcel');
  if (!feature) throw new Error('El WFS no devolvió el objeto CP:CadastralParcel esperado.');
  const geometryNode = xmlFirst(feature, 'geometry') || feature;
  const geometry = gmlGeometrySummary(geometryNode);
  const refNode = xmlFirst(feature, 'nationalCadastralReference');
  const localId = xmlText(feature, 'localId');
  const refPointNode = xmlFirst(feature, 'referencePoint');
  const refPoint = refPointNode ? parseGmlPos(xmlText(refPointNode, 'pos')) : null;
  const bounded = xmlFirst(feature, 'boundedBy');
  const lower = bounded ? parseGmlPos(xmlText(bounded, 'lowerCorner')) : null;
  const upper = bounded ? parseGmlPos(xmlText(bounded, 'upperCorner')) : null;
  const zoning = xmlFirst(feature, 'zoning');
  return {
    reference: (refNode && refNode.textContent.trim()) || localId || '',
    label: xmlText(feature, 'label'),
    areaValue: xmlText(feature, 'areaValue'),
    areaUnit: xmlAttribute(xmlFirst(feature, 'areaValue'), 'uom') || 'm2',
    beginLifespanVersion: xmlText(feature, 'beginLifespanVersion'),
    endLifespanVersion: xmlText(feature, 'endLifespanVersion'),
    validFrom: xmlText(feature, 'validFrom'),
    validTo: xmlText(feature, 'validTo'),
    estimatedAccuracy: xmlText(feature, 'estimatedAccuracy'),
    level: xmlAttribute(xmlFirst(feature, 'level'), 'code') || xmlText(feature, 'level'),
    levelName: xmlText(feature, 'levelName'),
    localId,
    namespace: xmlText(feature, 'namespace'),
    referencePoint: refPoint,
    bbox: lower && upper ? { minX: lower.x, minY: lower.y, maxX: upper.x, maxY: upper.y } : geometry.bbox,
    geometry,
    zoningUrl: zoning ? xmlAttribute(zoning, 'href') : ''
  };
}

function parseCadastralZoningWfs(doc) {
  const feature = xmlFirst(doc, 'CadastralZoning');
  if (!feature) throw new Error('El WFS no devolvió el objeto CP:CadastralZoning esperado.');
  const geometry = gmlGeometrySummary(xmlFirst(feature, 'geometry') || feature);
  const referencePointNode = xmlFirst(feature, 'referencePoint');
  const bounded = xmlFirst(feature, 'boundedBy');
  const lower = bounded ? parseGmlPos(xmlText(bounded, 'lowerCorner')) : null;
  const upper = bounded ? parseGmlPos(xmlText(bounded, 'upperCorner')) : null;
  return {
    id: xmlNodeId(feature),
    localId: xmlText(feature, 'localId'),
    namespace: xmlText(feature, 'namespace'),
    reference: xmlText(feature, 'nationalCadastralZoningReference'),
    label: xmlText(feature, 'label'),
    level: xmlAttribute(xmlFirst(feature, 'level'), 'code') || xmlText(feature, 'level'),
    levelName: xmlText(feature, 'levelName'),
    originalMapScaleDenominator: xmlText(feature, 'originalMapScaleDenominator'),
    beginLifespanVersion: xmlText(feature, 'beginLifespanVersion'),
    estimatedAccuracy: xmlText(feature, 'estimatedAccuracy'),
    referencePoint: referencePointNode ? parseGmlPos(xmlText(referencePointNode, 'pos')) : null,
    bbox: lower && upper ? { minX: lower.x, minY: lower.y, maxX: upper.x, maxY: upper.y } : geometry.bbox,
    geometry
  };
}

function cadastralZoningCode(parcel) {
  const href = parcel && parcel.zoningUrl;
  if (!href) return '';
  try {
    const url = new URL(href.replace(/&amp;/g, '&'), 'https://ovc.catastro.meh.es');
    return url.searchParams.get('cod_zona') || url.searchParams.get('COD_ZONA') || '';
  } catch (_) {
    const match = String(href).match(/[?&]cod_zona=([^&]+)/i);
    return match ? decodeURIComponent(match[1]) : '';
  }
}

function parseInspireAddressWfs(doc, userPoint) {
  const allFeatures = Array.from(doc.getElementsByTagNameNS('*', '*'));
  const byId = new Map();
  for (const node of allFeatures) {
    const id = xmlNodeId(node);
    if (id) byId.set(id, node);
  }
  const addresses = xmlNodes(doc, 'Address');
  const entries = addresses.map(node => {
    const positionNode = xmlFirst(node, 'position') || node;
    const rawPos = parseGmlPos(xmlText(positionNode, 'pos'));
    const positionSrs = xmlAttribute(positionNode, 'srsName') || xmlAttribute(xmlFirst(positionNode, 'Point'), 'srsName');
    // INSPIRE AD positions may be geographic (EPSG:4258/4326) or projected.
    // Distances are compared with the GPS point in UTM metres, so reproject lon/lat first.
    const pos = rawPos && Math.abs(rawPos.x) <= 180 && Math.abs(rawPos.y) <= 90
      ? lonLatToUtm30(rawPos.x, rawPos.y) : (rawPos ? [rawPos.x, rawPos.y] : null);
    const locator = xmlFirst(node, 'locator');
    const number = locator ? xmlText(locator, 'designator') : '';
    const specification = xmlText(node, 'specification');
    const method = xmlText(node, 'method');
    const components = xmlNodes(node, 'component').map(component => xmlAttribute(component, 'href').replace(/^#/, '')).filter(Boolean);
    let streetName = '', postalCode = '', municipality = '', streetCode = '';
    for (const id of components) {
      const component = byId.get(id);
      if (!component) continue;
      const name = component.localName || component.nodeName.split(':').pop();
      if (name === 'ThoroughfareName') {
        streetName = xmlText(component, 'text') || streetName;
        streetCode = xmlText(component, 'alternativeIdentifier') || streetCode;
      }
      if (name === 'PostalDescriptor') postalCode = xmlText(component, 'postCode') || postalCode;
      if (name === 'AdminUnitName') municipality = xmlText(component, 'text') || municipality;
    }
    const distance = pos && userPoint ? Math.hypot(pos[0] - userPoint[0], pos[1] - userPoint[1]) : Infinity;
    return {
      streetName, number, postalCode, municipality, streetCode, specification, method,
      dateAdded: xmlText(node, 'beginLifespanVersion'),
      validFrom: xmlText(node, 'validFrom'),
      position: rawPos,
      positionUtm30: pos,
      positionSrs,
      distance: Number.isFinite(distance) ? distance : null,
      id: xmlNodeId(node)
    };
  }).filter(item => item.streetName || item.number || item.position);
  entries.sort((a, b) => {
    const da = a.distance == null ? Infinity : a.distance;
    const db = b.distance == null ? Infinity : b.distance;
    const entranceBias = (a.specification === 'Entrance' ? -0.5 : 0) - (b.specification === 'Entrance' ? -0.5 : 0);
    return da - db + entranceBias;
  });
  return entries;
}

function parseBuildingFeature(node, kind) {
  const dateNode = xmlFirst(node, 'dateOfConstruction');
  const geometry = gmlGeometrySummary(xmlFirst(node, 'geometry') || node);
  const referenceNode = xmlFirst(node, 'reference');
  const externalReferenceNode = xmlFirst(node, 'externalReference');
  const officialArea = xmlFirst(node, 'officialArea');
  const officialAreaValue = officialArea ? xmlFirst(officialArea, 'value') : null;
  const documentNode = xmlFirst(node, 'document');
  return {
    kind,
    id: xmlNodeId(node),
    localId: xmlText(node, 'localId'),
    namespace: xmlText(node, 'namespace'),
    reference: referenceNode ? referenceNode.textContent.trim() : xmlText(node, 'localId'),
    informationSystem: externalReferenceNode ? xmlText(externalReferenceNode, 'informationSystem') : '',
    beginLifespanVersion: xmlText(node, 'beginLifespanVersion'),
    endLifespanVersion: xmlText(node, 'endLifespanVersion'),
    validFrom: xmlText(node, 'validFrom'),
    condition: xmlText(node, 'conditionOfConstruction'),
    constructionStart: dateNode ? xmlText(dateNode, 'beginning') : '',
    constructionEnd: dateNode ? xmlText(dateNode, 'end') : '',
    currentUse: xmlText(node, 'currentUse'),
    units: xmlText(node, 'numberOfBuildingUnits'),
    dwellings: xmlText(node, 'numberOfDwellings'),
    floorsAbove: xmlText(node, 'numberOfFloorsAboveGround'),
    floorsBelow: xmlText(node, 'numberOfFloorsBelowGround'),
    heightBelow: xmlText(node, 'heightBelowGround'),
    horizontalAccuracy: xmlText(node, 'horizontalGeometryEstimatedAccuracy'),
    geometryReference: xmlText(node, 'horizontalGeometryReference'),
    officialArea: officialArea ? xmlText(officialArea, 'value') : '',
    officialAreaUnit: officialAreaValue ? xmlAttribute(officialAreaValue, 'uom') : '',
    officialAreaType: officialArea ? xmlText(officialArea, 'officialAreaReference') : '',
    photoUrl: documentNode ? xmlText(documentNode, 'documentLink') : '',
    photoFormat: documentNode ? xmlText(documentNode, 'format') : '',
    photoStatus: documentNode ? xmlText(documentNode, 'sourceStatus') : '',
    constructionNature: xmlText(node, 'constructionNature'),
    geometry
  };
}

function parseBuildingWfs(doc, localNames, kind) {
  const features = localNames.flatMap(name => xmlNodes(doc, name));
  return features.map(node => parseBuildingFeature(node, kind));
}

async function optionalWfsQuery(baseUrl, params, label, parser, fallbackParams = []) {
  const attempts = [params, ...(Array.isArray(fallbackParams) ? fallbackParams : [])];
  let lastError = null;
  for (let index = 0; index < attempts.length; index++) {
    let doc;
    try {
      doc = await fetchCatastroXml(baseUrl, attempts[index], label);
    } catch (error) {
      lastError = error;
      const message = String(error && error.message || error);
      // Retry only server-side request/parameter errors. A CORS failure or timeout
      // will not improve by sending the same query with a different spelling.
      const retryable = /HTTP (400|404|405|422|500|501|502|503|504)|WFS_EXCEPTION:/i.test(message);
      if (!retryable || index === attempts.length - 1) break;
      continue;
    }
    try {
      return { status: 'ok', items: parser(doc), error: '', attempts: index + 1 };
    } catch (error) {
      lastError = error;
      const message = String(error && error.message || error);
      const emptyExpectedFeature = /no devolvió el objeto .* esperado/i.test(message);
      if (emptyExpectedFeature && index < attempts.length - 1) continue;
      break;
    }
  }
  return { status: 'error', items: [], error: lastError && lastError.message ? lastError.message : `${label}: consulta no disponible.` };
}

function cadastralReferenceFromNode(node) {
  if (!node) return '';
  const pcNode = childNode(node, 'pc') || node;
  const pc1 = pathText(pcNode, ['pc1']) || deepText(pcNode, ['pc1']);
  const pc2 = pathText(pcNode, ['pc2']) || deepText(pcNode, ['pc2']);
  const cargo = pathText(pcNode, ['car']) || deepText(pcNode, ['car']);
  const cc1 = pathText(pcNode, ['cc1']) || deepText(pcNode, ['cc1']);
  const cc2 = pathText(pcNode, ['cc2']) || deepText(pcNode, ['cc2']);
  const direct = scalarValue(pcNode);
  let ref = `${pc1}${pc2}${cargo}${cc1}${cc2}`.replace(/\s+/g, '').toUpperCase();
  if (ref.length < 14 && direct) ref = direct.replace(/\s+/g, '').toUpperCase();
  return /^[A-Z0-9]{14,20}$/.test(ref) ? ref : '';
}

function parseCadastralCoordinate(payload) {
  const coord = deepNode(payload, ['coord']) || payload;
  const pcNode = childNode(coord, 'pc') || deepNode(payload, ['pc']);
  const ref = cadastralReferenceFromNode(pcNode || coord);
  const address = pathText(coord, ['ldt']) || deepText(payload, ['ldt']);
  const errorText = deepText(payload, ['des', 'error', 'err', 'mensaje']);
  const errorCount = Number(deepText(payload, ['cuerr']) || 0);
  return {
    reference: ref,
    parcelReference: ref ? ref.slice(0, 14) : '',
    address,
    errorText,
    hasServiceErrors: Number.isFinite(errorCount) && errorCount > 0
  };
}

function parseStructuredCadastralAddress(record) {
  const dt = childNode(record, 'dt') || deepNode(record, ['dt']);
  const locs = childNode(dt, 'locs') || deepNode(dt, ['locs']);
  const urban = childNode(locs, 'lous') || deepNode(locs, ['lous']);
  const urbanAddress = childNode(urban, 'lourb') || deepNode(urban, ['lourb']);
  const dir = childNode(urbanAddress, 'dir') || deepNode(urbanAddress, ['dir']);
  if (!dir) return null;
  const type = pathText(dir, ['tv']);
  const street = pathText(dir, ['nv']);
  const firstNo = `${pathText(dir, ['pnp'])}${pathText(dir, ['plp'])}`;
  const secondNo = `${pathText(dir, ['snp'])}${pathText(dir, ['slp'])}`;
  const postal = pathText(urbanAddress, ['dp']) || pathText(urban, ['dp']);
  const municipality = pathText(dt, ['nm']) || deepText(dt, ['nm']);
  const province = pathText(dt, ['np']) || deepText(dt, ['np']);
  const streetName = [type, street].filter(Boolean).join(' ').trim();
  const number = firstNo || secondNo;
  return {
    streetType: type, streetName: street, number,
    address: [streetName, number, postal, municipality, province].filter(Boolean).join(', '),
    municipality, province, postalCode: postal,
    isUrban: Boolean(street || firstNo || secondNo)
  };
}

function parseDnpRecord(record, payload) {
  const idbi = childNode(record, 'idbi') || deepNode(record, ['idbi']);
  const refNode = childNode(idbi, 'rc') || deepNode(idbi, ['rc']);
  const ref = cadastralReferenceFromNode(refNode) || cadastralReferenceFromNode(record);
  const dt = childNode(record, 'dt') || deepNode(record, ['dt']);
  const debi = childNode(record, 'debi') || deepNode(record, ['debi']);
  const address = parseStructuredCadastralAddress(record);
  const root = payload || record;
  const finca = childNode(root, 'finca') || deepNode(root, ['finca']);
  const dff = childNode(finca, 'dff') || deepNode(finca, ['dff']);
  const ssfNode = childNode(dff, 'ssf') || deepNode(dff, ['ssf']);
  const solarNode = childNode(ssfNode, 'ss') || childNode(dff, 'ss');
  const lcons = childNode(root, 'lcons') || deepNode(root, ['lcons']);
  const consNode = childNode(lcons, 'cons') || deepNode(lcons, ['cons']);
  const units = asArray(consNode).map(item => ({
    use: pathText(item, ['lcd']) || deepText(item, ['lcd']),
    surface: pathText(item, ['dfcons', 'stl']) || deepText(item, ['stl']),
    typology: pathText(item, ['dvcons', 'dtip']) || deepText(item, ['dtip'])
  })).filter(item => item.use || item.surface || item.typology);
  const lspr = childNode(root, 'lspr') || deepNode(root, ['lspr']);
  const sprNode = childNode(lspr, 'spr') || deepNode(lspr, ['spr']);
  const subparcels = asArray(sprNode).map(item => ({
    code: pathText(item, ['cspr']) || deepText(item, ['cspr']),
    qualification: pathText(item, ['dspr', 'ccc']) || deepText(item, ['ccc']),
    crop: pathText(item, ['dspr', 'dcc']) || deepText(item, ['dcc']),
    intensity: pathText(item, ['dspr', 'ip']) || deepText(item, ['ip']),
    surface: pathText(item, ['dspr', 'ssp']) || deepText(item, ['ssp'])
  })).filter(item => Object.values(item).some(Boolean));
  const localUrban = pathNode(dt, ['locs', 'lous', 'lourb']);
  const localRural = pathNode(dt, ['locs', 'lors', 'lorus']) || pathNode(dt, ['locs', 'lous', 'lorus']);
  const locationRoot = localUrban || localRural || dt;
  const builtUse = pathText(debi, ['luso']) || deepText(debi, ['luso']);
  const builtSurface = pathText(debi, ['sfc']) || deepText(debi, ['sfc']);
  const participation = pathText(debi, ['cpt']) || deepText(debi, ['cpt']);
  const age = pathText(debi, ['ant']) || deepText(debi, ['ant']);
  const plotSurface = scalarValue(ssfNode);
  const solarSurface = scalarValue(solarNode);
  return {
    reference: ref,
    type: pathText(idbi, ['cn']) || deepText(record, ['cn']),
    address: address,
    rawAddress: pathText(dt, ['ldt']) || deepText(dt, ['ldt']) || pathText(finca, ['ldt']),
    municipality: pathText(dt, ['nm']) || deepText(dt, ['nm']),
    province: pathText(dt, ['np']) || deepText(dt, ['np']),
    provinceCode: pathText(dt, ['loine', 'cp']) || deepText(dt, ['cp']),
    municipalityCode: pathText(dt, ['loine', 'cm']) || deepText(dt, ['cm']),
    builtUse, builtSurface, participation, age,
    estateType: pathText(finca, ['ltp']) || deepText(finca, ['ltp']),
    plotSurface, solarSurface,
    postalCode: address ? address.postalCode : pathText(localUrban, ['dp']),
    ruralPolygon: pathText(localRural, ['cpp', 'cpo']),
    ruralParcel: pathText(localRural, ['cpp', 'cpa']),
    placeName: pathText(localRural, ['npa']),
    units, subparcels
  };
}

function extractCandidateReferences(payload) {
  const list = deepNode(payload, ['lrcdnp']);
  const records = asArray(childNode(list, 'rcdnp') || deepNode(payload, ['rcdnp']));
  return records.map(item => cadastralReferenceFromNode(item)).filter(ref => ref.length >= 18);
}

function parseDnpPayload(payload, baseReference) {
  const bico = deepNode(payload, ['bico']);
  const biNode = childNode(bico, 'bi') || deepNode(payload, ['bi']);
  const records = asArray(biNode).filter(item => item && typeof item === 'object');
  const parsed = records.map(record => parseDnpRecord(record, payload));
  const candidates = extractCandidateReferences(payload);
  return { records: parsed.filter(item => item.reference || item.builtUse || item.builtSurface || item.units.length || item.subparcels.length), candidates, baseReference };
}

function parseCadastralCentroid(payload) {
  const coord = deepNode(payload, ['coord']) || payload;
  const x = deepText(coord, ['xcen']);
  const y = deepText(coord, ['ycen']);
  const srs = deepText(coord, ['srs']);
  return x && y ? { x, y, srs: srs || 'Sistema de referencia indicado por Catastro' } : null;
}

async function queryCadastralParcel(position) {
  const userPoint = lonLatToUtm30(position.coords.longitude, position.coords.latitude);
  const [x, y] = userPoint;
  const coordinatesPayload = await fetchCatastroJson(CATASTRO.coordinates, {
    Coordenada_X: x.toFixed(3), Coordenada_Y: y.toFixed(3), SRS: 'EPSG:25830'
  }, 'Localización por coordenadas');
  const coordinateResult = parseCadastralCoordinate(coordinatesPayload);
  if (!coordinateResult.parcelReference) {
    const detail = coordinateResult.errorText || (coordinateResult.hasServiceErrors ? 'El Catastro ha devuelto errores en la consulta.' : 'El Catastro no ha identificado una parcela que contenga estas coordenadas.');
    return { status: 'not-found', message: detail, source: 'Dirección General del Catastro' };
  }

  const ref14 = coordinateResult.parcelReference;
  const detailRequest = fetchCatastroJson(CATASTRO.propertyByReference, { RefCat: ref14 }, 'Datos de la parcela');
  const centroidRequest = fetchCatastroJson(CATASTRO.coordinatesByParcel, { RefCat: ref14, SRS: 'EPSG:25830' }, 'Centroide catastral').catch(() => null);
  const cpBase = { service: 'wfs', version: '2', request: 'getfeature', refcat: ref14, srsname: 'EPSG::25830' };
  const adBase = { service: 'wfs', version: '2', request: 'getfeature', REFCAT: ref14 };
  const buBase = { service: 'wfs', version: '2', request: 'getfeature', REFCAT: ref14, SRSNAME: 'EPSG::25830' };
  // STOREDQUERY_ID is the OGC WFS 2.0 parameter and appears in Catastro's
  // own INSPIRE GML links. Retry spelling aliases present in service PDFs only
  // when the official service rejects the primary request.
  const parcelWfsRequest = optionalWfsQuery(CATASTRO.parcelWfs,
    { ...cpBase, STOREDQUERY_ID: 'GetParcel' }, 'Geometría de parcela INSPIRE', parseCadastralParcelWfs,
    [{ ...cpBase, STOREDQUERIE_ID: 'GetParcel' }]);
  const addressWfsRequest = optionalWfsQuery(CATASTRO.addressWfs,
    { ...adBase, STOREDQUERY_ID: 'GetADByRefCat' }, 'Direcciones INSPIRE', doc => parseInspireAddressWfs(doc, userPoint),
    [{ ...adBase, StoredQuerie_id: 'GetADByRefCat' }]);
  const buildingWfsRequest = optionalWfsQuery(CATASTRO.buildingWfs,
    { ...buBase, STOREDQUERY_ID: 'GetBuildingByParcel' }, 'Edificios INSPIRE', doc => parseBuildingWfs(doc, ['Building'], 'Edificio'),
    [{ ...buBase, StoredQuerie_id: 'GetBuildingByParcel' }]);
  const buildingPartWfsRequest = optionalWfsQuery(CATASTRO.buildingWfs,
    { ...buBase, STOREDQUERY_ID: 'GetBuildingPartByParcel' }, 'Partes de edificio INSPIRE', doc => parseBuildingWfs(doc, ['BuildingPart'], 'Parte de edificio'),
    [{ ...buBase, StoredQuerie_id: 'GetBuildingPartByParcel' }]);
  const otherConstructionWfsRequest = optionalWfsQuery(CATASTRO.buildingWfs,
    { ...buBase, STOREDQUERY_ID: 'GetOtherBuildingByParcel' }, 'Otras construcciones INSPIRE', doc => parseBuildingWfs(doc, ['OtherConstruction', 'OtherConstructions'], 'Otra construcción'),
    [{ ...buBase, StoredQuerie_id: 'GetOtherBuildingByParcel' }]);
  // The parcel feature links to its urban block or rural polygon (CadastralZoning).
  // Resolve that link through the official CP WFS when a zoning code is supplied.
  const parcelSeed = await parcelWfsRequest;
  const zoningCode = parcelSeed.status === 'ok' ? cadastralZoningCode(parcelSeed.items) : '';
  const zoningBase = { service: 'wfs', version: '2', request: 'getfeature', cod_zona: zoningCode, srsname: 'EPSG::25830' };
  const zoningWfsRequest = zoningCode
    ? optionalWfsQuery(CATASTRO.parcelWfs,
        { ...zoningBase, STOREDQUERY_ID: 'GetZoning' }, 'Manzana o polígono catastral INSPIRE', parseCadastralZoningWfs,
        [{ ...zoningBase, STOREDQUERIE_ID: 'GetZoning' }])
    : Promise.resolve({ status: 'not-requested', items: null, error: '' });

  const [dnpResult, centroidPayload, parcelWfs, addressWfs, buildingWfs, buildingPartWfs, otherConstructionWfs, zoningWfs] = await Promise.all([
    detailRequest.catch(error => ({ __error: error.message })),
    centroidRequest,
    parcelWfsRequest,
    addressWfsRequest,
    buildingWfsRequest,
    buildingPartWfsRequest,
    otherConstructionWfsRequest,
    zoningWfsRequest
  ]);
  const centroid = centroidPayload ? parseCadastralCentroid(centroidPayload) : null;

  let parsed = dnpResult && dnpResult.__error
    ? { records: [], candidates: [] }
    : parseDnpPayload(dnpResult, ref14);
  // When the 14-character parcel reference returns a list of individual
  // property candidates, request details for a bounded set if the base response
  // did not contain usable non-protected property information.
  const hasDetailedRecords = parsed.records.some(record => record.builtUse || record.builtSurface || record.plotSurface || record.solarSurface || record.age || record.units.length || record.subparcels.length);
  if (!hasDetailedRecords && parsed.candidates.length) {
    const refs = parsed.candidates.slice(0, CATASTRO.maxPropertyRecords);
    const fullRecords = await Promise.all(refs.map(ref =>
      fetchCatastroJson(CATASTRO.propertyByReference, { RefCat: ref }, 'Detalle de inmueble')
        .then(payload => parseDnpPayload(payload, ref).records)
        .catch(() => [])
    ));
    const resolved = fullRecords.flat();
    if (resolved.length) parsed.records = resolved;
  }
  const details = parsed.records || [];
  const structuredAddress = details.map(record => record.address).find(item => item && item.isUrban) || null;
  const addresses = addressWfs.items || [];
  const nearestAddress = addresses.find(item => item.streetName) || null;
  const parcelGeometry = parcelWfs.status === 'ok' ? parcelWfs.items : null;
  const buildings = buildingWfs.items || [];
  const buildingParts = buildingPartWfs.items || [];
  const otherConstructions = otherConstructionWfs.items || [];
  const zoning = zoningWfs.status === 'ok' ? zoningWfs.items : null;
  const wfsErrors = [parcelWfs, addressWfs, buildingWfs, buildingPartWfs, otherConstructionWfs, zoningWfs]
    .filter(result => result.status === 'error').map(result => result.error);
  const firstRecord = details[0] || null;
  const anyPublicDetails = details.length || parcelGeometry || addresses.length || buildings.length || buildingParts.length || otherConstructions.length;
  return {
    status: anyPublicDetails ? 'found' : 'partial',
    reference: coordinateResult.reference,
    parcelReference: ref14,
    // The RCCOOR response is the point-in-parcel result: preserve its LDT address
    // separately so that it can never be confused with a nearby ICV street portal.
    coordinateAddress: coordinateResult.address || '',
    address: (structuredAddress && structuredAddress.address)
      || coordinateResult.address
      || (nearestAddress && [nearestAddress.streetName, nearestAddress.number, nearestAddress.postalCode, nearestAddress.municipality].filter(Boolean).join(', '))
      || (firstRecord && firstRecord.rawAddress) || '',
    structuredAddress,
    nearestAddress,
    addresses,
    municipality: (structuredAddress && structuredAddress.municipality) || (firstRecord && firstRecord.municipality) || (nearestAddress && nearestAddress.municipality) || '',
    province: (firstRecord && firstRecord.province) || (structuredAddress && structuredAddress.province) || '',
    provinceCode: (firstRecord && firstRecord.provinceCode) || '',
    municipalityCode: (firstRecord && firstRecord.municipalityCode) || '',
    centroid,
    parcelGeometry,
    zoning,
    buildings,
    buildingParts,
    otherConstructions,
    details,
    candidateCount: parsed.candidates.length,
    wfsErrors,
    error: dnpResult && dnpResult.__error ? dnpResult.__error : '',
    source: 'Dirección General del Catastro · REST y WFS INSPIRE CP, AD y BU',
    note: 'Datos catastrales públicos no protegidos. La titularidad y el valor catastral protegido no se consultan.'
  };
}

function normalizeStreetForCompare(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\b(calle|carrer|avenida|avinguda|paseo|passeig|plaza|placa|ronda|travesia|travessia)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function preferredCadastralUrbanAddress(cadastre) {
  const candidates = (cadastre && Array.isArray(cadastre.addresses) ? cadastre.addresses : [])
    .filter(item => item && item.streetName && Number.isFinite(item.distance) && item.distance <= 150);
  const entrances = candidates.filter(item => /entrance|entrada/i.test(String(item.specification || ''))
    && item.distance <= 75);
  if (entrances.length) return entrances.sort((a, b) => a.distance - b.distance)[0];
  if (candidates.length) return candidates.sort((a, b) => a.distance - b.distance)[0];
  return null;
}

function prepareStreetForCadastralLookup(match) {
  if (!match || match.type !== 'street') return match;
  // Never flash the ICV nearest-portal number while the point-in-parcel Catastro
  // lookup is still running. That number is not an exact address for this GPS fix.
  return {
    ...match,
    number: null,
    cadastralPending: true,
    streetSource: 'Consultando Catastro a partir de las coordenadas GPS…',
    cadastralStreetAddress: ''
  };
}

function enrichStreetFromCadastre(match, cadastre) {
  if (!match) return match;
  if (match.type === 'road') return match; // cadastral addresses never override an identified road.

  const structured = cadastre && cadastre.structuredAddress && cadastre.structuredAddress.isUrban
    ? cadastre.structuredAddress : null;
  const inspireAddress = preferredCadastralUrbanAddress(cadastre);
  // DNP is queried by the exact 14-character parcel reference returned by RCCOOR
  // for the GPS coordinate. INSPIRE AD addresses are only secondary candidates
  // and are already linked to that same parcel.
  let address = null;
  // Prefer the nearest georeferenced Catastro address/entrance linked to the
  // exact parcel returned by the coordinate-in-parcel query. This is more
  // position-specific than taking the first alphanumeric property record,
  // which may represent another dwelling within a multi-portal parcel.
  if (inspireAddress) {
    address = {
      streetName: inspireAddress.streetName,
      number: inspireAddress.number || null,
      address: [inspireAddress.streetName, inspireAddress.number, inspireAddress.postalCode, inspireAddress.municipality].filter(Boolean).join(', '),
      municipality: inspireAddress.municipality || (cadastre && cadastre.municipality) || '',
      postalCode: inspireAddress.postalCode || '',
      isUrban: true,
      specification: inspireAddress.specification,
      distance: inspireAddress.distance,
      source: /entrance|entrada/i.test(String(inspireAddress.specification || ''))
        ? 'Catastro INSPIRE · acceso georreferenciado de la parcela localizada por coordenadas'
        : 'Catastro INSPIRE · dirección georreferenciada asociada a la parcela localizada por coordenadas'
    };
  } else if (structured) {
    address = {
      ...structured,
      streetName: [structured.streetType, structured.streetName].filter(Boolean).join(' ').trim(),
      address: structured.address || [structured.streetType, structured.streetName, structured.number, structured.postalCode, structured.municipality].filter(Boolean).join(', '),
      source: 'Catastro · dirección alfanumérica del inmueble de la parcela localizada por coordenadas',
      isUrban: true
    };
  }

  if (match.type === 'street') {
    if (!address || !address.isUrban) {
      const catastroStatus = cadastre && cadastre.status;
      return {
        ...match,
        number: null,
        cadastralPending: false,
        municipality: (cadastre && cadastre.municipality) || match.municipality || '',
        streetSource: catastroStatus === 'error'
          ? 'Catastro no disponible; no se utiliza el portal aproximado del ICV'
          : 'Catastro no ha publicado un número para la parcela de estas coordenadas',
        cadastralStreetAddress: cadastre && cadastre.coordinateAddress ? cadastre.coordinateAddress : ''
      };
    }
    return {
      ...match,
      streetName: address.streetName || match.streetName,
      number: address.number || null,
      cadastralPending: false,
      municipality: address.municipality || (cadastre && cadastre.municipality) || '',
      postalCode: address.postalCode || '',
      streetSource: address.source,
      cadastralStreetAddress: address.address || (cadastre && cadastre.coordinateAddress) || '',
      cadastralAddressSpecification: address.specification || 'Dirección del inmueble/parcela localizada por coordenadas'
    };
  }

  // If the ICV did not classify the point as a street but the exact Catastro
  // parcel carries an urban address, promote it to a street result.
  if (!address || !address.isUrban || !['not-found', 'path'].includes(match.type)) return match;
  const addressDistance = Number.isFinite(address.distance) ? address.distance : null;
  const isCloseEntrance = /entrance|entrada/i.test(String(address.specification || ''))
    && addressDistance !== null && addressDistance <= 35;
  const canUseDnpParcelAddress = Boolean(structured && structured.isUrban);
  if (!isCloseEntrance && !canUseDnpParcelAddress) return match;
  return {
    ...match,
    type: 'street', streetName: address.streetName || 'Vía urbana identificada por Catastro',
    number: address.number || null, portalDistance: null, streetDistance: null,
    municipality: address.municipality || (cadastre && cadastre.municipality) || '',
    postalCode: address.postalCode || '',
    cadastralPending: false,
    streetSource: address.source || 'Catastro · dirección de parcela urbana',
    cadastralStreetAddress: address.address || (cadastre && cadastre.coordinateAddress) || ''
  };
}

function createDetailRow(label, value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const row = document.createElement('div');
  const key = document.createElement('span');
  const val = document.createElement('strong');
  key.textContent = label;
  val.textContent = String(value);
  row.append(key, val);
  return row;
}

function displayCadastral(info) {
  const card = $('cadastralCard');
  const facts = $('cadastralFacts');
  const units = $('cadastralUnits');
  const subparcels = $('cadastralSubparcels');
  const geometryList = $('cadastralGeometry');
  const addressesList = $('cadastralAddresses');
  const buildingsList = $('cadastralBuildings');
  const partsList = $('cadastralBuildingParts');
  const otherList = $('cadastralOtherConstructions');
  [facts, units, subparcels, geometryList, addressesList, buildingsList, partsList, otherList].forEach(node => node && node.replaceChildren());
  ['cadastralUnitsWrap','cadastralSubparcelsWrap','cadastralGeometryWrap','cadastralAddressesWrap','cadastralBuildingsWrap','cadastralBuildingPartsWrap','cadastralOtherConstructionsWrap'].forEach(id => { if ($(id)) $(id).hidden = true; });
  $('cadastralWfsNotes').hidden = true;
  $('cadastralWfsNotes').textContent = '';
  card.hidden = false;
  $('cadastralReference').textContent = info && info.reference ? info.reference : '—';
  const reference = info && (info.parcelReference || info.reference);
  $('cadastralOpen').href = reference
    ? `https://www.sedecatastro.gob.es/CYCBienInmueble/OVCListaBienes.aspx?refcat=${encodeURIComponent(reference)}`
    : 'https://www.sedecatastro.gob.es/';
  if (!info || info.status === 'loading') {
    $('cadastralStatus').textContent = 'Consultando la parcela por coordenadas y recuperando cartografía INSPIRE del Catastro…';
    $('cadastralStatus').className = 'cadastral-status loading';
    $('cadastralReference').textContent = 'Buscando referencia catastral…';
    return;
  }
  if (info.status === 'not-found') {
    $('cadastralStatus').textContent = info.message || 'El Catastro no ha identificado una parcela que contenga el punto.';
    $('cadastralStatus').className = 'cadastral-status';
    $('cadastralReference').textContent = 'No localizada';
    return;
  }
  if (info.status === 'error') {
    $('cadastralStatus').textContent = info.message || 'No se ha podido consultar el servicio catastral.';
    $('cadastralStatus').className = 'cadastral-status error';
    $('cadastralReference').textContent = 'Consulta no disponible';
    return;
  }
  $('cadastralStatus').textContent = info.status === 'found'
    ? 'Parcela localizada por coordenadas. Se muestran los datos alfanuméricos y geométricos que los servicios públicos del Catastro han devuelto.'
    : 'Referencia catastral localizada; algunos servicios complementarios no han devuelto datos.';
  $('cadastralStatus').className = `cadastral-status ${info.status === 'found' ? 'good' : 'partial'}`;
  $('cadastralReference').textContent = info.parcelReference || info.reference || '—';
  const records = info.details || [];
  const first = records[0] || {};
  const parcel = info.parcelGeometry || null;
  const addRows = [
    ['Dirección catastral', info.address || first.rawAddress],
    ['Municipio', info.municipality || first.municipality],
    ['Provincia', info.province || first.province],
    ['Naturaleza del inmueble', first.type === 'UR' ? 'Urbana' : first.type === 'RU' ? 'Rústica' : first.type],
    ['Número / etiqueta de parcela', parcel && parcel.label],
    ['Superficie oficial de parcela', parcel && parcel.areaValue ? `${parcel.areaValue} ${parcel.areaUnit || 'm²'}` : ''],
    ['Alta de parcela en Catastro', parcel && parcel.beginLifespanVersion],
    ['Fin de vigencia de parcela', parcel && parcel.endLifespanVersion],
    ['Precisión geométrica declarada de parcela', parcel && parcel.estimatedAccuracy ? `${parcel.estimatedAccuracy} m` : ''],
    ['Nivel catastral', parcel && (parcel.levelName || parcel.level)],
    ['Identificador INSPIRE de parcela', parcel && [parcel.namespace, parcel.localId].filter(Boolean).join(' · ')],
    ['Vértices de la geometría parcelaria', parcel && parcel.geometry ? parcel.geometry.vertices : ''],
    ['Anillos / superficies GML', parcel && parcel.geometry ? `${parcel.geometry.rings} anillos / ${parcel.geometry.surfaces} superficies` : ''],
    ['Sistema de referencia geométrico', parcel && parcel.geometry ? parcel.geometry.srs : ''],
    ['Punto de referencia interior ETRS89 / UTM 30N', parcel && parcel.referencePoint ? `${parcel.referencePoint.x.toFixed(3)}, ${parcel.referencePoint.y.toFixed(3)}` : ''],
    ['Centroide / punto de referencia catastral', info.centroid ? `${info.centroid.x}, ${info.centroid.y} (${info.centroid.srs})` : ''],
    ['Manzana / polígono catastral', info.zoning && (info.zoning.levelName || info.zoning.reference || info.zoning.label)],
    ['Identificador INSPIRE de manzana / polígono', info.zoning && [info.zoning.namespace, info.zoning.localId].filter(Boolean).join(' · ')],
    ['Escala original de cartografía', info.zoning && info.zoning.originalMapScaleDenominator ? `1:${info.zoning.originalMapScaleDenominator}` : ''],
    ['Antigüedad de zona catastral', info.zoning && info.zoning.beginLifespanVersion],
    ['Precisión geométrica declarada de zona', info.zoning && info.zoning.estimatedAccuracy ? `${info.zoning.estimatedAccuracy} m` : ''],
    ['Punto de referencia de manzana / polígono UTM', info.zoning && info.zoning.referencePoint ? `${info.zoning.referencePoint.x.toFixed(3)}, ${info.zoning.referencePoint.y.toFixed(3)}` : ''],
    ['Uso principal', first.builtUse],
    ['Superficie construida', first.builtSurface ? `${first.builtSurface} m²` : ''],
    ['Superficie de finca', first.plotSurface ? `${first.plotSurface} m²` : ''],
    ['Superficie de solar', first.solarSurface ? `${first.solarSurface} m²` : ''],
    ['Antigüedad', first.age],
    ['Coeficiente de participación', first.participation],
    ['Tipo de finca', first.estateType],
    ['Código postal', (info.nearestAddress && info.nearestAddress.postalCode) || first.postalCode || (first.address && first.address.postalCode)],
    ['Polígono', first.ruralPolygon],
    ['Parcela rústica', first.ruralParcel],
    ['Paraje', first.placeName]
  ];
  addRows.forEach(([label, value]) => {
    const row = createDetailRow(label, value);
    if (row) facts.appendChild(row);
  });
  if (records.length) {
    $('cadastralUnitsWrap').hidden = !records.some(item => item.units && item.units.length);
    $('cadastralSubparcelsWrap').hidden = !records.some(item => item.subparcels && item.subparcels.length);
    records.forEach(record => {
      (record.units || []).forEach(unit => {
        const item = document.createElement('li');
        item.textContent = [unit.use, unit.surface ? `${unit.surface} m²` : '', unit.typology].filter(Boolean).join(' · ');
        units.appendChild(item);
      });
      (record.subparcels || []).forEach(parcelItem => {
        const item = document.createElement('li');
        item.textContent = [parcelItem.code ? `Subparcela ${parcelItem.code}` : '', parcelItem.crop, parcelItem.qualification, parcelItem.intensity ? `Intensidad ${parcelItem.intensity}` : '', parcelItem.surface ? `${parcelItem.surface} m²` : ''].filter(Boolean).join(' · ');
        subparcels.appendChild(item);
      });
    });
  }

  if (parcel && parcel.geometry) {
    $('cadastralGeometryWrap').hidden = false;
    const geometryFacts = [
      `Geometría INSPIRE: ${parcel.geometry.vertices} vértices en ${parcel.geometry.rings} anillos y ${parcel.geometry.surfaces} superficies.`,
      parcel.geometry.bbox ? `Envolvente UTM: ${parcel.geometry.bbox.minX.toFixed(2)}, ${parcel.geometry.bbox.minY.toFixed(2)} – ${parcel.geometry.bbox.maxX.toFixed(2)}, ${parcel.geometry.bbox.maxY.toFixed(2)}.` : '',
      parcel.geometry.calculatedArea ? `Superficie geométrica calculada (aproximada): ${parcel.geometry.calculatedArea.toFixed(2)} m².` : '',
      parcel.estimatedAccuracy ? `Precisión geométrica declarada: ${parcel.estimatedAccuracy} m.` : '',
      info.zoning ? `Zona catastral: ${[info.zoning.levelName, info.zoning.reference, info.zoning.label].filter(Boolean).join(' · ')}.` : '',
      info.zoning && info.zoning.geometry ? `Geometría de zona: ${info.zoning.geometry.vertices} vértices, ${info.zoning.geometry.rings} anillos.` : '',
      info.zoning && info.zoning.bbox ? `Envolvente UTM de zona: ${info.zoning.bbox.minX.toFixed(2)}, ${info.zoning.bbox.minY.toFixed(2)} – ${info.zoning.bbox.maxX.toFixed(2)}, ${info.zoning.bbox.maxY.toFixed(2)}.` : '',
      parcel.zoningUrl ? 'La parcela está vinculada a una manzana urbana o polígono rústico (zoning INSPIRE).' : ''
    ].filter(Boolean);
    geometryFacts.forEach(text => { const li = document.createElement('li'); li.textContent = text; geometryList.appendChild(li); });
  }

  const addresses = info.addresses || [];
  if (addresses.length) {
    $('cadastralAddressesWrap').hidden = false;
    addresses.slice(0, 8).forEach((address, index) => {
      const li = document.createElement('li');
      li.textContent = `${index === 0 ? 'Dirección más próxima: ' : ''}${[address.streetName, address.number, address.postalCode, address.municipality].filter(Boolean).join(', ')} · ${address.specification || 'posición catastral'}${address.streetCode ? ` · código de vía ${address.streetCode}` : ''}${address.method ? ` · método ${address.method}` : ''}${address.position ? ` · UTM ${address.position.x.toFixed(2)}, ${address.position.y.toFixed(2)}` : ''}${address.positionSrs ? ` · ${address.positionSrs}` : ''}${address.dateAdded ? ` · alta ${address.dateAdded.slice(0,10)}` : ''}`;
      addressesList.appendChild(li);
    });
  }

  const buildingItems = info.buildings || [];
  if (buildingItems.length) {
    $('cadastralBuildingsWrap').hidden = false;
    buildingItems.slice(0, CATASTRO.maxDisplayedBuildings).forEach((building, index) => {
      const li = document.createElement('li');
      const facts = [
        building.currentUse ? `uso ${building.currentUse}` : '',
        building.condition ? `estado ${building.condition}` : '',
        building.constructionStart || building.constructionEnd ? `construcción ${building.constructionStart || '?'}–${building.constructionEnd || '?'}` : '',
        building.beginLifespanVersion ? `alta catastral ${building.beginLifespanVersion.slice(0,10)}` : '',
        building.officialArea ? `${building.officialArea} ${building.officialAreaUnit || 'm²'} ${building.officialAreaType || ''}` : '',
        building.photoUrl ? `foto de fachada disponible (${building.photoFormat || 'imagen'})` : '',
        building.geometryReference ? `geometría ${building.geometryReference}` : '',
        building.units ? `${building.units} unidades` : '',
        building.dwellings ? `${building.dwellings} viviendas` : '',
        building.geometry && building.geometry.vertices ? `${building.geometry.vertices} vértices de huella` : '',
        building.horizontalAccuracy ? `precisión geométrica ${building.horizontalAccuracy} m` : ''
      ].filter(Boolean);
      li.textContent = `Edificio ${index + 1}${building.reference ? ` · ${building.reference}` : ''}: ${facts.join(' · ') || 'Geometría de edificio disponible'}`;
      if (building.informationSystem && /^https:\/\//i.test(building.informationSystem)) {
        try {
          const infoUrl = new URL(building.informationSystem);
          if (['www.sedecatastro.gob.es', 'sedecatastro.gob.es'].includes(infoUrl.hostname)) {
            const referenceLink = document.createElement('a');
            referenceLink.href = infoUrl.toString();
            referenceLink.target = '_blank';
            referenceLink.rel = 'noopener noreferrer';
            referenceLink.textContent = 'Abrir ficha catastral del edificio';
            li.append(document.createElement('br'), referenceLink);
          }
        } catch (_) { /* Ignore malformed external references. */ }
      }
      if (building.photoUrl) {
        try {
          const photo = new URL(building.photoUrl);
          if (['ovc.catastro.meh.es', 'www.catastro.hacienda.gob.es'].includes(photo.hostname)) {
            photo.protocol = 'https:';
            const link = document.createElement('a');
            link.href = photo.toString();
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = 'Abrir fotografía de fachada (Catastro)';
            li.append(document.createElement('br'), link);
          }
        } catch (_) { /* Ignore malformed external document links. */ }
      }
      buildingsList.appendChild(li);
    });
  }
  const partItems = info.buildingParts || [];
  if (partItems.length) {
    $('cadastralBuildingPartsWrap').hidden = false;
    partItems.slice(0, CATASTRO.maxDisplayedBuildings).forEach((part, index) => {
      const li = document.createElement('li');
      li.textContent = `Parte ${index + 1}${part.id ? ` · ${part.id.split('.').pop()}` : ''}: ${[
        part.floorsAbove ? `${part.floorsAbove} plantas sobre rasante` : '',
        part.floorsBelow ? `${part.floorsBelow} plantas bajo rasante` : '',
        part.heightBelow ? `${part.heightBelow} m bajo rasante` : '',
        part.geometry && part.geometry.vertices ? `${part.geometry.vertices} vértices` : '',
        part.horizontalAccuracy ? `precisión ${part.horizontalAccuracy} m` : ''
      ].filter(Boolean).join(' · ') || 'Datos geométricos disponibles'}`;
      partsList.appendChild(li);
    });
  }
  const otherItems = info.otherConstructions || [];
  if (otherItems.length) {
    $('cadastralOtherConstructionsWrap').hidden = false;
    otherItems.slice(0, CATASTRO.maxDisplayedBuildings).forEach((other, index) => {
      const li = document.createElement('li');
      li.textContent = `Otra construcción ${index + 1}: ${other.constructionNature || 'Construcción auxiliar'}${other.geometry && other.geometry.vertices ? ` · ${other.geometry.vertices} vértices` : ''}`;
      otherList.appendChild(li);
    });
  }

  if (info.candidateCount) {
    const row = createDetailRow('Inmuebles vinculados a la parcela consultados', `${records.length} de ${info.candidateCount}`);
    if (row) facts.appendChild(row);
  }
  if (info.error) {
    const row = createDetailRow('Datos alfanuméricos adicionales', info.error);
    if (row) facts.appendChild(row);
  }
  if (info.wfsErrors && info.wfsErrors.length) {
    $('cadastralWfsNotes').hidden = false;
    $('cadastralWfsNotes').textContent = `Algunos conjuntos INSPIRE no han respondido: ${info.wfsErrors.join(' | ')}`;
  }
  $('cadastralNote').textContent = info.note || 'Se consultan datos públicos no protegidos. No se incluye titularidad ni valor catastral protegido.';
}

function cadastralLines(info) {
  if (!info) return [];
  if (info.status === 'not-found' || info.status === 'error') return [`Estado catastral: ${info.message || 'No disponible'}`];
  const lines = [
    `Referencia catastral de parcela: ${info.parcelReference || info.reference || 'No disponible'}`,
    `Dirección catastral: ${info.address || 'No disponible'}`,
    `Municipio: ${info.municipality || 'No disponible'}`,
    `Provincia: ${info.province || 'No disponible'}`
  ];
  if (info.centroid) lines.push(`Centroide catastral: ${info.centroid.x}, ${info.centroid.y} (${info.centroid.srs})`);
  if (info.parcelGeometry) {
    const parcel = info.parcelGeometry;
    if (parcel.label) lines.push(`Etiqueta / número de parcela: ${parcel.label}`);
    if (parcel.areaValue) lines.push(`Superficie oficial de parcela: ${parcel.areaValue} ${parcel.areaUnit || 'm²'}`);
    if (parcel.beginLifespanVersion) lines.push(`Alta de parcela en Catastro: ${parcel.beginLifespanVersion}`);
    if (parcel.endLifespanVersion) lines.push(`Fin de vigencia de parcela: ${parcel.endLifespanVersion}`);
    if (parcel.estimatedAccuracy) lines.push(`Precisión geométrica declarada de parcela: ${parcel.estimatedAccuracy} m`);
    if (parcel.levelName || parcel.level) lines.push(`Nivel catastral de parcela: ${parcel.levelName || parcel.level}`);
    if (parcel.namespace || parcel.localId) lines.push(`Identificador INSPIRE parcela: ${[parcel.namespace, parcel.localId].filter(Boolean).join(' · ')}`);
    if (parcel.geometry) {
      lines.push(`Geometría parcelaria INSPIRE: ${parcel.geometry.vertices} vértices, ${parcel.geometry.rings} anillos, ${parcel.geometry.surfaces} superficies${parcel.geometry.srs ? ` · ${parcel.geometry.srs}` : ''}`);
      if (parcel.geometry.calculatedArea) lines.push(`Área calculada de anillos (aproximada): ${parcel.geometry.calculatedArea.toFixed(2)} m²`);
      if (parcel.geometry.bbox) lines.push(`Envolvente UTM: ${parcel.geometry.bbox.minX.toFixed(2)}, ${parcel.geometry.bbox.minY.toFixed(2)} – ${parcel.geometry.bbox.maxX.toFixed(2)}, ${parcel.geometry.bbox.maxY.toFixed(2)}`);
    }
    if (parcel.referencePoint) lines.push(`Punto de referencia interior UTM: ${parcel.referencePoint.x.toFixed(3)}, ${parcel.referencePoint.y.toFixed(3)}`);
  }
  if (info.zoning) {
    lines.push(`Manzana / polígono catastral: ${[info.zoning.levelName, info.zoning.reference, info.zoning.label].filter(Boolean).join(' · ')}`);
    if (info.zoning.namespace || info.zoning.localId) lines.push(`Identificador INSPIRE de zona: ${[info.zoning.namespace, info.zoning.localId].filter(Boolean).join(' · ')}`);
    if (info.zoning.originalMapScaleDenominator) lines.push(`Escala original de cartografía de zona: 1:${info.zoning.originalMapScaleDenominator}`);
    if (info.zoning.beginLifespanVersion) lines.push(`Alta de manzana / polígono: ${info.zoning.beginLifespanVersion}`);
    if (info.zoning.estimatedAccuracy) lines.push(`Precisión geométrica declarada de zona: ${info.zoning.estimatedAccuracy} m`);
    if (info.zoning.referencePoint) lines.push(`Punto de referencia de zona UTM: ${info.zoning.referencePoint.x.toFixed(3)}, ${info.zoning.referencePoint.y.toFixed(3)}`);
    if (info.zoning.geometry) lines.push(`Geometría de zona: ${info.zoning.geometry.vertices} vértices, ${info.zoning.geometry.rings} anillos, ${info.zoning.geometry.surfaces} superficies`);
    if (info.zoning.bbox) lines.push(`Envolvente UTM de zona: ${info.zoning.bbox.minX.toFixed(2)}, ${info.zoning.bbox.minY.toFixed(2)} – ${info.zoning.bbox.maxX.toFixed(2)}, ${info.zoning.bbox.maxY.toFixed(2)}`);
  }
  (info.addresses || []).slice(0, 8).forEach((address, index) => {
    lines.push(`Dirección catastral ${index + 1}: ${[address.streetName, address.number, address.postalCode, address.municipality].filter(Boolean).join(', ')} · ${address.specification || 'posición catastral'}${address.streetCode ? ` · código de vía ${address.streetCode}` : ''}${address.method ? ` · método ${address.method}` : ''}${address.position ? ` · UTM ${address.position.x.toFixed(2)}, ${address.position.y.toFixed(2)}` : ''}${address.positionSrs ? ` · ${address.positionSrs}` : ''}${address.dateAdded ? ` · alta ${address.dateAdded}` : ''}`);
  });
  (info.buildings || []).forEach((building, index) => {
    lines.push(`Edificio ${index + 1}${building.reference ? ` (${building.reference})` : ''}: ${[
      building.currentUse ? `uso ${building.currentUse}` : '',
      building.condition ? `estado ${building.condition}` : '',
      building.constructionStart || building.constructionEnd ? `construcción ${building.constructionStart || '?'}–${building.constructionEnd || '?'}` : '',
      building.beginLifespanVersion ? `alta catastral ${building.beginLifespanVersion}` : '',
      building.officialArea ? `${building.officialArea} ${building.officialAreaUnit || 'm²'} ${building.officialAreaType || ''}` : '',
      building.photoUrl ? `foto fachada ${building.photoUrl}` : '',
      building.informationSystem ? `sistema de información ${building.informationSystem}` : '',
      building.geometryReference ? `geometría ${building.geometryReference}` : '',
      building.units ? `${building.units} unidades` : '', building.dwellings ? `${building.dwellings} viviendas` : ''
    ].filter(Boolean).join(' · ')}`);
  });
  (info.buildingParts || []).forEach((part, index) => lines.push(`Parte de edificio ${index + 1}: ${[part.floorsAbove ? `${part.floorsAbove} plantas sobre rasante` : '', part.floorsBelow ? `${part.floorsBelow} plantas bajo rasante` : '', part.heightBelow ? `${part.heightBelow} m bajo rasante` : ''].filter(Boolean).join(' · ')}`));
  (info.otherConstructions || []).forEach((item, index) => lines.push(`Otra construcción ${index + 1}: ${item.constructionNature || 'Construcción auxiliar'}`));
  (info.wfsErrors || []).forEach(error => lines.push(`Aviso WFS: ${error}`));
  (info.details || []).forEach((item, index) => {
    lines.push(`Inmueble ${index + 1}: ${item.reference || 'RC asociada no indicada'}`);
    if (item.type) lines.push(`Naturaleza: ${item.type === 'UR' ? 'Urbana' : item.type === 'RU' ? 'Rústica' : item.type}`);
    if (item.builtUse) lines.push(`Uso: ${item.builtUse}`);
    if (item.builtSurface) lines.push(`Superficie construida: ${item.builtSurface} m²`);
    if (item.plotSurface) lines.push(`Superficie de finca: ${item.plotSurface} m²`);
    if (item.solarSurface) lines.push(`Superficie de solar: ${item.solarSurface} m²`);
    if (item.age) lines.push(`Antigüedad: ${item.age}`);
    if (item.participation) lines.push(`Coeficiente de participación: ${item.participation}`);
    if (item.estateType) lines.push(`Tipo de finca: ${item.estateType}`);
    (item.units || []).forEach((unit, i) => lines.push(`Unidad constructiva ${i + 1}: ${[unit.use, unit.surface ? `${unit.surface} m²` : '', unit.typology].filter(Boolean).join(' · ')}`));
    (item.subparcels || []).forEach((parcel, i) => lines.push(`Subparcela ${i + 1}: ${[parcel.code, parcel.crop, parcel.qualification, parcel.intensity, parcel.surface ? `${parcel.surface} m²` : ''].filter(Boolean).join(' · ')}`));
  });
  lines.push('Datos públicos no protegidos; no se facilita titularidad ni valor catastral.');
  return lines;
}


async function runLookup(position, strictAccuracy) {
  const requestId = ++state.lookupRequestId;
  state.currentPosition = position;
  showCoordinates(position);
  requestElevation(position);
  state.lastLookupPosition = position;
  state.lastLookupAccuracy = Number(position.coords.accuracy);
  state.cadastre = null;
  updateCadastreMapStatus({ status: 'loading' });
  displayCadastral({ status: 'loading' });
  const cadastralPromise = queryCadastralParcel(position).catch(error => ({
    status: 'error', message: error.message || 'No se ha podido consultar el Catastro.', source: 'Dirección General del Catastro'
  }));
  try {
    const match = await lookupLocation(position, strictAccuracy);
    if (requestId !== state.lookupRequestId) return;
    state.currentPosition = position;
    showCoordinates(position);
    const initialMatch = prepareStreetForCadastralLookup(match);
    state.match = initialMatch;
    displayMatch(initialMatch);
    setBusy(false);
    $('locateButtonText').textContent = 'Actualizar mi posición';
    if (match.type === 'not-found') {
      setGpsStatus(state.watchId !== null
        ? 'Coordenadas capturadas; sigo buscando una lectura mejor. No se ha identificado una vía cercana en las capas consultadas.'
        : 'Coordenadas capturadas; no se ha localizado una vía cercana en las capas consultadas.', 'error');
    } else {
      setGpsStatus(state.watchId !== null
        ? 'Consulta del ICV completada. La búsqueda GPS continúa activa; Catastro está comprobando la parcela.'
        : 'Consulta del ICV completada. Catastro está comprobando la parcela.', strictAccuracy ? 'good' : 'waiting');
    }
    const cadastral = await cadastralPromise;
    if (requestId !== state.lookupRequestId) return;
    state.cadastre = cadastral;
    updateCadastreMapStatus(cadastral);
    state.match = enrichStreetFromCadastre(state.match, cadastral);
    if (cadastral && cadastral.municipality) state.match.municipality = state.match.municipality || cadastral.municipality;
    state.match.cadastre = cadastral;
    displayCadastral(cadastral);
    displayMatch(state.match);
    if (cadastral.status === 'found' || cadastral.status === 'partial') {
      setGpsStatus(state.watchId !== null
        ? 'Consulta cartográfica del ICV y Catastro completada. El GPS sigue activo.'
        : 'Consulta cartográfica del ICV y Catastro completada.', strictAccuracy ? 'good' : 'waiting');
    }
  } catch (error) {
    if (requestId !== state.lookupRequestId) return;
    setBusy(false);
    $('locateButtonText').textContent = 'Reintentar consulta';
    setGpsStatus(`No se ha podido completar la consulta cartográfica: ${error.message}`, 'error');
    if (!state.match) $('resultCard').hidden = true;
    const cadastral = await cadastralPromise;
    if (requestId === state.lookupRequestId) {
      state.cadastre = cadastral;
      updateCadastreMapStatus(cadastral);
      displayCadastral(cadastral);
    }
  }
}

async function lookupLocation(position, strictAccuracy) {
  const lat = position.coords.latitude;
  const lon = position.coords.longitude;
  const userPoint = lonLatToUtm30(lon, lat);
  const accuracy = position.coords.accuracy;
  const roadBBox = makeBBox(userPoint, CONFIG.searchRadiusMeters);
  const urbanBBox = makeBBox(userPoint, Math.max(450, Math.min(850, accuracy * 3)));
  setGpsStatus('Consultando cartografía del ICV: carreteras, callejero y, si existe como capa independiente, Caminos…', 'waiting');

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
    error: pathsResult.pathError ? pathsResult.pathError.message : 'La capa Caminos no ha devuelto datos.'
  };
  const pkFeatures = pkResult.features || [];
  const roadFeatures = roadResult.features || [];
  const portalFeatures = portalResult.features || [];
  const streetFeatures = streetResult.features || [];
  const catalogCandidates = roadCandidates(roadFeatures, userPoint);
  const road = catalogCandidates.road;
  const catalogUrban = catalogCandidates.urban;
  const catalogPath = catalogCandidates.path;
  const matchedPkList = findNearestPk(pkFeatures, road ? road.id : '', userPoint);
  const nearestPk = matchedPkList[0] || null;

  const street = nearestStreet(streetFeatures, userPoint);
  const portal = nearestPortal(portalFeatures, street, userPoint);
  const streetLineName = street && street.name ? String(street.name).trim() : '';
  const streetDistance = street ? street.projection.distance : null;
  // If no named Callejero axis was returned, a nearby official portal can
  // identify the street. Prefer a portal if it is closer than a mismatched edge.
  const portalIsCloserThanStreetAxis = Boolean(portal && streetDistance !== null && portal.distance < streetDistance);
  const portalUsable = Boolean(portal && portal.distance <= CONFIG.portalSnapLimitMeters
    && (portal.sameStreet || !streetLineName || portal.distance <= 18 || portalIsCloserThanStreetAxis));
  const streetUsable = Boolean(street && streetDistance <= CONFIG.streetSnapLimitMeters);
  const preferPortalName = Boolean(portalUsable && portal && portal.name
    && (!streetLineName || (!portal.sameStreet && portalIsCloserThanStreetAxis)));
  const streetName = preferPortalName ? portal.name
    : streetLineName || (portalUsable && portal && portal.name) || (portal && portal.name) || '';
  const catalogUrbanDistance = catalogUrban ? catalogUrban.projection.distance : null;
  const catalogUrbanUsable = Boolean(catalogUrban && catalogUrbanDistance <= CONFIG.streetSnapLimitMeters);
  const streetEvidenceDistances = [
    streetUsable ? streetDistance : null,
    portalUsable ? portal.distance : null,
    catalogUrbanUsable ? catalogUrbanDistance : null
  ].filter(Number.isFinite);
  const nearestStreetEvidence = streetEvidenceDistances.length ? Math.min(...streetEvidenceDistances) : null;
  const streetMatchAvailable = streetUsable || portalUsable || catalogUrbanUsable;

  // A road wins over a Camino at an intersection. If a Callejero edge or
  // portal is materially closer than the road axis, however, report the street;
  // within a 5 m tie the road keeps priority to avoid unstable flip-flopping.
  const roadWithinSnap = Boolean(road && road.projection.distance <= CONFIG.roadSnapLimitMeters);
  const roadWins = roadWithinSnap && (!streetMatchAvailable
    || road.projection.distance <= nearestStreetEvidence + 5);
  if (roadWins) {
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
      viarioAttributes: extractViarioAttributes(road.props, 'road'),
      accuracy, strictAccuracy, position,
      source: 'Catálogo del Sistema Viario',
      roadPriority: Boolean(catalogPath && catalogPath.projection.distance <= CONFIG.pathSnapLimitMeters)
        || pathInfo.status === 'found',
      sourceCounts: { pks: pkFeatures.length, roads: roadFeatures.length }
    };
  }

  if (streetUsable || portalUsable) {
    return {
      type: 'street', streetName: streetName || 'Callejero Digital Normalizado',
      number: null,
      portalDistance: null,
      streetDistance, accuracy, strictAccuracy, position,
      streetSource: 'Callejero Digital Normalizado · nombre de vía; número pendiente de contraste catastral',
      sourceCounts: { portals: portalFeatures.length, streets: streetFeatures.length }
    };
  }

  // The Catalog's explicit Camino-Vial urbano / Urbano classes are addresses,
  // not caminos. Keep that category as street even if a portal was not returned.
  if (catalogUrbanUsable) {
    const urbanName = getProperty(catalogUrban.props, [
      'nombre', 'name', 'nom_via', 'nom_calle', 'denominacion', 'denominació'
    ]);
    return {
      type: 'street', streetName: urbanName ? String(urbanName) : 'Vía urbana sin nombre publicado', number: null,
      portalDistance: null, streetDistance: catalogUrbanDistance,
      viarioAttributes: extractViarioAttributes(catalogUrban.props, 'street'),
      accuracy, strictAccuracy, position,
      streetSource: 'Catálogo del Sistema Viario · tramo clasificado como urbano',
      sourceCounts: { portals: portalFeatures.length, streets: streetFeatures.length }
    };
  }

  // Only a dedicated feature type discovered by exact layer name/title can be
  // presented as the Caminos layer. An explicit service-road type from the
  // viario catalogue is a separate, clearly identified fallback.
  if (pathInfo.status === 'found') {
    return {
      type: 'path', pathInfo, pathName: pathInfo.name,
      viarioAttributes: pathInfo.attributes || {},
      pathDistance: pathInfo.distance,
      accuracy, strictAccuracy, position,
      pathSource: pathInfo.layerTitle || pathInfo.layerName
    };
  }
  if (catalogPath && catalogPath.projection.distance <= CONFIG.pathSnapLimitMeters) {
    const props = catalogPath.props || {};
    const pathName = getProperty(props, [
      'nombre', 'name', 'nom_actual_catvias', 'nom_cami', 'nombre_camino', 'denominacion', 'denominació'
    ]);
    return {
      type: 'path',
      pathInfo: {
        status: 'found',
        layerName: 'CatalogoViarioCV.RedCarreteras',
        layerTitle: 'Catálogo del Sistema Viario · tramo auxiliar/camino de servicio',
        name: pathName ? String(pathName) : 'Camino de servicio sin nombre publicado',
        distance: catalogPath.projection.distance,
        attributes: extractViarioAttributes(props, 'path')
      },
      viarioAttributes: extractViarioAttributes(props, 'path'),
      pathName: pathName ? String(pathName) : 'Camino de servicio sin nombre publicado',
      pathDistance: catalogPath.projection.distance,
      accuracy, strictAccuracy, position,
      pathSource: 'Catálogo del Sistema Viario · clasificación explícita de camino de servicio'
    };
  }

  return {
    type: 'not-found', accuracy, strictAccuracy, position,
    note: 'No se ha podido confirmar una carretera, una calle o un camino dentro de los umbrales de proximidad establecidos.'
  };
}

function metres(value) { return Number.isFinite(value) ? `${value.toFixed(1)} m` : 'No disponible'; }

function displayPathInfo(pathInfo, position, matchType) {
  $('pathResult').hidden = matchType !== 'path';
  if (matchType !== 'path') return;
  const info = pathInfo || { status: 'unavailable', layerTitle: 'Caminos', error: 'Sin datos de consulta.' };
  $('pathLayerName').textContent = info.layerTitle || info.layerName || 'Caminos';
  $('pathCoordinates').textContent = `${position.coords.latitude.toFixed(7)}, ${position.coords.longitude.toFixed(7)}`;
  $('pathResult').classList.toggle('path-found', info.status === 'found');
  $('pathResult').classList.toggle('path-unavailable', info.status === 'unavailable');
  if (info.status === 'found') {
    $('pathName').textContent = info.name || 'Camino del catálogo';
    $('pathStatus').textContent = 'Camino localizado en la capa cartográfica oficial.';
  } else {
    $('pathName').textContent = 'No se ha podido identificar el camino';
    $('pathStatus').textContent = info.error || 'Consulta no disponible';
  }
}

function displayMatch(match) {
  state.match = match;
  $('resultCard').hidden = false;
  $('roadResult').hidden = match.type !== 'road';
  $('streetResult').hidden = match.type !== 'street';
  $('pathResult').hidden = match.type !== 'path';
  $('resultTitle').textContent = match.type === 'road' ? 'Carretera localizada'
    : match.type === 'street' ? 'Calle localizada'
      : match.type === 'path' ? 'Camino localizado' : 'Sin coincidencia próxima';
  const badge = $('resultBadge');
  badge.textContent = match.strictAccuracy ? 'GPS ≤ 5 m' : 'GPS > 5 m';
  badge.classList.toggle('warning', !match.strictAccuracy);
  $('resultNote').className = 'result-note';
  displayPathInfo(match.pathInfo, match.position, match.type);

  if (match.type === 'road') {
    $('roadName').textContent = match.roadName;
    $('roadCodeRow').hidden = !match.roadCode;
    $('roadCode').textContent = match.roadCode || '—';
    $('pkReference').textContent = match.nearestPk && match.nearestPk.numberRaw !== undefined ? `PK ${match.nearestPk.numberRaw}` : 'No se encontró un hito PK';
    renderViarioDetails('roadViarioDetails', match, 'Carretera');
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
  } else if (match.type === 'street') {
    $('roadCodeRow').hidden = true;
    $('streetName').textContent = match.streetName;
    $('streetNumber').textContent = match.cadastralPending ? 'Consultando Catastro…' : (match.number || 'No identificado por Catastro');
    $('streetMethod').textContent = match.streetSource || 'Catastro · dirección catastral';
    renderViarioDetails('streetViarioDetails', match, match.viarioAttributes && match.viarioAttributes.vialType ? match.viarioAttributes.vialType : 'Calle urbana');
    $('resultNote').textContent = match.cadastralPending
      ? 'Se está consultando la parcela que contiene las coordenadas GPS. No se muestra el portal aproximado del Callejero del ICV.'
      : match.number
        ? 'El nombre y el número proceden de la dirección catastral de la parcela identificada por coordenadas. El portal del Callejero del ICV no se utiliza como sustituto.'
        : 'Se ha identificado la calle, pero Catastro no ha confirmado un número para la parcela de estas coordenadas. No se muestra el portal más próximo del Callejero del ICV.';
  } else if (match.type === 'path') {
    $('roadCodeRow').hidden = true;
    $('pathName').textContent = match.pathName || (match.pathInfo && match.pathInfo.name) || 'Camino sin nombre publicado';
    renderViarioDetails('pathViarioDetails', { ...match, viarioAttributes: match.viarioAttributes || (match.pathInfo && match.pathInfo.attributes) || {} }, 'Camino');
    $('resultNote').textContent = `Camino identificado en ${match.pathSource || 'la cartografía oficial'}.`;
  } else {
    $('roadCodeRow').hidden = true;
    $('resultNote').textContent = match.note;
  }

  if (match.type === 'street' && match.cadastralStreetAddress) {
    $('resultNote').textContent += ` Dirección catastral utilizada: ${match.cadastralStreetAddress}.`;
  }
  if (!match.strictAccuracy) {
    $('resultNote').textContent = `BAJA PRECISIÓN ACEPTADA: Android comunicó ± ${match.accuracy.toFixed(1)} metros, por encima del umbral estricto de 5 metros. La posición se ha utilizado porque has pulsado «Aceptar de todos modos». La búsqueda GPS continúa activa hasta conseguir una lectura mejor. ${$('resultNote').textContent}`;
    $('resultNote').classList.remove('good');
  } else {
    $('resultNote').classList.add('good');
  }
}

function viarioTextLines(match) {
  if (!match || !['road', 'path', 'street'].includes(match.type)) return [];
  const info = match.viarioAttributes || {};
  const municipality = info.municipality || match.municipality || (state.cadastre && state.cadastre.municipality) || '';
  const municipalityCode = info.municipalityCode || '';
  const fallbackType = match.type === 'road' ? 'Carretera' : match.type === 'path' ? 'Camino' : 'Calle urbana';
  const notPublished = 'No publicado en la capa consultada';
  const rows = [
    ['Término municipal', municipality || (municipalityCode ? `Código INE ${municipalityCode} (nombre no publicado)` : 'No disponible en la cartografía consultada')],
    ['Tipo de vial', info.vialType || fallbackType],
    ['Firme', info.firm || notPublished],
    ['Tipo de calzada', info.carriageway || notPublished],
    ['Sentido de circulación', info.direction || notPublished],
    ['Titular', info.owner || notPublished],
    ['Restricción de acceso', info.access || notPublished]
  ];
  if (info.accessRestrictions && info.accessRestrictions.length) rows.push(['Restricciones adicionales', info.accessRestrictions.join(' · ')]);
  if (info.speedLimit) rows.push(['Límite de velocidad', `${info.speedLimit} km/h`]);
  if (info.lanes) rows.push(['Número de carriles', info.lanes]);
  return rows.map(([label, value]) => `${label}: ${value}`);
}

function resultAsText() {
  const p = state.currentPosition;
  if (!p) return '';
  const coords = `Fecha y hora de adquisición: ${formatAcquisitionTime(p)}\nLatitud: ${p.coords.latitude.toFixed(7)}\nLongitud: ${p.coords.longitude.toFixed(7)}\nPrecisión GPS: ± ${p.coords.accuracy.toFixed(1)} metros${p.coords.accuracy > CONFIG.strictAccuracyMeters ? ' (baja precisión aceptada manualmente)' : ' (umbral de 5 metros cumplido)'}\n${altitudeText()}`;
  const match = state.match;
  if (!match) return coords;
  let details = '';
  if (match.type === 'road') {
    const pk = match.interpolated ? `${formatPk(match.interpolated.km)} (interpolado)` : match.nearestPk ? `PK ${match.nearestPk.numberRaw} (hito más próximo)` : 'No disponible';
    details = `\nCarretera: ${match.roadName}${match.roadCode ? `\nCódigo / designación: ${match.roadCode}` : ''}\nPunto kilométrico: ${pk}\nPK oficial de referencia: ${match.nearestPk ? match.nearestPk.numberRaw : 'No disponible'}`;
  } else if (match.type === 'street') {
    details = `\nCalle: ${match.streetName}\nFuente: ${match.streetSource || 'Catastro'}\nNúmero: ${match.number || 'No identificado por Catastro'}\nDirección catastral: ${match.cadastralStreetAddress || 'No disponible'} `;
  } else if (match.type === 'path') {
    details = `\nCamino: ${match.pathName || (match.pathInfo && match.pathInfo.name) || 'Sin nombre publicado'}\nCapa: ${(match.pathInfo && (match.pathInfo.layerTitle || match.pathInfo.layerName)) || match.pathSource || 'Caminos'}`;
  } else {
    details = `\nResultado cartográfico: ${match.note || 'Sin coincidencia próxima'}`;
  }
  const viario = viarioTextLines(match).length ? `\n${viarioTextLines(match).join('\n')}` : '';
  const cadastreText = cadastralLines(state.cadastre).length
    ? `\n\nINFORMACIÓN CATASTRAL · DIRECCIÓN GENERAL DEL CATASTRO\n${cadastralLines(state.cadastre).join('\n')}`
    : '';
  return `${coords}${details}${viario}${cadastreText}\n\nFuentes: Institut Cartogràfic Valencià · Dirección General del Catastro · IGN/CNIG.`;
}

function reportSections() {
  const p = state.currentPosition;
  const match = state.match;
  const accuracy = p.coords.accuracy;
  const sections = [
    { type: 'heading', text: 'ADQUISICIÓN DE LA POSICIÓN' },
    { type: 'row', text: `Fecha y hora: ${formatAcquisitionTime(p)}` },
    { type: 'row', text: `Precisión GPS: ± ${accuracy.toFixed(1)} metros` },
    { type: 'row', text: `Validación: ${accuracy <= CONFIG.strictAccuracyMeters ? 'umbral estricto de 5 m cumplido' : 'baja precisión aceptada manualmente; GPS sigue buscando una lectura mejor'}` },
    { type: 'heading', text: 'COORDENADAS GEOGRÁFICAS · WGS84' },
    { type: 'row', text: `Latitud: ${p.coords.latitude.toFixed(7)}` },
    { type: 'row', text: `Longitud: ${p.coords.longitude.toFixed(7)}` },
    { type: 'row', text: altitudeText() }
  ];
  if (match.type === 'road') {
    const pk = match.interpolated ? `${formatPk(match.interpolated.km)} · estimación interpolada` : match.nearestPk ? `PK ${match.nearestPk.numberRaw} · hito oficial más próximo` : 'No disponible';
    sections.push(
      { type: 'heading', text: 'CARRETERA · CATÁLOGO DEL SISTEMA VIARIO' },
      { type: 'row', text: `Carretera: ${match.roadName}` },
      ...(match.roadCode ? [{ type: 'row', text: `Código / designación: ${match.roadCode}` }] : []),
      { type: 'row', text: `Punto kilométrico: ${pk}` },
      { type: 'row', text: `Hito PK de referencia: ${match.nearestPk ? match.nearestPk.numberRaw : 'No disponible'}` }
    );
  } else if (match.type === 'street') {
    sections.push(
      { type: 'heading', text: 'CALLE · DIRECCIÓN CATASTRAL' },
      { type: 'row', text: `Calle: ${match.streetName}` },
      { type: 'row', text: `Fuente: ${match.streetSource || 'Catastro'}` },
      { type: 'row', text: `Número de portal: ${match.number || 'No identificado por Catastro'}` },
      { type: 'row', text: `Dirección catastral: ${match.cadastralStreetAddress || 'No disponible'}` }
    );
  } else if (match.type === 'path') {
    const pathInfo = match.pathInfo || {};
    sections.push(
      { type: 'heading', text: 'CAMINO · CARTOGRAFÍA ICV' },
      { type: 'row', text: `Nombre del camino: ${match.pathName || pathInfo.name || 'Sin nombre publicado'}` },
      { type: 'row', text: `Capa: ${pathInfo.layerTitle || pathInfo.layerName || match.pathSource || 'Caminos'}` }
    );
  } else {
    sections.push({ type: 'heading', text: 'RESULTADO CARTOGRÁFICO' }, { type: 'row', text: match.note || 'Sin coincidencia próxima.' });
  }
  viarioTextLines(match).forEach(line => sections.push({ type: 'row', text: line }));
  const cadastreRows = cadastralLines(state.cadastre);
  if (cadastreRows.length) {
    sections.push({ type: 'heading', text: 'INFORMACIÓN CATASTRAL · DIRECCIÓN GENERAL DEL CATASTRO' });
    cadastreRows.forEach(line => sections.push({ type: 'row', text: line }));
  }
  if (match.strictAccuracy === false) sections.push({ type: 'warning', text: `ADVERTENCIA: ubicación aceptada manualmente con precisión superior a 5 m (± ${accuracy.toFixed(1)} m). Comprueba la posición antes de utilizarla como referencia técnica.` });
  if (match.type === 'road' && match.interpolated) sections.push({ type: 'note', text: 'El PK interpolado es una estimación geométrica y no un dato certificado emitido directamente por el ICV.' });
  sections.push({ type: 'footer', text: 'Fuentes: Institut Cartogràfic Valencià · Dirección General del Catastro · IGN/CNIG MDT05. Coordenadas WGS84.' });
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
function buildCatastroMapUrl(cadastre) {
  const reference = String(cadastre && (cadastre.parcelReference || cadastre.reference) || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{14,20}$/.test(reference)) {
    throw new Error('Catastro todavía no ha devuelto una referencia de parcela válida para esta posición.');
  }
  // Official SEC parcel deep-link pattern: open cartography focused on the
  // 14-character parcel reference returned by Consulta_RCCOOR.
  const parcelReference = reference.slice(0, 14);
  const url = new URL('https://www1.sedecatastro.gob.es/Cartografia/mapa.aspx');
  url.searchParams.set('refcat', parcelReference);
  url.searchParams.set('from', 'OVCBusqueda');
  url.searchParams.set('pest', 'rc');
  url.searchParams.set('final', '');
  url.searchParams.set('RCCompleta', parcelReference);
  if (cadastre && cadastre.provinceCode) url.searchParams.set('del', String(cadastre.provinceCode).padStart(2, '0'));
  if (cadastre && cadastre.municipalityCode) url.searchParams.set('mun', String(cadastre.municipalityCode).padStart(3, '0'));
  url.searchParams.set('ZV', 'NO');
  url.searchParams.set('anyoZV', '');
  return url.toString();
}

$('openCadastreMap').addEventListener('click', () => {
  if (!state.currentPosition) {
    toast('Primero espera a que la posición se valide o pulsa «Aceptar de todos modos».');
    $('cadastreMapStatus').textContent = 'El acceso aparecerá cuando la posición se valide o aceptes una lectura de baja precisión.';
    return;
  }
  if (!state.cadastre || !state.cadastre.parcelReference) {
    const pending = !state.cadastre || state.cadastre.status === 'loading';
    const message = pending
      ? 'Catastro todavía está identificando la parcela. Espera a que termine la consulta y vuelve a pulsar.'
      : 'Catastro no ha podido identificar una parcela para esta posición. No se abrirá un mapa aproximado.';
    toast(message);
    $('cadastreMapStatus').textContent = message;
    return;
  }
  try {
    const url = buildCatastroMapUrl(state.cadastre);
    const mapWindow = window.open(url, '_blank', 'noopener,noreferrer');
    if (!mapWindow) window.location.assign(url);
  } catch (error) {
    toast(error.message || 'No se ha podido abrir el visor del Catastro.');
  }
});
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
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(registration => registration.update()).catch(() => {}));
}
