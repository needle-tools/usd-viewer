import { mountStagePanel } from './usd/viewer/inspect.js';
import {mountAssetInfo} from './viewer-asset-info.js';
import {createCameraFraming} from './viewer-camera-framing.js';
import {stageCameras} from './usd/scene/index.js';
export async function mountUsdSuite(options) {
  const context = window.needleEngineContext;
  const originalCamera = context?.mainCamera;
  const needleControls = new Map();
  const framing = createCameraFraming(options.viewport);
  let authoredCamera;
  let info;
  context?.scene.traverse(object => {
    for (const component of object.userData.components || []) {
      const controls = component.controls;
      if (controls?.object?.isCamera) needleControls.set(controls, controls.enabled);
    }
  });
  function setCamera(camera) {
    authoredCamera = camera === options.camera ? undefined : camera;
    window.usdRenderCamera = authoredCamera;
    window.usdViewportCamera = framing.select(authoredCamera);
    if (context) context.mainCamera = window.usdViewportCamera || originalCamera;
    for (const [controls, enabled] of needleControls) controls.enabled = authoredCamera ? false : enabled;
  }
  const panel = await mountStagePanel({ ...options, onStage(stageInfo) {
    options.onStage?.(stageInfo); if(stageInfo)void info?.refresh();
  }, onVariantChange(path, setName, value) {
    const url = new URL(location.href); url.searchParams.set('stageVariant', [path, setName, value].join('|')); history.replaceState(history.state, '', url);
  }, setCamera }).catch(error => { setCamera(options.camera); framing.dispose(); throw error; });
  function updateCamera() {
    if (authoredCamera && !authoredCamera.parent) {
      const replacement = stageCameras(options.scene).find(camera => camera.userData.usdPath === authoredCamera.userData.usdPath);
      if (replacement) setCamera(replacement);
      else panel.useFreeCamera();
    }
    framing.update();
    options.onCameraFrame?.(window.usdViewportCamera || context?.mainCamera || options.camera);
  }
  panel.updateCamera = updateCamera;
  context?.pre_render_callbacks.push(updateCamera);
  info = options.containers?.properties
    ? mountAssetInfo(options.containers.properties, options.sourceUrl, options) : null;
  panel.refreshInfoFiles=()=>info?.refreshFiles();
  const dispose = panel.dispose;
  panel.dispose = remove => {
    const index = context?.pre_render_callbacks.indexOf(updateCamera);
    if (index >= 0) context.pre_render_callbacks.splice(index, 1);
    info?.dispose(remove);
    dispose(remove);
    framing.dispose();
  };
  return panel;
}
