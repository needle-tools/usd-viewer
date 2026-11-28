import { Matrix4, MathUtils } from 'three';

// Like usdview's Fit policy, expand only the dimension outside the centered
// filmback. The render camera fills the viewport and the mask dims its overscan.
export function createCameraFraming(viewport) {
  const mask = document.createElement('div');
  mask.className = 'usd-camera-mask';
  mask.hidden = true;
  mask.setAttribute('aria-hidden', 'true');
  const gate = document.createElement('div');
  mask.append(gate);
  viewport.append(mask);

  const lastProjection = new Matrix4();
  let source, fitted, updateProjection, viewportAspect, scaleX, scaleY;
  let builtScaleX, builtScaleY, initialized = false;

  function measure() {
    viewportAspect = Math.max(1, viewport.clientWidth) / Math.max(1, viewport.clientHeight);
    update();
  }
  const resize = new ResizeObserver(measure);
  resize.observe(viewport);

  function update() {
    if (!source) return;
    source.updateWorldMatrix(true, false);
    if (!initialized || !fitted.matrix.equals(source.matrixWorld)) {
      fitted.matrix.copy(source.matrixWorld);
      fitted.matrix.decompose(fitted.position, fitted.quaternion, fitted.scale);
      fitted.updateMatrixWorld(true);
    }
    fitted.layers.mask = source.layers.mask;

    const filmback = source.userData.usdFilmbackAspect;
    scaleX = Math.min(1, filmback / viewportAspect);
    scaleY = Math.min(1, viewportAspect / filmback);
    const resized = scaleX !== builtScaleX || scaleY !== builtScaleY;
    if (resized) {
      gate.style.width = `${100 * scaleX}%`;
      gate.style.height = `${100 * scaleY}%`;
      mask.hidden = scaleX === 1 && scaleY === 1;
    }
    if (!initialized || resized || !lastProjection.equals(source.projectionMatrix)) {
      lastProjection.copy(source.projectionMatrix);
      builtScaleX = scaleX;
      builtScaleY = scaleY;
      fitted.updateProjectionMatrix();
    }
    initialized = true;
  }

  function select(camera) {
    if (source === camera) return fitted;
    if (fitted) fitted.updateProjectionMatrix = updateProjection;
    source = camera;
    initialized = false;
    builtScaleX = builtScaleY = undefined;
    if (!source) {
      mask.hidden = true;
      fitted = undefined;
      return;
    }
    fitted = source.clone(false);
    fitted.matrixAutoUpdate = false;
    updateProjection = fitted.updateProjectionMatrix;
    fitted.updateProjectionMatrix = () => {
      fitted.near = source.near;
      fitted.far = source.far;
      if (fitted.isPerspectiveCamera) {
        fitted.aspect = viewportAspect;
        fitted.fov = MathUtils.radToDeg(2 * Math.atan(1 / (source.projectionMatrix.elements[5] * scaleY)));
        fitted.zoom = 1;
        fitted.view = null;
        fitted.filmOffset = 0;
      } else {
        const x = (source.left + source.right) / 2;
        const y = (source.bottom + source.top) / 2;
        const halfWidth = (source.right - source.left) / (2 * scaleX);
        const halfHeight = (source.top - source.bottom) / (2 * scaleY);
        fitted.left = x - halfWidth;
        fitted.right = x + halfWidth;
        fitted.bottom = y - halfHeight;
        fitted.top = y + halfHeight;
      }
      // Keep the renderer's depth convention. Copy the authored x/y rows,
      // including lens shift, then scale clip space to fit the filmback.
      updateProjection.call(fitted);
      const authored = source.projectionMatrix.elements;
      const projection = fitted.projectionMatrix.elements;
      for (let i = 0; i < 16; i += 4) {
        projection[i] = authored[i] * scaleX;
        projection[i + 1] = authored[i + 1] * scaleY;
      }
      fitted.projectionMatrixInverse.copy(fitted.projectionMatrix).invert();
    };
    measure();
    return fitted;
  }

  return { select, update, dispose() { resize.disconnect(); mask.remove(); } };
}
