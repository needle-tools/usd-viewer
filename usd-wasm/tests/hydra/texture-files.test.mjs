import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Texture } from 'three';
import { CompressedTexture, DataTexture, LoadingManager } from 'three/webgpu';
import { ThreeRenderDelegateInterface } from '../../src/hydra/ThreeJsRenderDelegate.js';
import { textureFileType } from '../../src/hydra/textureFileType.js';
import { createExrTextureDecoder } from '../../src/hydra/exrTextureDecoder.js';
import { MaterialXDocument } from '../../src/vendor/materialx/loaders/materialx/MaterialXDocument.js';
import { MaterialXLog } from '../../src/vendor/materialx/loaders/materialx/MaterialXLog.js';

test('image signatures override source-document suffixes and conflicting image extensions', () => {
  assert.equal(textureFileType('psd', new Uint8Array([255, 216, 255, 224])), 'image/jpeg');
  assert.equal(textureFileType('png', new Uint8Array([255, 216, 255, 224])), 'image/jpeg');
  assert.equal(textureFileType('psd', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])), 'image/png');
  assert.equal(textureFileType('png', new Uint8Array([118, 47, 49, 1])), 'image/x-exr');
  assert.equal(textureFileType('psd', new Uint8Array([56, 66, 80, 83])), undefined, 'a real PSD is not claimed as decoded');
  assert.equal(textureFileType('tga'), 'image/tga');
});

test('packaged JPEG with a PSD suffix uses the image loader, correct blob MIME, and shared texture cache', async () => {
  const bytes = new Uint8Array(new SharedArrayBuffer(10));
  bytes.set([255, 216, 255, 224, 0, 16, 74, 70, 73, 70]);
  const delegate = new ThreeRenderDelegateInterface({ usdRoot: new Group(), USD: { ReadFile: () => bytes } });
  const registry = delegate.registry;
  const result = new Texture();
  let loaded = 0;
  let mime;
  registry.loader = { load: (url, resolve, _progress, reject) => {
    loaded++;
    fetch(url).then(response => response.blob()).then(blob => {
      mime = blob.type;
      resolve(result);
    }, reject);
  } };
  try {
    const pending = registry.getTexture('/package.usdz[SubUSDs/textures/Screen.psd]');
    assert.equal(registry.getTexture('/package.usdz[SubUSDs/textures/Screen.psd]'), pending);
    assert.equal(await pending, result);
    assert.equal(mime, 'image/jpeg');
    assert.equal(loaded, 1);
    assert.equal(registry.textureDecoders.size, 0, 'ordinary images do not initialize uncommon decoders');
    assert.equal(registry.objectUrls.size, 0, 'successful decode releases its blob URL');
  } finally { delegate.dispose(); }
});

test('HTTP textures use resolver-owned URLs before any native byte read', async () => {
  const cases = [
    { path: '/tmp/hdEmscripten-http/42/url-3/1/1/1/1/1/1/albedo.png',
      mapped: 'https://assets.example/other/albedo.png', nativeQuery: true },
    { path: '/tmp/1/1/1/1/1/1/albedo.png',
      mapped: 'https://assets.example/scene/albedo.png', nativeQuery: false },
    { path: 'https://images.example/albedo.png',
      mapped: 'https://images.example/albedo.png', nativeQuery: false },
  ];
  for (const fixture of cases) {
    const reads = [];
    const queries = [];
    const urls = [];
    const driver = { getFile: (_path, callback) => callback(new Uint8Array([137, 80, 78, 71])) };
    if (fixture.nativeQuery) driver.resolveAssetUrl = path => {
      queries.push(path);
      return path === fixture.path ? fixture.mapped : '';
    };
    const delegate = new ThreeRenderDelegateInterface({ usdRoot: new Group(),
      rootFile: 'https://assets.example/scene/root.usda', driver: () => driver,
      USD: { ReadFile: path => { reads.push(path); return null; } },
    });
    const texture = new Texture();
    const loaded = [];
    delegate.registry.loader = { load: (url, resolve) => { loaded.push(url); resolve(texture); } };
    // The registry reads the bytes itself (color space rules need the file header, and image
    // color metadata is removed before decoding), then decodes them from a blob URL.
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async url => { urls.push(String(url)); return new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])); };
    try {
      assert.equal(await delegate.registry.getTexture(fixture.path), texture);
      assert.deepEqual(urls, [fixture.mapped]);
      assert.equal(loaded.length, 1);
      assert.match(loaded[0], /^blob:/);
      assert.deepEqual(reads, [], 'HTTP resources must not enter Asyncify-capable ReadFile');
      if (fixture.nativeQuery) assert.deepEqual(queries, [fixture.path]);
    } finally { globalThis.fetch = originalFetch; delegate.dispose(); }
  }
});

