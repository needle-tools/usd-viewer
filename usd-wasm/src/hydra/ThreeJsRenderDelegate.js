import * as THREE from 'three';
import { fetchAsset } from '../assetFetch.js';
import { packSparkSphericalHarmonics } from './sparkSphericalHarmonics.js';
import { HydraStroke } from './HydraStroke.js';
import { HydraNurbsPatch } from './HydraNurbsPatch.js';
import { mdlToPreview } from './mdlPreview.js';
import { configurePreviewPrimvars, installPreviewPrimvarShader, preparePreviewPrimvars, getInstancePrimvar, updateInstancePrimvars, configureMaterialXPrimvars, prepareMaterialXPrimvars, prepareUvSets } from './materialPrimvars.js';
import { alphaMaskImage, remapNormalTextureSamples, remapTextureSamples, padImageWithBlackBorder } from './textureChannels.js';
import { createEncodedPng, decodeEncodedTexture, getEncodedImage } from './encodedTexture.js';
import { textureFileType, imageEncoding, stripImageColorMetadata, flipRows } from './textureFileType.js';
import { resolveColorSpace, colorToLinearRec709, convertTextureColorSpace } from './colorSpaces.js';
import { Ktx2Textures } from './ktx2Textures.js';
import { prepareWebGlAreaLights } from './areaLightSupport.js';
import { createDomeTexture, updateDomeEnvironment, removeDomeEnvironment } from './domeEnvironment.js';
import { VdbVolumeRprim } from './vdbVolumeRprim.js';
import { hasMaterialXVolume } from './materialxVolumeSupport.js';
import { materialXDefinitionsFor } from './materialxDefinitions.js';
import { portableMaterialXNames } from './materialxNames.js';
import { materialXUniformUpdates } from './materialxUniforms.js';
import {isUdimPath, udimPath, matchUdimTiles, udimLayout, udimAtlas} from './udim.js';
import {createExrTextureDecoder} from './exrTextureDecoder.js';
import {adobeSurface} from './adobeSurface.js';
import { readPreviewNetwork } from './previewNetwork.js';
import { lightIntensity } from './lightIntensity.js';
import { helperKinds, viewportHelpers, scenePrimitiveHelper, disposeHelper } from './primitiveHelpers.js';

const {
  TextureLoader,
  BufferGeometry,
  Box3,
  Sphere,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  FrontSide,
  BackSide,
  DoubleSide,
  Color,
  Mesh,
  Points,
  PointsMaterial,
  InstancedMesh,
  Matrix4,
  BufferAttribute,
  Float32BufferAttribute,
  WireframeGeometry,
  LineSegments,
  LineBasicMaterial,
  SRGBColorSpace,
  RGBAFormat,
  RepeatWrapping,
  ClampToEdgeWrapping,
  LinearSRGBColorSpace,
  Vector2,
  DirectionalLight,
  OrthographicCamera,
  PerspectiveCamera,
  PointLight,
  RectAreaLight,
  SpotLight,
  MathUtils,
  Group,
} = THREE;

const materialXTerminals = new WeakMap();
const previewDisplacementKeys = new WeakMap();

const debugTextures = false;
const debugMaterials = false;
const warnedMessages = new Set();
const materialXCacheScopes = new WeakMap();
let nextMaterialXCacheScope = 1;
const materialXCacheScope = owner => { if (!materialXCacheScopes.has(owner)) materialXCacheScopes.set(owner, nextMaterialXCacheScope++); return materialXCacheScopes.get(owner); };
const warnOnce = message => { if (!warnedMessages.has(message)) { warnedMessages.add(message); console.warn(message); } };
const debugMeshes = false;
const debugPrims = false;
const disableTextures = false;
const disableMaterials = false;

let materialXModulePromise = null;
let sparkModulePromise = null;
let mikkTSpaceTangentsPromise = null;
const generatedTangentStates = new WeakMap();
const sparkRendererRecords = new WeakMap();
const volumeProxyShadowStates = new WeakMap();

function surfaceShadowCasting(mesh) {
  return volumeProxyShadowStates.has(mesh) ? volumeProxyShadowStates.get(mesh) : mesh.castShadow;
}

function prepareVolumeProxyShadows(mesh) {
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  if (materials.length && materials.every(material => material?.isBoundedVolumeNodeMaterial)) {
    if (!volumeProxyShadowStates.has(mesh)) volumeProxyShadowStates.set(mesh, mesh.castShadow);
    // The box bounds the integration domain; it is not an opaque occluder.
    // Extinction along light rays is evaluated by the volume material itself.
    mesh.castShadow = false;
  } else if (volumeProxyShadowStates.has(mesh)) {
    mesh.castShadow = volumeProxyShadowStates.get(mesh);
    volumeProxyShadowStates.delete(mesh);
  }
}

function hydraTimingEnabled() {
  if (typeof location === "undefined") return false;
  const params = new URLSearchParams(location.search);
  return params.get("hydraTiming") === "1" || params.get("hydraProfile") === "1";
}

function timeHydraUpdate(label, callback) {
  if (!hydraTimingEnabled()) return callback();
  console.time(label);
  try {
    return callback();
  }
  finally {
    console.timeEnd(label);
  }
}

async function getMaterialXModule() {
  materialXModulePromise ??= import('@needle-tools/materialx').then(module => ({
    MaterialX: module.Experimental_API,
    MaterialXMaterial: module.MaterialXMaterial,
    MaterialXEnvironment: module.MaterialXEnvironment,
  }));
  return materialXModulePromise;
}

async function getSparkModule() {
  sparkModulePromise ??= import('@sparkjsdev/spark');
  return sparkModulePromise;
}

function disposeTexture(texture, disposed = new Set()) {
  if (!texture || disposed.has(texture) || typeof texture.dispose !== 'function') return;
  disposed.add(texture);
  texture.dispose();
}

function disposeMaterialResources(material, disposedMaterials = new Set(), disposedTextures = new Set()) {
  if (!material) return;
  if (Array.isArray(material)) {
    for (const entry of material) disposeMaterialResources(entry, disposedMaterials, disposedTextures);
    return;
  }
  if (disposedMaterials.has(material)) return;
  disposedMaterials.add(material);

  for (const value of Object.values(material)) {
    if (value && typeof value === 'object' && value.isTexture) {
      disposeTexture(value, disposedTextures);
    }
  }

  if (material !== defaultMaterial && typeof material.dispose === 'function') {
    material.dispose();
  }
}

function disposeObjectResources(object) {
  if (!object) return;
  object.traverse?.((entry) => {
    entry.geometry?.dispose?.();
    disposeMaterialResources(entry.material);
  });
  object.parent?.remove(object);
}

async function getMikkTSpaceTangents() {
  mikkTSpaceTangentsPromise ??= Promise.all([
    import('three/addons/utils/BufferGeometryUtils.js'),
    import('three/addons/libs/mikktspace.module.js'),
  ]).then(async ([utils, MikkTSpace]) => {
    await MikkTSpace.ready;
    return { computeMikkTSpaceTangents: utils.computeMikkTSpaceTangents, MikkTSpace };
  });
  return mikkTSpaceTangentsPromise;
}

/**
 * Sets a geometry attribute from new values. An attribute with the same layout is updated in
 * place: the renderer frees only the attributes a geometry holds when it is disposed, so a
 * replaced attribute would keep its GPU buffer for the session, and aliases of it (such as
 * `uv1` for `uv`) would keep the old data. `copy` copies the values into a Float32Array (as
 * Float32BufferAttribute does); otherwise the typed array is used as given.
 */
function setGeometryAttribute(geometry, name, values, itemSize, copy = true) {
  const existing = geometry.getAttribute(name);
  if (existing && !existing.isInterleavedBufferAttribute && existing.itemSize === itemSize
    && existing.array.length === values.length
    && (copy ? existing.array instanceof Float32Array : existing.array.constructor === values.constructor)) {
    if (copy) existing.array.set(values);
    else existing.array = values;
    existing.needsUpdate = true;
    return existing;
  }
  const attribute = copy ? new Float32BufferAttribute(values, itemSize) : new BufferAttribute(values, itemSize);
  geometry.setAttribute(name, attribute);
  return attribute;
}

// Keep a JS-owned snapshot: the incoming view points into reusable WASM memory.
function copyFloatSample(previous, sample) {
  if (previous?.length !== sample.length) return Float32Array.from(sample);
  previous.set(sample);
  return previous;
}

function updateMeshBounds(geometry, positions) {
  if (geometry.morphAttributes.position?.length) {
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return;
  }

  // Hydra publishes finite packed xyz triples. Reuse the box for the sphere
  // center and read the array directly instead of rescanning BufferAttributes.
  const box = geometry.boundingBox ??= new Box3();
  const sphere = geometry.boundingSphere ??= new Sphere();
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  box.min.set(minX, minY, minZ);
  box.max.set(maxX, maxY, maxZ);
  const {x, y, z} = box.getCenter(sphere.center);
  let maxDistanceSquared = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const dx = positions[i] - x;
    const dy = positions[i + 1] - y;
    const dz = positions[i + 2] - z;
    maxDistanceSquared = Math.max(maxDistanceSquared, dx * dx + dy * dy + dz * dz);
  }
  sphere.radius = Math.sqrt(maxDistanceSquared);
}

/**
 * Rendering samples through `texture.matrix` (UsdTransform2d rotates after scaling, which
 * three's offset/repeat/rotation cannot express). GLTFExporter writes KHR_texture_transform
 * from offset/repeat/rotation instead, so set those to the glTF transform with the same
 * result. glTF also scales before rotating; its UVs start at the top, and the exporter flips
 * a flipY texture's image, which keeps three's UVs, so only unflipped images need the V flip.
 */
function setGltfTextureTransform(texture, matrix) {
  const m = matrix.clone();
  if (!texture.flipY && !texture.isCompressedTexture) {
    const flip = new THREE.Matrix3().set(1, 0, 0, 0, -1, 1, 0, 0, 1);
    m.premultiply(flip).multiply(flip);
  }
  const [a, c, , b, d, , tx, ty] = m.elements;
  const rotation = Math.atan2(-c, a);
  const sin = Math.sin(rotation), cos = Math.cos(rotation);
  texture.offset.set(tx, ty);
  texture.repeat.set(Math.hypot(a, c), b * sin + d * cos);
  texture.rotation = rotation;
  texture.center.set(0, 0);
}

function orthogonalTangent(normal, index, values) {
  const x = normal.getX(index), y = normal.getY(index), z = normal.getZ(index);
  const useY = Math.abs(y) < 0.9 * Math.hypot(x, y, z);
  const tx = useY ? z : 0, ty = useY ? 0 : -z, tz = useY ? -x : y;
  const length = Math.hypot(tx, ty, tz);
  const valid = length > 0 && Number.isFinite(length);
  values[index * 4] = valid ? tx / length : 1;
  values[index * 4 + 1] = valid ? ty / length : 0;
  values[index * 4 + 2] = valid ? tz / length : 0;
  values[index * 4 + 3] = 1;
}

/**
 * MikkTSpace tangents in the authored USD texture-coordinate frame.
 * MikkTSpace sets aside triangles with two identical corners (position, normal and uv) and
 * welds identical corners, which is quadratic in the number of identical corners. Refined
 * subdivision surfaces collapse many such triangles onto single points (thousands of
 * identical corners on OpenChessSet at refine level 2, minutes of main-thread time), so they
 * are removed before the call. The remaining triangles get the same tangents; the removed
 * ones have no area and receive a tangent orthogonal to their normal.
 */
function computeTangentsSkippingDegenerate(geometry, computeMikkTSpaceTangents, MikkTSpace) {
  const position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal'), uv = geometry.getAttribute('uv');
  if (geometry.index || position.count % 3) {
    computeMikkTSpaceTangents(geometry, MikkTSpace, false);
    return;
  }
  const read = attribute => {
    if (!attribute.normalized && !attribute.isInterleavedBufferAttribute && attribute.array instanceof Float32Array) return attribute.array;
    const values = new Float32Array(attribute.count * attribute.itemSize);
    for (let i = 0, j = 0; i < attribute.count; i++) {
      values[j++] = attribute.getX(i); values[j++] = attribute.getY(i);
      if (attribute.itemSize > 2) values[j++] = attribute.getZ(i);
    }
    return values;
  };
  const p = read(position), n = read(normal), t = read(uv);
  const same = (a, b) => p[a * 3] === p[b * 3] && p[a * 3 + 1] === p[b * 3 + 1] && p[a * 3 + 2] === p[b * 3 + 2]
    && n[a * 3] === n[b * 3] && n[a * 3 + 1] === n[b * 3 + 1] && n[a * 3 + 2] === n[b * 3 + 2]
    && t[a * 2] === t[b * 2] && t[a * 2 + 1] === t[b * 2 + 1];
  const triangles = position.count / 3;
  const kept = new Uint8Array(triangles);
  let keptCount = 0;
  for (let i = 0; i < triangles; i++) {
    const a = i * 3;
    if (!same(a, a + 1) && !same(a, a + 2) && !same(a + 1, a + 2)) { kept[i] = 1; keptCount++; }
  }
  const values = new Float32Array(position.count * 4);
  if (keptCount) {
    const all = keptCount === triangles;
    const pick = (source, size) => {
      if (all) return source;
      const out = new Float32Array(keptCount * 3 * size);
      for (let i = 0, o = 0; i < triangles; i++) {
        if (!kept[i]) continue;
        out.set(source.subarray(i * 3 * size, (i + 1) * 3 * size), o); o += 3 * size;
      }
      return out;
    };
    const generated = MikkTSpace.generateTangents(pick(p, 3), pick(n, 3), pick(t, 2));
    for (let i = 0, o = 0; i < triangles; i++) {
      if (!kept[i]) continue;
      values.set(generated.subarray(o, o + 12), i * 12); o += 12;
    }
  }
  for (let i = 0; i < triangles; i++) {
    if (!kept[i]) for (let c = i * 3; c < i * 3 + 3; c++) orthogonalTangent(normal, c, values);
  }
  geometry.setAttribute('tangent', new Float32BufferAttribute(values, 4));
}

function ensureMaterialXGeometryTangents(geometry) {
  let state = generatedTangentStates.get(geometry);
  if (!state) {
    state = { requested: false, promise: null };
    generatedTangentStates.set(geometry, state);
  }
  state.requested = true;
  if (state.promise) return state.promise;

  state.promise = (async () => {
    const { computeMikkTSpaceTangents, MikkTSpace } = await getMikkTSpaceTangents();
    let generated = false;
    do {
      state.requested = false;
      const position = geometry.getAttribute('position');
      const normal = geometry.getAttribute('normal');
      const uv = geometry.getAttribute('uv');
      const tangent = geometry.getAttribute('tangent');
      if (!position || !normal || normal.count !== position.count) {
        continue;
      }
      if (tangent?.count === position.count) {
        generated = true;
        continue;
      }

      if (uv) {
        if (uv.count !== position.count) continue;
        computeTangentsSkippingDegenerate(geometry, computeMikkTSpaceTangents, MikkTSpace);
      } else {
        // MaterialX standard_surface consumes a basis even without textures.
        // With no UV parameterization, choose a deterministic orthogonal tangent
        // instead of letting the missing attribute produce a zero/NaN basis.
        // UV-bearing geometry still uses MikkTSpace; authored tangents win above.
        const values = new Float32Array(position.count * 4);
        for (let i = 0; i < position.count; i++) orthogonalTangent(normal, i, values);
        geometry.setAttribute('tangent', new Float32BufferAttribute(values, 4));
      }
      const generatedTangents = geometry.getAttribute('tangent');
      if (generatedTangents?.count === position.count) {
        generatedTangents.needsUpdate = true;
        geometry.userData.usdHydraGeneratedTangents = true;
        generated = true;
      }
    } while (state.requested);
    return generated;
  })().catch(error => {
    console.warn('[MaterialX] Failed to generate MikkTSpace tangents for Hydra geometry.', error);
    return false;
  }).finally(() => {
    state.promise = null;
  });
  return state.promise;
}

function prepareMaterialXMaterialForGeometry(material, geometry) {
  if (!material || !geometry) return null;
  const isShaderMaterial = material.isMaterialXMaterial || material.constructor?.name === 'MaterialXMaterial';
  if (isShaderMaterial) {
    // Hydra readiness includes tangent generation, so skip lazy generation in the shader material.
    material.generateTangents = false;
  }
  if (!material.userData.usdMaterialXRequiresTangents && !(isShaderMaterial && material._needsTangents)) return null;
  const tangent = geometry.getAttribute('tangent');
  if (tangent && tangent.count === geometry.getAttribute('position')?.count) return null;
  return ensureMaterialXGeometryTangents(geometry).then(generated => {
    if (generated) material.needsUpdate = true;
  });
}

function isFiniteArray(values, dimension = 3) {
  if (!values || values.length === 0 || values.length % dimension !== 0) return false;
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i])) return false;
  }
  return true;
}

function copyIndexArray(indices) {
  if (!indices || !Number.isInteger(indices.length)) return null;
  const values = new Uint32Array(indices.length);
  for (let i = 0; i < indices.length; i++) {
    const index = indices[i];
    if (!Number.isInteger(index) || index < 0) return null;
    values[i] = index;
  }
  return values;
}

function cullStyleToThreeSide(doubleSided, cullStyle) {
  switch (cullStyle) {
    case "nothing":
      return DoubleSide;
    case "back":
      return FrontSide;
    case "front":
      return BackSide;
    case "frontUnlessDoubleSided":
      return doubleSided ? DoubleSide : BackSide;
    case "backUnlessDoubleSided":
    case "dontCare":
    default:
      return doubleSided ? DoubleSide : FrontSide;
  }
}

function primNameFromPath(id, fallback) {
  const path = String(id || "");
  const slash = path.lastIndexOf("/");
  return slash >= 0 ? path.substring(slash + 1) || fallback : path || fallback;
}

function applyHydraTransform(object, matrix) {
  if (!object || !matrix || matrix.length < 16) return;
  object.matrix.set(...Array.from(matrix).slice(0, 16));
  object.matrix.transpose();
  object.matrix.decompose(object.position, object.quaternion, object.scale);
  object.matrixAutoUpdate = true;
}

const defaultScenePrimitiveLightIntensityScale = 0.01;
const lightSprimTypeIds = new Set([
  "domeLight",
  "cylinderLight",
  "diskLight",
  "distantLight",
  "light",
  "rectLight",
  "simpleLight",
  "sphereLight",
]);

const usdLightTypeNames = {
  domeLight: "DomeLight",
  cylinderLight: "CylinderLight",
  diskLight: "DiskLight",
  distantLight: "DistantLight",
  light: "LightAPI",
  rectLight: "RectLight",
  simpleLight: "SimpleLight",
  sphereLight: "SphereLight",
};

class TextureRegistry {
  /** 
   * @param {import('..').threeJsRenderDelegateConfig} config
   */
  constructor(config) {
    this.config = config;
    this.allPaths = config.paths;
    this.textures = [];
    this.loadedTextures = new Set();
    this.exportRecipes = new WeakMap();
    this.objectUrls = new Set();
    this.bitmaps = new Set();
    this.atlasTextures = config.webGpuSupport?.createAtlasTextures?.(Boolean(config.renderer?.backend?.isWebGPUBackend));
    this.materialXDefinitionCache = new Map();
    this.disposed = false;
    this.loader = new TextureLoader();
    this.textureDecoders = new Map();
    this.httpAbort = new AbortController();
    this.driverFileQueue = Promise.resolve();
    this.ktx2Textures = null;
    this.udimTiles = new Map();
    this.derivedTextureImages = new WeakMap();

  }

  normalizeResourcePath(resourcePath) {
    const rawPath = String(resourcePath ?? "").replace(/\\/g, "/");
    const isUrl = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(rawPath);
    if (isUrl) {
      return rawPath;
    }

    const preserveLeadingSlash = rawPath.startsWith("/");
    const path = rawPath
      .replace(/^\/+/, preserveLeadingSlash ? "/" : "")
      .replace(/^(?:\.\/)+/, "")
      .replace(/\/\.\//g, "/");
    const parts = [];
    for (const part of path.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") {
        parts.pop();
        continue;
      }
      parts.push(part);
    }
    return (preserveLeadingSlash ? "/" : "") + parts.join("/");
  }

  materialResourcePathCandidates(resourcePath) {
    const rawPath = String(resourcePath ?? "").replace(/\\/g, "/");
    const normalized = this.normalizeResourcePath(rawPath);
    const withoutLeadingSlash = normalized.replace(/^\/+/, "");
    const candidates = new Set([
      rawPath,
      normalized,
      withoutLeadingSlash,
      withoutLeadingSlash.replace(/^(?:\.\/)+/, ""),
      withoutLeadingSlash.replace(/^(?:\.\.\/)+/, ""),
    ]);

    const pathParts = withoutLeadingSlash.split("/").filter(Boolean);
    const texturesIndex = pathParts.lastIndexOf("textures");
    if (texturesIndex >= 0) {
      candidates.add(pathParts.slice(texturesIndex).join("/"));
    }

    return [...candidates].filter(Boolean);
  }

