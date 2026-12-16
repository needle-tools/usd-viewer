# Needle USD Viewer

[Open USD Viewer](https://usd-viewer.needle.tools/) · [Build with the SDK](usd-wasm/README.md#install) · [MIT License](LICENSE.txt)

Open, inspect, edit, and export composed OpenUSD stages in your browser. OpenUSD
26.11.1 runs in WebAssembly, with MaterialX, OpenSubdiv, and OpenExec. Needle's
Three.js Hydra delegate renders meshes, Gaussian splats, and volumes together
on WebGPU, with MuTracer path tracing. Pose articulated assets with IK and FK,
or run contact simulations with Rapier.

The viewer and the `@needle-tools/usd` SDK are open source under the MIT
License. Use, fork, and ship the code in your own projects.

## Open a scene

Drop a USD, USDA, USDC, USDZ, glTF, or GLB file into the viewer, or open a scene
from a URL. Open a ZIP archive, folder, or set of files to bring the root stage
and its dependencies together. Choose a stage root when an archive contains
several USD files.

OpenUSD resolves references, payloads, and textures from their source locations.
Adobe's `usdGltf` plugin imports glTF and GLB with linked buffers, images, and
Draco-compressed geometry. USD stages can also load native `usdDraco` mesh
payloads. glTF links with `NEEDLE_simready` use the interactive glTF loader for
dragging and simulation.

Use **USD Viewer** for a full viewport or switch to **USD Studio** for dockable
Stage, Properties, Layers, Files, Timeline, Examples, and Console panels.
Switching keeps the scene open and your Studio layout ready for next time.

## Work with the stage

- **Render.** Choose Basic or Beauty for raster rendering, or Pathtraced for
  MuTracer on WebGPU. Raster rendering also supports WebGL. Use authored cameras and
  USD Lux lights, adjust exposure and bloom, and render MaterialX and Preview
  Surface materials, including UDIM textures. OpenSubdiv evaluates uniform and
  adaptive surfaces, including animated holes, corners, and crease sharpness.
- **Inspect and edit.** Explore composed layers, variants, payloads, visibility,
  and purpose. Pick native instances or individual point instances. Follow
  connections and see where values are authored. In Files, switch stage roots,
  inspect layers and textures, and edit USD attribute arrays with undo and redo.
  Scrub time samples or work directly with the stage in the JavaScript Console.
  See [inspection and editing](docs/inspection-and-editing.md).
- **Pose and simulate.** In Simulation, drag connected parts with IK or switch
  to FK to move a single joint directly. Both modes respect authored joint
  coupling. Inspect joint limits and colliders or run supported Rapier contact
  simulations with the asset's collision shapes and filters. Hold assembly bases
  for inspection or let the whole assembly move.
- **Export.** Download a USDZ or ZIP with its USD dependencies, or export GLB.
  Choose original or preview textures independently of what the viewport displays.
  SimReady exports use the authored pose by default and can include a changed pose.

For renderer and physics details, see the SDK's [render modes and stage
controls](usd-wasm/README.md#render-modes-and-stage-controls) and
[interactive physics](usd-wasm/README.md#interactive-physics). See
[Native MDL references](docs/mdl-reference-rendering.md) for comparing the
viewer's authored-input material approximations with native NVIDIA rendering.

## Explore examples

**Examples** brings together the USD Museum, Needle USD Test Assets, SimReady
Central, USD Working Group assets, Khronos glTF samples, and collections you
open by URL. Compare Beauty previews with native usdview/Storm captures.

- **Learn USD.** Explore the [USD Museum](https://github.com/beersandrew/usd-museum)
  on its authored cameras or open the [USD Concepts exercises](usd-wasm/tests/fixtures/coverage/usd-lessons/README.md)
  to see opinion strength, payloads, relocates, and animation blocks in small
  stages you can inspect. The [composition workshop](usd-wasm/tests/fixtures/coverage/composition-workshop/README.md)
  covers layered shots, variants, and view-dependent splats.
- **See OpenExec and OpenSubdiv in action.** Scrub Balance Scale to frame 24 to
  see an OpenExec computation tip the beam. The
  [worked example](usd-wasm/examples/openexec-balance/) includes the USD schema,
  C++ computation, and build setup. Open Pip and Pop to see animated subdivision
  holes and creases.
- **Find a simulation-ready asset by what it does.** In [SimReady Central](https://huggingface.co/spaces/nvidia/simready-central),
  search for “tool for picking small boxes”. NVIDIA USD Search returns models
  such as the SCHUNK EGK 25 and OnRobot 2FG14 grippers by matching the description.
  Filter by publisher or SimReady profile, then open the published USD revision.
  To try joint dragging on local examples, open Steam Engine or Bauhaus Mobile
  in **Needle USD Test Assets**.

## Viewer URL options

| Parameter | Values and behavior |
| --- | --- |
| `file` | USD or glTF asset URL. Relative dependencies resolve from the asset's source. |
| `download` | `zip` starts a ZIP export once the asset is ready. Combine it with `file`. |
| `workspace` | `viewer` or `studio` opens the corresponding workspace. |
| `collection` | Hugging Face dataset URL, optionally with `/tree/REVISION/FOLDER`. Repeat the parameter to add multiple collections to Examples. |
| `viewer` | `three` for the Three.js Hydra delegate or `needle` for the Needle Engine loader. |
| `render` | `basic`, `beauty`, or `pathtraced`. |
| `complexity` | `adaptive`, `low`, `medium`, `high`, or `very-high` sets subdivision detail. |
| `environment` or `env` | Use `neutral` (default), `studio`, `fasthdr-studio`, or `venice-sunset`. Also accepts `room`, `none`, a direct HDR, EXR, KTX2, PNG, or JPEG URL, or any preset in the [full list](public/viewer-app.js#L70). |
| `background` | `light` or `dark` sets the viewport backdrop. |
| `theme` | `light` or `dark` overrides the UI theme, including the embed fallback. |
| `textures` | `preview` or `original` controls SimReady texture resolution in the viewport. |
| `sparkTextures` | `0` disables Spark GPU texture compression for eligible raster textures. |
| `embedFallback` | `1` previews the embed fallback. The **Open in a new tab** link opens the scene normally. |

Try a [scene with a custom environment](https://usd-viewer.needle.tools/?viewer=needle&environment=fasthdr-studio&file=/test-fixtures/usd-concepts/camera_light.usda)
or open the [AGIBOT collection in Studio](https://usd-viewer.needle.tools/?workspace=studio&collection=https%3A%2F%2Fhuggingface.co%2Fdatasets%2Fagibot-assets%2Fsimready-assets).

## Embed the viewer

The threaded OpenUSD runtime needs `SharedArrayBuffer` and cross-origin
isolation. Serve the top-level page over HTTPS or localhost with these headers
and use a compatible COEP policy throughout the frame chain.

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Delegate isolation to the viewer in the iframe.

```html
<iframe
  src="https://usd-viewer.needle.tools/"
  title="USD Viewer"
  allow="cross-origin-isolated"
></iframe>
```

If the host sets a `Permissions-Policy` for `cross-origin-isolated`, include
the viewer origin. For a cross-site embed, the viewer document serves
`Cross-Origin-Resource-Policy: cross-origin`. Add that header to self-hosted
viewer documents too.

If the frame cannot run OpenUSD, **Open in a new tab** opens the same scene.
Sandboxed embeds need `allow-popups` and `allow-popups-to-escape-sandbox` for
that action.

## Build with OpenUSD

Use [`@needle-tools/usd`](https://www.npmjs.com/package/@needle-tools/usd) to
embed the OpenUSD runtime, render a stage in a Three.js or Needle Engine app,
or build your own inspection, editing, and export tools. The
[SDK setup guide](usd-wasm/README.md#install) covers dependency versions and
[optional entry points](usd-wasm/README.md#load-only-the-tools-you-need).

The WebAssembly runtime includes native MaterialX and OpenSubdiv. Browser
material rendering and authoring use `@needle-tools/materialx`. See the
[app manifest](package.json) and [SDK manifest](usd-wasm/package.json) for
package versions and the
[WebAssembly build metadata](usd-wasm/src/bindings/openusd-build-info.json) for
native versions, source revisions, and enabled plugins.

On macOS, the [native Hydra integration](native/README.md) runs the Three.js
renderer in usdview, Blender, and Houdini Solaris. The
[distribution guide](native/DISTRIBUTION.md) covers host compatibility and
installation from source. Keep the checkout and Electron helper in place.

## Run locally

Use Node.js 24 for local development and tests.

```sh
git submodule update --init --recursive
npm ci
npm start
```

Open the localhost URL printed by the server. The viewer lives in `public/`,
and the SDK and Hydra bridge live in `usd-wasm/`. Run `npm run build` to
precompress runtime assets before serving them or `npm run prepare:public` to
prepare a static distribution. For static hosting, set the isolation headers
above and serve HTML, CSS, JS, Wasm, and JSON with `Cache-Control: no-cache` so
the browser revalidates the UI and runtime together.

Set `USD_VIEWER_SPARK=0` when preparing a static build or starting the Node
server to omit Spark. The [spark.js license terms](https://ludicon.com/sparkjs/eula.html)
apply when distributing the viewer with Spark. Texture compression affects
the raster viewport. Exports use source textures, and Pathtraced builds its
own texture atlas.

### Tests

Install SDK test dependencies with `npm ci --prefix usd-wasm`.

- `npm run test:release` checks the viewer and SDK.
- `npm run test:package` checks the packed SDK in modern and legacy Three.js consumers.
- `npm run test:viewer-assets -- --help` lists options for a targeted Chrome asset sweep.

See the [SDK test scripts](usd-wasm/package.json) and the
[release workflow](.github/workflows/Publish.yml).

## License and releases

The viewer and SDK are licensed under the [MIT License](LICENSE.txt).
See the [viewer notices](THIRD_PARTY_NOTICES.txt) and
[SDK notices](usd-wasm/THIRD_PARTY_NOTICES.txt) for third-party terms.

Read the [viewer changelog](CHANGELOG.md) and [SDK changelog](usd-wasm/CHANGELOG.md)
for release history.
