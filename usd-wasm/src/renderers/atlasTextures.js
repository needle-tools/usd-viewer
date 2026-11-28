// A USD texture view carries both an image and a UV transform. WebGPU allocates
// one GPU image per Three texture, even when many views share a TextureSource.
// Bind the image once and sample it with the material's original UV transform.
export function createAtlasTextures({ MaterialNode, MaterialReferenceNode }, TSL) {
  if (!MaterialNode?.prototype.getTexture || !MaterialReferenceNode?.prototype.getValueFromReference) return;
  const sources = new WeakMap();
  const bindings = new Map();
  let eligible = new WeakSet();

  function release({target: view}) {
    const binding = bindings.get(view);
    if (!binding) return;
    view.removeEventListener('dispose', release);
    bindings.delete(view);
    if (--binding.image.references === 0) {
      binding.image.texture.dispose();
      binding.samplers.delete(binding.key);
    }
  }

  function sampler(view) {
    const cached = bindings.get(view);
    if (cached?.source === view.source && cached.version === view.version) return cached.image.texture;
    let samplers = sources.get(view.source);
    if (!samplers) sources.set(view.source, samplers = new Map());
    const key = [view.colorSpace, view.format, view.type, view.internalFormat, view.flipY,
      view.premultiplyAlpha, view.wrapS, view.wrapT, view.magFilter, view.minFilter,
      view.anisotropy, view.generateMipmaps, view.unpackAlignment, view.mapping].join('/');
    if (cached?.samplers === samplers && cached.key === key) {
      cached.image.texture.needsUpdate = true;
      cached.version = view.version;
      return cached.image.texture;
    }
    if (cached) release({target: view});
    let image = samplers.get(key);
    if (!image) samplers.set(key, image = { texture: view.clone(), references: 0 });
    image.references++;
    bindings.set(view, { image, source: view.source, version: view.version, key, samplers });
    view.addEventListener('dispose', release);
    return image.texture;
  }

  class AtlasReference extends MaterialReferenceNode {
    getValueFromReference() {
      const view = super.getValueFromReference();
      if (!view) return view;
      if (view.matrixAutoUpdate) view.updateMatrix();
      return eligible.has(view) ? sampler(view) : view;
    }
  }

  class AtlasMaterialNode extends MaterialNode {
    constructor(scope, slot) {
      super(scope);
      this.map = new AtlasReference(slot, 'texture');
      const coords = TSL.Fn(builder => {
        const uv = TSL.uv(builder.context.material[slot].channel);
        return TSL.materialReference(slot + '.matrix', 'mat3').mul(TSL.vec3(uv, 1)).xy;
      })();
      this.map.node = TSL.texture(null, coords);
    }

    // Retain Three's own material factors, channel selection and color conversion.
    getTexture() { return this.map; }
  }

  const inputs = new Map();
  return {
    configure(material) {
      for (const [slot, scope] of [['emissiveMap', 'emissive'], ['alphaMap', 'opacity']]) {
        const view = material[slot], property = scope + 'Node';
        if (view && !view.matrixAutoUpdate && !view.isDataTexture && !view.isCompressedTexture &&
            !view.isRenderTargetTexture && !view.isVideoTexture && !view.mipmaps.length && !material[property]) {
          eligible.add(view);
          if (!inputs.has(slot)) inputs.set(slot, new AtlasMaterialNode(scope, slot));
          material[property] = inputs.get(slot);
        }
      }
    },
    dispose() {
      eligible = new WeakSet();
      for (const view of bindings.keys()) release({target: view});
    },
  };
}