  getResourceExtension(resourcePath) {
    const path = String(resourcePath ?? "").toLowerCase();
    const extensionMatches = [...path.matchAll(/\.([a-z0-9]+)(?=\]|$|[?#])/g)];
    return extensionMatches.length ? extensionMatches[extensionMatches.length - 1][1] : "";
  }

  async readResourceText(resourcePath) {
    const candidates = this.materialResourcePathCandidates(resourcePath)
      .flatMap(candidate => candidate.startsWith("/") ? [candidate] : [candidate, `/${candidate}`]);
    for (const candidate of candidates) {
      const file = this.readResolvedResource(candidate);
      if (file) return new TextDecoder().decode(file);
    }

    for (const candidate of candidates) {
      const file = await new Promise(resolve => {
        try {
          // getFile lends a native byte view only for the callback's duration.
          Promise.resolve(this.config.driver().getFile(candidate, file => resolve(file?.slice()))).catch(() => resolve(null));
        } catch {
          resolve(null);
        }
      });
      if (file) return new TextDecoder().decode(file);
    }

    return "";
  }

  async materialXDefinitionsFor(nodeDefNames) {
    const missing = new Set(nodeDefNames);
    if (!missing.size || typeof DOMParser === "undefined" || typeof XMLSerializer === "undefined") {
      return "";
    }

    const serializer = new XMLSerializer();
    const definitions = [];
    const knownPaths = Array.isArray(this.allPaths) ? this.allPaths : [];
    for (const path of knownPaths) {
      if (this.getResourceExtension(path) !== "mtlx") continue;

      let xml = this.materialXDefinitionCache.get(path);
      if (xml === undefined) {
        xml = await this.readResourceText(path).catch(() => "");
        this.materialXDefinitionCache.set(path, xml || "");
      }
      if (!xml) continue;

      const doc = new DOMParser().parseFromString(xml, "application/xml");
      const root = doc.documentElement;
      if (!root || root.nodeName.toLowerCase() === "parsererror") continue;

      const topLevelElements = [...root.children];
      for (const nodeDef of topLevelElements.filter(element => element.localName === "nodedef" && element.hasAttribute("name"))) {
        const name = nodeDef.getAttribute("name");
        if (missing.has(name)) definitions.push(serializer.serializeToString(nodeDef));
      }

      for (const nodeGraph of topLevelElements.filter(element => element.localName === "nodegraph" && element.hasAttribute("nodedef"))) {
        if (missing.has(nodeGraph.getAttribute("nodedef"))) {
          definitions.push(serializer.serializeToString(nodeGraph));
        }
      }
    }

    return [...new Set(definitions)].join("\n");
  }

  readResolvedResource(resourcePath) {
    if (!resourcePath || typeof this.config.USD?.ReadFile !== "function") {
      return null;
    }

    const path = String(resourcePath);
    const candidates = path.startsWith("/")
      ? [path]
      : this.materialResourcePathCandidates(path)
        .flatMap(candidate => candidate.startsWith("/") ? [candidate] : [candidate, `/${candidate}`]);

    for (const candidate of candidates) {
      try {
        const file = this.config.USD.ReadFile(candidate);
        if (file?.byteLength) return file;
      }
      catch {
      }
    }

    return null;
  }

  resolveHttpResourceUrl(resourcePath) {
    // Package members need the native archive reader, not an image URL.
    if (!resourcePath || resourcePath.includes('[')) return "";
    try {
      const resolved = this.config.driver?.()?.resolveAssetUrl?.(resourcePath);
      if (typeof resolved === "string" && /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(resolved)) {
        return resolved;
      }
    } catch { }

    // Compatibility with runtimes that predate resolver-owned HTTP scopes.
    const rootFile = this.config.rootFile;
    if (!rootFile || !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(rootFile)) {
      return "";
    }
    if (!resourcePath?.startsWith("/tmp/1/")) {
      return "";
    }

    const baseTempDir = "/tmp/1/1/1/1/1/1/";
    const targetParts = resourcePath.split("/").filter(Boolean);
    const baseParts = baseTempDir.split("/").filter(Boolean);
    let common = 0;
    while (
      common < targetParts.length &&
      common < baseParts.length &&
      targetParts[common] === baseParts[common]
    ) {
      common++;
    }

    const relativeParts = [
      ...baseParts.slice(common).map(() => ".."),
      ...targetParts.slice(common),
    ];
    if (!relativeParts.length) {
      return "";
    }

    return new URL(relativeParts.join("/"), rootFile).href;
  }

  resolveResourcePath(resourcePath) {
    const candidates = this.materialResourcePathCandidates(resourcePath);
    if (!candidates.length) return "";

    const knownPaths = Array.isArray(this.allPaths) ? this.allPaths : [];
    for (const candidate of candidates) {
      const candidateWithoutRoot = candidate.replace(/^needle\//, "");
      for (const knownPath of knownPaths) {
        const known = this.normalizeResourcePath(knownPath);
        const knownWithoutRoot = known.replace(/^needle\//, "");
        if (
          known === candidate ||
          knownWithoutRoot === candidate ||
          knownWithoutRoot === candidateWithoutRoot ||
          knownWithoutRoot.endsWith("/" + candidateWithoutRoot)
        ) {
          return known;
        }
      }
    }

    return candidates[0];
  }

  getTextureDecoder(filetype) {
    let pending = this.textureDecoders.get(filetype);
    if (!pending) {
      // Keep uncommon decoders and their compression dependencies off the
      // normal PNG/JPEG startup path; concurrent textures share one loader.
      if (filetype === 'image/tga') {
        pending = import('three/addons/loaders/TGALoader.js').then(({ TGALoader }) => new TGALoader());
      } else if (filetype === 'image/x-exr') {
        pending = import('three/addons/loaders/EXRLoader.js').then(({ EXRLoader }) => new EXRLoader());
      } else if (filetype === 'image/vnd.radiance') {
        pending = import('three/addons/loaders/RGBELoader.js').then(({ RGBELoader }) => new RGBELoader());
      }
      if (pending) this.textureDecoders.set(filetype, pending);
    }
    return pending;
  }

  getTexture(resourcePath, readable = false, allowEncoded = false, compression) {
    resourcePath = this.resolveResourcePath(resourcePath);
    if (isUdimPath(resourcePath)) return this.getUdimTexture(resourcePath, readable);
    // Known uploaded files can be stored as MEMFS paths without a leading slash.
    // Texture identities must be absolute so a host can relativize them against
    // the stage root, rather than anchoring the mount path a second time.
    let sourceIdentity = resourcePath;
    if (resourcePath && !resourcePath.startsWith('/') && !/^[a-z][a-z\d+.-]*:/i.test(resourcePath)) {
      const file = resourcePath.split('[')[0];
      if (this.config.USD?.FS_analyzePath?.(file)?.exists) sourceIdentity = '/' + resourcePath;
    }
    const encoded = allowEncoded && !readable && this.config.textureMode === 'export';
    const compressor = !encoded && !readable && !this.config.maxTextureSize && compression && this.config.textureCompressor;
    const cacheKey = resourcePath + (readable ? '#usd-readable' : encoded ? '#usd-encoded' : compressor ? compression.key : '');
    if (debugTextures) console.log("get texture", resourcePath);
    if (this.textures[cacheKey]) {
      return this.textures[cacheKey];
    }

    let textureResolve, textureReject, sourceEncoding = null;
    this.textures[cacheKey] = new Promise((resolve, reject) => {
      textureResolve = texture => {
        if (sourceEncoding) texture.userData.usdImageEncoding ??= sourceEncoding;
        if (sourceEncoding?.ktx2) normalizeKtx2Orientation(texture, sourceEncoding.topFirst);
        this.exportRecipes.set(texture.source, async registry => {
          const original = await registry.getTexture(resourcePath, readable, allowEncoded);
          const copy = texture.clone(); copy.source = original.source; return copy;
        });
        resolve(texture);
      };
      textureReject = reject;
    });

    if (!resourcePath) {
      return Promise.reject(new Error('Empty resource path for file: ' + resourcePath));
    }

    const extension = this.getResourceExtension(resourcePath);
    let filetype = textureFileType(extension);

    const loadFromUrl = (url, revokeOnLoad = false) => {
      if (filetype === 'image/ktx2') {
        this.ktx2Textures ??= new Ktx2Textures(this.config.renderer, this.config.ktx2TranscoderPath);
        const releaseUrl = () => { if (revokeOnLoad) { URL.revokeObjectURL(url); this.objectUrls.delete(url); } };
        this.ktx2Textures.load(url, readable).then(texture => {
          releaseUrl(); texture.name = sourceIdentity; texture.userData.usdKtx2 = true;
          if (this.disposed) texture.dispose(); else this.loadedTextures.add(texture);
          textureResolve(texture);
        }, error => { releaseUrl(); textureReject(error); });
        return;
      }
      const releaseUrl = () => {
        if (revokeOnLoad) {
          URL.revokeObjectURL(url);
          this.objectUrls.delete(url);
        }
      };
      const fail = error => { releaseUrl(); textureReject(error); };
      const loadWith = loader => {
        try {
          if (this.disposed) throw new Error('Texture registry disposed while loading ' + resourcePath);
          if (debugTextures) console.log("Loading texture from", url, "with loader", loader, "resourcePath", resourcePath);
          loader.load(url, texture => {
            try {
            releaseUrl();
            texture.name = sourceIdentity;
            const limit = this.config.maxTextureSize;
            const image = texture.image;
            if (limit > 0 && image?.width > 0 && image?.height > 0 && Math.max(image.width,image.height) > limit && typeof document !== 'undefined' && !texture.isDataTexture && !texture.isCompressedTexture) {
              const canvas=document.createElement('canvas'),scale=limit/Math.max(image.width,image.height);
              canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
              canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
              texture.userData.usdSourceSize=[image.width,image.height];texture.image=canvas;texture.needsUpdate=true;
            }
            if (this.disposed) texture.dispose();
            else this.loadedTextures.add(texture);
            textureResolve(texture);
            } catch (error) { texture.dispose(); fail(error); }
          }, undefined, fail);
        } catch (error) { fail(error); }
      };
      const decoder = this.getTextureDecoder(filetype);
      if (decoder) decoder.then(loadWith, fail);
      else loadWith(this.loader);
    };

    const loadFromFile = async (_loadedFile) => {
      if (debugTextures) console.log("window.driver.getFile", resourcePath, " => ", _loadedFile);
      if (!_loadedFile) {
        textureReject(new Error('Unknown file: ' + resourcePath));
        return;
      }

      // Native archive reads can alias the shared WASM heap. Blob and image
      // decoders require ordinary, owned memory; copy before native work resumes.
      if (!(_loadedFile.buffer instanceof ArrayBuffer)) _loadedFile = new Uint8Array(_loadedFile);
      filetype = textureFileType(extension, _loadedFile);
      sourceEncoding = imageEncoding(filetype, _loadedFile);
      _loadedFile = stripImageColorMetadata(filetype, _loadedFile);
      if (filetype === 'image/x-exr' && this.config.exrWorkerUrl && typeof Worker !== 'undefined') {
        this.exrDecoder ??= createExrTextureDecoder(this.config.exrWorkerUrl);
        const { data, width, height, format, type, ...sampling } = await this.exrDecoder.decode(_loadedFile);
        if (this.disposed) throw new DOMException('Texture registry disposed', 'AbortError');
        const texture = new THREE.DataTexture(data, width, height, format, type);
        Object.assign(texture, sampling);
        texture.name = sourceIdentity;
        texture.needsUpdate = true;
        this.loadedTextures.add(texture);
        textureResolve(texture);
        return;
      }
      if (encoded && filetype === 'image/png') {
        const texture = createEncodedPng(_loadedFile, sourceEncoding, async blob => {
          const url = URL.createObjectURL(blob);
          try {
            const decoded = await this.loader.loadAsync(url);
            const image = decoded.image;
            decoded.dispose();
            return image;
          }
          finally { URL.revokeObjectURL(url); }
        });
        if (texture) {
          texture.name = sourceIdentity;
          this.loadedTextures.add(texture);
          textureResolve(texture);
          return;
        }
      }
      if (compressor && filetype === 'image/png') {
        const options = compression.options(sourceEncoding, _loadedFile);
        if (options) {
          let texture;
          try { texture = await compressor.encode(new Blob([_loadedFile], {type: filetype}), options); }
          catch { /* Decode normally when the GPU codec cannot encode this image. */ }
          if (this.disposed) {
            texture?.dispose();
            textureReject(new Error('Texture registry disposed'));
            return;
          }
          if (texture) {
            texture.name = sourceIdentity;
            this.loadedTextures.add(texture);
            textureResolve(texture);
            return;
          }
        }
      }
      const limit=this.config.maxTextureSize;
      if(filetype==='image/png' && limit>0 && typeof document!=='undefined' && typeof Worker!=='undefined' && _loadedFile.byteLength>=33){
        const header=new DataView(_loadedFile.buffer,_loadedFile.byteOffset,_loadedFile.byteLength);
        if(Math.max(header.getUint32(16),header.getUint32(20))>limit){
          void import('./pngTexture.js').then(({createPngDownsampler})=>{
            if(this.disposed)throw new Error('Texture registry disposed');
            this.pngDownsampler ||= createPngDownsampler();
            const owned=_loadedFile.buffer instanceof ArrayBuffer && _loadedFile.byteOffset===0 && _loadedFile.byteLength===_loadedFile.buffer.byteLength?_loadedFile:new Uint8Array(_loadedFile);
            return this.pngDownsampler.decode(owned,limit);
          }).then(image=>{
            if(this.disposed)throw new Error('Texture registry disposed');
            const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
            canvas.getContext('2d').putImageData(new ImageData(image.data,image.width,image.height),0,0);
            const texture=new THREE.CanvasTexture(canvas);texture.name=sourceIdentity;texture.userData.usdSourceSize=[image.sourceWidth,image.sourceHeight];
            this.loadedTextures.add(texture);textureResolve(texture);
          }).catch(textureReject);
          return;
        }
      }
      const blob = new Blob([_loadedFile], { type: filetype });
      // WebGPU can upload an already decoded bitmap. An HTML image can defer
      // decoding until a camera cut first brings a textured mesh into view.
      if (!limit && filetype === 'image/png' && this.config.renderer?.backend?.isWebGPUBackend &&
          typeof createImageBitmap === 'function') {
        const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
          .catch(() => null);
        if (this.disposed) {
          bitmap?.close();
          textureReject(new Error('Texture registry disposed'));
          return;
        }
        if (bitmap) {
          const texture = new THREE.Texture(bitmap);
          texture.name = sourceIdentity;
          texture.needsUpdate = true;
          this.bitmaps.add(bitmap);
          this.loadedTextures.add(texture);
          textureResolve(texture);
          return;
        }
      }
      const url = URL.createObjectURL(blob);
      this.objectUrls.add(url);
      loadFromUrl(url, true);
    };

    const loadHttp = url => {
      const progress = this.config.onAssetFetchProgress || this.config.USD?.onAssetFetchProgress;
      // Always read the bytes: the color space rules need the file header, and image
      // color metadata must be removed before the browser decodes the image.
      Promise.resolve().then(() => this.config.resolveTextureUrl?.(url) || url)
        .then(async target => {
          const source = await this.config.USD?.resolveAssetRequest?.(target,
            {operation:'load', stageUrl:this.config.stageUrl, method:'GET'});
          this.httpAbort.signal.throwIfAborted();
          return source instanceof ArrayBuffer ? new Uint8Array(source)
            : fetchAsset(source || target, progress, {signal:this.httpAbort.signal});
        })
        .then(bytes => { if (this.disposed) throw new Error('Texture registry disposed'); return loadFromFile(bytes); })
        .catch(textureReject);
    };

    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(resourcePath)) {
      loadHttp(resourcePath);
      return this.textures[cacheKey];
    }

    const httpResourceUrl = this.resolveHttpResourceUrl(resourcePath);
    if (httpResourceUrl) {
      loadHttp(httpResourceUrl);
      return this.textures[cacheKey];
    }

    // URL resolution must precede ReadFile: a missing HTTP-backed file can
    // suspend that native function through Asyncify, while this read is sync.
    const resolvedFile = this.readResolvedResource(resourcePath);
    if (resolvedFile) {
      void loadFromFile(resolvedFile).catch(textureReject);
      return this.textures[cacheKey];
    }

    const loadFromDriverFile = () => {
      this.driverFileQueue = this.driverFileQueue.catch(() => {}).then(() => new Promise((resolveQueue) => {
        const fail = error => {
          resolveQueue();
          textureReject(error);
        };
        try {
          Promise.resolve(this.config.driver().getFile(resourcePath, loadedFile => {
            resolveQueue();
            if (!loadedFile) {
              textureReject(new Error('Unknown file: ' + resourcePath));
              return;
            }
            void loadFromFile(loadedFile).catch(textureReject);
          })).catch(fail);
        } catch (error) { fail(error); }
      }));
    };

    loadFromDriverFile();

    return this.textures[cacheKey];
  }

  getUdimTexture(pattern, readable) {
    const key=pattern+(readable?'#usd-readable':'');
    if(this.textures[key])return this.textures[key];
    if(!this.udimTiles.has(pattern))this.udimTiles.set(pattern,(async()=>{
      const supplied=await this.config.resolveUdimTiles?.(pattern);
      let tiles=matchUdimTiles(pattern,supplied||this.allPaths||[]);
      if(!tiles.length){
        // Match OpenUSD's tile range. HEAD discovers sparse sets without
        // downloading missing tiles or guessing where a contiguous run ends.
        const url=/^https?:/.test(pattern)?pattern:this.resolveHttpResourceUrl(pattern);
        if(url&&supplied)tiles=matchUdimTiles(url,supplied);
        if(url&&!tiles.length){
          const queue=Array.from({length:100},(_,i)=>i+1001);
          await Promise.all(Array.from({length:8},async()=>{for(let tile;tile=queue.shift();){
            const path=udimPath(url,tile);
            const source=await this.config.USD?.resolveAssetRequest?.(path,
              {operation:'load', stageUrl:this.config.stageUrl, method:'HEAD'});
            this.httpAbort.signal.throwIfAborted();
            if(source instanceof ArrayBuffer){
              if(source.byteLength)tiles.push({tile,path});
              continue;
            }
            const response=await fetch(source||path,{method:'HEAD',headers:{Accept:'application/x-usd-udim-probe'},signal:this.httpAbort.signal});
            if(response.ok)tiles.push({tile,path});
            else if(response.status!==404)throw new Error(`UDIM tile discovery failed (${response.status}): ${path}`);
          }}));
        }else if(!url){
          const usd=this.config.USD,readdir=usd?.FS_readdir||usd?.FS?.readdir,slash=pattern.lastIndexOf('/');
          if(readdir)tiles=matchUdimTiles(pattern,readdir(pattern.slice(0,slash)||'/').map(name=>pattern.slice(0,slash+1)+name));
        }
      }
      if(!tiles.length)throw new Error('No UDIM tiles found: '+pattern);
      return tiles.sort((a,b)=>a.tile-b.tile);
    })());
    return this.textures[key]=(async()=>{
      const tiles=await this.udimTiles.get(pattern);
      if(this.config.udimTile!==undefined){
        const entry=tiles.find(entry=>entry.tile===this.config.udimTile);
        // An absent UDIM cell samples black, including cells outside the
        // occupied atlas rectangle. It is not a missing file dependency.
        const source=entry?await this.getTexture(entry.path,readable):null;
        const texture=source?source.clone():new THREE.DataTexture(new Uint8Array(4),1,1);
        texture.name=source?.name||pattern+' ['+this.config.udimTile+']';
        texture.userData={...source?.userData,usdUdimTile:this.config.udimTile};this.loadedTextures.add(texture);
        return texture;
      }
      const loaded=await Promise.all(tiles.map(async tile=>({...tile,texture:await this.getTexture(tile.path,readable)})));
      const texture=udimAtlas(loaded,{maxTextureSize:this.config.maxTextureSize});texture.name=pattern;this.loadedTextures.add(texture);
      this.exportRecipes.set(texture.source,async registry=>registry.getTexture(pattern,readable));
      if(this.disposed){texture.dispose();throw new Error('Texture registry disposed');}
      return texture;
    })();
  }

  // Originals use a separate registry: no preview URL rewrite, size cap, or
  // replacement of textures in the live scene. The caller owns this scope.
  createExportScope({signal,resolution='original',encoded=false} = {}) {
    if(!['original','preview'].includes(resolution))throw new RangeError('Invalid export texture resolution.');
    const preview=resolution==='preview',limit=this.config.maxTextureSize||512;
    const useStageTextures = this.config.textureMode === 'export' && !preview;
    const registry = useStageTextures ? this : new TextureRegistry({...this.config, textureCompressor: undefined, textureMode: encoded&&!preview?'export':undefined,
      resolveTextureUrl: preview?this.config.resolveTextureUrl:undefined, maxTextureSize: preview?limit:undefined});
    registry.udimTiles = this.udimTiles;
    const pending = new Map(), converted = new Set(), tileRegistries = new Map();
    let disposed = false;
    const dispose = () => {
      if (disposed) return;
      disposed = true; signal?.removeEventListener('abort', dispose);
      if (!useStageTextures) registry.dispose();
      for(const state of tileRegistries.values())state.registry.dispose();
      for (const texture of converted) texture.dispose();
    };
    signal?.addEventListener('abort', dispose, {once:true});
    if (signal?.aborted) dispose();
    const getTexture = async (texture,tile) => {
        if (disposed) throw new DOMException('Texture export cancelled', 'AbortError');
        if(tile===undefined&&preview&&Math.max(texture.image?.width||0,texture.image?.height||0)<=limit)return texture;
        if (tile === undefined && !preview && getEncodedImage(texture.image)) return texture;
        let targetRegistry=registry,targetPending=pending;
        if(tile!==undefined){
          if(!Number.isInteger(tile)||tile<1001||tile>1100)throw new RangeError('Invalid UDIM export tile.');
          if(!tileRegistries.has(tile)){
            const tileRegistry=new TextureRegistry({...registry.config,udimTile:tile});tileRegistry.udimTiles=this.udimTiles;
            tileRegistries.set(tile,{registry:tileRegistry,pending:new Map()});
          }
          const state=tileRegistries.get(tile);targetRegistry=state.registry;targetPending=state.pending;
        }
        const recipe = this.exportRecipes.get(texture) || this.exportRecipes.get(texture.source);
        if (!recipe) return texture; // Native glTF and host-owned textures are already the source.
        if (!targetPending.has(texture)) targetPending.set(texture, recipe(targetRegistry).then(value => {
          if (disposed) {value.dispose(); throw new DOMException('Texture export cancelled', 'AbortError');}
          converted.add(value); return value;
        }));
        return targetPending.get(texture);
    };
    return {
      maxTextureSize:preview?limit:Infinity,
      getTexture,
      getUdimTile:(texture,tile)=>getTexture(texture,tile),
      dispose,
    };
  }

  dispose() {
    this.disposed = true;
    this.httpAbort.abort();
    this.config.textureCompressor?.dispose();
    this.pngDownsampler?.dispose();
    this.exrDecoder?.dispose();
    for (const url of this.objectUrls) {
      URL.revokeObjectURL(url);
    }
    this.objectUrls.clear();
    this.materialXDefinitionCache.clear();
    this.derivedTextureImages = new WeakMap();
    this.ktx2Textures?.dispose();

    for (const texture of this.loadedTextures) {
      texture.dispose();
    }
    this.loadedTextures.clear();
    for (const bitmap of this.bitmaps) bitmap.close();
    this.bitmaps.clear();
    this.atlasTextures?.dispose();

    for (const texturePromise of Object.values(this.textures)) {
      Promise.resolve(texturePromise).then(texture => {
        if (texture?.dispose) texture.dispose();
      }).catch(() => {});
    }
    this.textures = [];
  }
}

class HydraScenePrimitive {
  /**
   * @param {string} typeId
   * @param {string} id
   * @param {ThreeRenderDelegateInterface} hydraInterface
   */
  constructor(typeId, id, hydraInterface) {
    this._typeId = typeId;
    this._id = id;
    this._interface = hydraInterface;
    this._object = null;
    this._helper = null;
  }

  updateCameraState(state) {
    if (!this._id) return;
    const projection = state?.projection || "perspective";
    const isOrthographic = projection === "orthographic";
    if (!this._object || (isOrthographic && !this._object.isOrthographicCamera) || (!isOrthographic && !this._object.isPerspectiveCamera)) {
      this._replaceObject(isOrthographic
        ? new OrthographicCamera(-1, 1, 1, -1, Number(state?.near) || 0.01, Number(state?.far) || 100000)
        : new PerspectiveCamera(45, 1, Number(state?.near) || 0.01, Number(state?.far) || 100000));
      this._object.userData.usdKind = "sprim";
    }

    const focalLength = Number(state?.focalLength) || 5;
    const verticalAperture = Number(state?.verticalAperture) || 1.52908;
    const horizontalAperture = Number(state?.horizontalAperture) || verticalAperture;
    const horizontalOffset = Number(state?.horizontalApertureOffset) || 0;
    const verticalOffset = Number(state?.verticalApertureOffset) || 0;
    const aspect = horizontalAperture > 0 && verticalAperture > 0 ? horizontalAperture / verticalAperture : 1;
    const near = Number(state?.near);
    const far = Number(state?.far);
    if (this._object.isPerspectiveCamera) {
      this._object.fov = MathUtils.radToDeg(2 * Math.atan((verticalAperture * 0.5) / focalLength));
      this._object.aspect = aspect;
      if (horizontalOffset || verticalOffset) {
        this._object.setViewOffset(horizontalAperture, verticalAperture,
          horizontalOffset, -verticalOffset, horizontalAperture, verticalAperture);
      } else if (this._object.view?.enabled) {
        this._object.clearViewOffset();
      }
    }
    if (this._object.isOrthographicCamera) {
      // Hydra has already converted USD apertures to world units.
      this._object.left = horizontalOffset - horizontalAperture / 2;
      this._object.right = horizontalOffset + horizontalAperture / 2;
      this._object.top = verticalOffset + verticalAperture / 2;
      this._object.bottom = verticalOffset - verticalAperture / 2;
    }
    if (Number.isFinite(near) && near > 0) this._object.near = near;
    if (Number.isFinite(far) && far > 0) this._object.far = far;
    this._object.name = primNameFromPath(this._id, "UsdCamera");
    this._object.userData.usdPath = this._id;
    this._object.userData.usdTypeName = "Camera";
    this._object.userData.usdFilmbackAspect = aspect;
    this._object.userData.usdExposureScale = state?.exposureScale ?? 1;
    applyHydraTransform(this._object, state?.transform);
    this._object.updateProjectionMatrix?.();
    this._syncHelper();
  }

  updateLightState(state) {
    if (!this._id) return;
    const typeId = String(state?.typeId || this._typeId);
    const shaped = Number(state?.coneAngle ?? 180) < 180;
    const area = typeId === 'rectLight' || typeId === 'diskLight';
    const LightCtor = typeId === "distantLight"
      ? DirectionalLight
      : typeId === "domeLight"
        ? Group
        : shaped ? SpotLight : area ? RectAreaLight : PointLight;

    if (!this._object || !(this._object instanceof LightCtor)) {
      const color = new Color(1, 1, 1);
      // Dome lighting comes from scene.environment. Its transform carrier
      // must not also enter the light list: an origin HemisphereLight has an
      // undefined direction that poisons node-renderer irradiance even at zero intensity.
      this._replaceObject(typeId === "domeLight" ? new Group() : new LightCtor(color, 1));
      this._object.userData.usdKind = "sprim";
      if (this._object.target) {
        this._object.target.position.set(0, 0, -1);
        this._object.add(this._object.target);
      }
    }

    const colorValue = Array.isArray(state?.color) ? state.color : [1, 1, 1];
    this._object.color?.setRGB?.(
      Number(colorValue[0]) || 0,
      Number(colorValue[1]) || 0,
      Number(colorValue[2]) || 0);
    const scale = this._interface.config.scenePrimitiveLightIntensityScale ?? defaultScenePrimitiveLightIntensityScale;
    const photometry = lightIntensity(state || {}, typeId, shaped);
    if (this._object.isLight) this._object.intensity = photometry.intensity * scale;
    if (area && !shaped) {
      this._interface.prepareAreaLights();
      this._object.width = Math.max(photometry.width, .001);
      this._object.height = Math.max(photometry.height, .001);
    }
    if (this._object.isSpotLight) {
      this._object.angle = MathUtils.degToRad(Math.max(.01, Math.min(90, Number(state.coneAngle))));
      this._object.penumbra = Math.max(0, Math.min(1, Number(state.coneSoftness) || 0));
    }
    this._lightVisible = state?.visible !== false;
    this._object.visible = this._lightVisible && (!area || shaped || !!this._interface.areaLightsPrepared);
    if (area && !shaped && !this._interface.areaLightsPrepared && this._pendingAreaLight !== this._object) {
      const object = this._pendingAreaLight = this._object;
      void this._interface.prepareAreaLights().then(() => {
        if (this._object !== object) return;
        object.visible = this._lightVisible; this._syncHelper();
        this._interface.config.requestRender?.();
      }).catch(() => {}); // Readiness reports initialization failures to the caller.
    }
    this._object.name = primNameFromPath(this._id, usdLightTypeNames[typeId] || "UsdLight");
    this._object.userData.usdPath = this._id;
    this._object.userData.usdTypeName = usdLightTypeNames[typeId] || typeId;
    applyHydraTransform(this._object, state?.transform);
    if (typeId === 'domeLight') this._updateDome(state, colorValue);
    this._syncHelper(state);
  }

  _updateDome(state, color) {
    this._domeScene = this._interface.config.renderScene || this._interface.config.usdRoot;
    const path = state.textureResolvedUrl || state.textureResolvedPath || state.textureFile || '';
    const key = JSON.stringify([path, color]);
    this._domeState = { ...state };
    if (key === this._domeKey) {
      updateDomeEnvironment(this, this._domeScene, this._domeTexture, state, this._object);
      return;
    }
    this._domeKey = key;
    const token = this._domeToken = {};
    const update = (async () => {
      const source = path ? await this._interface.registry.getTexture(path) : null;
      if (this._domeToken !== token) return;
      const texture = createDomeTexture(source, color);
      const previous = this._domeTexture;
      this._domeTexture = texture;
      updateDomeEnvironment(this, this._domeScene, texture, this._domeState, this._object);
      previous?.dispose();
      this._interface.config.requestRender?.();
    })().catch(error => console.error(`USD dome light '${this._id}' failed to load its environment`, error));
    this._interface.trackMaterialUpdate(update);
  }

  dispose() {
    this._domeToken = null;
    removeDomeEnvironment(this, this._domeScene);
    this._domeTexture?.dispose();
    disposeObjectResources(this._helper);
    disposeObjectResources(this._object);
    this._helper = null;
    this._object = null;
  }

  _replaceObject(object) {
    disposeObjectResources(this._helper);
    disposeObjectResources(this._object);
    this._helper = null;
    this._object = object;
    this._interface.config.scenePrimitiveRoot?.add(object);
  }

  _syncHelper(state = this._helperState || {}) {
    this._helperState = state;
    const object = this._object;
    if (!object || !this._interface.helpersFor(this._id)[object.isCamera ? 'cameras' : 'lights']) {
      disposeHelper(this._helper); this._helper = null; return;
    }
    const shape = JSON.stringify([state.typeId, state.radius, state.width, state.height, state.length,
      object.angle, object.fov, object.aspect, object.near, object.left, object.right, object.top, object.bottom]);
    if (!this._helper || this._helperShape !== shape) {
      disposeHelper(this._helper);
      this._helper = scenePrimitiveHelper(object, state, this._id);
      this._helperShape = shape;
      this._interface.config.scenePrimitiveRoot?.add(this._helper);
    }
    this._helper.matrix.copy(object.matrix); this._helper.visible = object.visible;
  }

  updateHelpers() { this._syncHelper(); }

}

const SH_C0 = 0.28209479177387814;

function copyFiniteFloatArray(values, label) {
  const result = Float32Array.from(values || []);
  for (let i = 0; i < result.length; i++) {
    if (!Number.isFinite(result[i])) {
      throw new Error(`${label} contains a non-finite value at index ${i}`);
    }
  }
  return result;
}

function normalizeOptionalParticleArray(values, expected) {
  if (values.length < expected) return new Float32Array();
  return values.length === expected ? values : values.slice(0, expected);
}

function createSparkExtSplats(data, spark) {
  const count = data.positions.length / 3;
  const coefficientsPerSplat = (data.degree + 1) ** 2;
  const paddedCount = Math.ceil(count / spark.defines.SPLAT_TEX_WIDTH) * spark.defines.SPLAT_TEX_WIDTH;
  const extArrays = [
    new Uint32Array(paddedCount * 4),
    new Uint32Array(paddedCount * 4),
  ];
  const extra = {};
  if (data.degree >= 1) extra.sh1 = new Uint32Array(paddedCount * 4);
  if (data.degree >= 2) extra.sh2 = new Uint32Array(paddedCount * 4);
  if (data.degree >= 3) {
    extra.sh3a = new Uint32Array(paddedCount * 4);
    extra.sh3b = new Uint32Array(paddedCount * 4);
  }

  for (let i = 0; i < count; i++) {
    const p = i * 3;
    const q = i * 4;
    const coefficientBase = i * coefficientsPerSplat * 3;
    spark.utils.encodeExtSplat(
      extArrays,
      i,
      data.positions[p], data.positions[p + 1], data.positions[p + 2],
      data.scales.length ? data.scales[p] : 1,
      data.scales.length ? data.scales[p + 1] : 1,
      data.scales.length ? data.scales[p + 2] : 1,
      data.orientations.length ? data.orientations[q] : 0,
      data.orientations.length ? data.orientations[q + 1] : 0,
      data.orientations.length ? data.orientations[q + 2] : 0,
      data.orientations.length ? data.orientations[q + 3] : 1,
      data.opacities.length ? data.opacities[i] : 1,
      0.5 + SH_C0 * data.coefficients[coefficientBase],
      0.5 + SH_C0 * data.coefficients[coefficientBase + 1],
      0.5 + SH_C0 * data.coefficients[coefficientBase + 2],
    );

    packSparkSphericalHarmonics(extra, i, data.coefficients, coefficientBase, data.degree);
  }

  return new spark.ExtSplats({ extArrays, numSplats: count, extra });
}

class HydraParticleField {
  constructor(id, hydraInterface) {
    this._id = id;
    this._interface = hydraInterface;
    this._root = new Group();
    this._root.name = primNameFromPath(id, 'ParticleField');
    this._root.userData.usdPath = id;
    this._root.userData.usdTypeName = 'ParticleField3DGaussianSplat';
    this._root.visible = false;
    this._interface.config.usdRoot.add(this._root);
    this._data = null;
    this._transform = new Matrix4();
    this._instanceTransforms = [];
    this._meshes = [];
    this._visible = false;
    this._renderTag = 'geometry';
    this._revision = 0;
    this._appliedRevision = -1;
    this._scheduledUpdate = null;
    this._disposed = false;
  }

  setParticleFieldData(positions, orientations, scales, opacities, degree,
    coefficients, projectionModeHint, sortingModeHint) {
    const positionValues = copyFiniteFloatArray(positions, 'particleField.positions');
    if (positionValues.length % 3 !== 0) {
      throw new Error(`particleField.positions has ${positionValues.length} values; expected vec3 elements`);
    }
    const count = positionValues.length / 3;
    const normalizedDegree = Number(degree);
    if (!Number.isInteger(normalizedDegree) || normalizedDegree < 0 || normalizedDegree > 3) {
      throw new Error(`Particle fields support spherical harmonics degrees 0 through 3; received ${degree}`);
    }

    const orientationValues = normalizeOptionalParticleArray(
      copyFiniteFloatArray(orientations, 'particleField.orientations'), count * 4);
    const scaleValues = normalizeOptionalParticleArray(
      copyFiniteFloatArray(scales, 'particleField.scales'), count * 3);
    const opacityValues = normalizeOptionalParticleArray(
      copyFiniteFloatArray(opacities, 'particleField.opacities'), count);
    let coefficientValues = copyFiniteFloatArray(
      coefficients, 'particleField.radiance:sphericalHarmonicsCoefficients');
    const expectedCoefficients = count * ((normalizedDegree + 1) ** 2) * 3;
    const effectiveDegree = coefficientValues.length >= expectedCoefficients ? normalizedDegree : 0;
    coefficientValues = effectiveDegree === normalizedDegree
      ? coefficientValues.slice(0, expectedCoefficients)
      : new Float32Array(count * 3);

    this._data = {
      positions: positionValues,
      orientations: orientationValues,
      scales: scaleValues,
      opacities: opacityValues,
      degree: effectiveDegree,
      coefficients: coefficientValues,
      projectionModeHint: String(projectionModeHint || 'perspective'),
      sortingModeHint: String(sortingModeHint || 'zDepth'),
    };
    this._revision++;
    this._scheduleUpdate();
  }

  setTransform(matrix) {
    this._transform.set(...Array.from(matrix).slice(0, 16));
    this._transform.transpose();
    this._revision++;
    this._scheduleUpdate();
  }

  setInstanceTransforms(matrices, count = 0) {
    const instanceCount = Number(count) || 0;
    this._instanceTransforms = [];
    for (let i = 0; i < instanceCount; i++) {
      const matrix = new Matrix4();
      matrix.set(...Array.from(matrices.slice(i * 16, i * 16 + 16)));
      matrix.transpose();
      this._instanceTransforms.push(matrix);
    }
    this._revision++;
    this._scheduleUpdate();
  }

  setVisibilityState(visible, renderTag = 'geometry') {
    this._visible = Boolean(visible);
    this._renderTag = String(renderTag || 'geometry');
    this._applyVisibilityState();
  }

  _applyVisibilityState() {
    this._root.visible = this._visible && this._interface.isRenderTagIncluded(this._renderTag);
  }

  _scheduleUpdate() {
    if (this._scheduledUpdate || this._disposed) return;
    const update = Promise.resolve().then(() => this._rebuild());
    this._scheduledUpdate = update;
    this._interface.trackRprimUpdate(update);
    const finish = (failed) => {
      if (this._scheduledUpdate !== update) return;
      this._scheduledUpdate = null;
      if (failed) this._appliedRevision = this._revision;
      if (!this._disposed && this._revision !== this._appliedRevision) {
        this._scheduleUpdate();
      }
    };
    update.then(() => finish(false), () => finish(true));
  }

  async _rebuild() {
    const revision = this._revision;
    const data = this._data;
    if (!data || this._disposed) {
      this._appliedRevision = revision;
      return;
    }

    if (data.positions.length === 0) {
      for (const mesh of this._meshes) {
        mesh.parent?.remove(mesh);
        mesh.dispose();
      }
      this._meshes.length = 0;
      this._appliedRevision = revision;
      return;
    }

    const factory = this._interface.config.webGpuSupport?.createParticleField;
    const transforms = this._instanceTransforms.length ? this._instanceTransforms : [this._transform];
    let candidates;
    if (this._interface.config.renderer?.isWebGPURenderer) {
      if (!factory) throw new Error('WebGPURenderer particle fields require createWebGpuSupport().');
      const results = await Promise.allSettled(transforms.map(() => Promise.resolve().then(() => factory(data))));
      candidates = results.filter(result => result.status === 'fulfilled').map(result => result.value);
      const failure = results.find(result => result.status === 'rejected');
      if (failure) { for (const mesh of candidates) mesh.dispose(); throw failure.reason; }
    } else {
      const spark = await getSparkModule();
      const renderer = this._interface.ensureSparkRenderer(spark, data.sortingModeHint);
      if (data.projectionModeHint !== 'perspective') this._interface.warnUnsupportedParticleProjection(data.projectionModeHint, this._id);
      renderer.sortRadial = data.sortingModeHint !== 'zDepth';
      candidates = transforms.map(() => new spark.SplatMesh({ extSplats: createSparkExtSplats(data, spark) }));
      await Promise.all(candidates.map(mesh => mesh.initialized));
    }
    candidates.forEach((mesh, index) => {
      mesh.name = `${this._root.name}${transforms.length > 1 ? `_instance_${index}` : ''}`;
      mesh.userData.usdPath = this._id;
      mesh.userData.usdTypeName = 'ParticleField3DGaussianSplat';
      mesh.matrix.copy(transforms[index]); mesh.matrixAutoUpdate = false; mesh.visible = false;
    });

    if (this._disposed || revision !== this._revision) {
      for (const mesh of candidates) mesh.dispose();
      return;
    }

    for (const mesh of this._meshes) {
      mesh.parent?.remove(mesh);
      mesh.dispose();
    }
    this._meshes = candidates;
    for (const mesh of candidates) {
      mesh.visible = true;
      this._root.add(mesh);
    }
    this._appliedRevision = revision;
    this._applyVisibilityState();
  }

  _hasRenderableGeometry() {
    return this._meshes.length > 0;
  }

  commit() {
  }

  dispose() {
    this._disposed = true;
    this._revision++;
    for (const mesh of this._meshes) {
      mesh.parent?.remove(mesh);
      mesh.dispose();
    }
    this._meshes.length = 0;
    this._root.parent?.remove(this._root);
  }
}

const TEXTURE_SLOTS = ['map', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap',
  'clearcoatMap', 'clearcoatRoughnessMap', 'specularColorMap'];

/**
 * UsdUVTexture "black" wrapping (also the useMetadata fallback) returns transparent black
 * outside 0-1. The texture clamps to its edge until a mesh using it samples outside 0-1
 * on a black axis; then it gets a transparent black border, once. Textures whose UVs stay
 * inside keep their image unchanged.
 */
const blackWrapStates = new WeakMap();

function prepareBlackWrap(material, mesh) {
  for (const slot of TEXTURE_SLOTS) {
    const texture = material?.[slot];
    const black = texture?.userData?.usdBlackWrap;
    if (!black) continue;
    let state = blackWrapStates.get(texture);
    if (!state) blackWrapStates.set(texture, state = { checked: new WeakSet(), padded: false });
    if (state.padded) continue;
    const uv = mesh.geometry?.getAttribute(texture.channel ? `uv${texture.channel}` : 'uv');
    if (!uv || state.checked.has(uv)) continue;
    state.checked.add(uv);
    const e = texture.matrix.elements, epsilon = 1e-5;
    let outside = false;
    for (let i = 0; i < uv.count && !outside; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      const s = e[0] * u + e[3] * v + e[6], t = e[1] * u + e[4] * v + e[7];
      outside = (black.s && (s < -epsilon || s > 1 + epsilon)) || (black.t && (t < -epsilon || t > 1 + epsilon));
    }
    if (!outside) continue;
    const padded = padImageWithBlackBorder(texture.image, black.s, black.t);
    if (!padded || (padded.image.data && !texture.isDataTexture)) {
      state.padded = true;
      warnOnce('A texture with wrap mode "black" is sampled outside 0-1, but its image cannot be bordered; its edge repeats instead.');
      continue;
    }
    const { width, height, border } = padded;
    const outWidth = width + (black.s ? 2 * border : 0), outHeight = height + (black.t ? 2 * border : 0);
    // The GPU texture was allocated at the original size; release it so the renderer
    // creates one at the bordered size on next use.
    texture.dispose();
    texture.source = new THREE.Source(padded.image);
    texture.matrix.premultiply(new THREE.Matrix3().set(width / outWidth, 0, black.s ? border / outWidth : 0,
      0, height / outHeight, black.t ? border / outHeight : 0, 0, 0, 1));
    texture.userData.usdSourceSize ??= [width, height];
    texture.needsUpdate = true;
    state.padded = true;
  }
}

/**
 * Every texture path treats uncompressed texel data with flipY = false as bottom row first
 * (as EXRLoader stores it). KTX2 keeps the file's row order, which is top row first unless
 * KTXorientation says "ru". Uncompressed top-first KTX2 data is reversed once here;
 * compressed blocks cannot be, so their orientation is recorded as usdTopFirst.
 */
function normalizeKtx2Orientation(texture, topFirst) {
  if (texture.isCompressedTexture) {
    texture.userData.usdTopFirst = topFirst;
    return;
  }
  if (topFirst) {
    const flipped = new Set();
    const flip = level => {
      if (!level?.data || flipped.has(level.data)) return;
      flipped.add(level.data);
      flipRows(level.data, level.width, level.height);
    };
    flip(texture.image);
    for (const level of texture.mipmaps || []) flip(level);
    texture.needsUpdate = true;
  }
  texture.userData.usdTopFirst = false;
}

const fallbackMeshColor = 0xf2f2f2;

class HydraMesh {
  static PRIMARY_UV_NAMES = new Set(['uv', 'UVMap', 'uvmap', 'uv0', 'UVW', 'uvw', 'map1']);

  /**
   * @param {string} id
   * @param {ThreeRenderDelegateInterface} hydraInterface
   */
  constructor(id, hydraInterface) {
    this._geometry = new BufferGeometry();
    hydraInterface.meshesToCommit.add(this);
    this._id = id;
    this._interface = hydraInterface;
    this._points = undefined;
    this._indexedNormals = undefined;
    this._orderedNormals = undefined;
    this._constantNormal = undefined;
    this._hasAuthoredNormals = false;
    this._tangents = undefined;
    this._tangentDimension = 4;
    this._tangentInterpolation = undefined;
    this._constantTangent = undefined;
    this._colors = undefined;
    this._primvars = new Map();
    this._uvs = undefined;
    this._indices = undefined;
    this._materials = [];
    this._materialSideClones = new Map();
    this._side = DoubleSide;
    this._visible = false;
    this._renderTag = 'geometry';
    this._reprStyle = 'surface';
    this._instancedMesh = null;
    this._wireObject = null;
    this._pendingMaterialIds = new Set();

    let material = new MeshStandardMaterial({
      side: DoubleSide,
      color: new Color(fallbackMeshColor),
      roughness: 0.65,
      metalness: 0,
      // envMap: hydraInterface.config.envMap,
    });
    this._ownedMaterial = material;
    this._ownedPointsMaterial = new PointsMaterial({
      size: 4,
      sizeAttenuation: false,
      vertexColors: true,
      color: new Color(0xB4B4B4),
    });
    this._ownedWireMaterial = new LineBasicMaterial({
      color: new Color(0x202020),
      transparent: true,
      opacity: 0.45,
      depthTest: true,
      depthWrite: false,
    });
    this._materials.push(material);
    this._mesh = new Mesh(this._geometry, material);
    this._installMeshHooks(this._mesh);
    this._mesh.visible = false;
    this._mesh.castShadow = true;
    this._mesh.receiveShadow = true;

    // ID can contain paths, we strip those here
    let _name = id;
    let lastSlash = _name.lastIndexOf('/');
    if (lastSlash >= 0) {
      _name = _name.substring(lastSlash + 1);
    }
    this._mesh.name = _name;

    // console.log("Creating HydraMesh: " + id + " -> " + _name);

    hydraInterface.config.usdRoot.add(this._mesh); // FIXME
  }

  dispose() {
    if (!this._mesh) return;
    this._interface.unassignMeshFromMaterials(this._mesh);
    this._disposeInstancedMesh();
    this._disposeWireObject();
    this._disposeMaterialSideClones();
    if (this._mesh.parent) {
      this._mesh.parent.remove(this._mesh);
    }
    this._geometry.dispose();
    disposeMaterialResources(this._ownedMaterial);
    disposeMaterialResources(this._ownedPointsMaterial);
    disposeMaterialResources(this._ownedWireMaterial);
    this._ownedMaterial = null;
    this._ownedPointsMaterial = null;
    this._ownedWireMaterial = null;
    this._mesh = null;
  }

  _makeRenderableObject() {
    if (this._reprStyle === 'points') {
      return new Points(this._geometry, this._ownedPointsMaterial);
    }
    const material = this._mesh?.isPoints ? undefined : this._mesh?.material;
    return new Mesh(this._geometry, material || this._ownedMaterial || defaultMaterial);
  }

  _replaceRenderableObject(nextObject) {
    const previous = this._mesh;
    if (!previous || previous.type === nextObject.type) {
      if (previous) this._applyHydraReprMaterialState();
      return;
    }

    nextObject.name = previous.name;
    nextObject.matrix.copy(previous.matrix);
    nextObject.matrixAutoUpdate = previous.matrixAutoUpdate;
    nextObject.castShadow = surfaceShadowCasting(previous);
    nextObject.receiveShadow = previous.receiveShadow;
    nextObject.visible = previous.visible;
    this._interface.unassignMeshFromMaterials(previous);
    if (previous.parent) previous.parent.remove(previous);
    this._mesh = nextObject;
    this._installMeshHooks(this._mesh);
    this._interface.config.usdRoot.add(this._mesh);
    this._applyCullSideToMeshes();
    this._applyHydraReprMaterialState();
    this._applyVisibilityState();
  }

  _applyHydraReprMaterialState() {
    const wireframe = this._reprStyle === 'wire';
    const apply = material => {
      if (!material || !('wireframe' in material) || material.wireframe === wireframe) return;
      material.wireframe = wireframe;
      material.needsUpdate = true;
    };
    if (Array.isArray(this._mesh?.material)) {
      for (const material of this._mesh.material) apply(material);
    } else {
      apply(this._mesh?.material);
    }
    this._refreshWireObject();
  }

  _disposeWireObject() {
    if (!this._wireObject) return;
    this._wireObject.parent?.remove(this._wireObject);
    this._wireObject.geometry?.dispose?.();
    this._wireObject = null;
  }

  _refreshWireObject() {
    const wantsWireOnSurface = this._reprStyle === 'wireOnSurface';
    this._disposeWireObject();
    if (!wantsWireOnSurface || this._mesh?.isPoints || !this._geometry.getAttribute('position')) {
      return;
    }
    const wireGeometry = new WireframeGeometry(this._geometry);
    this._wireObject = new LineSegments(wireGeometry, this._ownedWireMaterial);
    this._wireObject.name = `${this._mesh.name}_wire`;
    this._wireObject.matrix.copy(this._mesh.matrix);
    this._wireObject.matrixAutoUpdate = this._mesh.matrixAutoUpdate;
    this._installMeshHooks(this._wireObject);
    this._interface.config.usdRoot.add(this._wireObject);
    this._applyVisibilityState();
  }

  setHydraReprStyle(style) {
    this._reprStyle = String(style || 'surface');
    const wantsPoints = this._reprStyle === 'points';
    const isPoints = this._mesh?.isPoints;
    if (wantsPoints !== Boolean(isPoints)) {
      this._disposeInstancedMesh();
      this._replaceRenderableObject(this._makeRenderableObject());
    } else {
      this._applyHydraReprMaterialState();
    }
  }

  updateOrder(attribute, attributeName, dimension = 3) {
    if (debugMeshes) console.log("updateOrder", attribute, attributeName, dimension);
    if (attribute && this._indices) {
      const existing = this._geometry.getAttribute(attributeName);
      const size = this._indices.length * dimension;
      const values = existing?.array instanceof Float32Array &&
        existing.itemSize === dimension && existing.array.length === size && !existing.isInterleavedBufferAttribute
        ? existing.array : new Float32Array(size);
      for (let i = 0; i < this._indices.length; i++) {
        const index = this._indices[i];
        if ((dimension * index + dimension) > attribute.length) {
          if (attributeName === 'normal') this._setNormalAttribute();
          else this._geometry.deleteAttribute(attributeName);
          return;
        }
        const sourceOffset = dimension * index;
        const targetOffset = dimension * i;
        for (let j = 0; j < dimension; ++j) {
          const value = attribute[sourceOffset + j];
          if (!Number.isFinite(value)) {
            if (attributeName === 'normal') this._setNormalAttribute();
            else this._geometry.deleteAttribute(attributeName);
            return;
          }
          values[targetOffset + j] = value;
        }
      }
      if (attributeName === 'normal') this._setNormalAttribute(values);
      else setGeometryAttribute(this._geometry, attributeName, values, dimension, false);
      if (attributeName === 'position') {
        // A triangulated surface repeats each shared vertex at every corner.
        // Scan the compact points when all are used. Unreferenced points must
        // never enlarge culling, picking or shadow bounds.
        updateMeshBounds(this._geometry, attribute.length === this._fullyReferencedLength ? attribute : values);
        if (this._instancedMesh) {
          this._instancedMesh.boundingBox = null;
          this._instancedMesh.boundingSphere = null;
        }
      }
    }
  }

  updateTypedOrder(attribute, attributeName, dimension = 3) {
    if (debugMeshes) console.log("updateTypedOrder", attribute, attributeName, dimension);
    if (!attribute || !this._indices) return;
    const ArrayType = attribute.constructor || Float32Array;
    const values = new ArrayType(this._indices.length * dimension);
    for (let i = 0; i < this._indices.length; i++) {
      const index = this._indices[i];
      if ((dimension * index + dimension) > attribute.length) {
        this._geometry.deleteAttribute(attributeName);
        return;
      }
      const sourceOffset = dimension * index;
      const targetOffset = dimension * i;
      for (let j = 0; j < dimension; ++j) {
        values[targetOffset + j] = attribute[sourceOffset + j];
      }
    }
    setGeometryAttribute(this._geometry, attributeName, values, dimension, false);
  }

  /**
   * Apply the points and optional replacement topology from a single Hydra sync.
   * When the topology changes, expand the new points only against the new indices.
   */
  updateGeometry(points, indices, coarseFaceParams) {
    if (indices === undefined) {
      this.updatePoints(points);
      this._interface.prepareMeshMaterialGeometry(this._mesh);
      this._refreshWireObject();
      return;
    }
    this._points = copyFloatSample(this._points, points);
    this.updateIndices(indices, coarseFaceParams, true);
  }

  updateIndices(indices, coarseFaceParams, topologyChanged = false) {
    this._interface.meshesToCommit.add(this);
    return timeHydraUpdate(`Hydra updateIndices ${this.usdPath}`, () => {
      if (coarseFaceParams) {
        const previous = this._geometry.userData.usdCoarseFaceParams;
        let same = !topologyChanged && previous?.length === coarseFaceParams.length;
        for (let i = 0; same && i < previous.length; i++) same = previous[i] === coarseFaceParams[i];
        // Runtime lookup data must not become exported geometry extras.
        if (!same) Object.defineProperty(this._geometry.userData,'usdCoarseFaceParams',{value:Int32Array.from(coarseFaceParams),writable:true,configurable:true});
      }
      if (debugMeshes) console.log("updateIndices", indices);
      let unchanged = !topologyChanged && this._indices && this._indices.length === indices?.length;
      for (let i = 0; unchanged && i < indices.length; i++) unchanged = this._indices[i] === indices[i];
      if (unchanged) {
        // updatePoints already refreshes positions/normals. Keep unchanged UV,
        // color and custom-primvar buffers across deforming animation frames.
        // Tangent preparation and wire overlays still depend on the new points.
        this._interface.prepareMeshMaterialGeometry(this._mesh);
        this._refreshWireObject();
        this._applyVisibilityState();
        return;
      }
      if (this._indices && this._indices.length !== indices?.length) {
        // Three releases uploaded vertex buffers through the geometry's dispose
        // event. Release the old layout while its attributes are still attached.
        this._geometry.dispose();
      }
      this._invalidateGeneratedTangents();
      this._indices = copyIndexArray(indices);
      if (!this._indices) {
        this._geometry.deleteAttribute('position');
        this._setNormalAttribute();
        this._geometry.deleteAttribute('color');
        this._geometry.deleteAttribute('uv');
        this._geometry.deleteAttribute('tangent');
        delete this._geometry.attributes.uv2;
        return;
      }
      const vertexCount = (this._points?.length || 0) / 3;
      const used = new Uint8Array(vertexCount);
      for (const index of this._indices) used[index] = 1;
      this._fullyReferencedLength = used.includes(0) ? -1 : vertexCount * 3;
      this.updateOrder(this._points, 'position');
      this._applyNormalStateForGeometry();
      if (this._colors) {
        this.updateOrder(this._colors, 'color');
      }
      if (this._uvs) {
        this.updateOrder(this._uvs, 'uv', 2);
        this._geometry.attributes.uv2 = this._geometry.attributes.uv;
      }
      if (this._constantTangent) {
        this._applyConstantTangent();
      } else if (this._tangents && (this._tangentInterpolation === 'vertex' || this._tangentInterpolation === 'varying')) {
        this.updateOrder(this._tangents, 'tangent', this._tangentDimension);
      } else {
        this._geometry.deleteAttribute('tangent');
      }
      for (const [name, primvar] of this._primvars) {
        if (primvar.interpolation === 'vertex' || primvar.interpolation === 'varying') {
          this.updateTypedOrder(primvar.values, `primvars:${name}`, primvar.itemSize);
        }
      }
      this._interface.prepareMeshMaterialGeometry(this._mesh);
      this._refreshWireObject();
      this._applyVisibilityState();
    });
  }

  /**
   * Sets the transform of the mesh.
   * @param {Iterable<number>} matrix - The 4x4 matrix to set on the mesh.
   */
  setTransform(matrix) {
    this._mesh.matrix.fromArray(matrix);
    this._mesh.matrixWorldNeedsUpdate = true;
    this._mesh.matrixAutoUpdate = false;
    if (this._wireObject) {
      this._wireObject.matrix.copy(this._mesh.matrix);
      this._wireObject.matrixWorldNeedsUpdate = true;
      this._wireObject.matrixAutoUpdate = this._mesh.matrixAutoUpdate;
    }
  }

  setInstanceTransforms(matrices, count = 0, instanced = count > 0 || !!this._isInstanced, primvars = []) {
    if (!this._mesh) return;
    this._isInstanced = Boolean(instanced);
    if (updateInstancePrimvars(this._geometry, primvars)) {
      // Only fallback materials read displayColor implicitly. A primvar on
      // the prototype takes precedence over the instancer at any interpolation.
      if (!this._primvars.has('displayColor')) {
        const color = getInstancePrimvar(this._geometry, 'displayColor');
        if (color?.itemSize === 3) {
          this._geometry.setAttribute('color', color);
          this._ownedMaterial.color.setRGB(1, 1, 1);
          this._ownedMaterial.vertexColors = true;
          this._ownedMaterial.needsUpdate = true;
        } else if (this._geometry.getAttribute('color')?.isInstancedBufferAttribute) {
          this._geometry.deleteAttribute('color');
          this._ownedMaterial.color.setHex(fallbackMeshColor);
          this._ownedMaterial.vertexColors = false;
          this._ownedMaterial.needsUpdate = true;
        }
      }
      this._interface.prepareMeshMaterialGeometry(this._mesh);
    }
    const instanceCount = Number(count) || 0;
    if (instanceCount <= 0) {
      this._disposeInstancedMesh();
      this._applyVisibilityState();
      return;
    }

    if (!this._instancedMesh || this._instancedMesh.count !== instanceCount) {
      this._disposeInstancedMesh();
      this._instancedMesh = new InstancedMesh(this._geometry, this._mesh.material, instanceCount);
      this._installMeshHooks(this._instancedMesh);
      this._instancedMesh.name = `${this._mesh.name}_instances`;
      this._instancedMesh.castShadow = surfaceShadowCasting(this._mesh);
      this._instancedMesh.receiveShadow = this._mesh.receiveShadow;
      this._instancedMesh.matrixAutoUpdate = false;
      this._instancedMesh.userData.usdPath = this._id;
      this._instancedMesh.userData.usdInstanced = true;
      this._interface.config.usdRoot.add(this._instancedMesh);
    }

    this._instancedMesh.material = this._mesh.material;
    prepareVolumeProxyShadows(this._instancedMesh);
    this._mesh.visible = false;
    this._applyVisibilityState();

    // USD's row-vector matrices already have the memory order Three expects here.
    this._instancedMesh.instanceMatrix.array.set(matrices);
    this._instancedMesh.instanceMatrix.needsUpdate = true;
    this._instancedMesh.computeBoundingBox?.();
    this._instancedMesh.computeBoundingSphere?.();
  }

  _disposeInstancedMesh() {
    if (!this._instancedMesh) return;
    if (this._instancedMesh.parent) {
      this._instancedMesh.parent.remove(this._instancedMesh);
    }
    this._instancedMesh.dispose?.();
    this._instancedMesh = null;
  }

  _installMeshHooks(mesh) {
    mesh.userData.usdPath = this._id;
    mesh.userData.usdHydraMaterialSide = this._side;
    mesh.userData.usdHydraFallbackMaterial = () => this._ownedMaterial;
    mesh.userData.usdHydraApplyMaterialSide = (material, hydraMaterial) => this._applyMaterialSide(material, hydraMaterial);
    mesh.userData.usdHydraReleaseMaterialSide = material => {
      this._materialSideClones.get(material)?.dispose();
      this._materialSideClones.delete(material);
    };
    // MaterialX can complete after native commit created the visible batch.
    mesh.userData.usdHydraMaterialChanged = () => this.commit();
    mesh.userData.usdHydraSetMaterialPending = (materialId, pending) => this._setMaterialPending(materialId, pending);
  }

  _setMaterialPending(materialId, pending) {
    if (!materialId) return;
    if (pending) {
      this._pendingMaterialIds.add(materialId);
    } else {
      this._pendingMaterialIds.delete(materialId);
    }
    this._applyVisibilityState();
  }

  _disposeMaterialSideClones() {
    for (const material of this._materialSideClones.values()) {
      material.dispose?.();
    }
    this._materialSideClones.clear();
  }

  _hasRenderableGeometry() {
    const position = this._geometry?.getAttribute?.('position') || this._geometry?.attributes?.position;
    const positionCount = position?.count || 0;
    if (positionCount <= 0) return false;

    for (const attribute of Object.values(this._geometry?.attributes || {})) {
      if (!attribute) continue;
      const required = attribute.isInstancedBufferAttribute
        ? Math.ceil((this._instancedMesh?.count || 0) / attribute.meshPerAttribute)
        : positionCount;
      if (attribute.count < required) {
        return false;
      }
    }

    for (const group of this._geometry?.groups || []) {
      if ((group.start + group.count) > positionCount) {
        return false;
      }
    }

    return true;
  }

  _applyVisibilityState() {
    const visible = this._visible && this._interface.isRenderTagIncluded(this._renderTag) && this._pendingMaterialIds.size === 0 && this._hasRenderableGeometry();
    if (this._mesh) {
      this._mesh.visible = !this._isInstanced && visible;
      this._mesh.userData.usdRenderTag = this._renderTag;
    }
    if (this._instancedMesh) {
      this._instancedMesh.visible = visible;
      this._instancedMesh.userData.usdRenderTag = this._renderTag;
    }
    if (this._wireObject) {
      this._wireObject.visible = visible && !this._isInstanced;
      this._wireObject.userData.usdRenderTag = this._renderTag;
    }
  }

  _updateMeshSideState() {
    if (this._mesh) {
      this._mesh.userData.usdHydraMaterialSide = this._side;
    }
    if (this._instancedMesh) {
      this._instancedMesh.userData.usdHydraMaterialSide = this._side;
    }
  }

  _applyMaterialSide(material, hydraMaterial = null) {
    if (!material) return material;
    // Bounded media integrate from back faces through their box, independent of
    // the USD mesh's surface culling mode.
    if (material.isBoundedVolumeNodeMaterial) return material;
    if (Array.isArray(material)) {
      return material.map(entry => this._applyMaterialSide(entry, hydraMaterial));
    }
    if (material === this._ownedMaterial || material.userData?.usdHydraMeshOwner === this._id ||
        !hydraMaterial?.requiresMaterialSideVariants?.()) {
      if (material.side !== this._side) {
        material.side = this._side;
        material.needsUpdate = true;
      }
      return material;
    }

    let clone = this._materialSideClones.get(material);
    if (!clone) {
      clone = material.clone();
      clone.userData.usdHydraSideCloneOf = material.uuid;
      this._materialSideClones.set(material, clone);
    } else {
      clone.copy(material);
      clone.userData.usdHydraSideCloneOf = material.uuid;
    }
    // NodeMaterial.copy in r185 skips inherited accessors, including alphaTest.
    // Sidedness copies must retain the authored cutout, just like WebGL copies.
    clone.alphaTest = material.alphaTest;
    clone.alphaClip = material.alphaClip;
    if (material.userData.usdGltfMaterial) clone.userData.usdGltfMaterial = material.userData.usdGltfMaterial;
    installPreviewPrimvarShader(clone);
    clone.side = this._side;
    clone.needsUpdate = true;
    return clone;
  }

  _applyCullSideToMeshes() {
    this._updateMeshSideState();
    let refreshedMaterialAssignments = false;
    if (this._mesh) {
      refreshedMaterialAssignments = this._interface.refreshMeshMaterialAssignments(this._mesh);
      if (!refreshedMaterialAssignments) {
        this._mesh.material = this._applyMaterialSide(this._mesh.material);
      }
    }
    if (this._instancedMesh) {
      this._instancedMesh.material = this._mesh?.material;
    }
  }

  _setNormalAttribute(values) {
    const hadNormals = this._geometry.hasAttribute('normal');
    if (values) setGeometryAttribute(this._geometry, 'normal', values, 3, false);
    else this._geometry.deleteAttribute('normal');

    // Updating the vertex buffer leaves the shader layout intact.
    if (hadNormals !== Boolean(values)) {
      const materials = this._mesh?.material;
      for (const material of Array.isArray(materials) ? materials : [materials]) {
        if (material) material.needsUpdate = true;
      }
    }
    this._interface.prepareMeshMaterialGeometry(this._mesh);
  }

  _invalidateGeneratedTangents() {
    if (!this._geometry.userData.usdHydraGeneratedTangents) return;
    this._geometry.deleteAttribute('tangent');
    delete this._geometry.userData.usdHydraGeneratedTangents;
  }

  setCullStyle(doubleSided, cullStyle) {
    const side = cullStyleToThreeSide(Boolean(doubleSided), String(cullStyle || "dontCare"));
    if (side === this._side) return;
    this._side = side;
    this._applyCullSideToMeshes();
  }

  setVisibilityState(visible, renderTag = 'geometry') {
    this._interface.meshesToCommit.add(this);
    this._visible = Boolean(visible);
    this._renderTag = String(renderTag || 'geometry');
    this._applyVisibilityState();
  }

  /**
   * Sets automatically generated normals on the mesh. Should only be used if there are no authored normals.
   * @param {} normals 
   */
  updateNormals(normals) {
    this._interface.meshesToCommit.add(this);
    return timeHydraUpdate(`Hydra updateNormals ${this.usdPath}`, () => {
      this._invalidateGeneratedTangents();
      this._hasAuthoredNormals = false;
      this._orderedNormals = undefined;
      this._constantNormal = undefined;
      this._indexedNormals = copyFloatSample(this._indexedNormals, normals);
      this.updateOrder(this._indexedNormals, 'normal');
    });
  }

  updateOrderedNormals(normals) {
    this._interface.meshesToCommit.add(this);
    return timeHydraUpdate(`Hydra updateOrderedNormals ${this.usdPath}`, () => {
      this._invalidateGeneratedTangents();
      this._hasAuthoredNormals = false;
      this._indexedNormals = undefined;
      this._constantNormal = undefined;
      this._orderedNormals = Float32Array.from(normals);
      this._setNormalAttribute(this._orderedNormals);
    });
  }

  _applyNormalStateForGeometry() {
    if (this._indexedNormals) {
      this.updateOrder(this._indexedNormals, 'normal');
      return;
    }

    if (this._constantNormal) {
      this._applyConstantNormal();
      return;
    }

    if (this._orderedNormals) {
      const position = this._geometry.getAttribute('position');
      if (position?.count && this._orderedNormals.length === position.count * 3) {
        this._setNormalAttribute(this._orderedNormals);
      } else {
        this._setNormalAttribute();
      }
    }
  }

  _applyConstantNormal() {
    if (!this._constantNormal) return;
    const position = this._geometry.getAttribute('position');
    if (!position?.count) return;

    const values = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) {
      values[i * 3 + 0] = this._constantNormal[0];
      values[i * 3 + 1] = this._constantNormal[1];
      values[i * 3 + 2] = this._constantNormal[2];
    }
    this._setNormalAttribute(values);
  }

  setNormals(data, interpolation) {
    this._invalidateGeneratedTangents();
    this._hasAuthoredNormals = true;
    this._constantNormal = undefined;

    if (interpolation === 'facevarying') {
      // The UV buffer has already been prepared on the C++ side, so we just set it
      this._indexedNormals = undefined;
      this._orderedNormals = Float32Array.from(data);
      this._setNormalAttribute(this._orderedNormals);
    } else if (interpolation === 'vertex' || interpolation === 'varying') {
      // Per-point data is sorted into the expanded triangle order.
      this._orderedNormals = undefined;
      this._indexedNormals = Float32Array.from(data);
      this.updateOrder(this._indexedNormals, 'normal');
    } else if (interpolation === 'constant' || interpolation === 'uniform') {
      this._indexedNormals = undefined;
      this._orderedNormals = undefined;
      const values = Float32Array.from(data || []);
      if (values.length >= 3) {
        this._constantNormal = values.slice(0, 3);
        this._applyConstantNormal();
      }
    }
  }

  _applyConstantTangent() {
    const count = this._geometry.getAttribute('position')?.count;
    if (!count || !this._constantTangent) return;
    const values = new Float32Array(count * this._tangentDimension);
    for (let i = 0; i < count; i++) values.set(this._constantTangent, i * this._tangentDimension);
    setGeometryAttribute(this._geometry, 'tangent', values, this._tangentDimension);
  }

  setTangents(data, dimension, interpolation) {
    delete this._geometry.userData.usdHydraGeneratedTangents;
    this._constantTangent = undefined;
    this._tangentDimension = Math.max(1, Number(dimension) || 4);
    this._tangentInterpolation = interpolation;
    if (interpolation === 'constant') {
      this._tangents = undefined;
      const values = Float32Array.from(data || []);
      if (values.length >= this._tangentDimension) {
        this._constantTangent = values.slice(0, this._tangentDimension);
        this._applyConstantTangent();
      }
    } else if (interpolation === 'facevarying') {
      this._tangents = undefined;
      setGeometryAttribute(this._geometry, 'tangent', data, this._tangentDimension);
    } else if (interpolation === 'vertex' || interpolation === 'varying') {
      this._tangents = Float32Array.from(data);
      this.updateOrder(this._tangents, 'tangent', this._tangentDimension);
    }
  }

  // This is always called before prims are updated
  setMaterial(materialId) {
    if (debugMaterials) console.log('Setting material on hydra prim: ' + materialId, this._mesh, materialId, this._interface.materials[materialId]);
    if (this._reprStyle === 'points') {
      return;
    }
    const hydraMaterial = this._interface.materials[materialId];
    this._interface.unassignMeshFromMaterials(this._mesh);
    if (hydraMaterial) {
      hydraMaterial.assignToMesh(this._mesh);
      this._applyHydraReprMaterialState();
    }
    else {
      this._interface.rememberPendingMaterialAssignment(materialId, this._mesh);
      if (debugMaterials) console.debug("Material assignment is pending until material sprim arrives", materialId);
    }
  }

  setGeomSubsetMaterial(sections) {
    this._interface.meshesToCommit.add(this);
    //console.log("setting subset material: ", this._id, sections)
    this._geometry.clearGroups();
    this._interface.unassignMeshFromMaterials(this._mesh);
    this._materials = [this._ownedMaterial || defaultMaterial];
    if (this._reprStyle === 'points' || !sections?.length) {
      if (this._mesh && !this._mesh.isPoints) {
        this._mesh.material = this._applyMaterialSide(this._materials[0]);
        this._applyHydraReprMaterialState();
      }
      return;
    }

    for (let i = 0; i < sections.length; i++) {
      const section = sections[i];
      const hydraMaterial = this._interface.materials[section.materialId];
      // Keep every section, including materials Hydra cannot translate and
      // sprims that will arrive later in this draw. Slot indices must stay
      // aligned with the sections when those assignments eventually resolve.
      this._materials.push(hydraMaterial?._material || this._materials[0]);
      this._geometry.addGroup(section.start, section.length, i + 1);
    }

    this._mesh.material = this._materials;
    this._applyCullSideToMeshes();
    this._applyHydraReprMaterialState();
    this._interface.batchMaterialAssignments(this._mesh, () => {
      for (let i = 0; i < sections.length; i++) {
        const hydraMaterial = this._interface.materials[sections[i].materialId];
        if (hydraMaterial) {
          hydraMaterial.assignToMesh(this._mesh, i + 1);
        } else {
          this._interface.rememberPendingMaterialAssignment(sections[i].materialId, this._mesh, i + 1);
        }
      }
    });
    this._applyVisibilityState();
  }

  setDisplayColor(data, interpolation) {
    if (disableMaterials) return;

    // Hydra may deliver primvars after it assigns the authored material. Keep
    // displayColor on mesh-owned fallbacks instead of mutating that shared
    // surface, for every interpolation (including constant and vertex).
    if (Array.isArray(this._mesh.material)) {
      for (let i = 0; i < this._mesh.material.length; i++) {
        if (this._mesh.material[i] === defaultMaterial) this._mesh.material[i] = this._ownedMaterial;
      }
    } else if (this._mesh.material === defaultMaterial) {
      this._mesh.material = this._ownedMaterial;
    }
    const fallbacks = new Set([
      this._ownedMaterial,
      this._ownedPointsMaterial,
      ...[this._mesh.material].flat().filter(material => material?.userData?.usdHydraMeshOwner === this._id),
    ]);
    this._colors = null;
    if (this._geometry.getAttribute('color')?.isInstancedBufferAttribute) this._geometry.deleteAttribute('color');

    if (interpolation === 'constant') {
      this._geometry.deleteAttribute('color');
      for (const material of fallbacks) {
        material.color.fromArray(data);
        if (material.vertexColors) {
          material.vertexColors = false;
          material.needsUpdate = true;
        }
      }
    } else if (interpolation === 'vertex' || interpolation === 'varying' || interpolation === 'facevarying') {
      if (interpolation === 'facevarying') {
        // Hydra already expanded face-varying and uniform colors to triangle order.
        setGeometryAttribute(this._geometry, 'color', data, 3);
      } else {
        this._colors = Float32Array.from(data);
        this.updateOrder(this._colors, 'color');
      }
      for (const material of fallbacks) {
        material.color.setRGB(1, 1, 1);
        if (!material.vertexColors) {
          material.vertexColors = true;
          material.needsUpdate = true;
        }
      }
    } else {
      if (warningMessagesToCount.has(interpolation)) {
        warningMessagesToCount.set(interpolation, warningMessagesToCount.get(interpolation) + 1);
      } else {
        warningMessagesToCount.set(interpolation, 1);
        console.warn(`Unsupported displayColor interpolation type '${interpolation}'.`);
      }
    }
    this.setGenericPrimvar('displayColor', data, 3, interpolation);
  }

  setUV(data, dimension, interpolation) {
    // TODO: Support multiple UVs. For now, we simply set uv = uv2, which is required when a material has an aoMap.
    this._invalidateGeneratedTangents();
    this._uvs = null;

    if (interpolation === 'facevarying') {
      // The UV buffer has already been prepared on the C++ side, so we just set it
      setGeometryAttribute(this._geometry, 'uv', data, dimension);
    } else if (interpolation === 'vertex' || interpolation === 'varying') {
      // Per-point data is sorted into the expanded triangle order.
      this._uvs = Float32Array.from(data);
      this.updateOrder(this._uvs, 'uv', 2);
    }

    if (this._geometry.hasAttribute('uv'))
      this._geometry.attributes.uv2 = this._geometry.attributes.uv;
    this._interface.prepareMeshMaterialGeometry(this._mesh);
  }

  setGenericPrimvar(name, data, dimension, interpolation) {
    const attributeName = `primvars:${name}`;
    const itemSize = Math.max(1, Number(dimension) || 1);
    const values = ArrayBuffer.isView(data) ? data.slice() : Float32Array.from(data || []);
    this._primvars.set(name, { values, itemSize, interpolation });
    if (this._mesh.userData.usdPrimvars) delete this._mesh.userData.usdPrimvars[name];

    if (interpolation === 'constant') {
      this._mesh.userData.usdPrimvars ??= {};
      this._mesh.userData.usdPrimvars[name] = Array.from(values);
      this._geometry.deleteAttribute(attributeName);
    } else if (interpolation === 'facevarying') {
      setGeometryAttribute(this._geometry, attributeName, values, itemSize, false);
    } else if (interpolation === 'vertex' || interpolation === 'varying') {
      this.updateTypedOrder(values, attributeName, itemSize);
    }
    this._interface.prepareMeshMaterialGeometry(this._mesh);
  }

  updatePrimvar(name, data, dimension, interpolation) {
    this._interface.meshesToCommit.add(this);
    return timeHydraUpdate(`Hydra updatePrimvar ${name} ${this.usdPath}`, () => {
      if (!name) return;

      if (name === 'points') { // || name === 'normals') {
        // Points and normals are set separately
        return;
      }

      // console.log('Setting PrimVar: ' + name + ", interpolation: " + interpolation);

      // Texture coordinates: "st" (else the first set seen) becomes the mesh's uv attribute.
      // Every other set is kept by name, so materials can read it by its primvar name.
      if (name.startsWith('st') || HydraMesh.PRIMARY_UV_NAMES.has(name)) {
        if (name !== 'st') this.setGenericPrimvar(name, data, dimension, interpolation);
        const source = this._mesh.userData.usdUvSource;
        if (name === 'st' || !source || source === name || (source !== 'st' && !source.startsWith('st') && HydraMesh.PRIMARY_UV_NAMES.has(name))) {
          this._mesh.userData.usdUvSource = name;
          this.setUV(data, dimension, interpolation);
        }
        return;
      }

      switch (name) {
        case 'displayColor':
          this.setDisplayColor(data, interpolation);
          break;
        case 'uv':
        case "UVMap":
        case "uvmap":
        case "uv0":
        case "UVW":
        case "uvw":
        case "map1":
          this.setUV(data, dimension, interpolation);
          break;
        case "normals":
          this.setNormals(data, interpolation);
          break;
        case "tangent":
        case "tangents":
          this.setTangents(data, dimension, interpolation);
          break;
        case "rest":
          this.setGenericPrimvar(name, data, dimension, interpolation);
          break;
        default:
          this.setGenericPrimvar(name, data, dimension, interpolation);
      }
    });
  }

  updatePoints(points) {
    return timeHydraUpdate(`Hydra updatePoints ${this.usdPath}`, () => {
      this._invalidateGeneratedTangents();
      const positionCount = this._geometry.getAttribute('position')?.count;
      this._points = copyFloatSample(this._points, points);
      this.updateOrder(this._points, 'position');
      if (positionCount !== this._geometry.getAttribute('position')?.count ||
          !this._geometry.hasAttribute('normal')) {
        this._applyNormalStateForGeometry();
      }
      if (this._constantTangent) {
        this._applyConstantTangent();
      } else if (this._tangents && (this._tangentInterpolation === 'vertex' || this._tangentInterpolation === 'varying')) {
        this.updateOrder(this._tangents, 'tangent', this._tangentDimension);
      } else {
        const position = this._geometry.getAttribute('position');
        const tangent = this._geometry.getAttribute('tangent');
        if (position?.count && tangent?.count !== position.count) {
          this._geometry.deleteAttribute('tangent');
        }
      }
      this._applyVisibilityState();
    });
  }

  commit() {
    if (this._instancedMesh && this._mesh) {
      this._instancedMesh.material = this._mesh.material;
      prepareVolumeProxyShadows(this._instancedMesh);
    }
    this._applyVisibilityState();
  }

}

let warningMessagesToCount = new Map();

/** @type {MeshPhysicalMaterial} */
let defaultMaterial;

class HydraMaterial {
  // Defaults from OpenUSD usdShaders/shaders/shaderDefs.usda. Hydra's network
  // payload can omit unauthored inputs even for a valid PreviewSurface terminal.
  static usdPreviewDefaults = {
    diffuseColor: [0.18, 0.18, 0.18],
    emissiveColor: [0, 0, 0],
    metallic: 0,
    roughness: 0.5,
    clearcoat: 0,
    clearcoatRoughness: 0.01,
    opacity: 1,
    opacityThreshold: 0,
    ior: 1.5,
  };

  // Maps USD preview material texture names to Three.js MeshPhysicalMaterial names
  static usdPreviewToMeshPhysicalTextureMap = {
    'diffuseColor': 'map',
    'clearcoat': 'clearcoatMap',
    'clearcoatRoughness': 'clearcoatRoughnessMap',
    'emissiveColor': 'emissiveMap',
    'occlusion': 'aoMap',
    'roughness': 'roughnessMap',
    'metallic': 'metalnessMap',
    'normal': 'normalMap',
    'opacity': 'alphaMap',
    'specularColor': 'specularColorMap',
    transmission:'transmissionMap',thickness:'thicknessMap',
  };

  static usdPreviewToColorSpaceMap = {
    'diffuseColor': SRGBColorSpace,
    'emissiveColor': SRGBColorSpace,
    'specularColor': SRGBColorSpace,
    'opacity': LinearSRGBColorSpace,
  };

  // Maps USD preview material property names to Three.js MeshPhysicalMaterial names
  static usdPreviewToMeshPhysicalMap = {
    'clearcoat': 'clearcoat',
    'clearcoatRoughness': 'clearcoatRoughness',
    'diffuseColor': 'color',
    'emissiveColor': 'emissive',
    'ior': 'ior',
    'metallic': 'metalness',
    'opacity': 'opacity',
    'roughness': 'roughness',
    'opacityThreshold': 'alphaTest',
    transmission:'transmission',thickness:'thickness',attenuationColor:'attenuationColor',attenuationDistance:'attenuationDistance',dispersion:'dispersion',emissiveIntensity:'emissiveIntensity',
  };

  constructor(id, hydraInterface, {counted = true} = {}) {
    this._id = id;
    this._syncRevision = 0;
    this._disposed = false;
    this._nodes = {};
    this._resolvedAssetPaths = new Map();
    this._materialXDocuments = [];
    this._previewDisplacementNodes = [];
    this._mdlDocument = null;
    this._useMeshFallback = false;
    this._interface = hydraInterface;
    if (!defaultMaterial) {
      defaultMaterial = new MeshStandardMaterial({
        side: DoubleSide,
        color: new Color(0xf2f2f2),
        roughness: 0.65,
        metalness: 0,
        // envMap: window.envMap,
        name: 'DefaultMaterial',
      });
    }
    // proper color when materials are disabled
    if (disableMaterials)
      defaultMaterial.color = new Color(0x999999);

    /** @type {MeshPhysicalMaterial} */
    this._material = defaultMaterial;
    this._meshAssignments = new Map();
    this._sideCounts = new Map();
    this._assignmentRevision = 0;
    this._ready = id === "";
    this._hasResolvedMaterial = id === "";
    if (counted) this._interface.diagnostics.materialSPrims++;

    if (debugMaterials) console.log("Hydra Material", this)
  }

  assignToMesh(mesh, materialIndex = null) {
    this._interface.diagnostics.materialAssignments++;
    const wasMixed = this.requiresMaterialSideVariants();
    let assignment = this._meshAssignments.get(mesh);
    if (!assignment) {
      assignment = { indices: new Set(), side: mesh.userData?.usdHydraMaterialSide };
      this._meshAssignments.set(mesh, assignment);
      this._countSide(assignment.side, 1);
      let materials = this._interface.meshMaterials.get(mesh);
      if (!materials) this._interface.meshMaterials.set(mesh, materials = new Set());
      materials.add(this);
    }
    assignment.indices.add(materialIndex);
    if (!this._ready && !this._hasResolvedMaterial) {
      this._setMeshMaterialPending(mesh, true);
      return;
    }
    // Only crossing between shared and per-side materials affects other meshes.
    if (wasMixed !== this.requiresMaterialSideVariants()) this._applyMaterialToAssignedMeshes();
    else this._applyMaterialToMesh(mesh, materialIndex);
  }

  unassignMesh(mesh) {
    const assignment = this._meshAssignments.get(mesh);
    if (!assignment) return;
    const wasMixed = this.requiresMaterialSideVariants();
    this._countSide(assignment.side, -1);
    this._meshAssignments.delete(mesh);
    this._interface.meshMaterials.get(mesh)?.delete(this);
    this._setMeshMaterialPending(mesh, false);
    if (wasMixed !== this.requiresMaterialSideVariants()) this._applyMaterialToAssignedMeshes();
  }

  dispose() {
    this._disposed = true;
    this._syncRevision++;
    const previous = this._material;
    // USD variant resync can retire a material before its replacement is ready.
    // Detach its textures from live/retired meshes before freeing GPU resources.
    this._useMeshFallback = true;
    this._applyMaterialToAssignedMeshes();
    for (const [mesh, {indices}] of this._meshAssignments) {
      this._interface.meshMaterials.get(mesh)?.delete(this);
      for (const index of indices) this._interface.rememberPendingMaterialAssignment(this._id, mesh, index);
    }
    this._meshAssignments.clear();
    this._sideCounts.clear();
    disposeMaterialResources(previous);
    this._material = null;
  }

  _setMeshMaterialPending(mesh, pending) {
    mesh?.userData?.usdHydraSetMaterialPending?.(this._id, pending);
  }

  _applyMaterialToMesh(mesh, materialIndex) {
    const applyMaterialSide = mesh.userData?.usdHydraApplyMaterialSide;
    // The empty-path sprim is Hydra's shared fallback, not an authored surface.
    // Reapplying its assignments must retain each mesh's displayColor material.
    const sourceMaterial = this._id === '' || this._useMeshFallback
      ? mesh.userData.usdHydraFallbackMaterial?.() || defaultMaterial : this._material;
    const material = this._interface.materialAssignmentVariant(mesh, this, () =>
      typeof applyMaterialSide === 'function' ? applyMaterialSide(sourceMaterial, this) : sourceMaterial);

    if (materialIndex === null || materialIndex === undefined) {
      mesh.material = material;
      this._setMeshMaterialPending(mesh, false);
      this._interface.refreshMaterialGeometry(mesh);
      return;
    }

    if (Array.isArray(mesh.material)) {
      mesh.material[materialIndex] = material;
      this._setMeshMaterialPending(mesh, false);
      this._interface.refreshMaterialGeometry(mesh);
      return;
    }

    mesh.material = material;
    this._setMeshMaterialPending(mesh, false);
    this._interface.refreshMaterialGeometry(mesh);
  }

  _applyMaterialToAssignedMeshes() {
    this._assignmentRevision++;
    if (!this._ready && !this._hasResolvedMaterial) {
      for (const mesh of this._meshAssignments.keys()) {
        this._setMeshMaterialPending(mesh, true);
      }
      return;
    }
    for (const [mesh, {indices}] of this._meshAssignments) {
      this._interface.batchMaterialAssignments(mesh, () => {
        for (const index of indices) this._applyMaterialToMesh(mesh, index);
      });
    }
  }

  _countSide(side, delta) {
    if (typeof side !== 'number') return;
    const count = (this._sideCounts.get(side) || 0) + delta;
    if (count) this._sideCounts.set(side, count);
    else this._sideCounts.delete(side);
  }

  requiresMaterialSideVariants() {
    return this._sideCounts.size > 1;
  }

  refreshAssignments(mesh) {
    const assignment = this._meshAssignments.get(mesh);
    const side = mesh.userData?.usdHydraMaterialSide;
    const wasMixed = this.requiresMaterialSideVariants();
    this._countSide(assignment.side, -1);
    this._countSide(side, 1);
    assignment.side = side;
    if (wasMixed !== this.requiresMaterialSideVariants()) this._applyMaterialToAssignedMeshes();
    else if (this._ready || this._hasResolvedMaterial) {
      this._assignmentRevision++;
      this._interface.batchMaterialAssignments(mesh, () => {
        for (const index of assignment.indices) this._applyMaterialToMesh(mesh, index);
      });
    }
  }

  beginMaterialSync() {
    this._syncRevision++;
    this._ready = false;
    this._nodes = {};
    this._resolvedAssetPaths.clear();
    this._materialXDocuments = [];
    this._previewDisplacementNodes = [];
    this._mdlDocument = null;
    this._useMeshFallback = false;
    if (!this._hasResolvedMaterial) {
      this._applyMaterialToAssignedMeshes();
    }
  }

  clearMaterial() {
    this.beginMaterialSync();
    this._useMeshFallback = true;
    this._publishMaterial(defaultMaterial);
  }

  static canonicalAssetPath(path) {
    return String(path ?? "")
      .replace(/\\/g, "/")
      .replace(/^\/+(?=\.?\/)/, "")
      .replace(/^(?:\.\/)+/, "")
      .replace(/\/\.\//g, "/");
  }

  static missingMaterialXNodeDefs(xml) {
    if (typeof DOMParser === "undefined") return [];
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    const root = doc.documentElement;
    if (!root || root.nodeName.toLowerCase() === "parsererror") return [];

    const declared = new Set([...root.querySelectorAll("nodedef[name]")]
      .map(node => node.getAttribute("name"))
      .filter(Boolean));
    const referenced = new Set([...root.querySelectorAll("[nodedef]")]
      .map(node => node.getAttribute("nodedef"))
      .filter(Boolean));
    return [...referenced].filter(name => !declared.has(name));
  }

  async _withAuthoredMaterialXDefinitions(xml) {
    const missingNodeDefs = new Set(HydraMaterial.missingMaterialXNodeDefs(xml));
    // HdMtlx omits nodedef on a custom terminal node. Sdr's source-asset
    // identifier retains its authored subIdentifier, including that terminal.
    const customShaderPaths = [];
    for (const [path, node] of Object.entries(this._nodes)) {
      const custom = /<([^<>]+)><mtlx>$/.exec(String(node.identifier || ""));
      if (custom) {
        missingNodeDefs.add(custom[1]);
        customShaderPaths.push(path);
      }
    }
    if (!missingNodeDefs.size) return xml;

    const definitions = await materialXDefinitionsFor(this._interface.registry, [...missingNodeDefs], customShaderPaths);
    if (!definitions) return xml;

    return xml.replace(/(<materialx\b[^>]*>)/, `$1\n${definitions}`);
  }

  _rememberResolvedAssetPath(authoredPath, resolvedPath) {
    if (!authoredPath || !resolvedPath) {
      return;
    }

    const authored = String(authoredPath);
    const canonical = HydraMaterial.canonicalAssetPath(authored);
    for (const key of [
      authored,
      canonical,
      canonical.replace(/^\/+/, ""),
      canonical.replace(/^\/?(?:\.\.\/)+/, ""),
      `./${canonical}`,
      `/./${canonical}`,
    ]) {
      this._resolvedAssetPaths.set(key, String(resolvedPath));
    }
  }

  _resolveMaterialTexturePath(authoredPath) {
    if (!authoredPath) {
      return "";
    }

    const authored = String(authoredPath);
    const isAbsoluteUrl = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(authored);
    const isPackageInternalUrl = /\.[a-z0-9]+(?:\?[^[]*)?\[[^\]]+\]/i.test(authored);

    const candidates = this._interface.registry.materialResourcePathCandidates(authored);
    for (const candidate of candidates) {
      const resolved = this._resolvedAssetPaths.get(candidate)
        || this._resolvedAssetPaths.get(HydraMaterial.canonicalAssetPath(candidate));
      if (resolved) return resolved;
    }

    for (const candidate of candidates) {
      const resolved = this._interface.registry.resolveResourcePath(candidate);
      if (resolved) return resolved;
    }

    if (isAbsoluteUrl && !isPackageInternalUrl) {
      return authored;
    }

    return "";
  }

  updateNode(networkId, path, parameters) {
    if (debugTextures) console.log('Updating Material Node: ' + networkId + ' ' + path, parameters);
    this._interface.diagnostics.materialNodes++;
    this._nodes[path] = parameters;
    if (networkId === 'surface' &&
        this._materialXDocuments.some(document => document.terminal === 'displacement') &&
        !this._materialXDocuments.some(document => document.terminal === 'surface')) {
      this._previewDisplacementNodes.push(JSON.stringify([path, parameters]));
    }
    this._rememberResolvedAssetPath(parameters?.file, parameters?.resolvedPath);
    // TODO: Replace the bridge's string-suffixed asset metadata keys with a
    // structured asset-parameter payload in a future C++/JS bridge revision.
    for (const key of Object.keys(parameters || {})) {
      if (!key.endsWith(':resolvedPath')) {
        continue;
      }
      const parameterName = key.slice(0, -':resolvedPath'.length);
      this._rememberResolvedAssetPath(parameters?.[parameterName], parameters?.[key]);
    }
  }

  updateMdlMaterial(document) {
    this._mdlDocument = document;
    for (const [input, path] of Object.entries(document?.resolvedPaths || {})) {
      this._rememberResolvedAssetPath(document.inputs?.[input], path);
    }
  }

  updateMaterialXDocument(document) {
    if (debugMaterials) console.log('Updating MaterialX document: ' + this._id, document);
    this._interface.diagnostics.materialXDocuments++;
    const existingIndex = this._materialXDocuments.findIndex(existing => existing.terminal === document?.terminal);
    if (existingIndex >= 0) {
      this._materialXDocuments[existingIndex] = document;
    }
    else {
      this._materialXDocuments.push(document);
    }
  }

  /**
   * The color space of a UsdUVTexture's file: an authored sourceColorSpace of sRGB or raw,
   * else the asset's colorSpace metadata, else the "auto" rule: the image's own gamma or
   * color space metadata, else sRGB for 8-bit images with three or four channels, raw for
   * other 8-bit and float images. 16-bit images and images
   * without a readable header keep the input's default (readers disagree on 16-bit).
   * @returns {string | null} A color space name, or null for the input's default.
   */
  static textureColorSpace(node, texture) {
    const source = String(node.sourceColorSpace || '').split('::').pop().toLowerCase();
    if (source === 'srgb') return 'srgb_texture';
    if (source === 'raw') return 'raw';
    // OpenUSD's "unknown" (and its legacy alias "identity") states that the color space
    // is not known, so the image's own metadata and the auto rule decide.
    const authored = node['colorSpace:file'];
    if (authored && !['unknown', 'identity'].includes(String(authored).split('::').pop().toLowerCase())) return String(authored);
    if (texture.userData?.usdKtx2) return null;
    const encoding = texture.userData?.usdImageEncoding;
    if (!encoding) return null;
    if (encoding.srgb !== undefined) return encoding.srgb ? 'srgb_texture' : 'raw';
    if (encoding.float) return 'raw';
    if (encoding.bitDepth === 8) return encoding.channels >= 3 ? 'srgb_texture' : 'raw';
    return null;
  }

  // UsdUVTexture "black": transparent black outside 0-1. Returned by convertWrap.
  static BLACK_WRAP = 'black';

  convertWrap(usdWrapMode, node = null) {
    // UsdUVTexture's default "useMetadata" uses the file's own wrap opinion, and black
    // without one (Storm reads none from PNG or JPEG either).
    const usdUVTexture = node?.identifier === 'UsdUVTexture';
    const mode = String(usdWrapMode ?? '').split('::').pop();
    if (usdUVTexture && (usdWrapMode === undefined || mode === 'useMetadata' || mode === 'black'))
      return HydraMaterial.BLACK_WRAP;
    if (usdWrapMode === undefined)
      return RepeatWrapping;

    const WRAPPINGS = {
      'repeat': 1000, // RepeatWrapping
      'clamp': 1001, // ClampToEdgeWrapping
      'mirror': 1002, // MirroredRepeatWrapping
      'clamp_to_edge': 1001,
      'mirrored_repeat': 1002,
      'wrap_repeat': 1000,
      'wrap_clamp': 1001,
      'wrap_mirrored_repeat': 1002,
      10497: 1000,
      33071: 1001,
      33648: 1002,
    };

    const name = String(usdWrapMode).split('::').pop();
    if (typeof WRAPPINGS[name] === 'number')
      return WRAPPINGS[name];

    return RepeatWrapping;
  }

  /**
   * @return {Promise<void>}
   */
  async assignTexture(mainMaterial, parameterName, revision = this._syncRevision) {
    const slot = HydraMaterial.usdPreviewToMeshPhysicalTextureMap[parameterName];
    const connection = mainMaterial[parameterName];
    const node = connection?.nodeIn;
    if (!slot || !node) return;
    // specularColor only applies in the specular workflow; metallic is ignored there.
    const specularWorkflow = !!HydraMaterial.parameterValue(mainMaterial.useSpecularWorkflow);
    if (slot === 'specularColorMap' && !specularWorkflow) return;
    if (slot === 'metalnessMap' && specularWorkflow) return;
    if (node.identifier === 'UsdUVTexture') {
      // Fallback values are already linear. Apply the same scale and bias as
      // a decoded sample, then read the output connected to the surface.
      const fallback = Array.isArray(node.fallback) ? node.fallback : [0, 0, 0, 1];
      const rgba = fallback.map((value, i) =>
        value * (node.scale?.[i] ?? 1) + (node.bias?.[i] ?? 0));
      const channel = {r: 0, g: 1, b: 2, a: 3}[connection.inputName];
      connection.fallback = connection.inputName === 'rgb' ? rgba.slice(0, 3) : rgba[channel];
    }
    const file = this._resolveMaterialTexturePath(node.resolvedPath || node.resolvedUrl || node.file);
    if (!file) return;
    try {
      const channel = node.ignoreAlpha ? 'one' : connection.inputName;
      const targetChannel = node.ignoreAlpha ? 3 : { roughnessMap: 1, metalnessMap: 2, aoMap: 0, alphaMap: 1, clearcoatMap: 0, clearcoatRoughnessMap: 1, transmissionMap:0, thicknessMap:1 }[slot];
      const remapScalar = targetChannel !== undefined && (channel !== ['r', 'g', 'b', 'a'][targetChannel] || node.sampleTransform);
      const normalScale = [0, 1, 2].map(i => Number.isFinite(node.scale?.[i]) ? node.scale[i] : 1);
      const normalBias = [0, 1, 2].map(i => Number.isFinite(node.bias?.[i]) ? node.bias[i] : 0);
      const remapNormal = slot === 'normalMap' && (node.identifier === 'UsdUVTexture' || node.scale || node.bias)
        && (normalScale.some(value => value !== 2) || normalBias.some(value => value !== -1));
      const wrapS = this.convertWrap(node.wrapS, node), wrapT = this.convertWrap(node.wrapT, node);
      const allowEncoded = wrapS !== HydraMaterial.BLACK_WRAP && wrapT !== HydraMaterial.BLACK_WRAP;
      const registry = this._interface.registry;
      let compression;
      if (registry.config.textureCompressor && allowEncoded && !remapScalar && !remapNormal) {
        const defaultSrgb = HydraMaterial.usdPreviewToColorSpaceMap[parameterName] === SRGBColorSpace;
        compression = {
          key: '#usd-gpu:' + JSON.stringify([node.sourceColorSpace, node['colorSpace:file'], defaultSrgb, wrapS, wrapT]),
          options(encoding, bytes) {
            if (encoding?.bitDepth !== 8 || bytes.length < 33) return;
            const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            const width = header.getUint32(16), height = header.getUint32(20);
            if (!width || !height || width % 4 || height % 4 || width * height < 1024 ** 2) return;
            const name = HydraMaterial.textureColorSpace(node, {userData: {usdImageEncoding: encoding}});
            const space = resolveColorSpace(name);
            if (space?.matrix || space && space.transfer !== 'srgb' && space.transfer !== 'linear') return;
            return {width, height, wrapS, wrapT, srgb: space ? space.transfer === 'srgb' : name ? false : defaultSrgb};
          },
        };
      }
      const texture = await registry.getTexture(file, !!(remapScalar || remapNormal), allowEncoded, compression);
      if (!texture || this._disposed || revision !== this._syncRevision || !this._material) return;
      // UsdUVTexture applies scale after decoding its color space. With no
      // bias, material factors preserve it exactly without baking the image.
      if(node.identifier==='UsdUVTexture'&&!node.sampleTransform){
        const scale=Array.isArray(node.scale)?node.scale:[1,1,1,1],bias=Array.isArray(node.bias)?node.bias:[0,0,0,0],index={r:0,g:1,b:2,a:3}[channel];
        if(['map','emissiveMap','specularColorMap'].includes(slot)&&channel==='rgb'&&bias.slice(0,3).every(v=>v===0))connection.factor=scale.slice(0,3);
        else if(index!==undefined&&bias[index]===0)connection.factor=scale[index];
      }
      // The base-color map already contributes its alpha; adding an alphaMap
      // here would square it. Resolve by authored source, independent of load order.
      if (slot === 'alphaMap' && channel === 'a' && !mainMaterial.diffuseColor?.nodeIn?.ignoreAlpha && node.file === mainMaterial.diffuseColor?.nodeIn?.file) {
        if (!this._material.alphaClip) this._material.transparent = true;
        connection.loaded = true;
        return;
      }
      const convert = async (texture, forExport = false) => {
        const colorSpaceName = HydraMaterial.textureColorSpace(node, texture);
        const space = resolveColorSpace(colorSpaceName);
        if (space && (space.matrix || !['linear', 'srgb'].includes(space.transfer))) texture = await decodeEncodedTexture(texture);
        let cloned = texture.clone();
        let variants=this._interface.registry.derivedTextureImages.get(texture.source);
        if(!variants)this._interface.registry.derivedTextureImages.set(texture.source,variants=new Map());
        let imageKey;
        try{imageKey=JSON.stringify([parameterName,channel,node.identifier,node.scale,node.bias,node.sampleTransform,node.ignoreAlpha,colorSpaceName,texture.type,texture.format,texture.isDataTexture]);}catch{}
        const cached=imageKey&&variants.get(imageKey);
        if(cached){
          if(cached.data&&!cloned.isDataTexture)cloned=new THREE.DataTexture().copy(cloned);
          cloned.source=cached.source;cloned.type=cached.type;cloned.format=cached.format;cloned.colorSpace=cached.colorSpace;
        }else{
          const target = node.ignoreAlpha ? 3 : { roughnessMap: 1, metalnessMap: 2, aoMap: 0, alphaMap: 1, clearcoatMap: 0, clearcoatRoughnessMap: 1, transmissionMap:0, thicknessMap:1 }[slot];
          if (target !== undefined && (channel !== ['r', 'g', 'b', 'a'][target] || node.sampleTransform || (!texture.isCompressedTexture && texture.format !== RGBAFormat))) {
            // A clone initially shares its Source with the cached texture. Replacing
            // source avoids corrupting other maps that use a different channel.
            const mask = slot === 'alphaMap' && channel === 'a' && !node.sampleTransform ? alphaMaskImage(texture.image) : undefined;
            cloned.source = new THREE.Source(mask || remapTextureSamples(texture.image, channel, target, node.sampleTransform,
              { type: texture.type, format: texture.format }));
          }
          if (slot === 'normalMap' && (node.identifier === 'UsdUVTexture' || node.scale || node.bias)) {
            // UsdUVTexture defaults to identity, while common normal maps explicitly
            // author scale=2 and bias=-1. MDL lookup nodes use their own normal contract.
            const scale = [0, 1, 2].map(i => Number.isFinite(node.scale?.[i]) ? node.scale[i] : 1);
            const bias = [0, 1, 2].map(i => Number.isFinite(node.bias?.[i]) ? node.bias[i] : 0);
            if (scale.some(value => value !== 2) || bias.some(value => value !== -1)) {
              const converted = remapNormalTextureSamples(texture.image, scale, bias, { type: texture.type, format: texture.format });
              if (converted.image.data && !texture.isDataTexture) cloned = new THREE.DataTexture().copy(texture);
              cloned.source = new THREE.Source(converted.image);
              cloned.type = converted.type;
              cloned.format = RGBAFormat;
            }
          }
          if (colorSpaceName && !space) warnOnce(`Unknown texture color space "${colorSpaceName}"; using it without conversion.`);
          if (!colorSpaceName || (!space && texture.userData?.usdKtx2)) {
            cloned.colorSpace = texture.userData?.usdKtx2 ? texture.colorSpace || LinearSRGBColorSpace
              : HydraMaterial.usdPreviewToColorSpaceMap[parameterName] || LinearSRGBColorSpace;
          } else if (!space || (space.transfer === 'linear' && !space.matrix)) {
            cloned.colorSpace = LinearSRGBColorSpace;
          } else if (space.transfer === 'srgb' && !space.matrix) {
            cloned.colorSpace = SRGBColorSpace;
          } else {
            // Other transfer functions and gamuts are converted on the CPU. A gamut only
            // applies to color inputs; scalar and normal inputs take the transfer function.
            const colorInput = ['map', 'emissiveMap', 'specularColorMap'].includes(slot);
            const converted = cloned.isCompressedTexture ? null
              : convertTextureColorSpace(cloned.image, colorInput ? space : { ...space, matrix: null }, { type: cloned.type, format: cloned.format });
            if (converted) {
              if (converted.image.data && !cloned.isDataTexture) cloned = new THREE.DataTexture().copy(cloned);
              cloned.source = new THREE.Source(converted.image);
              cloned.colorSpace = converted.encoding === 'srgb' ? SRGBColorSpace : LinearSRGBColorSpace;
            } else {
              warnOnce(`Cannot convert texture color space "${colorSpaceName}" for this image; using the closest transfer function.`);
              cloned.colorSpace = space.transfer === 'linear' ? LinearSRGBColorSpace : SRGBColorSpace;
            }
          }
          if (target !== undefined && !cloned.isCompressedTexture) cloned.format = RGBAFormat;
          if(imageKey)variants.set(imageKey,{source:cloned.source,type:cloned.type,format:cloned.format,colorSpace:cloned.colorSpace,data:cloned.isDataTexture});
        }
        const uv = node.mdlUV || node.st?.nodeIn;
        // A texture that reads a UV set other than "st" samples its own UV channel;
        // prepareMeshMaterialGeometry points that channel at the set on each mesh.
        const reader = uv?.identifier === 'UsdTransform2d' ? uv.in?.nodeIn : uv;
        const varname = !node.mdlUV && typeof reader?.varname === 'string' ? reader.varname : null;
        if (varname && varname !== 'st' && !forExport) {
          const sets = this._material.userData.usdUvSets ??= {};
          sets[varname] ??= Math.min(3, Object.keys(sets).length + 1);
          cloned.channel = sets[varname];
        }
        const uvMatrix = new THREE.Matrix3();
        // Compressed KTX2 rows keep the file's order; flip lookups for top-first files.
        const flipV = cloned.isCompressedTexture && texture.userData?.usdTopFirst === true;
        if (uv) {
          const rotation = node.mdlUV ? uv.rotation : (uv.rotation || 0) / 180 * Math.PI;
          const [sx, sy] = uv.scale || [1, 1];
          const [tx, ty] = uv.translation || [0, 0];
          const c = Math.cos(rotation || 0), s = Math.sin(rotation || 0);
          // UsdTransform2d: R(rotation, counter-clockwise) * (scale * st) + translation, no pivot.
          // MDL lookups share it; glTF transforms are conjugated with the bottom-left UV origin.
          uvMatrix.set(c * sx, -s * sy, uv.gltf ? tx + s * sy : tx,
            s * sx, c * sy, uv.gltf ? 1 - ty - c * sy : ty, 0, 0, 1);
        }
        const udim=cloned.userData.usdUdim;
        if(udim){
          // Preview-only black borders can later change the sampling matrix.
          // Tile export needs the authored transform before atlas packing.
          cloned.userData={...cloned.userData,usdUdimTransform:uvMatrix.toArray()};
          uvMatrix.premultiply(udimLayout(udim.tiles.map(tile=>({tile}))).matrix);
        }
        const blackS = !!udim || !!cloned.userData.usdUdimTile || wrapS === HydraMaterial.BLACK_WRAP, blackT = !!udim || !!cloned.userData.usdUdimTile || wrapT === HydraMaterial.BLACK_WRAP;
        // three.js has no clamp-to-border. Black wrapping clamps to the edge, and
        // prepareBlackWrap() adds a black border once a mesh samples outside 0-1.
        if ((blackS || blackT) && !forExport && !cloned.isCompressedTexture) {
          cloned.userData = { ...cloned.userData, usdBlackWrap: { s: blackS, t: blackT } };
        }
        if (flipV) uvMatrix.premultiply(new THREE.Matrix3().set(1, 0, 0, 0, -1, 1, 0, 0, 1));
        if (uv || blackS || blackT || flipV) {
          cloned.matrixAutoUpdate = false;
          cloned.matrix.copy(uvMatrix);
        }
        if (uv || udim) setGltfTextureTransform(cloned, uvMatrix);
        cloned.wrapS = blackS ? ClampToEdgeWrapping : wrapS;
        cloned.wrapT = blackT ? ClampToEdgeWrapping : wrapT;
        cloned.needsUpdate = true;
        return cloned;
      };
      const cloned = await convert(texture);
      if (this._disposed || revision !== this._syncRevision || !this._material) return;
      this._interface.registry.exportRecipes.set(cloned, async registry =>
        convert(await registry.getTexture(file, !!(remapScalar || remapNormal), allowEncoded), true));
      this._material[slot] = cloned;
      if (slot === 'metalnessMap') this._material.metalness = 1;
      if (slot === 'roughnessMap') this._material.roughness = 1;
      if (slot === 'emissiveMap') this._material.emissive.setRGB(1, 1, 1);
      if (slot === 'transmissionMap') this._material.transmission = 1;
      if (slot === 'thicknessMap') this._material.thickness = 1;
      if (slot === 'alphaMap' && !this._material.alphaClip) this._material.transparent = true;
      connection.loaded = true;
      this._material.needsUpdate = true;
    } catch (error) {
      if (!this._disposed && !this._interface.registry.httpAbort.signal.aborted) console.warn(`Error loading USD material texture '${file}'.`, error);
    }
  }

  static parameterValue(parameter) {
    return parameter?.nodeIn ? (parameter.loaded ? parameter.factor : parameter.fallback) : parameter;
  }

  /**
   * UsdPreviewSurface specular workflow: specularColor is the reflectance at normal
   * incidence (F0), the reflectance at grazing angles is 1, and metallic is ignored.
   * three.js computes F0 = ((ior - 1) / (ior + 1))^2 * specularColor * specularIntensity.
   */
  applySpecularWorkflow(mainMaterial) {
    if (!HydraMaterial.parameterValue(mainMaterial.useSpecularWorkflow)) return;
    const material = this._material;
    if (!material?.isMeshPhysicalMaterial && !material?.specularColor) return;
    let ior = Number(HydraMaterial.parameterValue(mainMaterial.ior) ?? 1.5);
    if (!(Math.abs(ior - 1) > 1e-3)) {
      // The IOR then only sets F0 in three.js, which specularColor replaces.
      ior = 1.5;
      material.ior = ior;
    }
    const f0 = ((ior - 1) / (ior + 1)) ** 2;
    const connected = !!mainMaterial.specularColor?.nodeIn && !!material.specularColorMap;
    let authored = connected ? [1, 1, 1] : (HydraMaterial.parameterValue(mainMaterial.specularColor) ?? [0, 0, 0]);
    if (!connected && mainMaterial['colorSpace:specularColor']) authored = colorToLinearRec709(authored, mainMaterial['colorSpace:specularColor']);
    material.metalness = 0;
    material.metalnessMap = null;
    material.specularIntensity = 1;
    material.specularColor.setRGB(authored[0] / f0, authored[1] / f0, authored[2] / f0, LinearSRGBColorSpace);
  }

  assignProperty(mainMaterial, parameterName) {
    const name = HydraMaterial.usdPreviewToMeshPhysicalMap[parameterName];
    const parameter = mainMaterial[parameterName];
    const value = HydraMaterial.parameterValue(parameter);
    if (!name || value === undefined) return;
    // Color values may carry their own color space (colorSpace metadata on the input).
    const colorSpace = !parameter?.nodeIn && mainMaterial[`colorSpace:${parameterName}`];
    if (Array.isArray(value) && colorSpace) {
      if (!resolveColorSpace(colorSpace)) warnOnce(`Unknown color space "${colorSpace}" on ${parameterName}; using the value without conversion.`);
      this._material[name] = new Color().fromArray(colorToLinearRec709(value, colorSpace));
    }
    else if (Array.isArray(value)) this._material[name] = new Color().fromArray(value);
    else {
      this._material[name] = value;
      if (name === 'opacity' && value < 1) this._material.transparent = true;
      if (parameterName === 'opacityThreshold' && value > 0) {
        this._material.transparent = false;
        this._material.alphaClip = true;
      }
    }
  }

  updateFinished(type, relationships) {
    this._interface.diagnostics.materialUpdateFinished++;
    const promise = this._updateFinished(type, relationships);
    this._interface.trackMaterialUpdate(promise);
  }

  _publishMaterial(material, previous = this._material) {
    this._material = material;
    this._ready = true;
    this._hasResolvedMaterial = true;
    this._applyMaterialToAssignedMeshes();
    if (previous !== material && previous !== defaultMaterial) {
      for (const mesh of this._meshAssignments.keys()) mesh.userData.usdHydraReleaseMaterialSide?.(previous);
      disposeMaterialResources(previous);
    }
  }

  async _prepareSurfaceGeometry(material) {
    const displacement = this._materialXDocuments.find(document => document.terminal === 'displacement');
    if (material.isNodeMaterial && displacement) {
      const displaced = await this.createMaterialXMaterial(displacement);
      if (displaced?.positionNode) {
        material.positionNode = displaced.positionNode;
        const displacementTerminals = materialXTerminals.get(displaced);
        if (displacementTerminals) {
          materialXTerminals.set(material, new Map([
            ...(materialXTerminals.get(material) || []), ...displacementTerminals,
          ]));
        }
        if (displaced.userData.usdMaterialXRequiresTangents) material.userData.usdMaterialXRequiresTangents = true;
        const bindings = displaced.userData.usdMaterialXPrimvars;
        if (bindings?.length) {
          material.userData.usdMaterialXPrimvars = [...(material.userData.usdMaterialXPrimvars || []), ...bindings];
        }
        material.addEventListener('dispose', () => displaced.dispose());
      } else {
        displaced?.dispose();
      }
    }
    if (material.userData.usdMaterialXRequiresTangents) {
      // Initialize the generator before exposing the shader to the progressive render loop.
      // Geometry preparation reports any generator error.
      await getMikkTSpaceTangents().catch(() => {});
    }
  }

  async _updateFinished(type, relationships) {
    const revision = this._syncRevision;
    const isCurrent = () => !this._disposed && revision === this._syncRevision;
    if (!isCurrent()) return;
    const previewKey = type === 'surface' && this._previewDisplacementNodes?.length
      ? JSON.stringify([this._previewDisplacementNodes, relationships]) : null;
    for (let relationship of relationships) {
      relationship.nodeIn = this._nodes[relationship.inputId];
      relationship.nodeOut = this._nodes[relationship.outputId];
      if (!relationship.nodeIn || !relationship.nodeOut) {
        console.warn('Material relationship references an unknown node.', relationship);
        continue;
      }
      relationship.nodeIn[relationship.inputName] = relationship;
      relationship.nodeOut[relationship.outputName] = relationship;
    }
    if (debugMaterials) console.log('Finalizing Material: ' + this._id);
    if (debugMaterials) console.log("updateFinished", type, relationships)

    if (type === 'surface') this._surfaceSyncRevision = revision;
    if (type === 'displacement') {
      // The bridge reports each terminal in the same sync. A surface owns the
      // assignment and composes displacement, even when it finishes loading later.
      await Promise.resolve();
      if (!isCurrent() || this._surfaceSyncRevision === revision) return;
    }

    const materialXDocument = this._materialXDocuments.find(document => document.terminal === type);
    if (materialXDocument) {
      if (materialXTerminals.has(this._material)) {
        if (await this._updateMaterialXInputs(type, isCurrent)) return;
        if (!isCurrent()) return;
      }
      const materialXMaterial = await this.createMaterialXMaterial(materialXDocument);
      if (isCurrent() && materialXMaterial && type === 'surface') {
        await this._prepareSurfaceGeometry(materialXMaterial);
      } else if (isCurrent() && materialXMaterial?.userData.usdMaterialXRequiresTangents) {
        await getMikkTSpaceTangents().catch(() => {});
      }
      if (!isCurrent()) { disposeMaterialResources(materialXMaterial); return; }
      this._publishMaterial(materialXMaterial || defaultMaterial);
      return;
    }

    const previewSurfaceNode = Object.values(this._nodes).find(node => node.identifier === 'UsdPreviewSurface');
    const adobeNode = Object.values(this._nodes).find(node => node.identifier === 'AdobeStandardMaterial_4_0');
    const mdlPreview = this._mdlDocument ? mdlToPreview(this._mdlDocument) : null;
    if (this._mdlDocument && !mdlPreview && !previewSurfaceNode) {
      this._useMeshFallback = true;
      if (!this._interface.missingMaterialWarnings.has(this._id)) {
        this._interface.missingMaterialWarnings.add(this._id);
        this._interface.diagnostics.materialFallbacks++;
        if (this._interface.diagnostics.unsupportedMaterialIds.length < 20) this._interface.diagnostics.unsupportedMaterialIds.push(this._id);
        console.warn(`USD material '${this._id}' uses an unsupported MDL definition or connected expression; using the mesh fallback.`);
      }
      this._publishMaterial(defaultMaterial);
      return;
    }

    // A universal PreviewSurface cannot encode OmniGlass transmission. Other
    // supported authored surfaces retain priority over MDL approximations.
    const mainMaterialNode = adobeNode ? adobeSurface(adobeNode,HydraMaterial.usdPreviewDefaults) : previewSurfaceNode && mdlPreview?.family !== 'OmniGlass'
      ? { ...HydraMaterial.usdPreviewDefaults, ...previewSurfaceNode }
      : mdlPreview?.main;
    const usingMdl = mainMaterialNode === mdlPreview?.main;
    if (previewSurfaceNode && !usingMdl && mainMaterialNode.opacityMode === 'transparent'
      && !mainMaterialNode.opacity?.nodeIn && HydraMaterial.parameterValue(mainMaterialNode.transmission) > 0) {
      // The scalar PreviewSurface opacity is the fallback for renderers without transmission.
      mainMaterialNode.opacity = 1;
    }

    if (!mainMaterialNode || disableMaterials) {
      this._publishMaterial(defaultMaterial);
      return;
    }

    if (previewKey && !adobeNode && !this._mdlDocument &&
        previewKey === previewDisplacementKeys.get(this._material)) {
      if (await this._updateMaterialXInputs(type, isCurrent)) return;
      if (!isCurrent()) return;
    }

    // TODO: Ideally, we don't recreate the material on every update.
    // Creating a new one requires to also update any meshes that reference it. So we're relying on the C++ side to
    // call this before also calling `setMaterial` on the affected meshes.
    const SurfaceMaterial = this._interface.config.webGpuSupport?.SurfaceMaterial || MeshPhysicalMaterial;
    const material = new SurfaceMaterial({});
    if (type === 'surface' && this._materialXDocuments.some(document => document.terminal === 'displacement')) {
      await this._prepareSurfaceGeometry(material);
      if (!isCurrent()) { disposeMaterialResources(material); return; }
    }
    const previous = this._material;
    this._material = material;
    this._material.side = DoubleSide;
    // split _id
    let _name = this._id;
    let lastSlash = _name.lastIndexOf('/');
    if (lastSlash >= 0)
      _name = _name.substring(lastSlash + 1);
    this._material.name = _name;

    // Assign textures
    const haveRoughnessMap = !!(mainMaterialNode.roughness && mainMaterialNode.roughness.nodeIn);
    const haveMetalnessMap = !!(mainMaterialNode.metallic && mainMaterialNode.metallic.nodeIn);
    const haveOcclusionMap = !!(mainMaterialNode.occlusion && mainMaterialNode.occlusion.nodeIn);

    if (debugMaterials) {
      console.log('Creating Material: ' + this._id, mainMaterialNode, {
        haveRoughnessMap,
        haveMetalnessMap,
        haveOcclusionMap
      });
    }

    // Assign material properties
    for (let key in HydraMaterial.usdPreviewToMeshPhysicalMap) {
      this.assignProperty(mainMaterialNode, key);
    }
    if (!usingMdl) this.applySpecularWorkflow(mainMaterialNode);

    if (!usingMdl) {
      configurePreviewPrimvars(this._material, mainMaterialNode);
      this._interface.config.webGpuSupport?.configurePreviewPrimvars?.(this._material);
    }

    if (usingMdl) {
      const { normalScale, specularColor, ...settings } = mdlPreview.settings;
      Object.assign(this._material, settings);
      if (normalScale) this._material.normalScale.fromArray(normalScale);
      if (specularColor) this._material.specularColor.fromArray(specularColor);
      this._material.userData.usdMdlApproximation = mdlPreview.family;
      this._interface.diagnostics.mdlApproximations++;
    }

    // Publish the authored constants as soon as geometry is ready. Textures
    // refine the same material in place instead of hiding the whole mesh (and
    // every subset) behind the slowest image download.
    this._publishMaterial(material, previous);

    if (!disableTextures) {
      /** @type {Array<Promise<any>>} */
      const texturePromises = [];
      for (let key in HydraMaterial.usdPreviewToMeshPhysicalTextureMap) {
        texturePromises.push(this.assignTexture(mainMaterialNode, key, revision));
      }
      await Promise.all(texturePromises);

      // Each slot already reads its converted channel and keeps its own UV/sampler state.
    }

    if (!isCurrent()) return;
    for (const key in HydraMaterial.usdPreviewToMeshPhysicalMap) {
      this.assignProperty(mainMaterialNode, key);
    }
    if (!usingMdl) this.applySpecularWorkflow(mainMaterialNode);
    if (!usingMdl) {
      configurePreviewPrimvars(this._material, mainMaterialNode);
      this._interface.config.webGpuSupport?.configurePreviewPrimvars?.(this._material);
    }
    this._interface.registry.atlasTextures?.configure(this._material);
    this._material.needsUpdate = true;
    this._applyMaterialToAssignedMeshes();
    if (previewKey) previewDisplacementKeys.set(material, previewKey);
    this._interface.config.requestRender?.();
  }

  async _materialXSource(document) {
    const target = document.materialName || this._id.split('/').pop() || 0;
    return portableMaterialXNames(await this._withAuthoredMaterialXDefinitions(document.xml), target);
  }

  async _updateMaterialXInputs(type, isCurrent) {
    const terminals = materialXTerminals.get(this._material);
    if (!terminals) return false;
    const documents = this._materialXDocuments.filter(document =>
      document.terminal === type || type === 'surface' && document.terminal === 'displacement');
    if (documents.length !== terminals.size) return false;
    const assets = JSON.stringify([...this._resolvedAssetPaths]);
    const updates = await Promise.all(documents.map(async document => {
      const state = terminals.get(document.terminal);
      if (!state || assets !== state.assets || !document.xml) return null;
      const {xml, target} = await this._materialXSource(document);
      return state.target === target ? state.update(xml) : null;
    }));
    if (!isCurrent() || updates.some(update => !update)) return false;
    for (const update of updates) update();
    this._ready = true;
    this._interface.config.requestRender?.();
    return true;
  }

  async createMaterialXMaterial(materialXDocument) {
    if (!materialXDocument || disableMaterials) {
      if (!materialXDocument) {
        this._interface.diagnostics.materialXSkippedNoDocuments++;
      }
      return null;
    }
    this._interface.diagnostics.materialXCreateAttempts++;

    if (!materialXDocument.xml) {
      return null;
    }

    try {
      const materialName = this._id.split('/').pop() || this._id;
      const assets = JSON.stringify([...this._resolvedAssetPaths]);
      const portable = material => {
        material.userData.usdGltfMaterial = async ({stage, time}) => {
          const network = await readPreviewNetwork(stage, this._id, time);
          if (!network) return null;
          const projection = new HydraMaterial(this._id, {
            ...this._interface, config: {...this._interface.config, webGpuSupport: undefined},
          }, {counted: false});
          projection._nodes = network.nodes;
          for (const parameters of Object.values(network.nodes)) for (const key of Object.keys(parameters)) {
            if (key.endsWith(':resolvedPath')) projection._rememberResolvedAssetPath(parameters[key.slice(0, -13)], parameters[key]);
          }
          await projection._updateFinished('surface', network.relationships);
          const target = projection._material;
          target.side = material.side;
          target.userData.usdGltfProjection = 'Authored USD Preview Surface selected for MaterialX interchange.';
          return target;
        };
        return material;
      };
      const {xml, target: materialNodeNameOrIndex} = await this._materialXSource(materialXDocument);
      if (hasMaterialXVolume(xml)) {
        const volumeFactory = this._interface.config.materialXVolumeFactory;
        if (typeof volumeFactory !== 'function') {
          throw new Error('MaterialX bounded volumes require the optional @needle-tools/usd/volumes entry. Import createMaterialXVolumeMaterial and pass it as materialXVolumeFactory, with a compatible WebGPURenderer.');
        }
        const volume = await volumeFactory(xml, materialNodeNameOrIndex, {
          renderer: this._interface.config.renderer,
          getTexture: async (url) => {
            const texturePath = this._resolveMaterialTexturePath(url);
            return texturePath ? this._interface.registry.getTexture(texturePath) : null;
          },
        });
        volume.name = materialName;
        this._interface.diagnostics.materialXCreateSuccess++;
        return volume;
      }
      if (this._interface.config.webGpuSupport) {
        const material = await this._interface.config.webGpuSupport.createMaterialXMaterial(xml, materialNodeNameOrIndex, {
          renderer: this._interface.config.renderer,
          liveInputs: true,
          getTexture: async url => {
            const path = this._resolveMaterialTexturePath(url);
            const texture = path ? await this._interface.registry.getTexture(path) : null;
            if (!texture?.isCompressedTexture) return texture;
            // MaterialXLoader reads flipY on a compressed texture as "stored bottom-first".
            const clone = texture.clone();
            clone.flipY = texture.userData?.usdTopFirst === false;
            return clone;
          },
        });
        const update = materialXUniformUpdates.get(material);
        if (update) materialXTerminals.set(material, new Map([
          [materialXDocument.terminal, {assets, target: materialNodeNameOrIndex, update}],
        ]));
        material.name = materialName;
        this._interface.diagnostics.materialXCreateSuccess++;
        return portable(material);
      }
      const { MaterialX, MaterialXMaterial, MaterialXEnvironment } = await getMaterialXModule();
      const material = await MaterialX.createMaterialXMaterial(xml, materialNodeNameOrIndex, {
        // The MaterialX module caches textures by this key and the document-relative path.
        // Prim paths repeat across stages, so the key also names this render delegate.
        cacheKey: `${materialXCacheScope(this._interface)}:${this._id}:${materialXDocument.terminal}`,
        getTexture: async (url) => {
          const texturePath = this._resolveMaterialTexturePath(url);
          const texture = texturePath ? await this._interface.registry.getTexture(texturePath) : null;
          // The MaterialX module sets each image's address modes on the texture it receives.
          // A clone shares the image but keeps this material's sampling out of the cache.
          if (!texture) return null;
          const clone = texture.clone();
          // Compressed KTX2 keeps the file's row order. flipY = true marks a compressed texture
          // as stored bottom-first, which MaterialX lookups expect; top-first ones get flipped.
          if (clone.isCompressedTexture) clone.flipY = texture.userData?.usdTopFirst === false;
          return clone;
        },
      }, {
        parameters: {
          side: DoubleSide,
        },
      }, {});

      if (typeof MaterialXMaterial === 'function' && !(material instanceof MaterialXMaterial)) {
        this._interface.diagnostics.materialXCreateFailures++;
        if (debugMaterials) console.debug('MaterialX shader generation returned a non-MaterialX material.', {
          materialId: this._id,
          materialName: material?.name,
          materialType: material?.constructor?.name,
        });
        return null;
      }

      // Register only after the package was already loaded for an authored material.
      this._interface.materialXEnvironmentClass = MaterialXEnvironment;
      this._interface.refreshMaterialXLighting();
      configureMaterialXPrimvars(material);
      material.name = materialName;
      material.side = DoubleSide;
      material.needsUpdate = true;
      this._interface.diagnostics.materialXCreateSuccess++;
      return portable(material);
    }
    catch (error) {
      this._interface.diagnostics.materialXCreateFailures++;
      console.warn('Failed to create MaterialX material.', error);
      return null;
    }
  }
}

/*
class SdfPath {
  get name() { return this.GetName(); }
  get absoluteRootPath() { return this.AbsoluteRootPath(); }
  get reflexiveRelativePath() { return this.ReflexiveRelativePath(); }
}
*/

export class ThreeRenderDelegateInterface {

  /**
   * @param {import('..').threeJsRenderDelegateConfig} config
   */
  constructor(config) {
    this.config = config;
    if (debugMaterials) console.log("RenderDelegateInterface", config);
    this.registry = new TextureRegistry(config);
    this.materials = {};
    this.meshes = {};
    this.meshesToCommit = new Set();
    this.includedRenderTags = new Set((config.includedPurposes?.length ? config.includedPurposes : ['default', 'render']).map(purpose => purpose === 'default' ? 'geometry' : purpose));
    this.retiredMeshes = new Map();
    this.retiredMeshReleaseFrames = new Map();
    this.hydraDrawDepth = 0;
    this.scenePrimitives = {};
    this.helperPrimitives = new Set();
    this.selectedHelperPaths = new Set();
    this.pendingMaterialUpdates = new Set();
    this.pendingRprimUpdates = new Set();
    this.pendingMaterialAssignments = new Map();
    this.materialAssignmentBatches = new WeakMap();
    this.meshMaterials = new WeakMap();
    this.missingMaterialWarnings = new Set();
    this.sparkRenderer = null;
    this.sparkRendererRecord = null;
    this.particleSortingMode = null;
    this.unsupportedParticleProjectionWarnings = new Set();
    this.diagnostics = {
      materialSPrims: 0,
      sceneSPrims: 0,
      materialAssignments: 0,
      materialFallbacks: 0,
      mdlApproximations: 0,
      unsupportedMaterialIds: [],
      materialNodes: 0,
      materialUpdateFinished: 0,
      materialXDocuments: 0,
      materialXSkippedNoDocuments: 0,
      materialXCreateAttempts: 0,
      materialXCreateSuccess: 0,
      materialXCreateFailures: 0,
      materialIds: [],
      scenePrimitiveIds: [],
      particleFields: 0,
    };
  }

  get helpers() { return viewportHelpers(this.config); }

  setHelpers(settings) {
    const next = viewportHelpers(this.config);
    for (const kind of helperKinds) if (typeof settings?.[kind] === 'boolean') next[kind] = settings[kind];
    this.config.helpers = next;
    for (const primitive of this.helperPrimitives) primitive.updateHelpers();
    this.config.requestRender?.();
  }

  isHelperSelected(path, selection = this.selectedHelperPaths) {
    for (let current = path; current; current = current.slice(0, current.lastIndexOf('/'))) {
      if (selection.has(current)) return true;
    }
    return selection.has('/');
  }

  helpersFor(path) {
    const settings = this.helpers;
    if (this.isHelperSelected(path)) for (const kind of helperKinds) settings[kind] = true;
    return settings;
  }

  setHelperSelection(paths) {
    const next = new Set(Array.from(paths || []).filter(path => typeof path === 'string' && path.startsWith('/'))
      .map(path => path.length > 1 ? path.replace(/\/+$/, '') : path));
    const previous = this.selectedHelperPaths;
    if (next.size === previous.size && [...next].every(path => previous.has(path))) return;
    this.selectedHelperPaths = next;
    for (const primitive of this.helperPrimitives) {
      if (this.isHelperSelected(primitive._id, previous) !== this.isHelperSelected(primitive._id, next)) primitive.updateHelpers();
    }
    this.config.requestRender?.();
  }

  isRenderTagIncluded(tag = 'geometry') {
    return tag !== 'hidden' && this.includedRenderTags.has(tag);
  }

  setIncludedPurposes(purposes) {
    this.includedRenderTags = new Set((purposes?.length ? purposes : ['default', 'render'])
      .map(purpose => purpose === 'default' ? 'geometry' : purpose));
    // Hydra filters future syncs; retained Three objects also need filtering.
    // Keep the authored visibility separate so re-including a purpose restores it.
    for (const prim of Object.values(this.meshes)) prim._applyVisibilityState();
    for (const retired of this.retiredMeshes.values()) for (const prim of retired) prim._applyVisibilityState();
  }

  cancelPendingTextureLoads() { this.registry.httpAbort.abort(); }

  trackMaterialUpdate(promise) {
    this.pendingMaterialUpdates.add(promise);
    const remove = () => this.pendingMaterialUpdates.delete(promise);
    promise.then(remove, remove);
  }

  prepareMeshMaterialGeometry(mesh) {
    if (!mesh?.geometry) return;
    prepareVolumeProxyShadows(mesh);
    // Keep the last-occurrence order of shared materials, without repeating
    // UV and primvar preparation for every fragmented draw section.
    const materials = [...new Set((Array.isArray(mesh.material) ? [...mesh.material] : [mesh.material]).reverse())].reverse();
    const primvarAttributes = new Set(materials.flatMap(material =>
      material?.userData?.usdPreviewPrimvars?.map(binding => binding.attribute) || []));
    for (const name of Object.keys(mesh.geometry.attributes)) {
      if ((name.startsWith('usdPrimvar_') && !primvarAttributes.has(name)) || name.startsWith('i_geomprop_')) {
        mesh.geometry.deleteAttribute(name);
      }
    }
    for (const material of materials) {
      this.config.webGpuSupport?.prepareMaterial?.(material);
      prepareUvSets(material, mesh);
      prepareBlackWrap(material, mesh);
      preparePreviewPrimvars(material, mesh);
      prepareMaterialXPrimvars(material, mesh);
      const promise = prepareMaterialXMaterialForGeometry(material, mesh.geometry);
      if (promise) this.trackMaterialUpdate(promise);
    }
  }

  async waitForMaterialsReady() {
    while (this.pendingMaterialUpdates.size > 0) {
      await Promise.allSettled([...this.pendingMaterialUpdates]);
    }
  }

  trackRprimUpdate(promise) {
    this.pendingRprimUpdates.add(promise);
    const remove = () => this.pendingRprimUpdates.delete(promise);
    promise.then(remove, reason => {
      // The factory may settle before native Draw returns and ready() starts
      // waiting. All readers of this sync must see the same error.
      this.rprimFailure ??= { reason };
      remove();
    });
  }

  prepareAreaLights() {
    if (!this.areaLightsReady) {
      this.areaLightsReady = (async () => {
        const support = this.config.webGpuSupport;
        if (support?.prepareAreaLights) await support.prepareAreaLights();
        else await prepareWebGlAreaLights();
        this.areaLightsPrepared = true;
        if (!this.registry.disposed) this.config.requestRender?.();
      })();
      // Retain failures for readiness, including imports that reject before Draw finishes.
      void this.areaLightsReady.catch(() => {});
    }
    return this.areaLightsReady;
  }

  async waitForRprimsReady() {
    while (this.pendingRprimUpdates.size > 0) {
      await Promise.allSettled([...this.pendingRprimUpdates]);
    }
    // One rejected factory must not release the driver while another still reads.
    if (this.rprimFailure) throw this.rprimFailure.reason;
    if (this.areaLightsReady) await this.areaLightsReady;
  }

  ensureSparkRenderer(spark, sortingModeHint) {
    if (!this.config.renderer?.isWebGLRenderer) {
      throw new Error('Rendering a USD particleField requires createThreeHydra({ renderer }) with the host THREE.WebGLRenderer');
    }
    if (!this.sparkRenderer) {
      const renderScene = this.config.renderScene || this.config.usdRoot;
      let record = sparkRendererRecords.get(renderScene);
      if (!record) {
        let renderer = null;
        renderScene.traverse?.(object => {
          if (!renderer && object instanceof spark.SparkRenderer) renderer = object;
        });
        const owned = !renderer;
        const Timer = Reflect.get(THREE, 'Timer');
        const timer = owned && Timer ? new Timer() : undefined;
        renderer ??= new spark.SparkRenderer({
          renderer: this.config.renderer,
          onDirty: this.config.requestRender,
          timer,
        });
        if (owned) {
          renderer.name = '__usd_spark_renderer';
          renderer.userData.usdParticleFieldRenderer = true;
          renderer.userData.usdExcludeFromBounds = true;
          renderScene.add(renderer);
        }
        record = { renderer, timer, owned, references: 0 };
        sparkRendererRecords.set(renderScene, record);
      }
      record.references++;
      this.sparkRendererRecord = record;
      this.sparkRenderer = record.renderer;
    }
    const sortingMode = String(sortingModeHint || 'zDepth');
    if (this.particleSortingMode && this.particleSortingMode !== sortingMode) {
      console.warn(`USD particleFields use different sortingModeHint values (${this.particleSortingMode}, ${sortingMode}); Spark applies one sorting mode per renderer`);
    }
    this.particleSortingMode = sortingMode;
    return this.sparkRenderer;
  }

  warnUnsupportedParticleProjection(projectionModeHint, id) {
    const key = `${projectionModeHint}:${id}`;
    if (this.unsupportedParticleProjectionWarnings.has(key)) return;
    this.unsupportedParticleProjectionWarnings.add(key);
    console.warn(`USD particleField ${id} requests projectionModeHint=${projectionModeHint}; Spark currently renders perspective projection`);
  }

  getDiagnostics() {
    return { ...this.diagnostics };
  }

  /** Points render one glyph per point per USD instance; Hydra indexes parents. */
  getInstanceStride(path) {
    const mesh = this.meshes[path]?._mesh;
    return mesh?.userData.usdPrimitiveType === 'points' ? Math.max(1, mesh.userData.usdPointCount || 0) : 1;
  }

  /**
   * Render Prims. See webRenderDelegate.h and webRenderDelegate.cpp
   * @param {string} typeId // translated from TfToken
   * @param {string} id // SdfPath.GetAsString()
   * @param {*} instancerId
   * @returns 
   */
  createRPrim(typeId, id, instancerId) {
    if (typeId === 'volume') {
      const volume = new VdbVolumeRprim(id, this);
      this.meshes[id] = volume;
      return volume;
    }
    if (debugPrims) console.log('Creating RPrim: ', typeId, id, typeof id);
    const existing = this.meshes[id];
    if (existing) {
      this.helperPrimitives.delete(existing);
      this._retireRPrim(id, existing, false);
      delete this.meshes[id];
    }
    this._cancelRetiredRPrimRelease(id);
    const mesh = typeId === 'particleField'
      ? new HydraParticleField(id, this)
      : typeId === 'points' || typeId === 'basisCurves'
        ? new HydraStroke(typeId, id, this)
        : typeId === 'nurbsPatch' ? new HydraNurbsPatch(id, this) : new HydraMesh(id, this);
    this.meshes[id] = mesh;
    if (mesh.updateHelpers) this.helperPrimitives.add(mesh);
    if (typeId === 'particleField') this.diagnostics.particleFields++;
    return mesh;
  }

  refreshMaterialXLighting() {
    if (!this.materialXEnvironmentClass || this.registry.disposed) return;
    let scene = this.config.renderScene || this.config.usdRoot;
    while (!scene.isScene && scene.parent) scene = scene.parent;
    if (scene.isScene) this.materialXEnvironmentClass.get(scene)?.refreshLights();
  }

  beginHydraDraw() {
    if (!this.hydraDrawDepth) this.rprimFailure = null;
    this.hydraDrawDepth++;
  }

  endHydraDraw() {
    this.hydraDrawDepth = Math.max(0, this.hydraDrawDepth - 1);
    if (this.hydraDrawDepth > 0) return;

    for (const id of [...this.retiredMeshes.keys()]) {
      const replacement = this.meshes[id];
      if (replacement && !replacement._hasRenderableGeometry?.()) continue;
      this.releaseRetiredRPrims(id);
    }

    // An MDL-only binding (or another unsupported shader context) may never
    // create a Hydra material sprim. Waiting for it would hide valid geometry
    // forever. Only settle missing sprims after the whole draw; supported
    // materials can still be loading asynchronously and retain their barrier.
    for (const [materialId, assignments] of this.pendingMaterialAssignments) {
      if (!assignments.size) { this.pendingMaterialAssignments.delete(materialId); continue; }
      if (this.materials[materialId]) continue;
      for (const mesh of assignments.keys()) {
        mesh.userData?.usdHydraSetMaterialPending?.(materialId, false);
      }
      if (!this.missingMaterialWarnings.has(materialId)) {
        this.missingMaterialWarnings.add(materialId);
        this.diagnostics.materialFallbacks++;
        if (this.diagnostics.unsupportedMaterialIds.length < 20) {
          this.diagnostics.unsupportedMaterialIds.push(materialId);
        }
        console.warn(`USD material '${materialId}' has no supported Hydra surface; using the mesh fallback.`);
      }
    }


  }

  destroyRPrim(id) {
    if (debugPrims) console.log('Destroying RPrim: ', id);
    const mesh = this.meshes[id];
    if (!mesh) return;
    delete this.meshes[id];
    this.helperPrimitives.delete(mesh);
    this._retireRPrim(id, mesh, this.hydraDrawDepth === 0);
  }

  _retireRPrim(id, mesh, scheduleRelease) {
    this.meshesToCommit.delete(mesh);
    let retired = this.retiredMeshes.get(id);
    if (!retired) {
      retired = new Set();
      this.retiredMeshes.set(id, retired);
    }
    retired.add(mesh);
    if (scheduleRelease) {
      this._scheduleRetiredRPrimRelease(id);
    }
  }

  _scheduleRetiredRPrimRelease(id) {
    this._cancelRetiredRPrimRelease(id);
    const requestFrame = globalThis.requestAnimationFrame || ((callback) => setTimeout(callback, 16));
    const frame = requestFrame(() => {
      this.retiredMeshReleaseFrames.delete(id);
      this.releaseRetiredRPrims(id);
    });
    this.retiredMeshReleaseFrames.set(id, frame);
  }

  _cancelRetiredRPrimRelease(id) {
    const frame = this.retiredMeshReleaseFrames.get(id);
    if (frame === undefined) return;
    const cancelFrame = globalThis.cancelAnimationFrame || clearTimeout;
    cancelFrame(frame);
    this.retiredMeshReleaseFrames.delete(id);
  }

  releaseRetiredRPrims(id) {
    this._cancelRetiredRPrimRelease(id);
    const retired = this.retiredMeshes.get(id);
    if (!retired) return;
    this.retiredMeshes.delete(id);
    for (const mesh of retired) {
      mesh.dispose();
    }
  }

  createBPrim(typeId, id) {
    if (debugPrims) console.log('Creating BPrim: ', typeId, id);
    /*let mesh = new HydraMesh(id, this);
    this.meshes[id] = mesh;
    return mesh;*/
  }

  createSPrim(typeId, id) {
    if (debugPrims) console.log('Creating SPrim: ', typeId, id);

    if (typeId === 'material') {
      this.destroySPrim(id);
      let material = new HydraMaterial(id, this);
      this.materials[id] = material;
      this.applyPendingMaterialAssignments(id);
      if (this.diagnostics.materialIds.length < 20) {
        this.diagnostics.materialIds.push(id);
      }
      return material;
    } else if (typeId === 'camera' || lightSprimTypeIds.has(typeId)) {
      const scenePrimitive = new HydraScenePrimitive(typeId, id, this);
      if (!id) {
        return scenePrimitive;
      }
      this.destroySPrim(id);
      this.scenePrimitives[id] = scenePrimitive;
      this.helperPrimitives.add(scenePrimitive);
      this.diagnostics.sceneSPrims++;
      if (this.diagnostics.scenePrimitiveIds.length < 20) {
        this.diagnostics.scenePrimitiveIds.push(id);
      }
      return scenePrimitive;
    } else {
      return undefined;
    }
  }

  destroySPrim(id) {
    if (debugPrims) console.log('Destroying SPrim: ', id);
    const material = this.materials[id];
    if (material) {
      material.dispose();
      delete this.materials[id];
    }
    const scenePrimitive = this.scenePrimitives[id];
    if (scenePrimitive) {
      this.helperPrimitives.delete(scenePrimitive);
      scenePrimitive.dispose();
      delete this.scenePrimitives[id];
    }
  }

  dispose() {
    for (const id of Object.keys(this.meshes)) {
      this.destroyRPrim(id);
    }
    for (const id of [...this.retiredMeshes.keys()]) {
      this.releaseRetiredRPrims(id);
    }
    for (const id of Object.keys(this.materials)) {
      this.destroySPrim(id);
    }
    for (const id of Object.keys(this.scenePrimitives)) {
      this.destroySPrim(id);
    }
    if (this.sparkRenderer) {
      const renderScene = this.config.renderScene || this.config.usdRoot;
      const record = this.sparkRendererRecord;
      if (record) {
        record.references--;
        if (record.references === 0) {
          if (record.owned) {
            record.renderer.parent?.remove(record.renderer);
            record.renderer.dispose();
            record.timer?.dispose();
          }
          sparkRendererRecords.delete(renderScene);
        }
      }
      this.sparkRenderer = null;
      this.sparkRendererRecord = null;
    }
    this.registry.dispose();
    this.pendingMaterialUpdates.clear();
    this.pendingRprimUpdates.clear();
    this.pendingMaterialAssignments.clear();
    this.missingMaterialWarnings.clear();
  }

  rememberPendingMaterialAssignment(materialId, mesh, materialIndex = null) {
    if (!materialId || !mesh) return;
    mesh.userData?.usdHydraSetMaterialPending?.(materialId, true);
    let assignments = this.pendingMaterialAssignments.get(materialId);
    if (!assignments) {
      assignments = new Map();
      this.pendingMaterialAssignments.set(materialId, assignments);
    }
    let indices = assignments.get(mesh);
    if (!indices) assignments.set(mesh, indices = new Set());
    indices.add(materialIndex);
  }

  refreshMaterialGeometry(mesh) {
    const batch = this.materialAssignmentBatches.get(mesh);
    if (batch?.depth) { batch.dirty = true; return; }
    this.prepareMeshMaterialGeometry(mesh);
    mesh.userData.usdHydraMaterialChanged?.();
  }

  batchMaterialAssignments(mesh, callback) {
    let batch = this.materialAssignmentBatches.get(mesh);
    if (!batch) this.materialAssignmentBatches.set(mesh, batch = {depth: 0, dirty: false, materials: new Map()});
    batch.depth++;
    try { return callback(); }
    finally {
      if (--batch.depth === 0) {
        batch.materials.clear();
        if (batch.dirty) {
          batch.dirty = false;
          this.refreshMaterialGeometry(mesh);
        }
      }
    }
  }

  materialAssignmentVariant(mesh, material, create) {
    const batch = this.materialAssignmentBatches.get(mesh);
    if (!batch?.depth) return create();
    const cached = batch.materials.get(material);
    if (cached?.revision === material._assignmentRevision) return cached.value;
    const value = create();
    batch.materials.set(material, {revision: material._assignmentRevision, value});
    return value;
  }

  applyPendingMaterialAssignments(materialId) {
    const material = this.materials[materialId];
    const assignments = this.pendingMaterialAssignments.get(materialId);
    if (!material || !assignments) return;
    for (const [mesh, indices] of assignments) {
      this.batchMaterialAssignments(mesh, () => {
        for (const index of indices) material.assignToMesh(mesh, index);
      });
    }
    this.pendingMaterialAssignments.delete(materialId);
  }

  unassignMeshFromMaterials(mesh) {
    const materials = this.meshMaterials.get(mesh);
    if (materials) for (const material of materials) material.unassignMesh(mesh);
    for (const [materialId, meshes] of this.pendingMaterialAssignments) {
      if (meshes.delete(mesh)) {
        mesh.userData?.usdHydraSetMaterialPending?.(materialId, false);
      }
      if (!meshes.size) this.pendingMaterialAssignments.delete(materialId);
    }
  }

  refreshMeshMaterialAssignments(mesh) {
    const materials = this.meshMaterials.get(mesh);
    if (!materials?.size) return false;
    for (const material of materials) material.refreshAssignments(mesh);
    return true;
  }

  CommitResources() {
    // Flush partial geometry and material updates after this Hydra sync. Strokes,
    // fields and volumes publish their visibility when their data is ready.
    for (const mesh of this.meshesToCommit) mesh.commit();
    this.meshesToCommit.clear();
  }
}
