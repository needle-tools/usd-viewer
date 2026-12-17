import { Matrix4, Quaternion, Vector3 } from 'three';
import {bindPointerDrag} from '@needle-tools/simready/three';
import { readUsdPhysics, inspectUsdPhysics } from '/usd/physics/readPhysics.js';
import {holdAssemblyBases, withViewerDamping} from './viewer-physics-policy.mjs';
import {viewerIcon} from './usd/viewer/icons.js';
import {saveRenderSettings} from './viewer-preferences.js';

const runtimePromises = new Map();
const modeKey = 'usd-viewer-physics-mode';
const interactionKey = 'usd-viewer-physics-interaction';
let preferredMode;
let interactionPreferences = {};
try { preferredMode = sessionStorage.getItem(modeKey); } catch {}
try { interactionPreferences = JSON.parse(sessionStorage.getItem(interactionKey)) || {}; } catch {}
function rememberMode(mode) {
  preferredMode = mode;
  try {
    if (mode) sessionStorage.setItem(modeKey,mode);
    else sessionStorage.removeItem(modeKey);
  } catch {}
}

function loadRapier(context, options) {
  const key = options.loadRapier || options.moduleUrl || (context ? 'needle' : 'standalone');
  if (!runtimePromises.has(key)) {
    const promise = (async () => {
      const module = options.loadRapier ? await options.loadRapier()
        : options.moduleUrl ? await import(options.moduleUrl)
        : context ? await (await import('@needle-tools/engine')).NEEDLE_ENGINE_MODULES.RAPIER_PHYSICS.load()
        : await import('/rapier/rapier.mjs');
      const rapier = module.default || module;
      await rapier.init();
      return rapier;
    })().catch(error => { runtimePromises.delete(key); throw error; });
    runtimePromises.set(key, promise);
  }
  return runtimePromises.get(key);
}

function hostPlacement(root, snapshot) {
  root.updateWorldMatrix(true, false);
  const position = new Vector3(), rotation = new Quaternion(), scale = new Vector3();
  root.matrixWorld.decompose(position, rotation, scale);
  const meters = snapshot.metersPerUnit > 0 ? snapshot.metersPerUnit : .01;
  const reconstructed = new Matrix4().compose(position, rotation, scale);
  if ([scale.x, scale.y, scale.z].some(value => Math.abs(value - meters) > meters * 1e-5)
      || root.matrixWorld.elements.some((value, index) => Math.abs(value - reconstructed.elements[index]) > 1e-5)) {
    throw new Error('Shared Engine simulation requires a USD root scaled to its authored metres per unit, without shear or mirrored scaling.');
  }
  const up = snapshot.upAxis === 'Z' ? new Vector3(0, 0, 1) : snapshot.upAxis === 'X' ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
  rotation.multiply(new Quaternion().setFromUnitVectors(up, new Vector3(0, 1, 0)).invert());
  return {position: position.toArray(), rotation: rotation.toArray()};
}