test('KTX2 container signatures override misleading image suffixes', () => {
  const magic = new Uint8Array([0xab,0x4b,0x54,0x58,0x20,0x32,0x30,0xbb,0x0d,0x0a,0x1a,0x0a]);
  assert.equal(textureFileType('jpg', magic), 'image/ktx2');
  assert.equal(textureFileType('ktx2'), 'image/ktx2');
  assert.notEqual(textureFileType('png', magic.subarray(0, 11)), 'image/ktx2');
});

test('native texture read failures reject the texture and release the next queued read', { timeout: 2000 }, async () => {
  for (const asynchronous of [false, true]) {
    const failure = new Error('Native read failed');
    const calls = [];
    const driver = { getFile(path, callback) {
      calls.push(path);
      if (path === 'missing.png') {
        if (asynchronous) return Promise.reject(failure);
        throw failure;
      }
      callback(new Uint8Array([137, 80, 78, 71]));
      return asynchronous ? Promise.resolve() : undefined;
    } };
    const delegate = new ThreeRenderDelegateInterface({ usdRoot: new Group(),
      USD: { ReadFile: () => null }, driver: () => driver });
    const texture = new Texture();
    delegate.registry.loader = { load: (_url, resolve) => resolve(texture) };
    try {
      const failed = assert.rejects(delegate.registry.getTexture('missing.png'), error => error === failure);
      const next = delegate.registry.getTexture('present.png');
      await failed;
      assert.equal(await next, texture);
      await delegate.registry.driverFileQueue;
      assert.deepEqual(calls, ['missing.png', 'present.png']);
      assert.equal(delegate.registry.objectUrls.size, 0);
    } finally { delegate.dispose(); }
  }
});

test('resource text falls back after rejected native reads and settles when every candidate fails', { timeout: 2000 }, async () => {
  const calls = [];
  let alwaysFail = false;
  const driver = { getFile(path, callback) {
    calls.push(path);
    if (alwaysFail || path === 'document.mtlx') return Promise.reject(new Error('Missing native resource'));
    callback(new TextEncoder().encode('<materialx/>'));
    return Promise.resolve();
  } };
  const delegate = new ThreeRenderDelegateInterface({ usdRoot: new Group(),
    USD: { ReadFile: () => null }, driver: () => driver });
  try {
    assert.equal(await delegate.registry.readResourceText('document.mtlx'), '<materialx/>');
    assert.deepEqual(calls, ['document.mtlx', '/document.mtlx']);
    alwaysFail = true;
    assert.equal(await delegate.registry.readResourceText('document.mtlx'), '');
  } finally { delegate.dispose(); }
});

test('resource text owns native bytes before the getFile callback returns', async () => {
  const bytes = new TextEncoder().encode('<materialx/>');
  const driver = { getFile(_path, callback) {
    callback(bytes);
    bytes.fill(0); // Native ArAsset storage can be released/reused after the callback.
    return Promise.resolve();
  } };
  const delegate = new ThreeRenderDelegateInterface({ usdRoot: new Group(),
    USD: { ReadFile: () => null }, driver: () => driver });
  try {
    assert.equal(await delegate.registry.readResourceText('document.mtlx'), '<materialx/>');
  } finally { delegate.dispose(); }
});

test('uncommon texture decoders initialize once and decode real EXR, TGA, and HDR files', async () => {
  const { readFile } = await import('node:fs/promises');
  const fixtures = [
    ['textures/neon.exr', 'image/x-exr'],
    ['textures/signal.tga', 'image/tga'],
    ['lighting-mdl/studio-night.hdr', 'image/vnd.radiance'],
  ];
  for (const [fixture, mime] of fixtures) {
    const bytes = new Uint8Array(await readFile(new URL('../fixtures/coverage/' + fixture, import.meta.url)));
    const delegate = new ThreeRenderDelegateInterface({ usdRoot: new Group(), USD: { ReadFile: () => bytes } });
    const registry = delegate.registry;
    try {
      assert.equal(registry.textureDecoders.size, 0);
      const pending = registry.getTextureDecoder(mime);
      assert.equal(registry.getTextureDecoder(mime), pending);
      const loader = await pending;
      // Parsing the fixture also exercises the dynamically imported decoder's
      // dependencies without requiring DOM image or progress-event APIs.
      const decoded = loader.parse(bytes.buffer);
      assert.ok(decoded.width > 0 && decoded.height > 0, fixture);
      assert.ok(decoded.data.length > 0, fixture);
      const texture = new Texture();
      loader.load = (_url, resolve) => resolve(texture);
      assert.equal(await registry.getTexture(fixture), texture);
      assert.equal(registry.objectUrls.size, 0);
      assert.equal(registry.textureDecoders.size, 1);
    } finally { delegate.dispose(); }
  }
});

