# Scene schemas and edge cases

## Edge cases

- **World-Locked Gauge** shows `!resetXformStack!`. Scrub the timeline to
  see the lift move while its amber child gauge stays fixed in world space.
- **Mirrored Front Faces** uses a negative scale on a reference to a one-sided
  arrow. Compare the front and back views to see how winding and face culling
  apply to mirrored geometry.
- **Blocked Signal Color** uses a stronger layer to block an authored color
  primvar. The right signal uses its shader fallback. Open
  `blocked-color-base.usda` in Files to see both signals with the source color.

## Scene schemas

- **Analytic Forms** compares a capsule, a cone and a cylinder along different
  axes. Inspect their radius, height and axis attributes in Properties.
- **Model Hierarchy** declares an assembly, a group and two component models.
  Inspect their kind and asset metadata and compare the ordinary Parts scopes.
- **Two Render Products** routes two cameras and an ordered set of render
  variables to two outputs. The viewer exposes the cameras and recipe for
  inspection. The products describe offline output.
