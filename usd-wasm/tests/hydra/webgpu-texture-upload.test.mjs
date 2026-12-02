import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createWebGpuSupport} from '../../src/renderers/webGpuSupport.js';

test('large data textures upload consecutive rows within the device staging limit', async () => {
  const writes = [], flipped = [];
  const textureUtils = {
    _copyBufferToTexture: () => { throw new Error('Unsplit texture upload'); },
    _getBytesPerTexel: () => 4,
    _flipY: (...args) => flipped.push(args),
  };
  const {prepareRenderer} = await createWebGpuSupport({lazyAreaLights: true});
  prepareRenderer({backend: {textureUtils, device: {
    limits: {maxBufferSize: 512},
    queue: {writeTexture: (...args) => writes.push(args)},
  }}});
  const width = 3, height = 5, size = width * height * 4;
  const data = Uint8Array.from({length: size * 2}, (_, i) => i);
  const texture = {}, descriptor = {format: 'rgba8unorm'};
  textureUtils._copyBufferToTexture({width, height, data}, texture, descriptor, 2, true, 1, 3);
  assert.deepEqual(writes.map(([dest, rows, layout, extent]) => [
    dest.mipLevel, dest.origin.y, dest.origin.z, layout.bytesPerRow, extent.width, extent.height, rows.byteLength,
  ]), [[3, 0, 2, 12, 3, 2, 24], [3, 2, 2, 12, 3, 2, 24], [3, 4, 2, 12, 3, 1, 12]]);
  assert.deepEqual(writes.flatMap(([, rows]) => [...rows]), [...data.subarray(size)]);
  assert.deepEqual(flipped, [[texture, descriptor, 2]]);
});
