# Draco geometry studies

- **Nozzle Quantization** references the same USD mesh encoded at two position
  precisions. Compare the lip and silhouette of the 14-bit teal nozzle and
  the 5-bit amber nozzle. Both sidecars preserve the polygon topology. Open
  either `.drc` as the root in Files to inspect the decoded mesh.
- **Compressed UV Seam** references one sidecar twice. Inspect `primvars:st`
  to see the decoded face-varying UVs. The USD look on the right offsets U by
  a quarter turn, which shifts the shared texture around the nozzle.
- **Draco Flex Arm** in the [glTF feature studies](../gltf-features/README.md)
  shows the glTF form of Draco on a mesh with skin weights and vertex colors.

Regenerate the sidecars with `python3 scripts/generate-draco-lesson-meshes.py`
from `usd-wasm`, using a native OpenUSD build with `UsdDraco`.
