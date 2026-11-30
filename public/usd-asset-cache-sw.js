const CACHE_NAME = "usd-viewer-asset-cache-v3";

const SAME_ORIGIN_PREFIXES = [
  "/data/",
  "/environments/",
  "/test-fixtures/",
];

function assetCacheEnabled(clientUrl) {
  try {
    const url = new URL(clientUrl);
    return url.searchParams.get("assetCache") !== "0";
  } catch {
    return true;
  }
}

async function cacheEnabledForClient(clientId) {
  if (!clientId) return true;
  const client = await clients.get(clientId);
  if (client?.type === 'window') return assetCacheEnabled(client.url);
  // Worker script URLs do not carry their owning page's debug parameters.
  // A cache-disabled window conservatively disables worker caching in this
  // origin's partition, so diagnostics cannot silently read cached USD layers.
  const windows = await clients.matchAll({type:'window',includeUncontrolled:true});
  return assetCacheEnabled(client?.url || location.href) && windows.every(window => assetCacheEnabled(window.url));
}

function isCacheableSameOriginPath(url) {
  return SAME_ORIGIN_PREFIXES.some(prefix => url.pathname.startsWith(prefix));
}

function isImmutableSimreadyUrl(url) {
  return url.hostname==='huggingface.co' && /^\/datasets\/[^/]+\/[^/]+\/resolve\/[a-f0-9]{40}\//.test(url.pathname);
}

function isImmutableAssetUrl(url) {
  return isImmutableSimreadyUrl(url) ||
    (url.hostname === "raw.githubusercontent.com" && /^\/[^/]+\/[^/]+\/[a-f0-9]{40}\//i.test(url.pathname));
}

function isCacheableRemoteUrl(url) {
  if (isImmutableAssetUrl(url)) return true;
  if (url.hostname === "asset-explorer.needle.tools") {
    return url.pathname === "/api/models.json" || url.pathname.startsWith("/downloads/");
  }
  if (url.hostname === "raw.githubusercontent.com") {
    return url.pathname.startsWith("/usd-wg/assets/") ||
      url.pathname.startsWith("/KhronosGroup/glTF-Sample-Assets/");
  }
  if (url.hostname === "cdn.needle.tools") {
    return url.pathname.startsWith("/static/three/");
  }
  if (url.hostname === "www.gstatic.com") {
    return url.pathname.startsWith("/draco/");
  }
  return false;
}

function isCacheableRequest(request) {
  const url = new URL(request.url);
  if (request.method !== "GET" && !(request.method === "HEAD" && isImmutableAssetUrl(url))) return false;
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.origin === location.origin) return isCacheableSameOriginPath(url);
  return !url.search && !request.headers.has("authorization") && !request.headers.has("range") && request.credentials !== "include" && isCacheableRemoteUrl(url);
}

function canStore(response) {
  if (!response) return false;
  if (response.status !== 200) return false;
  // Large USDZs and original textures need the same reload behavior as small
  // assets. Browser storage quota handles capacity; failed writes are optional.
  return !/\bno-store\b/i.test(response.headers.get('cache-control') || '');
}

async function notifyClient(clientId, payload) {
  if (!clientId) return;
  const client = await clients.get(clientId);
  client?.postMessage({ source: "usd-viewer-asset-cache", ...payload });
}

async function refreshCache(cache, request, clientId) {
  try {
    // Let the HTTP cache honor the origin's freshness and validators. A Cache
    // API hit must not force a second network download on every page refresh.
    const response = await fetch(request);
    if (!canStore(response)) return;
    await cache.put(request, response.clone());
    await notifyClient(clientId, { type: "refresh", url: request.url });
  } catch {
    // The cached response is still usable. Revalidation is best-effort.
  }
}

// Sparse UDIMs probe absent tile numbers with HEAD. Keep fresh negative
// probes in this worker without creating empty GET entries for those URLs.
const absentTiles = new Map();
async function cacheFirst(event) {
  const {request} = event;
  const tileProbe = request.method === "HEAD" && request.headers.get("accept") === "application/x-usd-udim-probe";
  if (tileProbe) {
    const entry = absentTiles.get(request.url);
    if (entry?.expires > Date.now()) return entry.response.clone();
    absentTiles.delete(request.url);
  }
  let cache = null;
  try {
    cache = await caches.open(CACHE_NAME);
    const head = event.request.method === "HEAD";
    const cached = await cache.match(event.request, {ignoreMethod:head});
    if (cached) {
      if (!isImmutableAssetUrl(new URL(event.request.url))) event.waitUntil(refreshCache(cache, event.request, event.clientId));
      event.waitUntil(notifyClient(event.clientId, { type: "hit", url: event.request.url }));
      return head ? new Response(null, {status:cached.status, headers:cached.headers}) : cached;
    }
  } catch {
    cache = null;
  }

  const response = await fetch(event.request);
  if (tileProbe && response.status === 404) {
    const policy = response.headers.get("cache-control") || "";
    const maxAge = Number(policy.match(/(?:^|,)\s*max-age=(\d+)/i)?.[1]) || 0;
    const remaining = maxAge - Number(response.headers.get("age") || 0);
    if (remaining > 0 && !/\b(?:private|no-store|no-cache)\b/i.test(policy)) {
      if (absentTiles.size >= 1024) absentTiles.delete(absentTiles.keys().next().value);
      absentTiles.set(request.url, {response:response.clone(), expires:Date.now() + remaining * 1000});
    }
  }
  if (cache && event.request.method === "GET" && canStore(response)) {
    event.waitUntil(
      cache.put(event.request, response.clone())
        .then(() => notifyClient(event.clientId, { type: "store", url: event.request.url }))
        .catch(() => {})
    );
  }
  return response;
}

self.addEventListener("install", event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(key => key.startsWith("usd-viewer-asset-cache-") && key !== CACHE_NAME)
      .map(key => caches.delete(key)));
    await clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  if (!isCacheableRequest(event.request)) return;
  event.respondWith((async () => {
    const enabled = await cacheEnabledForClient(event.clientId);
    if (!enabled) return fetch(event.request);
    return cacheFirst(event);
  })());
});