export async function setupViewerPhysics(handle, context, fallbackCamera, fallbackControls, isCurrent = () => true, configuration = {}) {
  const container = document.getElementById('usd-physics-controls');
  if (configuration === false || new URLSearchParams(location.search).get('physics') === 'off') {
    container.replaceChildren(); container.hidden = true;
    return null;
  }
  const options = configuration || {};
  const source = options.source;
  if (!source && !handle.driver?.GetPhysicsSceneJson) return null;
  const overview = source ? await source.inspect() : options.overview ?? await inspectUsdPhysics(handle);
  const bindXR = context && overview.dynamic ? (await import('@needle-tools/simready/needle')).bindNeedleXRDrag : null;
  if (!isCurrent()) return null;
  const owner = Symbol('USD physics controls');
  container.physicsOwner = owner;
  container.replaceChildren(); container.hidden = true;
  if (!overview.dynamic) return null;
  const snapshots = new Map();
  let simulation, snapshot, jointHelpers, jointControls, colliderOverlay, disposed = false, previousControls = [], operation = 0, overlayOperation = 0, simulationMode = '', usesHostWorld = false;
  const activeCamera = () => window.usdViewportCamera || window.usdRenderCamera || context?.mainCamera || fallbackCamera;
  const canvas = context?.renderer?.domElement || fallbackControls?.domElement;
  const rootScale = new Vector3();
  let initialPose;
  function bodyPose(controller) {
    handle.scene.updateWorldMatrix(true, false);
    const worldToStage = usesHostWorld ? handle.scene.matrixWorld.clone().invert() : new Matrix4();
    const stageRotation = new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(worldToStage));
    return new Map([...controller.bodies].map(([path, {body}]) => [path, {
      position: new Vector3().copy(body.translation()).applyMatrix4(worldToStage),
      rotation: new Quaternion().copy(body.rotation()).premultiply(stageRotation),
    }]));
  }
  const play = document.createElement('button'); play.type = 'button'; play.textContent = 'Simulate';
  const interact = document.createElement('button');interact.type='button';interact.textContent='Interact';interact.setAttribute('aria-pressed','false');interact.title='Drag movable parts within their joint limits';
  const hasJoints=overview.joints.length>0;interact.disabled=!hasJoints;
  const canSimulate = !overview.simready;
  if(!hasJoints)interact.title='This scene has no articulated joints';
  const holdBases = document.createElement('input');
  holdBases.type = 'checkbox';
  holdBases.checked = options.holdAssemblyBases !== false;
  const holdLabel = document.createElement('label');
  holdLabel.append(holdBases, document.createTextNode('Hold assembly bases'));
  holdLabel.title = 'Keep isolated rigid assets and mechanism bases in place.';
  const status=document.createElement('span');status.setAttribute('role','status');
  const colliders = document.createElement('input'); colliders.type = 'checkbox';
  const colliderLabel = document.createElement('label');
  colliderLabel.append(colliders, document.createTextNode('Colliders'));
  colliderLabel.title = 'Show collision geometry; Simulate shows the solver shapes.';
  const joints = document.createElement('input'); joints.type = 'checkbox'; joints.checked = handle.helpers?.joints !== false;
  const jointLabel = document.createElement('label'); jointLabel.append(joints, document.createTextNode('Joints'));
  jointLabel.title = 'Show joint axes and limits.';
  const dragMode = document.createElement('select');
  for (const [value, name, title] of [
    ['ik', 'IK', 'Move the part by posing its joint chain.'],
    ['fk', 'FK', 'Move the joint that drives the grabbed part.'],
  ]) {
    const option = new Option(name, value);
    option.title = title;
    dragMode.add(option);
  }
  dragMode.value = interactionPreferences.mode === 'fk' ? 'fk' : 'ik';
  const dragLabel = document.createElement('label');
  dragLabel.append(document.createTextNode('Drag mode'), dragMode);
  dragLabel.title = 'Choose inverse or forward kinematics for Interact.';
  const dragHelpers = document.createElement('input');
  dragHelpers.type = 'checkbox';
  dragHelpers.checked = interactionPreferences.dragHelpers === true;
  const dragHelpersLabel = document.createElement('label');
  dragHelpersLabel.append(dragHelpers, document.createTextNode('Drag joint helpers'));
  dragHelpersLabel.title = 'Drag a visible joint helper to move that joint directly.';
  const reset = document.createElement('button'); reset.type = 'button'; reset.textContent = 'Reset'; reset.disabled = true;
  const sceneSelect = document.createElement('select'); sceneSelect.setAttribute('aria-label', 'Physics scene');
  for (const scene of overview.scenes) {
    const option = document.createElement('option'); option.value = scene.path; option.textContent = scene.path.split('/').pop();
    sceneSelect.append(option);
  }
  if (sceneSelect.options.length > 1) container.append(sceneSelect);
  container.append(interact);
  if (canSimulate) container.append(play);
  container.append(reset);
  if (canSimulate) container.append(holdLabel);
  container.append(colliderLabel, status); container.hidden = false;
  if (hasJoints) status.before(jointLabel, dragLabel, dragHelpersLabel);
  function clearStatus() {
    status.replaceChildren(); status.title = '';
    status.removeAttribute('data-warning'); status.removeAttribute('tabindex'); status.removeAttribute('aria-label');
  }
  function showWarnings(issues = []) {
    clearStatus();
    if (!issues.length) return;
    const details = issues.map(issue => issue.path ? `${issue.path}: ${issue.reason}` : issue.reason).join('\n');
    status.append(viewerIcon('warning')); status.title = details; status.dataset.warning = '';
    status.tabIndex = 0; status.setAttribute('aria-label', details);
  }
  function readSnapshot(mode) {
    if (!snapshots.has(mode)) {
      const pending = (source ? source.readSnapshot(mode) : readUsdPhysics(handle, {meshGeometry: mode !== 'interaction'})).catch(error => {
        if (snapshots.get(mode) === pending) snapshots.delete(mode);
        throw error;
      });
      snapshots.set(mode, pending);
    }
    return snapshots.get(mode);
  }
  async function refreshColliders() {
    const current = ++overlayOperation;
    colliderOverlay?.dispose(); colliderOverlay = null;
    if (!colliders.checked || disposed) return;
    try {
      const [{createColliderOverlay}, full] = await Promise.all([import('./viewer-colliders.js'), readSnapshot('simulation')]);
      if (disposed || current !== overlayOperation || !colliders.checked || !isCurrent()) return;
      let nativeCollider;
      if (simulationMode === 'simulation' && simulation?.colliders) {
        if (usesHostWorld) {
          const physics = context.physics.getOrCreatePhysicsEngine();
          nativeCollider = path => {
            const component = simulation.colliderComponents.get(path);
            return component ? physics.getBody(component) : undefined;
          };
        } else {
          const native = new Map([...simulation.colliders.values()].map(record => [record.data.path, record.collider]));
          nativeCollider = path => native.get(path);
        }
      }
      colliderOverlay = createColliderOverlay({parent: usesHostWorld ? context.scene : handle.scene,
        snapshot: full, simulation, nativeCollider, worldSpace: usesHostWorld});
      colliderOverlay.update();
    } catch (error) {
      if (!disposed && current === overlayOperation) showWarnings([{reason: error.message}]);
    }
  }
  const controls = context ? (() => {
    const result = [];
    context.scene.traverse(object => {
      for (const component of object.userData.components || []) if (component.controls?.object?.isCamera) result.push(component.controls);
    });
    return result;
  })() : [fallbackControls];
  function stop() {
    operation++;
    pointerDrag.cancel(); xrDrag?.cancel();jointHelpers?.dispose();jointHelpers=null;jointControls?.dispose();jointControls=null;simulation?.dispose(); simulation = null; initialPose = null;
    clearStatus();simulationMode='';usesHostWorld=false;interact.setAttribute('aria-pressed','false');hoveredPart=null;draggingPart=false;canvas.style.removeProperty('cursor');
    play.textContent = 'Simulate'; reset.disabled = true;
    void refreshColliders();
  }
  function stopPlayback() {
    rememberMode(null);
    stop();
  }
  async function start(mode) {
    if (mode === 'simulation' && !canSimulate) return;
    rememberMode(simulation?.isPlaying() && simulationMode === mode ? null : mode);
    if(simulation&&mode!==simulationMode)stop();
    const currentOperation=operation;
    play.disabled=interact.disabled=true;clearStatus();status.textContent=mode==='interaction'?'Preparing joints…':'Preparing physics…';
    try {
      if(!simulation){
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        if(disposed||currentOperation!==operation||!isCurrent())return;
        snapshot = await readSnapshot(mode);
        if(disposed||currentOperation!==operation||!isCurrent())return;
        const scenePath = sceneSelect.value || undefined;
        let simulationSnapshot = mode === 'simulation' ? withViewerDamping(snapshot) : snapshot;
        if (mode === 'simulation' && holdBases.checked)
          simulationSnapshot = holdAssemblyBases(simulationSnapshot, {scenePath}).snapshot;
        const settings={handle,snapshot:simulationSnapshot,scenePath,mode};
        const helpers=hasJoints?await import('/usd/physics/jointHelpers.js'):null;
        if(disposed||currentOperation!==operation||!isCurrent())return;
        let created,kinematics,createdInHost=false;
        if(mode==='interaction'){
          kinematics=await import('/usd/physics/kinematics.js');
          if(disposed||currentOperation!==operation||!isCurrent())return;
          const posing = {dragMode:'point',driveBehavior:'hold-pose',loadKinematics:options.loadKinematics};
          created=source ? await source.createMechanism({scenePath,...posing})
            : await kinematics.createUsdMechanism({handle,snapshot,...posing});
        }
        else if(options.createSimulation)created=await options.createSimulation(settings);
        else{
          let createSimulation;
          if(source)createSimulation=settings=>source.createSimulation(settings);
          else{
            const {createUsdPhysics,getUsdPhysicsLimitations}=await import('/usd/physics/createPhysics.js');
            if(disposed||currentOperation!==operation||!isCurrent())return;
            const limitations=getUsdPhysicsLimitations(snapshot);
            if(!options.allowPartialSimulation&&limitations.length)throw new Error(`Simulation unavailable: ${(limitations.find(issue=>issue.type==='mesh')||limitations[0]).reason}`);
            createSimulation=createUsdPhysics;
          }
          if(context){
            const placement=hostPlacement(handle.scene,snapshot);
            const {createNeedleSimulationWorld}=await import('@needle-tools/simready/needle');
            if(disposed||currentOperation!==operation||!isCurrent())return;
            const world=await createNeedleSimulationWorld({context});
            if(disposed||currentOperation!==operation||!isCurrent()){world.dispose();return;}
            try{
              created=await createSimulation({...settings,...placement,world,allowPartial:options.allowPartialSimulation===true});
              const dispose=created.dispose.bind(created);
              created.dispose=()=>{try{dispose();}finally{world.dispose();}};
              createdInHost=true;
            }catch(error){world.dispose();throw error;}
          }else{
            const rapier=await loadRapier(context,options);
            if(disposed||currentOperation!==operation||!isCurrent())return;
            created=await createSimulation({...settings,rapier,allowPartial:options.allowPartialSimulation===true});
          }
        }
        if(disposed||currentOperation!==operation||!isCurrent()){created.dispose();return;}
        simulation=created;simulationMode=mode;usesHostWorld=createdInHost;
        initialPose=bodyPose(created);
        if(helpers && created.joints && created.bodies){
          const helperOptions={visible:()=>handle.helpers?.joints!==false,
            selected:(path,body)=>handle.isHelperSelected?.(path)||handle.isHelperSelected?.(body),
            radius:helpers.createJointHelperRadius(created,snapshot.metersPerUnit)};
          jointHelpers=mode==='interaction'?helpers.createJointHelpers(created,helperOptions)
            :helpers.createSimulationJointHelpers(created,snapshot,{...helperOptions,worldSpace:usesHostWorld});
        }
        if(mode==='interaction'){
          jointControls=kinematics.mountJointControls(container,created,{onError:message=>showWarnings(message ? [{reason:message}] : created.unsupported)});
        }
      }
      if(simulation.isPlaying()){pointerDrag.cancel();simulation.pause();}
      else simulation.play();
      jointControls?.update();
      interact.setAttribute('aria-pressed',String(mode==='interaction'&&simulation.isPlaying()));
      updateCursor();
      play.textContent=mode==='simulation'&&simulation.isPlaying()?(usesHostWorld?'Stop':'Pause'):'Simulate';reset.disabled=false;
      showWarnings(simulation.unsupported);
      void refreshColliders();
    }catch(error){if(disposed||currentOperation!==operation||!isCurrent())return;status.textContent=error.message;console.error('USD physics failed:',error);}
    finally{play.disabled=false;interact.disabled=!hasJoints;}
  }
  play.addEventListener('click',()=>{if(usesHostWorld&&simulationMode==='simulation'&&simulation?.isPlaying())stopPlayback();else void start('simulation');});
  function toggleInteraction() {
    if (!disposed && !interact.disabled) return start('interaction');
  }
  interact.addEventListener('click', toggleInteraction);
  reset.addEventListener('click', stopPlayback);
  sceneSelect.addEventListener('change', stopPlayback);
  holdBases.addEventListener('change', stopPlayback);
  colliders.addEventListener('change', () => void refreshColliders());
  joints.addEventListener('change',()=>{
    handle.setHelpers({joints:joints.checked});
    saveRenderSettings({helpers:{...handle.helpers,guides:handle.includedPurposes.includes('guide')}});
    jointHelpers?.update();
  });
  function rememberInteraction() {
    interactionPreferences = {mode:dragMode.value, dragHelpers:dragHelpers.checked};
    try { sessionStorage.setItem(interactionKey, JSON.stringify(interactionPreferences)); } catch {}
  }
  dragMode.addEventListener('change', rememberInteraction);
  dragHelpers.addEventListener('change', rememberInteraction);
  // The pointer binding reports what is under the pointer and whether a drag is active; the viewer picks the cursor.
  let hoveredPart=null,draggingPart=false;
  function updateCursor(){
    if(draggingPart)canvas.style.cursor='grabbing';
    else if(hoveredPart&&simulation?.isPlaying())canvas.style.cursor='grab';
    else canvas.style.removeProperty('cursor');
  }
  const helperCenter = new Vector3();
  function pickJointHelper(raycaster, controller) {
    const camera = raycaster.camera;
    const height = Math.max(canvas.clientHeight, 1);
    const defaultThreshold = raycaster.params.Line.threshold;
    let best, bestDistance = Infinity;
    for (const object of jointHelpers?.objects || []) {
      const {usdJointPath:jointPath, usdInteractBody:path} = object.userData;
      if (!object.visible || !controller.canDrag(path, {jointPath})) continue;
      // Helpers draw over geometry. Use a screen-sized hit area for the same
      // precision at different zoom levels and in differently scaled stages.
      let threshold = defaultThreshold;
      if (camera?.isPerspectiveCamera) {
        const depth = -helperCenter.setFromMatrixPosition(object.matrixWorld).applyMatrix4(camera.matrixWorldInverse).z;
        threshold = 10 * depth * Math.tan(camera.getEffectiveFOV() * Math.PI / 360) / height;
      } else if (camera?.isOrthographicCamera) {
        threshold = 5 * (camera.top - camera.bottom) / (camera.zoom * height);
      }
      if (!(threshold > 0)) continue;
      raycaster.params.Line.threshold = threshold;
      for (const hit of raycaster.intersectObject(object, false)) {
        const distance = raycaster.ray.distanceSqToPoint(hit.point) / (threshold * threshold);
        if (distance >= bestDistance) continue;
        bestDistance = distance;
        best = {path, point:hit.point, jointPath};
      }
    }
    raycaster.params.Line.threshold = defaultThreshold;
    return best;
  }
  const dragOptions = {
    controller:() => simulation?.isPlaying() ? simulation : null,
    // Native USD controllers accept stage points. A glTF bound directly into
    // the Engine's shared physics world accepts world points.
    root:() => source && usesHostWorld ? null : handle.scene,
    pick(_event, raycaster, controller) {
      handle.scene.updateWorldMatrix(true, true);
      raycaster.params.Line.threshold=.012*Math.abs(handle.scene.getWorldScale(rootScale).x)/(snapshot?.metersPerUnit||1);
      raycaster.params.Points.threshold=raycaster.params.Line.threshold;
      const interaction = simulationMode === 'interaction';
      if (interaction && dragHelpers.checked) {
        const hit = pickJointHelper(raycaster, controller);
        if (hit) return hit;
      }
      const intersections = raycaster.intersectObject(handle.scene, true);
      for (const intersection of intersections) {
        let helperObject=intersection.object;while(helperObject&&!helperObject.userData.usdJointPath)helperObject=helperObject.parent;
        const helper=helperObject?.userData.usdJointPath;
        if (helper) continue;
        let visible=true;for(let parent=intersection.object;parent;parent=parent.parent)if(!parent.visible||parent.userData.usdHelperFor){visible=false;break;}
        if(!visible)continue;
        const body = controller.bodyForObject(intersection.object,intersection.instanceId);
        // An opaque stationary part occludes geometry behind it. Do not grab a
        // hidden drawer by casting through the cabinet's shell.
        if (!body) return null;
        return {path:body.data.path, point:intersection.point, jointOnly:interaction && dragMode.value === 'fk'};
      }
      return null;
    },
  };
  let xrDrag;
  const pointerDrag = bindPointerDrag({
    ...dragOptions, element:canvas, camera:activeCamera,
    controller:() => xrDrag?.dragging ? null : dragOptions.controller(),
    onDraggingChange(active) {
      if (active) {
        previousControls = controls.map(control => [control, control.enabled]);
        for (const control of controls) control.enabled = false;
      } else {
        for (const [control, enabled] of previousControls) control.enabled = enabled;
        previousControls = [];
      }
      draggingPart = active;
      updateCursor();
    },
    onHoverChange(path) { hoveredPart = path; updateCursor(); },
  });
  xrDrag = bindXR?.({...dragOptions, context,
    controller:() => pointerDrag.dragging ? null : dragOptions.controller(),
  });
  if (preferredMode === 'simulation' && canSimulate || preferredMode === 'interaction' && hasJoints) void start(preferredMode);
  return {
    reset() { if (!disposed) stopPlayback(); },
    captureExportPose(changed) {
      const result = new Map();
      if (!simulation || !initialPose) return result;
      const authoredBodies = new Map(snapshot.bodies.map(body => [body.path, body]));
      const unit = new Vector3(1,1,1);
      for (const [path, actual] of bodyPose(simulation)) {
        const initial = initialPose.get(path), authored = authoredBodies.get(path);
        if (!initial || !authored || (initial.position.distanceToSquared(actual.position)<1e-14
            && 1-Math.abs(initial.rotation.dot(actual.rotation))<1e-14)) continue;
        if (changed) {
          result.set(path, {position:actual.position.toArray(), rotation:actual.rotation.toArray(), scale:authored.scale ?? [1,1,1]});
        } else {
          const rest = new Matrix4().compose(initial.position, initial.rotation, unit);
          const current = new Matrix4().compose(actual.position, actual.rotation, unit);
          result.set(path, rest.multiply(current.invert()));
        }
      }
      return result;
    },
    update(dt) { simulation?.update(dt);jointHelpers?.update();jointControls?.update();colliderOverlay?.update(); const visible=handle.helpers?.joints!==false;if(joints.checked!==visible)joints.checked=visible; },
    canInteract(path) { return !disposed && hasJoints && !!path && (overview.joints.includes(path) || overview.bodies.some(body=>path===body||path.startsWith(body+'/'))); },
    get interactionState() {
      if (disposed || !hasJoints) return null;
      return { active: interact.getAttribute('aria-pressed') === 'true', busy: interact.disabled };
    },
    toggleInteraction,
    async interact() { if (!disposed && !interact.disabled && !(simulationMode==='interaction'&&simulation?.isPlaying())) await start('interaction'); },
    get simulation() { return simulation; },
    dispose(remove = element => element.remove()) {
      disposed = true; stop(); snapshots.clear(); snapshot = null;
      pointerDrag.dispose(); xrDrag?.dispose();
      if (container.physicsOwner === owner) {
        for (const child of [...container.children]) remove(child);
        container.hidden = !container.childElementCount;
      }
    },
  };
}
