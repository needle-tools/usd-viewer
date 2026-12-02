import {fetchAsset} from './usd/assetFetch.js';
import {SIMREADY_EXTENSION} from '@needle-tools/simready/gltf';

const glbMagic = 0x46546c67;
const jsonChunk = 0x4e4f534a;

function readDocument(bytes) {
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 4 || header.getUint32(0, true) !== glbMagic) {
    return {json: JSON.parse(new TextDecoder().decode(bytes))};
  }
  if (bytes.byteLength < 20 || header.getUint32(4, true) !== 2
    || header.getUint32(16, true) !== jsonChunk) throw new Error('Invalid GLB header.');
  const end = 20 + header.getUint32(12, true);
  if (end > bytes.byteLength) throw new Error('Truncated GLB JSON chunk.');
  return {json: JSON.parse(new TextDecoder().decode(bytes.subarray(20, end))), binaryStart: end};
}

function replaceGlbJson(bytes, binaryStart, json) {
  const encoded = new TextEncoder().encode(JSON.stringify(json));
  const padding = new Uint8Array((4 - encoded.length % 4) % 4).fill(0x20);
  const header = bytes.slice(0, 20);
  const view = new DataView(header.buffer);
  const length = encoded.length + padding.length;
  const total = 20 + length + bytes.length - binaryStart;
  if (total > 0xffffffff) throw new RangeError('GLB exceeds its 32-bit size limit.');
  view.setUint32(8, total, true);
  view.setUint32(12, length, true);
  return [header, encoded, padding, bytes.subarray(binaryStart)];
}

/** TinyGLTF resolves external resources through the filesystem. Stage URL-based
 * assets with their buffers and images under the same per-document directory. */
export async function prepareRemoteGltf(url, onProgress, signal) {
  const bytes = await fetchAsset(url, onProgress, {signal});
  const {json, binaryStart} = readDocument(bytes);
  // The Adobe file format does not translate SimReady's glTF runtime extension.
  if (json.extensions?.[SIMREADY_EXTENSION] || json.extensionsRequired?.includes(SIMREADY_EXTENSION)) {
    return {simready: true};
  }

  const dependencies = new Map();
  for (const resource of [...(json.buffers || []), ...(json.images || [])]) {
    if (!resource.uri || /^data:/i.test(resource.uri)) continue;
    const target = new URL(resource.uri, url);
    if (!['http:', 'https:'].includes(target.protocol)) throw new Error('Unsupported glTF resource URL.');
    if (!dependencies.has(target.href)) {
      const basename = target.pathname.split('/').pop().replace(/[^\w.-]/g, '_') || 'resource';
      dependencies.set(target.href, `resources/${dependencies.size}/${basename}`);
    }
    resource.uri = dependencies.get(target.href);
  }
  const rootName = new URL(url).pathname.split('/').pop().replace(/[^\w.-]/g, '_');
  const parts = !dependencies.size ? [bytes]
    : binaryStart ? replaceGlbJson(bytes, binaryStart, json) : [JSON.stringify(json)];
  const files = await Promise.all([...dependencies].map(async ([source, path]) => {
    const data = await fetchAsset(source, onProgress, {signal});
    return Object.assign(new File([data], path.split('/').pop()), {path, sourceUrl: source});
  }));
  return {files: [Object.assign(new File(parts, rootName), {path: rootName, sourceUrl: url}), ...files]};
}
