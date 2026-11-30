import { RenderTarget, DepthTexture, HalfFloatType, UnsignedByteType, RenderPipeline, NoBlending, NoToneMapping, Vector2, Color, REVISION } from 'three/webgpu';
import * as TSL from 'three/tsl';
import { ssgi } from 'three/addons/tsl/display/SSGINode.js';
import { traa as legacyTraa } from '../vendor/traa/TRAANode.js';
import { traa as runtimeTraa } from 'three/addons/tsl/display/TRAANode.js';
// Use patched Needle r185/r186 addons and r187's matching camera hooks.
// Earlier runtimes still require the bundled r185 border fix.
const needle185 = /^185\.2-alpha\.(\d+)$/.exec(REVISION);
const needle186 = /^186\.[12](?:-alpha\.\d+)?$/.test(REVISION);
const traa = Number.parseInt(REVISION, 10) >= 187 || needle186 || needle185 && Number(needle185[1]) >= 9 ? runtimeTraa : legacyTraa;
import { prepareScenePass } from './prepareScenePass.js';
import { createBloomPresentation } from './bloom.js';

// @hack 2026-11-30T22:48:25Z Use a WebGL blit for Beauty's float color buffer until Three supports HDR viewport copies on WebGL.
function createHdrViewportCopy(renderer, target) {
  const backend = renderer.backend;
  if (!backend?.isWebGLBackend) return null;
  const { gl, state } = backend;
  const framebuffer = gl.createFramebuffer();
  return {
    render(scene, camera) {
      const copy = backend.copyFramebufferToTexture;
      const ownCopy = Object.hasOwn(backend, 'copyFramebufferToTexture');
      backend.copyFramebufferToTexture = function (texture, context, rectangle) {
        if (context.renderTarget !== target || !texture.isFramebufferTexture)
          return copy.call(this, texture, context, rectangle);
        const previousRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
        const previousDraw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
        const { x, y, z: width, w: height } = rectangle;
        const bottom = target.height - y - height;
        try {
          state.bindFramebuffer(gl.READ_FRAMEBUFFER, previousDraw);
          state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
          gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, backend.get(texture).textureGPU, 0);
          gl.blitFramebuffer(x, bottom, x + width, bottom + height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        } finally {
          state.bindFramebuffer(gl.READ_FRAMEBUFFER, previousRead);
          state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, previousDraw);
        }
        if (texture.generateMipmaps) backend.textureUtils.generateMipmaps(texture);
      };
      try { renderer.render(scene, camera); }
      finally {
        if (ownCopy) backend.copyFramebufferToTexture = copy;
        else delete backend.copyFramebufferToTexture;
      }
    },
    dispose() { gl.deleteFramebuffer(framebuffer); },
  };
}

