# Needle USD

OpenUSD WebAssembly runtime and three.js Hydra render delegate — render real,
composed USD stages (`.usd`, `.usda`, `.usdc`, `.usdz`) with MaterialX directly
in the browser. The same technology powers the
[Needle USD Viewer](https://usd-viewer.needle.tools) and
[OpenUSD support on Needle Cloud](https://cloud.needle.tools).

📖 **Documentation** — [OpenUSD & MaterialX with Needle](https://engine.needle.tools/docs/cloud/openusd)

Developed and maintained by [Needle](https://needle.tools) under the
[MIT License](LICENSE.txt).

## Features

Built on upstream **OpenUSD 26.11.1** with Hydra imaging and **MaterialX**:

- **Composition** — references, payloads, variants, nested packages, and
  stage-owned HTTP asset resolution.
- **Instancing** — native instances and `PointInstancer` prims.
- **Visibility** — prim visibility and purpose-based filtering (`render`,
  `proxy`, `guide`).
- **Cameras & lights** — USD cameras and UsdLux lights.
- **Materials** — UsdPreviewSurface and MaterialX via Hydra material documents,
  including environment and authored direct lighting.
- **Geometry** — OpenSubdiv uniform/adaptive subdivision, animated creases, corners and
  holes, world-space points with varying widths, evaluated Bézier/B-spline/NURBS
  curves, and rational NURBS patches.
- **Volumes** — optional bounded MaterialX media and OpenVDB density/heat visualization.
- **Rendering** — WebGPURenderer with Basic, Beauty and MuTracer modes.
- **Inspection and authoring** — stage/property navigation, multi-selection,
  instance picking, JavaScript REPL with a paged array table, and serialized in-memory edits.
  The app’s Files pane opens arrays beside the source in a resizable sidebar, with its width remembered.
- **glTF-in-USD** — Adobe `usdGltf` file format plugin loads glTF/GLB directly
  inside a USD stage, including Draco-compressed meshes.
- **Compression** — `usdDraco` and `usdGltfDraco` compressed mesh payloads.

### Runtime and plugins

| Component | Shipped version or implementation |
| --- | --- |
| OpenUSD | **26.11.1**, with Hydra imaging and the Needle three.js render delegate |
| Native MaterialX | Included in both [WebAssembly runtimes](src/bindings/openusd-build-info.json) for material documents and shader generation |
| MaterialX web package | [`@needle-tools/materialx`](package.json) for browser rendering, authoring and the TSL node library |
| Three.js | **`@needle-tools/three` 0.186.2-alpha.0** in the viewer, including its MaterialX loader |
| OpenSubdiv | **3.6.1**, including uniform and adaptive limit-surface evaluation |
| `usdGltf` | Adobe's file-format plugin for glTF/GLB import, with Draco enabled |
| `usdDraco` | Native Draco-compressed USD mesh payloads |
| `usdGltfDraco` | Draco support in the glTF/GLB file-format plugin |
| Web runtime | Threaded Emscripten **4.0.23**, with Asyncify and JSPI builds |

Both WebAssembly builds include these native modules and plugins. Exact source
commits and build options are recorded in
[`openusd-build-info.json`](src/bindings/openusd-build-info.json) and
[`openusd-build-info.jspi.json`](src/bindings/openusd-build-info.jspi.json).
Read the selected runtime's metadata with `loadOpenUsdBuildInfo()` or
`USD.GetBuildInfoJson()`. The viewer exposes the same information in **Help → About**.

### Progressive textures

`createThreeHydra({USD, scene, url, onAssetFetchProgress, resolveTextureUrl, maxTextureSize})`
can report HTTP texture transfers, choose published texture-resolution URLs, and
optionally cap ordinary raster images. Oversized PNGs use a worker and scanline
decoder to resize before creating a browser bitmap, keeping decoded memory
bounded. Other raster formats are capped after decoding. Defaults preserve source
resolution. Use `resolveTextureUrl` to select alternate texture URLs.
`waitForMaterials: true` waits for texture completion; otherwise PreviewSurface/MDL constants render immediately and maps
update the same materials in place. Stage edits wait for native sync, independently
of outstanding texture downloads. Disposal aborts pending HTTP texture transfers.
The Needle plugin accepts the same options, including `getMaxTextureSize(url)`.

## Load only the tools you need

One package serves both embedded viewers and authoring applications. Use narrow
entry points, and import optional tools when the user opens them:

| Entry point | Purpose |
| --- | --- |
| `@needle-tools/usd/runtime` | Load OpenUSD, without importing Three.js or UI modules |
| `@needle-tools/usd/three` | Load and synchronize a USD stage into a host-owned Three.js scene |
| `@needle-tools/usd/viewer/inspect` | Stage, property, selection and renderer controls, without the REPL or download UI |
| `@needle-tools/usd/editing` | Typed array commands with sparse undo/redo |
| `@needle-tools/usd/viewer/repl` | Optional JavaScript console and array table |
| `@needle-tools/usd/viewer/download` | ZIP/USDZ download control with optional glTF and Cloud destinations |
| `@needle-tools/usd/scene` | Scene inspection, variant/payload changes and resolver-aware source reads |

Simulation and joint interaction use the optional `@needle-tools/simready` peer.
Install it when using `/physics` or `/kinematics`, or when exporting an asset's
SimReady or USD physics data through `/gltf`:

```sh
npm install @needle-tools/simready
```

Viewing, inspection, editing, ZIP/USDZ export and ordinary GLB export do not
require it.

```js
import { getUsdModule } from '@needle-tools/usd/runtime';
import { createThreeHydra } from '@needle-tools/usd/three';

const USD = await getUsdModule();
const handle = await createThreeHydra({ USD, scene, url: 'model.usdz' });
await handle.ready();

// When your application opens its editing tools:
let currentHandle = handle; // Set to null before replacing or closing the document.
const { createArrayEdits } = await import('@needle-tools/usd/editing');
const stage = await handle.driver.GetStage();
const edits = createArrayEdits({
  usd: USD, stage,
  edit: action => handle.editStage(action),
  isCurrent: () => currentHandle === handle,
});
// Keep one command owner per document; dispose it before closing the document.
```

The package root and `/viewer` remain compatible convenience exports. Native
authoring methods such as `USD.CreateStage()` belong to the initialized OpenUSD
module, not the JavaScript loader. These entry points share one WASM runtime:
lazy imports defer JavaScript and UI initialization, not a second native download.
The native runtime already contains both composition and authoring support.
ZIP/USDZ packaging code loads on the first `handle.exportUsdz()` call. Physics,
path tracing and volume support remain separate opt-in features.

The hosted viewer uses the same SDK operations. Its Files and Console panels
load when opened, including when restored from a saved workspace. Docking,
example catalogs, URL state and host camera/light preferences belong to the
application; stage mutations, source resolution and export belong to the SDK.

## Core authoring

The low-level API returned by `getUsdModule()` authors rig data directly through
`Attribute.Set(value, timeCode)`. Use `Number.NaN` for the default value, or a
frame number for a time sample. Matrix arrays accept `GfMatrix4d` objects,
16-number row-major arrays, or four rows of four numbers. Quaternion arrays use
`[real, x, y, z]` order and support `quatf`, `quatd` and `quath`; skeleton scales
support `half3[]`. Malformed rig components throw `TypeError`.

UV arrays (`texCoord2f[]`, `texCoord2d[]`), four-component color/vector arrays,
integer vectors and boolean arrays also support typed authoring. Numeric vector
components are validated for dimension, finiteness and target-type range.

`await attribute.Get(timeCode)` reads numbers, booleans, strings and owned
JavaScript arrays directly. Vectors are component arrays, matrices are four rows,
and quaternions use `[real, x, y, z]`. Unset values return `undefined`. Await reads
when a value may come from a remote value clip; `GetValueString()` remains useful
for display and debugging.

`attribute.SetMetadata("interpolation", "vertex")` and
`attribute.SetMetadata("elementSize", 3)` author primvar metadata with the USD
field's proper type. `await prim.AddReference(assetPath, primPath)`,
`await prim.SetInstanceable(true)` and
`await layer.SetSubLayerPaths(["looks.usda", "layout.usda"])` author composition
without generating or rewriting USDA text. Earlier sublayers are stronger.

`await stage.OpenLayerStage(identifier)` returns an owned stage view over an
actual composed layer, preserving layer identity and the resolver context. Use it
to edit that file in its authored prim namespace; reopening a URL can produce a
separate layer. Unknown layer identifiers return `null`. Payloads start unloaded.
Release the view with `USD.ReleaseStage(view)` when finished.

For variant authoring, select the variant, save `stage.GetEditTarget()`, set the
selected variant's `prim.GetVariantEditTarget(setName)`, then author both prims
and values. Restore the previous target in `finally`, and call `delete()` on
both owned target handles. Complete examples are in
[the API examples](https://github.com/needle-tools/usd-viewer/tree/main/usd-wasm/tests/fixtures/api).

## Install

```sh
npm pkg set 'dependencies.three=npm:@needle-tools/three@0.186.2-alpha.0' 'overrides.three=$three'
npm install @needle-tools/usd@2.5.0
```

The override keeps the application and its plugins on one Three.js instance.
Declare it before installing Needle's prerelease package: npm otherwise rejects
the prerelease against stable peer ranges or installs another Three.js copy.
Applications using a supported stable upstream Three.js version can install that
version normally without this override.

Version 2.5.0 uses OpenUSD 26.11.1 and ships a Hydra imaging bridge for
three.js. The wasm bundle includes Adobe `usdGltf` with Draco-compressed
glTF/GLB import, native `usdDraco` mesh payloads, MaterialX, and OpenSubdiv
support.

The three.js bridge uses authored USD Preview Surface and MaterialX surfaces
before trying an MDL approximation. Known `OmniPBR`, `OmniPBR_ClearCoat`,
`OmniPBR_Opacity`, `OmniGlass`, and glTF `gltf_material` definitions are mapped to a physical
material from their authored inputs. This includes color, metallic/roughness,
emission, opacity, normal maps, texture color spaces, and UV transforms. glTF
texture lookup nodes in `gltf_support.mdl` and `pbr.mdl` (including numbered
copies) are recognized; texture factors and packed channels are preserved.
OmniGlass retains transmission, glass tint, IOR, roughness and enabled cutout
opacity, including when an exporter supplies an opaque universal preview that
cannot express transmission. It uses a thin-shell approximation; volumetric
absorption and dispersion are not evaluated.

This does not compile or evaluate MDL. Custom modules, connected procedural
expressions, projected coordinates, and secondary UV sets use the mesh fallback
and retain display colors. Known materials remain approximations: detail normals,
albedo color correction, arbitrary layers, and advanced glTF lobes are not
evaluated. Missing textures retain the authored constant. Diagnostics expose
`mdlApproximations`, `materialFallbacks`, and `unsupportedMaterialIds`.

## Runtime Requirements

This package ships a threaded Emscripten/OpenUSD wasm build. Browser pages that
use it must be served in a cross-origin isolated context so `SharedArrayBuffer`
and pthread workers are available:

```js
res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
```

For Vite projects, use the package plugin to set these headers during local
development:

```js
import { needleUSD } from "@needle-tools/usd/vite";

export default {
  plugins: [needleUSD()],
};
```

The package contains two runtimes. `getUsdModule()` selects JSPI
(`emHdBindings.jspi.js`, `emHdBindings.jspi.wasm`) where `WebAssembly.Suspending`
and `WebAssembly.promising` are available, and Asyncify (`emHdBindings.js`,
`emHdBindings.wasm`) elsewhere; applications download only the selected one.
The JSPI Wasm is 19.7 MB instead of 36.4 MB, or 3.35 MB instead of 5.49 MB with
Brotli. Both runtimes have the same API and native features. Pass
`asyncRuntime: 'asyncify'` or `'jspi'` to force one; custom `locateFile` and
`mainScriptUrlOrBlob` overrides must point to that runtime's files. Pthread
workers load the selected JavaScript entrypoint; there is no separate worker
script.

`getUsdModule({urlModifier})` can remap an authored asset URL to another
URL (including a Blob URL), an `ArrayBuffer`, a `Blob`, or a file handle.
The callback runs on the thread that owns the module and may return a
promise. Its second argument provides
`operation` (`load` or `export`), `method`, and the stage URL when
available. Return `undefined` to use the ordinary source. To override
asset sources for just one archive, pass `urlModifier` to `exportUsdz`
instead. Export overrides take precedence over the module modifier.
Replacement bytes stay separate from the live stage's cache.

```js
const files = new Map([
  ['https://project.example/scene.usda', sceneBytes],
  ['https://project.example/parts/mesh.usda', meshBytes],
]);
const USD = await getUsdModule({urlModifier: url => files.get(url)});
const stage = await USD.OpenStage('https://project.example/scene.usda');
```

In this example, `sceneBytes` and `meshBytes` are `ArrayBuffer`s. An
authored reference to `parts/mesh.usda` resolves relative to the scene URL,
so both layers can open without a network request.

Binding operations that can load data, such as `OpenStage` and `Attribute.Get`,
return a Promise. Direct binding consumers create the driver with
`await USD.CreateHydraDriver(delegate, file)`; `createThreeHydra` does this
for you. Upgrading from 1.x: see the [upgrade guide](UpgradeGuide.md).

Precompute Brotli compression for production Wasm delivery and serve it with
`Content-Type: application/wasm`, `Content-Encoding: br` and
`Vary: Accept-Encoding`, alongside the required isolation headers. Compression
belongs to the host's build/server configuration; the npm package contains the
original runtimes without compressed duplicates.

### Evaluating OpenExec

A stage can evaluate registered OpenExec computations in Node or the browser.
Create one system per stage and batch the values you need into a request.
Attribute paths select `computeValue`, which follows connections. A key with a
`computation` name can select a prim or attribute computation explicitly. Use `USD.GetExecBuiltinComputations()` for the native names
of the built-in computations. The stage time key uses path `/` and returns
`{ timeCode, splineFlags }`. Controller result maps use their output names as
object keys.

```js
const system = new USD.ExecUsdSystem(stage);
const request = system.BuildRequest([
  '/World/Beacon.inputs:intensity',
  { path: '/World', computation: 'computeLocalToWorldTransform' },
]);
try {
  system.ChangeTime(24);
  const [intensity, worldMatrix] = await request.Compute();
  // Inspect a different power setting for this evaluation only.
  const preview = await request.ComputeWithOverrides([
    { path: '/World/Console.power', type: 'float', value: 40 },
  ]);
} finally {
  request.delete();
  system.delete();
}
```

Reuse the request when time or authored values change. Rebuild it if
`request.IsValid()` becomes false after a structural edit. The viewer consumes
connected transform ops, rig world spaces and light inputs. Other results can
be requested directly. Custom native computations must be linked into the Wasm
build with their schema resources. The [balance scale example](https://github.com/needle-tools/usd-viewer/tree/main/usd-wasm/examples/openexec-balance) uses the same C++ computation in native OpenUSD and both Wasm runtimes.

For inspection, use `inspectStage` or `inspectPrim` from `/scene` inside
`handle.readStage()`. Both return a Promise.

For large meshes, pass `{arrayLimit: 256}` as the fourth argument to
`inspectPrim(stage, path, time, options)`. Array snapshots then include
`arraySize` and `valueOffset`; `value` contains only the requested preview.
`attribute.GetValuePage(time, offset, limit)` reads further pages without copying
the full array into JavaScript. Omitting the option retains full-value reads.

Stage inspection includes instance proxies, with `instanceProxy: true` on their
snapshots. Pass `{expandedInstances: []}` as the third argument to keep instance
branches closed, or list the instance paths to expand. Set `includePrototypes: true`
to include generated prototype roots; their expanded paths use the same list.
`StageInfo.prototypes` reports shared prototype paths and instance-root counts.
The hierarchy loads branches when opened; proxy children are inspectable but cannot be edited
independently of their shared prototype.

The hierarchy distinguishes native instances, instance proxies, instanceable flags
and PointInstancers. Its prototype toggle exposes generated shared data, and
Properties links between instances, their prototype prims and other instance
roots. `inspectPrim(stage, path).instancing` exposes the same information, including point
instance counts and prototype targets. Prototype and proxy controls are read-only.

`PrimInfo` includes `defined`, `abstract`, `instanceable`, `prototype`,
`inPrototype`, `prototypePath`, `prototypePrimPath` and `prototypeInstanceCount`.
Inactive prims, abstract classes and undefined overs remain visible. Children of
inactive prims, unloaded payload contents and unselected variants follow USD's
composition rules; authored source remains available through layer inspection.
Stage animation discovery scans shared prototype data once and does not depend
on which tree branches are expanded. Seeking recomputes inherited visibility.

`inspectPrim` returns typed metadata: list operations such as
`apiSchemas` become arrays, dictionaries become objects, and booleans and numbers
retain their types. Integers outside JavaScript's safe range remain decimal
strings. Low-level prim, attribute and relationship bindings expose the same
values through `GetAllMetadataValues()`; `GetAllMetadata()` retains its existing
string values.

Attribute snapshots also contain typed `value` data. Read and edit attributes
through `attribute.Get(time)` / `attribute.Set(value, time)`; use `Number.NaN`
for the default value. `GetValueString*` methods are display helpers. Transform
operations expose `GetValue(time)` for typed reads and `Set(value, time)` for
edits; their older `Get(time)` retains its display-string result.

Metadata has typed `GetMetadata(key)` / `SetMetadata(key, value)` on prims,
attributes and relationships. For example:

```js
await prim.SetMetadata('customData', {reviewed: true, tags: ['hero', 'rigged']});
await prim.SetMetadataByDictKey('customData', 'render:channels', [], 'token[]');
await prim.SetMetadata('apiSchemas', {prependedItems: ['MaterialBindingAPI']});
const schemas = prim.GetMetadata('apiSchemas'); // composed array
```

Plain dictionary edits preserve existing entry types; new entries infer
bool/string/double and homogeneous arrays. `SetMetadataByDictKey` takes an
explicit Sdf type for new empty arrays or exact types; pass an empty type name to
preserve/infer the type. Use `ClearMetadata` / `ClearMetadataByDictKey` to remove
authored opinions. Exact 64-bit integers accept bigint or decimal strings;
unsafe JS integer numbers are rejected.

Composition-stack entries expose `metadataValues` alongside legacy `metadata`
display strings. In this authored view, list operations retain `isExplicit`,
`explicitItems`, `prependedItems`, `appendedItems`, `deletedItems`, `orderedItems`
and `addedItems`. Pass that object to `SetMetadata` to preserve the operation;
passing an array intentionally authors an explicit replacement list.

`stage.GetRootLayer()` returns a reference-counted layer handle. Call
`layer.delete()` when finished; this releases the wrapper's reference without
destroying the stage's layer. To preserve authored layers and relative asset
paths, save/export the layer. `stage.Export()` produces a flattened stage.

Use `handle.sourcePaths.path(identifier)` for public file paths relative to the
root layer's folder, including `../` for dependencies above it. Pass the result
directly to `readStageAsset` or `readStageLayer` from `/scene` to read it.
For large layers, use `readStageLayerBytes`: it streams authored USDA through a
native worker and returns owned UTF-8 bytes for transfer to a source worker.
It preserves unsaved opinions and removes its temporary export before returning.
`Layer.ExportAsync(path)` and `Layer.ExportToStringAsync()` retain the existing
synchronous methods while allowing serialized SDK operations to yield the UI.
`stageResources(handle.scene, handle.sourcePaths)` lists loaded textures in the
same form. Package members keep their USDZ identity; files on another HTTP
origin keep their URL. Native OpenUSD identifiers remain available for low-level
composition and editing operations.

## Minimal Examples

All browser examples must be served with the COOP/COEP headers from
["Runtime Requirements"](#runtime-requirements). The import-map examples use
same-origin `/vendor/...` URLs so the threaded wasm worker can load the
Emscripten JavaScript from the page origin; replace those URLs with your own
served package paths.

### Needle Engine With Package Install

The plugin converts stage units to metres at the loaded asset root and applies
the stage's up axis. USD attributes and geometry retain their original stage
coordinates, so the same data can be inspected, edited and passed to physics.

`package.json`

```json
{
  "type": "module",
  "scripts": {
    "dev": "vite --host 127.0.0.1"
  },
  "dependencies": {
    "@needle-tools/engine": "6.0.0-canary.1794268261.merry-flower.29c0102",
    "@needle-tools/usd": "2.5.0",
    "three": "npm:@needle-tools/three@0.186.2-alpha.0",
    "vite": "^8.1.0"
  },
  "overrides": {
    "three": "$three"
  }
}
```

`index.html`

```html
<!doctype html>
<html>
  <body style="margin:0">
    <script type="module">
      import "@needle-tools/engine";
      import { addPluginForNeedleEngine } from "@needle-tools/usd/plugins";

      await addPluginForNeedleEngine({
        // Pass autoPlay: true to start timeline playback after loading.
        getFiles: () => []
      });

      document.body.insertAdjacentHTML(
        "beforeend",
        '<needle-engine src="./model.usdz" camera-controls contactshadows="0.7"></needle-engine>'
      );
    </script>
  </body>
</html>
```

### Needle Engine With Import Map

`index.html`

```html
<!doctype html>
<html>
  <body style="margin:0">
    <script type="importmap">
      {
        "imports": {
          "three": "/vendor/@needle-tools/engine/dist/three.min.js",
          "three/addons/": "/vendor/@needle-tools/three/examples/jsm/",
          "@needle-tools/engine": "/vendor/@needle-tools/engine/dist/needle-engine.min.js",
          "@needle-tools/materialx": "/vendor/@needle-tools/materialx/index.js",
          "@needle-tools/usd": "/vendor/@needle-tools/usd/src/index.js",
          "@needle-tools/usd/three": "/vendor/@needle-tools/usd/src/create.three.js",
          "@needle-tools/usd/plugins": "/vendor/@needle-tools/usd/src/plugins/index.js"
        }
      }
    </script>
    <script type="module">
      import "@needle-tools/engine";
      import { addPluginForNeedleEngine } from "@needle-tools/usd/plugins";

      await addPluginForNeedleEngine({
        // Pass autoPlay: true to start timeline playback after loading.
        getFiles: () => []
      });

      document.body.insertAdjacentHTML(
        "beforeend",
        '<needle-engine src="./model.usdz" camera-controls contactshadows="0.7"></needle-engine>'
      );
    </script>
  </body>
</html>
```

For folder/drop workflows, return the active file set from `getFiles()`. The
first file must be the root USD file, and each file should have a stable `path`
property so USD references can resolve.

### three.js With Package Install

`package.json`

```json
{
  "type": "module",
  "scripts": {
    "dev": "vite --host 127.0.0.1"
  },
  "dependencies": {
    "@needle-tools/usd": "2.5.0",
    "three": "npm:@needle-tools/three@0.186.2-alpha.0",
    "vite": "^8.1.0"
  },
  "overrides": {
    "three": "$three"
  }
}
```

`index.html`

```html
<!doctype html>
<html>
  <body style="margin:0">
    <script type="module">
      import * as THREE from "three/webgpu";
      import { getUsdModule } from "@needle-tools/usd";
      import { createThreeHydra } from "@needle-tools/usd/three";
      import { createWebGpuSupport, configureNeedleAgx } from "@needle-tools/usd/renderers";

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.01, 1000);
      camera.position.set(0, 1.5, 4);
      camera.lookAt(0, 0, 0);

      const renderer = new THREE.WebGPURenderer({ antialias: false });
      await renderer.init();
      await configureNeedleAgx(renderer);
      renderer.toneMapping = THREE.AgXToneMapping;
      renderer.setSize(innerWidth, innerHeight);
      document.body.append(renderer.domElement);

      const usd = await getUsdModule();
      const handle = await createThreeHydra({
        USD: usd,
        scene,
        url: "./model.usdz",
        renderer,
        webGpuSupport: await createWebGpuSupport(),
        complexity: "adaptive",
        autoPlay: true
      });
      await handle.ready();
      await handle.materialsReady();

      let authoredLights = false;
      scene.traverse(object => { if (object.isLight) authoredLights = true; });
      if (!authoredLights && !scene.environment) {
        scene.add(new THREE.HemisphereLight(0xffffff, 0x6b7480, 2));
        const key = new THREE.DirectionalLight(0xffffff, 3);
        key.position.set(3, 5, 4);
        scene.add(key);
      }

      let last = performance.now();
      renderer.setAnimationLoop((time) => {
        const dt = (time - last) / 1000;
        last = time;
        handle.update(dt);
        renderer.render(scene, camera);
      });
    </script>
  </body>
</html>
```

For Vite projects, add the `needleUSD()` plugin shown in
["Runtime Requirements"](#runtime-requirements) so dev serving uses the
required COOP/COEP headers.

### three.js With Import Map

`index.html`

```html
<!doctype html>
<html>
  <body style="margin:0">
    <script type="importmap">
      {
        "imports": {
          "three": "/vendor/three/build/three.module.js",
          "three/webgpu": "/vendor/three/build/three.webgpu.js",
          "three/tsl": "/vendor/three/build/three.tsl.js",
          "three/addons/": "/vendor/three/examples/jsm/",
          "@needle-tools/materialx": "/vendor/@needle-tools/materialx/index.js",
          "@needle-tools/usd": "/vendor/@needle-tools/usd/src/index.js",
          "@needle-tools/usd/three": "/vendor/@needle-tools/usd/src/create.three.js",
          "@needle-tools/usd/renderers": "/vendor/@needle-tools/usd/src/renderers/index.js"
        }
      }
    </script>
    <script type="module">
      import * as THREE from "three/webgpu";
      import { getUsdModule } from "@needle-tools/usd";
      import { createThreeHydra } from "@needle-tools/usd/three";
      import { createWebGpuSupport, configureNeedleAgx } from "@needle-tools/usd/renderers";

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.01, 1000);
      camera.position.set(0, 1.5, 4);
      camera.lookAt(0, 0, 0);

      const renderer = new THREE.WebGPURenderer({ antialias: false });
      await renderer.init();
      await configureNeedleAgx(renderer);
      renderer.toneMapping = THREE.AgXToneMapping;
      renderer.setSize(innerWidth, innerHeight);
      document.body.append(renderer.domElement);

      const usd = await getUsdModule();
      const handle = await createThreeHydra({
        USD: usd,
        scene,
        url: "./model.usdz",
        renderer,
        webGpuSupport: await createWebGpuSupport(),
        complexity: "adaptive",
        autoPlay: true
      });
      await handle.ready();
      await handle.materialsReady();

      let authoredLights = false;
      scene.traverse(object => { if (object.isLight) authoredLights = true; });
      if (!authoredLights && !scene.environment) {
        scene.add(new THREE.HemisphereLight(0xffffff, 0x6b7480, 2));
        const key = new THREE.DirectionalLight(0xffffff, 3);
        key.position.set(3, 5, 4);
        scene.add(key);
      }

      let last = performance.now();
      renderer.setAnimationLoop((time) => {
        const dt = (time - last) / 1000;
        last = time;
        handle.update(dt);
        renderer.render(scene, camera);
      });
    </script>
  </body>
</html>
```

### Subdivision detail and animation

`createThreeHydra({ complexity: 'adaptive', ... })` and
`await handle.setComplexity('adaptive')` evaluate OpenSubdiv limit surfaces with
shared-edge, curvature-driven CPU tessellation. Catmull-Clark, Loop and bilinear
meshes preserve holes, sharp normals, face-varying UV seams and material subsets.
Rates change with geometry, not camera distance, and the triangle budget is
bounded by uniform Very high. Unsupported Bfr topology warns and falls back to
uniform refinement.

`low`, `medium`, `high`, `veryhigh` (also `very-high`) and numeric OpenUSD
complexity values select uniform refinement. The SDK default remains `low`;
the public viewer defaults to Adaptive and remembers user choices. Earlier
runtimes without `SetAdaptiveSubdivision` report a warning and use Very high.

Time-sampled hole indices are held between samples; crease/corner sharpness can
interpolate. Animated crease indices, crease lengths, corner indices and point
deformation also update on playback and seeking:

```js
handle.setPlaying(false);
await handle.setTime(61); // USD time codes, not seconds; waits for geometry sync.
await handle.setTime(1);  // Backward seeking restores subdivision and holes.
handle.setPlaying(true);
```

The public viewer's **Examples → Needle USD Test Assets → Subdivision → Pip and Pop** demonstrates
winking hole faces and a stationary cage morphing between round and sharp shapes.
The repository also includes 63 executable JavaScript lessons under
**Examples → Needle USD Test Assets → JavaScript API**, with native preview captures.

### Viewport helpers

Selecting a camera, light, curve, point set or NURBS patch reveals its helpers even
when that helper category is off. Global settings stay unchanged. Hosts can call
`handle.setHelperSelection(paths)` to apply their selection and
`handle.isHelperSelected(path)` to query selected subtrees.

Use **View → Helpers** in the app to toggle curve centerlines, curve/NURBS control
points, point markers, lights and cameras. Choices are remembered. Centerlines
make zero-width curves visible without changing their authored widths. The Guide geometry toggle and Scene purpose selector control whether guide
geometry participates in the view. Hierarchy visibility includes hidden ancestors;
showing a child uses OpenUSD MakeVisible, preserving hidden siblings and including
the child's view purpose. Unloaded payload rows are dimmed and marked with a
download icon; referenced prims can remain in the hierarchy while unloaded.

Embedded viewers can use the same SDK helpers; all are off by default:

```js
const handle = await createThreeHydra({
  USD, scene, url: './scene.usda',
  helpers: { curves: true, lights: true },
});
handle.setHelpers({ controlPoints: true, cameras: true });
console.log(handle.helpers);
```

Helpers follow authored visibility, transforms, instances and animation. They
are excluded from framing, shadows, traced geometry and USD exports. With
`createRenderModes`, helpers use a depth-tested display overlay in both path
tracers. WebGPU point markers use instanced billboards through
`createWebGpuSupport()` so they remain legible beyond WebGPU's one-pixel point
primitive limit. A host can use `handle.isUpdating` to retain its last complete
frame while an asynchronous stage edit or recomposition is in progress.

### Gaussian Splats

OpenUSD `UsdVolParticleField3DGaussianSplat` prims use the native Three.js Gaussian
splat implementation with WebGPURenderer and `createWebGpuSupport()` (r185+).
Meshes, bounded volumes and splats share the renderer, camera and depth buffer.
Signed/HDR SH coefficients of degrees 0–3 are retained. WebGPU sorts on the GPU;
WebGPURenderer's WebGL2 backend uses CPU sorting. Splats are sorted within each
particle field; intersecting transparent fields/media do not have a global sort.

Legacy WebGLRenderer and Needle Engine integrations continue to use Spark.
Install Spark alongside Three.js 0.180 or newer and pass the host renderer:

```sh
npm pkg set 'dependencies.three=npm:@needle-tools/three@0.186.2-alpha.0' 'overrides.three=$three'
npm install @sparkjsdev/spark@2.2.0
```

Spark is an optional peer dependency; scenes without `particleField` prims do
not load it. Needle Engine 6 already includes Spark, and the USD plugin passes
Needle's renderer into the same shared Hydra integration.

## Public Entrypoints

```js
import { getUsdModule, loadOpenUsdBuildInfo } from "@needle-tools/usd";
import { createThreeHydra } from "@needle-tools/usd/three";
import { addPluginForNeedleEngine } from "@needle-tools/usd/plugins";
import { needleUSD } from "@needle-tools/usd/vite";
```



## Authored shadows

USD punctual lights cast raster shadows when the host renderer has
`renderer.shadowMap.enabled = true`. Both public viewer modes enable this.
Directional, point and shaped spot lights respect `UsdLuxShadowAPI`'s
`inputs:shadow:enable` (default `true`), including time samples and variants.
PreviewSurface and MaterialX receivers are verified in both public viewers.
Shadow bounds follow the composed USD scene, and the owning handle releases
the shadow maps and attribute handles on disposal. Stages without active
shadow lights skip shadow-bound traversal.

**Examples → Needle USD Test Assets → Lights → Distant sun** has `shadows` variants for
enabling and disabling its authored shadow.

Bounded-medium proxy boxes do not cast opaque surface shadows. Their material
integrates extinction along light rays and can receive shadows from scene geometry.
In the public node-rendered viewer, **Background → Light/Dark** changes the backdrop
without reloading the stage (`?background=dark`). Transparent media can be faint
against a bright background even when composition is correct.

Rectangular and dome-light shadow transport, `shadowLink` collections and the
artistic `shadow:color`, `shadow:distance`, `shadow:falloff` and
`shadow:falloffGamma` controls require additional renderer support. A shadow-map
camera's clipping range does not implement USD's occluder-to-receiver shadow
distance control.

## Bounded MaterialX volumes

USD materials with a MaterialX `volume` terminal can render a participating
medium inside an assigned **box mesh**. Supported closures include absorption,
emission, anisotropic single scattering, and VDF/EDF add, multiply, and mix.
Procedural inputs are evaluated along camera and light rays. Coefficients use
inverse world units.

Use the three.js node renderer with a single-sample depth buffer:

```js
import { WebGPURenderer, Scene, Color } from 'three/webgpu';
import { getUsdModule } from '@needle-tools/usd';
import { createThreeHydra } from '@needle-tools/usd/three';
import { createMaterialXVolumeMaterial } from '@needle-tools/usd/volumes';

const renderer = new WebGPURenderer({ antialias: false });
// Add forceWebGL: true to use the node renderer's WebGL2 backend.
await renderer.init();
const scene = new Scene();
scene.background = new Color(0xf0f0f0);
const stage = await createThreeHydra({
  USD: await getUsdModule(), scene, renderer, url: '/bounded-volume.usda',
  materialXVolumeFactory: createMaterialXVolumeMaterial,
});
await stage.ready();
await stage.materialsReady();
```

Set an opaque `scene.background` when embedding over a colored page. The medium
composites against the renderer’s opaque color/depth pass; a CSS background
behind a transparent canvas is not available to that pass.

Volume support is an explicit opt-in entry point and requires the recent
three.js node APIs (validated with `@needle-tools/three@0.186.2-alpha.0`).
The base entry points retain support for legacy three.js consumers without
importing those APIs. Missing volume configuration or a legacy `WebGLRenderer`
reports unsupported volume shading. The MaterialX factory does not load
`standard_volume`, overlapping media, or
arbitrary boundaries. Scattering supports directional, point, and spot lights;
environment and area-light scattering are not implemented. The existing
surface MaterialX/WASM path continues to handle surface materials.

`npm run test:materialx-volume` loads the real USD fixture and checks absorption
and emission against analytic pixel values on WebGPU and WebGL2, with no scene
lights. Vendored loader provenance and limitations are in
[`src/vendor/materialx/README.md`](src/vendor/materialx/README.md).

## OpenVDB fields

The same node renderer can display `UsdVolVolume` density and heat fields from
local/package or HTTP OpenVDB assets. Add the optional factory when loading:

```js
import { createVdbVolumeMesh } from '@needle-tools/usd/volumes';

const stage = await createThreeHydra({
  USD: await getUsdModule(), scene, renderer, url: '/smoke.usda',
  usdVolumeFactory: createVdbVolumeMesh,
});
await stage.ready();
await stage.setTime(24); // Includes any asynchronous field-file update.
```

The renderer preserves grid and volume transforms, varying field files and
valid empty frames. Its default transfer uses density for extinction/scattering
and heat for emission. Arbitrary authored volume shaders, independent field-prim
transforms, overlapping media and motion blur are not implemented.

## Low Level Usage

### Import
```js
import { getUsdModule } from '@needle-tools/usd';
```

### Load the Module

```js
const Usd = await getUsdModule({
  // Set this to the served URL of the selected runtime entrypoint.
  mainScriptUrlOrBlob: "/emHdBindings.js",
});
```

### Load a file into the virtual file system
```js
const blob = await fetch("test.usdz");
const arrayBuffer = await blob.arrayBuffer();
// Create a file in the virtual file system
Usd.FS_createDataFile("", "test.usdz", new Uint8Array(arrayBuffer), true, true, true);
```

### Load file into USD

```js
const driver = await Usd.CreateHydraDriver(delegate, "test.usdz");

// Synchronize the stage through the render delegate.
await driver.Draw();
```

## Interactive physics

The optional `@needle-tools/usd/physics` entry reads UsdPhysics from the composed
stage and simulates it with an initialized `@dimforge/rapier3d-compat` module
(tested with 0.19.3 and 0.21.0). Importing the renderer does not load Rapier.

```js
import RAPIER from '@dimforge/rapier3d-compat';
import { createUsdPhysics } from '@needle-tools/usd/physics';

await RAPIER.init();
const physics = await createUsdPhysics({ handle, rapier: RAPIER });
physics.play();
// In the render loop, after handle.update(dt):
physics.update(dt);
// Before disposing or editing/recomposing the USD stage:
physics.dispose();
```

The runtime is shared with `@needle-tools/simready`, which also runs independently
of USD. For multiple interacting assets, create a world with
`createSimulationWorld` from `@needle-tools/simready/rapier`, then pass
`{handle, world, id}` to `createUsdPhysics`. The host advances `world.step(dt)`.
Assets convert into the world's units and Y-up frame; optional `position` and
quaternion `rotation` place each asset. `setJointTarget(path, {position, velocity})`
controls authored motors without changing the stage.

`createUsdPhysics` is the USD adapter: it reads the composed stage, resolves
render-instance identities, binds body poses to those visuals, and pauses USD
timeline playback until disposal. The simulation itself belongs to
`@needle-tools/simready`. `createUsdMechanism` provides the same USD connection
for joint posing without a contact physics engine. These entry points preserve
the existing USD API; they do not contain separate simulation implementations.

In Needle Engine, load USD through the USD plugin and obtain its handle with
`getHydraHandleFromNeedleEngineAsset(asset)` from `@needle-tools/usd/plugins`.
Viewing starts no simulation. For joint posing, call `createUsdMechanism({handle})`;
Rapier remains unloaded. For dynamics in an Engine scene, use the Needle adapter:

```js
import {createNeedleSimulationWorld} from '@needle-tools/simready/needle';

const world = await createNeedleSimulationWorld({context});
const assembly = await createUsdPhysics({handle, world, id: 'assembly'});
assembly.play();
```

This needs a Needle Engine version with `physics.createAsset`. The adapter starts or
reuses Engine's physics world. SimReady describes the asset's bodies, colliders and
joints, and Engine creates them together with their Rigidbody and Collider components,
so collision callbacks, raycasts and Rigidbody access work as usual. Engine also
removes them when the asset or the world goes away.
Engine advances physics and synchronizes the visuals, so do not call
`world.step()` or `assembly.update()` here. At unload, dispose the assembly and
then its adapter; the Engine world and other assets remain alive. The
[SimReady package](https://github.com/needle-tools/simready)
documents glTF, USD and code-only integration with the same world API.

The simulation overlays rendered transforms; it does not author stage edits.
`pause()` preserves poses; `reset()` restores authored poses and velocities.
Drag positions passed to `beginDrag`/`moveDrag` are in stage coordinates before
the root up-axis transform, including for assets placed in a shared world.
Joint values and motor targets use degrees for hinges; slider values use stage
units in an independent simulation and world units in a shared world.
`scenePath` selects among multiple PhysicsScenes;
ownerless bodies belong to the first scene, following USD semantics.

Supported colliders are cubes, spheres, capsules, cylinders, cones, planes,
triangle meshes and authored convex-hull meshes. SDF-authored collision meshes
use Rapier convex decomposition to form concave compounds that preserve cavities.
Fixed, spherical, revolute and prismatic joints, unit-joint limits/drives and maximum-distance
ropes are supported. Stage units, gravity, mass/density, body center of mass
and inertia, collider-local mass properties, materials, filtered pairs and
collision groups are preserved. Body-level mass properties take precedence
over collider contributions.
Rapier 0.21.0 also preserves independently rotated hinge/slider frames and
motor force limits. Older supplied runtimes report unsupported frame/force
features.

Articulation membership, joint exclusions and collision filters are retained.
Fixed articulation links use reduced coordinates; movable links use impulse
constraints with authored frames, limits and drives. Closed fixed loops retain
an impulse constraint where needed to keep reduced-coordinate links acyclic.
Additional solver iterations apply to the connected physics island without
changing the host world's solver settings. `physics.backend.jointSolver` and
`physics.backend.adaptations` report the solver and collision representations.

Spherical cone limits, D6 joints, joint breaking and other unsupported
mesh approximations appear in `physics.unsupported`. Kinematic bodies retain
their initial poses during simulation; animated kinematic driving is not yet
implemented. Reset/dispose before changing time or variants, then recreate
the simulation from the updated stage.

In the public viewer, open **Window → Simulation**, then choose **Interact**
to drag movable parts within authored joint limits. Selecting a movable rigid
body or joint also offers **Interact** in Properties. The Simulation pane also
provides bounded joint controls. **View → Helpers → Joint constraints** toggles
axes, fixed anchors, slider stops and hinge arcs; the handles can be dragged.

Interact uses kinematics, without Rapier, gravity, contacts or time integration.
The base stays fixed. Fixed links, reversed joint frames, native instance picks,
PhysX/SimReady mimic relationships and closed linkage constraints use the USD
body relationships, independently of the prim hierarchy. Inconsistent authored
frames are reported and held in place. Unsupported joint types are reported;
posing currently supports fixed, revolute and prismatic joints. Poses are
transient; Reset restores the authored scene.

The optional `@needle-tools/usd/kinematics` entry uses
[`closed-chain-ik/core`](https://github.com/gkjohnson/closed-chain-ik-js).
The sample app pins its core-entry-point revision `3e01f7ba953daea5b0388135d9390504fd4ea0e2`
(version 0.0.7), newer than the npm 0.0.3 release. Install that revision or a
compatible version with the core entry point:

```sh
npm install https://codeload.github.com/gkjohnson/closed-chain-ik-js/tar.gz/3e01f7ba953daea5b0388135d9390504fd4ea0e2
```

```js
import {createUsdMechanism, createJointHelpers, mountJointControls} from '@needle-tools/usd/kinematics';
const mechanism = await createUsdMechanism({handle});
const helpers = createJointHelpers(mechanism);
const controls = mountJointControls(container, mechanism);
mechanism.play();
// On input: beginDrag(bodyPath, stagePoint), moveDrag(stagePoint), endDrag().
// Explicit poses use degrees for hinges and stage units for sliders:
mechanism.setJointValue(jointPath, 30);
// In the viewer's update loop:
helpers.update(); controls.update();
// On unload, before disposing the Hydra handle:
controls.dispose(); helpers.dispose(); mechanism.dispose();
```

`loadKinematics: async () => module` accepts a host-provided core module. Viewing
alone loads neither that optional peer nor Rapier. The app's on-demand core
bundle is 64 KB raw / 20 KB gzip, compared with 4.3 MB / 1.65 MB gzip for the
standalone Rapier wrapper with embedded WASM.

Choose **Simulate** for contact dynamics and gravity. That action loads Rapier
on demand. The app rejects incomplete simulations before starting. SDK callers
can use `allowPartial: false` with
`createUsdPhysics` for the same strict check; `getUsdPhysicsLimitations(snapshot)`
reports known descriptor limitations before loading a physics runtime.
Collision approximations come from the active composed USD variant: authored
`convexHull` meshes use a hull, while PhysX `sdf` meshes use a concave compound
of convex parts. Larger SDF-source meshes use a finer cooking grid to retain
mechanical clearances. The adaptation is reported in `physics.backend.adaptations`.
The viewer keeps the selected runtime variant and authored mass properties.

The viewer's **Hold assembly bases** option keeps floating mechanism bases and
isolated assets in place for inspection. This is a preview policy: an articulation
root alone does not make a body kinematic or fix it to the world. With gravity,
other unconstrained bodies need an authored support or ground collider, following
the [USD rigid-body and joint rules](https://openusd.org/release/api/usd_physics_page_front.html).

SimReady catalog access is not a claim of complete SimReady runtime support.
Rendering and bounded joint interaction are available, but simulator-specific
contacts, reduced-coordinate articulations, unsupported joint types and sensor
execution still require the corresponding simulation runtime. MDL materials
use web approximations rather than a native MDL renderer.

`inspectUsdPhysics(handle)` lists scene, movable body and joint paths without
extracting collider geometry. The legacy `createUsdPhysics({mode:'interaction'})`
solver mode remains available to SDK callers supplying Rapier.

To disable public-viewer physics completely, use `?physics=off` or set
`window.usdViewerOptions = { physics: false }` before the entry script loads.
No physics runtime is downloaded in that mode. In Needle mode, simulation uses
the engine's shared lazy module registry. The Three viewer loads the standalone
runtime only after **Simulate** is clicked.
The public viewer uses Rapier 0.21.0.

Hosts can configure `init({ physics: { loadRapier: async () => module } })`, or
provide `physics.moduleUrl` for a different module location. For another physics
contact engine, `physics.createSimulation({ handle, snapshot, scenePath, mode })` can return an
adapter implementing the simulation methods used by the controls (`play`,
`pause`, `isPlaying`, `update`, `reset`, `dispose`, `bodyForObject`, `beginDrag`,
`moveDrag`, `endDrag`). This bypasses the Rapier loader. The package's composed
`readUsdPhysics()` snapshot remains available independently of a simulation.

Physics inspection accepts `readUsdPhysics(handle, {meshGeometry: false})` for
body, joint and collider metadata without mesh buffers. Constrained interaction
uses this mode. Full physics reads return owned typed collision buffers, avoiding
numeric JSON serialization; `GetPhysicsSceneJson()` remains available for existing
low-level integrations.


## Render modes and stage controls

The optional `@needle-tools/usd/renderers` and `/viewer` entries use Three.js r185 or newer. The base loader and `/scene` inspection helpers continue to support r160. A host keeps ownership of its renderer, scene, controls and Hydra handle.

```js
import { WebGPURenderer } from 'three/webgpu';
import { createThreeHydra } from '@needle-tools/usd/three';
import { createWebGpuSupport, createRenderModes } from '@needle-tools/usd/renderers';
import { mountStagePanel } from '@needle-tools/usd/viewer';

const renderer = new WebGPURenderer({ antialias: false });
await renderer.init(); // WebGPU, with Three.js's WebGL2 fallback when needed
const handle = await createThreeHydra({
  USD, scene: usdRoot, renderScene: scene, renderer, url,
  webGpuSupport: await createWebGpuSupport(),
});
await handle.ready();
const modes = await createRenderModes({
  renderer, scene, camera, controls,
  settings: { maxSamples: 512, bounces: 8, denoiser: 'jnlm' },
  // Optional dependency: npm install @meimu/mutracer@0.3.0
  loadPathTracer: () => import('@meimu/mutracer'),
});
await modes.setMode('beauty'); // 'basic' | 'beauty' | 'pathtraced'
// In the host animation loop, after handle.update(delta):
modes.render(camera);
// After renderer.setSize(...): modes.resize();
// On teardown: modes.dispose(); await handle.dispose(); renderer.dispose();
```

When `controls` is supplied, `modes.render()` owns its updates; do not also call `controls.update()` in the host loop. This keeps orbit damping and tracer activity detection in sync. Omit it if the application manages its own controls. `await modes.setSettings({ maxSamples: 256, bounces: 4, denoiser: null })` changes tracer settings; `modes.settings` returns a copy. A renderer clear color supplies the backdrop when `scene.background` is unset; an authored scene background takes precedence. Environment lighting remains separate.

To match Needle Engine's AgX look, call `await configureNeedleAgx(renderer)` before compiling materials on a `WebGPURenderer`, then select `AgXToneMapping` normally. This registers Needle's transform on that renderer, including its WebGL fallback. For MuTracer, pass `configurePathTracer: configureNeedleAgxDisplay` to `createRenderModes` or `mountRenderModePicker`; it applies the same transform after denoising through MuTracer's public display-pass API. This MuTracer integration requires WebGPU extended HDR output; unsupported devices report a mode error. Import both helpers from `@needle-tools/usd/renderers`. The default loader remains compatible with Three r160.

Basic renders directly. Beauty adds Three.js SSGI, ambient occlusion and temporal antialiasing. Path traced uses MuTracer with 512 samples, eight bounces and JNLM denoising; scene and camera edits reset accumulation. MuTracer is an optional peer and must be supplied with `loadPathTracer` when path tracing is enabled. It loads only when selected. A separate output canvas keeps the existing orbit controls connected; an application may supply its own `canvas` for embedded layouts.

Basic and Beauty support optional HDR bloom on `WebGPURenderer`, including its WebGL fallback. It is off by default. Enable it with `await modes.setSettings({ bloom: true, bloomStrength: 0.5, bloomRadius: 0.5, bloomThreshold: 1 })`. Strength ranges from 0 to 10, radius from 0 to 1, and the scene-linear luminance threshold from 0 to 100. Bloom runs after transparent compositing and before the selected tone mapping, retaining Needle AgX. Basic adds an offscreen pass only while bloom is enabled. In the settings picker, the Bloom switch reveals sliders and numeric inputs for these parameters in Basic and Beauty. The path tracers do not apply bloom.

UsdLux light conversion respects luminance, angular size and [area normalization](https://openusd.org/release/user_guides/schemas/usdLux/LightAPI.html). `scenePrimitiveLightIntensityScale` is an additional overall multiplier; the loader retains its legacy default of `0.01`. Pass `1` to use authored luminance without that multiplier, as the public viewer does by default. Catalog entries can override that viewer setting. Dome environments retain their authored intensity independently. Disk and cylinder lights remain geometric approximations, and native Storm thumbnails can differ in area-light transport and display transform. Preview Surface emissive colors remain linear HDR values; Beauty's ambient occlusion does not attenuate their emission.

WebGPU support translates MaterialX surfaces through the bundled TSL loader, including textures, nested graphs and geometry properties. Bounded MaterialX and VDB volumes additionally require the factories from `/volumes`. Gaussian splats use the same WebGPURenderer through the particle-field factory in `createWebGpuSupport()`.

For scenes whose rectangular lights come from USD, `createWebGpuSupport({ lazyAreaLights: true })` loads area-light lookup tables when an authored area light needs them. Hydra readiness waits for those tables before rendering. The default eagerly prepares them for host-created Three.js area lights; with the lazy option, call `await support.prepareAreaLights()` before rendering host-created area lights. EXR, HDR and TGA texture decoders also load only when a corresponding texture is encountered.

MuTracer uses a separate output canvas. `denoiser` accepts `'jnlm'`, `'oidn-fast'`, `'oidn'` or `null`; OIDN selects the small or standard model and filters progressively. Set `denoiserWeightsBaseUrl` to host the package's OIDN weights on your own server.

`configureNeedleAgxDisplay(engine, () => renderer.toneMapping)` follows changes to the host's AgX (Needle), ACES Filmic, Khronos PBR Neutral, Linear, Reinhard or NoToneMapping choice. Needle AgX remains the default when no callback is supplied. NoToneMapping ignores exposure, matching Three's presentation.

The `/scene` entry also exports `setPrimVisible(handle, path, visible)` and `setPrimActive(handle, path, active)`. They synchronize through `handle.editStage`; activation recomposes descendants. Visibility edits the authored default for static visibility, or the current time for animated visibility. These are in-memory stage edits, like variants; the host decides whether to export them.

`await handle.exportUsdz()` returns a `Uint8Array` containing a self-contained
USDZ. It waits for pending `editStage` calls and includes unsaved authored layer
edits, referenced layers, textures and other asset dependencies, including
inactive variants. Composition and animation remain editable. Repackaging a
loaded USDZ also retains edits made inside the package. Available UDIM tiles
are included, and unavailable dependencies are omitted. Use
`handle.exportUsdz({onOmittedDependencies})` to receive their paths. Unused
positions in a sparse UDIM set do not produce warnings. The host can download
the bytes as a Blob with MIME type
`model/vnd.usdz+zip`; the viewer's Download button also offers a compressed ZIP
containing the same localized files. Camera orbit, render settings and physics
overlays remain viewer state rather than authored USD edits.

With the bundled runtime, native packaging runs on a WASM thread and archive
readback yields between bounded chunks. ZIP conversion runs in a module worker,
including decompression, checksums and compression. The viewport and other UI
controls remain interactive. Authored stage mutations wait for the export to
finish so the archive captures a consistent stage. The shared button shows an
animated spinner and an accessible export status, respects reduced motion and
keeps its width stable. Closing the source discards its export; disposal or source
replacement also terminates any ZIP compression worker.

`handle.exportUsdz({onProgress})` and `mountDownloadButton({onProgress})` report
`{phase, completed, total}`. Phases cover preparation, dependency loading,
packaging, readback and (for ZIP) compression. Counts describe that phase; a zero
total is indeterminate. Native packaging reports indeterminate progress.
Older custom native modules retain their synchronous packaging fallback.

The split button is also available independently from `/viewer/download`, with its dropdown, keyboard
navigation, busy state, cancellation and themeable styles:

```js
import { mountDownloadButton } from '@needle-tools/usd/viewer/download';

const downloads = mountDownloadButton({
  container: toolbar,
  getSource: () => currentHandle
    ? { handle: currentHandle, filename: currentFilename }
    : null,
  stateKey: 'my-viewer-download-format', // optional localStorage persistence
  onError: error => console.error(error),
});
// After loading or closing a file:
downloads.refresh();
// When removing the toolbar:
downloads.dispose();
```

The aggregate `/viewer` entry also exports it; the lightweight entry above avoids
renderer imports and supports Three r160 consumers. ZIP is the default. `format`, `setFormat()` and `onFormatChange` support host-owned
preferences; omit `stateKey` to avoid localStorage. Set `style: false` for custom
styles, or override the shared viewer CSS variables and
`--usd-download-menu-width`. `getSource` may restrict `formats` and supply
`isCurrent()` for additional cancellation checks. Hosts with application menus
can coordinate through `onOpenChange`, `onMenuNavigate`, `openMenu()` and
`closeMenu()`; no workbench or global app state is required.
Supply `DownloadSource.exportGltf({onProgress,signal})` to offer glTF downloads
as `.glb`, and `DownloadSource.share()` to offer Share on Needle Cloud. Selecting
Cloud changes the primary button to Share; uploading starts only when that
button is clicked. Selecting a file format changes it back to Download.

MuTracer's built-in conversion supports ordinary Three.js PBR surfaces, including the viewer's MDL input approximations. Arbitrary MaterialX graphs, bounded volumes, custom primvar shaders, per-point/curve opacity, Gaussian splats and PMREM-only environments cannot currently be translated by this integration; selecting path tracing preserves the current mode and reports the unsupported content. Applications can supply `convertMaterial` and `convertLight` for their own MuTracer conversions. Use an equirectangular HDR/EXR environment for path tracing.

For controls, `mountRenderModePicker` from `/viewer` wraps the same render-mode controller. `mountStagePanel({ handle, stage, scene, camera, controls, setCamera })` adds cameras, purposes, variants, payloads, a searchable prim tree, attributes, relationships, metadata, layers and a timeline. `setCamera` receives the selected, fully composed Hydra camera, or the supplied free camera. Use `beforeEdit`/`afterEdit` to coordinate host integrations such as physics. Dispose the panel before disposing its handle. The default stylesheet loads relative to the installed module; pass `style: false` to provide your own styles. `inspectStage`, `inspectPrim`, `setVariant`, `setPayloadLoaded` and `stageCameras` from `/scene` are available without the UI.

`getSelectionBounds(handle, selection)` from `/viewer/inspect` returns world
bounds for prims, instances and mesh GeomSubsets at their current render poses.
Subsets need no material binding; subdivided subsets use their control-cage
extent. The app's **F** shortcut uses these bounds to frame the selection.


Use `mountRenderModePicker({ layout: 'settings', ... })` for mode, exposure and tracer controls in a settings panel. `onSettingsChange` reports preferences for host persistence; the default compact picker remains available.

Pass `containers: { stage, properties, layers, timeline, view }` to host the
stage controls in separate layout panels. These are plain HTMLElements; the SDK
has no framework or Dockview dependency. The optional `view` host places camera and purpose controls in a shared settings panel. Timeline controls provide frame stepping, range endpoints, numeric entry and scrubbing. `stateKey` persists the prim filter,
collapsed branches and selection. `onSelect` reports the selected prim path;
`panel.selectPrim(path)` connects viewport picking to the inspector. `onOpen`
lets a host reveal its panels, and `onStage` receives refreshed stage information.
The callback also receives the complete immutable selection as its second
argument. `panel.selectMany(items)` supports multiple authored identities;
`panel.selection` and `panel.selectedProperty` expose inspection context.
`panel.navigate('/Looks/Material/Shader.inputs:roughness')` follows a property
without framing the camera. Properties provides target/connection links,
Back/Forward, filtering, copying and selected-property provenance.

For viewport picks, `handle.resolvePick(renderPath, instanceIndex)` translates
the renderer's index to an authored path and instancer context. Point glyphs,
mixed prototypes, masking and nested instancers use the same mapping;
`handle.resolveSelection(renderPath, count, items)` returns renderer indices for
outlines/framing. Authored point IDs are exact strings. `panel.selectPrim(item)`
accepts these identities as well as ordinary prim paths.

The app outlines face GeomSubsets when selected or hovered in Stage. **View →
Pick → Mesh subsets** enables subset picking in the viewport. Hydra's authored
face IDs preserve the selection through triangulation and subdivision, including
subsets without material bindings. `mountStagePanel({onHover})` reports the
hovered prim path (or `null`) for host viewport integrations.

`mountRepl` from `/viewer` mounts an inline JavaScript console with expression
results, top-level await, errors and bounded command history. Supply
`getContext()` for the current `{USD, stage, handle, panel, selection}` and
`edit: callback => panel.edit(callback)`. Return `null` from `getContext` before
closing the document. Ctrl/Cmd+Enter runs; `help` lists symbols/shortcuts.
Declarations are command-local; `scratch` persists only for the current
document. This is trusted in-page JavaScript, not a sandbox.

`panel.edit(callback)` serializes mutations through `handle.editStage` and the
host lifecycle. A failed arbitrary callback can leave authored changes; those
changes are synchronized and the host restored before the error is rethrown.
This is not automatic rollback/undo or a save/export workflow. Do not nest a
second `handle.editStage` inside the callback.

Embedded panels do not add a second Stage button. `inspectStage().time` is null
for static content, including files that only declare frame bounds; otherwise it
reports the composed animation range. Timeline contents refresh after variant and
payload edits, with regularly spaced frame ticks. In the public viewer, changing
files never reopens or redocks a timeline the user closed or arranged.

The development viewer uses Dockview Core for resizable, dockable, floating and
popout panels, saved workspace layouts and viewport maximization. Its local
Needle brand assets support system, light and dark UI themes independently of
the scene background.

## KTX2 material textures

UsdUVTexture and MaterialX image inputs can load 2D KTX2 textures. Basis workers
load on demand. Color maps retain GPU compression where supported; scalar-channel
or normal-value remapping requests a separate RGBA decode without changing the
shared color map. Authored color-space settings override container metadata.

Modern Three.js resolves its bundled Basis decoder assets by default. To host
them yourself (required with Three r160), pass the matching decoder directory:

```js
const handle = await createThreeHydra({
  USD, scene: usdRoot, renderScene: scene, renderer, url: '/model.usda',
  ktx2TranscoderPath: '/basis/', // basis_transcoder.js and basis_transcoder.wasm
});
```

Needle Engine's USD plugin accepts the same `ktx2TranscoderPath` option. The
loader owns its workers and drains active decodes before terminating them.
Dome environments support HDR, EXR and ordinary image textures.

## Contact

For commercial use, contact [hi@needle.tools](mailto:hi@needle.tools).

[Needle](https://needle.tools) · [GitHub](https://github.com/needle-tools) ·
[Discord](https://discord.needle.tools) · [Forum](https://forum.needle.tools)

## SimReady glTF interoperability

`@needle-tools/usd/gltf` exports ordinary stages as standard GLB files. Assets
with authored SimReady or USD physics data also retain Khronos physics,
`NEEDLE_simready` runtime bindings and defined semantic labels, using the
optional SimReady package. USD Viewer's GLB export uses this path. Downstream glTF consumers opt in
to the shared mechanism and physics runtime with `registerSimreadyLoader` from
`@needle-tools/simready/gltf`.
Mesh Baker can optimize these GLBs while retaining that contract. See [the export/runtime guide](https://github.com/needle-tools/simready/blob/main/docs/usd-export.md)
for usage, units, preservation guarantees and runtime
limitations. Loading never starts a simulator automatically.

Exports use a closed runtime contract. Geometry and appearance use standard glTF;
converted physical values and semantic labels use their defined runtime fields.
Source USD property bags, unconsumed primvars, authoring arrays, shader inspection
data and vendor property archives are excluded. Source evidence and unsupported
feature inventories belong outside the GLB.

Triangle islands in UDIM atlases that exceed browser canvas limits export with
individual tile materials and compact vertex sets, retaining the original tile
resolution. Smaller atlases keep their existing layout.

The download menu defaults to **Full-resolution textures** for every format.
Turn it off to export the loaded preview textures. This selection is independent
of the viewport's texture quality. The same remembered checkbox applies to ZIP, USDZ, glTF and Cloud sharing.
Changing format does not change its value. Cloud sharing packages the selected
format and texture quality, including current stage edits.

`exportSimreadyGltf({handle, exporter, textureResolution: 'original'})` uses a
native USD handle's temporary `createTextureExport({signal, resolution})` scope to load
original images and reapply channel and UV conversions. Export leaves preview
materials intact and disposes temporary textures on completion or failure.
Use `textureResolution: 'preview'` for the loaded images. A glTF input can only
re-export the images it contains; it has no external USD originals to recover.

In Node.js, `exportSimreadyGltfToFile({handle, exporter, signal}, destination)`
from `@needle-tools/usd/gltf/node` writes binary data to temporary storage in
the destination directory and replaces the destination after export succeeds.
For a headless stage opened with `createThreeHydra({..., textureMode: 'export'})`,
compatible original PNGs can pass through without a decode. The host still
provides image and canvas support for textures that need pixel processing.
An optional `transformPng` callback can perform normal-map row and channel
flips with the host's image codec.

`handle.exportUsdz({textureResolution: 'preview', signal})` resizes packaged
PNG, JPEG and WebP images in an isolated browser worker, leaving authored layers,
variants, asset paths, other dependencies and the live stage intact. Rewritten
USDZ entries remain uncompressed and aligned to 64-byte boundaries. Other image
encodings reject preview archive conversion rather than silently changing the
encoding or discarding HDR data; full-resolution archives preserve their bytes.
The download control forwards the same quality to all formats and its Cloud
callback. Preview textures use the configured preview limit, or 512px.
For USDZ export, an export-scoped `urlModifier` can supply published preview
images. The archive uses the ordinary image source when the modifier returns
`undefined`, and preview export resizes oversized images.

## License

The SDK is licensed under the [MIT License](LICENSE.txt). See the
[third-party notices](THIRD_PARTY_NOTICES.txt) for bundled components.
