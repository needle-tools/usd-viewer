# Composition workshop

Find these examples in **Examples** under Composition, Production, or Gaussian splats. Open **Window → Code** to inspect the root layer and its dependencies. Use **Stage** and **Properties** to select prims and change variants.

| Example | Try it |
| --- | --- |
| Switchyard Retrofit | Compare Original and Retrofit. The stronger layer deletes the fuse reference, prepends the relay, and appends the guard. It also changes the `inspection` collection's relationship targets while keeping the meter. |
| Ceramic Finish Menu | Select Vessel and switch `glaze` or `mount`. The edition adds `Honey` to the existing glaze options and list-edits the available variant sets. The weaker layer still authors `decal`. |
| Field Radio | Change `Radio.configuration`. Portable exposes `Antenna.band`; BaseStation exposes `Speaker.grille`. Each inner set is authored in its own outer branch. |
| Enamel Control Console | Select `Console/Looks/Enamel` and edit `inputs:enamelColor` or `inputs:finishRoughness`. The material interface forwards both values through two encapsulated node graphs to the surface shader. |
| Kiln Vent | Switch `Vent.panel` among Glazed, Vented, and Service. The brass subset assigns a material to selected faces. The Vented and Service variants author `holeIndices` to open the perforations. Service also binds a safety material to a collection of backing parts. |
| Polar Relay — Establishing and Signal Lock | Scrub the Timeline, switch a relay's `trim` variant, or unload its geometry payload. Compare the shot layers in Code. |
| Signal Box — Variable Expressions | Inspect `AFTER_DARK` in Code. Download the USD ZIP archive, edit the flag in a copy of the root USDA, and reopen the root with its dependencies. One stage-level value selects the lens in all three referenced beacons. |
| Prismatic Jelly — SH1 and DC | Orbit the jellies or switch between the Front and Back cameras. The jellies share positions, scales, opacity, and DC coefficients. The left jelly adds directional bands. |
| Aurora Dial — SH3 and SH2 | Compare the dials from Front and Back. Both use the same quadratic bands; the cubic dial adds a band that changes sign with view direction. |

The Ceramic Finish Menu uses a list operation on `variantSets`. It adds a named option by authoring that option inside the `glaze` set. The names of individual options are declarations, so removing a whole set and editing a named option are different operations.

## Polar Relay layer ownership

- `assets/relay.usda` provides a stable reference target and trim variants. It composes separate looks and loads geometry through a payload.
- `sequence/layout.usda` places referenced assets, selects their variants, and authors the shared set. Both shots reuse it.
- Each `shot.usda` sets the timeline and composes its camera, lighting, animation, and the shared layout. Animation writes samples on the dish head inside the existing rig. The asset owns the transform stack and layout owns the station placement.

## Evaluation and reference previews

Signal Box uses USD composition-time variable expressions. Polar Relay uses USD time-sample interpolation, and Enamel uses USDShade parameter connections. OpenExec's general computation libraries are disabled in the viewer's OpenUSD WASM builds.

The splat cards use native Storm renders of ellipsoids derived from the authored covariance and DC color. Open the scenes to see Gaussian density and directional color.

The artwork is original. Regenerate the assets and native assertions with `usd-wasm/scripts/generate-composition-workshop-fixtures.py`, then run `build-coverage-catalog.mjs --suite composition-workshop` and `render-coverage-thumbnails.py --suite composition-workshop`. Use a native `usdrecord` installation that loads Storm.
