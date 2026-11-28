# OpenExec balance scale

Two weights sit one metre either side of a pivot. One C++ computation calculates torque at the level position from the mass difference. Another drives a calibrated indicator at two degrees per newton-metre. The USD stage connects the beam’s rotation to that angle. In USD Viewer, choose **Examples → Needle → OpenExec → Balance Scale** and scrub the timeline to change the load.

The [computation](balance.cpp) registers attribute expressions for the applied schema in [resources](resources). The standard viewer links this computation into both Wasm profiles. The same source also builds as an independent plugin for the [general plugin host](../../../README.md#compiled-openusd-plugins).

## Native

From the repository root, set `OPENUSD_PREFIX` to an OpenUSD install with OpenExec enabled. Attribute connections require OpenUSD 26.08 or later.

```sh
example="$PWD/usd-wasm/examples/openexec-balance"
cmake -S "$example" -B .cache/balance-native -Dpxr_DIR="$OPENUSD_PREFIX"
cmake --build .cache/balance-native
ctest --test-dir .cache/balance-native -V
```

## Rebuild the standard viewer with Balance Scale

Start with two configured build directories for the viewer’s OpenUSD Hydra/Emscripten fork, one JSPI and one Asyncify, with `PXR_BUILD_EXEC=ON`. Set `OPENUSD_SOURCE`, `JSPI_BUILD` and `ASYNCIFY_BUILD` to their paths. Register the example at configure time. CMake compiles its C++ into the binding target and embeds the schema resources where OpenUSD discovers plugins.

```sh
example="$PWD/usd-wasm/examples/openexec-balance"
cmake -S "$OPENUSD_SOURCE" -B "$JSPI_BUILD" -DCMAKE_PROJECT_usd_INCLUDE="$example/wasm.cmake"
cmake --build "$JSPI_BUILD" --target emHdBindings.jspi
cmake -S "$OPENUSD_SOURCE" -B "$ASYNCIFY_BUILD" -DCMAKE_PROJECT_usd_INCLUDE="$example/wasm.cmake"
cmake --build "$ASYNCIFY_BUILD" --target emHdBindings
```

Stage the custom binaries for the example. Run the Node checks after installing this repository’s dependencies.

```sh
runtime="$PWD/.cache/balance-bindings"
mkdir -p "$runtime"
cp usd-wasm/src/bindings/index.js "$runtime/loader.mjs"
for ext in js wasm; do
  cp "$JSPI_BUILD/pxr/usdImaging/hdEmscripten/emHdBindings.jspi.$ext" "$runtime/"
  cp "$ASYNCIFY_BUILD/pxr/usdImaging/hdEmscripten/emHdBindings.$ext" "$runtime/"
done
node --experimental-wasm-jspi "$example/node.mjs" "$runtime" jspi
node "$example/node.mjs" "$runtime" asyncify
```

With 2 kg on the right, the beam reads −9.81 N·m and tilts clockwise by 19.62°. With 0.5 kg it tilts the other way by 9.81°. The native and Node checks edit the same time sample on the open stage, reuse the original request, and rewind. The Node check also measures the right weight’s position in the Hydra scene.
