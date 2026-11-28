import { Frustum, Matrix4 } from 'three';

function matches(object, entry) {
  if (!entry || entry.geometry !== object.geometry || entry.material !== object.material) return false;
  const material = object.material;
  if (!Array.isArray(material)) return entry.version === material.version;
  return material.length === entry.parts.length &&
    material.every((part, i) => entry.parts[i] === part && entry.versions[i] === part?.version);
}

// Preparation is a scheduling hint. Three still validates and draws every
// object normally, including animated buffers and textures.
export function createScenePreparation(scene) {
  const frustum = new Frustum(), projection = new Matrix4();
  const passes = new WeakMap();
  return async function prepare(pass, camera, compile) {
    if (camera.isArrayCamera) return compile(scene);
    const lights = [], renderables = [];
    scene.traverseVisible(object => {
      if (!object.layers.test(camera.layers)) return;
      if (object.isLight) lights.push(object.castShadow ? -(object.id + 1) : object.id);
      else if (object.material && (object.isMesh || object.isLine || object.isPoints || object.isSprite)) renderables.push(object);
    });
    const lighting = lights.join(',');
    let state = passes.get(pass);
    const changed = !state || state.lighting !== lighting || state.environment !== scene.environment || state.override !== scene.overrideMaterial;
    const candidates = changed ? renderables : renderables.filter(object => !matches(object, state.objects.get(object)));
    if (!changed && !candidates.length) return;

    if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
    if (camera.matrixWorldAutoUpdate) camera.updateWorldMatrix(true, false);
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      camera.coordinateSystem, camera.reversedDepth);
    const cold = candidates.filter(object => !object.frustumCulled || (object.intersectsFrustum
      ? object.intersectsFrustum(frustum) : object.isSprite ? frustum.intersectsSprite(object) : frustum.intersectsObject(object)));
    if (!changed && !cold.length) return;
    // Three can prepare an individual object using the real scene's lighting.
    // When a camera move reveals one leaf, leave the already prepared room
    // alone. Subtrees with clipping groups require the full hierarchy.
    const leaf = cold.length === 1 && !changed ? cold[0] : null;
    let scoped = leaf && !leaf.children.length;
    for (let parent = leaf?.parent; scoped && parent; parent = parent.parent) {
      if (parent.isClippingGroup) scoped = false;
    }
    await compile(scoped ? leaf : scene);
    if (changed) {
      state = {lighting, environment: scene.environment, override: scene.overrideMaterial, objects: new WeakMap()};
      passes.set(pass, state);
    }
    for (const object of cold) {
      const {material, geometry} = object;
      if (!material) continue;
      state.objects.set(object, Array.isArray(material)
        ? {geometry, material, parts: [...material], versions: material.map(part => part?.version)}
        : {geometry, material, version: material.version});
    }
  };
}
