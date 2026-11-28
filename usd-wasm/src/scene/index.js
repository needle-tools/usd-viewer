import {resolveHierarchyVisibility,primCompositionFlags,stagePrototypes,primInstancing} from './hierarchy.js';
export { hasAuthoredUsdLights, stageLayers, readStageLayers, stageVariants } from './inspection.js';
export { readStageAsset, readStageLayer, readStageLayerBytes, stageResources } from './sources.js';
export { createStageSourcePaths } from './source-paths.js';
export {inspectStageSummary, inspectStageFiles} from './summary.js';

/** Convert embind vectors without retaining native wrappers. */
function readVector(vector, read = identity) {
  if (!vector) return [];
  try {
    const result = [];
    for (let i = 0; i < vector.size(); i++) {
      const value = vector.get(i);
      try { result.push(read(value)); } finally { if (read !== identity) value?.delete?.(); }
    }
    return result;
  } finally { vector.delete?.(); }
}
const identity = value => value;
const strings = vector => readVector(vector, identity);

async function readVectorAsync(vector, read) {
  if (!vector) return [];
  try {
    const result = [];
    for (let i = 0; i < vector.size(); i++) {
      const value = vector.get(i);
      try { result.push(await read(value)); } finally { value?.delete?.(); }
    }
    return result;
  } finally { vector.delete?.(); }
}

/** Plain snapshot of the composed stage. No embind objects escape this API.
 * Call inside handle.readStage() to keep the stage alive throughout the reads. */
export async function inspectStage(stage, time = 0, options = {}) {
  let firstSample = Infinity, lastSample = -Infinity, timeVarying = false;
  const prototypes=stagePrototypes(stage),counts=new Map(prototypes.map(item=>[item.path,item.instanceCount]));
  const readPrim = async prim => {
    const path = prim.GetPath();
    const variants = strings(prim.GetVariantSetNames()).map(setName => ({
      path, setName, choices: strings(prim.GetVariantNames(setName)), selection: prim.GetVariantSelection(setName), readOnly: prim.IsInstanceProxy?.() || prim.IsInPrototype?.() || false,
    }));
    if (!stage.GetAnimationTimeRange && prim.IsActive() && prim.IsLoaded()) await readVectorAsync(prim.GetAttributes?.(), async attribute => {
      const count = await attribute.GetNumTimeSamples();
      if (count > 1) {
        timeVarying = true;
        const samples = await attribute.GetTimeSamples();
        try { if (samples.size()) { firstSample = Math.min(firstSample, samples.get(0)); lastSample = Math.max(lastSample, samples.get(samples.size() - 1)); } }
        finally { samples.delete?.(); }
      } else {
        const resolve = await attribute.GetResolveInfo?.(0);
        if (resolve?.valueSourceMightBeTimeVarying && ['ValueClips', 'Spline'].includes(resolve.source)) timeVarying = true;
      }
    });
    const visibility = prim.GetAttribute('visibility');
    let visible = true, visibilityMayVary = false;
    const imageable = visibility.IsValid();
    try {
      if (imageable) {
        visible = await visibility.Get(time) !== 'invisible';
        if (visibility.HasAuthoredValueOpinion?.() !== false) {
          const source = await visibility.GetResolveInfo?.(time);
          visibilityMayVary = source?.valueSourceMightBeTimeVarying ?? true;
        }
      }
    }
    finally { visibility.delete?.(); }
    const flags=primCompositionFlags(prim);
    const type = prim.GetTypeName();
    return { ...flags, prototypeInstanceCount:counts.get(flags.prototypePath || path) || 0, path, name: prim.GetName(), type,
      ...(type === 'Camera' ? {displayName: prim.GetDisplayName?.()} : {}),
      specifier: (prim.GetSpecifier?.() || '').replace(/^SdfSpecifier/, '').toLowerCase(), active: prim.IsActive(), visible, visibilityMayVary, imageable, loaded: prim.IsLoaded(),
      payload: prim.HasAuthoredPayloads(), reference: prim.HasAuthoredReferences(), purpose: await prim.ComputePurpose?.() || 'default', variants };
  };
  let prims=await readVectorAsync(stage.TraverseAllWithInstanceProxies?.(options.expandedInstances ?? null) || stage.TraverseAll(),readPrim);
  if(options.includePrototypes && stage.TraversePrototypes)prims.push(...await readVectorAsync(stage.TraversePrototypes(options.expandedInstances ?? null),readPrim));
  resolveHierarchyVisibility(prims);
  const start = stage.GetStartTimeCode?.(), end = stage.GetEndTimeCode?.();
  const fallbackTimeRange = timeVarying ? (end > start ? { start, end } : Number.isFinite(firstSample) ? { start: firstSample, end: lastSample } : null) : null;
  const timeRange=stage.GetAnimationTimeRange ? await stage.GetAnimationTimeRange() : fallbackTimeRange;
  return { prims, prototypes, time: timeRange, variants: prims.flatMap(prim => prim.variants), payloads: prims.filter(prim => prim.payload),
    layers: stage.GetLayerStack?.(true) || [], errors: stage.GetCompositionErrors?.() || [] };
}

async function readAttributeValue(attribute, time, options) {
  if (Number.isInteger(options.arrayLimit) && options.arrayLimit >= 0 && attribute.GetValuePage) {
    const page = await attribute.GetValuePage(time, 0, options.arrayLimit);
    return { value: page.value, ...(page.total !== null ? { arraySize: page.total, valueOffset: page.offset } : {}) };
  }
  return { value: await attribute.Get(time) };
}