test('MaterialX samples typed texture rows in place in either orientation', async () => {
  const source = new DataTexture(new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]), 1, 2);
  const compressed = new CompressedTexture([], 1, 2);
  for (const [texture, flipY, bottomFirst] of [
    [source, false, true], [source, true, false], [compressed, true, true], [compressed, false, false],
  ]) {
    texture.flipY = flipY;
    const manager = new LoadingManager();
    manager.addHandler(/\.exr$/, { load: (_url, resolve) => resolve(texture) });
    const doc = new MaterialXDocument(manager, '', new MaterialXLog());
    const attributes = { name: 'file', type: 'filename', value: 'sample.exr' };
    const input = doc.parseNode({
      nodeName: 'input', children: [], getAttribute: name => attributes[name] ?? null,
    });
    const sampler = input.getTexture();
    await doc.waitForResources();
    assert.equal(sampler.value.source, texture.source);
    assert.equal(sampler.value.flipY, texture === compressed && flipY);
    assert.equal(sampler.materialXBottomFirstNode.value, bottomFirst);
    assert.equal(texture.flipY, flipY);
  }
});

test('cancelling EXR decoding rejects pending work without detaching source bytes', async t => {
  let decoderWorker;
  const Worker = globalThis.Worker;
  t.after(() => { if (Worker) globalThis.Worker = Worker; else delete globalThis.Worker; });
  globalThis.Worker = class {
    constructor() { decoderWorker = this; }
    postMessage(message, transfer) { structuredClone(message, { transfer }); }
    terminate() { this.terminated = true; }
  };
  const decoder = createExrTextureDecoder('/exr.worker.js');
  const source = new Uint8Array([0x76, 0x2f, 0x31, 0x01]);
  const pending = decoder.decode(source);
  decoder.dispose();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(decoderWorker.terminated, true);
  assert.deepEqual([...source], [0x76, 0x2f, 0x31, 0x01]);
});

test('lazy decoder failures reject cached textures and revoke source blob URLs', async () => {
  const failure = new Error('Decoder import failed');
  const delegate = new ThreeRenderDelegateInterface({ usdRoot: new Group(), USD: { ReadFile: () => new Uint8Array([118, 47, 49, 1]) } });
  const registry = delegate.registry;
  registry.getTextureDecoder = () => Promise.reject(failure);
  try {
    const pending = registry.getTexture('texture.exr');
    assert.equal(registry.getTexture('texture.exr'), pending);
    await assert.rejects(pending, error => error === failure);
    assert.equal(registry.objectUrls.size, 0);
  } finally { delegate.dispose(); }
});

test('disposing during decoder initialization cancels decoding and settles the texture promise', async () => {
  const delegate = new ThreeRenderDelegateInterface({ usdRoot: new Group(), USD: { ReadFile: () => new Uint8Array([118, 47, 49, 1]) } });
  const registry = delegate.registry;
  let initialize;
  registry.getTextureDecoder = () => new Promise(resolve => { initialize = resolve; });
  const pending = registry.getTexture('texture.exr');
  const rejected = assert.rejects(pending, /Texture registry disposed/);
  delegate.dispose();
  initialize({ load() { assert.fail('disposed registry must not start decoding'); } });
  await rejected;
  assert.equal(registry.objectUrls.size, 0);
});

test('synchronous lazy decoder errors release blob URLs and reject the texture', async () => {
  const failure = new Error('Decoder failed');
  const delegate = new ThreeRenderDelegateInterface({ usdRoot: new Group(), USD: { ReadFile: () => new Uint8Array([118, 47, 49, 1]) } });
  const registry = delegate.registry;
  registry.getTextureDecoder = () => Promise.resolve({ load() { throw failure; } });
  try {
    await assert.rejects(registry.getTexture('texture.exr'), error => error === failure);
    assert.equal(registry.objectUrls.size, 0);
  } finally { delegate.dispose(); }
});
