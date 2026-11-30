function assertCurrent({ signal, isCurrent } = {}) {
  signal?.throwIfAborted();
  if (isCurrent && !isCurrent()) throw new Error('USD stage is no longer current.');
}

const copyBytes = bytes => ArrayBuffer.isView(bytes)
  ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength).slice()
  : new Uint8Array(bytes).slice();

function isPackageMember(path) {
  // Examine only the path component of HTTP URLs: IPv6 authorities and query
  // parameters can contain ordinary brackets. Encoded brackets remain literal
  // filename characters, not USD package delimiters.
  const pathname = /^https?:\/\//i.test(path) ? new URL(path).pathname : path;
  const start = /\.usdz\[/i.exec(pathname);
  if (!start || !pathname.endsWith(']')) return false;
  let depth = 0;
  for (let i = start.index + start[0].length - 1; i < pathname.length; i++) {
    if (pathname[i] === '[') depth++;
    if (pathname[i] === ']' && --depth === 0) return i === pathname.length - 1;
  }
  return false;
}

/** Read a resolver identity, mounted file or package member without changing the
 * stage root. Copies native bytes before releasing the handle's read boundary.
 * @param {import('../types/create.three.js').NeedleThreeHydraHandle} handle
 * @param {import('../types/bindings.js').USD} usd
 * @param {string} path
 * @param {import('../types/sources.js').StageReadOptions} [options]
 */
export async function readStageAsset(handle, usd, path, options = {}) {
  assertCurrent(options);
  let publicPath = path;
  const resource = await handle.readStage(async (_stage, driver) => {
    assertCurrent(options);
    publicPath = handle.sourcePaths?.path(path) || path;
    path = handle.sourcePaths?.resolve(path) || path;
    // Package members are resolver identities, even when their containing
    // archive is an HTTP URL; they cannot be fetched as ordinary web URLs.
    if (!isPackageMember(path)) {
      const urlPath = path.replace(/^(https?):\/(?!\/)/i, '$1://');
      let url = /^https?:\/\//i.test(urlPath) ? urlPath : '';
      if (!url) {
        try {
          const resolved = driver.resolveAssetUrl?.(path);
          if (/^https?:\/\//i.test(resolved || '')) url = resolved;
        } catch { /* A local identity may have no HTTP resolver mapping. */ }
      }
      if (url) return { url };
    }
    const node = usd.FS_analyzePath(path);
    if (node?.exists && !node.object.isFolder) return { bytes: copyBytes(usd.FS_readFile(path)) };
    const bytes = await new Promise((resolve, reject) => {
      Promise.resolve(driver.getFile(path, bytes => bytes == null
        ? reject(new Error(`File is unavailable: ${publicPath}`)) : resolve(copyBytes(bytes)))).catch(reject);
    });
    assertCurrent(options);
    return { bytes };
  });
  assertCurrent(options);
  if (resource.bytes) return resource.bytes;
  // Network-only work need not hold the native stage or stop animation. Reenter
  // the read boundary before returning so closing a stage rejects pending reads.
  const response = await fetch(resource.url, { signal: options.signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${publicPath}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  return handle.readStage(() => { assertCurrent(options); return bytes; });
}

const layerExportPrefix = globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2);
let layerExportSerial = 0;

/** Export current authored text, including unsaved opinions, without changing
 * the displayed stage. Temporary stage wrappers never escape this operation.
 * @param {import('../types/create.three.js').NeedleThreeHydraHandle} handle
 * @param {import('../types/bindings.js').USD} usd
 * @param {string} identifier
 * @param {import('../types/sources.js').StageLayerReadOptions} [options]
 */
async function readLayer(handle, usd, identifier, options = {}, bytes = false) {
  assertCurrent(options);
  return handle.readStage(async stage => {
    assertCurrent(options);
    const root = stage.GetRootLayer();
    const paths = handle.sourcePaths, publicPath = paths?.path(identifier);
    const exportLayer = async layer => {
      try {
        if (!bytes) {
          const text = await (layer.ExportToStringAsync ? layer.ExportToStringAsync() : layer.ExportToString());
          assertCurrent(options);
          return text;
        }
        // File export streams its output instead of keeping a second full
        // stringstream in the WASM heap. The returned bytes are owned by JS.
        const path = `/tmp/needle-layer-source-${layerExportPrefix}-${++layerExportSerial}.usda`;
        try {
          const success = layer.ExportFileAsync
            ? await new Promise((resolve,reject) => layer.ExportFileAsync(path,resolve,message=>reject(new Error(message))))
            : await (layer.ExportAsync ? layer.ExportAsync(path) : layer.Export(path));
          assertCurrent(options);
          if (!success) throw new Error(`Could not export layer ${publicPath || identifier}.`);
          return usd.FS_readFile(path);
        } finally { try { usd.FS_unlink(path); } catch {} }
      } finally { layer.delete?.(); }
    };
    if (root.GetIdentifier() === identifier || paths && paths.path(root.GetIdentifier()) === publicPath) return exportLayer(root);
    root.delete?.();
    // Keep the exact native identifier for an already composed layer. Sdf can
    // normalize URL spellings differently from the resolver's fetch URL.
    const used = paths && stage.GetUsedLayers(false).find(layer => paths.path(layer.identifier) === publicPath);
    identifier = used?.identifier || paths?.resolve(identifier) || identifier;
    let temporary = await stage.OpenLayerStage(identifier);
    if (!temporary && options.allowUncomposed) temporary = await usd.OpenStage(identifier);
    if (!temporary) throw new Error(`Layer ${publicPath || identifier} is not available.`);
    try {
      assertCurrent(options);
      return await exportLayer(temporary.GetRootLayer());
    } finally { usd.ReleaseStage(temporary); }
  });
}

/** Current authored text, including unsaved opinions, exported off the UI thread. */
export function readStageLayer(handle, usd, identifier, options = {}) {
  return readLayer(handle, usd, identifier, options);
}

/** UTF-8 authored text as independently owned bytes. Use this for large layers
 * or transfer it to a source worker without allocating a giant JS string. */
export function readStageLayerBytes(handle, usd, identifier, options = {}) {
  return readLayer(handle, usd, identifier, options, true);
}

/** Texture resource identities currently present in the rendered stage. This is
 * a snapshot of loaded resources, not an inventory of every authored dependency.
 * @param {import('three').Object3D} root
 * @param {import('../types/sources.js').StageSourcePaths} [sourcePaths] Return public root-relative paths.
 * @returns {string[]}
 */
export function stageResources(root, sourcePaths) {
  const paths = new Set(), materials = new Set();
  root?.traverse(object => {
    for (const material of [object.material].flat()) if (material && !materials.has(material)) {
      materials.add(material);
      for (const value of Object.values(material)) {
        if (value?.isTexture && value.name && !value.name.startsWith('blob:')) paths.add(value.name);
      }
    }
  });
  return sourcePaths ? [...new Set(Array.from(paths, path => sourcePaths.path(path)))] : [...paths];
}
