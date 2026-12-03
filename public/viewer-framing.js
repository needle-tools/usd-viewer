import {Vector3} from 'three';
import {getSelectionBounds} from './usd/viewer/selectionBounds.js';

/** Selection-or-all framing, with subd-modelling's projected fit and smooth glide. */
export function createViewportFraming({viewport,getState,getSelection}) {
  let animation,restoreControls,epoch=0,disposed=false;
  function cancel() { epoch++;cancelAnimationFrame(animation); animation=undefined; restoreControls?.(); restoreControls=undefined; }
  async function focus({instant=false, openingDirection}={}) {
    cancel();
    const request=epoch;
    let state=getState(); if(!state?.scene || !state.camera)return;
    const root=state.frameRoot || state.scene;
    const bounds=items=>getSelectionBounds(state.handle,items,root);
    const items=openingDirection || !state.handle ? [] : getSelection();
    const selection=Array.isArray(items)?items:items?[{path:items}]:[];
    let box=await bounds(selection);if(selection.length && box.isEmpty())box=await bounds([]);
    const active=getState();
    if(box.isEmpty() || disposed || request!==epoch || (active?.frameRoot || active?.scene)!==root)return;
    const current=state.camera,origin=current.getWorldPosition(new Vector3());
    const direction=openingDirection?.clone().normalize() || current.getWorldDirection(new Vector3()).negate();
    // Authored cameras remain unchanged. Framing returns to the free orbit view.
    if(state.useFreeCamera){state.useFreeCamera();state=getState();}
    const camera=state.camera,controls=state.getControls?.();if(!camera || !controls)return;
    const damping=controls.enableDamping;controls.enableDamping=false;controls.update(0);controls.enableDamping=damping;
    const enabled=controls.enabled;controls.enabled=false;restoreControls=()=>{controls.enabled=enabled;};
    const target=box.getCenter(new Vector3());
    const right=openingDirection
      ? new Vector3().crossVectors(camera.up,direction).normalize()
      : new Vector3(1,0,0).applyQuaternion(current.getWorldQuaternion(current.quaternion.clone()));
    if (!right.lengthSq()) right.set(1,0,0);
    const up=new Vector3().crossVectors(direction,right).normalize();
    const rect=viewport.getBoundingClientRect(),aspect=Math.max(1,rect.width)/Math.max(1,rect.height);
    if(camera.isPerspectiveCamera)camera.aspect=aspect;
    const tan=Math.tan((camera.getEffectiveFOV?.()||50)*Math.PI/360),size=box.getSize(new Vector3()).length();
    let distance=Math.max(size*.01,1e-6),height=1e-6;
    for(let k=0;k<8;k++) {
      const p=new Vector3(k&1?box.max.x:box.min.x,k&2?box.max.y:box.min.y,k&4?box.max.z:box.min.z).sub(target);
      const x=Math.abs(p.dot(right))*1.12,y=Math.abs(p.dot(up))*1.12,z=p.dot(direction);
      distance=Math.max(distance,z+x/(tan*aspect),z+y/tan,z+size*.01);height=Math.max(height,2*y,2*x/aspect);
    }
    if(camera.isOrthographicCamera)distance=Math.max(origin.distanceTo(target),size*2);
    // A previous load or an earlier animation pose can have a much smaller orbit limit.
    controls.maxDistance = openingDirection ? distance * 10 : Math.max(controls.maxDistance, distance);
    const destination=target.clone().addScaledVector(direction,distance),startTarget=origin.clone().addScaledVector(direction,-Math.max(origin.distanceTo(controls.target),size*.01)),startZoom=camera.zoom;
    const endZoom=camera.isOrthographicCamera?(camera.top-camera.bottom)/height:camera.zoom;
    const duration=instant||matchMedia('(prefers-reduced-motion: reduce)').matches?0:280,start=performance.now();
    function tick(now) {
      const t=duration?Math.min(1,(now-start)/duration):1,e=t*t*t*(t*(t*6-15)+10);
      const position=origin.clone().lerp(destination,e);camera.position.copy(camera.parent?camera.parent.worldToLocal(position):position);
      controls.target.copy(startTarget).lerp(target,e);camera.zoom=startZoom+(endZoom-startZoom)*e;
      const near=Math.max(distance*.001,1e-6);
      camera.near=openingDirection?near:Math.min(camera.near,near);
      camera.far=openingDirection?Math.max(distance*100,near*2):Math.max(camera.far,distance+size*4);
      camera.lookAt(controls.target);camera.updateProjectionMatrix();camera.updateMatrixWorld(true);controls.update(0);
      if(t<1)animation=requestAnimationFrame(tick);else {
        state.onFrameTarget?.(controls.target);
        cancel();
      }
    }
    if(instant)tick(start);else animation=requestAnimationFrame(tick);
    return {bounds:{min:box.min.toArray(),max:box.max.toArray()},distance};
  }
  const onKey=event=>{
    if(event.key.toLowerCase()!=='f' || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.target.closest?.('input,textarea,select,[contenteditable=true],[role=dialog]'))return;
    event.preventDefault();void focus().catch(error=>console.error('USD framing failed',error));
  };
  document.addEventListener('keydown',onKey);viewport.addEventListener('pointerdown',cancel,true);
  return{focus,cancel,dispose(){disposed=true;cancel();document.removeEventListener('keydown',onKey);viewport.removeEventListener('pointerdown',cancel,true);}};
}
