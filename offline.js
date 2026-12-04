/* Offline storage for the map's PMTiles files.
 *
 * Map data is three large files (geology, basemap, terrain). They are downloaded
 * whole and kept on the device, in the Origin Private File System where the
 * browser supports writing to it, otherwise in the Cache API. The map reads
 * byte ranges from the stored copy when present and falls back to the network.
 */
const GCOffline = (() => {
  const CACHE_NAME = 'gcgeo-data-v1';
  const MARKER_KEY = 'gcgeo-offline-marker';
  const base = new URL('.', location.href).href;
  const dataUrl = (name) => `${base}data/${name}`;

  const useOPFS = !!(navigator.storage && navigator.storage.getDirectory &&
    window.FileSystemFileHandle && 'createWritable' in FileSystemFileHandle.prototype);

  const blobs = new Map(); // name -> Blob/File of the stored copy (memo)
  let manifestPromise = null;

  function readMarker() {
    try { return JSON.parse(localStorage.getItem(MARKER_KEY)) || null; } catch { return null; }
  }
  function writeMarker(m) {
    try {
      if (m) localStorage.setItem(MARKER_KEY, JSON.stringify(m));
      else localStorage.removeItem(MARKER_KEY);
    } catch { /* storage unavailable */ }
  }

  function getManifest() {
    if (!manifestPromise) {
      manifestPromise = fetch(`${base}data/manifest.json`, { cache: 'no-cache' })
        .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
        .catch(async () => {
          // Offline: the service worker may still have a copy.
          const r = await caches.match(`${base}data/manifest.json`);
          if (r) return r.json();
          const m = readMarker();
          return m ? { version: m.version, files: m.files } : null;
        });
    }
    return manifestPromise;
  }

  // ---- backend: OPFS -------------------------------------------------------
  async function opfsDir() {
    const root = await navigator.storage.getDirectory();
    return root.getDirectoryHandle('gcgeo', { create: true });
  }
  async function opfsGet(name) {
    try {
      const h = await (await opfsDir()).getFileHandle(name);
      return await h.getFile();
    } catch { return null; }
  }
  async function opfsWrite(name, response, onBytes) {
    const h = await (await opfsDir()).getFileHandle(name, { create: true });
    const w = await h.createWritable();
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        await w.write(value);
        onBytes(value.byteLength);
      }
      await w.close();
    } catch (e) {
      try { await w.abort(); } catch { /* ignore */ }
      throw e;
    }
  }
  async function opfsClear() {
    const root = await navigator.storage.getDirectory();
    try { await root.removeEntry('gcgeo', { recursive: true }); } catch { /* none */ }
  }

  // ---- backend: Cache API ----------------------------------------------------
  async function cacheGet(name) {
    const c = await caches.open(CACHE_NAME);
    const r = await c.match(dataUrl(name));
    return r ? r.blob() : null;
  }
  async function cacheWrite(name, response, onBytes) {
    const c = await caches.open(CACHE_NAME);
    const [a, b] = response.body.tee();
    const counting = (async () => {
      const reader = b.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        onBytes(value.byteLength);
      }
    })();
    const headers = new Headers({ 'Content-Type': 'application/octet-stream' });
    await Promise.all([c.put(dataUrl(name), new Response(a, { headers })), counting]);
  }
  async function cacheClear() { await caches.delete(CACHE_NAME); }

  const backend = useOPFS
    ? { get: opfsGet, write: opfsWrite, clear: opfsClear, label: 'file storage' }
    : { get: cacheGet, write: cacheWrite, clear: cacheClear, label: 'cache storage' };

  async function storedBlob(name) {
    if (blobs.has(name)) return blobs.get(name);
    const marker = readMarker();
    const entry = marker && marker.files.find((f) => f.name === name);
    if (!entry) return null;
    const blob = await backend.get(name);
    if (!blob || blob.size !== entry.size) return null;
    blobs.set(name, blob);
    return blob;
  }

  /** pmtiles Source that reads the stored copy first, then the network. */
  class LocalFirstSource {
    constructor(name) {
      this.name = name;
      this.url = dataUrl(name);
      this.net = new pmtiles.FetchSource(this.url);
    }
    getKey() { return this.url; }
    async getBytes(offset, length, signal, etag) {
      const blob = await storedBlob(this.name);
      if (blob) {
        const data = await blob.slice(offset, offset + length).arrayBuffer();
        return { data };
      }
      return this.net.getBytes(offset, length, signal, etag);
    }
  }

  /** {state: 'ready'|'partial'|'none'|'update', manifest, stored} */
  async function status() {
    const manifest = await getManifest();
    const marker = readMarker();
    if (!manifest) return { state: marker ? 'ready' : 'none', manifest, marker };
    if (!marker) return { state: 'none', manifest, marker };
    for (const f of manifest.files) {
      const b = await storedBlob(f.name);
      if (!b) return { state: 'partial', manifest, marker };
    }
    if (marker.version !== manifest.version) return { state: 'update', manifest, marker };
    return { state: 'ready', manifest, marker };
  }

  async function download(onProgress) {
    const manifest = await getManifest();
    if (!manifest) throw new Error('Could not load the file list. Are you online?');
    const total = manifest.files.reduce((s, f) => s + f.size, 0);
    let done = 0;
    if (navigator.storage && navigator.storage.persist) {
      try { await navigator.storage.persist(); } catch { /* ignore */ }
    }
    writeMarker(null);
    blobs.clear();
    await backend.clear();
    for (const f of manifest.files) {
      const resp = await fetch(`${dataUrl(f.name)}?v=${encodeURIComponent(manifest.version)}`, { cache: 'no-store' });
      if (!resp.ok || !resp.body) throw new Error(`Download of ${f.name} failed (${resp.status})`);
      await backend.write(f.name, resp, (n) => { done += n; onProgress(done, total, f.name); });
      const stored = await backend.get(f.name);
      if (!stored || stored.size !== f.size) {
        throw new Error(`${f.name} was saved incompletely (${stored ? stored.size : 0} of ${f.size} bytes). Check free space and try again.`);
      }
      // record progress file by file so a partial download is detectable
      const m = readMarker() || { version: manifest.version, files: [] };
      m.files.push(f);
      writeMarker(m);
    }
    writeMarker({ version: manifest.version, files: manifest.files, savedAt: new Date().toISOString() });
    return status();
  }

  async function remove() {
    writeMarker(null);
    blobs.clear();
    await backend.clear();
  }

  async function storageInfo() {
    const out = { persisted: null, usage: null, quota: null, backend: backend.label };
    if (navigator.storage) {
      try { out.persisted = navigator.storage.persisted ? await navigator.storage.persisted() : null; } catch { /* */ }
      try { const e = await navigator.storage.estimate(); out.usage = e.usage; out.quota = e.quota; } catch { /* */ }
    }
    return out;
  }

  return { LocalFirstSource, status, download, remove, storageInfo, getManifest };
})();
