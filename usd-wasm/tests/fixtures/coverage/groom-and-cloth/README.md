# Groom and cloth caches

- **Coat in the Wind** uses `BasisCurves` with vertex-interpolated widths
  and a color and UV for each strand. The tips move across two value clips
  while the roots stay fixed. Toggle curve helpers to compare the
  centerlines with the shaded coat.
- **Wind Banner** plays a Blender cloth simulation baked as mesh points.
  The pinned top edge keeps its pose. The face topology and face-varying
  UVs are shared by both clips.
- **Released Seam** uses the cloth bake for its motion and authors a split
  at frame 25. The second clip duplicates seam vertices and remaps the
  right-hand faces. The base face counts and UVs are shared. Scrub back
  across the boundary to restore the intact panel. The clips are separate
  USD layers so the example also exercises fetching topology on demand.

Each example has a weaker default pose layer and a clip manifest. The default
pose makes the mesh or groom readable at the default time. The clip manifest
declares the attributes that vary during playback.

To regenerate, bake the cloth in Blender and run the fixture generator with
a Python environment that can import OpenUSD. From `usd-wasm`:

```sh
blender --factory-startup --background --threads 2 --python-exit-code 1 \
  --python scripts/bake-banner-cloth.py -- /tmp/banner-points.json
python3 scripts/generate-groom-and-cloth-fixtures.py /tmp/banner-points.json
node scripts/build-coverage-catalog.mjs --suite groom-and-cloth
```
