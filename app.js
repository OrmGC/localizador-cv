'use strict';

const CONFIG = {
  wfsUrl: 'https://terramapas.icv.gva.es/0901_Viarias',
  cv05WfsUrl: 'https://terramapas.icv.gva.es/0101_BCV05',
  searchRadiusMeters: 2200,
  roadSnapLimitMeters: 55,
  streetSnapLimitMeters: 125,
  portalSnapLimitMeters: 110,
  portalToStreetSnapLimitMeters: 22,
  pkMarkerSnapLimitMeters: 100,
  pkSearchRadiusMeters: 20000,
  roadNetworkRadiusMeters: 12000,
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
  targetAccuracyMeters: 5,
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
  pathNameFields: null,
  cv05ComuRedLayer: null,
  roadPkSchema: null,
  cadastre: null,
  altitude: null,
  elevationRequestId: 0,
  elevationController: null,
  lastElevationPosition: null,
  lastElevationAccuracy: Infinity,
  notificationPlayed: false,
  audioContext: null,
  searchResult: null,
  searchCandidates: [],
  searchBusy: false,
  searchRequestId: 0,
  searchAbortController: null,
  municipalityCache: new Map(),
  cartoCiudadCandidateCache: new Map(),
  pathMap: null,
  pathMapRouteLayer: null,
  pathMapAccessMarker: null,
  pathMapEndpoints: null,
  pathMapAccessPoint: null,
  pathMapResult: null,
  pathMapLatLngLines: [],
  pathMapLeafletFallbackLoading: false,
  alicantePathNetwork: null,
  alicantePathNetworkPromise: null
};

function unlockNotificationAudio() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  try {
    if (!state.audioContext) state.audioContext = new AudioContextClass();
    if (state.audioContext.state === 'suspended') state.audioContext.resume().catch(() => {});
  } catch (_) { /* El sonido es opcional; no debe afectar a la localización. */ }
}

function playLocationNotification() {
  if (state.notificationPlayed) return;
  state.notificationPlayed = true;
  const context = state.audioContext;
  if (!context || context.state !== 'running') return;
  try {
    const now = context.currentTime;
    [880, 1175].forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = now + index * 0.13;
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.16, start + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.12);
      oscillator.connect(gain); gain.connect(context.destination);
      oscillator.start(start); oscillator.stop(start + 0.13);
    });
  } catch (_) { /* Fallo de audio no interrumpe el resultado GPS. */ }
}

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
  document.querySelectorAll('input[name="targetAccuracy"]').forEach(input => { input.disabled = isBusy; });
  $('locateButtonText').textContent = buttonLabel || (isBusy ? 'Buscando posición…' : 'Localizar mi posición');
}

function updateAccuracy(position) {
  const accuracy = Number(position.coords.accuracy);
  $('accuracyRow').hidden = false;
  $('accuracyValue').textContent = Number.isFinite(accuracy) ? `± ${accuracy.toFixed(1)} metros` : 'No disponible';
  $('accuracyBar').style.width = `${Math.max(3, Math.min(100, (1 - Math.min(accuracy, 50) / 50) * 100))}%`;
  const accurate = Number.isFinite(accuracy) && accuracy <= state.targetAccuracyMeters;
  $('precisionPill').textContent = `Umbral ≤ ${state.targetAccuracyMeters} m`;
  $('accuracyWarning').querySelector('strong').textContent = `Precisión superior a ${state.targetAccuracyMeters} metros`;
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
  state.notificationPlayed = false;
  unlockNotificationAudio();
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
  const selectedAccuracy = document.querySelector('input[name="targetAccuracy"]:checked');
  state.targetAccuracyMeters = selectedAccuracy ? Number(selectedAccuracy.value) : 5;
  state.lookupRequestId += 1; // invalidate any older WFS request still in flight
  state.bestPosition = null;
  state.currentPosition = null;
  state.match = null;
  if (state.elevationController) state.elevationController.abort();
  state.elevationRequestId += 1;
  state.elevationController = null;
  state.lastElevationPosition = null;
  state.lastElevationAccuracy = Infinity;
  state.altitude = null;
  state.acceptedLowAccuracy = false;
  state.lastLookupPosition = null;
  state.lastLookupAccuracy = Infinity;
  $('approxButton').hidden = true;
  $('accuracyWarning').hidden = true;
  $('coordinatesCard').hidden = true;
  $('resultCard').hidden = true;
  $('accuracyRow').hidden = true;
  setBusy(true, 'Buscando señal GPS…');
  setGpsStatus(`Buscando ubicación. La posición se validará automáticamente con precisión de ${state.targetAccuracyMeters} metros o mejor. La búsqueda no tiene límite de tiempo; también puedes aceptar una lectura menos precisa.`, 'waiting');

  // Deliberately omit the `timeout` option: its default is Infinity. A GPS
  // timeout must not cancel the continuous watch, especially indoors.
  state.watchId = navigator.geolocation.watchPosition(onPosition, onLocationError, {
    enableHighAccuracy: true,
    // Admit a recent system-cached fix for a faster first position; the high-accuracy
    // watch remains active and continues refining it with Android's location provider.
    maximumAge: 5000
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
    if (accuracy <= state.targetAccuracyMeters) {
      state.acceptedLowAccuracy = false;
      state.bestPosition = position;
      state.currentPosition = position;
      showCoordinates(position);
      stopWatching();
      setGpsStatus(`Precisión de ± ${accuracy.toFixed(1)} metros: umbral de ${state.targetAccuracyMeters} m cumplido. Consultando cartografía…`, 'good');
      $('approxButton').hidden = true;
      setBusy(true, 'Consultando cartografía…');
      runLookup(position, true);
      return;
    }

    setGpsStatus(`Aceptación manual activa. Última lectura ± ${accuracy.toFixed(1)} m; la búsqueda GPS continúa sin límite de tiempo y actualizará el resultado al mejorar la precisión o cambiar la posición.`, 'waiting');
    if (state.busy) requestElevation(position); // Refresh terrain height only after a material movement/accuracy gain.
    if (!state.busy && shouldRefreshAcceptedLookup(position)) runLookup(position, false);
    return;
  }

  // Before manual acceptance, keep the most accurate reading while waiting
  // indefinitely for the user-selected accuracy threshold.
  const best = state.bestPosition;
  const bestAccuracy = Number(best.coords.accuracy);
  updateAccuracy(best);

  if (bestAccuracy <= state.targetAccuracyMeters) {
    state.acceptedLowAccuracy = false;
    state.currentPosition = best;
    showCoordinates(best);
    stopWatching();
    setGpsStatus(`Precisión de ± ${bestAccuracy.toFixed(1)} metros: umbral de ${state.targetAccuracyMeters} m cumplido. Consultando cartografía…`, 'good');
    $('approxButton').hidden = true;
    setBusy(true, 'Consultando cartografía…');
    runLookup(best, true);
    return;
  }

  if (isBetter) {
    setGpsStatus(`Señal recibida: ± ${bestAccuracy.toFixed(1)} metros. Continúo buscando una precisión de ${state.targetAccuracyMeters} m o mejor, sin límite de tiempo.`, 'waiting');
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
  if (!Number.isFinite(accuracy) || accuracy <= state.targetAccuracyMeters) return;
  state.acceptedLowAccuracy = true;
  state.currentPosition = state.bestPosition;
  // IMPORTANT: do not stop watchPosition here. It remains active indefinitely
  // and a later fix within the selected threshold replaces the accepted fix.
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

function elevationValueFromPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('El servicio IGN getElevation ha devuelto una respuesta vacía o no válida.');
  }
  if (payload.error || payload.code === 'InvalidParameterValue' || payload.status === 'failed') {
    const detail = payload.error && (payload.error.message || payload.error)
      || payload.message || 'El proceso getElevation ha devuelto un error.';
    throw new Error(String(detail));
  }
  // The documented synchronous response contains `values`; some gateways
  // wrap that output in outputs.values.value.
  const values = payload.values !== undefined ? payload.values
    : payload.outputs && payload.outputs.values
      ? (payload.outputs.values.value !== undefined ? payload.outputs.values.value : payload.outputs.values)
      : null;
  const altitude = firstFiniteNumber(values);
  if (altitude === null || altitude < -500 || altitude > 9000) {
    throw new Error('El servicio IGN getElevation no ha devuelto un valor numérico válido del MDT05 para este punto.');
  }
  return altitude;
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
  const altitude = elevationValueFromPayload(payload);
  return {
    status: 'found',
    value: altitude,
    source: 'IGN/CNIG · API-Processes getElevation · MDT05',
    datum: 'Altura ortométrica (sobre el nivel medio del mar)',
    resolution: 'Modelo digital del terreno MDT05 · malla de 5 m · primera cobertura PNOA-LiDAR',
    horizontalAccuracy: 'Resolución de celda de 5 m; no equivale a una incertidumbre vertical de 5 m'
  };
}

function displayElevation(info, position) {
  const value = $('elevationValue');
  const source = $('elevationSource');
  if (!value || !source) return;
  if (!info || info.status === 'loading') {
    value.textContent = 'Calculando…';
    source.textContent = 'Consultando el servicio oficial de elevaciones del IGN (MDT05, malla de 5 m). Se calcula altura ortométrica del terreno, no la altitud GPS del teléfono.';
    return;
  }
  if (info.status === 'found' && Number.isFinite(info.value)) {
    value.textContent = `${info.value.toFixed(1)} m`;
    source.textContent = `${info.source || 'IGN · API-Processes getElevation'} · ${info.resolution || 'MDT05, malla de 5 m'} · ${info.datum || 'Altura ortométrica sobre el nivel medio del mar'}.`;
    return;
  }
  value.textContent = 'No disponible';
  source.textContent = info.message || 'El servicio oficial de elevación no ha devuelto una cota válida.';
}

function requestElevation(position, force = false) {
  if (!position || !position.coords) return;
  if (!force && state.lastElevationPosition) {
    const previous = state.lastElevationPosition.coords;
    const currentPoint = lonLatToUtm30(Number(position.coords.longitude), Number(position.coords.latitude));
    const previousPoint = lonLatToUtm30(Number(previous.longitude), Number(previous.latitude));
    const movedMeters = distance(currentPoint, previousPoint);
    const accuracyGain = Number(state.lastElevationAccuracy) - Number(position.coords.accuracy);
    if (movedMeters < 25 && accuracyGain < 5) return;
  }
  if (state.elevationController) state.elevationController.abort();
  const requestId = ++state.elevationRequestId;
  const controller = new AbortController();
  state.elevationController = controller;
  state.lastElevationPosition = position;
  state.lastElevationAccuracy = Number(position.coords.accuracy);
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
    .finally(() => {
      clearTimeout(timeoutId);
      if (requestId === state.elevationRequestId) state.elevationController = null;
    });
}

function altitudeText() {
  const info = state.altitude;
  if (info && info.status === 'found') {
    return `Altitud del terreno: ${info.value.toFixed(1)} m sobre el nivel medio del mar (altura ortométrica). Fuente: ${info.source || 'IGN · API-Processes getElevation'}; resolución: ${info.resolution || 'MDT05, malla de 5 m'}.`;
  }
  if (info && info.status === 'loading') return 'Altitud del terreno: consulta en curso al modelo digital del terreno del IGN (MDT05, malla de 5 m).';
  if (info && info.message) return `Altitud del terreno: no disponible (${info.message}).`;
  return 'Altitud del terreno: consulta pendiente al modelo digital del terreno del IGN.';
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
  setGvaEmbeddedViewer(position);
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

function utm30ToLonLat(x, y) {
  const a=6378137, f=1/298.257222101, k0=.9996, e2=f*(2-f), e1=(1-Math.sqrt(1-e2))/(1+Math.sqrt(1-e2));
  const ep2=e2/(1-e2), e4=e2*e2, e6=e4*e2, m=y/k0;
  const mu=m/(a*(1-e2/4-3*e4/64-5*e6/256));
  const p1=mu+(3*e1/2-27*e1**3/32)*Math.sin(2*mu)+(21*e1**2/16-55*e1**4/32)*Math.sin(4*mu)+(151*e1**3/96)*Math.sin(6*mu)+(1097*e1**4/512)*Math.sin(8*mu);
  const n1=a/Math.sqrt(1-e2*Math.sin(p1)**2), t1=Math.tan(p1)**2, c1=ep2*Math.cos(p1)**2, r1=a*(1-e2)/(1-e2*Math.sin(p1)**2)**1.5, d=(x-500000)/(n1*k0);
  const lat=p1-(n1*Math.tan(p1)/r1)*(d*d/2-(5+3*t1+10*c1-4*c1*c1-9*ep2)*d**4/24+(61+90*t1+298*c1+45*t1*t1-252*ep2-3*c1*c1)*d**6/720);
  const lon=-3*Math.PI/180+(d-(1+2*t1+c1)*d**3/6+(5-2*c1+28*t1-3*c1*c1+8*ep2+24*t1*t1)*d**5/120)/Math.cos(p1);
  return [lon*180/Math.PI,lat*180/Math.PI];
}

function featureXY(coord) {
  if (!Array.isArray(coord) || coord.length < 2) return null;
  const x = Number(coord[0]);
  const y = Number(coord[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  // ICV/GeoServer GML can honor EPSG axis order (lat,lon), while GeoJSON is
  // always consumed as x,y. Around the Comunitat Valenciana those ranges are
  // unambiguous: latitude 35..45 and longitude -10..5. Normalize either order
  // into ETRS89 / UTM zone 30 before measuring marker-to-axis distances.
  let projected;
  if (x >= 35 && x <= 45 && y >= -10 && y <= 5) projected = lonLatToUtm30(y, x);
  else if (x >= -10 && x <= 5 && y >= 35 && y <= 45) projected = lonLatToUtm30(x, y);
  else if (Math.abs(x) <= 180 && Math.abs(y) <= 90) projected = lonLatToUtm30(x, y);
  else projected = [x, y];
  // Preserve the vertical coordinate when the source has one. Most existing
  // calculations use XY only; intersection checks also use Z to avoid treating
  // a bridge/underpass crossing as an at-grade junction.
  const z = coord.length >= 3 ? Number(coord[2]) : NaN;
  if (Number.isFinite(z)) projected.push(z);
  return projected;
}

function getProperty(props, aliases) {
  if (!props) return undefined;
  // El orden de los alias es intencionado: por ejemplo, Numero_pk debe tener
  // prioridad sobre id_pk. Iterar las propiedades del objeto hacía que el
  // orden de serialización del WFS pudiera devolver el identificador del hito
  // en lugar del kilometraje real.
  const entries = new Map();
  for (const [key, value] of Object.entries(props)) {
    const normalized = normalizedKey(key);
    if (!entries.has(normalized) && value !== null && value !== undefined && String(value).trim() !== '') {
      entries.set(normalized, value);
    }
  }
  for (const alias of (Array.isArray(aliases) ? aliases : [aliases])) {
    const value = entries.get(normalizedKey(alias));
    if (value !== undefined) return value;
  }
  return undefined;
}

function firstNonEmptyProperty(...values) {
  return values.find(value => value !== undefined && value !== null && String(value).trim() !== '');
}

function callejeroPortalNumber(props) {
  const direct = getProperty(props, [
    'Portal_label', 'portal_label', 'portal', 'portal_numero', 'numero_portal',
    'num_portal', 'n_portal', 'num_policia', 'numero_policia', 'numero',
    'num', 'house_number', 'address_number', 'locator_designator', 'designator'
  ]);
  if (direct !== undefined) return String(direct).trim();

  // Schema aliases vary between ICV export formats. As a guarded fallback,
  // accept a field explicitly describing a portal number, never IDs/codes,
  // kilometre points, ranges or aggregate counts.
  const candidates = Object.entries(props || {}).filter(([key, value]) => {
    const k = normalizedKey(key);
    if (value === null || value === undefined || String(value).trim() === '') return false;
    if (!/(portal|numero|numer|policia|police|housenumber|designator)/.test(k)) return false;
    if (/(^id|codigo|codig|tipo|type|pk|kilomet|total|count|desde|hasta|inicio|fin|from|to)/.test(k)) return false;
    return true;
  });
  return candidates.length ? String(candidates[0][1]).trim() : null;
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
  const cadastralMunicipality = '';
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

// El WFS puede serializar un mismo id_vial como entero, decimal o texto.
// Canonizamos valores numéricos para no perder la relación portal-vial/PK-vial.
function normVialId(value) {
  if (value === undefined || value === null || String(value).trim() === '') return '';
  const raw = String(value).trim();
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return raw.toLowerCase();
  // id_vial is Float(8). WFS may serialize the same key as 123, 123.0 or
  // 123.0000001. Round to the published field precision before comparing.
  return Number(numeric.toFixed(6)).toString();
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

// Numero_pk is published by the ICV as CharacterString, not as a numeric
// field. Depending on the WFS output, it can arrive as 12+350, 12.350,
// 12,350 or as an integer number of metres (12350). Normalize all known
// representations to kilometres without changing generic numeric parsing.
function parseOfficialPkKm(value) {
  if (value === undefined || value === null) return null;
  const raw = String(value).trim().replace(/^PK\s*/i, '');
  if (!raw) return null;
  let parsed = null;
  const plus = raw.match(/^(-?\d+)\s*\+\s*(\d{1,3})(?:[,.]\d+)?$/i);
  if (plus) parsed = Number(plus[1]) + Number(plus[2].padStart(3, '0')) / 1000;
  if (parsed === null) {
    const metres = raw.match(/^(-?\d+(?:[,.]\d+)?)\s*(?:m|metros|metres)$/i);
    if (metres) {
      const metresValue = Number(metres[1].replace(',', '.'));
      parsed = Number.isFinite(metresValue) ? metresValue / 1000 : null;
    }
  }
  if (parsed === null) {
    const cleaned = raw.replace(/\s/g, '').replace(',', '.').replace(/[^0-9.+-]/g, '');
    parsed = Number(cleaned);
    if (!Number.isFinite(parsed)) return null;
    // Un entero en Numero_pk representa metros; un decimal como 12.350 ya
    // representa kilómetros. Nunca se interpreta un ID como kilometraje.
    if (/^-?\d+$/.test(cleaned) && Math.abs(parsed) >= 1000) parsed /= 1000;
  }
  // La red viaria de la Comunitat Valenciana no tiene tramos de miles de km.
  // Este límite impide que valores como id_pk=30090007971 se conviertan en
  // un falso PK de 30.090.007+971.
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 2000 ? parsed : null;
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

function gmlCoordinatePairPlausible(x, y) {
  const lonLat = Math.abs(x) <= 180 && Math.abs(y) <= 90;
  const utm30 = x >= 100000 && x <= 900000 && y >= 3000000 && y <= 5000000;
  return lonLat || utm30;
}

function isValencianGeographicPair(a, b) {
  // In EPSG:4258/4326 GML, an axis-ordered response can be latitude/longitude
  // rather than the GeoJSON longitude/latitude order. Both forms are kept
  // recognizable so a 2D geographic posList is never mistaken for XYZ merely
  // because its third ordinate happens to look like another latitude.
  const lonLat = a >= -10 && a <= 5 && b >= 35 && b <= 45;
  const latLon = a >= 35 && a <= 45 && b >= -10 && b <= 5;
  return lonLat || latLon;
}

function inferGmlDimension(text, fallbackDimension = 2) {
  const values = String(text || '').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
  if (values.length < 6) return fallbackDimension;
  const pairCount = Math.floor(values.length / 2);
  let geographicPairs = 0;
  for (let i = 0; i + 1 < pairCount * 2; i += 2) {
    if (isValencianGeographicPair(values[i], values[i + 1])) geographicPairs++;
  }
  // The ICV may return geographic coordinates in axis order even when the
  // caller requests EPSG:25830. RedCarreteras is 3D in its native projected
  // product, but a returned geographic sequence is safely interpreted as 2D.
  if (geographicPairs / pairCount >= 0.95) return 2;
  const score = dimension => {
    const count = Math.floor(values.length / dimension);
    if (!count) return { ratio: 0, zRatio: 0, count: 0 };
    let valid = 0;
    let validZ = 0;
    for (let i = 0; i + 1 < count * dimension; i += dimension) {
      if (gmlCoordinatePairPlausible(values[i], values[i + 1])) valid++;
      if (dimension === 3 && Number.isFinite(values[i + 2]) && Math.abs(values[i + 2]) <= 15000) validZ++;
    }
    return { ratio: valid / count, zRatio: dimension === 3 ? validZ / count : 1, count };
  };
  const two = score(2);
  const three = score(3);
  // The ICV road network is explicitly documented as three-dimensional.
  // For RedCarreteras, when GML omits srsDimension, prefer XYZ if all triples
  // look like UTM30 X/Y plus a plausible elevation. This is safe for the
  // projected 25830 coordinates requested from the WFS: a 2D UTM sequence
  // puts large eastings/northings in the alleged Z slot and fails zRatio.
  if (fallbackDimension === 3 && three.count >= 2 && three.ratio >= 0.98 && three.zRatio >= 0.95) return 3;
  if (three.count >= 2 && three.ratio >= 0.98 && three.zRatio >= 0.95 && two.ratio < 0.85) return 3;
  if (two.ratio >= 0.90) return 2;
  return fallbackDimension;
}

function gmlNumberPairs(text, dimension = 2) {
  const safeDimension = Number.isInteger(Number(dimension)) && Number(dimension) >= 2 && Number(dimension) <= 4
    ? Number(dimension) : inferGmlDimension(text, 2);
  const values = String(text || '').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
  const points = [];
  for (let i = 0; i + 1 < values.length; i += safeDimension) points.push([values[i], values[i + 1]]);
  return points;
}

function gmlDeclaredDimension(coordinateNode, geometryNode, fallbackDimension = 2) {
  // GML may declare srsDimension on posList, LineStringSegment, Curve or
  // the containing geometry. Walk upwards to preserve an explicit 3D value.
  for (let current = coordinateNode; current; current = current.parentElement) {
    const raw = current.getAttribute && (current.getAttribute('srsDimension') || current.getAttribute('dimension'));
    const dimension = Number(raw);
    if (Number.isInteger(dimension) && dimension >= 2 && dimension <= 4) return dimension;
    if (current === geometryNode) break;
  }
  return inferGmlDimension(coordinateNode && coordinateNode.textContent, fallbackDimension);
}

const GML_GEOMETRY_NAMES = new Set([
  'Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Curve', 'MultiCurve',
  'LineStringSegment', 'GeometryCollection'
]);

function gmlTopLevelGeometryChildren(node) {
  const descendants = Array.from(node && node.getElementsByTagNameNS ? node.getElementsByTagNameNS('*', '*') : []);
  return descendants.filter(item => {
    if (!GML_GEOMETRY_NAMES.has(xmlLocalName(item))) return false;
    for (let parent = item.parentElement; parent && parent !== node; parent = parent.parentElement) {
      if (GML_GEOMETRY_NAMES.has(xmlLocalName(parent))) return false;
    }
    return true;
  });
}

function gmlCoordinateNodes(node) {
  const descendants = Array.from(node && node.getElementsByTagNameNS ? node.getElementsByTagNameNS('*', '*') : []);
  return descendants.filter(item => ['posList', 'coordinates', 'pos'].includes(xmlLocalName(item)));
}

function gmlCoordinatesForLine(node, fallbackDimension = 2) {
  const sequences = gmlCoordinateNodes(node).map(item =>
    gmlNumberPairs(item.textContent, gmlDeclaredDimension(item, node, fallbackDimension))
  ).filter(sequence => sequence.length);
  const coordinates = [];
  for (const sequence of sequences) {
    for (const point of sequence) {
      const previous = coordinates[coordinates.length - 1];
      if (!previous || Math.hypot(previous[0] - point[0], previous[1] - point[1]) > 0.000001) coordinates.push(point);
    }
  }
  return coordinates;
}

function gmlGeometry(node, fallbackDimension = 2) {
  if (!node) return null;
  const name = xmlLocalName(node);
  if (name === 'Point') {
    const coords = gmlCoordinatesForLine(node, fallbackDimension);
    return coords.length ? { type: 'Point', coordinates: coords[0] } : null;
  }
  if (name === 'MultiPoint') {
    const points = gmlTopLevelGeometryChildren(node)
      .filter(item => xmlLocalName(item) === 'Point')
      .map(item => gmlGeometry(item, fallbackDimension)).filter(Boolean)
      .map(item => item.coordinates);
    return points.length ? { type: 'MultiPoint', coordinates: points } : null;
  }
  if (name === 'LineStringSegment') {
    const coordinates = gmlCoordinatesForLine(node, fallbackDimension);
    return coordinates.length >= 2 ? { type: 'LineString', coordinates } : null;
  }
  if (name === 'LineString') {
    const coordinates = gmlCoordinatesForLine(node, fallbackDimension);
    return coordinates.length >= 2 ? { type: 'LineString', coordinates } : null;
  }
  if (name === 'Curve') {
    // A Curve may contain several LineStringSegment items. The V52 reader
    // retained only the first posList, which discarded the rest of the road
    // axis and could leave PK markers kilometres away from the recovered line.
    const segments = gmlTopLevelGeometryChildren(node)
      .filter(item => xmlLocalName(item) === 'LineStringSegment')
      .map(item => gmlGeometry(item, fallbackDimension)).filter(Boolean)
      .map(item => item.coordinates);
    if (segments.length > 1) return { type: 'MultiLineString', coordinates: segments };
    if (segments.length === 1) return { type: 'LineString', coordinates: segments[0] };
    const coordinates = gmlCoordinatesForLine(node, fallbackDimension);
    return coordinates.length >= 2 ? { type: 'LineString', coordinates } : null;
  }
  if (name === 'MultiLineString' || name === 'MultiCurve') {
    const components = gmlTopLevelGeometryChildren(node)
      .filter(item => ['LineString', 'Curve'].includes(xmlLocalName(item)))
      .map(item => gmlGeometry(item, fallbackDimension)).filter(Boolean)
      .flatMap(item => item.type === 'MultiLineString' ? item.coordinates : [item.coordinates]);
    return components.length ? { type: 'MultiLineString', coordinates: components } : null;
  }
  if (name === 'GeometryCollection') {
    const geometries = gmlTopLevelGeometryChildren(node)
      .map(item => gmlGeometry(item, fallbackDimension)).filter(Boolean);
    return geometries.length ? { type: 'GeometryCollection', geometries } : null;
  }
  return null;
}

function parseGmlFeatureCollection(xmlText, typeName) {
  const fallbackDimension = /CatalogoViarioCV\.RedCarreteras$/i.test(String(typeName || '')) ? 3 : 2;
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
        geometry = gmlGeometry(geometryNode, fallbackDimension);
      } else if (xmlChildren(propertyNode).length === 0) {
        properties[propertyName] = propertyNode.textContent.trim();
      }
    }
    if (geometry) features.push({ type: 'Feature', properties, geometry });
  }
  const isFeatureCollection = xml.getElementsByTagNameNS('*', 'FeatureCollection').length > 0;
  // An empty but valid FeatureCollection is a legitimate zero-result response.
  if (!featureNodes.length && features.length === 0 && !isFeatureCollection) {
    throw new Error(`El WFS no devolvió una FeatureCollection GML reconocible para ${typeName}.`);
  }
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
  let response, body;
  try {
    ({ response, body } = await fetchTextWithTimeout(url, {
      method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
    }, 8500, `WFS ${typeName}`));
  } catch (error) {
    if (/tiempo de espera agotado/i.test(error.message || '')) throw error;
    throw new Error('No se puede conectar con el servicio cartográfico del ICV. Comprueba Internet; también podría existir un bloqueo CORS.');
  }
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
    // Request points and line strings in the same metric CRS. The PK layer and
    // RedCarreteras can otherwise be delivered in different default CRSs.
    { version: '2.0.0', outputFormat: 'application/json', includeSrsName: true },
    { version: '2.0.0', outputFormat: '', includeSrsName: true },
    { version: '2.0.0', outputFormat: 'application/json' },
    { version: '2.0.0', outputFormat: '' },
    { version: '2.0.0', outputFormat: '', bboxWithoutCrs: true },
    { version: '1.1.0', outputFormat: 'application/json', includeSrsName: true },
    { version: '1.1.0', outputFormat: '', includeSrsName: true },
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
      if (/No se puede conectar con el servicio cartográfico|tiempo de espera agotado/i.test(error.message)) break;
    }
  }
  throw new Error(`No se pudo consultar ${typeName}. ${errors.join(' | ')}`);
}

function linkManualSearchAbort(controller) {
  const external = state.searchAbortController && state.searchAbortController.signal;
  if (!external) return () => {};
  if (external.aborted) { controller.abort(); return () => {}; }
  const abort = () => controller.abort();
  external.addEventListener('abort', abort, { once: true });
  return () => external.removeEventListener('abort', abort);
}

function throwIfManualSearchAborted() {
  if (state.searchAbortController && state.searchAbortController.signal.aborted) {
    throw new Error('La búsqueda se ha detenido al alcanzar su límite de tiempo. Puedes volver a intentarlo.');
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 12000, label = 'Consulta externa') {
  const controller = new AbortController();
  const unlink = linkManualSearchAbort(controller);
  const timeoutId = setTimeout(() => controller.abort(), Math.max(1000, timeoutMs));
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted || (error && error.name === 'AbortError')) {
      const manualAbort = state.searchAbortController && state.searchAbortController.signal.aborted;
      throw new Error(manualAbort ? 'La búsqueda se ha detenido al alcanzar su límite de tiempo.' : `${label}: tiempo de espera agotado (${Math.round(timeoutMs / 1000)} s).`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId); unlink();
  }
}

async function fetchTextWithTimeout(url, options = {}, timeoutMs = 12000, label = 'Consulta externa') {
  const controller = new AbortController();
  const unlink = linkManualSearchAbort(controller);
  const timeoutId = setTimeout(() => controller.abort(), Math.max(1000, timeoutMs));
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const body = await response.text();
    return { response, body };
  } catch (error) {
    if (controller.signal.aborted || (error && error.name === 'AbortError')) {
      const manualAbort = state.searchAbortController && state.searchAbortController.signal.aborted;
      throw new Error(manualAbort ? 'La búsqueda se ha detenido al alcanzar su límite de tiempo.' : `${label}: tiempo de espera agotado (${Math.round(timeoutMs / 1000)} s).`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId); unlink();
  }
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 12000, label = 'Consulta externa') {
  const controller = new AbortController();
  const unlink = linkManualSearchAbort(controller);
  const timeoutId = setTimeout(() => controller.abort(), Math.max(1000, timeoutMs));
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const data = await response.json();
    return { response, data };
  } catch (error) {
    if (controller.signal.aborted || (error && error.name === 'AbortError')) {
      const manualAbort = state.searchAbortController && state.searchAbortController.signal.aborted;
      throw new Error(manualAbort ? 'La búsqueda se ha detenido al alcanzar su límite de tiempo.' : `${label}: tiempo de espera agotado (${Math.round(timeoutMs / 1000)} s).`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId); unlink();
  }
}

function normalizeLayerText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function getXmlChildText(node, localName) {
  const children = Array.from(node.getElementsByTagNameNS('*', localName));
  return children.length ? children[0].textContent.trim() : '';
}

async function discoverPathsLayer() {
  // El ICV no publica una capa autónoma llamada «Caminos» en 0901_Viarias.
  // Los caminos están codificados como clase física dentro de RedCarreteras.
  // La clasificación se hace por clase_cas/clase_val; nunca por el título o
  // por texto libre de la descripción (que también menciona viales urbanos).
  return {
    name: 'CatalogoViarioCV.RedCarreteras',
    title: 'Catálogo del Sistema Viario · clase Camino / Camí',
    pathClassField: 'clase_cas'
  };
}

function isOfficialPathFeature(feature) {
  const props = feature && feature.properties ? feature.properties : {};
  // El servicio puede devolver la variante castellana, valenciana o ambas.
  // No usamos getProperty aquí porque podría devolver primero una clase vacía
  // o no coincidente y ocultar la otra variante disponible.
  const classValues = Object.entries(props)
    .filter(([key, value]) => /^clase(?:_|$)/i.test(String(key)) && value !== null && value !== undefined && String(value).trim())
    .map(([, value]) => normalizeSearchName(value));
  const isCaminoClass = classValues.some(value =>
    /^(camino|cami)(?:\s+(?:camino|cami))?$/.test(value)
    || /^(camino|cami)\s+(?:camino|cami)$/.test(value)
  );
  const hierarchyValues = Object.entries(props)
    .filter(([key, value]) => /jerarquia/i.test(String(key)) && value !== null && value !== undefined)
    .map(([, value]) => normalizeSearchName(value));
  const isUrbanWay = hierarchyValues.some(value => /camino vial urbano|cami vial urba/.test(value));
  return isCaminoClass && !isUrbanWay;
}

function getPathFeatureNameVariants(props) {
  const preferred = [
    'nombre', 'nom_actual_catvias', 'nom_ant_catvias', 'nombre_camino',
    'nom_camino', 'nom_cami', 'nombre_cami', 'nom_camin', 'nom_vial',
    'toponimo', 'topònim', 'nom_via', 'denominacion', 'denominació',
    'etiqueta', 'label', 'name', 'nom_catvias', 'nom'
  ];
  const values = [];
  for (const alias of preferred) {
    const value = getProperty(props, [alias]);
    if (value !== undefined) values.push(String(value).trim());
  }
  for (const [key, value] of Object.entries(props || {})) {
    if (/(nombre|denomin|topon|etiqueta|label|nom.?cam|cam.?nom|^nom$|^name$)/i.test(key)
      && value !== null && value !== undefined && String(value).trim()) values.push(String(value).trim());
  }
  return [...new Set(values.flatMap(value => ntvFieldNameVariants(value)))];
}

function getPathFeatureName(props, requestedName = '') {
  const values = getPathFeatureNameVariants(props);
  if (requestedName) {
    const matching = values.filter(value => ntvSearchNameMatches(value, requestedName));
    matching.sort((a, b) =>
      (normalizeNtvSearchName(b) === normalizeNtvSearchName(requestedName) ? 1 : 0)
        - (normalizeNtvSearchName(a) === normalizeNtvSearchName(requestedName) ? 1 : 0)
      || b.length - a.length
    );
    if (matching.length) return matching[0];
  }
  return values[0] || '';
}

function nearestCatalogPath(features, userPoint) {
  let best = null;
  for (const feature of features) {
    if (!isOfficialPathFeature(feature)) continue;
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

function geometryCoordinatesFlat(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'LineString') return geometry.coordinates || [];
  if (geometry.type === 'MultiLineString') return (geometry.coordinates || []).flat();
  if (geometry.type === 'Point') return [geometry.coordinates];
  if (geometry.type === 'MultiPoint') return geometry.coordinates || [];
  if (geometry.type === 'GeometryCollection') return (geometry.geometries || []).flatMap(geometryCoordinatesFlat);
  return [];
}

function bboxForFeatures(features, paddingMeters = 250) {
  const coords = (features || []).flatMap(feature => geometryCoordinatesFlat(feature.geometry))
    .map(featureXY).filter(Boolean);
  if (!coords.length) return null;
  return {
    minX: Math.min(...coords.map(point => point[0])) - paddingMeters,
    minY: Math.min(...coords.map(point => point[1])) - paddingMeters,
    maxX: Math.max(...coords.map(point => point[0])) + paddingMeters,
    maxY: Math.max(...coords.map(point => point[1])) + paddingMeters
  };
}

async function fetchWfsByVialId(typeName, vialId, maxFeatures = 10000, seedFeatures = [], options = {}) {
  const safeId = String(vialId || '').trim();
  if (!safeId || !/^[a-zA-Z0-9_.-]+$/.test(safeId)) {
    throw new Error('No hay un id_vial válido para consultar todos los tramos.');
  }
  const wanted = normVialId(safeId);
  const numericId = Number(safeId);
  const cqlId = Number.isFinite(numericId) ? `id_vial=${numericId}` : `id_vial='${escapeCqlValue(safeId)}'`;
  const errors = [];
  const recovered = new Map();
  try {
    const features = await fetchWfsFiltered(
      typeName,
      version => buildWfsEqualFilter('id_vial', Number.isFinite(numericId) ? String(numericId) : safeId, version),
      maxFeatures,
      cqlId,
      true
    );
    for (const feature of features) {
      if (normVialId(getProperty(feature.properties || {}, ['id_vial', 'ID_VIAL', 'idvial'])) !== wanted) continue;
      const key = String(feature.id || feature.fid || JSON.stringify(feature.geometry || {}));
      recovered.set(key, feature);
    }
  } catch (error) { errors.push(error.message); }

  // A Float id_vial filter can return an incomplete subset on some WFS
  // deployments. For PK markers, supplement it with a local spatial window
  // around the known markers and retain only the exact id_vial client-side.
  const verifySpatial = Boolean(options.verifySpatial);
  const seeds = (seedFeatures || []).filter(feature =>
    normVialId(getProperty(feature.properties || {}, ['id_vial', 'ID_VIAL', 'idvial'])) === wanted
  );
  if (!recovered.size || verifySpatial) {
    const paddingMeters = Number(options.paddingMeters) || 1200;
    const seedList = seeds.length ? seeds : Array.from(recovered.values());
    const spatialSeeds = seedList.slice(0, verifySpatial ? 12 : 20);
    for (const seed of spatialSeeds) {
      const bbox = bboxForFeatures([seed], paddingMeters);
      if (!bbox) continue;
      try {
        const local = await fetchWfs(typeName, bbox, Math.min(maxFeatures, 3000));
        for (const feature of local) {
          if (normVialId(getProperty(feature.properties || {}, ['id_vial', 'ID_VIAL', 'idvial'])) !== wanted) continue;
          const key = String(feature.id || feature.fid || JSON.stringify(feature.geometry || {}));
          recovered.set(key, feature);
        }
      } catch (error) { errors.push(error.message); }
    }
  }
  if (recovered.size) return Array.from(recovered.values());
  // A seed is a valid fallback only when it belongs to the requested layer's
  // geometry type. In particular, PK point seeds must never be returned as if
  // they were RedCarreteras line geometries.
  const compatibleSeeds = seeds.filter(feature => /\.PKs$/i.test(typeName)
    ? Boolean(pointFromFeature(feature))
    : geometryLineParts(feature && feature.geometry).some(part => Array.isArray(part) && part.length >= 2));
  if (compatibleSeeds.length) return compatibleSeeds;
  throw new Error(`No se han podido recuperar los tramos de ${typeName} para id_vial ${safeId}.${errors.length ? ` ${errors[0]}` : ''}`);
}

function reconstructPathCandidates(features,userPoint) {
  const groups=new Map();
  for(const feature of features) {
    if(!isOfficialPathFeature(feature)) continue;
    const props=feature.properties||{}, parts=geometryLineParts(feature.geometry);
    if(!parts.length) continue;
    const id=normVialId(getProperty(props,['id_vial','ID_VIAL','idvial']));
    const key=id?`id:${id}`:`feature:${feature.id||feature.fid||`anonymous-${groups.size}`}`;
    if(!groups.has(key)) groups.set(key,{id,features:[],parts:[],props,name:getPathFeatureName(props)});
    const g=groups.get(key); g.features.push(feature); g.parts.push(...parts); if(!g.name) g.name=getPathFeatureName(props);
  }
  const result=[];
  for(const g of groups.values()) {
    const paths=mergeConnectedLines(g.parts,3), projection=nearestPath(userPoint,paths);
    if(!projection) continue;
    const line=paths[projection.pathIndex], start=line[0], end=line[line.length-1];
    result.push({feature:g.features[0],props:g.props,id:g.id,name:g.name||'Camino sin nombre publicado',paths,projection,
      startCoordinates:utm30ToLonLat(start[0],start[1]),endCoordinates:utm30ToLonLat(end[0],end[1]),
      distanceFromStart:projection.along,totalLength:projection.total,segmentCount:g.features.length,
      componentCount:paths.length,reconstructed:Boolean(g.id&&g.features.length>1)});
  }
  return result.sort((a,b)=>a.projection.distance-b.projection.distance);
}

// OpenStreetMap is supplementary only after GVA/ICV has classified the place as a camino.
// Urban streets and generic service/unclassified roads are deliberately excluded.
function isEligibleOsmPathWay(way) {
  const tags = way && way.tags ? way.tags : {};
  const highway = String(tags.highway || '').toLowerCase();
  if (!['track', 'path', 'bridleway', 'footway', 'cycleway'].includes(highway)) return false;
  // A mapped sidewalk/crossing or a painted cycle lane is not an independent camino.
  if (highway === 'footway' && ['sidewalk', 'crossing'].includes(String(tags.footway || '').toLowerCase())) return false;
  if (highway === 'cycleway' && ['lane', 'opposite_lane', 'shared_lane'].includes(String(tags.cycleway || '').toLowerCase())) return false;
  return true;
}

async function queryOsmPath(position) {
  const lat = Number(position.coords.latitude);
  const lon = Number(position.coords.longitude);
  const accuracy = Number(position.coords.accuracy) || 5;
  // Be conservative: accuracy contributes to the snap limit, but the limit is capped.
  const snapLimit = Math.max(10, Math.min(25, accuracy + 5));
  const searchRadius = Math.ceil(snapLimit + 15);
  const q = `[out:json][timeout:18];way(around:${searchRadius},${lat},${lon})["highway"~"^(track|path|bridleway|footway|cycleway)$"];out body geom;`;
  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter'
  ];
  const errors = [];

  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: `data=${encodeURIComponent(q)}`,
        cache: 'no-store'
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const ways = (data.elements || []).filter(way =>
        way.type === 'way' && way.geometry && way.geometry.length > 1 && isEligibleOsmPathWay(way)
      );
      if (!ways.length) {
        return { status: 'not-found', error: 'OSM no ha devuelto caminos peatonales o rurales compatibles en el entorno.' };
      }

      const user = lonLatToUtm30(lon, lat);
      const candidates = ways.map(way => {
        const line = way.geometry.map(point => lonLatToUtm30(point.lon, point.lat));
        return { way, line, tags: way.tags || {}, projection: nearestPath(user, [line]) };
      }).filter(candidate => candidate.projection)
        .sort((a, b) => a.projection.distance - b.projection.distance);

      if (!candidates.length) {
        return { status: 'not-found', error: 'No se ha podido proyectar la geometría de los caminos OSM.' };
      }
      const best = candidates[0];
      if (best.projection.distance > snapLimit) {
        return {
          status: 'not-found',
          error: `El camino OSM más próximo está a ${best.projection.distance.toFixed(1)} m; supera el umbral de contraste de ${snapLimit.toFixed(1)} m.`,
          nearestDistance: best.projection.distance,
          snapLimit
        };
      }

      const tag = best.tags;
      const identity = tag.name ? `name:${tag.name}` : (tag.ref ? `ref:${tag.ref}` : `way:${best.way.id}`);
      const group = ways.filter(way => {
        const tags = way.tags || {};
        const key = tags.name ? `name:${tags.name}` : (tags.ref ? `ref:${tags.ref}` : `way:${way.id}`);
        return key === identity;
      });
      const connected = [best.way];
      const seen = new Set([best.way.id]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const way of group) {
          if (seen.has(way.id) || !way.nodes || way.nodes.length < 2) continue;
          const ends = [way.nodes[0], way.nodes[way.nodes.length - 1]];
          const joins = connected.some(current => current.nodes && current.nodes.length > 1
            && ends.some(node => node === current.nodes[0] || node === current.nodes[current.nodes.length - 1]));
          if (joins) {
            connected.push(way);
            seen.add(way.id);
            changed = true;
          }
        }
      }

      const lines = connected.map(way => way.geometry.map(point => lonLatToUtm30(point.lon, point.lat)));
      const merged = mergeConnectedLines(lines, 2);
      const projection = nearestPath(user, merged);
      if (!projection) return { status: 'not-found', error: 'No se pudo reconstruir la geometría OSM.' };
      if (projection.distance > snapLimit) {
        return {
          status: 'not-found',
          error: `La geometría OSM reconstruida queda a ${projection.distance.toFixed(1)} m; supera el umbral de ${snapLimit.toFixed(1)} m.`,
          nearestDistance: projection.distance,
          snapLimit
        };
      }

      const line = merged[projection.pathIndex];
      const start = line[0];
      const finish = line[line.length - 1];
      return {
        status: 'found', source: 'OpenStreetMap',
        name: tag.name || tag.ref || 'Camino sin nombre en OpenStreetMap',
        named: Boolean(tag.name || tag.ref), osmId: best.way.id, identity,
        segmentCount: connected.length,
        startCoordinates: utm30ToLonLat(start[0], start[1]),
        endCoordinates: utm30ToLonLat(finish[0], finish[1]),
        distanceFromStart: projection.along,
        totalLength: projection.total,
        snapDistance: projection.distance,
        snapLimit,
        geometryComplete: connected.length === group.length,
        highwayType: String(tag.highway || ''),
        directionNote: 'OSM no establece necesariamente un sentido oficial; el inicio corresponde al extremo de la geometría reconstruida.'
      };
    } catch (error) {
      errors.push(error.message);
    }
  }
  return { status: 'unavailable', error: errors.join(' · ') || 'OpenStreetMap no disponible.' };
}
async function queryCatalogPaths(bbox, userPoint, accuracy = 5) {
  const layer = await discoverPathsLayer();
  let nearby = [];
  let wfsError = '';
  try {
    nearby = await fetchWfs(layer.name, bbox, 3000);
  } catch (error) {
    wfsError = error.message || String(error);
  }
  const pathFeatures = nearby.filter(isOfficialPathFeature);
  let features = pathFeatures;
  let candidates = reconstructPathCandidates(features, userPoint);
  let nearest = candidates[0] || null;
  let fullVialRetrieved = false;
  let fullVialError = '';

  // Recover the full id_vial only when the nearest official path is already
  // inside the GPS snap tolerance; a distant Camino must not delay fallback.
  if (nearest && nearest.id && nearest.projection.distance <= CONFIG.pathSnapLimitMeters) {
    try {
      const all = await fetchWfsByVialId(layer.name, nearest.id, 10000);
      const same = all.filter(feature =>
        isOfficialPathFeature(feature)
        && normVialId(getProperty(feature.properties || {}, ['id_vial', 'ID_VIAL', 'idvial'])) === nearest.id
      );
      if (same.length) {
        features = same;
        candidates = reconstructPathCandidates(features, userPoint);
        nearest = candidates[0] || nearest;
        fullVialRetrieved = true;
      } else {
        fullVialError = 'El filtro por id_vial no devolvió segmentos coincidentes.';
      }
    } catch (error) {
      fullVialError = error.message || String(error);
    }
  }

  if (nearest && nearest.projection.distance <= CONFIG.pathSnapLimitMeters) {
    const continuity = fullVialRetrieved
      ? `Se han recuperado ${nearest.segmentCount} segmento(s) con el mismo id_vial y reconstruido sus tramos conectados.`
      : `No se ha podido verificar el trazado completo por id_vial${fullVialError ? `: ${fullVialError}` : ''}. El inicio y la longitud corresponden al componente cartográfico recuperado, no necesariamente al extremo absoluto del camino.`;
    return {
      status: 'found', layerName: layer.name, layerTitle: layer.title || layer.name,
      featureCount: features.length, candidates, name: nearest.name,
      attributes: extractViarioAttributes(nearest.props, 'path'),
      distance: nearest.projection.distance, nearestName: nearest.name,
      nearestDistance: nearest.projection.distance, vialId: nearest.id || '',
      segmentCount: nearest.segmentCount, startCoordinates: nearest.startCoordinates,
      endCoordinates: nearest.endCoordinates, distanceFromStart: nearest.distanceFromStart,
      totalLength: nearest.totalLength, componentCount: nearest.componentCount,
      reconstructed: nearest.reconstructed, fullVialRetrieved, fullVialError, continuity
    };
  }

  // V61 only searched the ICV road-catalogue Camino class here. Manual search
  // used IGN and NTV as well, so restore those same official sources to GPS.
  const externalFallback = await queryNearbyNamedPathFallback(userPoint, accuracy).catch(error => ({
    status: 'not-found', error: error.message || String(error)
  }));
  if (externalFallback && externalFallback.status === 'found') return externalFallback;

  return {
    status: 'not-found',
    layerName: layer.name,
    layerTitle: layer.title || layer.name,
    featureCount: nearby.length,
    distance: nearest ? nearest.projection.distance : null,
    nearestDistance: nearest ? nearest.projection.distance : null,
    candidates: [],
    error: [wfsError, externalFallback && externalFallback.error].filter(Boolean).join(' · ')
      || 'No se ha encontrado un camino con nombre publicado dentro del umbral GPS.'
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
  const roadCode = normalizeLayerText(getProperty(props, [
    'clau', 'codigo_carretera', 'codi_carretera', 'cod_carretera', 'carretera'
  ]) || '');
  const designationText = getProperty(props, [
    'designacion', 'designació', 'nom_actual_catvias', 'nombre', 'name',
    'cod_carretera', 'codi_carretera', 'codigo_carretera', 'carretera', 'clau'
  ]);
  const hasExplicitRoadDesignation = typeof extractRoadDesignationCodes === 'function'
    && extractRoadDesignationCodes(designationText || '').length > 0;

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
  const road = !explicitStreet && !path
    && (mainRoadHierarchy || physicalRoad || hasExplicitRoadDesignation);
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
    const id = normVialId(getProperty(props, ['id_vial', 'ID_VIAL', 'idvial']));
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
    // One id_vial is one linear identity even when hierarchy/class/type changes
    // between adjacent catalogue fragments. Splitting the graph by those
    // descriptive attributes used to break PK interpolation and junctions.
    const featureIdentity = feature.id || feature.fid || `feature-${groups.size}`;
    const key = id ? `id:${id}` : `feature:${featureIdentity}|${categoryKey}`;
    if (!groups.has(key)) groups.set(key, {
      id, props: { ...props }, propDistance: candidate.projection.distance,
      parts: [], features: [], classification
    });
    const group = groups.get(key);
    if (candidate.projection.distance < group.propDistance) {
      group.props = { ...group.props, ...props };
      group.propDistance = candidate.projection.distance;
    } else {
      for (const [property, value] of Object.entries(props)) {
        if ((group.props[property] === null || group.props[property] === undefined || String(group.props[property]).trim() === '')
          && value !== null && value !== undefined && String(value).trim() !== '') {
          group.props[property] = value;
        }
      }
    }
    group.parts.push(...geometryLineParts(feature.geometry));
    group.features.push(feature);
  }
  const roads = [];
  for (const group of groups.values()) {
    const paths = mergeConnectedLines(group.parts);
    const projection = nearestPath(userPoint, paths);
    if (projection) roads.push({ ...group, paths, projection });
  }
  roads.sort((a,b) => a.projection.distance-b.projection.distance);
  return { road: roads[0] || null, roads, urban: nearestUrban, path: nearestPathCandidate };
}

function rebuildGpsRoadCandidate(features, seedRoad, userPoint) {
  if (!seedRoad || !seedRoad.id) return null;
  const wantedId = normVialId(seedRoad.id);
  const sameVial = uniqueFeaturesByGeometry(features || []).filter(feature =>
    normVialId(getProperty(feature.properties || {}, ['id_vial', 'ID_VIAL', 'idvial'])) === wantedId
  );
  const usable = sameVial.filter(feature => {
    const classification = catalogSegmentClass(feature.properties || {});
    // The local seed has already established this id_vial as a road. Keep
    // same-vial fragments with incomplete metadata, but never mix in an
    // expressly urban or Camino-classified segment.
    return classification.kind !== 'street' && classification.kind !== 'path';
  });
  const parts = usable.flatMap(feature => geometryLineParts(feature.geometry));
  const paths = mergeConnectedLines(parts);
  const projection = nearestPath(userPoint, paths);
  if (!projection) return null;
  const nearestFeature = usable.map(feature => ({
    feature,
    projected: projectFeatureLines(feature, userPoint)
  })).filter(item => item.projected)
    .sort((a, b) => a.projected.projection.distance - b.projected.projection.distance)[0];
  const props = nearestFeature ? nearestFeature.feature.properties || {} : seedRoad.props || {};
  return {
    ...seedRoad,
    props,
    features: usable,
    paths,
    projection,
    classification: catalogSegmentClass(props),
    segmentCount: usable.length,
    componentCount: paths.length,
    reconstructed: usable.length > 1
  };
}

async function recoverGpsRoadForPk(road, userPoint, pkFeatures) {
  if (!road || !road.id) return { road, pkFeatures: pkFeatures || [], recovered: false };
  const seedLines = road.features || [];
  const seedMarkers = (pkFeatures || []).filter(feature =>
    normVialId(getProperty(feature.properties || {}, ['id_vial', 'ID_VIAL', 'idvial'])) === normVialId(road.id)
  );
  const [lineResult, markerResult] = await Promise.allSettled([
    fetchWfsByVialId('CatalogoViarioCV.RedCarreteras', road.id, 10000, seedLines),
    fetchWfsByVialId('CatalogoViarioCV.PKs', road.id, 10000, seedMarkers)
  ]);
  const lineFeatures = lineResult.status === 'fulfilled' ? lineResult.value : [];
  const recoveredMarkers = markerResult.status === 'fulfilled' ? markerResult.value : [];
  const combinedRoad = rebuildGpsRoadCandidate([...seedLines, ...lineFeatures], road, userPoint);
  const combinedMarkers = uniqueFeaturesByGeometry([...(pkFeatures || []), ...recoveredMarkers]);
  const roadDistanceLimit = Math.max(CONFIG.roadSnapLimitMeters, road.projection.distance + 5);
  const usableRoad = combinedRoad && combinedRoad.projection.distance <= roadDistanceLimit
    ? combinedRoad : road;
  return {
    road: usableRoad,
    pkFeatures: combinedMarkers,
    recovered: lineResult.status === 'fulfilled' || markerResult.status === 'fulfilled',
    errors: [lineResult, markerResult]
      .filter(result => result.status === 'rejected')
      .map(result => result.reason && result.reason.message || String(result.reason))
  };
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
    const num = parseOfficialPkKm(numRaw);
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
    const xy = pointFromFeature(feature);
    if (!xy) continue;
    const proj = projectOnLine(xy, path);
    if (!proj || proj.distance > CONFIG.pkMarkerSnapLimitMeters) continue;
    // Prefer the same id_vial; if the service omits or serializes it differently,
    // retain only PK markers physically snapped to this exact road geometry.
    if (road.id && id && id !== road.id && proj.distance > 12) continue;
    const raw = getProperty(props, ['Numero_pk', 'numero_pk', 'numero', 'pk']);
    const km = parseOfficialPkKm(raw);
    if (km === null) continue;
    projectedMarkers.push({ along: proj.along, km, raw, feature, distance: distance(userPoint, xy), props });
  }
  projectedMarkers.sort((a, b) => a.along - b.along);
  if (!projectedMarkers.length) return null;
  const here = road.projection.along;
  // At (or just beyond) a published PK marker there may be no second marker
  // on the short returned axis fragment. In that case the closest official
  // marker is a valid result only when the projected station is within 8 m.
  const nearestMarker = projectedMarkers.reduce((best, marker) =>
    !best || Math.abs(marker.along - here) < Math.abs(best.along - here) ? marker : best, null);
  if (nearestMarker && Math.abs(nearestMarker.along - here) <= 8
    && nearestMarker.distance <= Math.max(12, road.projection.distance + 8)) {
    return {
      km: nearestMarker.km, before: nearestMarker, after: nearestMarker, span: 0,
      exactMarker: true, markerDistance: nearestMarker.distance
    };
  }
  if (projectedMarkers.length < 2) return null;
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
    'id_tramo', 'idtramo', 'id_callejero', 'id_vial_origen', 'idvial_origen', 'id_via_origen', 'id_viaje', 'id_vial_ref'
  ]));
}

function extractCallejeroAttributes(street, portal) {
  const streetProps = street && street.props ? street.props : {};
  const portalProps = portal && portal.props ? portal.props : {};
  const read = aliases => firstNonEmptyProperty(getProperty(portalProps, aliases), getProperty(streetProps, aliases));
  const municipality = read([
    'municipio', 'municipi', 'nombre_municipio', 'nom_municipi', 'nom_municipio',
    'municipio_nombre', 'municipality', 'termino_municipal', 'termini_municipal',
    'muni_nom', 'nom_mun', 'nommun', 'municipality_name'
  ]);
  const municipalityCode = read([
    'cmun', 'cod_municipio', 'codigo_municipio', 'codi_municipi', 'ine_municipio',
    'municipio_ine', 'codmun', 'cmun_ine', 'codigo_ine_municipio'
  ]);
  const postalCode = read(['codigo_postal', 'cod_postal', 'codpostal', 'cpostal', 'postal_code', 'postcode', 'cp']);
  const streetCode = read(['id_vial', 'idvial', 'id_via', 'idvia', 'cod_via', 'codigo_via', 'codi_via', 'codcalle']);
  const vialType = firstNonEmptyProperty(
    getProperty(streetProps, ['tipo_via', 'tipovia', 'tipo_calle', 'clase_via', 'dtipovial', 'tipo_vial', 'vial_type', 'formofway']),
    getProperty(portalProps, ['tipo_via', 'tipovia', 'tipo_calle', 'clase_via', 'dtipovial', 'tipo_vial', 'vial_type', 'formofway'])
  );
  return {
    municipality: municipality ? String(municipality).trim() : '',
    municipalityCode: municipalityCode ? String(municipalityCode).trim() : '',
    postalCode: postalCode ? String(postalCode).trim() : '',
    streetCode: streetCode ? String(streetCode).trim() : '',
    vialType: vialType ? String(vialType).trim() : 'Calle urbana',
    source: 'Institut Cartogràfic Valencià · WFS 0901_Viarias · Callejero.Calles / Callejero.Portales'
  };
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
      id: callejeroVialId(props),
      name: callejeroName(props)
    };
    if (!bestAny || projection.distance < bestAny.projection.distance) bestAny = candidate;
    if (candidate.name && (!bestNamed || projection.distance < bestNamed.projection.distance)) bestNamed = candidate;
  }
  if (bestNamed && bestNamed.projection.distance <= CONFIG.streetSnapLimitMeters) return bestNamed;
  return bestAny;
}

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

function fieldName(features, propsAliases) {
  for (const feature of features) {
    const value = getProperty(feature.properties || {}, propsAliases);
    if (value) return String(value);
  }
  return '';
}


const CATASTRO = {
  wms: 'https://ovc.catastro.meh.es/Cartografia/WMS/ServidorWMS.aspx',
  coordinates: 'https://ovc.catastro.meh.es/OVCServWeb/OVCWcfCallejero/COVCCoordenadas.svc/json/Consulta_RCCOOR',
  // Endpoint ASMX oficial de reserva; usa los nombres Coordenada_X/Y.
  coordinatesLegacy: 'https://ovc.catastro.meh.es/ovcservweb/OVCSWLocalizacionRC/OVCCoordenadas.asmx/Consulta_RCCOOR',
  coordinatesByParcel: 'https://ovc.catastro.meh.es/OVCServWeb/OVCWcfCallejero/COVCCoordenadas.svc/json/Consulta_CPMRC',
  propertyByReference: 'https://ovc.catastro.meh.es/OVCServWeb/OVCWcfCallejero/COVCCallejero.svc/json/Consulta_DNPRC',
  parcelWfs: 'https://ovc.catastro.meh.es/INSPIRE/wfsCP.aspx',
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
    ringsData: rings.map(ring => ({
      interior: ring.interior,
      exterior: ring.exterior,
      points: ring.points.map(point => ({ x: point.x, y: point.y }))
    })),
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

function parseBuildingFeature(node, kind) {
  const dateNode = xmlFirst(node, 'dateOfConstruction');
  const geometry = gmlGeometrySummary(xmlFirst(node, 'geometry') || node);
  const referenceNode = xmlFirst(node, 'nationalCadastralReference') || xmlFirst(node, 'reference');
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
    nationalCadastralReference: referenceNode ? referenceNode.textContent.trim() : '',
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
  const coordValue = deepNode(payload, ['coord']);
  const coord = asArray(coordValue)[0] || payload;
  const pcNode = childNode(coord, 'pc') || deepNode(coord, ['pc']) || deepNode(payload, ['pc']);
  const ref = cadastralReferenceFromNode(pcNode || coord);
  const errorText = deepText(payload, ['des', 'error', 'err', 'mensaje']);
  const errorCount = Number(deepText(payload, ['cuerr']) || 0);
  // Consulta_RCCOOR devuelve la dirección de la parcela que contiene el punto
  // (ldt). A diferencia de Consulta_RCCOOR_Distancia, no busca parcelas en un
  // radio si el punto cae fuera de cartografía catastral.
  const address = deepText(coord, ['ldt']) || deepText(payload, ['ldt']);
  return {
    reference: ref,
    parcelReference: ref ? ref.slice(0, 14) : '',
    address,
    errorText,
    hasServiceErrors: Number.isFinite(errorCount) && errorCount > 0
  };
}

async function queryCadastralPointByCoordinates(position) {
  if (!position || !position.coords) throw new Error('No hay coordenadas GPS para consultar Catastro.');
  const longitude = Number(position.coords.longitude);
  const latitude = Number(position.coords.latitude);
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) throw new Error('Las coordenadas GPS no son válidas.');
  const x = longitude.toFixed(8);
  const y = latitude.toFixed(8);
  const attempts = [
    {
      url: CATASTRO.coordinatesLegacy,
      params: { SRS: 'EPSG:4326', Coordenada_X: x, Coordenada_Y: y },
      label: 'Catastro · Consulta_RCCOOR oficial ASMX por coordenadas GPS'
    },
    {
      url: CATASTRO.coordinates,
      params: { SRS: 'EPSG:4326', CoorX: x, CoorY: y },
      label: 'Catastro · Consulta_RCCOOR WCF/JSON por coordenadas GPS'
    }
  ];
  let lastError = null;
  for (const attempt of attempts) {
    try {
      const payload = await fetchCatastroJson(attempt.url, attempt.params, attempt.label);
      const parsed = parseCadastralCoordinate(payload);
      if (!parsed.parcelReference) {
        const reason = parsed.errorText || (parsed.hasServiceErrors
          ? 'El Catastro ha comunicado un error para las coordenadas recibidas.'
          : 'Consulta_RCCOOR no ha encontrado una parcela que contenga el punto GPS.');
        throw new Error(reason);
      }
      return {
        ...parsed,
        method: 'DGC · Consulta_RCCOOR · coordenadas GPS exactas (parcela que contiene el punto)',
        pointAddress: parsed.address ? parseCadastralParcelAddress(parsed.address, parsed.parcelReference) : null
      };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('Consulta_RCCOOR no está disponible.');
}


function collectNamedObjects(node, names, maxDepth = 24) {
  const wanted = new Set((Array.isArray(names) ? names : [names]).map(normalizedKey));
  const found = [];
  const seen = new Set();
  function visit(value, depth) {
    if (!value || typeof value !== 'object' || depth > maxDepth || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach(item => visit(item, depth + 1));
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if (wanted.has(normalizedKey(key))) {
        asArray(child).forEach(item => {
          if (item && typeof item === 'object') found.push(item);
        });
      }
      visit(child, depth + 1);
    }
  }
  visit(node, 0);
  return found;
}

function parseDnpAddressNode(node, reference = '') {
  if (!node) return null;
  const raw = deepText(node, ['ldt', 'domicilio', 'direccion', 'direccion_completa']);
  if (raw) return parseCadastralParcelAddress(raw, reference);

  const dt = deepNode(node, ['dt']) || node;
  const viaType = deepText(dt, ['tv', 'tipo_via', 'tipoVia', 'tvia', 'tipo_vial', 'clase_via']);
  const streetName = deepText(dt, ['nv', 'nombre_via', 'nombreVia', 'nomvia', 'nom_via', 'via', 'nombre_calle']);
  const number = deepText(dt, ['pnp', 'numero', 'num', 'numero_portal', 'numero_via', 'primer_numero', 'num_portal']);
  const postalCode = deepText(dt, ['dp', 'cp', 'codigo_postal', 'codpostal', 'cpostal']);
  const municipality = deepText(dt, ['nm', 'municipio', 'nombre_municipio', 'nom_muni', 'municipality', 'municipi']);
  if (!streetName && !number) return null;
  const typeLabel = cadastralViaTypeLabel(viaType);
  const addressText = [typeLabel, streetName, number].filter(Boolean).join(' ').trim()
    + (postalCode || municipality ? `, ${[postalCode, municipality].filter(Boolean).join(' ')}` : '');
  return {
    reference, streetType: typeLabel, streetName: streetName || '', number: number || '',
    addressText, rawAddress: addressText, postalCode: postalCode || '', municipality: municipality || '',
    source: 'Dirección General del Catastro · Consulta_DNPRC'
  };
}

function parseDnpPayload(payload, fallbackReference = '') {
  if (!payload || typeof payload !== 'object') return { records: [], candidates: [], addressCandidates: [] };
  const control = deepNode(payload, ['control']);
  const errorCount = Number(deepText(control || payload, ['cuerr']) || 0);
  if (Number.isFinite(errorCount) && errorCount > 0) {
    return { records: [], candidates: [], addressCandidates: [], error: deepText(payload, ['des', 'error', 'err']) || 'Consulta_DNPRC ha devuelto un error.' };
  }

  const candidateNodes = collectNamedObjects(payload, ['rcdnp']);
  const propertyNodes = collectNamedObjects(payload, ['bi']);
  const candidates = [];
  const addressCandidates = [];
  const seenRefs = new Set();
  const addCandidate = (node) => {
    const rcNode = childNode(node, 'rc') || node;
    const reference = cadastralReferenceFromNode(rcNode);
    if (reference && !seenRefs.has(reference)) {
      seenRefs.add(reference);
      candidates.push(reference);
    }
    const address = parseDnpAddressNode(node, reference || fallbackReference);
    if (address && (address.streetName || address.number || address.addressText)) {
      addressCandidates.push({ ...address, reference: reference || fallbackReference });
    }
  };
  candidateNodes.forEach(addCandidate);
  propertyNodes.forEach(addCandidate);

  const records = propertyNodes.map(node => {
    const reference = cadastralReferenceFromNode(childNode(node, 'rc') || node) || fallbackReference;
    const debi = deepNode(node, ['debi']) || node;
    const address = parseDnpAddressNode(node, reference);
    const units = collectNamedObjects(node, ['cons']).map(unit => ({
      use: deepText(unit, ['lcd', 'luso', 'uso']),
      surface: deepText(unit, ['stl', 'superficie', 'sfc']),
      typology: [deepText(unit, ['es']), deepText(unit, ['pt']), deepText(unit, ['pu'])].filter(Boolean).join(' · ')
    }));
    const subparcels = collectNamedObjects(node, ['spr']).map(parcel => ({
      code: deepText(parcel, ['cspr']), crop: deepText(parcel, ['dcc']),
      qualification: deepText(parcel, ['ccc']), intensity: deepText(parcel, ['ip']),
      surface: deepText(parcel, ['ssp'])
    }));
    const estateCode = deepText(node, ['cn']);
    return {
      reference,
      type: estateCode,
      streetType: address && address.streetType || '',
      streetName: address && address.streetName || '',
      number: address && address.number || '',
      addressText: address && address.addressText || '',
      municipality: address && address.municipality || '',
      province: deepText(node, ['np', 'nombre_provincia', 'provincia']),
      builtUse: deepText(debi, ['luso']),
      builtSurface: deepText(debi, ['sfc']),
      plotSurface: deepText(debi, ['sfcf', 'superficie_finca']),
      solarSurface: deepText(debi, ['sfs', 'superficie_solar']),
      age: deepText(debi, ['ant']),
      participation: deepText(debi, ['cpt']),
      estateType: estateCode,
      ruralPolygon: deepText(node, ['cpo']),
      ruralParcel: deepText(node, ['cpa']),
      placeName: deepText(node, ['npa']),
      units, subparcels
    };
  });

  // Consulta_DNPRC con RC de 14 caracteres puede devolver la lista de todos
  // los inmuebles de la finca. Nunca se elige uno por ser el único/primero sin
  // que una referencia completa o el propio RCCOOR lo identifique.
  if (!candidates.length && fallbackReference) candidates.push(fallbackReference);
  return { records, candidates, addressCandidates };
}

function parseCatastroWmsReference(raw) {
  const text = String(raw || '');
  if (!text.trim()) return '';
  const normalizeRef = value => String(value || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const candidates = [];
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(text, 'text/html');
    const rows = Array.from(doc.querySelectorAll('tr'));
    rows.forEach(row => {
      const cells = Array.from(row.querySelectorAll('th,td')).map(cell => (cell.textContent || '').trim());
      const rowText = cells.join(' ').toLowerCase();
      if (/referencia\s*catastral|refcat|\brc\b/.test(rowText)) {
        cells.forEach(cell => {
          const match = normalizeRef(cell).match(/[A-Z0-9]{14,20}/g) || [];
          candidates.push(...match);
        });
      }
    });
    const bodyText = doc.body ? doc.body.textContent : '';
    const labelIndex = bodyText.search(/referencia\s*catastral|refcat|\brc\b/i);
    if (labelIndex >= 0) {
      const nearby = bodyText.slice(labelIndex, labelIndex + 260);
      candidates.push(...((nearby.match(/[A-Z0-9]{14,20}/gi) || []).map(normalizeRef)));
    }
  }
  if (!candidates.length) {
    const labelMatch = text.match(/(?:referencia\s*catastral|refcat|\bRC\b)[\s\S]{0,260}?([A-Z0-9]{14,20})/i);
    if (labelMatch) candidates.push(normalizeRef(labelMatch[1]));
  }
  return candidates.find(value => /^[A-Z0-9]{14,20}$/.test(value)) || '';
}

function buildCatastroWmsGetFeatureInfoUrl(position) {
  if (!position || !position.coords) throw new Error('No hay coordenadas GPS para consultar Catastro.');
  const lon = Number(position.coords.longitude);
  const lat = Number(position.coords.latitude);
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) throw new Error('Las coordenadas GPS no son válidas.');
  // WMS 1.1.1 + EPSG:4326 utiliza BBOX en orden longitud, latitud.
  // El punto consultado es el píxel central (X=50,Y=50), no el portal vecino.
  const halfLat = 20 / 111320;
  const halfLon = 20 / (111320 * Math.max(0.15, Math.cos(lat * Math.PI / 180)));
  const bbox = [lon - halfLon, lat - halfLat, lon + halfLon, lat + halfLat].map(value => value.toFixed(8)).join(',');
  const url = new URL(CATASTRO.wms);
  const params = {
    SERVICE: 'WMS', VERSION: '1.1.1', REQUEST: 'GetFeatureInfo',
    SRS: 'EPSG:4326', BBOX: bbox, WIDTH: '101', HEIGHT: '101',
    LAYERS: 'Catastro', QUERY_LAYERS: 'Catastro', STYLES: 'default',
    FORMAT: 'image/png', INFO_FORMAT: 'text/html', X: '50', Y: '50',
    FEATURE_COUNT: '5', EXCEPTIONS: 'application/vnd.ogc.se_xml'
  };
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
  return url.toString();
}

async function queryCatastroWmsAtPoint(position) {
  const url = buildCatastroWmsGetFeatureInfoUrl(position);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CATASTRO.timeoutMs);
  try {
    let response;
    try {
      response = await fetch(url, {
        method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store',
        headers: { Accept: 'text/html, application/xml;q=0.9, */*;q=0.8' }, signal: controller.signal
      });
    } catch (error) {
      if (error && error.name === 'AbortError') throw new Error('Catastro WMS GetFeatureInfo ha superado el tiempo de espera.');
      throw new Error('El navegador no ha podido leer Catastro WMS GetFeatureInfo. Puede ser un bloqueo CORS o un problema de conexión.');
    }
    if (!response.ok) throw new Error(`Catastro WMS respondió HTTP ${response.status}.`);
    const raw = await response.text();
    const reference = parseCatastroWmsReference(raw);
    if (!reference) throw new Error('Catastro WMS no ha devuelto una referencia catastral en el píxel GPS.');
    return {
      reference, parcelReference: reference.slice(0, 14),
      method: 'DGC · WMS GetFeatureInfo · píxel exacto de las coordenadas GPS'
    };
  } finally {
    clearTimeout(timer);
  }
}

async function queryCadastralParcel(position) {
  let coordinateResult = null;
  let pointMethod = '';
  let coordinateWarning = '';
  let wmsWarning = '';
  const directWmsUrl = buildCatastroWmsGetFeatureInfoUrl(position);

  // Consulta en paralelo los dos mecanismos que reproducen la identificación
  // puntual del visor GVA: GetFeatureInfo sobre el píxel GPS y Consulta_RCCOOR.
  // Si el WMS devuelve una RC completa de inmueble (20 caracteres), se prioriza
  // para consultar el domicilio del edificio concreto; si solo devuelve la finca
  // (14 caracteres), RCCOOR puede completar el domicilio parcelario.
  const [coordinateOutcome, wmsOutcome] = await Promise.all([
    queryCadastralPointByCoordinates(position).then(value => ({ ok: true, value })).catch(error => ({ ok: false, error })),
    queryCatastroWmsAtPoint(position).then(value => ({ ok: true, value })).catch(error => ({ ok: false, error }))
  ]);
  const directResult = coordinateOutcome.ok ? coordinateOutcome.value : null;
  const wmsResult = wmsOutcome.ok ? wmsOutcome.value : null;
  if (!directResult) coordinateWarning = coordinateOutcome.error && coordinateOutcome.error.message
    ? coordinateOutcome.error.message : 'Consulta_RCCOOR no disponible.';
  if (!wmsResult) wmsWarning = wmsOutcome.error && wmsOutcome.error.message
    ? wmsOutcome.error.message : 'Catastro WMS no disponible.';

  if (wmsResult && directResult) {
    const sameParcel = wmsResult.parcelReference === directResult.parcelReference;
    const wmsHasBuildingReference = /^[A-Z0-9]{20}$/.test(wmsResult.reference);
    const directHasBuildingReference = /^[A-Z0-9]{20}$/.test(directResult.reference);
    const chosenReference = wmsHasBuildingReference
      ? wmsResult.reference
      : directHasBuildingReference && sameParcel
        ? directResult.reference
        : wmsResult.reference;
    coordinateResult = {
      ...directResult,
      reference: chosenReference,
      parcelReference: wmsResult.parcelReference,
      // Si ambas consultas coinciden en la finca, se conserva el domicilio
      // devuelto por RCCOOR. Si discrepan, se descarta para no mezclar parcelas.
      address: sameParcel ? directResult.address : '',
      pointAddress: sameParcel ? directResult.pointAddress : null,
      method: wmsHasBuildingReference
        ? `${wmsResult.method} · referencia completa del inmueble`
        : directHasBuildingReference && sameParcel
          ? directResult.method
          : `${wmsResult.method} · consulta puntual preferente del visor GVA`,
      cadastralWmsReference: wmsResult.reference,
      coordinateReference: directResult.reference,
      referenceConflict: !sameParcel
    };
    pointMethod = coordinateResult.method;
    if (!sameParcel) {
      coordinateWarning = `Consulta_RCCOOR devolvió ${directResult.parcelReference}, pero GetFeatureInfo del píxel GPS devolvió ${wmsResult.parcelReference}. Se utiliza la selección puntual del WMS Catastro, como en la pestaña Catastro del visor GVA.`;
    }
  } else if (wmsResult) {
    coordinateResult = {
      reference: wmsResult.reference, parcelReference: wmsResult.parcelReference,
      address: '', pointAddress: null, method: wmsResult.method,
      cadastralWmsReference: wmsResult.reference
    };
    pointMethod = wmsResult.method;
  } else if (directResult) {
    coordinateResult = directResult;
    pointMethod = directResult.method;
  } else {
    return {
      status: 'error',
      message: `Catastro no ha podido identificar una parcela en las coordenadas GPS. Consulta_RCCOOR: ${coordinateWarning}. GetFeatureInfo WMS: ${wmsWarning}. No se utilizará una parcela ni un portal por proximidad. Abre el visor cartográfico del Catastro para comprobar el punto.`,
      source: 'Dirección General del Catastro · Consulta_RCCOOR y WMS GetFeatureInfo',
      pointMethod: 'Consulta puntual no disponible', coordinateWarning, wmsWarning,
      directWmsUrl, parcelReference: '', reference: ''
    };
  }

  if (!coordinateResult || !coordinateResult.parcelReference) {
    return {
      status: 'not-found',
      message: 'Catastro no ha devuelto una parcela que contenga el punto GPS. No se buscará otra parcela cercana.',
      source: pointMethod || 'Dirección General del Catastro', pointMethod,
      coordinateWarning, wmsWarning, directWmsUrl, parcelReference: '', reference: ''
    };
  }

  const ref14 = coordinateResult.parcelReference;
  // Si el WMS o RCCOOR devuelve una RC completa (20 caracteres), consultar ese
  // inmueble concreto. Si solo devuelven la parcela base, consultar la RC de 14.
  const detailReference = /^[A-Z0-9]{20}$/.test(coordinateResult.reference)
    ? coordinateResult.reference : ref14;
  const detailRequest = fetchCatastroJson(CATASTRO.propertyByReference, { RefCat: detailReference }, 'Datos del inmueble identificado por coordenadas');
  const centroidRequest = fetchCatastroJson(CATASTRO.coordinatesByParcel, { RefCat: ref14, SRS: 'EPSG:25830' }, 'Centroide y domicilio de la parcela').catch(() => null);
  const cpBase = { service: 'wfs', version: '2', request: 'getfeature', refcat: ref14, srsname: 'EPSG::25830' };
  const buBase = { service: 'wfs', version: '2', request: 'getfeature', REFCAT: ref14, SRSNAME: 'EPSG::25830' };
  const parcelWfsRequest = optionalWfsQuery(CATASTRO.parcelWfs,
    { ...cpBase, STOREDQUERY_ID: 'GetParcel' }, 'Geometría de parcela INSPIRE', parseCadastralParcelWfs,
    [{ ...cpBase, STOREDQUERIE_ID: 'GetParcel' }]);
  const buildingWfsRequest = optionalWfsQuery(CATASTRO.buildingWfs,
    { ...buBase, STOREDQUERY_ID: 'GetBuildingByParcel' }, 'Edificios INSPIRE', doc => parseBuildingWfs(doc, ['Building'], 'Edificio'),
    [{ ...buBase, StoredQuerie_id: 'GetBuildingByParcel' }]);
  const buildingPartWfsRequest = optionalWfsQuery(CATASTRO.buildingWfs,
    { ...buBase, STOREDQUERY_ID: 'GetBuildingPartByParcel' }, 'Partes de edificio INSPIRE', doc => parseBuildingWfs(doc, ['BuildingPart'], 'Parte de edificio'),
    [{ ...buBase, StoredQuerie_id: 'GetBuildingPartByParcel' }]);
  const otherConstructionWfsRequest = optionalWfsQuery(CATASTRO.buildingWfs,
    { ...buBase, STOREDQUERY_ID: 'GetOtherBuildingByParcel' }, 'Otras construcciones INSPIRE', doc => parseBuildingWfs(doc, ['OtherConstruction', 'OtherConstructions'], 'Otra construcción'),
    [{ ...buBase, StoredQuerie_id: 'GetOtherBuildingByParcel' }]);
  const parcelSeed = await parcelWfsRequest;
  const zoningCode = parcelSeed.status === 'ok' ? cadastralZoningCode(parcelSeed.items) : '';
  const zoningBase = { service: 'wfs', version: '2', request: 'getfeature', cod_zona: zoningCode, srsname: 'EPSG::25830' };
  const zoningWfsRequest = zoningCode
    ? optionalWfsQuery(CATASTRO.parcelWfs,
        { ...zoningBase, STOREDQUERY_ID: 'GetZoning' }, 'Manzana o polígono catastral INSPIRE', parseCadastralZoningWfs,
        [{ ...zoningBase, STOREDQUERIE_ID: 'GetZoning' }])
    : Promise.resolve({ status: 'not-requested', items: null, error: '' });

  const [dnpResult, centroidPayload, parcelWfs, buildingWfs, buildingPartWfs, otherConstructionWfs, zoningWfs] = await Promise.all([
    detailRequest.catch(error => ({ __error: error.message })),
    centroidRequest,
    parcelWfsRequest,
    buildingWfsRequest,
    buildingPartWfsRequest,
    otherConstructionWfsRequest,
    zoningWfsRequest
  ]);
  const centroid = centroidPayload ? parseCadastralCentroid(centroidPayload) : null;
  const parcelAddress = centroid && centroid.address ? parseCadastralParcelAddress(centroid.address, ref14) : null;
  const pointAddress = coordinateResult.pointAddress || (coordinateResult.address
    ? parseCadastralParcelAddress(coordinateResult.address, ref14) : null);

  let parsed = dnpResult && dnpResult.__error
    ? { records: [], candidates: [], addressCandidates: [] }
    : parseDnpPayload(dnpResult, ref14);
  const hasDetailedRecords = parsed.records.some(record => record.builtUse || record.builtSurface || record.plotSurface || record.solarSurface || record.age || record.units.length || record.subparcels.length);
  const hasAddressData = (parsed.addressCandidates || []).some(item => item.streetName && item.number);
  if (!hasAddressData && parsed.candidates.length && !/^[A-Z0-9]{20}$/.test(coordinateResult.reference)) {
    const refs = parsed.candidates.filter(ref => /^[A-Z0-9]{20}$/.test(String(ref || '').trim().toUpperCase())).slice(0, CATASTRO.maxPropertyRecords);
    const fullRecords = await Promise.all(refs.map(ref =>
      fetchCatastroJson(CATASTRO.propertyByReference, { RefCat: ref }, 'Detalle de inmueble')
        .then(payload => parseDnpPayload(payload, ref))
        .catch(() => ({ records: [], addressCandidates: [] }))
    ));
    const resolved = fullRecords.flatMap(result => result.records || []);
    const resolvedAddresses = fullRecords.flatMap(result => result.addressCandidates || []);
    if (resolved.length) parsed.records = resolved;
    if (resolvedAddresses.length) parsed.addressCandidates = [...(parsed.addressCandidates || []), ...resolvedAddresses];
  }
  const details = parsed.records || [];
  const addressCandidates = Array.from(new Map((parsed.addressCandidates || []).map(item => [
    `${normalizedKey(item.streetType)}|${normalizedKey(item.streetName)}|${normalizedKey(item.number)}|${normalizedKey(item.addressText || item.rawAddress)}`,
    item
  ])).values());
  const parcelGeometry = parcelWfs.status === 'ok' ? parcelWfs.items : null;
  const buildings = buildingWfs.items || [];
  const buildingParts = buildingPartWfs.items || [];
  const otherConstructions = otherConstructionWfs.items || [];
  const zoning = zoningWfs.status === 'ok' ? zoningWfs.items : null;
  const wfsErrors = [parcelWfs, buildingWfs, buildingPartWfs, otherConstructionWfs, zoningWfs]
    .filter(result => result.status === 'error').map(result => result.error);
  const firstRecord = details[0] || null;
  const anyPublicDetails = details.length || parcelGeometry || buildings.length || buildingParts.length || otherConstructions.length || (pointAddress && pointAddress.addressText) || (parcelAddress && parcelAddress.addressText);
  return {
    status: anyPublicDetails ? 'found' : 'partial',
    reference: coordinateResult.reference, parcelReference: ref14,
    municipality: (pointAddress && pointAddress.municipality) || (firstRecord && firstRecord.municipality) || '',
    province: (firstRecord && firstRecord.province) || '',
    provinceCode: (firstRecord && firstRecord.provinceCode) || '',
    municipalityCode: (firstRecord && firstRecord.municipalityCode) || '',
    pointAddress, parcelAddress, parcelGeometry, zoning, buildings, buildingParts, otherConstructions,
    details, candidateCount: parsed.candidates.length, addressCandidates,
    pointMethod, coordinateWarning, wmsWarning, directWmsUrl, wfsErrors,
    error: dnpResult && dnpResult.__error ? dnpResult.__error : '',
    source: `Dirección General del Catastro · ${pointMethod} · Consulta_CPMRC, Consulta_DNPRC y WFS INSPIRE CP/BU`,
    note: 'La parcela se identifica por dos consultas puntuales en las coordenadas GPS: GetFeatureInfo WMS sobre el píxel exacto (como la pestaña Catastro del visor GVA) y Consulta_RCCOOR. Si el WMS devuelve una referencia completa de inmueble, se usa para consultar su domicilio individual mediante Consulta_DNPRC; si ambos servicios coinciden en la parcela, se conserva también el domicilio de RCCOOR/CPMRC. Si hay varios portales diferentes sin referencia individual exacta, el domicilio se marca como ambiguo. No se utiliza Consulta_RCCOOR_Distancia ni el portal más próximo del ICV como dirección exacta. No se consultan titulares ni valores protegidos.'
  };
}

function normalizeStreetForCompare(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(calle|carrer|avenida|avinguda|avda|av\.?|paseo|passeig|plaza|placa|ronda|travesia|travessia|callejon|camino|carretera|ctra|c\.?|cl\.?|pza)\b/g, ' ')
    .replace(/\b(de|del|la|las|los|el|d|l)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function streetNamesCompatible(a, b) {
  const na = normalizeStreetForCompare(a), nb = normalizeStreetForCompare(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const aa = new Set(na.split(' ').filter(x => x.length > 1));
  const bb = new Set(nb.split(' ').filter(x => x.length > 1));
  const overlap = [...aa].filter(x => bb.has(x)).length;
  return overlap / Math.max(aa.size, bb.size) >= 0.67;
}

function unpackCartoCiudadResult(data) {
  if (Array.isArray(data)) return data[0] || null;
  if (!data || typeof data !== 'object') return null;
  if (data.type || data.portalNumber !== undefined || data.geom) return data;
  for (const key of ['result', 'results', 'data', 'features', 'candidates']) {
    const value = data[key];
    if (Array.isArray(value) && value.length) return value[0].properties || value[0];
    if (value && typeof value === 'object') return value.properties || value;
  }
  return null;
}

async function queryCartoCiudadPortal(lon, lat, streetName, accuracy) {
  const url = new URL('https://www.cartociudad.es/geocoder/api/geocoder/reverseGeocode');
  url.searchParams.set('lon', String(lon));
  url.searchParams.set('lat', String(lat));
  const response = await fetch(url.toString(), { headers: { Accept: 'application/json' }, cache: 'no-store' });
  if (!response.ok) throw new Error(`CartoCiudad HTTP ${response.status}`);
  const data = await response.json();
  const item = unpackCartoCiudadResult(data);
  if (!item) return { rejected: 'CartoCiudad no devolvió un resultado interpretable.' };
  const type = String(item.type || item.tipo || '').toLowerCase();
  if (type !== 'portal') return { rejected: `CartoCiudad devolvió tipo «${type || 'sin tipo'}», no un portal.` };
  if (item.portalNumber === null || item.portalNumber === undefined || String(item.portalNumber).trim() === '' || item.noNumber === true || String(item.noNumber).toLowerCase() === 'true')
    return { rejected: 'CartoCiudad encontró un portal, pero no publica número.' };
  let portalLat = Number(item.lat), portalLon = Number(item.lng);
  if ((!Number.isFinite(portalLat) || !Number.isFinite(portalLon)) && typeof item.geom === 'string') {
    const m = item.geom.match(/POINT\s*\(?\s*(-?[\d.]+)[ ,]+(-?[\d.]+)/i);
    if (m) { portalLon = Number(m[1]); portalLat = Number(m[2]); }
  }
  if (!Number.isFinite(portalLat) || !Number.isFinite(portalLon)) return { rejected: 'CartoCiudad no devolvió coordenadas válidas del portal.' };
  const d = haversineMeters(lat, lon, portalLat, portalLon);
  // El servicio busca hasta 350 m. Se permite un radio mayor para corregir
  // errores de GPS, pero nunca se acepta un resultado si la calle no coincide.
  const maxDistance = 350; // radio máximo de búsqueda del reverseGeocode de CartoCiudad
  if (d > maxDistance) return { rejected: `Portal de CartoCiudad a ${d.toFixed(1)} m; supera el límite de ${maxDistance.toFixed(0)} m.`, distance: d, candidateStreet: item.address || '' };
  if (streetName && !streetNamesCompatible(item.address, streetName))
    return { rejected: `El portal más próximo pertenece a «${item.address || 'otra vía'}», no coincide suficientemente con «${streetName}».`, distance: d, candidateStreet: item.address || '' };
  return {
    number: `${item.portalNumber}${item.extension ? ` ${item.extension}` : ''}`.trim(),
    streetName: item.address || '', municipality: item.muni || '', postalCode: item.postalCode || '',
    lat: portalLat, lon: portalLon, distance: d, reference: item.refCatastral || '',
    source: 'CartoCiudad · portal más cercano de la misma calle', id: item.id || ''
  };
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const rad = value => value * Math.PI / 180;
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function checkCatastroAddress(portal) {
  if (!portal || !portal.reference) return { status: 'unavailable', note: 'CartoCiudad no ha devuelto referencia catastral para contrastar.' };
  const url = new URL('https://ovc.catastro.meh.es/INSPIRE/wfsAD.aspx');
  url.searchParams.set('service', 'WFS');
  url.searchParams.set('version', '2.0.0');
  url.searchParams.set('request', 'GetFeature');
  url.searchParams.set('STOREDQUERY_ID', 'GetADByRefcat');
  url.searchParams.set('refcat', portal.reference);
  url.searchParams.set('srsName', 'EPSG::25830');
  try {
    const response = await fetch(url.toString(), { cache: 'no-store' });
    if (!response.ok) return { status: 'unavailable', note: `Catastro INSPIRE HTTP ${response.status}` };
    const xml = await response.text();
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.querySelector('parsererror') || /ExceptionReport|ServiceException/i.test(xml)) return { status: 'unavailable', note: 'Catastro INSPIRE no ha devuelto una respuesta de direcciones válida.' };
    const text = (doc.documentElement.textContent || '').replace(/\s+/g, ' ').trim();
    const street = normalizeStreetForCompare(portal.streetName);
    const number = String(portal.number).toLowerCase();
    const sameStreet = street && text.toLowerCase().includes(street);
    const sameNumber = text.toLowerCase().includes(number);
    return sameStreet && sameNumber
      ? { status: 'confirmed', note: 'Catastro INSPIRE AD contiene la dirección y el número devueltos por CartoCiudad.', reference: portal.reference }
      : { status: 'not-confirmed', note: 'Catastro INSPIRE AD no ha permitido confirmar inequívocamente calle y número.', reference: portal.reference };
  } catch (error) {
    return { status: 'unavailable', note: `No se pudo consultar Catastro INSPIRE: ${error.message}` };
  }
}

function cadastralViaTypeLabel(value) {
  const code = String(value || '').trim().toUpperCase();
  const types = {
    CL: 'Calle', CAL: 'Calle', AV: 'Avenida', AVDA: 'Avenida', PZ: 'Plaza', PL: 'Plaza',
    PS: 'Paseo', PASEO: 'Paseo', TR: 'Travesía', TV: 'Travesía', CR: 'Carretera',
    CM: 'Camino', CJ: 'Callejón', RDA: 'Ronda', RB: 'Rambla', GL: 'Glorieta',
    UR: 'Urbanización', PG: 'Polígono', PR: 'Prolongación'
  };
  return types[code] || (value ? String(value).trim() : '');
}

function parseCadastralCentroid(payload) {
  // Consulta_CPMRC ha devuelto distintas envolturas JSON según la versión
  // del servicio. No se presupone una ruta fija: se recorren los nodos y se
  // buscan los campos de domicilio habituales del servicio de Catastro.
  if (!payload || typeof payload !== 'object') return null;
  const visited = new Set();
  const queue = [payload];
  let address = '', municipality = '', postalCode = '', reference = '';
  let x = null, y = null;
  const scalar = value => {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
    if (typeof value === 'object' && value['#text'] !== undefined) return String(value['#text']).trim();
    return '';
  };
  const addressKeys = new Set(['ldt','direccion','domicilio','direccioncompleta','direccionpostal','address','localizacion']);
  const municipalityKeys = new Set(['nm','nmun','municipio','municipality','nombre_municipio','nommun','nombremunicipio']);
  const postalKeys = new Set(['dp','cp','codpostal','codigopostal','postalcode']);
  const refKeys = new Set(['rc','refcat','referenciacatastral','nationalcadastralreference']);
  const xKeys = new Set(['xcen','x','coordx','coordenadax']);
  const yKeys = new Set(['ycen','y','coordy','coordenaday']);
  while (queue.length) {
    const node = queue.shift();
    if (!node || typeof node !== 'object' || visited.has(node)) continue;
    visited.add(node);
    if (Array.isArray(node)) { queue.push(...node); continue; }
    for (const [rawKey, value] of Object.entries(node)) {
      const key = rawKey.toLowerCase().replace(/[^a-z0-9]/g, '');
      const val = scalar(value);
      if (val) {
        if (!address && addressKeys.has(key)) address = val;
        if (!municipality && municipalityKeys.has(key)) municipality = val;
        if (!postalCode && postalKeys.has(key) && /^\d{5}$/.test(val)) postalCode = val;
        if (!reference && refKeys.has(key)) reference = val.replace(/\s/g, '').toUpperCase();
        if (x === null && xKeys.has(key) && Number.isFinite(Number(val))) x = Number(val);
        if (y === null && yKeys.has(key) && Number.isFinite(Number(val))) y = Number(val);
      }
      if (value && typeof value === 'object') queue.push(value);
    }
  }
  if (!address && !municipality && !reference && x === null && y === null) return null;
  return {
    address: address || '', municipality: municipality || '', postalCode: postalCode || '',
    reference: reference || '', x, y,
    raw: payload
  };
}

function parseCadastralParcelAddress(value, reference = '') {
  const raw = String(value || '').replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  const types = {
    CL: 'Calle', CAL: 'Calle', CA: 'Calle', CR: 'Carretera', CM: 'Camino', AV: 'Avenida', AVDA: 'Avenida',
    PZ: 'Plaza', PL: 'Plaza', PS: 'Paseo', TR: 'Travesía', TV: 'Travesía', RDA: 'Ronda', RB: 'Rambla',
    CJ: 'Callejón', GL: 'Glorieta', UR: 'Urbanización', PG: 'Polígono', PR: 'Prolongación',
    CALLE: 'Calle', CARRER: 'Carrer', AVENIDA: 'Avenida', AVINGUDA: 'Avinguda', PLAZA: 'Plaza', PLAÇA: 'Plaça',
    PASEO: 'Paseo', PASSEIG: 'Passeig', TRAVESIA: 'Travesía', TRAVESSIA: 'Travessia', CARRETERA: 'Carretera', CAMINO: 'Camino'
  };
  const addressParts = raw.split(/[;,]/).map(part => part.trim()).filter(Boolean);
  const firstPart = addressParts[0] || raw;
  let municipality = addressParts.slice(1).join(', ');
  let postalCode = '';
  const postalMatch = municipality.match(/(?:^|\s)(\d{5})(?=\s|$)/);
  if (postalMatch) {
    postalCode = postalMatch[1];
    municipality = municipality.replace(postalMatch[1], '').replace(/^[-,\s]+|[-,\s]+$/g, '').trim();
  }
  const prefix = firstPart.match(/^([A-ZÁÉÍÓÚÜÑ.]{1,10})\s+(.+)$/i);
  let streetType = '', rest = firstPart;
  if (prefix && types[prefix[1].toUpperCase().replace(/\./g, '')]) {
    streetType = types[prefix[1].toUpperCase().replace(/\./g, '')];
    rest = prefix[2].trim();
  }
  // Algunos domicilios separan tipo de vía, nombre, número y municipio por comas;
  // otros colocan el número al final de la primera parte. Se admiten ambos.
  let numberPart = '';
  if (addressParts.length > 2 && /^\d{1,4}[A-Z]?(?:\s*[-/]\s*\d{1,4}[A-Z]?)?$/i.test(addressParts[1])) {
    numberPart = addressParts[1];
    municipality = addressParts.slice(2).join(', ');
    const zip = municipality.match(/(?:^|\s)(\d{5})(?=\s|$)/);
    if (zip) {
      postalCode = zip[1];
      municipality = municipality.replace(zip[1], '').replace(/^[-,\s]+|[-,\s]+$/g, '').trim();
    }
  }
  const numberMatch = rest.match(/^(.*?)(?:\s+|,)(\d{1,4}[A-Z]?(?:\s*[-/]\s*\d{1,4}[A-Z]?)?)$/i);
  const streetName = numberPart ? rest : (numberMatch ? numberMatch[1].trim() : rest);
  const number = numberPart ? numberPart.replace(/\s+/g, '') : (numberMatch ? numberMatch[2].replace(/\s+/g, '') : '');
  return {
    reference, streetType, streetName: streetName || '', number,
    addressText: raw, rawAddress: raw, postalCode, municipality,
    source: 'Consulta_RCCOOR / Consulta_CPMRC · domicilio oficial de la parcela'
  };
}

function chooseCadastralStreetAddress(cadastre, match) {
  const all = (cadastre && cadastre.addressCandidates || []).filter(item => item && (item.streetName || item.addressText || item.rawAddress));
  const exactReference = String(cadastre && cadastre.reference || '').trim().toUpperCase();
  // Si GetFeatureInfo identifica una referencia completa de inmueble, la
  // dirección DNP de ese inmueble concreto prevalece sobre la dirección general
  // de la parcela que pueda devolver RCCOOR/CPMRC.
  if (/^[A-Z0-9]{20}$/.test(exactReference)) {
    const exact = all.filter(item => String(item.reference || '').trim().toUpperCase() === exactReference);
    const unique = Array.from(new Map(exact.map(item => [
      `${normalizedKey(item.streetType)}|${normalizedKey(item.streetName)}|${normalizedKey(item.number)}|${normalizedKey(item.addressText || item.rawAddress)}`,
      item
    ])).values());
    if (unique.length === 1) return { status: 'found', item: unique[0], candidates: unique, source: 'Consulta_DNPRC · referencia de inmueble exacta del WMS/Consulta_RCCOOR' };
    if (unique.length > 1) return { status: 'ambiguous', item: null, candidates: unique };
  }
  // En ausencia de RC completa, utiliza el domicilio de la parcela devuelto
  // para ese punto exacto; nunca una dirección elegida por proximidad.
  if (cadastre && cadastre.pointAddress && (cadastre.pointAddress.addressText || cadastre.pointAddress.rawAddress)) {
    return { status: 'found', item: cadastre.pointAddress, candidates: [cadastre.pointAddress], source: 'Consulta_RCCOOR · punto exacto' };
  }
  if (cadastre && cadastre.parcelAddress && (cadastre.parcelAddress.addressText || cadastre.parcelAddress.rawAddress)) {
    return { status: 'found', item: cadastre.parcelAddress, candidates: [cadastre.parcelAddress], source: 'Consulta_CPMRC · domicilio de la parcela exacta' };
  }
  // Si el servicio devuelve varios inmuebles de una misma finca, solo se puede
  // publicar un domicilio sin ambigüedad cuando TODOS comparten exactamente
  // el mismo vial y número. En otro caso no se elige el primero ni el más cercano.
  const uniqueAddresses = Array.from(new Map(all.map(item => [
    `${normalizedKey(item.streetType)}|${normalizedKey(item.streetName)}|${normalizedKey(item.number)}|${normalizedKey(item.addressText || item.rawAddress)}`,
    item
  ])).values());
  if (uniqueAddresses.length === 1 && (uniqueAddresses[0].streetName || uniqueAddresses[0].addressText)) {
    return { status: 'found', item: uniqueAddresses[0], candidates: uniqueAddresses, source: 'Consulta_DNPRC · domicilio único común a los inmuebles de la parcela' };
  }
  return { status: uniqueAddresses.length > 1 ? 'ambiguous' : 'not-found', item: null, candidates: uniqueAddresses };
}

function prepareStreetForCadastralLookup(match) {
  if (!match || match.type !== 'street') return match;
  // El número urbano procede de Callejero.Portales (ICV), no de un portal
  // alternativo elegido por el Catastro. Se conserva mientras se consulta la parcela.
  return {
    ...match,
    icvPortalNumber: match.number || null,
    cadastralAddressStatus: 'not-used-for-street-number',
    cadastralPending: false,
    streetSource: match.number
      ? 'ICV · Callejero.Calles + Callejero.Portales: número asociado al mismo vial'
      : 'ICV · Callejero.Calles: eje identificado; Callejero.Portales no ha devuelto un número asociado al mismo vial'
  };
}

function enrichStreetFromCadastre(match, cadastre) {
  if (!match || match.type !== 'street') return match;
  // Catastro sigue aportando la parcela y construcciones, pero el número de
  // portal solicitado se obtiene del conjunto ICV Callejero.Portales.
  return {
    ...match,
    number: match.icvPortalNumber || match.number || null,
    cadastralAddressStatus: 'not-used-for-street-number',
    cadastralAddress: '',
    streetSource: match.icvPortalNumber
      ? 'Institut Cartogràfic Valencià · Callejero.Calles / Callejero.Portales (número de portal del vial identificado)'
      : 'Institut Cartogràfic Valencià · Callejero.Calles; no se ha devuelto un portal enlazado a ese vial'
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

function buildGvaViewerUrl(position) {
  if (!position || !position.coords) return 'https://visor.gva.es/visor/?idioma=es';
  const lon = Number(position.coords.longitude);
  const lat = Number(position.coords.latitude);
  const url = new URL('https://visor.gva.es/visor/');
  url.searchParams.set('idioma', 'es');
  // The official viewer documents zoomXY=coordX,coordY,EPSG,zoom.
  // Do not set modoI=sinGC: that option hides the Catastro(WMS) tab.
  url.searchParams.set('zoomXY', `${lon.toFixed(7)},${lat.toFixed(7)},4326,18`);
  return url.toString();
}

function setGvaEmbeddedViewer(position, forceReload = false) {
  const frame = $('gvaMapFrame');
  const link = $('gvaViewerOpen');
  const panel = $('gvaEmbeddedPanel');
  if (!frame || !position || !position.coords) return;
  const url = buildGvaViewerUrl(position);
  if (link) link.href = url;
  if (panel) panel.hidden = false;
  if (forceReload || frame.dataset.loadedUrl !== url) {
    frame.src = url;
    frame.dataset.loadedUrl = url;
  }
}

function cadastralLines(info) {
  if (!info) return [];
  if (info.status === 'not-found' || info.status === 'error') return [`Estado catastral: ${info.message || 'No disponible'}`];
  const lines = [
    `Referencia catastral de parcela: ${info.parcelReference || info.reference || 'No disponible'}`,
    `Método de identificación: ${info.pointMethod || 'No disponible'}`,
    `Municipio de la parcela (Catastro): ${info.municipality || 'No disponible'}`,
    ...(info.pointAddress && (info.pointAddress.addressText || info.pointAddress.rawAddress) ? [`Domicilio del punto GPS (Consulta_RCCOOR): ${info.pointAddress.addressText || info.pointAddress.rawAddress}`] : []),
    ...(info.coordinateWarning ? [`Aviso Consulta_RCCOOR: ${info.coordinateWarning}`] : []),
    ...(info.parcelAddress && (info.parcelAddress.addressText || info.parcelAddress.rawAddress) ? [`Domicilio de parcela (Consulta_CPMRC): ${info.parcelAddress.addressText || info.parcelAddress.rawAddress}`] : []),
    ...(info.addressCandidates || []).map((item, index) => `Dirección catastral ${index + 1}: ${item.addressText || item.rawAddress || [cadastralViaTypeLabel(item.streetType), item.streetName, item.number].filter(Boolean).join(' ')}`),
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


function chooseStreetPortalNumber(icvNumber, cartociudadPortal) {
  const hasIcvNumber = icvNumber !== null && icvNumber !== undefined && String(icvNumber).trim() !== '';
  const hasCartoNumber = cartociudadPortal && cartociudadPortal.number !== null
    && cartociudadPortal.number !== undefined && String(cartociudadPortal.number).trim() !== '';
  if (hasIcvNumber) {
    return {
      number: icvNumber,
      source: 'Institut Cartogràfic Valencià · Callejero.Portales (id_vial exacto)',
      isIcvPrimary: true,
      cartociudadNumber: hasCartoNumber ? cartociudadPortal.number : null,
      cartociudadDistance: hasCartoNumber && Number.isFinite(cartociudadPortal.distance) ? cartociudadPortal.distance : null
    };
  }
  if (hasCartoNumber) {
    return {
      number: cartociudadPortal.number,
      source: 'CartoCiudad · alternativa al no disponer ICV de un portal asociado',
      isIcvPrimary: false,
      cartociudadNumber: null,
      cartociudadDistance: null
    };
  }
  return { number: null, source: null, isIcvPrimary: false, cartociudadNumber: null, cartociudadDistance: null };
}

async function runLookup(position, strictAccuracy) {
  const requestId = ++state.lookupRequestId;
  state.currentPosition = position;
  showCoordinates(position);
  // Ejecutar la consulta de elevación al mismo tiempo que la clasificación
  // viaria. La respuesta procede del servicio de puntos del IGN, no del GPS
  // vertical de Android ni de la cota visual del visor.
  requestElevation(position, true);
  setGvaEmbeddedViewer(position);
  state.lastLookupPosition = position;
  state.lastLookupAccuracy = Number(position.coords.accuracy);
  try {
    const match = await lookupLocation(position, strictAccuracy);
    if (requestId !== state.lookupRequestId) return;
    state.currentPosition = position;
    showCoordinates(position);
    let initialMatch = match;
    if (match.type === 'street') {
      setGpsStatus('Calle identificada por GVA/ICV. Comprobando el número de portal en CartoCiudad…', 'waiting');
      try {
        const portal = await queryCartoCiudadPortal(position.coords.longitude, position.coords.latitude, match.streetName, position.coords.accuracy);
        if (requestId !== state.lookupRequestId) return;
        if (portal && portal.rejected) {
          initialMatch = {
            ...match,
            portalSource: match.number ? (match.streetSource || 'ICV · Callejero.Portales') : portal.rejected,
            cartociudadStatus: portal.rejected,
            portalDiagnosticDistance: portal.distance,
            portalCandidateStreet: portal.candidateStreet || ''
          };
        } else if (portal) {
          const selectedPortal = chooseStreetPortalNumber(match.number, portal);
          initialMatch = {
            ...match,
            // ICV owns the primary number when it has a portal tied by exact id_vial.
            // CartoCiudad is a fallback only; otherwise it is retained as a comparison.
            number: selectedPortal.number,
            numberSource: selectedPortal.source,
            streetName: match.streetName || portal.streetName,
            municipality: match.municipality || portal.municipality,
            postalCode: match.postalCode || portal.postalCode,
            portalDistance: selectedPortal.isIcvPrimary ? match.portalDistance : portal.distance,
            portalSource: selectedPortal.isIcvPrimary
              ? (match.streetSource || 'ICV · Callejero.Portales (id_vial exacto)')
              : portal.source,
            cartociudadNumber: selectedPortal.cartociudadNumber,
            cartociudadDistance: selectedPortal.cartociudadDistance,
            cartociudadSource: portal.source
          };
        } else {
          initialMatch = {
            ...match,
            portalSource: match.number
              ? (match.streetSource || 'ICV · Callejero.Portales')
              : 'CartoCiudad no devolvió un portal para estas coordenadas.',
            cartociudadStatus: 'CartoCiudad no devolvió un portal para estas coordenadas.'
          };
        }
      } catch (portalError) {
        initialMatch = {
          ...match,
          portalSource: match.number
            ? (match.streetSource || 'ICV · Callejero.Portales')
            : `CartoCiudad no disponible: ${portalError.message}`,
          cartociudadStatus: `CartoCiudad no disponible: ${portalError.message}`
        };
      }

      // Si Callejero.Calles/Portales no publica el municipio, lo resolvemos
      // mediante la intersección puntual con los límites administrativos ICV/IGN.
      if (!initialMatch.municipality) {
        try {
          const pointUtm = lonLatToUtm30(position.coords.longitude, position.coords.latitude);
          const municipality = await municipalityAtPoint(pointUtm);
          if (requestId !== state.lookupRequestId) return;
          if (municipality) {
            initialMatch = {
              ...initialMatch,
              municipality: [municipality.name, municipality.province].filter(Boolean).join(' · '),
              municipalityName: municipality.name,
              municipalityProvince: municipality.province || '',
              municipalitySource: municipality.source || 'Delimitaciones administrativas ICV/IGN'
            };
          }
        } catch (_) {
          // El municipio queda como no disponible; nunca se deduce por proximidad.
        }
      }
    }
    state.match = initialMatch;
    displayMatch(initialMatch);
    playLocationNotification();
    setBusy(false);
    $('locateButtonText').textContent = 'Actualizar mi posición';
    if (match.type === 'not-found') {
      setGpsStatus(state.watchId !== null
        ? 'Coordenadas capturadas; sigo buscando una lectura mejor. No se ha identificado una vía cercana en las capas consultadas.'
        : 'Coordenadas capturadas; no se ha localizado una vía cercana en las capas consultadas.', 'error');
    } else {
      setGpsStatus(state.watchId !== null
        ? 'Consulta de calle y portal completada. La búsqueda GPS continúa activa.'
        : 'Consulta de calle y portal completada.', strictAccuracy ? 'good' : 'waiting');
    }
    } catch (error) {
    if (requestId !== state.lookupRequestId) return;
    setBusy(false);
    $('locateButtonText').textContent = 'Reintentar consulta';
    setGpsStatus(`No se ha podido completar la consulta cartográfica: ${error.message}`, 'error');
    if (!state.match) $('resultCard').hidden = true;
    }
}

function segmentCrossAngleDegrees(a, b, c, d) {
  const ux = b[0] - a[0], uy = b[1] - a[1];
  const vx = d[0] - c[0], vy = d[1] - c[1];
  const uLength = Math.hypot(ux, uy), vLength = Math.hypot(vx, vy);
  if (uLength < 1e-6 || vLength < 1e-6) return 0;
  const cosine = Math.min(1, Math.max(-1, Math.abs((ux * vx + uy * vy) / (uLength * vLength))));
  return Math.acos(cosine) * 180 / Math.PI;
}

function pointOnSegment(point, a, b) {
  const projection = projectOnLine(point, [a, b]);
  if (!projection) return null;
  const length = distance(a, b);
  const t = length > 0 ? Math.max(0, Math.min(1, projection.along / length)) : 0;
  const az = Number(a[2]), bz = Number(b[2]);
  const z = Number.isFinite(az) && Number.isFinite(bz) ? az + (bz - az) * t : NaN;
  return { point: Number.isFinite(z) ? [projection.point[0], projection.point[1], z] : projection.point, distance: projection.distance, t };
}

function segmentElevationAt(a, b, t) {
  const az = Number(a[2]), bz = Number(b[2]);
  return Number.isFinite(az) && Number.isFinite(bz) ? az + (bz - az) * t : null;
}

// Devuelve una intersección exacta o una unión de extremos con tolerancia
// cartográfica de 2 m. Los segmentos paralelos/solapados no se consideran cruce.
function segmentIntersectionPoint(a, b, c, d, endpointTolerance = 2) {
  const rx = b[0] - a[0], ry = b[1] - a[1];
  const sx = d[0] - c[0], sy = d[1] - c[1];
  const denominator = rx * sy - ry * sx;
  const qpx = c[0] - a[0], qpy = c[1] - a[1];
  const angle = segmentCrossAngleDegrees(a, b, c, d);
  if (angle < 4) return null;

  if (Math.abs(denominator) > 1e-9) {
    const t = (qpx * sy - qpy * sx) / denominator;
    const u = (qpx * ry - qpy * rx) / denominator;
    const epsilon = 1e-8;
    if (t >= -epsilon && t <= 1 + epsilon && u >= -epsilon && u <= 1 + epsilon) {
      const zA = segmentElevationAt(a, b, Math.max(0, Math.min(1, t)));
      const zB = segmentElevationAt(c, d, Math.max(0, Math.min(1, u)));
      // A 3D axis intersection with materially different heights is an
      // overpass/underpass, not a junction at street level.
      if (zA !== null && zB !== null && Math.abs(zA - zB) > 3.5) return null;
      const point = [a[0] + t * rx, a[1] + t * ry];
      if (zA !== null && zB !== null) point.push((zA + zB) / 2);
      else if (zA !== null) point.push(zA);
      else if (zB !== null) point.push(zB);
      return { point, method: 'intersection-geometrica', angle, verticalDifference: zA !== null && zB !== null ? Math.abs(zA-zB) : null };
    }
  }

  // Algunas capas digitalizan una T con extremos separados unos centímetros
  // o metros. Solo se acepta el ajuste entre extremos/eje si no supera 2 m.
  const options = [];
  for (const endpoint of [a, b]) {
    const nearest = pointOnSegment(endpoint, c, d);
    if (nearest) options.push({ a: endpoint, b: nearest.point, gap: nearest.distance });
  }
  for (const endpoint of [c, d]) {
    const nearest = pointOnSegment(endpoint, a, b);
    if (nearest) options.push({ a: nearest.point, b: endpoint, gap: nearest.distance });
  }
  options.sort((x, y) => x.gap - y.gap);
  const closest = options[0];
  if (!closest || closest.gap > endpointTolerance) return null;
  const za = Number(closest.a[2]), zb = Number(closest.b[2]);
  if (Number.isFinite(za) && Number.isFinite(zb) && Math.abs(za - zb) > 3.5) return null;
  const point = [(closest.a[0] + closest.b[0]) / 2, (closest.a[1] + closest.b[1]) / 2];
  if (Number.isFinite(za) && Number.isFinite(zb)) point.push((za + zb) / 2);
  else if (Number.isFinite(za)) point.push(za);
  else if (Number.isFinite(zb)) point.push(zb);
  return {
    point, method: 'union-de-extremos-ajustada', angle, gap: closest.gap,
    verticalDifference: Number.isFinite(za) && Number.isFinite(zb) ? Math.abs(za-zb) : null
  };
}

function findPathIntersection(candidateA, candidateB, userPoint, searchRadius) {
  let best = null;
  const localSegments = paths => (paths || []).flatMap((line, pathIndex) => {
    if (!Array.isArray(line) || line.length < 2) return [];
    const segments = [];
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i], b = line[i + 1];
      if (Math.max(a[0], b[0]) < userPoint[0] - searchRadius - 2
        || Math.min(a[0], b[0]) > userPoint[0] + searchRadius + 2
        || Math.max(a[1], b[1]) < userPoint[1] - searchRadius - 2
        || Math.min(a[1], b[1]) > userPoint[1] + searchRadius + 2) continue;
      segments.push({ a, b, pathIndex, segmentIndex: i });
    }
    return segments;
  });
  const segmentsA = localSegments(candidateA.paths), segmentsB = localSegments(candidateB.paths);
  if (!segmentsA.length || !segmentsB.length) return null;
  for (const segmentA of segmentsA) {
    const { a, b } = segmentA;
    const minAx = Math.min(a[0], b[0]) - 2, maxAx = Math.max(a[0], b[0]) + 2;
    const minAy = Math.min(a[1], b[1]) - 2, maxAy = Math.max(a[1], b[1]) + 2;
    for (const segmentB of segmentsB) {
      const { a: c, b: d } = segmentB;
      if (Math.max(c[0], d[0]) < minAx || Math.min(c[0], d[0]) > maxAx
        || Math.max(c[1], d[1]) < minAy || Math.min(c[1], d[1]) > maxAy) continue;
      const crossing = segmentIntersectionPoint(a, b, c, d, 2);
      if (!crossing) continue;
      const gpsDistance = distance(userPoint, crossing.point);
      if (gpsDistance > searchRadius) continue;
      if (!best || gpsDistance < best.gpsDistance) {
        best = {
          point: crossing.point, gpsDistance, method: crossing.method,
          endpointGap: crossing.gap || 0, angle: crossing.angle,
          verticalDifference: crossing.verticalDifference,
          pathAIndex: segmentA.pathIndex, pathBIndex: segmentB.pathIndex
        };
      }
    }
  }
  return best;
}

function buildStreetIntersectionCandidates(features, userPoint) {
  const groups = new Map();
  for (const feature of features || []) {
    const props = feature.properties || {};
    const id = callejeroVialId(props);
    const name = callejeroName(props) || 'Calle sin nombre publicado';
    const attributes = extractCallejeroAttributes({ props }, null);
    const municipality = attributes.municipality || attributes.municipalityCode || '';
    const fallbackId = feature.id || feature.fid || `street-${groups.size}`;
    const hasPublishedName = name !== 'Calle sin nombre publicado';
    const key = id ? `id:${id}|mun:${normalizeLayerText(municipality)}`
      : hasPublishedName ? `name:${normalizeLayerText(name)}|mun:${normalizeLayerText(municipality)}`
        : `unnamed:${fallbackId}|mun:${normalizeLayerText(municipality)}`;
    const parts = geometryLineParts(feature.geometry);
    if (!parts.length) continue;
    if (!groups.has(key)) groups.set(key, { id, name, props, attributes, features: [], parts: [] });
    const group = groups.get(key);
    group.features.push(feature);
    group.parts.push(...parts);
    if (!group.name || group.name === 'Calle sin nombre publicado') group.name = name;
  }
  const candidates = [];
  for (const group of groups.values()) {
    const paths = mergeConnectedLines(group.parts, 3);
    const projection = nearestPath(userPoint, paths);
    if (!projection) continue;
    candidates.push({
      kind: 'street', id: group.id, name: group.name, props: group.props,
      attributes: group.attributes, paths, projection,
      featureCount: group.features.length
    });
  }
  return candidates.sort((a, b) => a.projection.distance - b.projection.distance);
}

function intersectionIdentity(item) {
  const id = item.id ? normVialId(item.id) : '';
  return `${item.kind}|${id || normalizeLayerText(item.name || '')}`;
}

function gradeSeparatedIntersection(candidateA, candidateB) {
  const readLevel = candidate => normalizeLayerText(
    getProperty(candidate.props || {}, [
      'situacion_vertical', 'situacio_vertical', 'situacion', 'nivel', 'nivel_vial',
      'bridge', 'tunnel', 'puente', 'tunel', 'estructura', 'vertical_situation'
    ]) || candidate.attributes && candidate.attributes.verticalSituation || ''
  );
  const a = readLevel(candidateA), b = readLevel(candidateB);
  const elevated = value => /puente|bridge|viaducto|viaduct|paso elevado|elevated/.test(value);
  const underground = value => /tunel|tunnel|subterraneo|subterranean|underpass|paso inferior/.test(value);
  if ((elevated(a) && !elevated(b) && !underground(b)) || (elevated(b) && !elevated(a) && !underground(a))) return true;
  if ((underground(a) && !underground(b) && !elevated(b)) || (underground(b) && !underground(a) && !elevated(a))) return true;
  return false;
}

function buildIntersectionCandidates(roadCandidatesList, pathCandidatesList, streetCandidatesList, pkFeatures, portalFeatures, userPoint, accuracy) {
  const pool = [];
  (roadCandidatesList || []).forEach(item => {
    const props = item.props || {};
    const code = getProperty(props, ['designacion', 'designació', 'codigo', 'codi', 'cod_carretera', 'carretera', 'clau']);
    const name = fieldName([{ properties: props }], ['nom_actual_catvias', 'nombre', 'name', 'denominacion', 'denominació', 'Carretera'])
      || (code ? `Carretera ${code}` : 'Carretera del catálogo');
    pool.push({ ...item, kind: 'road', name, code: code || '', attributes: extractViarioAttributes(props, 'road') });
  });
  (pathCandidatesList || []).forEach(item => {
    const props = item.props || {};
    pool.push({ ...item, kind: 'path', name: item.name || getPathFeatureName(props) || 'Camino sin nombre publicado', code: '', attributes: item.attributes || extractViarioAttributes(props, 'path') });
  });
  (streetCandidatesList || []).forEach(item => {
    pool.push({ ...item, kind: 'street', code: '', attributes: item.attributes || extractCallejeroAttributes({ props: item.props || {} }, null) });
  });

  const junctionRadius = Math.max(20, Math.min(60, (Number(accuracy) || 5) * 1.5 + 12));
  const byKind = { road: [], path: [], street: [] };
  for (const item of pool) {
    const limit = junctionRadius + 8;
    if (!item.projection || item.projection.distance > limit || !Array.isArray(item.paths) || !item.paths.length) continue;
    const key = intersectionIdentity(item);
    if (byKind[item.kind].some(existing => intersectionIdentity(existing) === key)) continue;
    byKind[item.kind].push(item);
  }
  // Limitar los cálculos geométricos a los candidatos próximos para evitar que
  // las capas de una zona urbana densa multipliquen innecesariamente los pares.
  const eligible = [...byKind.road.sort((a,b)=>a.projection.distance-b.projection.distance).slice(0,32),
    ...byKind.path.sort((a,b)=>a.projection.distance-b.projection.distance).slice(0,24),
    ...byKind.street.sort((a,b)=>a.projection.distance-b.projection.distance).slice(0,36)];
  if (eligible.length < 2) return [];

  const junctions = [];
  for (let i = 0; i < eligible.length; i++) {
    for (let j = i + 1; j < eligible.length; j++) {
      const a = eligible[i], b = eligible[j];
      if (intersectionIdentity(a) === intersectionIdentity(b) || gradeSeparatedIntersection(a, b)) continue;
      const crossing = findPathIntersection(a, b, userPoint, junctionRadius);
      if (!crossing) continue;
      let junction = junctions.find(item => distance(item.point, crossing.point) <= 6);
      if (!junction) {
        junction = { point: crossing.point, gpsDistance: crossing.gpsDistance, pairs: [], candidates: new Map() };
        junctions.push(junction);
      }
      junction.gpsDistance = Math.min(junction.gpsDistance, crossing.gpsDistance);
      junction.pairs.push({ a, b, crossing });
      for (const candidate of [a, b]) {
        const key = intersectionIdentity(candidate);
        const existing = junction.candidates.get(key);
        if (!existing || crossing.gpsDistance < existing.crossing.gpsDistance) {
          junction.candidates.set(key, { candidate, crossing });
        }
      }
    }
  }
  if (!junctions.length) return [];
  junctions.sort((a, b) => a.gpsDistance - b.gpsDistance);
  const chosen = junctions[0];
  const result = [];
  for (const { candidate, crossing } of chosen.candidates.values()) {
    const intersectionPoint = crossing.point;
    const intersectionProjection = nearestPath(intersectionPoint, candidate.paths);
    if (!intersectionProjection) continue;
    const atCrossing = { ...candidate, projection: intersectionProjection };
    const base = {
      ...candidate,
      projection: candidate.projection,
      intersectionPoint,
      intersectionDistance: crossing.gpsDistance,
      intersectionMethod: crossing.method,
      endpointGap: crossing.endpointGap,
      verticalDifference: crossing.verticalDifference,
      intersectionAngle: crossing.angle,
      axisDistance: candidate.projection.distance
    };
    if (candidate.kind === 'road') {
      const interpolated = candidate.id ? interpolatePk(pkFeatures || [], atCrossing, intersectionPoint) : null;
      const nearestPk = findNearestPk(pkFeatures || [], candidate.id || '', intersectionPoint)[0] || null;
      result.push({ ...base, interpolated, nearestPk, pkText: interpolated ? formatPk(interpolated.km) : 'No calculable con hitos del mismo vial' });
    } else if (candidate.kind === 'path') {
      const officialPk = candidate.id ? interpolatePk(pkFeatures || [], atCrossing, intersectionPoint) : null;
      const line = intersectionProjection.path;
      result.push({
        ...base,
        interpolated: officialPk,
        pathChainageFromStart: intersectionProjection.along,
        pathChainageFromEnd: Math.max(0, intersectionProjection.total - intersectionProjection.along),
        pathTotalLength: intersectionProjection.total,
        pathStartCoordinates: line && line.length ? utm30ToLonLat(line[0][0], line[0][1]) : null,
        pathEndCoordinates: line && line.length ? utm30ToLonLat(line[line.length - 1][0], line[line.length - 1][1]) : null,
        pathPkOfficial: Boolean(officialPk)
      });
    } else if (candidate.kind === 'street') {
      const portal = nearestPortal(portalFeatures || [], candidate, intersectionPoint);
      const portalLimit = Math.max(20, Math.min(45, (Number(accuracy) || 5) * 1.5 + 12));
      const usablePortal = portal && portal.isPortal && portal.sameStreet && portal.number && portal.distance <= portalLimit ? portal : null;
      result.push({ ...base, streetNumber: usablePortal ? usablePortal.number : null,
        streetPortalDistance: usablePortal ? usablePortal.distance : null,
        streetMunicipality: candidate.attributes && candidate.attributes.municipality || '' });
    }
  }
  return result.sort((a, b) => ({ road: 0, path: 1, street: 2 }[a.kind] - { road: 0, path: 1, street: 2 }[b.kind])
    || String(a.name || '').localeCompare(String(b.name || ''), 'es'));
}

function intersectionKindLabel(kind) {
  return kind === 'road' ? 'CARRETERA' : kind === 'path' ? 'CAMINO' : 'CALLE';
}

function intersectionItemText(item) {
  const point = Array.isArray(item.intersectionPoint)
    ? utm30ToLonLat(item.intersectionPoint[0], item.intersectionPoint[1]) : null;
  const coordinate = point ? `Cruce: ${point[1].toFixed(7)}, ${point[0].toFixed(7)}` : '';
  const rows = [];
  if (item.kind === 'road') {
    rows.push(`PK en el cruce: ${item.interpolated ? `${formatPk(item.interpolated.km)} (interpolado sobre su propio eje)` : item.nearestPk ? `No calculable; hito próximo ${item.nearestPk.numberRaw} (solo referencia)` : 'No disponible: faltan hitos del mismo vial'}`);
  } else if (item.kind === 'path') {
    if (item.interpolated) rows.push(`PK disponible: ${formatPk(item.interpolated.km)} (interpolado con hitos del mismo vial)`);
    else rows.push(`Distancia desde extremo geométrico A: ${formatPk(item.pathChainageFromStart / 1000)} · desde extremo B: ${formatPk(item.pathChainageFromEnd / 1000)} (el camino no publica un PK cero oficial)`);
  } else {
    rows.push(item.streetNumber
      ? `Portal más próximo al cruce: nº ${item.streetNumber}${Number.isFinite(item.streetPortalDistance) ? ` · a ${item.streetPortalDistance.toFixed(1)} m del cruce` : ''}`
      : 'Número de portal: no publicado o no vinculado a esta calle en el entorno del cruce');
    if (item.streetMunicipality) rows.push(`Municipio: ${item.streetMunicipality}`);
  }
  if (coordinate) rows.push(coordinate);
  rows.push(`Cruce a ${Number(item.intersectionDistance).toFixed(1)} m de la posición GPS`);
  return rows;
}

async function lookupLocation(position, strictAccuracy) {
  const lat = position.coords.latitude;
  const lon = position.coords.longitude;
  const userPoint = lonLatToUtm30(lon, lat);
  const accuracy = position.coords.accuracy;
  const roadBBox = makeBBox(userPoint, CONFIG.searchRadiusMeters);
  const pkBBox = makeBBox(userPoint, CONFIG.pkSearchRadiusMeters);
  const routeBBox = makeBBox(userPoint, CONFIG.roadNetworkRadiusMeters);
  const urbanBBox = makeBBox(userPoint, Math.max(450, Math.min(850, accuracy * 3)));
  const portalBBox = makeBBox(userPoint, Math.max(160, Math.min(260, (Number(accuracy) || 5) * 4 + 120)));
  setGpsStatus('Consultando cartografía del ICV: carreteras, callejero y, si existe como capa independiente, Caminos…', 'waiting');

  const requests = await Promise.all([
    fetchWfs('CatalogoViarioCV.PKs', pkBBox, 5000).then(features => ({ features })).catch(error => ({ error })),
    fetchWfs('CatalogoViarioCV.RedCarreteras', routeBBox, 5000).then(features => ({ features })).catch(error => ({ error })),
    fetchWfs('Callejero.Portales', portalBBox, 5000).then(features => ({ features })).catch(error => ({ error })),
    fetchWfs('Callejero.Calles', urbanBBox).then(features => ({ features })).catch(error => ({ error })),
    queryCatalogPaths(routeBBox, userPoint, accuracy).then(paths => ({ paths })).catch(pathError => ({ pathError }))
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
  let pkFeatures = pkResult.features || [];
  const roadFeatures = roadResult.features || [];
  const portalFeatures = portalResult.features || [];
  const streetFeatures = streetResult.features || [];
  const catalogCandidates = roadCandidates(roadFeatures, userPoint);
  const streetCandidatesForIntersections = buildStreetIntersectionCandidates(streetFeatures, userPoint);

  let road = catalogCandidates.road;
  const catalogUrban = catalogCandidates.urban;
  const catalogPath = catalogCandidates.path;
  const street = nearestStreet(streetFeatures, userPoint);
  const portal = nearestPortal(portalFeatures, street, userPoint);
  const streetLineName = street && street.name ? String(street.name).trim() : '';
  const streetDistance = street ? street.projection.distance : null;
  // The ICV street-axis layer owns the street name. A portal number is accepted
  // only when the portal can be linked to that same street by exact id_vial
  // equality; proximity or name alone never assigns a number.
  const portalLimit = Math.min(CONFIG.portalSnapLimitMeters, Math.max(25, (Number(accuracy) || 5) * 1.5 + 15));
  const streetUsable = Boolean(street && streetDistance <= CONFIG.streetSnapLimitMeters);
  const portalHasStreetLink = Boolean(portal && portal.sameStreet);
  const portalUsable = Boolean(portal && portal.isPortal && portal.number
    && portal.distance <= portalLimit && portalHasStreetLink);
  const streetName = streetLineName || (portalUsable && portal.name) || '';
  const catalogUrbanDistance = catalogUrban ? catalogUrban.projection.distance : null;
  const catalogUrbanUsable = Boolean(catalogUrban && catalogUrbanDistance <= CONFIG.streetSnapLimitMeters);
  const streetEvidenceDistances = [
    streetUsable ? streetDistance : null,
    portalUsable ? portal.distance : null,
    catalogUrbanUsable ? catalogUrbanDistance : null
  ].filter(Number.isFinite);
  const nearestStreetEvidence = streetEvidenceDistances.length ? Math.min(...streetEvidenceDistances) : null;
  const streetMatchAvailable = streetUsable || portalUsable || catalogUrbanUsable;
  const pathDistance = pathInfo && pathInfo.status === 'found'
    ? Number(pathInfo.distance ?? pathInfo.nearestDistance) : Infinity;
  const pathUsable = Number.isFinite(pathDistance) && pathDistance <= CONFIG.pathSnapLimitMeters;

  // Compare all nearby evidence, not just street evidence. A nearby named
  // Camino must not be hidden by a street lying farther from the GPS position.
  // Official roads retain priority only within a 5 m tie.
  let roadWithinSnap = Boolean(road && road.projection.distance <= CONFIG.roadSnapLimitMeters);
  const competingDistances = [
    streetMatchAvailable ? nearestStreetEvidence : Infinity,
    pathUsable ? pathDistance : Infinity
  ].filter(Number.isFinite);
  const nearestCompetingDistance = competingDistances.length ? Math.min(...competingDistances) : Infinity;
  let roadWins = roadWithinSnap
    && (!Number.isFinite(nearestCompetingDistance) || road.projection.distance <= nearestCompetingDistance + 5);
  let pathWins = pathUsable
    && (!roadWithinSnap || pathDistance + 5 < road.projection.distance)
    && (!streetMatchAvailable || pathDistance + 5 < nearestStreetEvidence);

  // A local BBOX can return only part of a road axis. If a valid road wins the
  // GPS match but the first PK interpolation fails, recover the complete
  // RedCarreteras and PK series for that exact id_vial, then retry. This avoids
  // adding network requests to positions whose first interpolation succeeds.
  let roadInterpolation = roadWins ? interpolatePk(pkFeatures, road, userPoint) : null;
  if (roadWins && road && road.id && !roadInterpolation) {
    try {
      const recovered = await recoverGpsRoadForPk(road, userPoint, pkFeatures);
      if (recovered.road) {
        road = recovered.road;
        catalogCandidates.road = road;
        const roadIndex = catalogCandidates.roads.findIndex(item => item.id === road.id);
        if (roadIndex >= 0) catalogCandidates.roads[roadIndex] = road;
        catalogCandidates.roads.sort((a, b) => a.projection.distance - b.projection.distance);
      }
      pkFeatures = recovered.pkFeatures || pkFeatures;
      roadInterpolation = interpolatePk(pkFeatures, road, userPoint);
      roadWithinSnap = Boolean(road && road.projection.distance <= CONFIG.roadSnapLimitMeters);
      roadWins = roadWithinSnap
        && (!Number.isFinite(nearestCompetingDistance) || road.projection.distance <= nearestCompetingDistance + 5);
      pathWins = pathUsable
        && (!roadWithinSnap || pathDistance + 5 < road.projection.distance)
        && (!streetMatchAvailable || pathDistance + 5 < nearestStreetEvidence);
    } catch (error) {
      // A failure to expand the same vial must not discard the original local
      // road candidate or prevent the rest of the GPS result from rendering.
      roadInterpolation = interpolatePk(pkFeatures, road, userPoint);
    }
  }

  const matchedPkList = findNearestPk(pkFeatures, road ? road.id : '', userPoint);
  const nearestPk = matchedPkList[0] || null;
  const intersectionCandidates = buildIntersectionCandidates(
    catalogCandidates.roads,
    pathInfo.candidates || [],
    streetCandidatesForIntersections,
    pkFeatures,
    portalFeatures,
    userPoint,
    accuracy
  );
  const intersections = intersectionCandidates.length >= 2 ? intersectionCandidates : [];

  if (roadWins) {
    const interpolated = roadInterpolation;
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
      intersections,
      sourceCounts: { pks: pkFeatures.length, roads: roadFeatures.length }
    };
  }

  if (pathWins) {
    const osmPathInfo = await queryOsmPath(position).catch(error => ({ status: 'unavailable', error: error.message }));
    return {
      type: 'path', pathInfo: { ...pathInfo, osm: osmPathInfo },
      pathName: pathInfo.name, intersections,
      viarioAttributes: pathInfo.attributes || {},
      pathDistance,
      accuracy, strictAccuracy, position,
      pathSource: pathInfo.layerTitle || pathInfo.layerName
    };
  }

  if (streetUsable || portalUsable) {
    return {
      type: 'street', streetName: streetName || 'Vía sin nombre publicado en Callejero.Calles',
      number: portalUsable ? portal.number : null,
      municipality: (street && extractCallejeroAttributes(street, portal).municipality) || (portalUsable && portal && portal.municipality) || '',
      postalCode: (street && extractCallejeroAttributes(street, portal).postalCode) || (portalUsable && portal && portal.postalCode) || '',
      streetCode: extractCallejeroAttributes(street, portal).streetCode,
      viarioAttributes: extractCallejeroAttributes(street, portal),
      portalDistance: portalUsable ? portal.distance : null,
      streetDistance: streetUsable ? streetDistance : null, accuracy, strictAccuracy, position,
      intersections,
      streetSource: portalUsable
        ? 'ICV · Callejero.Calles + Callejero.Portales: portal más próximo vinculado al mismo id_vial/nombre de calle'
        : 'ICV · Callejero.Calles identifica el eje; no se ha encontrado un portal vinculado a esta vía dentro del umbral de búsqueda',
      sourceCounts: { portals: portalFeatures.length, streets: streetFeatures.length },
      portalFeatureId: portalUsable && portal ? (portal.feature.id || portal.feature.fid || '') : ''
    };
  }

  // The Catalog's explicit Camino-Vial urbano / Urbano classes are addresses,
  // not caminos. Keep that category as street even if a portal was not returned.
  if (catalogUrbanUsable) {
    // The road catalogue may confirm that the segment is urban, but it is not
    // used as an address source. Keep the street category while making clear
    // that the ICV Callejero did not return a usable street-axis/portal record.
    return {
      type: 'street',
      streetName: 'Vía urbana sin nombre publicado en Callejero.Calles',
      number: null,
      municipality: '',
      postalCode: '',
      streetCode: '',
      portalDistance: null,
      streetDistance: null,
      catalogUrbanFallback: true,
      intersections,
      viarioAttributes: { municipality: '', municipalityCode: '', vialType: 'Calle urbana' },
      accuracy, strictAccuracy, position,
      streetSource: 'Callejero del ICV sin coincidencia utilizable; el Catálogo del Sistema Viario solo confirma la clasificación urbana, no se usa para nombre ni portal',
      sourceCounts: { portals: portalFeatures.length, streets: streetFeatures.length }
    };
  }

  // Only a dedicated feature type discovered by exact layer name/title can be
  // presented as the Caminos layer. An explicit service-road type from the
  // viario catalogue is a separate, clearly identified fallback.
  if (catalogPath && catalogPath.projection.distance <= CONFIG.pathSnapLimitMeters) {
    const osmPathInfo = await queryOsmPath(position).catch(error => ({ status: 'unavailable', error: error.message }));
    const props = catalogPath.props || {};
    const pathName = getProperty(props, [
      'nombre', 'name', 'nom_actual_catvias', 'nom_cami', 'nombre_camino', 'denominacion', 'denominació'
    ]);
    return {
      type: 'path', intersections,
      pathInfo: {
        osm: osmPathInfo,
        status: 'found',
        layerName: 'CatalogoViarioCV.RedCarreteras',
        layerTitle: 'Catálogo del Sistema Viario · tramo auxiliar/camino de servicio',
        name: pathName ? String(pathName) : 'Camino de servicio sin nombre publicado',
        distance: catalogPath.projection.distance,
        startCoordinates: Array.isArray(catalogPath.projection.path) && catalogPath.projection.path.length
          ? utm30ToLonLat(catalogPath.projection.path[0][0], catalogPath.projection.path[0][1]) : null,
        endCoordinates: Array.isArray(catalogPath.projection.path) && catalogPath.projection.path.length
          ? utm30ToLonLat(catalogPath.projection.path[catalogPath.projection.path.length - 1][0], catalogPath.projection.path[catalogPath.projection.path.length - 1][1]) : null,
        distanceFromStart: catalogPath.projection.along,
        totalLength: catalogPath.projection.total,
        segmentCount: 1,
        continuity: 'Tramo auxiliar/camino de servicio identificado en el Catálogo del Sistema Viario; no se ha reconstruido una red completa por id_vial.',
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

function isMeaningfulPathName(value) {
  return value !== null && value !== undefined && String(value).trim() !== ''
    && !/sin nombre|sin denominaci|camino del catalogo/i.test(String(value));
}

function pathDisplayedName(pathInfo, fallbackName = '') {
  const gvaName = fallbackName || (pathInfo && pathInfo.name) || '';
  if (isMeaningfulPathName(gvaName)) return gvaName;
  const osm = pathInfo && pathInfo.osm;
  if (osm && osm.status === 'found' && osm.named && osm.name) return osm.name;
  return gvaName || 'Camino sin nombre publicado';
}

function pathStatusText(pathInfo) {
  const info = pathInfo || {};
  if (info.status !== 'found') return info.error || 'Consulta no disponible';
  return info.osm && info.osm.status === 'found'
    ? 'Camino clasificado por GVA/ICV; OSM aporta geometría complementaria dentro del umbral de proximidad.'
    : 'Camino localizado por GVA/ICV; no se ha podido añadir un contraste OSM válido.';
}

function pathOsmComparisonStatus(pathInfo) {
  const info = pathInfo || {};
  const osm = info.osm || {};
  const gvaName = String(info.name || '').trim();
  const osmName = String(osm.name || '').trim();
  if (osm.status !== 'found') return osm.error || 'OSM no disponible';
  if (!osm.named) return 'OSM sin nombre; solo aporta geometría complementaria. GVA conserva la denominación principal.';
  if (!isMeaningfulPathName(gvaName)) return 'OSM aporta nombre y geometría complementarios; GVA sigue siendo la fuente de clasificación.';
  if (normalizeStreetForCompare(gvaName) === normalizeStreetForCompare(osmName)) return 'GVA e OSM coinciden en la denominación.';
  return `Los nombres difieren (GVA: ${gvaName}; OSM: ${osmName}). Se conserva el nombre GVA.`;
}

function displayPathInfo(pathInfo, position, matchType) {
  $('pathResult').hidden = matchType !== 'path';
  if (matchType !== 'path') return;

  const info = pathInfo || { status: 'unavailable', layerTitle: 'Caminos', error: 'Sin datos de consulta.' };
  const osm = info.osm || {};
  const formatCoordinates = coordinates => Array.isArray(coordinates)
    && Number.isFinite(Number(coordinates[0])) && Number.isFinite(Number(coordinates[1]))
    ? `${Number(coordinates[1]).toFixed(7)}, ${Number(coordinates[0]).toFixed(7)}`
    : 'No disponible';
  $('pathLayerName').textContent = info.layerTitle || info.layerName || 'Caminos';
  $('pathContinuity').textContent = info.continuity || 'GVA: continuidad no verificada';
  $('pathCoordinates').textContent = position && position.coords
    ? `${position.coords.latitude.toFixed(7)}, ${position.coords.longitude.toFixed(7)}` : 'No disponible';
  $('pathStartCoordinates').textContent = formatCoordinates(info.startCoordinates);
  $('pathDistanceFromStart').textContent = Number.isFinite(info.distanceFromStart)
    ? metres(info.distanceFromStart) : 'No disponible';
  $('pathTotalLength').textContent = Number.isFinite(info.totalLength)
    ? metres(info.totalLength) : 'No disponible';
  $('pathSegmentCount').textContent = Number.isFinite(Number(info.segmentCount))
    ? String(info.segmentCount) : 'No disponible';

  $('pathOsmName').textContent = osm.status === 'found' ? osm.name : 'No identificado';
  $('pathOsmId').textContent = osm.status === 'found' ? `way/${osm.osmId}` : 'No disponible';
  $('pathOsmStart').textContent = formatCoordinates(osm.startCoordinates);
  $('pathOsmEnd').textContent = formatCoordinates(osm.endCoordinates);
  $('pathOsmDistance').textContent = Number.isFinite(osm.distanceFromStart) ? metres(osm.distanceFromStart) : 'No disponible';
  $('pathOsmLength').textContent = Number.isFinite(osm.totalLength) ? metres(osm.totalLength) : 'No disponible';
  $('pathOsmSnapDistance').textContent = Number.isFinite(osm.snapDistance) ? metres(osm.snapDistance) : 'No disponible';
  $('pathOsmSegments').textContent = osm.status === 'found' ? String(osm.segmentCount) : 'No disponible';

  $('pathOsmStatus').textContent = pathOsmComparisonStatus(info);

  $('pathResult').classList.toggle('path-found', info.status === 'found');
  $('pathResult').classList.toggle('path-unavailable', info.status === 'unavailable');
  if (info.status === 'found') {
    $('pathName').textContent = pathDisplayedName(info);
    $('pathStatus').textContent = pathStatusText(info);
  } else {
    $('pathName').textContent = 'No se ha podido identificar el camino';
    $('pathStatus').textContent = pathStatusText(info);
  }
}
function displayIntersectionInfo(items) {
  const card = $('intersectionResult'), list = $('intersectionList'), count = $('intersectionCount');
  if (!card || !list || !count) return;
  list.replaceChildren();
  card.hidden = !(items && items.length >= 2);
  if (card.hidden) return;
  count.textContent = `${items.length} viales`;
  items.forEach(item => {
    const row = document.createElement('article'); row.className = 'intersection-item';
    const heading = document.createElement('div'); heading.className = 'intersection-item-heading';
    const type = document.createElement('span'); type.className = 'intersection-kind'; type.textContent = intersectionKindLabel(item.kind);
    const name = document.createElement('strong'); name.textContent = item.name || 'Vía sin nombre publicado';
    heading.append(type, name); row.append(heading);
    if (item.code) { const code = document.createElement('div'); code.className = 'intersection-meta'; code.textContent = `Designación: ${item.code}`; row.append(code); }
    intersectionItemText(item).forEach((text, index) => {
      const line = document.createElement('div');
      line.className = index === 0 ? 'intersection-pk' : 'intersection-meta';
      line.textContent = text; row.append(line);
    });
    if (item.intersectionMethod === 'union-de-extremos-ajustada' && item.endpointGap > 0) {
      const method = document.createElement('div'); method.className = 'intersection-meta';
      method.textContent = `Unión geométrica ajustada ${item.endpointGap.toFixed(2)} m entre extremos de capa.`; row.append(method);
    }
    list.append(row);
  });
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
  badge.textContent = match.strictAccuracy ? `GPS ≤ ${state.targetAccuracyMeters} m` : `GPS > ${state.targetAccuracyMeters} m`; 
  badge.classList.toggle('warning', !match.strictAccuracy);
  $('resultNote').className = 'result-note';
  displayPathInfo(match.pathInfo, match.position, match.type);
  displayIntersectionInfo(match.intersections || []);

  if (match.type === 'road') {
    $('roadName').textContent = match.roadName;
    $('roadCodeRow').hidden = !match.roadCode;
    $('roadCode').textContent = match.roadCode || '—';
    $('pkReference').textContent = match.nearestPk && match.nearestPk.numberRaw !== undefined ? `Hito oficial de referencia: PK ${match.nearestPk.numberRaw}` : 'No se encontró un hito PK';
    renderViarioDetails('roadViarioDetails', match, 'Carretera');
    if (match.interpolated) {
      $('pkValue').textContent = formatPk(match.interpolated.km);
      $('pkMethod').textContent = match.interpolated.exactMarker
        ? `Hito oficial coincidente con el eje GPS (separación GPS–hito ${Number(match.interpolated.markerDistance).toFixed(1)} m)`
        : 'PK calculado al metro sobre el eje entre dos hitos oficiales del mismo vial';
      $('resultNote').textContent = match.interpolated.exactMarker
        ? 'La posición proyectada está a 8 m o menos de un hito PK oficial del mismo vial; se muestra la numeración publicada por el ICV, sin extrapolar más allá del tramo.'
        : 'El PK mostrado está calculado y redondeado al metro mediante interpolación geométrica sobre el eje entre dos hitos oficiales del mismo vial. No es una lectura de un receptor de carretera ni un PK certificado por el ICV. El hito oficial más próximo se indica como referencia.';
    } else if (match.nearestPk && match.nearestPk.numberRaw !== undefined) {
      $('pkValue').textContent = 'No se puede calcular';
      $('pkMethod').textContent = 'Solo se ha localizado un hito oficial de referencia';
      $('resultNote').textContent = `Hito oficial más próximo: PK ${match.nearestPk.numberRaw}. No se presenta como PK de tu posición. La app necesita dos hitos del mismo vial para interpolar el PK en el eje.`;
    } else {
      $('pkValue').textContent = 'No disponible';
      $('pkMethod').textContent = 'Carretera identificada sin un hito PK consultable próximo';
      $('resultNote').textContent = 'El eje de carretera coincide con tu posición, pero el servicio no ha devuelto un hito PK utilizable en el entorno consultado.';
    }
  } else if (match.type === 'street') {
    $('roadCodeRow').hidden = true;
    $('streetName').textContent = match.streetName || 'Calle sin nombre publicado';
    $('streetMunicipality').textContent = match.municipality || 'Municipio no disponible';
    $('streetNumber').textContent = match.number || 'No se ha identificado un portal coincidente';
    const numberSource = match.numberSource || match.portalSource || 'Fuente no disponible';
    const portalDistanceText = Number.isFinite(match.portalDistance)
      ? ` Distancia entre GPS y portal: ${match.portalDistance.toFixed(1)} m.` : '';
    const cartoComparisonText = match.cartociudadNumber && match.number && match.cartociudadNumber !== match.number
      ? ` CartoCiudad ofrece como referencia secundaria el número ${match.cartociudadNumber} a ${Number(match.cartociudadDistance).toFixed(1)} m; no sustituye al número principal del ICV.`
      : '';
    $('streetMethod').textContent = match.number
      ? `${numberSource}${portalDistanceText}`
      : (match.portalSource || 'Sin portal coincidente');
    const addressNote = match.number
      ? `Dirección identificada: ${match.municipality || 'municipio no disponible'}, ${match.streetName}, ${match.number}. Fuente del número: ${numberSource}.${portalDistanceText}${cartoComparisonText}`
      : `Calle identificada: ${match.municipality || 'municipio no disponible'}, ${match.streetName}. No se ha encontrado un número de portal coincidente. ${match.portalSource || ''}`;
    renderViarioDetails('streetViarioDetails', match, match.viarioAttributes && match.viarioAttributes.vialType ? match.viarioAttributes.vialType : 'Calle urbana');
    $('resultNote').textContent = match.catalogUrbanFallback
      ? `El Catálogo del Sistema Viario confirma una vía urbana. ${addressNote}`
      : addressNote;
  } else if (match.type === 'path') {
    $('roadCodeRow').hidden = true;
    $('pathName').textContent = pathDisplayedName(match.pathInfo || {}, match.pathName);
    renderViarioDetails('pathViarioDetails', { ...match, viarioAttributes: match.viarioAttributes || (match.pathInfo && match.pathInfo.attributes) || {} }, 'Camino');
    $('resultNote').textContent = `Camino identificado en ${match.pathSource || 'la cartografía oficial'}.`;
  } else {
    $('roadCodeRow').hidden = true;
    $('resultNote').textContent = match.note;
  }

  if (!match.strictAccuracy) {
    $('resultNote').textContent = `BAJA PRECISIÓN ACEPTADA: Android comunicó ± ${match.accuracy.toFixed(1)} metros, por encima del umbral seleccionado de ${state.targetAccuracyMeters} metros. La posición se ha utilizado porque has pulsado «Aceptar de todos modos». La búsqueda GPS continúa activa hasta conseguir una lectura mejor. ${$('resultNote').textContent}`;
    $('resultNote').classList.remove('good');
  } else {
    $('resultNote').classList.add('good');
  }
}

function viarioTextLines(match) {
  if (!match || !['road', 'path', 'street'].includes(match.type)) return [];
  const info = match.viarioAttributes || {};
  const municipality = info.municipality || match.municipality || '';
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


function pathOsmTextLines(pathInfo) {
  const info = pathInfo || {};
  const osm = info.osm || {};
  if (osm.status !== 'found') {
    return [
      `Estado OSM: ${osm.error || 'No se ha obtenido un contraste OSM.'}`,
      `Contraste entre fuentes: ${pathOsmComparisonStatus(info)}`
    ];
  }
  const coordinate = value => Array.isArray(value)
    ? `${Number(value[1]).toFixed(7)}, ${Number(value[0]).toFixed(7)}` : 'No disponible';
  return [
    `Nombre / referencia OSM: ${osm.name || 'Sin nombre'}`,
    `Identificador OSM: way/${osm.osmId || 'No disponible'}`,
    `Tipo OSM: ${osm.highwayType || 'No disponible'}`,
    `Inicio del trazado OSM: ${coordinate(osm.startCoordinates)}`,
    `Final del trazado OSM: ${coordinate(osm.endCoordinates)}`,
    `Distancia acumulada desde el inicio OSM hasta la posición: ${Number.isFinite(osm.distanceFromStart) ? metres(osm.distanceFromStart) : 'No disponible'}`,
    `Longitud del trazado OSM conectado: ${Number.isFinite(osm.totalLength) ? metres(osm.totalLength) : 'No disponible'}`,
    `Distancia GPS-eje OSM: ${Number.isFinite(osm.snapDistance) ? metres(osm.snapDistance) : 'No disponible'}`,
    `Tramos OSM conectados: ${Number.isFinite(Number(osm.segmentCount)) ? osm.segmentCount : 'No disponible'}`,
    `Contraste entre fuentes: ${pathOsmComparisonStatus(info)}`,
    `Nota geométrica OSM: ${osm.directionNote || 'El extremo inicial es geométrico, no necesariamente oficial.'}`,
    'Atribución: © OpenStreetMap contributors · Datos bajo licencia ODbL'
  ];
}
function resultAsText() {
  const p = state.currentPosition;
  if (!p) return '';
  const coords = `Fecha y hora de adquisición: ${formatAcquisitionTime(p)}\nLatitud: ${p.coords.latitude.toFixed(7)}\nLongitud: ${p.coords.longitude.toFixed(7)}\nPrecisión GPS: ± ${p.coords.accuracy.toFixed(1)} metros${p.coords.accuracy > state.targetAccuracyMeters ? ' (baja precisión aceptada manualmente)' : ` (umbral de ${state.targetAccuracyMeters} metros cumplido)`}\n${altitudeText()}`;
  const match = state.match;
  if (!match) return coords;
  let details = '';
  if (match.type === 'road') {
    const pk = match.interpolated
      ? `${formatPk(match.interpolated.km)} (${match.interpolated.exactMarker ? 'hito oficial próximo al eje GPS' : 'calculado al metro sobre el eje'})`
      : 'No calculable con los hitos disponibles';
    details = `\nCarretera: ${match.roadName}${match.roadCode ? `\nCódigo / designación: ${match.roadCode}` : ''}\nPunto kilométrico: ${pk}\nPK oficial de referencia: ${match.nearestPk ? match.nearestPk.numberRaw : 'No disponible'}`;
  } else if (match.type === 'street') {
    details = `\nLocalidad / municipio: ${match.municipality || 'No disponible'}\nCalle: ${match.streetName}\nNúmero de portal: ${match.number || 'No identificado'}\nFuente del número de portal: ${match.numberSource || match.portalSource || match.streetSource || 'No disponible'}${match.cartociudadNumber ? `\nNúmero CartoCiudad para contraste: ${match.cartociudadNumber} (${Number(match.cartociudadDistance).toFixed(1)} m)` : ''}${match.postalCode ? `\nCódigo postal: ${match.postalCode}` : ''}${match.streetCode ? `\nCódigo de vía ICV: ${match.streetCode}` : ''}`;
  } else if (match.type === 'path') {
    const pi = match.pathInfo || {};
    const start = Array.isArray(pi.startCoordinates) ? `${pi.startCoordinates[1].toFixed(7)}, ${pi.startCoordinates[0].toFixed(7)}` : 'No disponible';
    details = `\nCamino: ${pathDisplayedName(pi, match.pathName)}\nUbicación actual: ${match.position ? `${match.position.coords.latitude.toFixed(7)}, ${match.position.coords.longitude.toFixed(7)}` : 'No disponible'}\nInicio cartográfico GVA: ${start}\nDistancia acumulada desde el inicio GVA hasta la posición: ${Number.isFinite(pi.distanceFromStart) ? metres(pi.distanceFromStart) : 'No disponible'}\nLongitud del trazado conectado GVA: ${Number.isFinite(pi.totalLength) ? metres(pi.totalLength) : 'No disponible'}\nTramos cartográficos GVA agrupados: ${Number.isFinite(Number(pi.segmentCount)) ? pi.segmentCount : 'No disponible'}\nContinuidad GVA: ${pi.continuity || 'No verificada'}\nCapa: ${(pi.layerTitle || pi.layerName) || match.pathSource || 'Caminos'}\n\nCOMPLEMENTO OPENSTREETMAP\nEstado de consulta GVA/ICV: ${pathStatusText(pi)}\n${pathOsmTextLines(pi).join('\n')}`;
  } else {
    details = `\nResultado cartográfico: ${match.note || 'Sin coincidencia próxima'}`;
  }
  const intersectionText = match.intersections && match.intersections.length
    ? `\n\nINTERSECCIÓN VIARIA\n${match.intersections.map(item => `${intersectionKindLabel(item.kind)}: ${item.name}${item.code ? ` (${item.code})` : ''}\n${intersectionItemText(item).join('\n')}`).join('\n\n')}` : '';
  const viario = viarioTextLines(match).length ? `\n${viarioTextLines(match).join('\n')}` : '';
  return `${coords}${details}${intersectionText}${viario}\n\nFuentes: Institut Cartogràfic Valencià · IGN/CNIG · CartoCiudad.`;
}

function reportSections() {
  const p = state.currentPosition;
  const match = state.match;
  const accuracy = p.coords.accuracy;
  const sections = [
    { type: 'heading', text: 'ADQUISICIÓN DE LA POSICIÓN' },
    { type: 'row', text: `Fecha y hora: ${formatAcquisitionTime(p)}` },
    { type: 'row', text: `Precisión GPS: ± ${accuracy.toFixed(1)} metros` },
    { type: 'row', text: `Validación: ${accuracy <= state.targetAccuracyMeters ? `umbral de ${state.targetAccuracyMeters} m cumplido` : 'baja precisión aceptada manualmente; GPS sigue buscando una lectura mejor'}` },
    { type: 'heading', text: 'COORDENADAS GEOGRÁFICAS · WGS84' },
    { type: 'row', text: `Latitud: ${p.coords.latitude.toFixed(7)}` },
    { type: 'row', text: `Longitud: ${p.coords.longitude.toFixed(7)}` },
    { type: 'row', text: altitudeText() }
  ];
  if (match.type === 'road') {
    const pk = match.interpolated
      ? `${formatPk(match.interpolated.km)} · ${match.interpolated.exactMarker ? 'hito oficial próximo al eje GPS' : 'calculado al metro sobre el eje'}`
      : 'No calculable con los hitos disponibles';
    sections.push(
      { type: 'heading', text: 'CARRETERA · CATÁLOGO DEL SISTEMA VIARIO' },
      { type: 'row', text: `Carretera: ${match.roadName}` },
      ...(match.roadCode ? [{ type: 'row', text: `Código / designación: ${match.roadCode}` }] : []),
      { type: 'row', text: `Punto kilométrico: ${pk}` },
      { type: 'row', text: `Hito PK oficial de referencia (no equivale al PK de la posición): ${match.nearestPk ? match.nearestPk.numberRaw : 'No disponible'}` }
    );
  } else if (match.type === 'street') {
    sections.push(
      { type: 'heading', text: 'DIRECCIÓN · CALLE Y PORTAL' },
      { type: 'row', text: `Localidad / municipio: ${match.municipality || 'No disponible'}` },
      { type: 'row', text: `Calle: ${match.streetName}` },
      { type: 'row', text: `Número de portal: ${match.number || 'No identificado'}${Number.isFinite(match.portalDistance) ? ` · GPS a ${match.portalDistance.toFixed(1)} m` : ''}` },
      { type: 'row', text: `Fuente del número de portal: ${match.numberSource || match.portalSource || match.streetSource || 'No disponible'}` },
      ...(match.cartociudadNumber ? [{ type: 'row', text: `Número CartoCiudad para contraste: ${match.cartociudadNumber}${Number.isFinite(match.cartociudadDistance) ? ` · a ${match.cartociudadDistance.toFixed(1)} m` : ''}` }] : []),
      ...(match.postalCode ? [{ type: 'row', text: `Código postal: ${match.postalCode}` }] : []),
      ...(match.streetCode ? [{ type: 'row', text: `Código de vía ICV: ${match.streetCode}` }] : [])
    );
  } else if (match.type === 'path') {
    const pathInfo = match.pathInfo || {};
    sections.push(
      { type: 'heading', text: 'CAMINO · CARTOGRAFÍA ICV' },
      { type: 'row', text: `Nombre del camino: ${pathDisplayedName(pathInfo, match.pathName)}` },
      { type: 'row', text: `Ubicación actual: ${p.coords.latitude.toFixed(7)}, ${p.coords.longitude.toFixed(7)}` },
      { type: 'row', text: `Inicio cartográfico: ${Array.isArray(pathInfo.startCoordinates) ? `${pathInfo.startCoordinates[1].toFixed(7)}, ${pathInfo.startCoordinates[0].toFixed(7)}` : 'No disponible'}` },
      { type: 'row', text: `Distancia acumulada desde el inicio GVA hasta la posición: ${Number.isFinite(pathInfo.distanceFromStart) ? metres(pathInfo.distanceFromStart) : 'No disponible'}` },
      { type: 'row', text: `Longitud del trazado conectado GVA: ${Number.isFinite(pathInfo.totalLength) ? metres(pathInfo.totalLength) : 'No disponible'}` },
      { type: 'row', text: `Tramos cartográficos GVA agrupados: ${Number.isFinite(Number(pathInfo.segmentCount)) ? pathInfo.segmentCount : 'No disponible'}` },
      { type: 'row', text: `Continuidad GVA: ${pathInfo.continuity || 'No verificada'}` },
      { type: 'row', text: `Capa: ${pathInfo.layerTitle || pathInfo.layerName || match.pathSource || 'Caminos'}` },
      { type: 'row', text: `Estado de consulta GVA/ICV: ${pathStatusText(pathInfo)}` }
    );
    sections.push({ type: 'heading', text: 'COMPLEMENTO OPENSTREETMAP · NO UTILIZADO PARA CLASIFICAR LA VÍA' });
    pathOsmTextLines(pathInfo).forEach(line => sections.push({ type: 'row', text: line }));
  } else {
    sections.push({ type: 'heading', text: 'RESULTADO CARTOGRÁFICO' }, { type: 'row', text: match.note || 'Sin coincidencia próxima.' });
  }
  viarioTextLines(match).forEach(line => sections.push({ type: 'row', text: line }));
  if (match.strictAccuracy === false) sections.push({ type: 'warning', text: `ADVERTENCIA: ubicación aceptada manualmente con precisión superior a ${state.targetAccuracyMeters} m (± ${accuracy.toFixed(1)} m). Comprueba la posición antes de utilizarla como referencia técnica.` });
  if (match.intersections && match.intersections.length) {
    sections.push({ type: 'heading', text: 'INTERSECCIÓN VIARIA' });
    match.intersections.forEach(item => {
      sections.push({ type: 'row', text: `${intersectionKindLabel(item.kind)}: ${item.name}${item.code ? ` · ${item.code}` : ''}` });
      intersectionItemText(item).forEach(text => sections.push({ type: 'row', text }));
    });
  }
  if (match.type === 'road' && match.interpolated) sections.push({ type: 'note', text: 'El PK interpolado es una estimación geométrica y no un dato certificado emitido directamente por el ICV.' });
  sections.push({ type: 'footer', text: 'Fuentes: Institut Cartogràfic Valencià · IGN/CNIG MDT05 · CartoCiudad. Coordenadas WGS84.' });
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

document.querySelectorAll('input[name="targetAccuracy"]').forEach(input => input.addEventListener('change', () => {
  state.targetAccuracyMeters = Number(input.value);
  $('precisionPill').textContent = `Objetivo ≤ ${state.targetAccuracyMeters} metros`;
  if (state.bestPosition) updateAccuracy(state.bestPosition);
}));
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
function buildCatastroMapUrl(position, cadastre) {
  if (!position || !position.coords) throw new Error('No hay coordenadas GPS disponibles.');
  const lon = Number(position.coords.longitude);
  const lat = Number(position.coords.latitude);
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) throw new Error('Las coordenadas GPS no son válidas.');
  // The SEC viewer supports coordinate-based location through its coordinate
  // locator. These parameters pass the captured WGS84 point to the map page;
  // when a parcel reference is available it is included as a secondary locator.
  const url = new URL('https://www1.sedecatastro.gob.es/Cartografia/mapa.aspx');
  url.searchParams.set('buscar', 'S');
  url.searchParams.set('coordx', lon.toFixed(7));
  url.searchParams.set('coordy', lat.toFixed(7));
  url.searchParams.set('epsg', '4326');
  url.searchParams.set('zoom', '18');
  const reference = String(cadastre && (cadastre.parcelReference || cadastre.reference) || '').trim().toUpperCase();
  if (/^[A-Z0-9]{14,20}$/.test(reference)) url.searchParams.set('refcat', reference.slice(0, 14));
  return url.toString();
}

$('copyResult').addEventListener('click', () => copyText(resultAsText()));
$('captureScreenshot').addEventListener('click', captureScreenshot);
$('reloadGvaMap')?.addEventListener('click', () => {
  if (state.currentPosition) setGvaEmbeddedViewer(state.currentPosition, true);
});

$('openMaps').addEventListener('click', () => {
  if (!state.currentPosition) return;
  const lat = state.currentPosition.coords.latitude;
  const lon = state.currentPosition.coords.longitude;
  window.open(`https://www.google.com/maps?q=${lat},${lon}`, '_blank', 'noopener,noreferrer');
});


// V48: separar geometrías NTV por escala, normalizar nombres largos bilingües y ofrecer ambos sentidos de PK geométrico.
function parseSearchPkKm(value) {
  const km = numberOrNull(value);
  if (!Number.isFinite(km) || km < 0) throw new Error('Introduce un punto kilométrico válido, por ejemplo 12+350.');
  return km;
}

function pointAlongLine(coords, distanceFromStart) {
  if (!Array.isArray(coords) || coords.length < 2 || !Number.isFinite(distanceFromStart) || distanceFromStart < 0) return null;
  let travelled = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i], b = coords[i + 1];
    const length = distance(a, b);
    if (!Number.isFinite(length) || length <= 0) continue;
    if (travelled + length >= distanceFromStart) {
      const ratio = Math.max(0, Math.min(1, (distanceFromStart - travelled) / length));
      return [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio];
    }
    travelled += length;
  }
  if (Math.abs(travelled - distanceFromStart) < 0.01) return coords[coords.length - 1].slice(0, 2);
  return null;
}

function polylineLength(coords) {
  if (!Array.isArray(coords) || coords.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < coords.length - 1; i++) total += distance(coords[i], coords[i + 1]);
  return total;
}

function escapeCqlValue(value) { return String(value || '').replace(/'/g, "''").trim(); }

async function requestWfsCqlVariant(typeName, cqlFilter, maxFeatures, variant, baseUrl = CONFIG.wfsUrl) {
  const params = new URLSearchParams({
    service: 'WFS', version: variant.version, request: 'GetFeature',
    typename: typeName, cql_filter: cqlFilter
  });
  if (variant.outputFormat) params.set('outputformat', variant.outputFormat);
  if (variant.includeSrsName) params.set('srsName', 'EPSG:25830');
  if (variant.version === '2.0.0') params.set('count', String(maxFeatures));
  else params.set('maxFeatures', String(maxFeatures));
  let response, body;
  try {
    ({ response, body } = await fetchTextWithTimeout(`${baseUrl}?${params.toString()}`, {
      method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
    }, 8500, `WFS ${typeName}`));
  } catch (error) {
    if (/tiempo de espera agotado/i.test(error.message || '')) throw error;
    throw new Error('No se puede conectar con el WFS del ICV. Comprueba la conexión o un posible bloqueo CORS.');
  }
  if (!response.ok) {
    const detail = wfsExceptionText(body);
    throw new Error(`HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
  }
  const contentType = String(response.headers && response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('json') || /^[\s]*[\[{]/.test(body)) {
    let data;
    try { data = JSON.parse(body); } catch (_) { throw new Error('El WFS devolvió JSON no válido.'); }
    if (!Array.isArray(data.features)) throw new Error('La respuesta WFS no contiene una colección de entidades.');
    return data.features;
  }
  return parseGmlFeatureCollection(body, typeName);
}

async function fetchWfsCql(typeName, cqlFilter, maxFeatures = 5000, baseUrl = CONFIG.wfsUrl) {
  const variants = [
    { version: '2.0.0', outputFormat: 'application/json', includeSrsName: true },
    { version: '2.0.0', outputFormat: '', includeSrsName: true },
    { version: '2.0.0', outputFormat: 'application/json' },
    { version: '2.0.0', outputFormat: '' },
    { version: '1.1.0', outputFormat: 'application/json', includeSrsName: true },
    { version: '1.1.0', outputFormat: '', includeSrsName: true },
    { version: '1.1.0', outputFormat: 'application/json' },
    { version: '1.1.0', outputFormat: '' }
  ];
  const errors = [];
  for (const variant of variants) {
    try { return await requestWfsCqlVariant(typeName, cqlFilter, maxFeatures, variant, baseUrl); }
    catch (error) {
      errors.push(`${variant.version}${variant.outputFormat ? ' JSON' : ' GML'}: ${error.message}`);
      if (/No se puede conectar con el WFS del ICV|tiempo de espera agotado/i.test(error.message)) break;
    }
  }
  throw new Error(`No se pudo consultar ${typeName} con el filtro indicado. ${errors.join(' | ')}`);
}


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
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(property))) throw new Error('Nombre de atributo WFS no válido.');
  const ns = wfsFilterNamespace(version);
  const pattern = String(value || '').trim().replace(/!/g, '!!').replace(/%/g, '!%').replace(/_/g, '!_');
  const p = ns.prefix;
  return `<${p}:Filter xmlns:${p}="${ns.uri}"><${p}:PropertyIsLike wildCard="%" singleChar="_" escapeChar="!" matchCase="false"><${p}:${ns.propertyTag}>${escapeXmlText(property)}</${p}:${ns.propertyTag}><${p}:Literal>%${escapeXmlText(pattern)}%</${p}:Literal></${p}:PropertyIsLike></${p}:Filter>`;
}

function buildWfsEqualFilter(property, value, version) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(property))) throw new Error('Nombre de atributo WFS no válido.');
  const ns = wfsFilterNamespace(version);
  const p = ns.prefix;
  return `<${p}:Filter xmlns:${p}="${ns.uri}"><${p}:PropertyIsEqualTo matchCase="false"><${p}:${ns.propertyTag}>${escapeXmlText(property)}</${p}:${ns.propertyTag}><${p}:Literal>${escapeXmlText(value)}</${p}:Literal></${p}:PropertyIsEqualTo></${p}:Filter>`;
}

function buildWfsAndFilter(filters, version) {
  const ns = wfsFilterNamespace(version);
  const p = ns.prefix;
  const children = filters.map(filter => {
    const match = String(filter).match(/^<([A-Za-z0-9_]+):Filter[^>]*>([\s\S]*)<\/\1:Filter>$/);
    if (!match) throw new Error('Filtro WFS compuesto no válido.');
    return match[2];
  }).join('');
  return `<${p}:Filter xmlns:${p}="${ns.uri}"><${p}:And>${children}</${p}:And></${p}:Filter>`;
}

async function requestWfsFilteredVariant(typeName, filterXml, maxFeatures, variant, baseUrl = CONFIG.wfsUrl) {
  const params = new URLSearchParams({ service: 'WFS', version: variant.version, request: 'GetFeature' });
  // El catálogo de datos del ICV publica ejemplos WFS 2.0 usando `typename`
  // (singular). La especificación WFS 2.0 usa `typeNames`; probamos ambas
  // formas para adaptarnos al despliegue concreto del servidor.
  params.set(variant.typeParameter || (variant.version === '2.0.0' ? 'typeNames' : 'typeName'), typeName);
  params.set('filter', filterXml);
  if (variant.outputFormat) params.set('outputFormat', variant.outputFormat);
  if (variant.includeSrsName) params.set('srsName', 'EPSG:25830');
  params.set(variant.version === '2.0.0' ? 'count' : 'maxFeatures', String(maxFeatures));
  let response, body;
  try {
    ({ response, body } = await fetchTextWithTimeout(`${baseUrl}?${params.toString()}`, {
      method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
    }, 8500, `WFS ${typeName}`));
  } catch (error) {
    if (/tiempo de espera agotado/i.test(error.message || '')) throw error;
    throw new Error('No se puede conectar con el WFS del ICV. Comprueba Internet o un posible bloqueo CORS.');
  }
  if (!response.ok) {
    const detail = wfsExceptionText(body);
    throw new Error(`HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
  }
  const contentType = String(response.headers && response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('json') || /^[\s]*[\[{]/.test(body)) {
    let data;
    try { data = JSON.parse(body); } catch (_) { throw new Error('El WFS devolvió JSON no válido.'); }
    if (!Array.isArray(data.features)) throw new Error('La respuesta JSON no contiene una colección de entidades.');
    return data.features;
  }
  return parseGmlFeatureCollection(body, typeName);
}

async function fetchWfsFiltered(typeName, filterFactory, maxFeatures = 5000, cqlFallback = '', allowCqlFallback = true, baseUrl = CONFIG.wfsUrl) {
  const variants = [
    { version: '2.0.0', typeParameter: 'typename', outputFormat: 'application/json', includeSrsName: true },
    { version: '2.0.0', typeParameter: 'typename', outputFormat: '', includeSrsName: true },
    { version: '2.0.0', typeParameter: 'typeNames', outputFormat: 'application/json', includeSrsName: true },
    { version: '2.0.0', typeParameter: 'typeNames', outputFormat: '' , includeSrsName: true },
    { version: '1.1.0', typeParameter: 'typeName', outputFormat: 'application/json', includeSrsName: true },
    { version: '1.1.0', typeParameter: 'typeName', outputFormat: '', includeSrsName: true },
    { version: '2.0.0', typeParameter: 'typename', outputFormat: 'application/json' },
    { version: '2.0.0', typeParameter: 'typename', outputFormat: '' },
    { version: '1.1.0', typeParameter: 'typeName', outputFormat: 'application/json' },
    { version: '1.1.0', typeParameter: 'typeName', outputFormat: '' }
  ];
  const errors = [];
  let emptyResponse = false;
  for (const variant of variants) {
    try {
      const filterXml = filterFactory(variant.version);
      const features = await requestWfsFilteredVariant(typeName, filterXml, maxFeatures, variant, baseUrl);
      if (features.length) return features;
      // A valid empty FeatureCollection means this filter was accepted but
      // found no rows. Retrying six parameter/format variants only repeats
      // the same empty query; move on to the next name field instead.
      emptyResponse = true;
      break;
    } catch (error) {
      errors.push(`${variant.version}${variant.outputFormat ? ' JSON' : ' GML'}: ${error.message}`);
      if (/No se puede conectar con el WFS del ICV|tiempo de espera agotado/i.test(error.message)) break;
    }
  }
  // Algunos despliegues WFS aceptan FES pero devuelven vacío para una
  // expresión PropertyIsLike. Probamos CQL también en ese caso y en servicios
  // alternativos como CV05; no damos por definitivo el primer FeatureCollection vacío.
  if (allowCqlFallback && cqlFallback) {
    try {
      const features = await fetchWfsCql(typeName, cqlFallback, maxFeatures, baseUrl);
      if (features.length) return features;
      if (emptyResponse) return [];
    } catch (error) {
      errors.push(`CQL alternativo: ${error.message}`);
      if (emptyResponse) return [];
    }
  }
  if (emptyResponse) return [];
  throw new Error(`No se pudo consultar ${typeName} con el filtro OGC. ${errors[0] || ''}`.trim());
}

function normalizeSearchName(value) {
  return normalizeLayerText(value).replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function searchNameMatches(actual, requested) {
  const a = normalizeSearchName(actual), q = normalizeSearchName(requested);
  return Boolean(a && q && (a === q || a.includes(q) || q.includes(a)));
}

function uniqueByCoordinates(results, toleranceMeters = 5) {
  const unique = [];
  for (const item of results) {
    const xy = lonLatToUtm30(item.point[0], item.point[1]);
    if (!unique.some(existing => distance(xy, lonLatToUtm30(existing.point[0], existing.point[1])) <= toleranceMeters)) unique.push(item);
  }
  return unique;
}

function getPkPointMarkers(pkFeatures, idVial, pkFieldAliases = []) {
  const pkAliases = [...new Set(['Numero_pk', 'numero_pk', 'numero', 'pk', 'punto_kilometrico', 'pk_m', ...pkFieldAliases])];
  const markers = (pkFeatures || []).map(feature => {
    const props = feature.properties || {};
    const id = normVialId(getProperty(props, ['id_vial', 'ID_VIAL', 'idvial']));
    if (idVial && id !== normVialId(idVial)) return null;
    const xy = pointFromFeature(feature);
    const km = parseOfficialPkKm(getProperty(props, pkAliases));
    if (!xy || km === null) return null;
    return { feature, props, xy, km, id };
  }).filter(Boolean);
  // Preserve same-coordinate records when they belong to different vial IDs:
  // they may represent different road axes or carriageway series.
  const seen = new Set();
  return markers.filter(marker => {
    const key = `${marker.id}|${marker.km.toFixed(6)}|${marker.xy[0].toFixed(2)}|${marker.xy[1].toFixed(2)}`;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}

function getPkBracketFeatures(pkFeatures, idVial, targetKm) {
  const markers = getPkPointMarkers(pkFeatures, idVial);
  const exact = markers.filter(marker => Math.abs(marker.km - targetKm) <= 0.0005);
  if (exact.length) return exact.map(marker => marker.feature);
  const lower = markers.filter(marker => marker.km < targetKm).sort((a, b) => b.km - a.km)[0];
  const upper = markers.filter(marker => marker.km > targetKm).sort((a, b) => a.km - b.km)[0];
  return [lower, upper].filter(Boolean).map(marker => marker.feature);
}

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
function roadGraphComponentCount(graph) {
  const visited = new Uint8Array(graph.nodes.length);
  let components = 0;
  for (let start = 0; start < graph.nodes.length; start++) {
    if (visited[start] || !graph.nodes[start].edges.length) continue;
    components++;
    const stack = [start];
    visited[start] = 1;
    while (stack.length) {
      const current = stack.pop();
      for (const edge of graph.nodes[current].edges) {
        if (visited[edge.to]) continue;
        visited[edge.to] = 1;
        stack.push(edge.to);
      }
    }
  }
  return components;
}

function nearestRoadSnapDistance(graph, marker) {
  let best = Infinity;
  for (const edge of graph.segments || []) {
    const projection = projectPointToSegment(marker.xy, edge.aXY, edge.bXY);
    if (projection.distance < best) best = projection.distance;
  }
  return best;
}

function addMarkerSnapCandidates(graph, marker, snapLimitMeters = 1.5, maxCandidates = 8) {
  const projections = [];
  for (const roadEdge of graph.segments || []) {
    const projected = projectPointToSegment(marker.xy, roadEdge.aXY, roadEdge.bXY);
    if (projected.distance > snapLimitMeters) continue;
    projections.push({ ...projected, sourceEdge: roadEdge });
  }
  if (!projections.length) return [];
  projections.sort((a, b) => a.distance - b.distance);
  const best = projections[0].distance;
  const selected = [];
  for (const projection of projections) {
    if (projection.distance > Math.min(snapLimitMeters, best + 0.20)) continue;
    if (selected.some(item => distance(item.point, projection.point) <= 0.15)) continue;
    const sourceEdge = projection.sourceEdge;
    if (!sourceEdge) continue;
    const nodeId = graph.nodes.length;
    graph.nodes.push({ id: nodeId, xy: projection.point.slice(), edges: [] });
    const { a, b, aXY, bXY } = sourceEdge;
    const weightA = distance(projection.point, aXY), weightB = distance(projection.point, bXY);
    if (weightA > 0.001) {
      graph.nodes[nodeId].edges.push({ to: a, weight: weightA });
      graph.nodes[a].edges.push({ to: nodeId, weight: weightA });
    } else {
      graph.nodes[nodeId].edges.push({ to: a, weight: 0 });
      graph.nodes[a].edges.push({ to: nodeId, weight: 0 });
    }
    if (weightB > 0.001) {
      graph.nodes[nodeId].edges.push({ to: b, weight: weightB });
      graph.nodes[b].edges.push({ to: nodeId, weight: weightB });
    } else {
      graph.nodes[nodeId].edges.push({ to: b, weight: 0 });
      graph.nodes[b].edges.push({ to: nodeId, weight: 0 });
    }
    selected.push({ nodeId, point: projection.point, distance: projection.distance, segment: sourceEdge, t: projection.t });
    if (selected.length >= maxCandidates) break;
  }
  return selected;
}

function connectSnapCandidatesOnSharedSegments(graph, firstCandidates, secondCandidates) {
  // When two official PK markers fall on the same line segment, connecting
  // each projected node only to that segment's endpoints makes Dijkstra walk
  // to an endpoint and back, overestimating the distance between the markers.
  // Add the exact along-segment edge so the route follows the real axis.
  let connections = 0;
  for (const first of firstCandidates || []) for (const second of secondCandidates || []) {
    if (!first.segment || first.segment !== second.segment || first.nodeId === second.nodeId) continue;
    const weight = distance(first.point, second.point);
    if (!Number.isFinite(weight) || weight <= 0.001) continue;
    const hasEdge = graph.nodes[first.nodeId].edges.some(edge => edge.to === second.nodeId);
    if (hasEdge) continue;
    graph.nodes[first.nodeId].edges.push({ to: second.nodeId, weight });
    graph.nodes[second.nodeId].edges.push({ to: first.nodeId, weight });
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

function locateRoadPointAtPk(roadFeatures, pkFeatures, idVial, targetKm, pkFieldAliases = [], snapLimitMetersOverride = 2.0) {
  // El eje se reconstruye como una red de tramos. Los cortes por municipio o
  // cambio de atributos no rompen el trazado, y las intersecciones no se
  // recorren de forma arbitraria. Un hito exacto conserva su coordenada oficial.
  const graph = buildRoadAxisGraph(roadFeatures, 8.0);
  const markers = getPkPointMarkers(pkFeatures, idVial || '', pkFieldAliases);
  if (!markers.length) return [];
  const exactMarkers = markers.filter(marker => Math.abs(marker.km - targetKm) <= 0.0005);
  const lowerKmForDiagnostics = markers.filter(marker => marker.km < targetKm - 0.0005).reduce((max, marker) => Math.max(max, marker.km), -Infinity);
  const upperKmForDiagnostics = markers.filter(marker => marker.km > targetKm + 0.0005).reduce((min, marker) => Math.min(min, marker.km), Infinity);
  const lowerDiag = markers.filter(marker => marker.km === lowerKmForDiagnostics);
  const upperDiag = markers.filter(marker => marker.km === upperKmForDiagnostics);
  const graphCoordinates = graph.nodes.map(node => node.xy).filter(point => Array.isArray(point) && point.every(Number.isFinite));
  const axisBounds = graphCoordinates.length ? {
    minX: Math.min(...graphCoordinates.map(point => point[0])),
    minY: Math.min(...graphCoordinates.map(point => point[1])),
    maxX: Math.max(...graphCoordinates.map(point => point[0])),
    maxY: Math.max(...graphCoordinates.map(point => point[1]))
  } : null;
  const diagnostics = {
    graphSegments: graph.segments.length,
    graphComponents: roadGraphComponentCount(graph),
    lowerMarkerXY: lowerDiag[0] ? lowerDiag[0].xy.map(value => Number(value.toFixed(2))) : null,
    upperMarkerXY: upperDiag[0] ? upperDiag[0].xy.map(value => Number(value.toFixed(2))) : null,
    axisBounds,
    sampleAxisXY: graphCoordinates.slice(0, 3).map(point => point.map(value => Number(value.toFixed(2)))),
    lowerPk: Number.isFinite(lowerKmForDiagnostics) ? lowerKmForDiagnostics : null,
    upperPk: Number.isFinite(upperKmForDiagnostics) ? upperKmForDiagnostics : null,
    lowerSnapMeters: lowerDiag.length ? Math.min(...lowerDiag.map(marker => nearestRoadSnapDistance(graph, marker))) : null,
    upperSnapMeters: upperDiag.length ? Math.min(...upperDiag.map(marker => nearestRoadSnapDistance(graph, marker))) : null,
    snapLimitMeters: snapLimitMetersOverride,
    connectionToleranceMeters: graph.connectionTolerance,
    endpointSnapCount: graph.endpointSnapCount,
    maxEndpointSnapMeters: graph.maxEndpointSnapMeters
  };
  const snapLimitMeters = Number.isFinite(Number(snapLimitMetersOverride)) ? Math.max(0.5, Number(snapLimitMetersOverride)) : 2.0;
  const results = [];

  if (exactMarkers.length) {
    // An exact point in CatalogoViarioCV.PKs is already the official location
    // of that kilometre marker. Do not discard it merely because RedCarreteras
    // is fragmented, absent from the returned corridor or offset by >2 m.
    // The line layer is retained as a contrast, not as a prerequisite.
    for (const marker of exactMarkers) {
      const snaps = graph.segments.length
        ? addMarkerSnapCandidates(graph, marker, snapLimitMeters, 8)
        : [];
      const nearestSnap = snaps.sort((a, b) => a.distance - b.distance)[0] || null;
      results.push({
        point: utm30ToLonLat(marker.xy[0], marker.xy[1]),
        xy: marker.xy.slice(),
        method: `Hito oficial exacto ${formatPk(marker.km)} de CatalogoViarioCV.PKs; coordenada original del punto publicado por el ICV${nearestSnap ? ` (separación al eje ${nearestSnap.distance.toFixed(2)} m)` : ' (eje no disponible para contraste)'}`,
        axisErrorMeters: nearestSnap ? nearestSnap.distance : null,
        axisId: marker.id || ''
      });
    }
  } else {
    if (!graph.segments.length) { const empty = []; empty.diagnostics = diagnostics; return empty; }
    // Se evalúan todos los posibles hitos inferior/superior. Elegir solo el
    // PK inmediatamente anterior/siguiente antes de consultar la geometría
    // podía descartar una pareja válida de otra calzada o serie de hitos.
    const lowerKm = markers.filter(marker => marker.km < targetKm - 0.0005).reduce((max, marker) => Math.max(max, marker.km), -Infinity);
    const upperKm = markers.filter(marker => marker.km > targetKm + 0.0005).reduce((min, marker) => Math.min(min, marker.km), Infinity);
    if (!Number.isFinite(lowerKm) || !Number.isFinite(upperKm) || upperKm <= lowerKm) { const empty = []; empty.diagnostics = diagnostics; return empty; }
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
  unique.diagnostics = diagnostics;
  return unique;
}

function normalizeRoadDesignation(value) {
  return normalizeSearchName(value).replace(/\s+/g, '');
}

function extractRoadDesignationCodes(value) {
  const raw = String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const codes = [];
  const pattern = /(?:^|[^A-Z0-9])([A-Z]{1,5})[\s._/-]*0*(\d{1,5}[A-Z]?)(?=$|[^A-Z0-9])/g;
  let match;
  while ((match = pattern.exec(raw))) codes.push(`${match[1]}${match[2]}`);
  // Compact notations such as CV70 have no separator boundary before the number.
  if (!codes.length) {
    const compact = raw.replace(/[^A-Z0-9]/g, '');
    const compactMatch = compact.match(/^([A-Z]{1,5})0*(\d{1,5}[A-Z]?)$/);
    if (compactMatch) codes.push(`${compactMatch[1]}${compactMatch[2]}`);
  }
  return [...new Set(codes)];
}

function roadDesignationMatches(actual, requested) {
  const actualKey = normalizeRoadDesignation(actual);
  const requestedKey = normalizeRoadDesignation(requested);
  if (!actualKey || !requestedKey) return false;
  if (actualKey === requestedKey) return true;
  const wantedCodes = extractRoadDesignationCodes(requested);
  if (!wantedCodes.length) return false;
  const actualCodes = extractRoadDesignationCodes(actual);
  return wantedCodes.some(code => actualCodes.includes(code));
}

function roadPkNameFieldCandidates(schemaFields = []) {
  const preferred = ['Carretera', 'car_placa'];
  const candidates = schemaFields.filter(field =>
    /carretera|placa|codigo.*(?:car|via)|codi.*(?:car|via)|nombre.*(?:car|via)|name.*road/i.test(String(field))
  );
  return [...new Set([...preferred, ...candidates])];
}

function roadPkNumberFieldCandidates(schemaFields = []) {
  const normalized = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const preferred = schemaFields.filter(field => normalized(field) === 'numeropk');
  const safeCandidates = schemaFields.filter(field => {
    const key = normalized(field);
    // id_pk identifica el registro del hito; no expresa su kilometraje.
    if (!key || /^(id|objectid|globalid|fid|vialid|idpk|pkid)$/.test(key)) return false;
    return /(?:numero|num|punto|point|kilomet|metre|meter).*pk|pk.*(?:numero|num|metro|metre|meter)/i.test(String(field));
  });
  return [...new Set([...preferred, 'Numero_pk', ...safeCandidates])];
}

async function discoverRoadPkSchema() {
  if (state.roadPkSchema) return state.roadPkSchema;
  const variants = [
    { version: '2.0.0', parameter: 'typename' },
    { version: '2.0.0', parameter: 'typeNames' },
    { version: '1.1.0', parameter: 'typeName' }
  ];
  let schemaFields = [];
  for (const variant of variants) {
    try {
      const params = new URLSearchParams({ service: 'WFS', version: variant.version, request: 'DescribeFeatureType' });
      params.set(variant.parameter, 'CatalogoViarioCV.PKs');
      const { response, body: xmlText } = await fetchTextWithTimeout(`${CONFIG.wfsUrl}?${params.toString()}`, {
        method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
      }, 5000, 'Esquema de PK del ICV');
      if (!response.ok) continue;
      const xml = new DOMParser().parseFromString(xmlText, 'application/xml');
      if (xml.querySelector('parsererror')) continue;
      schemaFields = [...new Set(Array.from(xml.getElementsByTagNameNS('*', 'element'))
        .map(node => String(node.getAttribute('name') || '').trim()).filter(Boolean))];
      if (schemaFields.length) break;
    } catch (_) { /* Se aplican los nombres oficiales documentados como respaldo. */ }
  }
  const nameFields = roadPkNameFieldCandidates(schemaFields);
  const pkFields = roadPkNumberFieldCandidates(schemaFields);
  state.roadPkSchema = { schemaFields, nameFields, pkFields };
  return state.roadPkSchema;
}

function roadPkSearchPatterns(requested) {
  const text = String(requested || '').trim();
  const patterns = [{ kind: 'literal', value: text }];
  const codes = extractRoadDesignationCodes(text);
  for (const code of codes) {
    const match = code.match(/^([A-Z]{1,5})(\d{1,5}[A-Z]?)$/);
    if (match) patterns.push({ kind: 'wildcard', value: `${match[1]}%${match[2]}` });
  }
  return patterns.filter((item, index, list) => list.findIndex(other => other.kind === item.kind && other.value === item.value) === index);
}

function buildWfsLikePatternFilter(property, pattern, version) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(property))) throw new Error('Nombre de atributo WFS no válido.');
  const ns = wfsFilterNamespace(version);
  const p = ns.prefix;
  // `pattern` is constructed internally from a validated road code; percent signs
  // are intentional WFS wildcards that tolerate hyphen/space formatting variants.
  const safePattern = String(pattern || '').toUpperCase().replace(/!/g, '!!').replace(/_/g, '!_');
  return `<${p}:Filter xmlns:${p}=\"${ns.uri}\"><${p}:PropertyIsLike wildCard=\"%\" singleChar=\"_\" escapeChar=\"!\" matchCase=\"false\"><${p}:${ns.propertyTag}>${escapeXmlText(property)}</${p}:${ns.propertyTag}><${p}:Literal>%${escapeXmlText(safePattern)}%</${p}:Literal></${p}:PropertyIsLike></${p}:Filter>`;
}

async function fetchRoadPkFeaturesByField(field, requested, maxFeatures = 10000, diagnostics = []) {
  const found = [];
  for (const pattern of roadPkSearchPatterns(requested)) {
    const filterValue = pattern.value;
    const filterFactory = version => pattern.kind === 'wildcard'
      ? buildWfsLikePatternFilter(field, filterValue, version)
      : buildWfsLikeFilter(field, filterValue, version);
    const cqlPattern = pattern.kind === 'wildcard'
      ? `%${filterValue}%`
      : `%${escapeCqlValue(filterValue)}%`;
    const cqlFallback = `${field} ILIKE '${cqlPattern}'`;
    try {
      let rows = await fetchWfsFiltered('CatalogoViarioCV.PKs', filterFactory, maxFeatures, cqlFallback, true);
      // A server can accept an OGC filter but return an empty collection for a
      // formatting variant. Retry that same criterion as CQL before rejecting it.
      if (!rows.length) {
        try { rows = await fetchWfsCql('CatalogoViarioCV.PKs', cqlFallback, maxFeatures); }
        catch (error) { diagnostics.push(`${field} (${filterValue} · CQL): ${error.message || String(error)}`); }
      }
      found.push(...rows);
    } catch (error) {
      diagnostics.push(`${field} (${filterValue}): ${error.message || String(error)}`);
      // Continue with the alternate notation (for example CV-70 -> CV%70).
    }
  }
  return uniqueFeaturesByGeometry(found);
}

function roadPkFeatureMatchesName(feature, requested, schemaFields = []) {
  const props = feature && feature.properties || {};
  const preferred = ['Carretera', 'car_placa', 'placa', 'nombre', 'name', 'codigo_carretera', 'codi_carretera'];
  const dynamic = [...schemaFields, ...Object.keys(props)].filter(key =>
    /carretera|placa|codigo.*(?:car|via)|codi.*(?:car|via)|nombre.*(?:car|via)|name.*road/i.test(String(key))
  );
  const aliases = new Set([...preferred, ...dynamic].map(normalizedKey));
  const values = Object.entries(props)
    .filter(([key, value]) => aliases.has(normalizedKey(key))
      && value !== null && value !== undefined && String(value).trim())
    .map(([, value]) => String(value));
  return values.some(value => roadDesignationMatches(value, requested));
}

// A road-PK search can be started accidentally with a Camino/Camí name because
// the road tab is selected by default. Keep the official PK lookup first (this
// preserves Camino del Dos when the ICV actually publishes PK markers for it),
// but allow an explicit path name to fall through to the dedicated path engine
// when CatalogoViarioCV.PKs has no matching records.
function isExplicitPathName(value) {
  const normalized = normalizeSearchName(value);
  return /^(?:camino|cami|camin|senda|sendero|pista|assagador|azagador|vereda|carrerada|via pecuaria)\b/.test(normalized);
}


function uniqueFeaturesByGeometry(features) {
  const seen = new Set();
  const result = [];
  for (const feature of features || []) {
    const props = feature && feature.properties || {};
    const id = String(feature && (feature.id || feature.fid) || '');
    const vialId = normVialId(getProperty(props, ['id_vial', 'ID_VIAL', 'idvial']));
    const geometryKey = JSON.stringify(feature && feature.geometry || {});
    const key = `${id}|${vialId}|${geometryKey}`;
    if (!seen.has(key)) { seen.add(key); result.push(feature); }
  }
  return result;
}

function bboxAroundPointFeatures(features, paddingMeters = 1800) {
  const coords = (features || []).map(pointFromFeature).filter(Boolean);
  if (!coords.length) return null;
  return {
    minX: Math.min(...coords.map(point => point[0])) - paddingMeters,
    minY: Math.min(...coords.map(point => point[1])) - paddingMeters,
    maxX: Math.max(...coords.map(point => point[0])) + paddingMeters,
    maxY: Math.max(...coords.map(point => point[1])) + paddingMeters
  };
}

function featureDistanceToAnyPoint(feature, points) {
  const parts = geometryLineParts(feature && feature.geometry)
    .map(part => (part || []).map(featureXY).filter(Boolean))
    .filter(part => part.length >= 2);
  if (!parts.length) return Infinity;
  let best = Infinity;
  for (const point of points || []) {
    if (!Array.isArray(point) || point.length < 2) continue;
    for (const part of parts) {
      const projection = projectOnLine(point, part);
      if (projection && projection.distance < best) best = projection.distance;
    }
  }
  return best;
}

function keepFeaturesNearPkMarkers(features, markers, maximumDistanceMeters) {
  const points = (markers || []).map(marker => marker.xy || pointFromFeature(marker.feature)).filter(Boolean);
  const accepted = [], rejected = [];
  for (const feature of features || []) {
    const nearest = featureDistanceToAnyPoint(feature, points);
    if (nearest <= maximumDistanceMeters) accepted.push(feature);
    else rejected.push({ feature, nearestDistance: nearest });
  }
  return { accepted, rejected };
}

function roadFeatureMatchesRoute(feature, requested, routeGroup, routeIds) {
  const props = feature && feature.properties || {};
  const id = normVialId(getProperty(props, ['id_vial', 'ID_VIAL', 'idvial']));
  if (id && routeIds.has(id)) return true;
  const designationKeys = new Set([
    'nombre', 'nom_actual_catvias', 'nom_ant_catvias', 'carretera', 'name',
    'car_placa', 'placa', 'codigo_carretera', 'clau', 'codi_carretera', 'cod_carretera', 'clave_carretera'
  ]);
  const actualValues = Object.entries(props)
    .filter(([key, value]) => designationKeys.has(String(key).toLowerCase())
      && value !== null && value !== undefined && String(value).trim())
    .map(([, value]) => String(value));
  const wantedNames = [requested, routeGroup.name, routeGroup.plate].filter(Boolean).map(String);
  // Match the exact road code as a bounded token, allowing the catalogue label
  // to contain extra descriptive text. CV-70 must not match CV-700 or CV-70A.
  return actualValues.some(actual =>
    wantedNames.some(wanted => roadDesignationMatches(actual, wanted))
  );
}

const CARTOCIUDAD_GEOCODER_BASE = 'https://www.cartociudad.es/geocoder/api/geocoder';

function cartoCiudadItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['candidates', 'results', 'result', 'data', 'items']) {
    if (Array.isArray(payload[key])) return payload[key];
    if (payload[key] && typeof payload[key] === 'object') {
      const nested = cartoCiudadItems(payload[key]);
      if (nested.length) return nested;
    }
  }
  return [];
}

function cartoCiudadCandidateType(candidate) {
  const type = String(candidate && (candidate.type || candidate.entityType || candidate.tipo) || '').toLowerCase();
  if (type === 'carretera') return 'carreteras';
  return type;
}

function cartoCiudadCandidateLabel(candidate) {
  return String(candidate && (candidate.address || candidate.name || candidate.nombre || candidate.label || candidate.vial) || '').trim();
}

function cartoCiudadCandidateName(candidate) {
  const label = cartoCiudadCandidateLabel(candidate);
  return label.split(/\s*,\s*/)[0].replace(/\s+\([^)]*\)\s*$/, '').trim();
}

function cartoCiudadPathCandidateMatches(candidate, requestedName) {
  const type = cartoCiudadCandidateType(candidate);
  if (!['carreteras', 'callejero'].includes(type)) return false;
  const labels = [cartoCiudadCandidateName(candidate), candidate && candidate.name, candidate && candidate.nombre]
    .filter(Boolean).map(String);
  return labels.some(label => osmNameMatchesRequested(label, requestedName));
}

function cartoCiudadRoadCandidateMatches(candidate, requestedName) {
  if (cartoCiudadCandidateType(candidate) !== 'carreteras') return false;
  const labels = [cartoCiudadCandidateLabel(candidate), candidate && candidate.name, candidate && candidate.nombre]
    .filter(Boolean).map(String);
  return labels.some(label => roadDesignationMatches(label, requestedName));
}

function cartoCiudadWktGeometry(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  const parseLine = body => body.split(',').map(pair => pair.trim().split(/\s+/).slice(0, 2).map(Number))
    .filter(pair => pair.length === 2 && pair.every(Number.isFinite));
  const multi = text.match(/^MULTILINESTRING\s*(?:Z\s*)?\((.*)\)$/i);
  if (multi) {
    const parts = [...multi[1].matchAll(/\(([^()]*)\)/g)].map(match => parseLine(match[1])).filter(line => line.length >= 2);
    return parts.length ? { type: 'MultiLineString', coordinates: parts } : null;
  }
  const line = text.match(/^LINESTRING\s*(?:Z\s*)?\((.*)\)$/i);
  if (line) {
    const coordinates = parseLine(line[1]);
    return coordinates.length >= 2 ? { type: 'LineString', coordinates } : null;
  }
  return null;
}

function cartoCiudadGeoJsonFeatures(payload, candidate = {}) {
  const output = [];
  const visit = (value, depth = 0) => {
    if (!value || depth > 5) return;
    if (Array.isArray(value)) { value.forEach(item => visit(item, depth + 1)); return; }
    if (typeof value !== 'object') return;
    if (value.type === 'FeatureCollection' && Array.isArray(value.features)) {
      value.features.forEach(feature => visit(feature, depth + 1));
      return;
    }
    if (value.type === 'Feature' && value.geometry) {
      output.push({
        ...value,
        properties: { ...(candidate || {}), ...(value.properties || {}), cartociudadAddress: cartoCiudadCandidateLabel(candidate) }
      });
      return;
    }
    let geometry = value.geometry && typeof value.geometry === 'object' ? value.geometry : null;
    if (!geometry && value.geom && typeof value.geom === 'object') geometry = value.geom;
    if (!geometry && typeof value.geom === 'string') {
      try { const parsed = JSON.parse(value.geom); if (parsed && parsed.type) geometry = parsed; }
      catch (_) { geometry = cartoCiudadWktGeometry(value.geom); }
    }
    if (geometry && geometry.type) {
      output.push({ type: 'Feature', properties: { ...(candidate || {}), ...(value.properties || value.attributes || {}), cartociudadAddress: cartoCiudadCandidateLabel(candidate) }, geometry });
      return;
    }
    for (const key of ['features', 'feature', 'geojson', 'geometryResult', 'data', 'result', 'results']) {
      if (value[key] !== undefined) visit(value[key], depth + 1);
    }
  };
  visit(payload);
  const seen = new Set();
  return output.filter(feature => {
    if (!geometryLineParts(feature.geometry).length) return false;
    const key = JSON.stringify(feature.geometry);
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}

function fetchCartoCiudadJsonp(resource, params, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const callbackName = `__localizadorCvCarto_${Date.now()}_${Math.floor(Math.random() * 1000000)}`;
    const script = document.createElement('script');
    const signal = state.searchAbortController && state.searchAbortController.signal;
    let completed = false;
    let timer = null;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      script.onerror = null;
      if (script.parentNode) script.parentNode.removeChild(script);
      try { delete window[callbackName]; } catch (_) { window[callbackName] = undefined; }
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const finish = (error, value) => {
      if (completed) return;
      completed = true;
      cleanup();
      if (error) reject(error); else resolve(value);
    };
    const onAbort = () => finish(new Error('La búsqueda se ha detenido al alcanzar su límite de tiempo.'));
    if (signal && signal.aborted) { finish(new Error('La búsqueda se ha detenido al alcanzar su límite de tiempo.')); return; }
    window[callbackName] = payload => finish(null, payload);
    script.async = true;
    script.onerror = () => finish(new Error(`CartoCiudad ${resource}: fallo al cargar el recurso JSONP.`));
    const query = new URLSearchParams(params);
    query.set('callback', callbackName);
    script.src = `${CARTOCIUDAD_GEOCODER_BASE}/${resource}Jsonp?${query.toString()}`;
    timer = setTimeout(() => finish(new Error(`CartoCiudad ${resource}: tiempo de espera agotado (${Math.round(timeoutMs / 1000)} s).`)), timeoutMs);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    document.head.appendChild(script);
  });
}

async function fetchCartoCiudadCandidates(query, limit = 33, extraParams = {}) {
  const normalizedQuery = String(query || '').trim();
  const cacheKey = `${normalizedQuery.toLocaleLowerCase('es')}|${limit}|${new URLSearchParams(extraParams).toString()}`;
  if (state.cartoCiudadCandidateCache.has(cacheKey)) return state.cartoCiudadCandidateCache.get(cacheKey);
  const promise = (async () => {
    const params = new URLSearchParams({ q: normalizedQuery, limit: String(limit), countrycode: 'es', ...extraParams });
    let data = null;
    try {
      data = await fetchCartoCiudadJsonp('candidates', params, 10000);
    } catch (jsonpError) {
      try {
        const result = await fetchJsonWithTimeout(
          `${CARTOCIUDAD_GEOCODER_BASE}/candidates?${params.toString()}`,
          { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store' },
          12000, 'Geocoder CartoCiudad'
        );
        if (!result.response.ok) throw new Error(`CartoCiudad candidates HTTP ${result.response.status}`);
        data = result.data;
      } catch (restError) {
        throw new Error(`${jsonpError.message || jsonpError}; REST: ${restError.message || restError}`);
      }
    }
    const items = cartoCiudadItems(data);
    if (!items.length && data && typeof data === 'object' && Object.keys(data).length) {
      throw new Error('CartoCiudad no devolvió una lista de candidatos reconocible.');
    }
    return items;
  })();
  state.cartoCiudadCandidateCache.set(cacheKey, promise);
  try { return await promise; }
  catch (error) { state.cartoCiudadCandidateCache.delete(cacheKey); throw error; }
}

async function fetchCartoCiudadFeatureGeometry(candidate) {
  const id = String(candidate && candidate.id || '').trim();
  const type = cartoCiudadCandidateType(candidate);
  if (!id || !['carreteras', 'callejero'].includes(type)) return [];
  const params = new URLSearchParams({ id, type, outputformat: 'geojson' });
  let data = null;
  try {
    data = await fetchCartoCiudadJsonp('find', params, 12000);
  } catch (jsonpError) {
    try {
      const result = await fetchJsonWithTimeout(
        `${CARTOCIUDAD_GEOCODER_BASE}/find?${params.toString()}`,
        { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store' },
        14000, 'Geometría CartoCiudad'
      );
      if (!result.response.ok) throw new Error(`CartoCiudad find HTTP ${result.response.status}`);
      data = result.data;
    } catch (restError) {
      throw new Error(`${jsonpError.message || jsonpError}; REST: ${restError.message || restError}`);
    }
  }
  return cartoCiudadGeoJsonFeatures(data, candidate);
}

function cartoCiudadMunicipality(candidate) {
  const name = String(candidate && (candidate.muni || candidate.municipio) || '').trim();
  const province = String(candidate && (candidate.province || candidate.provincia) || '').trim();
  return name ? { name, province, source: 'CartoCiudad IGN-CNIG' } : null;
}


function cartoCiudadPortalVariants(targetKm, pkText = '') {
  const totalMeters = Math.round(Number(targetKm) * 1000);
  const kilometres = Math.floor(totalMeters / 1000);
  const metres = Math.abs(totalMeters % 1000);
  const compactKm = Number(Number(targetKm).toFixed(3)).toString();
  return [...new Set([
    compactKm,
    Number(targetKm).toFixed(3),
    `${kilometres}+${String(metres).padStart(3, '0')}`,
    String(pkText || '').trim(),
    String(totalMeters)
  ].filter(Boolean))];
}

async function fetchCartoCiudadFind(params, timeoutMs = 10000, label = 'CartoCiudad find') {
  let data = null;
  try {
    data = await fetchCartoCiudadJsonp('find', params, timeoutMs);
  } catch (jsonpError) {
    try {
      const result = await fetchJsonWithTimeout(
        `${CARTOCIUDAD_GEOCODER_BASE}/find?${params.toString()}`,
        { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store' },
        timeoutMs, label
      );
      if (!result.response.ok) throw new Error(`HTTP ${result.response.status}`);
      data = result.data;
    } catch (restError) {
      throw new Error(`${jsonpError.message || jsonpError}; REST: ${restError.message || restError}`);
    }
  }
  return data;
}

async function searchRoadPkCartoCiudadPortal(requested, pkText, targetKm, bracketMarkers) {
  // CartoCiudad documents `find?id=<road-id>&type=carreteras&portal=<PK>`.
  // Keep the search narrow: exact interurban road candidates only, then try
  // the common decimal and kilometre+metre spellings in parallel.
  const candidates = await fetchCartoCiudadCandidates(requested, 33, {
    no_process: 'municipio,poblacion,callejero,portal,toponimo'
  });
  const roads = candidates.filter(candidate => cartoCiudadRoadCandidateMatches(candidate, requested)).slice(0, 2);
  if (!roads.length) throw new Error(`CartoCiudad no ha devuelto un vial interurbano exacto para «${requested}».`);
  const portalValues = cartoCiudadPortalVariants(targetKm, pkText).slice(0, 4);
  const markerXYs = bracketMarkers.map(marker => marker.xy).filter(Boolean);
  const results = [];
  const errors = [];
  for (const road of roads) {
    if (!road.id) continue;
    throwIfManualSearchAborted();
    const attempts = await Promise.all(portalValues.map(async portal => {
      const params = new URLSearchParams({
        id: String(road.id), type: 'carreteras', portal,
        outputformat: 'geojson'
      });
      try {
        const payload = await fetchCartoCiudadFind(params, 6500, 'PK CartoCiudad');
        let point = cartoCiudadPointFromPayload(payload);
        if (!point) {
          const parsed = cartoCiudadGeoJsonFeatures(payload, road);
          const pointFeature = parsed.find(feature => feature.geometry && String(feature.geometry.type).toLowerCase() === 'point');
          if (pointFeature) point = pointFeature.geometry.coordinates.slice(0, 2).map(Number);
        }
        if (!point || !point.every(Number.isFinite) || Math.abs(point[0]) > 180 || Math.abs(point[1]) > 90) {
          throw new Error('CartoCiudad no devolvió coordenadas lat/lng ni geometría Point.');
        }
        const xy = lonLatToUtm30(point[0], point[1]);
        const markerDistances = markerXYs.map(markerXY => distance(xy, markerXY));
        // Both neighbouring ICV markers must support the same route and PK.
        if (markerDistances.length >= 2 && markerDistances.some(value => value > 1800)) {
          throw new Error(`El punto devuelto está fuera del intervalo de los hitos ICV (${markerDistances.map(value => value.toFixed(0)).join(' / ')} m).`);
        }
        const municipality = cartoCiudadMunicipality(road);
        return {
          point,
          method: `PK ${formatPk(targetKm)} geocodificado por CartoCiudad IGN-CNIG mediante el parámetro portal de la carretera, contrastado con los hitos consecutivos del ICV. No es una interpolación del eje RedCarreteras.`,
          name: requested, pk: targetKm, type: 'road',
          source: 'IGN-CNIG · CartoCiudad · carretera + punto kilométrico',
          layerName: 'CartoCiudad.geocoder/find (carreteras + portal)',
          municipality: municipality ? [municipality.name, municipality.province].filter(Boolean).join(' · ') : '',
          municipalityData: municipality,
          vialIds: [...new Set(bracketMarkers.map(marker => marker.id).filter(Boolean))],
          cartoCiudadRoadId: road.id,
          cartoCiudadPortal: portal,
          markerCheckDistances: markerDistances
        };
      } catch (error) {
        errors.push(`${cartoCiudadCandidateLabel(road)} portal ${portal}: ${error.message || String(error)}`);
        return null;
      }
    }));
    results.push(...attempts.filter(Boolean));
    if (results.length) break;
  }
  const unique = uniqueByCoordinates(results, 2);
  if (!unique.length) throw new Error(`CartoCiudad no ha podido resolver el PK ${formatPk(targetKm)} con los viales candidatos. ${errors.slice(-4).join(' | ')}`);
  return unique;
}

function cartoCiudadPointFromPayload(payload) {
  const parsePointWkt = value => {
    const match = String(value || '').trim().match(/^POINT\s*(?:Z\s*)?\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)(?:\s+-?\d+(?:\.\d+)?)?\s*\)$/i);
    if (!match) return null;
    const point = [Number(match[1]), Number(match[2])];
    return point.every(Number.isFinite) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90 ? point : null;
  };
  const visit = value => {
    if (!value) return null;
    if (Array.isArray(value)) {
      for (const item of value) { const result = visit(item); if (result) return result; }
      return null;
    }
    if (typeof value !== 'object') return parsePointWkt(value);
    if (value.type === 'FeatureCollection' && Array.isArray(value.features)) return visit(value.features);
    if (value.type === 'Feature' && value.geometry) return visit(value.geometry);
    if (String(value.type || '').toLowerCase() === 'point' && Array.isArray(value.coordinates)) {
      const point = [Number(value.coordinates[0]), Number(value.coordinates[1])];
      if (point.every(Number.isFinite) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90) return point;
    }
    // CartoCiudad's documented JSON response also exposes coordinates as
    // separate numeric fields, even when outputformat=geojson is not honoured.
    const rawLng = value.lng ?? value.lon ?? value.longitude;
    const rawLat = value.lat ?? value.latitude;
    const lng = rawLng === null || rawLng === undefined || rawLng === '' ? NaN : Number(rawLng);
    const lat = rawLat === null || rawLat === undefined || rawLat === '' ? NaN : Number(rawLat);
    if (Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90) return [lng, lat];
    if (value.geometry) { const result = visit(value.geometry); if (result) return result; }
    if (value.geom && typeof value.geom === 'object') { const result = visit(value.geom); if (result) return result; }
    if (typeof value.geom === 'string') {
      const wktPoint = parsePointWkt(value.geom);
      if (wktPoint) return wktPoint;
      try { const parsed = JSON.parse(value.geom); const jsonPoint = visit(parsed); if (jsonPoint) return jsonPoint; } catch (_) { /* no es GeoJSON */ }
    }
    for (const key of ['features', 'feature', 'geojson', 'data', 'result', 'results']) {
      if (value[key] !== undefined) { const result = visit(value[key]); if (result) return result; }
    }
    return null;
  };
  return visit(payload);
}

async function searchRoadPkExactCartoCiudad(requested, pkText, targetKm, bracketMarkers) {
  state.lastCartoCiudadPortalError = '';
  try {
    const direct = await searchRoadPkCartoCiudadPortal(requested, pkText, targetKm, bracketMarkers);
    if (direct.length) return direct;
  } catch (portalError) {
    // Try the PK index below as a fallback; expose the portal error only if
    // both documented CartoCiudad lookup strategies fail.
    state.lastCartoCiudadPortalError = portalError.message || String(portalError);
  }
  const queryVariants = [...new Set([
    `${requested} ${formatPk(targetKm)}`,
    `${requested} PK ${formatPk(targetKm)}`,
    `${requested} ${String(pkText || '').trim()}`
  ])];
  const candidateLists = await Promise.all(queryVariants.map(async query => {
    try { return await fetchCartoCiudadCandidates(query, 33); }
    catch (_) { return []; }
  }));
  const matching = [];
  const seen = new Set();
  for (const candidate of candidateLists.flat()) {
    if (String(candidate.type || '').toLowerCase() !== 'portal') continue;
    const label = cartoCiudadCandidateLabel(candidate);
    if (!roadDesignationMatches(label, requested)) continue;
    const rawPk = candidate.portalNumber ?? candidate.portalnumber ?? candidate.numero ?? candidate.number;
    let candidateKm = null;
    try { candidateKm = parseSearchPkKm(rawPk); } catch (_) { candidateKm = null; }
    if (!Number.isFinite(candidateKm) || Math.abs(candidateKm - targetKm) > 0.0005) continue;
    const key = `${candidate.id || ''}|${label}|${candidateKm}`;
    if (!seen.has(key)) { seen.add(key); matching.push(candidate); }
  }
  if (!matching.length) {
    const portalError = String(state.lastCartoCiudadPortalError || '').trim();
    throw new Error(`CartoCiudad no ha devuelto candidatos de punto kilométrico exactos.${portalError ? ` Consulta directa por carretera: ${portalError}` : ''}`);
  }
  const results = [];
  const fallbackErrors = [];
  let rejectedByMarker = false;
  for (const candidate of matching.slice(0, 6)) {
    let point = null;
    const lng = Number(candidate.lng ?? candidate.lon ?? candidate.longitude);
    const lat = Number(candidate.lat ?? candidate.latitude);
    if (Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90) point = [lng, lat];
    if (!point && candidate.id) {
      try {
        const params = new URLSearchParams({ id: String(candidate.id), type: 'portal', outputformat: 'geojson' });
        const { response, data } = await fetchJsonWithTimeout(
          `${CARTOCIUDAD_GEOCODER_BASE}/find?${params.toString()}`,
          { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store' },
          10000, 'Punto kilométrico CartoCiudad'
        );
        if (response.ok) point = cartoCiudadPointFromPayload(data);
      } catch (_) { /* no se inventa el punto si candidates no publica coordenadas */ }
    }
    if (!point) continue;
    const xy = lonLatToUtm30(point[0], point[1]);
    const markerXYs = bracketMarkers.map(marker => marker.xy).filter(Boolean);
    // The returned portal must lie in the vicinity of the two consecutive
    // official ICV markers; this excludes same-number PKs on another road.
    if (markerXYs.length >= 2 && markerXYs.some(markerXY => distance(xy, markerXY) > 2200)) { rejectedByMarker = true; continue; }
    const municipality = cartoCiudadMunicipality(candidate);
    results.push({
      point,
      method: `Punto kilométrico ${formatPk(targetKm)} recuperado directamente del geocoder CartoCiudad IGN-CNIG y contrastado con los hitos consecutivos ICV. No procede del eje RedCarreteras.`,
      name: requested, pk: targetKm, type: 'road',
      source: 'IGN-CNIG · CartoCiudad · punto kilométrico',
      layerName: 'CartoCiudad.geocoder/candidates (portal)',
      municipality: municipality ? [municipality.name, municipality.province].filter(Boolean).join(' · ') : '',
      municipalityData: municipality,
      vialIds: [...new Set(bracketMarkers.map(marker => marker.id).filter(Boolean))]
    });
  }
  const unique = uniqueByCoordinates(results, 2);
  if (!unique.length) {
    const reason = rejectedByMarker
      ? 'Los puntos devueltos no están entre los dos hitos ICV consecutivos.'
      : 'CartoCiudad no ha proporcionado coordenadas para los candidatos de PK.';
    throw new Error(`${reason} ${fallbackErrors.slice(-3).join(' | ')}`.trim());
  }
  return unique;
}

async function searchRoadAxisCartoCiudad(requested, bracketMarkers, targetKm, pkFields) {
  const candidates = await fetchCartoCiudadCandidates(requested, 33);
  const matching = candidates.filter(candidate => cartoCiudadRoadCandidateMatches(candidate, requested)).slice(0, 8);
  if (!matching.length) throw new Error(`CartoCiudad no ofrece una geometría interurbana para «${requested}».`);
  const fetched = await mapWithConcurrency(matching, 4, async candidate => {
    try { return await fetchCartoCiudadFeatureGeometry(candidate); }
    catch (_) { return []; }
  });
  const features = uniqueFeaturesByGeometry(fetched.flat());
  if (!features.length) throw new Error(`CartoCiudad encontró la carretera «${requested}», pero no devolvió su geometría lineal.`);
  const markerFeatures = bracketMarkers.map(marker => marker.feature);
  // CartoCiudad/IGN may generalize its national Road axis differently from the
  // regional ICV axis. Accept a bounded 40 m offset only for this named, external
  // road geometry and only if both official ICV markers bracket one connected
  // path whose length agrees with the kilometre interval.
  const located = locateRoadPointAtPk(features, markerFeatures, '', targetKm, pkFields, 40);
  if (!located.length) {
    const diag = located.diagnostics || {};
    throw new Error(`CartoCiudad encontró ${features.length} geometrías lineales, pero no pudo ajustar ambos hitos ICV al mismo eje (distancias ${Number.isFinite(diag.lowerSnapMeters) ? diag.lowerSnapMeters.toFixed(1) : 'n/d'} m / ${Number.isFinite(diag.upperSnapMeters) ? diag.upperSnapMeters.toFixed(1) : 'n/d'} m; tolerancia 40 m).`);
  }
  return located.map(item => ({
    point: item.point,
    method: `PK ${formatPk(targetKm)} calculado sobre la geometría interurbana CartoCiudad IGN-CNIG, contrastada con los hitos oficiales ICV (${Number(item.axisErrorMeters || 0).toFixed(2)} m de comprobación geométrica). No es el eje RedCarreteras del ICV.`,
    name: requested, pk: targetKm, type: 'road',
    source: 'IGN-CNIG · CartoCiudad + hitos oficiales ICV',
    layerName: 'CartoCiudad.geocoder/find (carreteras)',
    vialIds: [...new Set(bracketMarkers.map(marker => marker.id).filter(Boolean))]
  }));
}

async function fetchInspireRoadLinkSequence(requested) {
  const endpoint = 'https://servicios.idee.es/wfs-inspire/transportes';
  const variants = [...new Set([String(requested || '').trim(), String(requested || '').replace(/-/g, ' ').trim()])].filter(Boolean);
  const errors = [];
  for (const roadName of variants) {
    const params = new URLSearchParams({
      SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature',
      STOREDQUERY_ID: 'idee:transport:StoredQueries:sequenceByName',
      nombre: roadName, RESOLVEDEPTH: '1', srsName: 'EPSG:25830', count: '5000'
    });
    try {
      const { response, body } = await fetchTextWithTimeout(`${endpoint}?${params.toString()}`, {
        method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
      }, 18000, 'WFS INSPIRE de transportes');
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${wfsExceptionText(body)}`);
      if (/ExceptionReport|ServiceException/i.test(body)) throw new Error(wfsExceptionText(body));
      let features = [];
      if (/^[\s]*[\[{]/.test(body)) {
        const json = JSON.parse(body);
        features = cartoCiudadGeoJsonFeatures(json, { name: requested, source: 'INSPIRE RoadLink' });
      } else {
        features = parseGmlFeatureCollection(body, 'tn-ro:RoadLink').filter(feature => geometryLineParts(feature.geometry).length);
      }
      if (features.length) return uniqueFeaturesByGeometry(features);
      errors.push(`${roadName}: la secuencia no devolvió geometrías RoadLink lineales.`);
    } catch (error) { errors.push(`${roadName}: ${error.message || String(error)}`); }
  }
  throw new Error(`El WFS INSPIRE de transportes no devolvió el eje de «${requested}». ${errors.join(' | ')}`);
}

// IGR-RT / IDEE national transport network: sequenceByName returns the
// ordered RoadLink sequence for a named route. It supplements the provincial
// ICV Nomenclàtor and the IGN Caminos y sendas layer, and is especially useful
// where a municipal boundary splits the regional layer into separate records.
async function searchPathPkInspire(name, targetKm = 0, provinceFilter = '') {
  const aliases = [...new Set([String(name || '').trim(), ...osmPathNameAliases(name)])]
    .filter(Boolean).slice(0, 6);
  const checks = await mapWithConcurrency(aliases, 2, async alias => {
    try { return { alias, features: await fetchInspireRoadLinkSequence(alias) }; }
    catch (error) { return { alias, features: [], error: error.message || String(error) }; }
  });
  const successful = checks.filter(item => item.features && item.features.length);
  if (!successful.length) {
    const detail = checks.map(item => `${item.alias}: ${item.error || 'sin geometría'}`).join(' | ');
    throw new Error(`INSPIRE/IDEE no ha devuelto secuencias RoadLink para «${name}». ${detail}`);
  }

  const provisional = [];
  for (const item of successful) {
    const parts = [];
    for (const feature of item.features) {
      for (const rawPart of geometryLineParts(feature.geometry)) {
        const line = cleanPathGeometryPart(rawPart.map(coord => transportPathCoordinateToUtm30(coord, { wkid: 25830 })));
        if (line) parts.push(line);
      }
    }
    const unique = new Map();
    for (const line of parts) {
      const key = pathPartCanonicalKey(line, 0.5);
      if (!unique.has(key)) unique.set(key, line);
    }
    // INSPIRE publishes RoadLinks as an ordered route sequence. First join
    // exact graph continuity, then use a conservative endpoint bridge for
    // minor digitizing seams. Disconnected components remain separate unless
    // another authoritative source supplies their missing continuation.
    const connected = mergeConnectedLines([...unique.values()], 15);
    for (const line of connected) {
      const length = polylineLength(line);
      if (length < 1 || length + 0.01 < Number(targetKm || 0) * 1000) continue;
      const variant = pathChainagePointFromPublishedStart(line, Math.min(Number(targetKm || 0) * 1000, length));
      if (!variant || !variant.xy) continue;
      provisional.push({
        xy: variant.xy,
        point: utm30ToLonLat(variant.xy[0], variant.xy[1]),
        name,
        pk: Number(targetKm || 0),
        type: 'path',
        source: 'IGN-CNIG / IDEE · IGR-RT · INSPIRE RoadLink sequenceByName',
        layerName: 'wfs-inspire/transportes · tn-ro:RoadLink',
        pathLength: length,
        pathLine: line,
        // sequenceByName entrega la secuencia ordenada de enlaces de un vial.
        // Todas las piezas devueltas por esta misma consulta pertenecen a la
        // misma identidad lógica aunque el WFS las exponga como componentes.
        pathRouteId: `inspire-sequence:${normalizeNtvSearchName(item.alias)}`,
        pathSequenceId: `inspire-sequence:${normalizeNtvSearchName(item.alias)}`,
        segmentCount: item.features.length,
        sequenceAlias: item.alias,
        chainageDirection: variant.direction,
        method: `Geometría de camino recuperada mediante la secuencia nacional INSPIRE RoadLink (${variant.direction}).`,
        note: `Secuencia nacional de enlaces RoadLink para «${item.alias}». Se utiliza como fuente complementaria para recuperar tramos que la cartografía autonómica puede publicar por separado al cruzar límites municipales.`
      });
    }
  }
  const unique = uniquePathCandidatesByCoordinates(provisional, 3);
  if (!unique.length) throw new Error(`INSPIRE/IDEE ha devuelto RoadLinks para «${name}», pero ninguna geometría lineal utilizable alcanza la longitud solicitada.`);
  return unique;
}

async function searchRoadAxisInspire(requested, bracketMarkers, targetKm, pkFields) {
  const features = await fetchInspireRoadLinkSequence(requested);
  const located = locateRoadPointAtPk(features, bracketMarkers.map(marker => marker.feature), '', targetKm, pkFields, 40);
  if (!located.length) {
    const diag = located.diagnostics || {};
    throw new Error(`INSPIRE RoadLink devolvió ${features.length} líneas, pero no pudo enlazar los hitos ICV al mismo eje (distancias ${Number.isFinite(diag.lowerSnapMeters) ? diag.lowerSnapMeters.toFixed(1) : 'n/d'} m / ${Number.isFinite(diag.upperSnapMeters) ? diag.upperSnapMeters.toFixed(1) : 'n/d'} m; tolerancia 40 m).`);
  }
  return located.map(item => ({
    point: item.point,
    method: `PK ${formatPk(targetKm)} calculado sobre la secuencia RoadLink INSPIRE/IDEE, contrastada con los hitos oficiales del ICV. Fuente de geometría independiente; no es el eje RedCarreteras del ICV.`,
    name: requested, pk: targetKm, type: 'road',
    source: 'IGN/IDEE · INSPIRE RoadLink + hitos oficiales ICV',
    layerName: 'wfs-inspire/transportes · sequenceByName',
    vialIds: [...new Set(bracketMarkers.map(marker => marker.id).filter(Boolean))]
  }));
}


async function searchRoadAxisOsm(requested, bracketMarkers, targetKm, pkFields) {
  const markerXYs = bracketMarkers.map(marker => marker.xy || pointFromFeature(marker.feature)).filter(Boolean);
  if (markerXYs.length < 2) throw new Error('No hay dos hitos oficiales para contrastar la geometría OpenStreetMap.');
  const centers = markerXYs.map(xy => utm30ToLonLat(xy[0], xy[1]));
  const code = extractRoadDesignationCodes(requested)[0] || String(requested).replace(/[^A-Z0-9]/gi, '');
  const refRegex = escapeOverpassRegex(String(requested).replace(/\s+/g, ''));
  const codeRegex = escapeOverpassRegex(code).replace(/CV/i, 'CV[- ]?');
  const clauses = centers.map(center => {
    const lat = Number(center[1]).toFixed(6), lon = Number(center[0]).toFixed(6);
    return [
      `way(around:2200,${lat},${lon})["highway"]["ref"~"${codeRegex}",i];`,
      `way(around:2200,${lat},${lon})["highway"]["name"~"${refRegex}",i];`
    ].join('');
  }).join('');
  const query = `[out:json][timeout:18][maxsize:40000000];(${clauses});out body geom;`;
  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter'
  ];
  const errors = [];
  let features = [];
  for (const endpoint of endpoints) {
    throwIfManualSearchAborted();
    try {
      const { response, data } = await fetchJsonWithTimeout(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: `data=${encodeURIComponent(query)}`,
        cache: 'no-store'
      }, 18000, 'OpenStreetMap Overpass para carretera');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (data.remark) throw new Error(String(data.remark).slice(0, 220));
      const elements = (data.elements || []).filter(element => {
        if (element.type !== 'way' || !Array.isArray(element.geometry) || element.geometry.length < 2) return false;
        const tags = element.tags || {};
        return roadDesignationMatches(tags.ref || '', requested)
          || roadDesignationMatches(tags.name || '', requested);
      });
      features = elements.map(element => ({
        type: 'Feature',
        id: `osm:${element.id}`,
        properties: { ...(element.tags || {}), osm_id: element.id },
        geometry: {
          type: 'LineString',
          coordinates: element.geometry.map(point => [Number(point.lon), Number(point.lat)])
            .filter(point => point.every(Number.isFinite))
        }
      })).filter(feature => geometryLineParts(feature.geometry).some(part => part.length >= 2));
      if (features.length) break;
      errors.push(`${endpoint}: no ha devuelto tramos etiquetados con ${requested}.`);
    } catch (error) { errors.push(`${endpoint}: ${error.message || String(error)}`); }
  }
  if (!features.length) throw new Error(`OpenStreetMap no ha devuelto geometría local de ${requested}. ${errors.slice(-2).join(' | ')}`);
  const located = locateRoadPointAtPk(features, bracketMarkers.map(marker => marker.feature), '', targetKm, pkFields, 40);
  if (!located.length) {
    const diag = located.diagnostics || {};
    throw new Error(`OpenStreetMap devolvió ${features.length} tramos etiquetados como ${requested}, pero no conectó ambos hitos ICV dentro de 40 m (ajuste ${Number.isFinite(diag.lowerSnapMeters) ? diag.lowerSnapMeters.toFixed(1) : 'n/d'} m / ${Number.isFinite(diag.upperSnapMeters) ? diag.upperSnapMeters.toFixed(1) : 'n/d'} m).`);
  }
  return located.map(item => ({
    point: item.point, method: `PK ${formatPk(targetKm)} calculado sobre la geometría OpenStreetMap etiquetada ${requested}, contrastada con los hitos oficiales consecutivos del ICV. Geometría complementaria no oficial.`,
    name: requested, pk: targetKm, type: 'road',
    source: 'OpenStreetMap · Overpass + hitos oficiales ICV',
    layerName: 'OpenStreetMap/Overpass · highway ref/name',
    vialIds: [...new Set(bracketMarkers.map(marker => marker.id).filter(Boolean))],
    note: 'La geometría procede de OpenStreetMap y no es una capa oficial del ICV. Los hitos de referencia sí proceden del ICV. © OpenStreetMap contributors.'
  }));
}

async function searchRoadPkInternal(name, pkText) {
  const targetKm = parseSearchPkKm(pkText);
  const requested = String(name || '').trim();
  if (!requested) throw new Error('Introduce el nombre de la carretera.');
  const errors = [];
  const pkFeatures = [];
  const schema = await discoverRoadPkSchema();
  for (const field of schema.nameFields) {
    try {
      const found = await fetchRoadPkFeaturesByField(field, requested, 10000, errors);
      pkFeatures.push(...found);
    } catch (error) { errors.push(`${field}: ${error.message}`); }
  }

  const deduped = uniqueFeaturesByGeometry(pkFeatures).filter(feature => {
    return roadPkFeatureMatchesName(feature, requested, schema.schemaFields);
  });
  if (!deduped.length) {
    const schemaInfo = schema.schemaFields.length
      ? ` Campos WFS detectados: ${schema.schemaFields.join(', ')}.`
      : ' No se pudo leer DescribeFeatureType; se probaron los campos oficiales de respaldo.';
    const searchedFields = ` Campos de nombre consultados: ${schema.nameFields.join(', ')}; campos PK: ${schema.pkFields.join(', ')}.`;
    const extra = errors.length ? ` Detalle del servicio: ${errors[0]}` : '';

    if (isExplicitPathName(requested)) {
      try {
        const pathResults = await searchPathPk(requested, pkText, '');
        if (pathResults && pathResults.length) return pathResults;
        throw new Error('El motor de caminos no ha devuelto ubicaciones verificables.');
      } catch (pathError) {
        throw new Error(`«${requested}» no tiene hitos coincidentes en CatalogoViarioCV.PKs; se ha probado también el motor específico de caminos, pero no ha podido obtener una geometría lineal verificable. ${pathError.message || String(pathError)} Diagnóstico de PK viario:${schemaInfo}${searchedFields}${extra}`);
      }
    }

    throw new Error(`No se han recuperado hitos para «${requested}» desde CatalogoViarioCV.PKs.${schemaInfo}${searchedFields}${extra}`);
  }

  // Todos los hitos que coinciden con la designación completa introducida
  // pertenecen a la misma búsqueda. El id_vial y la placa pueden cambiar entre
  // municipios/segmentos; no deben crear series de PK independientes.
  const routeGroups = new Map();
  routeGroups.set(normalizeRoadDesignation(requested), {
    name: requested,
    plate: requested,
    features: deduped
  });

  const candidates = [];
  const failures = [];
  for (const routeGroup of routeGroups.values()) {
    try {
      const allMarkers = getPkPointMarkers(routeGroup.features, '', schema.pkFields);
      const exact = allMarkers.filter(marker => Math.abs(marker.km - targetKm) <= 0.0005);
      const lower = allMarkers.filter(marker => marker.km < targetKm - 0.0005).sort((a, b) => b.km - a.km)[0];
      const upper = allMarkers.filter(marker => marker.km > targetKm + 0.0005).sort((a, b) => a.km - b.km)[0];
      const bracketMarkers = exact.length ? exact : [lower, upper].filter(Boolean);
      if (!bracketMarkers.length || (!exact.length && bracketMarkers.length !== 2)) {
        failures.push(`${routeGroup.name}: no hay hitos oficiales que enmarquen ${formatPk(targetKm)} en la serie recuperada.`);
        continue;
      }

      const routeIds = new Set(bracketMarkers.map(marker => marker.id).filter(Boolean));
      const expectedMeters = exact.length ? 0 : (upper.km - lower.km) * 1000;
      // The ICV model says PK points and road axes are both EPSG:25830. A
      // global id_vial response must therefore also be spatially compatible
      // with the two official markers. Do not mix same-ID geometry from an
      // unrelated/displaced component several kilometres away.
      const localCorridorRadius = Math.max(1800, Math.min(3500, expectedMeters * 2.25 + 250));
      let lineFeatures = [];
      let idLinesReturned = 0;
      let distantIdLinesDiscarded = 0;
      let nearestDiscardedGeometryMeters = Infinity;
      // Recuperación por id_vial, pero reteniendo únicamente los tramos que
      // están en el entorno geométrico de los hitos 12+000 / 13+000.
      for (const vialId of routeIds) {
        const seeds = bracketMarkers.filter(marker => marker.id === vialId).map(marker => marker.feature);
        try {
          const recovered = await fetchWfsByVialId(
            'CatalogoViarioCV.RedCarreteras', vialId, 10000, seeds,
            { verifySpatial: true, paddingMeters: 1800 }
          );
          const lineOnly = recovered.filter(feature => geometryLineParts(feature.geometry).length);
          idLinesReturned += lineOnly.length;
          const local = keepFeaturesNearPkMarkers(lineOnly, bracketMarkers, localCorridorRadius);
          lineFeatures.push(...local.accepted);
          distantIdLinesDiscarded += local.rejected.length;
          for (const item of local.rejected) nearestDiscardedGeometryMeters = Math.min(nearestDiscardedGeometryMeters, item.nearestDistance);
        } catch (lineError) {
          errors.push(`${routeGroup.name}: no se pudo recuperar el eje por id_vial ${vialId} (${lineError.message}).`);
        }
      }

      // Recuperación espacial local. El filtro espacial del servidor se valida
      // también en el cliente porque algunas variantes del WFS pueden ignorar
      // el CRS del BBOX. Se aceptan tramos de clase oficial carretera cercanos
      // a los hitos aunque hayan cambiado de id_vial entre divisiones del eje.
      const markerFeatures = bracketMarkers.map(marker => marker.feature);
      let corridorLinesReturned = 0;
      for (const paddingMeters of [450, 1400, 2600]) {
        throwIfManualSearchAborted();
        const bbox = bboxAroundPointFeatures(markerFeatures, paddingMeters);
        if (!bbox) break;
        try {
          const corridor = await fetchWfs('CatalogoViarioCV.RedCarreteras', bbox, 10000);
          corridorLinesReturned += corridor.filter(feature => geometryLineParts(feature.geometry).length).length;
          const local = keepFeaturesNearPkMarkers(corridor, bracketMarkers, Math.max(paddingMeters + 150, localCorridorRadius));
          for (const item of local.rejected) nearestDiscardedGeometryMeters = Math.min(nearestDiscardedGeometryMeters, item.nearestDistance);
          const corridorLines = local.accepted.filter(feature => {
            if (!geometryLineParts(feature.geometry).length) return false;
            const props = feature.properties || {};
            const classification = catalogSegmentClass(props);
            if (classification.kind === 'street' || classification.kind === 'path') return false;
            const id = normVialId(getProperty(props, ['id_vial', 'ID_VIAL', 'idvial']));
            // El paso por ambos hitos oficiales en <=2 m y la continuidad
            // entre ellos se comprueban en locateRoadPointAtPk. En el corredor
            // solo se incorporan líneas oficiales clasificadas como carretera
            // o con el identificador/designación de la vía solicitada.
            return classification.kind === 'road'
              || (id && routeIds.has(id))
              || roadFeatureMatchesRoute(feature, requested, routeGroup, routeIds);
          });
          lineFeatures.push(...corridorLines);
        } catch (spatialError) {
          errors.push(`${routeGroup.name}: consulta espacial (${paddingMeters} m) no disponible (${spatialError.message}).`);
        }
        const current = uniqueFeaturesByGeometry(lineFeatures);
        const locatedNow = locateRoadPointAtPk(current, bracketMarkers.map(marker => marker.feature), '', targetKm, schema.pkFields);
        if (locatedNow.length) {
          lineFeatures = current;
          break;
        }
      }

      const localResult = keepFeaturesNearPkMarkers(
        uniqueFeaturesByGeometry(lineFeatures), bracketMarkers, localCorridorRadius
      );
      const usableLines = localResult.accepted.filter(feature => {
        const classification = catalogSegmentClass(feature.properties || {});
        return classification.kind !== 'street' && classification.kind !== 'path';
      });
      distantIdLinesDiscarded += localResult.rejected.length;
      for (const item of localResult.rejected) nearestDiscardedGeometryMeters = Math.min(nearestDiscardedGeometryMeters, item.nearestDistance);
      const located = locateRoadPointAtPk(usableLines, bracketMarkers.map(marker => marker.feature), '', targetKm, schema.pkFields);
      located.forEach(item => candidates.push({
        point: item.point, method: item.method, name: routeGroup.name,
        pk: targetKm, type: 'road', source: 'ICV · RedCarreteras + Puntos Kilométricos',
        layerName: 'CatalogoViarioCV.RedCarreteras,CatalogoViarioCV.PKs',
        vialIds: [...routeIds]
      }));
      if (!located.length) {
        let externalAxisRecovered = false;
        try {
          const exactExternalPoints = await searchRoadPkExactCartoCiudad(requested, pkText, targetKm, bracketMarkers);
          candidates.push(...exactExternalPoints);
          externalAxisRecovered = exactExternalPoints.length > 0;
        } catch (exactPointError) {
          errors.push(`${routeGroup.name}: PK CartoCiudad: ${exactPointError.message || String(exactPointError)}`);
        }
        if (!externalAxisRecovered) {
          try {
            const externalResults = await searchRoadAxisCartoCiudad(requested, bracketMarkers, targetKm, schema.pkFields);
            candidates.push(...externalResults);
            externalAxisRecovered = externalResults.length > 0;
          } catch (cartoError) {
            errors.push(`${routeGroup.name}: CartoCiudad: ${cartoError.message || String(cartoError)}`);
          }
        }
        if (!externalAxisRecovered) {
          try {
            const inspireResults = await searchRoadAxisInspire(requested, bracketMarkers, targetKm, schema.pkFields);
            candidates.push(...inspireResults);
            externalAxisRecovered = inspireResults.length > 0;
          } catch (inspireError) {
            errors.push(`${routeGroup.name}: INSPIRE RoadLink: ${inspireError.message || String(inspireError)}`);
          }
        }
        if (!externalAxisRecovered) {
          try {
            const osmResults = await searchRoadAxisOsm(requested, bracketMarkers, targetKm, schema.pkFields);
            candidates.push(...osmResults);
            externalAxisRecovered = osmResults.length > 0;
          } catch (osmError) {
            errors.push(`${routeGroup.name}: OpenStreetMap: ${osmError.message || String(osmError)}`);
          }
        }
        if (externalAxisRecovered) continue;
        const markerInfo = bracketMarkers.map(marker => `${formatPk(marker.km)} (id_vial ${marker.id || 'no publicado'})`).join(' / ');
        const diag = located.diagnostics || {};
        const snapInfo = Number.isFinite(diag.lowerSnapMeters) && Number.isFinite(diag.upperSnapMeters)
          ? ` Ajuste mínimo de hitos al eje: ${formatPk(diag.lowerPk)} ${diag.lowerSnapMeters.toFixed(2)} m; ${formatPk(diag.upperPk)} ${diag.upperSnapMeters.toFixed(2)} m (máximo 2 m).`
          : '';
        const topologyInfo = Number.isFinite(diag.graphComponents)
          ? ` La red quedó en ${diag.graphComponents} componentes; se ajustaron ${diag.endpointSnapCount || 0} extremos hasta ${diag.connectionToleranceMeters || 4} m (ajuste máximo ${Number(diag.maxEndpointSnapMeters || 0).toFixed(2)} m).`
          : '';
        const coordinateInfo = diag.lowerMarkerXY && diag.upperMarkerXY
          ? ` Coordenadas UTM30 de los hitos: ${diag.lowerMarkerXY.join(', ')} / ${diag.upperMarkerXY.join(', ')}; ${diag.axisBounds ? `extensión del eje recuperado: X ${Math.round(diag.axisBounds.minX)}–${Math.round(diag.axisBounds.maxX)}, Y ${Math.round(diag.axisBounds.minY)}–${Math.round(diag.axisBounds.maxY)}.` : 'no se recuperó ninguna geometría lineal local tras descartar las líneas alejadas.'}`
          : '';
        const rejectedInfo = Number.isFinite(nearestDiscardedGeometryMeters)
          ? ` La geometría descartada más cercana estaba a ${nearestDiscardedGeometryMeters.toFixed(2)} m de los hitos.`
          : '';
        failures.push(`${routeGroup.name}: hitos candidatos ${markerInfo}; se consultó el corredor espacial incluyendo tramos intermedios y se recuperaron ${usableLines.length} líneas válidas próximas a los hitos. Registros por id_vial: ${idLinesReturned}; líneas recibidas por consultas de corredor: ${corridorLinesReturned}; geometrías distantes descartadas: ${distantIdLinesDiscarded}; radio de búsqueda local: ${Math.round(localCorridorRadius)} m.${snapInfo}${topologyInfo}${coordinateInfo}${rejectedInfo} No se sustituyó el eje por una línea entre hitos ni por otra vía.`);
      }
    } catch (error) {
      failures.push(`${routeGroup.name}: ${error.message}`);
    }
  }

  const unique = uniqueByCoordinates(candidates, 1);
  if (!unique.length) {
    const markerValues = getPkPointMarkers(deduped, '', schema.pkFields).map(marker => marker.km);
    const range = markerValues.length ? ` Los hitos recuperados abarcan ${formatPk(Math.min(...markerValues))}–${formatPk(Math.max(...markerValues))}.` : '';
    const detailParts = [failures[0], ...errors.filter(message => /CartoCiudad|INSPIRE|OpenStreetMap/i.test(message)).slice(-4)]
      .filter(Boolean).map(message => String(message).slice(0, 600));
    const detail = detailParts.length ? ` ${detailParts.join(' ')}` : '';
    throw new Error(`Se han encontrado referencias de «${requested}», pero no se ha podido situar ${formatPk(targetKm)} sobre un eje conectado verificable. Se comprueba primero el eje ICV y, si no ajusta los hitos, se consultan CartoCiudad/IGN, INSPIRE y OpenStreetMap como fuentes alternativas identificadas. No se inventa una recta entre hitos ni se presenta una fuente alternativa como eje oficial ICV.${range}${detail}`);
  }
  return unique;
}


async function searchRoadPk(name, pkText) {
  const timeoutMs = 90000;
  const previousController = state.searchAbortController;
  const controller = new AbortController();
  state.searchAbortController = controller;
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await searchRoadPkInternal(name, pkText);
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`La búsqueda de «${name}» se ha detenido al alcanzar el límite de ${Math.round(timeoutMs / 1000)} segundos. Se han cancelado las consultas pendientes.`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
    state.searchAbortController = previousController;
  }
}

async function discoverPathNameFields(layer) {
  if (state.pathNameFields && state.pathNameFields.layer === layer.name) return state.pathNameFields.fields;
  const aliases = [
    'nombre', 'nom_actual_catvias', 'nom_ant_catvias', 'nombre_camino', 'nom_camino',
    'nom_cami', 'nombre_cami', 'nom_camin', 'nom_vial', 'toponimo', 'topònim',
    'nom_via', 'nom', 'denominacion', 'denominació', 'etiqueta', 'label', 'name'
  ];
  const schemaVariants = [
    { version: '2.0.0', parameter: 'typename' },
    { version: '2.0.0', parameter: 'typeNames' },
    { version: '1.1.0', parameter: 'typeName' }
  ];
  let schemaFields = [];
  for (const variant of schemaVariants) {
    try {
      const params = new URLSearchParams({ service: 'WFS', version: variant.version, request: 'DescribeFeatureType' });
      params.set(variant.parameter, layer.name);
      const { response, body: xmlText } = await fetchTextWithTimeout(`${CONFIG.wfsUrl}?${params.toString()}`, {
        method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
      }, 5000, 'Esquema de caminos del ICV');
      if (!response.ok) continue;
      const xml = new DOMParser().parseFromString(xmlText, 'application/xml');
      if (xml.querySelector('parsererror')) continue;
      schemaFields = Array.from(xml.getElementsByTagNameNS('*', 'element'))
        .map(node => String(node.getAttribute('name') || '').trim()).filter(Boolean);
      if (schemaFields.length) break;
    } catch (_) { /* Se utilizarán los campos oficiales conocidos. */ }
  }
  const normalized = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  let fields = [];
  if (schemaFields.length) {
    const byNormalized = new Map(schemaFields.map(field => [normalized(field), field]));
    fields = aliases.map(alias => byNormalized.get(normalized(alias))).filter(Boolean);
    // La definición oficial del ICV señala `nombre` como nombre genérico del
    // vial, y `nom_actual_catvias` / `nom_ant_catvias` para nomenclatura CEGESEM.
    if (!fields.length) fields = schemaFields.filter(field => /(nombre|nom|name|topon|denomin|etiqueta|label)/i.test(field));
  }
  if (!fields.length) fields = ['nombre', 'nom_actual_catvias', 'nom_ant_catvias'];
  // `nombre` primero; no se presupone que los campos CEGESEM estén poblados
  // para caminos que no forman parte del catálogo de carreteras CEGESEM.
  fields = [...new Set(fields)].sort((a, b) => aliases.indexOf(a) - aliases.indexOf(b));
  state.pathNameFields = { layer: layer.name, fields };
  return fields;
}

function normalizePathClassText(value) {
  return normalizeSearchName(value).replace(/[\s/_-]+/g, ' ').trim();
}

function pathFeatureClassValues(props) {
  return Object.entries(props || {})
    .filter(([key, value]) => /clase/i.test(String(key)) && value !== null && value !== undefined && String(value).trim())
    .map(([, value]) => normalizePathClassText(value));
}

async function fetchNamedPathFeatures(layer, requestedName) {
  const requested = String(requestedName || '').trim();
  const fields = await discoverPathNameFields(layer);
  const nameVariants = [...new Set([requested, requested.normalize('NFD').replace(/[\u0300-\u036f]/g, '')])];
  const errors = [];
  const matches = [];
  for (const field of fields) {
    for (const searchText of nameVariants) {
      try {
        // Primero se filtra solo por nombre. Aplicar también la clase en el
        // servidor era frágil: distintos despliegues publican la variante
        // castellana o valenciana de clase y el WFS podía devolver cero filas.
        const found = await fetchWfsFiltered(
          layer.name,
          version => buildWfsLikeFilter(field, searchText, version),
          10000,
          `${field} ILIKE '%${escapeCqlValue(searchText)}%'`,
          true
        );
        matches.push(...found.filter(feature => {
          const props = feature.properties || {};
          const actualNames = getPathFeatureNameVariants(props);
          return actualNames.some(actualName => ntvSearchNameMatches(actualName, requested))
            && isOfficialPathFeature(feature);
        }));
      } catch (error) {
        errors.push(`${field}: ${error.message}`);
        if (/No se puede conectar con el WFS del ICV|tiempo de espera agotado/i.test(error.message)) break;
      }
    }
  }

  const unique = [];
  const seen = new Set();
  for (const feature of matches) {
    const props = feature.properties || {};
    const id = normVialId(getProperty(props, ['id_vial', 'ID_VIAL', 'idvial']));
    const name = normalizeSearchName(getPathFeatureName(props));
    const geometry = feature.geometry || {};
    const coords = JSON.stringify(geometry.coordinates || geometry.geometries || []);
    const featureIdentity = feature.id || feature.fid || coords.slice(0, 1200);
    const key = `${id}|${name}|${featureIdentity}`;
    if (!seen.has(key)) { seen.add(key); unique.push(feature); }
  }
  if (unique.length) {
    const exact = unique.filter(feature => normalizeSearchName(getPathFeatureName(feature.properties || {})) === normalizeSearchName(requested));
    return exact.length ? exact : unique;
  }
  throw new Error(errors.length
    ? `No se ha podido buscar «${requested}» en ${layer.title || layer.name}. ${errors[0]}`
    : `No se han encontrado caminos llamados «${requested}» en ${layer.name}, buscando en los campos oficiales ${fields.join(', ')} y verificando localmente la clase Camino/Camí. El visor puede dibujar otras capas o etiquetas que no forman parte de este WFS.`);
}


// El ICV publica el Nomenclàtor Toponímic en capas lineales separadas por
// escala. Consultar solo cv250_lineal (1:250.000) omite topónimos menores que
// sí aparecen en las capas locales cv05/cv10/cv25 del visor. Descubrimos los
// sublayers del MapServer y consultamos todas las capas de geometría lineal.
const NTV_ARCGIS_SERVICE_ROOTS = [
  {
    url: 'https://carto.icv.gva.es/arcgis/rest/services/nomenclator/wms_toponimia_escalas/MapServer',
    title: 'Nomenclàtor Toponímic ICV · capas por escala',
    dynamic: true
  },
  {
    url: 'https://carto.icv.gva.es/arcgis/rest/services/nomenclator/toponimia_mayor/MapServer',
    title: 'Nomenclàtor Toponímic ICV · toponimia mayor',
    dynamic: false,
    fallbackLayerIds: [1]
  }
];
let NTV_LINE_LAYER_DESCRIPTORS = null;
let NTV_DISCOVERED_PATH_CODES = new Set();
const NTV_PATH_CLASS_CODES = ['30507', '30507A', '30508', '30511', '30515', '30516'];
const NTV_FEATURE_TYPE = 'Nomenclàtor ICV · capas lineales por escala';

function ntvLayerScaleRank(name) {
  const match = String(name || '').match(/cv\s*0*(\d+)\s*_?lineal/i);
  return match ? Number(match[1]) : 999999;
}

function ntvLineLayerEntries(serviceMetadata) {
  return (serviceMetadata && Array.isArray(serviceMetadata.layers) ? serviceMetadata.layers : [])
    .filter(layer => /lineal/i.test(String(layer.name || ''))
      && !/(puntual|point|pol[ií]gon|polygon)/i.test(String(layer.name || '')))
    .sort((a, b) => ntvLayerScaleRank(a.name) - ntvLayerScaleRank(b.name));
}

function ntvLayerFieldNames(metadata) {
  return new Set((metadata.fields || []).map(field => String(field.name || '').toLowerCase()).filter(Boolean));
}

function ntvLayerHasRequiredFields(metadata) {
  const fields = ntvLayerFieldNames(metadata);
  return [...fields].some(field => /^(texto|texto_normalizado|textos\d+|transcripcion|nombre|name)$/i.test(field));
}

function ntvDomainCodesFromMetadata(metadata) {
  const field = (metadata.fields || []).find(item => String(item.name || '').toLowerCase() === 'clave_top');
  const codedValues = field && field.domain && Array.isArray(field.domain.codedValues) ? field.domain.codedValues : [];
  const codes = [];
  codedValues.forEach(item => {
    if (/cam[ií]|camino|senda|sender|assagador|carrerada|cabanera|pista|gran recorregut|petit recorregut/i.test(String(item.name || ''))) {
      const code = String(item.code || '').trim().toUpperCase();
      if (code) codes.push(code);
    }
  });
  return codes;
}

async function discoverNtvLineLayers() {
  if (Array.isArray(NTV_LINE_LAYER_DESCRIPTORS)) return NTV_LINE_LAYER_DESCRIPTORS;
  const discovered = [];
  const errors = [];

  for (const root of NTV_ARCGIS_SERVICE_ROOTS) {
    try {
      let layerRows = [];
      if (root.dynamic) {
        const { response, data: service } = await fetchJsonWithTimeout(`${root.url}?f=json`, {
          method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
        }, 5000, 'Descubrimiento del Nomenclàtor');
        if (!response.ok) throw new Error(`HTTP ${response.status} al enumerar capas del Nomenclàtor`);
        if (service.error) throw new Error(service.error.message || 'error REST al enumerar capas');
        layerRows = ntvLineLayerEntries(service);
        // If the root metadata is incomplete, still try the known 1:250.000 line layer.
        if (!layerRows.some(layer => Number(layer.id) === 10)) layerRows.push({ id: 10, name: 'cv250_lineal' });
      } else {
        layerRows = (root.fallbackLayerIds || []).map(id => ({ id, name: `toponimia_mayor_${id}` }));
      }

      const metadataRows = await Promise.all(layerRows.map(async layer => {
        try {
          const { response, data: metadata } = await fetchJsonWithTimeout(`${root.url}/${layer.id}?f=json`, {
            method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
          }, 5000, `Metadatos ${layer.name || layer.id} del Nomenclàtor`);
          if (!response.ok) return null;
          if (metadata.error) return null;
          if (metadata.geometryType && metadata.geometryType !== 'esriGeometryPolyline') return null;
          if (!ntvLayerHasRequiredFields(metadata)) return null;
          return { layer, metadata };
        } catch (_) { return null; }
      }));

      for (const item of metadataRows.filter(Boolean)) {
        ntvDomainCodesFromMetadata(item.metadata).forEach(code => NTV_DISCOVERED_PATH_CODES.add(code));
        discovered.push({
          url: `${root.url}/${item.layer.id}/query`,
          layerId: Number(item.layer.id),
          layerName: String(item.metadata.name || item.layer.name || `layer_${item.layer.id}`),
          title: root.title,
          fieldNames: [...ntvLayerFieldNames(item.metadata)],
          nameFieldNames: [...ntvLayerFieldNames(item.metadata)].filter(field => /^(texto|texto_normalizado|textos\d+|transcripcion|nombre|name)$/i.test(field)),
          maxRecordCount: Number(item.metadata.maxRecordCount) || 1000,
          supportsPagination: Boolean(item.metadata.advancedQueryCapabilities && item.metadata.advancedQueryCapabilities.supportsPagination)
        });
      }
    } catch (error) {
      errors.push(error.message || String(error));
    }
  }

  // Prioritize local/detail layers first (cv05, cv10, cv25, ...), because
  // small-scale overview layers omit many minor paths and farm tracks.
  discovered.sort((a, b) => ntvLayerScaleRank(a.layerName) - ntvLayerScaleRank(b.layerName));
  if (!discovered.length) {
    // Last-resort known layer published by the ICV: cv250_lineal (ID 10).
    // Local-scale layers are preferred whenever the service root is reachable.
    discovered.push({
      url: 'https://carto.icv.gva.es/arcgis/rest/services/nomenclator/wms_toponimia_escalas/MapServer/10/query',
      layerId: 10, layerName: 'cv250_lineal', title: 'Nomenclàtor ICV · capa de respaldo 1:250.000',
      fieldNames: ['texto', 'texto_normalizado', 'transcripcion', 'textos500', 'clave_top', 'toponimo_id'],
      nameFieldNames: ['texto_normalizado', 'texto', 'textos500', 'transcripcion'],
      maxRecordCount: 1000, supportsPagination: true
    });
  }
  NTV_LINE_LAYER_DESCRIPTORS = discovered;
  return NTV_LINE_LAYER_DESCRIPTORS;
}

async function discoverNtvPathCodes() {
  await discoverNtvLineLayers();
  return NTV_DISCOVERED_PATH_CODES;
}

function ntvFieldNameVariants(value) {
  const raw = String(value || '').replace(/\s+/g, ' ').trim();
  if (!raw) return [];
  const split = raw.split(/[\n;|]+/).map(item => item.trim()).filter(Boolean);
  return [...new Set([raw, ...split])];
}

function arcgisLineFeatureToGeoJson(feature, index) {
  const attributes = feature && feature.attributes || {};
  const geometry = feature && feature.geometry || {};
  const rawPaths = Array.isArray(geometry.paths) ? geometry.paths : [];
  const paths = rawPaths.map(path => path
    .map(coord => Array.isArray(coord) && coord.length >= 2 ? [Number(coord[0]), Number(coord[1])] : null)
    .filter(coord => coord && coord.every(Number.isFinite)))
    .filter(path => path.length >= 2);
  if (!paths.length) return null;

  const labelFields = Object.keys(attributes).filter(field =>
    /^(texto|texto_normalizado|textos\d+|transcripcion|nombre|name)$/i.test(field)
  );
  const preferredFields = ['texto', 'texto_normalizado', ...labelFields.filter(field => !['texto', 'texto_normalizado'].includes(field.toLowerCase()))];
  const nameVariants = [...new Set(preferredFields.flatMap(field => ntvFieldNameVariants(attributes[field])))];
  const topName = String(attributes.texto || attributes.texto_normalizado || nameVariants[0] || '').trim();
  if (!topName) return null;
  const code = String(attributes.clave_top || '').trim().toUpperCase();
  const classLabel = code === '30508'
    ? 'Assagador'
    : 'Camí, senda u otras carreteras';
  const topId = String(attributes.toponimo_id || '').trim();
  const objectId = attributes.OBJECTID ?? attributes.objectid ?? index;

  return {
    type: 'Feature',
    id: `icv-ntv-${topId || objectId}`,
    properties: {
      name: topName,
      nameVariants,
      localType: classLabel,
      clave_top: code,
      toponimoId: topId,
      objectId: String(objectId),
      source: 'ICV · Nomenclàtor · toponimia lineal por escala'
    },
    geometry: paths.length === 1
      ? { type: 'LineString', coordinates: paths[0] }
      : { type: 'MultiLineString', coordinates: paths }
  };
}

function normalizeNtvSearchName(value) {
  return normalizeSearchName(value)
    .replace(/\bcaminos?\b/g, 'cami')
    .replace(/\bcamins?\b/g, 'cami')
    .replace(/\bpalmeras?\b/g, 'palmeres')
    .replace(/\bpinos?\b/g, 'pins')
    .replace(/\bcarrilleros?\b/g, 'carrillers')
    .replace(/\bde\s+las\b/g, 'de les')
    .replace(/\bde\s+los\b/g, 'dels')
    .replace(/\ba\s+los\b/g, 'als')
    .replace(/\ba\s+las\b/g, 'a les')
    .replace(/\s+/g, ' ')
    .trim();
}

const NTV_GENERIC_TOKENS = new Set([
  'camino', 'cami', 'camin', 'senda', 'sender', 'sendero', 'assagador',
  'pista', 'carrerada', 'cabanera', 'via', 'camins',
  'de', 'del', 'dels', 'la', 'las', 'les', 'el', 'els', 'los', 'a', 'al', 'als', 'en'
]);

function ntvSignificantTokens(value) {
  return normalizeNtvSearchName(value).split(' ').filter(token => token && !NTV_GENERIC_TOKENS.has(token));
}

function ntvTokenEquivalent(first, second) {
  if (first === second) return true;
  // Allow one orthographic change for Spanish/Valencian plural endings and
  // minor transcription differences, but only on reasonably long words.
  if (Math.min(first.length, second.length) < 4 || Math.abs(first.length - second.length) > 1) return false;
  const previous = Array.from({ length: second.length + 1 }, (_, index) => index);
  for (let i = 1; i <= first.length; i++) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= second.length; j++) {
      const above = previous[j];
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + (first[i - 1] === second[j - 1] ? 0 : 1)
      );
      diagonal = above;
    }
  }
  return previous[second.length] <= 1;
}

function ntvSearchNameMatches(actual, requested) {
  const actualNorm = normalizeNtvSearchName(actual);
  const requestedNorm = normalizeNtvSearchName(requested);
  if (!actualNorm || !requestedNorm) return false;
  // Strict canonical equality only. No token-subset or approximate matching:
  // these were allowing a path with extra words (or another path in a different
  // locality) to be presented as the requested topónimo.
  return actualNorm === requestedNorm;
}

function ntvSqlSearchVariants(requestedName) {
  const requested = String(requestedName || '').trim();
  const canonical = normalizeNtvSearchName(requested);
  const significant = ntvSignificantTokens(requested);
  const variants = [requested, canonical];
  if (significant.length) {
    variants.push(significant.join(' '));
    // Query distinctive words individually as a fallback. Local token
    // verification still requires all requested words to match.
    significant.forEach(token => variants.push(token));
  }
  return [...new Set(variants.map(value => String(value || '').trim()).filter(Boolean))];
}

function ntvSqlWhereVariants(field, requestedName) {
  const safeField = String(field || '').trim();
  if (!/^[A-Za-z0-9_]+$/.test(safeField)) return [];
  const variants = ntvSqlSearchVariants(requestedName);
  const clauses = variants.map(variant => {
    const upper = escapeArcgisSqlLiteral(variant.toUpperCase());
    return `UPPER(${safeField}) LIKE '%${upper}%'`;
  });
  const significant = ntvSignificantTokens(requestedName);
  if (significant.length > 1) {
    const combined = significant.map(token => {
      const upper = escapeArcgisSqlLiteral(token.toUpperCase());
      return `UPPER(${safeField}) LIKE '%${upper}%'`;
    }).join(' AND ');
    clauses.unshift(combined);
  }
  return [...new Set(clauses)];
}

function escapeArcgisSqlLiteral(value) {
  return String(value || '').trim().replace(/'/g, "''");
}

async function queryNtvArcgisWhere(where, requestedName) {
  const layerDescriptors = await discoverNtvLineLayers();
  if (!layerDescriptors.length) throw new Error('El servicio del Nomenclàtor no ha publicado ninguna capa lineal consultable.');
  const errors = [];
  const matchingPaths = [];
  const nameOnlyFallback = [];
  const seen = new Set();

  const fieldMatch = String(where || '').match(/UPPER\s*\(\s*([A-Za-z0-9_]+)\s*\)/i);
  const requestedField = fieldMatch ? fieldMatch[1].toLowerCase() : '';
  for (const layer of layerDescriptors) {
    try {
      if (requestedField && Array.isArray(layer.fieldNames)
        && !layer.fieldNames.map(field => String(field).toLowerCase()).includes(requestedField)) continue;
      const pageSize = Math.min(1000, layer.maxRecordCount || 1000);
      let offset = 0;
      for (let page = 0; page < 18; page++) {
        const params = new URLSearchParams({
          where,
          outFields: '*',
          returnGeometry: 'true',
          outSR: '25830',
          returnZ: 'false',
          returnM: 'false',
          f: 'json'
        });
        if (layer.supportsPagination) {
          params.set('resultOffset', String(offset));
          params.set('resultRecordCount', String(pageSize));
        }
        let response, data;
        try {
          ({ response, data } = await fetchJsonWithTimeout(`${layer.url}?${params.toString()}`, {
            method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
          }, 6000, `Consulta ${layer.layerName} del Nomenclàtor`));
        } catch (error) {
          throw new Error(`No se ha podido consultar ${layer.layerName} del Nomenclàtor: ${error.message || 'conexión o CORS'}`);
        }
        if (!response.ok) throw new Error(`${layer.layerName} respondió HTTP ${response.status}.`);
        if (data.error) throw new Error(`${layer.layerName}: ${data.error.message || 'error REST sin detalle'}`);
        const rows = Array.isArray(data.features) ? data.features : [];
        rows.forEach((feature, index) => {
          const converted = arcgisLineFeatureToGeoJson(feature, offset + index);
          if (!converted) return;
          converted.properties.sourceLayer = layer.layerName;
          converted.properties.sourceTitle = layer.title;
          const props = converted.properties || {};
          const names = [props.name, ...(Array.isArray(props.nameVariants) ? props.nameVariants : [])].filter(Boolean);
          if (!names.some(candidate => ntvSearchNameMatches(candidate, requestedName))) return;
          const key = `${props.toponimoId || converted.id}|${normalizeSearchName(props.name)}|${JSON.stringify(converted.geometry.coordinates || [])}`;
          if (seen.has(key)) return;
          seen.add(key);
          if (ntvFeatureIsPath(converted)) matchingPaths.push(converted);
          else nameOnlyFallback.push(converted);
        });
        offset += rows.length;
        if (!layer.supportsPagination || !data.exceededTransferLimit || rows.length < pageSize) break;
      }
    } catch (error) {
      errors.push(error.message || String(error));
    }
  }

  if (matchingPaths.length) return matchingPaths;
  if (nameOnlyFallback.length) return nameOnlyFallback;
  if (errors.length === layerDescriptors.length) throw new Error(errors[0]);
  return [];
}

function preferMostDetailedNtvFeatures(features) {
  const bestRank = new Map();
  for (const feature of features || []) {
    const props = feature.properties || {};
    const identity = props.toponimoId
      ? `top:${props.toponimoId}`
      : `feature:${props.sourceLayer || ''}:${feature.id || props.objectId || normalizeNtvSearchName(props.name)}`;
    const rank = ntvLayerScaleRank(props.sourceLayer || '');
    const existing = bestRank.get(identity);
    if (existing === undefined || rank < existing) bestRank.set(identity, rank);
  }
  return (features || []).filter(feature => {
    const props = feature.properties || {};
    const identity = props.toponimoId
      ? `top:${props.toponimoId}`
      : `feature:${props.sourceLayer || ''}:${feature.id || props.objectId || normalizeNtvSearchName(props.name)}`;
    return ntvLayerScaleRank(props.sourceLayer || '') === bestRank.get(identity);
  });
}

async function fetchNtvNamedPlaces(requestedName) {
  const requested = String(requestedName || '').trim();
  if (!requested) return [];
  const layerDescriptors = await discoverNtvLineLayers();
  await discoverNtvPathCodes();
  const fieldSet = new Set(layerDescriptors.flatMap(layer => layer.nameFieldNames || []));
  const preferred = ['texto_normalizado', 'texto'];
  const fields = [
    ...preferred.filter(field => fieldSet.has(field)),
    ...[...fieldSet].filter(field => !preferred.includes(field)).sort((a, b) => {
      const rank = field => {
        const match = field.match(/^textos(\\d+)$/i);
        if (match) return Number(match[1]);
        return field === 'transcripcion' ? 10000 : 20000;
      };
      return rank(a) - rank(b);
    })
  ];
  if (!fields.length) throw new Error('Las capas lineales del Nomenclàtor no publican campos de nombre consultables.');

  const all = [];
  const seen = new Set();
  const errors = [];
  for (const field of fields) {
    const whereVariants = ntvSqlWhereVariants(field, requested);
    for (const where of whereVariants) {
      try {
        const found = await queryNtvArcgisWhere(where, requested);
        found.forEach(feature => {
          const props = feature.properties || {};
          const key = `${props.toponimoId || feature.id}|${props.sourceLayer || ''}|${normalizeSearchName(props.name)}|${JSON.stringify(feature.geometry.coordinates || [])}`;
          if (!seen.has(key)) { seen.add(key); all.push(feature); }
        });
      } catch (error) {
        errors.push(`${field}: ${error.message || String(error)}`);
      }
      // A result from a detailed path layer is sufficient for this field;
      // proceed to other label fields only to find alternate spellings / IDs.
      if (all.some(ntvFeatureIsPath)) break;
    }
    if (all.some(ntvFeatureIsPath) && fields.indexOf(field) === 0) {
      // Keep probing other available name fields: long alternate names may be
      // stored in a scale-specific `textosNNN` field rather than `texto`.
      continue;
    }
  }
  if (!all.length && errors.length) {
    throw new Error(`No se ha podido consultar el Nomenclàtor ICV. ${errors[0]}`);
  }
  const matching = all.filter(feature => {
    const props = feature.properties || {};
    const names = [props.name, ...(Array.isArray(props.nameVariants) ? props.nameVariants : [])].filter(Boolean);
    return names.some(candidate => ntvSearchNameMatches(candidate, requested));
  });
  return preferMostDetailedNtvFeatures(matching);
}

function ntvFeatureIsPath(feature) {
  const props = feature && feature.properties || {};
  if (!geometryLineParts(feature && feature.geometry).length) return false;
  const code = String(props.clave_top || '').trim().toUpperCase();
  // La codificación del NTV puede aparecer en forma base o con sufijo.
  // 30507: camí/corriol/senda; 30508: carrerada/cabanera; 30511: pista; 30515/30516: GR/PR.
  if (NTV_DISCOVERED_PATH_CODES.has(code) || NTV_PATH_CLASS_CODES.includes(code) || /^(30507[A-Z]?|30508[A-Z]?|30511[A-Z]?|30515[A-Z]?|30516[A-Z]?)$/.test(code)) return true;
  // En la capa lineal de escala 1:250.000 hay nombres de caminos que aparecen
  // con una subclase NTV no incluida en la lista corta de códigos. Si el propio
  // topónimo comienza por Camí/Camino/Senda/Assagador/Pista, se acepta como
  // camino salvo que la clase lo identifique expresamente como vía urbana o
  // transporte ferroviario.
  const name = normalizeNtvSearchName(ntvNameOfFeature(feature));
  const explicitPathName = /^(cami|senda|assagador|pista|carrerada|cabanera|sender|sendero)\b/.test(name);
  const explicitlyNonPath = /^(10202|30401[A-Z]?)$/.test(code);
  return explicitPathName && !explicitlyNonPath;
}


// GPS reverse lookup for named rural paths. The manual path search already
// uses NTV and IGN, but V61's GPS classifier queried only RedCarreteras. This
// reuses those official line sources spatially so a named path can be found
// even when it is absent from the ICV road-catalogue Camino class.
function buildNearbyNamedPathCandidates(features, userPoint, sourceType) {
  const groups = new Map();
  for (const feature of features || []) {
    const props = feature && (feature.properties || feature.attributes) || {};
    if (sourceType === 'ntv' && !ntvFeatureIsPath(feature)) continue;
    const name = sourceType === 'ntv'
      ? ntvNameOfFeature(feature)
      : (pathFeatureNamesFromProperties(props)[0] || '');
    if (!String(name || '').trim()) continue;
    const identity = normalizeNtvSearchName(name);
    if (!identity) continue;
    const id = getProperty(props, sourceType === 'ntv'
      ? ['toponimo_id', 'toponimoId', 'OBJECTID', 'objectid']
      : ['Vial_id', 'vial_id', 'id_tramo', 'OBJECTID', 'objectid'])
      || feature.id || feature.fid || '';
    const key = `${sourceType}|${identity}`;
    const parts = geometryLineParts(feature.geometry);
    if (!parts.length) continue;
    if (!groups.has(key)) groups.set(key, {
      id: String(id || key), name: String(name).trim(), props, features: [], parts: []
    });
    const group = groups.get(key);
    group.features.push(feature);
    group.parts.push(...parts);
    if (String(name).length > group.name.length) group.name = String(name).trim();
  }

  const candidates = [];
  for (const group of groups.values()) {
    const paths = mergeConnectedLines(group.parts, 3);
    const projection = nearestPath(userPoint, paths);
    if (!projection) continue;
    const selectedLine = projection.path || paths[projection.pathIndex];
    const start = selectedLine && selectedLine.length ? selectedLine[0] : null;
    const end = selectedLine && selectedLine.length ? selectedLine[selectedLine.length - 1] : null;
    candidates.push({
      kind: 'path',
      id: group.id,
      name: group.name,
      props: group.props,
      attributes: { source: sourceType === 'ntv' ? 'Nomenclàtor Toponímic ICV' : 'IGN/CNIG · Caminos y sendas' },
      paths,
      projection,
      featureCount: group.features.length,
      features: group.features,
      startCoordinates: start ? utm30ToLonLat(start[0], start[1]) : null,
      endCoordinates: end ? utm30ToLonLat(end[0], end[1]) : null,
      distanceFromStart: projection.along,
      totalLength: projection.total,
      segmentCount: group.features.length,
      source: sourceType === 'ntv' ? 'ICV · Nomenclàtor Toponímic' : 'IGN-CNIG · Caminos y sendas'
    });
  }
  return candidates.sort((a, b) => a.projection.distance - b.projection.distance);
}

async function queryNtvPathsNearPoint(userPoint, radiusMeters = 300) {
  const layers = await discoverNtvLineLayers();
  // Local-scale layers are ordered first by discoverNtvLineLayers(). Keep the
  // request bounded: detailed layers contain the relevant minor paths.
  const selectedLayers = (layers || []).slice(0, 6);
  if (!selectedLayers.length) throw new Error('No hay capas lineales del Nomenclàtor disponibles.');
  const bbox = {
    xmin: userPoint[0] - radiusMeters,
    ymin: userPoint[1] - radiusMeters,
    xmax: userPoint[0] + radiusMeters,
    ymax: userPoint[1] + radiusMeters,
    spatialReference: { wkid: 25830 }
  };
  const layerResults = await Promise.all(selectedLayers.map(async layer => {
    const pageSize = Math.min(800, Number(layer.maxRecordCount) || 800);
    const collected = [];
    let offset = 0;
    for (let page = 0; page < 2; page++) {
      const params = new URLSearchParams({
        where: '1=1',
        outFields: '*',
        returnGeometry: 'true',
        outSR: '25830',
        returnZ: 'false',
        returnM: 'false',
        geometry: JSON.stringify(bbox),
        geometryType: 'esriGeometryEnvelope',
        inSR: '25830',
        spatialRel: 'esriSpatialRelIntersects',
        resultRecordCount: String(pageSize),
        f: 'json'
      });
      if (layer.supportsPagination) params.set('resultOffset', String(offset));
      const { response, data } = await fetchJsonWithTimeout(`${layer.url}?${params.toString()}`, {
        method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
      }, 6500, `Consulta GPS ${layer.layerName} del Nomenclàtor`);
      if (!response.ok) throw new Error(`${layer.layerName} respondió HTTP ${response.status}`);
      if (data.error) throw new Error(data.error.message || `Error en ${layer.layerName}`);
      const rows = Array.isArray(data.features) ? data.features : [];
      rows.forEach((feature, index) => {
        const converted = arcgisLineFeatureToGeoJson(feature, offset + index);
        if (converted) {
          converted.properties.sourceLayer = layer.layerName;
          converted.properties.sourceTitle = layer.title;
          collected.push(converted);
        }
      });
      offset += rows.length;
      if (!layer.supportsPagination || !data.exceededTransferLimit || rows.length < pageSize) break;
    }
    return collected;
  }));
  return layerResults.flat();
}


function buildRasoAnchoredGpsPathCandidates(features, userPoint, anchor) {
  if (!anchor) return [];
  const parts = (features || []).flatMap(feature => geometryLineParts(feature && feature.geometry))
    .map(part => part.map(featureXY).filter(Boolean))
    .filter(part => part.length >= 2);
  const lines = mergeConnectedLines(parts, 3);
  const candidates = [];
  for (const line of lines) {
    const projection = projectOnLine(userPoint, line);
    if (!projection || projection.distance > CONFIG.pathSnapLimitMeters) continue;
    const references = pathLineReferenceProjections(line, anchor).filter(item => item.withinLimit);
    // Require at least two independent municipal/legal reference points so a
    // different unnamed Camino is not relabelled as Camino del Raso by chance.
    if (references.length < 2) continue;
    const start = line[0], end = line[line.length - 1];
    candidates.push({
      kind: 'path',
      id: 'camino-del-raso-reference',
      name: 'Camino del Raso',
      props: (features || []).find(feature =>
        geometryLineParts(feature && feature.geometry).some(part => part.length >= 2)
      )?.properties || {},
      attributes: { source: 'IGN-CNIG · geometría contrastada con referencias municipales y legales' },
      paths: [line],
      projection: { ...projection, path: line, pathIndex: 0 },
      featureCount: (features || []).length,
      features: features || [],
      startCoordinates: utm30ToLonLat(start[0], start[1]),
      endCoordinates: utm30ToLonLat(end[0], end[1]),
      distanceFromStart: projection.along,
      totalLength: polylineLength(line),
      segmentCount: parts.length,
      source: 'IGN-CNIG · Camino del Raso (referencias municipales/legales)',
      referencePointCount: references.length
    });
  }
  return candidates.sort((a, b) => a.projection.distance - b.projection.distance);
}

async function queryNearbyNamedPathFallback(userPoint, accuracy = 5) {
  const searchRadius = Math.max(220, Math.min(400, (Number(accuracy) || 5) * 5 + 160));
  const snapLimit = CONFIG.pathSnapLimitMeters;
  const errors = [];

  // IGN's national transport layer explicitly classifies features as Camino.
  try {
    const ignFeatures = await queryIgnCaminosLayer(
      '', { xy: userPoint }, false, searchRadius, 7500
    );
    const ignCandidates = buildNearbyNamedPathCandidates(ignFeatures, userPoint, 'ign');
    const nearestIgn = ignCandidates.find(candidate => candidate.projection.distance <= snapLimit);
    if (nearestIgn) return buildNearbyPathInfo(nearestIgn, 'IGN-CNIG · Caminos y sendas');
  } catch (error) {
    errors.push(`IGN: ${error.message || String(error)}`);
  }

  // The NTV line layers contain locally named paths that are not always coded
  // as Camino in RedCarreteras or in the national transport network.
  try {
    const ntvFeatures = await queryNtvPathsNearPoint(userPoint, searchRadius);
    const ntvCandidates = buildNearbyNamedPathCandidates(ntvFeatures, userPoint, 'ntv');
    const nearestNtv = ntvCandidates.find(candidate => candidate.projection.distance <= snapLimit);
    if (nearestNtv) return buildNearbyPathInfo(nearestNtv, 'ICV · Nomenclàtor Toponímic');
  } catch (error) {
    errors.push(`Nomenclàtor: ${error.message || String(error)}`);
  }

  // Camino del Raso has documented PAM IF 2025 and PRUG control references.
  // Some IGN features are geometrically correct but carry only a short label
  // or no matching full name; accept that line only when it passes at least
  // two independent published references and the GPS itself snaps to it.
  try {
    const rasoAnchor = osmPathOfficialReferenceAnchor('Camino del Raso');
    if (rasoAnchor && distance(userPoint, rasoAnchor.xy) <= 2500) {
      const rasoFeatures = await queryIgnCaminosLayer(
        'Camino del Raso', rasoAnchor, false, 2500, 10000
      );
      const rasoCandidates = buildRasoAnchoredGpsPathCandidates(rasoFeatures, userPoint, rasoAnchor);
      if (rasoCandidates.length) {
        const pathInfo = buildNearbyPathInfo(rasoCandidates[0], 'IGN-CNIG · referencias municipales y legales');
        pathInfo.layerName = 'IGN-CNIG · Camino del Raso';
        pathInfo.layerTitle = 'Camino del Raso · geometría contrastada con referencias públicas';
        pathInfo.continuity = `Geometría IGN contrastada con ${rasoCandidates[0].referencePointCount} referencias municipales/legales y ajustada a ${rasoCandidates[0].projection.distance.toFixed(1)} m del GPS.`;
        return pathInfo;
      }
    }
  } catch (error) {
    errors.push(`Referencia del Camino del Raso: ${error.message || String(error)}`);
  }
  return errors.length ? { status: 'not-found', error: errors.join(' · ') } : null;
}

function buildNearbyPathInfo(candidate, layerTitle) {
  const line = candidate.projection.path || candidate.paths[candidate.projection.pathIndex];
  return {
    status: 'found',
    layerName: candidate.source || layerTitle,
    layerTitle,
    name: candidate.name,
    distance: candidate.projection.distance,
    nearestName: candidate.name,
    nearestDistance: candidate.projection.distance,
    candidates: [candidate],
    attributes: candidate.attributes || {},
    startCoordinates: candidate.startCoordinates,
    endCoordinates: candidate.endCoordinates,
    distanceFromStart: candidate.distanceFromStart,
    totalLength: candidate.totalLength,
    segmentCount: candidate.segmentCount,
    componentCount: candidate.paths.length,
    reconstructed: candidate.features?.length > 1,
    fullVialRetrieved: false,
    continuity: `Geometría lineal próxima al GPS recuperada de ${layerTitle}; nombre publicado: ${candidate.name}.`,
    source: layerTitle
  };
}

function ntvNameOfFeature(feature, requestedName) {
  const props = feature && feature.properties || {};
  const names = [...new Set([props.name, ...(Array.isArray(props.nameVariants) ? props.nameVariants : [])]
    .filter(Boolean).map(value => String(value).trim()).filter(Boolean))];
  if (!names.length) return '';
  if (!requestedName) return names.sort((a, b) => b.length - a.length)[0];
  const requested = normalizeNtvSearchName(requestedName);
  const matching = names.filter(candidate => ntvSearchNameMatches(candidate, requestedName));
  if (!matching.length) return String(props.name || names[0]).trim();
  matching.sort((a, b) => {
    const aExact = normalizeNtvSearchName(a) === requested ? 1 : 0;
    const bExact = normalizeNtvSearchName(b) === requested ? 1 : 0;
    return bExact - aExact || b.length - a.length;
  });
  return matching[0];
}

function ntvPathGroupKey(feature, requestedName = '') {
  const props = feature && feature.properties || {};
  const sourceLayer = String(props.sourceLayer || 'capa lineal');
  // El mismo camino puede tener varios toponimoId al atravesar un límite
  // municipal. Se agrupan los tramos del mismo nombre y escala; después solo
  // se unen si sus extremos conectan geométricamente.
  const identity = normalizeNtvSearchName(requestedName || props.name || '');
  return `${sourceLayer}|${identity}`;
}

// V66: el PK geométrico se mide exclusivamente desde el primer vértice de la
// geometría publicada/reconstruida. No se ofrece el extremo contrario ni se
// desplaza el origen a referencias documentales intermedias.
function pathChainagePointFromPublishedStart(line, distanceMeters) {
  if (!Array.isArray(line) || line.length < 2 || !Number.isFinite(distanceMeters) || distanceMeters < 0) return null;
  const xy = pointAlongLine(line, distanceMeters);
  return xy ? { xy, direction: 'Desde el primer extremo de la geometría publicada/reconstruida' } : null;
}

// V67: integra las secciones publicadas por varias fuentes antes de calcular
// el PK. Las secciones pueden tener distintos IDs o sentidos de digitalización.
const PATH_GEOMETRY_JOIN_TOLERANCE_METERS = 6;

function cleanPathGeometryPart(part) {
  const coordinates = (part || []).map(featureXY).filter(Boolean).map(point => [Number(point[0]), Number(point[1])]);
  const clean = [];
  for (const point of coordinates) {
    if (!clean.length || distance(clean[clean.length - 1], point) > 0.05) clean.push(point);
  }
  return clean.length >= 2 ? clean : null;
}

function pathPartCanonicalKey(line, precision = 0.5) {
  const coords = (line || []).map(point => [Math.round(point[0] / precision), Math.round(point[1] / precision)]);
  const forward = JSON.stringify(coords);
  const reverse = JSON.stringify(coords.slice().reverse());
  return forward < reverse ? forward : reverse;
}

function pathLineCoveredBy(longer, shorter, toleranceMeters = 3.5) {
  const longLength = polylineLength(longer);
  const shortLength = polylineLength(shorter);
  if (!(longLength > shortLength + 1)) return false;
  if (shortLength > longLength * 0.985) return false;
  for (const fraction of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
    const point = pointAlongLine(shorter, shortLength * fraction);
    const projection = point && projectOnLine(point, longer);
    if (!projection || projection.distance > toleranceMeters) return false;
  }
  return true;
}

function slicePathLineByDistances(line, cuts) {
  const lengths = [0];
  for (let index = 1; index < line.length; index++) {
    lengths.push(lengths[index - 1] + distance(line[index - 1], line[index]));
  }
  const total = lengths[lengths.length - 1];
  const boundaries = [0, ...cuts.filter(value => value > 0.05 && value < total - 0.05), total]
    .sort((a, b) => a - b)
    .filter((value, index, values) => index === 0 || value - values[index - 1] > 0.05);
  const output = [];
  for (let partIndex = 0; partIndex < boundaries.length - 1; partIndex++) {
    const from = boundaries[partIndex], to = boundaries[partIndex + 1];
    const segment = [pointAlongLine(line, from)];
    for (let index = 1; index < line.length - 1; index++) {
      if (lengths[index] > from + 0.05 && lengths[index] < to - 0.05) segment.push(line[index].slice());
    }
    segment.push(pointAlongLine(line, to));
    if (segment.every(Boolean) && segment.length >= 2 && polylineLength(segment) > 0.05) output.push(segment);
  }
  return output;
}

function splitPathLinesAtEndpointJunctions(lines, toleranceMeters = PATH_GEOMETRY_JOIN_TOLERANCE_METERS) {
  const cuts = lines.map(() => []);
  const endpoints = [];
  lines.forEach((line, lineIndex) => {
    endpoints.push({ lineIndex, point: line[0] });
    endpoints.push({ lineIndex, point: line[line.length - 1] });
  });
  for (const endpoint of endpoints) {
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      if (lineIndex === endpoint.lineIndex) continue;
      const projection = projectOnLine(endpoint.point, lines[lineIndex]);
      if (!projection) continue;
      if (projection.distance <= toleranceMeters
        && projection.along > toleranceMeters * 0.5
        && projection.along < projection.total - toleranceMeters * 0.5) {
        cuts[lineIndex].push(projection.along);
      }
    }
  }
  return lines.flatMap((line, index) => slicePathLineByDistances(line, cuts[index]));
}

// Tras dividir en los puntos de solape, elimina las piezas equivalentes
// publicadas por varias fuentes. Esto evita que un tramo compartido se cuente
// dos veces y produzca ramales artificiales al volver a unir la geometría.
function pathPartsRepresentSameSegment(first, second, toleranceMeters = 3.5) {
  if (!Array.isArray(first) || !Array.isArray(second) || first.length < 2 || second.length < 2) return false;
  const firstLength = polylineLength(first);
  const secondLength = polylineLength(second);
  if (!firstLength || !secondLength) return false;
  if (Math.abs(firstLength - secondLength) > Math.max(2, Math.max(firstLength, secondLength) * 0.015)) return false;
  for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
    const firstPoint = pointAlongLine(first, firstLength * fraction);
    const secondPoint = pointAlongLine(second, secondLength * fraction);
    const firstToSecond = firstPoint && projectOnLine(firstPoint, second);
    const secondToFirst = secondPoint && projectOnLine(secondPoint, first);
    if (!firstToSecond || !secondToFirst
      || firstToSecond.distance > toleranceMeters
      || secondToFirst.distance > toleranceMeters) return false;
  }
  return true;
}

function deduplicateSplitPathParts(parts, toleranceMeters = 3.5) {
  const output = [];
  const canonical = new Set();
  for (const part of parts || []) {
    if (!Array.isArray(part) || part.length < 2) continue;
    const key = pathPartCanonicalKey(part, 0.25);
    if (canonical.has(key)) continue;
    if (output.some(existing => pathPartsRepresentSameSegment(existing, part, toleranceMeters))) continue;
    canonical.add(key);
    output.push(part);
  }
  return output;
}

function snapPathLineEndpoints(lines, toleranceMeters = PATH_GEOMETRY_JOIN_TOLERANCE_METERS) {
  const endpoints = [];
  lines.forEach((line, lineIndex) => {
    endpoints.push({ lineIndex, side: 0, point: line[0] });
    endpoints.push({ lineIndex, side: 1, point: line[line.length - 1] });
  });
  const parent = endpoints.map((_, index) => index);
  const find = value => parent[value] === value ? value : (parent[value] = find(parent[value]));
  const unite = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[rb] = ra; };
  for (let i = 0; i < endpoints.length; i++) {
    for (let j = i + 1; j < endpoints.length; j++) {
      if (endpoints[i].lineIndex === endpoints[j].lineIndex) continue;
      if (distance(endpoints[i].point, endpoints[j].point) <= toleranceMeters) unite(i, j);
    }
  }
  const clusters = new Map();
  endpoints.forEach((endpoint, index) => {
    const root = find(index);
    if (!clusters.has(root)) clusters.set(root, []);
    clusters.get(root).push(endpoint.point);
  });
  const snapped = lines.map(line => line.map(point => point.slice()));
  endpoints.forEach((endpoint, index) => {
    const cluster = clusters.get(find(index));
    if (cluster.length < 2) return;
    const average = [
      cluster.reduce((sum, point) => sum + point[0], 0) / cluster.length,
      cluster.reduce((sum, point) => sum + point[1], 0) / cluster.length
    ];
    snapped[endpoint.lineIndex][endpoint.side === 0 ? 0 : snapped[endpoint.lineIndex].length - 1] = average;
  });
  return snapped;
}

function pathSourcePriority(candidate) {
  const source = String(candidate && candidate.source || '').toLowerCase();
  if (/icv/.test(source)) return 0;
  if (/inspire|roadlink|idee/.test(source)) return 1;
  if (/ign|cnig/.test(source)) return 2;
  if (/openstreetmap|overpass/.test(source)) return 3;
  if (/cartociudad/.test(source)) return 4;
  return 5;
}

function orientPathLineFromPublishedParts(line, originalParts, toleranceMeters = PATH_GEOMETRY_JOIN_TOLERANCE_METERS, partPriorities = []) {
  if (!Array.isArray(line) || line.length < 2) return { line, method: 'No disponible' };
  const first = line[0], last = line[line.length - 1];
  // Respeta primero el orden de la fuente de mayor prioridad disponible
  // (ICV, IGN, OSM, CartoCiudad). No mezcla votos de fuentes que pueden
  // digitalizar el mismo vial en sentidos contrarios.
  const priorities = [...new Set((originalParts || []).map((_, index) => Number(partPriorities[index] ?? 99)))].sort((a, b) => a - b);
  for (const priority of priorities) {
    let firstVotes = 0, lastVotes = 0;
    for (let index = 0; index < (originalParts || []).length; index++) {
      if (Number(partPriorities[index] ?? 99) !== priority) continue;
      const part = originalParts[index];
      if (!Array.isArray(part) || part.length < 2) continue;
      if (distance(part[0], first) <= toleranceMeters) firstVotes++;
      else if (distance(part[0], last) <= toleranceMeters) lastVotes++;
    }
    const sourceLabel = ['ICV', 'IGN-CNIG', 'OpenStreetMap', 'CartoCiudad', 'otra fuente cartográfica'][priority] || 'fuente cartográfica';
    if (firstVotes > lastVotes) return { line, method: `orden de coordenadas publicado por ${sourceLabel}` };
    if (lastVotes > firstVotes) return { line: line.slice().reverse(), method: `orden de coordenadas publicado por ${sourceLabel}` };
  }

  // Fallback: sigue el primer sentido de la geometría de la fuente prioritaria
  // que tenga un extremo coincidente con el recorrido unido.
  for (const part of originalParts || []) {
    if (!Array.isArray(part) || part.length < 2) continue;
    if (distance(part[0], first) <= toleranceMeters) return { line, method: 'primer extremo de una geometría publicada' };
    if (distance(part[0], last) <= toleranceMeters) return { line: line.slice().reverse(), method: 'primer extremo de una geometría publicada' };
    if (distance(part[part.length - 1], first) <= toleranceMeters) return { line: line.slice().reverse(), method: 'primer extremo de una geometría publicada' };
    if (distance(part[part.length - 1], last) <= toleranceMeters) return { line, method: 'primer extremo de una geometría publicada' };
  }

  // Sin continuidad direccional publicada, no se puede afirmar cuál es el
  // inicio oficial. Se usa una orientación reproducible y queda etiquetada.
  const startIsFirst = first[1] < last[1] || (first[1] === last[1] && first[0] <= last[0]);
  return startIsFirst
    ? { line, method: 'orientación geométrica estable; la fuente no publica un origen oficial' }
    : { line: line.slice().reverse(), method: 'orientación geométrica estable; la fuente no publica un origen oficial' };
}
// V68: los servicios cartográficos pueden cortar una misma vía en límites
// administrativos y devolver secciones con extremos separados por pequeños
// huecos de digitalización. Se reconstruye la continuidad por geometría y
// dirección, sin utilizar el municipio ni el id de entidad como frontera.
const PATH_MUNICIPAL_GAP_MAX_METERS = 500;
const PATH_MUNICIPAL_GAP_MIN_ALIGNMENT = 0.82;

function pathEndpointOutwardVector(line, side) {
  if (!Array.isArray(line) || line.length < 2) return null;
  const endpoint = side === 0 ? line[0] : line[line.length - 1];
  const inner = side === 0 ? line[1] : line[line.length - 2];
  const dx = endpoint[0] - inner[0];
  const dy = endpoint[1] - inner[1];
  const length = Math.hypot(dx, dy);
  return length > 0.1 ? [dx / length, dy / length] : null;
}

function connectPathSegmentsAcrossMunicipalGaps(lines, maxGapMeters = PATH_MUNICIPAL_GAP_MAX_METERS) {
  const endpoints = [];
  (lines || []).forEach((line, lineIndex) => {
    if (!Array.isArray(line) || line.length < 2) return;
    for (const side of [0, 1]) {
      const point = side === 0 ? line[0] : line[line.length - 1];
      const outward = pathEndpointOutwardVector(line, side);
      if (outward) endpoints.push({ lineIndex, side, point: point.slice(0, 2), outward });
    }
  });

  const options = endpoints.map(() => []);
  for (let i = 0; i < endpoints.length; i++) {
    for (let j = i + 1; j < endpoints.length; j++) {
      const a = endpoints[i], b = endpoints[j];
      if (a.lineIndex === b.lineIndex) continue;
      const gap = distance(a.point, b.point);
      if (gap <= PATH_GEOMETRY_JOIN_TOLERANCE_METERS || gap > maxGapMeters) continue;
      const directionAB = [(b.point[0] - a.point[0]) / gap, (b.point[1] - a.point[1]) / gap];
      const directionBA = [-directionAB[0], -directionAB[1]];
      const alignA = a.outward[0] * directionAB[0] + a.outward[1] * directionAB[1];
      const alignB = b.outward[0] * directionBA[0] + b.outward[1] * directionBA[1];
      // The connector must continue away from the interior of both lines.
      // For a tiny seam, allow a sharper bend; for larger gaps require a
      // strongly aligned continuation to reject nearby parallel homonyms.
      const minimumAlignment = gap <= 40 ? 0.15 : PATH_MUNICIPAL_GAP_MIN_ALIGNMENT;
      if (alignA < minimumAlignment || alignB < minimumAlignment) continue;
      const score = gap + (1 - alignA) * 35 + (1 - alignB) * 35;
      options[i].push({ other: j, score, gap, alignA, alignB });
      options[j].push({ other: i, score, gap, alignA: alignB, alignB: alignA });
    }
  }

  const best = options.map(items => items.slice().sort((a, b) => a.score - b.score));
  const bridges = [];
  const used = new Set();
  for (let i = 0; i < best.length; i++) {
    if (used.has(i) || !best[i].length) continue;
    const first = best[i][0];
    const j = first.other;
    if (used.has(j) || !best[j].length || best[j][0].other !== i) continue;
    // Do not guess at a fork: if another endpoint is almost as plausible,
    // leave the two components separate so that the user can distinguish them.
    const ambiguous = index => best[index].length > 1
      && best[index][1].score - best[index][0].score < 18;
    if (ambiguous(i) || ambiguous(j)) continue;
    const a = endpoints[i].point;
    const b = endpoints[j].point;
    bridges.push({ line: [a.slice(), b.slice()], gapMeters: first.gap, endpointIndexes: [i, j] });
    used.add(i);
    used.add(j);
  }
  return bridges;
}

function pathCandidateLineMatchesRoute(routeLine, candidateLine, toleranceMeters = 12) {
  if (!Array.isArray(routeLine) || !Array.isArray(candidateLine)) return false;
  return pathLinesRepresentSameRoute(routeLine, candidateLine)
    || pathLineCoveredBy(routeLine, candidateLine, toleranceMeters)
    || pathLineCoveredBy(candidateLine, routeLine, toleranceMeters);
}

function pathPointAlongComponents(lines, distanceMeters) {
  let remaining = Math.max(0, Number(distanceMeters) || 0);
  for (const line of lines || []) {
    const length = polylineLength(line);
    if (!length) continue;
    if (remaining <= length) {
      const xy = pointAlongLine(line, remaining);
      return xy ? { xy, componentIndex: lines.indexOf(line), distanceOnComponent: remaining } : null;
    }
    remaining -= length;
  }
  const last = (lines || []).filter(line => Array.isArray(line) && line.length >= 2).slice(-1)[0];
  return last ? { xy: last[last.length - 1].slice(0, 2), componentIndex: (lines || []).indexOf(last), distanceOnComponent: polylineLength(last) } : null;
}

function reconstructCompletePathCandidates(candidates, name, targetKm, options = {}) {
  const orderedCandidates = (candidates || []).filter(candidate =>
    candidate && candidate.type === 'path' && Array.isArray(candidate.pathLine) && candidate.pathLine.length >= 2
  ).slice().sort((a, b) => pathSourcePriority(a) - pathSourcePriority(b));
  if (!orderedCandidates.length) throw new Error(`Las fuentes han encontrado el nombre «${name}», pero no han devuelto geometrías lineales utilizables.`);

  const originalParts = [];
  const originalPartPriorities = [];
  const canonical = new Set();
  for (const candidate of orderedCandidates) {
    const line = cleanPathGeometryPart(candidate.pathLine);
    if (!line) continue;
    const key = pathPartCanonicalKey(line, 0.5);
    if (canonical.has(key)) continue;
    canonical.add(key);
    originalParts.push(line);
    originalPartPriorities.push(pathSourcePriority(candidate));
  }
  if (!originalParts.length) throw new Error(`No hay geometrías lineales válidas para reconstruir «${name}».`);

  // Elimina fragmentos contenidos íntegramente en una geometría más larga.
  // Se conservan las extensiones y los recorridos homónimos independientes.
  const partsByLength = originalParts.slice().sort((a, b) => polylineLength(b) - polylineLength(a));
  const usefulParts = [];
  for (const part of partsByLength) {
    if (usefulParts.some(existing => pathLineCoveredBy(existing, part, 8))) continue;
    usefulParts.push(part);
  }

  const splitParts = splitPathLinesAtEndpointJunctions(usefulParts, PATH_GEOMETRY_JOIN_TOLERANCE_METERS);
  const uniqueSplitParts = deduplicateSplitPathParts(splitParts, 3.5);
  const snappedParts = snapPathLineEndpoints(uniqueSplitParts, PATH_GEOMETRY_JOIN_TOLERANCE_METERS);
  const municipalGapBridges = connectPathSegmentsAcrossMunicipalGaps(snappedParts);
  const mergeInput = [...snappedParts, ...municipalGapBridges.map(item => item.line)];
  const mergedLines = mergeConnectedLines(mergeInput, 0.5);

  const uniqueLines = [];
  for (const merged of mergedLines) {
    if (!merged || merged.length < 2 || polylineLength(merged) < 1) continue;
    if (uniqueLines.some(existing => pathLinesRepresentSameRoute(existing.line, merged))) continue;
    const orientation = orientPathLineFromPublishedParts(merged, originalParts, PATH_GEOMETRY_JOIN_TOLERANCE_METERS, originalPartPriorities);
    const routeIds = [...new Set(orderedCandidates.filter(candidate => candidate.pathRouteId
      && pathCandidateLineMatchesRoute(orientation.line, candidate.pathLine, 20))
      .map(candidate => String(candidate.pathRouteId)))];
    uniqueLines.push({ line: orientation.line, orientationMethod: orientation.method, routeIds });
  }

  // Consolida identidades enlazadas entre fuentes. Un camino puede cambiar
  // de id_vial/ Vial_id al cruzar municipios; si una geometría de continuidad
  // (por ejemplo la secuencia INSPIRE) enlaza ambos identificadores, se unen
  // sus conjuntos. Así no se devuelve una ficha distinta por cada código local.
  const identityParent = new Map();
  const ensureIdentity = id => { if (!identityParent.has(id)) identityParent.set(id, id); };
  const findIdentity = id => {
    ensureIdentity(id);
    const parent = identityParent.get(id);
    if (parent === id) return id;
    const root = findIdentity(parent);
    identityParent.set(id, root);
    return root;
  };
  const unionIdentity = (first, second) => {
    const a = findIdentity(first), b = findIdentity(second);
    if (a !== b) identityParent.set(b, a);
  };
  for (const item of uniqueLines) {
    const ids = [...new Set((item.routeIds || []).filter(Boolean))];
    ids.forEach(ensureIdentity);
    for (let index = 1; index < ids.length; index++) unionIdentity(ids[0], ids[index]);
  }

  // Una identidad oficial o secuencia ordenada puede contener varios
  // componentes publicados por separado. Se agrupan en una única ficha lógica
  // (MultiLineString cuando la fuente omite el conector), nunca por municipio.
  // No se dibujan enlaces rectos en huecos que ninguna fuente haya publicado.
  const routeBundles = [];
  const routeBundlesById = new Map();
  for (const item of uniqueLines) {
    const ids = [...new Set((item.routeIds || []).filter(Boolean))];
    const routeId = ids.length ? findIdentity(ids[0]) : '';
    if (!routeId) {
      routeBundles.push({ routeId: '', routeIds: [], lines: [item.line], orientationMethod: item.orientationMethod });
      continue;
    }
    let bundle = routeBundlesById.get(routeId);
    if (!bundle) {
      bundle = { routeId, routeIds: [], lines: [], orientationMethod: item.orientationMethod };
      routeBundlesById.set(routeId, bundle);
      routeBundles.push(bundle);
    }
    ids.forEach(id => { if (!bundle.routeIds.includes(id)) bundle.routeIds.push(id); });
    if (!bundle.lines.some(line => pathLinesRepresentSameRoute(line, item.line))) bundle.lines.push(item.line);
  }

  const locationOnly = options.locationOnly === true || targetKm === null || targetKm === undefined;
  const targetMeters = locationOnly ? null : Number(targetKm) * 1000;
  const results = [];
  for (const bundle of routeBundles) {
    const routeLines = bundle.lines.slice().filter(line => Array.isArray(line) && line.length >= 2);
    if (!routeLines.length) continue;
    const pathLength = routeLines.reduce((sum, line) => sum + polylineLength(line), 0);
    if (!locationOnly && pathLength + 0.01 < targetMeters) continue;
    const locationAlongMeters = locationOnly ? pathLength / 2 : Math.min(targetMeters, pathLength);
    const variant = pathPointAlongComponents(routeLines, locationAlongMeters);
    if (!variant || !variant.xy) continue;
    const point = utm30ToLonLat(variant.xy[0], variant.xy[1]);
    const related = orderedCandidates.filter(candidate => Array.isArray(candidate.pathLine)
      && (routeLines.some(line => pathCandidateLineMatchesRoute(line, candidate.pathLine, 20))
        || (bundle.routeIds || []).includes(String(candidate.pathRouteId || ''))));
    const base = related[0] || orderedCandidates[0];
    const lineBridges = municipalGapBridges.filter(bridge => routeLines.some(line => {
      const midpoint = [(bridge.line[0][0] + bridge.line[1][0]) / 2, (bridge.line[0][1] + bridge.line[1][1]) / 2];
      const projection = projectOnLine(midpoint, line);
      return Boolean(projection && projection.distance <= 1.5);
    }));
    const inferredGapMeters = lineBridges.reduce((sum, bridge) => sum + bridge.gapMeters, 0);
    const sources = [...new Set(related.map(candidate => candidate.source).filter(Boolean))];
    const sourceLabel = sources.length ? sources.join(' + ') : base.source;
    const sourcePartCount = related.reduce((sum, candidate) => sum + Number(candidate.segmentCount || 1), 0);
    const primaryLine = routeLines.slice().sort((a, b) => polylineLength(b) - polylineLength(a))[0];
    const firstLine = routeLines[0];
    const lastLine = routeLines[routeLines.length - 1];
    const allPublishedParts = routeLines.length > 1;
    results.push({
      ...base,
      name: name || base.name,
      point,
      pk: locationOnly ? null : targetKm,
      pathLocationMode: locationOnly,
      pathLocationAlongMeters: locationOnly ? locationAlongMeters : null,
      type: 'path',
      pathLine: primaryLine,
      pathLines: routeLines,
      pathLength,
      segmentCount: Math.max(sourcePartCount, usefulParts.length),
      source: sourceLabel,
      pathRouteId: (bundle.routeIds || []).join(' | ') || base.pathRouteId || '',
      pathRouteIds: bundle.routeIds || [],
      pathStartXY: firstLine[0].slice(0, 2),
      pathEndXY: lastLine[lastLine.length - 1].slice(0, 2),
      pathStartLonLat: utm30ToLonLat(firstLine[0][0], firstLine[0][1]),
      pathEndLonLat: utm30ToLonLat(lastLine[lastLine.length - 1][0], lastLine[lastLine.length - 1][1]),
      pathOriginMethod: bundle.orientationMethod,
      pathGeometryUnified: true,
      pathDisconnectedPartsCount: routeLines.length,
      pathReconstructedAcrossMunicipalGaps: lineBridges.length > 0,
      pathInferredGapCount: lineBridges.length,
      pathInferredGapMeters: inferredGapMeters,
      chainageDirection: 'Medición acumulada desde el inicio geométrico del recorrido publicado',
      method: locationOnly
        ? `Ubicación representativa situada a mitad de la longitud acumulada del recorrido completo (${bundle.orientationMethod}); no se ha calculado ningún punto kilométrico.`
        : `PK geométrico orientativo ${formatPk(targetKm)} medido desde el primer extremo de la geometría completa (${bundle.orientationMethod}); no es un PK oficial`,
      note: `${locationOnly ? 'La ubicación señalada es el punto medio geométrico del recorrido completo y se ofrece únicamente como referencia para situar el camino; no representa un PK. ' : ''}Se han consolidado las secciones del mismo itinerario en una única ficha (${usefulParts.length} líneas fuente y ${uniqueSplitParts.length} piezas topológicas únicas; ${pathLength.toFixed(1)} m de longitud total).${allPublishedParts ? ` La identidad oficial ${bundle.routeId} contiene ${routeLines.length} componentes lineales separados en los datos publicados; se presentan juntos como una única geometría MultiLineString y no se ha inventado trazado entre ellos.` : ''}${lineBridges.length ? ` Se han cosido ${lineBridges.length} hueco(s) de continuidad cartográfica, con ${inferredGapMeters.toFixed(1)} m de unión geométrica inferida; estos pequeños conectores no son trazado oficial publicado.` : ''} El origen del trazado se ha determinado mediante ${bundle.orientationMethod}.`
    });
  }
  if (!results.length) {
    const longest = Math.max(...uniqueLines.map(item => polylineLength(item.line)), 0);
    throw new Error(`Se han reconstruido ${uniqueLines.length} componente(s) para «${name}», pero ninguno alcanza el PK ${formatPk(targetKm)} desde el extremo inicial determinado. La longitud máxima reconstruida es ${(longest / 1000).toFixed(3)} km.`);
  }
  return results;
}

function pathLinesRepresentSameRoute(first, second) {
  if (!Array.isArray(first) || !Array.isArray(second) || first.length < 2 || second.length < 2) return false;
  const firstLength = polylineLength(first);
  const secondLength = polylineLength(second);
  if (!firstLength || !secondLength) return false;
  const lengthTolerance = Math.max(100, Math.max(firstLength, secondLength) * 0.05);
  if (Math.abs(firstLength - secondLength) > lengthTolerance) return false;
  const samples = 9;
  const compareOrientation = (a, b) => {
    for (let index = 0; index <= samples; index++) {
      const aPoint = pointAlongLine(a, firstLength * index / samples);
      const bPoint = pointAlongLine(b, secondLength * index / samples);
      if (!aPoint || !bPoint || distance(aPoint, bPoint) > 6) return false;
    }
    return true;
  };
  if (compareOrientation(first, second)) return true;
  return compareOrientation(first, second.slice().reverse());
}

function uniquePathCandidatesByCoordinates(candidates, toleranceMeters = 2) {
  const unique = [];
  for (const candidate of candidates || []) {
    const duplicate = unique.some(existing => {
      // The route geometry, not the calculated PK point, defines a path.
      // Two providers may digitize the same complete route in opposite
      // directions; that is still one selectable path, not two alternatives.
      if (Array.isArray(candidate.pathLine) && Array.isArray(existing.pathLine)) {
        return pathLinesRepresentSameRoute(candidate.pathLine, existing.pathLine);
      }
      if (!candidate.point || !existing.point) return false;
      return distance(lonLatToUtm30(candidate.point[0], candidate.point[1]), lonLatToUtm30(existing.point[0], existing.point[1])) <= toleranceMeters;
    });
    if (!duplicate) unique.push(candidate);
  }
  return unique;
}

function canonicalPathProvinceName(value) {
  const original = String(value || '').trim();
  const normalized = normalizeSearchName(original);
  if (!normalized) return '';
  // ICV, IGN and Nominatim do not always use the same language for the three
  // Valencian province names. Canonicalizing these aliases prevents a single
  // province from being split into separate selector groups.
  if (/\b(alicante|alacant)\b/.test(normalized)) return 'Alicante';
  if (/\b(castellon|castello)\b/.test(normalized)) return 'Castellón';
  if (/\bvalencia\b/.test(normalized)) return 'Valencia';
  return original;
}

function getPathCandidateProvince(candidate) {
  const routeProvinces = candidate && (candidate.routeProvinces || candidate.routeProvinceNames);
  if (Array.isArray(routeProvinces) && routeProvinces.length) {
    return [...new Set(routeProvinces.map(canonicalPathProvinceName).filter(Boolean))].join(', ');
  }
  const data = candidate && candidate.municipalityData || {};
  const direct = String(
    candidate && (candidate.province || candidate.provincia)
    || data.province || data.provincia
    || candidate && candidate.cartoCandidateMunicipality && candidate.cartoCandidateMunicipality.province
    || ''
  ).trim();
  if (direct) return canonicalPathProvinceName(direct);
  const label = String(candidate && candidate.municipality || '').trim();
  const parts = label.split(/[·,]/).map(value => value.trim()).filter(Boolean);
  return parts.length > 1 ? canonicalPathProvinceName(parts[parts.length - 1]) : '';
}

function getPathCandidateLocality(candidate) {
  const data = candidate && candidate.municipalityData || {};
  const direct = String(data.name || data.valencianName || candidate && candidate.locality || '').trim();
  if (direct) return direct;
  const label = String(candidate && candidate.municipality || '').trim();
  const parts = label.split(/[·,]/).map(value => value.trim()).filter(Boolean);
  return parts.length > 1 ? parts[0] : label;
}

function comparePathCandidatesByProvince(a, b) {
  const province = getPathCandidateProvince(a).localeCompare(getPathCandidateProvince(b), 'es');
  if (province) return province;
  const aPoint = a && a.point || [0, 0];
  const bPoint = b && b.point || [0, 0];
  return Number(aPoint[1] || 0) - Number(bPoint[1] || 0)
    || Number(aPoint[0] || 0) - Number(bPoint[0] || 0);
}

function filterPathCandidatesByProvince(candidates, provinceFilter) {
  const query = normalizeSearchName(provinceFilter);
  if (!query) return candidates || [];
  return (candidates || []).filter(candidate =>
    normalizeSearchName(getPathCandidateProvince(candidate)).includes(query)
    || query.includes(normalizeSearchName(getPathCandidateProvince(candidate)))
  );
}

function provinceFilterError(name, province) {
  return `Se ha encontrado el topónimo «${name}», pero no hay una geometría válida en la provincia «${province}». Comprueba la provincia y vuelve a intentarlo.`;
}

function requireProvinceDisambiguation(candidates, name, provinceFilter = '') {
  const source = candidates || [];
  // V67: los proveedores no pueden descartar un recorrido por el municipio o
  // provincia del punto provisional. La provincia se valida después contra
  // TODOS los polígonos que intersectan la geometría completa reconstruida.
  if (!provinceFilter) return source.slice().sort(comparePathCandidatesByProvince);
  const filtered = filterPathCandidatesByProvince(source, provinceFilter);
  if (!filtered.length) throw new Error(provinceFilterError(name, provinceFilter));
  return filtered;
}

async function searchPathPkNtv(name, targetKm, provinceFilter = '', useLocalAnchor = true) {
  const anchor = useLocalAnchor ? osmPathOfficialReferenceAnchor(name) : null;
  const features = await fetchNtvNamedPlaces(name);
  const accepted = features.filter(feature => {
    const props = feature.properties || {};
    const names = [props.name, ...(Array.isArray(props.nameVariants) ? props.nameVariants : [])].filter(Boolean);
    return names.some(candidate => ntvSearchNameMatches(candidate, name)) && ntvFeatureIsPath(feature);
  });
  if (!accepted.length) {
    throw new Error(`El Nomenclátor Toponímic Valencià no ha devuelto una geometría lineal para «${name}» (se buscan también equivalencias como Camino/Camí).`);
  }
  const groups = new Map();
  for (const feature of accepted) {
    const props = feature.properties || {};
    const sourceLayer = String(props.sourceLayer || 'capa lineal');
    // The same toponym ID is repeated in several generalized scale layers.
    // Never concatenate cv05/cv10/cv250 geometries into one artificial route.
    const identity = String(props.toponimoId || feature.id || `ntv-${groups.size}`);
    const key = ntvPathGroupKey(feature, name);
    if (!groups.has(key)) groups.set(key, {
      name: ntvNameOfFeature(feature, name) || name,
      sourceLayer, features: [], parts: [], props
    });
    const group = groups.get(key);
    group.features.push(feature);
    group.parts.push(...geometryLineParts(feature.geometry));
  }
  for (const group of groups.values()) {
    const uniqueParts = new Map();
    for (const part of group.parts) {
      const forward = JSON.stringify(part.map(point => point.map(value => Number(value.toFixed(2)))));
      const reverse = JSON.stringify(part.slice().reverse().map(point => point.map(value => Number(value.toFixed(2)))));
      const key = forward < reverse ? forward : reverse;
      if (!uniqueParts.has(key)) uniqueParts.set(key, part);
    }
    group.parts = [...uniqueParts.values()];
  }
  const distanceMeters = targetKm * 1000;
  const provisional = [];
  const lengths = [];
  for (const group of groups.values()) {
    const lines = mergeConnectedLines(group.parts, 2);
    for (const line of lines) {
      const length = polylineLength(line);
      if (length > 0) lengths.push(length);
      if (distanceMeters > length + 0.01) continue;
      const sourceLayer = group.sourceLayer;
      const referenceProjection = anchor ? bestPathReferenceProjection(line, anchor) : null;
      if (anchor && (!referenceProjection || !referenceProjection.withinLimit)) continue;
      const lineVariants = [pathChainagePointFromPublishedStart(line, Math.min(distanceMeters, length))].filter(Boolean);
      for (const variant of lineVariants) {
        const xy = variant.xy;
        if (!xy) continue;
        provisional.push({
          xy, point: utm30ToLonLat(xy[0], xy[1]),
          method: `PK geométrico medido ${variant.direction.toLowerCase()}; el Nomenclàtor no publica un PK cero oficial`,
          chainageDirection: variant.direction,
          referenceMunicipality: variant.referenceMunicipality || '',
          name: group.name, pk: targetKm, type: 'path', source: `ICV · Nomenclàtor Toponímic Valencià (ArcGIS REST · ${sourceLayer})`,
          layerName: sourceLayer, pathLength: length, pathLine: line, segmentCount: group.features.length,
          note: 'El Nomenclàtor no publica un PK cero oficial para este camino. La distancia se acumula siguiendo el orden de coordenadas de la geometría publicada, desde su primer extremo; no se ofrece una orientación alternativa.'
        });
      }
    }
  }
  const unique = uniquePathCandidatesByCoordinates(provisional, 2);
  if (!unique.length) {
    const longest = lengths.length ? Math.max(...lengths) : 0;
    throw new Error(`El Nomenclátor reconoce «${name}» en una capa lineal, pero ninguna geometría alcanza el PK ${formatPk(targetKm)}. Longitud máxima recuperada: ${(longest / 1000).toFixed(2)} km.`);
  }
  const resolved = await mapWithConcurrency(unique, 2, async candidate => {
    const municipality = await municipalityAtPoint(candidate.xy, candidate.referenceMunicipality || (anchor && anchor.municipalityName) || '').catch(() => null);
    const label = municipality ? [municipality.name, municipality.province].filter(Boolean).join(' · ') : 'Municipio no disponible';
    const { xy: _xy, ...result } = candidate;
    return {
      ...result, municipality: label,
      municipalityCode: municipality && municipality.code || '',
      municipalityData: municipality || null,
      note: `${candidate.note} Término municipal del punto PK: ${label}.`
    };
  });
  const provinceMatched = requireProvinceDisambiguation(resolved, name, provinceFilter);
  return provinceMatched.sort(comparePathCandidatesByProvince);
}

const MUNICIPALITY_QUERY_URL = 'https://carto.icv.gva.es/arcgis/rest/services/0105_delimitaciones/0105_Delimitaciones/MapServer/0/query';

function representativePointForFeature(feature) {
  const parts = geometryLineParts(feature && feature.geometry);
  const lines = mergeConnectedLines(parts, 3);
  if (!lines.length) return null;
  const longest = lines.slice().sort((a, b) => polylineLength(b) - polylineLength(a))[0];
  return pointAlongLine(longest, polylineLength(longest) / 2);
}

const IGN_MUNICIPALITY_QUERY_URL = 'https://certiserviciosgis.ign.es/servicios/rest/services/signa/Unidades_Administrativas/MapServer/15/query';

function municipalityNameMatchesPreferred(name, preferredMunicipality) {
  const preferred = normalizeSearchName(preferredMunicipality || '');
  return Boolean(preferred && normalizeSearchName(name || '') === preferred);
}

async function municipalityAtPointIgn(point, preferredMunicipality = '') {
  // IGN SignA stores its municipal polygons in ETRS89 geographic coordinates.
  // Transform the point locally and query in the layer's native CRS rather
  // than relying on an ArcGIS on-the-fly transform from UTM.
  const lonLat = utm30ToLonLat(point[0], point[1]);
  const params = new URLSearchParams({
    where: '1=1',
    geometry: JSON.stringify({ x: lonLat[0], y: lonLat[1], spatialReference: { wkid: 4258 } }),
    geometryType: 'esriGeometryPoint',
    inSR: '4258',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'codine,nombre,provincia',
    returnGeometry: 'false',
    f: 'json'
  });
  const { response, data } = await fetchJsonWithTimeout(`${IGN_MUNICIPALITY_QUERY_URL}?${params.toString()}`, {
    method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
  }, 6500, 'Consulta de municipios IGN-CNIG');
  if (!response.ok || data.error) throw new Error(data.error && data.error.message || `IGN municipios HTTP ${response.status}`);
  const records = (data.features || []).map(feature => feature.attributes || {}).filter(attributes => attributes.nombre);
  const attributes = records.find(record => municipalityNameMatchesPreferred(record.nombre, preferredMunicipality)) || records[0];
  if (!attributes) return null;
  return {
    code: String(attributes.codine || '').trim(),
    name: String(attributes.nombre || '').trim(),
    valencianName: String(attributes.nombre || '').trim(),
    province: String(attributes.provincia || '').trim(),
    source: 'IGN-CNIG · Registro Central de Cartografía'
  };
}

async function municipalityAtPoint(point, preferredMunicipality = '') {
  if (!Array.isArray(point) || point.length < 2) return null;
  const preferred = String(preferredMunicipality || '').trim();
  const cacheKey = `${point[0].toFixed(2)},${point[1].toFixed(2)}|${normalizeSearchName(preferred)}`;
  if (state.municipalityCache.has(cacheKey)) return state.municipalityCache.get(cacheKey);

  const params = new URLSearchParams({
    where: '1=1',
    geometry: JSON.stringify({ x: point[0], y: point[1], spatialReference: { wkid: 25830 } }),
    geometryType: 'esriGeometryPoint',
    inSR: '25830',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'cod_ine_mun,nom_mun_cas,nom_mun_val,provincia,comarca',
    returnGeometry: 'false',
    returnExceededLimitFeatures: 'false',
    f: 'json'
  });
  let municipalityIcv = null;
  let municipalityIgn = null;
  let icvError = null;
  let ignError = null;
  try {
    const { response, data } = await fetchJsonWithTimeout(`${MUNICIPALITY_QUERY_URL}?${params.toString()}`, {
      method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
    }, 5500, 'Consulta de municipio ICV');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (data.error) throw new Error(data.error.message || 'error del servicio');
    const records = (data.features || []).map(feature => feature.attributes || {}).filter(attributes => attributes.nom_mun_cas || attributes.nom_mun_val);
    const attributes = records.find(record => municipalityNameMatchesPreferred(record.nom_mun_cas || record.nom_mun_val, preferred)) || records[0];
    if (attributes) municipalityIcv = {
      code: String(attributes.cod_ine_mun || '').trim(),
      name: String(attributes.nom_mun_cas || attributes.nom_mun_val || '').trim(),
      valencianName: String(attributes.nom_mun_val || '').trim(),
      province: String(attributes.provincia || '').trim(),
      comarca: String(attributes.comarca || '').trim(),
      source: 'ICV · delimitaciones municipales'
    };
  } catch (error) {
    icvError = error;
  }

  // For a path tied to a published municipal reference, cross-check with the
  // IGN Register of Administrative Units even when ICV has returned a name.
  // If Rojales is actually among the official polygons intersecting this
  // point, prefer it; never infer Rojales from distance alone.
  if (preferred || !municipalityIcv) {
    try { municipalityIgn = await municipalityAtPointIgn(point, preferred); }
    catch (error) { ignError = error; }
  }

  let municipality = null;
  if (preferred && municipalityNameMatchesPreferred(municipalityIgn && municipalityIgn.name, preferred)) {
    municipality = municipalityIgn;
  } else if (preferred && municipalityNameMatchesPreferred(municipalityIcv && municipalityIcv.name, preferred)) {
    municipality = municipalityIcv;
  } else {
    municipality = municipalityIcv || municipalityIgn;
  }
  if (!municipality && icvError && ignError) {
    throw new Error(`No se han podido verificar los límites municipales en ICV ni IGN: ${icvError.message}; ${ignError.message}`);
  }
  if (municipality && municipality.name) {
    state.municipalityCache.set(cacheKey, municipality);
    return municipality;
  }
  return null;
}
async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

// V50/V51/V53: la cartografía vectorial oficial CV05 (1:5.000) publica la capa
// CV05ComuRed. Sus campos TEXTO e ID_TOPO enlazan la geometría con el NTV;
// FICHA clasifica el elemento lineal. Es la fuente de mayor detalle para
// caminos locales que no aparecen en las capas generalizadas del Nomenclátor.
const CV05_PATH_FICHAS = new Set([
  'COM03', 'COM04', 'COM12', 'COM14', 'COM60', 'COM160',
  'COM162', 'COM163', 'COM166', 'COM80'
]);

function normalizeCv05Fichas(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '');
}

async function discoverCv05ComuRedLayer() {
  if (state.cv05ComuRedLayer) return state.cv05ComuRedLayer;
  const serviceUrl = CONFIG.cv05WfsUrl;
  const advertised = [];
  const errors = [];
  const versions = [
    { version: '2.0.0', parameter: 'typeNames' },
    { version: '1.1.0', parameter: 'typeName' },
    { version: '1.0.0', parameter: 'typeName' },
    { version: '', parameter: '' }
  ];
  const normalized = value => String(value || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  const isServiceException = xml => Array.from(xml.getElementsByTagNameNS('*', '*')).some(node =>
    ['ExceptionReport', 'ServiceExceptionReport', 'ExceptionText', 'ServiceException'].includes(xmlLocalName(node))
  );
  for (const variant of versions) {
    try {
      const params = new URLSearchParams({ service: 'WFS', request: 'GetCapabilities' });
      if (variant.version) params.set('version', variant.version);
      const { response, body: xmlText } = await fetchTextWithTimeout(`${serviceUrl}?${params.toString()}`, {
        method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
      }, 4500, 'Descubrimiento CV05');
      if (!response.ok) { errors.push(`GetCapabilities ${variant.version || 'predeterminada'}: HTTP ${response.status}`); continue; }
      const xml = new DOMParser().parseFromString(xmlText, 'application/xml');
      if (xml.querySelector('parsererror')) { errors.push(`GetCapabilities ${variant.version || 'predeterminada'}: XML no válido`); continue; }
      if (isServiceException(xml)) { errors.push(`GetCapabilities ${variant.version || 'predeterminada'}: ${wfsExceptionText(xmlText)}`); continue; }
      for (const featureType of Array.from(xml.getElementsByTagNameNS('*', 'FeatureType'))) {
        const name = getXmlChildText(featureType, 'Name');
        if (name && normalized(name).endsWith('cv05comured')) advertised.push(name);
      }
      // A valid GetCapabilities document is authoritative for that service:
      // if CV05ComuRed is absent, repeat requests with other WFS versions will
      // not make a disabled layer appear. Stop rather than wasting 3 more waits.
      if (advertised.length || xml.getElementsByTagNameNS('*', 'FeatureType').length) break;
    } catch (error) {
      errors.push(`GetCapabilities ${variant.version || 'predeterminada'}: ${error.message || error}`);
    }
  }
  const uniqueNames = [...new Set(advertised)];
  if (!uniqueNames.length) {
    throw new Error(`El servicio 0101_BCV05 no anuncia CV05ComuRed en GetCapabilities. Aunque la capa está descrita en la documentación técnica CV05, el WFS actual no la publica con un nombre consultable; no se enviarán typenames supuestos. ${errors.slice(0, 3).join(' | ')}`);
  }
  const schemaVariants = [
    { version: '2.0.0', parameter: 'typeNames' },
    { version: '1.1.0', parameter: 'typeName' },
    { version: '1.0.0', parameter: 'typeName' }
  ];
  const schemaErrors = [];
  for (const typeName of uniqueNames) {
    for (const variant of schemaVariants) {
      try {
        const params = new URLSearchParams({ service: 'WFS', version: variant.version, request: 'DescribeFeatureType' });
        params.set(variant.parameter, typeName);
        const { response, body: xmlText } = await fetchTextWithTimeout(`${serviceUrl}?${params.toString()}`, {
          method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
        }, 6500, 'Esquema CV05');
        if (!response.ok) { schemaErrors.push(`${typeName} (${variant.version}): HTTP ${response.status}`); continue; }
        const xml = new DOMParser().parseFromString(xmlText, 'application/xml');
        if (xml.querySelector('parsererror') || isServiceException(xml)) {
          schemaErrors.push(`${typeName} (${variant.version}): ${wfsExceptionText(xmlText) || 'respuesta XML no válida'}`);
          continue;
        }
        const root = xml.documentElement;
        if (xmlLocalName(root).toLowerCase() !== 'schema'
          || !String(root.namespaceURI || '').includes('http://www.w3.org/2001/XMLSchema')) {
          schemaErrors.push(`${typeName} (${variant.version}): la respuesta no es un XML Schema`);
          continue;
        }
        const fields = Array.from(xml.getElementsByTagNameNS('*', 'element'))
          .map(node => String(node.getAttribute('name') || '').trim()).filter(Boolean);
        const fieldKeys = new Set(fields.map(normalized));
        if (!fieldKeys.has('texto') || !fieldKeys.has('ficha') || !fieldKeys.has('idtopo')) {
          schemaErrors.push(`${typeName}: faltan TEXTO/FICHA/ID_TOPO (${fields.slice(0, 12).join(', ')})`);
          continue;
        }
        state.cv05ComuRedLayer = {
          name: typeName,
          fields,
          textField: fields.find(field => normalized(field) === 'texto'),
          fichaField: fields.find(field => normalized(field) === 'ficha'),
          idTopoField: fields.find(field => normalized(field) === 'idtopo'),
          claveTopField: fields.find(field => normalized(field) === 'clavetop') || ''
        };
        return state.cv05ComuRedLayer;
      } catch (error) {
        schemaErrors.push(`${typeName} (${variant.version}): ${error.message || error}`);
      }
    }
  }
  throw new Error(`El WFS anuncia ${uniqueNames.join(', ')}, pero DescribeFeatureType no ha confirmado los campos TEXTO/FICHA/ID_TOPO. ${schemaErrors.slice(0, 4).join(' | ')}`);
}

function cv05FeatureNameVariants(props) {
  const values = [];
  for (const [key, value] of Object.entries(props || {})) {
    if (/^(texto|texto_normalizado|textos\d+|nombre|name|toponimo|top[oò]nim)$/i.test(String(key))
      && value !== null && value !== undefined && String(value).trim()) {
      values.push(...ntvFieldNameVariants(value));
    }
  }
  return [...new Set(values.map(value => String(value).trim()).filter(Boolean))];
}

function cv05FeatureIsPath(feature) {
  const props = feature && feature.properties || {};
  const ficha = normalizeCv05Fichas(getProperty(props, ['FICHA']));
  const topCode = String(getProperty(props, ['CLAVE_TOP', 'clave_top']) || '').trim().toUpperCase();
  const names = cv05FeatureNameVariants(props);
  const explicitPathName = names.some(name => /^(?:camino|cami|camin|senda|sendero|sender|assagador|pista|carrerada|cabanera)\b/i.test(normalizeNtvSearchName(name)));
  const pathToponym = NTV_PATH_CLASS_CODES.includes(topCode)
    || /^(30507[A-Z]?|30508[A-Z]?|30511[A-Z]?|30515[A-Z]?|30516[A-Z]?)$/.test(topCode);
  // COM02 describe la superficie física (carretera asfaltada), no el nombre
  // del vial. Un eje asfaltado rotulado «Camino/Camí ...» sigue siendo el camino
  // solicitado; se admite solo con topónimo explícito, nunca por ser COM02 sin más.
  return pathToponym || CV05_PATH_FICHAS.has(ficha) || (['COM02', 'COM73'].includes(ficha) && explicitPathName);
}

async function fetchCv05NamedPathFeatures(requestedName) {
  const layer = await discoverCv05ComuRedLayer();
  const variants = ntvSqlSearchVariants(requestedName).slice(0, 6);
  const found = [];
  const errors = [];
  for (const variant of variants) {
    try {
      const cqlFallback = `${layer.textField} ILIKE '%${escapeCqlValue(variant)}%'`;
      const rows = await fetchWfsFiltered(
        layer.name,
        version => buildWfsLikeFilter(layer.textField, variant, version),
        10000,
        cqlFallback,
        true,
        CONFIG.cv05WfsUrl
      );
      found.push(...rows);
    } catch (error) {
      errors.push(error.message || String(error));
      if (/No se puede conectar con el WFS del ICV|tiempo de espera agotado/i.test(error.message || '')) break;
    }
  }
  const unique = uniqueFeaturesByGeometry(found).filter(feature => {
    const props = feature.properties || {};
    const names = cv05FeatureNameVariants(props);
    return names.some(actual => ntvSearchNameMatches(actual, requestedName))
      && geometryLineParts(feature.geometry).length > 0
      && cv05FeatureIsPath(feature);
  });
  if (!unique.length) {
    const detail = errors.length ? ` Detalle del servicio CV05: ${errors[0]}` : '';
    throw new Error(`CV05ComuRed no ha devuelto tramos lineales clasificados como camino para el topónimo exacto «${requestedName}». Se han consultado TEXTO y la clasificación FICHA/CLAVE_TOP.${detail}`);
  }
  return { layer, features: unique };
}

// CV05: fuente autonómica de detalle 1:5.000. En la búsqueda manual de
// caminos solo se recuperan sus líneas: no se calcula PK ni se filtra cada
// sección por municipio/provincia. La selección provincial se aplica después
// sobre la geometría reconstruida y su cobertura administrativa completa.
async function searchPathGeometryCv05(name) {
  const { layer, features } = await fetchCv05NamedPathFeatures(name);
  const candidates = [];
  for (const feature of features) {
    const props = feature.properties || {};
    const names = cv05FeatureNameVariants(props);
    const actualName = names.find(value => ntvSearchNameMatches(value, name)) || name;
    const idTopo = String(getProperty(props, ['ID_TOPO', 'id_topo']) || '').trim();
    const ficha = normalizeCv05Fichas(getProperty(props, ['FICHA']));
    for (const rawPart of geometryLineParts(feature.geometry)) {
      const line = cleanPathGeometryPart(rawPart);
      if (!line || polylineLength(line) < 1) continue;
      candidates.push({
        type: 'path', name: actualName, officialFeatureName: actualName,
        source: 'ICV · Cartografía oficial CV05 (1:5.000) · CV05ComuRed',
        layerName: layer.name, toponymId: idTopo, featureClass: ficha,
        pathLine: line, segmentCount: 1,
        pathRouteId: idTopo ? `icv-cv05-toponimo:${idTopo}` : '',
        note: 'Tramo lineal recuperado de la cartografía oficial CV05 1:5.000. Se incorpora a la reconstrucción intermunicipal junto con las fuentes IGN/INSPIRE; el municipio no se utiliza como límite del camino.'
      });
    }
  }
  if (!candidates.length) throw new Error(`CV05ComuRed no ha devuelto tramos lineales utilizables para «${name}».`);
  return candidates;
}

async function cv05FeatureHasProvincePart(feature, provinceFilter) {
  if (!provinceFilter) return true;
  const query = normalizeSearchName(provinceFilter);
  const lines = geometryLineParts(feature && feature.geometry).flatMap(part => mergeConnectedLines([part], 2));
  const samples = [];
  for (const line of lines) {
    const length = polylineLength(line);
    if (length <= 0) continue;
    for (const fraction of [0.2, 0.5, 0.8]) {
      const point = pointAlongLine(line, length * fraction);
      if (point) samples.push(point);
    }
  }
  const unique = [];
  for (const point of samples) if (!unique.some(other => distance(other, point) < 2)) unique.push(point);
  let verifiedSamples = 0;
  for (const point of unique) {
    const administrativeArea = await municipalityAtPoint(point).catch(() => null);
    if (!administrativeArea) continue;
    verifiedSamples++;
    const actualProvince = normalizeSearchName(administrativeArea.province || '');
    if (actualProvince && (actualProvince.includes(query) || query.includes(actualProvince))) return true;
  }
  // null means that none of the administrative point checks was verifiable;
  // it must not be reported as a confirmed absence from the province.
  return verifiedSamples ? false : null;
}

async function searchPathPkCv05(name, targetKm, provinceFilter = '') {
  const { layer, features: allFeatures } = await fetchCv05NamedPathFeatures(name);
  // Si el usuario indicó provincia, quitar antes del cálculo los tramos que
  // pertenecen por completo a otras provincias. Se muestrean tres puntos por
  // geometría para no perder una línea que cruce un límite provincial.
  const provinceChecks = provinceFilter
    ? await mapWithConcurrency(allFeatures, 6, feature => cv05FeatureHasProvincePart(feature, provinceFilter))
    : [];
  const features = provinceFilter
    ? allFeatures.filter((feature, index) => provinceChecks[index] === true)
    : allFeatures;
  if (!features.length && provinceFilter && provinceChecks.every(value => value === null)) {
    throw new Error(`CV05ComuRed sí devolvió geometrías para «${name}», pero el servicio administrativo no ha permitido verificar si pertenecen a «${provinceFilter}». No se mostrarán ubicaciones sin provincia comprobada.`);
  }
  if (!features.length) throw new Error(`CV05ComuRed sí devolvió el topónimo «${name}», pero no hay tramos de esa geometría dentro de la provincia «${provinceFilter}».`);
  const groups = new Map();
  for (const feature of features) {
    const props = feature.properties || {};
    const idTopo = String(getProperty(props, ['ID_TOPO', 'id_topo']) || '').trim();
    const nameValue = cv05FeatureNameVariants(props).find(value => ntvSearchNameMatches(value, name)) || name;
    // CV05 may assign different ID_TOPO values to the same named path on
    // opposite sides of a municipal boundary. Pool by topónimo first; the
    // connected-line reconstruction below keeps disconnected homonyms apart.
    const key = `name:${normalizeNtvSearchName(name)}`;
    if (!groups.has(key)) groups.set(key, {
      idTopos: new Set(), name: nameValue, features: [], parts: [], fichas: new Set()
    });
    const group = groups.get(key);
    if (idTopo) group.idTopos.add(idTopo);
    group.features.push(feature);
    group.parts.push(...geometryLineParts(feature.geometry));
    const ficha = normalizeCv05Fichas(getProperty(props, ['FICHA']));
    if (ficha) group.fichas.add(ficha);
  }

  const provisional = [];
  const lengths = [];
  for (const group of groups.values()) {
    const dedupedParts = new Map();
    for (const part of group.parts) {
      const coords = part.map(featureXY).filter(Boolean).map(point => [Number(point[0].toFixed(2)), Number(point[1].toFixed(2))]);
      if (coords.length < 2) continue;
      const forward = JSON.stringify(coords);
      const reverse = JSON.stringify(coords.slice().reverse());
      const key = forward < reverse ? forward : reverse;
      if (!dedupedParts.has(key)) dedupedParts.set(key, part);
    }
    const lines = mergeConnectedLines([...dedupedParts.values()], 2);
    for (const line of lines) {
      const length = polylineLength(line);
      if (length > 0) lengths.push(length);
      if (length + 0.01 < targetKm * 1000) continue;
      for (const variant of [pathChainagePointFromPublishedStart(line, Math.min(targetKm * 1000, length))].filter(Boolean)) {
        if (!variant.xy) continue;
        provisional.push({
          xy: variant.xy,
          point: utm30ToLonLat(variant.xy[0], variant.xy[1]),
          name: group.name,
          pk: targetKm,
          type: 'path',
          source: 'ICV · Cartografía oficial CV05 (1:5.000) · CV05ComuRed',
          layerName: layer.name,
          toponymId: [...group.idTopos].join(', '),
          pathLength: length, pathLine: line,
          segmentCount: group.features.length,
          featureClasses: [...group.fichas],
          chainageDirection: variant.direction,
          method: `PK geométrico medido ${variant.direction.toLowerCase()} sobre la geometría CV05 de 1:5.000; no es un PK oficial`,
          note: 'La geometría procede de CV05ComuRed (cartografía oficial ICV 1:5.000), agrupada por ID_TOPO y conectada por sus extremos. El Nomenclàtor no publica un PK cero oficial para este camino; la distancia se mide siguiendo el orden de coordenadas desde el primer extremo de la geometría publicada.'
        });
      }
    }
  }

  const unique = uniquePathCandidatesByCoordinates(provisional, 2);
  if (!unique.length) {
    const longest = lengths.length ? Math.max(...lengths) : 0;
    throw new Error(`CV05ComuRed reconoce el topónimo «${name}», pero ninguna geometría conectada alcanza ${formatPk(targetKm)}. Longitud máxima recuperada: ${(longest / 1000).toFixed(2)} km.`);
  }

  const resolved = await mapWithConcurrency(unique, 6, async candidate => {
    let municipality = null;
    try { municipality = await municipalityAtPoint(candidate.xy); } catch (_) { /* requireProvinceDisambiguation rechaza el punto no verificado. */ }
    const label = municipality ? [municipality.name, municipality.province].filter(Boolean).join(' · ') : 'Municipio no disponible';
    const { xy: _xy, ...result } = candidate;
    return {
      ...result,
      municipality: label,
      municipalityCode: municipality && municipality.code || '',
      municipalityData: municipality || null,
      note: `${candidate.note} Término municipal del punto PK: ${label}.`
    };
  });
  const filtered = requireProvinceDisambiguation(resolved, name, provinceFilter);
  return filtered.sort(comparePathCandidatesByProvince);
}

function escapeOverpassRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function osmPathNameAliases(name) {
  const raw = String(name || '').trim();
  const aliases = [
    raw,
    raw.replace(/^Camino\b/i, 'Camí').replace(/^Camins?\b/i, 'Camí'),
    raw.replace(/^Camí\b/i, 'Camino')
  ];
  // El Plan Municipal de Rojales (2025) registra el mismo vial como
  // «Camino El Raso». La capa nacional puede conservar el topónimo corto.
  const normalized = normalizeNtvSearchName(raw);
  if (/^cami(?:no)?\s+del\s+raso$/i.test(normalized)) {
    aliases.push('Camino El Raso', 'Camí El Raso', 'Camí del Raso', 'El Raso');
  }
  if (/^cami(?:no)?\s+el\s+raso$/i.test(normalized)) {
    aliases.push('Camino del Raso', 'Camí del Raso', 'Camí El Raso', 'El Raso');
  }
  return [...new Set(aliases.map(value => String(value || '').trim()).filter(Boolean))];
}
function osmNameMatchesRequested(actual, requestedName) {
  return osmPathNameAliases(requestedName).some(alias => ntvSearchNameMatches(actual, alias));
}

function osmPathOfficialReferenceAnchor(name, municipalityFilter = '') {
  // Referencia municipal PAM IF 2025 y puntos de control del Decreto 36/2010
  // que sitúa expresamente sobre el Camino del Raso. La búsqueda se hace
  // primero por nombre; estas referencias sirven para identificar la línea
  // correcta y generar candidatos orientativos, nunca para dibujarla.
  const municipality = normalizeSearchName(String(municipalityFilter || '').split(/[,·(]/)[0]).trim();
  const normalizedName = normalizeNtvSearchName(name);
  // El tramo legal descrito pasa por Rojales y continúa después hacia Guardamar.
  // Se conservan las mismas referencias en ambos municipios; para cualquier
  // otro municipio homónimo se desactiva el anclaje local de Rojales.
  if ((!municipality || municipality === 'rojales' || municipality.startsWith('rojales ')
      || municipality === 'guardamar' || municipality.startsWith('guardamar '))
    && ['cami del raso', 'cami el raso'].includes(normalizedName)) {
    const pamSource = 'Plan de Actuación Municipal frente al riesgo de incendios forestales de Rojales, revisión 2025';
    const decreeSource = 'Decreto 36/2010, Plan Rector de Uso y Gestión del Parque Natural de las Lagunas de La Mata y Torrevieja';
    // El Decreto 36/2010 publica UTM, pero el texto no identifica el datum.
    // Se contemplan dos interpretaciones: coordenadas tal como aparecen
    // publicadas (si ya eran ETRS89) y transformación ED50/UTM30 -> ETRS89/UTM30
    // (si el levantamiento se hizo en el datum histórico). Son controles para
    // reconocer líneas existentes, nunca vértices para fabricar una geometría.
    const legalReferences = [
      { raw: [701147, 4213408], etrs89FromEd50: [701035.155, 4213198.979], point: 'Punto 3 del trazado legal del Camino del Raso' },
      { raw: [701463, 4213658], etrs89FromEd50: [701351.156, 4213448.976], point: 'Punto 4 del trazado legal del Camino del Raso' },
      { raw: [701607, 4213727], etrs89FromEd50: [701495.156, 4213517.974], point: 'Punto 5 de enlace con el Camino del Raso' }
    ];
    const referencePoints = legalReferences.flatMap(item => [
      {
        xy: item.raw, maxDistanceMeters: 120,
        label: `${item.point} (coordenada UTM publicada; datum no especificado)`,
        source: decreeSource, referenceMunicipality: 'Rojales'
      },
      {
        xy: item.etrs89FromEd50, maxDistanceMeters: 120,
        label: `${item.point} (interpretación ED50→ETRS89/UTM30)`,
        source: `${decreeSource}; transformación geodésica aproximada de ED50 a ETRS89`,
        referenceMunicipality: 'Rojales'
      }
    ]);
    return {
      xy: [701967.57, 4214976.65],
      maxDistanceMeters: 300,
      municipalityName: 'Rojales',
      source: pamSource,
      referencePoints
    };
  }
  return null;
}

function pathReferencePoints(anchor) {
  if (!anchor || !Array.isArray(anchor.xy)) return [];
  const references = [{
    xy: anchor.xy,
    maxDistanceMeters: Number(anchor.maxDistanceMeters) || 250,
    label: 'Referencia municipal PAM IF 2025',
    source: anchor.source || '',
    municipalityName: anchor.municipalityName || ''
  }, ...(Array.isArray(anchor.referencePoints) ? anchor.referencePoints : [])];
  const unique = new Map();
  for (const reference of references) {
    if (!Array.isArray(reference.xy) || reference.xy.length < 2) continue;
    const key = `${Number(reference.xy[0]).toFixed(2)},${Number(reference.xy[1]).toFixed(2)}`;
    if (!unique.has(key)) unique.set(key, {
      ...reference,
      xy: [Number(reference.xy[0]), Number(reference.xy[1])],
      maxDistanceMeters: Number(reference.maxDistanceMeters) || Number(anchor.maxDistanceMeters) || 250
    });
  }
  return [...unique.values()];
}

function pathLineReferenceProjections(line, anchor) {
  if (!Array.isArray(line) || line.length < 2 || !anchor) return [];
  return pathReferencePoints(anchor).map(reference => {
    const projection = projectOnLine(reference.xy, line);
    if (!projection) return null;
    return {
      ...projection,
      reference,
      withinLimit: projection.distance <= reference.maxDistanceMeters
    };
  }).filter(Boolean).sort((a, b) => a.distance - b.distance);
}

function bestPathReferenceProjection(line, anchor) {
  const projections = pathLineReferenceProjections(line, anchor);
  return projections.find(item => item.withinLimit) || projections[0] || null;
}

function osmWayNearOfficialReference(way, anchor) {
  if (!anchor || !way || !Array.isArray(way.geometry)) return true;
  const coords = way.geometry.map(point => [Number(point.lon), Number(point.lat)])
    .filter(point => point.every(Number.isFinite)).map(point => lonLatToUtm30(point[0], point[1]));
  if (coords.length < 2) return false;
  const projection = bestPathReferenceProjection(coords, anchor);
  return Boolean(projection && projection.withinLimit);
}

function osmNamedWayPathEligible(way, requestedName, allowDocumentedResidential = false) {
  if (!way || way.type !== 'way' || !Array.isArray(way.geometry) || way.geometry.length < 2) return false;
  const tags = way.tags || {};
  const names = [tags.name, tags['name:es'], tags['name:ca'], tags.alt_name, tags.official_name, tags.loc_name, tags.old_name]
    .filter(Boolean).map(String);
  if (!names.some(candidate => osmNameMatchesRequested(candidate, requestedName))) return false;
  const highway = String(tags.highway || '').toLowerCase();
  // Camino exacto y clase rural/de comunicación. Se admite tertiary porque
  // caminos rurales asfaltados pueden estar clasificados así en OSM; se excluye
  // residential para no transformar calles de urbanización en caminos.
  if (!['track', 'path', 'bridleway', 'footway', 'cycleway', 'unclassified', 'service', 'road', 'tertiary', 'tertiary_link', 'secondary', ...(allowDocumentedResidential ? ['residential'] : [])].includes(highway)) return false;
  if (highway === 'footway' && ['sidewalk', 'crossing'].includes(String(tags.footway || '').toLowerCase())) return false;
  if (highway === 'cycleway' && ['lane', 'opposite_lane', 'shared_lane'].includes(String(tags.cycleway || '').toLowerCase())) return false;
  if (highway === 'service' && ['parking_aisle', 'driveway', 'emergency_access'].includes(String(tags.service || '').toLowerCase())) return false;
  return true;
}

async function municipalityBoundsByName(municipalityFilter) {
  const name = String(municipalityFilter || '').trim();
  if (!name) return null;
  const escaped = escapeArcgisSqlLiteral(name.toUpperCase());
  const where = `UPPER(nom_mun_cas)='${escaped}' OR UPPER(nom_mun_val)='${escaped}'`;
  const params = new URLSearchParams({
    where,
    outFields: 'cod_ine_mun,nom_mun_cas,nom_mun_val,provincia',
    returnGeometry: 'true',
    outSR: '4326',
    f: 'json'
  });
  const { response, data } = await fetchJsonWithTimeout(`${MUNICIPALITY_QUERY_URL}?${params.toString()}`, {
    method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
  }, 5500, `Límite municipal de ${name}`);
  if (!response.ok) throw new Error(`El servicio de municipios respondió HTTP ${response.status} al obtener el área de ${name}.`);
  if (data.error) throw new Error(data.error.message || 'El servicio de municipios no pudo recuperar el límite municipal.');
  const feature = (data.features || []).find(item => item.geometry);
  if (!feature) throw new Error(`No se ha encontrado el polígono municipal de «${name}» en el servicio del ICV.`);
  const coordinates = [];
  const visit = value => {
    if (!Array.isArray(value)) return;
    if (value.length >= 2 && Number.isFinite(Number(value[0])) && Number.isFinite(Number(value[1]))) {
      const x = Number(value[0]), y = Number(value[1]);
      if (Math.abs(x) <= 180 && Math.abs(y) <= 90) coordinates.push([x, y]);
      return;
    }
    value.forEach(visit);
  };
  visit(feature.geometry.rings || feature.geometry.coordinates || []);
  if (!coordinates.length) throw new Error(`El polígono de «${name}» no contiene coordenadas WGS84 utilizables.`);
  const longitudes = coordinates.map(point => point[0]);
  const latitudes = coordinates.map(point => point[1]);
  return {
    south: Math.min(...latitudes), west: Math.min(...longitudes),
    north: Math.max(...latitudes), east: Math.max(...longitudes),
    municipality: feature.attributes || {}
  };
}

function overpassProvinceNamePattern(provinceFilter) {
  const province = canonicalPathProvinceName(provinceFilter);
  if (province === 'Alicante') return '(Alicante|Alacant|Provincia de Alicante|Provincia de Alacant)';
  if (province === 'Castellón') return '(Castellón|Castellon|Castello|Castelló|Provincia de Castellón|Provincia de Castelló)';
  if (province === 'Valencia') return '(Valencia|València|Provincia de Valencia|Provincia de València)';
  return province ? escapeOverpassRegex(province) : '';
}

function buildOverpassNamedWayQueries(name, municipalityFilter = '', bounds = null, officialAnchor = null, provinceFilter = '') {
  const aliases = osmPathNameAliases(name);
  const nameRegex = `^(${aliases.map(escapeOverpassRegex).join('|')})$`;
  const fields = ['name', 'name:es', 'name:ca', 'alt_name', 'official_name', 'loc_name', 'old_name'];
  const region = bounds || { south: 37.0, west: -1.65, north: 40.95, east: 0.65 };
  const toQuery = (box, kind, timeoutSeconds) => {
    const south = Number(box.south).toFixed(6), west = Number(box.west).toFixed(6);
    const north = Number(box.north).toFixed(6), east = Number(box.east).toFixed(6);
    const clauses = fields.map(field => `way(${south},${west},${north},${east})["${field}"~"${nameRegex}",i];`).join('');
    return { kind, query: `[out:json][timeout:${timeoutSeconds}][maxsize:100000000];(${clauses});out body geom;` };
  };
  const queries = [];
  if (officialAnchor && Array.isArray(officialAnchor.xy)) {
    const radiusMeters = 3000;
    const radiusClauses = pathReferencePoints(officialAnchor).map(reference => {
      const center = utm30ToLonLat(reference.xy[0], reference.xy[1]);
      return fields.map(field => `way(around:${radiusMeters},${center[1].toFixed(6)},${center[0].toFixed(6)})["${field}"~"${nameRegex}",i];`).join('');
    }).join('');
    queries.push({ kind: 'documented-local-reference', query: `[out:json][timeout:20][maxsize:100000000];(${radiusClauses});out body geom;` });
  }
  const provincePattern = overpassProvinceNamePattern(provinceFilter);
  if (provincePattern) {
    // OSM stores Spanish provinces as administrative areas (normally
    // admin_level=6). Querying the selected province finds all same-name way
    // sections inside it; each returned way includes its complete geometry,
    // even when that geometry extends across a municipal boundary.
    const areaName = provincePattern;
    const namedWays = fields.map(field => `way(area.searchProvince)["${field}"~"${nameRegex}",i];`).join('');
    const query = `[out:json][timeout:28][maxsize:100000000];area["boundary"="administrative"]["admin_level"="6"]["name"~"${areaName}",i]->.searchProvince;(${namedWays});out body geom;`;
    queries.push({ kind: `provincia-${provinceFilter}`, query });
  } else if (!officialAnchor) {
    queries.push(toQuery(region, 'comunitat-valenciana-exact-name', 25));
  }
  return queries;
}

async function searchPathPkOsm(name, targetKm, provinceFilter = '', useLocalAnchor = true) {
  const errors = [];
  const officialAnchor = useLocalAnchor ? osmPathOfficialReferenceAnchor(name) : null;
  const queryVariants = buildOverpassNamedWayQueries(name, '', null, officialAnchor, provinceFilter);
  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter'
  ];
  let ways = [];
  const searchDeadline = Date.now() + (officialAnchor ? 52000 : 58000);
  for (const endpoint of endpoints) {
    throwIfManualSearchAborted();
    for (const variant of queryVariants) {
      const remaining = searchDeadline - Date.now();
      if (remaining <= 700) break;
      try {
        const timeoutMs = Math.min(variant.kind === 'documented-local-reference' ? 17000 : 19000, remaining);
        const { response, data } = await fetchJsonWithTimeout(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: `data=${encodeURIComponent(variant.query)}`,
          cache: 'no-store'
        }, timeoutMs, endpoint.includes('kumi') ? 'Overpass Kumi' : 'Overpass');
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (data.remark) throw new Error(String(data.remark).slice(0, 220));
        const returned = (data.elements || []).filter(way => {
          if (osmNamedWayPathEligible(way, name, false)) return true;
          // Residential is only admitted for the single way that passes close
          // to the documented municipal anchor; never allow every same-name
          // urban street across the region to become a camino alternative.
          return Boolean(officialAnchor
            && osmWayNearOfficialReference(way, officialAnchor)
            && osmNamedWayPathEligible(way, name, true));
        });
        const merged = new Map(ways.map(way => [String(way.id), way]));
        returned.forEach(way => merged.set(String(way.id), way));
        ways = [...merged.values()];
        if (!returned.length) errors.push(`${endpoint.includes('kumi') ? 'Overpass Kumi' : 'Overpass'} (${variant.kind}): no ha devuelto vías con el nombre exacto y una clase compatible.`);
      } catch (error) {
        errors.push(`${endpoint.includes('kumi') ? 'Overpass Kumi' : 'Overpass'} (${variant.kind}): ${error.message || error}`);
      }
      // A local, reference-anchored match is enough for the documented Raso.
      // For generic names, a complete region response is enough to discover
      // any same-name municipalities and present the disambiguation UI.
      if (ways.length && (variant.kind === 'documented-local-reference' || !officialAnchor)) break;
      if (officialAnchor && variant.kind === 'documented-local-reference') break;
      if (Date.now() >= searchDeadline) break;
    }
    if (ways.length || Date.now() >= searchDeadline) break;
  }
  if (!ways.length) {
    throw new Error(`OpenStreetMap no ha devuelto una geometría lineal de camino con el nombre exacto «${name}» en la Comunitat Valenciana. ${errors.slice(-4).join(' | ')}`);
  }

  const groups = new Map();
  for (const way of ways) {
    const tags = way.tags || {};
    const actualName = [tags.name, tags['name:es'], tags['name:ca'], tags.alt_name, tags.official_name, tags.loc_name, tags.old_name]
      .filter(Boolean).find(candidate => osmNameMatchesRequested(candidate, name)) || name;
    // Camino El Raso puede aparecer como «El Raso», «Camino El Raso» o
    // «Camino del Raso». Agrupar por la consulta normalizada evita separar
    // fragmentos contiguos solo porque cambie la etiqueta de un tramo.
    const key = normalizeNtvSearchName(name);
    if (!groups.has(key)) groups.set(key, { name, ways: [], parts: [] });
    const group = groups.get(key);
    group.ways.push(way);
    const coords = way.geometry.map(point => [Number(point.lon), Number(point.lat)])
      .filter(point => point.every(Number.isFinite));
    if (coords.length >= 2) group.parts.push(coords.map(point => lonLatToUtm30(point[0], point[1])));
  }

  const provisional = [];
  for (const group of groups.values()) {
    const lines = mergeConnectedLines(group.parts, 3);
    for (const line of lines) {
      const length = polylineLength(line);
      if (length + 0.01 < targetKm * 1000) continue;
      const referenceProjection = officialAnchor ? bestPathReferenceProjection(line, officialAnchor) : null;
      if (officialAnchor && (!referenceProjection || !referenceProjection.withinLimit)) continue;
      const anchorProjection = officialAnchor ? projectOnLine(officialAnchor.xy, line) : null;
      const chainageVariants = [pathChainagePointFromPublishedStart(line, Math.min(targetKm * 1000, length))].filter(Boolean);
      for (const variant of chainageVariants) {
        if (!variant.xy) continue;
        provisional.push({
          xy: variant.xy,
          point: utm30ToLonLat(variant.xy[0], variant.xy[1]),
          name: group.name,
          pk: targetKm,
          type: 'path',
          source: 'OpenStreetMap · consulta Overpass por nombre exacto en la Comunitat Valenciana',
          layerName: 'OpenStreetMap ways',
          osmWayIds: group.ways.map(way => way.id),
          pathLength: length, pathLine: line,
          segmentCount: group.ways.length,
          chainageDirection: variant.direction,
          officialAnchorDistance: referenceProjection ? referenceProjection.distance : (anchorProjection ? anchorProjection.distance : null),
          referenceMunicipality: variant.referenceMunicipality || '',
          method: variant.direction.includes('referencia documental')
            ? `Distancia geométrica de ${formatPk(targetKm)} desde ${variant.referenceLabel || 'una referencia documental del Camino El Raso'}; no es un PK oficial`
            : `PK geométrico orientativo ${variant.direction.toLowerCase()} sobre la geometría OpenStreetMap; no es un PK oficial`,
          note: `Geometría complementaria de OpenStreetMap para el topónimo «${group.name}». ${anchorProjection && anchorProjection.distance <= officialAnchor.maxDistanceMeters ? `El trazado pasa a ${anchorProjection.distance.toFixed(1)} m de la referencia publicada por el ${officialAnchor.source}. ` : ''}El municipio se resuelve después de localizar el nombre. No procede de una capa oficial ICV; el camino no publica un origen kilométrico ni un sentido oficial, por lo que la distancia es orientativa.`
        });
      }
    }
  }
  const unique = uniquePathCandidatesByCoordinates(provisional, 2);
  if (!unique.length) throw new Error(`OpenStreetMap ha encontrado coincidencias con «${name}», pero ninguna geometría conectada alcanza ${formatPk(targetKm)}.`);
  const resolved = await mapWithConcurrency(unique, 6, async candidate => {
    throwIfManualSearchAborted();
    const anchor = useLocalAnchor ? osmPathOfficialReferenceAnchor(name) : null;
    const municipality = await municipalityAtPoint(candidate.xy, candidate.referenceMunicipality || (anchor && anchor.municipalityName) || '').catch(() => null);
    const label = municipality ? [municipality.name, municipality.province].filter(Boolean).join(' · ') : 'Municipio no disponible';
    const { xy: _xy, ...result } = candidate;
    return {
      ...result,
      municipality: label,
      municipalityCode: municipality && municipality.code || '',
      municipalityData: municipality || null,
      note: `${candidate.note} Municipio del punto PK ${municipality ? 'verificado' : 'no verificado'} por el ICV: ${label}.`
    };
  });
  const filtered = requireProvinceDisambiguation(resolved, name, provinceFilter);
  return filtered.sort((a, b) => comparePathCandidatesByProvince(a, b)
    || Number(a.officialAnchorDistance ?? Infinity) - Number(b.officialAnchorDistance ?? Infinity));
}

async function searchPathPkNominatim(name, targetKm, provinceFilter = '', useLocalAnchor = true) {
  const anchor = useLocalAnchor ? osmPathOfficialReferenceAnchor(name) : null;
  const aliases = osmPathNameAliases(name);
  const primaryName = anchor ? 'El Raso' : (aliases[0] || String(name || '').trim());
  const params = new URLSearchParams({
    q: primaryName,
    format: 'jsonv2',
    addressdetails: '1',
    extratags: '1',
    namedetails: '1',
    polygon_geojson: '1',
    polygon_threshold: '0.00001',
    limit: '40',
    dedupe: '0',
    countrycodes: 'es',
    'accept-language': 'es'
  });
  if (anchor) {
    const center = utm30ToLonLat(anchor.xy[0], anchor.xy[1]);
    const dLat = 0.10;
    const dLon = 0.14;
    params.set('viewbox', `${(center[0]-dLon).toFixed(5)},${(center[1]+dLat).toFixed(5)},${(center[0]+dLon).toFixed(5)},${(center[1]-dLat).toFixed(5)}`);
  }
  const url = `https://nominatim.openstreetmap.org/search?${params.toString()}`;
  const { response, data } = await fetchJsonWithTimeout(url, {
    method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store',
    headers: { 'Accept': 'application/json' }
  }, 13000, 'Nominatim OpenStreetMap');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (!Array.isArray(data)) throw new Error('Nominatim no devolvió una lista de resultados JSON.');
  const groups = new Map();
  for (const item of data) {
    throwIfManualSearchAborted();
    const actualName = String(item.name || item.namedetails && (item.namedetails.name || item.namedetails['name:es'] || item.namedetails['name:ca']) || '').trim();
    if (!actualName || !osmNameMatchesRequested(actualName, name)) continue;
    const geometry = item.geojson;
    if (!geometry || !['LineString', 'MultiLineString'].includes(geometry.type)) continue;
    const address = item.address || {};
    const municipalityName = String(address.municipality || address.city || address.town || address.village || address.locality || '').trim();
    const province = String(address.province || address.state || '').trim();
    const key = normalizeNtvSearchName(name);
    if (!groups.has(key)) groups.set(key, {
      name: actualName, parts: [], itemIds: [], municipalityName, province, items: []
    });
    const group = groups.get(key);
    group.itemIds.push(item.osm_id || item.place_id || '');
    group.items.push(item);
    const rawParts = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
    for (const rawPart of rawParts || []) {
      const coords = (rawPart || []).map(point => [Number(point[0]), Number(point[1])])
        .filter(point => point.every(Number.isFinite) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90);
      if (coords.length < 2) continue;
      const utm = coords.map(point => lonLatToUtm30(point[0], point[1]));
      if (anchor) {
        const projection = bestPathReferenceProjection(utm, anchor);
        // The legal route coordinates are supplementary controls for the same
        // named path; use the nearest control point, not just the PAM point.
        if (!projection || projection.distance > 2200) continue;
      }
      group.parts.push(utm);
    }
  }
  const provisional = [];
  for (const group of groups.values()) {
    const lines = mergeConnectedLines(group.parts, 8);
    for (const line of lines) {
      const length = polylineLength(line);
      if (length + 0.01 < targetKm * 1000) continue;
      const referenceProjection = anchor ? bestPathReferenceProjection(line, anchor) : null;
      if (anchor && (!referenceProjection || !referenceProjection.withinLimit)) continue;
      const chainageVariants = [pathChainagePointFromPublishedStart(line, Math.min(targetKm * 1000, length))].filter(Boolean);
      for (const variant of chainageVariants) {
        if (!variant.xy) continue;
        provisional.push({
          xy: variant.xy,
          point: utm30ToLonLat(variant.xy[0], variant.xy[1]),
          name: group.name, pk: targetKm, type: 'path',
          source: 'OpenStreetMap · Nominatim (geometría lineal)',
          layerName: 'nominatim.openstreetmap.org/search',
          osmWayIds: group.itemIds.filter(Boolean),
          pathLength: length, pathLine: line,
          segmentCount: group.parts.length,
          chainageDirection: variant.direction,
          referenceMunicipality: variant.referenceMunicipality || '',
          officialAnchorDistance: referenceProjection ? referenceProjection.distance : null,
          method: variant.direction.includes('referencia documental')
            ? `Distancia geométrica de ${formatPk(targetKm)} desde ${variant.referenceLabel || 'una referencia documental del Camino El Raso'}; no es un PK oficial`
            : `PK geométrico orientativo ${variant.direction.toLowerCase()} sobre la geometría Nominatim/OpenStreetMap; no es un PK oficial`,
          nominatimMunicipality: group.municipalityName,
          nominatimProvince: group.province,
          note: `Geometría lineal obtenida de OpenStreetMap mediante Nominatim. © OpenStreetMap contributors. El camino no publica un origen kilométrico oficial; la distancia acumulada se mide desde el primer extremo de la geometría publicada y es orientativa.`
        });
      }
    }
  }
  const unique = uniquePathCandidatesByCoordinates(provisional, 2);
  if (!unique.length) throw new Error(`Nominatim no ha devuelto una geometría lineal exacta para «${name}» con longitud suficiente para ${formatPk(targetKm)}.`);
  const resolved = await mapWithConcurrency(unique, 6, async candidate => {
    let municipality = await municipalityAtPoint(candidate.xy, candidate.referenceMunicipality || (anchor && anchor.municipalityName) || '').catch(() => null);
    let municipalitySource = 'ICV';
    if (!municipality && candidate.nominatimProvince) {
      municipality = { name: candidate.nominatimMunicipality || '', province: candidate.nominatimProvince, source: 'Nominatim/OSM' };
      municipalitySource = 'Nominatim/OSM';
    }
    const label = municipality ? [municipality.name, municipality.province].filter(Boolean).join(' · ') : 'Municipio no disponible';
    const { xy: _xy, nominatimMunicipality: _m, nominatimProvince: _p, ...result } = candidate;
    return {
      ...result, municipality: label,
      municipalityCode: municipality && municipality.code || '',
      municipalityData: municipality || null,
      municipalitySource,
      note: `${candidate.note} Municipio del punto PK: ${label}${municipality ? ` (fuente: ${municipalitySource})` : ' (no verificado por un servicio administrativo)'}.`
    };
  });
  return requireProvinceDisambiguation(resolved, name, provinceFilter)
    .sort(comparePathCandidatesByProvince);
}

async function searchPathPkCartoCiudad(name, targetKm, provinceFilter = '', useLocalAnchor = true) {
  const anchorForQueries = useLocalAnchor ? osmPathOfficialReferenceAnchor(name) : null;
  const queryNames = [...new Set([...(anchorForQueries ? ['El Raso', 'Camino El Raso', 'Camino del Raso', 'Camí del Raso'] : []), String(name || '').trim(), ...osmPathNameAliases(name)].filter(Boolean))].slice(0, anchorForQueries ? 5 : 3);
  const candidateLists = await Promise.all(queryNames.map(async query => {
    try { return await fetchCartoCiudadCandidates(query, 33); }
    catch (_) { return []; }
  }));
  const matching = [];
  const seen = new Set();
  for (const candidate of candidateLists.flat()) {
    if (!cartoCiudadPathCandidateMatches(candidate, name)) continue;
    const key = `${candidate.id || ''}|${cartoCiudadCandidateType(candidate)}|${cartoCiudadCandidateLabel(candidate)}`;
    if (seen.has(key)) continue;
    seen.add(key); matching.push(candidate);
  }
  if (!matching.length) throw new Error(`CartoCiudad no ha devuelto candidatos lineales exactos para «${name}».`);

  const fetchedGroups = await mapWithConcurrency(matching, 4, async candidate => {
    try {
      const features = await fetchCartoCiudadFeatureGeometry(candidate);
      return { candidate, parts: features.flatMap(feature => geometryLineParts(feature.geometry)) };
    } catch (_) { return { candidate, parts: [] }; }
  });
  // CartoCiudad may split one named path into entity IDs for its sections or
  // municipal portions. Pool same-name sections first, then reconstruct only
  // endpoint-connected components. Disconnected homonymous paths remain
  // separate candidates, independently of their municipal labels or entity IDs.
  const pathGroups = new Map();
  for (const item of fetchedGroups) {
    const candidateName = cartoCiudadCandidateName(item.candidate) || name;
    const candidateMunicipality = cartoCiudadMunicipality(item.candidate);
    const key = normalizeNtvSearchName(name);
    if (!pathGroups.has(key)) pathGroups.set(key, {
      candidate: item.candidate, candidateName, candidateMunicipality, candidates: [], parts: []
    });
    const group = pathGroups.get(key);
    group.candidates.push(item.candidate);
    group.parts.push(...item.parts);
  }
  const anchor = useLocalAnchor ? osmPathOfficialReferenceAnchor(name) : null;
  const provisional = [];
  for (const group of pathGroups.values()) {
    const lines = mergeConnectedLines(group.parts, 4);
    const candidateName = group.candidateName;
    const candidateMunicipality = group.candidateMunicipality;
    for (const line of lines) {
      const length = polylineLength(line);
      if (length + 0.01 < targetKm * 1000) continue;
      const referenceProjection = anchor ? bestPathReferenceProjection(line, anchor) : null;
      if (anchor && (!referenceProjection || !referenceProjection.withinLimit)) continue;
      const anchorProjection = anchor ? projectOnLine(anchor.xy, line) : null;
      const chainageVariants = [pathChainagePointFromPublishedStart(line, Math.min(targetKm * 1000, length))].filter(Boolean);
      for (const variant of chainageVariants) {
        if (!variant.xy) continue;
        provisional.push({
          xy: variant.xy,
          point: utm30ToLonLat(variant.xy[0], variant.xy[1]),
          name: candidateName, pk: targetKm, type: 'path',
          source: 'IGN-CNIG · CartoCiudad (geometría lineal de vial)',
          layerName: `CartoCiudad.geocoder/find (${cartoCiudadCandidateType(group.candidate)})`,
          pathLength: length, pathLine: line, chainageDirection: variant.direction,
          cartoCandidateId: group.candidate.id || '',
          cartoCandidateMunicipality: candidateMunicipality,
          officialAnchorDistance: referenceProjection ? referenceProjection.distance : (anchorProjection ? anchorProjection.distance : null),
          referenceMunicipality: variant.referenceMunicipality || '',
          method: variant.direction.includes('referencia documental')
            ? `Distancia geométrica de ${formatPk(targetKm)} desde ${variant.referenceLabel || 'una referencia documental del Camino El Raso'}; no es un PK oficial`
            : `PK geométrico orientativo ${variant.direction.toLowerCase()} sobre la geometría lineal CartoCiudad; no es un PK oficial`,
          note: `Geometría lineal de CartoCiudad/IGN-CNIG para «${candidateName}». El origen kilométrico no está definido oficialmente; la distancia se mide desde el primer extremo de la geometría publicada y es orientativa.`
        });
      }
    }
  }
  const unique = uniquePathCandidatesByCoordinates(provisional, 2);
  if (!unique.length) throw new Error(`CartoCiudad localizó «${name}», pero no devolvió una geometría lineal con longitud suficiente para ${formatPk(targetKm)}.`);
  const resolved = await mapWithConcurrency(unique, 6, async candidate => {
    throwIfManualSearchAborted();
    let municipality = await municipalityAtPoint(candidate.xy, candidate.referenceMunicipality || (anchor && anchor.municipalityName) || '').catch(() => null);
    let municipalitySource = 'ICV';
    if (!municipality && candidate.officialAnchorDistance !== null && candidate.officialAnchorDistance <= (anchor ? anchor.maxDistanceMeters : 0)) {
      municipality = { name: anchor.municipalityName, province: 'Alicante', source: anchor.source };
      municipalitySource = anchor.source;
    }
    if (!municipality && candidate.cartoCandidateMunicipality) {
      municipality = candidate.cartoCandidateMunicipality;
      municipalitySource = 'CartoCiudad IGN-CNIG';
    }
    const label = municipality ? [municipality.name, municipality.province].filter(Boolean).join(' · ') : 'Municipio no disponible';
    const { xy: _xy, cartoCandidateMunicipality: _cartoMunicipality, ...result } = candidate;
    return {
      ...result,
      municipality: label,
      municipalityCode: municipality && municipality.code || municipality && municipality.muniCode || '',
      municipalityData: municipality || null,
      municipalitySource,
      note: `${candidate.note} Municipio del punto PK: ${label}${municipality ? `(fuente: ${municipalitySource})` : '(no verificado)'}.`
    };
  });
  return requireProvinceDisambiguation(resolved, name, provinceFilter)
    .sort(comparePathCandidatesByProvince);
}

// IGN-CNIG national reference transport network: layer 7 is explicitly
// classified as "Caminos y sendas" and publishes Vial_Nombre, Vial_Nombre_alt,
// Vial_id, Clase and line geometry. It supplements local ICV and OSM sources.
const IGN_CAMINOS_LAYER_QUERY = 'https://certiserviciosgis.ign.es/servicios/rest/services/RT/igr_rt_viario/MapServer/7/query';

function pathFeatureNamesFromProperties(props) {
  return [...new Set([
    getProperty(props, ['Vial_Nombre', 'vial_nombre', 'nombre_vial', 'name']),
    getProperty(props, ['Vial_Nombre_alt', 'vial_nombre_alt', 'nombre_alternativo', 'alt_name'])
  ].filter(Boolean).map(value => String(value).trim()).filter(Boolean))];
}

function pathFeatureMatchesRequestedName(props, requestedName, officialAnchor = null) {
  const names = pathFeatureNamesFromProperties(props);
  if (names.some(candidate => osmNameMatchesRequested(candidate, requestedName))) return true;
  // The Rojales municipal emergency plan names this way "Camino El Raso".
  // Some national transport records may keep only the local short label
  // "El Raso"; allow that alias only when the feature is anchored at the
  // published municipal reference coordinate.
  if (officialAnchor && /raso/i.test(requestedName)) {
    return names.some(candidate => /^el\s+raso$/i.test(normalizeSearchName(candidate))
      || /^raso$/i.test(normalizeSearchName(candidate)));
  }
  return false;
}

function transportPathCoordinateToUtm30(coord, spatialReference = null) {
  if (!Array.isArray(coord) || coord.length < 2) return null;
  const x = Number(coord[0]);
  const y = Number(coord[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

  const wkid = Number(spatialReference && (spatialReference.latestWkid || spatialReference.wkid || spatialReference.latestWkid));
  // ArcGIS layer 7 is natively EPSG:3857. Its GeoJSON endpoint may return
  // coordinates in Web Mercator even when an outSR is requested. Detect the
  // projected range as well as the declared WKID before measuring distances.
  const looksWebMercator = Math.abs(x) < 450000 && y > 3500000 && y < 6000000;
  if ([3857, 102100, 102113].includes(wkid) || looksWebMercator) {
    const radius = 6378137;
    const lon = x / radius * 180 / Math.PI;
    const lat = (2 * Math.atan(Math.exp(y / radius)) - Math.PI / 2) * 180 / Math.PI;
    return lonLatToUtm30(lon, lat);
  }

  // UTM zone 30 coordinates used in the Comunitat Valenciana.
  const looksUtm30 = x >= 400000 && x <= 900000 && y >= 3500000 && y <= 5500000;
  if (looksUtm30 || [25830, 23030, 32630].includes(wkid)) return [x, y];

  // Geographic GeoJSON / ETRS89. featureXY also handles latitude-longitude
  // axis order from services that honor EPSG axis definitions.
  if ([4326, 4258, 4269, 0].includes(wkid) || (Math.abs(x) <= 180 && Math.abs(y) <= 90)) {
    return featureXY([x, y]);
  }
  return featureXY([x, y]);
}

function ignPathFeatureToGeoJson(feature, index, fallbackSpatialReference = null) {
  if (!feature || !feature.geometry) return null;
  const properties = feature.properties || feature.attributes || {};
  const geometry = feature.geometry;
  const spatialReference = geometry.spatialReference || feature.spatialReference || fallbackSpatialReference;
  let parts = [];
  if (Array.isArray(geometry.paths)) parts = geometry.paths;
  else parts = geometryLineParts(geometry);
  parts = parts.map(part => part.map(coord => transportPathCoordinateToUtm30(coord, spatialReference)).filter(Boolean))
    .filter(part => part.length >= 2);
  if (!parts.length) return null;
  return {
    type: 'Feature',
    id: feature.id ?? feature.properties?.OBJECTID ?? feature.attributes?.OBJECTID ?? index,
    properties,
    geometry: parts.length === 1
      ? { type: 'LineString', coordinates: parts[0] }
      : { type: 'MultiLineString', coordinates: parts }
  };
}
function ignProvinceWhere(provinceFilter) {
  const province = canonicalPathProvinceName(provinceFilter);
  if (!province) return '';
  const aliases = province === 'Alicante' ? ['ALICANTE', 'ALACANT']
    : province === 'Castellón' ? ['CASTELLON', 'CASTELLO', 'CASTELLÓ']
      : province === 'Valencia' ? ['VALENCIA', 'VALÈNCIA'] : [province.toUpperCase()];
  return `(${aliases.map(value => `UPPER(Provincia) LIKE '%${escapeArcgisSqlLiteral(value)}%'`).join(' OR ')})`;
}

async function queryIgnPathFeaturesByWhere(where, spatialParams = {}, timeoutMs = 16000) {
  const endpoint = IGN_CAMINOS_LAYER_QUERY;
  const outFields = 'id_tramo,OBJECTID,CCAA,Provincia,Vial_id,Vial_Nombre,Vial_Nombre_alt,Titular,Clase,Situacion,Estadofis,Firme,Fuente,SHAPE_Length';
  const base = new URLSearchParams({ where, f: 'json' });
  Object.entries(spatialParams || {}).forEach(([key, value]) => base.set(key, String(value)));
  const idsParams = new URLSearchParams(base);
  idsParams.set('returnIdsOnly', 'true');
  idsParams.set('returnGeometry', 'false');
  const { response: idsResponse, data: idsData } = await fetchJsonWithTimeout(`${endpoint}?${idsParams.toString()}`, {
    method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
  }, timeoutMs, 'Identificadores IGN de caminos');
  if (!idsResponse.ok || idsData.error) throw new Error(idsData.error && idsData.error.message || `IGN Caminos y sendas HTTP ${idsResponse.status}`);

  const parseRows = (rows, spatialReference) => (rows || [])
    .map((feature, index) => ignPathFeatureToGeoJson(feature, index, spatialReference || null))
    .filter(Boolean);
  let features = [];
  const objectIds = Array.isArray(idsData.objectIds) ? idsData.objectIds : [];
  if (objectIds.length) {
    // ArcGIS devuelve todos los ObjectIDs por separado de su límite de 2.000
    // entidades. Recuperarlos por lotes evita perder secciones municipales al
    // alcanzar el límite de transferencia de la capa nacional.
    const maximumIds = 30000;
    if (objectIds.length > maximumIds) {
      throw new Error(`La consulta nacional devuelve ${objectIds.length} tramos; supera el límite seguro de ${maximumIds}. Acota la búsqueda por provincia.`);
    }
    const batches = [];
    for (let offset = 0; offset < objectIds.length; offset += 250) batches.push(objectIds.slice(offset, offset + 250));
    const fetched = await mapWithConcurrency(batches, 3, async batch => {
      const params = new URLSearchParams(base);
      params.set('objectIds', batch.join(','));
      params.set('outFields', outFields);
      params.set('returnGeometry', 'true');
      params.set('outSR', '25830');
      params.set('returnZ', 'false');
      params.set('returnM', 'false');
      const { response, data } = await fetchJsonWithTimeout(`${endpoint}?${params.toString()}`, {
        method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
      }, Math.min(timeoutMs, 12000), 'Geometría IGN de caminos');
      if (!response.ok || data.error) throw new Error(data.error && data.error.message || `IGN geometría HTTP ${response.status}`);
      return parseRows(data.features, data.spatialReference);
    });
    features = fetched.flat();
  } else {
    // Respaldo para servidores ArcGIS que no admitan returnIdsOnly. Paginamos
    // explícitamente y no aceptamos una única página truncada de 2.000 filas.
    const pageSize = 1000;
    for (let page = 0; page < 30; page++) {
      const params = new URLSearchParams(base);
      params.set('outFields', outFields);
      params.set('returnGeometry', 'true');
      params.set('outSR', '25830');
      params.set('returnZ', 'false');
      params.set('returnM', 'false');
      params.set('resultOffset', String(page * pageSize));
      params.set('resultRecordCount', String(pageSize));
      const { response, data } = await fetchJsonWithTimeout(`${endpoint}?${params.toString()}`, {
        method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store'
      }, timeoutMs, 'Geometría IGN de caminos paginada');
      if (!response.ok || data.error) throw new Error(data.error && data.error.message || `IGN geometría HTTP ${response.status}`);
      const rows = parseRows(data.features, data.spatialReference);
      features.push(...rows);
      if (!data.exceededTransferLimit && rows.length < pageSize) break;
      if (page === 29) throw new Error('La consulta paginada de IGN alcanzó 30 páginas; no se devolverá una geometría parcial como si fuera completa.');
    }
  }
  const unique = new Map();
  for (const feature of features) {
    const props = feature.properties || {};
    const id = String(props.OBJECTID || props.id_tramo || feature.id || '');
    const key = id || pathPartCanonicalKey(geometryLineParts(feature.geometry)[0] || [], 0.5);
    if (!unique.has(key)) unique.set(key, feature);
  }
  return [...unique.values()];
}

async function queryIgnCaminosLayer(name, officialAnchor, exactNameOnly = true, searchDistanceOverride = null, timeoutMs = 16000, provinceFilter = '') {
  const aliases = [...new Set([String(name || '').trim(), ...osmPathNameAliases(name)])].filter(Boolean);
  const nameClauses = aliases.map(alias => {
    const token = escapeArcgisSqlLiteral(alias.toUpperCase());
    return `(UPPER(Vial_Nombre) LIKE '%${token}%' OR UPPER(Vial_Nombre_alt) LIKE '%${token}%')`;
  });
  const nameWhere = `Clase = 'Camino' AND (${nameClauses.join(' OR ')})`;
  const provinceWhere = ignProvinceWhere(provinceFilter);
  const where = [exactNameOnly ? nameWhere : "Clase = 'Camino'", provinceWhere].filter(Boolean).join(' AND ');
  const spatialParams = {};
  if (officialAnchor) {
    spatialParams.geometry = JSON.stringify({
      x: officialAnchor.xy[0], y: officialAnchor.xy[1], spatialReference: { wkid: 25830 }
    });
    spatialParams.geometryType = 'esriGeometryPoint';
    spatialParams.inSR = '25830';
    spatialParams.spatialRel = 'esriSpatialRelIntersects';
    const searchDistance = Number(searchDistanceOverride);
    spatialParams.distance = Number.isFinite(searchDistance) && searchDistance > 0
      ? String(Math.round(searchDistance)) : (exactNameOnly ? '5000' : '2500');
    spatialParams.units = 'esriSRUnit_Meter';
  }
  return queryIgnPathFeaturesByWhere(where, spatialParams, timeoutMs);
}

async function queryIgnCaminosByVialIds(vialIds, timeoutMs = 18000) {
  const ids = [...new Set((vialIds || []).map(value => String(value || '').trim()).filter(value => /^[A-Za-z0-9_.-]+$/.test(value)))];
  if (!ids.length) return [];
  const all = [];
  for (let offset = 0; offset < ids.length; offset += 40) {
    const batch = ids.slice(offset, offset + 40);
    const values = batch.map(value => `'${escapeArcgisSqlLiteral(value)}'`).join(',');
    const where = `Clase = 'Camino' AND Vial_id IN (${values})`;
    const recovered = await queryIgnPathFeaturesByWhere(where, {}, timeoutMs);
    all.push(...recovered);
  }
  return uniqueFeaturesByGeometry(all);
}

function addReferenceChainageCandidates(line, anchor, distanceMeters) {
  if (!anchor) return [];
  const total = polylineLength(line);
  if (!total || !Number.isFinite(distanceMeters) || distanceMeters < 0) return [];
  const output = [];
  const distanceLabel = `${Math.round(distanceMeters).toLocaleString('es-ES')} m`;
  for (const match of pathLineReferenceProjections(line, anchor).filter(item => item.withinLimit)) {
    const reference = match.reference;
    const referenceLabel = reference.label || 'referencia documental';
    const forward = pointAlongLine(line, match.along + distanceMeters);
    if (forward) output.push({
      xy: forward,
      direction: `${distanceLabel} desde la referencia documental hacia el segundo extremo`,
      referenceLabel,
      referenceSource: reference.source || anchor.source || '',
      referenceMunicipality: reference.municipalityName || ''
    });
    const reverseDistance = (total - match.along) + distanceMeters;
    const backward = pointAlongLine(line.slice().reverse(), reverseDistance);
    if (backward) output.push({
      xy: backward,
      direction: `${distanceLabel} desde la referencia documental hacia el primer extremo`,
      referenceLabel,
      referenceSource: reference.source || anchor.source || '',
      referenceMunicipality: reference.municipalityName || ''
    });
  }
  const unique = [];
  for (const candidate of output) {
    if (!unique.some(old => distance(old.xy, candidate.xy) <= 2)) unique.push(candidate);
  }
  return unique;
}

function prioritizePathCandidatesByProvince(candidates) {
  // El municipio es un dato descriptivo, no un criterio de prioridad. Los
  // candidatos se ordenan por provincia y, después, por distancia a referencias
  // documentales cuando existan (p. ej. el trazado legal de Camino El Raso).
  return (candidates || []).slice().sort((a, b) => {
    const province = getPathCandidateProvince(a).localeCompare(getPathCandidateProvince(b), 'es');
    if (province) return province;
    const sourceRank = (String(a.source || '').includes('IGN-CNIG') ? 0 : 1)
      - (String(b.source || '').includes('IGN-CNIG') ? 0 : 1);
    if (sourceRank) return sourceRank;
    return Number(a.officialAnchorDistance ?? Infinity) - Number(b.officialAnchorDistance ?? Infinity);
  });
}

async function searchPathPkIgnTransport(name, targetKm, provinceFilter = '', useLocalAnchor = true) {
  const anchor = useLocalAnchor ? osmPathOfficialReferenceAnchor(name) : null;
  let features = [];
  try {
    features = await queryIgnCaminosLayer(name, anchor, true, null, 16000, provinceFilter);
  } catch (error) {
    throw new Error(`IGN Caminos y sendas: ${error.message || String(error)}`);
  }
  // El filtro provincial localiza qué itinerarios del nombre solicitado
  // atraviesan la provincia. Después se recuperan TODOS los tramos nacionales
  // asociados a cada Vial_id, sin filtrar por municipio ni provincia: así la
  // geometría puede continuar más allá del límite administrativo seleccionado.
  const discoveredVialIds = [...new Set(features.map(feature => String(getProperty(feature.properties || {}, ['Vial_id', 'vial_id']) || '').trim()).filter(value => /^[A-Za-z0-9_.-]+$/.test(value)))];
  if (discoveredVialIds.length) {
    try {
      const completeVialFeatures = await queryIgnCaminosByVialIds(discoveredVialIds, 18000);
      if (completeVialFeatures.length) {
        const byId = new Map();
        [...features, ...completeVialFeatures].forEach((feature, index) => {
          const props = feature.properties || {};
          const key = String(props.OBJECTID || props.id_tramo || feature.id || `${index}`);
          if (!byId.has(key)) byId.set(key, feature);
        });
        features = [...byId.values()];
      }
    } catch (error) {
      // Mantener las entidades semilla, pero conservar el motivo para que no
      // se afirme que se ha recuperado una secuencia nacional completa.
      console.warn('IGN Caminos: no se pudo ampliar la geometría por Vial_id', error);
    }
  }
  const discoveredVialIdSet = new Set(discoveredVialIds.map(value => String(value)));
  features = features.filter(feature => {
    const props = feature.properties || {};
    const classValue = normalizeSearchName(getProperty(props, ['Clase', 'class']) || 'Camino');
    if (classValue && classValue !== 'camino') return false;
    const vialId = String(getProperty(props, ['Vial_id', 'vial_id']) || '').trim();
    // La consulta semilla ya ha validado el nombre y la provincia. Una vez
    // identificado su Vial_id, TODOS los tramos nacionales de ese itinerario
    // son válidos aunque el segmento de otro municipio tenga el nombre vacío,
    // abreviado o una variante local, y aunque esté lejos del punto de anclaje.
    const belongsToDiscoveredVial = Boolean(vialId && discoveredVialIdSet.has(vialId));
    if (!belongsToDiscoveredVial && !pathFeatureMatchesRequestedName(props, name, anchor) && !spatialReferenceFallback) return false;
    if (anchor && !belongsToDiscoveredVial) {
      const hasDocumentedControl = geometryLineParts(feature.geometry).some(part => {
        const line = part.map(coord => transportPathCoordinateToUtm30(coord)).filter(Boolean);
        const projection = line.length >= 2 ? bestPathReferenceProjection(line, anchor) : null;
        return Boolean(projection && projection.withinLimit);
      });
      if (!hasDocumentedControl) return false;
    }
    return true;
  });

  // If the national feature is not named in its attributes, a second local
  // query may identify it by class and geometry. Accept only the nearest
  // Camino within 120 m of the municipal plan's reference point and label
  // the source/identity as a spatial municipal reference, not a name match.
  let spatialReferenceFallback = false;
  if (!features.length && anchor) {
    const nearby = await queryIgnCaminosLayer(name, anchor, false);
    const ranked = nearby.map(feature => {
      const parts = geometryLineParts(feature.geometry);
      const projections = parts.map(part => {
        const line = part.map(coord => transportPathCoordinateToUtm30(coord)).filter(Boolean);
        return line.length >= 2 ? bestPathReferenceProjection(line, anchor) : null;
      }).filter(Boolean);
      const best = projections.filter(item => item.withinLimit).sort((a, b) => a.distance - b.distance)[0] || null;
      return { feature, referenceProjection: best, distance: best ? best.distance : Infinity };
    }).filter(item => Number.isFinite(item.distance))
      .sort((a, b) => a.distance - b.distance);
    if (ranked.length) {
      const nearestDistance = ranked[0].distance;
      const nearestVialId = String(getProperty(ranked[0].feature.properties || ranked[0].feature.attributes || {}, ['Vial_id']) || '').trim();
      features = ranked.filter(item => {
        const properties = item.feature.properties || item.feature.attributes || {};
        const vialId = String(getProperty(properties, ['Vial_id']) || '').trim();
        return (nearestVialId && vialId === nearestVialId) || item.distance <= nearestDistance + 25;
      }).map(item => item.feature);
      spatialReferenceFallback = true;
    }
  }
  if (!features.length) throw new Error(`El servicio IGN Caminos y sendas no ha devuelto una geometría lineal de «${name}» próxima a la referencia cartográfica disponible.`);

  const groups = new Map();
  for (const feature of features) {
    const props = feature.properties || {};
    const names = pathFeatureNamesFromProperties(props);
    const actualName = names.find(candidate => osmNameMatchesRequested(candidate, name)) || name;
    const vialId = String(getProperty(props, ['Vial_id', 'vial_id']) || '').trim();
    // Vial_id representa la identidad del itinerario en la red nacional. Se
    // agrupan sus secciones de todos los municipios antes de reconstruir la
    // geometría; OBJECTID/id_tramo nunca se utiliza como límite del camino.
    const groupKey = vialId ? `ign-vial:${vialId}` : `ign-name:${normalizeNtvSearchName(name)}`;
    if (!groups.has(groupKey)) groups.set(groupKey, { routeIdentity: vialId ? groupKey : '', vialIds: new Set(), name: actualName, features: [], parts: [] });
    const group = groups.get(groupKey);
    if (vialId) group.vialIds.add(vialId);
    group.features.push(feature);
    group.parts.push(...geometryLineParts(feature.geometry).map(part => part.map(coord => transportPathCoordinateToUtm30(coord)).filter(Boolean)).filter(part => part.length >= 2));
  }

  const provisional = [];
  for (const group of groups.values()) {
    const lines = mergeConnectedLines(group.parts, 12);
    for (const line of lines) {
      const length = polylineLength(line);
      if (length + 0.01 < targetKm * 1000) continue;
      const referenceProjection = anchor ? bestPathReferenceProjection(line, anchor) : null;
      if (anchor && (!referenceProjection || !referenceProjection.withinLimit)) continue;
      const anchorProjection = anchor ? projectOnLine(anchor.xy, line) : null;
      const candidates = [pathChainagePointFromPublishedStart(line, Math.min(targetKm * 1000, length))].filter(Boolean);
      for (const variant of candidates) {
        if (!variant.xy) continue;
        provisional.push({
          xy: variant.xy,
          point: utm30ToLonLat(variant.xy[0], variant.xy[1]),
          name: name,
          officialFeatureName: group.name,
          pk: targetKm,
          type: 'path',
          source: spatialReferenceFallback
            ? 'IGN-CNIG · Caminos y sendas · geometría contrastada con referencia municipal'
            : 'IGN-CNIG · Red de Transportes · Caminos y sendas',
          layerName: 'RT/igr_rt_viario/MapServer/7 · Caminos y sendas',
          vialId: [...group.vialIds].join(', '),
          pathRouteId: group.routeIdentity || '',
          pathLength: length, pathLine: line,
          segmentCount: group.features.length,
          chainageDirection: variant.direction,
          officialAnchorDistance: referenceProjection ? referenceProjection.distance : (anchorProjection ? anchorProjection.distance : null),
          referenceMunicipality: variant.referenceMunicipality || '',
          method: variant.direction.includes('referencia documental')
            ? `Distancia geométrica de ${formatPk(targetKm)} desde el punto de referencia publicado por el Ayuntamiento de Rojales; no es un PK oficial`
            : `PK geométrico orientativo ${variant.direction.toLowerCase()} sobre la geometría lineal IGN-CNIG; no es un PK oficial`,
          note: `${spatialReferenceFallback ? 'La geometría IGN-CNIG se ha identificado por su proximidad a referencias documentales del Camino El Raso, aunque el nombre del atributo no coincide. ' : `Nombre de la vía en IGN: ${group.name}. `}${referenceProjection ? `El trazado pasa a ${referenceProjection.distance.toFixed(1)} m de «${referenceProjection.reference.label || 'una referencia documental'}» (${referenceProjection.reference.source || anchor.source}). ` : ''}${anchorProjection ? `Distancia a la referencia PAM IF 2025: ${anchorProjection.distance.toFixed(1)} m. ` : ''}La capa IGN Caminos y sendas proporciona geometría lineal independiente. No publica origen ni sentido kilométrico oficial; la distancia se mide desde el primer extremo de la geometría publicada y es orientativa.`,
          municipalityReference: anchor ? anchor.source : ''
        });
      }
    }
  }
  const unique = uniquePathCandidatesByCoordinates(provisional, 2);
  if (!unique.length) throw new Error(`IGN Caminos y sendas localizó referencias de «${name}», pero ninguna línea conectada y próxima a la referencia permite medir ${formatPk(targetKm)}.`);

  const resolved = await mapWithConcurrency(unique, 6, async candidate => {
    throwIfManualSearchAborted();
    let municipality = await municipalityAtPoint(candidate.xy, candidate.referenceMunicipality || (anchor && anchor.municipalityName) || '').catch(() => null);
    const label = municipality ? [municipality.name, municipality.province].filter(Boolean).join(' · ') : 'Municipio no disponible';
    const { xy: _xy, ...result } = candidate;
    return {
      ...result,
      municipality: label,
      municipalityCode: municipality && municipality.code || '',
      municipalityData: municipality || null,
      municipalitySource: municipality ? municipality.source || 'ICV/IGN · delimitaciones municipales' : '',
      note: `${candidate.note} Municipio del punto PK: ${label}${municipality ? ` (verificado mediante ${municipality.source || 'un polígono municipal oficial'}).` : ' (no verificado por un servicio administrativo).'}`
    };
  });
  const filtered = requireProvinceDisambiguation(resolved, name, provinceFilter);
  return prioritizePathCandidatesByProvince(filtered);
}

async function searchPathPkInternal(name, pkText, provinceFilter = '') {
  // V67: primero se recupera toda la geometría disponible (PK 0). El PK real
  // solicitado se calcula DESPUÉS de unir las secciones y comprobar el ámbito
  // provincial sobre el recorrido completo.
  const sourceErrors = [];
  const geometryKm = 0;
  const hasOfficialLocalAnchor = Boolean(osmPathOfficialReferenceAnchor(name));
  let collected = [];

  if (hasOfficialLocalAnchor) {
    const broadChecks = await Promise.allSettled([
      searchPathPkIgnTransport(name, geometryKm, provinceFilter, false),
      searchPathPkNtv(name, geometryKm, '', false),
      searchPathPkOsm(name, geometryKm, '', false),
      searchPathPkCartoCiudad(name, geometryKm, '', false),
      searchPathPkInspire(name, geometryKm, ''),
      searchPathGeometryCv05(name)
    ]);
    const broadSuccesses = broadChecks.filter(item => item.status === 'fulfilled').flatMap(item => item.value || []);
    broadChecks.filter(item => item.status === 'rejected').forEach(item => sourceErrors.push(`Búsqueda general de caminos: ${item.reason && item.reason.message || item.reason}`));
    collected.push(...broadSuccesses);

    const hasRojalesAreaCandidate = broadSuccesses.some(candidate => {
      const locality = normalizeSearchName(getPathCandidateLocality(candidate));
      return locality === 'rojales' || locality === 'guardamar del segura' || locality === 'guardamar';
    });
    if (!hasRojalesAreaCandidate) {
        const selectedProvinceKey = normalizeSearchName(provinceFilter);
      const allowsAlicanteAnchor = !selectedProvinceKey || selectedProvinceKey.includes('alicante') || selectedProvinceKey.includes('alacant');
      if (allowsAlicanteAnchor) {
        const localChecks = await Promise.allSettled([
          searchPathPkIgnTransport(name, geometryKm, provinceFilter, true),
          searchPathPkNominatim(name, geometryKm, '', true),
          searchPathPkOsm(name, geometryKm, '', true),
          searchPathPkCartoCiudad(name, geometryKm, '', true)
        ]);
        collected.push(...localChecks.filter(item => item.status === 'fulfilled').flatMap(item => item.value || []));
        localChecks.filter(item => item.status === 'rejected').forEach(item => sourceErrors.push(`Referencia local complementaria: ${item.reason && item.reason.message || item.reason}`));
      }
    }
  }

  // Consultar las fuentes principales por el topónimo completo. Se solicita la
  // geometría sin aplicar el PK ni la provincia del punto provisional: ambos
  // criterios se aplican al recorrido ya reconstruido.
  if (!hasOfficialLocalAnchor) {
    const generalChecks = await Promise.allSettled([
      searchPathPkIgnTransport(name, geometryKm, provinceFilter, false),
      searchPathPkCartoCiudad(name, geometryKm, '', false),
      searchPathPkNtv(name, geometryKm, '', false),
      searchPathPkOsm(name, geometryKm, '', false),
      searchPathPkInspire(name, geometryKm, ''),
      searchPathGeometryCv05(name)
    ]);
    collected.push(...generalChecks.filter(item => item.status === 'fulfilled').flatMap(item => item.value || []));
    generalChecks.filter(item => item.status === 'rejected').forEach(item => sourceErrors.push(`Fuente cartográfica: ${item.reason && item.reason.message || item.reason}`));
  }

  // La RedCarreteras del ICV puede publicar los tramos bajo varios id_vial en
  // límites municipales. Recuperamos cada id y unimos después por continuidad.
  throwIfManualSearchAborted();
  let layer = null;
  try { layer = await discoverPathsLayer(); }
  catch (error) { sourceErrors.push(`RedCarreteras: ${error.message || String(error)}`); }
  if (layer) {
    let features = [];
    try { features = await fetchNamedPathFeatures(layer, name); }
    catch (error) { sourceErrors.push(`RedCarreteras: ${error.message || String(error)}`); }
    const accepted = features.filter(feature =>
      getPathFeatureNameVariants(feature.properties || {}).some(candidate => ntvSearchNameMatches(candidate, name))
    );
    if (accepted.length) {
      const groups = new Map();
      for (const feature of accepted) {
        const props = feature.properties || {};
        const vialId = normVialId(getProperty(props, ['id_vial', 'ID_VIAL', 'idvial']));
        const featureId = feature.id || feature.fid || `feature-${groups.size}`;
        const key = vialId ? `id:${vialId}` : `feature:${featureId}`;
        if (!groups.has(key)) groups.set(key, { vialId, features: [], name: getPathFeatureName(props, name) || name });
        groups.get(key).features.push(feature);
      }
      for (const group of groups.values()) {
        let recovered = group.features;
        if (group.vialId) {
          try {
            const full = await fetchWfsByVialId(layer.name, group.vialId, 10000, group.features);
            const pathOnly = full.filter(isOfficialPathFeature);
            if (pathOnly.length) recovered = pathOnly;
          } catch (_) { /* conserva los tramos recuperados por nombre */ }
        }
        const uniqueParts = new Map();
        for (const feature of recovered) {
          for (const rawPart of geometryLineParts(feature.geometry)) {
            const part = cleanPathGeometryPart(rawPart);
            if (!part) continue;
            const key = pathPartCanonicalKey(part, 0.5);
            if (!uniqueParts.has(key)) uniqueParts.set(key, part);
          }
        }
        const rawLines = mergeConnectedLines([...uniqueParts.values()], 3);
        for (const line of rawLines) {
          const length = polylineLength(line);
          if (length < 1) continue;
          const variant = pathChainagePointFromPublishedStart(line, 0);
          if (!variant || !variant.xy) continue;
          collected.push({
            xy: variant.xy,
            point: utm30ToLonLat(variant.xy[0], variant.xy[1]),
            name,
            pk: 0,
            type: 'path',
            pathRouteId: group.vialId ? `icv-vial:${group.vialId}` : '',
            source: `ICV · ${layer.name}`,
            layerName: layer.name,
            pathLength: length,
            pathLine: line,
            segmentCount: recovered.length,
            note: 'Geometría de RedCarreteras recuperada por nombre e id_vial; todos los tramos con el mismo identificador se conservan como un único itinerario lógico y se completará su unión con otros servicios cartográficos.'
          });
        }
      }
    }
  }

  // Si las fuentes de alcance regional no han devuelto geometría, se conserva
  // una última consulta al Nomenclátor/OSM y los diagnósticos de las fuentes.
  if (!collected.length) {
    try { collected.push(...await searchPathPkNtv(name, geometryKm, '', false)); }
    catch (error) { sourceErrors.push(`Nomenclátor: ${error.message || String(error)}`); }
    try { collected.push(...await searchPathPkOsm(name, geometryKm, '', false)); }
    catch (error) { sourceErrors.push(`OpenStreetMap: ${error.message || String(error)}`); }
    try { collected.push(...await searchPathPkInspire(name, geometryKm, '')); }
    catch (error) { sourceErrors.push(`INSPIRE/IDEE: ${error.message || String(error)}`); }
    try { collected.push(...await searchPathGeometryCv05(name)); }
    catch (error) { sourceErrors.push(`ICV CV05: ${error.message || String(error)}`); }
  }

  const withGeometry = collected.filter(candidate => candidate && Array.isArray(candidate.pathLine) && candidate.pathLine.length >= 2);
  if (!withGeometry.length) {
    throw new Error(`No se han podido recuperar geometrías lineales del camino «${name}». ${sourceErrors.join(' ')}`.trim());
  }
  return withGeometry;
}

function pathMunicipalityRecordsFromFeatures(features, source) {
  const byKey = new Map();
  for (const feature of features || []) {
    const attributes = feature && feature.attributes || feature && feature.properties || {};
    const name = String(attributes.nom_mun_cas || attributes.nom_mun_val || attributes.nombre || attributes.name || '').trim();
    const province = canonicalPathProvinceName(attributes.provincia || attributes.province || '');
    if (!name || !province) continue;
    const code = String(attributes.cod_ine_mun || attributes.codine || attributes.codigo || '').trim();
    const key = code || `${normalizeSearchName(name)}|${normalizeSearchName(province)}`;
    if (!byKey.has(key)) byKey.set(key, {
      code, name, valencianName: String(attributes.nom_mun_val || name).trim(),
      province, source
    });
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

function normalizedPathLineParts(lineOrLines) {
  if (!Array.isArray(lineOrLines) || !lineOrLines.length) return [];
  const first = lineOrLines[0];
  if (Array.isArray(first) && Number.isFinite(Number(first[0])) && Number.isFinite(Number(first[1]))) return [lineOrLines];
  return lineOrLines.filter(line => Array.isArray(line) && line.length >= 2);
}

async function queryMunicipalitiesIntersectingPathIcv(lineOrLines) {
  const paths = normalizedPathLineParts(lineOrLines).map(line => line
    .map(point => [Number(point[0]), Number(point[1])])
    .filter(point => point.every(Number.isFinite)))
    .filter(coords => coords.length >= 2);
  if (!paths.length) return [];
  const params = new URLSearchParams({
    where: '1=1',
    geometry: JSON.stringify({ paths, spatialReference: { wkid: 25830 } }),
    geometryType: 'esriGeometryPolyline',
    inSR: '25830',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'cod_ine_mun,nom_mun_cas,nom_mun_val,provincia',
    returnGeometry: 'false',
    returnExceededLimitFeatures: 'true',
    resultRecordCount: '2000',
    f: 'json'
  });
  const { response, data } = await fetchJsonWithTimeout(MUNICIPALITY_QUERY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: params.toString(), mode: 'cors', credentials: 'omit', cache: 'no-store'
  }, 9000, 'Términos municipales del recorrido ICV');
  if (!response.ok || data.error) throw new Error(data.error && data.error.message || `ICV municipios HTTP ${response.status}`);
  return pathMunicipalityRecordsFromFeatures(data.features || [], 'ICV · delimitaciones municipales · intersección con el recorrido completo');
}

async function queryMunicipalitiesIntersectingPathIgn(lineOrLines) {
  const paths = normalizedPathLineParts(lineOrLines).map(line => line
    .map(point => utm30ToLonLat(Number(point[0]), Number(point[1])))
    .filter(point => Array.isArray(point) && point.every(Number.isFinite)))
    .filter(coords => coords.length >= 2);
  if (!paths.length) return [];
  const params = new URLSearchParams({
    where: '1=1',
    geometry: JSON.stringify({ paths, spatialReference: { wkid: 4258 } }),
    geometryType: 'esriGeometryPolyline',
    inSR: '4258',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'codine,nombre,provincia',
    returnGeometry: 'false',
    returnExceededLimitFeatures: 'true',
    resultRecordCount: '2000',
    f: 'json'
  });
  const { response, data } = await fetchJsonWithTimeout(IGN_MUNICIPALITY_QUERY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: params.toString(), mode: 'cors', credentials: 'omit', cache: 'no-store'
  }, 9000, 'Términos municipales del recorrido IGN-CNIG');
  if (!response.ok || data.error) throw new Error(data.error && data.error.message || `IGN municipios HTTP ${response.status}`);
  return pathMunicipalityRecordsFromFeatures(data.features || [], 'IGN-CNIG · unidades administrativas · intersección con el recorrido completo');
}

async function municipalitiesAlongPath(lineOrLines) {
  const lines = normalizedPathLineParts(lineOrLines);
  if (!lines.length) return { records: [], source: '', errors: ['La geometría completa del camino no está disponible.'] };
  const checks = await Promise.allSettled([
    queryMunicipalitiesIntersectingPathIcv(lines),
    queryMunicipalitiesIntersectingPathIgn(lines)
  ]);
  const records = new Map();
  const sources = [];
  const errors = [];
  checks.forEach((result, index) => {
    const source = index === 0 ? 'ICV' : 'IGN-CNIG';
    if (result.status === 'rejected') {
      errors.push(`${source}: ${result.reason && result.reason.message || result.reason}`);
      return;
    }
    if (result.value.length) sources.push(source);
    for (const record of result.value || []) {
      const key = record.code || `${normalizeSearchName(record.name)}|${normalizeSearchName(record.province)}`;
      if (!records.has(key)) records.set(key, record);
    }
  });
  return {
    records: [...records.values()].sort((a, b) => a.name.localeCompare(b.name, 'es')),
    source: [...new Set(sources)].join(' + '),
    errors
  };
}

function pathGeometryCacheKey(line) {
  if (!Array.isArray(line) || line.length < 2) return '';
  const length = polylineLength(line);
  const samples = [];
  for (let index = 0; index <= 12; index++) {
    const point = pointAlongLine(line, length * index / 12);
    if (point) samples.push(`${Number(point[0]).toFixed(0)},${Number(point[1]).toFixed(0)}`);
  }
  const forward = samples.join('|');
  const reverse = samples.slice().reverse().join('|');
  return `${forward < reverse ? forward : reverse}|${Math.round(length)}`;
}

async function enrichPathCandidatesWithMunicipalities(candidates) {
  const pathCandidates = (candidates || []).filter(candidate => candidate && candidate.type === 'path' && Array.isArray(candidate.pathLine));
  const output = await mapWithConcurrency(pathCandidates, 3, async candidate => {
    const lines = normalizedPathLineParts(candidate.pathLines || [candidate.pathLine]);
    const coverage = await municipalitiesAlongPath(lines);
    const records = coverage && coverage.records || [];
    const firstLine = lines[0] || candidate.pathLine;
    const lastLine = lines[lines.length - 1] || candidate.pathLine;
    const startXY = (candidate.pathStartXY || firstLine[0]).slice(0, 2);
    const endXY = (candidate.pathEndXY || lastLine[lastLine.length - 1]).slice(0, 2);
    const [startAdmin, endAdmin] = await Promise.all([
      municipalityAtPoint(startXY).catch(() => null),
      municipalityAtPoint(endXY).catch(() => null)
    ]);
    const startLonLat = utm30ToLonLat(startXY[0], startXY[1]);
    const endLonLat = utm30ToLonLat(endXY[0], endXY[1]);
    const names = records.map(record => record.name);
    const provinces = [...new Set(records.map(record => canonicalPathProvinceName(record.province)).filter(Boolean))];
    const municipalitySummary = records.length ? names.join(', ') : '';
    const provinceSummary = provinces.length ? provinces.join(', ') : '';
    const endpointLabel = admin => admin ? [admin.name, admin.province].filter(Boolean).join(' · ') : 'Municipio no verificado';
    const startDescription = `${endpointLabel(startAdmin)} (${startLonLat[1].toFixed(6)}, ${startLonLat[0].toFixed(6)})`;
    const endDescription = `${endpointLabel(endAdmin)} (${endLonLat[1].toFixed(6)}, ${endLonLat[0].toFixed(6)})`;
    const coverageVerified = records.length > 0;
    const pathLength = Number(candidate.pathLength || lines.reduce((sum, line) => sum + polylineLength(line), 0));
    const multiLine = lines.length > 1;
    const note = coverageVerified
      ? `Recorrido consolidado: ${municipalitySummary}. Provincia(s): ${provinceSummary}. Inicio: ${startDescription}. Final: ${endDescription}. La geometría se conserva como una única entidad de camino (${pathLength.toFixed(1)} m).`
      : `La geometría se conserva como una única entidad de camino de ${pathLength.toFixed(1)} m, pero los servicios administrativos no han podido verificar todos los municipios. Inicio: ${startDescription}. Final: ${endDescription}. ${coverage && coverage.errors ? coverage.errors.join(' ') : ''}`;
    const coordinates = lines.map(line => line.map(point => utm30ToLonLat(point[0], point[1])));
    return {
      ...candidate,
      pathLines: lines,
      pathGeometry: multiLine
        ? { type: 'MultiLineString', coordinates }
        : { type: 'LineString', coordinates: coordinates[0] || [] },
      pathStartXY: startXY,
      pathEndXY: endXY,
      pathStartLonLat: startLonLat,
      pathEndLonLat: endLonLat,
      pathStartMunicipality: startAdmin,
      pathEndMunicipality: endAdmin,
      pathStartDescription: startDescription,
      pathEndDescription: endDescription,
      routeMunicipalities: records,
      routeMunicipalityNames: names,
      routeProvinces: provinces,
      province: provinceSummary,
      municipalitiesLabel: municipalitySummary || 'No verificados',
      municipalCoverageVerified: coverageVerified,
      municipality: coverageVerified ? `${municipalitySummary}${provinceSummary ? ` · ${provinceSummary}` : ''}` : 'Municipios no verificados',
      municipalityCoverageSource: coverage && coverage.source || (records[0] && records[0].source || ''),
      pathLength,
      pathDisconnectedPartsCount: lines.length,
      note: `${candidate.note || ''} ${note}`.trim()
    };
  });
  return output;
}

// V72: el proyecto se limita a Alicante/Alacant. El inventario provincial
// IGR-RT del CNIG se incluye localmente para buscar por id_vial y reconstruir
// todas las secciones del mismo vial sin depender del municipio.
async function loadAlicantePathNetwork() {
  if (state.alicantePathNetwork) return state.alicantePathNetwork;
  if (state.alicantePathNetworkPromise) return state.alicantePathNetworkPromise;
  state.alicantePathNetworkPromise = (async () => {
    const response = await fetch('./caminos-alicante.json?v=72', { cache: 'force-cache' });
    if (!response.ok) throw new Error(`No se ha podido cargar el inventario provincial de caminos de Alicante (HTTP ${response.status}).`);
    const data = await response.json();
    if (!data || !Array.isArray(data.routes) || !data.routes.length) {
      throw new Error('El inventario provincial de caminos de Alicante está vacío o tiene un formato no válido.');
    }
    state.alicantePathNetwork = data;
    return data;
  })().catch(error => {
    state.alicantePathNetworkPromise = null;
    throw error;
  });
  return state.alicantePathNetworkPromise;
}

function alicantePathNameKey(value) {
  return ntvSignificantTokens(value).join(' ').trim();
}

function alicantePathPhoneticToken(value, variant = 'seseo') {
  let token = normalizeSearchName(value).replace(/[^a-z0-9ñ]/g, '');
  if (!token) return '';
  // Equivalencias fonéticas frecuentes entre castellano y valenciano:
  // b/v, h muda, qu/k, g/j ante e-i, ll/y y c/z/s en pronunciación seseante.
  token = token
    .replace(/qu/g, 'k')
    .replace(/gu(?=[ei])/g, 'g')
    .replace(/ch/g, 'x')
    .replace(/ll/g, 'y')
    .replace(/v/g, 'b')
    .replace(/h/g, '')
    .replace(/g(?=[ei])/g, 'x')
    .replace(/j/g, 'x')
    .replace(/c(?=[ei])/g, variant === 'distincion' ? 'z' : 's')
    .replace(/z/g, variant === 'distincion' ? 'z' : 's')
    .replace(/c/g, 'k')
    .replace(/y/g, 'i')
    .replace(/rr/g, 'r')
    .replace(/(.)\1+/g, '$1');
  return token;
}

function alicantePathEditDistance(first, second) {
  const a = String(first || ''), b = String(second || '');
  if (!a) return b.length;
  if (!b) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = previous[j];
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
      diagonal = above;
    }
  }
  return previous[b.length];
}

function alicantePathStringSimilarity(first, second) {
  const a = String(first || ''), b = String(second || '');
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  return Math.max(0, 1 - alicantePathEditDistance(a, b) / Math.max(a.length, b.length));
}

function alicantePathPhoneticSimilarity(requestedName, candidateName) {
  const requestedTokens = ntvSignificantTokens(requestedName);
  const candidateTokens = ntvSignificantTokens(candidateName);
  if (!requestedTokens.length || !candidateTokens.length) return 0;
  const queryCoverage = requestedTokens.map(token => {
    const keys = [alicantePathPhoneticToken(token, 'seseo'), alicantePathPhoneticToken(token, 'distincion')];
    return Math.max(...candidateTokens.map(candidate => Math.max(
      alicantePathStringSimilarity(keys[0], alicantePathPhoneticToken(candidate, 'seseo')),
      alicantePathStringSimilarity(keys[1], alicantePathPhoneticToken(candidate, 'distincion'))
    )));
  }).reduce((sum, score) => sum + score, 0) / requestedTokens.length;
  const candidateCoverage = candidateTokens.map(token => {
    const keys = [alicantePathPhoneticToken(token, 'seseo'), alicantePathPhoneticToken(token, 'distincion')];
    return Math.max(...requestedTokens.map(requested => Math.max(
      alicantePathStringSimilarity(keys[0], alicantePathPhoneticToken(requested, 'seseo')),
      alicantePathStringSimilarity(keys[1], alicantePathPhoneticToken(requested, 'distincion'))
    )));
  }).reduce((sum, score) => sum + score, 0) / candidateTokens.length;
  const sequenceSeseo = alicantePathStringSimilarity(
    requestedTokens.map(token => alicantePathPhoneticToken(token, 'seseo')).join(' '),
    candidateTokens.map(token => alicantePathPhoneticToken(token, 'seseo')).join(' ')
  );
  const sequenceDistincion = alicantePathStringSimilarity(
    requestedTokens.map(token => alicantePathPhoneticToken(token, 'distincion')).join(' '),
    candidateTokens.map(token => alicantePathPhoneticToken(token, 'distincion')).join(' ')
  );
  const sequence = Math.max(sequenceSeseo, sequenceDistincion);
  return Math.max(0, Math.min(1, queryCoverage * 0.62 + candidateCoverage * 0.18 + sequence * 0.20));
}

function matchAlicantePathNames(routes, requestedName) {
  const requestedKey = alicantePathNameKey(requestedName);
  if (!requestedKey) return { mode: 'none', exact: [], suggestions: [] };
  const exact = (routes || []).filter(route => [route.name, ...(route.altNames || [])]
    .some(alias => alicantePathNameKey(alias) === requestedKey));
  if (exact.length) return { mode: 'exact', exact, suggestions: [] };

  const scored = (routes || []).map(route => {
    const aliases = [route.name, ...(route.altNames || [])].filter(Boolean);
    const score = Math.max(0, ...aliases.map(alias => alicantePathPhoneticSimilarity(requestedName, alias)));
    return { route, score };
  }).filter(item => item.score >= (ntvSignificantTokens(requestedName).length <= 1 ? 0.48 : 0.43));
  scored.sort((a, b) => b.score - a.score || String(a.route.name).localeCompare(String(b.route.name), 'es'));

  // Group identical display names together while retaining every id_vial as a
  // selectable route record: homonymous paths are not collapsed by name alone.
  const groups = new Map();
  for (const item of scored) {
    const key = alicantePathNameKey(item.route.name) || normalizeSearchName(item.route.name);
    if (!groups.has(key)) groups.set(key, { name: item.route.name, score: item.score, routes: [] });
    const group = groups.get(key);
    group.score = Math.max(group.score, item.score);
    group.routes.push(item.route);
  }
  const suggestions = [...groups.values()]
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'es'))
    .slice(0, 10);
  return { mode: suggestions.length ? 'phonetic' : 'none', exact: [], suggestions };
}

function buildAlicantePathSegmentCandidates(routes, requestedName, matchKind = 'exact', matchScore = 1) {
  const candidates = [];
  for (const route of routes || []) {
    const routeId = String(route.id || '').trim();
    if (!routeId) continue;
    for (const rawLine of route.segments || []) {
      if (!Array.isArray(rawLine) || rawLine.length < 2) continue;
      const line = cleanPathGeometryPart(rawLine.map(point => {
        if (!Array.isArray(point) || point.length < 2) return null;
        return lonLatToUtm30(Number(point[0]), Number(point[1]));
      }).filter(Boolean));
      if (!line || polylineLength(line) < 1) continue;
      candidates.push({
        type: 'path',
        name: route.name,
        requestedSearchName: requestedName,
        matchKind,
        matchScore,
        officialRouteId: routeId,
        pathRouteId: `ign-igr-rt:${routeId}`,
        source: 'IGN-CNIG · Red de Transporte provincial de Alicante · rt_tramo_vial',
        pathLine: line,
        segmentCount: 1,
        note: `Geometría del inventario provincial IGR-RT del IGN/CNIG. Se agrupan todas las secciones asociadas al id_vial ${routeId}, sin utilizar el término municipal como límite del recorrido.`
      });
    }
  }
  return candidates;
}

async function searchAlicanteOfficialPathRoutes(routes, displayName, requestedName, matchKind = 'exact', matchScore = 1) {
  // En IGR-RT, id_vial es la identidad del camino completo. No se debe
  // dividir un mismo id_vial en resultados distintos solo porque su geometría
  // contenga varios componentes o algunos segmentos no puedan volver a
  // asociarse por proximidad después de la reconstrucción topológica.
  const routesById = new Map();
  for (const route of routes || []) {
    const id = String(route && route.id || '').trim();
    if (!id) continue;
    if (!routesById.has(id)) routesById.set(id, { id, name: route.name || displayName, routes: [] });
    routesById.get(id).routes.push(route);
  }

  const completeCandidates = [];
  for (const routeGroup of routesById.values()) {
    const segmentCandidates = buildAlicantePathSegmentCandidates(routeGroup.routes, requestedName, matchKind, matchScore);
    if (!segmentCandidates.length) continue;
    const reconstructed = reconstructCompletePathCandidates(segmentCandidates, routeGroup.name, null, { locationOnly: true });

    // Conserva una única colección MultiLineString por id_vial. La geometría
    // de cada componente procede de las secciones publicadas; no se dibujan
    // conectores entre componentes cuando el inventario no publica esa unión.
    const routeLines = [];
    for (const item of reconstructed) {
      for (const line of normalizedPathLineParts(item.pathLines || (item.pathLine ? [item.pathLine] : []))) {
        if (!Array.isArray(line) || line.length < 2 || polylineLength(line) < 1) continue;
        if (routeLines.some(existing => pathLinesRepresentSameRoute(existing, line))) continue;
        const coveredByExisting = routeLines.some(existing => pathLineCoveredBy(existing, line, 8));
        if (coveredByExisting) continue;
        for (let index = routeLines.length - 1; index >= 0; index--) {
          if (pathLineCoveredBy(line, routeLines[index], 8)) routeLines.splice(index, 1);
        }
        routeLines.push(line);
      }
    }
    if (!routeLines.length) continue;

    const pathLength = routeLines.reduce((sum, line) => sum + polylineLength(line), 0);
    const midpoint = pathPointAlongComponents(routeLines, pathLength / 2);
    if (!midpoint || !midpoint.xy) continue;
    const firstLine = routeLines[0];
    const lastLine = routeLines[routeLines.length - 1];
    const representative = reconstructed[0] || {};
    const officialRouteId = `ign-igr-rt:${routeGroup.id}`;
    completeCandidates.push({
      ...representative,
      type: 'path',
      name: routeGroup.name || displayName,
      point: utm30ToLonLat(midpoint.xy[0], midpoint.xy[1]),
      pk: null,
      pathLocationMode: true,
      pathLocationAlongMeters: pathLength / 2,
      pathLine: routeLines.slice().sort((a, b) => polylineLength(b) - polylineLength(a))[0],
      pathLines: routeLines,
      pathLength,
      segmentCount: routeGroup.routes.reduce((sum, route) => sum + (route.segments || []).length, 0),
      pathRouteId: officialRouteId,
      pathRouteIds: [officialRouteId],
      officialRouteId: routeGroup.id,
      officialRouteName: routeGroup.name || displayName,
      pathGeometryUnified: true,
      pathDisconnectedPartsCount: routeLines.length,
      pathStartXY: firstLine[0].slice(0, 2),
      pathEndXY: lastLine[lastLine.length - 1].slice(0, 2),
      pathStartLonLat: utm30ToLonLat(firstLine[0][0], firstLine[0][1]),
      pathEndLonLat: utm30ToLonLat(lastLine[lastLine.length - 1][0], lastLine[lastLine.length - 1][1]),
      matchKind,
      matchScore,
      requestedSearchName: requestedName,
      source: 'IGN-CNIG · Red de Transporte provincial de Alicante · rt_tramo_vial',
      note: matchKind === 'phonetic'
        ? `Sugerencia aproximada para «${requestedName}» (${Math.round(matchScore * 100)}% de similitud). Se han reunido en una sola ficha los ${segmentCandidates.length} segmentos asociados al id_vial ${routeGroup.id}; el inventario publica ${routeLines.length} componente(s) geométrico(s). Comprueba el nombre, la longitud y los municipios antes de elegir.`
        : `Se han reunido en una sola ficha todos los segmentos publicados para el id_vial ${routeGroup.id}, sin separar el recorrido por términos municipales. El inventario publica ${routeLines.length} componente(s) geométrico(s); los componentes discontinuos se conservan juntos como una MultiLineString y no se inventan conexiones.`
    });
  }
  if (!completeCandidates.length) {
    throw new Error(`El inventario provincial no contiene geometrías lineales utilizables para «${displayName}».`);
  }
  return enrichPathCandidatesWithMunicipalities(completeCandidates);
}

async function searchPathLocation(name) {
  const timeoutMs = 90000;
  const previousController = state.searchAbortController;
  const controller = new AbortController();
  state.searchAbortController = controller;
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const data = await loadAlicantePathNetwork();
    throwIfManualSearchAborted();
    const matches = matchAlicantePathNames(data.routes, name);

    if (matches.mode === 'exact') {
      const groupedByName = new Map();
      for (const route of matches.exact) {
        const key = alicantePathNameKey(route.name);
        if (!groupedByName.has(key)) groupedByName.set(key, { name: route.name, routes: [] });
        groupedByName.get(key).routes.push(route);
      }
      const exactResults = [];
      for (const group of groupedByName.values()) {
        const found = await searchAlicanteOfficialPathRoutes(group.routes, group.name, name, 'exact', 1);
        exactResults.push(...found);
      }
      if (exactResults.length) return exactResults;
    }

    // Cuando el inventario provincial no tiene el nombre exacto, se consultan
    // los servicios externos existentes antes de recurrir a sugerencias fonéticas.
    // Se fija Alicante como ámbito porque esta edición de la PWA es provincial.
    if (matches.mode !== 'exact') {
      try {
        const remote = await searchPathPkInternal(name, '0', 'Alicante');
        if (remote && remote.length) {
          const complete = reconstructCompletePathCandidates(remote, name, null, { locationOnly: true });
          const enriched = await enrichPathCandidatesWithMunicipalities(complete);
          return enriched.map(candidate => ({
            ...candidate,
            matchKind: 'exact',
            matchScore: 1,
            requestedSearchName: name
          }));
        }
      } catch (error) {
        // El error de una fuente remota no impide utilizar el índice provincial
        // local para proponer nombres parecidos.
      }
    }

    if (matches.mode === 'phonetic' && matches.suggestions.length) {
      const suggestions = [];
      for (const suggestion of matches.suggestions) {
        throwIfManualSearchAborted();
        const found = await searchAlicanteOfficialPathRoutes(
          suggestion.routes, suggestion.name, name, 'phonetic', suggestion.score
        );
        suggestions.push(...found);
      }
      if (suggestions.length) return suggestions;
    }

    throw new Error(
      `No se ha encontrado el camino «${name}» con coincidencia exacta en el inventario provincial de Alicante ni en los servicios complementarios. `
      + `Tampoco se han localizado nombres suficientemente próximos por similitud fonética en los ${data.routeCount || data.routes.length} viales identificados del inventario IGR-RT.`
    );
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`La búsqueda de «${name}» se ha detenido al alcanzar el límite de ${Math.round(timeoutMs / 1000)} segundos. Puedes repetirla.`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
    state.searchAbortController = previousController;
  }
}

async function searchPathPk(name, pkText, provinceFilter = '') {
  const timeoutMs = 90000;
  const previousController = state.searchAbortController;
  const controller = new AbortController();
  state.searchAbortController = controller;
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const targetKm = parseSearchPkKm(pkText);
    const geometryCandidates = await searchPathPkInternal(name, '0', provinceFilter);
    const completeRoutes = reconstructCompletePathCandidates(geometryCandidates, name, targetKm);
    const enrichedRoutes = await enrichPathCandidatesWithMunicipalities(completeRoutes);
    const provinceQuery = normalizeSearchName(provinceFilter);
    const filtered = provinceQuery
      ? enrichedRoutes.filter(candidate => (candidate.routeProvinces || []).some(province => {
          const canonical = normalizeSearchName(canonicalPathProvinceName(province));
          return canonical === provinceQuery || canonical.includes(provinceQuery) || provinceQuery.includes(canonical);
        }))
      : enrichedRoutes;
    if (!filtered.length) {
      const verified = enrichedRoutes.some(candidate => Array.isArray(candidate.routeProvinces) && candidate.routeProvinces.length);
      if (!verified) throw new Error(`Se ha reconstruido «${name}», pero no se ha podido verificar qué provincia(s) atraviesa su geometría completa. No se asignará una provincia por el municipio del PK.`);
      throw new Error(provinceFilterError(name, provinceFilter));
    }
    return filtered.sort(comparePathCandidatesByProvince);
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`La búsqueda de «${name}» se ha detenido al alcanzar el límite de ${Math.round(timeoutMs / 1000)} segundos. Se han cancelado las consultas pendientes; puedes repetir la búsqueda sin que siga trabajando en segundo plano.`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
    state.searchAbortController = previousController;
  }
}

function manualNormalizePortalNumber(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/^\s*(?:N(?:UM(?:ERO)?)?\.?|N[º°]|#)\s*/i, '')
    .replace(/[^A-Z0-9]/g, '');
}

function manualMunicipalityMatches(actual, requested) {
  const clean = value => normalizeSearchName(String(value || '').split(',')[0].replace(/\s*\([^)]*\)\s*$/, ''));
  const a = clean(actual), b = clean(requested);
  return Boolean(a && b && a === b);
}

function manualStreetNameMatches(actual, requested) {
  const clean = value => {
    const first = String(value || '').split(/[;,]/)[0]
      .replace(/^\s*(?:c\/?|cl\.?|calle|carrer|av\.?|avda\.?|avenida|avinguda|pza\.?|plaza)\s+/i, '')
      .replace(/\s+(?:n[º°o.]?\s*)?\d{1,5}[a-z]?(?:\s*(?:-|\/)\s*\d{1,5}[a-z]?)?\s*$/i, '')
      .trim();
    return normalizeStreetForCompare(first);
  };
  const a = clean(actual), b = clean(requested);
  if (!a || !b) return false;
  if (a === b) return true;
  const aa = new Set(a.split(' ').filter(token => token.length > 1));
  const bb = new Set(b.split(' ').filter(token => token.length > 1));
  const common = [...aa].filter(token => bb.has(token)).length;
  return common >= Math.min(aa.size, bb.size) && common / Math.max(aa.size, bb.size) >= 0.8;
}

function manualCartoPortalNumber(candidate) {
  if (!candidate || candidate.noNumber === true || String(candidate.noNumber).toLowerCase() === 'true') return '';
  const raw = candidate.portalNumber ?? candidate.portalnumber ?? candidate.portal_number
    ?? candidate.numero ?? candidate.number ?? candidate.num_portal;
  if (raw === null || raw === undefined || String(raw).trim() === '') return '';
  const extension = candidate.extension ?? candidate.portalExtension ?? '';
  return manualNormalizePortalNumber(`${raw}${extension ? ` ${extension}` : ''}`);
}

function manualCartoStreetCandidateMatches(candidate, municipality, streetName, number) {
  if (!candidate) return false;
  const type = cartoCiudadCandidateType(candidate);
  if (!['portal', 'callejero'].includes(type)) return false;
  const actualMunicipality = candidate.muni || candidate.municipio || candidate.municipality || '';
  if (!manualMunicipalityMatches(actualMunicipality, municipality)) return false;
  const actualStreet = candidate.address || candidate.streetName || candidate.via || candidate.nombre || candidate.name || '';
  if (!manualStreetNameMatches(actualStreet, streetName)) return false;
  if (type === 'portal') {
    return manualCartoPortalNumber(candidate) === manualNormalizePortalNumber(number);
  }
  // CartoCiudad may return the street entity (callejero) rather than the
  // portal candidate. Its documented find operation accepts the portal number
  // together with the street ID and resolves the exact address point.
  return Boolean(String(candidate.id || '').trim());
}

function manualAddressCandidateResult(point, municipality, streetName, number, source, details = {}) {
  if (!Array.isArray(point) || point.length < 2) return null;
  const lon = Number(point[0]), lat = Number(point[1]);
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) return null;
  return {
    type: 'street',
    name: `${streetName} ${number}`.trim(),
    streetName,
    number: String(number).trim(),
    municipality: String(municipality || '').trim(),
    point: [lon, lat],
    pk: null,
    method: `Dirección postal ${streetName} ${number}, ${municipality}. Punto de portal geocodificado; no es una aproximación al centro de la calle.`,
    source,
    note: details.note || `Se ha localizado el portal ${number} de ${streetName} en ${municipality}. Comprueba que el número y la localidad coinciden con la dirección solicitada.`,
    addressId: details.id || '',
    cadastralReference: details.reference || ''
  };
}

function cartoCiudadAddressRecord(payload) {
  if (!payload || typeof payload !== 'object') return {};
  if (payload.type === 'Feature' && payload.properties) return payload.properties;
  if (payload.type === 'FeatureCollection' && Array.isArray(payload.features)) {
    const feature = payload.features.find(item => item && item.properties);
    return feature ? feature.properties : {};
  }
  if (Array.isArray(payload)) return payload.length ? cartoCiudadAddressRecord(payload[0]) : {};
  for (const key of ['result', 'results', 'data', 'candidates', 'features']) {
    if (payload[key] !== undefined) {
      const record = cartoCiudadAddressRecord(payload[key]);
      if (Object.keys(record).length) return record;
    }
  }
  return payload;
}

async function resolveCartoCiudadStreetCandidate(candidate, municipality, streetName, number) {
  const candidateType = cartoCiudadCandidateType(candidate);
  let item = candidate;
  // Only a CartoCiudad entity of type portal is a point already tied to a
  // house number. A callejero candidate is a whole street and MUST be resolved
  // with find?portal=<number>; its representative point is never accepted.
  let point = candidateType === 'portal' ? cartoCiudadPointFromPayload(candidate) : null;
  if (!point) {
    const id = String(candidate.id || '').trim();
    if (!id) return null;
    const params = new URLSearchParams({ id, type: candidateType, portal: String(number).trim(), outputformat: 'geojson' });
    let payload;
    try {
      payload = await fetchCartoCiudadJsonp('find', params, 10000);
    } catch (jsonpError) {
      const url = `${CARTOCIUDAD_GEOCODER_BASE}/find?${params.toString()}`;
      const response = await fetchJsonWithTimeout(url, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store' }, 12000, 'CartoCiudad portal');
      if (!response.response.ok) throw new Error(`CartoCiudad find HTTP ${response.response.status}`);
      payload = response.data;
    }
    item = { ...candidate, ...cartoCiudadAddressRecord(payload) };
    point = cartoCiudadPointFromPayload(payload);
  }
  if (!point) return null;
  const returnedNumber = manualCartoPortalNumber(item);
  // Do not accept a generic street centroid or a portal with an absent/different
  // number. CartoCiudad find returns portalNumber for a successful exact lookup.
  if (returnedNumber !== manualNormalizePortalNumber(number)) return null;
  const returnedMunicipality = item.muni || item.municipio || item.municipality || '';
  if (!manualMunicipalityMatches(returnedMunicipality, municipality)) return null;
  const returnedStreet = item.address || item.streetName || item.via || item.nombre || '';
  if (!manualStreetNameMatches(returnedStreet, streetName)) return null;
  return manualAddressCandidateResult(
    point, municipality, streetName, number,
    'IGN-CNIG · CartoCiudad Geocoder · portal de dirección',
    { id: item.id || candidate.id || '', reference: item.refCatastral || candidate.refCatastral || '',
      note: `Portal ${number} de «${streetName}», localidad «${municipality}», localizado mediante CartoCiudad del IGN-CNIG.` }
  );
}

async function searchStreetAddressCartoCiudad(municipality, streetName, number) {
  const fullAddress = `${streetName} ${number}, ${municipality}`;
  const requests = await Promise.allSettled([
    fetchCartoCiudadCandidates(fullAddress, 30, { poblacion_filter: municipality }),
    fetchCartoCiudadCandidates(fullAddress, 30),
    fetchCartoCiudadCandidates(`${number} ${streetName}, ${municipality}`, 30)
  ]);
  const candidates = [];
  const errors = [];
  for (const result of requests) {
    if (result.status === 'fulfilled') candidates.push(...result.value);
    else errors.push(result.reason && result.reason.message ? result.reason.message : String(result.reason));
  }
  const uniqueCandidates = [];
  const seen = new Set();
  for (const candidate of candidates) {
    if (!manualCartoStreetCandidateMatches(candidate, municipality, streetName, number)) continue;
    const key = `${candidate.id || ''}|${cartoCiudadCandidateType(candidate)}|${manualCartoPortalNumber(candidate)}`;
    if (!seen.has(key)) { seen.add(key); uniqueCandidates.push(candidate); }
  }
  const resolved = await Promise.allSettled(uniqueCandidates.slice(0, 12).map(candidate =>
    resolveCartoCiudadStreetCandidate(candidate, municipality, streetName, number)
  ));
  const output = resolved.filter(item => item.status === 'fulfilled' && item.value).map(item => item.value);
  const unique = uniqueByCoordinates(output, 2);
  if (unique.length) return unique;
  const resolutionErrors = resolved.filter(item => item.status === 'rejected')
    .map(item => item.reason && item.reason.message ? item.reason.message : String(item.reason));
  const detail = [...errors, ...resolutionErrors].filter(Boolean).slice(0, 3).join(' | ');
  throw new Error(`CartoCiudad no ha devuelto el portal exacto «${streetName} ${number}, ${municipality}».${detail ? ` ${detail}` : ''}`);
}

async function searchStreetAddressNominatim(municipality, streetName, number) {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('street', `${number} ${streetName}`);
  url.searchParams.set('city', municipality);
  url.searchParams.set('country', 'Spain');
  url.searchParams.set('countrycodes', 'es');
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('addressdetails', '1');
  url.searchParams.set('limit', '10');
  const { response, data } = await fetchJsonWithTimeout(url.toString(), {
    method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', headers: { Accept: 'application/json' }
  }, 12000, 'OpenStreetMap Nominatim');
  if (!response.ok) throw new Error(`Nominatim HTTP ${response.status}`);
  if (!Array.isArray(data)) throw new Error('Nominatim no devolvió una lista de direcciones.');
  const matched = data.filter(item => {
    const address = item.address || {};
    const actualMunicipality = address.municipality || address.city || address.town || address.village || address.hamlet || '';
    const actualStreet = address.road || address.pedestrian || address.residential || address.street || '';
    const actualNumber = address.house_number || '';
    return manualMunicipalityMatches(actualMunicipality, municipality)
      && manualStreetNameMatches(actualStreet, streetName)
      && manualNormalizePortalNumber(actualNumber) === manualNormalizePortalNumber(number);
  });
  const results = matched.map(item => manualAddressCandidateResult(
    [Number(item.lon), Number(item.lat)], municipality, streetName, number,
    'OpenStreetMap · Nominatim · dirección y número exactos',
    { id: String(item.place_id || ''), note: `OpenStreetMap identifica el portal ${number} de «${streetName}» en «${municipality}». Fuente complementaria no oficial.` }
  )).filter(Boolean);
  return uniqueByCoordinates(results, 2);
}

async function searchStreetAddress(municipality, streetName, number) {
  const timeoutMs = 45000;
  const previousController = state.searchAbortController;
  const controller = new AbortController();
  state.searchAbortController = controller;
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let cartoError = '';
    try {
      const results = await searchStreetAddressCartoCiudad(municipality, streetName, number);
      if (results.length) return results;
    } catch (error) { cartoError = error.message || String(error); }
    throwIfManualSearchAborted();
    try {
      const results = await searchStreetAddressNominatim(municipality, streetName, number);
      if (results.length) return results;
      throw new Error('Nominatim no ha encontrado una coincidencia exacta de localidad, calle y número.');
    } catch (error) {
      if (controller.signal.aborted) throw error;
      throw new Error(`${cartoError || 'CartoCiudad no ha devuelto una coincidencia exacta.'} ${error.message || String(error)}`);
    }
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`La búsqueda de «${streetName} ${number}, ${municipality}» se ha detenido tras ${Math.round(timeoutMs / 1000)} segundos. Se han cancelado las consultas pendientes.`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
    state.searchAbortController = previousController;
  }
}

function setManualSearchStatus(message, tone = 'muted') {
  const dot = $('manualSearchStatus').querySelector('.status-dot');
  dot.className = `status-dot ${tone}`;
  $('manualSearchStatusText').textContent = message;
  $('manualSearchStatus').classList.toggle('error', tone === 'error');
}

function selectedManualSearchType() {
  return document.querySelector('input[name="manualSearchType"]:checked')?.value || 'road';
}

function updateManualSearchFields() {
  const type = selectedManualSearchType();
  const road = type === 'road';
  const path = type === 'path';
  const street = type === 'street';
  $('roadSearchFields').hidden = !road;
  $('pathSearchFields').hidden = !path;
  $('streetSearchFields').hidden = !street;
  ['searchRoadName', 'searchRoadPk'].forEach(id => { $(id).disabled = !road; $(id).required = road; });
  $('searchPathName').disabled = !path;
  $('searchPathName').required = path;
  ['searchStreetMunicipality', 'searchStreetName', 'searchStreetNumber'].forEach(id => {
    $(id).disabled = !street;
    $(id).required = street;
  });
  $('manualSearchButtonText').textContent = road ? 'Buscar carretera' : path ? 'Localizar camino' : 'Buscar dirección';
  $('manualSearchIntro').textContent = path
    ? 'Busca cualquier camino de la provincia de Alicante por su nombre. El resultado será la ubicación del recorrido completo, no un punto kilométrico.'
    : road
      ? 'Busca un punto kilométrico de carretera o una dirección postal indicando localidad, calle y número.'
      : 'Busca una dirección postal indicando localidad, calle y número.';
  $('manualSearchFormatNote').textContent = road
    ? 'Introduce el PK en formato km+metros (por ejemplo, 12+350). También se admite un valor decimal en kilómetros.'
    : path
      ? 'Introduce el nombre del camino. Si no existe coincidencia exacta, se mostrarán sugerencias por similitud fonética para que elijas.'
      : 'Indica la localidad o municipio, el nombre de la calle y el número exacto del portal. No se aceptará un número aproximado ni otra localidad.';
  $('manualSearchResultCard').hidden = true;
  $('manualSearchAlternatives').hidden = true;
  state.searchResult = null;
  state.searchCandidates = [];
  setManualSearchStatus(road
    ? 'Introduce el nombre de la carretera y su punto kilométrico.'
    : path
      ? 'Introduce el nombre del camino. La búsqueda se limita a Alicante/Alacant y no solicita provincia ni punto kilométrico.'
      : 'Introduce la localidad, el nombre de la calle y el número del portal.');
}

function buildManualSearchViewerUrl(result) {
  const url = new URL('https://visor.gva.es/visor/');
  url.searchParams.set('idioma', 'es');
  let zoom = 18;
  if (result && result.type === 'path' && Array.isArray(result.pathLine) && result.pathLine.length >= 2) {
    const routeLines = normalizedPathLineParts(result.pathLines || [result.pathLine]);
    const routePoints = routeLines.flat();
    const xs = routePoints.map(point => Number(point[0])).filter(Number.isFinite);
    const ys = routePoints.map(point => Number(point[1])).filter(Number.isFinite);
    if (xs.length && ys.length) {
      const spanMeters = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 50);
      const latitude = Number(result.point[1]) || 38;
      const resolution = spanMeters / 520; // aprox. ancho útil del visor
      zoom = Math.max(9, Math.min(18, Math.floor(Math.log2(156543.03392 * Math.cos(latitude * Math.PI / 180) / resolution))));
    }
  }
  url.searchParams.set('zoomXY', `${Number(result.point[0]).toFixed(7)},${Number(result.point[1]).toFixed(7)},4326,${zoom}`);
  // Para caminos el punto de centrado es el punto medio y la escala se adapta
  // al tamaño de la geometría completa; el visor conserva sus capas propias.
  return url.toString();
}


function pathMapLinesToLatLng(result) {
  const sourceLines = normalizedPathLineParts(result && (result.pathLines || (result.pathLine ? [result.pathLine] : [])));
  return sourceLines.map(line => line.map(point => {
    const lonLat = utm30ToLonLat(Number(point[0]), Number(point[1]));
    return [Number(lonLat[1]), Number(lonLat[0])];
  }).filter(point => Number.isFinite(point[0]) && Number.isFinite(point[1])
    && Math.abs(point[0]) <= 90 && Math.abs(point[1]) <= 180))
    .filter(line => line.length >= 2);
}

function pathMapIcon(kind, label) {
  const safeKind = kind === 'start' ? 'start' : kind === 'end' ? 'end' : 'access';
  const html = `<span class="path-map-pin path-map-pin-${safeKind}"><span>${label}</span></span>`;
  return L.divIcon({ className: 'path-map-div-icon', html, iconSize: safeKind === 'access' ? [34, 34] : [30, 30], iconAnchor: safeKind === 'access' ? [17, 17] : [15, 25] });
}

function loadPathMapLeafletFallback() {
  if (window.L || state.pathMapLeafletFallbackLoading) return;
  state.pathMapLeafletFallbackLoading = true;
  let fallbackCss = document.getElementById('leafletFallbackCss');
  if (!fallbackCss) {
    fallbackCss = document.createElement('link');
    fallbackCss.id = 'leafletFallbackCss';
    fallbackCss.rel = 'stylesheet';
    fallbackCss.href = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css';
    document.head.appendChild(fallbackCss);
  }
  const fallbackScript = document.createElement('script');
  fallbackScript.src = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
  fallbackScript.onload = () => {
    state.pathMapLeafletFallbackLoading = false;
    if (state.pathMapResult) renderPathRouteMap(state.pathMapResult);
  };
  fallbackScript.onerror = () => {
    state.pathMapLeafletFallbackLoading = false;
    $('pathRouteMapError').textContent = 'No se ha podido cargar el mapa interactivo desde los servidores de mapas. Comprueba la conexión e inténtalo de nuevo; el visor GVA sigue disponible en otra pestaña.';
    $('pathRouteMapError').hidden = false;
  };
  document.head.appendChild(fallbackScript);
}

function ensurePathRouteMap() {
  if (state.pathMap) return state.pathMap;
  if (!window.L || typeof window.L.map !== 'function') {
    $('pathRouteMapError').textContent = 'Cargando el módulo del mapa interactivo…';
    $('pathRouteMapError').hidden = false;
    loadPathMapLeafletFallback();
    return null;
  }
  $('pathRouteMapError').hidden = true;
  $('pathRouteMap').replaceChildren();
  const map = L.map('pathRouteMap', { zoomControl: true, scrollWheelZoom: true, preferCanvas: true });
  const baseLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
  }).addTo(map);
  const routeLayer = L.featureGroup().addTo(map);
  L.control.layers({ 'OpenStreetMap': baseLayer }, { 'Capa de caminos · recorrido completo': routeLayer }, { collapsed: true }).addTo(map);
  state.pathMap = map;
  state.pathMapRouteLayer = routeLayer;
  map.on('click', event => {
    const nearest = nearestPointOnPathMap(event.latlng);
    if (!nearest || nearest.distancePixels > 28) {
      toast('Pulsa sobre la línea resaltada del camino para elegir el acceso.');
      return;
    }
    setPathMapAccessPoint(nearest.latlng, 'Punto elegido sobre el trazado');
  });
  return map;
}

function nearestPointOnPathMap(latLng) {
  const map = state.pathMap;
  const lines = state.pathMapLatLngLines || [];
  if (!map || !window.L || !lines.length) return null;
  const source = map.latLngToLayerPoint(latLng);
  let best = null;
  for (const line of lines) {
    const pixels = line.map(point => map.latLngToLayerPoint(L.latLng(point[0], point[1])));
    for (let index = 1; index < pixels.length; index++) {
      const a = pixels[index - 1], b = pixels[index];
      const dx = b.x - a.x, dy = b.y - a.y;
      const length2 = dx * dx + dy * dy;
      const t = length2 ? Math.max(0, Math.min(1, ((source.x - a.x) * dx + (source.y - a.y) * dy) / length2)) : 0;
      const projected = L.point(a.x + t * dx, a.y + t * dy);
      const distancePixels = source.distanceTo(projected);
      if (!best || distancePixels < best.distancePixels) {
        best = { latlng: map.layerPointToLatLng(projected), distancePixels };
      }
    }
  }
  return best;
}

function updatePathMapAccessUi(point, label) {
  const title = $('pathAccessTitle');
  const coordinates = $('pathAccessCoordinates');
  if (!point) {
    title.textContent = 'Acceso no seleccionado';
    coordinates.textContent = 'Pulsa sobre el trazado o elige el inicio o el final.';
    $('openPathAccessGoogleMaps').disabled = true;
    return;
  }
  title.textContent = `Acceso seleccionado: ${label}`;
  coordinates.textContent = `Latitud ${point.lat.toFixed(7)} · Longitud ${point.lng.toFixed(7)} · Puedes arrastrar el marcador para ajustarlo al trazado.`;
  $('openPathAccessGoogleMaps').disabled = false;
}

function setPathMapAccessPoint(latLng, label, snapToLine = true) {
  if (!state.pathMap || !state.pathMapRouteLayer || !window.L) return;
  let selected = L.latLng(latLng.lat, latLng.lng);
  if (snapToLine) {
    const nearest = nearestPointOnPathMap(selected);
    if (nearest) selected = nearest.latlng;
  }
  state.pathMapAccessPoint = { lat: selected.lat, lng: selected.lng, label: label || 'Punto sobre el trazado' };
  if (state.pathMapAccessMarker) {
    state.pathMapAccessMarker.setLatLng(selected);
  } else {
    state.pathMapAccessMarker = L.marker(selected, {
      icon: pathMapIcon('access', 'A'), draggable: true, zIndexOffset: 1200, title: 'Punto de acceso seleccionado', bubblingMouseEvents: false
    }).addTo(state.pathMapRouteLayer);
    state.pathMapAccessMarker.on('dragend', event => {
      const dragged = event.target.getLatLng();
      const nearest = nearestPointOnPathMap(dragged);
      if (nearest && nearest.distancePixels <= 35) {
        setPathMapAccessPoint(nearest.latlng, 'Punto ajustado sobre el trazado', false);
      } else {
        event.target.setLatLng(state.pathMapAccessPoint);
        toast('El punto de acceso debe permanecer sobre el camino.');
      }
    });
  }
  state.pathMapAccessMarker.bindTooltip('Acceso elegido · puedes arrastrar para ajustar', { direction: 'top' });
  updatePathMapAccessUi(selected, state.pathMapAccessPoint.label);
}

function renderPathRouteMap(result) {
  state.pathMapResult = result;
  const lines = pathMapLinesToLatLng(result);
  if (!lines.length) {
    $('pathRouteMapError').textContent = 'El resultado no contiene una geometría lineal válida que pueda dibujarse en el mapa.';
    $('pathRouteMapError').hidden = false;
    return;
  }
  $('pathRouteMapError').hidden = true;
  const map = ensurePathRouteMap();
  if (!map) return;
  const routeLayer = state.pathMapRouteLayer;
  if (!map.hasLayer(routeLayer)) routeLayer.addTo(map);
  routeLayer.clearLayers();
  state.pathMapAccessMarker = null;
  state.pathMapAccessPoint = null;
  state.pathMapEndpoints = null;
  state.pathMapLatLngLines = lines;
  state.pathMapResult = result;
  const allPoints = lines.flat();
  const firstLinePoint = lines[0][0];
  const lastLine = lines[lines.length - 1];
  const lastLinePoint = lastLine[lastLine.length - 1];
  const startLonLat = Array.isArray(result.pathStartLonLat) ? result.pathStartLonLat : null;
  const endLonLat = Array.isArray(result.pathEndLonLat) ? result.pathEndLonLat : null;
  const start = startLonLat ? L.latLng(startLonLat[1], startLonLat[0]) : L.latLng(firstLinePoint[0], firstLinePoint[1]);
  const end = endLonLat ? L.latLng(endLonLat[1], endLonLat[0]) : L.latLng(lastLinePoint[0], lastLinePoint[1]);
  state.pathMapEndpoints = { start, end };
  lines.forEach(line => {
    // White casing keeps the route visible over ortho/urban backgrounds.
    L.polyline(line, { color: '#ffffff', weight: 10, opacity: 0.9, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(routeLayer);
    const visibleLine = L.polyline(line, { color: '#087c62', weight: 5, opacity: 0.98, lineCap: 'round', lineJoin: 'round' }).addTo(routeLayer);
    visibleLine.bindTooltip('Camino completo · pulsa para elegir un punto de acceso');
  });
  const startMarker = L.marker(start, { icon: pathMapIcon('start', 'I'), title: 'Inicio del camino', riseOnHover: true, bubblingMouseEvents: false }).addTo(routeLayer);
  const endMarker = L.marker(end, { icon: pathMapIcon('end', 'F'), title: 'Final del camino', riseOnHover: true, bubblingMouseEvents: false }).addTo(routeLayer);
  startMarker.bindTooltip('Inicio del camino');
  endMarker.bindTooltip('Final del camino');
  startMarker.on('click', () => setPathMapAccessPoint(start, 'Inicio del camino', false));
  endMarker.on('click', () => setPathMapAccessPoint(end, 'Final del camino', false));
  const bounds = L.latLngBounds(allPoints.map(point => L.latLng(point[0], point[1])));
  if (bounds.isValid()) map.fitBounds(bounds.pad(0.08), { maxZoom: 16, animate: false });
  window.setTimeout(() => map.invalidateSize({ pan: false }), 100);
  window.setTimeout(() => map.invalidateSize({ pan: false }), 400);
  // El inicio queda preseleccionado para ofrecer inmediatamente una referencia de acceso;
  // el usuario puede cambiarlo por el final o por cualquier punto del trazado.
  setPathMapAccessPoint(start, 'Inicio del camino', false);
}

function usePathMapEndpoint(which) {
  if (!state.pathMapEndpoints) return;
  const endpoint = which === 'end' ? state.pathMapEndpoints.end : state.pathMapEndpoints.start;
  setPathMapAccessPoint(endpoint, which === 'end' ? 'Final del camino' : 'Inicio del camino', false);
  state.pathMap?.panTo(endpoint, { animate: true });
}

function openPathMapAccessInGoogleMaps() {
  const point = state.pathMapAccessPoint;
  if (!point) { toast('Selecciona primero un punto de acceso en el camino.'); return; }
  const url = new URL('https://www.google.com/maps/search/');
  url.searchParams.set('api', '1');
  url.searchParams.set('query', `${point.lat.toFixed(7)},${point.lng.toFixed(7)}`);
  window.open(url.toString(), '_blank', 'noopener,noreferrer');
}

function selectManualSearchResult(result) {
  state.searchResult = result;
  $('manualSearchAlternatives').hidden = true;
  $('manualSearchResultCard').hidden = false;
  const isStreet = result.type === 'street';
  const isPath = result.type === 'path';
  $('manualSearchResultTitle').textContent = isStreet
    ? 'Dirección localizada'
    : isPath ? 'Camino localizado' : 'Carretera localizada';
  $('manualSearchResultBadge').textContent = isStreet ? 'CALLE' : isPath ? 'CAMINO' : 'CARRETERA';
  $('manualSearchResultEyebrow').textContent = isPath ? 'RECORRIDO COMPLETO LOCALIZADO' : 'PUNTO ENCONTRADO POR BÚSQUEDA';
  $('manualSearchResultType').textContent = isStreet
    ? 'DIRECCIÓN POSTAL · PORTAL'
    : isPath ? 'CAMINO · GEOMETRÍA COMPLETA' : 'CARRETERA · CATÁLOGO VIARIO GVA';
  $('manualSearchResultName').textContent = result.name;
  $('manualSearchResultValueLabel').textContent = isStreet
    ? 'NÚMERO DE PORTAL SOLICITADO'
    : isPath ? 'UBICACIÓN REPRESENTATIVA DEL RECORRIDO' : 'PUNTO KILOMÉTRICO BUSCADO';
  $('manualSearchResultPk').textContent = isStreet ? String(result.number || '—') : isPath ? 'Punto medio del camino' : formatPk(result.pk);
  $('manualSearchResultMethod').textContent = result.method;
  $('manualSearchResultLat').textContent = Number(result.point[1]).toFixed(7);
  $('manualSearchResultLon').textContent = Number(result.point[0]).toFixed(7);
  $('manualSearchResultSource').textContent = result.source;
  $('manualSearchResultMunicipalityRow').hidden = !result.municipality;
  const localityLabel = $('manualSearchResultMunicipalityRow').querySelector('span');
  if (localityLabel) localityLabel.textContent = isPath
    ? (result.municipalCoverageVerified ? 'Términos municipales del recorrido completo' : 'Municipio del punto PK · recorrido no verificado')
    : 'Término municipal';
  $('manualSearchResultMunicipality').textContent = result.municipality || '—';
  $('manualSearchResultLengthRow').hidden = !isPath || !Number.isFinite(result.pathLength);
  $('manualSearchResultLength').textContent = Number.isFinite(result.pathLength) ? `${(result.pathLength / 1000).toFixed(3)} km` : '—';
  $('manualSearchResultStartRow').hidden = !isPath;
  $('manualSearchResultEndRow').hidden = !isPath;
  $('manualSearchResultStart').textContent = isPath ? (result.pathStartDescription || 'No disponible') : '—';
  $('manualSearchResultEnd').textContent = isPath ? (result.pathEndDescription || 'No disponible') : '—';
  const phoneticNotice = isPath && result.matchKind === 'phonetic'
    ? `Has elegido «${result.name}» como alternativa fonética a «${result.requestedSearchName || ''}» (${Math.round(Number(result.matchScore || 0) * 100)}% de similitud). Comprueba que sea el camino que buscabas. `
    : '';
  $('manualSearchResultNote').textContent = phoneticNotice + (result.note || (isStreet
    ? 'La ubicación corresponde al portal del número indicado. Comprueba la localidad, el nombre de la calle y el número antes de utilizar las coordenadas.'
    : isPath
      ? 'Se muestra una coordenada representativa en el punto medio del camino. La geometría completa, su longitud, sus extremos y los municipios que atraviesa corresponden al recorrido reconstruido.'
      : 'La posición se ha obtenido de un hito oficial o se ha calculado sobre el eje viario utilizando referencias del mismo vial.'));
  $('manualMapEyebrow').textContent = isPath ? 'CAMINO RECUPERADO · CAPA VECTORIAL' : 'CARTOGRAFÍA OFICIAL · GVA';
  $('manualGvaMapHeading').textContent = isPath ? 'Recorrido completo y puntos de acceso' : 'Situación del punto buscado';
  $('manualGvaMapHelp').textContent = isPath
    ? 'La capa del camino muestra toda la geometría recuperada, con marcadores de inicio y final. Puedes elegir un acceso pulsando sobre el trazado o seleccionando uno de sus extremos.'
    : 'El visor se centra en las coordenadas del resultado y activa las capas cartográficas correspondientes cuando están disponibles.';
  $('openSearchedPointGoogleMaps').textContent = isPath ? 'Abrir ubicación representativa en Google Maps' : 'Abrir en Google Maps';
  $('openSearchedPointGoogleMapsNote').textContent = isPath
    ? 'Abre el punto medio del recorrido. Para abrir el acceso elegido, utiliza el botón específico del mapa.'
    : 'Abre directamente las coordenadas del resultado en Google Maps.';
  const viewerUrl = buildManualSearchViewerUrl(result);
  $('manualGvaViewerOpen').href = viewerUrl;
  $('manualGvaViewerOpen').textContent = isPath
    ? 'Abrir el visor cartográfico GVA en otra pestaña (sin el punto de acceso dibujado) ↗'
    : 'Abrir el visor GVA en una pestaña independiente ↗';
  const pathMapPanel = $('pathRouteMapPanel');
  const frameWrap = $('manualGvaMapFrameWrap');
  pathMapPanel.hidden = !isPath;
  frameWrap.hidden = isPath;
  if (isPath) {
    renderPathRouteMap(result);
  } else {
    const frame = $('manualGvaMapFrame');
    if (frame.dataset.loadedUrl !== viewerUrl) {
      frame.src = viewerUrl;
      frame.dataset.loadedUrl = viewerUrl;
    }
  }
  $('manualSearchResultCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function showManualSearchAlternatives(candidates) {
  const container = $('manualSearchAlternatives');
  container.replaceChildren();
  const visibleCandidates = candidates || [];
  const pathCandidates = visibleCandidates.filter(candidate => candidate.type === 'path');
  const heading = document.createElement('strong');

  if (pathCandidates.length && pathCandidates.some(candidate => candidate.matchKind === 'phonetic')) {
    const requested = pathCandidates.find(candidate => candidate.requestedSearchName)?.requestedSearchName || 'el nombre indicado';
    heading.textContent = `No se ha encontrado una coincidencia exacta para «${requested}». Estas son las alternativas del inventario de Alicante más parecidas fonéticamente. Revisa los municipios y elige el recorrido que buscas:`;
  } else if (pathCandidates.length) {
    heading.textContent = `Se han encontrado ${pathCandidates.length} recorridos completos en Alicante para «${pathCandidates[0].requestedSearchName || pathCandidates[0].name}». Cada opción corresponde a un trazado, no a un término municipal:`;
  } else if (visibleCandidates.some(candidate => candidate.type === 'street')) {
    heading.textContent = 'Se han encontrado varias coincidencias exactas de la dirección. Selecciona el portal correcto:';
  } else {
    heading.textContent = 'Se han encontrado varios puntos kilométricos posibles. Selecciona el que necesitas:';
  }
  container.appendChild(heading);

  visibleCandidates.forEach((candidate, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'search-alternative-button';
    const title = document.createElement('strong');
    if (candidate.type === 'street') {
      title.textContent = `${index + 1}. ${candidate.name} · ${candidate.municipality || 'Localidad no publicada'}`;
    } else if (candidate.type === 'path') {
      const province = getPathCandidateProvince(candidate) || 'Provincia no verificada';
      const municipalities = candidate.municipalCoverageVerified
        && Array.isArray(candidate.routeMunicipalityNames)
        && candidate.routeMunicipalityNames.length
        ? candidate.routeMunicipalityNames.join(', ')
        : 'Términos municipales no verificados';
      const phoneticLabel = candidate.matchKind === 'phonetic'
        ? ` · Similitud fonética: ${Math.round(Number(candidate.matchScore || 0) * 100)}%`
        : '';
      title.textContent = `${index + 1}. ${candidate.name}${phoneticLabel} · Alicante · Municipios: ${municipalities}`;
    } else {
      title.textContent = `${index + 1}. ${candidate.name} · ${formatPk(candidate.pk)}`;
    }
    const coords = document.createElement('span');
    coords.textContent = candidate.type === 'path'
      ? `Ubicación representativa (punto medio): ${candidate.point[1].toFixed(7)}, ${candidate.point[0].toFixed(7)} · ${(Number(candidate.pathLength || 0) / 1000).toFixed(3)} km de recorrido completo · Inicio: ${candidate.pathStartDescription || 'no disponible'} · Final: ${candidate.pathEndDescription || 'no disponible'}`
      : `${candidate.point[1].toFixed(7)}, ${candidate.point[0].toFixed(7)} · ${candidate.source || candidate.method || ''}`;
    button.append(title, coords);
    button.addEventListener('click', () => selectManualSearchResult(candidate));
    container.appendChild(button);
  });
  container.hidden = false;
}


async function runManualSearch(event) {
  event.preventDefault();
  if (state.searchBusy) return;
  const type = selectedManualSearchType();
  const road = type === 'road';
  const path = type === 'path';
  const street = type === 'street';
  const municipality = street ? $('searchStreetMunicipality').value.trim() : '';
  const name = road ? $('searchRoadName').value.trim()
    : path ? $('searchPathName').value.trim() : $('searchStreetName').value.trim();
  const requestedValue = road ? $('searchRoadPk').value.trim()
    : street ? $('searchStreetNumber').value.trim() : '';
  if ((road && (!name || !requestedValue))
      || (path && !name)
      || (street && (!municipality || !name || !requestedValue))) {
    setManualSearchStatus(street
      ? 'Completa la localidad, el nombre de la calle y el número del portal.'
      : path ? 'Introduce el nombre del camino.'
        : 'Completa el nombre de la carretera y el punto kilométrico.', 'error');
    return;
  }

  const requestId = ++state.searchRequestId;
  state.searchBusy = true;
  $('manualSearchButton').disabled = true;
  document.querySelectorAll('input[name="manualSearchType"]').forEach(input => { input.disabled = true; });
  $('manualSearchButtonText').textContent = 'Buscando…';
  $('manualSearchResultCard').hidden = true;
  $('manualSearchAlternatives').hidden = true;
  setManualSearchStatus(road
    ? 'Buscando el punto kilométrico en el catálogo oficial y las fuentes viarias alternativas…'
    : path
      ? `Buscando «${name}» en el inventario provincial de Alicante y en fuentes complementarias; si no hay coincidencia exacta, buscaré nombres fonéticamente similares…`
      : `Buscando el portal ${requestedValue} de «${name}» en «${municipality}» mediante CartoCiudad y fuentes complementarias…`, 'waiting');
  try {
    const candidates = road
      ? await searchRoadPk(name, requestedValue)
      : path
        ? await searchPathLocation(name)
        : await searchStreetAddress(municipality, name, requestedValue);
    if (requestId !== state.searchRequestId) return;
    state.searchCandidates = candidates;
    const pathResults = candidates.length > 0 && candidates.every(candidate => candidate.type === 'path');
    const requiresPathChoice = pathResults && candidates.some(candidate => candidate.matchKind === 'phonetic');
    if (candidates.length === 1 && !requiresPathChoice) {
      selectManualSearchResult(candidates[0]);
      setManualSearchStatus(pathResults
        ? 'Camino localizado en Alicante. Se muestra su recorrido completo y una coordenada representativa en el punto medio.'
        : road
          ? 'Punto kilométrico localizado. El visor GVA muestra su posición.'
          : `Dirección localizada: ${name} ${requestedValue}, ${municipality}. El visor GVA muestra el portal.`, 'good');
    } else {
      showManualSearchAlternatives(candidates);
      setManualSearchStatus(pathResults
        ? candidates.some(candidate => candidate.matchKind === 'phonetic')
          ? `No hay coincidencia exacta para «${name}». Se han encontrado ${candidates.length} alternativas por similitud fonética; elige el camino correcto.`
          : `Se han encontrado ${candidates.length} recorridos completos en Alicante para «${name}». Selecciona el camino que deseas localizar.`
        : street
          ? `Se han encontrado ${candidates.length} portales que coinciden con la dirección indicada. Selecciona el correcto.`
          : `Se han encontrado ${candidates.length} ubicaciones posibles; selecciona el punto kilométrico correcto.`, 'waiting');
    }
  } catch (error) {
    if (requestId !== state.searchRequestId) return;
    setManualSearchStatus(error.message || 'No se ha podido completar la búsqueda.', 'error');
  } finally {
    if (requestId === state.searchRequestId) {
      state.searchBusy = false;
      $('manualSearchButton').disabled = false;
      document.querySelectorAll('input[name="manualSearchType"]').forEach(input => { input.disabled = false; });
      $('manualSearchButtonText').textContent = road ? 'Buscar carretera' : path ? 'Localizar camino' : 'Buscar dirección';
    }
  }
}

function buildGoogleMapsLocationUrl(result) {
  if (!result || !Array.isArray(result.point) || result.point.length < 2) throw new Error('No hay un punto localizado para abrir en Google Maps.');
  const latitude = Number(result.point[1]);
  const longitude = Number(result.point[0]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new Error('Las coordenadas del punto buscado no son válidas.');
  }
  const url = new URL('https://www.google.com/maps/search/');
  url.searchParams.set('api', '1');
  url.searchParams.set('query', `${latitude.toFixed(7)},${longitude.toFixed(7)}`);
  return url.toString();
}

function openSearchedPointInGoogleMaps() {
  const result = state.searchResult;
  if (!result) {
    toast('Primero localiza una carretera, camino o dirección mediante la búsqueda.');
    return;
  }
  try { window.open(buildGoogleMapsLocationUrl(result), '_blank', 'noopener,noreferrer'); }
  catch (error) { toast(error.message || 'No se ha podido abrir Google Maps.'); }
}



document.querySelectorAll('input[name="manualSearchType"]').forEach(input => input.addEventListener('change', updateManualSearchFields));
$('manualSearchForm').addEventListener('submit', runManualSearch);
$('openSearchedPointGoogleMaps').addEventListener('click', openSearchedPointInGoogleMaps);
$('reloadManualGvaMap')?.addEventListener('click', () => {
  if (!state.searchResult) return;
  if (state.searchResult.type === 'path') {
    renderPathRouteMap(state.searchResult);
    return;
  }
  const url = buildManualSearchViewerUrl(state.searchResult);
  const frame = $('manualGvaMapFrame');
  frame.src = url;
  frame.dataset.loadedUrl = url;
});
$('usePathStart')?.addEventListener('click', () => usePathMapEndpoint('start'));
$('usePathEnd')?.addEventListener('click', () => usePathMapEndpoint('end'));
$('resetPathAccess')?.addEventListener('click', () => usePathMapEndpoint('start'));
$('openPathAccessGoogleMaps')?.addEventListener('click', openPathMapAccessInGoogleMaps);
updateManualSearchFields();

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
