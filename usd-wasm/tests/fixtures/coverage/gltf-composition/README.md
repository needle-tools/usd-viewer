# Composing glTF assets in USD

- **Receiver Array** references one glTF beacon and two copies of the same
  Draco-compressed GLB. The USDA positions and turns the models and sublayers a
  shared lighting rig. Open either model from Files to inspect it on its own.
- **Beacon or Receiver** swaps between the two files inside a USD variant. In
  Properties → Variants, choose **Receiver** or **Beacon** in the **model** set.
  The selected file composes at the same prim path above the plinth.
- **Beacon Refit** sublayers a layout with two references to one beacon. The
  stronger layer uses `over` to rebind two meshes and hide a lamp on the right
  copy. Its display reads a UASTC KTX2 texture through `UsdUVTexture`. Open
  `pair-layout.usda` from Files to see both copies before the edits.

The receiver requires `KHR_draco_mesh_compression` and contains no uncompressed
mesh fallback. The KTX2 texture belongs to the USD material. Adobe usdGltf
currently lists `KHR_texture_basisu` as unsupported. See the [importer support
table](https://github.com/adobe/USD-Fileformat-plugins/tree/main/gltf).

All models and the display artwork are original. Regenerate them from
`usd-wasm` with `node scripts/generate-gltf-composition-models.mjs`, using
glTF Transform and Khronos `ktx` on PATH. The USDA files are authored separately.
The preview helper decodes the KTX2 to a temporary PNG for native Storm.