/** Plain snapshot of one prim; preserves wrapper ownership until each read completes. */
export async function inspectPrim(stage, path, time = 0, options = {}) {
  if (options.arrayLimit !== undefined && (!Number.isInteger(options.arrayLimit) || options.arrayLimit < 0 || options.arrayLimit > 0xffffffff)) throw new RangeError('arrayLimit must be an unsigned 32-bit integer.');
  const prim = stage.GetPrimAtPath(path);
  try {
    if (!prim?.IsValid()) return null;
    const data={ path, type: prim.GetTypeName(), metadata: prim.GetAllMetadataValues?.() || prim.GetAllMetadata(),
      attributes: await readVectorAsync(prim.GetAttributes(), async attribute => ({ name: attribute.GetName(), path: attribute.GetPath(), type: attribute.GetTypeName(), ...await readAttributeValue(attribute, time, options),
        connections: strings(attribute.GetConnections?.()), resolveInfo: await attribute.GetResolveInfo?.(time), authored: attribute.HasAuthoredValueOpinion?.() || false })),
      relationships: readVector(prim.GetRelationships(), relation => ({ name: relation.GetName(), path: relation.GetPath(), targets: strings(relation.GetTargets()) })) };
    data.instancing=primInstancing(prim,data.attributes,data.relationships);return data;
  } finally { prim?.delete?.(); }
}

/** Stage edits use the Hydra handle's synchronization and asynchronous asset resolver. */
export async function setVariant(handle, path, setName, value) {
  return handle.editStage(async stage => {
    const prim = stage.GetPrimAtPath(path);
    try {
      if (!prim?.IsValid()) throw new Error(`No USD prim at ${path}`);
      if (prim.IsInstanceProxy?.()) throw new Error(`Instance proxy is read-only: ${path}`);
      if (prim.IsInPrototype?.()) throw new Error(`Prototype prim is read-only: ${path}`);
      if (!strings(prim.GetVariantNames(setName)).includes(value)) throw new Error(`Unknown variant ${setName}: ${value}`);
      return await prim.SetVariantSelection(setName, value);
    } finally { prim?.delete?.(); }
  });
}
export async function setPayloadLoaded(handle, path, loaded) {
  return handle.editStage(async stage => {
    const prim = stage.GetPrimAtPath(path);
    try {
      if (!prim?.IsValid() || !prim.HasAuthoredPayloads()) throw new Error(`No USD payload at ${path}`);
      if (prim.IsInstanceProxy?.()) throw new Error(`Instance proxy is read-only: ${path}`);
      if (prim.IsInPrototype?.()) throw new Error(`Prototype prim is read-only: ${path}`);
      if (loaded) await prim.Load(); else await prim.Unload();
    } finally { prim?.delete?.(); }
  });
}

export async function setPrimActive(handle, path, active) {
  return handle.editStage(async stage => {
    const prim = stage.GetPrimAtPath(path);
    try {
      if (!prim?.IsValid()) throw new Error(`No USD prim at ${path}`);
      if (prim.IsInstanceProxy?.()) throw new Error(`Instance proxy is read-only: ${path}`);
      if (prim.IsInPrototype?.()) throw new Error(`Prototype prim is read-only: ${path}`);
      if (!await prim.SetActive(active)) throw new Error(`Could not change activation of ${path}`);
    } finally { prim?.delete?.(); }
  });
}

async function visibilityEditTime(prim, time) {
  let current=prim;
  try {
    while(current?.IsValid()) {
      const attribute=current.GetAttribute('visibility');
      try {if(attribute.IsValid() && await attribute.GetNumTimeSamples())return time;}
      finally {attribute.delete?.();}
      const parent=current.GetParent();if(current!==prim)current.delete?.();current=parent;
    }
    return Number.NaN;
  }finally{if(current!==prim)current?.delete?.();}
}

export async function setPrimVisible(handle, path, visible) {
  return handle.editStage(async stage => {
    const prim = stage.GetPrimAtPath(path);
    let attribute;
    try {
      if (!prim?.IsValid()) throw new Error(`No USD prim at ${path}`);
      if (prim.IsInstanceProxy?.()) throw new Error(`Instance proxy is read-only: ${path}`);
      if (prim.IsInPrototype?.()) throw new Error(`Prototype prim is read-only: ${path}`);
      attribute = prim.GetAttribute('visibility');
      if (!attribute.IsValid()) throw new Error(`Prim is not imageable: ${path}`);
      const time = await visibilityEditTime(prim, handle.getTime?.() || 0);
      const change = visible ? prim.MakeVisible : prim.MakeInvisible;
      const success = change ? await change.call(prim,time) : attribute.SetToken(visible ? 'inherited' : 'invisible',time);
      if (!success) throw new Error(`Could not change visibility of ${path}`);
    } finally { attribute?.delete?.(); prim?.delete?.(); }
  });
}

/** Hydra supplies fully composed and animated cameras, including arbitrary xform stacks. */
export function stageCameras(scene) {
  const cameras = [];
  scene.traverse(object => { if (object.isCamera && object.userData?.usdTypeName === 'Camera') cameras.push(object); });
  return cameras.sort((a, b) => a.userData.usdPath.localeCompare(b.userData.usdPath));
}
