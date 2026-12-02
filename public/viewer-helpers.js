import {readRenderSettings, saveRenderSettings} from './viewer-preferences.js';

const synchronizers=new WeakMap();
export function syncViewportHelpers(container){if(container)synchronizers.get(container)?.();}

const choices = [['curves','Curve centerlines'],['controlPoints','Control points'],['points','Point markers'],['lights','Lights'],['cameras','Cameras'],['joints','Joint constraints']];

// OpenUSD draws unbound skeletons as guides. For an otherwise empty viewport
// use Hydra's posed skeleton mesh for both display and camera framing.
export async function prepareViewportGuides(handle, useStageDefault = true, shouldInclude = () => true) {
  if (!handle?.setIncludedPurposes || handle.includedPurposes.includes('guide')) return;
  const preference = readRenderSettings().helpers?.guides;
  if (preference === false) return;
  if (preference !== true) {
    if (!useStageDefault) return;
    function hasGeometry(object) {
      if (!object.visible || object.userData.usdExcludeFromBounds) return false;
      return !!(object.geometry || object.getBoundingBox) || object.children.some(hasGeometry);
    }
    if (hasGeometry(handle.scene)) return;
    const hasSkeleton = await handle.readStage(stage => {
      const prims = stage.Traverse();
      try {
        for (let i = 0; i < prims.size(); i++) {
          const prim = prims.get(i);
          try { if (prim.GetTypeName() === 'Skeleton') return true; }
          finally { prim.delete(); }
        }
        return false;
      } finally { prims.delete(); }
    });
    if (!hasSkeleton) return;
  }
  if (!await shouldInclude()) return;
  await handle.setIncludedPurposes([...handle.includedPurposes,'guide']);
  return true;
}

export function showViewportHelpers(container, handle, onPurposesChange = () => {}) {
  if(!container)return;
  container.replaceChildren();synchronizers.delete(container);container.parentElement.ontoggle=null;
  if(!handle?.setHelpers)return;
  const stored=readRenderSettings().helpers || {}, settings={curves:true,joints:false};
  for(const [key] of choices)if(typeof stored[key]==='boolean')settings[key]=stored[key];
  handle.setHelpers(settings);
  const persist=(guides=readRenderSettings().helpers?.guides)=>saveRenderSettings({helpers:{...handle.helpers,guides}});
  const checks=[];
  for(const [key,title] of choices) {
    const label=document.createElement('label');label.className='usd-menu-row';label.textContent=title;
    const check=document.createElement('input');check.type='checkbox';check.setAttribute('aria-label',`Show ${title.toLowerCase()}`);check.checked=handle.helpers[key];
    check.onchange=()=>{handle.setHelpers({[key]:check.checked});persist();};
    checks.push([key,check]);
    label.append(check);container.append(label);
  }
  const label=document.createElement('label');label.className='usd-menu-row';label.textContent='Guide geometry';
  const check=document.createElement('input');check.type='checkbox';check.setAttribute('aria-label','Show guide geometry');
  const sync=()=>{check.checked=handle.includedPurposes.includes('guide');for(const [key,input] of checks)input.checked=handle.helpers[key];};sync();
  synchronizers.set(container,sync);container.parentElement.ontoggle=sync;
  check.onchange=async()=>{
    check.disabled=true;
    try {
      const purposes=handle.includedPurposes.filter(purpose=>purpose!=='guide');
      await handle.setIncludedPurposes(check.checked?[...purposes,'guide']:purposes);
      persist(check.checked);await onPurposesChange();
    }catch(error){console.error('Failed to change guide visibility',error);}
    finally{sync();check.disabled=false;}
  };
  label.append(check);container.append(label);
}
