# USD Viewer

A web viewer for Universal Scene Description files, created and maintained by
[Needle](https://needle.tools).

[Open USD Viewer](https://usd-viewer.needle.tools/)

The viewer combines:

- WebAssembly bindings built from modern [OpenUSD](https://github.com/PixarAnimationStudios/OpenUSD).
- Needle's three.js Hydra render delegate for WebGL and WebGPU rendering.

For commercial use of the source code, please contact [hi@needle.tools](mailto:hi@needle.tools).

## Features

- Load USD, USDA, USDC, USDZ, and glTF/GLB assets in the browser.
- Load folders or multiple dropped files so USD references, payloads, textures, and nested packages can resolve together.
- Render OpenUSD composition through Hydra, including variants, payloads, visibility, purpose filtering, native instances, PointInstancer prims, cameras, and USD Lux lights.
- Use OpenSubdiv, Adobe `usdGltf` with Draco-compressed glTF/GLB import, native `usdDraco` payloads, and Hydra-provided MaterialX documents in the OpenUSD 26.11.1 wasm bundle.
- Render meshes, Gaussian particle fields and bounded volumes together with WebGPURenderer. Choose Basic, Beauty or MuTracer path tracing; MuTracer loads when selected.
- Evaluate uniform or adaptive OpenSubdiv surfaces, including animated creases, corners and holes.
- Inspect and follow individual properties, pick native/point instances, select multiple objects and run the embedded JavaScript REPL.
- Arrange Stage, Examples, Properties, Layers, Files, Timeline and Console in a persistent workspace. The viewer preserves user-chosen timeline placement and open/closed state.
- Package/export authored stages as USDZ through the OpenUSD wasm API.

The viewer uses **OpenUSD 26.11.1**, **MaterialX 1.39.5** and **OpenSubdiv 3.6.1**.
Its native build includes Adobe **`usdGltf`**, **`usdDraco`** and **`usdGltfDraco`**,
including glTF/GLB import and Draco-compressed geometry. Browser material rendering
and authoring use **`@needle-tools/materialx` 1.8.1**. See the
[SDK's runtime and plugin inventory](usd-wasm/README.md#runtime-and-plugins)
for build details and source metadata.

The header switches between **USD Viewer**, with a full viewport and an Examples
menu, and **USD Studio**, with the dockable inspection and authoring workspace.
Switching keeps the loaded scene and Studio layout. The choice is remembered;
new visitors start in Viewer, while existing saved workspaces open in Studio.
Use `?workspace=viewer` or `?workspace=studio` to link to a specific mode.

Under **View → Rendering**, drag the exposure slider or enter an exact value.
Switch on **Bloom** in Basic or Beauty to adjust strength, radius and threshold.
Path tracing has a slider for bounces.

Examples includes the complete [NVIDIA SimReady library](https://huggingface.co/datasets/nvidia/simready-assets),
with NVIDIA's published previews and CC BY 4.0 attribution. The catalog is loaded
when opened; USD files and their relative dependencies stream from Hugging Face
when selected. Both asset and preview URLs use the dataset revision recorded in
[the catalog](public/data/nvidia-simready.json). Refresh it with
`npm run prepare:simready-manifest` (or pass a full dataset commit SHA after `--`).

Additional collections appear as their own Examples folders. To open a Hugging
Face dataset or dataset folder, add
`collection=https://huggingface.co/datasets/OWNER/DATASET` to the viewer URL
(repeat `collection=` for multiple folders). For example:
[AGIBOT collection](https://usd-viewer.needle.tools/?workspace=studio&collection=https%3A%2F%2Fhuggingface.co%2Fdatasets%2Fagibot-assets%2Fsimready-assets).
`/tree/REVISION/FOLDER` URLs are supported as well. Entry points and previews come
from the dataset's published inventory; USD dependencies use the normal resolver.
Add built-in collections to `DEFAULT_COLLECTIONS` in
[viewer-collections.js](public/viewer-collections.js).

SimReady browsing defaults to 512 px texture previews where NVIDIA publishes
those images. Maps without a published preview use their original URL and are
resized after decoding. **View → Scene → Textures → Original** keeps full source
resolution; the menu shows the asset's original texture download size. Geometry
and authored material values appear before textures finish, and download activity
remains visible in the viewport. The expandable download list shows per-file and
combined byte totals,
percentages, transfer speed and estimated time remaining. Unknown file sizes
stay indeterminate until reported; totals cover dependencies discovered so far.
Exports retain the original USD dependencies, independently of this display setting.

App and SDK modules are served with `Cache-Control: no-cache`, so browsers
revalidate them on every load and a reload never mixes cached modules with a
newer UI. Unchanged files return 304. Hosts other than `server.js` need the same
header for `.js`, `.mjs`, `.css`, `.wasm`, `.json` and `.html` files.

The viewer uses `SharedArrayBuffer`, so it must be served with the required
COOP/COEP headers:

```js
res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
```

## Development

```sh
git submodule update --init --recursive
npm ci
npm start
```

Then open the local URL printed by the server. `0.0.0.0` is not a good browser
origin for this app because `SharedArrayBuffer` requires a secure isolated
context.

The public viewer entrypoint lives in `public/`. The package and the three.js
Hydra bridge live under `usd-wasm/`. Node.js 22.12 or newer is required for local
development. The npm package version is maintained in `usd-wasm/package.json`;
the private server has its own version.
The Node server serves browser assets from the installed packages and bundles the
kinematics module at startup. For production, run `npm run build` before
`npm start` to precompress the runtime assets. The server can also serve the
original files. `npm run prepare:public` copies assets for static distribution.
Minimal package usage examples for plain three.js and Needle Engine live in
[usd-wasm/README.md](usd-wasm/README.md).

The viewer bundles spark.js and compresses eligible original PNGs by default in
WebGL and WebGPU raster rendering. Turn off **Compress GPU textures** or use
`?sparkTextures=0`. Set `USD_VIEWER_SPARK=0` when building a static viewer or
starting the Node server to omit the runtime. Check the
[spark.js license terms](https://ludicon.com/sparkjs/eula.html) before distributing
the viewer with Spark. Exports use the source textures, and Pathtraced mode
builds its own texture atlas.

The app owns its workspace, catalogs, URL state and input policy. Reusable USD
loading, scene operations, source reads, editing commands and export live in the
package. Files and Console load when opened. Embedded viewers can use `/runtime`,
`/three` and `/viewer/inspect`, then import `/editing`, `/viewer/repl` or
`/viewer/download` on demand; see the package README for the loading boundary.

## Compiled OpenUSD plugins

The standard viewer includes the [Balance Scale computation](usd-wasm/examples/openexec-balance/) as a static plugin. The [example build](usd-wasm/examples/openexec-balance/#rebuild-the-standard-viewer-with-balance-scale) shows how to link a computation directly into a viewer you distribute. Choose **Examples → Needle → OpenExec → Balance Scale** and scrub to frame 24 to see it tilt. Use the optional general host when your deployment needs to load independently built C++ plugins. One host can serve multiple plugins, including OpenExec computations, asset resolvers and file formats.

### Build the general host

Use the [Needle OpenUSD fork](https://github.com/needle-tools/OpenUSD) and Emscripten revisions recorded in the [runtime build metadata](usd-wasm/src/bindings/openusd-build-info.json). Start with two configured wasm32 Release build trees for the fork’s threaded Hydra bridge. Set `OPENUSD_SOURCE` to the fork checkout and `JSPI_BUILD` and `ASYNCIFY_BUILD` to the corresponding build directories. The bridge needs `PXR_BUILD_HD_EMSCRIPTEN=ON`, USD imaging, a monolithic static OpenUSD build and Wasm builds of its dependencies. Enable `PXR_BUILD_EXEC` for computation plugins. Each plugin can use the libraries and backends enabled in its host.

Run these commands from the viewer repository root. The CMake include enables Emscripten’s general dynamic linker for the binding target. Build the JSPI tree and its dependencies with native Wasm exceptions (`-fwasm-exceptions`) and the Asyncify tree with `-fexceptions`. Configure these trees without the static balance example when building Balance as a side module.

```sh
host="$PWD/usd-wasm/plugin-sdk/host.cmake"
cmake -S "$OPENUSD_SOURCE" -B "$JSPI_BUILD" -DPXR_EMSCRIPTEN_RUNTIME=JSPI -DCMAKE_PROJECT_usd_INCLUDE="$host"
cmake --build "$JSPI_BUILD" --target emHdBindings.jspi
cmake -S "$OPENUSD_SOURCE" -B "$ASYNCIFY_BUILD" -DPXR_EMSCRIPTEN_RUNTIME=ASYNCIFY -DCMAKE_PROJECT_usd_INCLUDE="$host"
cmake --build "$ASYNCIFY_BUILD" --target emHdBindings
```

### Build a plugin against the host

Compile the same C++ registration and implementation for each profile. Use the host’s Emscripten compiler, generated OpenUSD headers, dependency headers and exception ABI. Set `JSPI_DEPS` and `ASYNCIFY_DEPS` to the corresponding dependency prefixes containing the oneTBB headers. This example produces two independently loadable binaries from Balance Scale.

```sh
example="$PWD/usd-wasm/examples/openexec-balance"
plugin="$PWD/.cache/plugins/openexecBalance"
mkdir -p "$plugin"
cp -R "$example/resources" "$plugin/"
em++ -std=c++17 -DNDEBUG -Oz -pthread -fPIC -fwasm-exceptions -sSIDE_MODULE=1 \
  -I"$JSPI_BUILD/include" -I"$JSPI_DEPS/include" "$example/balance.cpp" -o "$plugin/jspi.wasm"
em++ -std=c++17 -DNDEBUG -Oz -pthread -fPIC -fexceptions -sSIDE_MODULE=1 \
  -I"$ASYNCIFY_BUILD/include" -I"$ASYNCIFY_DEPS/include" "$example/balance.cpp" -o "$plugin/asyncify.wasm"
```

For your own plugin, supply your C++ sources and copy its `resources/plugInfo.json`, generated schema and other resources into the plugin directory. Keep the usual OpenUSD type and schema registrations. For a `"Type": "library"` descriptor, set `"LibraryPath": ""` in the web package. The viewer loads the selected profile’s binary at startup and OpenUSD discovers its metadata under `/usd/<plugin-directory>/resources`.

### Run a viewer with plugins

Stage the host and plugin directories into a fresh output directory. Pass additional plugin directories in dependency order. You can stage a new set against the same host binaries whenever a plugin changes.

```sh
bindings="$PWD/.cache/viewer-bindings"
node usd-wasm/plugin-sdk/stage-host.mjs "$bindings" "$JSPI_BUILD" "$ASYNCIFY_BUILD" "$plugin"
USD_VIEWER_BINDINGS_DIR="$bindings" npm start
```

Open **Balance Scale** in the gallery. To exercise the same staged plugin from Node, run `node "$example/node.mjs" "$bindings/index.js" asyncify`, or select `jspi` on a Node runtime with JSPI enabled. For a static deployment, set the same environment variable when running `npm run prepare:public`. An ordinary viewer build uses the bundled bindings. Plugin selection belongs to the deployment and is fixed before the first stage opens.

## Examples and render settings

Use **Examples** to browse Needle coverage fixtures, executable JavaScript lessons,
the complete NVIDIA SimReady library, the separate Hugging Face test set,
collections opened by URL, USD Working Group assets and glTF samples.
The Examples footer switches between Beauty previews and native usdview/Storm
captures, and remembers your choice.

**Examples → USD Museum** has searchable wings and exhibits with the
museum's published previews. The full tour and wing tours open on their
authored cameras. The viewer evaluates connected transform operations with
OpenExec, including the FK controller outputs in the Rigging wing.
[USD Museum](https://github.com/beersandrew/usd-museum)

The animation collection includes a rolling cube, heartbeat, lighthouse day/night
cycle, orrery, waving flag, bellows and chasing beacon lights. Continuous loops
return to their first pose, including the referenced and value-clip examples.
**Subdivision → Pip and Pop** demonstrates animated hole faces and crease/corner
sharpness in a five-second loop.

**Cameras → The Night Shift** follows a clockwork owl and brass refractor
through a four-second loop. The [camera and lighting studies](usd-wasm/tests/fixtures/coverage/cinematography/README.md)
also cover a dolly zoom, orthographic inspection cameras, and an animated spotlight.

The [composition workshop](usd-wasm/tests/fixtures/coverage/composition-workshop/README.md)
covers list editing, nested variants, shader inputs, layered shots, and
view-dependent Gaussian splats. Each example has a short exercise in the guide.

**Examples → Needle → USD Concepts** includes [short exercises](usd-wasm/tests/fixtures/coverage/usd-lessons/README.md)
for opinion strength, payloads, relocates, animation blocks, and other USD rules.
Open **Files** for the USDA behind each exercise.

**Examples → Needle → OpenExec** includes a signal rail, tide dial, and desk
lamp with connected transforms. The Beacon scene uses the same evaluation to
drive a light. Scrub the timeline to see the computed motion and lighting.

Generate fixture reference captures with local OpenUSD/Storm using
`usd-wasm/scripts/render-coverage-thumbnails.py` and
`usd-wasm/scripts/render-api-thumbnails.py`.

**Files** starts as a background tab in the default Studio layout. Select it to
inspect the current JavaScript lesson or USDA for a composed layer. If you close
the tab, reopen it from **Window → Files**. Layer text comes from the USD API, includes unsaved authored edits and
updates when the stage changes. A filterable file tree appears when the pane
is wide enough, with an adjustable sidebar; narrow panes use a source picker.
Supplied files, JS helpers, material source and loaded textures are available
alongside the layers. Text can be copied, raster images can be previewed, and
other binary files show metadata. Click a file to inspect it. Double-click a USD
file in the tree or drag it into the viewport to open it as the stage root.
Files from a dropped folder stay available when switching roots.
Selection and sidebar preferences are remembered. Layer and texture references,
JavaScript imports and USD prim/property paths are clickable. Relative file
references resolve from the containing layer, and Back/Forward restores source
locations. Following a USD target also updates the stage inspector while keeping
Files visible.

Literal arrays collapse to compact controls. Open one to inspect named columns,
color swatches or matrix grids in a paged table in the resizable right sidebar.
**Expand arrays** shows their values inline; **Compact arrays** restores the
table links. This toggle appears only for sources containing expandable arrays.

Large geometry layers export on a native worker. The Files panel keeps their numeric arrays
compact and reads raw text in bounded pages; opening a data table decodes that
array on demand. Copy uses the complete authored source.

The sidebar remembers its width. Cells support spreadsheet paste,
row insertion/removal, keyboard navigation and a raw view. USD attribute edits
use the native API and support undo/redo; they are included in stage downloads.
Variant-source arrays and metadata remain inspectable without guessing an edit
context. JavaScript lesson edits stay in a draft until **Run**. **Edit source**
opens the lesson text, and **Array** creates or edits a literal at the cursor.
The Console uses the same **Array** tool while writing new commands. Computed
expressions remain source code and are never evaluated for inspection.

**Production → Workshop Shot / Workshop Asset** demonstrates relative references,
a geometry payload, separate material layers, finish variants and shot lighting.
**Texture Formats** contains real KTX2 UASTC, linear EXR, PNG, JPEG and TGA inputs.

For movable assemblies, select a rigid body or joint and click **Interact** in
Properties, or open **Window → Simulation → Interact**. Drag the part in the
viewport; joints keep their authored limits and attachments. **Reset** restores
the scene. Joint sliders are also available in Simulation, and **View → Helpers →
Joint constraints** controls viewport axes and limits. Interact uses an optional
kinematics core; **Simulate** loads Rapier for supported contact simulations.
The **Joints** toggle in Simulation controls the same helpers during either mode.
Simulate holds isolated rigid assets and the bases of floating jointed assemblies
by default, leaving movable parts dynamic. Uncheck **Hold assembly bases** to let
the whole assembly move freely. Contacts follow the asset's collision shapes and filters.
An [articulation root](https://docs.omniverse.nvidia.com/kit/docs/omni_physics/108.0/dev_guide/rigid_bodies_articulations/articulations.html#floating-and-fixed-base)
does not by itself fix an asset to the world. Holding its base is a viewer preview
option; other unconstrained bodies need a supporting collider to rest on under gravity.
The viewer preserves authored damping, including zero. When it is unspecified,
linear damping defaults to 0 and angular damping to 1 per second, matching ordinary
Needle rigid bodies. Grabs add temporary damping while the pointer is held.
Enable **Colliders** in Simulation to inspect collision geometry with green
outlines and translucent faces. During simulation, this shows the solver's shapes.

Fresh viewer settings select Beauty and Adaptive. Render mode, quality and detail
choices are remembered; an explicit URL overrides them. The viewport backdrop
follows the UI theme by default. Choose Light or Dark in the Background control
to override it. The Examples panel preserves selection,
category and scroll position, and its divider/width can be adjusted.

Adaptive uses camera-independent curvature rates with a bounded triangle budget.
MDL materials use documented authored-input approximations. Path-tracer, volume,
physics and NURBS limitations are described in the [SDK README](usd-wasm/README.md).

For native MDL comparisons, render complete USD scenes with an NVIDIA RTX renderer or material
probes with the NVIDIA MDL SDK. See [Native MDL references](docs/mdl-reference-rendering.md)
for setup and commands; configure the renderer host and SDK paths for your machine.

## Hydra renderer for desktop applications

The macOS Hydra plugin runs the Three.js renderer in usdview, Blender and
Houdini Solaris. See [native setup](native/README.md) for building, installing
and selecting the renderer in each application, and
[distribution](native/DISTRIBUTION.md) for host compatibility and packaging.
Installation requires building from source and keeping the checkout and Electron
helper in place. A ready-to-install native binary package is not available yet.

## Viewer URL Options

The main options are `viewer=three|needle`,
`render=basic|beauty|pathtraced`,
`complexity=adaptive|low|medium|high|very-high` and `background=light|dark`.
Use `file=` for a USD URL; relative dependencies resolve from its source.
Add `&download=zip` to a direct USD link to start a ZIP export when the asset is ready.

The viewer environment can be selected with `?environment=` or `?env=`.
Supported values include:

- `neutral` - local default HDR environment.
- `helicopter` or `helicopter-landing-pad` - local HDR test environment.
- `room` - three.js `RoomEnvironment`; maps to Needle's studio environment for the Needle Engine loader.
- `none` or `off` - disables the authored viewer environment.
- Needle Engine magic names: `studio`, `blurred-skybox`, `quicklook`, `quicklook-ar`.
- FastHDR aliases: `fasthdr-studio`, `photo-studio`, `brown-photostudio`, `venice-sunset`, `spruit-sunrise`, `meadow`, `canary-wharf`, `shanghai-bund`, `cayley-interior`, `fireplace`, `sky-on-fire`, `dikhololo-night`.
- Direct `.hdr`, `.exr`, `.ktx2`, `.png`, `.jpg`, or `.jpeg` URLs.

Example:

```txt
https://usd-viewer.needle.tools/?viewer=needle&environment=fasthdr-studio&file=/test-fixtures/usd-concepts/camera_light.usda
```

## Tests

From the package directory:

```sh
cd usd-wasm
npm run test:bindings
npm run test:three-matrix
npm run test:viewer-visual
```

## Release checks

[Viewer changes](CHANGELOG.md) and [SDK changes](usd-wasm/CHANGELOG.md) are recorded
separately. Both use `@needle-tools/materialx@1.8.1`.

Run viewer checks from the repository root, then the package's exact-tarball consumer tests:

```sh
npm run test:release
npm run test:package
npm run prepare:public
cd usd-wasm
npm publish --dry-run --ignore-scripts --json
```

`test:package` packs the SDK, installs that artifact through npm in fresh modern
and legacy Three.js consumers, builds them for production and exercises the
modern viewer/renderers in Chrome. Install Chrome for Playwright first with
`npx playwright install chrome`. It preserves the tarball, hashes, logs and
captures under `usd-wasm/.cache/package-validation/`. These commands do not
publish the package. Set `USD_PACKAGE_THREE` and `USD_PACKAGE_MATERIALX` to
local tarball specs (`file:/path/package.tgz`) to validate unpublished dependency
candidates; the legacy consumer still uses Three.js 0.160.0.
The release workflow runs these checks before publication.

`test:three-matrix` runs a representative compatibility set. To regenerate the
full cross-version renderer status matrix, run:

```sh
npm run test:three-matrix:full
```

For headed browser validation:

```sh
USD_THREE_MATRIX_BROWSER=chromium USD_THREE_MATRIX_HEADED=1 npm run test:three-matrix -- --versions 0.185.0 --renderer-modes webgl,webgpu
USD_VIEWER_VISUAL_BROWSER=chromium USD_VIEWER_VISUAL_HEADED=1 npm run test:viewer-visual
```

## License

This project is licensed under the
[PolyForm Noncommercial License 1.0.0](LICENSE.txt). Third-party notices are
preserved in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).

## Links

- [Needle](https://needle.tools)
- [Needle Cloud](https://cloud.needle.tools)
- [OpenUSD](https://openusd.org)
- [Repository](https://github.com/needle-tools/usd-viewer)