/** Surface GI is resolved before transparent objects. Volumes composite once over linear HDR color/depth. */
export function createBeauty({ renderer, scene, camera, settings, outputColorTransform = true }) {
  const pass = TSL.pass(scene, camera); pass.transparent = false;
  // Share one RGBA16F attachment between octahedral normals and XY velocity.
  // Four attachments stay within WebGPU's 32-byte/sample portable limit.
  const fold = xy => TSL.vec2(1).sub(xy.yx.abs()).mul(TSL.select(xy.greaterThanEqual(0), TSL.vec2(1), TSL.vec2(-1)));
  const encodeNormal = TSL.Fn(([normal]) => {
    const p = normal.xy.div(normal.abs().dot(TSL.vec3(1))).toVar();
    TSL.If(normal.z.lessThan(0), () => { p.assign(fold(p)); }); return p;
  });
  const decodeNormal = TSL.Fn(([encoded]) => {
    const n = TSL.vec3(encoded, TSL.float(1).sub(encoded.abs().dot(TSL.vec2(1)))).toVar();
    TSL.If(n.z.lessThan(0), () => { n.xy.assign(fold(n.xy)); }); return n.normalize();
  });
  pass.setMRT(TSL.mrt({ output: TSL.output, diffuseColor: TSL.diffuseColor, normalVelocity: TSL.vec4(TSL.velocity.xy, encodeNormal(TSL.normalView)), emissive: TSL.emissive }));
  const color = pass.getTextureNode('output'), diffuse = pass.getTextureNode('diffuseColor'), normalVelocity = pass.getTextureNode('normalVelocity'), depth = pass.getTextureNode('depth');
  diffuse.value.type = UnsignedByteType;
  const normal = uv => decodeNormal(normalVelocity.sample(uv).zw);
  const gi = ssgi(color, depth, TSL.sample(normal), camera);
  gi.sliceCount.value = 2; gi.stepCount.value = 8;
  const ao = gi.getAONode(), indirect = gi.getGINode();
  const projectionInverse = TSL.uniform(camera.projectionMatrixInverse);
  // Filter the noisy indirect signal before mixing it with sharp material and
  // lighting detail. Stop the filter across surfaces and the background.
  const filtered = TSL.Fn(() => {
    const uv = TSL.uv();
    const centerNormal = normal(uv).toVar();
    const center = TSL.getViewPosition(uv, depth.sample(uv).r, projectionInverse).toVar();
    const texel = TSL.vec2(1).div(depth.size());
    const tolerance = center.z.abs().mul(texel.y).max(1e-5);
    const signal = TSL.vec4(indirect.rgb, ao.r).toVar();
    const total = TSL.float(1).toVar();
    for (const [x, y] of [[-2,0], [2,0], [0,-2], [0,2]]) {
      const sample = uv.add(texel.mul(TSL.vec2(x,y))).toVar();
      const sampleDepth = depth.sample(sample).r.toVar();
      const position = TSL.getViewPosition(sample, sampleDepth, projectionInverse);
      const distance = center.sub(position).dot(centerNormal).abs();
      const surface = TSL.float(sampleDepth.lessThan(0.999999))
        .mul(centerNormal.dot(normal(sample)).max(0).pow(12));
      const weight = surface.mul(TSL.smoothstep(tolerance, tolerance.mul(3), distance).oneMinus()).mul(0.75).toVar();
      signal.addAssign(TSL.vec4(indirect.sample(sample).rgb, ao.sample(sample).r).mul(weight));
      total.addAssign(weight);
    }
    return signal.div(total);
  })().toVar();
  // Occlusion attenuates reflected light, never light emitted by the surface.
  const emission = pass.getTextureNode('emissive').rgb;
  const shaded = color.rgb.sub(emission).mul(filtered.a).add(emission).add(diffuse.rgb.mul(filtered.rgb));
  // Avoid r185's shared texture-sample initialization inside conditional branches.
  const backdrop = TSL.float(depth.greaterThanEqual(0.999999));
  const flatBackdrop = TSL.uniform(false);
  const coverage = color.a.mul(backdrop.mul(TSL.float(flatBackdrop)).oneMinus());
  const lit = TSL.vec4(TSL.mix(shaded, color.rgb, backdrop), coverage);
  const composite = TSL.rtt(lit, null, null, { type: HalfFloatType, depthBuffer: false });
  const temporal = traa(composite, depth, normalVelocity, camera);
  // Keep coverage through the resolve. The transmission pass sees opaque color.
  temporal._resolveMaterial.blending = NoBlending;
  // Resolve silhouettes and their background together. Selecting raw background
  // pixels with jittered depth after TRAA brings the moving pixel edge back.
  // The composite already excludes background from the GI calculation.
  const resolved = TSL.rtt(temporal, null, null, {type: HalfFloatType, depthBuffer: false});
  const target = new RenderTarget(1, 1, { type: HalfFloatType, depthTexture: new DepthTexture(1, 1) });
  const hdrViewportCopy = createHdrViewportCopy(renderer, target);
  const opaque = new RenderPipeline(renderer, TSL.vec4(resolved.rgb, TSL.select(flatBackdrop, 1, resolved.a))); opaque.outputColorTransform = false;
  // RenderPipeline has no public material accessor in r185. Its fullscreen copy
  // must preserve the opaque depth attachment for transparent depth tests.
  opaque._quadMesh.material.depthWrite = false; opaque._quadMesh.material.depthTest = false;
  // Include transparent surfaces/volumes in bloom, after their HDR composite.
  const presentation = createBloomPresentation(renderer, TSL.texture(target.texture), settings, {
    backdropCoverage: resolved.a.oneMinus(), outputColorTransform,
  });
  const size = new Vector2(), clear = new Color(), previousClear = new Color();
  const volumeDepth = TSL.texture(pass.renderTarget.depthTexture, TSL.screenUV).r, volumeColor = TSL.texture(resolved.renderTarget.texture, TSL.screenUV), volumes = new Map();
  function bindVolumeDepth() {
    const current = new Set();
    function bind(material) {
      if (!material?.isBoundedVolumeNodeMaterial) return;
      current.add(material); if (volumes.has(material)) return;
      volumes.set(material, {depth: material.opaqueDepthNode, color: material.opaqueColorNode}); material.opaqueDepthNode = volumeDepth; material.opaqueColorNode = volumeColor; material.needsUpdate = true;
    }
    scene.traverse(({material}) => {
      if (Array.isArray(material)) material.forEach(bind);
      else bind(material);
    });
    for (const [material, previous] of volumes) if (!current.has(material)) { restoreVolume(material, previous); volumes.delete(material); }
  }
  function restoreVolume(material, previous) {
    if (material.opaqueDepthNode !== volumeDepth) return;
    material.opaqueDepthNode = previous.depth; material.opaqueColorNode = previous.color; material.needsUpdate = true;
  }
  let disposed = false;
  let transparentContext, hostContext, hostContextVersion;
  function transparencyContext(context) {
    if (hostContext !== context || hostContextVersion !== context.version) {
      hostContext = context;
      hostContextVersion = context.version;
      transparentContext = TSL.context(context.value);
    }
    return transparentContext;
  }
  return {
    camera,
    async prepare(signal, root) {
      bindVolumeDepth();
      await prepareScenePass(renderer, scene, camera, signal, {
        root, target: pass.renderTarget, mrt: pass.getMRT(), opaque: pass.opaque, transparent: pass.transparent,
      });
      await prepareScenePass(renderer, scene, camera, signal, {
        root, target, opaque: false, context: transparencyContext(renderer.contextNode),
      });
    },
    // Native Hydra presentation retains scene-linear HDR and its depth AOV.
    // The host owns the display transform and selection/picking presentation.
    get depthTexture() { return target.depthTexture; },
    reset() { temporal._historyRenderTarget.setSize(1, 1); },
    setSettings: values => presentation.setSettings(values),
    render() {
      if (disposed) return;
      renderer.getDrawingBufferSize(size); target.setSize(size.x, size.y);
      // TRAA queries its RTT input extent before the lazy RTT draw on the first
      // frame. Supply real dimensions so that first frame can seed history.
      composite.setSize(size.x, size.y); resolved.setSize(size.x, size.y);
      bindVolumeDepth();
      const previous = { target: renderer.getRenderTarget(), mrt: renderer.getMRT(), opaque: renderer.opaque, transparent: renderer.transparent, autoClear: renderer.autoClear, toneMapping: renderer.toneMapping, context: renderer.contextNode, background: scene.background, backgroundNode: scene.backgroundNode, aspect: camera.aspect, view: camera.view, viewValues: camera.view && {...camera.view} };
      flatBackdrop.value = !scene.background && !scene.backgroundNode;
      try {
        if (flatBackdrop.value) {
          renderer.getClearColor(clear);
          if (!clear.equals(previousClear)) {
            temporal._historyRenderTarget.setSize(1, 1);
            previousClear.copy(clear);
          }
          scene.background = clear;
        }
        renderer.setRenderTarget(target); renderer.setMRT(null); renderer.autoClear = false;
        renderer.toneMapping = NoToneMapping;
        opaque.render();
        renderer.copyTextureToTexture(pass.renderTarget.depthTexture, target.depthTexture);
        renderer.toneMapping = previous.toneMapping;
        renderer.setRenderTarget(target); renderer.setMRT(null); renderer.autoClear = false;
        renderer.opaque = false; renderer.transparent = true; scene.background = null; scene.backgroundNode = null;
        // This pass samples its own framebuffer for refraction. Give its shader
        // bindings a separate context from direct rendering and other cameras.
        renderer.contextNode = transparencyContext(previous.context);
        if (hdrViewportCopy) hdrViewportCopy.render(scene, camera);
        else renderer.render(scene, camera);
        renderer.contextNode = previous.context;
        renderer.opaque = previous.opaque; renderer.transparent = previous.transparent;
        renderer.setRenderTarget(previous.target); renderer.autoClear = previous.autoClear;
        presentation.render(flatBackdrop.value ? clear : null);
      } finally {
        renderer.setRenderTarget(previous.target); renderer.setMRT(previous.mrt);
        renderer.contextNode = previous.context;
        renderer.opaque = previous.opaque; renderer.transparent = previous.transparent; renderer.autoClear = previous.autoClear;
        renderer.toneMapping = previous.toneMapping; scene.background = previous.background; scene.backgroundNode = previous.backgroundNode;
        // TRAA.setViewOffset changes PerspectiveCamera.aspect, even during its
        // first 1×1 frame. Do not leak jitter/temporary target sizes into picking,
        // framing, the host camera or a subsequent renderer mode.
        camera.aspect = previous.aspect;
        camera.view = previous.view;
        if (camera.view) Object.assign(camera.view, previous.viewValues);
        camera.updateProjectionMatrix();
      }
    },
    dispose() {
      if (disposed) return; disposed = true;
      hdrViewportCopy?.dispose();
      for (const [material, previous] of volumes) restoreVolume(material, previous); volumes.clear();
      opaque.dispose(); presentation.dispose(); temporal.dispose(); gi.dispose();
      for (const node of [composite, resolved]) { node.renderTarget.dispose(); node._quadMesh.material.dispose(); }
      target.dispose(); pass.dispose();
    },
  };
}
