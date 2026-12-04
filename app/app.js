/* Grand Canyon Geology — offline viewer. */
(() => {
  const BASE = new URL('.', location.href).href;

  // Testing aid: ?mockgps=LON,LAT fakes the device location; ?mockgps=denied / timeout fakes errors.
  const mockgps = new URLSearchParams(location.search).get('mockgps');
  if (mockgps) {
    const [lon, lat] = mockgps.split(',').map(Number);
    const fail = (cb, code) => setTimeout(() => cb && cb({ code, message: 'mock' }), 300);
    const fake = {
      getCurrentPosition(ok, err) { this.watchPosition(ok, err); },
      watchPosition(ok, err) {
        if (mockgps === 'denied') fail(err, 1);
        else if (mockgps === 'timeout') fail(err, 3);
        else setTimeout(() => ok({ coords: { longitude: lon, latitude: lat, accuracy: 15 }, timestamp: Date.now() }), 300);
        return 1;
      },
      clearWatch() {},
    };
    Object.defineProperty(navigator, 'geolocation', { value: fake, configurable: true });
    Object.defineProperty(navigator, 'permissions', { value: undefined, configurable: true });
  }
  const $ = (id) => document.getElementById(id);
  const PREFS_KEY = 'gcgeo-prefs';

  const prefs = (() => {
    try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; }
  })();
  const savePrefs = () => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* */ } };

  // ---- full-screen fix for iPhone Home Screen apps ------------------------------------
  // iOS draws the page from the very top of the screen (under the status bar) but makes it shorter than
  // the screen, leaving a blank band at the bottom. Measure that shortfall and stretch the map over it.
  function fixStandaloneHeight() {
    const standalone = navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
    let gap = 0;
    if (standalone && screen.width && screen.height) {
      const landscape = window.matchMedia('(orientation: landscape)').matches;
      const full = landscape ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
      gap = full - window.innerHeight;
      if (gap < 0 || gap > 100) gap = 0; // only the small iOS shortfall, never split-screen windows
    }
    document.documentElement.style.setProperty('--gap', `${gap}px`);
    if (window.gcmap) window.gcmap.resize();
  }
  fixStandaloneHeight();
  window.addEventListener('resize', fixStandaloneHeight);
  window.addEventListener('orientationchange', () => setTimeout(fixStandaloneHeight, 300));

  // ---- map data sources ------------------------------------------------------
  const protocol = new pmtiles.Protocol();
  maplibregl.addProtocol('pmtiles', protocol.tile);
  for (const name of ['geology.pmtiles', 'basemap.pmtiles', 'terrain.pmtiles']) {
    protocol.add(new pmtiles.PMTiles(new GCOffline.LocalFirstSource(name)));
  }

  let units = {};
  fetch('data/units.json').then((r) => r.json()).then((u) => { units = u; }).catch(() => {});

  // ---- map -------------------------------------------------------------------
  async function loadStyle() {
    const text = await (await fetch('style.json')).text();
    return JSON.parse(text.replaceAll('__BASE__', BASE));
  }

  loadStyle().then((style) => {
    const map = new maplibregl.Map({
      container: 'map',
      style,
      center: [-111.9874, 36.1495],
      zoom: 11,
      minZoom: 7.5,
      maxZoom: 16.5,
      maxBounds: [[-114.6, 35.15], [-110.4, 36.85]],
      hash: true,
      attributionControl: { compact: true },
      dragRotate: true,
      pitchWithRotate: false,
      touchPitch: false,
    });
    window.gcmap = map;

    map.addControl(new maplibregl.NavigationControl({ showZoom: false, visualizePitch: false }), 'top-right');
    const geolocate = new maplibregl.GeolocateControl({
      // A time limit so a slow GPS fix reports an error instead of spinning forever.
      positionOptions: { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 },
      trackUserLocation: true,
      showAccuracyCircle: true,
      fitBoundsOptions: { maxZoom: 14 },
    });
    map.addControl(geolocate, 'top-right');
    wireGeolocateMessages(map, geolocate);
    map.addControl(new maplibregl.ScaleControl({ unit: 'imperial', maxWidth: 110 }), 'bottom-left');

    map.on('styleimagemissing', (e) => {
      if (e.id === 'ball-bar') map.addImage('ball-bar', ballBarIcon(), { pixelRatio: 2 });
      if (e.id === 'peak') map.addImage('peak', peakIcon(), { pixelRatio: 2 });
    });

    map.on('load', () => {
      applyLayerPrefs(map);
      wireLayerPanel(map);
    });

    // Tap a unit -> description sheet
    map.on('click', (e) => {
      const hit = map.queryRenderedFeatures(e.point, { layers: ['geopolys'] })[0];
      if (!hit) { closeSheet(map); return; }
      showUnit(map, hit.properties.unit);
    });
    map.on('mousemove', (e) => {
      const hit = map.queryRenderedFeatures(e.point, { layers: ['geopolys'] })[0];
      map.getCanvas().style.cursor = hit ? 'pointer' : '';
    });
    document.querySelector('#sheet .close').addEventListener('click', () => closeSheet(map));
  }).catch((err) => {
    $('map').innerHTML = `<p style="padding:80px 20px">The map could not start: ${String(err.message || err)}</p>`;
  });

  // ---- GPS messages ------------------------------------------------------------------
  const COVERAGE = { west: -114.0008, south: 35.4959, east: -111.0007, north: 36.5 };
  let toastTimer;
  function toast(msg, ms = 9000) {
    const t = $('toast');
    t.textContent = msg;
    const close = document.createElement('button');
    close.type = 'button'; close.textContent = '×'; close.setAttribute('aria-label', 'Dismiss');
    close.addEventListener('click', () => t.classList.add('hidden'));
    t.appendChild(close);
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
  }
  function milesToCoverage(lon, lat) {
    // distance from the point to the nearest edge of the mapped rectangle (0 if inside)
    const cLon = Math.min(Math.max(lon, COVERAGE.west), COVERAGE.east);
    const cLat = Math.min(Math.max(lat, COVERAGE.south), COVERAGE.north);
    return maplibregl.LngLat.convert([lon, lat]).distanceTo(maplibregl.LngLat.convert([cLon, cLat])) / 1609.344;
  }
  function wireGeolocateMessages(map, geolocate) {
    let shownOutside = false;
    geolocate.on('outofmaxbounds', (e) => {
      if (shownOutside) return; // the watch keeps firing; tell the user once per session of tracking
      shownOutside = true;
      const { longitude, latitude } = e.coords;
      const mi = Math.round(milesToCoverage(longitude, latitude));
      toast(`GPS is working: you're about ${mi.toLocaleString()} miles outside the map area. ` +
        'Your location dot will appear when you are within it.', 12000);
      geolocate.trigger(); // stop tracking so the button doesn't sit in its spinning/error state
    });
    geolocate.on('geolocate', () => { shownOutside = false; });
    geolocate.on('trackuserlocationend', () => { /* user turned tracking off */ });
    geolocate.on('error', (err) => {
      const msg = {
        1: 'Location permission is off. On iPhone: Settings → Privacy & Security → Location Services → Safari Websites → While Using.',
        2: 'Your location is not available right now. Make sure Location Services is on.',
        3: 'Still waiting for a GPS fix. It can take a minute, especially indoors or in deep canyons — try where you can see more sky.',
      }[err.code] || 'Could not get your location.';
      toast(msg, 12000);
    });
  }

  function ballBarIcon() {
    const s = 2, w = 10 * s, h = 12 * s;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = g.strokeStyle = '#1a1a1a';
    g.lineWidth = 1.4 * s;
    g.beginPath(); g.moveTo(w / 2, h); g.lineTo(w / 2, 4 * s); g.stroke();
    g.beginPath(); g.arc(w / 2, 3 * s, 2.4 * s, 0, Math.PI * 2); g.fill();
    return g.getImageData(0, 0, w, h);
  }

  function peakIcon() {
    const s = 2, w = 10 * s, h = 9 * s;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#3a2a1a';
    g.strokeStyle = '#fff';
    g.lineWidth = 1.2 * s;
    g.beginPath(); g.moveTo(w / 2, 1 * s); g.lineTo(w - 1 * s, h - 1 * s); g.lineTo(1 * s, h - 1 * s); g.closePath();
    g.stroke(); g.fill();
    return g.getImageData(0, 0, w, h);
  }

  // ---- unit sheet ---------------------------------------------------------------
  function showUnit(map, code) {
    const u = units[code] || { name: code, color: '#ccc', description: '' };
    const chip = $('unit-chip');
    chip.textContent = code;
    chip.style.background = u.color;
    $('unit-name').textContent = u.name;
    // Descriptions may contain HTML entities such as &#40; — decode them as plain text.
    const desc = new DOMParser().parseFromString(u.description || '', 'text/html').body.textContent;
    $('unit-desc').textContent = desc || 'No description available.';
    $('sheet').classList.remove('hidden');
    $('sheet').scrollTop = 0;
    hidePanels();
    map.setFilter('selected-unit', ['==', ['get', 'unit'], code]);
  }
  function closeSheet(map) {
    $('sheet').classList.add('hidden');
    if (map.getLayer('selected-unit')) map.setFilter('selected-unit', ['==', ['get', 'unit'], '__none__']);
  }

  // ---- panels ---------------------------------------------------------------------
  const panels = ['panel-layers', 'panel-offline', 'panel-info'];
  function hidePanels() { panels.forEach((p) => $(p).classList.add('hidden')); }
  function togglePanel(id) {
    const open = $(id).classList.contains('hidden');
    hidePanels();
    $('sheet').classList.add('hidden');
    if (open) $(id).classList.remove('hidden');
  }
  $('btn-layers').addEventListener('click', () => togglePanel('panel-layers'));
  $('btn-info').addEventListener('click', () => togglePanel('panel-info'));
  $('offline-badge').addEventListener('click', () => { togglePanel('panel-offline'); refreshOffline(); });
  document.querySelectorAll('.panel .close').forEach((b) => b.addEventListener('click', hidePanels));

  // ---- layer toggles ------------------------------------------------------------------
  function applyLayerPrefs(map) {
    if (typeof prefs.opacity === 'number') {
      map.setPaintProperty('geopolys', 'fill-opacity', prefs.opacity / 100);
      $('opacity').value = prefs.opacity;
    }
    document.querySelectorAll('[data-layers]').forEach((box) => {
      const key = box.dataset.layers;
      if (prefs.hidden && prefs.hidden[key]) {
        box.checked = false;
        key.split(',').forEach((id) => map.setLayoutProperty(id, 'visibility', 'none'));
      }
    });
  }
  function wireLayerPanel(map) {
    $('opacity').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      map.setPaintProperty('geopolys', 'fill-opacity', v / 100);
      prefs.opacity = v; savePrefs();
    });
    document.querySelectorAll('[data-layers]').forEach((box) => {
      box.addEventListener('change', () => {
        const key = box.dataset.layers;
        key.split(',').forEach((id) => map.setLayoutProperty(id, 'visibility', box.checked ? 'visible' : 'none'));
        prefs.hidden = prefs.hidden || {};
        prefs.hidden[key] = !box.checked; savePrefs();
      });
    });
  }

  // ---- offline UI ---------------------------------------------------------------------
  const mb = (n) => `${Math.round(n / 1e6)} MB`;
  let downloading = false;

  async function refreshOffline() {
    if (downloading) return;
    const badge = $('offline-badge');
    let st;
    try { st = await GCOffline.status(); } catch { st = { state: 'none' }; }
    const total = st.manifest ? st.manifest.files.reduce((s, f) => s + f.size, 0) : 0;
    const dl = $('btn-download'), rm = $('btn-remove');
    badge.className = 'chip';
    rm.classList.toggle('hidden', st.state === 'none');
    dl.disabled = false;
    if (st.state === 'ready') {
      badge.textContent = 'Offline ready ✓';
      badge.classList.add('ok');
      $('offline-text').textContent = `The whole map (${mb(total)}) is saved on this device and works without a connection.`;
      dl.textContent = 'Download again';
    } else if (st.state === 'update') {
      badge.textContent = 'Map update available';
      badge.classList.add('warn');
      $('offline-text').textContent = `A newer version of the map data is available (${mb(total)}). Your saved copy still works offline.`;
      dl.textContent = 'Download update';
    } else {
      badge.textContent = st.state === 'partial' ? 'Offline download incomplete' : 'Not saved for offline';
      badge.classList.add('warn');
      $('offline-text').textContent = total
        ? `Save the whole map (${mb(total)}) on this device so it works with no signal. Do this on Wi‑Fi before your trip.`
        : 'You appear to be offline and the map has not been saved yet. Connect to download it.';
      dl.textContent = 'Download for offline use';
      dl.disabled = !total;
    }
    const info = await GCOffline.storageInfo();
    const bits = [];
    if (info.persisted === true) bits.push('Storage is marked persistent (the browser should not clear it).');
    else if (info.persisted === false) bits.push('Storage is not marked persistent; the browser may clear it if the device runs low on space.');
    if (info.quota) bits.push(`Using ${mb(info.usage)} of ${mb(info.quota)} available to this app.`);
    $('storage-text').textContent = bits.join(' ');
    const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    $('ios-tip').classList.toggle('hidden', !!standalone || !/iPhone|iPad|iPod/.test(navigator.userAgent));
  }

  $('btn-download').addEventListener('click', async () => {
    downloading = true;
    const dl = $('btn-download');
    dl.disabled = true;
    $('btn-remove').classList.add('hidden');
    $('progress').classList.remove('hidden');
    const badge = $('offline-badge');
    badge.className = 'chip';
    try {
      await GCOffline.download((done, total) => {
        const pct = Math.floor((done / total) * 100);
        $('progress-bar').style.width = `${pct}%`;
        $('progress-text').textContent = `${mb(done)} of ${mb(total)} (${pct}%) — keep this screen open.`;
        badge.textContent = `Downloading ${pct}%`;
      });
      $('progress-text').textContent = 'Done. The map now works offline.';
    } catch (err) {
      $('progress-text').textContent = `Download stopped: ${err.message || err}`;
    } finally {
      downloading = false;
      $('progress').classList.add('hidden');
      refreshOffline();
    }
  });

  $('btn-remove').addEventListener('click', async () => {
    if (!confirm('Remove the saved map from this device? You will need a connection to use it again.')) return;
    await GCOffline.remove();
    $('progress-text').textContent = '';
    refreshOffline();
  });

  refreshOffline();
  window.addEventListener('online', refreshOffline);
  window.addEventListener('offline', refreshOffline);

  GCOffline.getManifest().then((m) => { if (m) $('version').textContent = `Map data version ${m.version}`; });

  // ---- service worker (app shell offline) -----------------------------------------------
  if ('serviceWorker' in navigator) {
    // When an updated app version installs, reload once so the new code is used.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloaded && !downloading) { reloaded = true; location.reload(); }
    });
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW registration failed', e));
  }
})();
