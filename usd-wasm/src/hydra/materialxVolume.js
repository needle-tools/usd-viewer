import { materialXUniformUpdates, trackMaterialXUniforms } from './materialxUniforms.js';

/**
 * Use the existing MaterialX bounded-medium renderer. This requires the node
 * renderer's opaque color/depth pass; the legacy WebGLNodesHandler cannot supply it.
 * The medium occupies the assigned box geometry, in inverse world units.
 */
export async function createVdbVolumeMesh(state, options) {
  if (!options?.renderer?.isWebGPURenderer || options.renderer.samples > 1) {
    throw new Error('USD VDB fields require WebGPURenderer (WebGPU or forceWebGL), with antialias: false.');
  }
  const module = await import('./vdbVolumeMaterial.js');
  return module.createVdbVolumeMesh(state, options);
}

export async function createMaterialXVolumeMaterial(xml, target, { renderer, getTexture }) {
  if (!renderer?.isWebGPURenderer) {
    throw new Error('MaterialX bounded volumes require WebGPURenderer (WebGPU or forceWebGL), with antialias: false. The legacy WebGLRenderer does not provide the required opaque color/depth pass.');
  }
  if (renderer.samples > 1) {
    throw new Error('MaterialX bounded volumes require a single-sample depth buffer; construct WebGPURenderer with antialias: false.');
  }
  const material = await createMaterialXNodeMaterial(xml, target, { renderer, getTexture });
  if (!material?.isBoundedVolumeNodeMaterial) {
    material?.dispose();
    throw new Error('The selected MaterialX material is not a supported bounded volume.');
  }
  return material;
}

/** Translate MaterialX surfaces and bounded media to the existing TSL implementation. */
export async function createMaterialXNodeMaterial(xml, target, { renderer, getTexture, liveInputs = false }) {
  if (!renderer?.isWebGPURenderer) throw new Error('MaterialX node materials require WebGPURenderer.');
  const [{ MaterialXLoader }, { LoadingManager, DoubleSide }] = await Promise.all([
    import('../vendor/materialx/loaders/MaterialXLoader.js'),
    import('three'),
  ]);
  const manager = new LoadingManager();
  if (getTexture) {
    const document = new DOMParser().parseFromString(xml, 'application/xml');
    const references = new Set();
    for (const input of document.querySelectorAll('input[type="filename"]')) {
      const value = input.getAttribute('value')?.trim();
      if (!value) continue;
      let prefix = '';
      for (let element = input; element; element = element.parentElement) {
        if (element.hasAttribute('fileprefix')) {
          prefix = element.getAttribute('fileprefix') || '';
          break;
        }
      }
      references.add(prefix + value);
    }
    // Independent image requests can overlap. Hydra still serializes native
    // file reads and shares the decoded textures across materials.
    await Promise.all([...references].map(async reference => {
      // A file that cannot be read fails only its image node, which then returns its
      // `default`; the rest of the material still renders.
      let texture = null, failure = null;
      try { texture = await getTexture(reference); } catch (error) { failure = error; }
      if (!texture && !failure) return;
      const pattern = new RegExp(`^${reference.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
      manager.addHandler(pattern, { load(_url, onLoad, _onProgress, onError) {
        if (failure) { onError?.(failure); return null; }
        onLoad(texture); return texture;
      } });
    }));
  }
  // parse() returns before textures load; the parsed document reports their failures later.
  const loader = new MaterialXLoader(manager);
  const parsed = loader._parse(xml, { throwOnErrors: true, valuesAsUniforms: liveInputs });
  loader._throwOnErrors(parsed.log, { throwOnErrors: true });
  const result = parsed.result;
  const resourcesReady = parsed.document.waitForResources().then(() => {
    for (const entry of parsed.log.entries) {
      if (entry.code === 'texture-load-failed') console.error(`[MaterialX] ${entry.message}`);
    }
  });
  const entries = Object.values(result.materials);
  const material = typeof target === 'number' ? entries[target] : result.materials[target] || entries[0];
  for (const other of entries) if (other !== material) other.dispose();
  if (!material) throw new Error('The selected MaterialX document contains no material.');
  if (liveInputs) {
    materialXUniformUpdates.set(material, trackMaterialXUniforms(xml, parsed.document, result.uniforms));
  }
  material.addEventListener('dispose', () => {
    // The parser clones handler textures. Retire those clones with the material
    // while leaving the texture registry's originals available for later samples.
    void resourcesReady.then(() => {
      for (const texture of parsed.document.textureCache.values()) texture.value.dispose();
    });
  });
  // Bounded media integrate the complete ray at the exit face. Surface sidedness
  // would shade the same ray twice and double the expensive scattering work.
  if (!material.isBoundedVolumeNodeMaterial) material.side = DoubleSide;
  material.userData.usdMaterialX = { target };
  if (parsed.document.requiresTangents) material.userData.usdMaterialXRequiresTangents = true;
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  material.userData.usdMaterialXPrimvars = [...document.querySelectorAll('geompropvalue, [nodedef^="ND_geompropvalue_"]')].map(node => ({
    name: node.querySelector('input[name="geomprop"]')?.getAttribute('value'),
    size: { float: 1, integer: 1, vector2: 2, vector3: 3, vector4: 4, color3: 3, color4: 4 }[node.getAttribute('type')] || 3,
  })).filter(binding => binding.name);
  return material;
}
