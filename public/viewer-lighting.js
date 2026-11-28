import { PointLight } from 'three';
import { hasAuthoredUsdLights } from './usd/scene/index.js';
export { hasAuthoredUsdLights };

/** Viewport lighting lives outside the USD asset so it never enters an export. */
export function createViewerLighting({ scene, loadEnvironment, isCurrent = () => true }) {
  const defaults = new Map();
  let disposed = false;
  let cameraLight;
  function restore() {
    for (const [light, visible] of defaults) light.visible = visible;
    defaults.clear();
  }
  return {
    setCameraLight(enabled) {
      if (enabled && !cameraLight) {
        // Storm's camera light has constant intensity at the eye. Three's
        // Lambertian diffuse response includes a factor of 1 / π.
        cameraLight = new PointLight(0xffffff, Math.PI, 0, 0);
        scene.add(cameraLight);
      } else if (!enabled && cameraLight) {
        cameraLight.removeFromParent();
        cameraLight.dispose();
        cameraLight = undefined;
      }
    },
    updateCamera(camera) {
      if (cameraLight && camera) camera.getWorldPosition(cameraLight.position);
    },
    async apply({ root, stage, suppressEnvironment = false, explicitEnvironment = false }) {
      if (disposed || !isCurrent()) return;
      const authored = hasAuthoredUsdLights(root, stage);
      const hostAllowed = !suppressEnvironment && (!authored || explicitEnvironment);
      const authoredObjects = new Set(); root?.traverse(object => authoredObjects.add(object));
      restore();
      if (authored) scene.traverse(object => {
        if (object.isLight && object !== cameraLight && !authoredObjects.has(object)) { defaults.set(object, object.visible); object.visible = false; }
      });
      let dome = false;
      root?.traverse(object => { if (object.userData?.usdTypeName === 'DomeLight') dome = true; });
      if (dome) return;
      scene.environment = null;
      if (hostAllowed) {
        const texture = await loadEnvironment();
        if (!disposed && isCurrent()) scene.environment = texture;
      }
    },
    dispose() { disposed = true; this.setCameraLight(false); restore(); },
  };
}
