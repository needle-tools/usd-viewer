import {BufferGeometry,Float32BufferAttribute,InstancedBufferAttribute,InstancedBufferGeometry,Points,REVISION,Sprite} from 'three';
import { prepareWebGlAreaLights } from '../hydra/areaLightSupport.js';
import { createAtlasTextures } from './atlasTextures.js';
import { prepareInstancedMaterialUpdates } from './instancedMaterialUpdates.js';

/**
 * Before r186, WebGPURenderer freed only the attributes of the render object that first drew a
 * disposed geometry. When that was a depth, shadow or picking pass, the attributes only the
 * material pass reads (normals, uvs) kept their GPU buffers for the session. r186 also deletes
 * the geometry's own attributes (mrdoob/three.js#33939); do the same on older revisions.
 */
function releaseDisposedGeometryAttributes(renderer) {
  const geometries = renderer?._geometries;
  if (Number.parseInt(REVISION, 10) >= 186 || typeof geometries?.initGeometry !== 'function'
    || typeof geometries.attributes?.delete !== 'function' || geometries.usdReleasesGeometryAttributes) return;
  geometries.usdReleasesGeometryAttributes = true;
  const initGeometry = geometries.initGeometry;
  geometries.initGeometry = function (target) {
    const result = initGeometry.call(this, target);
    const geometry = target?.isBufferGeometry ? target : target?.geometry;
    if (geometry) {
      const onDispose = () => {
        geometry.removeEventListener('dispose', onDispose);
        for (const attribute of Object.values(geometry.attributes)) this.attributes.delete(attribute);
      };
      geometry.addEventListener('dispose', onDispose);
    }
    return result;
  };
}

function prepareRenderer(renderer) {
  releaseDisposedGeometryAttributes(renderer);
  const { device, textureUtils } = renderer?.backend ?? {};
  const limit = device?.limits?.maxBufferSize;
  if (!limit || typeof textureUtils?._copyBufferToTexture !== 'function' || textureUtils.usdSupportsLargeUploads) return;
  textureUtils.usdSupportsLargeUploads = true;
  const upload = textureUtils._copyBufferToTexture;
  textureUtils._copyBufferToTexture = function (image, texture, descriptor, layer, flipY, depth = 0, mipLevel = 0) {
    const bytesPerRow = image.width * this._getBytesPerTexel(descriptor.format);
    // Dawn stages writes using a 256-byte pitch, even for tightly packed source rows.
    const stagingPitch = Math.ceil(bytesPerRow / 256) * 256;
    if (!ArrayBuffer.isView(image.data) || !stagingPitch || stagingPitch * image.height <= limit) {
      return upload.call(this, image, texture, descriptor, layer, flipY, depth, mipLevel);
    }
    const rowsPerWrite = Math.max(1, Math.floor(Math.min(limit, 64 * 1024 ** 2) / stagingPitch));
    const start = image.data.byteOffset + depth * bytesPerRow * image.height;
    for (let y = 0; y < image.height; y += rowsPerWrite) {
      const height = Math.min(rowsPerWrite, image.height - y);
      const rows = new Uint8Array(image.data.buffer, start + y * bytesPerRow, height * bytesPerRow);
      device.queue.writeTexture({ texture, mipLevel, origin: { y, z: layer } },
        rows, { bytesPerRow }, { width: image.width, height });
    }
    if (flipY) this._flipY(texture, descriptor, layer);
  };
}

/** Modern renderer support stays outside the base loader's dependency graph. */
export async function createWebGpuSupport({ lazyAreaLights = false, renderer = null } = {}) {
  if (renderer) prepareRenderer(renderer);
  const [webgpu, TSL, { createMaterialXNodeMaterial }] = await Promise.all([
    import('three/webgpu'), import('three/tsl'), import('../hydra/materialxVolume.js'),
  ]);
  const { MeshPhysicalNodeMaterial, RectAreaLightNode, PointsNodeMaterial } = webgpu;
  let areaLightPreparation;
  const strokeOpacity = new WeakMap();
  const support = {
    /** Called by createThreeHydra with its renderer, after renderer.init(). */
    prepareRenderer,
    prepareMaterial: prepareInstancedMaterialUpdates,
    SurfaceMaterial: MeshPhysicalNodeMaterial,
    createAtlasTextures: shareImages => createAtlasTextures(webgpu, TSL, shareImages),
    createPointHelper(positions, options) {
      // Native WebGPU point primitives are limited to one pixel. Instanced
      // billboards keep inspection markers legible at every zoom level.
      const attribute=new InstancedBufferAttribute(new Float32Array(positions),3);
      const material=new PointsNodeMaterial({...options,size:5,sizeAttenuation:false,positionNode:TSL.instancedBufferAttribute(attribute)});
      const sprite=new Sprite(material);
      sprite.geometry=new InstancedBufferGeometry().copy(sprite.geometry);sprite.geometry.instanceCount=positions.length/3;
      sprite.geometry.setAttribute('usdHelperPosition',attribute);sprite.frustumCulled=false;
      const hitGeometry=new BufferGeometry().setAttribute('position',new Float32BufferAttribute(positions,3));
      const picking=new Points(hitGeometry);
      sprite.raycast=(ray,hits)=>{picking.matrixWorld.copy(sprite.matrixWorld);const points=[];picking.raycast(ray,points);for(const hit of points){hit.object=sprite;hits.push(hit);}};
      sprite.geometry.addEventListener('dispose',()=>{hitGeometry.dispose();picking.material.dispose();});
      return sprite;
    },
    prepareAreaLights() {
      return areaLightPreparation ??= Promise.all([
        prepareWebGlAreaLights(), import('three/addons/lights/RectAreaLightTexturesLib.js'),
      ]).then(([, { RectAreaLightTexturesLib }]) => {
        RectAreaLightNode.setLTC(RectAreaLightTexturesLib.init());
      });
    },
    async createParticleField(data) { return (await import('./gaussian.js')).createGaussianParticleField(data); },
    createMaterialXMaterial: createMaterialXNodeMaterial,
    configureStrokeMaterial(material) {
      const previous = strokeOpacity.get(material);
      const base = previous && material.opacityNode === previous.node ? previous.base
        : material.opacityNode || TSL.reference('opacity', 'float', material);
      const node = base.mul(TSL.attribute('strokeOpacity', 'float'));
      strokeOpacity.set(material, { base, node }); material.opacityNode = node;
    },
    configurePreviewPrimvars(material) {
      const properties = { diffuseColor: 'colorNode', emissiveColor: 'emissiveNode', roughness: 'roughnessNode', metallic: 'metalnessNode', opacity: 'opacityNode' };
      for (const binding of material.userData.usdPreviewPrimvars || []) {
        const size = ['diffuseColor', 'emissiveColor'].includes(binding.input) ? 3 : 1;
        material[properties[binding.input]] = TSL.attribute(binding.attribute, size === 1 ? 'float' : `vec${size}`);
        if (binding.input === 'diffuseColor') material.vertexColors = false;
      }
    },
  };
  // Preserve ready-to-render support for host-authored lights. USD-only scenes
  // can opt into preparation when their first area-light prim arrives.
  if (!lazyAreaLights) await support.prepareAreaLights();
  return support;
}
