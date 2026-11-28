# USD Concepts lessons

Open **Examples → Needle → USD Concepts**. Each lesson has a short prompt at
the top of its USDA in **Window → Code**. Open **Stage** and **Properties** to
inspect the composed prims, and use **Timeline** for the animated comparisons.

| Example | Try it | What you should see |
| --- | --- | --- |
| [Which Opinion Wins?](layer-strength/layer-strength.usda) | Select each sphere and inspect `primvars:displayColor`. Compare the root and `defaults.usda` in Code. | Violet comes from the specializes arc, teal from the inherits arc, and amber from the local opinion. All three get the same radius from the base class. |
| [Reference or Payload?](payload/reference-or-payload.usda) | Unload **Payload** in Stage and load it again. | The right canister disappears and returns. The referenced canister and the dock stay visible. Both arcs use the same asset's `defaultPrim`. |
| [Relocating a Prim](relocates/relocated-lens.usda) | Compare `servicePart` and `feed` on **Original** and **Serviced**. | The relationship and the connection both point to the renamed **Receiver** in the serviced copy. The original still has **Lens**. |
| [Edit or Replace a Target List?](target-lists/target-lists.usda) | Select **World** and compare `selected`, `replaced`, and `forwarding` in Properties. | The list edit prepends **Beacon**, deletes **Gauge**, and keeps **Lever**. The explicit list keeps only **Beacon**. The forwarding relationship points to `original`, which in turn targets **Gauge**. |
| [Activate or Hide?](activation/activate-or-hide.usda) | Expand **Hidden** and **Inactive** in Stage. Show the hidden lantern and activate the inactive lantern. | The hidden lantern has a composed subtree. The inactive lantern gains its children when activated. |
| [Block Values or Animation?](value-blocks/value-blocks.usda) | Scrub from frame 1 to 25 and read `motion.usda` alongside the root. | The blue marker follows the samples. `AnimationBlock` leaves the amber marker at the park height. Blocking the violet sphere's authored radius with `None` leaves the schema fallback at timeline times. |
| [Spline or Linear Keys?](splines.usda) | Compare frames 7, 13, and 19. | The teal and orange markers share positions at the keys and midpoint. The spline eases into and out of each key. |
| [Masking Instance IDs](stable-ids.usda) | Scrub frames 1, 17, 33, and 49. Inspect `ids` and `invisibleIds` on **Markers**. | ID 205 vanishes first, then ID 309. Both return at the loop point, with the position and prototype arrays intact. |
| [Inheriting a Primvar](primvar-inheritance.usda) | Inspect or change `primvars:displayColor` on **World**. | The cylinder and the cone take the ancestor's constant color, including across **Intermediate**. The sphere carries its own orange value. |
| [Where Do Relative Paths Start?](relative-paths/relative-paths.usda) | Open each `badge.usda` in Code and follow its `./tile.usdc` reference. | Each reference starts from the layer that authored it. One crate contributes a cube and the other contributes a sphere. |
| [Near and Far Clipping](clipping-range.usda) | In **View**, switch from **FullRange** to **MiddleOnly**. | The camera holds its pose. The tighter clipping interval removes the near orange sphere and the far violet sphere. |
| [Excluding a Collection Member](collections.usda) | Inspect `collection:Painted:includes` and `collection:Painted:excludes` on **World**. | The collection expands through **Tray** and excludes **Bare**. Only its other child gets enamel. |
| [Where Does the Cable End?](pinned-ends.usda) | Compare the cable ends with the brass terminals. | Pinning adds the outer spans to the teal cable. The coral cable starts and ends at the inner control points. |
| [A Trajectory in Two Bases](hermite-trajectory.usda) | Compare the tangent vectors and the Bezier controls in Code. | Both describe the same arch. The violet flight path is the renderable curve. |
| [One Stop of Exposure](exposure-stops.usda) | Select **OneStopUnder**, **Metered**, then **OneStopOver**. | The meter keeps its framing. Each step doubles linear exposure before tone mapping. |
| [Remove the Glaze](remove-binding-api.usda) | Inspect the applied schemas and the binding targets on both beads. | Both have the glaze relationship. Removing the binding API on the right bead reveals its teal display color. |
| [A Lens and Its Proxy](linked-proxy.usda) | Switch **Purpose** between **Default + render** and **Default + proxy**. | The lens and halo share the teal box as their proxy. The stand appears in both views. |
| [Reverse the Bead Palette](indexed-instance-colors.usda) | Compare the color values and indices of the two instancers. | Reversing the indices exchanges the outer beads while the center keeps its brass color. |
| [Two Ways to Supply a Shader](shader-sources.usda) | Compare the file-backed rim shader and inline coral shader. | Storm executes the GLSLFX sources. Three.js draws both chips with their teal display color. |
| [Who Chooses the Dial?](project-variants.usda) | Change the selection on **Unselected** and compare it with **Selected**. | The left housing starts empty under ordinary USD settings. The right shows its authored needle. |

For the project variant lesson, launch a fresh native USD process with
`PXR_PLUGINPATH_NAME` pointing to [project-resources](project-resources/plugInfo.json).
The first available fallback selects the green beacon on the left. The right
dial keeps its authored needle. Opening the USDA alone uses ordinary project settings.

## Coverage compared with USD Museum

[USD Museum](https://github.com/beersandrew/usd-museum#features) is a useful
inventory of USD rules and visual references. The examples here are authored
independently. This comparison tracks whether a topic has a focused exercise
in the collection. The [fixture suites](../README.md) describe rendering and
validation separately.

| Area | Where to start in the collection | Topics still needing a focused lesson |
| --- | --- | --- |
| Layers and paths | Relative paths above, **Layer Stack**, **Attribute Resolve Info**, and **USDZ Package** in the JS examples | Crate version changes, layered dictionary merging, timecode- and duration-valued attributes, resolver contexts, layer muting, and flattening |
| Composition | The strength, target-list, relocation, loading, and project variant lessons above, plus the [composition workshop](../composition-workshop/README.md) | Implied inherits across references, sub-root arcs, relocates across variants or payloads, sparse array opinions, and recoverable composition errors |
| Stage and instancing | Activation and collections above, **Native Instances**, **Instanced Grove**, and the **Imageable purposes** fixture | Nested and skinned instancing, prototype splits caused by differing variants, collection expressions, population masks, and schema type fallbacks |
| Animation and rigging | Spline, block, and ID lessons above, **Value clip**, the offset examples, and **Skeletal animation** | Spline extrapolation, blocked intervals, clip time reversal, clip manifests with missing samples, and clip-set ordering |
| Geometry and materials | **Geometry**, **Primvars**, **Subdivision**, **NURBS**, and **UsdShade** fixtures | A per-rule teaching example for subset family validity, value color-space inheritance, and UDIM tile addressing |
| Cameras, lights and physics | [Camera and lighting studies](../cinematography/README.md), the exposure and clipping lessons above, and **Lights** and **Physics** | Aperture offsets, authored clipping planes, render passes, and physics material effects |

OpenExec is disabled in the browser runtime. A teaching example for live
computed values needs an executable OpenExec path. Render products, spatial
audio, and lens properties also need feature-specific verification before a
stage can teach what they do in this viewer.

Run `python3 usd-wasm/scripts/validate-usd-lessons.py` with native OpenUSD
to check dependencies and authored results. The gallery thumbnails were
captured with native Storm.
