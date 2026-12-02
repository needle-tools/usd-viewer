# glTF feature studies

These source GLB and glTF files open directly through the OpenUSD glTF file format plugin.

- **Punctual Light Bench** contains a directional light, a point light and a spot
  light. Inspect the translated light prims in Stage and toggle each one to
  isolate its contribution.
- **Animated Turntable** has a rotation on the axle and a translation on its
  child. Scrub the three-second clip and switch between the two cameras.
  The mesh and animation buffers are in the adjacent `turntable.bin`.
- **Weighted Flex Arm** uses a two-joint skeleton with blended weights. The
  sleeve uses the default material and gets its stripes from vertex colors.
  The socket stays still as the sleeve bends. The **Draco Flex
  Arm** card in the Draco category opens the compressed version of the same rig.
- **Morph Lantern** combines node translation with animated morph weights.
  The source glTF folds the globe while it slides. OpenUSD imports the slide
  and currently leaves the globe round. [Importer support table](https://github.com/adobe/USD-Fileformat-plugins/tree/main/gltf)

Regenerate the original models with `node scripts/generate-gltf-feature-models.mjs`
from `usd-wasm`, with glTF Transform on PATH.
