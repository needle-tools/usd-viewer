// Compile the same scene pass that will draw the frame. WebGPU pipelines depend
// on the color/depth attachments, MRT outputs and shader context of that pass.
export async function prepareScenePass(renderer, scene, camera, signal, {
  target, mrt = null, opaque = true, transparent = true, context = renderer.contextNode, root = scene,
}) {
  signal?.throwIfAborted();
  const previousTarget = renderer.getRenderTarget(), previousMRT = renderer.getMRT();
  const face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
  const previousOpaque = renderer.opaque, previousTransparent = renderer.transparent, previousContext = renderer.contextNode;
  try {
    renderer.setRenderTarget(target);
    renderer.setMRT(mrt);
    renderer.opaque = opaque;
    renderer.transparent = transparent;
    renderer.contextNode = context;
    await renderer.compileAsync(root, camera, scene, () => signal?.throwIfAborted());
  } finally {
    renderer.setRenderTarget(previousTarget, face, mip);
    renderer.setMRT(previousMRT);
    renderer.opaque = previousOpaque;
    renderer.transparent = previousTransparent;
    renderer.contextNode = previousContext;
  }
}
